// Manifest Windows: holds the windows of other apps for their cards on the board, and puts them back afterwards.
//
// A window lies hidden beneath the board and keeps one size. Its card shows a live picture of it, taken here when the person allowed that (Screen & System
// Audio Recording): of a window that lies on a card, and of no other. The picture goes to the board only and is kept nowhere.
// While the person uses a card, the board lets the pointer through to the window beneath. The card may look smaller or larger than the window, so the pointer's
// place is worked out here for as long as it is over that card, and nowhere else. The first press on a card is passed on to its window in the same way.
//
// Besides that it opens the app, or an address in a small window of the browser, when the person opened that card. Such a small window it closes
// again together with its card, with the window's own close button. It reads no words in a window and types nothing: it only looks at where a window is,
// how large, of which kind, and whether it is minimised or in full screen. It listens to the Manifest it lies in and to nobody else, and ends together with it.
//
// It is its own small app so that the permissions (System Settings, Privacy & Security) belong to this file alone and stay valid when
// the board is updated. Change it only when you must: every new build has to be allowed again. What lies where is worked out in app/Neighbours.swift.
import AppKit
import ApplicationServices
import ScreenCaptureKit
import VideoToolbox

// MARK: Which apps

let folders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", NSHomeDirectory() + "/Applications"]
/// The app of that name in the usual folders, or in a folder of its maker inside one of them. A name is only a name, never a way to somewhere else.
func appNamed(_ name: String) -> URL? {
    guard !name.isEmpty, name.count < 200, !name.contains("/"), !name.hasPrefix("."), !name.contains("\0") else { return nil }
    let files = FileManager.default
    let deeper = folders.flatMap { folder in ((try? files.contentsOfDirectory(atPath: folder)) ?? []).filter { !$0.hasPrefix(".") && !$0.hasSuffix(".app") }.sorted().map { folder + "/" + $0 } }
    for folder in folders + deeper where files.fileExists(atPath: "\(folder)/\(name).app/Contents/Info.plist") { return URL(fileURLWithPath: "\(folder)/\(name).app") }
    return name.lowercased() == "finder" ? finder : nil
}
/// The Finder lies among parts of macOS that nobody opens by name, so it is the only one from there.
let finder = URL(fileURLWithPath: "/System/Library/CoreServices/Finder.app")
/// Where a running app may come from. Safari is shown in Applications and lies in a place of its own, which macOS names in two ways.
func isUsual(_ url: URL?) -> Bool {
    guard let url else { return false }
    if url.standardizedFileURL.path == finder.path { return true }
    let above = url.standardizedFileURL.deletingLastPathComponent()
    return (folders + ["/System/Cryptexes/App/System/Applications", "/System/Volumes/Preboot/Cryptexes/App/System/Applications"]).contains { above.path == $0 || above.deletingLastPathComponent().path == $0 }
}
func isOurs(_ id: String) -> Bool { return id.lowercased().hasPrefix("local.manifest") }

// MARK: One window

func value(_ element: AXUIElement, _ name: String) -> (found: CFTypeRef?, error: AXError) {
    var found: CFTypeRef?
    let error = AXUIElementCopyAttributeValue(element, name as CFString, &found)
    return (found, error)
}
func isOn(_ element: AXUIElement, _ name: String) -> Bool { return value(element, name).found as? Bool ?? false }
/// An app that hangs would hold up everything here for six seconds with every question. One second has to do.
func application(_ pid: pid_t) -> AXUIElement {
    let element = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(element, 1)
    return element
}
/// The number of a window, as macOS counts them. No header names the way to ask for it, so it may be missing.
let numberOf = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "_AXUIElementGetWindow").map { unsafeBitCast($0, to: (@convention(c) (AXUIElement, UnsafeMutablePointer<UInt32>) -> Int32).self) }
func number(of window: AXUIElement) -> Int? { var out: UInt32 = 0; return numberOf?(window, &out) == 0 && out != 0 ? Int(out) : nil }
func frame(_ window: AXUIElement) -> CGRect? {
    var at = CGPoint.zero, size = CGSize.zero
    guard let a = value(window, kAXPositionAttribute).found, let b = value(window, kAXSizeAttribute).found, CFGetTypeID(a) == AXValueGetTypeID(), CFGetTypeID(b) == AXValueGetTypeID(),
          AXValueGetValue(a as! AXValue, .cgPoint, &at), AXValueGetValue(b as! AXValue, .cgSize, &size) else { return nil }
    return CGRect(origin: at, size: size)
}
func put(_ window: AXUIElement, _ rect: CGRect) {
    var at = rect.origin, size = rect.size
    guard let a = AXValueCreate(.cgPoint, &at), let b = AXValueCreate(.cgSize, &size) else { return }
    // The place comes twice: a size that does not fit on the display it is still on is cut down, and a new size can push it away.
    AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, a)
    AXUIElementSetAttributeValue(window, kAXSizeAttribute as CFString, b)
    AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, a)
}

// MARK: The windows it holds

struct Held { let window: AXUIElement; let app: NSRunningApplication; let was: CGRect; let made: Bool; var size: CGSize?; var asks = false; let since = Date() } // made: opened for its card, and gone with it. size: what it surely has now. asks: which file to open, and the file comes in another window
var held: [String: Held] = [:]
var wanted: [String: Int] = [:] // the latest take of each card, so that an older one that still waits stops
var turns = 0
var asked = false
var line: Int32 = -1

let saying = DispatchQueue(label: "line") // a picture and a message never get into each other
/// One line of JSON. After one with a `picture` come that many bytes of it.
func tell(_ news: [String: Any], _ picture: Data? = nil) {
    guard var data = try? JSONSerialization.data(withJSONObject: news) else { return }
    data.append(10)
    if let picture { data.append(picture) }
    saying.async {
        data.withUnsafeBytes { bytes in
            var sent = 0
            while sent < bytes.count { let n = write(line, bytes.baseAddress! + sent, bytes.count - sent); if n <= 0 { return }; sent += n }
        }
    }
}
func numbers(_ rect: CGRect) -> [String: Any] { return ["x": rect.minX, "y": rect.minY, "w": rect.width, "h": rect.height] }

