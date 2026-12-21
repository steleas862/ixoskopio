import ExpoModulesCore
import AVFoundation
import Accelerate
import CoreMotion
import SoundAnalysis
import UIKit
import simd

// Ηχοσκόπιο — direction engine.
//
// Two ways to hear direction, the best one available is used:
//  A. SPATIAL (iPhone 16 Pro and later, iOS 26+): all built-in microphones as 4-channel
//     First-Order Ambisonics (W omni + X front, Y left, Z up). The acoustic intensity
//     vector (W·X, W·Y, W·Z) points at the source in 3D, instantly: front/back and up/down too.
//     Event: "onSpatial" (~25/s).
//  B. STEREO fallback: AVAudioSession stereo polar pattern, left/right level and time difference.
//     Event: "onDirection" (~23/s).
// Plus:
//  • Motion (CoreMotion, gyro only): where the phone points, to pin the source in the room. "onMotion" (30/s).
//  • Sound type (SoundAnalysis): what is heard. "onSound" (~2/s).
//  • Spectrum (FFT): 48 bands + strongest tone, for tone lock. "onSpectrum" (~8/s).
//  • Camera: ScopePreviewView shows the back camera from the same capture session as the microphones.
//  • snapshot(): camera frame + target + readings, saved to Photos.

/// Where the phone points, in a room-fixed frame (z up, heading clockwise, arbitrary zero).
private struct Pose {
  var heading: Double = 0   // degrees, where the back camera points
  var pitch: Double = 0     // degrees, + = camera tilted up
  var right = simd_double3(1, 0, 0)    // screen right, in the room frame
  var up = simd_double3(0, 0, 1)       // screen up, in the room frame
  var forward = simd_double3(0, 1, 0)  // back camera, in the room frame
  var valid = false

  func dict() -> [String: Any?] {
    [
      "heading": heading, "pitch": pitch,
      "axisX": right.x, "axisY": right.y,
      "rx": right.x, "ry": right.y, "rz": right.z,
      "ux": up.x, "uy": up.y, "uz": up.z,
      "fx": forward.x, "fy": forward.y, "fz": forward.z,
      "poseValid": valid
    ]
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
  private var band: (Double, Double) = (150, 10000)
  private var pendingBand: (Double, Double)?
  private var pendingSpatialBand: (Double, Double)?
  private let lock = NSLock()

  // ---------- spatial ----------
  private var spatial = false
  private var spHP = [Biquad](repeating: Biquad(), count: 4)
  private var spLP = [Biquad](repeating: Biquad(), count: 4)
  private var spRate: Double = 0
  private var spBuf: [[Float]] = [[], [], [], []]
  private var spIx = 0.0, spIy = 0.0, spIz = 0.0, spEw = 0.0, spEd = 0.0, spN = 0
  private var spNoise: Double = -60

  // ---------- spectrum ----------
  private let spectrum = SpectrumMeter()

  // ---------- motion ----------
  private let motion = CMMotionManager()
  private let motionQueue: OperationQueue = {
    let q = OperationQueue(); q.maxConcurrentOperationCount = 1; q.name = "ixoskopio.motion"; return q
  }()
  private var pose = Pose()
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

  public func definition() -> ModuleDefinition {
    Name("StereoDirection")

    Events("onDirection", "onSpatial", "onMotion", "onSound", "onSpectrum")

    View(ScopePreviewView.self) {}

    // wantSpatial: use all microphones (4-channel spatial) when the iPhone supports it; false forces stereo.
    AsyncFunction("start") { (wantSpatial: Bool?, promise: Promise) in
      self.startMotion()
      let hub = CaptureHub.shared
      hub.onFOA = { [weak self] ch, n, sr in self?.processSpatial(ch, n, sr) }
      hub.start(wantSpatial: wantSpatial ?? true) { spatial in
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
          "recognition": true
        ]
        promise.resolve(result)
      }
    }

    AsyncFunction("stop") {
      CaptureHub.shared.stop()
      self.stopEngine()
      self.motion.stopDeviceMotionUpdates()
    }

    Function("setBand") { (low: Double, high: Double) in
      self.lock.lock()
      self.pendingBand = (low, high)
      self.pendingSpatialBand = (low, high)
      self.lock.unlock()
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
      CaptureHub.shared.stop()
      self.stopEngine()
      self.motion.stopDeviceMotionUpdates()
    }
  }

