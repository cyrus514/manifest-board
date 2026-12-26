// Apps of this Mac on the board. macOS lets nobody put another app's window inside its own, so the real window lies over its card, and the board's
// window directly beneath it. Where it lies comes from the page (web/js/board/apps.js). Moving it needs a permission, which belongs to a small app
// of its own (app/Windows.swift); what is in front of what is decided here and needs none.
import AppKit

// MARK: The line to Manifest Windows

/// A socket in a folder only this person can open. It is there for one helper, and gone from the disk as soon as that has come.
final class Line: @unchecked Sendable {
    private let out = DispatchQueue(label: "windows") // it waits until the helper is there
    private var line: Int32 = -1

    /// `hear` and `ended` are called on the main thread. `launch` starts the helper with the way to the socket.
    init?(helper: URL, launch: (URL, String) -> Void, hear: @escaping ([String: Any]) -> Void, ended: @escaping () -> Void) {
        var form = Array((NSTemporaryDirectory() + "manifest-line-XXXXXX").utf8CString)
        guard mkdtemp(&form) != nil else { return nil }
        let folder = String(cString: form), path = folder + "/line"
        let door = socket(AF_UNIX, SOCK_STREAM, 0)
        var at = sockaddr_un()
        at.sun_family = sa_family_t(AF_UNIX)
        let fits = path.utf8.count < MemoryLayout.size(ofValue: at.sun_path)
        if fits { withUnsafeMutableBytes(of: &at.sun_path) { $0.copyBytes(from: path.utf8) } }
        guard door >= 0, fits, withUnsafePointer(to: &at, { $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(door, $0, socklen_t(MemoryLayout<sockaddr_un>.size)) } }) == 0, listen(door, 4) == 0 else {
            if door >= 0 { Darwin.close(door) }
            try? FileManager.default.removeItem(atPath: folder)
            return nil
        }
        _ = fcntl(door, F_SETFD, FD_CLOEXEC)
        out.suspend()
        let program = helper.appendingPathComponent("Contents/MacOS/Manifest Windows").resolvingSymlinksInPath().path
        Thread.detachNewThread {
            let line = Line.meet(door, program)
            Darwin.close(door)
            try? FileManager.default.removeItem(atPath: folder)
            self.line = line
            self.out.resume()
            guard line >= 0 else { DispatchQueue.main.async(execute: ended); return }
            var rest = Data(), bytes = [UInt8](repeating: 0, count: 65536)
            while true {
                let n = read(line, &bytes, bytes.count)
                if n <= 0 { break }
                rest.append(contentsOf: bytes[0..<n])
                while let stop = rest.firstIndex(of: 10) {
                    let one = Data(rest[rest.startIndex..<stop])
                    rest = Data(rest[rest.index(after: stop)...])
                    if let news = try? JSONSerialization.jsonObject(with: one) as? [String: Any] { DispatchQueue.main.async { hear(news) } }
                }
            }
            DispatchQueue.main.async(execute: ended)
        }
        launch(helper, path)
    }
    /// Waits for the helper, and for nobody else.
    private static func meet(_ door: Int32, _ program: String) -> Int32 {
        let end = Date().addingTimeInterval(20)
        while Date() < end {
            var ready = pollfd(fd: door, events: Int16(POLLIN), revents: 0)
            guard poll(&ready, 1, 1000) > 0 else { continue }
            let line = accept(door, nil, nil)
            guard line >= 0 else { continue }
            var pid: pid_t = 0, size = socklen_t(MemoryLayout<pid_t>.size), user: uid_t = 0, group: gid_t = 0, path = [CChar](repeating: 0, count: 4096), quiet: Int32 = 1
            if getpeereid(line, &user, &group) == 0, user == getuid(), getsockopt(line, SOL_LOCAL, LOCAL_PEERPID, &pid, &size) == 0, proc_pidpath(pid, &path, UInt32(path.count)) > 0,
               URL(fileURLWithPath: String(cString: path)).resolvingSymlinksInPath().path == program {
                _ = fcntl(line, F_SETFD, FD_CLOEXEC)
                setsockopt(line, SOL_SOCKET, SO_NOSIGPIPE, &quiet, socklen_t(MemoryLayout<Int32>.size))
                return line
            }
            Darwin.close(line)
        }
        return -1
    }
    /// The helper ends when nobody is on the line any more.
    func end() { out.async { if self.line >= 0 { shutdown(self.line, SHUT_RDWR) } } }
    func send(_ message: [String: Any]) {
        guard var data = try? JSONSerialization.data(withJSONObject: message) else { return }
        data.append(10)
        out.async {
            data.withUnsafeBytes { bytes in
                var sent = 0
                while self.line >= 0, sent < bytes.count { let n = write(self.line, bytes.baseAddress! + sent, bytes.count - sent); if n <= 0 { return }; sent += n }
            }
        }
    }
}

