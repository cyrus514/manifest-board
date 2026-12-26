// Doing things in the person's apps. The app and the reader are made up, so nothing real is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHands, deedOf, handStep, mustAsk, planIn, wire } from '../server/hands.mjs';
import { createScreen } from '../server/screen.mjs';
import { parseAll } from '../web/js/command/parse.js';
import { yesOrNo } from '../web/js/command/hands.js';
import { emptyBoard } from '../web/js/shared/ops.js';

const APPS = [{ name: 'Notion', id: 'x.notion' }];
/** A to-do list with a box to type in, a message box and buttons, as Manifest Reader shows it with `act`. */
function madeUp({ allowed = true, refuses = () => null } = {}) {
  const app = { tasks: [['Buy milk', false], ['Call Ada', false], ['Pay rent', true]], typed: '', sent: [], gone: [], steps: [], calls: [], allowed };
  const node = (r, p, more = {}) => ({ r, t: p, p, n: 0, ...more });
  const tree = () => ({ r: 'Window', t: 'Home', k: [{ r: 'Heading', t: 'Tasks' }, ...app.tasks.map(([name, on]) => node('CheckBox', name, { v: on ? '1' : '0' })), node('TextArea', 'Write a message', { a: 'type', v: app.typed }), node('Button', 'Send'), node('Button', 'Delete list'), node('Button', 'Buy now'), node('Group', 'Open the calendar')] });
  const carry = (s) => {
    const problem = refuses(s, app); if (problem) return { ok: false, problem }; app.steps.push(s);
    if (s.do === 'press') { const task = app.tasks.find(([name]) => name === s.name); if (task) task[1] = !task[1]; else if (s.name === 'Send') { app.sent.push(app.typed); app.typed = ''; } else if (s.name === 'Delete list') { app.gone.push('list'); app.tasks = []; } else if (s.name !== 'Buy now' && s.name !== 'Open the calendar') return { ok: false, problem: 'gone' }; }
    if (s.do === 'type') app.typed = s.add ? app.typed + s.text : s.text; if (s.do === 'key' && s.key === 'return') { app.sent.push(app.typed); app.typed = ''; } return { ok: true };
  };
  const room = mkdtempSync(join(tmpdir(), 'manifest-hands-'));
  const screen = createScreen({ dataDir: room, reader: '/made/up.app', apps: async () => APPS, ask: async (_, __, args) => {
    app.calls.push(args); if (args[0] === 'ask') return { allowed: app.allowed }; if (!app.allowed) return { ok: false, problem: 'not allowed' };
    const steps = args[0] === 'act' ? JSON.parse(args[args.indexOf('--steps') + 1]) : []; const did = []; for (const s of steps) { did.push(carry(s)); if (!did.at(-1).ok) break; } return { ok: true, app: 'Notion', id: 'x.notion', did, windows: [{ title: 'Home', tree: tree() }] };
  } });
  return { app, screen, room };
}
/** `answers`: what Claude says each time, or a function of what it was shown. */
async function doing(answers, { said = '', task = said, mode = 'ask', card = null, reply = null, ...more } = {}) {
  const made = madeUp(more); if (more.on !== false) { made.screen.turnOn(); for (let i = 0; i < 100 && made.screen.state().asking; i += 1) await new Promise((ok) => setTimeout(ok, 2)); } const seen = []; const states = []; let n = 0;
  const hands = createHands({ screen: made.screen, mode: () => mode, cardOf: () => card, waits: { ask: 60, look: 1 }, onChange: (list) => { states.push(list.at(-1)); if (list.at(-1).state === 'asking' && reply !== null) setImmediate(() => hands.answer(list.at(-1).id, reply)); }, ask: async (_, input) => { seen.push(input); const a = answers[Math.min(n, answers.length - 1)]; n += 1; return typeof a === 'function' ? a(input, hands) : a; } });
  const first = hands.start({ app: 'Notion', task, said }); for (let i = 0; i < 400 && hands.busy(); i += 1) await new Promise((ok) => setTimeout(ok, 5)); await new Promise((ok) => setImmediate(ok));
  rmSync(made.room, { recursive: true, force: true }); return { ...made.app, seen, states, first, end: hands.list().at(-1), asked: states.filter((s) => s.state === 'asking').map((s) => s.question) };
}
const no = (input, words) => Number(input.match(new RegExp(`#(\\d+): ${words}`))?.[1]);