/// The browsers built on Chromium open an address in a small window of one profile, without tabs and address bar, when they are started once more with these words.
func isChromium(_ app: URL) -> Bool {
    // Many apps carry Chromium in them; a browser is one that takes addresses.
    let kinds = Bundle(url: app)?.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]] ?? []
    guard kinds.contains(where: { ($0["CFBundleURLSchemes"] as? [String] ?? []).contains("https") }) else { return false }
    let inside = app.appendingPathComponent("Contents/Frameworks").path
    return ((try? FileManager.default.contentsOfDirectory(atPath: inside)) ?? []).contains { $0.hasSuffix(" Framework.framework") && $0 != "Electron Framework.framework" && FileManager.default.fileExists(atPath: "\(inside)/\($0)/Resources/chrome_100_percent.pak") }
}
/// Without an address: the same as a press on the app in the Dock. It starts, or answers with a window if it runs without one.
func open(_ app: URL, _ address: String?, _ profile: String?) {
    let how = NSWorkspace.OpenConfiguration()
    how.activates = false
    if address == nil, let profile, isChromium(app) { how.arguments = ["--profile-directory=\(profile)"] }
    guard let address, let url = URL(string: address) else { NSWorkspace.shared.openApplication(at: app, configuration: how) { _, _ in }; return }
    guard isChromium(app) else { NSWorkspace.shared.open([url], withApplicationAt: app, configuration: how) { _, _ in }; return }
    how.createsNewApplicationInstance = true // it hands the address to the one that runs, and ends
    how.arguments = (profile.map { ["--profile-directory=\($0)"] } ?? []) + ["--app=\(address)"]
    NSWorkspace.shared.openApplication(at: app, configuration: how) { _, _ in }
}
/// Every normal window of an app, its main one first. Some apps draw their own window and do not call it a normal one: with `loose` a large one of those counts when there is no other.
func windows(_ app: NSRunningApplication, loose: Bool = false) -> [AXUIElement] {
    let element = application(app.processIdentifier)
    let main = value(element, kAXMainWindowAttribute).found, all = value(element, kAXWindowsAttribute).found as? [AXUIElement] ?? []
    var list = main.map { CFGetTypeID($0) == AXUIElementGetTypeID() ? [$0 as! AXUIElement] : [] } ?? []
    list += all.filter { one in !list.contains { CFEqual($0, one) } }
    for one in list { AXUIElementSetMessagingTimeout(one, 1) }
    let normal = list.filter { value($0, kAXSubroleAttribute).found as? String == kAXStandardWindowSubrole }
    guard normal.isEmpty, loose else { return normal }
    return list.filter { one in
        let kind = value(one, kAXSubroleAttribute).found as? String ?? kAXUnknownSubrole
        return [kAXUnknownSubrole, kAXDialogSubrole].contains(kind) && frame(one).map { $0.width >= 400 && $0.height >= 300 } ?? false
    }
}

