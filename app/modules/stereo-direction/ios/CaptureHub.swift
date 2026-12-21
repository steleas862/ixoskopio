import AVFoundation
import CoreMedia
import CoreImage
import UIKit

/// One AVCaptureSession for the whole app: the back camera (shown by ScopePreviewView) and,
/// on iPhones that support Spatial Audio capture (iPhone 16 Pro and later, iOS 26+), the
/// built-in microphone array as 4-channel First-Order Ambisonics (all microphones together).
///
/// FOA channels arrive in ACN order: 0 = W (omni), 1 = Y (left), 2 = Z (up), 3 = X (front).
final class CaptureHub: NSObject, AVCaptureAudioDataOutputSampleBufferDelegate, AVCaptureVideoDataOutputSampleBufferDelegate {
  static let shared = CaptureHub()

  let session = AVCaptureSession()
  private let sessionQueue = DispatchQueue(label: "ixoskopio.session")
  private let audioQueue = DispatchQueue(label: "ixoskopio.foa")
  private let videoQueue = DispatchQueue(label: "ixoskopio.video")
  private let videoOutput = AVCaptureVideoDataOutput()
  private let ciContext = CIContext()
  private var frameRequest: ((UIImage?) -> Void)?
  private let frameLock = NSLock()
  private var configuredFor: Bool?
  private(set) var spatial = false

  /// Called on the audio queue with the four FOA channels (W, Y, Z, X), frame count and sample rate.
  var onFOA: (([UnsafePointer<Float>], Int, Double) -> Void)?

  private var chans: [[Float]] = [[], [], [], []]

  /// Starts the camera (and the spatial microphones when available). Calls back with `spatial`.
  func start(wantSpatial: Bool, done: @escaping (Bool) -> Void) {
    sessionQueue.async {
      if self.configuredFor != wantSpatial {
        self.configure(wantSpatial: wantSpatial)
        self.configuredFor = wantSpatial
      }
      if !self.session.isRunning { self.session.startRunning() }
      done(self.spatial)
    }
  }

  func stop() {
    sessionQueue.async {
      if self.session.isRunning { self.session.stopRunning() }
    }
  }

  private func configure(wantSpatial: Bool) {
    session.beginConfiguration()
    for input in session.inputs { session.removeInput(input) }
    for output in session.outputs { session.removeOutput(output) }
    if session.canSetSessionPreset(.hd1280x720) { session.sessionPreset = .hd1280x720 }

    if let cam = AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back),
       let input = try? AVCaptureDeviceInput(device: cam),
       session.canAddInput(input) {
      session.addInput(input)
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
      }
    }

    spatial = false
    if wantSpatial, #available(iOS 26.0, *) {
      if let mic = AVCaptureDevice.default(for: .audio),
         let input = try? AVCaptureDeviceInput(device: mic),
         input.isMultichannelAudioModeSupported(.firstOrderAmbisonics) {
        input.multichannelAudioMode = .firstOrderAmbisonics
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

  /// Next camera frame as an upright image (nil if the camera isn't running).
  func requestFrame(_ done: @escaping (UIImage?) -> Void) {
    frameLock.lock()
    let previous = frameRequest
    frameRequest = done
    frameLock.unlock()
    previous?(nil)
    videoQueue.asyncAfter(deadline: .now() + 2) { [weak self] in
      guard let self = self else { return }
      self.frameLock.lock()
      let stale = self.frameRequest
      self.frameRequest = nil
      self.frameLock.unlock()
      stale?(nil)
    }
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    if output === videoOutput {
      handleVideo(sampleBuffer)
    } else {
      handleAudio(sampleBuffer)
    }
  }

  private func handleVideo(_ sampleBuffer: CMSampleBuffer) {
    frameLock.lock()
    let request = frameRequest
    frameRequest = nil
    frameLock.unlock()
    guard let done = request else { return }
    guard let pixels = CMSampleBufferGetImageBuffer(sampleBuffer) else { done(nil); return }
    let image = CIImage(cvPixelBuffer: pixels)
    guard let cg = ciContext.createCGImage(image, from: image.extent) else { done(nil); return }
    done(UIImage(cgImage: cg))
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
    chans[0].withUnsafeBufferPointer { w in
      chans[1].withUnsafeBufferPointer { y in
        chans[2].withUnsafeBufferPointer { z in
          chans[3].withUnsafeBufferPointer { x in
            handler([w.baseAddress!, y.baseAddress!, z.baseAddress!, x.baseAddress!], frames, asbd.mSampleRate)
          }
        }
      }
    }
  }
}