// MARK: The windows

/// One window on the screen, as macOS lists them without any permission: whose, where, and which lies in front.
struct Shown: Equatable { let number: Int; let pid: pid_t; let frame: CGRect }

@MainActor
final class Neighbours {
    struct Card {
        var name: String
        var url: String?
        var profile: String?
        var rect: CGRect // in the page
        var show: Bool
        var state = ""
        var pid: pid_t = 0
        var number = 0 // of its window, as macOS counts them
        var target: CGRect? // where it was sent last
        var waits = false // for the answer to that
        var held = false
        var iconSent = false
        var size: CGSize? // of its window, until the page knows that it lies there
        var tries = 0 // to find it on the screen
        var ready = false // it is at its place, so it may lie over the board
        var loose = false // moved along since its last answer, so the place it was sent to last is not sure
    }
    private(set) var cards: [String: Card] = [:]
    private weak var board: NSView?
    private let tell: ([String: Any]) -> Void
    private let open: (@escaping ([String: Any]) -> Void, @escaping () -> Void) -> ((([String: Any]) -> Void)?)
    private var send: (([String: Any]) -> Void)?
    private let forget: (@escaping @Sendable () -> Void) -> Void
    var look: () -> [Shown] = Neighbours.windows // what lies on the screen now
    private var landing = 0
    private var forgetting = false
    private var forgotten = false
    private var allowing: String? // the card where they pressed Allow, until a helper that just started has looked
    private var line = 0 // which helper is the one of now
    private var raising = false
    private var raised = false // since the board was last pressed
    private var watching = false
    private var started = Date.distantPast
    private var restarted = Date.distantPast
    private var away = false // the helper started again by itself while the person was in another window
    private var pictures = ""

    /// `open` makes the line to the helper and gives back how to say something on it.
    init(board: NSView, tell: @escaping ([String: Any]) -> Void, open: @escaping (@escaping ([String: Any]) -> Void, @escaping () -> Void) -> ((([String: Any]) -> Void)?) = Neighbours.helper,
         forget: @escaping (@escaping @Sendable () -> Void) -> Void = Neighbours.forgetOld) {
        self.board = board
        self.tell = tell
        self.open = open
        self.forget = forget
    }
    /// Takes away the permission of our own helper, never anybody else's, and says when that is done.
    nonisolated static func forgetOld(_ done: @escaping @Sendable () -> Void) {
        let tool = Process()
        tool.executableURL = URL(fileURLWithPath: "/usr/bin/tccutil")
        tool.arguments = ["reset", "Accessibility", "local.manifest.windows"]
        tool.standardOutput = FileHandle.nullDevice
        tool.standardError = FileHandle.nullDevice
        tool.terminationHandler = { _ in DispatchQueue.main.async(execute: done) }
        do { try tool.run() } catch { done() }
    }
    nonisolated static func helper(_ hear: @escaping ([String: Any]) -> Void, _ ended: @escaping () -> Void) -> (([String: Any]) -> Void)? {
        let app = Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/Manifest Windows.app")
        guard FileManager.default.fileExists(atPath: app.path) else { return nil }
        let line = Line(helper: app, launch: { app, path in
            // macOS starts it, not this app: then the permission is the helper's own.
            let how = NSWorkspace.OpenConfiguration()
            how.createsNewApplicationInstance = true
            how.activates = false
            how.addsToRecentItems = false
            how.arguments = [path]
            NSWorkspace.shared.openApplication(at: app, configuration: how) { _, _ in }
        }, hear: hear, ended: ended)
        return line.map { line in { if $0["do"] as? String == "end" { line.end() } else { line.send($0) } } }
    }

