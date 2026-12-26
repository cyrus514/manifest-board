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
out["bad"] = ["", ".", "..", "../Applications/Calculator", "/System/Applications/Calculator", ".hidden", "No Such App At All", "Calculator.app"].filter { appNamed($0) != nil }
out["usual"] = ["/Applications/A.app", "/Applications/Maker/A.app", "/System/Applications/Utilities/A.app", NSHomeDirectory() + "/Applications/A.app"].allSatisfy { isUsual(URL(fileURLWithPath: $0)) }
out["unusual"] = ["/tmp/A.app", "/Applications/a/b/A.app", "/Applications/../tmp/A.app", NSHomeDirectory() + "/Downloads/A.app"].filter { isUsual(URL(fileURLWithPath: $0)) }
out["ours"] = [isOurs("local.manifest.reader"), isOurs("local.manifest.windows"), isOurs("Local.Manifest.board"), isOurs("com.apple.calculator")]
hear(Data(#"{"do":"take","id":"a","name":"../x"}"#.utf8)); out["none"] = said()["state"]
// Each of these is refused before anything is asked or opened.
out["refused"] = [("http://a.example", nil), ("file:///etc/hosts", nil), ("--load-extension=/tmp", nil), ("https://a.example", "../x"), ("https://a.example", "Default --x"), ("https://a.example", "Profile 1\\n")].map { (one: (String, String?)) -> String in take("a", "Calculator", one.0, one.1); return said()["why"] as? String ?? "" }
later("a", CGRect(x: 1, y: 1, width: 9, height: 9), false); later("a", CGRect(x: 2, y: 1, width: 9, height: 9), true); later("b", CGRect(x: 3, y: 1, width: 9, height: 9), true)
out["later"] = [next["a"]!.moving ? 1 : 0, Int(next["a"]!.rect.minX), next["b"]!.moving ? 1 : 0]
func at(_ x: Double) -> CGRect { return CGRect(x: x, y: 10, width: 500, height: 400) }
// Window 1 was there, 2 is the small one, 3 came at the same moment.
out["new"] = [opened([at(0), at(50)], before: [1], now: [1: at(0), 2: at(50)]), opened([at(0)], before: [1], now: [1: at(0)]), opened([at(0), at(50), at(90)], before: [1], now: [1: at(0), 2: at(50), 3: at(90)]), opened([at(0)], before: [1], now: [1: at(0), 2: at(0)]), opened([at(50)], before: [1], now: [1: at(0), 2: at(700)]), opened([at(50)], before: [1], now: [1: at(0), 2: at(50), 3: at(700)]), opened([at(50)], before: [1], now: [1: at(0), 2: at(50), 3: CGRect(x: 0, y: 0, width: 1920, height: 38)])].map { $0 ?? -1 }
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
` });
  assert.deepEqual(got.later, [0, 2, 1], 'a place that is waited for is answered, also when the card moves on at once');
  assert.deepEqual(got.new, [1, -1, -1, -1, -1, -1, 0], 'only a window that surely was opened for the card is taken, because it is closed again with it');
  assert.equal(got.calculator, '/System/Applications/Calculator.app'); assert.deepEqual(got.bad, []); assert.equal(got.usual, true); assert.deepEqual(got.unusual, []);
  assert.deepEqual(got.ours, [true, true, true, false]); assert.equal(got.none, 'failed');
  assert.deepEqual(got.refused, Array(6).fill('This address cannot be opened here'));
});

test('places, order and messages of the windows over the board', { skip }, () => {
  const got = run('board', { 'Neighbours.swift': fs.readFileSync(path.join(app, 'Neighbours.swift'), 'utf8'), 'main.swift': `
import AppKit
func nums(_ r: CGRect) -> [Double] { return [r.minX, r.minY, r.width, r.height].map { Double($0) } }
func step(_ order: [Int], _ over: Set<Int>, _ under: Set<Int> = []) -> String {
    let all = order.map { Shown(number: $0, pid: 1, frame: $0 == 99 ? CGRect(x: 5000, y: 0, width: 10, height: 10) : CGRect(x: 0, y: 0, width: 100, height: 100)) }
    return "\\(Neighbours.step(all, board: 1, over: over, under: under))"
}
MainActor.assumeIsolated {
    _ = NSApplication.shared
    var out: [String: Any] = [:]
    out["flip"] = [nums(Neighbours.fromTop(CGRect(x: 10, y: 20, width: 300, height: 200), first: 900)), nums(Neighbours.fromTop(CGRect(x: -1500, y: 1000, width: 300, height: 200), first: 900))]
    let t = CGRect(x: 0, y: 0, width: 200, height: 100)
    out["small"] = [Neighbours.isSmall(CGRect(x: 0, y: 0, width: 203, height: 97), for: t), Neighbours.isSmall(CGRect(x: 0, y: 0, width: 230, height: 100), for: t)]
    // 1 is the board, 2 and 3 are on cards, 7 is somebody else's, 99 lies on another display.
    out["steps"] = [step([1, 2, 3, 7], [2, 3]), step([2, 1, 3], [2, 3]), step([2, 3, 1], [2, 3]), step([1, 7, 2], [2]), step([1, 99, 2], [2]), step([2, 7, 1], [2]), step([2, 1], [], [2]), step([1, 2], [], [2]), step([2, 3, 1], [2], [3])]

    let window = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 800, height: 600), styleMask: [.titled], backing: .buffered, defer: true)
    let view = NSView(frame: NSRect(x: 0, y: 0, width: 800, height: 600)); window.contentView = view
    var told: [[String: Any]] = [], sent: [[String: Any]] = [], opened = 0
    let near = Neighbours(board: view, tell: { told.append($0) }, open: { _, _ in opened += 1; return { sent.append($0) } }, forget: { done in sent.append(["do": "forget"]); done() })
    func entry(_ id: String, _ x: Double, _ show: Bool = true, url: String? = nil) -> Neighbours.Entry { return .init(id: id, name: "Notes", url: url, profile: url == nil ? nil : "Default", rect: CGRect(x: x, y: 50, width: 300, height: 200), show: show) }
    func does() -> [String] { defer { sent = [] }; return sent.map { "\\($0["do"]!) \\($0["id"] ?? "")" } }
    func states() -> [String] { defer { told = [] }; return told.filter { $0["state"] != nil }.map { "\\($0["id"]!) \\($0["state"]!)\\($0["icon"] == nil ? "" : " icon")" } }
    near.lay([entry("a", 10, false)]); out["hidden"] = [does(), states()]
    near.lay([entry("a", 10)]); near.lay([entry("a", 20)]); out["first"] = [does(), states()]
    near.hear(["id": "a", "state": "asks", "path": "/System/Applications/Calculator.app"]); near.hear(["id": "a", "state": "asks", "path": "/System/Applications/Calculator.app"]); out["asks"] = [does(), states()]
    near.act("allow", "a"); near.hear(["id": "a", "state": "asks"]); near.act("use", "zz"); near.hear(["allowed": true]); out["allowed"] = [does(), states()]
    near.hear(["id": "a", "state": "there", "pid": 0, "x": 0, "y": 0, "w": 500, "h": 400])
    let first = NSScreen.screens.first?.frame.height ?? 0
    out["place"] = [sent.last?["x"] ?? 0, Double(first) - ((sent.last?["y"] as? CGFloat).map { Double($0) } ?? 0)]; _ = does()
    for x in 21...60 { near.lay([entry("a", Double(x))]) }; out["waits"] = [does()]
    near.hear(["id": "a", "state": "placed", "x": 0, "y": 0, "w": 300, "h": 200]); out["newest"] = sent.isEmpty
    near.hear(["id": "a", "state": "gone"]); out["gone"] = [states()]; sent = []
    near.lay([entry("a", 70)]); out["quiet"] = [does()]
    near.act("reload", "a"); out["reload"] = [does(), states()]
    near.lay([entry("b", 10, url: "https://a.example/")]); out["address"] = [sent.last?["url"] ?? "", sent.last?["profile"] ?? ""]; out["other"] = [does()]
    near.hear(["id": "a", "state": "there"]); near.act("use", "zz"); out["old"] = [does(), states()]
    out["opened"] = opened
    // Allow again: they are switching it on just now, so nothing is taken away. And who allowed it in System Settings by themselves keeps it as well.
    let more = Neighbours(board: view, tell: { told.append($0) }, open: { _, _ in { sent.append($0) } }, forget: { done in sent.append(["do": "forget"]); done() }); _ = does()
    more.lay([entry("c", 10)]); more.hear(["id": "c", "state": "asks"]); _ = does(); more.act("allow", "c"); more.hear(["id": "c", "state": "there", "pid": 0, "x": 0, "y": 0, "w": 500, "h": 400]); more.hear(["id": "c", "state": "asks"]); out["kept"] = does()
    more.act("allow", "c"); more.hear(["id": "c", "state": "asks"]); _ = does(); more.act("allow", "c"); more.hear(["id": "c", "state": "asks"]); out["twice"] = does(); told = []
    // The picture goes only once the window lies over the board: not while it is behind it, and again each time it comes back, also to the same place.
    let seen = Neighbours(board: view, tell: { told.append($0) }, open: { _, _ in { sent.append($0) } }, forget: { $0() }); var up = false
    let its = Shown(number: 777, pid: 5, frame: CGRect(x: 0, y: 0, width: 300, height: 200)), own = Shown(number: window.windowNumber, pid: 1, frame: CGRect(x: 0, y: 0, width: 800, height: 600)); seen.look = { up ? [its, own] : [own, its] }
    func lies() -> Int { RunLoop.main.run(until: Date().addingTimeInterval(0.15)); defer { told = [] }; return told.filter { $0["type"] as? String == "lies" }.count }
    let done: [String: Any] = ["id": "s", "state": "placed", "x": 0, "y": 0, "w": 300, "h": 200]
    seen.lay([entry("s", 10)]); seen.hear(["id": "s", "state": "there", "pid": 5, "x": 0, "y": 0, "w": 300, "h": 200]); told = []; seen.hear(done); var landed = [lies()]; up = true; landed.append(lies()); landed.append(lies())
    for _ in 1...2 { seen.lay([entry("s", 10, false)]); seen.lay([entry("s", 10)]); landed.append(lies()); seen.hear(done); landed.append(lies()) }
    seen.lay([entry("s", 12)]); seen.lay([entry("s", 12, false)]); seen.hear(done); landed.append(lies()); out["landed"] = landed; sent = []; told = []
    // Along with its card: every place is sent at once and none waits for an answer. Once it lies still the same place is sent again, and that one is answered.
    let web = "https://a.example/"
    near.hear(["id": "b", "state": "there", "pid": 0, "x": 0, "y": 0, "w": 500, "h": 400]); near.hear(["id": "b", "state": "placed", "x": 0, "y": 0, "w": 300, "h": 200]); sent = []; told = []
    for x in 11...15 { near.lay([.init(id: "b", name: "Notes", url: web, profile: "Default", rect: CGRect(x: Double(x), y: 50, width: 300, height: 200), show: true, moving: true)]) }
    out["along"] = [sent.count, sent.filter { $0["moving"] as? Bool == true }.count]; sent = []
    near.lay([entry("b", 15, url: web)]); out["still"] = [sent.count, sent.filter { $0["moving"] != nil }.count]; sent = []
    // The person dragged the window itself: inside the board its card is told, outside it comes back.
    near.hear(["id": "b", "state": "moved", "x": 300, "y": Double(first) - 600, "w": 320, "h": 240]); out["dragged"] = [told.last?["type"] ?? "", told.last?["x"] ?? 0, told.last?["y"] ?? 0, told.last?["w"] ?? 0, sent.count]; told = []
    near.hear(["id": "b", "state": "moved", "x": 9000, "y": 0, "w": 320, "h": 240]); out["outside"] = [told.count, sent.count]; told = []; sent = []
    near.lay([entry("b", 15, false, url: web)]); told = []; near.hear(["id": "b", "state": "moved", "x": 300, "y": Double(first) - 600, "w": 320, "h": 240]); out["behind"] = told.count; near.lay([entry("b", 15, url: web)]); told = []; sent = []
    func one(_ n: Int, _ pid: pid_t, _ x: Double, _ w: Double) -> Shown { return Shown(number: n, pid: pid, frame: CGRect(x: x, y: 0, width: w, height: w)) }
    // 5 lies on a card, 6 is another window of the same app, 7 a question that 5 asks.
    out["here"] = [[one(5, 9, 0, 500), one(6, 9, 0, 900)], [one(6, 9, 0, 900), one(5, 9, 0, 500)], [one(7, 9, 100, 200), one(5, 9, 0, 500)], [one(8, 3, 0, 50)]].map { Neighbours.isOn([5], front: 9, $0) }
    for _ in 1...2 { near.hear(["id": "b", "pictures": "on", "shot": "AAAA"]) }; near.hear(["id": "zz", "pictures": "on", "shot": "AAAA"]); out["pictures"] = told.map { "\\($0["type"]!) \\($0["src"] ?? $0["state"] ?? "")" }
    print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
}
` });
  assert.deepEqual(got.flip, [[10, 680, 300, 200], [-1500, -300, 300, 200]]); assert.deepEqual(got.small, [false, true]);
  assert.deepEqual(got.steps, ['below(3)', 'below(3)', 'nothing', 'raise', 'below(2)', 'nothing', 'front', 'nothing', 'raise']);
  assert.deepEqual(got.hidden, [[], []]); assert.deepEqual(got.first, [['take a'], ['a opening']]); assert.deepEqual(got.asks, [[], ['a asks icon']], 'the icon comes once');
  assert.deepEqual(got.allowed, [['end ', 'take a', 'forget ', 'end ', 'ask ', 'take a'], ['a opening', 'a asks', 'a opening']], 'a fresh helper looks first, then the switch of an older build goes');
  assert.deepEqual(got.place, [120, 650], 'the page counts from its upper left corner');
  assert.deepEqual(got.waits, [[]], 'nothing is sent while an answer is still to come');
  assert.deepEqual(got.gone, [['a gone']]); assert.deepEqual(got.quiet, [[]], 'a closed window is not opened again by itself'); assert.deepEqual(got.reload, [['take a'], ['a opening']]);
  assert.deepEqual(got.address, ['https://a.example/', 'Default']); assert.deepEqual(got.other, [['back a', 'take b']]); assert.deepEqual(got.old, [[], ['b opening']]); assert.equal(got.opened, 3);
  assert.deepEqual(got.kept, ['end ', 'take c', 'place c'], 'what is allowed already is not taken away'); assert.deepEqual(got.twice, ['end ', 'take c', 'ask ']);
  assert.deepEqual(got.along, [5, 5]); assert.deepEqual(got.still, [1, 0]); assert.deepEqual(got.dragged, ['moved', 200, 100, 320, 0]); assert.deepEqual(got.outside, [0, 1]);
  assert.equal(got.behind, 0, 'a window behind the board takes no card along'); assert.deepEqual(got.here, [true, false, true, false]);
  assert.deepEqual(got.landed, [0, 1, 0, 0, 1, 0, 1, 0]);
  assert.deepEqual(got.pictures, ['shot data:image/jpeg;base64,AAAA', 'pictures on', 'shot data:image/jpeg;base64,AAAA']);
});
