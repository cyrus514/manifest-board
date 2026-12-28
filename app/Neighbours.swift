// Apps of this Mac on the board. macOS lets nobody put another app's window inside its own. So the real window lies hidden beneath the board and always has the
// size of its card at 100 %, and the card shows a live picture of it: that is a part of the page, and moves and zooms with it. While a card is in use the board
// floats over everything and lets the pointer through wherever the picture is, and the app beneath has the keys. What the page says comes from
// web/js/board/apps.js. Moving windows, and taking their picture, needs permissions, which belong to a small app of its own (app/Windows.swift).
import AppKit
import WebKit

// MARK: The line to Manifest Windows

/// A socket in a folder only this person can open. It is there for one helper, and gone from the disk as soon as that has come.
final class Line: @unchecked Sendable {
    private let out = DispatchQueue(label: "windows") // it waits until the helper is there
    private var line: Int32 = -1

    /// `hear` and `ended` are called on the main thread. `launch` starts the helper with the way to the socket.
    init?(helper: URL, launch: (URL, String) -> Void, hear: @escaping ([String: Any], Data?) -> Void, ended: @escaping () -> Void) {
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
            // Each message is one line. After one with a `picture` come that many bytes of it.
            var rest = Data(), bytes = [UInt8](repeating: 0, count: 262_144), head: ([String: Any], Int)?
            while true {
                let n = read(line, &bytes, bytes.count)
                if n <= 0 { break }
                rest.append(contentsOf: bytes[0..<n])
                while true {
                    if let (news, size) = head {
                        guard rest.count >= size else { break }
                        let picture = Data(rest.prefix(size))
                        rest = Data(rest.dropFirst(size))
                        head = nil
                        DispatchQueue.main.async { hear(news, picture) }
                    }
                    guard let stop = rest.firstIndex(of: 10) else { break }
                    let one = Data(rest[rest.startIndex..<stop])
                    rest = Data(rest[rest.index(after: stop)...])
                    guard let news = try? JSONSerialization.jsonObject(with: one) as? [String: Any] else { continue }
                    if let size = (news["picture"] as? NSNumber)?.intValue, size > 0, size < 50_000_000 { head = (news, size) } else { DispatchQueue.main.async { hear(news, nil) } }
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

// MARK: The live pictures

/// Hands the pictures of the windows to the board's page, one after the other: `manifest-live://board/<key>/<card>?after=<number of the last one>`. An answer comes
/// as soon as there is a newer one. They go straight from memory to the page and are kept nowhere. Only who knows the key gets one, and only the board's page hears it.
@MainActor
final class Pictures: NSObject, WKURLSchemeHandler {
    static let scheme = "manifest-live"
    private let key = UUID().uuidString.lowercased()
    private let page: String // where the board's page comes from
    private var last: [String: (number: Int, data: Data)] = [:]
    private var waiting: [String: (task: WKURLSchemeTask, after: Int)] = [:]
    private var count = 0
    /// The page has drawn what it got and wants the next one.
    var next: (String) -> Void = { _ in }
    var from: String { return "\(Pictures.scheme)://board/\(key)" }
    init(page: String) { self.page = page }

    func add(_ id: String, _ data: Data) {
        count += 1
        last[id] = (count, data)
        if let one = waiting[id], one.after != count { waiting[id] = nil; answer(one.task, count, data) }
    }
    func forget(_ id: String) { last[id] = nil }
    private func answer(_ task: WKURLSchemeTask, _ number: Int, _ data: Data?) {
        guard let url = task.request.url, let head = HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "image/jpeg", "Content-Length": "\(data?.count ?? 0)", "Cache-Control": "no-store", "Access-Control-Allow-Origin": page, "Access-Control-Expose-Headers": "x-picture", "x-picture": "\(number)"]) else { return }
        task.didReceive(head)
        if let data { task.didReceive(data) }
        task.didFinish()
    }
    func webView(_ web: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, let parts = URLComponents(url: url, resolvingAgainstBaseURL: false), url.pathComponents.count == 3, url.pathComponents[1] == key else { answer(task, 0, nil); return }
        let id = url.pathComponents[2], after = parts.queryItems?.first { $0.name == "after" }?.value.flatMap { Int($0) } ?? 0
        if let old = waiting.removeValue(forKey: id) { answer(old.task, 0, nil) }
        if let now = last[id], now.number > after { answer(task, now.number, now.data) } else { waiting[id] = (task, after) }
        if after > 0 { next(id) }
    }
    func webView(_ web: WKWebView, stop task: WKURLSchemeTask) { for (id, one) in waiting where one.task === task { waiting[id] = nil } }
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
        var size: CGSize // its window has to have this one, whatever the board looks like
        var wide = 0 // how many points of the screen's own its picture takes, from side to side
        var show = false
        var state = ""
        var pid: pid_t = 0
        var number = 0 // of its window, as macOS counts them
        var told = 0 // the one that the page knows
        var held = false
        var real: CGRect? // where its window is, and how large it became
        var sent: CGRect? // where it was sent last
        var waits = false // for the answer to that
        var iconSent = false
        var tries = 0 // to find it on the screen
        var live = "" // what its picture was asked for last
        var dark = Date.distantPast // when its picture ended by itself
    }
    /// A card in use: its window has the keys, and the pointer goes to it wherever it is over the picture.
    struct Use {
        let id: String
        let pid: pid_t
        let known: Set<Int> // the windows its app had before
        var picture: CGRect // on the screen
        var holes: [CGRect] // what lies over it, in the page
        let began = Date()
        var front = false // its app has come to the front
        var asked = false // once more, in another way
        var lost = Date.distantFuture // since when the board has the front again
        var through = false // the pointer goes to the window now
        var pointer = CGPoint(x: -1, y: -1), since = Date.distantPast // where it is, and since when
        var aimed: CGRect?, at: CGPoint? // for which picture the window was put where
        var press: CGPoint? // the press that began it, until the window has got it
        var ready = false // the window lies right
        var grip: CGRect? // where the window was when they pressed a button on it
        var moved = false // by their own hand since then
        var looked = Date.distantPast
        var below = false // the board lies beneath a question of that app
        var strayed = false // its window left the place where it waits
        var raised = false // its app was told to come to the front
        var opened = Date.distantFuture
        var came = Date.distantFuture
        var open = false // presses really go through: its window lies right, and no other one over it there
        var tried = false, bare = false // the question hangs on its window, so nothing gets between the two and the window itself is in front
    }
    private(set) var cards: [String: Card] = [:]
    private(set) var use: Use?
    private weak var board: NSView?
    private let pictures: Pictures?
    private let tell: ([String: Any]) -> Void
    private let open: (@escaping ([String: Any], Data?) -> Void, @escaping () -> Void) -> ((([String: Any]) -> Void)?)
    private var send: (([String: Any]) -> Void)?
    private let forget: (@escaping @Sendable () -> Void) -> Void
    var look: () -> [Shown] = Neighbours.windows // what lies on the screen now
    var clock: Timer?
    private var refused: String? // it ended here, and the page may not know that yet
    private var forgetting = false
    private var forgotten = false
    private var allowing: String? // the card where they pressed Allow, until a helper that just started has looked
    private var line = 0 // which helper is the one of now
    private var watching = false
    private var carried = false // the board's own window is in the person's hand
    private var started = Date.distantPast
    private var restarted = Date.distantPast
    private var away = false // the helper started again by itself while the person was in another window
    private var allowed = "" // pictures, as the page knows it

    /// `open` makes the line to the helper and gives back how to say something on it.
    init(board: NSView, pictures: Pictures? = nil, tell: @escaping ([String: Any]) -> Void, open: @escaping (@escaping ([String: Any], Data?) -> Void, @escaping () -> Void) -> ((([String: Any]) -> Void)?) = Neighbours.helper,
         forget: @escaping (@escaping @Sendable () -> Void) -> Void = Neighbours.forgetOld) {
        self.board = board
        self.pictures = pictures
        self.tell = tell
        self.open = open
        self.forget = forget
        pictures?.next = { [weak self] id in self?.send?(["do": "next", "id": id]) }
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
    nonisolated static func helper(_ hear: @escaping ([String: Any], Data?) -> Void, _ ended: @escaping () -> Void) -> (([String: Any]) -> Void)? {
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

    /// `use` is where the picture of a card in use lies in the page, and `holes` what covers it there.
    struct Entry { let id: String; let name: String; let url: String?; let profile: String?; let size: CGSize; var wide = 0; let show: Bool; var use: CGRect? = nil; var holes: [CGRect] = [] }
    func lay(_ list: [Entry]) {
        for id in Array(cards.keys) where !list.contains(where: { $0.id == id && $0.name == cards[id]?.name }) {
            if use?.id == id { finish(left: false, home: true) }
            cards[id] = nil
            pictures?.forget(id)
            send?(["do": "back", "id": id])
        }
        for one in list {
            var card = cards[one.id] ?? Card(name: one.name, size: one.size)
            let first = card.state.isEmpty && one.show
            card.url = one.url
            card.profile = one.profile
            card.size = one.size
            card.wide = one.wide
            card.show = one.show
            cards[one.id] = card
            if first { away = false; take(one.id) }
            stream(one.id)
        }
        settle()
        let now = list.first { $0.use != nil }
        if now?.id != refused { refused = nil }
        if let now, let picture = now.use, now.id != refused {
            if use?.id == now.id { use?.picture = picture; use?.holes = now.holes } else { finish(left: false); begin(now.id, picture, now.holes) }
        } else if now == nil, use != nil { finish(left: false, home: true) } // "zoom out" or "delete it", said while they work in that window: the board is what they want now
    }
    /// A press beside the card in use is meant for the board, although another app has the keys. macOS would only bring the board forward with it.
    var isWorking: Bool { return use != nil }
    /// Whether the person is at the board: in it, or in a window through it.
    var isHere: Bool { return NSApp.isActive || (use.map { $0.front && $0.pid == front() } ?? false) }
    func has(_ id: String) -> Bool { return cards[id] != nil }
    /// The page is going away; the next one says again where everything is.
    func hide() { finish(left: false); for id in cards.keys { cards[id]?.show = false; stream(id) } }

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
        case "press": if use?.id == id { use?.press = pointer() }
        case "window": leaveFullScreen()
        case "pictures": begging = true; send?(["do": "pictures", "id": id])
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
        send = open({ [weak self] news, picture in MainActor.assumeIsolated { if self?.line == mine { self?.hear(news, picture) } } }, { [weak self] in MainActor.assumeIsolated { if self?.line == mine { self?.ended() } } })
    }
    private func ended() {
        send = nil
        allowing = nil
        allowed = ""
        finish()
        // macOS ends it when the person allows pictures. It starts again by itself then, but not over and over.
        let again = begging || (-started.timeIntervalSinceNow > 10 && -restarted.timeIntervalSinceNow > 60)
        begging = false
        if again { restarted = Date(); away = !NSApp.isActive }
        for id in Array(cards.keys) {
            let had = cards[id]?.held ?? false
            cards[id]?.held = false
            cards[id]?.waits = false
            if had, again { take(id) } else { say(id, "failed", "The part of Manifest that moves windows stopped. Reload starts it again") }
        }
    }
    private func take(_ id: String) {
        guard let card = cards[id] else { return }
        if use?.id == id { finish() }
        cards[id]?.held = false
        cards[id]?.waits = false
        cards[id]?.number = 0
        cards[id]?.sent = nil
        cards[id]?.live = ""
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
        guard let card = cards[id] else { return }
        let number = state == "there" ? card.number : 0 // what is done in the app has to happen in this very window
        guard card.state != state || icon != nil || (number > 0 && number != card.told) else { return }
        cards[id]?.state = state
        cards[id]?.told = number
        var news: [String: Any] = ["type": "window", "id": id, "state": state]
        if number > 0 { news["number"] = number }
        if let why { news["why"] = why }
        if let icon { news["icon"] = icon }
        tell(news)
    }

    // MARK: What the helper says

    func hear(_ news: [String: Any], _ picture: Data? = nil) {
        if news["allowed"] as? Bool == true { for id in cards.keys where cards[id]?.state == "asks" { take(id) }; return }
        guard let id = news["id"] as? String, let card = cards[id] else { return }
        if let picture { if card.held { pictures?.add(id, picture) }; return }
        if let now = news["pictures"] as? String {
            if now == "on" { begging = false } else { cards[id]?.live = "" }
            if now != allowed { allowed = now; tell(["type": "pictures", "state": now]) }
            return
        }
        guard let state = news["state"] as? String else { return }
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
            cards[id]?.real = now
            cards[id]?.sent = nil
            cards[id]?.waits = false
            cards[id]?.tries = 0
            let number = find(id, now)
            cards[id]?.number = number
            if let icon { say(id, card.state, icon: icon) }
            if isFull { say(id, "full") }
            if !away { home(from: cards[id]?.pid ?? 0) }
            settle()
        case "placed":
            guard card.held, card.waits else { return }
            cards[id]?.waits = false
            cards[id]?.real = now
            if card.number == 0 { let number = find(id, now); cards[id]?.number = number }
            if cards[id]?.number == 0 {
                // A window that just opened still grows for a moment, and one on another desktop is not on the screen at all.
                cards[id]?.tries += 1
                if card.tries == 6 { send?(["do": "fetch", "id": id]) }
                if card.tries < 30 { cards[id]?.waits = true; DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.cards[id]?.waits = false; self.cards[id]?.sent = nil; self.settle() } } else { say(id, "gone", card.url == nil ? "Its window is on another desktop" : "Its window opened on another desktop. Is \(card.name) in full screen there? Take it out of that, then press the button") }
                return
            }
            lies(id, now, told: card.sent?.size ?? card.size)
            if !isFull { say(id, "there") }
            if use?.id == id { use?.aimed = nil }
            stream(id)
            settle() // it may have to be somewhere else meanwhile, or it became larger than it was told to
            arrange()
        case "aimed":
            guard use?.id == id else { return }
            cards[id]?.real?.origin = now.origin
            use?.ready = true
        case "dark":
            guard (news["number"] as? NSNumber)?.intValue == card.number else { return }
            cards[id]?.live = ""
            cards[id]?.dark = Date()
            if news["person"] as? Bool == true { if use?.id == id { finish() }; say(id, "stopped") }
        default: // asks, gone or failed
            if use?.id == id { finish() }
            cards[id]?.held = false
            cards[id]?.waits = false
            cards[id]?.number = 0
            cards[id]?.live = ""
            pictures?.forget(id)
            say(id, state, news["why"] as? String, icon: icon)
            if state == "asks", pressed { ask() }
        }
    }
    /// The page gives the card the proportions of its window. `told`: the size it was meant to have, so an answer to an older one is known as such.
    private func lies(_ id: String, _ now: CGRect, told: CGSize) { tell(["type": "lies", "id": id, "w": now.width, "h": now.height, "for": ["w": told.width, "h": told.height]]) }
    /// A browser comes to the front with every new window, sometimes on another desktop. The person asked at the board, so that comes back, unless they went on to a third app meanwhile.
    private func home(from pid: pid_t) {
        guard pid > 0, use == nil, !NSApp.isActive, front() == pid else { return }
        NSApp.activate(ignoringOtherApps: true)
    }
    /// Asks for the picture of a window as sharp as it is seen, or ends it.
    private func stream(_ id: String) {
        guard let card = cards[id], card.held, let real = card.real, real.width >= 1, -card.dark.timeIntervalSinceNow > 1 else { return }
        let on = card.show && card.state == "there" && card.number != 0 && card.wide >= 2, wide = on ? min(card.wide, Int(real.width * 3)) / 2 * 2 : 0, high = on ? Int((CGFloat(wide) * real.height / real.width / 2).rounded()) * 2 : 0
        let want = "\(card.number) \(wide) \(high)"
        guard want != card.live, on || !card.live.isEmpty else { return }
        cards[id]?.live = want
        send?(["do": "live", "id": id, "number": card.number, "w": wide, "h": high])
    }