    // MARK: What the page says

    struct Entry { let id: String; let name: String; let url: String?; let profile: String?; let rect: CGRect; let show: Bool; var moving = false }
    func lay(_ list: [Entry]) {
        let before = Set(over), wasHere = isHere
        for id in cards.keys where !list.contains(where: { $0.id == id }) { cards[id] = nil; send?(["do": "back", "id": id]) }
        for one in list {
            if let old = cards[one.id], old.name != one.name { cards[one.id] = nil; send?(["do": "back", "id": one.id]) }
            var card = cards[one.id] ?? Card(name: one.name, rect: one.rect, show: false)
            let first = card.state.isEmpty && one.show
            card.url = one.url
            card.profile = one.profile
            if one.show { card.rect = one.rect }
            // Behind the board it stayed where it was. It comes up only once it is at its card again.
            if one.show, !card.show { card.ready = false; card.target = nil; card.size = nil }
            card.show = one.show
            cards[one.id] = card
            if first { away = false; take(one.id) } else { place(one.id, moving: one.moving) }
        }
        let now = Set(over)
        // "Zoom out" or "delete it", said while they work in that window: the board is what they want to see now, so it comes to the front.
        if !now.isSuperset(of: before), wasHere, !NSApp.isActive { NSApp.activate(ignoringOtherApps: true) }
        // Along with a card nothing changes in what lies over what, and looking that up would only make it slower.
        if now != before || !list.contains(where: { $0.moving }) { arrange() }
    }
    /// Whether the person is at the board: in it, or in a window that lies on it.
    var isHere: Bool {
        if NSApp.isActive { return true }
        guard let front = NSWorkspace.shared.frontmostApplication?.processIdentifier else { return false }
        let here = Set(cards.values.filter { $0.held && $0.show && $0.pid == front && $0.number != 0 }.map { $0.number })
        return !here.isEmpty && Neighbours.isOn(here, front: front, Neighbours.windows())
    }
    /// The same app can have windows elsewhere: their usual browser window is not at the board, only because a small one of it lies there. A question the window asks lies inside of it.
    nonisolated static func isOn(_ cards: Set<Int>, front pid: pid_t, _ all: [Shown]) -> Bool {
        let its = all.filter { $0.pid == pid }
        guard let first = its.first else { return false }
        return cards.contains(first.number) || (first.frame.width > 0 && its.contains { cards.contains($0.number) && $0.frame != first.frame && $0.frame.contains(first.frame) })
    }
    func has(_ id: String) -> Bool { return cards[id] != nil }
    /// The page is going away; the next one says again where everything is.
    func hide() { for id in cards.keys { cards[id]?.show = false }; arrange() }

    func act(_ what: String, _ id: String) {
        guard let card = cards[id] else { return }
        switch what {
        case "allow":
            guard card.state == "asks", !forgetting else { return }
            // Perhaps it is allowed by now: macOS tells that for sure only to a program that just started. Nothing may be taken away then.
            allowing = id
            if !cards.values.contains(where: { $0.held }) { restart() }
            take(id)
        case "reload": away = false; take(id)
        case "use": if let app = NSRunningApplication(processIdentifier: card.pid), card.pid > 0 { send?(["do": "raise", "id": id]); NSApp.yieldActivation(to: app); app.activate(from: .current); land() }
        case "window": leaveFullScreen()
        case "shot": if card.held, card.number != 0 { send?(["do": "shot", "id": id, "number": card.number]) }
        case "pictures": send?(["do": "pictures", "id": id])
        default: break
        }
    }

