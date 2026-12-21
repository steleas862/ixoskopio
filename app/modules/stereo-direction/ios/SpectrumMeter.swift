import Accelerate
import Foundation

/// Live spectrum for the screen and for tone lock: 2048-point FFT of the omni signal,
/// summarised as 48 log-spaced bands (40 Hz … 16 kHz) plus the strongest tone.
final class SpectrumMeter {
  static let bandCount = 48
  static let minHz = 40.0
  static let maxHz = 16000.0

  private let size = 2048
  private let half = 1024
  private var ring: [Float]
  private var window: [Float]
  private var frame: [Float]
  private var real: [Float]
  private var imag: [Float]
  private var mags: [Float]
  private var pos = 0
  private var sinceLast = 0
  private var lastEmit: TimeInterval = 0
  private let setup: FFTSetup?

  init() {
    ring = [Float](repeating: 0, count: size)
    window = [Float](repeating: 0, count: size)
    frame = [Float](repeating: 0, count: size)
    real = [Float](repeating: 0, count: half)
    imag = [Float](repeating: 0, count: half)
    mags = [Float](repeating: 0, count: half)
    vDSP_hann_window(&window, vDSP_Length(size), Int32(vDSP_HANN_NORM))
    setup = vDSP_create_fftsetup(11, FFTRadix(kFFTRadix2))
  }

  deinit {
    if let s = setup { vDSP_destroy_fftsetup(s) }
  }

  /// Feed samples; about 8 times a second returns a payload for JavaScript.
  func push(_ x: UnsafePointer<Float>, _ n: Int, _ sampleRate: Double) -> [String: Any?]? {
    for i in 0..<n {
      ring[pos] = x[i]
      pos = (pos + 1) & (size - 1)
    }
    sinceLast += n
    let now = ProcessInfo.processInfo.systemUptime
    guard let setup = setup, sinceLast >= size / 2, now - lastEmit >= 0.12 else { return nil }
    sinceLast = 0
    lastEmit = now

    for i in 0..<size { frame[i] = ring[(pos + i) & (size - 1)] * window[i] }
    real.withUnsafeMutableBufferPointer { rp in
      imag.withUnsafeMutableBufferPointer { ip in
        var split = DSPSplitComplex(realp: rp.baseAddress!, imagp: ip.baseAddress!)
        frame.withUnsafeBufferPointer { fp in
          fp.baseAddress!.withMemoryRebound(to: DSPComplex.self, capacity: half) { cp in
            vDSP_ctoz(cp, 2, &split, 1, vDSP_Length(half))
          }
        }
        vDSP_fft_zrip(setup, &split, 1, 11, FFTDirection(FFT_FORWARD))
        mags.withUnsafeMutableBufferPointer { mp in
          vDSP_zvmags(&split, 1, mp.baseAddress!, 1, vDSP_Length(half))
        }
      }
    }

    let binHz = sampleRate / Double(size)
    let norm = Double(size) * Double(size)
    func db(_ k: Int) -> Double { 10 * log10(Double(mags[k]) / norm + 1e-14) }

    var bands = [Double](repeating: -140, count: Self.bandCount)
    let ratio = Self.maxHz / Self.minHz
    for b in 0..<Self.bandCount {
      let fa = Self.minHz * pow(ratio, Double(b) / Double(Self.bandCount))
      let fz = Self.minHz * pow(ratio, Double(b + 1) / Double(Self.bandCount))
      let k0 = max(1, Int(fa / binHz)), k1 = min(half - 1, max(k0, Int(fz / binHz)))
      var m = -140.0
      for k in k0...k1 { m = max(m, db(k)) }
      bands[b] = m
    }

    // strongest tone between 60 Hz and 16 kHz, refined between bins
    let kLo = max(2, Int(60 / binHz)), kHi = min(half - 2, Int(Self.maxHz / binHz))
    var best = kLo
    for k in kLo...kHi where mags[k] > mags[best] { best = k }
    let y0 = db(best - 1), y1 = db(best), y2 = db(best + 1)
    let d = y0 - 2 * y1 + y2
    let shift = d < 0 ? 0.5 * (y0 - y2) / d : 0
    return [
      "bands": bands,
      "peakHz": (Double(best) + shift) * binHz,
      "peakDb": y1,
      "minHz": Self.minHz,
      "maxHz": Self.maxHz
    ]
  }
}