    // MARK: Where the windows wait

    /// Beneath the board, one a little beside the other: an app stops drawing a window that others cover completely. The upper left corner of each is free, whatever
    /// their sizes are, because they lie along a slope. `used` is the window in use, which may lie over any of them. One that is larger than the board waits at the
    /// corner of the screen, with a few points of it left on.
    nonisolated static func spot(_ at: Int, of count: Int, _ size: CGSize, board: CGRect, screen: CGRect, used: CGRect? = nil) -> CGPoint {
        let step: CGFloat = 14
        var x = board.minX + 8 + step * CGFloat(at), y = board.minY + 40 + step * CGFloat(count - 1 - at)
        guard x + size.width <= board.maxX, y + size.height <= board.maxY else { return corner(at, of: count, screen) }
        if let used, used.insetBy(dx: -2, dy: -2).contains(CGRect(origin: CGPoint(x: x, y: y), size: size)) {
            if used.maxX + step <= board.maxX, used.maxX + step - size.width >= board.minX { x = used.maxX + step - size.width } else if used.maxY + step <= board.maxY, used.maxY + step - size.height >= board.minY + 30 { y = used.maxY + step - size.height } else if used.minX - step >= board.minX { x = used.minX - step } else { return corner(at, of: count, screen) }
        }
        return CGPoint(x: x.rounded(), y: y.rounded())
    }
    nonisolated static func corner(_ at: Int, of count: Int, _ screen: CGRect) -> CGPoint { return CGPoint(x: screen.maxX - 6 * CGFloat(count - at), y: screen.maxY - 6 * CGFloat(at + 1)) }
    /// Sends every window to where it waits, in the size it has to have. While one answer is still to come nothing more is sent to it, so nothing piles up.
    private func settle() {
        guard !isFull, !carried, let window = board?.window, !window.isMiniaturized, let first = NSScreen.screens.first else { return }
        let on = window.screen ?? first
        let frame = Neighbours.fromTop(window.frame, first: first.frame.height), screen = Neighbours.fromTop(on.frame, first: first.frame.height)
        let ids = cards.filter { $0.value.held }.keys.sorted()
        for (at, id) in ids.enumerated() {
            guard let card = cards[id], !card.waits else { continue }
            let now = card.real ?? CGRect(origin: .zero, size: card.size), known = card.sent?.size == card.size
            if use?.id == id, known { continue }
            let to = use?.id == id ? now.origin : Neighbours.spot(at, of: ids.count, known ? now.size : card.size, board: frame, screen: screen, used: use.flatMap { cards[$0.id]?.real })
            let goal = CGRect(origin: to, size: card.size)
            guard goal != card.sent else { continue }
            cards[id]?.sent = goal
            cards[id]?.waits = true
            send?(["do": "place", "id": id, "x": goal.minX, "y": goal.minY, "w": goal.width, "h": goal.height])
        }
    }
    /// The board's own window is being moved or resized: nothing beneath it may come to light, so the windows wait at the corner of the screen until that is over.
    private func carry() {
        guard !carried, !cards.values.allSatisfy({ !$0.held }), let first = NSScreen.screens.first, let on = board?.window?.screen else { return }
        finish()
        carried = true
        let ids = cards.filter { $0.value.held }.keys.sorted(), screen = Neighbours.fromTop(on.frame, first: first.frame.height)
        for (at, id) in ids.enumerated() {
            let to = Neighbours.corner(at, of: ids.count, screen), size = cards[id]?.real?.size ?? .zero
            cards[id]?.sent = nil
            send?(["do": "place", "id": id, "x": to.x, "y": to.y, "w": max(1, size.width), "h": max(1, size.height), "moving": true])
        }
    }
    private func carriedOn() {
        carries += 1
        let turn = carries
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in
            guard let self, self.carried, turn == self.carries else { return }
            if self.isPressed() { self.carriedOn(); return }
            self.carried = false
            self.settle()
        }
    }
    private var carries = 0
    private var begging = false // they pressed Allow for the pictures

    // MARK: A card in use

    var pointer: () -> CGPoint = { CGEvent(source: nil)?.location ?? .zero } // from the upper left corner of the first display, as the windows are counted
    var isPressed: () -> Bool = { NSEvent.pressedMouseButtons != 0 }
    var front: () -> pid_t = { NSWorkspace.shared.frontmostApplication?.processIdentifier ?? 0 }
    var frame: (Int) -> CGRect? = { number in
        guard let one = (CGWindowListCopyWindowInfo([.optionIncludingWindow], CGWindowID(number)) as? [[String: Any]])?.first, let bounds = one[kCGWindowBounds as String] as? [String: Any] else { return nil }
        return CGRect(dictionaryRepresentation: bounds as CFDictionary)
    }
    /// The board floats while a card is in use: the app comes to the front beneath it, with its menus and the keys, and nothing on the screen changes its place.
    private func begin(_ id: String, _ picture: CGRect, _ holes: [CGRect]) {
        guard let card = cards[id], card.held, card.number != 0, card.state == "there", !isFull, !carried, let window = board?.window else { refused = id; tell(["type": "left", "id": id]); return }
        let all = look(), its = all.firstIndex { $0.number == card.number } ?? 0
        // A question its window asks already lies over it and has to be seen.
        let known = all.enumerated().filter { $0.element.pid == card.pid && !($0.offset < its && all[its].frame.contains($0.element.frame)) }.map { $0.element.number }
        use = Use(id: id, pid: card.pid, known: Set(known + [card.number]), picture: picture, holes: holes)
        window.level = .floating
        let timer = Timer(timeInterval: 1 / 60, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.tick() } }
        RunLoop.main.add(timer, forMode: .common)
        clock = timer
    }
    /// `left`: it ended here, and the page has to hear that. `home`: the page ended it, so the board gets the keys back.
    private func finish(left: Bool = true, home: Bool = false) {
        guard let one = use else { return }
        use = nil
        clock?.invalidate()
        clock = nil
        send?(["do": "loose", "id": one.id])
        if let window = board?.window {
            window.ignoresMouseEvents = false
            if window.level != .normal { window.level = .normal }
            // In its new level it would lie over the app they went on to.
            if NSApp.isActive { window.orderFront(nil) } else if home { NSApp.activate(ignoringOtherApps: true); window.makeKeyAndOrderFront(nil) } else if let number = cards[one.id]?.number, number != 0 { window.order(.above, relativeTo: number) }
        }
        if one.strayed || one.bare || one.moved { cards[one.id]?.sent?.origin = CGPoint(x: -99_999, y: 0) } // it followed the pointer, and goes back to where it waits
        if left { refused = one.id; tell(["type": "left", "id": one.id]) }
        settle()
    }
    /// Where the window has to be so that the same thing in it lies under the pointer as in its picture. In the same size that is one place for the whole card.
    nonisolated static func origin(_ pointer: CGPoint, _ picture: CGRect, scale: CGFloat) -> CGPoint {
        if abs(scale - 1) < 0.002 { return CGPoint(x: picture.minX.rounded(), y: picture.minY.rounded()) }
        return CGPoint(x: (pointer.x - (pointer.x - picture.minX) / scale).rounded(), y: (pointer.y - (pointer.y - picture.minY) / scale).rounded())
    }
    /// A card can reach over the edge of the board, its window may not: there it would be seen. The helper works out the difference.
    nonisolated static func within(_ at: CGPoint, _ size: CGSize, _ board: CGRect) -> CGPoint {
        return CGPoint(x: size.width > board.width ? at.x : min(max(at.x, board.minX), board.maxX - size.width).rounded(), y: size.height > board.height ? at.y : min(max(at.y, board.minY), board.maxY - size.height).rounded())
    }
    /// Where in the list another window of that app is that came over the one on the card since: mostly it asks something.
    nonisolated static func question(_ all: [Shown], window: Int, pid: pid_t, known: Set<Int>) -> Int? {
        guard let its = all.firstIndex(where: { $0.number == window }) else { return nil }
        return all[..<its].lastIndex { $0.pid == pid && !known.contains($0.number) && $0.frame.width >= 40 && $0.frame.height >= 40 }
    }
    /// Whether a window of another app lies between the board and this one, right under the pointer.
    nonisolated static func isCovered(_ all: [Shown], board: Int, window: Int, pid: pid_t, _ at: CGPoint) -> Bool {
        guard let own = all.firstIndex(where: { $0.number == board }), let its = all.firstIndex(where: { $0.number == window }), own < its else { return false }
        return all[own..<its].contains { $0.number != board && $0.pid != pid && $0.frame.contains(at) }
    }
    func tick() {
        guard var one = use else { return }
        guard let card = cards[one.id], card.held, card.number != 0, let real = card.real, let window = board?.window, let picture = onScreen(one.picture), let room = onScreen(board?.bounds ?? .zero) else { finish(); return }
        let id = one.id, now = Date(), who = front(), age = now.timeIntervalSince(one.began)
        // Not before the board surely floats, or the window would be seen over it for a moment.
        if !one.raised {
            guard age > 0.03 else { return }
            one.raised = true
            use = one
            send?(["do": "raise", "id": id])
            if let app = NSRunningApplication(processIdentifier: card.pid), card.pid > 0 { NSApp.yieldActivation(to: app); app.activate(from: .current) }
        }
        if who == one.pid { if !one.front { one.came = now }; one.front = true } else if one.front, age > 0.8 { finish(); return } else {
            // The second press of a double one can come to the board, which takes the front again.
            if one.front { one.lost = now }
            one.front = false
            if one.asked ? age > 2 : age > 0.4 || now.timeIntervalSince(one.lost) > 0.03 { if one.asked { finish(); return }; one.asked = true; send?(["do": "raise", "id": id, "front": true]) }
        }
        let at = pointer(), down = isPressed()
        if down, one.open {
            // A press stays with the window it began in. Perhaps they take the window itself by its upper edge or a corner: then its card goes along.
            guard let there = frame(card.number) else { use = one; return }
            if let grip = one.grip { if one.moved || abs(there.minX - grip.minX) >= 1 || abs(there.minY - grip.minY) >= 1 || there.size != grip.size { one.moved = true; moved(id, grip, there, false) } } else { one.grip = there }
            use = one
            return
        }
        if let grip = one.grip {
            one.grip = nil
            if one.moved { one.moved = false; one.aimed = nil; let there = frame(card.number) ?? real; cards[id]?.real = there; if there.size != real.size { cards[id]?.sent = nil }; moved(id, grip, there, true) }
        }
        if down { use = one; return } // one that began on the board stays there
        let inside = one.front && !one.bare && picture.contains(at) && room.contains(at) && !one.holes.contains { onScreen($0)?.contains(at) ?? false }
        if inside != one.through {
            one.through = inside
            if !inside { one.aimed = nil; one.at = nil; one.ready = false; send?(["do": "loose", "id": id]) }
        }
        if at != one.pointer { one.pointer = at; one.since = now }
        if inside {
            let scale = picture.width / real.width, goal = Neighbours.within(Neighbours.origin(at, picture, scale: scale), real.size, Neighbours.fromTop(window.frame, first: NSScreen.screens.first?.frame.height ?? 0)), rests = now.timeIntervalSince(one.since) > 0.04
            // While the pointer moves the window stays, and the helper works out the rest. Once it rests the window comes under it, so a menu opens right there.
            if picture != one.aimed || (rests && goal != one.at) {
                let to = rests || one.at == nil || abs(scale - 1) < 0.002 ? goal : one.at!
                one.aimed = picture
                one.at = to
                one.strayed = true
                send?(["do": "aim", "id": id, "number": card.number, "x": to.x, "y": to.y, "left": picture.minX, "top": picture.minY, "w": picture.width, "h": picture.height, "scale": scale])
            }
            // The press goes on a moment later: until macOS really lets it through, the board would get it itself and come to the front.
            // And the board can come to the front once more by the press that began this; its app would lose this one then.
            // The window of the card before can still lie over it for a moment, and a press would go to that one.
            if one.ready, !one.open || now.timeIntervalSince(one.looked) > 0.25 { one.open = !Neighbours.isCovered(look(), board: window.windowNumber, window: card.number, pid: one.pid, at) }
            if one.open, now.timeIntervalSince(one.opened) > 0.06, now.timeIntervalSince(one.came) > 0.1, let press = one.press { one.press = nil; if age < 1.5, abs(press.x - at.x) < 6, abs(press.y - at.y) < 6 { send?(["do": "click", "id": id]) } }
        }
        if !inside || !one.ready { one.open = false }
        if window.ignoresMouseEvents != one.open { window.ignoresMouseEvents = one.open; one.opened = now }
        if now.timeIntervalSince(one.looked) > 0.25 {
            one.looked = now
            // Then the board lies between the two, so the question is seen and the window is not.
            let all = look(), question = Neighbours.question(all, window: card.number, pid: one.pid, known: one.known)
            if (question != nil) != one.below { one.below = question != nil; window.level = one.below ? .normal : .floating }
            if question == nil { one.tried = false; one.bare = false }
            if let question, let its = all.firstIndex(where: { $0.number == card.number }), let own = all.firstIndex(where: { $0.number == window.windowNumber }) {
                if one.bare { if own < its { window.order(.below, relativeTo: card.number) } }
                else if !(question < own && own < its) { if one.tried { one.bare = true; window.order(.below, relativeTo: card.number) } else { one.tried = true; window.order(.above, relativeTo: card.number) } }
            }
        }
        use = one
    }
    private func moved(_ id: String, _ from: CGRect, _ to: CGRect, _ done: Bool) { tell(["type": "moved", "id": id, "dx": to.minX - from.minX, "dy": to.minY - from.minY, "w": to.width, "h": to.height, "done": done]) }

    // MARK: Places

    /// AppKit counts up from the lower left corner of the first display, windows of other apps down from its upper left one. The other displays go along with that, also with numbers below zero.
    nonisolated static func fromTop(_ rect: CGRect, first height: CGFloat) -> CGRect { return CGRect(x: rect.minX, y: height - rect.maxY, width: rect.width, height: rect.height) }
    private func onScreen(_ rect: CGRect) -> CGRect? {
        guard let board, let window = board.window, let first = NSScreen.screens.first else { return nil }
        let here = board.isFlipped ? rect : CGRect(x: rect.minX, y: board.bounds.height - rect.maxY, width: rect.width, height: rect.height)
        return Neighbours.fromTop(window.convertToScreen(board.convert(here, to: nil)), first: first.frame.height)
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
            guard let layer = one[kCGWindowLayer as String] as? Int, layer == 0 || layer == Int(CGWindowLevelForKey(.floatingWindow)), let number = one[kCGWindowNumber as String] as? Int, let pid = one[kCGWindowOwnerPID as String] as? Int, let bounds = one[kCGWindowBounds as String] as? [String: Any], let frame = CGRect(dictionaryRepresentation: bounds as CFDictionary) else { return nil }
            return Shown(number: number, pid: pid_t(pid), frame: frame)
        }
    }
    private func find(_ id: String, _ frame: CGRect) -> Int {
        guard let pid = cards[id]?.pid else { return 0 }
        let taken = cards.filter { $0.key != id }.map { $0.value.number }
        return look().first { $0.pid == pid && !taken.contains($0.number) && abs($0.frame.minX - frame.minX) < 3 && abs($0.frame.minY - frame.minY) < 3 && abs($0.frame.width - frame.width) < 3 && abs($0.frame.height - frame.height) < 3 }?.number ?? 0
    }
    private var isFull: Bool { return board?.window?.styleMask.contains(.fullScreen) ?? false }
    /// Only while the board is the app in use: nothing here comes to the front while the person is somewhere else.
    private func arrange() {
        guard use == nil, let window = board?.window, window.isVisible, NSApp.isActive, !isFull else { return }
        let all = look(), its = Set(cards.values.map { $0.number })
        if let own = all.firstIndex(where: { $0.number == window.windowNumber }), all[..<own].contains(where: { its.contains($0.number) }) { window.orderFront(nil) }
    }

    // MARK: The board's own window

    private func watch() {
        guard !watching, let window = board?.window else { return }
        watching = true
        // An app stops drawing a window that is covered completely. Beneath one that lets the least bit through it goes on, and nobody can see that. (isOpaque alone does not do it.)
        window.alphaValue = 0.999
        func on(_ center: NotificationCenter, _ name: Notification.Name, _ object: AnyObject?, _ then: @escaping @MainActor () -> Void) { center.addObserver(forName: name, object: object, queue: .main) { _ in MainActor.assumeIsolated { then() } } }
        let own = NotificationCenter.default, all = NSWorkspace.shared.notificationCenter
        on(own, NSApplication.didBecomeActiveNotification, nil) { [weak self] in guard let self else { return }; self.tick(); self.again(); self.settle(); DispatchQueue.main.async { self.arrange() } }
        on(all, NSWorkspace.didActivateApplicationNotification, nil) { [weak self] in self?.tick(); self?.uncover() }
        on(own, NSWindow.willMoveNotification, window) { [weak self] in self?.carry(); self?.carriedOn() }
        on(own, NSWindow.willStartLiveResizeNotification, window) { [weak self] in self?.carry(); self?.carriedOn() }
        for name in [NSWindow.didMoveNotification, NSWindow.didResizeNotification, NSWindow.didChangeScreenNotification, NSWindow.didDeminiaturizeNotification] { on(own, name, window) { [weak self] in guard let self else { return }; if self.carried { self.carriedOn() } else { self.settle() } } }
        on(own, NSWindow.didEnterFullScreenNotification, window) { [weak self] in guard let self else { return }; self.finish(); for id in self.cards.keys where self.cards[id]?.held == true { self.say(id, "full"); self.stream(id) } }
        on(own, NSWindow.didExitFullScreenNotification, window) { [weak self] in
            guard let self else { return }
            if self.fills, let screen = window.screen { window.setFrame(screen.visibleFrame, display: true) }
            self.fills = false
            for id in self.cards.keys { self.cards[id]?.sent = nil }
            self.settle()
        }
        // Some windows change their size by themselves. And a picture that ended, or was not allowed yet, is asked for again.
        let slow = Timer(timeInterval: 1, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.check() } }
        RunLoop.main.add(slow, forMode: .common)
    }
    func check() {
        for (id, card) in cards where card.held && card.number != 0 && !card.waits && !carried {
            if use?.grip == nil, let real = card.real, let sent = card.sent, let now = frame(card.number), now.width >= 40, abs(now.width - real.width) >= 1 || abs(now.height - real.height) >= 1 { cards[id]?.real = now; if use?.id == id { use?.aimed = nil }; lies(id, now, told: sent.size) }
            stream(id)
        }
    }
    /// They come back from System Settings. Whether pictures are allowed now macOS tells for sure only to a helper that just started.
    private func again() {
        guard begging, allowed == "ask" else { return }
        begging = false
        restart()
        for id in Array(cards.keys) where cards[id]?.held == true { take(id) }
    }
    /// They went to an app by themselves, and its window waits at the corner of the screen: then it comes into view. Back at the board it waits there again.
    private func uncover() {
        guard use == nil, !carried, let on = board?.window?.screen, let first = NSScreen.screens.first else { return }
        let who = front(), screen = Neighbours.fromTop(on.visibleFrame, first: first.frame.height)
        for (id, card) in cards where card.held && card.pid == who && !card.waits {
            guard let real = card.real, let sent = card.sent, sent.minX > screen.maxX - 60, sent.minY > screen.maxY - 60 else { continue }
            let goal = CGRect(x: max(screen.minX, screen.midX - real.width / 2).rounded(), y: max(screen.minY, screen.midY - real.height / 2).rounded(), width: card.size.width, height: card.size.height)
            cards[id]?.sent = goal
            cards[id]?.waits = true
            send?(["do": "place", "id": id, "x": goal.minX, "y": goal.minY, "w": goal.width, "h": goal.height])
        }
    }
    private var fills = false
    private func leaveFullScreen() {
        guard isFull else { return }
        fills = true
        board?.window?.toggleFullScreen(nil)
    }
}
