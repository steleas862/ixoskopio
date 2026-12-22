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
}
