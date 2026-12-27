// The Mac app around the board: a window of its own, and the board's server started and stopped with it. Voice.swift listens.
// Built by scripts/make-app.sh, which calls this file main.swift. The board itself is the same web page, served to this Mac only.
import AppKit
import WebKit

let port = ProcessInfo.processInfo.environment["PORT"].flatMap(Int.init) ?? 4848
let home = URL(string: "http://localhost:\(port)/")!
/// Another folder for the board, for trying things out. The tools Manifest fetches itself are beside the board's folder, as in server/main.mjs.
let dataFolder: String? = ProcessInfo.processInfo.environment["DATA_DIR"].flatMap { $0.isEmpty ? nil : URL(fileURLWithPath: $0).standardizedFileURL.path }
let tools = (dataFolder ?? "\(NSHomeDirectory())/Library/Application Support/Manifest") + " tools"

/// Videos on the board: the pages their players are on, and every place those players load from, as measured while each one played. The
/// last line is their advertisements, which this app does not take out. Nothing else on the internet may load.
let players = ["www.youtube-nocookie.com", "player.vimeo.com", "player.twitch.tv"]
let playerFiles = [
    "youtube-nocookie.com", "youtube.com", "googlevideo.com", "ytimg.com", "ggpht.com", "gstatic.com", "www.google.com", "jnn-pa.googleapis.com",
    "vimeo.com", "vimeocdn.com", "akamaized.net",
    "twitch.tv", "ttvnw.net", "live-video.net", "jtvnw.net", "twitchcdn.net",
    "doubleclick.net", "googlesyndication.com", "amazon-adsystem.com", "iabtechnologylab.com",
]

// MARK: What runs beside the window, on threads of its own

/// The first number of a Node.js's version, or nil when it does not run.
private func version(of node: URL) -> Int? {
    let process = Process()
    let out = Pipe()
    let over = DispatchSemaphore(value: 0)
    process.executableURL = node
    process.arguments = ["--version"]
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = out
    process.standardError = FileHandle.nullDevice
    process.terminationHandler = { _ in over.signal() }
    do { try process.run() } catch { return nil }
    if over.wait(timeout: .now() + 20) == .timedOut { process.terminate(); return nil }
    guard process.terminationStatus == 0 else { return nil }
    let said = String(decoding: out.fileHandleForReading.availableData, as: UTF8.self)
    guard said.hasPrefix("v") else { return nil }
    return Int(String(said.dropFirst().prefix(while: { $0.isNumber })))
}

/// The first Node.js in these folders that is new enough for the board. When there is none, the version of an older one that is there.
private func findNode(in folders: [String], _ done: @escaping (URL?, Int?) -> Void) {
    DispatchQueue.global(qos: .userInitiated).async {
        var older: Int?
        for folder in folders {
            let node = URL(fileURLWithPath: folder).appendingPathComponent("node")
            guard FileManager.default.isExecutableFile(atPath: node.path), let number = version(of: node) else { continue }
            if number >= 22 { DispatchQueue.main.async { done(node, nil) }; return }
            older = number
        }
        let found = older
        DispatchQueue.main.async { done(nil, found) }
    }
}

/// Runs something and passes on what it says, the newest line at a time, and in the end whether it went well.
private func follow(_ process: Process, said: @escaping (String) -> Void, over: @escaping (Bool) -> Void) throws {
    let out = Pipe()
    let ended = DispatchSemaphore(value: 0)
    process.standardInput = FileHandle.nullDevice
    process.standardOutput = out
    process.standardError = FileHandle.nullDevice
    process.terminationHandler = { _ in ended.signal() }
    try process.run()
    DispatchQueue.global(qos: .userInitiated).async {
        while true {
            let data = out.fileHandleForReading.availableData // waits for the next line; nothing means that this was all
            if data.isEmpty { break }
            guard let last = String(decoding: data, as: UTF8.self).split(separator: "\n").last else { continue }
            let line = String(last)
            DispatchQueue.main.async { said(line) }
        }
        ended.wait()
        let well = process.terminationStatus == 0
        DispatchQueue.main.async { over(well) }
    }
}

/// A new version takes this one's place by asking it to quit, and that has to work whatever is open here. If macOS keeps the app from
/// quitting, it ends all the same, and the server with it. The signal gets an empty answer and is not ignored: whatever is ignored here
/// would be ignored by all that the app starts, and then Cancel could not stop a download.
private func quitWhenAsked() -> DispatchSourceSignal {
    signal(SIGTERM) { _ in }
    let source = DispatchSource.makeSignalSource(signal: SIGTERM, queue: DispatchQueue.global())
    source.setEventHandler {
        DispatchQueue.main.async { NSApp.terminate(nil) }
        DispatchQueue.global().asyncAfter(deadline: .now() + 4) { _exit(0) }
    }
    source.resume()
    return source
}

