// Apps of the Mac over their cards: which apps, which place, what lies in front of what, and what the page is told. Nothing here asks macOS for a
// permission, opens an app or moves a window: a test that runs in a terminal would do it with the terminal's own permission.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const app = path.join(import.meta.dirname, '..', 'app');
const skip = process.platform !== 'darwin' || spawnSync('xcrun', ['--find', 'swiftc']).status !== 0 ? 'only on a Mac that can build the app' : false;
const run = (name, files) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-windows-'));
  try {
    const paths = Object.entries(files).map(([file, text]) => { const at = path.join(dir, file); fs.writeFileSync(at, text); return at; });
    const made = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-o', path.join(dir, name), ...paths], { encoding: 'utf8' });
    assert.equal(made.status, 0, made.stderr);
    const ran = spawnSync(path.join(dir, name), { encoding: 'utf8', timeout: 60_000 });
    assert.equal(ran.status, 0, ran.stderr);
    return JSON.parse(ran.stdout.trim().split('\n').at(-1));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('the helper takes apps by name from the usual folders only, and never Manifest', { skip }, () => {
  const code = fs.readFileSync(path.join(app, 'Windows.swift'), 'utf8'), start = code.indexOf('guard CommandLine.arguments.count');
  assert.ok(start > 0);
  const got = run('names', { 'main.swift': `${code.slice(0, start)}
var ends: [Int32] = [0, 0]
socketpair(AF_UNIX, SOCK_STREAM, 0, &ends)
line = ends[0]
func said() -> [String: Any] { var b = [UInt8](repeating: 0, count: 4096); let n = read(ends[1], &b, b.count); return (try? JSONSerialization.jsonObject(with: Data(b[0..<max(0, n)])) as? [String: Any]) ?? [:] }
var out: [String: Any] = [:]
out["calculator"] = appNamed("Calculator")?.path ?? ""
out["finder"] = appNamed("Finder")?.path ?? ""; out["beside"] = appNamed("Dock") != nil || !isUsual(appNamed("Finder")) || isUsual(URL(fileURLWithPath: "/System/Library/CoreServices/Dock.app"))
out["bad"] = ["", ".", "..", "../Applications/Calculator", "/System/Applications/Calculator", ".hidden", "No Such App At All", "Calculator.app"].filter { appNamed($0) != nil }
out["usual"] = ["/Applications/A.app", "/Applications/Maker/A.app", "/System/Applications/Utilities/A.app", "/System/Cryptexes/App/System/Applications/Safari.app", "/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app", NSHomeDirectory() + "/Applications/A.app"].allSatisfy { isUsual(URL(fileURLWithPath: $0)) }
out["unusual"] = ["/tmp/A.app", "/Applications/a/b/A.app", "/Applications/../tmp/A.app", NSHomeDirectory() + "/Downloads/A.app"].filter { isUsual(URL(fileURLWithPath: $0)) }
out["ours"] = [isOurs("local.manifest.reader"), isOurs("local.manifest.windows"), isOurs("Local.Manifest.board"), isOurs("com.apple.calculator")]
hear(Data(#"{"do":"take","id":"a","name":"../x"}"#.utf8)); out["none"] = said()["state"]
// Each of these is refused before anything is asked or opened.
out["refused"] = [("http://a.example", nil), ("file:///etc/hosts", nil), ("--load-extension=/tmp", nil), ("https://a.example", "../x"), ("https://a.example", "Default --x"), ("https://a.example", "Profile 1\\n")].map { (one: (String, String?)) -> String in take("a", "Calculator", one.0, one.1); return said()["why"] as? String ?? "" }
later("a", CGRect(x: 1, y: 1, width: 9, height: 9), false); later("a", CGRect(x: 2, y: 1, width: 9, height: 9), true); later("b", CGRect(x: 3, y: 1, width: 9, height: 9), true)
out["later"] = [next["a"]!.moving ? 1 : 0, Int(next["a"]!.rect.minX), next["b"]!.moving ? 1 : 0]
out["along"] = along([[7, 22, -3], [8, 1], [9, 1e9, 0]]).map { [Double($0.number), Double($0.by.x), Double($0.by.y)] }
func at(_ x: Double) -> CGRect { return CGRect(x: x, y: 10, width: 500, height: 400) }
// By its number, also when it lies exactly on another one.
out["exact"] = [opened([(1, at(0)), (2, at(0))], before: [1], now: [1: at(0), 2: at(0)]), opened([(2, at(300))], before: [1], now: [1: at(0), 2: at(0)]), opened([(1, at(0))], before: [1], now: [1: at(0), 2: at(0)])].map { $0 ?? -1 }
func opened(_ all: [CGRect], before: Set<Int>, now: [Int: CGRect]) -> Int? { return opened(all.map { (nil, $0) }, before: before, now: now) }
// Window 1 was there, 2 is the small one, 3 came at the same moment.
out["new"] = [opened([at(0), at(50)], before: [1], now: [1: at(0), 2: at(50)]), opened([at(0)], before: [1], now: [1: at(0)]), opened([at(0), at(50), at(90)], before: [1], now: [1: at(0), 2: at(50), 3: at(90)]), opened([at(0)], before: [1], now: [1: at(0), 2: at(0)]), opened([at(50)], before: [1], now: [1: at(0), 2: at(700)]), opened([at(50)], before: [1], now: [1: at(0), 2: at(50), 3: at(700)]), opened([at(50)], before: [1], now: [1: at(0), 2: at(50), 3: CGRect(x: 0, y: 0, width: 1920, height: 38)])].map { $0 ?? -1 }
aim = Aim(id: "a", number: 0, picture: CGRect(x: 100, y: 100, width: 500, height: 300), scale: 0.5, at: CGPoint(x: 40, y: 60))
aim?.over = [CGRect(x: 600, y: 380, width: 50, height: 50)]; var carried: [[Double]] = []; drag = { _, _, to, _ in carried.append([Double(to.x), Double(to.y)]) }
func steered(_ kind: CGEventType, _ x: Double, _ y: Double) -> [Double] { let made = kind == .scrollWheel ? .mouseMoved : kind, e = CGEvent(mouseEventSource: nil, mouseType: made, mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!; steer(kind, e); return [Double(e.location.x), Double(e.location.y)] + (e.type == made ? [] : [Double(e.type.rawValue)]) }
out["steer"] = [steered(.mouseMoved, 200, 150), steered(.leftMouseDown, 200, 150), steered(.leftMouseDragged, 210, 150), steered(.leftMouseUp, 700, 150), steered(.mouseMoved, 700, 150), steered(.leftMouseDown, 700, 150), steered(.leftMouseDragged, 690, 150), steered(.scrollWheel, 200, 150), steered(.scrollWheel, 640, 420)]
out["carried"] = carried
let big = CGRect(x: 0, y: 0, width: 400, height: 400), strip = CGRect(x: 0, y: 0, width: 900, height: 24); out["again"] = [asksAgain(ready: 3, seen: [], asked: false), asksAgain(ready: 3, seen: [], asked: true), asksAgain(ready: 1, seen: [], asked: false), asksAgain(ready: 3, seen: [big], asked: false), asksAgain(ready: 3, seen: [strip], asked: false)]
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
` });
  assert.deepEqual(got.steer, [[200, 150], [240, 160], [210, 150, 5], [1240, 160], [700, 150], [700, 150], [690, 150], [240, 160], [1120, 700]], 'a click and the wheel go where the thing under the pointer is in the window, the pointer itself stays, and nothing outside the picture is touched'); assert.deepEqual(got.carried, [[220, 100]], 'a drag goes to the window by itself');
  assert.deepEqual(got.later, [0, 2, 1], 'a place that is waited for is answered, also when the card moves on at once');
  assert.deepEqual(got.new, [1, -1, -1, -1, -1, -1, 0], 'only a window that surely was opened for the card is taken, because it is closed again with it');
  assert.deepEqual(got.exact, [1, 0, -1]); assert.deepEqual(got.along, [[7, 22, -3]]);
  assert.equal(got.finder, '/System/Library/CoreServices/Finder.app'); assert.equal(got.beside, false, 'only the Finder is taken from there');
  assert.equal(got.calculator, '/System/Applications/Calculator.app'); assert.deepEqual(got.bad, []); assert.equal(got.usual, true); assert.deepEqual(got.unusual, []);
  assert.deepEqual(got.ours, [true, true, true, false]); assert.equal(got.none, 'failed');
  assert.deepEqual(got.again, [true, false, false, false, true], 'an app that came up without a window is asked for one a second time, never a third, and not while it starts or shows something');
  assert.deepEqual(got.refused, Array(6).fill('This address cannot be opened here'));
});

test('windows beneath the board, their pictures, and a card in use', { skip }, () => {
  const got = run('board', { 'Neighbours.swift': fs.readFileSync(path.join(app, 'Neighbours.swift'), 'utf8'), 'main.swift': String.raw`
import AppKit
import WebKit
func nums(_ r: CGRect) -> [Double] { return [r.minX, r.minY, r.width, r.height].map { Double($0) } }
func one(_ n: Int, _ pid: pid_t, _ x: Double = 0, _ w: Double = 100) -> Shown { return Shown(number: n, pid: pid, frame: CGRect(x: x, y: 0, width: w, height: w)) }
final class Task_: NSObject, WKURLSchemeTask { let request: URLRequest; var code = 0, got = Data(); init(_ url: String) { request = URLRequest(url: URL(string: url)!) }
    func didReceive(_ r: URLResponse) { code = (r as! HTTPURLResponse).statusCode }; func didReceive(_ d: Data) { got.append(d) }; func didFinish() { code += 1000 }; func didFailWithError(_ e: Error) { code = -1 } }
MainActor.assumeIsolated {
    _ = NSApplication.shared
    var out: [String: Any] = [:]
    out["flip"] = [nums(Neighbours.fromTop(CGRect(x: 10, y: 20, width: 300, height: 200), first: 900)), nums(Neighbours.fromTop(CGRect(x: -1500, y: 1000, width: 300, height: 200), first: 900))]
    // Every window has its upper left corner to itself, whatever their sizes are. One that does not fit waits at the corner of the screen.
    let room = CGRect(x: 0, y: 38, width: 1900, height: 1100), screen = CGRect(x: 0, y: 0, width: 1920, height: 1243), sizes = [CGSize(width: 900, height: 600), CGSize(width: 1500, height: 900), CGSize(width: 300, height: 300), CGSize(width: 900, height: 600)]
    let spots = sizes.enumerated().map { CGRect(origin: Neighbours.spot($0.offset, of: sizes.count, $0.element, board: room, screen: screen), size: $0.element) }
    out["free"] = spots.indices.allSatisfy { a in !spots.indices.contains { $0 != a && spots[$0].contains(CGPoint(x: spots[a].minX + 5, y: spots[a].minY + 5)) } } && spots.allSatisfy { room.contains($0) }
    out["large"] = nums(CGRect(origin: Neighbours.spot(0, of: 1, CGSize(width: 2000, height: 600), board: room, screen: screen), size: .zero))
    let used = CGRect(x: 0, y: 38, width: 1100, height: 900), beside = CGRect(origin: Neighbours.spot(0, of: 1, sizes[0], board: room, screen: screen, used: used), size: sizes[0]); out["beside"] = !used.contains(beside) && room.contains(beside)
    // 5 lies on a card, 6 was there before, 7 is what 5 asks, 8 is another app.
    out["question"] = [[one(7, 9), one(1, 1), one(5, 9)], [one(1, 1), one(7, 9), one(5, 9)], [one(1, 1), one(6, 9), one(8, 3), one(5, 9), one(7, 9)]].map { Neighbours.over($0, window: 5, pid: 9, known: [5, 6]).map { $0.number } }
    let p = CGPoint(x: 300, y: 200), pic = CGRect(x: 100, y: 100, width: 400, height: 300)
    out["origin"] = [Neighbours.origin(p, pic, scale: 1), Neighbours.origin(p, pic, scale: 0.5), Neighbours.origin(p, pic, scale: 2)].map { [Double($0.x), Double($0.y)] }
    let edge = CGRect(x: 240, y: 98, width: 1440, height: 932)
    out["within"] = [Neighbours.within(CGPoint(x: 492, y: -29), CGSize(width: 230, height: 408), edge), Neighbours.within(CGPoint(x: 1600, y: 900), CGSize(width: 230, height: 408), edge), Neighbours.within(CGPoint(x: 300, y: 200), CGSize(width: 230, height: 408), edge), Neighbours.within(CGPoint(x: 0, y: 0), CGSize(width: 1500, height: 408), edge), Neighbours.within(CGPoint(x: 1440, y: 600), CGSize(width: 230, height: 408), edge, with: CGRect(x: -10, y: 0, width: 300, height: 500))].map { [Double($0.x), Double($0.y)] }

    let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 800, height: 600), styleMask: [.titled], backing: .buffered, defer: true)
    let view = NSView(frame: NSRect(x: 0, y: 0, width: 800, height: 600)); window.contentView = view
    let first = Double(NSScreen.screens.first?.frame.height ?? 0), pictures = Pictures(page: "http://localhost:1")
    var told: [[String: Any]] = [], sent: [[String: Any]] = [], opened = 0
    let near = Neighbours(board: view, pictures: pictures, tell: { told.append($0) }, open: { _, _ in opened += 1; return { sent.append($0) } }, forget: { done in sent.append(["do": "forget"]); done() })
    func entry(_ id: String, _ w: Double = 300, show: Bool = true, wide: Int = 300, url: String? = nil, use: CGRect? = nil, holes: [CGRect] = []) -> Neighbours.Entry { return .init(id: id, name: "Notes", url: url, profile: url == nil ? nil : "Default", size: CGSize(width: w, height: 200), wide: wide, show: show, use: use, holes: holes) }
    func does() -> [String] { defer { sent = [] }; return sent.map { "\($0["do"]!) \($0["id"] ?? "")" } }
    func states() -> [String] { defer { told = [] }; return told.filter { $0["state"] != nil }.map { "\($0["id"] ?? "") \($0["state"]!)\($0["icon"] == nil ? "" : " icon")" } }
    var its = one(777, 5), all: [Shown] = []; near.look = { all.isEmpty ? [Shown(number: window.windowNumber, pid: 1, frame: .infinite), its] : all }; near.frame = { $0 == 777 ? its.frame : nil }
    near.lay([entry("a", show: false)]); out["hidden"] = [does(), states()]
    near.lay([entry("a")]); near.lay([entry("a", wide: 200)]); out["first"] = [does(), states()]
    near.hear(["id": "a", "state": "asks", "path": "/System/Applications/Calculator.app"]); near.hear(["id": "a", "state": "asks", "path": "/System/Applications/Calculator.app"]); out["asks"] = [does(), states()]
    near.act("allow", "a"); near.hear(["id": "a", "state": "asks"]); near.act("press", "zz"); near.hear(["allowed": true]); out["allowed"] = [does(), states()]
    // It lies beneath the board in the size of its card, and the board hears how large it really became.
    near.hear(["id": "a", "state": "there", "pid": 5, "x": 0, "y": 0, "w": 500, "h": 400]); let sentTo = sent.last ?? [:]; out["place"] = [sent.count, sentTo["w"] ?? 0, sentTo["h"] ?? 0, window.frame.contains(CGRect(x: sentTo["x"] as? CGFloat ?? 0, y: CGFloat(first) - (sentTo["y"] as? CGFloat ?? 0) - 200, width: 300, height: 200))]; sent = []
    @MainActor func lands(_ w: Double, _ h: Double) { its = Shown(number: 777, pid: 5, frame: CGRect(x: (sentTo["x"] as? CGFloat) ?? 0, y: (sentTo["y"] as? CGFloat) ?? 0, width: w, height: h)); near.hear(["id": "a", "state": "placed", "x": Double(its.frame.minX), "y": Double(its.frame.minY), "w": w, "h": h]) }
    told = []; lands(300, 200); let lies = told.first { $0["type"] as? String == "lies" } ?? [:]; out["lies"] = [lies["w"] ?? 0, lies["h"] ?? 0, (lies["for"] as? [String: Any])?["w"] ?? 0]; let news = told.filter { $0["state"] != nil }.map { $0["number"] ?? 0 }; out["landed"] = [does(), states()]
    // The page hears which window it is, and again when it is another one.
    lands(300, 200); let silent = told.filter { $0["type"] as? String == "window" }.count, first777 = its; its = Shown(number: 778, pid: 5, frame: its.frame); near.frame = { [777, 778].contains($0) ? its.frame : nil }
    near.hear(["id": "a", "state": "there", "pid": 5, "x": Double(its.frame.minX), "y": Double(its.frame.minY), "w": 300, "h": 200]); near.hear(["id": "a", "state": "placed", "x": Double(its.frame.minX), "y": Double(its.frame.minY), "w": 300, "h": 200]); let other = told.filter { $0["type"] as? String == "window" }.map { "\($0["state"]!) \($0["number"] ?? 0)" }
    its = first777; near.hear(["id": "a", "state": "there", "pid": 5, "x": Double(its.frame.minX), "y": Double(its.frame.minY), "w": 300, "h": 200]); lands(300, 200); out["numbers"] = [news, silent, other]; sent = []; told = []
    // Nearer or further away: the window stays as it is, only its picture is asked for sharper.
    for wide in [300, 200, 200, 640] { near.lay([entry("a", wide: wide)]) }; out["zoom"] = sent.map { "\($0["do"]!) \($0["w"] ?? 0)x\($0["h"] ?? 0)" }; sent = []
    near.lay([entry("a", 420, wide: 640)]); near.lay([entry("a", 430, wide: 640)]); out["resized"] = sent.map { "\($0["do"]!) \($0["w"] ?? 0)" }; sent = []; lands(420, 200); out["again"] = sent.filter { $0["do"] as? String == "place" }.map { "\($0["w"] ?? 0)" }; lands(430, 200); near.lay([entry("a", 300, wide: 300)]); lands(300, 200); _ = does(); told = []

    // The pictures: only with the key, one after the other, and only a newer one.
    let web = WKWebView(), base = pictures.from, early = Task_("\(base)/a?after=0"), wrong = Task_("manifest-live://board/x/a?after=0")
    pictures.webView(web, start: early); pictures.webView(web, start: wrong); let waits = early.code; near.hear(["id": "a", "picture": 3], Data([1, 2, 3])); near.hear(["id": "zz", "picture": 1], Data([9]))
    let second = Task_("\(base)/a?after=1"); pictures.webView(web, start: second); let still = second.code, asks = does(); near.hear(["id": "a", "picture": 1], Data([4])); let gone = Task_("\(base)/a?after=2"); pictures.webView(web, start: gone); pictures.webView(web, stop: gone); near.hear(["id": "a", "picture": 1], Data([5]))
    out["pictures"] = [waits, early.code, early.got.count, wrong.code, still, second.code, Int(second.got.first ?? 0), gone.code]; out["next"] = asks; _ = does()

    // In use: the board floats, and the pointer goes through it exactly where the picture is.
    var pointer = CGPoint(x: 10, y: 10), pressed = false, front: pid_t = 1; near.pointer = { pointer }; near.isPressed = { pressed }; near.front = { front }; var hand = 0.0; near.since = { _ in hand }
    let at = CGRect(x: 50, y: 60, width: 150, height: 100), hole = CGRect(x: 180, y: 60, width: 20, height: 100); func inUse(_ x: Double = 50) -> [Neighbours.Entry] { return [entry("a", use: at.offsetBy(dx: x - 50, dy: 0), holes: [hole])] }
    func state() -> [Any] { return [window.level == .floating, window.ignoresMouseEvents] }
    func aims() -> [[Double]] { defer { sent = [] }; return sent.filter { $0["do"] as? String == "aim" }.map { [Double($0["x"] as! CGFloat), Double($0["y"] as! CGFloat) - first, Double($0["scale"] as! CGFloat)] } }
    near.lay(inUse()); near.act("press", "a"); out["early"] = does(); usleep(40_000); near.tick(); out["begins"] = [does(), state()]; front = 5; near.tick(); out["outside"] = state(); near.clock?.invalidate()
    pointer = CGPoint(x: 200, y: first - 590); near.tick(); out["inside"] = [state(), aims()]
    @MainActor func aimed() { near.hear(["id": "a", "state": "aimed", "x": 100, "y": 0]); near.tick() }
    // The window of another card still lies over it: the press waits, or that one would get it.
    let over = Shown(number: 55, pid: 8, frame: CGRect(x: 0, y: 0, width: 3000, height: 3000)); all = [Shown(number: window.windowNumber, pid: 1, frame: .infinite), over, its]; near.act("press", "a"); aimed(); out["between"] = [state(), does().filter { $0.hasPrefix("click") }.count]; all = []
    near.tick(); usleep(110_000); near.tick(); out["open"] = state(); out["press"] = does().filter { $0.hasPrefix("click") }.count
    pointer.x = 190; near.tick(); let moving = aims().count; usleep(60_000); near.tick(); out["rests"] = [moving, aims()]
    near.lay(inUse(70)); near.tick(); out["along"] = aims().count; near.lay(inUse()); near.tick(); _ = does()
    pointer.x = 285; near.tick(); out["covered"] = [state(), does()]; pointer.x = 220; near.tick(); aimed(); told = []; sent = []
    // They take the window by its upper edge.
    pressed = true; near.tick(); its = Shown(number: 777, pid: 5, frame: its.frame.offsetBy(dx: 30, dy: 8)); near.tick(); pointer.x = 900; near.tick(); pressed = false; near.tick()
    out["grip"] = told.filter { $0["type"] as? String == "moved" }.map { [$0["dx"] ?? 0, $0["dy"] ?? 0, $0["w"] ?? 0, $0["done"] ?? 0] as [Any] }; pointer.x = 220; near.tick(); aimed(); sent = []; told = []
    // A question of the app: the board goes on floating, and the card gets a picture of it at its place. Only when none comes the real one is shown.
    let sheet = Shown(number: 31, pid: 5, frame: CGRect(x: its.frame.minX + 40, y: its.frame.minY + 150, width: 300, height: 90)); func covers() { all = [Shown(number: window.windowNumber, pid: 1, frame: .infinite), sheet, its] }
    func overs() -> [[Double]] { defer { told = [] }; return told.filter { $0["type"] as? String == "over" }.map { ($0["list"] as! [[String: Int]]).flatMap { [Double($0["n"]!), Double($0["x"]!), Double($0["y"]!), Double($0["w"]!), Double($0["h"]!)] } } }
    covers(); usleep(60_000); near.tick(); let hung = does(); near.hear(["id": "a", "hangs": 31, "kind": "question"]); near.hear(["id": "a.31", "picture": 2], Data([0x89, 1])); let its31 = Task_("\(base)/a.31?after=0"); pictures.webView(web, start: its31); near.tick(); out["asked"] = [state(), hung.filter { !$0.hasPrefix("aim") }, overs(), its31.got.count]
    let beyond = sent.last { $0["do"] as? String == "aim" } ?? [:]; out["over"] = [beyond["over"] ?? [], beyond["along"] ?? []]; usleep(600_000); near.tick(); out["pictured"] = [state(), near.use?.real ?? true]
    all = []; sent = []; usleep(60_000); near.tick(); out["answered"] = [state(), overs(), does().contains("live a.31")]
    let blind = Shown(number: 32, pid: 5, frame: sheet.frame); all = [Shown(number: window.windowNumber, pid: 1, frame: .infinite), blind, its]; usleep(60_000); near.tick(); near.hear(["id": "a", "hangs": 32, "kind": "sheet"]); usleep(600_000); near.tick(); near.tick(); out["hangs"] = [state(), told.filter { $0["type"] as? String == "front" }.map { $0["on"] ?? 0 }]
    all = []; told = []; usleep(60_000); near.tick(); near.tick(); aimed(); out["after"] = [state(), told.filter { $0["type"] as? String == "front" }.map { $0["on"] ?? 0 }]
    // A second window that opened somewhere else comes over the card's first.
    all = [Shown(number: window.windowNumber, pid: 1, frame: .infinite), Shown(number: 33, pid: 5, frame: CGRect(x: 1500, y: 900, width: 300, height: 200)), its]; usleep(60_000); near.tick(); told = []; near.hear(["id": "a", "hangs": 33, "kind": "window"]); out["second"] = overs(); all = []; usleep(60_000); near.tick(); near.tick(); aimed(); told = []; sent = []
    front = 8; usleep(600_000); near.tick(); out["elsewhere"] = [state(), told.filter { $0["type"] as? String == "left" }.count, near.use == nil]; told = []; near.lay(inUse()); out["late"] = near.use == nil; near.lay([entry("a")]); front = 5; near.lay(inUse()); out["anew"] = near.use != nil; near.lay([entry("a")]); out["done"] = [near.use == nil, state(), told.filter { $0["type"] as? String == "left" }.count]; told = []; sent = []

    // The board's AI works in it, and the app comes to the front by itself: the board floats, and gets the keys back. Not when they went there.
    @MainActor func working(_ on: Bool) { var one = entry("a"); one.works = on; near.lay([one]) }
    front = getpid(); near.check(); RunLoop.main.run(until: Date().addingTimeInterval(0.4)); sent = []; hand = 9; working(true); let floats = state(); front = 5; near.check(); let back = sent.last { $0["do"] as? String == "front" }?["pid"] as? Int == Int(getpid()); working(false); usleep(150_000); sent = []; hand = 0; near.check(); near.check(); out["works"] = [floats, back, state(), does()]
    // For a step that it hears only in front the board leaves it there, and does not lie over it. After that the front is the board's again.
    hand = 9; front = getpid(); near.check(); working(true); near.act("front", "a"); let low = state(); front = 5; usleep(150_000); sent = []; near.check(); let left = does(); near.act("behind", "a"); out["fore"] = [low, left, does(), state()]; working(false); front = getpid(); near.check(); sent = []
    front = 8; near.check(); working(true); let third = state(); hand = 9; front = 5; usleep(150_000); sent = []; near.check(); out["third"] = [third, state(), sent.last { $0["do"] as? String == "front" }?["pid"] ?? 0]; working(false); front = getpid(); near.check(); sent = []; told = []

    near.hear(["id": "a", "state": "dark", "number": 777, "person": true]); out["stopped"] = [states(), does()]; near.act("reload", "a"); out["reload"] = [does(), states()]
    near.hear(["id": "a", "state": "gone"]); out["gone"] = [states()]; sent = []; near.lay([entry("a", 310)]); out["quiet"] = [does()]
    near.lay([entry("b", url: "https://a.example/")]); out["address"] = [sent.last?["url"] ?? "", sent.last?["profile"] ?? ""]; out["other"] = [does()]
    near.hear(["id": "a", "state": "there"]); out["old"] = [does(), states()]; out["opened"] = opened
    near.hear(["id": "b", "pictures": "ask"]); near.hear(["id": "b", "pictures": "ask"]); near.hear(["id": "b", "pictures": "on"]); out["allowedPictures"] = told.filter { $0["type"] as? String == "pictures" }.map { "\($0["state"]!)" }; told = []
    // Allow again: they are switching it on just now, so nothing is taken away. And who allowed it in System Settings by themselves keeps it as well.
    let more = Neighbours(board: view, tell: { told.append($0) }, open: { _, _ in { sent.append($0) } }, forget: { done in sent.append(["do": "forget"]); done() }); _ = does()
    more.lay([entry("c")]); more.hear(["id": "c", "state": "asks"]); _ = does(); more.act("allow", "c"); more.hear(["id": "c", "state": "there", "pid": 0, "x": 0, "y": 0, "w": 500, "h": 400]); more.hear(["id": "c", "state": "asks"]); out["kept"] = does()
    more.act("allow", "c"); more.hear(["id": "c", "state": "asks"]); _ = does(); more.act("allow", "c"); more.hear(["id": "c", "state": "asks"]); out["twice"] = does()
    print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
}
` });
  assert.deepEqual(got.flip, [[10, 680, 300, 200], [-1500, -300, 300, 200]]); assert.equal(got.free, true, 'no window covers another completely, so all go on drawing'); assert.deepEqual(got.large, [1914, 1237, 0, 0]); assert.equal(got.beside, true);
  assert.deepEqual(got.question, [[7], [7], []]); assert.deepEqual(got.origin, [[100, 100], [-100, 0], [200, 150]]);
  assert.deepEqual(got.within, [[492, 98], [1450, 622], [300, 200], [0, 98], [1390, 530]], 'a card may reach over the edge of the board, its window not');
  assert.deepEqual(got.hidden, [[], []]); assert.deepEqual(got.first, [['take a'], ['a opening']]); assert.deepEqual(got.asks, [[], ['a asks icon']], 'the icon comes once');
  assert.deepEqual(got.allowed, [['end ', 'take a', 'forget ', 'end ', 'ask ', 'take a'], ['a opening', 'a asks', 'a opening']], 'a fresh helper looks first, then the switch of an older build goes');
  assert.deepEqual(got.place, [1, 300, 200, true]); assert.deepEqual(got.lies, [300, 200, 300]); assert.deepEqual(got.landed, [['live a'], ['a there']]);
  assert.deepEqual(got.numbers, [[777], 0, ['there 778']], 'the page knows the number of the window');
  assert.deepEqual(got.zoom, ['live 300x200', 'live 200x134', 'live 640x426'], 'the board going nearer never changes the window'); assert.deepEqual(got.resized, ['place 420.0']); assert.deepEqual(got.again, ['430.0'], 'the newest size counts');
  assert.deepEqual(got.pictures, [0, 1200, 3, 1404, 0, 1200, 4, 0]); assert.deepEqual(got.next, ['next a'], 'the next one is asked for once the last is drawn');
  assert.deepEqual(got.early, [], 'its app waits until the board floats'); assert.deepEqual(got.begins, [['raise a'], [true, false]]); assert.deepEqual(got.outside, [true, false]); assert.deepEqual(got.between, [[true, false], 0], 'a press never reaches another window'); assert.deepEqual(got.open, [true, true]); assert.deepEqual(got.hangs, [[false, false], [true]], 'without a picture of it the real question is shown, and none of the card'); assert.deepEqual(got.after, [[true, true], [false]]); assert.deepEqual(got.second, [[33, 22, 22, 300, 200]]); assert.deepEqual(got.inside, [[true, false], [[100, -690, 0.5]]]); assert.equal(got.press, 1, 'the press that began it reaches the window, once');
  assert.deepEqual(got.rests, [0, [[110, -690, 0.5]]]); assert.equal(got.along, 1); assert.deepEqual(got.covered, [[true, false], ['loose a']]);
  assert.deepEqual(got.grip, [[30, 8, 300, false], [30, 8, 300, false], [30, 8, 300, true]]); assert.deepEqual(got.asked, [[true, true], ['kind a', 'live a.31'], [[31, 40, 150, 300, 90]], 2], 'a question of the app has a picture of its own'); assert.deepEqual(got.over, [[[170, got.over[0][0][1], 150, 45]], [[31, 40, 150]]]); assert.deepEqual(got.pictured, [[true, true], false]); assert.deepEqual(got.answered, [[true, true], [[]], true]);
  assert.deepEqual(got.fore, [[false, false], [], ['front '], [true, false]], 'an app that is in front for a step stays there until it is done');
  assert.deepEqual(got.works, [[true, false], true, [false, false], []], 'an app that comes forward by itself goes back, one they went to stays'); assert.deepEqual(got.third, [[false, false], [false, false], 8], 'the board never floats over an app they are in');
  assert.deepEqual(got.elsewhere, [[false, false], 1, true]); assert.equal(got.late, true, 'a page that has not heard it yet does not begin again'); assert.equal(got.anew, true); assert.deepEqual(got.done, [true, [true, false], 0], 'the board floats until it really has the front again');
  assert.deepEqual(got.stopped, [['a stopped'], []]); assert.deepEqual(got.reload, [['take a'], ['a opening']]); assert.deepEqual(got.gone, [['a gone']]); assert.deepEqual(got.quiet, [[]], 'a closed window is not opened again by itself');
  assert.deepEqual(got.address, ['https://a.example/', 'Default']); assert.deepEqual(got.other, [['back a', 'take b']]); assert.deepEqual(got.old, [[], ['b opening']]); assert.equal(got.opened, 3); assert.deepEqual(got.allowedPictures, ['ask', 'on']);
  assert.deepEqual(got.kept, ['end ', 'take c', 'place c'], 'what is allowed already is not taken away'); assert.deepEqual(got.twice, ['end ', 'take c', 'ask ']);
});
