// Doing things in an app: what gets which name, which thing a step means after the list has moved, and what a step may say. Nothing here asks an app
// anything, presses or types: a test that runs in a terminal would do it with the terminal's own permission.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn, spawnSync } from 'node:child_process';

const code = fs.readFileSync(path.join(import.meta.dirname, '..', 'app', 'Reader.swift'), 'utf8'), end = code.indexOf('let app = NSApplication.shared');
const skip = process.platform !== 'darwin' || spawnSync('xcrun', ['--find', 'swiftc']).status !== 0 ? 'only on a Mac that can build the app' : false;
let made, dir; // built once, for all tests here
after(() => { if (dir) fs.rmSync(dir, { recursive: true, force: true }); });
const run = input => {
  if (!made) {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-hands-'));
    fs.writeFileSync(path.join(dir, 'main.swift'), `${code.slice(0, end)}
let given2 = try! JSONSerialization.jsonObject(with: FileHandle.standardInput.readDataToEndOfFile()) as! [String: Any]
var out: [String: Any] = [:]
func things(_ trees: [[String: Any]]) -> ([Thing], [[String: Any]]) {
    let count = Count(); var all: [Thing] = [], done: [[String: Any]] = []
    for tree in trees { let part = Part(tree); part.call(); done.append(part.mark(count) { from, name, nth, near in
        all.append(Thing(role: "AX" + from.role, name: name, nth: nth, types: from.types, element: AXUIElementCreateApplication(pid_t(900_000 + from.at!)), near: near)) // stands for a thing; it is never asked
    }) }
    return (all, done)
}
if let trees = given2["trees"] as? [[String: Any]] { let (all, done) = things(trees); out["tree"] = done; out["things"] = all.map { [$0.role, $0.name, $0.nth, $0.near] as [Any] } }
if let cases = given2["again"] as? [[String: Any]] {
    out["again"] = cases.map { c -> Int in
        let step = stepsIn(c["step"] as! String)![0], before = things([c["before"] as! [String: Any]]).0, now = things([c["now"] as! [String: Any]]).0
        let same = before.filter { $0.role == step.role && $0.name == step.name }, was = same.first { $0.nth == step.nth }.map { (thing: $0, many: same.count) }
        guard let it = again(step, was, now) else { return -1 }; var pid: pid_t = 0; AXUIElementGetPid(it.element, &pid); return Int(pid) - 900_000
    }
}
if let texts = given2["steps"] as? [String] { out["steps"] = texts.map { t -> Any in stepsIn(t).map { $0.map { [$0.act, $0.role, $0.name, $0.nth, $0.text, $0.add, $0.key, $0.with, $0.way, $0.mouse, $0.twice, $0.to.map { [$0.role, $0.name, $0.nth] as [Any] }] as [Any] } } ?? "bad" } }
if let keys = given2["keys"] as? [String] { out["keys"] = keys.map { keyCode($0) == nil ? 0 : 1 }; out["cmd"] = flags(["cmd", "shift"]) == [.maskCommand, .maskShift] && flags(["x"]) == [] }
out["took"] = [Hands.took("Hello\\u{200B} you ", "", "Hello you", add: false), Hands.took("Hello", "Hello", "Hello you", add: false), Hands.took("a b", "a", "b", add: true), Hands.took("a b", "a b", "b", add: true)]
out["person"] = [isPerson(idle: 0.2, sinceOwn: 100), isPerson(idle: 0.2, sinceOwn: 0.2), isPerson(idle: 0.1, sinceOwn: 0.5), isPerson(idle: 2, sinceOwn: 100)]
// The mouse, with everything it would send written down instead.
func at(_ p: CGPoint) -> String { return "\\(Int(p.x.rounded())),\\(Int(p.y.rounded()))" }
func noted(_ work: (Mouse) -> [Bool]) -> [String: Any] {
    let m = Mouse(); var all: [String] = []; let names: [CGEventType: String] = [.mouseMoved: "move", .leftMouseDown: "down", .leftMouseDragged: "drag", .leftMouseUp: "up", .rightMouseDown: "right down", .rightMouseUp: "right up"]
    m.send = { kind, p, times in all.append("\\(names[kind]!) \\(at(p)) \\(times)") }; m.put = { all.append("put \\(at($0))") }; let good = work(m); return ["sent": all, "good": good]
}
let a = CGPoint(x: 10, y: 10), b = CGPoint(x: 130, y: 70), home = CGPoint(x: 1, y: 2)
out["way"] = way(a, b).map(at)
out["along"] = [2, 3, 100, 240].map { n -> [Double] in let line = (0..<n).map { CGPoint(x: Double($0), y: 1) }, got = way(along: line); return [Double(got.points.count), got.points.last == line.last ? 1 : 0, Double(got.points.count) * got.pause <= 2 ? 1 : 0] }
let laid = [Lies(number: 9, frame: CGRect(x: 0, y: 0, width: 50, height: 50), hangs: false), Lies(number: 8, frame: CGRect(x: 0, y: 0, width: 40, height: 40), hangs: true), Lies(number: 1, frame: CGRect(x: 0, y: 0, width: 100, height: 100), hangs: false)]
out["topmost"] = [CGPoint(x: 10, y: 10), CGPoint(x: 45, y: 45), CGPoint(x: 90, y: 90), CGPoint(x: 200, y: 10)].map { Int(topmost(laid, card: 1, at: $0)?.number ?? 0) }
out["part"] = [isPart(true, ofAnother: false, isOnScreen: false), isPart(false, ofAnother: false, isOnScreen: true), isPart(false, ofAnother: true, isOnScreen: true), isPart(false, ofAnother: false, isOnScreen: false)]
if let trees = given2["words"] as? [[String: Any]] { out["words"] = trees.map { tree -> [String] in var n = 100; let top = Part(withWords(tree, tree["presses"] as! Int) { at, _ in n += 1; return at < 0 ? nil : n }); top.call(); var all: [String] = []; _ = top.mark(Count()) { part, name, _, _ in all.append(part.role + " " + name) }; return all } }
out["placed"] = placed([("", CGRect(x: 90, y: 5, width: 10, height: 10)), ("", CGRect(x: 75, y: 5, width: 10, height: 10)), ("tab", CGRect(x: 90, y: 20, width: 10, height: 10)), ("", CGRect(x: 45, y: 45, width: 10, height: 10)), ("", CGRect(x: 0, y: 45, width: 10, height: 10)), ("", CGRect(x: 45, y: 90, width: 10, height: 10))], in: CGRect(x: 0, y: 0, width: 100, height: 100))
out["many"] = Array(placed((0..<23).map { ("", CGRect(x: $0, y: 0, width: 1, height: 1)) }, in: CGRect(x: 0, y: 0, width: 1000, height: 100)).suffix(13))
out["whole"] = [0, 1, 2, 3, 9].map(isWhole)
if let trees = given2["spoken"] as? [[String: Any]] { out["spoken"] = trees.map(spoken) }
out["maybe"] = ["/System/Applications/Calculator.app"].map { isMaybeWebMade(URL(fileURLWithPath: $0)) }
out["wheel"] = ["up", "down", "left", "right", "x"].map { w -> [Int] in wheel(w, CGSize(width: 30, height: 20)).map { [Int($0.0), Int($0.1)] } ?? [] }
out["pictured"] = [#"{"do":"drag","line":[[0.1,0.2],[0.3,0.4]],"with":["shift"]}"#, #"{"do":"key","key":"right","times":10}"#, #"{"do":"key","key":"return","times":10}"#, #"{"do":"key","key":"down","times":1000}"#].map { t -> String in let s = stepsIn("[" + t + "]")![0]; return "\\(s.act) \\(s.line) \\(s.with) \\(s.times)" }
out["twice"] = noted { m in [1, 2].flatMap { [m.down(a, back: home, times: $0), m.up(a)] } }
out["dropped"] = noted { m in [m.down(a, back: home), m.drag(to: b), m.up(b), m.up()] }
out["stopped"] = noted { m in [m.down(a, back: home), m.drag(to: b), m.up(), m.drag(to: b)] }
out["ended"] = noted { m in let first = [m.down(a, back: home), m.drag(to: b)]; m.end(); m.move(to: b); let after = [m.drag(to: b), m.up(b), m.down(a, back: home)]; m.end(); return first + after }
out["right"] = noted { m in let first = [m.down(a, back: home, right: true)]; m.end(); return first }
out["race"] = (0..<40).allSatisfy { _ in // the time limit comes from another thread, at any moment
    let m = Mouse(); var downs = 0, ups = 0, late = false; m.send = { kind, _, _ in if kind == .leftMouseDown { downs += 1 }; if kind == .leftMouseUp { ups += 1 }; if ups == downs && kind == .leftMouseDragged { late = true } }; m.put = { _ in }
    let done = DispatchSemaphore(value: 0); Thread.detachNewThread { for _ in 0..<200 { _ = m.down(a, back: home); _ = m.drag(to: b); m.up(b) }; done.signal() }
    usleep(20); m.end(); done.wait(); return downs == ups && !late
}
// What stays for as long as the board is there.
if let pieces = given2["pieces"] as? [String] { var lines = Lines(); out["lines"] = pieces.map { lines.add(Data($0.utf8)) } }
if let times = given2["settled"] as? [[Double]] { out["settled"] = times.map { isSettled(now: $0[0], acted: $0[1], changed: $0[2], drawn: $0[3]) } }
if let trees = given2["signs"] as? [[String: Any]] { out["signs"] = trees.map { tree -> [[String]] in let part = Part(tree); part.call(); var all: [[String]] = []; func look(_ p: Part) { if p.at != nil { all.append(p.signs.map { $0.sign(byValue: p.isByValue) }) }; p.kids.forEach(look) }; look(part); return all } }
if let all = given2["pages"] as? [String] { out["pages"] = all.map { isSecret(page: URL(string: $0)!) } }
if let all = given2["addresses"] as? [String] { out["addresses"] = all.map(isDangerous) }
if let all = given2["roles"] as? [String] { out["roles"] = all.map { isPressed(bySpace: $0) } }
out["listing"] = ["AXOutline", "AXList", "AXTable", "AXTextField", "AXTextArea", "AXWebArea"].map { isListing($0) }
out["grips"] = [(500, 100, 160, 180), (180, 100, 130, 500), (500, 0, 160, 180), (40, 100, 20, 180)].map { x, y, w, to in grips(CGRect(x: x, y: y, width: w, height: 70), CGRect(x: to, y: 100, width: 130, height: 70)).map { [Int($0.0), Int($0.1)] } ?? [] }
out["piled"] = [["a", "b", "c", "d"], ["a", "a", "a", "a", "b"], ["a", "b", "c"]].map { names in isPiled(names.map { ($0, CGRect(x: 1, y: 2, width: 3, height: 4)) } + [("e", CGRect(x: 9, y: 2, width: 3, height: 4))]) }
out["unclassed"] = ["MTLSTextP:Two", "MTLSText:AB:c", "TODO: call", "Note: x", "HTTP://a.b", "AB2:x", "One", "VE:", "10:30"].map(unclassed)
func dressed(_ json: String, _ presses: Int) -> Any { // the tree of a window of 200 by 100 at 100,50, as it is sent. "@" is the place of the thing in this list
    let tree = (try! JSONSerialization.jsonObject(with: Data(json.utf8))) as! [String: Any], boxes = [CGRect(x: 100, y: 50, width: 200, height: 100), CGRect(x: 120, y: 60, width: 50, height: 20), CGRect(x: 280, y: 140, width: 60, height: 30), CGRect(x: 400, y: 60, width: 10, height: 10)], whole = boxes[0]; var n = 100
    let own = drawn(tree, presses) { _, _ in n += 1; return n }, top = Part(own.map { withPlaces($0, in: whole) { boxes[$0] } } ?? tree); top.call(); return top.mark(Count()) { _, _, _, _ in }
}
out["dressed"] = [0, 9].map { dressed(##"{"r":"Window","t":"AB:film","@":0,"k":[{"r":"StaticText","d":"MTLSTextP:Two","@":1},{"r":"StaticText","d":"MTLSText:Two","v":"MTLSText:Two","@":2},{"r":"StaticText","v":"far","@":3},{"r":"TextField","t":"VEBox:title","v":"AB:c","x":"type","#":0,"@":1},{"r":"Group","@":1,"k":[]}]}"##, $0) }
out["signed"] = [Part(["r": "StaticText", "d": "MTLSTextP:Two"]).sign(), Part(["r": "StaticText", "d": "Two"]).sign()]
out["leaps"] = ["com.lemon.lvoverseas", "com.lemon.LVoverseas", "com.apple.finder", ""].map { Seat.leaps($0) }
do { let name = URL(fileURLWithPath: CommandLine.arguments[0]).standardizedFileURL.path + ".local.trial.\\(UUID().uuidString)" /* beside this program, so that none stays in the settings of the Mac */, kept = UserDefaults(suiteName: name)!; Seat.learn("org.example.One", kept); Seat.learn("org.example.one", kept); Seat.learn("com.lemon.lvoverseas", kept); Seat.learn("org.example.two", kept)
    out["learnt"] = [kept.stringArray(forKey: "leaps") ?? [], [Seat.leaps("org.example.ONE", kept), Seat.leaps("org.example.three", kept)]]; kept.removePersistentDomain(forName: name) }
// The real pointer, with everything it would send written down. "ends": what happens once that many events have gone out.
func borrowed(_ act: String, _ line: [CGPoint], twice: Bool = false, right: Bool = false, ends: (after: Int, how: String)? = nil) -> [String: Any] {
    let m = Mouse(); var all: [String] = [], now = home, keys: UInt32 = 0, busy = false, there = true, stop = false, wheel = 0; let names: [CGEventType: String] = [.mouseMoved: "move", .leftMouseDown: "down", .leftMouseDragged: "drag", .leftMouseUp: "up", .rightMouseDown: "right down", .rightMouseUp: "right up"]
    m.send = { kind, p, times in all.append("\\(names[kind]!) \\(at(p))"); now = p }; m.put = { all.append("put \\(at($0))") }; mouse = m
    let check = { if let ends, all.count >= ends.after { switch ends.how { case "moved": now = CGPoint(x: 700, y: 700); case "key": keys = 1; case "busy": busy = true; case "gone": there = false; case "end": stop = true; m.end(); case "stop": stop = true; default: break } } }
    if ends?.after == 0 { check() }
    let watch = Watch(at: home, used: 0, pointer: { now }, count: { keys }, isBusy: { busy }, isThere: { there }, isStopped: { stop }, sent: check)
    let bad = gesture(act, line, way(along: line), right: right, twice: twice, back: home, watch, pace: 0) { i in if i >= 8 { return false }; wheel += 1; return true }
    return ["bad": bad ?? "", "first": Array(all.prefix(3)), "last": Array(all.suffix(2)), "ups": all.filter { $0.contains("up ") }.count, "downs": all.filter { $0.contains("down ") }.count, "count": all.count, "wheel": wheel]
}
out["borrowed"] = [borrowed("click", [a]), borrowed("click", [a], twice: true), borrowed("click", [a], right: true), borrowed("hover", [a]), borrowed("scroll", [a]), borrowed("drag", [a, b]), borrowed("drag", [a, home, b])]
out["given up"] = ["moved", "key", "busy", "gone", "stop", "end"].map { borrowed("drag", [a, b], ends: (6, $0)) }
out["not begun"] = ["moved", "key", "busy", "gone", "stop"].map { borrowed("click", [a], ends: (0, $0)) }; out["let go early"] = ["moved", "busy", "stop", "end"].map { borrowed("click", [a], ends: (2, $0)) }
out["drives"] = [#"{"do":"click","x":0.5,"y":0.5,"drive":true}"#, #"{"do":"click","x":0.5,"y":0.5}"#, #"{"do":"click","drive":"yes"}"#].map { stepsIn("[" + $0 + "]")![0].drive }
// Who is in front: a made-up Mac with the board (1), an editor (2) and another app (3). Everything that would bring an app forward or press a key is written down.
func staged(_ most: Double, _ work: (Stage, _ step: (pid_t, String?) -> Void, _ turn: (pid_t?) -> Void, _ menu: () -> Void) -> Void) -> [String] {
    let lock = NSLock(), s = Stage(); var now: pid_t? = 1, isOpen = false, all: [String] = []; let note = { (text: String) in lock.lock(); all.append(text); lock.unlock() }; s.most = most
    s.front = { lock.lock(); defer { lock.unlock() }; return now }; s.isOpen = { _ in lock.lock(); defer { lock.unlock() }; return isOpen }
    s.close = { note("escape \\($0)"); lock.lock(); isOpen = false; lock.unlock() }; s.give = { was, from in note("back to \\(was) from \\(from)"); lock.lock(); now = was; lock.unlock() }
    Thread.detachNewThread { s.keep() }; let turn = { (to: pid_t?) in lock.lock(); now = to; lock.unlock() }
    work(s, { pid, bad in s.begin(); s.take(pid); if s.front() != pid { note("forward \\(pid)"); turn(pid) }; s.hold(bad); s.end() }, turn, { lock.lock(); isOpen = true; lock.unlock() })
    lock.lock(); defer { lock.unlock() }; return all + ["now \\(now ?? 0)"]
}
let short = 0.12, wait = { usleep(400_000) }
var stages: [String: [String]] = [:]
stages["two"] = staged(short) { s, step, _, _ in step(2, nil); usleep(40_000); step(2, nil); wait() }
stages["back"] = staged(60) { s, step, _, _ in step(2, nil); s.back(); usleep(100_000) }
stages["stays"] = staged(60) { s, step, _, _ in step(2, nil); wait() }
stages["holds"] = staged(60) { s, step, turn, _ in let a = s.holds(2); step(2, nil); let b = s.holds(2), c = s.holds(3); turn(3); if a || !b || c || s.holds(2) { step(9, nil) }; s.back(); usleep(100_000) }
stages["in the middle"] = staged(60) { s, _, turn, _ in s.begin(); s.take(2); turn(2); s.back(); usleep(100_000); if s.front() != 2 { s.close(0) }; s.hold(nil); s.end(); usleep(100_000) }
stages["person"] = staged(60) { s, step, _, _ in step(2, "person"); usleep(100_000) }
stages["stopped"] = staged(60) { s, step, _, _ in step(2, "stopped"); usleep(100_000) }
stages["other problem"] = staged(60) { s, step, _, _ in step(2, "gone"); usleep(100_000) }
stages["turned"] = staged(short) { s, step, turn, _ in step(2, nil); turn(3); wait() }
stages["quit"] = staged(short) { s, step, turn, _ in step(2, nil); turn(nil); wait() }
stages["turned, then a step"] = staged(60) { s, step, turn, _ in step(2, nil); turn(3); step(2, nil); s.back(); usleep(100_000) }
stages["turned to it"] = staged(60) { s, step, turn, _ in step(2, nil); turn(3); turn(2); step(2, nil); s.back(); usleep(100_000) }
stages["theirs"] = staged(60) { s, step, turn, _ in turn(2); step(2, nil); s.back(); usleep(100_000) }
stages["two apps"] = staged(60) { s, step, _, _ in step(2, nil); step(3, nil); s.back(); usleep(100_000) }
stages["there and home"] = staged(60) { s, step, _, _ in step(2, nil); step(1, nil); s.back(); usleep(100_000) }
stages["menu"] = staged(60) { s, step, _, menu in step(2, nil); menu(); s.back(); usleep(300_000) }
stages["menu, turned"] = staged(60) { s, step, turn, menu in step(2, nil); menu(); turn(3); s.back(); usleep(100_000) }
stages["ends"] = staged(60) { s, step, _, menu in step(2, nil); menu(); s.leave(); s.leave() }
stages["ends in the middle"] = staged(60) { s, _, turn, _ in s.begin(); s.take(2); turn(2); s.leave() }
out["stage"] = stages
out["terminal"] = [["xterm-helper-textarea"], ["inputarea", "monaco-mouse-cursor-text"], []].map { isTerminal(classes: $0) }
out["runs"] = [(#"{"do":"key","key":"return"}"#, true), (#"{"do":"key","key":"return","with":["shift"]}"#, true), (#"{"do":"key","key":"m","with":["ctrl"]}"#, true), (#"{"do":"key","key":"up"}"#, true), (#"{"do":"key","key":"return"}"#, false), (#"{"do":"key","key":"return","asked":true}"#, true)].map { let s = stepsIn("[" + $0.0 + "]")![0]; return !s.asked && runs(s, isTerminal: $0.1) }
out["new"] = [isNew("n", with: 0), isNew("n", with: 1), isNew("m", with: 0)]
out["off"] = [isOff("AXStaticText", web: false, enabled: false), isOff("AXStaticText", web: true, enabled: false), isOff("AXRow", web: false, enabled: false), isOff("AXButton", web: false, enabled: true)]
out["greyed"] = [isGreyed("AXButton", enabled: false), isGreyed("AXButton", enabled: true), isGreyed("AXButton", enabled: nil), isGreyed("AXStaticText", enabled: false)]
if let ids = given2["apps"] as? [String] { out["apps"] = ids.map { why(not: $0) ?? "" } }
let whole = CGRect(x: 100, y: 50, width: 400, height: 200)
out["parts"] = [parts(CGRect(x: 200, y: 100, width: 100, height: 20), of: whole), parts(CGRect(x: 200, y: 0, width: 1000, height: 900), of: whole)]
out["points"] = [(0.5, 0.5), (0, 0), (1, 1), (1.01, 0.5), (-0.1, 0.5), (.nan, 0.5)].map { point($0.0, $0.1, in: whole).map(at) ?? "none" }
let sent = [record(13, 0x01020304, 1), record(1, 0x01020304)]; out["record"] = sent.map { r in [r.count, Int(r[4]), Int(r[8]), Int(r[0x3C]), Int(r[0x3F]), Int(r[0x8A]), Int(r[0x3A]), Int(r[0x20])] }
out["jobs"] = { let jobs = Jobs(); jobs.add(["n": 1]); jobs.add(["n": 2]); let one = jobs.next(0)!; let before = jobs.isStopped(one.1); jobs.stop(); let two = jobs.next(0)!; jobs.add(["n": 3]); let three = jobs.next(0)!; return [before, jobs.isStopped(one.1), jobs.isStopped(two.1), jobs.isStopped(three.1), jobs.next(0) == nil] }()
out["let go"] = noted { m in let p = Pressing(); let took = p.take(m, unless: { false }), down = m.down(a, back: home), over = m.drag(to: b); p.end(); let after = [m.drag(to: b), m.down(a, back: home)]; p.drop(); return [took, down, over] + after + [p.take(m, unless: { true })] }
if let cases = given2["chosen"] as? [[String: Any]] { out["chosen"] = cases.map { c -> [UInt32] in
    let all = (c["all"] as! [[String: Any]]).map { Its(number: ($0["n"] as! NSNumber).uint32Value, isDialog: $0["dialog"] != nil, since: ($0["since"] as? NSNumber)?.doubleValue, isTold: $0["told"] != nil) }
    return chosen(all, card: (c["card"] as! NSNumber).uint32Value, before: Before(windows: Set((c["before"] as! [NSNumber]).map { $0.uint32Value }), highest: (c["highest"] as! NSNumber).uint32Value)) } }
out["unseen"] = [[], [whole], [CGRect(x: 0, y: 0, width: 300, height: 900), CGRect(x: 300, y: 0, width: 300, height: 900)], [CGRect(x: 0, y: 0, width: 440, height: 900)]].map { isUnseen(whole, beneath: $0) }
out["running"] = [running("com.apple.finder") != nil, running("COM.apple.Finder") != nil, running("org.example.nobody") != nil]
out["elsewhere"] = [isElsewhere(b, [a, b]), isElsewhere(CGPoint(x: 12, y: 11), [a]), isElsewhere(CGPoint(x: 70, y: 40), [a, b])]
print(String(data: try! JSONSerialization.data(withJSONObject: out), encoding: .utf8)!)
`);
    const built = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-target', 'arm64-apple-macosx14.0', '-o', path.join(dir, 'hands'), path.join(dir, 'main.swift')], { encoding: 'utf8' }); assert.equal(built.status, 0, built.stderr); made = path.join(dir, 'hands');
  }
  const ran = spawnSync(made, { input: JSON.stringify(input), encoding: 'utf8', timeout: 60_000 }); assert.equal(ran.status, 0, ran.stderr); return JSON.parse(ran.stdout);
};
let number = 0;
const box = (r, more = {}, ...k) => ({ r, ...more, ...(k.length ? { k } : {}) });
const use = (r, more = {}, ...k) => box(r, { '#': more.id ?? number++, x: ['TextField', 'TextArea', 'Slider'].includes(r) ? 'type' : 'press', ...more }, ...k);
const text = v => box('StaticText', { v });
const named = (...trees) => run({ trees }).things.map(([role, name, nth]) => `${role.slice(2)} ${name} ${nth}`);
const row = (id, words, v = '0') => box('Row', {}, use('CheckBox', { id, v }), text(words));

