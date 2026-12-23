import ExpoModulesCore
import AVFoundation
import Accelerate
import CoreMotion
import SoundAnalysis
import UIKit
import Vision
import simd

// Ηχοσκόπιο — direction engine.
//
// Two ways to hear direction, the best one available is used:
//  A. SPATIAL (iPhone 16 Pro and later, iOS 26+): all built-in microphones as 4-channel
//     First-Order Ambisonics (W omni + X front, Y left, Z up), analysed by IxCore.c: direction for
//     every frequency and instant, echoes thrown out, up to 3 sources fixed in the room.
//     Event: "onSpatial" (~25/s).
//  B. STEREO fallback: AVAudioSession stereo polar pattern, left/right level and time difference.
//     Event: "onDirection" (~23/s).
// Plus:
//  • Motion (CoreMotion, gyro only): where the phone points, to pin the source in the room. "onMotion" (30/s).
//  • LiDAR: metres to whatever is at the source. Comes with "onSpatial".
//  • Sound type (SoundAnalysis): what is heard. "onSound" (~2/s).
//  • Spectrum (FFT): 48 bands + strongest tone, for tone lock. "onSpectrum" (~8/s).
//  • Leak mode: hiss level against a zero taken away from the pipes (IxHiss.c). "onHiss" (~12/s).
//  • Valve and contactor check: a coil's magnetic field, the click and the flow after it (IxMagnet.c). "onMagnet" (~10/s).
//  • Camera: ScopePreviewView shows the back camera from the same capture session as the microphones.
//  • look(): what object the camera sees at a point (Vision).
//  • snapshot(): camera frame + target + readings, saved to Photos.
//  • record(): raw recording for testing the method and for teaching it this iPhone's microphones.
// With ARKit running, the phone's position is known too: IxCore finds the point of the room the sound comes from.

/// Where the phone points, in a room-fixed frame (z up, heading clockwise, arbitrary zero).
private struct Pose {
  var heading: Double = 0   // degrees, where the back camera points
  var pitch: Double = 0     // degrees, + = camera tilted up
  var right = simd_double3(1, 0, 0)    // screen right, in the room frame
  var up = simd_double3(0, 0, 1)       // screen up, in the room frame
  var forward = simd_double3(0, 1, 0)  // back camera, in the room frame
  var valid = false
  var position = simd_double3(0, 0, 0) // metres, room frame (ARKit only)
  var placed = false                   // position known

  func dict() -> [String: Any?] {
    [
      "heading": heading, "pitch": pitch,
      "axisX": right.x, "axisY": right.y,
      "rx": right.x, "ry": right.y, "rz": right.z,
      "ux": up.x, "uy": up.y, "uz": up.z,
      "fx": forward.x, "fy": forward.y, "fz": forward.z,
      "px": position.x, "py": position.y, "pz": position.z, "placed": placed,
      "poseValid": valid
    ]
  }

  /// Phone axes → room, row by row (for IxCore).
  func matrix() -> [Float] {
    [Float(right.x), Float(up.x), Float(-forward.x),
     Float(right.y), Float(up.y), Float(-forward.y),
     Float(right.z), Float(up.z), Float(-forward.z)]
  }
}

private final class SoundObserver: NSObject, SNResultsObserving {
  var onResult: ((String, Double) -> Void)?

  func request(_ request: SNRequest, didProduce result: SNResult) {
    guard let r = result as? SNClassificationResult, let top = r.classifications.first else { return }
    onResult?(top.identifier, top.confidence)
  }

  func request(_ request: SNRequest, didFailWithError error: Error) {}
  func requestDidComplete(_ request: SNRequest) {}
}

public class StereoDirectionModule: Module {
  // ---------- stereo fallback ----------
  private var engine: AVAudioEngine?
  private var sampleRate: Double = 48000
  private var stereo = false
  private var channels = 1
  private var hpL = Biquad(), lpL = Biquad(), hpR = Biquad(), lpR = Biquad()
  private var bufL = [Float](), bufR = [Float](), corrVals = [Float]()
  private var noiseFloor: Double = -60
  // How many dB of left/right difference count as "fully to one side".
  private let ildFull: Double = 9
  // Largest time difference we search for (0.6 ms ≈ 20 cm of air).
  private let maxLagSeconds: Double = 0.0006

  // ---------- shared band ----------
  private var band: (Double, Double) = (300, 1700)
  private var pendingBand: (Double, Double)?
  private var pendingSpatialBand: (Double, Double)?
  private let lock = NSLock()

  // ---------- spatial ----------
  private var spatial = false
  private var ixCore: OpaquePointer?        // IxCore, used only on the audio queue
  private var ixRate: Double = 0
  private var sourceBuf = [Float](repeating: 0, count: 24)
  private var spotBuf = [Float](repeating: 0, count: 8)
  private var emitCount = 0
  private var distances: [Int: Double] = [:]
  private var recorder: Recorder?
  private var pendingReset = false
  private var ixHiss: OpaquePointer?        // IxHiss, used only on the audio queue
  private var ixHissRate: Double = 0
  private var pendingHiss: Double?
  private var hissBuf = [Float](repeating: 0, count: 8)
  private var hissCount = 0

  // ---------- the leak microphone ----------
  // The 4-channel sound ends at 17 kHz (measured), and gas from a small hole is loudest above that. So leak mode listens
  // to one microphone the plain way. If that fails it stays with the 4 channels.
  private var bare: AVAudioEngine?          // session queue only
  private var bareWatch: NSObjectProtocol?  // session queue only
  private var bareTries = 0                 // session queue only
  private var bareSetup = false             // session queue only: the audio session is set up its way
  private var bareOn = false                // guarded by lock: the hiss meter listens to this microphone and nothing else
  private var bareHeard = 0                 // guarded by lock: buffers so far
  private var bareInfo: [String: Any] = [:] // guarded by lock

