// Doing things in an app: what gets which name, which thing a step means after the list has moved, and what a step may say. Nothing here asks an app
// anything, presses or types: a test that runs in a terminal would do it with the terminal's own permission.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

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
    for tree in trees { let part = Part(tree); part.call(); done.append(part.mark(count) { at, name, nth, near in
        var from: Part?; func look(_ p: Part) { if p.at == at { from = p }; p.kids.forEach(look) }; look(part)
        all.append(Thing(role: "AX" + from!.role, name: name, nth: nth, types: from!.types, element: AXUIElementCreateApplication(pid_t(900_000 + at)), near: near)) // stands for a thing; it is never asked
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
if let texts = given2["steps"] as? [String] { out["steps"] = texts.map { t -> Any in stepsIn(t).map { $0.map { [$0.act, $0.role, $0.name, $0.nth, $0.text, $0.add, $0.key, $0.with, $0.way] as [Any] } } ?? "bad" } }
if let keys = given2["keys"] as? [String] { out["keys"] = keys.map { keyCode($0) == nil ? 0 : 1 }; out["cmd"] = flags(["cmd", "shift"]) == [.maskCommand, .maskShift] && flags(["x"]) == [] }
out["took"] = [Hands.took("Hello\\u{200B} you ", "", "Hello you", add: false), Hands.took("Hello", "Hello", "Hello you", add: false), Hands.took("a b", "a", "b", add: true), Hands.took("a b", "a b", "b", add: true)]
out["person"] = [isPerson(idle: 0.2, sinceOwn: 100), isPerson(idle: 0.2, sinceOwn: 0.2), isPerson(idle: 0.1, sinceOwn: 0.5), isPerson(idle: 2, sinceOwn: 100)]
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
  const got = run({ steps: ['[]', '{', '[{"do":"type","role":"AXTextField","name":"Title","nth":2,"text":"a","add":true}]', '[{"do":"key","key":"Return","with":["cmd"]}]', JSON.stringify(Array(41).fill({ do: 'wait' }))], keys: ['return', 'pageup', 'a', '7', '', 'f5', 'ab', 'é'] });
  assert.deepEqual(got.steps, [[], 'bad', [['type', 'AXTextField', 'Title', 2, 'a', true, '', [], '']], [['key', '', '', 0, '', false, 'return', ['cmd'], '']], 'bad']);
  assert.deepEqual(got.keys, [1, 1, 1, 1, 0, 0, 0, 0]); assert.equal(got.cmd, true);
  assert.deepEqual(got.took, [true, false, true, false]); assert.deepEqual(got.person, [true, false, true, false]);
});
test('keys go to the one app only, and a click only where the thing itself is', () => {
  const acting = code.slice(code.indexOf('// MARK: Acting'), code.indexOf('// MARK: Starting')).replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(acting, /NSAppleScript|NSPasteboard|URLSession|Process\(/); assert.equal(acting.match(/keyboardEventSource/g).length, 2); assert.match(acting, /event\.postToPid\(pid\)/);
  const click = acting.slice(acting.indexOf('func click('), acting.indexOf('private func state(')); assert.ok(click.indexOf('isIn(hit, thing.element)') < click.indexOf('.post(tap:')); assert.match(click, /if isBusy \{ return "person" \}/);
});