/// The windows of these apps as macOS itself counts them: on every desktop, and also while the app is too busy to answer.
func counted(_ apps: [NSRunningApplication]) -> [Int: CGRect] {
    let pids = Set(apps.map { Int($0.processIdentifier) }), list = CGWindowListCopyWindowInfo([.optionAll, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
    return list.reduce(into: [:]) { all, one in
        guard let pid = one[kCGWindowOwnerPID as String] as? Int, pids.contains(pid), one[kCGWindowLayer as String] as? Int == 0, let number = one[kCGWindowNumber as String] as? Int,
              let bounds = one[kCGWindowBounds as String] as? [String: Any], let frame = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return }
        all[number] = frame
    }
}
/// Which of these windows was opened for a card: the only one that was not there before. A window that is taken here is closed later, so when two could be it, it is none.
/// It may lie exactly on another one, so it goes by its number. Only a window whose number nobody knows is found by its place.
func opened(_ all: [(number: Int?, frame: CGRect)], before: Set<Int>, now: [Int: CGRect]) -> Int? {
    func same(_ a: CGRect, _ b: CGRect) -> Bool { return abs(a.minX - b.minX) < 3 && abs(a.minY - b.minY) < 3 && abs(a.width - b.width) < 3 && abs(a.height - b.height) < 3 }
    // One the app does not name, because it is on another desktop, counts too: then the one that is seen may be the person's. The low strips are menu bars of full screen.
    let came = now.filter { !before.contains($0.key) && $0.value.height >= 100 }
    guard came.count == 1, let one = came.first else { return nil }
    if let at = all.firstIndex(where: { $0.number == one.key }) { return at }
    let new = all.indices.filter { at in all[at].number == nil && same(one.value, all[at].frame) && !now.contains { before.contains($0.key) && same($0.value, all[at].frame) } }
    return new.count == 1 ? new[0] : nil
}
/// Whether an app that was started behind the others is asked for a window once more, as by a second press in the Dock. TextEdit comes up with none after a new document
/// was thrown away in it. `ready`: for how long it has been there without one. One that still starts, or shows its first picture, brings its window by itself.
func asksAgain(ready: Double, seen: [CGRect], asked: Bool) -> Bool { return !asked && ready > 2.5 && !seen.contains { $0.width >= 100 && $0.height >= 100 } }
var opening = 0 // the take whose small window is on its way. The next one waits, or two cards would get each other's

/// One window for one card: with an address a new window that shows it, otherwise the main one that no other card has.
func take(_ id: String, _ name: String, _ address: String?, _ profile: String?) {
    turns += 1
    let turn = turns
    wanted[id] = turn
    guard let url = appNamed(name), let bundle = Bundle(url: url)?.bundleIdentifier else { tell(["id": id, "state": "failed", "why": "There is no app called \(name.prefix(60)) in your Applications folder"]); return }
    let path = url.path
    guard !isOurs(bundle) else { tell(["id": id, "state": "failed", "why": "Manifest cannot lie on its own board"]); return }
    guard address?.hasPrefix("https://") ?? true, profile?.range(of: "^(Default|Profile [0-9]{1,4})$", options: .regularExpression) != nil || profile == nil else { tell(["id": id, "state": "failed", "path": path, "why": "This address cannot be opened here"]); return }
    guard AXIsProcessTrusted() else { tell(["id": id, "state": "asks", "path": path]); return }
    func there(_ one: Held) { tell(numbers(frame(one.window) ?? one.was).merging(["id": id, "state": "there", "path": path, "pid": Int(one.app.processIdentifier)]) { a, _ in a }) }
    if let one = held[id], !one.app.isTerminated, frame(one.window) != nil, fetching.contains(id) || !isOn(one.window, kAXMinimizedAttribute) { there(one); return } // it still has it
    held[id] = nil
    func running() -> [NSRunningApplication] { return NSRunningApplication.runningApplications(withBundleIdentifier: bundle).filter { isUsual($0.bundleURL) && !$0.isTerminated } }
    let most: Double = running().isEmpty ? 40 : 15 // a large app takes its time to start
    let made = address != nil && isChromium(url), before = address == nil || made ? [] : running().flatMap { windows($0) }
    var start = Date(), sent = false, bare: Date?, asked = false // since when it runs without any window, and whether it was asked for one again
    if address != nil, !made { sent = true; open(url, address, profile) }
    // A browser that just starts brings back the windows of last time. They are the person's: it starts without the address, and that comes once they are all there.
    var known: Set<Int> = [], since = Date(), started = false
    func again(_ seconds: Double) { DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { look() } }
    func ready() -> Bool {
        if opening != 0, opening != turn { start = Date(); since = start; return false }
        opening = turn
        let apps = running()
        if apps.isEmpty, !started { started = true; open(url, nil, profile) }
        let now = Set(counted(apps).keys)
        if now != known { known = now; since = Date() }
        let young = started || apps.contains { $0.launchDate.map { -$0.timeIntervalSinceNow < 15 } ?? false }
        return !apps.isEmpty && (!young || (-since.timeIntervalSinceNow > 3 && (!now.isEmpty || -start.timeIntervalSinceNow > 10)))
    }
    // A small window opens on the desktop where its browser is in full screen, and there it can lie on no card. Out of full screen, all its windows come to the board's desktop.
    var left = Date.distantPast
    func isWide(_ apps: [NSRunningApplication]) -> Bool {
        let wide = apps.flatMap { windows($0) }.filter { isOn($0, "AXFullScreen") }
        if !wide.isEmpty, -left.timeIntervalSinceNow > 3 { left = Date(); for one in wide { AXUIElementSetAttributeValue(one, "AXFullScreen" as CFString, kCFBooleanFalse) } }
        return !wide.isEmpty
    }
    func look() {
        // Its card was closed while the small window was still on its way: then that is closed too, once it is there.
        let unwanted = wanted[id] != turn
        guard !unwanted || (made && sent) else { if opening == turn { opening = 0 }; return }
        if made, !sent {
            if ready() {
                if isWide(running()), -start.timeIntervalSinceNow < 10 { again(0.4); return }
                sent = true
                start = Date()
                open(url, address, profile)
            } else if -start.timeIntervalSinceNow > 30 { opening = 0; tell(["id": id, "state": "failed", "path": path, "why": "\(name) did not start"]); return }
            again(0.2)
            return
        }
        let waited = Date().timeIntervalSince(start)
        var full = false, taken = false
        for app in running() {
            var list = windows(app, loose: address == nil && waited > 4)
            let free = list.filter { one in !held.values.contains { CFEqual($0.window, one) } }
            taken = taken || free.count < list.count
            // A new window is waited for. Some browsers open an address in a window they have: then it is that one, in front. The others never lose the
            // window the person works in to a card.
            if made { let seen = free.compactMap { one in frame(one).map { (one, $0) } }; list = opened(seen.map { (number(of: $0.0), $0.1) }, before: known, now: counted([app])).map { [seen[$0].0] } ?? [] } else { list = address != nil && waited < 6 ? free.filter { one in !before.contains { CFEqual($0, one) } } : free }
            let element = application(app.processIdentifier)
            if isOn(element, kAXHiddenAttribute) { AXUIElementSetAttributeValue(element, kAXHiddenAttribute as CFString, kCFBooleanFalse) }
            guard let window = list.first(where: { !isOn($0, kAXMinimizedAttribute) }) ?? list.first else { continue }
            if unwanted { if opening == turn { opening = 0 }; press(window); return }
            if made, isWide([app]) { full = true; continue }
            if isOn(window, "AXFullScreen") { full = true; AXUIElementSetAttributeValue(window, "AXFullScreen" as CFString, kCFBooleanFalse); continue }
            if isOn(window, kAXMinimizedAttribute) { AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanFalse); continue } // it is taken once it is out
            guard let was = frame(window) else { continue }
            let one = Held(window: window, app: app, was: was, made: made, size: nil, asks: value(window, kAXIdentifierAttribute).found as? String == "open-panel")
            held[id] = one
            after[id] = nil
            if opening == turn { opening = 0 }
            there(one)
            return
        }
        if waited > (unwanted || (taken && address == nil) ? 5 : most) {
            if opening == turn { opening = 0 }
            if unwanted { return }
            tell(["id": id, "state": "failed", "path": path, "why": full ? "\(name) is in full screen. Take it out of that, then try again" : taken && address == nil ? "The window of \(name) already lies on another card" : "\(name) did not show a window"])
            return
        }
        if !sent, !full { sent = true; open(url, nil, nil) }
        else if address == nil, !full, !taken {
            let apps = running(), seen = Array(counted(apps).values); bare = apps.isEmpty || !apps.allSatisfy { $0.isFinishedLaunching } || !apps.allSatisfy { windows($0, loose: true).isEmpty } ? nil : bare ?? Date()
            if asksAgain(ready: bare.map { -$0.timeIntervalSinceNow } ?? 0, seen: seen, asked: asked) { asked = true; open(url, nil, nil) }
        }
        again(0.4)
    }
    look()
}
/// Another window of the app that hangs over the one on a card but does not move with it by itself, such as a second one that was opened there: how far it lies from the card's own.
struct Along { let number: Int, by: CGPoint }
func along(_ said: Any?) -> [Along] {
    return (said as? [[NSNumber]] ?? []).prefix(12).compactMap { $0.count == 3 && $0[1...].allSatisfy { $0.doubleValue.isFinite && abs($0.doubleValue) < 100_000 } ? Along(number: $0[0].intValue, by: CGPoint(x: $0[1].doubleValue, y: $0[2].doubleValue)) : nil }
}
/// A window of the app on this card, by its number.
func window(_ no: Int, of one: Held) -> AXUIElement? {
    let element = application(one.app.processIdentifier), all = value(element, kAXWindowsAttribute).found as? [AXUIElement] ?? []
    return all.first { number(of: $0) == no }
}
func take(_ company: [Along], with one: Held, to at: CGPoint) { for it in company { if let other = window(it.number, of: one) { move(other, CGPoint(x: at.x + it.by.x, y: at.y + it.by.y)) } } }