  // ---------- magnetic field ----------
  private let sensors = CMMotionManager()   // apart from `motion`: compass-corrected, so iOS also works out the phone's own field
  private let sensorQueue: OperationQueue = {
    let q = OperationQueue(); q.maxConcurrentOperationCount = 1; q.name = "ixoskopio.sensors"; return q
  }()
  private var ixMagnet: OpaquePointer?      // IxMagnet, guarded by magnetLock
  private let magnetLock = NSLock()
  private var magnetOn = false              // guarded by magnetLock
  private var lastMotion: CMDeviceMotion?   // sensor queue only
  private var magnetBuf = [Float](repeating: 0, count: 14)
  private var magnetCount = 0
  private var rateFrom: (t: TimeInterval, n: Int) = (0, 0)
  private var rateTry = 0
  private let magnetIntervals: [Double] = [0.01, 0.0115, 0.0135, 0.0165]

  // ---------- spectrum ----------
  private let spectrum = SpectrumMeter()

  // ---------- motion ----------
  private let motion = CMMotionManager()
  private let motionQueue: OperationQueue = {
    let q = OperationQueue(); q.maxConcurrentOperationCount = 1; q.name = "ixoskopio.motion"; return q
  }()
  private var pose = Pose()
  private var history: [(t: TimeInterval, pose: Pose)] = []   // last second, to match sound with movement
  private let poseLock = NSLock()
  // CoreMotion's quaternion convention, checked against gravity: 0 unknown, 1 = q maps device→room, 2 = inverse.
  private var convention = 0
  private var lastMotionEmit: TimeInterval = 0

  // ---------- sound recognition ----------
  private var analyzer: SNAudioStreamAnalyzer?
  private var monoFormat: AVAudioFormat?
  private var analyzerRate: Double = 0
  private var framePosition: AVAudioFramePosition = 0
  private let analysisQueue = DispatchQueue(label: "ixoskopio.analysis")
  private let soundObserver = SoundObserver()
  private let lookQueue = DispatchQueue(label: "ixoskopio.look", qos: .utility)

