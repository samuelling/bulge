import SwiftUI
import UniformTypeIdentifiers
import WebKit

struct PageView: UIViewRepresentable {
    let home: URL
    func makeCoordinator() -> Page { Page.shared }
    func makeUIView(context: Context) -> WKWebView { context.coordinator.view(for: home) }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// On an iPad an app can sit in a window of its own, whose buttons lie over the top left corner. The page keeps its name clear of them
/// (--corner in css/style.css).
final class Web: WKWebView {
    private var corner: CGFloat = 0
    override func layoutSubviews() { super.layoutSubviews(); tellCorner() }
    func tellCorner(always: Bool = false) {
        guard #available(iOS 26.0, *), traitCollection.userInterfaceIdiom == .pad else { return }
        var w = layoutGuide(for: .safeArea(cornerAdaptation: .horizontal)).layoutFrame.minX - safeAreaInsets.left
        if w < 30 { w = 0 }                                       // only the roundness of the screen's corner
        if w == corner && !always { return }
        corner = w; evaluateJavaScript("document.documentElement.style.setProperty('--corner', '\(w > 0 ? Int(w) + safeAreaInsets.left.asInt + 8 : 0)px')")
    }
}
private extension CGFloat { var asInt: Int { Int(rounded()) } }

/// The page in its web view, and what the page asks of the app (js/app.js): choosing files, saving them through the share sheet, a knock in
/// the hand, a screen that stays lit while there is work or a camera running. Outside links open in Safari.
final class Page: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandlerWithReply, UIDocumentPickerDelegate {
    static let shared = Page()

    private(set) var web: Web?
    private var home: URL?
    private var isReady = false
    private var waiting: [URL] = []                              // files that arrived before the page was there
    private var picked: (([URL]) -> Void)?
    private var stops: [Date] = []
    private let soft = UIImpactFeedbackGenerator(style: .soft), rigid = UIImpactFeedbackGenerator(style: .rigid)

    func view(for home: URL) -> WKWebView {
        if let web { return web }
        self.home = home
        let set = WKWebViewConfiguration()
        set.allowsInlineMediaPlayback = true                     // the camera picture plays in the page
        set.mediaTypesRequiringUserActionForPlayback = []
        set.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "bulge")
        var first = "window.BULGE_APP = 'ios'; document.documentElement?.classList.add('ios-app');"
        #if DEBUG
        first += SelfCheck.listen
        #endif
        set.userContentController.addUserScript(WKUserScript(source: first, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let v = Web(frame: .zero, configuration: set)
        v.isOpaque = false
        v.backgroundColor = UIColor(named: "LaunchBackground")
        v.scrollView.backgroundColor = v.backgroundColor
        v.scrollView.bounces = false
        v.scrollView.contentInsetAdjustmentBehavior = .never     // the page reads the safe area itself
        v.allowsLinkPreview = false
        v.navigationDelegate = self
        v.uiDelegate = self
        #if DEBUG
        v.isInspectable = true
        #endif
        // a number field in the lab brings up the keyboard, which pushes the page up; make sure it comes back down
        NotificationCenter.default.addObserver(forName: UIResponder.keyboardWillHideNotification, object: nil, queue: .main) { [weak v] _ in
            v?.scrollView.setContentOffset(.zero, animated: true)
        }
        web = v
        #if DEBUG
        if SelfCheck.wanted { v.load(URLRequest(url: URL(string: home.absoluteString + "?fx=2")!)); return v }
        #endif
        v.load(URLRequest(url: home))
        return v
    }

    // MARK: what the page asks

    func userContentController(_ ucc: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard isOurs(message.frameInfo.securityOrigin), let m = message.body as? [String: Any], let type = m["type"] as? String else { return replyHandler(nil, "not understood") }
        switch type {
        case "ready":
            isReady = true; replyHandler(true, nil); web?.tellCorner(always: true)
            if !waiting.isEmpty { let w = waiting; waiting = []; open(w) }
            #if DEBUG
            SelfCheck.begin(self)
            #endif
        case "pick":
            pick(many: m["multiple"] as? Bool ?? false) { urls in replyHandler(Inbox.take(urls), nil) }
        case "save":
            guard let name = m["name"] as? String, let text = m["data"] as? String, let data = Data(base64Encoded: text) else { return replyHandler(nil, "nothing to save") }
            share(data, named: name); replyHandler(true, nil)
        case "buzz":
            let g = m["kind"] as? String == "rigid" ? rigid : soft
            g.impactOccurred(intensity: CGFloat(m["force"] as? Double ?? 0.5)); g.prepare(); replyHandler(true, nil)
        case "awake":
            UIApplication.shared.isIdleTimerDisabled = m["on"] as? Bool ?? false; replyHandler(true, nil)
        case "settings":
            if let u = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(u) }; replyHandler(true, nil)
        default: replyHandler(nil, "not understood")
        }
    }