var next: [String: (rect: CGRect, moving: Bool, along: [Along])] = [:]
var due = false
/// Places can come faster than an app can follow. Only the newest one of each window counts, so it never runs behind.
func later(_ id: String, _ rect: CGRect, _ moving: Bool, _ along: [Along] = []) {
    next[id] = (rect, moving && (next[id]?.moving ?? true), along) // one that waits for its answer still gets it, for the newest place
    guard !due else { return }
    due = true
    DispatchQueue.main.async {
        due = false
        let all = next
        next = [:]
        for (id, one) in all { place(id, one.rect, one.moving, one.along) }
    }
}
var placed: [String: Date] = [:]
var places: [String: Int] = [:] // the latest place of each card, so that telling an older one again stops
/// Every place is answered with where the window really is now, because an app need not get as small as it is told to. Not when it only goes along with the
/// board's own window: then the place is set and nothing else.
func place(_ id: String, _ rect: CGRect, _ moving: Bool, _ company: [Along] = [], told: [Double] = [0.15, 0.25, 0.6]) {
    guard moving || AXIsProcessTrusted() else { tell(["id": id, "state": "asks"]); return }
    guard let one = held[id] else { tell(["id": id, "state": "gone"]); return }
    placed[id] = Date()
    let turn = (places[id] ?? 0) + 1
    places[id] = turn
    calm(one.app) // one that glides would say where it is on its way, and miss the next place
    if moving || one.size == rect.size { move(one.window, rect.origin) } else { put(one.window, rect) }
    take(company, with: one, to: rect.origin)
    if moving { return }
    guard var now = frame(one.window) else { drop(id); return }
    if one.size == rect.size, abs(now.minX - rect.minX) > 2 || abs(now.minY - rect.minY) > 2 || now.size != rect.size { put(one.window, rect); now = frame(one.window) ?? now }
    // A window that has only just opened does not listen yet and keeps the size it came with. It is told again before that counts as its own.
    if one.made, now.size != rect.size, now.size == one.was.size, -one.since.timeIntervalSinceNow < 3, let wait = told.first {
        DispatchQueue.main.asyncAfter(deadline: .now() + wait) { if places[id] == turn, held[id] != nil { place(id, rect, false, company, told: Array(told.dropFirst())) } }
        return
    }
    held[id]?.size = now.size == rect.size ? rect.size : nil
    tell(numbers(now).merging(["id": id, "state": "placed", "pid": Int(one.app.processIdentifier)]) { a, _ in a })
}
func move(_ window: AXUIElement, _ to: CGPoint) {
    var at = to
    if let a = AXValueCreate(.cgPoint, &at) { AXUIElementSetAttributeValue(window, kAXPositionAttribute as CFString, a) }
}
/// Some apps glide to every new place when a program that helps people to read the screen is, or was, there. That is off while a window moves, and back a second later.
var glides: [pid_t: Bool] = [:]
func calm(_ app: NSRunningApplication) {
    let pid = app.processIdentifier
    guard glides[pid] == nil else { return }
    let element = application(pid)
    let on = !NSWorkspace.shared.isVoiceOverEnabled && isOn(element, "AXEnhancedUserInterface")
    glides[pid] = on
    if on { AXUIElementSetAttributeValue(element, "AXEnhancedUserInterface" as CFString, kCFBooleanFalse) }
}
func glideAgain(now: Bool = false) {
    guard !glides.isEmpty, now || !placed.values.contains(where: { -$0.timeIntervalSinceNow < 1 }) else { return }
    for (pid, on) in glides where on { AXUIElementSetAttributeValue(application(pid), "AXEnhancedUserInterface" as CFString, kCFBooleanTrue) }
    glides = [:]
}

// MARK: The pointer over a card in use

