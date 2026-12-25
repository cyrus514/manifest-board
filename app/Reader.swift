// Manifest Reader: tells the board which words another app's windows show, when the person asks for it.
//
// It only reads. Nothing in here clicks, types, or opens anything but the one web page it was asked to read.
// Password boxes, password managers and private browser windows are left out here, before anything reaches the board.
// macOS lets it work only after the person turns it on: System Settings, Privacy & Security, Accessibility.
//
// It is its own small app so that the permission belongs to this file alone and stays valid when the board is updated.
// Change it only when you must: every new build has to be allowed again. What the words mean is worked out in server/screen.mjs.
import AppKit
import ApplicationServices

// MARK: What is never read

let neverApps = ["com.1password", "com.agilebits", "com.bitwarden", "com.lastpass", "com.dashlane", "com.apple.passwords", "com.apple.keychainaccess", "org.keepassxc", "com.keepassium", "me.proton.pass", "com.nordpass", "com.nordsec.nordpass", "com.callpod", "com.keepersecurity", "in.sinew.enpass", "com.sinew.enpass", "com.roboform", "com.siber.roboform", "com.authy", "com.twofas", "com.apple.securityagent", "com.apple.localauthentication", "local.manifest"]
let neverSites = ["passwords.google.com", "bitwarden.com", "bitwarden.eu", "1password.com", "1password.ca", "1password.eu", "lastpass.com", "dashlane.com", "pass.proton.me", "keepersecurity.com", "keepersecurity.eu", "nordpass.com", "enpass.io", "roboform.com"]
let privateWindow = ["(incognito)", "(private)", "(inprivate)", "private browsing", "private window"]

func isNever(app id: String?) -> Bool { let id = (id ?? "").lowercased(); return neverApps.contains { id == $0 || id.hasPrefix($0 + ".") || id.hasPrefix($0 + "-") } }
/// A browser's own pages, such as its settings and saved passwords, and the pages of extensions. Apps made like a browser use other names.
func isBrowsersOwn(_ url: URL) -> Bool {
    if url.scheme == "about" { return !["about:blank", "about:srcdoc"].contains(url.absoluteString) }
    return ["chrome", "chrome-untrusted", "helium", "brave", "edge", "arc", "dia", "vivaldi", "opera", "orion", "chrome-extension", "moz-extension", "safari-web-extension", "extension", "devtools", "view-source"].contains(url.scheme ?? "")
}
func isNever(page url: URL) -> Bool {
    let host = (url.host ?? "").lowercased()
    return neverSites.contains { host == $0 || host.hasSuffix("." + $0) }
}

// MARK: Reading a window

let most = (nodes: 24_000, letters: 160_000, depth: 250)
let wanted = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXURLAttribute, kAXChildrenAttribute] as [String]
let skipped: Set<String> = ["AXMenuBar", "AXMenu", "AXScrollBar", "AXColumn", "AXSecureTextField", "AXGrowArea", "AXSplitter", "AXRuler"]

final class Walk {
    var nodes = 0, letters = 0, cut = false, loading = false, blocked = false
    var page: URL?
    let until: Date
    init(until: Date) { self.until = until }

    private func words(_ value: Any?, _ limit: Int) -> String? {
        let text: String
        if let s = value as? String { text = s } else if let a = value as? NSAttributedString { text = a.string } else if let n = value as? NSNumber { text = n.stringValue } else { return nil }
        let short = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return short.isEmpty ? nil : String(short.prefix(limit))
    }

