// A full-screen QR reader (AVFoundation) for the page's scanners — a voucher, a swap or pick-up at a station, a delivery.
// answer(text, nil) with the first QR code read; answer(nil, nil) when cancelled; answer(nil, why) without a camera.
import AVFoundation
import UIKit

final class QRScanner: UIViewController, AVCaptureMetadataOutputObjectsDelegate {
    private let session = AVCaptureSession()
    private var preview: AVCaptureVideoPreviewLayer?
    private var answer: ((String?, String?) -> Void)?
    private var asked = false

    init(_ answer: @escaping (String?, String?) -> Void) {
        self.answer = answer
        super.init(nibName: nil, bundle: nil)
    }
    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .black
        let hint = UILabel()
        hint.text = "Point the camera at a cryptoAnarchy QR code"
        hint.textColor = .white
        hint.font = .systemFont(ofSize: 15, weight: .medium)
        hint.textAlignment = .center
        hint.numberOfLines = 0
        let cancel = UIButton(type: .system)
        cancel.setTitle("Cancel", for: .normal)
        cancel.titleLabel?.font = .systemFont(ofSize: 18, weight: .semibold)
        cancel.tintColor = .white
        cancel.addAction(UIAction { [weak self] _ in self?.finish(nil, nil) }, for: .touchUpInside)
        for v in [hint, cancel] as [UIView] { v.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(v) }
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            hint.topAnchor.constraint(equalTo: safe.topAnchor, constant: 24), hint.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 20),
            hint.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -20),
            cancel.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -24), cancel.centerXAnchor.constraint(equalTo: view.centerXAnchor),
        ])
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        guard !asked else { return }
        asked = true
        AVCaptureDevice.requestAccess(for: .video) { ok in
            DispatchQueue.main.async { ok ? self.setUp() : self.finish(nil, "camera: not allowed (Settings → cryptoAnarchy → Camera)") }
        }
    }

    override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        preview?.frame = view.bounds
    }

    private func setUp() {
        guard let camera = AVCaptureDevice.default(for: .video), let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else {
            return finish(nil, "no camera on this device")
        }
        session.addInput(input)
        let output = AVCaptureMetadataOutput()
        guard session.canAddOutput(output) else { return finish(nil, "camera: no QR reader") }
        session.addOutput(output)
        output.setMetadataObjectsDelegate(self, queue: .main)
        output.metadataObjectTypes = [.qr]
        let layer = AVCaptureVideoPreviewLayer(session: session)
        layer.videoGravity = .resizeAspectFill
        layer.frame = view.bounds
        view.layer.insertSublayer(layer, at: 0)
        preview = layer
        DispatchQueue.global(qos: .userInitiated).async { self.session.startRunning() }
    }

    func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
        guard let text = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue else { return }
        UINotificationFeedbackGenerator().notificationOccurred(.success)
        finish(text, nil)
    }

    private func finish(_ text: String?, _ error: String?) {
        guard let answer else { return }
        self.answer = nil
        if session.isRunning { DispatchQueue.global().async { self.session.stopRunning() } }
        dismiss(animated: true) { answer(text, error) }
    }
}