/// The window whose card is in use: where its picture lies on the screen, how large that is compared with the window, and where the window really lies.
/// `over`: where the pictures lie of what hangs on that window. They may reach over its edge, and the pointer goes through there in the same way.
struct Aim { let id: String, number: Int; var picture: CGRect; var scale: CGFloat; var at: CGPoint; var over: [CGRect] = [], along: [Along] = []; var asked = Date(); func covers(_ point: CGPoint) -> Bool { return picture.contains(point) || over.contains { $0.contains(point) } } }
var aim: Aim?
var tap: CFMachPort?
var pressed: (from: CGPoint, to: CGPoint)? // a press goes on where it began, whatever moves meanwhile
/// The same place in the window as the pointer has in its picture.
func through(_ point: CGPoint, _ aim: Aim) -> CGPoint { return CGPoint(x: aim.at.x + (point.x - aim.picture.minX) / aim.scale, y: aim.at.y + (point.y - aim.picture.minY) / aim.scale) }
/// Where macOS shows a window right now. Some apps say they moved before they have.
func place(of number: Int) -> CGPoint? {
    guard let one = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(number)) as? [[String: Any]])?.first, let bounds = one[kCGWindowBounds as String] as? [String: Any] else { return nil }
    return CGRect(dictionaryRepresentation: bounds as CFDictionary)?.origin
}
/// Puts the window so that the pointer is over the same thing in it as in the picture. macOS does not let every window go everywhere, so where it really came to is asked.
func take(aim new: Aim) {
    guard let one = held[new.id], AXIsProcessTrusted() else { return }
    var now = new
    calm(one.app)
    placed[new.id] = Date()
    if aim?.id != new.id || aim.map({ abs($0.at.x - new.at.x) >= 0.5 || abs($0.at.y - new.at.y) >= 0.5 }) ?? true { move(one.window, new.at); now.at = frame(one.window)?.origin ?? new.at; take(new.along, with: one, to: now.at) } else { now.at = place(of: new.number) ?? aim!.at }
    aim = now
    // When picture and window are the same size and lie in the same place there is nothing to work out, and the pointer is left alone.
    listen(abs(now.scale - 1) > 0.002 || abs(now.at.x - now.picture.minX) > 1 || abs(now.at.y - now.picture.minY) > 1)
    tell(["id": new.id, "state": "aimed", "x": now.at.x, "y": now.at.y])
}
func loose() { aim = nil; pressed = nil; listen(false) }
func listen(_ on: Bool) {
    if on, tap == nil {
        let kinds: [CGEventType] = [.mouseMoved, .leftMouseDown, .leftMouseUp, .leftMouseDragged, .rightMouseDown, .rightMouseUp, .rightMouseDragged, .otherMouseDown, .otherMouseUp, .otherMouseDragged, .scrollWheel]
        tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .defaultTap, eventsOfInterest: kinds.reduce(0) { $0 | (1 << CGEventMask($1.rawValue)) }, callback: { _, kind, event, _ in
            steer(kind, event)
            return Unmanaged.passUnretained(event)
        }, userInfo: nil)
        if let tap { CFRunLoopAddSource(CFRunLoopGetMain(), CFMachPortCreateRunLoopSource(nil, tap, 0), .commonModes) }
    }
    if let tap, CGEvent.tapIsEnabled(tap: tap) != on { CGEvent.tapEnable(tap: tap, enable: on) }
}
func remember(_ now: Aim) { aim = now }
/// Where `to` is counted from the window's upper left corner. macOS takes the pointer along when the place of a move or a drag is changed, so a drag goes to its
/// window by itself, and what is left of the real one only moves the pointer. A click and the wheel leave the pointer alone.
var drag: (CGEventType, CGEvent, CGPoint, Aim) -> Void = { kind, event, to, aim in
    guard let app = held[aim.id]?.app else { return }
    let as_: NSEvent.EventType = kind == .rightMouseDragged ? .rightMouseDragged : kind == .otherMouseDragged ? .otherMouseDragged : .leftMouseDragged
    // The window counts from the top here, but AppKit turns the number round with the height of the first display.
    let copy = NSEvent.mouseEvent(with: as_, location: NSPoint(x: to.x, y: (NSScreen.screens.first?.frame.height ?? 0) - to.y), modifierFlags: NSEvent.ModifierFlags(rawValue: UInt(event.flags.rawValue)), timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: aim.number, context: nil, eventNumber: 0, clickCount: max(1, Int(event.getIntegerValueField(.mouseEventClickState))), pressure: 1)
    copy?.cgEvent?.postToPid(app.processIdentifier)
}
func steer(_ kind: CGEventType, _ event: CGEvent) {
    // macOS switches it off when this app was slow once.
    if kind == .tapDisabledByTimeout || kind == .tapDisabledByUserInput { if aim != nil, let tap { CGEvent.tapEnable(tap: tap, enable: true) }; return }
    guard var aim else { return }
    let point = event.location, presses = [.leftMouseDown, .rightMouseDown, .otherMouseDown].contains(kind)
    if pressed == nil, presses || -aim.asked.timeIntervalSinceNow > 0.1 { aim.at = place(of: aim.number) ?? aim.at; aim.asked = Date(); remember(aim) }
    switch kind {
    case .leftMouseDown, .rightMouseDown, .otherMouseDown:
        guard aim.covers(point) else { return }
        let to = through(point, aim)
        pressed = (point, to)
        event.location = to
    case .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .leftMouseUp, .rightMouseUp, .otherMouseUp:
        guard let press = pressed else { return }
        let to = CGPoint(x: press.to.x + (point.x - press.from.x) / aim.scale, y: press.to.y + (point.y - press.from.y) / aim.scale)
        if [.leftMouseUp, .rightMouseUp, .otherMouseUp].contains(kind) { event.location = to; pressed = nil; return }
        drag(kind, event, CGPoint(x: to.x - aim.at.x, y: to.y - aim.at.y), aim)
        event.type = .mouseMoved
    case .scrollWheel: if aim.covers(point) { event.location = through(point, aim) }
    default: break // a move without a press: the window comes under the pointer as soon as that rests
    }
}
/// The press that began the use of a card. It goes the same way as every other one.
func click() {
    guard aim != nil, let at = CGEvent(source: nil)?.location, !CGEventSource.buttonState(.combinedSessionState, button: .left) else { return }
    for kind in [CGEventType.leftMouseDown, .leftMouseUp] {
        let event = CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: at, mouseButton: .left)
        event?.setIntegerValueField(.mouseEventClickState, value: 1)
        event?.post(tap: .cghidEventTap)
    }
}
var fetching: Set<String> = []
/// A window on another desktop comes to this one when it is put into the Dock and taken out again.
func fetch(_ id: String) {
    guard let one = held[id], AXIsProcessTrusted(), !fetching.contains(id) else { return }
    fetching.insert(id)
    AXUIElementSetAttributeValue(one.window, kAXMinimizedAttribute as CFString, kCFBooleanTrue)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.7) {
        AXUIElementSetAttributeValue(one.window, kAXMinimizedAttribute as CFString, kCFBooleanFalse)
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { fetching.remove(id) }
    }
}

