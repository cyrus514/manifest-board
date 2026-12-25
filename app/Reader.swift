// Manifest Reader: finds things in other apps for the board, when the person asks for it.
//
// It opens an app, goes to a page in it, searches, and tells the board which words the window shows. It does that in the
// background: the mouse does not move and no keys are pressed. It is made to look things up, not to do things: `mayPress` refuses
// whatever sends, buys, changes or deletes, and it types only into search boxes.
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

// MARK: What may be pressed

/// Apps where a press can change the Mac itself.
let neverPressed = ["com.apple.systempreferences", "com.apple.terminal", "com.googlecode.iterm2", "com.apple.activitymonitor", "com.apple.diskutility", "com.apple.installer", "com.apple.wallet", "com.apple.scripteditor2", "com.apple.migrateassistant"]
/// Words on things that do something. What only leads somewhere is called "Usage", "Orders", "Following" or "Show more".
let acts: Set<String> = Set("send submit post publish reply comment share forward buy purchase pay checkout order subscribe unsubscribe donate tip gift transfer withdraw deposit trade sell bid book reserve delete remove erase clear trash archive discard empty reset restore uninstall install update upgrade downgrade download upload save apply confirm accept approve allow agree decline deny reject authorize authorise grant revoke enable disable activate deactivate turn block unblock report mute unmute follow unfollow join leave invite call answer hang start stop run play pause record resume retry regenerate interrupt cancel close quit exit logout signout signin login unlink connect disconnect merge deploy push commit create new add compose edit rename change replace move copy paste duplicate import export print sync react like dislike vote pin unpin rate yes ok okay done proceed continue redeem claim schedule restart shutdown eject mark star unstar flag snooze hide unhide assign tag set switch toggle try get test dial ring dismiss skip vote refund return".split(separator: " ").map(String.init))
let phrases = ["log out", "log off", "sign out", "sign off", "log in", "sign in", "sign up", "place your order", "get started", "take over", "voice channel", "stage channel", "huddle", "audio call", "video call"] // opening one of the last joins it
let doing: Set<String> = Set("logout signout logoff delete remove unsubscribe deactivate confirm checkout buy purchase pay transfer send authorize oauth oauth2 approve accept reset revoke cancel".split(separator: " ").map(String.init))
func wordsIn(_ text: String) -> [String] { text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init) }

/// "shop.example.com" and "www.example.com" are one site; "co.uk" is not.
func site(_ host: String?) -> String { let parts = (host ?? "").lowercased().split(separator: "."); let short = parts.count > 2 && parts[parts.count - 1].count == 2 && parts[parts.count - 2].count <= 3; return parts.suffix(short ? 3 : 2).joined(separator: ".") }