    /// It is not allowed, also not for a helper that just started. A switch that belongs to the build before looks on in System Settings and does nothing;
    /// without it macOS asks afresh. Once is enough: from then on it is the switch of this build, which the person may be about to turn on.
    private func ask() {
        if forgotten { send?(["do": "ask"]); return }
        forgetting = true
        forget { [weak self] in MainActor.assumeIsolated {
            guard let self else { return }
            self.forgetting = false
            self.forgotten = true
            self.restart()
            self.connect()
            self.send?(["do": "ask"])
            for id in self.cards.keys where self.cards[id]?.state == "opening" { self.take(id) } // asked of the one that is gone
        } }
    }
    private func restart() {
        send?(["do": "end"])
        send = nil
        line += 1
    }
    private func connect() {
        watch()
        guard send == nil else { return }
        started = Date()
        line += 1
        let mine = line
        send = open({ [weak self] news in MainActor.assumeIsolated { if self?.line == mine { self?.hear(news) } } }, { [weak self] in MainActor.assumeIsolated { if self?.line == mine { self?.ended() } } })
    }
    private func ended() {
        send = nil
        allowing = nil
        pictures = ""
        // macOS ends it when the person allows pictures. It starts again by itself then, but not over and over.
        let again = -started.timeIntervalSinceNow > 10 && -restarted.timeIntervalSinceNow > 60
        if again { restarted = Date(); away = !NSApp.isActive }
        for id in Array(cards.keys) {
            let had = cards[id]?.held ?? false
            cards[id]?.held = false
            cards[id]?.waits = false
            if had, again { take(id) } else { say(id, "failed", "The part of Manifest that moves windows stopped. Reload starts it again") }
        }
        arrange()
    }
    private func take(_ id: String) {
        guard let card = cards[id] else { return }
        cards[id]?.held = false
        cards[id]?.waits = false
        cards[id]?.ready = false
        cards[id]?.number = 0
        say(id, "opening")
        connect()
        if let send {
            var ask: [String: Any] = ["do": "take", "id": id, "name": card.name]
            if let url = card.url { ask["url"] = url }
            if let profile = card.profile { ask["profile"] = profile }
            send(ask)
        } else { say(id, "failed", "This Manifest came without the part that moves windows") }
    }
    private func say(_ id: String, _ state: String, _ why: String? = nil, icon: String? = nil) {
        guard let card = cards[id], card.state != state || icon != nil else { return }
        cards[id]?.state = state
        var news: [String: Any] = ["type": "window", "id": id, "state": state]
        if let why { news["why"] = why }
        if let icon { news["icon"] = icon }
        tell(news)
    }

    // MARK: What the helper says