  public func definition() -> ModuleDefinition {
    Name("StereoDirection")

    Events("onDirection", "onSpatial", "onMotion", "onSound", "onSpectrum", "onHiss", "onMagnet")

    View(ScopePreviewView.self) {}

    // wantSpatial: use all microphones (4-channel spatial) when the iPhone supports it; false forces stereo.
    // wantLidar: measure distance with the LiDAR scanner when there is one.
    // wantAR: run ARKit too, so the phone's position in the room is known.
    AsyncFunction("start") { (wantSpatial: Bool?, wantLidar: Bool?, wantAR: Bool?, promise: Promise) in
      let hub = CaptureHub.shared
      hub.onFOA = { [weak self] ch, n, sr, t in self?.processSpatial(ch, n, sr, t) }
      hub.onArPose = { [weak self] m, placed, t in self?.handleArPose(m, placed, t) }
      hub.onArReset = { [weak self] in
        guard let self = self else { return }
        self.lock.lock(); self.pendingReset = true; self.lock.unlock()
      }
      hub.onSessionQueue { self.stopBare() }
      hub.start(wantSpatial: wantSpatial ?? true, wantLidar: wantLidar ?? true, wantAR: wantAR ?? true) { spatial in
        if hub.usingAR { self.motion.stopDeviceMotionUpdates() } else { self.startMotion() }
        if spatial { self.stopEngine() }
        self.spatial = spatial
        var engineError: String?
        if !spatial {
          do { try self.startEngine() } catch { engineError = error.localizedDescription }
        }
        if let message = engineError {
          promise.reject("ERR_MICROPHONE", message)
          return
        }
        let result: [String: Any] = [
          "spatial": spatial,
          "stereo": self.stereo,
          "channels": spatial ? 4 : self.channels,
          "sampleRate": self.sampleRate,
          "motion": self.motion.isDeviceMotionAvailable,
          "recognition": true,
          "lidar": hub.lidar,
          "ar": hub.usingAR,
          "fov": hub.longFov,
          "aspect": hub.aspect
        ]
        Feel.shared.recordingStarted()
        promise.resolve(result)
      }
    }

    AsyncFunction("stop") { (promise: Promise) in
      self.stopEngine()
      self.motion.stopDeviceMotionUpdates()
      CaptureHub.shared.stop(before: { self.stopBare() }, done: { promise.resolve(true) })
    }

    // Metres to the surface under the crosshair (LiDAR), nil when unknown.
    Function("distanceAhead") { () -> Double? in
      CaptureHub.shared.distance(x: 0, y: 0, z: -1)
    }

    // Raw recording. kind: "test" or "learn". truth: the real source's position in the room (x, y, z metres) when
    // known; the direction the phone points at the start is always kept as well.
    AsyncFunction("record") { (kind: String, seconds: Double, truth: [Double]?, promise: Promise) in
      let p = self.currentPose()
      var info: [String: Any] = ["truthRoom": [p.forward.x, p.forward.y, p.forward.z]]
      if let t = truth, t.count == 3 { info["truthPoint"] = t }
      self.lock.lock()
      if self.bareOn { info["microphone"] = self.bareInfo }
      self.lock.unlock()
      let rec = Recorder(kind: kind, seconds: seconds, truth: info) { result in
        switch result {
        case .success(let name): promise.resolve(name)
        case .failure(let error): promise.reject("ERR_RECORD", error.localizedDescription)
        }
      }
      self.lock.lock()
      self.recorder = rec
      self.lock.unlock()
      self.startSensors()
    }

    // What the camera sees around a point of the screen: the likeliest names (Vision's own English ids).
    AsyncFunction("look") { (x: Double, y: Double, viewWidth: Double, viewHeight: Double, promise: Promise) in
      CaptureHub.shared.requestFrame { image in
        guard let cg = image?.cgImage, viewWidth > 0, viewHeight > 0 else {
          promise.resolve([[String: Any]]())
          return
        }
        self.lookQueue.async {
          promise.resolve(self.classify(cg, x: x, y: y, viewWidth: viewWidth, viewHeight: viewHeight))
        }
      }
    }

    Function("setBand") { (low: Double, high: Double) in
      self.lock.lock()
      self.pendingBand = (low, high)
      self.pendingSpatialBand = (low, high)
      self.lock.unlock()
    }

    // Leak mode: zero the hiss meter for this many seconds and start sending "onHiss"; 0 turns it off.
    Function("hiss") { (zeroSeconds: Double) in
      self.lock.lock()
      self.pendingHiss = zeroSeconds
      self.lock.unlock()
    }

    // Leak mode takes one microphone for itself (true) or gives it back to the 4 channels (false).
    // Resolves with "on": false when the 4 channels have to do.
    AsyncFunction("leakMic") { (on: Bool, promise: Promise) in
      self.leakMic(on) { promise.resolve($0) }
    }

    // Valve / contactor check: zero for this many seconds and start sending "onMagnet"; 0 turns it off.
    Function("magnet") { (zeroSeconds: Double) in
      self.magnetLock.lock()
      if let old = self.ixMagnet { ix_magnet_destroy(old); self.ixMagnet = nil }
      if zeroSeconds > 0, let fresh = ix_magnet_create() {
        ix_magnet_zero(fresh, zeroSeconds)
        self.ixMagnet = fresh
      }
      self.magnetOn = self.ixMagnet != nil
      self.magnetLock.unlock()
      if zeroSeconds > 0 { self.startSensors() } else { self.stopSensorsIfIdle() }
    }

    // Touch and sound: keep the haptic engine awake, load a sound (file address), play a shape.
    Function("feelReady") { (on: Bool) in Feel.shared.ready(on) }
    Function("feelSound") { (name: String, uri: String) in Feel.shared.load(name, uri) }
    Function("feel") { (name: String, beats: [Double]) -> Bool in Feel.shared.play(name, beats) }
    AsyncFunction("feelTest") { (name: String, beats: [Double], promise: Promise) in
      Feel.shared.test(name, beats) { promise.resolve($0) }
    }

    Function("getSetting") { (key: String) -> String? in
      UserDefaults.standard.string(forKey: "ixoskopio." + key)
    }

    Function("setSetting") { (key: String, value: String?) in
      UserDefaults.standard.set(value, forKey: "ixoskopio." + key)
    }

    // Finding photo: camera frame + target + text lines → Photos.
    AsyncFunction("snapshot") { (targetX: Double?, targetY: Double?, viewWidth: Double, viewHeight: Double, lines: [String], promise: Promise) in
      CaptureHub.shared.requestFrame { image in
        guard let image = image else {
          promise.reject("ERR_NO_FRAME", "Η κάμερα δεν έδωσε εικόνα.")
          return
        }
        var target: CGPoint?
        if let x = targetX, let y = targetY { target = CGPoint(x: x, y: y) }
        let out = Snapshot.render(image: image, target: target,
                                  view: CGSize(width: viewWidth, height: viewHeight), lines: lines)
        DispatchQueue.main.async {
          UIImageWriteToSavedPhotosAlbum(out, nil, nil, nil)
          promise.resolve(true)
        }
      }
    }

    OnDestroy {
      Feel.shared.ready(false)
      CaptureHub.shared.onFOA = nil
      CaptureHub.shared.stop(before: { self.stopBare() })
      self.stopEngine()
      self.motion.stopDeviceMotionUpdates()
      self.sensors.stopMagnetometerUpdates()
      self.sensors.stopDeviceMotionUpdates()
    }
  }

  // MARK: - Motion

  private func startMotion() {
    guard motion.isDeviceMotionAvailable, !motion.isDeviceMotionActive else { return }
    motion.deviceMotionUpdateInterval = 1.0 / 100.0
    // Gyro-only room frame: steady near motors and metal, where a compass would be pulled off.
    motion.startDeviceMotionUpdates(using: .xArbitraryZVertical, to: motionQueue) { [weak self] dm, _ in
      guard let self = self, let dm = dm else { return }
      self.handleMotion(dm)
    }
  }

  private func handleMotion(_ dm: CMDeviceMotion) {
    let a = dm.attitude.quaternion
    let q = simd_quatd(ix: a.x, iy: a.y, iz: a.z, r: a.w)
    let g = simd_double3(dm.gravity.x, dm.gravity.y, dm.gravity.z)

    // Pick the rotation that sends gravity straight down in the room frame.
    // Only decide when the two choices clearly differ (phone tilted, not lying flat).
    let z1 = q.act(g).z, z2 = q.inverse.act(g).z
    if convention == 0 && abs(z1 - z2) > 1.0 { convention = z1 < z2 ? 1 : 2 }
    let toRoom: (simd_double3) -> simd_double3 = { v in self.convention == 2 ? q.inverse.act(v) : q.act(v) }

    let forward = toRoom(simd_double3(0, 0, -1))   // back camera
    let right = toRoom(simd_double3(1, 0, 0))      // right edge of the screen = stereo right
    let up = toRoom(simd_double3(0, 1, 0))         // top edge of the screen
    var heading = atan2(forward.x, forward.y) * 180 / Double.pi
    if heading < 0 { heading += 360 }
    let pitch = asin(max(-1, min(1, forward.z))) * 180 / Double.pi

    store(Pose(heading: heading, pitch: pitch, right: right, up: up, forward: forward, valid: true), dm.timestamp)
  }

