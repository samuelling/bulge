import Foundation
import Network

/// A tiny HTTP server on the loopback interface. It hands out the bundled page (the `Web` folder in the app) and, under addresses nobody
/// can guess, the files somebody has just chosen (`Inbox`). Loopback only: nothing outside the device can reach it, and iOS does not ask
/// about the local network. Serving over http://127.0.0.1 rather than file:// is what lets the page use the camera, module workers and
/// WebAssembly just as it does on the web.
final class LocalServer: ObservableObject {
    static let shared = LocalServer()

    @Published private(set) var home: URL?
    @Published private(set) var trouble: String?

    private let pages = Bundle.main.resourceURL!.appendingPathComponent("Web", isDirectory: true)
    private let queue = DispatchQueue(label: "bulge.server")
    // the first port is the usual one; what the page remembers (that you have seen the tutorial) is filed under it
    private let ports: [UInt16] = [47148, 47149, 47150, 47151]
    private var at = 0, tries = 0, settled = false
    private var listener: NWListener?

    func start() { queue.async { self.tries = 0; self.open() } }

    private func open() {
        if let l = listener, l.state == .ready { return }
        listener?.cancel(); listener = nil
        let how = NWParameters.tcp
        how.requiredInterfaceType = .loopback
        how.allowLocalEndpointReuse = true
        let port = ports[at]
        do {
            let l = try NWListener(using: how, on: NWEndpoint.Port(rawValue: port)!)
            l.newConnectionHandler = { [weak self] c in self?.serve(c) }
            l.stateUpdateHandler = { [weak self, weak l] state in
                guard let self, let l, l === self.listener else { return }
                switch state {
                case .ready:
                    self.settled = true
                    DispatchQueue.main.async { self.trouble = nil; if self.home == nil { self.home = URL(string: "http://127.0.0.1:\(port)/index.html") } }
                case .failed(let e): self.listener = nil; self.again(e.localizedDescription)
                default: break
                }
            }
            listener = l
            l.start(queue: queue)
        } catch { again(error.localizedDescription) }
    }

    private func again(_ why: String) {
        tries += 1
        if !settled { at = (at + 1) % ports.count }           // once the page is loaded, its address has to stay
        guard tries < 12 else { DispatchQueue.main.async { if self.home == nil { self.trouble = why } }; return }
        queue.asyncAfter(deadline: .now() + 0.3) { self.open() }
    }

    // MARK: HTTP

    private func serve(_ c: NWConnection) { c.start(queue: queue); receive(c, Data()) }

    private func receive(_ c: NWConnection, _ so: Data) {
        c.receive(minimumIncompleteLength: 1, maximumLength: 64 * 1024) { [weak self] data, _, done, err in
            guard let self else { return }
            var buf = so
            if let data { buf.append(data) }
            if let end = buf.range(of: Data("\r\n\r\n".utf8)) {
                self.answer(c, head: String(decoding: buf[..<end.lowerBound], as: UTF8.self))
            } else if done || err != nil || buf.count > 128 * 1024 { c.cancel() } else { self.receive(c, buf) }
        }
    }

    private func answer(_ c: NWConnection, head: String) {
        let ask = head.split(separator: "\r\n", maxSplits: 1).first?.split(separator: " ") ?? []
        let method = ask.first.map(String.init) ?? "GET"
        var path = ask.count > 1 ? String(ask[1]) : "/"
        if let q = path.firstIndex(where: { $0 == "?" || $0 == "#" }) { path = String(path[..<q]) }
        path = path.removingPercentEncoding ?? path
        if path.hasSuffix("/") { path += "index.html" }
        let body = method == "GET" || method == "HEAD" ? file(path) : nil
        let status = body == nil ? "404 Not Found" : "200 OK", data = body ?? Data("Not found".utf8)
        let type = body == nil ? "text/plain; charset=utf-8" : Self.mime(path)
        let top = "HTTP/1.1 \(status)\r\nContent-Type: \(type)\r\nContent-Length: \(data.count)\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n"
        c.send(content: Data(top.utf8), completion: .contentProcessed { [weak self] e in
            if e != nil || method == "HEAD" { c.cancel() } else { self?.send(c, data, from: 0) }
        })
    }

    /// In slices: a functional run can be hundreds of megabytes, and only mapped, never read whole.
    private func send(_ c: NWConnection, _ data: Data, from: Int) {
        guard from < data.count else { c.send(content: nil, contentContext: .finalMessage, isComplete: true, completion: .contentProcessed { _ in c.cancel() }); return }
        let to = min(data.count, from + 512 * 1024)
        c.send(content: data.subdata(in: data.startIndex + from ..< data.startIndex + to), completion: .contentProcessed { [weak self] e in
            if e != nil { c.cancel() } else { self?.send(c, data, from: to) }
        })
    }

    private func file(_ path: String) -> Data? {
        let inbox = path.hasPrefix("/inbox/"), root = (inbox ? Inbox.folder : pages).standardizedFileURL
        let rest = String(path.dropFirst(inbox ? "/inbox/".count : 1))
        let url = root.appendingPathComponent(rest).standardizedFileURL
        guard url.path.hasPrefix(root.path + "/") else { return nil }        // nothing outside the two folders
        return try? Data(contentsOf: url, options: .mappedIfSafe)
    }

    private static func mime(_ path: String) -> String {
        switch (path as NSString).pathExtension.lowercased() {
        case "html": return "text/html; charset=utf-8"
        case "js", "mjs": return "text/javascript; charset=utf-8"
        case "css": return "text/css; charset=utf-8"
        case "json": return "application/json"
        case "wasm": return "application/wasm"
        case "svg": return "image/svg+xml"
        case "txt": return "text/plain; charset=utf-8"
        default: return "application/octet-stream"
        }
    }
}

/// Files on their way from the person to the page. Each gets a folder with a random name, which is also its address on the server.
/// The folder is emptied whenever the app starts.
enum Inbox {
    static let folder = FileManager.default.temporaryDirectory.appendingPathComponent("inbox", isDirectory: true)

    static func empty() { try? FileManager.default.removeItem(at: folder) }

    /// Copies the files in and says where the page finds them.
    static func take(_ urls: [URL]) -> [[String: Any]] {
        empty()
        return urls.compactMap { url in
            let open = url.startAccessingSecurityScopedResource(); defer { if open { url.stopAccessingSecurityScopedResource() } }
            let id = UUID().uuidString, name = url.lastPathComponent, dir = folder.appendingPathComponent(id, isDirectory: true)
            do {
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                try FileManager.default.copyItem(at: url, to: dir.appendingPathComponent(name))
            } catch { return nil }
            // what "Open in Bulge" hands over is a copy of its own, in Documents/Inbox: do not leave it lying about
            if url.path.contains("/Documents/Inbox/") { try? FileManager.default.removeItem(at: url) }
            let safe = name.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? name
            return ["url": "/inbox/\(id)/\(safe)", "name": name]
        }
    }
}
