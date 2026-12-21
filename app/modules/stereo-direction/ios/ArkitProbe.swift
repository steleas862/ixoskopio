import ARKit
import AVFoundation

/// Answers one question on the real phone: can ARKit (position in the room, LiDAR map) run at the same time
/// as the 4-channel microphones? Apple doesn't document it. If yes, the next version can build a 3D map
/// while you walk. Run it with the normal capture session stopped.
final class ArkitProbe: NSObject, ARSessionDelegate, AVCaptureAudioDataOutputSampleBufferDelegate {
  private let ar = ARSession()
  private let audio = AVCaptureSession()
  private let queue = DispatchQueue(label: "ixoskopio.probe")
  private var frames = 0
  private var framesWithAudio = 0
  private var tracked = 0
  private var depthFrames = 0
  private var buffers = 0
  private var channels = 0
  private var problems: [String] = []

  func run(done: @escaping ([String: Any]) -> Void) {
    guard ARWorldTrackingConfiguration.isSupported else {
      done(["ok": false, "problems": ["ARKit not supported"]])
      return
    }
    let config = ARWorldTrackingConfiguration()
    if ARWorldTrackingConfiguration.supportsFrameSemantics(.sceneDepth) { config.frameSemantics.insert(.sceneDepth) }
    ar.delegate = self
    ar.delegateQueue = queue
    ar.run(config)
    queue.asyncAfter(deadline: .now() + 2) { self.startAudio() }
    queue.asyncAfter(deadline: .now() + 7) {
      self.ar.pause()
      if self.audio.isRunning { self.audio.stopRunning() }
      let ok = self.buffers > 50 && self.channels >= 4 && self.framesWithAudio > 90
      done([
        "ok": ok, "frames": self.frames, "framesWithAudio": self.framesWithAudio, "tracked": self.tracked,
        "depthFrames": self.depthFrames, "buffers": self.buffers, "channels": self.channels, "problems": self.problems
      ])
    }
  }

  private func startAudio() {
    guard #available(iOS 26.0, *) else { problems.append("iOS < 26"); return }
    audio.beginConfiguration()
    if let mic = AVCaptureDevice.default(for: .audio), let input = try? AVCaptureDeviceInput(device: mic),
       input.isMultichannelAudioModeSupported(.firstOrderAmbisonics), audio.canAddInput(input) {
      input.multichannelAudioMode = .firstOrderAmbisonics
      audio.addInput(input)
      let output = AVCaptureAudioDataOutput()
      output.spatialAudioChannelLayoutTag = kAudioChannelLayoutTag_HOA_ACN_SN3D | 4
      if audio.canAddOutput(output) {
        audio.addOutput(output)
        output.setSampleBufferDelegate(self, queue: queue)
      } else { problems.append("no audio output") }
    } else { problems.append("no spatial microphone") }
    audio.commitConfiguration()
    audio.startRunning()
  }

  func captureOutput(_ output: AVCaptureOutput, didOutput sampleBuffer: CMSampleBuffer, from connection: AVCaptureConnection) {
    buffers += 1
    if let desc = CMSampleBufferGetFormatDescription(sampleBuffer),
       let asbd = CMAudioFormatDescriptionGetStreamBasicDescription(desc) {
      channels = Int(asbd.pointee.mChannelsPerFrame)
    }
  }

  func session(_ session: ARSession, didUpdate frame: ARFrame) {
    frames += 1
    if buffers > 0 { framesWithAudio += 1 }
    if case .normal = frame.camera.trackingState { tracked += 1 }
    if frame.sceneDepth != nil { depthFrames += 1 }
  }

  func session(_ session: ARSession, didFailWithError error: Error) { problems.append("ARKit: \(error.localizedDescription)") }
  func sessionWasInterrupted(_ session: ARSession) { problems.append("ARKit interrupted") }
}