/// Whether something in a window only leads to where information is shown. When in doubt it says no.
func mayPress(_ role: String, _ subrole: String, _ name: String, _ link: URL?, _ page: URL?) -> Bool {
    let said = wordsIn(name); guard let first = said.first, name.count <= (role == "AXLink" || role == "AXRow" ? 300 : 160) else { return false }
    let low = " " + said.joined(separator: " ") + " "
    let does = acts.contains(first) || phrases.contains { low.contains(" " + $0 + " ") }
    switch role {
    case "AXLink":
        if does || (said.count <= 3 && said.contains(where: acts.contains)) { return false }
        guard let link else { return true }
        if !wordsIn(link.path + " " + (link.query ?? "")).allSatisfy({ !doing.contains($0) }) { return false }
        guard ["http", "https"].contains(link.scheme ?? "") else { return link.scheme == page?.scheme }
        return page?.host != nil && site(link.host) == site(page?.host) // never off to another site
    case "AXRow": return !(does || (said.count <= 3 && said.contains(where: acts.contains)))
    case "AXRadioButton": return subrole == "AXTabButton" && !(does || (said.count <= 3 && said.contains(where: acts.contains)))
    case "AXButton", "AXMenuButton", "AXPopUpButton", "AXMenuItem", "AXDisclosureTriangle": return !does && !said.contains(where: acts.contains)
    default: return false
    }
}
/// Names of the few ways to show one page, such as "Cost" beside "Limits". Only with these does a switch of views count as looking:
/// "Low" beside "High", or "Light" beside "Dark", would change a setting.
let views: Set<String> = Set("day days week weeks month months quarter year years hour hours today yesterday daily weekly monthly yearly d w m y h all overview limits usage cost costs tokens spend summary activity history recent latest top list table chart graph grid details stats statistics unread mentions following followers live offline upcoming past completed active inbox channels videos posts threads orders returns files messages people photos events tasks favorites favourites show by per view last this".split(separator: " ").map(String.init))
/// One of two to eight buttons side by side, of which exactly one is on.
func isView(_ element: AXUIElement, _ role: String, _ subrole: String, _ name: String, _ page: URL?) -> Bool {
    guard (role == "AXCheckBox" && ["AXToggleButton", "AXToggle"].contains(subrole)) || (role == "AXRadioButton" && subrole != "AXTabButton" && page == nil) else { return false }
    let said = wordsIn(name)
    guard !said.isEmpty, said.count <= 4, said.contains(where: { $0.count > 1 || views.contains($0) }), said.allSatisfy({ views.contains($0) || ($0.first!.isNumber && $0.count <= 4) || ($0.count == 1 && said.count > 1) }) else { return false }
    guard let over = value(element, kAXParentAttribute), CFGetTypeID(over) == AXUIElementGetTypeID() else { return false }
    let beside = (value(over as! AXUIElement, kAXChildrenAttribute) as? [AXUIElement] ?? []).filter { value($0, kAXRoleAttribute) as? String == role }
    return (2...8).contains(beside.count) && beside.filter { (value($0, kAXValueAttribute) as? NSNumber)?.intValue == 1 }.count == 1
}
/// The way back to what an app showed before the board went into it. The board asks for it by itself, never Claude, and only for
/// something that was marked as the current one then, such as a chat in a list. So its name may say anything longer than a button's.
func mayReturn(_ name: String) -> Bool { let said = wordsIn(name); let low = " " + said.joined(separator: " ") + " "; return !said.isEmpty && !phrases.contains { low.contains(" " + $0 + " ") } && !(said.count <= 3 && said.contains(where: acts.contains)) }
/// How much of two names is the same. A chat in a list may be called "Notes, working" first and "Notes, done" later.
func alike(_ a: String, _ b: String) -> Double { let x = Set(wordsIn(a)), y = Set(wordsIn(b)); return x.isEmpty || y.isEmpty ? 0 : Double(x.intersection(y).count) / Double(max(x.count, y.count)) }
let pressable: Set<String> = ["AXLink", "AXRow", "AXRadioButton", "AXButton", "AXMenuButton", "AXPopUpButton", "AXMenuItem", "AXDisclosureTriangle"]
/// Only a one-line search box. A box for messages is never typed in, whatever it is called.
func mayType(_ role: String, _ subrole: String, _ name: String) -> Bool { subrole == "AXSearchField" || (["AXTextField", "AXComboBox"].contains(role) && name.count <= 40 && !Set(wordsIn(name)).isDisjoint(with: ["search", "find", "filter"])) }

// MARK: Reading a window

/// How many things of one kind and name came before, over all windows of the app.
final class Count { private var seen: [String: Int] = [:]; func next(_ role: String, _ name: String) -> Int { let key = role + " " + name; let n = seen[key] ?? 0; seen[key] = n + 1; return n } }
struct Thing { let role: String; let name: String; let nth: Int; let types: Bool; let element: AXUIElement; var now = false }