    /// Files handed to the app from outside.
    func open(_ urls: [URL]) {
        guard isReady, let web else { waiting += urls; return }
        let files = Inbox.take(urls); if files.isEmpty { return }
        web.callAsyncJavaScript("return window.bulgeOpen(files)", arguments: ["files": files], in: nil, in: .page) { _ in }
    }

    private func pick(many: Bool, _ then: @escaping ([URL]) -> Void) {
        picked?([])                                              // only one of these at a time
        picked = then
        let p = UIDocumentPickerViewController(forOpeningContentTypes: [.data], asCopy: true)
        p.allowsMultipleSelection = many
        p.delegate = self
        guard let top else { picked = nil; return then([]) }
        top.present(p, animated: true)
    }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) { let f = picked; picked = nil; f?(urls) }
    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { let f = picked; picked = nil; f?([]) }

    private func share(_ data: Data, named name: String) {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("out", isDirectory: true)
        try? FileManager.default.removeItem(at: dir); try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let file = dir.appendingPathComponent(name.replacingOccurrences(of: "/", with: "-"))
        guard let web, let top, (try? data.write(to: file, options: .atomic)) != nil else { return }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = web    // iPad shows it as a popover
        sheet.popoverPresentationController?.sourceRect = CGRect(x: web.bounds.midX, y: web.bounds.midY, width: 1, height: 1)
        sheet.popoverPresentationController?.permittedArrowDirections = []
        top.present(sheet, animated: true)
    }

    private var top: UIViewController? {
        var v = web?.window?.rootViewController
        while let p = v?.presentedViewController { v = p }
        return v
    }

    // MARK: the web view

    private func isOurs(_ o: WKSecurityOrigin) -> Bool { o.host == home?.host && o.port == (home?.port ?? 0) }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let u = action.request.url else { return decisionHandler(.cancel) }
        if u.host == home?.host, u.port == home?.port { return decisionHandler(.allow) }
        if ["http", "https", "mailto"].contains(u.scheme ?? "") { UIApplication.shared.open(u); return decisionHandler(.cancel) }
        decisionHandler(.allow)
    }

    func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { isReady = false }

    // iOS itself has asked for the camera on the app's behalf; once is enough
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo,
                 type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(isOurs(origin) && type == .camera ? .grant : .deny)
    }

    /// iOS stops the page when it runs out of memory. It starts again, and says so if it was at work on a scan (?crashed in js/main.js).
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        guard let home, var c = URLComponents(url: home, resolvingAgainstBaseURL: false) else { return }
        UIApplication.shared.isIdleTimerDisabled = false
        c.queryItems = [URLQueryItem(name: "crashed", value: "1")]
        let again = { webView.load(URLRequest(url: c.url ?? home)); return }
        stops = stops.filter { $0.timeIntervalSinceNow > -60 } + [Date()]
        guard stops.count > 2, let top else { return again() }
        // round and round: leave it to the person
        let a = UIAlertController(title: "Bulge keeps running out of memory", message: "Close other apps, then try again.", preferredStyle: .alert)
        a.addAction(UIAlertAction(title: "Try again", style: .default) { [weak self] _ in self?.stops = []; again() })
        top.present(a, animated: true)
    }
}
