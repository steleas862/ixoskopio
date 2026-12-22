import AVFoundation
import AudioToolbox
import CoreHaptics
import Foundation

/// Touch and sound of the keys and instruments. The sounds are system sounds, so they follow the phone's silent switch
/// and are allowed while the microphones are recording.
final class Feel {
  static let shared = Feel()

  private let queue = DispatchQueue(label: "ixoskopio.feel", qos: .userInteractive)
  private var engine: CHHapticEngine?
  private var running = false
  private var wanted = false
  private var sounds: [String: SystemSoundID] = [:]
  private let able = CHHapticEngine.capabilitiesForHardware().supportsHaptics

  /// While the microphones record, iOS silences taps and system sounds unless it is asked not to. And it forgets that it
  /// was asked every time a microphone is added to a capture session (that is why MK-8 was mute), so: ask again after
  /// every start, and look before every play.
  private func allow(force: Bool) {
    let session = AVAudioSession.sharedInstance()
    if force || !session.allowHapticsAndSystemSoundsDuringRecording {
      try? session.setAllowHapticsAndSystemSoundsDuringRecording(true)
    }
  }

  /// The capture session is up.
  func recordingStarted() {
    for wait in [0.0, 0.5, 2.0] {
      queue.asyncAfter(deadline: .now() + wait) {
        self.allow(force: true)
        // an engine that was running before the microphones came on may stay silenced
        if wait == 0.5, self.wanted {
          self.engine?.stop(completionHandler: nil)
          self.running = false
          self.wake()
        }
      }
    }
  }

  func ready(_ on: Bool) {
    queue.async {
      self.wanted = on
      if on { self.wake() } else {
        self.running = false
        self.engine?.stop(completionHandler: nil)
      }
    }
  }

  /// On `queue`.
  private func wake() {
    guard able, !running else { return }
    if engine == nil {
      engine = try? CHHapticEngine()
      engine?.playsHapticsOnly = true
      engine?.isAutoShutdownEnabled = false
      engine?.stoppedHandler = { [weak self] _ in self?.queue.async { self?.running = false } }
      engine?.resetHandler = { [weak self] in
        self?.queue.async {
          guard let self = self else { return }
          self.running = false
          if self.wanted { self.wake() }
        }
      }
    }
    if let e = engine, (try? e.start()) != nil { running = true }
  }

  func load(_ name: String, _ uri: String) {
    queue.async {
      guard self.sounds[name] == nil, let url = URL(string: uri), url.isFileURL else { return }
      var id: SystemSoundID = 0
      if AudioServicesCreateSystemSoundID(url as CFURL, &id) == kAudioServicesNoError { self.sounds[name] = id }
    }
  }

  /// beats: when, strength, sharpness, length (0 = a tap), repeated. False when this phone has no haptic engine.
  func play(_ name: String, _ beats: [Double]) -> Bool {
    queue.async {
      self.allow(force: false)
      if let id = self.sounds[name] { AudioServicesPlaySystemSound(id) }
      guard self.able else { return }
      if !self.running { self.wake() }
      var events: [CHHapticEvent] = []
      for i in stride(from: 0, to: beats.count - 3, by: 4) {
        let how = [
          CHHapticEventParameter(parameterID: .hapticIntensity, value: Float(beats[i + 1])),
          CHHapticEventParameter(parameterID: .hapticSharpness, value: Float(beats[i + 2])),
        ]
        let long = beats[i + 3] > 0
        events.append(long
          ? CHHapticEvent(eventType: .hapticContinuous, parameters: how, relativeTime: beats[i], duration: beats[i + 3])
          : CHHapticEvent(eventType: .hapticTransient, parameters: how, relativeTime: beats[i]))
      }
      guard !events.isEmpty, let pattern = try? CHHapticPattern(events: events, parameters: []),
            let player = try? self.engine?.makePlayer(with: pattern) else { return }
      try? player.start(atTime: CHHapticTimeImmediate)
    }
    return able
  }

  /// Plays one shape and tells what happened. "lasted": seconds the sound took; next to nothing = the phone is on silent.
  func test(_ name: String, _ beats: [Double], _ done: @escaping ([String: Any]) -> Void) {
    queue.async {
      self.allow(force: true)
      if !self.running { self.wake() }
      let session = AVAudioSession.sharedInstance()
      var found: [String: Any] = [
        "able": self.able, "running": self.running, "allowed": session.allowHapticsAndSystemSoundsDuringRecording,
        "sounds": self.sounds.count, "category": session.category.rawValue, "mode": session.mode.rawValue,
        "output": session.currentRoute.outputs.map { $0.portType.rawValue }.joined(separator: ","),
        "volume": Double(session.outputVolume), "lasted": -1.0,
      ]
      var answered = false
      let answer = {
        if answered { return }
        answered = true
        done(found)
      }
      guard let id = self.sounds[name] else { answer(); return }
      let began = Date()
      AudioServicesPlaySystemSoundWithCompletion(id) {
        self.queue.async {
          found["lasted"] = Date().timeIntervalSince(began)
          answer()
        }
      }
      _ = self.play("", beats)
      self.queue.asyncAfter(deadline: .now() + 3) { answer() }
    }
  }
}