// MARK: A small window for what comes before the board

/// Says in plain words what is missing or went wrong, how far something is, and has the buttons for it. It is not an alert on purpose:
/// while an alert is open, macOS holds back everything else in the app, also the request to quit that comes with a new version.
@MainActor
final class Notice: NSObject {
    private static let width: CGFloat = 400
    private let board: NSWindow
    private let window: NSWindow
    private let title = NSTextField(labelWithString: "")
    private let words = NSTextField(wrappingLabelWithString: "")
    private let bar = NSProgressIndicator()
    private let row = NSStackView()
    private var choices: [(String, () -> Void)] = []
    private(set) var isOpen = false

    init(over board: NSWindow) {
        self.board = board
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 448, height: 200), styleMask: [.titled], backing: .buffered, defer: false)
        super.init()
        window.title = "Manifest"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isReleasedWhenClosed = false
        title.font = NSFont.systemFont(ofSize: 15, weight: .semibold)
        words.font = NSFont.systemFont(ofSize: 13)
        words.preferredMaxLayoutWidth = Notice.width
        bar.style = .bar
        bar.minValue = 0
        bar.maxValue = 100
        row.orientation = .horizontal
        let stack = NSStackView(views: [title, words, bar, row])
        stack.orientation = .vertical
        stack.alignment = .leading
        stack.spacing = 14
        stack.translatesAutoresizingMaskIntoConstraints = false
        let box = NSView()
        box.addSubview(stack)
        window.contentView = box
        // A width of their own: the stack takes hidden views out, and a tie to the stack would be lost with that.
        for view in [words, bar, row] as [NSView] { view.widthAnchor.constraint(equalToConstant: Notice.width).isActive = true }
        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: box.topAnchor, constant: 8),
            stack.bottomAnchor.constraint(equalTo: box.bottomAnchor, constant: -20),
            stack.leadingAnchor.constraint(equalTo: box.leadingAnchor, constant: 24),
            stack.trailingAnchor.constraint(equalTo: box.trailingAnchor, constant: -24),
            stack.widthAnchor.constraint(equalToConstant: Notice.width),
        ])
    }

    /// The first choice is the one to press. It stands on the right, where Macs have it, and Return presses it, unless something is going on.
    func show(_ name: String, _ text: String, busy: Bool = false, _ choices: [(String, () -> Void)]) {
        self.choices = choices
        title.stringValue = name
        bar.isHidden = !busy
        row.isHidden = choices.isEmpty
        for old in row.views { row.removeView(old) }
        for index in choices.indices.reversed() {
            let button = NSButton(title: choices[index].0, target: self, action: #selector(press(_:)))
            button.tag = index
            button.controlSize = .large
            if index == 0 && !busy { button.keyEquivalent = "\r" }
            row.addView(button, in: .trailing)
        }
        step(text)
        if let box = window.contentView { window.setContentSize(box.fittingSize) }
        window.setFrameOrigin(NSPoint(x: board.frame.midX - window.frame.width / 2, y: board.frame.midY - window.frame.height / 2 + 60))
        isOpen = true
        front()
    }

    /// The newest line about how it goes. "Downloading, 40%" moves the bar as well.
    func step(_ line: String) {
        words.stringValue = line
        var share: Double?
        if line.hasSuffix("%"), let number = line.dropLast().split(separator: " ").last { share = Double(String(number)) }
        bar.isIndeterminate = share == nil
        if let share { bar.doubleValue = share } else { bar.startAnimation(nil) }
    }

    /// In front of the board's window, and moving along with it.
    func front() {
        guard isOpen else { return }
        if window.parent == nil { board.addChildWindow(window, ordered: .above) }
        window.makeKeyAndOrderFront(nil)
    }

    func close() {
        guard isOpen else { return }
        isOpen = false
        board.removeChildWindow(window)
        window.orderOut(nil)
        board.makeKeyAndOrderFront(nil)
    }

    @objc private func press(_ sender: NSButton) { if choices.indices.contains(sender.tag) { choices[sender.tag].1() } }
}

