import ExpoModulesCore
import AVFoundation

/// Full-screen camera preview fed by the shared capture session (same session as the microphones).
class ScopePreviewView: ExpoView {
  private let preview = AVCaptureVideoPreviewLayer()

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    preview.videoGravity = .resizeAspectFill
    preview.session = CaptureHub.shared.session
    layer.addSublayer(preview)
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    preview.frame = bounds
    if let conn = preview.connection, conn.isVideoStabilizationSupported {
      conn.preferredVideoStabilizationMode = .off
    }
  }
}
