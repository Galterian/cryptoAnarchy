// The iOS app (user 2026-12-14: "make a fully working iOS app as well"): the embedded node starts first, the web UI
// (WebViewController) shows it full screen — the same node, demo and web UI as the Android app.
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        NodeService.shared.start()
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = WebViewController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}
