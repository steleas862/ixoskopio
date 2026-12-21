import Foundation
import UIKit

/// Test recording: the raw 4 channels (WAV, 16-bit, scaled up to full range: W, Y, Z, X) plus where the phone was
/// and pointed (JSON). Saved in the app's folder, visible in the Files app, so the method can be checked and
/// taught on a computer.
final class Recorder {
  private var samples: [Float] = []
  private var poses: [[Double]] = []
  private var rate: Double = 48000
  private var wanted = 0
  private var count = 0
  private let kind: String
  private let truth: [String: Any]
  private let seconds: Double
  private let done: (Result<String, Error>) -> Void

  init(kind: String, seconds: Double, truth: [String: Any], done: @escaping (Result<String, Error>) -> Void) {
    self.kind = kind
    self.seconds = seconds
    self.truth = truth
    self.done = done
  }

  /// pose: 9 numbers (phone axes → room), then x, y, z (metres) and 1 when the position is known.
  /// Returns true when the recording is complete.
  func add(_ ch: [UnsafePointer<Float>], _ n: Int, _ sr: Double, pose: [Float]) -> Bool {
    if wanted == 0 {
      rate = sr
      wanted = Int(seconds * sr)
      samples.reserveCapacity((wanted + n) * 4)
    }
    poses.append([Double(count)] + pose.map { (Double($0) * 100000).rounded() / 100000 })
    for i in 0..<n { for c in 0..<4 { samples.append(ch[c][i]) } }
    count += n
    return count >= wanted
  }

  func finish() {
    let stamp = DateFormatter()
    stamp.locale = Locale(identifier: "en_US_POSIX")
    stamp.dateFormat = "yyyyMMdd-HHmmss"
    let name = "ixoskopio-\(kind)-" + stamp.string(from: Date())
    do {
      let dir = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      var peak: Float = 1e-6
      for v in samples { peak = max(peak, abs(v)) }
      let gain = 0.98 / peak
      let pcm = samples.map { Int16(max(-32767, min(32767, ($0 * gain * 32767).rounded()))).littleEndian }
      let body = pcm.withUnsafeBufferPointer { Data(buffer: $0) }
      var wav = Data()
      func u32(_ v: UInt32) { withUnsafeBytes(of: v.littleEndian) { wav.append(contentsOf: $0) } }
      func u16(_ v: UInt16) { withUnsafeBytes(of: v.littleEndian) { wav.append(contentsOf: $0) } }
      wav.append(Data("RIFF".utf8)); u32(UInt32(36 + body.count)); wav.append(Data("WAVEfmt ".utf8))
      u32(16); u16(1); u16(4); u32(UInt32(rate)); u32(UInt32(rate) * 8); u16(8); u16(16)
      wav.append(Data("data".utf8)); u32(UInt32(body.count)); wav.append(body)
      try wav.write(to: dir.appendingPathComponent(name + ".wav"))
      var info: [String: Any] = truth
      info["kind"] = kind
      info["channels"] = "W,Y,Z,X"
      info["rate"] = rate
      info["gain"] = Double(gain)
      info["poses"] = poses
      info["ios"] = UIDevice.current.systemVersion
      try JSONSerialization.data(withJSONObject: info).write(to: dir.appendingPathComponent(name + ".json"))
      done(.success(name))
    } catch {
      done(.failure(error))
    }
  }
}