let most = (nodes: 24_000, letters: 160_000, depth: 250)
let wanted = [kAXRoleAttribute, kAXSubroleAttribute, kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXURLAttribute, kAXChildrenAttribute, "AXARIACurrent", kAXSelectedAttribute] as [String]
let skipped: Set<String> = ["AXMenuBar", "AXScrollBar", "AXColumn", "AXSecureTextField", "AXGrowArea", "AXSplitter", "AXRuler"]

final class Walk {
    var nodes = 0, letters = 0, cut = false, loading = false, blocked = false
    var page: URL?
    var things: [Thing] = [], places: [Thing] = [] // what the board may press, and everything with a name that could be a way back
    let until: Date, count: Count
    init(until: Date, count: Count) { self.until = until; self.count = count }

    private func words(_ value: Any?, _ limit: Int) -> String? {
        let text: String
        if let s = value as? String { text = s } else if let a = value as? NSAttributedString { text = a.string } else if let n = value as? NSNumber { text = n.stringValue } else { return nil }
        let short = text.trimmingCharacters(in: .whitespacesAndNewlines)
        return short.isEmpty ? nil : String(short.prefix(limit))
    }

    private func inside(_ node: [String: Any]) -> String {
        var out: [String] = []
        for kid in node["k"] as? [[String: Any]] ?? [] { if out.count > 12 { break }; if let text = (kid["v"] ?? kid["t"] ?? kid["d"]) as? String { out.append(text) } else { let more = inside(kid); if !more.isEmpty { out.append(more) } } }
        return out.joined(separator: " ")
    }
    /// One thing in a window with everything inside it. Nil when it holds no words.
    func take(_ element: AXUIElement, _ depth: Int = 0) -> [String: Any]? {
        if nodes >= most.nodes || letters >= most.letters || depth > most.depth || Date() > until { cut = true; return nil }
        nodes += 1
        var found: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(element, wanted as CFArray, AXCopyMultipleAttributeOptions(), &found) == .success, let all = found as? [AnyObject], all.count == wanted.count else { return nil }
        let role = all[0] as? String ?? "", subrole = all[1] as? String ?? ""
        if skipped.contains(role) || skipped.contains(subrole) || (role == "AXMenu" && page == nil) { return nil }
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
        else if role == "AXLink", let link, let page, link.scheme == page.scheme, link.path.count > 1 { node["u"] = String(link.path.prefix(200)) } // inside an app made like a browser
        let kids = (all[6] as? [AXUIElement] ?? []).compactMap { take($0, depth + 1) }
        if !kids.isEmpty { node["k"] = kids }
        // What can be pressed or searched gets the name the board will ask for it by.
        let own = (node["t"] as? String) ?? (node["d"] as? String) ?? ""
        let types = mayType(role, subrole, own)
        let named = types || pressable.contains(role) || role == "AXCheckBox"
        let name = !named ? "" : String((own.isEmpty && !types ? inside(node) : own).split(whereSeparator: \.isWhitespace).joined(separator: " ").prefix(300))
        if pressable.contains(role) && !name.isEmpty {
            let current = all[7] as? String
            let now = (current != nil && !["", "false"].contains(current!)) || (role == "AXRow" && all[8] as? Bool == true) || (subrole == "AXTabButton" && (all[4] as? NSNumber)?.intValue == 1)
            places.append(Thing(role: role, name: name, nth: 0, types: false, element: element, now: now)); if now { node["c"] = name }
        }
        let shows = named && !types && isView(element, role, subrole, name, page); if shows { node["g"] = "view" }
        if types || shows || mayPress(role, subrole, name, link, page) {
            let nth = count.next(role, name)
            things.append(Thing(role: role, name: name, nth: nth, types: types, element: element))
            node["p"] = name; node["n"] = nth; if types { node["a"] = "type" }
        }
        let said = node["t"] != nil || node["d"] != nil || node["v"] != nil || types
        if !said && kids.isEmpty { return nil }
        if !said && kids.count == 1 && role == "AXGroup" && node["s"] == nil { return kids[0] }
        return node
    }
}