  // MARK: - Motion

  private func startMotion() {
    guard motion.isDeviceMotionAvailable, !motion.isDeviceMotionActive else { return }
    motion.deviceMotionUpdateInterval = 1.0 / 60.0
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

    let p = Pose(heading: heading, pitch: pitch, right: right, up: up, forward: forward, valid: true)
    poseLock.lock(); pose = p; poseLock.unlock()

    let now = ProcessInfo.processInfo.systemUptime
    if now - lastMotionEmit >= 1.0 / 30.0 {
      lastMotionEmit = now
      let payload = p.dict()
      DispatchQueue.main.async { [weak self] in self?.sendEvent("onMotion", payload) }
    }
  }

  private func currentPose() -> Pose {
    poseLock.lock(); defer { poseLock.unlock() }
    return pose
  }

  // MARK: - A. Spatial (FOA) analysis — runs on the capture audio queue

  private func processSpatial(_ ch: [UnsafePointer<Float>], _ n: Int, _ sr: Double) {
    lock.lock()
    let newBand = pendingSpatialBand
    pendingSpatialBand = nil
    lock.unlock()
    if let b = newBand { band = b }
    if newBand != nil || sr != spRate {
      spRate = sr
      for c in 0..<4 {
        spHP[c] = Biquad.make(lowPass: false, freq: band.0, sampleRate: sr)
        spLP[c] = Biquad.make(lowPass: true, freq: band.1, sampleRate: sr)
      }
    }
    for c in 0..<4 where spBuf[c].count < n { spBuf[c] = [Float](repeating: 0, count: n) }
    for c in 0..<4 {
      spBuf[c].withUnsafeMutableBufferPointer { p in
        spHP[c].run(ch[c], p.baseAddress!, n)
        spLP[c].run(p.baseAddress!, p.baseAddress!, n)
      }
    }

    // channel order W, Y, Z, X
    let len = vDSP_Length(n)
    var ww: Float = 0, wy: Float = 0, wz: Float = 0, wx: Float = 0, yy: Float = 0, zz: Float = 0, xx: Float = 0
    vDSP_svesq(spBuf[0], 1, &ww, len)
    vDSP_dotpr(spBuf[0], 1, spBuf[1], 1, &wy, len)
    vDSP_dotpr(spBuf[0], 1, spBuf[2], 1, &wz, len)
    vDSP_dotpr(spBuf[0], 1, spBuf[3], 1, &wx, len)
    vDSP_svesq(spBuf[1], 1, &yy, len)
    vDSP_svesq(spBuf[2], 1, &zz, len)
    vDSP_svesq(spBuf[3], 1, &xx, len)
    spIx += Double(wx); spIy += Double(wy); spIz += Double(wz)
    spEw += Double(ww); spEd += Double(xx + yy + zz); spN += n

    // the omni channel W, unfiltered: sound type + spectrum
    feedRecognition(ch[0], n, sr)
    if let s = spectrum.push(ch[0], n, sr) {
      DispatchQueue.main.async { [weak self] in self?.sendEvent("onSpectrum", s) }
    }

    if Double(spN) < 0.04 * sr { return }  // one reading every ~40 ms

    let i = (spIx * spIx + spIy * spIy + spIz * spIz).squareRoot()
    let level = 10 * log10(spEw / Double(spN) + 1e-12)
    // 1 = a single clear source, 0 = sound coming from everywhere (echoes, noise)
    let directness = max(0, min(1, i / ((spEw * spEd).squareRoot() + 1e-12)))
    spNoise = level < spNoise ? spNoise + (level - spNoise) * 0.3 : spNoise + 0.02
    let loud = max(0, min(1, (level - spNoise - 3) / 12))
    let inv = i > 0 ? 1 / i : 0
    var payload = currentPose().dict()
    payload["x"] = spIx * inv   // front
    payload["y"] = spIy * inv   // left
    payload["z"] = spIz * inv   // up
    payload["directness"] = directness
    payload["level"] = level
    payload["confidence"] = loud * directness
    spIx = 0; spIy = 0; spIz = 0; spEw = 0; spEd = 0; spN = 0
    DispatchQueue.main.async { [weak self] in self?.sendEvent("onSpatial", payload) }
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
