// Apps on the board: websites that run in a card. Each one is a web view of its own that lies over its card in the window. The page says where every
// card is and what covers it (web/js/board/apps.js); nothing in here decides what is opened. An app that is not on the web keeps its own window, which
// is moved over its card: app/Neighbours.swift.
//
// These pages come from the internet, so they are kept apart from the board: other cookies, other rules, no way to talk to the board's page, and
// no way to reach this Mac or anything in the home network. The board's own web view still loads nothing from outside.
import AppKit
import WebKit

/// Lets every press through that is not for a page.
final class Overlay: NSView {
    override var isFlipped: Bool { return true }
    override func hitTest(_ point: NSPoint) -> NSView? {
        let hit = super.hitTest(point)
        return hit === self ? nil : hit
    }
}

/// One page, cut out where something of the board lies over it.
final class Pane: NSView {
    let web: WKWebView
    var home: URL?
    var inUse = false
    var crashes = 0
    var watches: [NSKeyValueObservation] = []
    private var holes: [(rect: NSRect, radius: CGFloat)] = []

    init(_ web: WKWebView) {
        self.web = web
        super.init(frame: NSRect(x: 0, y: 0, width: 960, height: 640))
        wantsLayer = true
        web.frame = bounds
        web.autoresizingMask = [.width, .height]
        addSubview(web)
    }
    required init?(coder: NSCoder) { return nil }

    override var isFlipped: Bool { return true }
    /// A page takes presses and scrolling only while the person uses it, and never where something lies over it.
    override func hitTest(_ point: NSPoint) -> NSView? {
        guard inUse, let above = superview else { return nil }
        let here = convert(point, from: above)
        for hole in holes where hole.rect.contains(here) { return nil }
        return super.hitTest(point)
    }

    func place(_ rect: NSRect, zoom: CGFloat, holes: [(rect: NSRect, radius: CGFloat)]) {
        if frame != rect { frame = rect }
        if web.superview === self, web.frame != bounds { web.frame = bounds }
        if abs(web.pageZoom - zoom) > 0.0005 { web.pageZoom = zoom }
        self.holes = holes
        cut(corner: 12 * zoom)
    }
    private func round(_ rect: NSRect, _ radius: CGFloat) -> CGPath {
        let most = max(0, min(radius, rect.width / 2 - 0.1, rect.height / 2 - 0.1))
        return CGPath(roundedRect: rect, cornerWidth: most, cornerHeight: most, transform: nil)
    }
    private func cut(corner: CGFloat) {
        guard let layer, bounds.width > 2, bounds.height > 2 else { return }
        // The upper edge is straight, because the head of the card is above it.
        var path = round(bounds, corner).union(CGPath(rect: NSRect(x: 0, y: 0, width: bounds.width, height: bounds.height / 2), transform: nil))
        for hole in holes { path = path.subtracting(round(hole.rect, hole.radius)) }
        if !layer.contentsAreFlipped() {
            var turned = CGAffineTransform(translationX: 0, y: bounds.height).scaledBy(x: 1, y: -1)
            path = path.copy(using: &turned) ?? path
        }
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        let shape = layer.mask as? CAShapeLayer ?? CAShapeLayer()
        shape.frame = layer.bounds
        shape.path = path
        if layer.mask !== shape { layer.mask = shape }
        CATransaction.commit()
    }
}

@MainActor
final class Apps: NSObject, WKScriptMessageHandler, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, NSWindowDelegate {
    private weak var board: WKWebView?
    private let overlay = Overlay()
    private let keep: Bool
    private let pictures: Pictures
    private var panes: [String: Pane] = [:]
    private var windows: [WKWebView: NSWindow] = [:] // what a page opened, such as a sign-in
    private var rules: WKContentRuleList?
    private var waiting: [[String: Any]] = []
    private var broken: String?
    private var quiet = false
    private var neighbours: Neighbours!
    /// Where the apps keep who is signed in: a place of their own, apart from the board and from Safari.
    private static let store = UUID(uuidString: "6D3B2C1E-5A0F-4E7B-9C64-8F1D2A7E4B90")!

