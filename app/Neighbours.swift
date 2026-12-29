// Apps of this Mac on the board. macOS lets nobody put another app's window inside its own. So the real window lies hidden beneath the board and always has the
// size of its card at 100 %, and the card shows a live picture of it: that is a part of the page, and moves and zooms with it. While a card is in use the board
// floats over everything and lets the pointer through wherever the picture is, and the app beneath has the keys. What such an app opens over its window has
// pictures of its own on the card. One rule holds for all of it: the real window and its picture are never seen together. What the page says comes from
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
        guard let url = task.request.url, let head = HTTPURLResponse(url: url, statusCode: data == nil ? 404 : 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": data?.first == 0x89 ? "image/png" : "image/jpeg", "Content-Length": "\(data?.count ?? 0)", "Cache-Control": "no-store", "Access-Control-Allow-Origin": page, "Access-Control-Expose-Headers": "x-picture", "x-picture": "\(number)"]) else { return }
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
struct Shown: Equatable { let number: Int; let pid: pid_t; let frame: CGRect; var layer = 0 }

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
        var works = false // the board's own AI works in it
        var fore = Date.distantPast // until when it may be in front, for a step that it hears only there
        var opened = Date.distantPast // when it was asked for
        var known: Set<Int> = [] // the other windows its app has, which are nothing of this card
        var hung: [Hung] = [] // bottom to top
        var over: [[Int]] = [] // the same, as the page knows it
        var out = false // they went to that app by themselves, so its window stays where they see it
        var front = false // the page knows that the real one is what is seen
    }
    /// What the app opened over the window of a card: suggestions, a menu, a question, or a second window. It is seen as a picture of its own.
    struct Hung {
        let number: Int
        var size: CGSize
        var by: CGPoint // how far it lies from the corner of the card's window
        let since = Date()
        var kind = "" // as the helper calls it, once that has looked
        var off: Date? // since when it lies somewhere else than it was put
        var seen = false // a picture of it came
        var live = ""
        var stands: Bool { return kind == "window" || kind == "question" } // it does not go along with the card's window by itself
    }
    /// A card in use: its window has the keys, and the pointer goes to it wherever it is over the picture.
    struct Use {
        let id: String
        let pid: pid_t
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
        var hung = Date.distantPast // when what hangs on its window was looked for
        var over: [CGRect] = [] // where the pictures of that lie, as the helper knows them
        var real = false // no picture of a question came, so the window itself is in front of the board
        var strayed = false // its window left the place where it waits
        var raised = false // its app was told to come to the front
        var opened = Date.distantFuture
        var came = Date.distantFuture
        var open = false // presses really go through: its window lies right, and no other one over it there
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
    private let own = getpid()
    private var person: pid_t = 0 // the app they are in: only their own hand changes that, not an app that comes to the front by itself
    private var landing = false // a card is no longer in use, and the board does not have the front yet
    private var landings = 0
    private var handed = Date.distantPast, hands = 0 // when an app was last sent back from the front, and how often in a row
    private var pulse: Timer?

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
    struct Entry { let id: String; let name: String; let url: String?; let profile: String?; let size: CGSize; var wide = 0; let show: Bool; var use: CGRect? = nil; var holes: [CGRect] = []; var works = false }
    func lay(_ list: [Entry]) {
        for id in Array(cards.keys) where !list.contains(where: { $0.id == id && $0.name == cards[id]?.name }) {
            if use?.id == id { finish(left: false, home: true) }
            unhang(id)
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
            card.works = one.works
            cards[one.id] = card
            if first { away = false; take(one.id) }
            stream(one.id)
        }
        settle()
        level()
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
        case "front": cards[id]?.fore = Date().addingTimeInterval(10); level() // the page says so before each such step, and `behind` when they are done
        case "behind": cards[id]?.fore = .distantPast; level(); if card.fore > Date() { fronted() }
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
        if person == 0 { person = front() }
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
        cards[id]?.out = false
        cards[id]?.opened = Date()
        unhang(id)
        say(id, "opening")
        connect()
        level()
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
        guard let id = news["id"] as? String else { return }
        if cards[id] == nil { hung(id, news, picture); return }
        guard let card = cards[id] else { return }
        if let number = (news["hangs"] as? NSNumber)?.intValue, let kind = news["kind"] as? String { hangs(id, number, kind); return }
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
            knows(id)
            if let icon { say(id, card.state, icon: icon) }
            if isFull { say(id, "full") }
            if !away { fronted() }
            settle()
        case "placed":
            guard card.held, card.waits else { return }
            cards[id]?.waits = false
            cards[id]?.real = now
            if card.number == 0 { let number = find(id, now); cards[id]?.number = number; knows(id) }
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
            level()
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
            unhang(id)
            pictures?.forget(id)
            say(id, state, news["why"] as? String, icon: icon)
            level()
            if state == "asks", pressed { ask() }
        }
    }
    /// The page gives the card the proportions of its window. `told`: the size it was meant to have, so an answer to an older one is known as such.
    private func lies(_ id: String, _ now: CGRect, told: CGSize) { tell(["type": "lies", "id": id, "w": now.width, "h": now.height, "for": ["w": told.width, "h": told.height]]) }
    /// Asks for the picture of a window as sharp as it is seen, or ends it.
    private func stream(_ id: String) {
        guard let card = cards[id], card.held, let real = card.real, real.width >= 1, -card.dark.timeIntervalSinceNow > 1 else { return }
        let on = card.show && card.state == "there" && card.number != 0 && card.wide >= 2, wide = on ? min(card.wide, Int(real.width * 3)) / 2 * 2 : 0, high = on ? Int((CGFloat(wide) * real.height / real.width / 2).rounded()) * 2 : 0
        for (at, one) in card.hung.enumerated() {
            let part = CGFloat(wide) / real.width, w = on ? max(1, Int((one.size.width * part / 2).rounded())) * 2 : 0, h = on ? max(1, Int((one.size.height * part / 2).rounded())) * 2 : 0, want = "\(w) \(h)"
            guard want != one.live, on || !one.live.isEmpty else { continue }
            cards[id]?.hung[at].live = want
            send?(["do": "live", "id": "\(id).\(one.number)", "number": one.number, "w": w, "h": h])
        }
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
            guard let card = cards[id], !card.waits, !card.out else { continue }
            let now = card.real ?? CGRect(origin: .zero, size: card.size), known = card.sent?.size == card.size
            if use?.id == id, known { continue }
            let to = use?.id == id ? now.origin : Neighbours.spot(at, of: ids.count, known ? now.size : card.size, board: frame, screen: screen, used: use.flatMap { cards[$0.id]?.real })
            let goal = CGRect(origin: to, size: card.size)
            guard goal != card.sent else { continue }
            cards[id]?.sent = goal
            cards[id]?.waits = true
            send?(["do": "place", "id": id, "x": goal.minX, "y": goal.minY, "w": goal.width, "h": goal.height, "along": company(id)])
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
            send?(["do": "place", "id": id, "x": to.x, "y": to.y, "w": max(1, size.width), "h": max(1, size.height), "moving": true, "along": company(id)])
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
        guard let card = cards[id], card.held, card.number != 0, card.state == "there", !isFull, !carried, board?.window != nil else { refused = id; tell(["type": "left", "id": id]); return }
        knows(id)
        cards[id]?.out = false
        landing = false
        person = own
        use = Use(id: id, pid: card.pid, picture: picture, holes: holes)
        level()
        fronts()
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
        board?.window?.ignoresMouseEvents = false
        // The board goes on floating for a moment: macOS brings it to the front some time after it says so, and until then the window beneath it lies over everything else.
        let who = front(), back = home || NSApp.isActive || who == own
        if back {
            person = own
            landing = true
            if home, !NSApp.isActive { NSApp.activate(ignoringOtherApps: true); board?.window?.makeKeyAndOrderFront(nil) }
            landings += 1
            let turn = landings
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in guard let self, self.landing, turn == self.landings else { return }; self.landing = false; if self.front() != own { self.fronted() }; self.level(); self.fronts() }
        } else { person = who }
        level()
        if !back { sink(who) }
        if one.strayed || one.moved { cards[one.id]?.sent?.origin = CGPoint(x: -99_999, y: 0) } // it followed the pointer, and goes back to where it waits
        fronts()
        if left { refused = one.id; tell(["type": "left", "id": one.id]) }
        settle()
    }
    /// Where the window has to be so that the same thing in it lies under the pointer as in its picture. In the same size that is one place for the whole card.
    nonisolated static func origin(_ pointer: CGPoint, _ picture: CGRect, scale: CGFloat) -> CGPoint {
        if abs(scale - 1) < 0.002 { return CGPoint(x: picture.minX.rounded(), y: picture.minY.rounded()) }
        return CGPoint(x: (pointer.x - (pointer.x - picture.minX) / scale).rounded(), y: (pointer.y - (pointer.y - picture.minY) / scale).rounded())
    }
    /// A card can reach over the edge of the board, its window may not: there it would be seen. The helper works out the difference.
    /// `with` is everything that hangs on it and the window itself, from its corner: that has to stay inside as well, as long as there is room for it.
    nonisolated static func within(_ at: CGPoint, _ size: CGSize, _ board: CGRect, with all: CGRect? = nil) -> CGPoint {
        if let all {
            let whole = CGRect(x: all.width > board.width ? 0 : all.minX, y: all.height > board.height ? 0 : all.minY, width: all.width > board.width ? size.width : all.width, height: all.height > board.height ? size.height : all.height)
            let to = within(CGPoint(x: at.x + whole.minX, y: at.y + whole.minY), whole.size, board)
            return CGPoint(x: to.x - whole.minX, y: to.y - whole.minY)
        }
        return CGPoint(x: size.width > board.width ? at.x : min(max(at.x, board.minX), board.maxX - size.width).rounded(), y: size.height > board.height ? at.y : min(max(at.y, board.minY), board.maxY - size.height).rounded())
    }
    /// What of this app lies over the window of a card and is not known, bottom to top.
    nonisolated static func over(_ all: [Shown], window: Int, pid: pid_t, known: Set<Int>) -> [Shown] {
        guard let its = all.firstIndex(where: { $0.number == window }) else { return [] }
        return all[..<its].reversed().filter { $0.pid == pid && $0.layer == 0 && !known.contains($0.number) && $0.frame.width >= 8 && $0.frame.height >= 8 }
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
            send?(["do": "raise", "id": id, "along": company(id)])
            if let app = NSRunningApplication(processIdentifier: card.pid), card.pid > 0 { NSApp.yieldActivation(to: app); app.activate(from: .current) }
        }
        if who == one.pid { hands = 0 } else if one.front, mine(who), !byHand(working: true), hands < 8 {
            // The board's AI works in another app meanwhile, and that one came to the front by itself. The keys belong to the one in use.
            if now.timeIntervalSince(handed) > 0.12 { handed = now; hands += 1; send?(["do": "raise", "id": id, "front": true]) }
            return
        }
        if who == one.pid { if !one.front { one.came = now }; one.front = true } else if one.front, age > 0.8 { finish(); return } else {
            // The second press of a double one can come to the board, which takes the front again.
            if one.front { one.lost = now }
            one.front = false
            if one.asked ? age > 2 : age > 0.4 || now.timeIntervalSince(one.lost) > 0.03 { if one.asked { finish(); return }; one.asked = true; send?(["do": "raise", "id": id, "front": true]) }
        }
        let at = pointer(), down = isPressed()
        if now.timeIntervalSince(one.hung) > 0.055 {
            one.hung = now
            use = one
            hang([id], look(), down: down)
            guard let same = use, same.id == id else { return }
            one = same
        }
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
        let scale = picture.width / real.width, hung = cards[id]?.hung ?? []
        let over = hung.map { CGRect(x: picture.minX + $0.by.x * scale, y: picture.minY + $0.by.y * scale, width: $0.size.width * scale, height: $0.size.height * scale) }
        let inside = one.front && !one.real && (picture.contains(at) || over.contains { $0.contains(at) }) && room.contains(at) && !one.holes.contains { onScreen($0)?.contains(at) ?? false }
        if inside != one.through {
            one.through = inside
            if !inside { one.aimed = nil; one.at = nil; one.ready = false; send?(["do": "loose", "id": id]) }
        }
        if at != one.pointer { one.pointer = at; one.since = now }
        if inside {
            let goal = Neighbours.within(Neighbours.origin(at, picture, scale: scale), real.size, Neighbours.fromTop(window.frame, first: NSScreen.screens.first?.frame.height ?? 0), with: whole(id)), rests = now.timeIntervalSince(one.since) > 0.04
            // While the pointer moves the window stays, and the helper works out the rest. Once it rests the window comes under it, so a menu opens right there.
            if picture != one.aimed || over != one.over || (rests && goal != one.at) {
                let to = rests || one.at == nil || abs(scale - 1) < 0.002 ? goal : one.at!
                one.aimed = picture
                one.at = to
                one.over = over
                one.strayed = true
                send?(["do": "aim", "id": id, "number": card.number, "x": to.x, "y": to.y, "left": picture.minX, "top": picture.minY, "w": picture.width, "h": picture.height, "scale": scale, "over": over.map { [$0.minX, $0.minY, $0.width, $0.height] }, "along": company(id)])
            }
            // The press goes on a moment later: until macOS really lets it through, the board would get it itself and come to the front.
            // And the board can come to the front once more by the press that began this; its app would lose this one then.
            // The window of the card before can still lie over it for a moment, and a press would go to that one.
            if one.ready, !one.open || now.timeIntervalSince(one.looked) > 0.25 { one.open = !Neighbours.isCovered(look(), board: window.windowNumber, window: card.number, pid: one.pid, at) }
            if one.open, now.timeIntervalSince(one.opened) > 0.06, now.timeIntervalSince(one.came) > 0.1, let press = one.press { one.press = nil; if age < 1.5, abs(press.x - at.x) < 6, abs(press.y - at.y) < 6 { send?(["do": "click", "id": id]) } }
        }
        if !inside || !one.ready { one.open = false }
        if window.ignoresMouseEvents != one.open { window.ignoresMouseEvents = one.open; one.opened = now }
        if now.timeIntervalSince(one.looked) > 0.25 { one.looked = now }
        use = one
    }
    private func moved(_ id: String, _ from: CGRect, _ to: CGRect, _ done: Bool) { tell(["type": "moved", "id": id, "dx": to.minX - from.minX, "dy": to.minY - from.minY, "w": to.width, "h": to.height, "done": done]) }

    // MARK: What hangs on a window

    /// The other windows its app has now are the person's, except what already lies over this one: a question it asks has to be seen.
    private func knows(_ id: String) {
        guard let card = cards[id], card.number != 0 else { return }
        let all = look(), its = all.firstIndex { $0.number == card.number } ?? 0
        cards[id]?.known = Set(all.enumerated().filter { one in one.element.pid == card.pid && !card.hung.contains { $0.number == one.element.number } && !(one.offset < its && all[its].frame.contains(one.element.frame)) }.map { $0.element.number })
    }
    /// Looks for it on each of these cards, tells the page where it lies, and asks for its pictures.
    private func hang(_ ids: [String], _ all: [Shown], down: Bool = false) {
        for id in ids {
            guard let card = cards[id], card.held, card.number != 0, card.state == "there", let its = all.first(where: { $0.number == card.number })?.frame else { continue }
            let active = use?.id == id || card.works, others = cards.filter { $0.key != id && $0.value.pid == card.pid }
            var now: [Hung] = []
            for one in Neighbours.over(all, window: card.number, pid: card.pid, known: card.known) where !others.contains(where: { $0.value.number == one.number || $0.value.hung.contains { $0.number == one.number } }) {
                let by = CGPoint(x: one.frame.minX - its.minX, y: one.frame.minY - its.minY)
                guard var old = card.hung.first(where: { $0.number == one.number }) else {
                    // While nobody works in this card, a window that only reaches over it is one they opened for themselves. And of two cards of one app the other may be meant.
                    if !active { if others.contains(where: { $0.value.works || $0.key == use?.id }) { continue }; if !its.insetBy(dx: -1, dy: -1).contains(one.frame) { cards[id]?.known.insert(one.number); continue } }
                    now.append(Hung(number: one.number, size: one.frame.size, by: by))
                    send?(["do": "kind", "id": id, "number": one.number])
                    continue
                }
                old.size = one.frame.size
                if !old.stands || down { old.by = by; old.off = nil } else if abs(by.x - old.by.x) < 1.5, abs(by.y - old.by.y) < 1.5 { old.off = nil } else if let off = old.off { if -off.timeIntervalSinceNow > 0.3 { old.by = by; old.off = nil } } else { old.off = Date() } // on its way, or the app put it there
                now.append(old)
            }
            for old in card.hung where !now.contains(where: { $0.number == old.number }) { ends(id, old) }
            let changed = now.map { $0.number } != card.hung.map { $0.number } || zip(now, card.hung).contains { $0.size != $1.size }
            cards[id]?.hung = now
            tells(id)
            stream(id)
            if changed { keep(id, its) }
            if var one = use, one.id == id {
                // Something they have to answer, and no picture of it comes: then they get the real thing, and the card shows none of its own meanwhile.
                let real = now.contains { ["window", "question", "sheet"].contains($0.kind) && !$0.seen && -$0.since.timeIntervalSinceNow > 0.5 }
                if real != one.real { one.real = real; use = one; level(); if real { board?.window?.order(.below, relativeTo: card.number) }; fronts() }
            }
        }
    }
    private func ends(_ id: String, _ one: Hung) {
        if !one.live.isEmpty { send?(["do": "live", "id": "\(id).\(one.number)", "number": one.number, "w": 0, "h": 0]) }
        pictures?.forget("\(id).\(one.number)")
    }
    private func unhang(_ id: String) {
        for one in cards[id]?.hung ?? [] { ends(id, one) }
        cards[id]?.hung = []
        tells(id)
    }
    private func tells(_ id: String) {
        guard let card = cards[id] else { return }
        // Before it is known what it is, it may still be put somewhere else.
        let list = card.hung.filter { !$0.kind.isEmpty || -$0.since.timeIntervalSinceNow > 0.3 }.map { [$0.number, Int($0.by.x.rounded()), Int($0.by.y.rounded()), Int($0.size.width.rounded()), Int($0.size.height.rounded())] }
        guard list != card.over else { return }
        cards[id]?.over = list
        tell(["type": "over", "id": id, "list": list.map { ["n": $0[0], "x": $0[1], "y": $0[2], "w": $0[3], "h": $0[4]] }])
    }
    /// The helper has looked what it is. A second window or a question that opened somewhere else comes over the card's window first.
    private func hangs(_ id: String, _ number: Int, _ kind: String) {
        guard let card = cards[id], let at = card.hung.firstIndex(where: { $0.number == number }), let its = frame(card.number) else { return }
        if kind == "window", use?.id != id, !card.works { ends(id, card.hung[at]); cards[id]?.hung.remove(at: at); cards[id]?.known.insert(number); tells(id); return }
        var one = card.hung[at]
        one.kind = kind
        let middle = CGPoint(x: one.by.x + one.size.width / 2, y: one.by.y + one.size.height / 2), far = one.stands && !CGRect(origin: .zero, size: its.size).contains(middle)
        if far { one.by = kind == "window" ? CGPoint(x: 22, y: 22) : CGPoint(x: ((its.width - one.size.width) / 2).rounded(), y: ((its.height - one.size.height) / 3).rounded()) }
        cards[id]?.hung[at] = one
        tells(id)
        keep(id, its, far)
    }
    /// A picture of what hangs on a card, or the end of it: "<card>.<number>".
    private func hung(_ name: String, _ news: [String: Any], _ picture: Data?) {
        guard let dot = name.lastIndex(of: "."), let number = Int(name[name.index(after: dot)...]) else { return }
        let id = String(name[..<dot])
        guard let at = cards[id]?.hung.firstIndex(where: { $0.number == number }) else { return }
        if let picture { cards[id]?.hung[at].seen = true; pictures?.add(name, picture) } else if news["state"] as? String == "dark" { cards[id]?.hung[at].live = "" }
    }
    /// What has to be told to go along with the window of a card.
    private func company(_ id: String) -> [[Double]] { return (cards[id]?.hung ?? []).filter { $0.stands }.map { [Double($0.number), Double($0.by.x), Double($0.by.y)] } }
    /// The window with all that hangs on it, from its own corner.
    private func whole(_ id: String) -> CGRect? {
        guard let card = cards[id], let real = card.real, !card.hung.isEmpty else { return nil }
        return card.hung.reduce(CGRect(origin: .zero, size: real.size)) { $0.union(CGRect(origin: $1.by, size: $1.size)) }
    }
    /// Beside the board it would be seen, so the window moves until all of it lies beneath. Over a card in use the pointer decides where it lies.
    private func keep(_ id: String, _ its: CGRect, _ far: Bool = false) {
        guard let card = cards[id], !card.waits, !card.out, !carried, let window = board?.window else { return }
        if let one = use, one.id == id, one.through { use?.aimed = nil; return } // with the next look
        let to = Neighbours.within(its.origin, its.size, Neighbours.fromTop(window.frame, first: NSScreen.screens.first?.frame.height ?? 0), with: whole(id))
        guard far || abs(to.x - its.minX) >= 1 || abs(to.y - its.minY) >= 1 else { return }
        cards[id]?.real?.origin = to
        send?(["do": "place", "id": id, "x": to.x, "y": to.y, "w": its.width, "h": its.height, "moving": true, "along": company(id)])
    }

    // MARK: Who has the front

    var since: ([CGEventType]) -> Double = { $0.map { CGEventSource.secondsSinceLastEventType(.hidSystemState, eventType: $0) }.min() ?? 1e9 } // seconds since a hand did one of these
    /// An app the board works in, or that opens for a card now, comes to the front by itself with many a step.
    private func mine(_ pid: pid_t) -> Bool { return pid != own && cards.values.contains { $0.pid == pid && ($0.works || opens($0)) || $0.pid == 0 && opens($0) && NSRunningApplication(processIdentifier: pid)?.bundleURL?.deletingPathExtension().lastPathComponent == $0.name } }
    private func opens(_ card: Card) -> Bool { return card.state == "opening" && -card.opened.timeIntervalSinceNow < 45 }
    /// A step that an app hears only in front is done there. Then the board neither takes the front back nor lies over it.
    private func fore(_ pid: pid_t? = nil) -> Bool { return cards.values.contains { $0.fore.timeIntervalSinceNow > 0 && (pid == nil || $0.pid == pid) } }
    /// Whether they went there themselves. A press on the board leads nowhere else, so while an app works only one beside it counts, or a Command key they let go.
    private func byHand(working: Bool) -> Bool {
        if !working { return since([.leftMouseDown, .rightMouseDown, .otherMouseDown, .keyDown, .flagsChanged]) < 1 }
        if since([.flagsChanged]) < 0.15 { return true }
        let onBoard = person == own && (board?.window).map { Neighbours.fromTop($0.frame, first: NSScreen.screens.first?.frame.height ?? 0).contains(pointer()) } ?? false
        return !onBoard && since([.leftMouseDown, .rightMouseDown]) < 0.4
    }
    /// Another app has the front now. If it took that by itself, whoever had it gets it back: the board, or the app they are in.
    private func fronted() {
        let who = front()
        guard who > 0, send != nil else { return }
        if who == own {
            person = own
            for id in cards.keys { cards[id]?.out = false }
            level()
            fronts()
            return
        }
        if use != nil || who == person || fore(who) { return }
        if landing { if !cards.values.contains(where: { $0.pid == who }) { landing = false } else { return } } // the one that was in use still has it

        if -handed.timeIntervalSinceNow > 3 { hands = 0 }
        let works = mine(who)
        if person > 0, hands < 8, works || cards.values.contains(where: { $0.held && $0.pid == who }), !byHand(working: works) {
            if -handed.timeIntervalSinceNow > 0.12 {
                handed = Date()
                hands += 1
                if person == own { NSApp.activate(ignoringOtherApps: true) }
                send?(["do": "front", "pid": Int(person)]) // macOS does not always let the board come forward from behind
            }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.15) { [weak self] in guard let self else { return }; self.lift(); self.fronted() }
            return
        }
        person = who
        level()
        sink(who)
        uncover()
        for wait in [0.15, 0.6] { DispatchQueue.main.asyncAfter(deadline: .now() + wait) { [weak self] in guard let self, self.person == who, self.use == nil else { return }; if wait < 0.5 { self.sink(who) }; self.fronts() } }
    }
    /// The board floats over the apps on its cards whenever one of them could come to the front, and only while the person is at the board.
    private func level() {
        guard let window = board?.window else { return }
        let busy = cards.values.contains { $0.works || opens($0) }, other = NSApp.isActive ? NSApp.keyWindow.map { $0 !== window && $0.sheetParent !== window && $0.level == .normal } ?? false : false
        let up = !isFull && (use.map { !$0.real } ?? (landing || (busy && person == own && !other && !fore())))
        if (window.level == .floating) != up { window.level = up ? .floating : .normal; if !up, use == nil, NSApp.isActive, !other { window.orderFront(nil) } }
        if busy, pulse == nil {
            let timer = Timer(timeInterval: 0.06, repeats: true) { [weak self] _ in MainActor.assumeIsolated { self?.beat() } }
            RunLoop.main.add(timer, forMode: .common)
            pulse = timer
        } else if !busy { pulse?.invalidate(); pulse = nil }
    }
    private func beat() {
        fronted()
        level()
        let ids = cards.filter { $0.value.works && $0.key != use?.id }.keys.sorted()
        if !ids.isEmpty { hang(ids, look()) }
    }
    /// All that belongs to the cards: their windows, and what hangs on those.
    private var theirs: Set<Int> { return Set(cards.values.flatMap { [$0.number] + $0.hung.map { $0.number } }).subtracting([0]) }
    /// In its usual level the board would lie over the app they went on to. It comes right beneath that one, and still over the windows of its cards.
    private func sink(_ who: pid_t) {
        guard let window = board?.window, window.level == .normal, who != own else { return }
        let all = look().filter { $0.layer == 0 && $0.number != window.windowNumber }
        if let last = all.prefix(while: { $0.pid == who }).last { window.order(.below, relativeTo: last.number) } else if let top = all.first(where: { theirs.contains($0.number) && $0.pid != who }) { window.order(.above, relativeTo: top.number) }
    }
    /// An app that was sent back from the front still lies over the board, beneath the one they are in.
    private func lift() {
        guard use == nil, person != own, let window = board?.window, window.level == .normal else { return }
        let all = look(), its = theirs
        if let own = all.firstIndex(where: { $0.number == window.windowNumber }), let top = all[..<own].first(where: { its.contains($0.number) && $0.pid != person }) { window.order(.above, relativeTo: top.number) }
    }
    /// Where the real window is what they see, its card shows no picture of it.
    private func fronts() {
        guard let window = board?.window else { return }
        let all = look(), own = all.firstIndex { $0.number == window.windowNumber } ?? 0
        for (id, card) in cards {
            let on = use.map { $0.id == id && $0.real } ?? (!landing && person != self.own && window.level == .normal && card.held && card.number != 0 && all[..<own].contains { $0.number == card.number })
            if on != card.front { cards[id]?.front = on; tell(["type": "front", "id": id, "on": on]) }
        }
    }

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
            if let clear = one[kCGWindowAlpha as String] as? Double, clear < 0.01 { return nil }
            return Shown(number: number, pid: pid_t(pid), frame: frame, layer: layer)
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
        let all = look(), its = theirs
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
        on(own, NSApplication.didBecomeActiveNotification, nil) { [weak self] in guard let self else { return }; self.tick(); self.fronted(); self.again(); self.settle(); DispatchQueue.main.async { self.arrange() } }
        on(all, NSWorkspace.didActivateApplicationNotification, nil) { [weak self] in self?.tick(); self?.fronted() }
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
        fronted()
        if use == nil { hang(cards.filter { !$0.value.works }.keys.sorted(), look()); fronts() }
        level()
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
            cards[id]?.out = true
            guard let real = card.real, let sent = card.sent, sent.minX > screen.maxX - 60, sent.minY > screen.maxY - 60 else { continue }
            let goal = CGRect(x: max(screen.minX, screen.midX - real.width / 2).rounded(), y: max(screen.minY, screen.midY - real.height / 2).rounded(), width: card.size.width, height: card.size.height)
            cards[id]?.sent = goal
            cards[id]?.waits = true
            send?(["do": "place", "id": id, "x": goal.minX, "y": goal.minY, "w": goal.width, "h": goal.height, "along": company(id)])
        }
    }
    private var fills = false
    private func leaveFullScreen() {
        guard isFull else { return }
        fills = true
        board?.window?.toggleFullScreen(nil)
    }
}
