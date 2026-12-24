// Bulge for iPhone and iPad: the web page at linglab.org/bulge, bundled with everything it needs and run in a full-screen web view.
// Its files (index.html, js/, css/, vendor/, demo/) are copied in at build time (the "Bundle the page" phase) and handed out by a tiny
// server inside the app, so the camera, module workers and WebAssembly behave exactly as they do on the web, with no network at all.
import SwiftUI

@main
struct BulgeApp: App {
    @Environment(\.scenePhase) private var scenePhase
    @StateObject private var server = LocalServer.shared

    init() { Inbox.empty(); LocalServer.shared.start() }

    var body: some Scene {
        WindowGroup {
            ZStack {
                Color("LaunchBackground").ignoresSafeArea()
                if let home = server.home {
                    PageView(home: home).ignoresSafeArea()        // the page itself keeps clear of the notch and the home bar
                } else if let trouble = server.trouble {
                    VStack(spacing: 16) {
                        Text("Bulge could not start.\n\(trouble)").multilineTextAlignment(.center)
                        Button("Try again") { LocalServer.shared.start() }.buttonStyle(.borderedProminent)
                    }.foregroundStyle(.white).padding()
                } else {
                    ProgressView().tint(.white)
                }
            }
            .preferredColorScheme(.dark)
            .statusBarHidden(true)
            .persistentSystemOverlays(.hidden)
            .onOpenURL { Page.shared.open([$0]) }                 // "Open in Bulge" from Files, Mail or AirDrop
        }
        .onChange(of: scenePhase) { _, phase in
            // iOS may take the listening socket away while the app is suspended
            if phase == .active { LocalServer.shared.start() }
        }
    }
}