struct Window { let title: String; let page: URL?; let tree: [String: Any]; let letters: Int; let cut: Bool; let loading: Bool; let things: [Thing]; let places: [Thing] }
/// Where a page is, without the part that may hold a key to somebody's account.
func spot(_ w: Window) -> String { guard let p = w.page, var parts = URLComponents(url: p, resolvingAgainstBaseURL: true) else { return "" }; parts.query = nil; parts.fragment = nil; parts.user = nil; parts.password = nil; return String((parts.string ?? "").prefix(300)) }
var sawPrivate = false, sawBlocked = false

func value(_ element: AXUIElement, _ name: String) -> CFTypeRef? { var v: CFTypeRef?; return AXUIElementCopyAttributeValue(element, name as CFString, &v) == .success ? v : nil }

/// The window in front first, then the others. At most five.
func windows(of app: AXUIElement, until: Date) -> [Window] {
    var list: [AXUIElement] = []
    for name in [kAXFocusedWindowAttribute, kAXMainWindowAttribute] { if let w = value(app, name), CFGetTypeID(w) == AXUIElementGetTypeID() { list.append(w as! AXUIElement) } }
    list += value(app, kAXWindowsAttribute) as? [AXUIElement] ?? []
    var seen: [AXUIElement] = []
    for w in list where !seen.contains(where: { CFEqual($0, w) }) { seen.append(w) }
    let count = Count()
    return seen.prefix(5).compactMap { w in
        let title = value(w, kAXTitleAttribute) as? String ?? ""
        if privateWindow.contains(where: { title.lowercased().contains($0) }) { sawPrivate = true; return nil }
        let walk = Walk(until: until, count: count)
        let tree = walk.take(w)
        if walk.blocked { sawBlocked = true }
        guard let tree else { return nil }
        return Window(title: String(title.prefix(300)), page: walk.page, tree: tree, letters: walk.letters, cut: walk.cut, loading: walk.loading, things: walk.things, places: walk.places)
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

// MARK: Pressing, searching, scrolling

func actions(_ element: AXUIElement) -> [String] { var names: CFArray?; return AXUIElementCopyActionNames(element, &names) == .success ? names as? [String] ?? [] : [] }
/// Asks the app to do what a click on this would do. No mouse, no keys, and the window stays where it is.
func press(_ thing: Thing) -> Bool {
    let can = actions(thing.element)
    if can.contains("AXPress") { let result = AXUIElementPerformAction(thing.element, "AXPress" as CFString); return result == .success || result == .cannotComplete } // it may answer late
    if thing.role == "AXRow" { return AXUIElementSetAttributeValue(thing.element, kAXSelectedAttribute as CFString, kCFBooleanTrue) == .success }
    return false
}
func type(_ text: String, into thing: Thing) -> Bool {
    guard thing.types else { return false }
    AXUIElementSetAttributeValue(thing.element, kAXFocusedAttribute as CFString, kCFBooleanTrue)
    guard AXUIElementSetAttributeValue(thing.element, kAXValueAttribute as CFString, text as CFString) == .success else { return false }
    if actions(thing.element).contains("AXConfirm") { AXUIElementPerformAction(thing.element, "AXConfirm" as CFString) }
    return true
}
func changed(_ before: [Window], _ after: [Window]) -> Bool {
    let names = { (all: [Window]) in Set(all.flatMap { $0.things.map { $0.name } }) }; let size = { (all: [Window]) in all.reduce(0) { $0 + $1.letters } }
    return names(before).symmetricDifference(names(after)).count > 1 || abs(size(before) - size(after)) > max(20, size(before) / 50) || before.first?.title != after.first?.title
}
func reveal(_ thing: Thing) -> Bool { AXUIElementPerformAction(thing.element, "AXScrollToVisible" as CFString) == .success }

// MARK: Which apps are open

let anyPage = URL(string: "https://example.com")!
func openApps() -> [NSRunningApplication] { NSWorkspace.shared.runningApplications.filter { $0.activationPolicy == .regular && !isNever(app: $0.bundleIdentifier) } }
/// Apps on this Mac that are not open, so that one can be opened when it is asked for.
func otherApps(than open: Set<String>) -> [[String: Any]] {
    let files = FileManager.default; let home = files.homeDirectoryForCurrentUser
    let places = [URL(fileURLWithPath: "/Applications"), URL(fileURLWithPath: "/Applications/Utilities"), URL(fileURLWithPath: "/System/Applications"), home.appendingPathComponent("Applications")]
    return places.flatMap { (try? files.contentsOfDirectory(at: $0, includingPropertiesForKeys: nil)) ?? [] }.filter { $0.pathExtension == "app" }.compactMap { at in
        guard let id = Bundle(url: at)?.bundleIdentifier, !open.contains(id), !isNever(app: id) else { return nil }
        return ["name": at.deletingPathExtension().lastPathComponent, "id": id]
    }
}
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
func launch(_ app: URL) {
    let how = NSWorkspace.OpenConfiguration(); how.activates = false; how.addsToRecentItems = false
    let done = DispatchSemaphore(value: 0)
    NSWorkspace.shared.openApplication(at: app, configuration: how) { _, _ in done.signal() }
    _ = done.wait(timeout: .now() + 15)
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
    let act = option("--do")
    if act != nil && neverPressed.contains(id.lowercased()) { problem("not here") }
    var launched = false
    if find() == nil {
        launched = true
        if let page { open(page, in: place) } else { launch(place) }
        for _ in 0..<40 where find() == nil { usleep(250_000) }
        usleep(1_500_000)
    }
    guard let app = find() else { problem("not open") }
    let name = app.localizedName ?? id
    var shown: NSPanel?
    let target = option("--name") ?? ""
    DispatchQueue.main.sync { shown = label(act == nil ? "Manifest is reading \(name)" : act == "type" ? "Manifest is searching in \(name)" : act == "back" ? "Manifest is going back in \(name)" : "Manifest is opening \(target.count > 40 ? String(target.prefix(40)) + "…" : target) in \(name)") }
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

    let start = Date(); let end = start.addingTimeInterval((page == nil ? 16 : 28) + (launched ? 12 : 0) + (act == nil ? 0 : 10))
    let gone = { Date().timeIntervalSince(start) }
    var opened = false
    if let page {
        // The page may be on screen already. Then it is read where it is.
        while gone() < 2.5 && !opened { opened = windows(of: element, until: Date().addingTimeInterval(1.5)).contains { isSame($0.page, page) }; if !opened { usleep(400_000) } }
        if !opened { open(page, in: place) }
    }
    // A step that was chosen from the last read: the same thing is looked up again by its name, and checked again here.
    let host = option("--site")
    let here = { (all: [Window]) -> [Window] in guard let host else { return all }; let mine = all.filter { site($0.page?.host) == site(host) }; return mine.isEmpty ? all : mine }
    var stood: [Window]? // how it looked before the press
    if act == "back" {
        // Only while the app still shows what the board opened. When the person went elsewhere meanwhile, it stays there.
        let all = windows(of: element, until: Date().addingTimeInterval(6)); let left = option("--still") ?? ""
        guard all.contains(where: { left == ($0.page == nil ? $0.title : spot($0)) }) else { finish(["ok": true, "app": name, "windows": [], "back": "moved on"]) }
        let near = all.flatMap { $0.places }.filter { $0.role == option("--role") && mayReturn($0.name) }.map { ($0, $0.name == target ? 2 : alike($0.name, target)) }.max { $0.1 < $1.1 }
        guard let near, near.1 >= 0.6 else { finish(["ok": false, "problem": "gone", "app": name]) }
        let did = near.0.now || press(near.0); usleep(600_000)
        finish(["ok": did, "problem": "did not work", "app": name, "windows": [], "back": near.0.now ? "there already" : "pressed"])
    }
    if let act {
        let role = option("--role") ?? "", nth = Int(option("--nth") ?? "0") ?? 0
        var thing: Thing?; var all: [Window] = []
        while thing == nil && gone() < 9 {
            all = here(windows(of: element, until: Date().addingTimeInterval(6)))
            let same = all.flatMap { $0.things }.filter { $0.role == role && $0.name == target }
            thing = same.first { $0.nth == nth } ?? same.first
            if thing == nil { usleep(500_000) }
        }
        guard let thing else { finish(["ok": false, "problem": "gone", "app": name]) }
        let text = String((option("--text") ?? "").prefix(80))
        let did = act == "press" ? !thing.types && press(thing) : act == "type" ? type(text, into: thing) : act == "scroll" ? reveal(thing) : false
        if !did { finish(["ok": false, "problem": "did not work", "app": name]) }
        if act == "press" { stood = all }
        usleep(900_000)
    }

    let from = Date(); let waited = { Date().timeIntervalSince(from) }
    var best: [Window] = []; var last = -1; var steady = 0
    while Date() < end {
        var now = windows(of: element, until: min(end, Date().addingTimeInterval(9)))
        if let page {
            let home = plainAddress(URL(string: "https://\(page.host ?? "")"))
            // Sites send people on to another address. It is taken as the answer only when the one that was asked for does not come:
            // first another page of the same site, then whatever is in front, such as a page to sign in.
            if let exact = now.first(where: { isWithin($0.page, page) }) { now = [exact] }
            else if waited() > 6, let near = now.first(where: { plainAddress($0.page).hasPrefix(home) }) { now = [near] }
            else { now = waited() > 9 ? Array(now.prefix(1)) : [] }
        }
        else { now = here(now) }
        let letters = now.reduce(0) { $0 + $1.letters }
        if !now.isEmpty { best = now }
        steady = last > 0 && abs(letters - last) <= last / 50 ? steady + 1 : 0; last = letters // counters and chats never stand quite still
        // A window behind others may not draw what the press opened. If nothing seems to happen, it comes forward for a moment.
        let still = stood.map { !changed($0, now) } ?? false
        if still && waited() < 7 { if waited() > 3 && !fronted { fronted = true; bringForward(app.bundleURL) }; usleep(600_000); continue }
        let enough = letters > (act == nil ? 300 : 60) && !now.contains { $0.loading }
        if enough && steady >= 1 && waited() > (page == nil ? 1.5 : 3) { break }
        if sawBlocked && now.isEmpty && page == nil { break }
        // A window that is covered, or on another desktop, may not draw itself. It comes forward for a moment, and goes back.
        if !fronted && waited() > (page == nil ? 5 : 9) && letters <= (act == nil ? 300 : 60) { fronted = true; bringForward(app.bundleURL) }
        if waited() > (page == nil ? 11 : 20) + (launched ? 10 : 0) { break }
        usleep(700_000)
    }
    if best.isEmpty { finish(["ok": false, "problem": sawBlocked ? "never" : sawPrivate ? "private" : "no window", "app": name]) }
    finish(["ok": true, "app": name, "id": id, "windows": best.map { w -> [String: Any] in
        var out: [String: Any] = ["title": w.title, "tree": w.tree, "cut": w.cut]
        if w.page != nil { out["page"] = spot(w) }
        return out
    }])
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
switch command {
case "list":
    let web = browsers(); let usual = NSWorkspace.shared.urlForApplication(toOpen: anyPage).flatMap { Bundle(url: $0)?.bundleIdentifier }
    answer(["ok": true, "others": otherApps(than: Set(NSWorkspace.shared.runningApplications.compactMap { $0.bundleIdentifier })), "apps": openApps().map { a -> [String: Any] in ["name": a.localizedName ?? "", "id": a.bundleIdentifier ?? "", "browser": web.contains(a.bundleIdentifier ?? ""), "usual": a.bundleIdentifier == usual] }])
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