  private func store(_ p: Pose, _ t: TimeInterval) {
    poseLock.lock()
    pose = p
    history.append((t: t, pose: p))
    if history.count > 100 { history.removeFirst(history.count - 100) }
    poseLock.unlock()

    let now = ProcessInfo.processInfo.systemUptime
    if now - lastMotionEmit >= 1.0 / 30.0 {
      lastMotionEmit = now
      let payload = p.dict()
      DispatchQueue.main.async { [weak self] in self?.sendEvent("onMotion", payload) }
    }
  }

  /// ARKit's camera → the same room frame as above (z up). The camera sits sideways in an upright phone:
  /// its x axis points to the phone's bottom, its y axis to the phone's right.
  private func handleArPose(_ m: simd_float4x4, _ placed: Bool, _ t: TimeInterval) {
    let room: (simd_float4) -> simd_double3 = { v in simd_double3(Double(v.x), Double(-v.z), Double(v.y)) }
    let right = room(m.columns.1), up = -room(m.columns.0), forward = -room(m.columns.2)
    var heading = atan2(forward.x, forward.y) * 180 / Double.pi
    if heading < 0 { heading += 360 }
    let pitch = asin(max(-1, min(1, forward.z))) * 180 / Double.pi
    store(Pose(heading: heading, pitch: pitch, right: right, up: up, forward: forward, valid: true,
               position: room(m.columns.3), placed: placed), t)
  }

  private func currentPose() -> Pose {
    poseLock.lock(); defer { poseLock.unlock() }
    return pose
  }

  /// Where the phone pointed at a given moment (the sound arrives a little later than the movement data).
  private func poseAt(_ t: TimeInterval) -> Pose {
    poseLock.lock(); defer { poseLock.unlock() }
    guard let best = history.min(by: { abs($0.t - t) < abs($1.t - t) }), abs(best.t - t) < 0.3 else { return pose }
    return best.pose
  }

  // MARK: - Magnetic field

  private func startSensors() {
    if sensors.isDeviceMotionAvailable, !sensors.isDeviceMotionActive {
      sensors.deviceMotionUpdateInterval = 1.0 / 100.0
      let frames = CMMotionManager.availableAttitudeReferenceFrames()
      let frame: CMAttitudeReferenceFrame = frames.contains(.xArbitraryCorrectedZVertical) ? .xArbitraryCorrectedZVertical : .xArbitraryZVertical
      sensors.startDeviceMotionUpdates(using: frame, to: sensorQueue) { [weak self] dm, _ in
        guard let self = self, let dm = dm else { return }
        self.lastMotion = dm
        self.lock.lock(); let rec = self.recorder; self.lock.unlock()
        let w = dm.rotationRate, a = dm.userAcceleration, g = dm.gravity
        rec?.addMovement(dm.timestamp, [w.x, w.y, w.z, a.x, a.y, a.z, g.x, g.y, g.z])
      }
    }
    if sensors.isMagnetometerAvailable, !sensors.isMagnetometerActive {
      sensors.magnetometerUpdateInterval = magnetIntervals[0]
      sensorQueue.addOperation { self.rateTry = 0; self.rateFrom = (0, 0) }
      sensors.startMagnetometerUpdates(to: sensorQueue) { [weak self] data, _ in
        guard let self = self, let data = data else { return }
        self.handleMagnet(data)
      }
    }
  }

  private func stopSensorsIfIdle() {
    lock.lock(); let recording = recorder != nil; lock.unlock()
    magnetLock.lock(); let on = magnetOn; magnetLock.unlock()
    if recording || on { return }
    sensors.stopMagnetometerUpdates()
    sensors.stopDeviceMotionUpdates()
  }

  /// One magnetometer reading (sensor queue).
  private func handleMagnet(_ data: CMMagnetometerData) {
    let f = data.magneticField, t = data.timestamp
    var bias = [0.0, 0.0, 0.0], known = false
    var gyro = [0.0, 0.0, 0.0], acc = [0.0, 0.0, 0.0]
    if let dm = lastMotion {
      gyro = [dm.rotationRate.x, dm.rotationRate.y, dm.rotationRate.z]
      acc = [dm.userAcceleration.x, dm.userAcceleration.y, dm.userAcceleration.z]
      let c = dm.magneticField
      if c.accuracy != .uncalibrated {
        known = true
        bias = [f.x - c.field.x, f.y - c.field.y, f.z - c.field.z]
      }
    }
    lock.lock(); let rec = recorder; lock.unlock()
    rec?.addMagnet(t, [f.x, f.y, f.z] + bias)

    // Mains is 50 Hz. If the readings come at a rate that makes it look still (50 a second) or fade for long
    // (exactly 100), ask for another rate.
    rateFrom.n += 1
    if rateFrom.t == 0 { rateFrom = (t, 0) }
    if t - rateFrom.t > 2 {
      let fs = Double(rateFrom.n) / (t - rateFrom.t), seen = ix_magnet_alias(fs)
      if (seen < 8 || fs / 2 - seen < 0.05) && rateTry < magnetIntervals.count - 1 {
        rateTry += 1
        sensors.magnetometerUpdateInterval = magnetIntervals[rateTry]
      }
      rateFrom = (t, 0)
    }

    magnetLock.lock()
    guard let m = ixMagnet else { magnetLock.unlock(); return }
    if known { ix_magnet_feed(m, t, [f.x, f.y, f.z], bias, gyro, acc) } else { ix_magnet_feed(m, t, [f.x, f.y, f.z], nil, gyro, acc) }
    magnetCount += 1
    if magnetCount % 8 != 0 { magnetLock.unlock(); return }
    ix_magnet_read(m, &magnetBuf)
    let o = magnetBuf.map { Double($0) }
    magnetLock.unlock()
    let payload: [String: Any] = [
      "ac": o[0], "dc": o[1], "limitAc": o[2], "limitDc": o[3], "state": Int(o[4]), "switches": Int(o[5]), "last": Int(o[6]),
      "click": o[7], "flow": o[8], "since": o[9], "rate": o[10], "calibrated": o[11] > 0, "still": o[12] > 0, "zeroing": o[13]
    ]
    DispatchQueue.main.async { [weak self] in self?.sendEvent("onMagnet", payload) }
  }

