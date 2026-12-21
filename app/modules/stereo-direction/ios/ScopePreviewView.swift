import ExpoModulesCore
import ARKit
import AVFoundation
import SceneKit

/// Full-screen camera picture: from ARKit when it runs, otherwise from the capture session.
class ScopePreviewView: ExpoView {
  private let preview = AVCaptureVideoPreviewLayer()
  private var arView: ARSCNView?
  private var observer: NSObjectProtocol?

  required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    clipsToBounds = true
    backgroundColor = .black
    preview.videoGravity = .resizeAspectFill
    preview.session = CaptureHub.shared.session
    layer.addSublayer(preview)
    observer = NotificationCenter.default.addObserver(forName: CaptureHub.modeChanged, object: nil, queue: .main) { [weak self] _ in
      self?.pickSource()
    }
    pickSource()
  }

  deinit {
    if let o = observer { NotificationCenter.default.removeObserver(o) }
  }

  private func pickSource() {
    let useAR = CaptureHub.shared.usingAR
    if useAR && arView == nil {
      let v = ARSCNView(frame: bounds)
      v.session = CaptureHub.shared.ar
      v.scene = SCNScene()
      v.automaticallyUpdatesLighting = false
      v.isUserInteractionEnabled = false
      addSubview(v)
      arView = v
    }
    arView?.isHidden = !useAR
    preview.isHidden = useAR
    setNeedsLayout()
  }

  override func layoutSubviews() {
    super.layoutSubviews()
    preview.frame = bounds
    arView?.frame = bounds
    if let conn = preview.connection, conn.isVideoStabilizationSupported {
      conn.preferredVideoStabilizationMode = .off
    }
  }
}