    /// One thing in a window with everything inside it. Nil when it holds no words.
    func take(_ element: AXUIElement, _ depth: Int = 0) -> [String: Any]? {
        if nodes >= most.nodes || letters >= most.letters || depth > most.depth || Date() > until { cut = true; return nil }
        nodes += 1
        var found: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(element, wanted as CFArray, AXCopyMultipleAttributeOptions(), &found) == .success, let all = found as? [AnyObject], all.count == wanted.count else { return nil }
        let role = all[0] as? String ?? "", subrole = all[1] as? String ?? ""
        if skipped.contains(role) || skipped.contains(subrole) { return nil }
        let link = all[5] as? URL
        if role == "AXWebArea" {
            if let link, isBrowsersOwn(link) { return nil }
            if let link, isNever(page: link) { blocked = true; return nil }
            if page == nil { page = link }
            var loaded: CFTypeRef?
            if AXUIElementCopyAttributeValue(element, "AXLoaded" as CFString, &loaded) == .success, let done = loaded as? Bool, !done { loading = true }
        }
        var node: [String: Any] = ["r": role.hasPrefix("AX") ? String(role.dropFirst(2)) : role]
        if subrole.hasPrefix("AXLandmark") { node["s"] = String(subrole.dropFirst(2)) }
        for (key, at, limit) in [("t", 2, 600), ("d", 3, 600), ("v", 4, 20_000)] { if let text = words(all[at], limit) { node[key] = text; letters += text.count } }
        // Where a link goes, without the part that may hold a key to somebody's account.
        if role == "AXLink", let link, var parts = URLComponents(url: link, resolvingAgainstBaseURL: true), ["http", "https"].contains(parts.scheme ?? "") { parts.query = nil; parts.fragment = nil; parts.user = nil; parts.password = nil; if let text = parts.string { node["u"] = String(text.prefix(200)) } }
        let kids = (all[6] as? [AXUIElement] ?? []).compactMap { take($0, depth + 1) }
        if !kids.isEmpty { node["k"] = kids }
        let said = node["t"] != nil || node["d"] != nil || node["v"] != nil
        if !said && kids.isEmpty { return nil }
        if !said && kids.count == 1 && role == "AXGroup" && node["s"] == nil { return kids[0] }
        return node
    }
}

struct Window { let title: String; let page: URL?; let tree: [String: Any]; let letters: Int; let cut: Bool; let loading: Bool }
var sawPrivate = false, sawBlocked = false

func value(_ element: AXUIElement, _ name: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(element, name as CFString, &v) == .success ? v : nil }

/// The window in front first, then the others. At most five.
func windows(of app: AXUIElement, until: Date) -> [Window] {
    var list: [AXUIElement] = []
    for name in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] { if let w = value(app, name), CFGetTypeID(w) == AXUIElementGetTypeID() { list.append(w as! AXUIElement) } }
    list += value(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    var seen: [AXUIElement] = []
    for w in list where !seen.contains(where: { CFEqual($0, w) }) { seen.append(w) }
    return seen.prefix(5).compactMap { w in
        let title = value(w, kAXTitleAttribute) as? String ?? ""
        if privateWindow.contains(where: { title.lowercased().contains($0) }) { sawPrivate = true; return nil }
        let walk = Walk(until: until)
        let tree = walk.take(w)
        if walk.blocked { sawBlocked = true }
        guard let tree else { return nil }
        return Window(title: String(title.prefix(300)), page: walk.page, tree: tree, letters: walk.letters, cut: walk.cut, loading: walk.loading)
    }
}

// MARK: The small label that says a read is going on

func label(_ text: String) -> NSPanel {
    let words = NSTextField(labelWithString: text)
    words.font = .systemFont(ofSize: 13, weight: .medium); words.sizeToFit()
    let size = NSSize(width: words.frame.width + 32, height: 34)
    let panel = NSPanel(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
    let back = NSVisualEffectView(frame: NSRect(origin: .zero, size: size))
    back.material = .hudWindow; back.state = .active; back.wantsLayer = true; back.layer?.cornerRadius = 17; back.layer?.masksToBounds = true
    words.frame.origin = NSPoint(x: 16, y: (size.height - words.frame.height) / 2); back.addSubview(words)
    panel.contentView = back; panel.isOpaque = false; panel.backgroundColor = .clear; panel.hasShadow = true
    panel.level = .statusBar; panel.ignoresMouseEvents = true; panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
    if let screen = NSScreen.main { panel.setFrameOrigin(NSPoint(x: screen.visibleFrame.midX - size.width / 2, y: screen.visibleFrame.maxY - size.height - 8)) }
    panel.orderFrontRegardless()
    return panel
}

// MARK: Which apps are open

let anyPage = URL(string: "https://example.com")!
func openApps() -> [NSRunningApplication] { NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !isNever(app: $0.bundleIdentifier) } }
func browsers() -> Set<String> { Set(NSWorkspace.shared.urlsForApplications(toOpen: anyPage).compactMap { Bundle(url: $0)?.bundleIdentifier }) }