    /// `keep` is off while trying things out: then everything is forgotten when the app ends.
    init(over board: WKWebView, in root: NSView, pictures: Pictures, keep: Bool) {
        self.board = board
        self.keep = keep
        self.pictures = pictures
        super.init()
        overlay.frame = root.bounds
        overlay.autoresizingMask = [.width, .height]
        root.addSubview(overlay, positioned: .above, relativeTo: board)
        neighbours = Neighbours(board: board, pictures: pictures, tell: { [weak self] in self?.tell($0) })
        board.configuration.userContentController.add(self, name: "apps")
        seal()
    }

    /// No page in a card reaches this Mac or the home network, not even with a hidden request. Without these rules no app opens at all.
    private func seal() {
        let near = ["localhost", "[^/:@]+[.]localhost", "[^/:@]+[.]local", "127[.][0-9.]+", "0[.]0[.]0[.]0", "10[.][0-9.]+", "192[.]168[.][0-9.]+", "169[.]254[.][0-9.]+", "172[.]1[6-9][.][0-9.]+", "172[.]2[0-9][.][0-9.]+", "172[.]3[01][.][0-9.]+"]
        var list: [[String: Any]] = near.map { host in ["trigger": ["url-filter": "^[a-z]+://([^/]*@)?\(host)[:/]"], "action": ["type": "block"]] }
        list.append(["trigger": ["url-filter": "^[a-z]+://([^/]*@)?\\["], "action": ["type": "block"]])
        guard let data = try? JSONSerialization.data(withJSONObject: list) else { return }
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "apps-1", encodedContentRuleList: String(decoding: data, as: UTF8.self)) { made, error in
            DispatchQueue.main.async {
                self.rules = made
                if made == nil { self.broken = "Apps could not start safely. \(error?.localizedDescription ?? "")" }
                self.lay(self.waiting)
            }
        }
    }

    // MARK: What the page says

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let board, message.webView === board, board.url?.path == "/", let body = message.body as? [String: Any], let what = body["do"] as? String else { return }
        if what == "lay" {
            let all = body["apps"] as? [[String: Any]] ?? []
            neighbours.lay(all.prefix(12).compactMap { app in
                guard let id = app["id"] as? String, let name = app["mac"] as? String else { return nil }
                func number(_ key: String) -> CGFloat { return CGFloat((app[key] as? NSNumber)?.doubleValue ?? 0) }
                func rect(_ list: [NSNumber]) -> CGRect? { return list.count < 4 ? nil : CGRect(x: list[0].doubleValue, y: list[1].doubleValue, width: list[2].doubleValue, height: list[3].doubleValue) }
                let use = app["use"] as? Bool ?? false ? rect(app["at"] as? [NSNumber] ?? []) : nil, holes = (app["holes"] as? [[NSNumber]] ?? []).compactMap { rect($0) }
                // An address only of the kind a page here may have, and only as an address: the browser gets it as a word of its own.
                let url = (app["url"] as? String).map { text in URL(string: text).flatMap { Apps.isOutside($0) ? $0.absoluteString : nil } ?? "refused" }
                return Neighbours.Entry(id: id, name: name, url: url, profile: app["profile"] as? String, size: CGSize(width: max(1, number("w")), height: max(1, number("h"))), wide: Int(max(0, min(8000, number("px")))), show: app["show"] as? Bool ?? false, use: use, holes: holes.map { $0.offsetBy(dx: use?.minX ?? 0, dy: use?.minY ?? 0) }, works: app["works"] as? Bool ?? false)
            })
            lay(all.filter { $0["mac"] == nil })
            return
        }
        if what == "live" { tell(["type": "live", "from": pictures.from]); return }
        if what == "quiet" {
            quiet = body["on"] as? Bool ?? false
            for pane in panes.values { pane.web.setAllMediaPlaybackSuspended(quiet) {} }
            return
        }
        guard let id = body["id"] as? String else { return }
        if neighbours.has(id) { neighbours.act(what, id); return }
        guard let pane = panes[id] else { return }
        switch what {
        case "back": pane.web.goBack()
        case "reload": if pane.web.url == nil, let home = pane.home { pane.web.load(URLRequest(url: home)) } else { pane.web.reload() }
        case "shot": shoot(id)
        default: break
        }
    }

    private func lay(_ apps: [[String: Any]]) {
        waiting = apps
        guard let rules else {
            if let broken { for app in apps { if let id = app["id"] as? String { tell(["type": "failed", "id": id, "why": broken]) } } }
            return
        }
        var there = Set<String>()
        var using: Pane?
        for app in apps.prefix(12) {
            guard let id = app["id"] as? String, let text = app["url"] as? String, let url = URL(string: text), Apps.isOutside(url) else { continue }
            there.insert(id)
            let pane = panes[id] ?? open(id, rules)
            if pane.home != url { pane.home = url; pane.web.load(URLRequest(url: url)) }
            func number(_ key: String) -> CGFloat { return CGFloat((app[key] as? NSNumber)?.doubleValue ?? 0) }
            let shown = app["show"] as? Bool ?? false
            if shown, pane.web.fullscreenState == .notInFullscreen {
                let holes: [(rect: NSRect, radius: CGFloat)] = (app["holes"] as? [[NSNumber]] ?? []).compactMap { hole in
                    guard hole.count == 5 else { return nil }
                    let n = hole.map { CGFloat($0.doubleValue) }
                    return (rect: NSRect(x: n[0], y: n[1], width: n[2], height: n[3]), radius: n[4])
                }
                pane.place(NSRect(x: number("x"), y: number("y"), width: max(1, number("w")), height: max(1, number("h"))), zoom: max(0.1, number("z")), holes: holes)
            }
            if pane.isHidden == shown { pane.isHidden = !shown }
            pane.inUse = app["use"] as? Bool ?? false
            if pane.inUse { using = pane }
        }
        for (id, pane) in panes where !there.contains(id) { close(pane); panes[id] = nil }
        focus(using)
    }
    /// The keys go to the page in use, and back to the board after that.
    private func focus(_ pane: Pane?) {
        guard let window = overlay.window, let now = window.firstResponder as? NSView? else { return }
        let inside = now.map { $0.isDescendant(of: overlay) } ?? false
        if let pane { if !pane.isHidden, now.map({ !$0.isDescendant(of: pane) }) ?? true { window.makeFirstResponder(pane.web) } } else if inside, let board { window.makeFirstResponder(board) }
    }
    /// Whether the person is at the board, or in a window that lies on it.
    var isHere: Bool { return neighbours.isHere }
    var isWorking: Bool { return neighbours.isWorking }
    /// The board's page is going away; the next one says again where everything is.
    func hide() { for pane in panes.values { pane.isHidden = true }; neighbours.hide() }

    private func tell(_ news: [String: Any]) {
        guard let board, let data = try? JSONSerialization.data(withJSONObject: news) else { return }
        board.evaluateJavaScript("window.manifestApps && window.manifestApps(\(String(decoding: data, as: UTF8.self)))", completionHandler: nil)
    }

    // MARK: A page

    /// A plain https address out on the internet.
    private static func isOutside(_ url: URL) -> Bool {
        guard url.scheme?.lowercased() == "https", let host = url.host?.lowercased(), url.user == nil, url.password == nil else { return false }
        guard host.contains("."), !host.contains(":"), let last = host.split(separator: ".").last, last.contains(where: { $0.isLetter }) else { return false }
        return !["localhost", "local", "internal", "home", "lan"].contains(String(last))
    }
    /// The name Safari goes by on this version of macOS. Without it many sites take the page for an unknown browser and stay shut.
    private static var browser: String {
        let mac = ProcessInfo.processInfo.operatingSystemVersion.majorVersion
        return "Version/\(mac >= 26 ? mac : mac + 3).0 Safari/605.1.15"
    }
    private func open(_ id: String, _ rules: WKContentRuleList) -> Pane {
        let setup = WKWebViewConfiguration()
        setup.websiteDataStore = keep ? WKWebsiteDataStore(forIdentifier: Apps.store) : WKWebsiteDataStore.nonPersistent()
        setup.userContentController.add(rules)
        setup.applicationNameForUserAgent = Apps.browser
        setup.preferences.isElementFullscreenEnabled = true
        setup.preferences.javaScriptCanOpenWindowsAutomatically = false
        let web = WKWebView(frame: .zero, configuration: setup)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        let pane = Pane(web)
        pane.isHidden = true
        overlay.addSubview(pane)
        panes[id] = pane
        if quiet { web.setAllMediaPlaybackSuspended(true) {} }
        let news: () -> Void = { [weak self] in DispatchQueue.main.async { self?.report(id) } }
        pane.watches = [web.observe(\.title) { _, _ in news() }, web.observe(\.canGoBack) { _, _ in news() }, web.observe(\.url) { _, _ in news() }]
        return pane
    }
    private func close(_ pane: Pane) {
        pane.watches = []
        pane.web.stopLoading()
        pane.web.navigationDelegate = nil
        pane.web.uiDelegate = nil
        pane.web.pauseAllMediaPlayback {}
        pane.removeFromSuperview()
    }
    private func id(of web: WKWebView) -> String? { return panes.first { $0.value.web === web }?.key }
    private func report(_ id: String) {
        guard let pane = panes[id], let url = pane.web.url else { return }
        tell(["type": "page", "id": id, "title": pane.web.title ?? "", "url": url.absoluteString, "back": pane.web.canGoBack])
    }
    /// The board shows this picture while the page itself is hidden. It stays in the window's memory.
    private func shoot(_ id: String) {
        guard let pane = panes[id], !pane.isHidden, pane.bounds.width > 40, pane.web.url != nil, pane.window?.occlusionState.contains(.visible) == true else { return }
        let setup = WKSnapshotConfiguration()
        setup.snapshotWidth = NSNumber(value: Double(min(1000, pane.bounds.width)))
        setup.afterScreenUpdates = false
        pane.web.takeSnapshot(with: setup) { [weak self] image, _ in
            guard let data = image?.tiffRepresentation, let bits = NSBitmapImageRep(data: data), let jpeg = bits.representation(using: .jpeg, properties: [.compressionFactor: 0.7]) else { return }
            self?.tell(["type": "shot", "id": id, "src": "data:image/jpeg;base64,\(jpeg.base64EncodedString())"])
        }
    }

    // MARK: Going somewhere

    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        let whole = action.targetFrame?.isMainFrame ?? true
        if action.shouldPerformDownload { decisionHandler(.download); return }
        switch url.scheme?.lowercased() ?? "" {
        case "https": decisionHandler(Apps.isOutside(url) ? .allow : .cancel)
        case "about", "blob", "data": decisionHandler(.allow)
        case "http":
            decisionHandler(.cancel)
            // Old links say http. The same page is nearly always there with https too.
            var safe = URLComponents(url: url, resolvingAgainstBaseURL: false)
            safe?.scheme = "https"
            if whole, let next = safe?.url, Apps.isOutside(next) { web.load(URLRequest(url: next)) }
        case "mailto":
            decisionHandler(.cancel)
            if action.navigationType == .linkActivated { NSWorkspace.shared.open(url) }
        default: decisionHandler(.cancel) // a page may not start other apps
        }
    }
    func webView(_ web: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let head = (response.response as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition")?.lowercased() ?? ""
        decisionHandler(head.hasPrefix("attachment") || !response.canShowMIMEType ? .download : .allow)
    }
    func webView(_ web: WKWebView, didCommit navigation: WKNavigation!) { windows[web]?.title = web.url?.host ?? "Manifest" }
    func webView(_ web: WKWebView, didFinish navigation: WKNavigation!) {
        guard let id = id(of: web) else { return }
        panes[id]?.crashes = 0
        report(id)
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.8) { self.shoot(id) }
    }
    func webView(_ web: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let problem = error as NSError
        // Going somewhere else before a page was there, or a download in its place, is no trouble.
        if problem.code == NSURLErrorCancelled || problem.domain == "WebKitErrorDomain" { return }
        guard let id = id(of: web) else { return }
        let why: String
        switch problem.code {
        case NSURLErrorNotConnectedToInternet, NSURLErrorNetworkConnectionLost: why = "There is no internet connection"
        case NSURLErrorCannotFindHost, NSURLErrorDNSLookupFailed: why = "There is no website at this address"
        case NSURLErrorTimedOut, NSURLErrorCannotConnectToHost: why = "The website does not answer"
        default: why = error.localizedDescription
        }
        tell(["type": "failed", "id": id, "why": why])
    }
    func webViewWebContentProcessDidTerminate(_ web: WKWebView) {
        guard let id = id(of: web), let pane = panes[id] else { return }
        pane.crashes += 1
        if pane.crashes < 3 { web.reload() } else { tell(["type": "failed", "id": id, "why": "This page stopped working"]) }
    }

    // MARK: Windows a page opens

    /// The same place, by the last two parts of its name.
    private func isSame(_ one: URL?, _ other: URL?) -> Bool {
        func end(_ url: URL?) -> String { return (url?.host ?? "").split(separator: ".").suffix(2).joined(separator: ".") }
        return !end(one).isEmpty && end(one) == end(other)
    }
    /// A link to somewhere else goes to the person's browser. A sign-in, or another page of the same site, gets a window here, or it would know nothing of the card.
    func webView(_ web: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures features: WKWindowFeatures) -> WKWebView? {
        let url = action.request.url
        if action.navigationType == .linkActivated, features.width == nil, features.height == nil, !isSame(url, web.url) {
            if let url, ["https", "http"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
            return nil
        }
        guard windows.count < 6 else { return nil }
        let size = NSSize(width: min(1200, max(380, CGFloat(features.width?.doubleValue ?? 980))), height: min(900, max(420, CGFloat(features.height?.doubleValue ?? 720))))
        let view = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: configuration)
        view.navigationDelegate = self
        view.uiDelegate = self
        let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.titled, .closable, .resizable], backing: .buffered, defer: false)
        window.title = url?.host ?? "Manifest"
        window.isReleasedWhenClosed = false
        window.contentView = view
        window.delegate = self
        window.center()
        windows[view] = window
        window.makeKeyAndOrderFront(nil)
        return view
    }
    func webViewDidClose(_ web: WKWebView) { windows[web]?.close() }
    func windowWillClose(_ note: Notification) {
        guard let window = note.object as? NSWindow, let web = windows.first(where: { $0.value === window })?.key else { return }
        web.stopLoading()
        web.navigationDelegate = nil
        web.uiDelegate = nil
        windows[web] = nil
    }

    // MARK: What a page asks

    private func ask(_ web: WKWebView, _ frame: WKFrameInfo, _ words: String, _ buttons: [String], field: NSTextField? = nil, _ done: @escaping (Bool) -> Void) {
        guard let window = web.window else { done(false); return }
        let alert = NSAlert()
        alert.messageText = "\(frame.securityOrigin.host) says"
        alert.informativeText = String(words.prefix(1500))
        for name in buttons { alert.addButton(withTitle: name) }
        alert.accessoryView = field
        alert.beginSheetModal(for: window) { answer in done(answer == .alertFirstButtonReturn) }
    }
    func webView(_ web: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        ask(web, frame, message, ["OK"]) { _ in completionHandler() }
    }
    func webView(_ web: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        ask(web, frame, message, ["OK", "Cancel"]) { completionHandler($0) }
    }
    func webView(_ web: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String, defaultText: String?, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (String?) -> Void) {
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        field.stringValue = defaultText ?? ""
        ask(web, frame, prompt, ["OK", "Cancel"], field: field) { completionHandler($0 ? field.stringValue : nil) }
    }
    func webView(_ web: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        guard let window = web.window else { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.canChooseFiles = true
        panel.beginSheetModal(for: window) { answer in completionHandler(answer == .OK ? panel.urls : nil) }
    }
    /// The microphone only after the person says yes, and not while the board itself listens. This app does not use the camera at all.
    func webView(_ web: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        decisionHandler(type == .microphone && !quiet ? .prompt : .deny)
    }

    // MARK: Downloads

    func webView(_ web: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ web: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        guard let window = download.webView?.window ?? overlay.window else { completionHandler(nil); return }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK, let place = panel.url else { completionHandler(nil); return }
            try? FileManager.default.removeItem(at: place) // the panel has asked whether to replace it
            completionHandler(place)
        }
    }
}
