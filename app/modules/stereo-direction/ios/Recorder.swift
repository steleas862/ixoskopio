import Foundation
import UIKit

/// Test recording: the raw 4 channels (WAV, 32-bit float: W, Y, Z, X) plus where the phone pointed (JSON).
/// Saved in the app's folder, visible in the Files app, so the method can be checked and improved on a computer.
final class Recorder {
  private var samples = Data()
  private var poses: [[Double]] = []
  private var rate: Double = 48000
  private var wanted = 0
  private var count = 0
  private let truth: [Double]
  private let axes: [Double]
  private let seconds: Double
  private let done: (Result<String, Error>) -> Void

  init(seconds: Double, truth: [Double], axes: [Double], done: @escaping (Result<String, Error>) -> Void) {
    self.seconds = seconds
    self.truth = truth
    self.axes = axes
    self.done = done
  }

  /// Returns true when the recording is complete.
  func add(_ ch: [UnsafePointer<Float>], _ n: Int, _ sr: Double, pose: [Float]) -> Bool {
    if wanted == 0 { rate = sr; wanted = Int(seconds * sr); samples.reserveCapacity(wanted * 16) }
    poses.append([Double(count)] + pose.map { Double($0) })
    var block = [Float](repeating: 0, count: n * 4)
    for i in 0..<n { for c in 0..<4 { block[i * 4 + c] = ch[c][i] } }
    block.withUnsafeBufferPointer { samples.append(Data(buffer: $0)) }
    count += n
    return count >= wanted
  }

  func finish() {
    let stamp = DateFormatter()
    stamp.locale = Locale(identifier: "en_US_POSIX")
    stamp.dateFormat = "yyyyMMdd-HHmmss"
    let name = "ixoskopio-" + stamp.string(from: Date())
    do {
      let dir = try FileManager.default.url(for: .documentDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      var wav = Data()
      let u32: (UInt32) -> Void = { v in withUnsafeBytes(of: v.littleEndian) { wav.append(contentsOf: $0) } }
      let u16: (UInt16) -> Void = { v in withUnsafeBytes(of: v.littleEndian) { wav.append(contentsOf: $0) } }
      wav.append(Data("RIFF".utf8)); u32(UInt32(36 + samples.count)); wav.append(Data("WAVEfmt ".utf8))
      u32(16); u16(3); u16(4); u32(UInt32(rate)); u32(UInt32(rate) * 16); u16(16); u16(32)
      wav.append(Data("data".utf8)); u32(UInt32(samples.count)); wav.append(samples)
      try wav.write(to: dir.appendingPathComponent(name + ".wav"))
      let info: [String: Any] = [
        "channels": "W,Y,Z,X", "rate": rate, "truthRoom": truth, "axes": axes,
        "poses": poses, "ios": UIDevice.current.systemVersion
      ]
      try JSONSerialization.data(withJSONObject: info).write(to: dir.appendingPathComponent(name + ".json"))
      done(.success(name))
    } catch {
      done(.failure(error))
    }
  }
}