/// The board's page. The first press on a window of an app that is not in front only brings it there, unless this says otherwise.
final class Page: WKWebView {
    var takesFirst: () -> Bool = { false }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { return takesFirst() || super.acceptsFirstMouse(for: event) }
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate {
    private var window: NSWindow!
    private var web: WKWebView!
    private var server: Process?
    private var lifeline: Pipe?
    private var signals: DispatchSourceSignal?
    private var watch: NSKeyValueObservation?
    private var quitting = false
    private var voice: Voice!
    private var apps: Apps!
    private var pressed: TimeInterval = 0 // when the person last pressed something in this window
    private var notice: Notice!
    private var getting: Process? // fetches Node.js
    private var begun = Date() // when the board was last asked to start
    private var shown = false // it has answered since then
    private var loaded = false // its page is there and hears what the menu says
    private var wanted: String? // what the menu has to tell the page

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
        let pictures = Pictures(page: "http://localhost:\(port)")
        setup.setURLSchemeHandler(pictures, forURLScheme: Pictures.scheme) // the windows of other apps on the board
        let page = Page(frame: .zero, configuration: setup)
        page.takesFirst = { [weak self] in self?.apps?.isWorking ?? false }
        web = page
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = false
        // Apps that run on the board lie over its page, so both are in one view.
        let both = NSView(frame: NSRect(x: 0, y: 0, width: 1440, height: 900))
        web.frame = both.bounds
        web.autoresizingMask = [.width, .height]
        both.addSubview(web)
        window.contentView = both
        window.initialFirstResponder = web
        apps = Apps(over: web, in: both, pictures: pictures, keep: dataFolder == nil)
        voice = Voice(web: web, port: port, tools: tools)
        voice.isHere = { [weak self] in self?.apps.isHere ?? NSApp.isActive }
        notice = Notice(over: window)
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
        signals = quitWhenAsked()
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
         {"trigger":{"url-filter":"^\(Pictures.scheme):"},"action":{"type":"ignore-previous-rules"}},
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
    func applicationShouldHandleReopen(_ app: NSApplication, hasVisibleWindows: Bool) -> Bool { showBoard(); return true }

    // MARK: Server

    /// Starts the board inside this app, or uses one that is already running.
    private func start() {
        begun = Date()
        shown = false
        if notice.isOpen { notice.show("Starting your board", "One moment", busy: true, [("Quit", { self.quit() })]) }
        look()
    }
    private var waited: TimeInterval { return Date().timeIntervalSince(begun) }
    private func later(_ seconds: Double, _ next: @escaping () -> Void) { DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { next() } }

    /// The board of the app that this one replaces can need a moment to go. So a board that is running is used only when it stays, and a
    /// new one starts when the place is free. If it never seems to be, it starts anyway: then it says itself what is wrong.
    private func look() {
        ask { found in
            if found == .board && self.waited > 3 { self.open(); return }
            if found == .board || (found == .taken && self.waited < 8) { self.later(0.5) { self.look() }; return }
            findNode(in: self.places) { node, older in
                if let node { self.run(node) } else { self.offer(older) }
            }
        }
    }

    private func run(_ node: URL) {
        let board = Bundle.main.resourceURL!.appendingPathComponent("board")
        let process = Process()
        process.executableURL = node
        process.arguments = [board.appendingPathComponent("server/main.mjs").path]
        process.currentDirectoryURL = board
        var env = ProcessInfo.processInfo.environment
        env["PORT"] = String(port)
        if let dataFolder { env["DATA_DIR"] = dataFolder }
        // An app opened from the Dock knows few folders; the tools the board uses live in these.
        env["PATH"] = ([node.deletingLastPathComponent().path] + folders + [env["PATH"] ?? "/usr/bin:/bin"] + own).joined(separator: ":")
        // The server ends when this pipe closes, so it never outlives the app, however the app ends.
        env["MANIFEST_APP"] = "1"; process.environment = env
        let line = Pipe(); process.standardInput = line; lifeline = line
        process.terminationHandler = { over in DispatchQueue.main.async { self.ended(over) } }
        do { try process.run() } catch { stop("Manifest could not start", error.localizedDescription) { self.start() }; return }
        server = process
        wait(for: process)
    }

    private func wait(for process: Process) {
        ask { found in
            guard self.server === process else { return } // it ended, and `ended` goes on from there
            if found == .board { self.open() } else if self.waited < 60 { self.later(0.15) { self.wait(for: process) } } else {
                self.server = nil
                process.terminate()
                self.stop("Manifest did not start", "The board did not answer.") { self.start() }
            }
        }
    }

    private func open() {
        shown = true
        notice.close()
        web.load(URLRequest(url: home))
    }

    private func ended(_ process: Process) {
        if quitting || server !== process { return }
        server = nil
        if shown { notice.show("The board stopped", "Your board is saved. Start it again to go on.", [("Start again", { self.start() }), ("Quit", { self.quit() })]) }
        else { stop("Manifest did not start", "The board ended at once. Something else on this Mac may be in its place.") { self.start() } }
    }

    /// What is at the board's address: a board, nothing, or something that is no board or does not answer.
    private enum Place { case board, free, taken }
    private func ask(_ done: @escaping (Place) -> Void) {
        var request = URLRequest(url: home.appendingPathComponent("api/state"), cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 3)
        request.httpMethod = "GET"
        URLSession.shared.dataTask(with: request) { data, response, error in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200 && (data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] })?["board"] != nil
            let nobody = (error as? URLError)?.code == URLError.Code.cannotConnectToHost
            let found: Place = ok ? .board : (nobody ? .free : .taken)
            DispatchQueue.main.async { done(found) }
        }.resume()
    }

    /// Where tools are: the usual places, and after them what Manifest fetched itself. MANIFEST_PLACES is for trying out a Mac without Node.js.
    private let folders = ProcessInfo.processInfo.environment["MANIFEST_PLACES"].map { [$0] } ?? ["\(NSHomeDirectory())/.local/bin", "/opt/homebrew/bin", "/usr/local/bin"]
    private let own = ["\(tools)/bin", "\(tools)/node/bin"]
    private var places: [String] { return (ProcessInfo.processInfo.environment["PATH"] ?? "").split(separator: ":").map(String.init) + folders + own }

    private func stop(_ title: String, _ words: String, again: (() -> Void)? = nil) {
        var choices: [(String, () -> Void)] = [("Quit", { self.quit() })]
        if let again { choices.insert(("Try again", again), at: 0) }
        notice.show(title, words, choices)
    }
    private func quit() { NSApp.terminate(nil) }

    // MARK: Node.js, which the board runs on

    private func offer(_ older: Int?) {
        var words = "It is called Node.js, and your board runs on it. It is free and comes straight from its makers at nodejs.org: about 60 MB to download, 210 MB on this Mac."
        if let older { words += " The one this Mac has is version \(older), and the board needs 22 or newer. Yours stays as it is." }
        notice.show("Manifest needs one more thing", words, [("Get it", { self.getNode() }), ("Quit", { self.quit() })])
    }

    /// scripts/get-node.sh does it, and says how far it is.
    private func getNode() {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/bin/bash")
        process.arguments = [Bundle.main.resourceURL!.appendingPathComponent("board/scripts/get-node.sh").path, tools]
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = "/usr/bin:/bin:/usr/sbin:/sbin"
        process.environment = env
        notice.show("Getting Node.js", "Starting", busy: true, [("Cancel", { self.cancel() })])
        var last = ""
        do {
            try follow(process, said: { line in
                last = line
                if self.getting === process { self.notice.step(line) }
            }, over: { well in
                guard self.getting === process else { return } // it was cancelled
                self.getting = nil
                if well { self.start(); return }
                // The script gives its reason in a whole sentence. Without one it was cut off.
                self.failed(last.hasSuffix(".") || last.hasSuffix("?") ? last : "It stopped before it was done.")
            })
            getting = process
        } catch { failed(error.localizedDescription) }
    }
    private func failed(_ why: String) { stop("Node.js could not be fetched", why) { self.getNode() } }
    private func cancel() {
        guard let process = getting else { return }
        getting = nil
        process.terminate() // it takes away what it had so far
        begun = Date()
        look()
    }

    func applicationWillTerminate(_ note: Notification) {
        quitting = true
        getting?.terminate()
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
    func webView(_ web: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) { loaded = false; voice.stop("page"); apps.hide() }
    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) { loaded = true; tell() }
    private func outside(_ url: URL) { if ["https", "http"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) } }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { voice.stop("page"); web.reload() }

    // MARK: Menu

    @objc private func reload() { web.reload() }
    @objc private func showBoard() {
        if window.isMiniaturized { window.deminiaturize(nil) }
        window.makeKeyAndOrderFront(nil)
        notice.front()
    }
    @objc private func openSettings() { want("settings") }
    @objc private func openUpdates() { want("updates") }

    /// The page has the pop-ups for these. When it is not there yet, it is told as soon as it is.
    private func want(_ what: String) {
        showBoard()
        wanted = what
        tell()
    }
    private func tell() {
        guard loaded, let what = wanted else { return }
        wanted = nil
        web.evaluateJavaScript("dispatchEvent(new CustomEvent('manifest-open', { detail: '\(what)' }))", completionHandler: nil)
    }

    private func menu() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) { let menu = NSMenu(title: title); items.forEach(menu.addItem); let top = NSMenuItem(); top.submenu = menu; bar.addItem(top) }
        func item(_ title: String, _ action: Selector?, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = .command, _ target: AnyObject? = nil) -> NSMenuItem { let i = NSMenuItem(title: title, action: action, keyEquivalent: key); i.keyEquivalentModifierMask = modifiers; i.target = target; return i }
        add("Manifest", [item("About Manifest", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), item("Check for Updates…", #selector(openUpdates), "", .command, self), .separator(), item("Settings…", #selector(openSettings), ",", .command, self), .separator(), item("Hide Manifest", #selector(NSApplication.hide(_:)), "h"), item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]), .separator(), item("Quit Manifest", #selector(NSApplication.terminate(_:)), "q")])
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