// MARK: The live picture of a window

/// One window, as it looks now, up to 30 times a second and only when something in it changed. The board asks for each next one, so none wait in a row.
final class Live: NSObject, SCStreamOutput, SCStreamDelegate, @unchecked Sendable {
    let id: String, number: Int
    private let queue = DispatchQueue(label: "live", qos: .userInteractive)
    private var stream: SCStream? // from here on everything belongs to the queue
    private var wide = 0, high = 0, ended = false, starting = false
    private var asked = 2 // pictures the board still wants
    private var newest: CVPixelBuffer?
    private var session: VTCompressionSession?, made = (0, 0)
    private let hangs: Bool, paint = CIContext() // what hangs on a window has round corners, and through those the picture beneath has to be seen

    init(id: String, number: Int, hangs: Bool) { self.id = id; self.number = number; self.hangs = hangs }
    func want(_ wide: Int, _ high: Int) {
        queue.async { [self] in
            guard wide != self.wide || high != self.high else { return }
            self.wide = wide
            self.high = high
            if let stream { stream.updateConfiguration(how()) { _ in } } else { start() }
        }
    }
    func next() { queue.async { [self] in asked = min(2, asked + 1); draw() } }
    func end() { queue.async { [self] in ended = true; newest = nil; let old = stream; stream = nil; old?.stopCapture { _ in }; if let session { VTCompressionSessionInvalidate(session) }; session = nil } }

    private func how() -> SCStreamConfiguration {
        let how = SCStreamConfiguration()
        how.width = wide
        how.height = high
        how.pixelFormat = kCVPixelFormatType_32BGRA
        how.colorSpaceName = CGColorSpace.sRGB
        how.minimumFrameInterval = CMTime(value: 1, timescale: 30)
        how.queueDepth = 5
        how.showsCursor = false
        how.capturesAudio = false
        how.ignoreShadowsSingleWindow = true
        how.captureResolution = .best
        if #available(macOS 14.2, *) { how.includeChildWindows = false } // each of those has a picture of its own
        return how
    }
    private func start() {
        guard !starting, !ended else { return }
        starting = true
        SCShareableContent.getExcludingDesktopWindows(false, onScreenWindowsOnly: false) { [weak self] all, _ in
            guard let self else { return }
            let window = all?.windows.first { Int($0.windowID) == self.number }
            self.queue.async {
                self.starting = false
                guard !self.ended else { return }
                guard let window else { self.gone(); return }
                let made = SCStream(filter: SCContentFilter(desktopIndependentWindow: window), configuration: self.how(), delegate: self)
                do { try made.addStreamOutput(self, type: .screen, sampleHandlerQueue: self.queue) } catch { self.gone(); return }
                self.stream = made
                made.startCapture { error in if error != nil { self.queue.async { self.gone() } } }
            }
        }
    }
    /// It stopped by itself: the window is gone, or the person ended it in the menu bar. The board asks again when it still needs it.
    private func gone(_ person: Bool = false) { guard !ended else { return }; ended = true; newest = nil; stream = nil; tell(["id": id, "state": "dark", "number": number, "person": person]) }
    func stream(_ stream: SCStream, didStopWithError error: Error) { let person = (error as NSError).code == SCStreamError.Code.userStopped.rawValue; queue.async { self.gone(person) } }