// MARK: Doing it

let given = CommandLine.arguments
let command = given.count > 1 ? given[1] : ""
func option(_ name: String) -> String? { guard let at = given.firstIndex(of: name), at + 1 < given.count else { return nil }; return given[at + 1] }

/// The answer goes to a file the board made for it, which nobody else can open, or to the terminal.
func answer(_ result: [String: Any]) -> Never {
    let data = (try? JSONSerialization.data(withJSONObject: result)) ?? Data("{}".utf8)
    guard let path = option("--out") else { FileHandle.standardOutput.write(data); exit(0) }
    let file = Darwin.open(path, O_WRONLY | O_TRUNC | O_NOFOLLOW)
    guard file >= 0 else { exit(2) }
    var about = stat()
    guard fstat(file, &about) == 0, about.st_uid == getuid(), about.st_mode & 0o077 == 0 else { exit(2) }
    FileHandle(fileDescriptor: file).write(data); close(file); exit(0)
}
func problem(_ code: String, _ more: [String: Any] = [:]) -> Never { answer(["ok": false, "problem": code].merging(more) { a, _ in a }) }

/// The page that was asked for, wherever its address says "www." or carries more than was asked.
func isSame(_ shown: URL?, _ asked: URL) -> Bool { plainAddress(shown) == plainAddress(asked) && (asked.query == nil || shown?.query == asked.query) }
/// Or a part of it that the site went to by itself, as from "following" to "following/live".
func isWithin(_ shown: URL?, _ asked: URL) -> Bool { isSame(shown, asked) || (asked.path.count > 1 && plainAddress(shown).hasPrefix(plainAddress(asked) + "/")) }
func plainAddress(_ url: URL?) -> String { guard let url else { return "" }; let host = (url.host ?? "").replacingOccurrences(of: "www.", with: ""); return host + (url.path == "/" ? "" : url.path) }

func open(_ url: URL, in app: URL) {
    let how = NSWorkspace.OpenConfiguration(); how.activates = false; how.addsToRecentItems = false
    let done = DispatchSemaphore(value: 0)
    NSWorkspace.shared.open([url], withApplicationAt: app, configuration: how) { _, _ in done.signal() }
    _ = done.wait(timeout: .now() + 10)
}
func bringForward(_ app: URL?) {
    guard let app else { return }
    let how = NSWorkspace.OpenConfiguration(); how.activates = true
    let done = DispatchSemaphore(value: 0)
    NSWorkspace.shared.openApplication(at: app, configuration: how) { _, _ in done.signal() }
    _ = done.wait(timeout: .now() + 5)
}

