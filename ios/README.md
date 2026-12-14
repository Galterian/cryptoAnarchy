# cryptoAnarchy for iOS

The same node, demo and web UI as the Android app, in a native shell (user 2026-12-14: "make a fully working iOS app
as well"):

| part | what |
|---|---|
| `CryptoAnarchy/NodeService.swift` | starts nodejs-mobile's Node 18 (`NodeMobile.xcframework`, `node_start`) on its own thread with `nodejs-project/mobile-entry.mjs` — the Android entry — and waits for `GET /api/version` |
| `CryptoAnarchy/WebViewController.swift` | the web UI (`http://127.0.0.1:7457`) full screen inside the safe area; a splash until the node answers; other sites open in Safari; native `confirm` / `alert` / `prompt`; the camera granted to the app's own page; a crashed page reloaded |
| `CryptoAnarchy/QRScanner.swift` | the QR reader (AVFoundation). WebKit has no `BarcodeDetector`: the page asks through `window.webkit.messageHandlers.caScan` and gets `window.caNativeScan(text, error)` (`web/app.js startCamera`) |
| `project.yml` | the XcodeGen project: iOS 15+, iPhone and iPad, `net.cryptoanarchy.app`, camera and location texts, local networking for 127.0.0.1 |

The app bundle is read-only, so everything the node writes is in the app's container: `Application Support/cryptoanarchy/ca-home`
(`CA_HOME`: the node's key, the first start's claim, chats), `…/sandbox-events.json` (`CA_SANDBOX_FILE`: my signed demo
acts) and `tmp/ca-tmp` (`CA_TMP`). iOS runs no child processes, so there is no Radicle node or git on the phone: it plays
the demo on its own (the first start onboards its person: `src/onboard.mjs`), and GSP documents stay on the device
(`src/gsp-branch.mjs` without git).

## Build (a Mac with Xcode 15+)

```
bash tools/ios/build.sh --run                                  # the simulator: builds, boots an iPhone simulator, starts the app
bash tools/ios/build.sh --release --team <TEAM_ID> --export ad-hoc   # a signed .ipa → dist/ios/CryptoAnarchy.ipa
bash tools/ios/build.sh --project-only && open ios/CryptoAnarchy.xcodeproj   # work in Xcode
```

`build.sh` fetches `NodeMobile.xcframework` (`tools/ios/fetch-nodemobile.sh`), stages the node into `ios/nodejs-project`
(`tools/ios/stage-node.sh`; the demo is downloaded when the checkout has none: `tools/demo-fetch.sh`), makes the Xcode
project with XcodeGen (installed with Homebrew when missing) and builds. A device build needs an Apple developer team
(Xcode → Settings → Accounts); the simulator build needs none.

## Built on GitHub (no Mac needed)

`.github/workflows/ios.yml` runs on GitHub's macOS runner on every push to `main` that touches the app, or by hand
(Actions → iOS → Run workflow). It lays the checkout out like `crypto-anarchy/` (the five definition repos cloned
read-only from the Radicle seed's radicle-httpd), runs `tools/ios-check.mjs`, builds the unsigned simulator app
(`tools/ios/build.sh`) and runs it in an iPhone simulator (`tools/ios/sim-test.sh`): the node answers inside the app,
the first start takes a BG-22 person as "Test iPhone", a restart keeps them. The run's artifact holds
`CryptoAnarchy-simulator.app`, the two screenshots, the node's logs and `xcodebuild.log`. A signed `.ipa` for a real
iPhone still needs an Apple developer team (`build.sh --release --team …` on a Mac).

## Tested without a Mac

`bash tools/ios/build.sh --run` off a Mac (or `bash tools/ios/emulate.sh [--fresh]`) starts the iPhone's node here — read-only,
Node 18 `--jitless`, no child processes, on port 7471 — to open in Chrome's iPhone emulation (F12 → Ctrl+Shift+M).
`--stop` stops it.


`node tools/ios-check.mjs` (in `check-all`): the project, the shell, the node and the page fit together. On 2026-12-14
the staged bundle ran read-only under Node 18.20.4 (nodejs-mobile's version) with `--jitless` (iOS allows no JIT) and
no child processes. Chrome's iPhone 15 Pro emulation then went through the first start: the name, the region from the
location, the waiting screen, Cveta's place taken in 7.8 s. It also checked every tab, the native QR bridge (a stand-in
for the Swift handler), a restart that kept the claim (ready in 4 s), and a signed act that outlived the restart. The
Swift code itself is compiled only by Xcode.
