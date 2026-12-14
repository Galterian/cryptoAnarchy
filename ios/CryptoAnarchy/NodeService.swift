// The embedded cryptoAnarchy node: nodejs-mobile's Node 18 runs nodejs-project/mobile-entry.mjs (the same entry as on
// Android) on a thread of its own and serves the web UI on 127.0.0.1:7457. node_start runs once per process.
// The app bundle is read-only, so everything the node writes is in the app's container:
//   Application Support/cryptoanarchy/ca-home/            CA_HOME: the node's key, the onboarding's claim, chats, caches
//   Application Support/cryptoanarchy/sandbox-events.json CA_SANDBOX_FILE: the demo sandbox (my signed acts)
//   tmp/ca-tmp/                                            CA_TMP: cleared at each start
import Foundation
import NodeMobile

final class NodeService {
    static let shared = NodeService()
    let port = 7457
    var baseURL: URL { URL(string: "http://127.0.0.1:\(port)/")! }
    private var started = false

    func start() {
        guard !started else { return }
        started = true
        let fm = FileManager.default
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("cryptoanarchy", isDirectory: true)
        let home = support.appendingPathComponent("ca-home", isDirectory: true)
        let tmp = URL(fileURLWithPath: NSTemporaryDirectory()).appendingPathComponent("ca-tmp", isDirectory: true)
        try? fm.removeItem(at: tmp)
        for dir in [home, tmp] { try? fm.createDirectory(at: dir, withIntermediateDirectories: true) }
        guard let project = Bundle.main.url(forResource: "nodejs-project", withExtension: nil) else {
            NSLog("[node] nodejs-project is not in the app bundle (tools/ios/stage-node.sh)")
            return
        }
        let env = [
            "CA_HOME": home.path, "HOME": home.path, "CA_TMP": tmp.path, "TMPDIR": tmp.path,
            "CA_SANDBOX_FILE": support.appendingPathComponent("sandbox-events.json").path, "CA_PORT": String(port),
        ]
        for (key, value) in env { setenv(key, value, 1) }
        let entry = project.appendingPathComponent("mobile-entry.mjs").path
        let thread = Thread { NodeService.run(["node", entry]) }
        thread.name = "nodejs"
        thread.stackSize = 8 * 1024 * 1024   // V8 and the ledger's fold recurse deeper than a thread's default 512 KB
        thread.start()
    }

    /// node_start wants argv in one contiguous block (libuv's uv_setup_args reuses that memory).
    private static func run(_ args: [String]) {
        let cstrings = args.map { Array($0.utf8CString) }
        let block = UnsafeMutablePointer<CChar>.allocate(capacity: cstrings.reduce(0) { $0 + $1.count })
        var argv: [UnsafeMutablePointer<CChar>?] = []
        var offset = 0
        for s in cstrings {
            s.withUnsafeBufferPointer { (block + offset).initialize(from: $0.baseAddress!, count: $0.count) }
            argv.append(block + offset)
            offset += s.count
        }
        argv.append(nil)
        let code = argv.withUnsafeMutableBufferPointer { node_start(Int32(args.count), $0.baseAddress) }
        NSLog("[node] exited with code \(code)")
    }

    /// Calls back on the main queue once GET /api/version answers (true), or after `timeout` seconds (false).
    func whenReady(timeout: TimeInterval = 180, _ done: @escaping (Bool) -> Void) {
        let deadline = Date().addingTimeInterval(timeout)
        let url = baseURL.appendingPathComponent("api/version")
        func poll() {
            var req = URLRequest(url: url, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 5)
            req.httpMethod = "GET"
            URLSession.shared.dataTask(with: req) { _, response, _ in
                if (response as? HTTPURLResponse)?.statusCode == 200 { DispatchQueue.main.async { done(true) }; return }
                if Date() > deadline { DispatchQueue.main.async { done(false) }; return }
                DispatchQueue.global().asyncAfter(deadline: .now() + 0.5) { poll() }
            }.resume()
        }
        poll()
    }
}