    func stream(_ stream: SCStream, didOutputSampleBuffer sample: CMSampleBuffer, of type: SCStreamOutputType) {
        guard type == .screen, !ended, let buffer = sample.imageBuffer,
              let info = (CMSampleBufferGetSampleAttachmentsArray(sample, createIfNecessary: false) as? [[SCStreamFrameInfo: Any]])?.first,
              info[.status] as? Int == SCFrameStatus.complete.rawValue else { return }
        newest = buffer
        draw()
    }
    private func draw() {
        guard asked > 0, !ended, let buffer = newest else { return }
        asked -= 1
        newest = nil
        if hangs {
            let image = CIImage(cvPixelBuffer: buffer)
            guard let space = CGColorSpace(name: CGColorSpace.sRGB), let data = paint.pngRepresentation(of: image, format: .RGBA8, colorSpace: space) else { asked += 1; return }
            tell(["id": id, "picture": data.count], data)
            return
        }
        // Its encoder keeps the colours only when it knows them.
        CVBufferSetAttachment(buffer, kCVImageBufferYCbCrMatrixKey, kCVImageBufferYCbCrMatrix_ITU_R_601_4, .shouldPropagate)
        CVBufferSetAttachment(buffer, kCVImageBufferColorPrimariesKey, kCVImageBufferColorPrimaries_ITU_R_709_2, .shouldPropagate)
        CVBufferSetAttachment(buffer, kCVImageBufferTransferFunctionKey, kCVImageBufferTransferFunction_sRGB, .shouldPropagate)
        let size = (CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer))
        if session == nil || made != size {
            if let session { VTCompressionSessionInvalidate(session) }
            session = nil
            made = size
            VTCompressionSessionCreate(allocator: nil, width: Int32(size.0), height: Int32(size.1), codecType: kCMVideoCodecType_JPEG, encoderSpecification: nil, imageBufferAttributes: nil, compressedDataAllocator: nil, outputCallback: nil, refcon: nil, compressionSessionOut: &session)
            if let session { VTSessionSetProperty(session, key: kVTCompressionPropertyKey_Quality, value: 0.85 as CFNumber); VTSessionSetProperty(session, key: kVTCompressionPropertyKey_RealTime, value: kCFBooleanTrue) }
        }
        guard let session else { asked += 1; return }
        let id = self.id
        let good = VTCompressionSessionEncodeFrame(session, imageBuffer: buffer, presentationTimeStamp: CMClockGetTime(CMClockGetHostTimeClock()), duration: .invalid, frameProperties: nil, infoFlagsOut: nil) { [weak self] status, _, made in
            guard status == noErr, let made, let data = CMSampleBufferGetDataBuffer(made).flatMap({ try? $0.dataBytes() }) else { self?.next(); return }
            tell(["id": id, "picture": data.count], data)
        }
        if good != noErr { asked += 1 }
    }
}
var lives: [String: Live] = [:]
/// `number` is how macOS counts the window that lies on this card. Without a size its picture ends.
func watch(_ id: String, _ number: Int, _ wide: Int, _ high: Int) {
    if let one = lives[id], one.number != number || wide < 2 || high < 2 { one.end(); lives[id] = nil }
    // "<card>.<number>" is what hangs on the window of a card.
    let card = held[id] == nil ? id.split(separator: ".").dropLast().joined(separator: ".") : id, hangs = card != id
    guard let one = held[card], number > 0, wide >= 2, high >= 2, wide <= 8000, high <= 8000 else { return }
    guard CGPreflightScreenCaptureAccess() else { tell(["id": id, "pictures": "ask"]); return }
    // Only a window of the app on this card, whatever number was said.
    let owner = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(number)) as? [[String: Any]])?.first?[kCGWindowOwnerPID as String] as? Int
    guard owner == Int(one.app.processIdentifier) else { return }
    if lives[id] == nil { lives[id] = Live(id: id, number: number, hangs: hangs); if !hangs { tell(["id": id, "pictures": "on"]) } }
    lives[id]?.want(wide, high)
}
var begged = false
/// macOS asks the person once. After that only the list in System Settings helps, so the second press opens it.
func beg(_ id: String) {
    if CGPreflightScreenCaptureAccess() { tell(["id": id, "pictures": "on"]); return }
    if begged || CGRequestScreenCaptureAccess() { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")!) }
    begged = true
}

// MARK: In front, and back
/// In front of the other windows of its app, so that this one comes up when the app does. With `front` the app comes up as well, for when macOS did not let the board hand that on.
func raise(_ id: String, front: Bool = false, _ company: [Along] = []) {
    guard let one = held[id], AXIsProcessTrusted() else { return }
    AXUIElementSetAttributeValue(one.window, kAXMainAttribute as CFString, kCFBooleanTrue)
    AXUIElementPerformAction(one.window, kAXRaiseAction as CFString)
    for it in company { if let other = window(it.number, of: one) { AXUIElementPerformAction(other, kAXRaiseAction as CFString) } } // what lay over it does so again
    if front { AXUIElementSetAttributeValue(application(one.app.processIdentifier), kAXFrontmostAttribute as CFString, kCFBooleanTrue) }
}
/// Whether there is a button in it. Suggestions and hints have none, and a question that hangs on its window without being called one has.
func asks(_ it: AXUIElement) -> Bool {
    var row = [it], seen = 0
    while !row.isEmpty, seen < 80 {
        let one = row.removeFirst()
        seen += 1
        if value(one, kAXRoleAttribute).found as? String == kAXButtonRole { return true }
        row += value(one, kAXChildrenAttribute).found as? [AXUIElement] ?? []
    }
    return false
}
/// What came over the window of a card: a "window" of its own or a "question", which both stay where they are when the card's window moves, a "sheet" that asks
/// something and goes along with it, or only a "bubble".
func kind(_ number: Int, _ id: String) -> String? {
    guard let one = held[id], AXIsProcessTrusted() else { return nil }
    if let it = window(number, of: one) {
        let kind = value(it, kAXSubroleAttribute).found as? String ?? ""
        return kind == kAXStandardWindowSubrole ? "window" : [kAXDialogSubrole, kAXSystemDialogSubrole, "AXSheet"].contains(kind) || isOn(it, kAXModalAttribute) ? "question" : asks(it) ? "sheet" : "bubble"
    }
    let sheets = (value(one.window, kAXChildrenAttribute).found as? [AXUIElement] ?? []).filter { value($0, kAXRoleAttribute).found as? String == kAXSheetRole }
    return sheets.isEmpty ? "bubble" : "sheet"
}
/// The app the person was in comes back, when one that lies on a card came to the front by itself. macOS does not let the board do that from behind.
func bring(_ pid: pid_t) {
    guard AXIsProcessTrusted(), let app = NSRunningApplication(processIdentifier: pid), app.activationPolicy == .regular else { return }
    AXUIElementSetAttributeValue(application(pid), kAXFrontmostAttribute as CFString, kCFBooleanTrue)
}
/// An app's window goes back to where it was. One that was opened for its card is closed: a page with something unsaved still asks first, as with any press on that button.
func giveBack(_ id: String) {
    next[id] = nil
    dark(id)
    guard let one = held.removeValue(forKey: id), AXIsProcessTrusted() else { return }
    if !one.made || !press(one.window) { put(one.window, one.was) }
}
/// Presses the close button of a window that was opened here. Tells whether it has one.
@discardableResult func press(_ window: AXUIElement) -> Bool {
    guard let button = value(window, kAXCloseButtonAttribute).found, CFGetTypeID(button) == AXUIElementGetTypeID() else { return false }
    return AXUIElementPerformAction(button as! AXUIElement, kAXPressAction as CFString) == .success
}
func leave() {
    for id in Array(held.keys) { giveBack(id) }
    glideAgain(now: true)
}
/// Its window is not to be seen or used any more.
func dark(_ id: String) { for one in lives.keys where one == id || one.hasPrefix(id + ".") { lives.removeValue(forKey: one)?.end() }; if aim?.id == id { loose() } }
func drop(_ id: String) { held[id] = nil; dark(id); tell(["id": id, "state": "gone"]) }

/// Until when an app that did not answer is left alone: asked every second, it would hold up the windows of all the others.
var busy: [String: Date] = [:]
var after: [String: Int] = [:] // how many seconds a card has waited for the file they chose
func look() {
    let trusted = AXIsProcessTrusted()
    if asked, trusted { asked = false; tell(["allowed": true]) }
    glideAgain()
    for (id, one) in held where !fetching.contains(id) && (!trusted || one.app.isTerminated || (busy[id] ?? .distantPast) < Date()) {
        if !trusted { held[id] = nil; dark(id); tell(["id": id, "state": "asks"]); continue }
        // An app that is busy does not answer for a while. That is no window that was closed.
        let (minimised, error) = value(one.window, kAXMinimizedAttribute)
        busy[id] = error == .cannotComplete ? Date().addingTimeInterval(8) : nil
        if one.asks, error == .invalidUIElement, !one.app.isTerminated, (after[id] ?? 0) < 5 {
            after[id] = (after[id] ?? 0) + 1
            guard let window = windows(one.app).first(where: { new in !held.values.contains { CFEqual($0.window, new) } }), let now = frame(window) else { continue }
            after[id] = nil
            held[id] = Held(window: window, app: one.app, was: now, made: false)
            dark(id)
            tell(numbers(now).merging(["id": id, "state": "there", "pid": Int(one.app.processIdentifier)]) { a, _ in a })
            continue
        }
        if one.app.isTerminated || error == .invalidUIElement || minimised as? Bool == true { drop(id) }
    }
}

// MARK: The line to Manifest

func hear(_ data: Data) {
    guard let said = try? JSONSerialization.jsonObject(with: data) as? [String: Any], let what = said["do"] as? String else { return }
    if what == "ask" {
        asked = true
        _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
        return
    }
    if what == "front" { if let pid = said["pid"] as? NSNumber { bring(pid.int32Value) }; return }
    guard let id = said["id"] as? String else { return }
    func number(_ key: String) -> CGFloat? { return (said[key] as? NSNumber).map { CGFloat($0.doubleValue) }.flatMap { $0.isFinite && abs($0) < 100_000 ? $0 : nil } }
    switch what {
    case "take": take(id, said["name"] as? String ?? "", said["url"] as? String, said["profile"] as? String)
    case "place": if let x = number("x"), let y = number("y"), let w = number("w"), let h = number("h"), w >= 1, h >= 1 { later(id, CGRect(x: x, y: y, width: w, height: h), said["moving"] as? Bool ?? false, along(said["along"])) }
    case "raise": raise(id, front: said["front"] as? Bool ?? false, along(said["along"]))
    case "aim": if let x = number("x"), let y = number("y"), let left = number("left"), let top = number("top"), let w = number("w"), let h = number("h"), let scale = number("scale"), w >= 1, h >= 1, scale > 0.01 { take(aim: Aim(id: id, number: (said["number"] as? NSNumber)?.intValue ?? 0, picture: CGRect(x: left, y: top, width: w, height: h), scale: scale, at: CGPoint(x: x, y: y), over: (said["over"] as? [[NSNumber]] ?? []).prefix(12).compactMap { $0.count == 4 ? CGRect(x: $0[0].doubleValue, y: $0[1].doubleValue, width: $0[2].doubleValue, height: $0[3].doubleValue) : nil }, along: along(said["along"]))) }
    case "kind": if let it = said["number"] as? NSNumber, let kind = kind(it.intValue, id) { tell(["id": id, "hangs": it.intValue, "kind": kind]) }
    case "loose": if aim?.id == id { loose() }
    case "click": if aim?.id == id { click() }
    case "fetch": fetch(id)
    case "live": watch(id, (said["number"] as? NSNumber)?.intValue ?? 0, Int(number("w") ?? 0), Int(number("h") ?? 0))
    case "next": lives[id]?.next()
    case "pictures": beg(id)
    case "back": wanted[id] = nil; giveBack(id)
    default: break
    }
}
/// The other end has to be the Manifest this one lies in.
func isManifest(_ line: Int32) -> Bool {
    var pid: pid_t = 0, size = socklen_t(MemoryLayout<pid_t>.size), path = [CChar](repeating: 0, count: 4096)
    guard getsockopt(line, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) == 0, proc_pidpath(pid, &path, UInt32(path.count)) > 0 else { return false }
    let contents = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
    return URL(fileURLWithPath: String(cString: path)).resolvingSymlinksInPath().path == contents.appendingPathComponent("MacOS/Manifest").resolvingSymlinksInPath().path
}
func connect(to path: String) -> Bool {
    line = socket(AF_UNIX, SOCK_STREAM, 0)
    var to = sockaddr_un()
    to.sun_family = sa_family_t(AF_UNIX)
    guard line >= 0, path.utf8.count < MemoryLayout.size(ofValue: to.sun_path) else { return false }
    withUnsafeMutableBytes(of: &to.sun_path) { $0.copyBytes(from: path.utf8) }
    var quiet: Int32 = 1
    setsockopt(line, SOL_SOCKET, SO_NOSIGPIPE, &quiet, socklen_t(MemoryLayout<Int32>.size))
    return withUnsafePointer(to: &to) { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.connect(line, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } } == 0 && isManifest(line)
}

guard CommandLine.arguments.count == 2, connect(to: CommandLine.arguments[1]) else { exit(1) }
Thread.detachNewThread {
    var rest = Data(), bytes = [UInt8](repeating: 0, count: 65536)
    while true {
        let n = read(line, &bytes, bytes.count)
        if n <= 0 { break }
        rest.append(contentsOf: bytes[0..<n])
        while let stop = rest.firstIndex(of: 10) { let one = Data(rest[rest.startIndex..<stop]); rest = Data(rest[rest.index(after: stop)...]); DispatchQueue.main.async { hear(one) } }
    }
    // Manifest is gone, however it ended: every window goes back to where it was, and the small ones close.
    DispatchQueue.main.async { leave(); exit(0) }
}
Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in look() }
// macOS ends this app when the person has allowed pictures. Manifest starts it again, and it begins with nothing.
NotificationCenter.default.addObserver(forName: NSApplication.willTerminateNotification, object: nil, queue: .main) { _ in leave() }
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
