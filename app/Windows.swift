// Manifest Windows: moves and sizes the window of another app, so that it lies over its card on the board, and puts it back afterwards.
//
// That is all it does, and opening the app, or an address in a small window of the browser, when the person opened that card. Such a small window it closes
// again together with its card, with the window's own close button, and that is the only thing it ever presses. It reads no words in a window and types
// nothing: it only looks at where a window is, how large, of which kind, and whether it is minimised or in full screen. It listens to the Manifest it lies in and to nobody else, and ends together with it.
//
// When the person allowed that as well (Screen & System Audio Recording), it takes a picture of a window that lies on a card, and of no other, for that card.
// The picture goes to the board only, which shows it while the window itself cannot be there, and is kept nowhere.
//
// It is its own small app so that the permission (System Settings, Privacy & Security, Accessibility) belongs to this file alone and stays valid when
// the board is updated. Change it only when you must: every new build has to be allowed again. What lies where is worked out in app/Neighbours.swift.
import AppKit
import ApplicationServices
import ScreenCaptureKit

// MARK: Which apps

let folders = ["/Applications", "/Applications/Utilities", "/System/Applications", "/System/Applications/Utilities", NSHomeDirectory() + "/Applications"]
/// The app of that name in the usual folders, or in a folder of its maker inside one of them. A name is only a name, never a way to somewhere else.
func appNamed(_ name: String) -> URL? {
    guard !name.isEmpty, name.count < 200, !name.contains("/"), !name.hasPrefix("."), !name.contains("\0") else { return nil }
    let files = FileManager.default
    let deeper = folders.flatMap { folder in ((try? files.contentsOfDirectory(atPath: folder)) ?? []).filter { !$0.hasPrefix(".") && !$0.hasSuffix(".app") }.sorted().map { folder + "/" + $0 } }
    for folder in folders + deeper where files.fileExists(atPath: "\(folder)/\(name).app/Contents/Info.plist") { return URL(fileURLWithPath: "\(folder)/\(name).app") }
    return nil
}
/// Where a running app may come from. Safari is shown in Applications and lies in a place of its own.
func isUsual(_ url: URL?) -> Bool {
    guard let url else { return false }
    let above = url.standardizedFileURL.deletingLastPathComponent()
    return (folders + ["/System/Cryptexes/App/System/Applications"]).contains { above.path == $0 || above.deletingLastPathComponent().path == $0 }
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

struct Held { let window: AXUIElement; let app: NSRunningApplication; let was: CGRect; let made: Bool; var size: CGSize? } // made: opened for its card, and gone with it. size: what it surely has now
var held: [String: Held] = [:]
var wanted: [String: Int] = [:] // the latest take of each card, so that an older one that still waits stops
var turns = 0
var asked = false
var line: Int32 = -1

func tell(_ news: [String: Any]) {
    guard var data = try? JSONSerialization.data(withJSONObject: news) else { return }
    data.append(10)
    data.withUnsafeBytes { bytes in
        var sent = 0
        while sent < bytes.count { let n = write(line, bytes.baseAddress! + sent, bytes.count - sent); if n <= 0 { return }; sent += n }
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
func opened(_ frames: [CGRect], before: Set<Int>, now: [Int: CGRect]) -> Int? {
    func same(_ a: CGRect, _ b: CGRect) -> Bool { return abs(a.minX - b.minX) < 3 && abs(a.minY - b.minY) < 3 && abs(a.width - b.width) < 3 && abs(a.height - b.height) < 3 }
    // One the app does not name, because it is on another desktop, counts too: then the one that is seen may be the person's. The low strips are menu bars of full screen.
    guard now.filter({ !before.contains($0.key) && $0.value.height >= 100 }).count == 1 else { return nil }
    let new = frames.indices.filter { at in now.contains { !before.contains($0.key) && same($0.value, frames[at]) } && !now.contains { before.contains($0.key) && same($0.value, frames[at]) } }
    return new.count == 1 ? new[0] : nil
}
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
    var start = Date(), sent = false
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
            if made { let seen = free.compactMap { one in frame(one).map { (one, $0) } }; list = opened(seen.map { $0.1 }, before: known, now: counted([app])).map { [seen[$0].0] } ?? [] } else { list = address != nil && waited < 6 ? free.filter { one in !before.contains { CFEqual($0, one) } } : free }
            let element = application(app.processIdentifier)
            if isOn(element, kAXHiddenAttribute) { AXUIElementSetAttributeValue(element, kAXHiddenAttribute as CFString, kCFBooleanFalse) }
            guard let window = list.first(where: { !isOn($0, kAXMinimizedAttribute) }) ?? list.first else { continue }
            if unwanted { if opening == turn { opening = 0 }; press(window); return }
            if made, isWide([app]) { full = true; continue }
            if isOn(window, "AXFullScreen") { full = true; AXUIElementSetAttributeValue(window, "AXFullScreen" as CFString, kCFBooleanFalse); continue }
            if isOn(window, kAXMinimizedAttribute) { AXUIElementSetAttributeValue(window, kAXMinimizedAttribute as CFString, kCFBooleanFalse); continue } // it is taken once it is out
            guard let was = frame(window) else { continue }
            let one = Held(window: window, app: app, was: was, made: made, size: nil)
            held[id] = one
            follow(one)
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
        again(0.4)
    }
    look()
}
var next: [String: (rect: CGRect, moving: Bool)] = [:]
var due = false
/// While a card is dragged, places come faster than an app can follow. Only the newest one of each window counts, so it never runs behind.
func later(_ id: String, _ rect: CGRect, _ moving: Bool) {
    next[id] = (rect, moving && (next[id]?.moving ?? true)) // one that waits for its answer still gets it, for the newest place
    guard !due else { return }
    due = true
    DispatchQueue.main.async {
        due = false
        let all = next
        next = [:]
        for (id, one) in all { place(id, one.rect, one.moving) }
    }
}
var placed: [String: Date] = [:]
/// Every place is answered with where the window really is now, because an app need not get as small as it is told to. Not while it moves: then only the
/// place is set, which an app does at once, and never the size, for which it has to draw everything again.
func place(_ id: String, _ rect: CGRect, _ moving: Bool) {
    guard moving || AXIsProcessTrusted() else { tell(["id": id, "state": "asks"]); return }
    guard let one = held[id] else { tell(["id": id, "state": "gone"]); return }
    guard !dragged.contains(id) else { return } // the person has it in their hand
    placed[id] = Date()
    if moving { calm(one.app) }
    if moving || one.size == rect.size { move(one.window, rect.origin) } else { put(one.window, rect) }
    if moving { return }
    guard var now = frame(one.window) else { drop(id); return }
    if one.size == rect.size, abs(now.minX - rect.minX) > 2 || abs(now.minY - rect.minY) > 2 || now.size != rect.size { put(one.window, rect); now = frame(one.window) ?? now }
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

// MARK: A window the person moves by hand

var observers: [pid_t: AXObserver] = [:]
var dragged: Set<String> = []
var isPressed: Bool { return CGEventSource.buttonState(.combinedSessionState, button: .left) }
/// Its card goes where the person drags it, so a move that did not come from here is told once they let go.
func follow(_ one: Held) {
    let pid = one.app.processIdentifier
    if observers[pid] == nil {
        var made: AXObserver?
        guard AXObserverCreate(pid, { _, window, _, _ in touched(window) }, &made) == .success, let new = made else { return }
        CFRunLoopAddSource(CFRunLoopGetMain(), AXObserverGetRunLoopSource(new), .commonModes)
        observers[pid] = new
    }
    guard let observer = observers[pid] else { return }
    for name in [kAXMovedNotification, kAXResizedNotification] { AXObserverAddNotification(observer, one.window, name as CFString, nil) }
}
func touched(_ window: AXUIElement) {
    guard isPressed, let (id, one) = held.first(where: { CFEqual($0.value.window, window) }), !dragged.contains(id), -(placed[id] ?? .distantPast).timeIntervalSinceNow > 0.4,
          NSWorkspace.shared.frontmostApplication?.processIdentifier == one.app.processIdentifier else { return }
    dragged.insert(id)
    letGo(id)
}
func letGo(_ id: String) {
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) {
        if isPressed, held[id] != nil { letGo(id); return }
        // At an edge of the screen macOS still makes it snap into place.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.25) {
            dragged.remove(id)
            held[id]?.size = nil
            guard let one = held[id] else { return }
            // Places were left out meanwhile, and Manifest may wait for the answer to one: so there is always one.
            if let now = frame(one.window) { tell(numbers(now).merging(["id": id, "state": "moved"]) { a, _ in a }) } else { drop(id) }
        }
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

// MARK: A picture of a window

var shooting: Set<String> = []
var begged = false
/// `number` is how macOS counts the window that lies on this card.
func shoot(_ id: String, _ number: Int) {
    guard held[id] != nil, number > 0, !shooting.contains(id) else { return }
    guard CGPreflightScreenCaptureAccess() else { tell(["id": id, "pictures": "ask"]); return }
    shooting.insert(id)
    Task { @MainActor in
        defer { shooting.remove(id) }
        guard let all = try? await SCShareableContent.excludingDesktopWindows(false, onScreenWindowsOnly: false), let window = all.windows.first(where: { Int($0.windowID) == number }),
              window.owningApplication?.processID == held[id]?.app.processIdentifier, window.frame.width >= 40, window.frame.height >= 40 else { return }
        let how = SCStreamConfiguration(), scale = min(2, 1400 / window.frame.width)
        how.width = Int(window.frame.width * scale)
        how.height = Int(window.frame.height * scale)
        how.showsCursor = false
        how.ignoreShadowsSingleWindow = true
        guard let image = try? await SCScreenshotManager.captureImage(contentFilter: SCContentFilter(desktopIndependentWindow: window), configuration: how),
              let jpeg = NSBitmapImageRep(cgImage: image).representation(using: .jpeg, properties: [.compressionFactor: 0.6]), held[id] != nil else { return }
        tell(["id": id, "pictures": "on", "shot": jpeg.base64EncodedString()])
    }
}
/// macOS asks the person once. After that only the list in System Settings helps, so the second press opens it.
func beg(_ id: String) {
    if CGPreflightScreenCaptureAccess() { tell(["id": id, "pictures": "on"]); return }
    if begged || CGRequestScreenCaptureAccess() { NSWorkspace.shared.open(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")!) }
    begged = true
}

// MARK: In front, and back
/// In front of the other windows of its app, so that this one comes up when the app does.
func raise(_ id: String) {
    guard let one = held[id], AXIsProcessTrusted() else { return }
    AXUIElementSetAttributeValue(one.window, kAXMainAttribute as CFString, kCFBooleanTrue)
    AXUIElementPerformAction(one.window, kAXRaiseAction as CFString)
}
/// An app's window goes back to where it was. One that was opened for its card is closed: a page with something unsaved still asks first, as with any press on that button.
func giveBack(_ id: String) {
    next[id] = nil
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
func drop(_ id: String) { held[id] = nil; tell(["id": id, "state": "gone"]) }

/// Until when an app that did not answer is left alone: asked every second, it would hold up the windows of all the others.
var busy: [String: Date] = [:]
func look() {
    let trusted = AXIsProcessTrusted()
    if asked, trusted { asked = false; tell(["allowed": true]) }
    glideAgain()
    for (id, one) in held where !fetching.contains(id) && (!trusted || one.app.isTerminated || (busy[id] ?? .distantPast) < Date()) {
        if !trusted { held[id] = nil; tell(["id": id, "state": "asks"]); continue }
        // An app that is busy does not answer for a while. That is no window that was closed.
        let (minimised, error) = value(one.window, kAXMinimizedAttribute)
        busy[id] = error == .cannotComplete ? Date().addingTimeInterval(8) : nil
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
    guard let id = said["id"] as? String else { return }
    func number(_ key: String) -> CGFloat? { return (said[key] as? NSNumber).map { CGFloat($0.doubleValue) }.flatMap { $0.isFinite && abs($0) < 100_000 ? $0 : nil } }
    switch what {
    case "take": take(id, said["name"] as? String ?? "", said["url"] as? String, said["profile"] as? String)
    case "place": if let x = number("x"), let y = number("y"), let w = number("w"), let h = number("h"), w >= 1, h >= 1 { later(id, CGRect(x: x, y: y, width: w, height: h), said["moving"] as? Bool ?? false) }
    case "raise": raise(id)
    case "fetch": fetch(id)
    case "shot": shoot(id, (said["number"] as? NSNumber)?.intValue ?? 0)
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