test('it ticks what was meant, sees that it worked and says what it did', async () => {
  const r = await doing([(i) => ({ steps: [{ press: no(i, 'Buy milk') }, { press: no(i, 'Call Ada') }], say: 'Ticking two tasks' }), { done: 'Marked Buy milk and Call Ada as done' }], { said: 'mark these tasks as done' });
  assert.deepEqual(r.tasks, [['Buy milk', true], ['Call Ada', true], ['Pay rent', true]]); assert.deepEqual([r.end.state, r.end.say], ['done', 'Marked Buy milk and Call Ada as done']); assert.deepEqual(r.asked, []); assert.ok(r.states.some((s) => s.say === 'Ticking two tasks'));
  assert.match(r.seen[0], /tick box #\d+: Pay rent, on/, 'what is done already is shown as done'); assert.match(r.seen[0], /thing #\d+: Open the calendar/, 'also what is no button can be pressed'); assert.match(r.seen[0], /text box #\d+: Write a message/); assert.match(r.seen[1], /What you did so far:\n1\. pressed "Buy milk", then pressed "Call Ada"/);
  assert.deepEqual(r.steps[0], { do: 'press', role: 'AXCheckBox', name: 'Buy milk', nth: 0 }); assert.deepEqual(r.calls.filter((c) => c[0] === 'act').map((c) => c.slice(0, 3)), [['act', '--app', 'x.notion'], ['act', '--app', 'x.notion']]);
});

test('before it sends or deletes it asks, unless they said just that; before it pays it always asks', async () => {
  const send = [(i) => ({ steps: [{ type: no(i, 'Write a message'), text: 'I am coming' }, { press: no(i, 'Send'), final: true }], say: 'Writing' }), (i) => ((i.match(/pressed "Send"/)) ? { done: 'Sent it' } : { steps: [{ press: no(i, 'Send'), final: true }] })];
  const yes = await doing(send, { said: 'say that I am coming', reply: true }); assert.deepEqual([yes.sent, yes.asked], [['I am coming'], ['Press “Send” in Notion?']]); assert.equal(yes.end.state, 'done');
  const nope = await doing(send, { said: 'say that I am coming', reply: false }); assert.deepEqual([nope.sent, nope.end.state, nope.typed], [[], 'stopped', 'I am coming']); assert.match(nope.end.say, /not done in Notion/);
  const nobody = await doing(send, { said: 'say that I am coming' }); assert.deepEqual([nobody.sent, nobody.end.state], [[], 'stopped'], 'nobody there is a no');
  const told = await doing(send, { said: 'send a message that I am coming' }); assert.deepEqual([told.sent, told.asked], [['I am coming'], []]); const free = await doing(send, { said: 'say that I am coming', mode: 'free' }); assert.deepEqual([free.sent.length, free.asked], [1, []]);
  const buy = [(i) => (/pressed "Buy now"/.test(i) ? { done: 'Bought it' } : { steps: [{ press: no(i, 'Buy now') }] })]; for (const mode of ['ask', 'free']) assert.deepEqual((await doing(buy, { said: 'buy it now, pay for it', mode, reply: true })).asked, ['Press “Buy now” in Notion? That can cost money']);
  // What was asked by Claude's words only, and not by the person's, is no permission.
  assert.equal((await doing([(i) => ({ steps: [{ press: no(i, 'Delete list') }] })], { said: 'tidy up my tasks', task: 'delete the list', reply: false })).gone.length, 0);
});

test('Return after writing a message counts as sending, a task called "Pay rent" does not count as paying', () => {
  const box = { name: 'Message Ada', role: 'AXTextArea', types: true }; const typed = { do: 'type', thing: box }; const enter = { do: 'key', key: 'return' };
  assert.equal(deedOf(enter, typed), 'send'); assert.equal(deedOf(enter, { do: 'type', thing: { name: 'Add a task' } }), null); assert.equal(deedOf({ ...enter, with: ['cmd'] }), 'send'); assert.equal(deedOf({ do: 'key', key: 'q', with: ['cmd'] }), 'delete');
  const press = (role, name, more) => deedOf({ do: 'press', thing: { role, name }, ...more });
  assert.deepEqual([press('AXCheckBox', 'Pay rent'), press('AXRow', 'Delete old mails'), press('AXButton', 'Pay'), press('AXButton', 'Delete'), press('AXMenuItem', 'Move to Trash'), press('AXButton', 'Sign out'), press('AXButton', 'Next'), press('AXLink', 'How to send large files to somebody by mail'), press('AXButton', 'Go', { final: true })], [null, null, 'pay', 'delete', 'delete', 'account', null, null, 'account']);
  const ask = (kind, said, more = {}) => mustAsk(kind, { do: 'press', thing: { name: kind === 'account' ? 'Accept' : 'x' } }, { said, ...more });
  assert.deepEqual([ask('delete', 'get rid of the first one'), ask('delete', 'archive it'), ask('send', 'reply that I am in'), ask('account', 'accept the invitation'), ask('account', 'open it'), ask('pay', 'pay it'), ask('delete', 'x', { granted: new Set(['delete']) }), ask(null, 'x')], [false, true, false, false, true, true, false, false]);
});

test('what cannot be done is not done and said', async () => {
  const things = [{ role: 'AXButton', name: 'Go', nth: 0, types: false }, { role: 'AXTextField', name: 'Search', nth: 2, types: true }];
  assert.deepEqual(wire(handStep({ type: '#2', text: 'milk', add: true }, things)), { do: 'type', role: 'AXTextField', name: 'Search', nth: 2, text: 'milk', add: true }); assert.deepEqual(wire(handStep({ key: 'cmd+Enter' }, things)), { do: 'key', key: 'return', with: ['cmd'] }); assert.deepEqual(wire(handStep({ scroll: 'down' }, things)), { do: 'scroll', way: 'down' }); assert.deepEqual(wire(handStep({ wait: true })), { do: 'wait' });
  assert.deepEqual(wire(handStep({ open: 1 }, things)), { do: 'press', role: 'AXButton', name: 'Go', nth: 0, twice: true }); assert.deepEqual(wire(handStep({ drag: 1, to: 2 }, things)), { do: 'drag', role: 'AXButton', name: 'Go', nth: 0, to: { role: 'AXTextField', name: 'Search', nth: 2 } });
  assert.equal(deedOf(handStep({ drag: 1, to: 2 }, [things[0], { ...things[0], name: 'Trash' }])), 'delete');
  for (const bad of [{ drag: 1, to: 9 }, { drag: 1 }, { open: 7 }, { press: 9 }, { type: 1, text: 'x' }, { key: 'f5' }, { key: 'a' }, { fly: 1 }, null, { press: 'Go' }]) assert.equal(handStep(bad, things).do, 'none', JSON.stringify(bad));
  assert.equal(planIn('text', things), null); assert.equal(planIn({ steps: [] }, things), null); assert.equal(planIn({ press: 1 }, things).steps.length, 1); assert.equal(planIn({ steps: Array(20).fill({ press: 1 }) }, things).steps.length, 8);
  const lost = await doing([{ steps: [{ press: 99 }] }], { said: 'press it' }); assert.deepEqual([lost.end.state, lost.steps.length], ['failed', 0]); assert.match(lost.end.say, /Nothing was changed/);
  const stuck = await doing([(i) => ({ steps: [{ press: no(i, 'Buy milk') }] })], { said: 'tick milk', refuses: () => 'did not work' }); assert.equal(stuck.end.state, 'failed'); assert.match(stuck.seen[1], /which did not work/); assert.ok(stuck.seen.length < 9);
  const cannot = await doing([{ error: 'There is no list called Home here' }], { said: 'x' }); assert.deepEqual([cannot.end.state, cannot.end.say], ['failed', 'There is no list called Home here']); const which = await doing([{ ask: 'Which of the two?' }], { said: 'x' }); assert.deepEqual([which.end.needs, which.end.say], ['words', 'Which of the two?']);
});

test('a press that the app took and did nothing with becomes a real click', async () => {
  const r = await doing([(i) => ({ steps: [{ press: no(i, 'Open the calendar') }] }), (i) => ({ steps: [{ press: no(i, 'Open the calendar') }] }), { error: 'It does not open' }], { said: 'open the calendar' }); assert.deepEqual(r.steps.map((s) => s.by), [undefined, 'mouse']);
});

test('stop ends it at once, also while it asks and while Claude thinks', async () => {
  const r = await doing([(i, hands) => { hands.stop(); return { steps: [{ press: no(i, 'Buy milk') }] }; }], { said: 'mark milk as done' }); assert.deepEqual([r.end.state, r.steps.length, r.end.say], ['stopped', 0, 'Stopped working in Notion']);
  let hands = null; const s = await doing([(i, h) => { hands = h; setTimeout(() => h.stop(), 10); return { steps: [{ press: no(i, 'Delete list') }] }; }], { said: 'tidy up' }); assert.deepEqual([s.end.state, s.gone.length, hands.stop()], ['stopped', 0, 0]);
});

test('without permission it says what to press, and a website inside the board itself is not touched', async () => {
  const off = await doing([], { said: 'x', on: false }); assert.deepEqual([off.first.state, off.first.needs, off.calls.length], ['failed', 'screen', 0]); const denied = await doing([], { said: 'x', allowed: false }); assert.deepEqual([denied.end.state, denied.end.needs], ['failed', 'screen']);
  const own = await doing([], { said: 'x', card: { id: 'a', title: 'Gmail', mac: null, site: 'mail.google.com' } }); assert.equal(own.end.state, 'failed'); assert.match(own.end.say, /through your own browser/); assert.ok(!own.calls.some((c) => c[0] === 'act'));
  const none = createHands({ screen: { state: () => ({ there: false }) }, ask: async () => {} }); assert.match(none.start({ app: 'Notion', task: 'x' }).say, /on a Mac/); assert.throws(() => none.start({ app: 'Notion', task: ' ' }), /what to do/);
});

/* ---------------- The words ---------------- */

const board = () => { const b = emptyBoard(); const put = (id, item) => { b.items[id] = { id, x: 0, y: 0, w: 400, h: 300, ...item }; b.order.push(id); }; put('n', { type: 'app', n: 1, title: 'Notion', app: { mac: 'Notion' } }); put('g', { type: 'app', n: 2, title: 'Gmail', app: { mac: 'Google Chrome', url: 'https://mail.google.com' } }); put('t', { type: 'note', n: 3, text: 'groceries', color: 'amber' }); return b; };
const read = (said, more = {}) => { const steps = parseAll(said, { board: board(), holds: true, recent: [], selection: [], macApps: ['Notion', 'Spotify'], ...more }); return steps.map((s) => (s.action === 'hands' ? [s.args.id, s.args.task] : s.kind === 'view' ? s.action : s.kind)); };
test('what is said about an app on the board is done in that app', () => {
  for (const [said, id, task] of [['mark these tasks as done in Notion', 'n', 'mark these tasks as done'], ['in Notion, tick the first one and delete the second', 'n', 'tick the first one and delete the second'], ['go to Gmail and archive the first one', 'g', 'archive the first one'], ['add milk to my list in the Notion app', 'n', 'add milk to my list'], ['reply that I am coming in Gmail please', 'g', 'reply that I am coming'], ['type hello in 1', 'n', 'type hello']]) assert.deepEqual(read(said), [[id, task]], said);
  for (const said of ['mark these tasks as done', 'check off all the tasks', 'archive the first one', 'scroll down in it']) assert.deepEqual(read(said, { recent: ['n'] }).map((s) => s[0]), ['n'], said);
});
test('the app may be named anywhere, and only what is about a window of it counts', () => {
  for (const [said, task] of [['in the Notion app write a poem about cats', 'write a poem about cats'], ['make a new page in Notion called Trips', 'make a new page in Notion called Trips'], ['search for budget in Notion', 'search for budget'], ['go to my tasks in Notion', 'go to my tasks']]) assert.deepEqual(read(said), [['n', task]], said);
  for (const said of ['go to usage in Notion and show every plan', 'send this note to Notion', 'read my tasks in Notion', 'put a red box on Notion', 'move the note next to 1', 'show my tasks in Notion', 'scroll down', 'draw a line from 3 to Notion', 'what did you just do']) assert.ok(!read(said, { recent: ['n'] }).some(Array.isArray), said);
  assert.deepEqual(read('scroll down', { using: 'n' }), [['n', 'scroll down']]); assert.deepEqual(read('mark these as done', { recent: ['t'], using: 'n' }), ['ai'], 'busy with a note');
});
test('what is about the board stays with the board', () => {
  for (const said of ['delete 3', 'put a red frame around 1 and 2', 'move 3 next to 1', 'open Notion', 'close Notion', 'zoom to Notion', 'add a note saying buy milk', 'delete Notion', 'connect 1 to 2', 'make Notion bigger', 'undo', 'put 3 under Notion', 'move Notion to the left', 'search Google for shoes', 'delete it', 'change the note to blue', 'add 3 to Notion', 'mark 3 as done', 'open Spotify'])
    for (const recent of [[], ['n']]) assert.ok(!read(said, { recent }).some(Array.isArray), `${said} ${recent}`);
  assert.ok(!read('mark these tasks as done').some(Array.isArray), 'nobody is busy with an app'); assert.ok(!read('mark these tasks as done in Notion', { holds: false }).some(Array.isArray)); assert.ok(!read('mark these as done in Notion', { by: 'claude' }).some(Array.isArray));
});
test('yes and no answer a question of the board, anything else is a new wish', () => {
  for (const said of ['yes', 'Yes, do it.', 'ok', 'yeah go ahead', 'Send it!', 'sure']) assert.equal(yesOrNo(said), true, said); for (const said of ['no', "No, don't.", 'cancel', 'stop', 'never mind', 'wait']) assert.equal(yesOrNo(said), false, said); for (const said of ['yes and add a note', 'zoom in', '', 'no, the website', 'okay open Notion']) assert.equal(yesOrNo(said), null, said);
});
