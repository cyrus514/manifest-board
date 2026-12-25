// The Mac app around the board: a window of its own, and the board's server started and stopped with it. Voice.swift listens.
// Built by scripts/make-app.sh, which calls this file main.swift. The board itself is the same web page, served to this Mac only.
import AppKit
import WebKit

let port = ProcessInfo.processInfo.environment["PORT"].flatMap(Int.init) ?? 4848
let home = URL(string: "http://localhost:\(port)/")!

/// Videos on the board: the pages their players are on, and every place those players load from, as measured while each one played. The
/// last line is their advertisements, which this app does not take out. Nothing else on the internet may load.
let players = ["www.youtube-nocookie.com", "player.vimeo.com", "player.twitch.tv"]
let playerFiles = [
    "youtube-nocookie.com", "youtube.com", "googlevideo.com", "ytimg.com", "ggpht.com", "gstatic.com", "www.google.com", "jnn-pa.googleapis.com",
    "vimeo.com", "vimeocdn.com", "akamaized.net",
    "twitch.tv", "ttvnw.net", "live-video.net", "jtvnw.net", "twitchcdn.net",
    "doubleclick.net", "googlesyndication.com", "amazon-adsystem.com", "iabtechnologylab.com",
]

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private var server: Process?
    private var lifeline: Pipe?
    private var signals: DispatchSourceSignal?
    private var watch: NSKeyValueObservation?
    private var quitting = false
    private var voice: Voice!
    private var pressed: TimeInterval = 0 // when the person last pressed something in this window

    // MARK: Window

    func applicationDidFinishLaunching(_ note: Notification) {
        NSApp.mainMenu = menu()
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 900), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "Manifest"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        window.minSize = NSSize(width: 480, height: 420)
        window.collectionBehavior = [.fullScreenPrimary]
        window.delegate = self
        window.center()
        window.setFrameAutosaveName("Board")

        let setup = WKWebViewConfiguration()
        setup.mediaTypesRequiringUserActionForPlayback = [] // "play that video" is said or typed, so there is no click on the player itself
        setup.preferences.isElementFullscreenEnabled = true
        web = WKWebView(frame: .zero, configuration: setup)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        window.contentView = web
        voice = Voice(web: web, port: port)
        _ = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseUp, .keyDown]) { [weak self] event in
            self?.pressed = event.timestamp
            return event
        }
        // The title bar takes the colour the page names, so day and night reach the top edge.
        watch = web.observe(\.themeColor) { [weak self] web, _ in
            guard let color = web.themeColor else { return }
            self?.window.backgroundColor = color
            let seen = color.usingColorSpace(.sRGB)
            self?.window.appearance = NSAppearance(named: (seen?.brightnessComponent ?? 1) > 0.5 ? .aqua : .darkAqua)
        }
        signal(SIGTERM, SIG_IGN)
        signals = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        signals?.setEventHandler { NSApp.terminate(nil) }
        signals?.resume()
        seal { self.start() }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate()
    }

    /// Nothing in this window may load from anywhere but the board itself and the video players' own places, whatever a drawing's code
    /// tries. A drawing does not reach those either: the board serves it with rules of its own that let it load nothing.
    private func seal(withVideos: Bool = true, then next: @escaping () -> Void) {
        let hosts = withVideos ? playerFiles : []
        let videos: String = hosts.map { host in
            ",\n{\"trigger\":{\"url-filter\":\"^https://([^:/@]+[.])?" + host.replacingOccurrences(of: ".", with: "[.]") + "/\"},\"action\":{\"type\":\"ignore-previous-rules\"}}"
        }.joined(separator: "")
        let rules = """
        [{"trigger":{"url-filter":".*"},"action":{"type":"block"}},
         {"trigger":{"url-filter":"^http://localhost:\(port)/"},"action":{"type":"ignore-previous-rules"}},
         {"trigger":{"url-filter":"^http://127\\\\.0\\\\.0\\\\.1:\(port)/"},"action":{"type":"ignore-previous-rules"}},
         {"trigger":{"url-filter":"^data:"},"action":{"type":"ignore-previous-rules"}},
         {"trigger":{"url-filter":"^blob:"},"action":{"type":"ignore-previous-rules"}}\(videos)]
        """
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "board-\(port)", encodedContentRuleList: rules) { list, error in
            // Rather a board without videos than none at all.
            if list == nil && withVideos { self.seal(withVideos: false, then: next); return }
            guard let list else { self.stop("Manifest could not start safely", "The rules that keep drawings off the internet did not load. \(error?.localizedDescription ?? "")"); return }
            self.web.configuration.userContentController.add(list)
            next()
        }
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool { voice.stop("hidden"); NSApp.hide(nil); return false }
    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return true }

    // MARK: Server

    /// Uses a board that is already running, or starts the one inside this app.
    private func start() {
        ask { running in
            if running { self.web.load(URLRequest(url: home)); return }
            guard let node = self.find("node") else {
                self.stop("Manifest needs Node.js", "Install it from nodejs.org, version 22 or newer, then open Manifest again.", link: URL(string: "https://nodejs.org")!)
                return
            }
            let board = Bundle.main.resourceURL!.appendingPathComponent("board")
            let process = Process()
            process.executableURL = node
            process.arguments = [board.appendingPathComponent("server/main.mjs").path]
            process.currentDirectoryURL = board
            var env = ProcessInfo.processInfo.environment
            env["PORT"] = String(port)
            // An app opened from the Dock knows few folders; the tools the board uses live in these.
            env["PATH"] = ([node.deletingLastPathComponent().path] + self.folders + [env["PATH"] ?? "/usr/bin:/bin"]).joined(separator: ":")
            // The server ends when this pipe closes, so it never outlives the app, however the app ends.
            env["MANIFEST_APP"] = "1"; process.environment = env
            let line = Pipe(); process.standardInput = line; self.lifeline = line
            process.terminationHandler = { _ in DispatchQueue.main.async { if !self.quitting { self.server = nil; self.stopped() } } }
            do { try process.run() } catch { self.stop("Manifest could not start", error.localizedDescription); return }
            self.server = process
            self.wait(80)
        }
    }

    private func wait(_ left: Int) {
        ask { running in
            if running { self.web.load(URLRequest(url: home)) } else if left == 0 { self.stop("Manifest did not start", "The board did not answer. Quit and open Manifest again.") } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { self.wait(left - 1) } }
        }
    }

    private func ask(_ done: @escaping (Bool) -> Void) {
        var request = URLRequest(url: home.appendingPathComponent("api/state"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3)
        request.httpMethod = "GET"
        URLSession.shared.dataTask(with: request) { data, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200 && (data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })?["board"] != nil
            DispatchQueue.main.async { done(ok) }
        }.resume()
    }

    private let folders = ["\(NSHomeDirectory())/.local/bin", "/opt/homebrew/bin", "/usr/local/bin"]
    private func find(_ tool: String) -> URL? {
        let paths = (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init) + folders
        return paths.map { URL(fileURLWithPath: $0).appendingPathComponent(tool) }.first { FileManager.default.isExecutableFile(atPath: $0.path) }
    }

    private func stopped() {
        let alert = NSAlert()
        alert.messageText = "The board stopped"
        alert.informativeText = "Your board is saved. Start it again to go on."
        alert.addButton(withTitle: "Start again")
        alert.addButton(withTitle: "Quit")
        if alert.runModal() == .alertFirstButtonReturn { start() } else { NSApp.terminate(nil) }
    }

    private func stop(_ title: String, _ words: String, link: URL? = nil) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = words
        if link != nil { alert.addButton(withTitle: "Open nodejs.org") }
        alert.addButton(withTitle: "Quit")
        if alert.runModal() == .alertFirstButtonReturn, let link { NSWorkspace.shared.open(link) }
        NSApp.terminate(nil)
    }

    func applicationWillTerminate(_ note: Notification) {
        quitting = true
        guard let server, server.isRunning else { return }
        server.terminate() // it saves the board, then ends
        let end = Date().addingTimeInterval(3)
        while server.isRunning && Date() < end { usleep(20_000) }
    }

    // MARK: Pages and links

    private func isBoard(_ url: URL) -> Bool { ["localhost", "127.0.0.1"].contains(url.host ?? "") && url.port == port && url.scheme == "http" }

    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if isBoard(url) || url.absoluteString == "about:blank" { decisionHandler(.allow); return }
        if let frame = action.targetFrame, !frame.isMainFrame, action.navigationType != .linkActivated, mayPlay(url, from: action.sourceFrame) { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if action.navigationType == .linkActivated, mayOpen(action.sourceFrame) { outside(url) }
    }
    func webView(_ web: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if mayOpen(action.sourceFrame), let url = action.request.url { outside(url) }
        return nil
    }
    /// A video's player may load in a frame when the board's own page for that video asks for it (server/video.mjs), or the player itself. The
    /// window never leaves the board, and a drawing cannot turn into a player, which would take along what the drawing knows: its frame
    /// belongs to no address at all.
    private func mayPlay(_ url: URL, from frame: WKFrameInfo) -> Bool {
        guard url.scheme == "https" else { return false }
        // A player has frames of its own, for its advertisements among other things. They may come from the places listed above.
        if frame.securityOrigin.`protocol` == "https", isPlayerFile(frame.securityOrigin.host) { return isPlayerFile(url.host ?? "") }
        guard isPlayer(url) else { return false }
        // Read this way because the request can be missing, whatever its type says, and then the plain way would end the app.
        guard isBoard(frame), let request = frame.value(forKey: "request") as? URLRequest, let page = request.url else { return false }
        return isBoard(page) && page.path.hasPrefix("/video/") && page.path.hasSuffix("/player")
    }
    /// The browser opens for a link on the board's own page, and for one in a player that the person really pressed. A drawing cannot send anybody anywhere.
    private func mayOpen(_ frame: WKFrameInfo) -> Bool {
        return frame.isMainFrame || (isPlayer(frame) && ProcessInfo.processInfo.systemUptime - pressed < 1)
    }
    private func isBoard(_ frame: WKFrameInfo) -> Bool { let from = frame.securityOrigin; return from.`protocol` == "http" && ["localhost", "127.0.0.1"].contains(from.host) && from.port == port }
    private func isPlayerFile(_ host: String) -> Bool {
        for place in playerFiles where host == place || host.hasSuffix("." + place) { return true }
        return false
    }
    private func isPlayer(_ url: URL) -> Bool { return url.scheme == "https" && players.contains(url.host ?? "") }
    private func isPlayer(_ frame: WKFrameInfo) -> Bool { return frame.securityOrigin.`protocol` == "https" && players.contains(frame.securityOrigin.host) }
    /// Only the board listens, and it does that itself. No page in this window gets the microphone or the camera.
    func webView(_ web: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
    /// The page that showed the listening is going away.
    func webView(_ web: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { voice.stop("page") }
    private func outside(_ url: URL) { if ["https", "http"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) } }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { voice.stop("page"); web.reload() }

    // MARK: Menu

    @objc private func reload() { web.reload() }
    @objc private func showBoard() { window.makeKeyAndOrderFront(nil) }

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) { let menu = NSMenu(title: title); items.forEach(menu.addItem); let top = NSMenuItem(); top.submenu = menu; bar.addItem(top) }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = .command, _ target: AnyObject? = nil) -> NSMenuItem { let i = NSMenuItem(title: title, action: action, keyEquivalent: key); i.keyEquivalentModifierMask = modifiers; i.target = target; return i }
        add("Manifest", [item("About Manifest", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(), item("Hide Manifest", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), .separator(), item("Quit Manifest", #selector(NSApplication.terminate(_:)), "q")])
        // The page sees these keys first, so undo on the board is the board's own.
        add("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]), .separator(), item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"), item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [item("Reload", #selector(reload), "r", .command, self), item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        add("Window", [item("Close", #selector(NSWindow.performClose(_:)), "w"), item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), item("Zoom", #selector(NSWindow.performZoom(_:))), .separator(), item("Show Board", #selector(showBoard), "1", .command, self)])
        return bar
    }
}

let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
