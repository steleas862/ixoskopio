import UIKit

/// Draws the target and the readings on a camera frame ("finding photo").
enum Snapshot {
  /// - Parameters:
  ///   - image: upright camera frame
  ///   - target: target position in screen points (nil if not on screen)
  ///   - view: size of the camera view on screen (points); the preview fills it (aspect fill)
  ///   - lines: text lines for the bottom bar
  static func render(image: UIImage, target: CGPoint?, view: CGSize, lines: [String]) -> UIImage {
    let size = image.size
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    let renderer = UIGraphicsImageRenderer(size: size, format: format)
    return renderer.image { ctx in
      image.draw(at: .zero)
      let g = ctx.cgContext
      let green = UIColor(red: 0.557, green: 0.949, blue: 0.369, alpha: 1)
      let red = UIColor(red: 1, green: 0.239, blue: 0.180, alpha: 1)

      // screen point → image point (same aspect-fill as the preview)
      if let t = target, view.width > 0, view.height > 0 {
        let scale = max(view.width / size.width, view.height / size.height)
        let offX = (size.width * scale - view.width) / 2
        let offY = (size.height * scale - view.height) / 2
        let p = CGPoint(x: (t.x + offX) / scale, y: (t.y + offY) / scale)
        let s = size.width * 0.07, l = s * 0.45
        g.setStrokeColor(red.cgColor)
        g.setLineWidth(max(3, size.width * 0.006))
        for (dx, dy) in [(-1.0, -1.0), (1.0, -1.0), (1.0, 1.0), (-1.0, 1.0)] {
          let cx = p.x + CGFloat(dx) * s, cy = p.y + CGFloat(dy) * s
          g.move(to: CGPoint(x: cx, y: cy - CGFloat(dy) * l))
          g.addLine(to: CGPoint(x: cx, y: cy))
          g.addLine(to: CGPoint(x: cx - CGFloat(dx) * l, y: cy))
        }
        g.move(to: CGPoint(x: p.x - l * 0.6, y: p.y)); g.addLine(to: CGPoint(x: p.x + l * 0.6, y: p.y))
        g.move(to: CGPoint(x: p.x, y: p.y - l * 0.6)); g.addLine(to: CGPoint(x: p.x, y: p.y + l * 0.6))
        g.strokePath()
      }

      // bottom bar with the readings
      let fontSize = max(14, size.width * 0.032)
      let font = UIFont.monospacedSystemFont(ofSize: fontSize, weight: .bold)
      let lineH = fontSize * 1.45
      let barH = lineH * CGFloat(max(1, lines.count)) + fontSize * 1.2
      UIColor(red: 0.024, green: 0.035, blue: 0.02, alpha: 0.85).setFill()
      g.fill(CGRect(x: 0, y: size.height - barH, width: size.width, height: barH))
      green.setFill()
      g.fill(CGRect(x: 0, y: size.height - barH, width: size.width, height: max(2, size.width * 0.004)))
      for (i, line) in lines.enumerated() {
        let attrs: [NSAttributedString.Key: Any] = [.font: font, .foregroundColor: i == 0 ? green : UIColor.white]
        (line as NSString).draw(at: CGPoint(x: fontSize * 0.8, y: size.height - barH + fontSize * 0.6 + CGFloat(i) * lineH), withAttributes: attrs)
      }
    }
  }
}
