// The node's web UI full screen, inside the safe area (the page's bottom tab bar stays above the home indicator), with a
// splash until the node answers. Like the Android app's CaWebView: links to other sites (the Radicle explorer) open in
// Safari; a crashed web content process is reloaded; the camera and the location are asked when the page needs them
// (the Info.plist texts). The QR scanner is native (QRScanner): WebKit has no BarcodeDetector — the page asks through
// window.webkit.messageHandlers.caScan and gets window.caNativeScan(text, error). confirm() / alert() / prompt() are
// native dialogs (WKWebView has none of its own: confirm would always say no).
import UIKit
import WebKit

final class WebViewController: UIViewController, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var webView: WKWebView!
    private let splash = UILabel()
    private let spinner = UIActivityIndicatorView(style: .large)
    private static let page = UIColor(red: 0x14 / 255.0, green: 0x14 / 255.0, blue: 0x13 / 255.0, alpha: 1)
    private static let gold = UIColor(red: 0xE8 / 255.0, green: 0xB9 / 255.0, blue: 0x31 / 255.0, alpha: 1)

    override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = Self.page

        let config = WKWebViewConfiguration()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.websiteDataStore = .default()   // localStorage kept (the sections' state, the trade toggles)
        config.userContentController.add(WeakHandler(self), name: "caScan")
        webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.isOpaque = false
        webView.backgroundColor = Self.page
        webView.scrollView.backgroundColor = Self.page
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        if #available(iOS 16.4, *) { webView.isInspectable = true }   // Safari → Develop: the page's console on a Mac
        webView.isHidden = true
        webView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(webView)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            webView.topAnchor.constraint(equalTo: safe.topAnchor), webView.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
            webView.leadingAnchor.constraint(equalTo: safe.leadingAnchor), webView.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
        ])

        splash.text = "cryptoAnarchy\nstarting the node…"
        splash.numberOfLines = 0
        splash.textAlignment = .center
        splash.textColor = Self.gold
        splash.font = .systemFont(ofSize: 17, weight: .semibold)
        spinner.color = Self.gold
        for v in [splash, spinner] as [UIView] { v.translatesAutoresizingMaskIntoConstraints = false; view.addSubview(v) }
        NSLayoutConstraint.activate([
            spinner.centerXAnchor.constraint(equalTo: view.centerXAnchor), spinner.centerYAnchor.constraint(equalTo: view.centerYAnchor, constant: -24),
            splash.centerXAnchor.constraint(equalTo: view.centerXAnchor), splash.topAnchor.constraint(equalTo: spinner.bottomAnchor, constant: 16),
        ])
        spinner.startAnimating()

        NodeService.shared.whenReady { [weak self] ok in
            guard let self else { return }
            if ok { self.webView.load(URLRequest(url: NodeService.shared.baseURL)) } else { self.spinner.stopAnimating(); self.splash.text = "The node did not start.\nClose the app and open it again." }
        }
    }

    // MARK: navigation
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let scheme = url.scheme else { return decisionHandler(.allow) }
        let local = url.host == "127.0.0.1" || url.host == "localhost"
        if (scheme == "http" || scheme == "https") && !local && action.targetFrame?.isMainFrame != false {
            UIApplication.shared.open(url)
            return decisionHandler(.cancel)
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { UIApplication.shared.open(url) }   // target="_blank"
        return nil
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        webView.isHidden = false
        splash.isHidden = true
        spinner.stopAnimating()
    }
    // Only a node that cannot be reached is retried, and on the page that failed. A navigation cancelled by the next
    // one (fast taps: NSURLErrorCancelled) or by the policy above (a link sent to Safari: WebKit's 102, "frame load
    // interrupted") also ends here: reloading the start page then looked like the app restarting (user 2026-12-14, Appetize).
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let e = error as NSError
        NSLog("[web] navigation failed: \(e.domain) \(e.code) \(e.localizedDescription)")
        let unreachable: Set<Int> = [NSURLErrorCannotConnectToHost, NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorNotConnectedToInternet]
        guard e.domain == NSURLErrorDomain, unreachable.contains(e.code) else { return }
        let failed = (e.userInfo[NSURLErrorFailingURLErrorKey] as? URL) ?? NodeService.shared.baseURL
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.webView.load(URLRequest(url: failed)) }
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        NSLog("[web] the web content process ended (memory?): reloading the page")
        webView.reload()
    }

    // MARK: the camera (getUserMedia) for the page's own scanners: it is the app's own page
    @available(iOS 15.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(origin.host == "127.0.0.1" ? .grant : .deny)
    }

    // MARK: alert / confirm / prompt
    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let a = UIAlertController(title: nil, message: message, preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(a, animated: true)
    }
    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let a = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
        a.addTextField { $0.text = defaultText }
        a.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(nil) })
        a.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(a.textFields?.first?.text) })
        present(a, animated: true)
    }

    // MARK: the native QR scanner
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.name == "caScan" else { return }
        let body = message.body as? [String: Any] ?? [:]
        if body["cancel"] as? Bool == true {
            if presentedViewController is QRScanner { dismiss(animated: true) }
            return
        }
        guard presentedViewController == nil else { return }
        let scanner = QRScanner { [weak self] text, error in self?.answerScan(text, error) }
        scanner.modalPresentationStyle = .fullScreen
        present(scanner, animated: true)
    }
    private func answerScan(_ text: String?, _ error: String?) {
        webView.evaluateJavaScript("window.caNativeScan && window.caNativeScan(\(Self.js(text)), \(Self.js(error)))")
    }
    /// a Swift string as a JavaScript literal (or null)
    private static func js(_ s: String?) -> String {
        guard let s, let data = try? JSONSerialization.data(withJSONObject: [s]), let text = String(data: data, encoding: .utf8) else { return "null" }
        return String(text.dropFirst().dropLast())
    }
}

/// WKUserContentController keeps its message handlers strongly: a weak hop, so the controller is not kept alive by it.
final class WeakHandler: NSObject, WKScriptMessageHandler {
    weak var target: WKScriptMessageHandler?
    init(_ target: WKScriptMessageHandler) { self.target = target }
    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        target?.userContentController(controller, didReceive: message)
    }
}
