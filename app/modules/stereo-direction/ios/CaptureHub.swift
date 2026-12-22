import ARKit
import AVFoundation
import CoreMedia
import CoreImage
import UIKit

/// Camera, LiDAR, position and microphones for the whole app. Two ways to run:
///  • AR (best): ARKit gives the picture, where the phone is in the room and the LiDAR depth, while a separate
///    audio-only capture session gives the built-in microphone array as 4-channel First-Order Ambisonics.
///    Apple doesn't document that the two can run together; it was measured on an iPhone 18 Pro (iOS 27.3).
///  • Camera: one AVCaptureSession with camera, LiDAR and microphones. No position in the room.
///
/// FOA channels arrive in ACN order: 0 = W (omni), 1 = Y (left), 2 = Z (up), 3 = X (front).
final class CaptureHub: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, AVCaptureVideoDataOutputSampleBufferDelegate, AVCaptureDepthDataOutputDelegate, ARSessionDelegate {
  static let shared = CaptureHub()

  let session = AVCaptureSession()
  private let sessionQueue = DispatchQueue(label: "ixoskopio.session")
  /// Everything heard is worked on here, whichever way it was recorded.
  let audioQueue = DispatchQueue(label: "ixoskopio.foa")
  private let videoQueue = DispatchQueue(label: "ixoskopio.video")
  private let depthQueue = DispatchQueue(label: "ixoskopio.depth")
  private let videoOutput = AVCaptureVideoDataOutput()
  private let depthOutput = AVCaptureDepthDataOutput()
  private let ciContext = CIContext()
  private var frameRequests: [Int: (UIImage?) -> Void] = [:]
  private var frameRequestId = 0
  private let frameLock = NSLock()
  private var configuredFor: String?
  private(set) var spatial = false
  private(set) var lidar = false
  /// Field of view of the picture's long side (degrees) and its long/short ratio.
  private(set) var longFov: Double = 0
  private(set) var aspect: Double = 16.0 / 9.0
  private var depthData: AVDepthData?

  // AR mode
  let ar = ARSession()
  private(set) var usingAR = false
  private let arAudio = AVCaptureSession()
  private var arAudioReady: Bool?
  private var lent = false       // leak mode has the microphone; session queue only
  private let arQueue = DispatchQueue(label: "ixoskopio.ar")
  private var arDepth: (map: CVPixelBuffer, k: simd_float3x3, size: CGSize)?
  /// The camera's transform, whether ARKit knows its position, and when (same clock as the motion sensors).
  var onArPose: ((simd_float4x4, Bool, TimeInterval) -> Void)?
  /// The room's zero point moved: everything remembered about places is void.
  var onArReset: (() -> Void)?
  static let modeChanged = Notification.Name("ixoskopio.modeChanged")
  private let depthLock = NSLock()

  /// Called on the audio queue with the four FOA channels (W, Y, Z, X), frame count, sample rate and
  /// when the middle of the buffer was heard (seconds, same clock as the motion sensors).
  var onFOA: (([UnsafePointer<Float>], Int, Double, Double) -> Void)?

  private var chans: [[Float]] = [[], [], [], []]

  /// Starts camera and sensors; the spatial microphones, the LiDAR and ARKit when wanted and available.
  func start(wantSpatial: Bool, wantLidar: Bool, wantAR: Bool, done: @escaping (Bool) -> Void) {
    sessionQueue.async {
      self.lent = false
      if wantAR && wantSpatial && ARWorldTrackingConfiguration.isSupported && self.prepareArAudio() {
        if self.session.isRunning { self.session.stopRunning() }
        self.startAR()
        // ARKit first, microphones a moment later: that order is the one that was tested.
        self.sessionQueue.asyncAfter(deadline: .now() + 1.0) {
          if !self.usingAR { done(false); return }
          if !self.lent && !self.arAudio.isRunning { self.arAudio.startRunning() }
          done(true)
        }
        return
      }
      self.stopAR()
      let key = "\(wantSpatial)-\(wantLidar)"
      if self.configuredFor != key {
        self.configure(wantSpatial: wantSpatial, wantLidar: wantLidar)
        self.configuredFor = key
      }
      if !self.session.isRunning { self.session.startRunning() }
      done(self.spatial)
    }
  }

  func stop(before: (() -> Void)? = nil, done: (() -> Void)? = nil) {
    sessionQueue.async {
      before?()
      self.lent = false
      self.stopAR()
      if self.session.isRunning { self.session.stopRunning() }
      done?()
    }
  }