    func hear(_ news: [String: Any]) {
        if news["allowed"] as? Bool == true { for id in cards.keys where cards[id]?.state == "asks" { take(id) }; return }
        if let id = news["id"] as? String, let now = news["pictures"] as? String {
            if let shot = news["shot"] as? String, cards[id] != nil { tell(["type": "shot", "id": id, "src": "data:image/jpeg;base64,\(shot)"]) }
            if now != pictures { pictures = now; tell(["type": "pictures", "state": now]) }
            return
        }
        guard let id = news["id"] as? String, let state = news["state"] as? String, let card = cards[id] else { return }
        let pressed = allowing == id
        if pressed { allowing = nil } // this is the answer to it, whatever it is
        var icon: String?
        if !card.iconSent, let path = news["path"] as? String { cards[id]?.iconSent = true; icon = Neighbours.icon(path) }
        func number(_ key: String) -> CGFloat { return CGFloat((news[key] as? NSNumber)?.doubleValue ?? 0) }
        let now = CGRect(x: number("x"), y: number("y"), width: number("w"), height: number("h"))
        switch state {
        case "there":
            cards[id]?.held = true
            cards[id]?.pid = pid_t((news["pid"] as? NSNumber)?.int32Value ?? 0)
            cards[id]?.target = nil
            cards[id]?.tries = 0
            let number = find(id, now)
            cards[id]?.number = number
            if let icon { say(id, card.state, icon: icon) }
            if isFull { say(id, "full") }
            if !away { home(from: cards[id]?.pid ?? 0) }
            place(id)
        case "placed":
            guard card.held, card.waits else { return }
            cards[id]?.waits = false
            guard let target = card.target else { place(id); return } // meant for somewhere else by now
            if card.number == 0 { let number = find(id, now); cards[id]?.number = number }
            if cards[id]?.number == 0 {
                // A window that just opened still grows for a moment, and one on another desktop is not on the screen at all.
                cards[id]?.tries += 1
                if card.tries == 6 { send?(["do": "fetch", "id": id]) }
                if card.tries < 30 { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.cards[id]?.target = nil; self.place(id) } } else { say(id, "gone", card.url == nil ? "Its window is on another desktop" : "Its window opened on another desktop. Is \(card.name) in full screen there? Take it out of that, then press the button") }
                return
            }
            cards[id]?.ready = true
            if !isFull {
                let small = Neighbours.isSmall(now, for: target)
                say(id, small ? "small" : "there")
                // One that is too large stays behind the board, but its picture needs the size. The others are told once they are up: see land().
                if small { tell(["type": "lies", "id": id, "w": now.width, "h": now.height]) } else { cards[id]?.size = now.size }
            }
            place(id) // it may have moved on meanwhile
            arrange()
        case "moved":
            guard card.held else { return }
            cards[id]?.waits = false
            cards[id]?.target = nil
            guard card.show else { return } // behind the board it may lie where they like
            // Let go outside of the board, it goes back to its card.
            if let page = onPage(now), let board, board.bounds.contains(CGPoint(x: page.midX, y: page.midY)) { tell(["type": "moved", "id": id, "x": page.minX, "y": page.minY, "w": page.width, "h": page.height]) } else { place(id) }
        default: // asks, gone or failed
            cards[id]?.held = false
            cards[id]?.waits = false
            cards[id]?.number = 0
            say(id, state, news["why"] as? String, icon: icon)
            if state == "asks", pressed { ask() }
            arrange()
        }
    }
    /// A browser comes to the front with every new window, sometimes on another desktop. The person asked at the board, so that comes back, unless they went on to a third app meanwhile.
    private func home(from pid: pid_t) {
        guard pid > 0, !NSApp.isActive, NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else { return }
        NSApp.activate(ignoringOtherApps: true)
    }
    /// Sends a window to where its card is now. While one answer is still to come nothing more is sent, so nothing piles up while the board moves.
    /// `moving`: with its card, in the same size. Such a place needs no answer, and the helper leaves out those it is too late for.
    private func place(_ id: String, moving: Bool = false) {
        guard let card = cards[id], card.held, card.show, moving || !card.waits, let rect = onScreen(card.rect), rect != card.target || (card.loose && !moving) else { return }
        if isFull { say(id, "full"); return }
        cards[id]?.target = rect
        cards[id]?.loose = moving
        if moving { send?(["do": "place", "id": id, "x": rect.minX, "y": rect.minY, "w": rect.width, "h": rect.height, "moving": true]); return }
        cards[id]?.waits = true
        send?(["do": "place", "id": id, "x": rect.minX, "y": rect.minY, "w": rect.width, "h": rect.height])
    }

    // MARK: Places

    /// The app would not get as small as it was told to. A few points are its own rounding: a terminal counts in whole letters.
    nonisolated static func isSmall(_ now: CGRect, for target: CGRect) -> Bool { return now.width > target.width + 4 || now.height > target.height + 4 }
    /// AppKit counts up from the lower left corner of the first display, windows of other apps down from its upper left one. The other displays go along with that, also with numbers below zero.
    nonisolated static func fromTop(_ rect: CGRect, first height: CGFloat) -> CGRect { return CGRect(x: rect.minX, y: height - rect.maxY, width: rect.width, height: rect.height) }
    private func onScreen(_ rect: CGRect) -> CGRect? {
        guard let board, let window = board.window, let first = NSScreen.screens.first else { return nil }
        let here = board.isFlipped ? rect : CGRect(x: rect.minX, y: board.bounds.height - rect.maxY, width: rect.width, height: rect.height)
        let at = Neighbours.fromTop(window.convertToScreen(board.convert(here, to: nil)), first: first.frame.height)
        return CGRect(x: at.minX.rounded(), y: at.minY.rounded(), width: at.width.rounded(), height: at.height.rounded())
    }
    /// The other way round: where a window on the screen is in the page.
    private func onPage(_ rect: CGRect) -> CGRect? {
        guard let board, let window = board.window, let first = NSScreen.screens.first else { return nil }
        let here = board.convert(window.convertFromScreen(Neighbours.fromTop(rect, first: first.frame.height)), from: nil)
        return board.isFlipped ? here : CGRect(x: here.minX, y: board.bounds.height - here.maxY, width: here.width, height: here.height)
    }
    private static func icon(_ path: String) -> String? {
        let icon = NSWorkspace.shared.icon(forFile: path)
        guard let bits = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 128, pixelsHigh: 128, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0) else { return nil }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bits)
        icon.draw(in: NSRect(x: 0, y: 0, width: 128, height: 128))
        NSGraphicsContext.restoreGraphicsState()
        return bits.representation(using: .png, properties: [:]).map { "data:image/png;base64,\($0.base64EncodedString())" }
    }

    // MARK: What lies in front of what

    nonisolated static func windows() -> [Shown] {
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]] ?? []
        return list.compactMap { one in
            guard one[kCGWindowLayer as String] as? Int == 0, let number = one[kCGWindowNumber as String] as? Int, let pid = one[kCGWindowOwnerPID as String] as? Int, let bounds = one[kCGWindowBounds as String] as? [String: Any], let frame = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return nil }
            return Shown(number: number, pid: pid_t(pid), frame: frame)
        }
    }
    private func find(_ id: String, _ frame: CGRect) -> Int {
        guard let pid = cards[id]?.pid else { return 0 }
        let taken = cards.filter { $0.key != id }.map { $0.value.number }
        return look().first { $0.pid == pid && !taken.contains($0.number) && abs($0.frame.minX - frame.minX) < 3 && abs($0.frame.minY - frame.minY) < 3 && abs($0.frame.width - frame.width) < 3 && abs($0.frame.height - frame.height) < 3 }?.number ?? 0
    }
    enum Step: Equatable { case nothing, front, below(Int), raise }
    /// What has to happen so that the shown windows lie over the board and the others behind it. `all` is from front to back.
    nonisolated static func step(_ all: [Shown], board: Int, over: Set<Int>, under: Set<Int>) -> Step {
        guard let own = all.firstIndex(where: { $0.number == board }) else { return .nothing }
        let near = all.filter { $0.number == board || $0.frame.intersects(all[own].frame) }, at = near.firstIndex { $0.number == board }!
        guard let lowest = near.lastIndex(where: { over.contains($0.number) }) else { return near[..<at].contains { under.contains($0.number) } ? .front : .nothing }
        if at > lowest { return near[..<at].contains { under.contains($0.number) } ? .raise : .nothing }
        // Something else lies between them: if the board simply went below, that would come up over it.
        return near[at..<lowest].contains { $0.number != board && !over.contains($0.number) } ? .raise : .below(near[lowest].number)
    }
    private var isFull: Bool { return board?.window?.styleMask.contains(.fullScreen) ?? false }
    private var over: [String] { return cards.filter { $0.value.show && $0.value.ready && $0.value.state == "there" && $0.value.number != 0 }.map { $0.key } }

    /// Only while the board is the app in use: nothing here comes to the front while the person is somewhere else.
    private func arrange() {
        defer { land() }
        guard let window = board?.window, window.isVisible, NSApp.isActive, !isFull, !raising, cards.values.contains(where: { $0.number != 0 }) else { return }
        let above = Set(over.compactMap { cards[$0]?.number }), under = Set(cards.values.map { $0.number }).subtracting(above).subtracting([0])
        switch Neighbours.step(look(), board: window.windowNumber, over: above, under: under) {
        case .nothing: break
        case .front: window.orderFront(nil)
        case .below(let number): window.order(.below, relativeTo: number)
        case .raise: if !raised { raised = true; raise(over) }
        }
    }
    /// Each of these apps comes to the front once, and then the board: so they lie together, and whatever was between them is behind.
    private func raise(_ ids: [String]) {
        raising = true
        Task { @MainActor in
            // One at a time, and back to the board after each: only the app in use may hand that on to another.
            for id in ids {
                guard NSApp.isActive, let pid = cards[id]?.pid, let app = NSRunningApplication(processIdentifier: pid) else { continue }
                send?(["do": "raise", "id": id])
                NSApp.yieldActivation(to: app)
                app.activate(from: .current)
                await until { app.isActive }
                // Asked politely, macOS leaves the other app in front. If the person went on to a third one meanwhile, that one stays.
                guard app.isActive || NSApp.isActive else { break }
                NSApp.activate(ignoringOtherApps: true)
                await until { NSApp.isActive }
            }
            // Once is enough: whatever still lies between them stays there.
            let all = look(), above = Set(over.compactMap { cards[$0]?.number })
            if let lowest = all.last(where: { above.contains($0.number) }), NSApp.isActive { board?.window?.order(.below, relativeTo: lowest.number) }
            raising = false
            arrange() // a card may have come or gone meanwhile
        }
    }
    nonisolated static func isUp(_ number: Int, over board: Int, _ all: [Shown]) -> Bool {
        guard let own = all.firstIndex(where: { $0.number == board }), let at = all.firstIndex(where: { $0.number == number }) else { return false }
        return at < own
    }
    /// The page takes the picture of a window away when it hears that the window lies there. So it hears that only once the window really is in front of the
    /// board, which takes a while when its app has to come up first, and does not happen while the person is in another app.
    private func land() { landing += 1; land(landing, 20) }
    private func land(_ turn: Int, _ tries: Int) {
        guard turn == landing, let board = board?.window?.windowNumber else { return }
        let ids = over.filter { cards[$0]?.size != nil && cards[$0]?.waits == false }
        guard !ids.isEmpty else { return }
        let all = look()
        for id in ids {
            guard let card = cards[id], let size = card.size, Neighbours.isUp(card.number, over: board, all) else { continue }
            cards[id]?.size = nil
            tell(["type": "lies", "id": id, "w": size.width, "h": size.height])
        }
        if tries > 0, ids.contains(where: { cards[$0]?.size != nil }) { DispatchQueue.main.asyncAfter(deadline: .now() + 0.05) { self.land(turn, tries - 1) } }
    }

    private func until(_ done: () -> Bool) async {
        for _ in 0..<25 where !done() { try? await Task.sleep(nanoseconds: 20_000_000) }
        try? await Task.sleep(nanoseconds: 40_000_000) // the windows follow a moment after
    }

    // MARK: The board's own window

    private func watch() {
        guard !watching, let window = board?.window else { return }
        watching = true
        let center = NotificationCenter.default
        func on(_ name: Notification.Name, _ object: AnyObject?, _ then: @escaping @MainActor () -> Void) { center.addObserver(forName: name, object: object, queue: .main) { _ in MainActor.assumeIsolated { then() } } }
        // macOS puts the window in front when it is pressed, so it goes back below right after that.
        on(NSApplication.didBecomeActiveNotification, nil) { [weak self] in self?.soon() }
        _ = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .rightMouseDown]) { [weak self] event in
            MainActor.assumeIsolated { self?.soon() }
            return event
        }
        for name in [NSWindow.didMoveNotification, NSWindow.didResizeNotification, NSWindow.didChangeScreenNotification] { on(name, window) { [weak self] in self?.follow() } }
        on(NSWindow.didEnterFullScreenNotification, window) { [weak self] in guard let self else { return }; for id in self.cards.keys where self.cards[id]?.held == true { self.say(id, "full") } }
        on(NSWindow.didExitFullScreenNotification, window) { [weak self] in
            guard let self else { return }
            if self.fills, let screen = window.screen { window.setFrame(screen.visibleFrame, display: true) }
            self.fills = false
            for id in self.cards.keys { self.cards[id]?.target = nil }
            self.follow()
        }
    }
    private var fills = false
    private func leaveFullScreen() {
        guard isFull else { return }
        fills = true
        board?.window?.toggleFullScreen(nil)
    }
    private func soon() { if !raising { raised = false }; DispatchQueue.main.async { self.arrange() }; DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { self.arrange() } }
    private func follow() { for id in cards.keys { place(id) }; arrange() }
}