  // MARK: - What the camera sees at the source

  private func classify(_ cg: CGImage, x: Double, y: Double, viewWidth: Double, viewHeight: Double) -> [[String: Any]] {
    // screen point → picture (same aspect fill as the preview), then a square around it
    let iw = Double(cg.width), ih = Double(cg.height)
    let scale = max(viewWidth / iw, viewHeight / ih)
    let px = (x + (iw * scale - viewWidth) / 2) / scale / iw
    let py = (y + (ih * scale - viewHeight) / 2) / scale / ih
    let side = 0.45, sideY = side * iw / ih
    let left = max(0, min(1 - side, px - side / 2))
    let top = max(0, min(1 - sideY, py - sideY / 2))
    let request = VNClassifyImageRequest()
    request.regionOfInterest = CGRect(x: left, y: 1 - top - sideY, width: side, height: sideY)
    do { try VNImageRequestHandler(cgImage: cg, options: [:]).perform([request]) } catch { return [] }
    let best = (request.results ?? []).filter { $0.confidence > 0.2 }.sorted { $0.confidence > $1.confidence }.prefix(10)
    return best.map { ["id": $0.identifier, "confidence": Double($0.confidence)] }
  }

  // MARK: - A. Spatial (FOA) analysis — runs on the capture audio queue

  private func processSpatial(_ ch: [UnsafePointer<Float>], _ n: Int, _ sr: Double, _ heardAt: TimeInterval) {
    lock.lock()
    let newBand = pendingSpatialBand
    let reset = pendingReset
    let rec = recorder
    pendingSpatialBand = nil
    pendingReset = false
    lock.unlock()
    if let b = newBand { band = b }

    if ixCore == nil || ixRate != sr {
      if let old = ixCore { ix_destroy(old) }
      ixCore = ix_create(sr)
      ixRate = sr
      if let c = ixCore { ix_set_band(c, band.0, band.1) }
    } else if let c = ixCore {
      if newBand != nil { ix_set_band(c, band.0, band.1) } else if reset { ix_reset(c) }
    }
    guard let core = ixCore else { return }

    // the omni channel W: sound type + spectrum
    feedRecognition(ch[0], n, sr)
    if let s = spectrum.push(ch[0], n, sr) {
      DispatchQueue.main.async { [weak self] in self?.sendEvent("onSpectrum", s) }
    }

    let p = poseAt(heardAt)
    let m = p.matrix()
    let at = [Float(p.position.x), Float(p.position.y), Float(p.position.z)]
    if p.placed { ix_set_position(core, at) }
    let firstHeard = heardAt - Double(n) / sr / 2     // heardAt is the middle of the buffer
    rec?.begins(firstHeard)
    if let r = rec, r.add(ch, n, sr, pose: m + at + [p.placed ? 1 : 0]) {
      lock.lock(); recorder = nil; lock.unlock()
      DispatchQueue.main.async { [weak self] in self?.stopSensorsIfIdle() }
      DispatchQueue.global(qos: .utility).async { r.finish() }
    }

    lock.lock(); let elsewhere = bareOn; lock.unlock()
    if !elsewhere { feedHiss(ch[0], n, sr, heardAt) }
    magnetLock.lock()
    if let mag = ixMagnet { ix_magnet_sound(mag, firstHeard, sr, ch[0], Int32(n)) }
    magnetLock.unlock()

    let ready = p.valid
      ? ix_feed(core, ch[0], ch[1], ch[2], ch[3], Int32(n), m)
      : ix_feed(core, ch[0], ch[1], ch[2], ch[3], Int32(n), nil)
    if ready == 0 { return }

    let count = Int(ix_sources(core, &sourceBuf))
    emitCount += 1
    var sources: [[String: Any]] = []
    for i in 0..<count {
      let o = i * 8
      let v = simd_double3(Double(sourceBuf[o]), Double(sourceBuf[o + 1]), Double(sourceBuf[o + 2]))
      let id = Int(sourceBuf[o + 6])
      if emitCount % 5 == 0 {  // five times a second is plenty for a distance
        let q = currentPose()
        distances[id] = CaptureHub.shared.distance(x: simd_dot(v, q.right), y: simd_dot(v, q.up), z: -simd_dot(v, q.forward))
      }
      var one: [String: Any] = [
        "x": v.x, "y": v.y, "z": v.z, "spread": Double(sourceBuf[o + 3]), "strength": Double(sourceBuf[o + 4]),
        "age": Double(sourceBuf[o + 5]), "id": id
      ]
      if let d = distances[id] { one["distance"] = d }
      sources.append(one)
    }
    if distances.count > 12 { distances.removeAll() }
    var payload = p.dict()
    payload["sources"] = sources
    let hasSpot = ix_spot(core, &spotBuf)
    if p.placed && hasSpot == 1 {
      let q = spotBuf.map { Double($0) }
      payload["spot"] = ["x": q[0], "y": q[1], "z": q[2], "along": q[3], "side": q[4], "places": q[5], "base": q[6], "distance": q[7]]
    }
    payload["level"] = Double(ix_level(core))
    payload["clarity"] = Double(ix_clarity(core))
    payload["tonal"] = Double(ix_tonal(core))
    DispatchQueue.main.async { [weak self] in self?.sendEvent("onSpatial", payload) }
  }

  // MARK: - Leak mode — runs on the capture audio queue