test('a thing without a name is called by what stands beside it or in it', { skip }, () => {
  assert.deepEqual(named(box('Window', {}, box('Table', {}, use('Row', {}, use('CheckBox', { v: '0' }), text('Buy milk')), use('Row', {}, box('Cell', {}, use('CheckBox', { v: '1' })), box('Cell', {}, text('Call Ana'), use('Button', { d: 'Delete' })))))),
    ['Row Buy milk 0', 'CheckBox Buy milk 0', 'Row Call Ana Delete 0', 'CheckBox Call Ana 0', 'Button Delete 0'], 'and a value is never part of a name');
});
test('several boxes side by side each take their own label, and never one of another row', { skip }, () => {
  assert.deepEqual(named(box('Window', {}, box('Group', {}, use('CheckBox', { v: '0' }), text('Milch kaufen'), use('CheckBox', { v: '0' }), text('Brot holen')))), ['CheckBox Milch kaufen 0', 'CheckBox Brot holen 0']);
  assert.deepEqual(named(box('Window', {}, box('Table', {}, box('Row', {}, use('CheckBox', { v: '0' })), box('Row', {}, use('CheckBox', { v: '0' }), text('Tea'))))), ['CheckBox Tea 0'], 'what has no words has no name');
});
test('the same name is counted over all windows, and marks leave nothing of their own behind', { skip }, () => {
  const { tree, things } = run({ trees: [box('Window', {}, use('Button', { t: 'Open' }), use('Button', { t: 'Open' })), box('Window', {}, use('Button', { t: 'Open' }), use('TextArea', { h: 'Message', v: 'Hi' }))] });
  assert.deepEqual(things.map(t => t[2]), [0, 1, 2, 0]); assert.doesNotMatch(JSON.stringify(tree), /"(#|x|h|now)":/);
  assert.deepEqual(tree[1].k[1], { r: 'TextArea', v: 'Hi', p: 'Message', n: 0, a: 'type' });
});
test('a box whose words beside it speak of a password is left out, with its text', { skip }, () => {
  const { tree, things } = run({ trees: [box('Window', {}, box('Group', {}, text('Password'), use('TextField', { v: 'hunter2' })))] });
  assert.deepEqual(things, []); assert.doesNotMatch(JSON.stringify(tree), /hunter2/);
});
test('a box around a button of the same name is not a second one', { skip }, () => {
  assert.deepEqual(named(box('WebArea', {}, use('Group', {}, use('Button', { t: 'Reply' })))), ['Button Reply 0']);
  assert.deepEqual(named(box('WebArea', {}, use('Group', {}, text('New page')))), ['Group New page 0']);
});
test('after a step the same thing is found again, and never another one of its name', { skip }, () => {
  const list = (...rows) => box('Window', {}, box('Table', {}, ...rows)), press = (name, nth) => JSON.stringify([{ do: 'press', role: 'AXCheckBox', name, nth }]);
  const mark = (id, beside) => box('Row', {}, use('CheckBox', { id, t: 'Done' }), text(beside));
  const { again } = run({ again: [
    { step: press('Tea', 0), before: list(row(1, 'Milk'), row(2, 'Tea')), now: list(row(2, 'Tea')) }, // the one above went away
    { step: press('Milk', 0), before: list(row(1, 'Milk'), row(2, 'Tea')), now: list(row(2, 'Tea')) }, // itself went away
    { step: press('Done', 1), before: list(mark(1, 'Milk'), mark(2, 'Tea')), now: list(mark(12, 'Tea')) }, // the second is the first now, and drawn anew
    { step: press('Done', 0), before: list(mark(1, 'Milk'), mark(2, 'Tea')), now: list(mark(1, 'Tea')) }, // its place belongs to another one now
    { step: press('Milk', 1), before: list(row(1, 'Milk'), row(2, 'Milk'), row(3, 'Milk')), now: list(row(11, 'Milk'), row(12, 'Milk')) }, // nobody can tell which one it is
    { step: press('New', 0), before: list(row(1, 'Milk')), now: list(row(7, 'New')) }, // it came with the step before
  ] });
  assert.deepEqual(again, [2, -1, 12, -1, -1, 7]);
});
test('steps, keys, and how it is seen whether something took', { skip }, () => {
  const got = run({ steps: ['[]', '{', '[{"do":"type","role":"AXTextField","name":"Title","nth":2,"text":"a","add":true}]', '[{"do":"key","key":"Return","with":["cmd"]}]', JSON.stringify(Array(41).fill({ do: 'wait' }))], keys: ['return', 'pageup', 'a', '7', '', 'f5', 'ab', 'é', 'f12', 'f13', '=', '`', '\\'] });
  assert.deepEqual(got.steps, [[], 'bad', [['type', 'AXTextField', 'Title', 2, 'a', true, '', [], '', false, false, []]], [['key', '', '', 0, '', false, 'return', ['cmd'], '', false, false, []]], 'bad']);
  assert.deepEqual(got.keys, [1, 1, 1, 1, 0, 1, 0, 0, 1, 0, 1, 1, 1]); assert.equal(got.cmd, true);
  assert.deepEqual(got.took, [true, false, true, false]); assert.deepEqual(got.person, [true, false, true, false]);
});
test('a line of places is followed in two seconds at most, and only what goes somewhere is pressed several times', { skip }, () => {
  const got = run({}); assert.deepEqual(got.along.map(([, end, short]) => [end, short]), Array(4).fill([1, 1]), 'to its very end'); assert.ok(got.along[1][0] > 2 && got.along[3][0] === 239);
  assert.deepEqual(got.wheel, [[20, 0], [-20, 0], [0, 30], [0, -30], []]);
  assert.deepEqual(got.pictured, ['drag [[0.1, 0.2], [0.3, 0.4]] ["shift"] 1', 'key [] [] 10', 'key [] [] 1', 'key [] [] 100']);
  const drag = code.slice(code.indexOf('func drag(_ line:'), code.indexOf('func hover(')); assert.ok(drag.indexOf('isBarred(b') > 0 && drag.indexOf('isBarred(b') < drag.indexOf('mouse.down(')); assert.match(drag, /defer \{ pressing\.drop\(\) \}/); assert.equal(drag.split('isStopped() || !mouse.drag').length, 3, 'it can be stopped at every point');
});
test('a click in the picture goes to what hangs on the window there, and never to another document', { skip }, () => {
  assert.deepEqual(run({}).topmost, [8, 1, 1, 0]);
  for (const [from, to] of [['func click(_ step: Step', 'func drag(_ thing'], ['func drag(_ line', 'func hover('], ['func hover(', 'func scroll(_ step'], ['func scroll(_ step', 'private func front(']]) { const staying = code.slice(code.indexOf('// MARK: Staying')); const part = staying.slice(staying.indexOf(from), staying.indexOf(to)); assert.ok(part.indexOf('isBarred(') > 0 && part.search(/[ (]aim\(/) > part.indexOf('isBarred('), `${from}: looked at for secrets first, then aimed`); }
});
test('a thing that does not name its window counts when macOS shows that window there, and one of another window never does', { skip }, () => {
  assert.deepEqual(run({}).part, [true, true, false, false]);
  const barred = code.slice(code.indexOf('private func isBarred('), code.indexOf('private func focus(')); assert.ok(barred.indexOf('whose == seat.pid') < barred.indexOf('isPart(') && barred.indexOf('isPart(') < barred.indexOf('"secret"'), 'secrets are looked for in any case');
});
test('words with a name of their own get a mark where hardly anything can be pressed, and nowhere else', { skip }, () => {
  const word = (d, at = 1) => box('StaticText', { d, '@': at }), drawn = [word('Start'), word('HomePageDraftTitle:One'), word('outside', -1), text('a label'), use('Button', { t: 'Help' }, word('in a button'))];
  const { words } = run({ words: [box('Window', { presses: 1 }, ...drawn), box('Window', { presses: 3 }, ...drawn), box('Window', { presses: 1 }, box('Group', { d: 'Start', '@': 2 }, word('Start')), word('Two'))] });
  assert.deepEqual(words[0], ['StaticText Start', 'StaticText HomePageDraftTitle:One', 'Button Help'], 'none outside the window, none inside a button, no mere label'); assert.deepEqual(words[1], ['Button Help'], 'an ordinary app stays as it was'); assert.deepEqual(run({}).off, [false, true, true, false], 'a word that calls itself off can be clicked all the same');
  assert.deepEqual(words[2], ['StaticText Start', 'StaticText Two'], 'and nothing twice');
});
test('a button that says nothing about itself is named by where it lies', { skip }, () => {
  const { placed, many } = run({}); assert.deepEqual(placed, ['no name, top right, 2nd', 'no name, top right, 1st', 'tab, top right', 'no name, middle', 'no name, left', 'no name, bottom middle']);
  assert.deepEqual([many[0], many[2], many[10], many[12]], ['no name, top left, 11th', 'no name, top left, 13th', 'no name, top left, 21st', 'no name, top left, 23rd']);
});
test('a menu bar that was read too early is read again', { skip }, () => {
  assert.deepEqual(run({}).whole, [false, false, false, true, true]);
  const bar = code.slice(code.indexOf('func menuBar()'), code.indexOf('func menuBar()') + 300); assert.match(bar, /isWhole\(bar\.items\.count\) \{ return bar\.items \}/); assert.match(code, /shortcuts = \(all, isWhole\(/);
});
test('an app that only has the engine of a browser with it is not waited for when its window speaks without a page', { skip }, () => {
  const { spoken, maybe } = run({ spoken: [box('Window', { t: 'App' }, box('Group', {}, text('One'), box('Image', { d: 'Two' })), box('Button')), box('Window')] }); assert.deepEqual(spoken, [3, 0]); assert.deepEqual(maybe, [true]);
  const weigh = code.slice(code.indexOf('func weigh()'), code.indexOf('var isSilent = false')); assert.match(weigh, /pageElement != nil \} \|\|/, 'a page always counts for more');
});
test('whether something came of a step also counts what is marked in a list', () => {
  const trace = code.slice(code.indexOf('struct Trace'), code.indexOf('final class Pressing')); assert.match(trace, /kAXSelectedRowsAttribute, kAXSelectedChildrenAttribute\].*CFHash/);
});
test('a press by mouse, a double click and a drag say so in the step', { skip }, () => {
  const { steps } = run({ steps: ['[{"do":"press","role":"AXRow","name":"A","nth":0,"by":"mouse"}]', '[{"do":"press","role":"AXRow","name":"A","nth":0,"twice":true}]', '[{"do":"drag","role":"AXRow","name":"A","nth":0,"to":{"role":"AXRow","name":"B","nth":1}}]', '[{"do":"drag","role":"AXRow","name":"A","nth":0,"to":"B"}]'] });
  assert.deepEqual(steps.map(([s]) => s.slice(-3)), [[true, false, []], [false, true, []], [false, false, [['AXRow', 'B', 1]]], [false, false, []]]);
});
test('the mouse button never stays down, and what is stopped is let go where it began', { skip }, () => {
  const got = run({});
  assert.equal(got.way.length, 12); assert.deepEqual([got.way[0], got.way[5], got.way[11]], ['20,15', '70,40', '130,70']);
  assert.deepEqual(got.twice, { sent: ['down 10,10 1', 'up 10,10 1', 'down 10,10 2', 'up 10,10 2'], good: [true, true, true, true] });
  assert.deepEqual(got.dropped, { sent: ['down 10,10 1', 'drag 130,70 1', 'up 130,70 1'], good: [true, true, true, false] });
  assert.deepEqual(got.stopped, { sent: ['down 10,10 1', 'drag 130,70 1', 'drag 10,10 1', 'up 10,10 1'], good: [true, true, true, false] });
  assert.deepEqual(got.ended, { sent: ['down 10,10 1', 'drag 130,70 1', 'drag 10,10 1', 'up 10,10 1', 'put 1,2'], good: [true, true, false, false, false] }, 'and nothing after the end');
  assert.deepEqual(got.right.sent, ['right down 10,10 1', 'right up 10,10 1', 'put 1,2']); assert.equal(got.race, true); assert.deepEqual(got.elsewhere, [false, false, true]);
});
test('keys go to the one app only, and a click only where the thing itself is', () => {
  const acting = code.slice(code.indexOf('// MARK: Acting'), code.indexOf('// MARK: Staying')).replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(acting, /NSAppleScript|NSPasteboard|URLSession|Process\(/); assert.equal(acting.match(/keyboardEventSource/g).length, 4); assert.match(acting, /var close: [^\n]*virtualKey: 53,[^\n]*postToPid\(pid\)/, 'the fourth is only Escape, for a menu that is still open when an app goes back'); assert.match(acting, /event\.postToPid\(pid\)/);
  const part = (from, to) => acting.slice(acting.indexOf(from), acting.indexOf(to)); assert.match(part('private func middle(', 'func click('), /isIn\(hit, thing\.element\) else \{ return nil \}/);
  for (const body of [part('func click(', 'func drag(_ thing'), part('func drag(_ thing', 'func state(')]) { // each looks before it presses
    const down = body.indexOf('mouse.down('); assert.ok(down > 0); for (const look of ['bring(window)', 'middle(thing)', 'if isBusy { return "person" }', 'has(window)']) assert.ok(body.indexOf(look) > 0 && body.indexOf(look) < down, look);
  }
  assert.match(acting, /leave = \{ mouse\.end\(\); before\(\) \}/); assert.match(acting, /\(mouse \|\| twice\) && !ticks/);
});

/* ---------------- "serve": one reader that stays ---------------- */

test('lines that come in pieces are put together, and what is no JSON is left out', { skip }, () => {
  assert.deepEqual(run({ pieces: ['{"n":1,"do":"st', 'op"}\n{"n":2}\n{"n"', ':3}\nnonsense\n[1]\n{"text":"ä\\n"}\n'] }).lines, [[], [{ n: 1, do: 'stop' }, { n: 2 }], [{ n: 3 }, { text: 'ä\n' }]]);
});
test('an app stands still a moment after its last change, and gets longer to begin after a step', { skip }, () => {
  assert.deepEqual(run({ settled: [[10, 9.9, 9.95, 9.95], [10, 9.8, 9.89, 9.89], [10, 9.8, 9.89, 5], [10, 9.6, 9.65, 5], [10, 9.6, 9.95, 5], [10, 9.8, 5, 5], [10, 9.6, 5, 5], [10, -1, 3, -1]] }).settled, [false, true, false, true, false, false, true, true]);
});
test('a thing is known again by its words and those beside it, whatever was typed or ticked meanwhile', { skip }, () => {
  const line = (words, v, more = {}) => box('Table', {}, box('Row', {}, use('CheckBox', { id: 1, v }), text(words), use('Button', { id: 2, d: 'Delete', ...more })), box('Row', {}, use('CheckBox', { id: 3, v: '0' }), text('Tea')));
  const [off, on, other] = run({ signs: [line('Milk', '0'), line('Milk', '1'), line('Bread', '0')] }).signs;
  assert.deepEqual(off, on); assert.notDeepEqual(off[0], other[0]); assert.notDeepEqual(off[1], other[1], 'the button of another row that has the same name');
  const [a, b, c, d] = run({ signs: [box('Group', {}, use('TextField', { d: 'Title', v: 'old' })), box('Group', {}, use('TextField', { d: 'Title', v: 'new' })), box('Group', {}, use('TextArea', { v: 'one' })), box('Group', {}, use('TextArea', { v: 'two' }))] }).signs;
  assert.deepEqual(a, b); assert.notDeepEqual(c, d, 'a box that has no name but its text');
});
test('places are parts of the window, and a place outside of it is none', { skip }, () => {
  const { parts, points } = run({}); assert.deepEqual(parts, [[0.25, 0.25, 0.25, 0.1], [0.25, 0, 0.75, 1]]); assert.deepEqual(points, ['300,150', '100,50', '499,249', 'none', 'none', 'none']);
});
test('a step can be a click on a place or words for whatever has the keyboard', { skip }, () => {
  const { steps } = run({ steps: ['[{"do":"write","text":"Hi"}]', '[{"do":"click","x":0.5,"y":0.25,"twice":true,"right":true}]'] }); assert.deepEqual(steps[0][0].slice(0, 5), ['write', '', '', 0, 'Hi']); assert.equal(steps[1][0][0], 'click'); assert.equal(steps[1][0][10], true);
});
test('what is never touched stays so for the reader that stays', { skip }, () => {
  assert.deepEqual(run({ apps: ['com.1password.1password', 'local.manifest.board', 'com.apple.Terminal', 'com.apple.systempreferences', 'com.apple.installer', 'com.ledger.live', '', 'org.example.notes'] }).apps, ['never', 'never', '', '', 'not here', 'not here', 'no app', '']);
  const pages = ['https://example.com/passwords', 'https://passwords.google.com/', 'chrome://settings/passwords', 'chrome://password-manager/passwords', 'chrome://settings/payments', 'chrome://settings/autofill', 'chrome-extension://abc/popup.html', 'about:logins', 'about:blank', 'chrome://newtab/', 'chrome://history/', 'chrome://bookmarks/', 'chrome://settings/', 'chrome://settings/appearance'];
  assert.deepEqual(run({ pages }).pages, [false, true, true, true, true, true, true, true, false, false, false, false, false, false], 'of a browser only what holds a secret is left out');
  assert.deepEqual(run({ addresses: ['javascript:alert(1)', ' Java\u200bScript:x', 'java\tscript:x', 'data:text/html,x', 'file:///etc/hosts', 'chrome://settings', 'example.com/a', 'https://example.com', 'what is data: like', 'hiking boots'] }).addresses, [true, true, true, true, true, true, false, false, false, false], 'a script is never confirmed in the address bar');
});
test('a stop ends what came before it and nothing after, and lets the button go where it went down', { skip }, () => {
  const got = run({}); assert.deepEqual(got.jobs, [false, true, true, false, true]);
  assert.deepEqual(got['let go'], { sent: ['down 10,10 1', 'drag 130,70 1', 'drag 10,10 1', 'up 10,10 1', 'put 1,2'], good: [true, true, true, false, false, false] });
  assert.deepEqual(got.record, [[248, 248, 13, 4, 1, 1, 0, 0], [248, 248, 1, 4, 1, 0, 16, 255]]);
});
test('with the number of a window, only that one, what a step opened and the dialogs are used', { skip }, () => {
  const before = [5, 7], highest = 90, chosen = (...all) => run({ chosen: [{ all, card: 5, before, highest }] }).chosen[0];
  assert.deepEqual(chosen({ n: 7 }, { n: 5 }), [5], 'not the one that has the keyboard'); assert.deepEqual(chosen({ n: 7 }, { n: 5 }, { n: 6, dialog: 1 }), [5, 6]);
  assert.deepEqual(chosen({ n: 7 }, { n: 91, since: 1 }, { n: 5 }, { n: 95, since: 9 }), [95, 91, 5], 'the newest first');
  assert.deepEqual(chosen({ n: 91 }, { n: 92, since: 40 }, { n: 5 }), [5], 'what the person opens meanwhile is theirs');
  assert.deepEqual(chosen({ n: 40, since: 1 }, { n: 5 }), [5], 'one from another desktop is not new'); assert.deepEqual(chosen({ n: 40, since: 1, told: 1 }, { n: 5 }), [40, 5], 'but one that the app kept ready and opened now');
  assert.deepEqual(chosen({ n: 7 }, { n: 91, since: 1 }, { n: 6, dialog: 1 }), [], 'nothing without the window of the card');
});
test('nothing is written while a button or a tick box has the keyboard, because a space would press it', { skip }, () => {
  assert.deepEqual(run({ roles: ['AXButton', 'AXCheckBox', 'AXLink', 'AXTextField', 'AXTextArea', 'AXGroup', 'AXWebArea', 'AXOutline'] }).roles, [true, true, true, false, false, false, false, false]);
  const write = code.slice(code.lastIndexOf('func write('), code.lastIndexOf('private func unseen(')); assert.ok(write.indexOf('isPressed(bySpace') > 0 && write.indexOf('isPressed(bySpace') < write.indexOf('keys(text'));
});
test('after the command for something new, the next words wait for its window', { skip }, () => {
  assert.deepEqual(run({}).new, [true, false, false], 'by its shortcut, which is the same in every language');
  const act = code.slice(code.indexOf('private func act('), code.indexOf('private func say(_ seat')); const wait = act.slice(act.indexOf('if bad2 == nil, reach.asksNew')); assert.match(wait, /^.*\n.*\n\s+if soon\(1\.5, \{ seat\.hasNew\(\).*look\(\)/, 'it waits, and then looks');
  assert.match(act, /if seat\.hasNew\(\) \{ look\(\) \}; return near\(\)\.first/, 'and any other window that came is seen before the next step'); assert.equal(code.split('asksNew = ').length, 5, 'from the keyboard, also in front, and from the menu');
});
test('the terminal inside another app is known, and Return there waits for a yes', { skip }, () => {
  assert.deepEqual(run({}).terminal, [true, false, false]); assert.deepEqual(run({}).runs, [true, true, true, false, false, false], 'every way to end a line, only there, and not once it was allowed');
  for (const [from, to] of [['final class Hands', '// MARK: Staying'], ['// MARK: Staying', '// MARK: Starting']]) { const part = code.slice(code.indexOf(from), code.indexOf(to)); const key = part.slice(part.search(/func key\(_ step: Step/)); assert.ok(key.indexOf('return "runs"') > 0 && key.indexOf('return "runs"') < key.indexOf('flags(step.with)'), from); }
  assert.equal(code.split('return "one line"').length, 4, 'and several lines at once are never written there');
});
test('letters wait for the box in which something new gets its name, and never go to the list around it', { skip }, () => {
  assert.deepEqual(run({}).listing, [true, true, true, false, false, false]);
  const write = code.slice(code.lastIndexOf('func write('), code.lastIndexOf('private func unseen(')); const wait = write.indexOf('isListing(role())'); assert.ok(wait > 0 && wait < write.indexOf('keys(text')); assert.match(write.slice(wait, write.indexOf('keys(text')), /awake\(\) - since >= 0\.\d+/, 'the box has to be there for a moment');
});
test('a control that cannot be used now is told apart, and plain words are not', { skip }, () => { assert.deepEqual(run({}).greyed, [true, false, false, false]); });
test('an app is found among what runs now, not only in the list that macOS keeps', { skip }, () => { assert.deepEqual(run({}).running, [true, true, false]); assert.doesNotMatch(code.slice(code.indexOf('final class Desk')), /runningApplications\(withBundleIdentifier/); });
test('a window counts as unseen only when others cover all of it', { skip }, () => { assert.deepEqual(run({}).unseen, [false, true, true, false]); });
test('an app that comes forward when it hears that it is in use is not told, and takes the mouse and the letters of a box all the same', { skip }, () => {
  assert.deepEqual(run({}).leaps, [true, true, false, false]); const part = (from, to) => code.slice(code.indexOf(from), code.indexOf(to, code.indexOf(from)));
  const give = part('func give(', 'func rest('); assert.ok(give.indexOf('if leaps { return false }') > 0 && give.indexOf('if leaps { return false }') < give.indexOf('post(who'), 'before the first record');
  assert.deepEqual(run({}).learnt, [['org.example.one', 'org.example.two'], [true, false]], 'one that was noticed is kept, once');
  assert.ok(give.indexOf('NSWorkspace.shared.frontmostApplication') < give.indexOf('post(who'), 'what was in front is known before it is told');
  const prove = part('func prove()', 'static func isOver('); assert.match(prove, /untouched\(\) < awake\(\) - from \{ [^\n]*return \}.*\n\s+if came \{ leaps = true/, 'only by itself, a second time, and not while the person does something');
  const reach = part('final class Reach', 'struct Trace'); assert.equal(reach.split('takesMouse(').length + reach.split('map(seat.takesMouse)').length, 6, 'the mouse and the wheel, everywhere');
  const type = part('func type(_ given: String, add: Bool, into thing: Thing, _ window: Window, look', 'private func caret('); assert.equal(type.split('hand.put(').length, 4); assert.match(type, /!thing\.web && !seat\.leaps \{ if let done = hand\.put/); assert.match(type, /if !seat\.leaps \{ how = "ax"/, 'such a box only looks as if it took what is put into it');
  const key = reach.slice(reach.indexOf('func key(_ step')); assert.match(key, /!seat\.isFront && box\(in: window\) != nil; guard straight \|\| seat\.give/); assert.match(key, /!straight, step\.with\.contains\("cmd"\), let item/, 'in a box a shortcut is for the box');
});
test('what came of a step is also seen in a window that says little, and a command that it only seems to take is not called done', { skip }, () => {
  const trace = code.slice(code.indexOf('if seat.leaps { // its clips'), code.indexOf('Of a page, what lies around')); assert.match(trace, /value\(window\.element, kAXChildrenAttribute\).*!window\.hidden\.contains.*frame\(it\).*!boxes\.contains/, 'the place and the length of every clip as it is now, and nothing of a box or a secret'); assert.match(code, /soon\(seat\.leaps \? 1 : /, 'its clips move a moment after they are let go');
  const pick = code.slice(code.indexOf('func pick(_ path: [String]'), code.indexOf('/// A place without a name')); assert.ok(pick.indexOf('Trace(seat, window, nil) : nil') > 0 && pick.indexOf('Trace(seat, window, nil) : nil') < pick.indexOf('kAXPressAction')); assert.match(pick, /Trace\(seat, window, nil\) != was \}\) \{ return \("no keyboard", nil\) \}/);
});
test('an app that draws itself also tells where its things lie, and their names come without the class before them', { skip }, () => {
  const got = run({}); assert.deepEqual(got.unclassed, ['Two', 'AB:c', 'TODO: call', 'Note: x', 'HTTP://a.b', 'AB2:x', 'One', 'VE:', '10:30']);
  const [own, usual] = got.dressed; assert.equal(own.t, 'AB:film', 'the title of the window stays'); assert.equal(own.f, undefined);
  assert.deepEqual(own.k.map(k => [k.p, k.n, k.f]), [['Two', 0, [0.1, 0.1, 0.25, 0.2]], ['Two', 1, [0.9, 0.9, 0.1, 0.1]], [undefined, undefined, undefined], ['title', 0, [0.1, 0.1, 0.25, 0.2]], [undefined, undefined, undefined]], 'cut to the window, and none outside of it');
  assert.equal(own.k[3].v, 'AB:c', 'what somebody wrote is not touched'); assert.doesNotMatch(JSON.stringify(usual), /"f":/); assert.deepEqual([usual.k[0].d, usual.k[3].p], ['MTLSTextP:Two', 'VEBox:title'], 'an ordinary app says what it always said');
  assert.equal(got.signed[0], got.signed[1], 'and it is known again by its new name');
});
test('a clip put on another one of its row is taken and let go by the same end of both', { skip }, () => {
  assert.deepEqual(run({}).grips, [[520, 200], [290, 610], [], []]);
});
test('nothing is pressed while an app says that all its buttons lie in one place', { skip }, () => {
  assert.deepEqual(run({}).piled, [true, false, false]); const reach = code.slice(code.indexOf('final class Reach')), middle = reach.slice(reach.indexOf('private func middle('), reach.indexOf('private func click(_ thing')); assert.ok(middle.indexOf('isPiled(') > 0 && middle.indexOf('isPiled(') < middle.indexOf('let point = '));
  const see = code.slice(code.indexOf('private func see('), code.indexOf('private func belonging(')); assert.ok(see.indexOf('where isMoving()') > 0 && see.indexOf('where isMoving()') < see.indexOf('seat.base = all'), 'and no such place is told');
});
test('the real pointer does one gesture, and lets go once and for all when the person touches the Mac or it is stopped', { skip }, () => {
  const got = run({}), of = (all, ...keys) => all.map(one => keys.map(k => one[k])); assert.deepEqual(got.drives, [true, false, false], 'only when the board says so');
  assert.deepEqual(of(got.borrowed, 'bad', 'downs', 'ups', 'wheel'), [['', 1, 1, 0], ['', 2, 2, 0], ['', 1, 1, 0], ['', 0, 0, 0], ['', 0, 0, 8], ['', 1, 1, 0], ['', 1, 1, 0]]);
  assert.deepEqual(got.borrowed[0].first, ['move 10,10', 'down 10,10', 'up 10,10']); assert.deepEqual(got.borrowed[5].last, ['drag 130,70', 'up 130,70']); assert.deepEqual(got.borrowed[6].last, ['drag 130,70', 'up 130,70']);
  assert.deepEqual(of(got['given up'], 'bad', 'downs', 'ups'), [['person', 1, 1], ['person', 1, 1], ['person', 1, 1], ['gone', 1, 1], ['stopped', 1, 1], ['stopped', 1, 1]]);
  for (const one of got['given up'].slice(3, 5)) assert.deepEqual(one.last, ['drag 10,10', 'up 10,10'], 'it is let go where it went down, so nothing is dropped');
  assert.deepEqual(got['given up'].slice(0, 3).map(one => one.last), [['up 10,10', 'put 700,700'], ['up 10,10', 'put 1,2'], ['up 10,10', 'put 1,2']], 'and the pointer is where the person has it'); assert.deepEqual(got['given up'][5].last, ['up 10,10', 'put 1,2']);
  assert.deepEqual(of(got['not begun'], 'bad', 'count'), [['person', 0], ['person', 0], ['person', 0], ['gone', 0], ['stopped', 0]], 'then nothing is sent at all'); assert.deepEqual(of(got['let go early'], 'bad', 'downs', 'ups'), [['person', 1, 1], ['person', 1, 1], ['stopped', 1, 1], ['stopped', 1, 1]]);
});
test('for several steps in front the app comes forward once, and what was there before comes back', { skip }, () => {
  const got = run({}).stage; assert.deepEqual(got.two, ['forward 2', 'back to 1 from 2', 'now 1']); assert.deepEqual(got.back, got.two, 'at once when the board says so, long before the time is up'); assert.deepEqual(got.stays, ['forward 2', 'now 2']);
  assert.deepEqual(got['in the middle'], ['back to 1 from 2', 'now 1'], 'a step that is under way is not cut off by it, and after it nothing stays'); assert.deepEqual(got['other problem'], ['forward 2', 'now 2']);
  for (const way of ['person', 'stopped']) assert.deepEqual(got[way], got.two); assert.deepEqual(got['two apps'], ['forward 2', 'forward 3', 'back to 1 from 3', 'now 1']); assert.deepEqual(got['there and home'], ['forward 2', 'forward 1', 'now 1']);
});
test('whoever turned to another app meanwhile keeps that, and an app that quit is not brought back', { skip }, () => {
  const got = run({}).stage; for (const way of ['turned', 'holds']) assert.deepEqual(got[way], ['forward 2', 'now 3']); assert.deepEqual(got.quit, ['forward 2', 'now 0']);
  assert.deepEqual(got['turned, then a step'], ['forward 2', 'forward 2', 'back to 3 from 2', 'now 3']); assert.deepEqual(got.theirs, ['now 2'], 'it was theirs before');
});
test('a menu that is still open in front is closed first, and the reader that ends leaves nothing behind', { skip }, () => {
  const got = run({}).stage; assert.deepEqual(got.menu, ['forward 2', 'escape 2', 'back to 1 from 2', 'now 1']); assert.deepEqual(got['menu, turned'], ['forward 2', 'now 3'], 'no key goes anywhere when somebody else is in front');
  assert.deepEqual(got.ends, got.menu); assert.deepEqual(got['ends in the middle'], ['back to 1 from 2', 'now 1']);
});
test('a menu of the Mac opens only in front, and a step that was surely not heard says so', () => {
  const part = (from, to) => code.slice(code.indexOf(from), code.indexOf(to, code.indexOf(from))), reach = code.slice(code.indexOf('final class Reach')), of = (from, to) => reach.slice(reach.indexOf(from), reach.indexOf(to, reach.indexOf(from)));
  for (const from of ['private func lifts(', 'private func choice(', 'private func liftedBy(']) assert.match(of(from, '\n    }'), /stage\.holds\(seat\.pid\)/, from); assert.match(of('func click(_ step', '\n    }'), /!stage\.holds\(seat\.pid\) \{ return "front" \}/);
  const key = of('func key(_ step', '\n    }'), pick = of('func pick(', '\n    }'); assert.match(key, /if card \{ isIgnored = !seat\.isFront; return "no keyboard" \}/); assert.ok(key.indexOf('isIgnored') < key.indexOf('ask(') && key.indexOf('isIgnored') < key.indexOf('key(code'), 'before anything is sent');
  assert.ok(pick.indexOf('isIgnored = true; return') > 0 && pick.indexOf('isIgnored = true') < pick.indexOf('ask(item')); assert.match(pick, /item\.with & 8 == 0/); assert.equal(reach.split('isIgnored = ').length, 4, 'nowhere else: it may have been taken');
  assert.ok(pick.indexOf('if drive {') > pick.indexOf('return (nil, names(level))') && pick.indexOf('if drive {') < pick.indexOf('"secret"'), 'only for a command, and then with all that bars it');
  assert.match(part('func hear(_ said', 'func work('), /case "back": stage\.back\(\)\n/, 'without an answer'); assert.match(part('func borrow(', '\n    }'), /stage\.take\(pid\)/); assert.equal(code.split('stage.take(').length, 2, 'only for a step that says drive');
});
test('a step in front is barred by all that bars it behind, and is never chosen by the reader', () => {
  const part = (from, to) => code.slice(code.indexOf(from), code.indexOf(to, code.indexOf(from))), drive = part('func drive(_ step: Step', 'private func tap(_ step'), tap = part('private func tap(_ step', 'What is cheap to ask');
  assert.ok(drive.indexOf('return front(window)') > drive.indexOf('return "secret"') && drive.indexOf('return "secret"') > 0); assert.equal(code.split('hand.borrow(').length, 2); assert.match(drive, /isBarred\(place, window\).*self\.hand\.isOnTop\(place, aim\.number\) \}\) else \{ return "gone" \}/); assert.ok(drive.indexOf('isBarred(') < drive.indexOf('hand.steer('), 'asked once the window is there');
  assert.match(tap, /guard isFree/); assert.match(tap, /IsSecureEventInputEnabled/); assert.match(tap, /return "runs"/); assert.match(tap, /isBadAddress/); assert.match(tap, /asksForSecret/); assert.equal(code.split('reach.drive(').length, 3); assert.equal(code.split('case _ where step.drive: ').length, 3); assert.equal(code.split('s["drive"]').length, 2, 'only the step says so');
  assert.match(part('func leave() -> Never', 'func hear('), /mouse\.end\(\); keying\.lock\(\); stage\.leave\(\)/, 'no key and no button is down when the reader ends');
});
test('a window beneath the board is never brought forward, and the real pointer is never used for it', () => {
  const staying = code.slice(code.indexOf('// MARK: Staying'), code.indexOf('// MARK: Starting')).replace(/^\s*\/\/.*$/gm, ''); assert.doesNotMatch(staying, /cghidEventTap|CGWarpMouseCursorPosition|NSAppleScript|NSPasteboard|URLSession|Process\(|activate\(/);
  const raises = [...staying.matchAll(/kAXRaiseAction/g)]; assert.equal(raises.length, 1); assert.match(staying, /front != seat\.pid, let its = element\(AXUIElementCreateApplication\(front\)/); // only the person's own window, back to where it was
  for (const by of staying.matchAll(/how = "front"/g)) assert.match(staying.slice(Math.max(0, by.index - 330), by.index), /if card/, 'only when it is no card');
  const click = staying.slice(staying.indexOf('func click(_ step: Step'), staying.indexOf('func drag(_ thing')); assert.ok(click.indexOf('isBarred(place, window)') > 0 && click.indexOf('isBarred(place, window)') < click.indexOf('click(place'));
  const write = staying.slice(staying.indexOf('func write('), staying.indexOf('func key(_ step')); assert.ok(write.indexOf('guard isFree') > 0 && write.indexOf('guard isFree') < write.indexOf('keys(text')); assert.match(write, /!isSecret\(\$0\)/);
  // A choice in a page would open a menu of the Mac above the board: it only gets the keyboard, whichever way it is reached.
  const part = (from, to) => staying.slice(staying.indexOf(from), staying.indexOf(to)); const press = part('func press(', 'private func takeFocus('); assert.ok(press.indexOf('choice(around:') > 0 && press.indexOf('choice(around:') < press.indexOf('kAXPressAction'));
  assert.ok(click.indexOf('choice(around:') > 0 && click.indexOf('choice(around:') < click.indexOf('click(place')); assert.match(part('func key(_ step', 'func click(_ step: Step'), /\["up", "down", "space"\]\.contains\(step\.key\) && choice\(around: now\) != nil/);
});
test('it says hello, answers in order, and is gone when the line is closed', { skip }, async () => {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'mr-')), program = path.join(at, 'reader'), place = path.join(at, 's');
  try {
    const built = spawnSync('xcrun', ['swiftc', '-swift-version', '5', '-target', 'arm64-apple-macosx14.0', '-o', program, path.join(import.meta.dirname, '..', 'app', 'Reader.swift')], { encoding: 'utf8' }); assert.equal(built.status, 0, built.stderr); assert.doesNotMatch(built.stderr, /warning:/);
    fs.writeFileSync(path.join(at, 'file'), ''); assert.equal(spawnSync(program, ['serve', '--to', path.join(at, 'file')], { timeout: 10_000 }).status, 1, 'only to a socket');
    const heard = []; let line, more; const next = async count => { while (heard.length < count) await new Promise(ok => { more = ok; }); };
    const server = net.createServer(c => { line = c; let rest = ''; c.on('data', d => { rest += d; const all = rest.split('\n'); rest = all.pop(); heard.push(...all.map(l => JSON.parse(l))); more?.(); }); }); await new Promise(ok => server.listen(place, ok));
    const reader = spawn(program, ['serve', '--to', place]), ended = new Promise(ok => reader.on('exit', ok)), late = setTimeout(() => reader.kill('SIGKILL'), 20_000); await next(1);
    assert.equal(heard[0].hello, 2); assert.equal(typeof heard[0].allowed, 'boolean');
    line.write('{"n":1,"do":"warm","app":"local.manifest.board"}\n{"n":2,"do":"dance"}\n{"n":3,"do":"stop"}\n'); await next(4);
    assert.deepEqual(heard.slice(1), [{ n: 1, ok: false, problem: 'never' }, { n: 2, ok: false, problem: 'unknown' }, { n: 3, ok: true }]);
    line.write('{"n":4,"do":"see","app":"com.apple.installer"}\n{"n":5,"do":"act","app":"org.example.nobody","window":4000000000,"step":{"do":"press"}}\n'); await next(6);
    assert.deepEqual(heard.slice(4).map(({ n, ok, problem }) => [n, ok, problem]), [[4, false, 'not here'], [5, false, heard[0].allowed ? 'not open' : 'not allowed']]);
    line.end(); assert.equal(await ended, 0); clearTimeout(late); server.close();
  } finally { fs.rmSync(at, { recursive: true, force: true }); }
});
