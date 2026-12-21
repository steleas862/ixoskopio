import Foundation

/// Second-order filter (RBJ cookbook), used as high-pass + low-pass to keep one frequency band.
struct Biquad {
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