  private func feedHiss(_ w: UnsafePointer<Float>, _ n: Int, _ sr: Double, _ heardAt: TimeInterval) {
    lock.lock()
    let wish = pendingHiss
    pendingHiss = nil
    lock.unlock()
    if let seconds = wish {
      if let old = ixHiss { ix_hiss_destroy(old); ixHiss = nil }
      if seconds > 0, let fresh = ix_hiss_create(sr) {
        ix_hiss_zero(fresh, seconds)
        ixHiss = fresh
        ixHissRate = sr
      }
    }
    guard let meter = ixHiss else { return }
    if ixHissRate != sr { return }
    guard ix_hiss_feed(meter, w, Int32(n)) == 1 else { return }
    hissCount += 1
    if hissCount % max(1, Int((sr / 1024 / 12).rounded())) != 0 { return }   // about 12 a second

    // the reading is a median of the last 0.3 s: match it with where the phone was in the middle of it
    var payload = poseAt(heardAt - 0.15).dict()
    payload["zeroing"] = Double(max(0, ix_hiss_zeroing(meter)))
    let known = ix_hiss_read(meter, &hissBuf) == 1
    payload["over"] = known ? Double(hissBuf[0]) : 0
    payload["wander"] = known ? Double(hissBuf[1]) : 0
    payload["calm"] = known ? Double(hissBuf[2]) : 0
    payload["calmWander"] = known ? Double(hissBuf[3]) : 0
    payload["topHz"] = known ? Double(hissBuf[4]) : 0
    if let d = CaptureHub.shared.distance(x: 0, y: 0, z: -1) { payload["ahead"] = d }
    DispatchQueue.main.async { [weak self] in self?.sendEvent("onHiss", payload) }
  }

  // MARK: - The leak microphone

  private func leakMic(_ on: Bool, _ done: @escaping ([String: Any]) -> Void) {
    let hub = CaptureHub.shared
    if !on {
      giveMicBack("", done)
      return
    }
    hub.lendMicrophone { free in
      guard free else { done(["on": false, "why": "shared session"]); return }
      self.bareTries = 0
      do { try self.startBare() } catch {
        self.giveMicBack(error.localizedDescription, done)
        return
      }
      self.waitForBare(8, done)
    }
  }

  /// Looks up to `left` times, 0.15 s apart, whether sound arrives; if not, the 4 channels take over again.
  private func waitForBare(_ left: Int, _ done: @escaping ([String: Any]) -> Void) {
    DispatchQueue.global(qos: .userInitiated).asyncAfter(deadline: .now() + 0.15) {
      self.lock.lock()
      let on = self.bareOn, heard = self.bareHeard
      var info = self.bareInfo
      self.lock.unlock()
      if !on { done(["on": false, "why": "stopped"]); return }
      if heard > 1 {
        Feel.shared.recordingStarted()
        info["on"] = true
        done(info)
        self.watchBare(heard)
      } else if left > 0 {
        self.waitForBare(left - 1, done)
      } else {
        self.giveMicBack("silent", done)
      }
    }
  }

  /// While leak mode has its microphone: is sound still coming? If it stopped, start it again, and after three tries go
  /// back to the 4 channels. The zero belonged to the other microphone then, so it is thrown away and the screen told.
  private func watchBare(_ before: Int) {
    DispatchQueue.global(qos: .utility).asyncAfter(deadline: .now() + 1.5) {
      self.lock.lock()
      let on = self.bareOn, heard = self.bareHeard
      self.lock.unlock()
      if !on { return }
      if heard != before { self.watchBare(heard); return }
      CaptureHub.shared.onSessionQueue {
        self.lock.lock(); let still = self.bareOn; self.lock.unlock()
        if !still { return }
        self.bareTries += 1
        if self.bareTries <= 3, (try? self.startBare()) != nil {
          self.watchBare(-1)
          return
        }
        self.loseBare()
      }
    }
  }

  private func loseBare() {
    lock.lock(); pendingHiss = 0; lock.unlock()
    giveMicBack("lost") { _ in
      var payload = self.currentPose().dict()
      payload["lost"] = true
      DispatchQueue.main.async { [weak self] in self?.sendEvent("onHiss", payload) }
    }
  }

  private func giveMicBack(_ why: String, _ done: @escaping ([String: Any]) -> Void) {
    CaptureHub.shared.takeMicrophoneBack({ self.stopBare() }, {
      Feel.shared.recordingStarted()
      done(["on": false, "why": why])
    })
  }