func read() -> Never {
    guard let id = option("--app") else { problem("no app") }
    if isNever(app: id) { problem("never") }
    let page = option("--open").flatMap { URL(string: $0) }
    if let page, page.scheme != "https" || isNever(page: page) { problem("never") }
    guard AXIsProcessTrusted() else { problem("not allowed") }
    let find = { NSRunningApplication.runningApplications(withBundleIdentifier: id).first }
    guard let place = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { problem("not there") }
    if find() == nil {
        guard let page else { problem("not open") }
        open(page, in: place)
        for _ in 0..<40 where find() == nil { usleep(250_000) }
    }
    guard let app = find() else { problem("not open") }
    let name = app.localizedName ?? id
    var shown: NSPanel?
    DispatchQueue.main.sync { shown = label("Manifest is reading \(name)") }
    _ = shown

    let element = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(element, 2)
    // Browsers, and apps made like one, describe their pages only when something that reads asks them to. Put back afterwards.
    let asks = ["AXManualAccessibility", "AXEnhancedUserInterface"]
    let were = asks.map { value(element, $0) as? Bool ?? false }
    for a in asks { AXUIElementSetAttributeValue(element, a as CFString, kCFBooleanTrue) }
    let before = NSWorkspace.shared.frontmostApplication
    var fronted = false
    func finish(_ result: [String: Any]) -> Never {
        for (a, was) in zip(asks, were) where !was { AXUIElementSetAttributeValue(element, a as CFString, kCFBooleanFalse) }
        if fronted, let before, before.processIdentifier != app.processIdentifier { bringForward(before.bundleURL) }
        answer(result)
    }

    let start = Date(); let end = start.addingTimeInterval(page == nil ? 16 : 28)
    let gone = { Date().timeIntervalSince(start) }
    var opened = false
    if let page {
        // The page may be on screen already. Then it is read where it is.
        while gone() < 2.5 && !opened { opened = windows(of: element, until: Date().addingTimeInterval(1.5)).contains { isSame($0.page, page) }; if !opened { usleep(400_000) } }
        if !opened { open(page, in: place) }
    }
    let from = Date(); let waited = { Date().timeIntervalSince(from) }
    var best: [Window] = []; var last = -1; var steady = 0
    while Date() < end {
        var now = windows(of: element, until: min(end, Date().addingTimeInterval(9)))
        if let page {
            let host = plainAddress(URL(string: "https://\(page.host ?? "")"))
            // Sites send people on to another address. It is taken as the answer only when the one that was asked for does not come:
            // first another page of the same site, then whatever is in front, such as a page to sign in.
            if let exact = now.first(where: { isWithin($0.page, page) }) { now = [exact] }
            else if waited() > 6, let near = now.first(where: { plainAddress($0.page).hasPrefix(host) }) { now = [near] }
            else { now = waited() > 9 ? Array(now.prefix(1)) : [] }
        }
        let letters = now.reduce(0) { $0 + $1.letters }
        if !now.isEmpty { best = now }
        steady = last > 0 && abs(letters - last) <= last / 50 ? steady + 1 : 0; last = letters // counters and chats never stand quite still
        let enough = letters > 300 && !now.contains { $0.loading }
        if enough && steady >= 1 && waited() > (page == nil ? 1.5 : 3) { break }
        if sawBlocked && now.isEmpty && page == nil { break }
        // A window that is covered, or on another desktop, may not draw itself. It comes forward for a moment, and goes back.
        if !fronted && waited() > (page == nil ? 5 : 9) && letters <= 300 { fronted = true; bringForward(app.bundleURL) }
        if waited() > (page == nil ? 11 : 20) { break }
        usleep(700_000)
    }
    if best.isEmpty { finish(["ok": false, "problem": sawBlocked ? "never" : sawPrivate ? "private" : "no window", "app": name]) }
    finish(["ok": true, "app": name, "id": id, "windows": best.map { w -> [String: Any] in
        var out: [String: Any] = ["title": w.title, "tree": w.tree, "cut": w.cut]
        if let p = w.page, var parts = URLComponents(url: p, resolvingAgainstBaseURL: true) { parts.query = nil; parts.fragment = nil; parts.user = nil; parts.password = nil; out["page"] = String((parts.string ?? "").prefix(300)) }
        return out
    }])
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
switch command {
case "list":
    let web = browsers(); let usual = NSWorkspace.shared.urlForApplication(toOpen: anyPage).flatMap { Bundle(url: $0)?.bundleIdentifier }
    answer(["ok": true, "apps": openApps().map { a -> [String: Any] in ["name": a.localizedName ?? "", "id": a.bundleIdentifier ?? "", "browser": web.contains(a.bundleIdentifier ?? ""), "usual": a.bundleIdentifier == usual] }])
case "check":
    answer(["ok": true, "allowed": AXIsProcessTrusted()])
case "ask":
    // Shows macOS's own question, then waits a while for the person to turn it on.
    let options = [kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary
    if AXIsProcessTrustedWithOptions(options) { answer(["ok": true, "allowed": true]) }
    let until = Date().addingTimeInterval(240)
    Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in if AXIsProcessTrusted() || Date() > until { answer(["ok": true, "allowed": AXIsProcessTrusted()]) } }
    app.run()
case "read":
    // Pages can be nested very deep, so this gets more room than a thread usually has.
    let work = Thread { read() }; work.stackSize = 32 << 20; work.qualityOfService = .userInitiated; work.start()
    app.run()
default:
    print("This small app belongs to Manifest. It reads other apps' windows when you ask the board to."); exit(0)
}
