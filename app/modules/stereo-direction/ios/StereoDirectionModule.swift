import ExpoModulesCore
import AVFoundation
import Accelerate

// Ηχοσκόπιο — stereo direction engine.
//
// Uses Apple's stereo capture from the built-in microphones (iOS 14+, supported iPhones):
// AVAudioSession data source + `.stereo` polar pattern + input orientation.
// Every audio buffer (~43 ms) it measures, inside the chosen frequency band:
//   • ILD  – level difference left vs right (dB, + = louder on the left)
//   • ITD  – time difference via cross-correlation (ms, + = reached the left first)
// and turns them into an angle: −90° = far left, 0° = straight ahead, +90° = far right.
// Results go to JavaScript as the "onDirection" event.

private struct Biquad {
  var b0: Float = 1, b1: Float = 0, b2: Float = 0, a1: Float = 0, a2: Float = 0
  var z1: Float = 0, z2: Float = 0

  static func make(lowPass: Bool, freq: Double, sampleRate: Double) -> Biquad {
    let f = min(freq, sampleRate * 0.45)
    let w0 = 2 * Double.pi * f / sampleRate
    let cosw = cos(w0), alpha = sin(w0) / (2 * 0.7071)
    let a0 = 1 + alpha
    var q = Biquad()
    if lowPass {
      q.b0 = Float((1 - cosw) / 2 / a0); q.b1 = Float((1 - cosw) / a0); q.b2 = q.b0
    } else {
      q.b0 = Float((1 + cosw) / 2 / a0); q.b1 = Float(-(1 + cosw) / a0); q.b2 = q.b0
    }
    q.a1 = Float(-2 * cosw / a0); q.a2 = Float((1 - alpha) / a0)
    return q
  }

  // Transposed direct form II. `y` may be the same memory as `x`.
  mutating func run(_ x: UnsafePointer<Float>, _ y: UnsafeMutablePointer<Float>, _ n: Int) {
    var s1 = z1, s2 = z2
    for i in 0..<n {
      let xi = x[i]
      let yi = b0 * xi + s1
      s1 = b1 * xi - a1 * yi + s2
      s2 = b2 * xi - a2 * yi
      y[i] = yi
    }
    z1 = s1; z2 = s2
  }
}

public class StereoDirectionModule: Module {
  private var engine: AVAudioEngine?
  private var sampleRate: Double = 48000
  private var stereo = false
  private var channels = 1

  // band filters: high-pass then low-pass, one pair per channel
  private var hpL = Biquad(), lpL = Biquad(), hpR = Biquad(), lpR = Biquad()
  private var band: (Double, Double) = (80, 12000)
  private var pendingBand: (Double, Double)?
  private let lock = NSLock()

  private var bufL = [Float](), bufR = [Float](), corrVals = [Float]()
  private var noiseFloor: Double = -60

  // How many dB of left/right difference count as "fully to one side".
  private let ildFull: Double = 9
  // Largest time difference we search for (0.6 ms ≈ 20 cm of air).
  private let maxLagSeconds: Double = 0.0006

  public func definition() -> ModuleDefinition {
    Name("StereoDirection")

    Events("onDirection")

    AsyncFunction("start") { () -> [String: Any] in
      try self.startEngine()
      return ["stereo": self.stereo, "channels": self.channels, "sampleRate": self.sampleRate]
    }

    AsyncFunction("stop") {
      self.stopEngine()
    }

    Function("setBand") { (low: Double, high: Double) in
      self.lock.lock()
      self.pendingBand = (low, high)
      self.lock.unlock()
    }

    OnDestroy {
      self.stopEngine()
    }
  }

  // MARK: - Audio session + engine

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

  // MARK: - Analysis (runs on the audio thread)

  private func process(_ buffer: AVAudioPCMBuffer) {
    guard let data = buffer.floatChannelData else { return }
    let n = Int(buffer.frameLength)
    if n < 256 { return }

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

    let payload: [String: Any?] = [
      "angle": angle,
      "confidence": conf,
      "level": level,
      "ild": ild,
      "itdMs": lag / sampleRate * 1000,
      "correlation": corr,
      "stereo": stereo
    ]
    DispatchQueue.main.async { [weak self] in
      self?.sendEvent("onDirection", payload)
    }
  }
}