  // MARK: - Lending the microphone to leak mode

  /// The 4-channel session lets go of the microphones while ARKit keeps running. `work` gets false when that is not
  /// possible (camera and microphones share one session).
  func lendMicrophone(_ work: @escaping (Bool) -> Void) {
    sessionQueue.async {
      guard self.usingAR, self.arAudioReady == true else { work(false); return }
      self.lent = true
      if self.arAudio.isRunning { self.arAudio.stopRunning() }
      work(true)
    }
  }

  /// `letGo` stops whatever used the microphone; then the 4 channels start again.
  func takeMicrophoneBack(_ letGo: @escaping () -> Void, _ done: @escaping () -> Void) {
    sessionQueue.async {
      letGo()
      if self.lent {
        self.lent = false
        if self.usingAR && !self.arAudio.isRunning { self.arAudio.startRunning() }
      }
      done()
    }
  }

  func onSessionQueue(_ work: @escaping () -> Void) { sessionQueue.async(execute: work) }

  // MARK: - AR mode

  private func setUsingAR(_ on: Bool) {
    if usingAR == on { return }
    usingAR = on
    DispatchQueue.main.async { NotificationCenter.default.post(name: CaptureHub.modeChanged, object: nil) }
  }

  private func startAR() {
    let config = ARWorldTrackingConfiguration()
    config.worldAlignment = .gravity
    let hasDepth = ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth)
    if hasDepth { config.frameSemantics.insert(.sceneDepth) }
    lidar = hasDepth
    spatial = true
    ar.delegate = self
    ar.delegateQueue = arQueue
    onArReset?()
    ar.run(config, options: [.resetTracking, .removeExistingAnchors])
    setUsingAR(true)
  }

  private func stopAR() {
    if arAudio.isRunning { arAudio.stopRunning() }
    if !usingAR { return }
    ar.pause()
    setUsingAR(false)
    depthLock.lock(); arDepth = nil; depthLock.unlock()
  }

  /// Audio-only session with the 4 channels. False when this iPhone or iOS can't.
  private func prepareArAudio() -> Bool {
    if let ready = arAudioReady { return ready }
    var ok = false
    if #available(iOS 26.0, *) {
      arAudio.beginConfiguration()
      if let mic = AVCaptureDevice.default(for: .audio), let input = try? AVCaptureDeviceInput(device: mic),
         input.isMultichannelAudioModeSupported(.firstOrderAmbisonics), arAudio.canAddInput(input) {
        input.multichannelAudioMode = .firstOrderAmbisonics
        if input.isWindNoiseRemovalSupported { input.isWindNoiseRemovalEnabled = false }
        arAudio.addInput(input)
        let output = AVCaptureAudioDataOutput()
        output.spatialAudioChannelLayoutTag = kAudioChannelLayoutTag_HOA_ACN_SN3D | 4
        if arAudio.canAddOutput(output) {
          arAudio.addOutput(output)
          output.setSampleBufferDelegate(self, queue: audioQueue)
          ok = true
        } else {
          arAudio.removeInput(input)
        }
      }
      arAudio.commitConfiguration()
    }
    arAudioReady = ok
    return ok
  }

  func session(_ session: ARSession, didUpdate frame: ARFrame) {
    let size = frame.camera.imageResolution
    let k = frame.camera.intrinsics
    if size.height > 0 && k.columns.0.x > 0 {
      aspect = Double(size.width / size.height)
      longFov = 2 * atan(Double(size.width) / 2 / Double(k.columns.0.x)) * 180 / Double.pi
    }
    if let map = frame.sceneDepth?.depthMap {
      depthLock.lock(); arDepth = (map: map, k: k, size: size); depthLock.unlock()
    }
    var placed = false
    if case .normal = frame.camera.trackingState { placed = true }
    onArPose?(frame.camera.transform, placed, frame.timestamp)
    // capturedImage lies on its side, the way the sensor sits in the phone
    deliverFrame { CIImage(cvPixelBuffer: frame.capturedImage).oriented(.right) }
  }

  func sessionInterruptionEnded(_ session: ARSession) { onArReset?() }

  /// Camera + LiDAR as one device. The video format must be one that carries depth.
  private func addLidarCamera() -> Bool {
    guard let cam = AVCaptureDevice.default(.builtInLiDARDepthCamera, for: .video, position: .back) else { return false }
    let usable = cam.formats.filter { f in
      !f.isVideoBinned && f.supportedDepthDataFormats.contains(where: { d in
        CMFormatDescriptionGetMediaSubType(d.formatDescription) == kCVPixelFormatType_DepthFloat16
      })
    }
    let width: (AVCaptureDevice.Format) -> Int32 = { CMVideoFormatDescriptionGetDimensions($0.formatDescription).width }
    guard let format = usable.last(where: { width($0) == 1920 }) ?? usable.min(by: { width($0) < width($1) }),
          let depthFormat = format.supportedDepthDataFormats.last(where: { d in
            CMFormatDescriptionGetMediaSubType(d.formatDescription) == kCVPixelFormatType_DepthFloat16
          }),
          let input = try? AVCaptureDeviceInput(device: cam) else { return false }
    session.sessionPreset = .inputPriority
    guard session.canAddInput(input) else { return false }
    session.addInput(input)
    do {
      try cam.lockForConfiguration()
      cam.activeFormat = format
      cam.activeDepthDataFormat = depthFormat
      cam.unlockForConfiguration()
    } catch {
      session.removeInput(input)
      return false
    }
    guard session.canAddOutput(depthOutput) else { session.removeInput(input); return false }
    session.addOutput(depthOutput)
    depthOutput.isFilteringEnabled = true
    depthOutput.alwaysDiscardsLateDepthData = true
    depthOutput.setDelegate(self, callbackQueue: depthQueue)
    readOptics(cam)
    return true
  }

  private func readOptics(_ cam: AVCaptureDevice) {
    let d = CMVideoFormatDescriptionGetDimensions(cam.activeFormat.formatDescription)
    if d.width > 0 && d.height > 0 { aspect = Double(d.width) / Double(d.height) }
    longFov = Double(cam.activeFormat.videoFieldOfView)
  }

  private func configure(wantSpatial: Bool, wantLidar: Bool) {
    session.beginConfiguration()
    for input in session.inputs { session.removeInput(input) }
    for output in session.outputs { session.removeOutput(output) }
    depthLock.lock(); depthData = nil; depthLock.unlock()

    lidar = wantLidar && addLidarCamera()
    if !lidar {
      if session.canSetSessionPreset(.hd1280x720) { session.sessionPreset = .hd1280x720 }
      if let cam = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
         let input = try? AVCaptureDeviceInput(device: cam),
         session.canAddInput(input) {
        session.addInput(input)
        readOptics(cam)
      }
    }

    // Frames for the "finding photo" (only converted when one is asked for).
    videoOutput.alwaysDiscardsLateVideoFrames = true
    videoOutput.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
    if session.canAddOutput(videoOutput) {
      session.addOutput(videoOutput)
      videoOutput.setSampleBufferDelegate(self, queue: videoQueue)
      if let conn = videoOutput.connection(with: .video) {
        if #available(iOS 17.0, *) {
          if conn.isVideoRotationAngleSupported(90) { conn.videoRotationAngle = 90 }
        } else if conn.isVideoOrientationSupported {
          conn.videoOrientation = .portrait
        }
        // Stabilisation moves the picture by itself, which would shift the target.
        if conn.isVideoStabilizationSupported { conn.preferredVideoStabilizationMode = .off }
      }
    }

    spatial = false
    if wantSpatial, #available(iOS 26.0, *) {
      if let mic = AVCaptureDevice.default(for: .audio),
         let input = try? AVCaptureDeviceInput(device: mic),
         input.isMultichannelAudioModeSupported(.firstOrderAmbisonics) {
        input.multichannelAudioMode = .firstOrderAmbisonics
        // The wind filter changes the sound; indoors it only gets in the way.
        if input.isWindNoiseRemovalSupported { input.isWindNoiseRemovalEnabled = false }
        if session.canAddInput(input) {
          session.addInput(input)
          let output = AVCaptureAudioDataOutput()
          // A single audio data output on an FOA input must ask for either FOA or stereo.
          output.spatialAudioChannelLayoutTag = kAudioChannelLayoutTag_HOA_ACN_SN3D | 4
          if session.canAddOutput(output) {
            session.addOutput(output)
            output.setSampleBufferDelegate(self, queue: audioQueue)
            spatial = true
          } else {
            session.removeInput(input)
          }
        }
      }
    }
    session.commitConfiguration()
  }

  // MARK: - Camera frames

  /// Next camera frame as an upright image (nil if the camera isn't running).
  func requestFrame(_ done: @escaping (UIImage?) -> Void) {
    frameLock.lock()
    frameRequestId += 1
    let id = frameRequestId
    frameRequests[id] = done
    frameLock.unlock()
    videoQueue.asyncAfter(deadline: .now() + 2) { [weak self] in
      guard let self = self else { return }
      self.frameLock.lock()
      let stale = self.frameRequests.removeValue(forKey: id)
      self.frameLock.unlock()
      stale?(nil)
    }
  }

  // MARK: - LiDAR

  func depthDataOutput(_ output: AVCaptureDepthDataOutput, didOutput depthData: AVDepthData,
                       timestamp: CMTime, connection: AVCaptureConnection) {
    depthLock.lock()
    self.depthData = depthData
    depthLock.unlock()
  }

  /// Metres to the surface in a direction given in phone axes (x screen right, y screen up, z towards you).
  /// nil when it is outside the picture or the LiDAR has no answer there (more than about 5 m away).
  func distance(x: Double, y: Double, z: Double) -> Double? {
    depthLock.lock()
    let latest = depthData
    let fromAR = arDepth
    depthLock.unlock()
    let forward = -z
    guard lidar, forward > 0.3 else { return nil }
    if usingAR {
      guard let d = fromAR, d.size.width > 0, d.size.height > 0 else { return nil }
      let u = (Double(d.k.columns.2.x) + Double(d.k.columns.0.x) * (-y) / forward) / Double(d.size.width)
      let v = (Double(d.k.columns.2.y) + Double(d.k.columns.1.y) * (-x) / forward) / Double(d.size.height)
      return depth(in: d.map, u: u, v: v).map { $0 / forward }
    }
    guard let latest = latest else { return nil }

    // The depth picture is sideways (sensor position): its right is the phone's bottom, its down is the phone's left.
    var u = 0.0, v = 0.0
    if let cal = latest.cameraCalibrationData {
      let k = cal.intrinsicMatrix
      let ref = cal.intrinsicMatrixReferenceDimensions
      guard ref.width > 0, ref.height > 0 else { return nil }
      u = (Double(k.columns.2.x) + Double(k.columns.0.x) * (-y) / forward) / Double(ref.width)
      v = (Double(k.columns.2.y) + Double(k.columns.1.y) * (-x) / forward) / Double(ref.height)
    } else {
      guard longFov > 0 else { return nil }
      let f = 0.5 / tan(longFov / 2 * Double.pi / 180)
      u = 0.5 + f * (-y) / forward
      v = 0.5 + f * aspect * (-x) / forward
    }
    // depth is measured along the camera axis; along the slanted line of sight it is longer
    let map = latest.converting(toDepthDataType: kCVPixelFormatType_DepthFloat32).depthDataMap
    return depth(in: map, u: u, v: v).map { $0 / forward }
  }

  /// Middle value of a small patch of a 32-bit depth picture; u, v from 0 to 1.
  private func depth(in map: CVPixelBuffer, u: Double, v: Double) -> Double? {
    guard u > 0.01, u < 0.99, v > 0.01, v < 0.99 else { return nil }
    CVPixelBufferLockBaseAddress(map, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(map, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddress(map) else { return nil }
    let w = CVPixelBufferGetWidth(map), h = CVPixelBufferGetHeight(map), rowBytes = CVPixelBufferGetBytesPerRow(map)
    let cx = Int(u * Double(w)), cy = Int(v * Double(h)), reach = max(2, w / 60)
    var found: [Float] = []
    for row in max(0, cy - reach)...min(h - 1, cy + reach) {
      let line = base.advanced(by: row * rowBytes).assumingMemoryBound(to: Float32.self)
      for col in max(0, cx - reach)...min(w - 1, cx + reach) {
        let d = line[col]
        if d.isFinite && d > 0.1 && d < 8 { found.append(d) }
      }
    }
    guard found.count > 8 else { return nil }
    found.sort()
    return Double(found[found.count / 2])
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    if output === videoOutput {
      handleVideo(sampleBuffer)
    } else {
      handleAudio(sampleBuffer)
    }
  }

  private func handleVideo(_ sampleBuffer: CMSampleBuffer) {
    deliverFrame { CMSampleBufferGetImageBuffer(sampleBuffer).map { CIImage(cvPixelBuffer: $0) } }
  }

  /// Hands the picture to whoever asked for one. Costs nothing when nobody did.
  private func deliverFrame(_ picture: () -> CIImage?) {
    frameLock.lock()
    let waiting = Array(frameRequests.values)
    frameRequests.removeAll()
    frameLock.unlock()
    if waiting.isEmpty { return }
    var image: UIImage?
    if let ci = picture(), let cg = ciContext.createCGImage(ci, from: ci.extent) { image = UIImage(cgImage: cg) }
    for done in waiting { done(image) }
  }

  // MARK: - FOA buffers → four float arrays

  private func handleAudio(_ sampleBuffer: CMSampleBuffer) {
    guard let desc = CMSampleBufferGetFormatDescription(sampleBuffer),
          let asbdPtr = CMAudioFormatDescriptionGetStreamBasicDescription(desc) else { return }
    let asbd = asbdPtr.pointee
    let frames = CMSampleBufferGetNumSamples(sampleBuffer)
    let channelCount = Int(asbd.mChannelsPerFrame)
    guard frames > 0, channelCount >= 4 else { return }

    var sizeNeeded = 0
    _ = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
      sampleBuffer, bufferListSizeNeededOut: &sizeNeeded, bufferListOut: nil, bufferListSize: 0,
      blockBufferAllocator: nil, blockBufferMemoryAllocator: nil, flags: 0, blockBufferOut: nil)
    guard sizeNeeded > 0 else { return }
    let raw = UnsafeMutableRawPointer.allocate(byteCount: sizeNeeded, alignment: 16)
    defer { raw.deallocate() }
    let ablPtr = raw.bindMemory(to: AudioBufferList.self, capacity: 1)
    var block: CMBlockBuffer?
    let status = CMSampleBufferGetAudioBufferListWithRetainedBlockBuffer(
      sampleBuffer, bufferListSizeNeededOut: nil, bufferListOut: ablPtr, bufferListSize: sizeNeeded,
      blockBufferAllocator: nil, blockBufferMemoryAllocator: nil,
      flags: UInt32(kCMSampleBufferFlag_AudioBufferList_Assure16ByteAlignment), blockBufferOut: &block)
    guard status == noErr else { return }
    let abl = UnsafeMutableAudioBufferListPointer(ablPtr)

    let isFloat = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0
    let nonInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) != 0
    let bits = Int(asbd.mBitsPerChannel)
    guard (isFloat && bits == 32) || (!isFloat && (bits == 16 || bits == 32)) else { return }
    if nonInterleaved && abl.count < 4 { return }
    if !nonInterleaved && abl.count < 1 { return }

    for c in 0..<4 where chans[c].count < frames { chans[c] = [Float](repeating: 0, count: frames) }

    for c in 0..<4 {
      let buf = nonInterleaved ? abl[c] : abl[0]
      guard let base = buf.mData else { return }
      let stride = nonInterleaved ? 1 : channelCount
      let offset = nonInterleaved ? 0 : c
      chans[c].withUnsafeMutableBufferPointer { dst in
        if isFloat {
          let src = base.assumingMemoryBound(to: Float.self)
          for i in 0..<frames { dst[i] = src[i * stride + offset] }
        } else if bits == 16 {
          let src = base.assumingMemoryBound(to: Int16.self)
          for i in 0..<frames { dst[i] = Float(src[i * stride + offset]) / 32768 }
        } else {
          let src = base.assumingMemoryBound(to: Int32.self)
          for i in 0..<frames { dst[i] = Float(src[i * stride + offset]) / 2147483648 }
        }
      }
    }

    guard let handler = onFOA else { return }
    // When was this heard? Time since capture, on the session's own clock.
    var age = 0.03
    if let clock = (usingAR ? arAudio : session).synchronizationClock {
      let a = CMTimeGetSeconds(CMClockGetTime(clock)) - CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sampleBuffer))
      if a.isFinite && a > 0 && a < 0.5 { age = a }
    }
    let heardAt = ProcessInfo.processInfo.systemUptime - age + Double(frames) / asbd.mSampleRate / 2
    chans[0].withUnsafeBufferPointer { w in
      chans[1].withUnsafeBufferPointer { y in
        chans[2].withUnsafeBufferPointer { z in
          chans[3].withUnsafeBufferPointer { x in
            handler([w.baseAddress!, y.baseAddress!, z.baseAddress!, x.baseAddress!], frames, asbd.mSampleRate, heardAt)
          }
        }
      }
    }
  }
}
