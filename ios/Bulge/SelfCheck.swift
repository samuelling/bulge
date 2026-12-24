#if DEBUG
import UIKit
import WebKit

/// For the simulator runs (.github/workflows/ios.yml); not part of the app people get. With the launch argument `-BulgeTour YES` it goes
/// through the steps in Documents/tour.json: runs a bit of script in the page, writes what came of it to Documents/at.json, and waits for a
/// file `go-<n>` before the next one, so that a picture can be taken in between.
enum SelfCheck {
    static let listen = """
    window.__log = []; for (const k of ['error', 'warn']) { const o = console[k]; console[k] = (...a) => { window.__log.push(k + ': ' + a.map(x => (x && x.stack) || String(x)).join(' ').slice(0, 400)); o.apply(console, a); }; }
    addEventListener('error', e => window.__log.push('uncaught: ' + (e.message || (e.target && (e.target.src || e.target.href)) || e.type) + ' ' + (e.filename || '') + ':' + (e.lineno || '')), true);
    addEventListener('unhandledrejection', e => window.__log.push('promise: ' + String((e.reason && e.reason.stack) || e.reason).slice(0, 400)));
    """
    static let wanted = UserDefaults.standard.bool(forKey: "BulgeTour")
    private static var begun = false

    static func begin(_ page: Page) {
        guard wanted, !begun, let web = page.web else { return }
        begun = true
        let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        let steps = (try? JSONSerialization.jsonObject(with: Data(contentsOf: docs.appendingPathComponent("tour.json")))) as? [[String: Any]] ?? []
        Task { @MainActor in
            for (n, s) in steps.enumerated() {
                if let o = s["turn"] as? String { turn(web, o); try? await Task.sleep(nanoseconds: 1_800_000_000) }
                if let f = s["open"] as? String { page.open([docs.appendingPathComponent(f)]) }
                var came = "", t = Date()
                do { came = String(describing: try await web.callAsyncJavaScript((s["js"] as? String) ?? "", arguments: [:], in: nil, contentWorld: .page) ?? "") } catch { came = "FAILED \(error)" }
                let took = -t.timeIntervalSinceNow; t = Date()
                try? await Task.sleep(nanoseconds: UInt64((s["wait"] as? Double ?? 0.6) * 1e9))
                _ = try? await web.callAsyncJavaScript(settle, arguments: [:], in: nil, contentWorld: .page)
                let calm = -t.timeIntervalSinceNow
                let log = (try? await web.callAsyncJavaScript("const l = window.__log; window.__log = []; return l", arguments: [:], in: nil, contentWorld: .page)) as? [String] ?? []
                write(docs, ["n": n, "name": s["name"] ?? "", "came": came, "secs": took, "calm": calm, "log": log])
                let go = docs.appendingPathComponent("go-\(n)").path
                for _ in 0 ..< 3000 where !FileManager.default.fileExists(atPath: go) { try? await Task.sleep(nanoseconds: 100_000_000) }
            }
            write(docs, ["n": -1, "name": "end"])
        }
    }

    /// a few pictures drawn since
    private static let settle = "if (window.viewer) viewer.dirty = true; let n = 0; await new Promise(r => { const f = () => (++n > 4 ? r() : requestAnimationFrame(f)); requestAnimationFrame(f); setTimeout(r, 20000); })"

    private static func write(_ docs: URL, _ what: [String: Any]) {
        guard let d = try? JSONSerialization.data(withJSONObject: what) else { return }
        try? d.write(to: docs.appendingPathComponent("at.json"), options: .atomic)
    }

    @MainActor private static func turn(_ web: WKWebView, _ way: String) {
        guard let scene = web.window?.windowScene else { return }
        scene.requestGeometryUpdate(.iOS(interfaceOrientations: way == "side" ? .landscapeRight : .portrait)) { print("turn:", $0) }
    }
}
#endif