  /// Session queue. One microphone (the one next to the cameras) with as little processing as iOS allows.
  private func startBare() throws {
    stopBare()
    bareSetup = true
    let audio = AVAudioSession.sharedInstance()
    try audio.setCategory(.playAndRecord, mode: .measurement, options: [.defaultToSpeaker])
    try? audio.setPreferredSampleRate(96000)      // iOS gives what the microphone can do: 48000 as far as is known
    try audio.setActive(true)
    if let mic = audio.availableInputs?.first(where: { $0.portType == .builtInMic }) {
      try? audio.setPreferredInput(mic)
      if let back = (mic.dataSources ?? []).first(where: { $0.orientation == AVAudioSession.Orientation.back }) {
        if (back.supportedPolarPatterns ?? []).contains(AVAudioSession.PolarPattern.omnidirectional) {
          try? back.setPreferredPolarPattern(AVAudioSession.PolarPattern.omnidirectional)
        }
        try? mic.setPreferredDataSource(back)
      }
    }

    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate >= 36000, format.channelCount > 0 else {
      throw NSError(domain: "StereoDirection", code: 2, userInfo: [NSLocalizedDescriptionKey: "no format"])
    }
    let rate = format.sampleRate
    let info: [String: Any] = [
      "rate": rate,
      "session": audio.sampleRate,
      "channels": Int(format.channelCount),
      "mic": audio.inputDataSource?.dataSourceName ?? audio.currentRoute.inputs.first?.portName ?? "",
      "gain": Double(audio.inputGain),
      "mode": audio.mode.rawValue
    ]
    lock.lock(); bareOn = true; bareHeard = 0; bareInfo = info; lock.unlock()

    input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, when in
      guard let self = self, let data = buffer.floatChannelData else { return }
      let n = Int(buffer.frameLength)
      if n == 0 { return }
      let sound = Array(UnsafeBufferPointer(start: data[0], count: n))
      let first = when.isHostTimeValid
        ? AVAudioTime.seconds(forHostTime: when.hostTime)
        : ProcessInfo.processInfo.systemUptime - Double(n) / rate
      CaptureHub.shared.audioQueue.async { self.processBare(sound, rate, first) }
    }
    engine.prepare()
    do { try engine.start() } catch {
      input.removeTap(onBus: 0)
      lock.lock(); bareOn = false; lock.unlock()
      throw error
    }
    bare = engine
    // iOS stops the engine when the way the sound comes in changes (headphones plugged in, for one)
    bareWatch = NotificationCenter.default.addObserver(forName: .AVAudioEngineConfigurationChange, object: engine, queue: nil) { [weak self] _ in
      CaptureHub.shared.onSessionQueue {
        guard let self = self, self.bare === engine, !engine.isRunning, self.bareTries < 3 else { return }
        self.bareTries += 1
        do { try self.startBare() } catch { self.loseBare() }
      }
    }
  }

  /// Session queue.
  private func stopBare() {
    lock.lock(); bareOn = false; lock.unlock()
    if let watch = bareWatch { NotificationCenter.default.removeObserver(watch); bareWatch = nil }
    if let engine = bare {
      engine.inputNode.removeTap(onBus: 0)
      engine.stop()
      bare = nil
    }
    if !bareSetup { return }
    bareSetup = false
    // leave nothing behind that the 4 channels would inherit
    let audio = AVAudioSession.sharedInstance()
    try? audio.setPreferredSampleRate(48000)
    if let mic = audio.availableInputs?.first(where: { $0.portType == .builtInMic }) { try? mic.setPreferredDataSource(nil) }
    try? audio.setPreferredInput(nil)
    try? audio.setMode(.default)
  }

  /// Audio queue: one buffer of the leak microphone; `first` is when its first sample was heard.
  private func processBare(_ sound: [Float], _ sr: Double, _ first: TimeInterval) {
    lock.lock()
    let on = bareOn
    bareHeard += 1
    var rec = recorder
    lock.unlock()
    if !on { return }
    sound.withUnsafeBufferPointer { all in
      guard let base = all.baseAddress else { return }
      var from = 0
      while from < all.count {
        let n = min(1024, all.count - from)
        let start = first + Double(from) / sr, middle = start + Double(n) / sr / 2
        if let r = rec {
          let p = poseAt(middle)
          r.begins(start)
          let at = [Float(p.position.x), Float(p.position.y), Float(p.position.z), p.placed ? 1 : 0]
          if r.add([base + from], n, sr, pose: p.matrix() + at) {
            rec = nil
            lock.lock(); recorder = nil; lock.unlock()
            DispatchQueue.main.async { [weak self] in self?.stopSensorsIfIdle() }
            DispatchQueue.global(qos: .utility).async { r.finish() }
          }
        }
        if let s = spectrum.push(base + from, n, sr) {
          DispatchQueue.main.async { [weak self] in self?.sendEvent("onSpectrum", s) }
        }
        feedHiss(base + from, n, sr, middle)
        from += n
      }
    }
  }

  // MARK: - B. Stereo fallback (AVAudioEngine)

  private func startEngine() throws {
    stopEngine()
    let session = AVAudioSession.sharedInstance()
    try session.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker])
    try session.setActive(true)

    stereo = false
    if let mic = session.availableInputs?.first(where: { $0.portType == .builtInMic }) {
      try? session.setPreferredInput(mic)
      // Prefer the microphone on the camera side; fall back to the front one.
      let sources = mic.dataSources ?? []
      let ordered = sources.filter { $0.orientation == AVAudioSession.Orientation.back }
        + sources.filter { $0.orientation == AVAudioSession.Orientation.front }
      for src in ordered where (src.supportedPolarPatterns ?? []).contains(AVAudioSession.PolarPattern.stereo) {
        do {
          try src.setPreferredPolarPattern(AVAudioSession.PolarPattern.stereo)
          try mic.setPreferredDataSource(src)
          stereo = true
          break
        } catch {
          continue
        }
      }
    }
    if stereo {
      // Left/right of the recording follow the screen held upright (portrait).
      try? session.setPreferredInputOrientation(AVAudioSession.StereoOrientation.portrait)
      try? session.setPreferredInputNumberOfChannels(2)
    }

    let engine = AVAudioEngine()
    let input = engine.inputNode
    let format = input.outputFormat(forBus: 0)
    guard format.sampleRate > 0, format.channelCount > 0 else {
      throw NSError(domain: "StereoDirection", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "Το μικρόφωνο δεν είναι διαθέσιμο."])
    }
    sampleRate = format.sampleRate
    channels = Int(format.channelCount)
    stereo = stereo && channels >= 2
    resetFilters(band)

    input.installTap(onBus: 0, bufferSize: 2048, format: format) { [weak self] buffer, _ in
      self?.process(buffer)
    }
    engine.prepare()
    try engine.start()
    self.engine = engine
  }

  private func stopEngine() {
    if let an = analyzer {
      analysisQueue.async { an.completeAnalysis() }
      analyzer = nil
      analyzerRate = 0
    }
    guard let engine = engine else { return }
    engine.inputNode.removeTap(onBus: 0)
    engine.stop()
    self.engine = nil
    try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
  }

  private func resetFilters(_ b: (Double, Double)) {
    band = b
    hpL = Biquad.make(lowPass: false, freq: b.0, sampleRate: sampleRate)
    lpL = Biquad.make(lowPass: true, freq: b.1, sampleRate: sampleRate)
    hpR = hpL; lpR = lpL
  }

  // MARK: - Sound recognition

  private func feedRecognition(_ mono: UnsafePointer<Float>, _ n: Int, _ rate: Double) {
    if analyzer == nil || analyzerRate != rate {
      guard let fmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: 1, interleaved: false) else { return }
      do {
        let request = try SNClassifySoundRequest(classifierIdentifier: .version1)
        request.overlapFactor = 0.5
        let an = SNAudioStreamAnalyzer(format: fmt)
        soundObserver.onResult = { [weak self] id, confidence in
          let payload: [String: Any?] = ["id": id, "confidence": confidence]
          DispatchQueue.main.async { self?.sendEvent("onSound", payload) }
        }
        try an.add(request, withObserver: soundObserver)
        analyzer = an
        monoFormat = fmt
        analyzerRate = rate
        framePosition = 0
      } catch {
        analyzer = nil
        return
      }
    }
    guard let an = analyzer, let fmt = monoFormat,
          let copy = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: AVAudioFrameCount(n)),
          let dst = copy.floatChannelData else { return }
    copy.frameLength = AVAudioFrameCount(n)
    memcpy(dst[0], mono, n * MemoryLayout<Float>.size)
    let pos = framePosition
    framePosition += AVAudioFramePosition(n)
    analysisQueue.async { an.analyze(copy, atAudioFramePosition: pos) }
  }

  // MARK: - Stereo analysis (runs on the audio engine thread)

  private func process(_ buffer: AVAudioPCMBuffer) {
    guard let data = buffer.floatChannelData else { return }
    let n = Int(buffer.frameLength)
    if n < 256 { return }

    feedRecognition(data[0], n, sampleRate)
    if let s = spectrum.push(data[0], n, sampleRate) {
      DispatchQueue.main.async { [weak self] in self?.sendEvent("onSpectrum", s) }
    }

    lock.lock()
    if let b = pendingBand { pendingBand = nil; lock.unlock(); resetFilters(b) } else { lock.unlock() }

    if bufL.count != n {
      bufL = [Float](repeating: 0, count: n)
      bufR = [Float](repeating: 0, count: n)
    }
    let right = channels >= 2 ? data[1] : data[0]
    bufL.withUnsafeMutableBufferPointer { l in
      hpL.run(data[0], l.baseAddress!, n); lpL.run(l.baseAddress!, l.baseAddress!, n)
    }
    bufR.withUnsafeMutableBufferPointer { r in
      hpR.run(right, r.baseAddress!, n); lpR.run(r.baseAddress!, r.baseAddress!, n)
    }

    var eL: Float = 0, eR: Float = 0
    vDSP_svesq(bufL, 1, &eL, vDSP_Length(n))
    vDSP_svesq(bufR, 1, &eR, vDSP_Length(n))
    let level = 10 * log10(Double(eL + eR) / Double(2 * n) + 1e-12)
    let ild = 10 * log10((Double(eL) + 1e-12) / (Double(eR) + 1e-12))

    // Cross-correlation over ±maxLag samples.
    let maxLag = max(1, Int((maxLagSeconds * sampleRate).rounded(.up)))
    if corrVals.count != 2 * maxLag + 1 { corrVals = [Float](repeating: 0, count: 2 * maxLag + 1) }
    var best: Float = -.greatestFiniteMagnitude
    var bestLag = 0
    bufL.withUnsafeBufferPointer { lp in
      bufR.withUnsafeBufferPointer { rp in
        let l = lp.baseAddress!, r = rp.baseAddress!
        for lag in -maxLag...maxLag {
          var s: Float = 0
          let count = vDSP_Length(n - abs(lag))
          // lag > 0: the right channel is later than the left → the sound reached the left first.
          if lag >= 0 { vDSP_dotpr(l, 1, r + lag, 1, &s, count) } else { vDSP_dotpr(l - lag, 1, r, 1, &s, count) }
          corrVals[lag + maxLag] = s
          if s > best { best = s; bestLag = lag }
        }
      }
    }
    var lag = Double(bestLag)
    if bestLag > -maxLag && bestLag < maxLag {
      let y0 = corrVals[bestLag + maxLag - 1], y1 = corrVals[bestLag + maxLag], y2 = corrVals[bestLag + maxLag + 1]
      let d = y0 - 2 * y1 + y2
      if d < 0 { lag += Double(0.5 * (y0 - y2) / d) }
    }
    let corr = Double(best) / (Double(sqrt(eL * eR)) + 1e-12)

    // Noise floor: follows quiet moments quickly, loud moments slowly.
    noiseFloor = level < noiseFloor ? noiseFloor + (level - noiseFloor) * 0.3 : noiseFloor + 0.02
    let conf = stereo ? max(0, min(1, (level - noiseFloor - 3) / 12)) : 0

    // Angle: negative = left, positive = right.
    let ildAngle = -max(-1, min(1, ild / ildFull)) * 90
    let itdAngle = -asin(max(-1, min(1, lag / Double(maxLag)))) * 180 / Double.pi
    let angle = corr > 0.6 ? 0.6 * ildAngle + 0.4 * itdAngle : ildAngle

    var payload = currentPose().dict()
    payload["angle"] = angle
    payload["confidence"] = conf
    payload["level"] = level
    payload["ild"] = ild
    payload["itdMs"] = lag / sampleRate * 1000
    payload["correlation"] = corr
    payload["stereo"] = stereo
    DispatchQueue.main.async { [weak self] in
      self?.sendEvent("onDirection", payload)
    }
  }
}
