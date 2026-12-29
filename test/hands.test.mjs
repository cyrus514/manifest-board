// Doing things in the person's apps. The app and the reader are made up, so nothing real is touched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { addressIn, calledSo, changesIn, createHands, createPlaces, deedOf, lineStep, mustAsk, questionFor, QUICK, samePicture, STRONG, whyStuck, wire } from '../server/hands.mjs';
import { keepsOut, machineDeed, saidIt } from '../server/careful.mjs';
import { createScreen, linesOf } from '../server/screen.mjs';
import { parseAll } from '../web/js/command/parse.js';
import { yesOrNo } from '../web/js/command/hands.js';
import { emptyBoard } from '../web/js/shared/ops.js';

const APPS = [{ name: 'Notion', id: 'x.notion' }];
/** A to-do list with a box to type in, a message box and buttons, as Manifest Reader shows it with `act`. */
function madeUp({ allowed = true, refuses = () => null, shut = null, old = false, small = false, secret = false, menus = null, id = 'x.notion', title = 'Home', wordless = false, nameless = false, places = false } = {}) {
  const app = { tasks: [['Buy milk', false], ['Call Ada', false], ['Pay rent', true]], typed: '', sent: [], gone: [], steps: [], calls: [], at: [], allowed, shut, small, opened: 0 };
  const node = (r, p, more = {}) => ({ r, t: p, p, n: 0, ...more });
  const tree = () => (wordless ? { r: 'Window' } : { r: 'Window', t: title, k: [{ r: 'Heading', t: 'Tasks' }, ...app.tasks.map(([name, on]) => node('CheckBox', name, { v: on ? '1' : '0' })), node('TextArea', 'Write a message', { a: 'type', v: app.typed }), node('Button', 'Send'), node('Button', 'Delete list'), node('Button', 'Buy now'), node('Group', 'Open the calendar'), ...(places ? [{ ...node('StaticText', 'Clip one'), f: [0.1, 0.8, 0.2, 0.1] }] : []), ...(nameless ? [node('Button', 'no name, top left')] : [])] });
  const carry = (s) => {
    const problem = refuses(s, app); if (problem) return { ok: false, ...(typeof problem === 'string' ? { problem } : problem) }; app.steps.push(s); const was = JSON.stringify([app.tasks, app.typed, app.sent, app.gone]); const say = (more = {}) => ({ ok: true, changed: JSON.stringify([app.tasks, app.typed, app.sent, app.gone]) !== was, ...more });
    if (s.do === 'pick') return s.path.length === 1 ? { ok: true, items: ['New Folder', 'New Window'] } : say();
    if (s.do === 'press') { const task = app.tasks.find(([name]) => name === s.name); if (task) task[1] = !task[1]; else if (s.name === 'Send') { app.sent.push(app.typed); app.typed = ''; } else if (s.name === 'Delete list') { app.gone.push('list'); app.tasks = []; } else if (!['Buy now', 'Open the calendar', 'no name, top left'].includes(s.name)) return { ok: false, problem: 'gone' }; }
    if (s.do === 'type') app.typed = s.add ? app.typed + s.text : s.text; if (s.do === 'key' && s.key === 'return') { app.sent.push(app.typed); app.typed = ''; } return say();
  };
  const room = mkdtempSync(join(tmpdir(), 'manifest-hands-')); let open = true;
  // The reader that stays: it is asked over a line, one thing after the other.
  const link = { tell: (m) => app.calls.push(m), stop() { open = false; }, async ask(m, { at } = {}) { app.calls.push(m); if (!open) return { ok: false, problem: 'ended' }; if (!app.allowed) return { ok: false, problem: 'not allowed' }; if (m.do === 'act') { at?.([0.1, 0.2, 0.3, 0.1]); return carry(m.step); } if (app.shut) return { ok: false, problem: app.shut }; return { ok: true, app: 'Notion', id, ...(menus && { menus }), windows: [{ title, tree: tree(), ...(places && { frame: [0, 0, 1000, 500] }), ...(old && { old }), ...(secret && { secret }), ...(app.small && { small: true }) }] }; } };
  const screen = createScreen({ dataDir: room, reader: '/made/up.app', apps: async () => APPS.map((a) => ({ ...a, id, closed: app.shut === 'not open' })), press: async () => { app.opened += 1; app.onOpen?.(); }, link, ask: async (_, __, args) => { app.asked = args; return { allowed: app.allowed }; } });
  return { app, screen, room };
}
/** `answers`: the lines Claude writes each time, or a function of what it was told. They come in small pieces, as they do from the real one. */
async function doing(answers, { said = '', task = said, mode = 'ask', front = 'ask', card = null, place, through = null, wait = {}, onOpen = null, reply = null, picture = async () => null, about = () => '', ...more } = {}) {
  const made = madeUp(more); made.app.onOpen = () => onOpen?.(made.app); if (more.on !== false) { made.screen.turnOn(); for (let i = 0; i < 100 && made.screen.state().asking; i += 1) await new Promise((ok) => setTimeout(ok, 2)); } const seen = []; const states = []; const minds = []; const news = []; const at = []; let n = 0;
  const mind = { ready() {}, open(spec) { const one = { ...spec, closed: false }; minds.push(one); return { close() { one.closed = true; }, async say(text, { on, picture: shown }) { seen.push(text); one.shown = shown; const next = answers[Math.min(n, answers.length - 1)]; n += 1; const words = typeof next === 'function' ? await next(text, hands, made.app) : next; for (let i = 0; i < words.length; i += 7) { on(words.slice(i, i + 7)); await null; } return { text: words, first: 1, took: 1 }; } }; } };
  const hands = createHands({ screen: made.screen, mind, picture, about, onHand: (h) => at.push(h), onWork: (work, words = null) => news.push([work.state, words]), mode: () => mode, front: () => front, cardOf: () => card, through: (id) => through?.(id) || null, ...(place && { placeOf: (id, bring, first) => place(made.app, bring, id, first) }), waits: { ask: 60, look: 1, settle: 1, ...wait }, onChange: (list) => { states.push(list.at(-1)); if (list.at(-1).state === 'asking' && reply !== null) setImmediate(() => { try { hands.answer(list.at(-1).id, reply); } catch { /* it was answered by words */ } }); } });
  const first = hands.start({ app: 'Notion', task, said, then: more.then }); for (let i = 0; i < 400 && hands.busy(); i += 1) await new Promise((ok) => setTimeout(ok, 5)); await new Promise((ok) => setImmediate(ok));
  rmSync(made.room, { recursive: true, force: true }); return { ...made.app, glances: hands.glances(), seen, states, minds, at, news, first, end: hands.list().at(-1), jobs: hands.list(), asked: states.filter((s) => s.state === 'asking').map((s) => s.question) };
}
const no = (input, words) => Number([...input.matchAll(new RegExp(`#(\\d+): ${words}`, 'g'))].at(-1)?.[1]);

test('it ticks what was meant, sees that it worked and says what it did', async () => {
  const r = await doing([(i) => `say Ticking two tasks\npress ${no(i, 'Buy milk')}\npress ${no(i, 'Call Ada')}`, 'done "Marked Buy milk and Call Ada as done"'], { said: 'mark these tasks as done', card: { id: 'c', title: 'Notion', mac: 'Notion' } });
  assert.deepEqual(r.tasks, [['Buy milk', true], ['Call Ada', true], ['Pay rent', true]]); assert.deepEqual([r.end.state, r.end.say], ['done', 'Marked Buy milk and Call Ada as done']); assert.deepEqual(r.asked, []); assert.ok(r.states.some((s) => s.say === 'Ticking two tasks'));
  assert.match(r.seen[0], /tick box #\d+: Pay rent, on/, 'what is done already is shown as done'); assert.match(r.seen[0], /thing #\d+: Open the calendar/, 'also what is no button can be pressed'); assert.match(r.seen[0], /text box #\d+: Write a message/);
  assert.match(r.seen[1], /Done: pressed "Buy milk"\nDone: pressed "Call Ada"/); assert.match(r.seen[1], /- \(tick box #(\d+): Buy milk, off\)\n(?:.*\n)?\+ \(tick box #\1: Buy milk, on\)/, 'only what changed, under the same number'); assert.ok(!/Write a message/.test(r.seen[1]), 'and nothing of the rest'); assert.equal(r.minds.length, 1, 'one Claude for the whole task'); assert.ok(r.minds[0].closed);
  assert.deepEqual(r.steps[0], { do: 'press', role: 'AXCheckBox', name: 'Buy milk', nth: 0 }); assert.ok(r.calls.every((c) => c.app === 'x.notion' && c.card === true)); assert.deepEqual(r.at.map((h) => h.at), [[0.1, 0.2, 0.3, 0.1], [0.1, 0.2, 0.3, 0.1], null], 'the pointer on the card goes there, and away at the end');
});

test('a step is done while the next one is still being written', async () => {
  const order = []; const r = await doing([async (i, hands, app) => { order.push(app.steps.length); return `press ${no(i, 'Buy milk')}\npress ${no(i, 'Call Ada')}\n`; }, 'done "Both are done"'], { said: 'tick them' }); assert.equal(r.steps.length, 2); assert.deepEqual(order, [0]);
  // A line that is not finished is not done.
  assert.equal(lineStep('press', () => null).do, 'none'); assert.equal(lineStep('  ', () => null), null); assert.equal(lineStep('I will press the button now', () => null), null);
});

test('what only comes with the step before is found by its name, and never when two things have it', async () => {
  const r = await doing([(i) => `type ${no(i, 'Write a message')} "I am in"\npress "Send"`, 'done "Sent it"'], { said: 'send a message that I am in' }); assert.deepEqual([r.sent, r.asked], [['I am in'], []]);
  const things = [{ no: 1, role: 'AXButton', name: 'Delete' }, { no: 2, role: 'AXMenuItem', name: 'Delete' }, { no: 3, role: 'AXButton', name: 'Save as copy' }, { no: 4, role: 'AXGroup', name: 'Send' }, { no: 5, role: 'AXButton', name: 'Send' }];
  assert.equal(calledSo('delete', things, new Set([1])).no, 2, 'the menu that just opened, not the button behind it'); assert.equal(calledSo('Delete', things), null); assert.equal(calledSo('Save', things).no, 3); assert.equal(calledSo('Send', things).no, 5); assert.equal(calledSo('Print', things), undefined);
  // A choice that the reader knows by the title above it is found by its own words, and what is only somewhere in a long list is no match.
  const menu = [{ no: 1, role: 'AXGroup', name: 'To-do Not started In progress Complete Done Edit property' }, { no: 2, role: 'AXGroup', name: 'Complete', says: 'Done' }]; assert.equal(calledSo('Done', menu).no, 2); assert.equal(calledSo('Complete', menu).no, 2); assert.equal(calledSo('Done', menu.slice(0, 1)), undefined);
  assert.equal(deedOf({ do: 'press', thing: { role: 'AXGroup', name: 'Actions', says: 'Delete' } }), 'delete', 'what stands on it counts too');
  assert.equal(deedOf({ do: 'key', key: 'delete', final: true }), 'delete'); const line = { role: 'AXTextArea', name: 'Buy milk', types: true }; assert.match(lineStep('drag 1 2', (n) => (n === 1 ? line : things[0])).why, /only marks its words/); assert.equal(lineStep('drag 2 1', (n) => (n === 1 ? line : things[0])).do, 'drag');
  // By its name it is asked for like by its number.
  assert.deepEqual((await doing(['press "Buy now"'], { said: 'get it', reply: false })).asked, ['Press “Buy now” in Notion? That can cost money']);
});

test('before it sends or deletes it asks, unless they said just that; before it pays it always asks', async () => {
  const send = [(i) => `type ${no(i, 'Write a message')} "I am coming"\nfinal press ${no(i, 'Send')}`, 'done "Sent it"'];
  const yes = await doing(send, { said: 'say that I am coming', reply: true }); assert.deepEqual([yes.sent, yes.asked], [['I am coming'], ['Press “Send” in Notion?']]); assert.equal(yes.end.state, 'done');
  const nope = await doing(send, { said: 'say that I am coming', reply: false }); assert.deepEqual([nope.sent, nope.end.state, nope.typed], [[], 'stopped', 'I am coming']); assert.match(nope.end.say, /not done in Notion/);
  const nobody = await doing(send, { said: 'say that I am coming' }); assert.deepEqual([nobody.sent, nobody.end.state], [[], 'stopped'], 'nobody there is a no');
  const told = await doing(send, { said: 'send a message that I am coming' }); assert.deepEqual([told.sent, told.asked], [['I am coming'], []]); const free = await doing(send, { said: 'say that I am coming', mode: 'free' }); assert.deepEqual([free.sent.length, free.asked], [1, []]);
  for (const mode of ['ask', 'free']) assert.deepEqual((await doing([(i) => `press ${no(i, 'Buy now')}`, 'done "Bought it"'], { said: 'buy it now, pay for it', mode, reply: true })).asked, ['Press “Buy now” in Notion? That can cost money']);
  // What was asked by Claude's words only, and not by the person's, is no permission.
  assert.equal((await doing([(i) => `press ${no(i, 'Delete list')}`], { said: 'tidy up my tasks', task: 'delete the list', reply: false })).gone.length, 0);
});

test('what they say while it works goes to whoever works there', async () => {
  const r = await doing([(i, hands) => { hands.start({ app: 'Notion', task: 'no, only the milk', said: 'no, only the milk' }); return `press ${no(i, 'Call Ada')}\npress ${no(i, 'Buy milk')}`; }, (i) => { assert.match(i, /They just said, while you worked: "no, only the milk"/); return 'press "Buy milk"'; }, 'done "Ticked Buy milk"'], { said: 'tick these' }); assert.deepEqual([r.news[0], r.news.filter(([, words]) => words).slice(1), r.news.at(-1)], [['waiting', 'tick these'], [['working', 'no, only the milk']], ['done', null]], 'the conversation hears of it as it begins, of what is said meanwhile, and of the end');
  assert.deepEqual(r.tasks.map(([, on]) => on), [true, false, true], 'what was written before they spoke is not done'); assert.equal(r.jobs.length, 1); assert.equal(r.end.say, 'Ticked Buy milk');
});

test('Return after writing a message counts as sending, a task called "Pay rent" does not count as paying', () => {
  const box = { name: 'Message Ada', role: 'AXTextArea', types: true }; const typed = { do: 'type', thing: box }; const enter = { do: 'key', key: 'return' };
  assert.equal(deedOf(enter, typed), 'send'); assert.equal(deedOf(enter, { do: 'type', thing: { name: 'Add a task' } }), null); assert.equal(deedOf({ ...enter, with: ['cmd'] }), 'send'); assert.equal(deedOf({ do: 'key', key: 'q', with: ['cmd'] }), 'delete');
  const press = (role, name, more) => deedOf({ do: 'press', thing: { role, name }, ...more }); assert.deepEqual([press('AXButton', 'All Clear', { final: true }), press('AXButton', 'Clear'), press('AXButton', 'Clear all')], [null, 'delete', 'delete'], 'on a calculator nothing is lost');
  assert.deepEqual([press('AXCheckBox', 'Pay rent'), press('AXRow', 'Delete old mails'), press('AXButton', 'Pay'), press('AXButton', 'Delete'), press('AXMenuItem', 'Move to Trash'), press('AXButton', 'Sign out'), press('AXButton', 'Next'), press('AXLink', 'How to send large files to somebody by mail'), press('AXButton', 'Go', { final: true }), press('AXButton', 'Save', { final: true })], [null, null, 'pay', 'delete', 'delete', 'account', null, null, 'account', null]);
  const ask = (kind, said, more = {}) => mustAsk(kind, { do: 'press', thing: { name: kind === 'account' ? 'Accept' : 'x' } }, { said, ...more });
  assert.deepEqual([ask('delete', 'get rid of the first one'), ask('delete', 'archive it'), ask('send', 'reply that I am in'), ask('account', 'accept the invitation'), ask('account', 'open it'), ask('pay', 'pay it'), ask('delete', 'x', { granted: new Set(['delete']) }), ask(null, 'x')], [false, true, false, false, true, true, false, false]);
});

test('what cannot be done is not done and said', async () => {
  const things = [{ role: 'AXButton', name: 'Go', nth: 0, types: false }, { role: 'AXTextField', name: 'Search', nth: 2, types: true }, { role: 'AXButton', name: 'Trash', nth: 0, types: false }]; const step = (line, picture = null) => lineStep(line, (n) => things[n - 1], picture); const sent = (line, picture) => wire(step(line, picture));
  assert.deepEqual(sent('add #2 "milk, \\"fresh\\"\\nand eggs"'), { do: 'type', role: 'AXTextField', name: 'Search', nth: 2, text: 'milk, "fresh"\nand eggs', add: true }); assert.deepEqual(sent('key cmd+Enter'), { do: 'key', key: 'return', with: ['cmd'] }); assert.deepEqual(sent('scroll down'), { do: 'scroll', way: 'down' }); assert.deepEqual(sent('wait'), { do: 'wait' }); assert.deepEqual(sent('write "Buy milk"'), { do: 'write', text: 'Buy milk' });
  assert.deepEqual(sent('open 1'), { do: 'press', role: 'AXButton', name: 'Go', nth: 0, twice: true }); assert.deepEqual(sent('drag 1 2'), { do: 'drag', role: 'AXButton', name: 'Go', nth: 0, to: { role: 'AXTextField', name: 'Search', nth: 2 } }); assert.equal(deedOf(step('drag 1 3')), 'delete');
  assert.deepEqual(sent('click 300 90 twice', { w: 600, h: 300 }), { do: 'click', x: 0.5, y: 0.3, twice: true }); assert.equal(step('final press 1').final, true); assert.deepEqual(step('done "All of it"'), { done: 'All of it' });
  for (const bad of ['drag 1 9', 'drag 1', 'open 7', 'press 9', 'type 1 "x"', 'key f13', 'key #', 'key return 3 times', 'press', 'click 30 30', 'write ""']) assert.equal(step(bad).do, 'none', bad); assert.equal(step('click 900 30', { w: 600, h: 300 }).do, 'none'); for (const nothing of ['fly 1', 'Now I tick the box.', '```']) assert.equal(step(nothing), null, nothing);
  const lost = await doing(['press 99'], { said: 'press it' }); assert.deepEqual([lost.end.state, lost.steps.length], ['failed', 0]); assert.match(lost.end.say, /Nothing was changed/);
  const stuck = await doing([(i) => `press ${no(i, 'Buy milk')}\npress ${no(i, 'Call Ada')}`], { said: 'tick milk', refuses: () => 'did not work' }); assert.equal(stuck.end.state, 'failed'); assert.match(stuck.seen[1], /Not done: pressed "Buy milk", because the app did not take it\. The lines after it were left/); assert.ok(stuck.seen.length < 10);
  assert.deepEqual([...new Set(stuck.minds.map((m) => m.model))], [QUICK.model, STRONG.model], 'the strong one takes over, once'); assert.equal(stuck.minds.length, 2);
  const no2 = await doing(['error "There is no list called Home here"'], { said: 'x' }); assert.deepEqual([no2.end.state, no2.end.say, no2.minds.length], ['failed', 'There is no list called Home here', 2], 'the strong one is asked before it gives up'); const which = await doing(['ask "Which of the two?"'], { said: 'x' }); assert.deepEqual([which.end.needs, which.end.say], ['words', 'Which of the two?']);
  // "done" next to a step is not believed before the window shows it.
  const early = await doing([(i) => `press ${no(i, 'Buy milk')}\ndone "Did it"`, 'done "Ticked it"'], { said: 'tick milk' }); assert.deepEqual([early.end.say, early.seen.length], ['Ticked it', 2]); assert.match(early.seen[1], /before you saw the result/);
});

test('a press that the app took and did nothing with becomes a real click', async () => {
  const r = await doing([(i) => `press ${no(i, 'Open the calendar')}`, 'press 8', 'press 8', 'error "It does not open"'].map((a, n) => (n && n < 3 ? (i) => `press ${/#(\d+): Open the calendar/.exec(i)?.[1] || r0.at}` : (i) => { r0.at = no(i, 'Open the calendar') || r0.at; return typeof a === 'function' ? a(i) : a; })), { said: 'open the calendar' }); assert.deepEqual(r.steps.slice(0, 2).map((s) => s.by), [undefined, 'mouse']);
}); const r0 = { at: 0 };

test('a picture comes along when it is asked for, and what was said before from the start', async () => {
  const shots = []; const r = await doing(['picture', 'click 60 30', 'done "Clicked it"'], { said: 'click the green one', card: { id: 'c', title: 'Notion', mac: 'Notion' }, picture: async (id) => { shots.push(id); return { data: 'abc', w: 120, h: 60 }; }, about: () => 'They said: open the drawing' });
  assert.deepEqual(shots, ['c', 'c'], 'and by itself when the words do not show whether the click did anything'); assert.match(r.seen[0], /<about>[^<]*They said: open the drawing/); assert.match(r.seen[1], /It is 120 wide and 60 high/); assert.deepEqual(r.steps, [{ do: 'click', x: 0.5, y: 0.5 }]); assert.ok(!/picture shows/.test(r.seen[0]));
});

test('nobody says "done" when nothing has changed that anybody could see', async () => {
  const press = (i) => `press ${no(i, 'Open the calendar')}`; const picture = async () => ({ data: 'abc', w: 800, h: 600 });
  // Without a picture: it is told so, and when it says it again the person hears what really happened.
  const blind = await doing([press, 'done "The calendar is open"'], { said: 'open the calendar' }); assert.deepEqual([blind.end.state, blind.end.say], ['failed', 'Notion took “Open the calendar”, but nothing in its window changed. So the board cannot say that it worked']); assert.match(blind.seen[2], /You wrote "done", but nothing in the window changed after this:\nDone: pressed "Open the calendar"/);
  // With one it can look, and its word counts.
  const seen = await doing([press, 'done "The calendar is open"'], { said: 'open the calendar', picture, card: { id: 'c', title: 'Notion', mac: 'Notion' } }); assert.deepEqual([seen.end.state, seen.seen.length, seen.minds[0].shown], ['done', 2, 'abc']); assert.match(seen.seen[1], /shows nothing new[^]*The picture shows the window now/);
  // The reader noticed something, such as where the keyboard is now: the picture goes along, and without one that is enough. Nobody shall send a message twice.
  const send = [(i) => `type ${no(i, 'Write a message')} "Hello"\nfinal press ${no(i, 'Send')}`, 'done "Sent it"']; const sent = await doing(send, { said: 'send hello', picture, card: { id: 'c', title: 'Notion', mac: 'Notion' } }); assert.deepEqual([sent.end.state, sent.minds[0].shown, sent.sent], ['done', 'abc', ['Hello']]); assert.equal((await doing(send, { said: 'send hello' })).end.state, 'done');
  // Only looking something up changes nothing, and that is all right.
  assert.equal((await doing(['scroll down', 'done "There are three"'], { said: 'how many are there' })).end.state, 'done');
});

test('a browser is told where to go, and every app can be used by its menu bar', async () => {
  const step = (line) => lineStep(line, () => null); assert.deepEqual(wire(step('go example.com/a?b=c')), { do: 'go', text: 'example.com/a?b=c', url: 'https://example.com/a?b=c' }); assert.deepEqual(wire(step('go new "hiking boots"')), { do: 'go', text: 'hiking boots', tab: true }); assert.deepEqual(wire(step('go localhost:3000/x')), { do: 'go', text: 'localhost:3000/x', url: 'http://localhost:3000/x' });
  assert.deepEqual(wire(step('go new york')), { do: 'go', text: 'york', tab: true }); assert.deepEqual(wire(step('go "new york"')), { do: 'go', text: 'new york' });
  for (const bad of ['go javascript:alert(1)', 'go "data:text/html,x"', 'go file:///etc/passwd', 'go chrome://settings', 'go https://ada:secret@example.com', 'go', 'pick ""']) assert.equal(step(bad).do, 'none', bad); assert.deepEqual(addressIn('what is 1:30 in Oslo'), { text: 'what is 1:30 in Oslo' });
  assert.deepEqual(wire(step('pick "File > New Folder"')), { do: 'pick', path: ['File', 'New Folder'] }); assert.deepEqual([deedOf(step('pick "File > Move to Trash"')), deedOf(step('pick "File > New Tab"')), deedOf(step('go example.com/account/delete')), deedOf(step('go example.com'))], ['delete', null, 'account', null]); assert.equal(questionFor('delete', step('pick "File > Move to Trash"'), 'Finder'), 'Choose “Move to Trash” in the menu of Finder?');
  const r = await doing(['pick "File"', (i) => { assert.match(i, /looked into the menu "File"\nThat menu has: New Folder \| New Window/); return 'pick "File > New Folder"'; }, 'done "There is a new folder"'], { said: 'make a folder', menus: ['File', 'Edit'], picture: async () => ({ data: 'abc', w: 800, h: 600 }), card: { id: 'c', title: 'Notion', mac: 'Notion' } }); assert.match(r.seen[0], /Menu bar, for pick: File, Edit/); assert.equal(r.end.state, 'done'); assert.deepEqual(r.steps.at(-1), { do: 'pick', path: ['File', 'New Folder'] });
});

test('what stood in the way is said, not only that it did not work', async () => {
  for (const [problem, words] of [['disabled', /“Buy milk” is greyed out there/], ['no keyboard', /did not take the keyboard/], ['secret', /password or a secret/], ['front', /does that only in front of the board. You can allow it in Settings/]]) assert.match((await doing([(i) => `press ${no(i, 'Buy milk')}`], { said: 'tick milk', refuses: () => problem })).end.say, words, problem);
  assert.equal(whyStuck([], 'Notion'), 'The board found no way to do that in Notion'); assert.match((await doing(['done "x"'], { said: 'x', secret: true })).seen[0], /holds passwords or the like/);
});

test('a terminal inside an editor asks before anything runs as well', async () => {
  // The reader sees where the keyboard is, and presses nothing there that was not asked for.
  const refuses = (s) => (s.do === 'key' && s.key === 'return' && !s.asked ? 'runs' : null); const run = ['pick "Terminal > New Terminal"\nwrite "ls"\nkey return', 'done "Listed it"']; const keys = (r) => r.steps.filter((s) => s.do === 'key');
  for (const mode of ['ask', 'free']) { const yes = await doing(run, { said: 'open the terminal and list my files', mode, reply: true, refuses }); assert.deepEqual(yes.asked, ['Run “ls” in Notion?']); assert.equal(yes.end.state, 'done'); assert.deepEqual(keys(yes), [{ do: 'key', key: 'return', asked: true }]); }
  const left = await doing(run, { said: 'list my files', reply: false, refuses }); assert.deepEqual(keys(left), []); assert.match(left.end.say, /Left it there/);
  const again = await doing(['key up\nkey return', 'done "Ran it"'], { said: 'do that again', reply: true, refuses }); assert.deepEqual(again.asked, ['Press Return in the terminal of Notion? That runs what stands there']);
});
test('in a terminal it asks before anything runs, also when it may work freely, and settings that guard the Mac stay as they are', async () => {
  const run = [(i) => `type ${no(i, 'Write a message')} "ls"\nkey return`, 'done "Listed it"']; for (const mode of ['ask', 'free']) assert.deepEqual((await doing(run, { said: 'list my files', mode, reply: true, id: 'com.apple.Terminal' })).asked, ['Run “ls” in Notion?']);
  // PyCharm and its like do not tell where the keyboard is. There it asks as soon as a terminal has to do with it, and writing code stays as it is.
  const ide = { id: 'com.jetbrains.pycharm', reply: true }; assert.deepEqual((await doing(['write "ls"\nkey return', 'done "Listed it"'], { said: 'list my files in the terminal', ...ide })).asked, ['Run “ls” in Notion?']); assert.deepEqual((await doing(['pick "View > Tool Windows > Terminal"\nwrite "ls"\nkey return', 'done "Listed it"'], { said: 'list my files', ...ide })).asked, ['Run “ls” in Notion?']);
  assert.deepEqual((await doing(['write "x = 1"\nkey return', 'done "Wrote it"'], { said: 'add x = 1', ...ide })).asked, []); assert.match(keepsOut({ do: 'write', text: 'ls\nrm x' }, ide.id, '', 'use the terminal'), /several commands/);
  assert.match(keepsOut({ do: 'write', text: 'ls\nrm x' }, 'com.apple.Terminal', ''), /several commands/); assert.equal(keepsOut({ do: 'write', text: 'a\nb' }, 'x.notion', ''), null);
  const flip = { do: 'press', thing: { role: 'AXCheckBox', name: 'Wi-Fi' } }; const settings = 'com.apple.systempreferences'; assert.equal(machineDeed(flip, settings), 'setting'); assert.equal(machineDeed({ do: 'press', thing: { role: 'AXRow', name: 'Displays' } }, settings), null); assert.equal(machineDeed(flip, 'x.notion'), null);
  assert.deepEqual([mustAsk('setting', flip, { said: 'turn wifi off' }), mustAsk('setting', flip, { said: 'fix my internet' })], [false, true]); assert.ok(saidIt('Dark', 'use dark mode') && !saidIt('Dark', 'make it nicer'));
  assert.match(keepsOut(flip, settings, 'Privacy & Security'), /only the person changes it/); assert.equal(keepsOut({ do: 'press', thing: { role: 'AXRow', name: 'Camera' } }, settings, 'Privacy & Security'), null); assert.equal(keepsOut(flip, settings, 'Wi-Fi'), null);
});

test('of a window only what is new is told, and all of it when nearly everything is', () => {
  const was = Array.from({ length: 40 }, (_, i) => `line ${i}`); const now = was.slice(); now[5] = 'line five'; now.splice(20, 1); assert.equal(changesIn(was, was), ''); assert.equal(changesIn(was, now), '  line 4\n- line 5\n+ line five\n  line 19\n- line 20'); assert.equal(changesIn(was, was.map((l) => `${l}!`)), null);
});

test('what comes of it can be used for the next part, and the board knows later what the window showed', async () => {
  const r = await doing(['done "Two tasks are open: Buy milk and Call Ada"'], { said: 'write my open tasks on a note', task: 'find the open tasks', then: 'put them on a note', card: { id: 'c', title: 'Notion', mac: 'Notion' } });
  assert.deepEqual([r.end.then, r.end.say], ['put them on a note', 'Two tasks are open: Buy milk and Call Ada']); assert.match(r.seen[0], /used right after for this[^\n]*: put them on a note/); assert.match(r.glances.get('c').text, /Buy milk/);
});

test('what an app hears only in front is done there, after a yes, and it goes back behind the board', async () => {
  // Like CapCut: behind the board it hears no shortcut, and it says so.
  const refuses = (s, app) => { if (s.do !== 'key') return null; if (!s.drive) return { problem: 'no keyboard', ignored: true }; app.tasks.push([`cut ${app.tasks.length}`, false]); return null; }; const cut = ['key cmd+b\nkey cmd+b', 'done "Cut it twice"']; const keys = (r) => r.calls.filter((c) => c.step?.do === 'key').map((c) => Boolean(c.step.drive)); const backs = (r) => r.calls.filter((c) => c.do === 'back').length;
  const yes = await doing(cut, { said: 'cut it twice', refuses, reply: true }); assert.deepEqual(yes.asked, ['This step needs Notion in front for a moment, with your real mouse and keyboard. All right?']); assert.ok(yes.states.find((s) => s.state === 'asking').always, 'they can say yes for good'); assert.ok(!('always' in yes.end));
  assert.deepEqual(keys(yes), [false, true, true], 'it is tried behind the board only once'); assert.deepEqual([yes.end.state, backs(yes)], ['done', 1]); assert.match(yes.seen[1], /Done: pressed the key cmd\+b, in front/); const order = yes.calls.map((c) => (c.do === 'back' ? 'back' : c.step?.drive ? 'front' : 'x')); assert.ok(order.indexOf('back') > order.lastIndexOf('front'));
  const on = await doing(cut, { said: 'cut it twice', refuses, front: 'on' }); assert.deepEqual([on.asked, keys(on), on.end.state], [[], [false, true, true], 'done']);
  // Without a yes nothing comes to the front, and Claude hears why.
  for (const more of [{ front: 'off' }, { reply: false }]) { const r = await doing([cut[0], (i) => { assert.match(i, /only in front of the board, and the person does not want that/); return 'front key cmd+b'; }, 'error "It needs to be in front for that"'], { said: 'cut it', refuses, ...more }); assert.ok(!keys(r).includes(true)); assert.equal(backs(r), 0); assert.equal(r.asked.length, more.front ? 0 : 1, 'asked once'); assert.equal(r.end.state, 'failed'); }
  // It has surely arrived there. So it is not done twice when no word tells of it, and "done" is believed.
  const mute = await doing(['front key cmd+z', (i) => { assert.match(i, /has surely got the last step[^\n]*Do not do it again/); assert.match(i, /no picture of this window, and none will come\. The person has not allowed pictures/); return 'done "Undid it"'; }], { said: 'undo that', front: 'on', picture: async () => ({ why: 'not allowed' }), card: { id: 'c', title: 'Notion', mac: 'Notion' } }); assert.deepEqual([mute.end.state, mute.end.say, keys(mute), mute.minds.length], ['done', 'Undid it', [true], 1]);
  // The Mac app hears it before the app comes to the front, once for steps right after each other, and again when it is over.
  const card = { id: 'c', title: 'Notion', mac: 'Notion' }; const told = await doing(cut, { said: 'cut it twice', refuses, front: 'on', card, place: async (app, bring, id, first) => { if (first) app.calls.push({ do: 'may', id }); return null; } });
  assert.deepEqual(told.calls.map((c) => (c.do === 'may' ? `may ${c.id}` : c.do === 'back' ? 'back' : c.step?.drive ? 'front' : '')).filter(Boolean), ['may c', 'front', 'front', 'back']); assert.deepEqual(told.at.filter((h) => h.back).map((h) => h.item), ['c']);
  // A press in front may have hit nothing, so there the board still wants to see something.
  const miss = await doing([(i) => `front press ${no(i, 'Open the calendar')}`, 'done "It is open"'], { said: 'open the calendar', front: 'on' }); assert.equal(miss.end.state, 'failed');
  // Claude may want it by itself. A menu it opened there stays for the next answer, and while the board asks something nothing lies in front of the question.
  let list = 0; const menu = await doing([(i) => { list = no(i, 'Delete list'); return `front menu ${no(i, 'Call Ada')}`; }, () => `front press ${list}`, 'done "Gone"'], { said: 'tidy up', front: 'on', reply: true }); const at = menu.calls.map((c) => (c.do === 'back' ? 'back' : c.step ? `${c.step.do}${c.step.drive ? ' in front' : ''}` : '')).filter(Boolean); assert.deepEqual(at, ['menu in front', 'back', 'press in front', 'back']); assert.deepEqual(menu.asked, ['Press “Delete list” in Notion?']);
  // What such an app may have taken is not done a second time by itself.
  assert.deepEqual(keys(await doing(['key cmd+b', 'error "It did nothing"'], { said: 'cut it', front: 'on', refuses: () => 'no keyboard' })).includes(true), false);
  const step = (line) => lineStep(line, () => ({ role: 'AXButton', name: 'Send', nth: 0, types: line.includes('type') })); assert.deepEqual(wire(step('front key cmd+b')), { do: 'key', key: 'b', with: ['cmd'], drive: true }); assert.deepEqual(wire(step('final front press 1')), { do: 'press', role: 'AXButton', name: 'Send', nth: 0, drive: true }); assert.equal(deedOf(step('front final press 1')), 'send'); assert.ok(!wire(step('front type 1 "x"')).drive); assert.equal(step('front of the box'), null);
});

test('stop ends it at once, also while it asks and while Claude thinks', async () => {
  const r = await doing([(i, hands) => { hands.stop(); return `press ${no(i, 'Buy milk')}`; }], { said: 'mark milk as done' }); assert.deepEqual([r.end.state, r.steps.length, r.end.say], ['stopped', 0, 'Stopped working in Notion']);
  let hands = null; const s = await doing([(i, h) => { hands = h; setTimeout(() => h.stop(), 10); return `press ${no(i, 'Delete list')}`; }], { said: 'tidy up' }); assert.deepEqual([s.end.state, s.gone.length, hands.stop()], ['stopped', 0, 0]);
});

test('an app that is closed, still starts or has no window is opened and waited for, and nobody has to say it twice', async () => {
  const ticks = [(i) => `press ${no(i, 'Buy milk')}`, 'done "Ticked it"']; const said = 'tick buy milk'; const words = (r) => [...new Set(r.states.map((s) => s.say))].slice(0, 3);
  const quit = await doing(ticks, { said, shut: 'not open', onOpen: (app) => { app.shut = 'no window'; setTimeout(() => { app.shut = null; }, 30); } }); assert.deepEqual([quit.end.state, quit.end.say, quit.opened, quit.tasks[0]], ['done', 'Ticked it', 1, ['Buy milk', true]]); assert.deepEqual(words(quit).slice(1, 3), ['Looking at Notion', 'Opening Notion']);
  const bare = await doing(ticks, { said, shut: 'no window', wait: { again: 5 }, onOpen: (app) => { if (app.opened === 2) app.shut = null; } }); assert.deepEqual([bare.end.state, bare.opened], ['done', 2], 'asked once more when nothing came');
  const never = await doing(ticks, { said, shut: 'no window', wait: { open: 20 } }); assert.deepEqual([never.end.state, never.end.say, never.seen.length], ['failed', 'Notion did not show a window, although the board opened it', 0]);
});

test('a window that lies in the Dock comes out before anything is done in it', async () => {
  const ticks = [(i) => `press ${no(i, 'Buy milk')}`, 'done "Ticked it"']; const said = 'tick buy milk'; const out = await doing(ticks, { said, small: true, onOpen: (app) => setTimeout(() => { app.small = false; }, 20) });
  assert.deepEqual([out.end.state, out.opened, out.tasks[0]], ['done', 1, ['Buy milk', true]]); assert.ok(out.calls.filter((c) => c.do === 'see').length > 2, 'it is waited for');
  const stays = await doing(ticks, { said, small: true, wait: { out: 10 } }); assert.deepEqual([stays.end.state, stays.opened], ['done', 1], 'one that stays there can still be read, and mostly pressed');
});
test('it works in the window that lies on the card, which the card fetches itself', async () => {
  const ticks = [(i) => `press ${no(i, 'Buy milk')}`, 'done "Ticked it"']; const card = { id: 'c', title: 'Notion', mac: 'Notion' }; const brought = []; let n = 0;
  const r = await doing(ticks, { said: 'tick buy milk', card, shut: 'no window', place: async (app, bring, id) => { brought.push([id, bring]); n += 1; if (n < 4) return { state: 'opening', number: null }; app.shut = null; return { state: 'there', number: 77 }; } });
  assert.deepEqual([r.end.state, r.opened], ['done', 0], 'nothing else opens it'); assert.deepEqual(brought.slice(0, 2), [['c', true], ['c', false]]); assert.equal(r.calls.filter((c) => c.do === 'see')[0].window, 77); assert.ok(r.calls.filter((c) => ['see', 'act'].includes(c.do)).every((c) => c.window === 77));
  assert.deepEqual(r.calls.filter((c) => c.do === 'see').map((c) => c.begin), [true, undefined], 'the reader hears where a task begins');
  const site = await doing(ticks, { said: 'archive it', card: { ...card, title: 'Gmail', mac: 'Notion', site: 'mail.google.com' }, shut: 'no window', place: async () => ({ state: 'failed', number: null, why: 'Gmail did not show a window' }) }); assert.deepEqual([site.end.state, site.end.say, site.opened], ['failed', 'Gmail did not show a window', 0], 'a browser without that page is no help');
});

test('while the page sleeps, the window it told last still counts, until that is gone', async () => {
  let awake = false; const asked = []; const places = createPlaces(async (id, { bring }) => { asked.push([id, bring]); return awake ? { state: 'there', number: 7, why: '' } : null; }); assert.equal(await places.of('c'), null, 'nothing is known yet');
  awake = true; assert.equal((await places.of('c', true)).number, 7); assert.deepEqual(asked.at(-1), ['c', true]); awake = false; assert.deepEqual(await places.of('c'), { state: 'there', number: 7, why: '', kept: true }); places.tell('c', { state: 'there', number: 9 }); assert.equal((await places.of('c')).number, 9); places.tell('c', { state: 'gone' }); assert.equal(await places.of('c'), null);
  const ticks = [(i) => `press ${no(i, 'Buy milk')}`, 'done "Ticked it"']; const card = { id: 'c', title: 'Notion', mac: 'Notion' }; const kept = async () => ({ state: 'there', number: 9, why: '', kept: true });
  const r = await doing(ticks, { said: 'tick buy milk', card, place: kept }); assert.ok(r.calls.filter((c) => ['see', 'act'].includes(c.do)).every((c) => c.window === 9));
  // The card still has its window, only the app did not tell of it right after a step: it is looked at once more. One that is really gone is not.
  for (const [back, state] of [[true, 'done'], [false, 'failed']]) { const blink = await doing([(i, _, app) => { app.shut = 'no window'; if (back) setTimeout(() => { app.shut = null; }, 20); return `press ${no(i, 'Buy milk')}`; }, 'done "Ticked it"'], { said: 'tick buy milk', card, place: async (app) => ({ state: back || !app.shut ? 'there' : 'gone', number: 9 }), wait: { next: 200 } }); assert.deepEqual([blink.end.state, blink.opened], [state, 0]); }
  const gone = await doing(ticks, { said: 'tick buy milk', card, shut: 'no window', place: kept, onOpen: (app) => { app.shut = null; } }); assert.deepEqual([gone.end.state, gone.opened, gone.calls.filter((c) => c.do === 'see').at(-1).window], ['done', 1, undefined], 'an old number is not waited for');
});
test('an app that puts another window in place of the one on its card is worked in further', async () => {
  // As when a new document takes the place of the question which file to open. The card has the new window a moment later.
  let number = 9; const card = { id: 'c', title: 'Notion', mac: 'Notion' }; const replaced = { said: 'make a new one and tick buy milk', card, place: async () => ({ state: 'there', number }), wait: { look: 10, next: 200 }, refuses: (s, app) => { if (s.do === 'pick') { app.shut = 'no window'; setTimeout(() => { number = 10; app.shut = null; }, 40); } return null; } };
  const r = await doing(['pick "File > New"', (i) => `press ${no(i, 'Buy milk')}`, 'done "Made one and ticked it"'], replaced); assert.deepEqual([r.end.state, r.opened, r.steps.at(-1).name, r.calls.filter((c) => c.do === 'act').at(-1).window], ['done', 0, 'Buy milk', 10]); assert.match(r.seen[1], /The window now:/);
  const closed = await doing(['pick "File > Close"'], { ...replaced, place: async (app) => ({ state: app.shut ? 'gone' : 'there', number: 9 }), refuses: (s, app) => { app.shut = 'no window'; return null; } }); assert.deepEqual([closed.end.state, closed.opened], ['failed', 0], 'one that was closed stays closed');
});
test('what is greyed out is shown as that, before anybody presses it', () => {
  const things = { hands: true, now: [], numbers: [], push() { return 1; } }; const lines = linesOf({ r: 'Window', k: [{ r: 'Button', t: 'Order', p: 'Order', n: 0, off: true }, { r: 'Button', t: 'Keep', p: 'Keep', n: 0 }] }, things).join('\n'); assert.match(lines, /Order, greyed out\)/); assert.doesNotMatch(lines, /Keep, greyed/);
});
test('an address bar is typed in without going anywhere when that is all they want', async () => {
  const r = await doing(['done "ok"'], { said: 'type weather in the address bar' }); assert.match(r.minds[0].system, /unless they only want something typed there[^\n]*key cmd\+l[^\n]*leave out key return/);
});
test('what a terminal inside an app printed is only told from a picture, and the command runs once', async () => {
  const refuses = (s) => (s.do === 'key' && s.key === 'return' && !s.asked ? 'runs' : null); const run = ['write "ls"\nkey return', 'done "It ran, only you can see the list"']; const card = { id: 'c', title: 'Notion', mac: 'Notion' };
  const dark = await doing(run, { said: 'run ls', refuses, reply: true }); assert.match(dark.seen[1], /There is no picture[^]*"ls" ran in the terminal, and what it printed cannot be read here\. Do not run it again/); assert.deepEqual([dark.end.state, dark.asked.length, dark.steps.filter((s) => s.do === 'key').length], ['done', 1, 1]);
  const lit = await doing(run, { said: 'run ls', refuses, reply: true, card, picture: async () => ({ data: 'abc', w: 800, h: 600 }) }); assert.equal(lit.minds[0].shown, 'abc'); assert.doesNotMatch(lit.seen[1], /cannot be read here/);
});

test('an app that shows it a moment later is not pressed again', async () => {
  // The press counts at once, but the window goes on showing the old tick for a while.
  const lag = (s, app) => { const task = app.tasks.find(([name]) => name === s.name); const [, on] = task; queueMicrotask(() => { task[1] = on; }); setTimeout(() => { task[1] = !on; }, 25); return null; };
  const r = await doing([(i) => `press ${no(i, 'Buy milk')}`, 'done "Ticked it"'], { said: 'tick buy milk', refuses: lag, wait: { look: 80 } });
  assert.match(r.seen[1], /What changed in the window[^]*Buy milk, on/); assert.doesNotMatch(r.seen[1], /nothing new/); assert.deepEqual([r.steps.length, r.end.state], [1, 'done']);
});

test('words of a page that may be old are no proof that something is done, so the picture goes along', async () => {
  const picture = async () => ({ data: 'abc', w: 800, h: 600 }); const answers = [(i) => `press ${no(i, 'Buy milk')}`, 'done "Ticked it"']; const r = await doing(answers, { said: 'tick buy milk', old: true, picture, card: { id: 'c', title: 'Notion', mac: 'Notion' } }); assert.match(r.seen[0], /may be from a while ago[^]*The picture shows the window now/); assert.equal(r.minds[0].shown, null, 'once is enough');
  const now = await doing(answers, { said: 'tick buy milk', picture }); assert.doesNotMatch(now.seen[0], /a while ago|The picture/);
});

test('without permission it says what to press, and a website inside the board itself moves to their browser', async () => {
  const off = await doing([], { said: 'x', on: false }); assert.deepEqual([off.first.state, off.first.needs, off.calls.length], ['failed', 'screen', 0]); const denied = await doing([], { said: 'x', allowed: false }); assert.deepEqual([denied.end.state, denied.end.needs], ['failed', 'screen']);
  const card = { id: 'a', title: 'Gmail', mac: null, site: 'mail.google.com' }; const own = await doing([], { said: 'x', card }); assert.equal(own.end.state, 'failed'); assert.match(own.end.say, /needs a browser such as Google Chrome/); assert.equal(own.calls.length, 0);
  const now = await doing([(i) => `press ${no(i, 'Buy milk')}`, 'done "Ticked it"'], { said: 'tick the milk', card, through: (id) => ({ ...card, id, mac: 'Notion' }) }); assert.deepEqual([now.end.state, now.end.say, now.calls[0].site], ['done', 'Ticked it', 'mail.google.com'], 'it moves into their own browser instead of refusing');
  const none = createHands({ screen: { state: () => ({ there: false }) }, mind: { ready() {}, open() {} } }); assert.match(none.start({ app: 'Notion', task: 'x' }).say, /on a Mac/); assert.throws(() => none.start({ app: 'Notion', task: ' ' }), /what to do/);
});

/* ---------------- The words ---------------- */

const board = () => { const b = emptyBoard(); const put = (id, item) => { b.items[id] = { id, x: 0, y: 0, w: 400, h: 300, ...item }; b.order.push(id); }; put('n', { type: 'app', n: 1, title: 'Notion', app: { mac: 'Notion' } }); put('g', { type: 'app', n: 2, title: 'Gmail', app: { mac: 'Google Chrome', url: 'https://mail.google.com' } }); put('t', { type: 'note', n: 3, text: 'groceries', color: 'amber' }); return b; };
const read = (said, more = {}) => { const steps = parseAll(said, { board: board(), holds: true, recent: [], selection: [], macApps: ['Notion', 'Spotify'], ...more }); return steps.map((s) => (s.action === 'hands' ? [s.args.id, s.args.task] : s.kind === 'view' ? s.action : s.kind)); };
test('what is said about an app on the board is done in that app', () => {
  for (const [said, id, task] of [['mark these tasks as done in Notion', 'n', 'mark these tasks as done'], ['in Notion, tick the first one and delete the second', 'n', 'tick the first one and delete the second'], ['go to Gmail and archive the first one', 'g', 'archive the first one'], ['add milk to my list in the Notion app', 'n', 'add milk to my list'], ['reply that I am coming in Gmail please', 'g', 'reply that I am coming'], ['type hello in 1', 'n', 'type hello']]) assert.deepEqual(read(said), [[id, task]], said);
  for (const said of ['mark these tasks as done', 'check off all the tasks', 'archive the first one', 'scroll down in it']) assert.deepEqual(read(said, { recent: ['n'] }).map((s) => s[0]), ['n'], said);
});
test('"undo that" right after something was done in an app is meant in that app', () => {
  const worked = { item: 'n', task: 'move the last one up', state: 'done', startedAt: 50, endedAt: 60 }; const last = { kind: 'view', action: 'hands', text: 'do it', args: { id: 'n' }, ids: [], was: {}, moved: [0, 0], grew: [1, 1] }; const back = 'undo what was just done here: move the last one up';
  for (const said of ['undo that', 'undo', 'take that back', 'oops']) assert.deepEqual(read(said, { last, worked }), [['n', back]], said); assert.deepEqual(read('undo that twice', { last, worked }), [['n', back.replace('here', 'here, 2 steps back')]]);
  assert.deepEqual(read('undo that', { last: { kind: 'ai', text: 'do it', at: 40, changes: [] }, worked }), [['n', back]], 'Claude had it done');
  // Anything the board did itself since then is what they mean, and so it is when nothing was done there.
  for (const more of [{ last: { kind: 'ops', text: 'move it', ids: ['g'], was: {}, moved: [0, 0], grew: [1, 1] }, worked }, { last: { kind: 'ai', text: 'do it', at: 70, changes: [] }, worked }, { last: { kind: 'ai', text: 'do it', at: 40, changes: [{ rev: 1 }] }, worked }, { last, worked: null }, { last: null, worked }, { last, worked: { ...worked, item: 'gone' } }]) assert.deepEqual(read('undo that', more), ['undo']);
});
test('with a browser on the board, tabs and addresses are meant in there', () => {
  const web = (said, more = {}, also = []) => { const b = board(); b.items.h = { id: 'h', type: 'app', n: 4, x: 0, y: 0, w: 400, h: 300, title: 'Helium', app: { mac: 'Helium' } }; b.order.push('h'); for (const id of also) { b.items[id] = { ...b.items.h, id, n: 5, title: 'Safari', app: { mac: 'Safari' } }; b.order.push(id); } return parseAll(said, { board: b, holds: true, recent: [], selection: [], macApps: ['Notion', 'Helium'], ...more }).map((s) => (s.action === 'hands' ? [s.args.id, s.args.task] : s.kind === 'view' ? s.action : s.kind)); };
  for (const said of ['open a new tab', 'new tab', 'close this tab', 'close the second tab', 'open wikipedia in a new tab', 'type weather in oslo in the address bar', 'bookmark this page', 'open a new tab and go to youtube']) assert.deepEqual(web(said), [['h', said]], said);
  for (const [said, task] of [['open a new tab in Helium', 'open a new tab'], ['go to youtube.com in Helium', 'go to youtube.com'], ['open youtube in helium', 'open youtube'], ['go back in Helium', 'go back'], ['in Helium search for hiking boots', 'search for hiking boots']]) assert.deepEqual(web(said), [['h', task]], said);
  for (const said of ['go back', 'reload the page', 'go to youtube.com', 'google hiking boots']) { assert.deepEqual(web(said, { using: 'h' }), [['h', said]], said); assert.ok(!web(said).some(Array.isArray), `${said}, busy with nothing`); }
  for (const said of ['open YouTube', 'close Helium', 'move Helium to the left', 'add a search bar to the drawing', 'undo', 'open Notion', 'search the board for milk']) assert.ok(!web(said, { recent: ['h'], using: 'h' }).some(Array.isArray), said);
  assert.ok(!web('open a new tab', { recent: ['n'] }).some(Array.isArray), 'busy with another app, Claude looks'); assert.ok(!web('open a new tab', {}, ['s']).some(Array.isArray), 'two browsers'); assert.deepEqual(web('open a new tab', { recent: ['h'] }, ['s'])[0][0], 'h'); assert.ok(!web('go back', { recent: ['h'], last: { text: 'move Helium left', kind: 'ops', ids: ['h'], both: [], was: {}, moved: [-40, 0], grew: [1, 1] } }).some(Array.isArray), 'it was moved just now');
  assert.ok(!read('open a new tab').some(Array.isArray), 'a website card has no tabs');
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
  for (const said of ['yes', 'Yes, do it.', 'ok', 'yeah go ahead', 'Send it!', 'sure']) assert.equal(yesOrNo(said), true, said); for (const said of ['no', "No, don't.", 'cancel', 'stop', 'never mind', 'wait']) assert.equal(yesOrNo(said), false, said); for (const said of ['always', 'Yes, always.', 'always allow it', 'do it every time']) assert.equal(yesOrNo(said), 'always', said); for (const said of ['always show the weather', 'yes and add a note', 'zoom in', '', 'no, the website', 'okay open Notion']) assert.equal(yesOrNo(said), null, said);
});

test('in a picture it drags, scrolls at a place, holds the pointer still and presses a key many times', () => {
  const step = (line, picture = { w: 1000, h: 500 }) => lineStep(line, (n) => [null, { role: 'AXRow', name: 'One', nth: 0 }, { role: 'AXRow', name: 'Two', nth: 0 }][n], picture);
  assert.deepEqual(wire(step('drag 100 100 to 500 100')), { do: 'drag', line: [[0.1, 0.2], [0.5, 0.2]] }); assert.equal(step('drag 0 0 10 10 20 0 0 0 with shift').line.length, 4); assert.deepEqual(step('drag 0 0 10 10 with shift').with, ['shift']); assert.equal(step('drag 1 2').to.name, 'Two', 'two numbers are two things');
  assert.deepEqual(wire(step('scroll right 500 250')), { do: 'scroll', way: 'right', x: 0.5, y: 0.5 }); assert.deepEqual(wire(step('hover 10 10')), { do: 'hover', x: 0.01, y: 0.02 }); assert.deepEqual(wire(step('click 100 50 with cmd')), { do: 'click', with: ['cmd'], x: 0.1, y: 0.1 });
  assert.deepEqual(wire(step('key right 10 times')), { do: 'key', key: 'right', times: 10 }); assert.deepEqual(wire(step('key cmd++')), { do: 'key', key: '=', with: ['cmd'] }); assert.deepEqual(wire(step('key f5')), { do: 'key', key: 'f5' }); assert.equal(step('key right 5000 times').times, 100);
  for (const bad of ['drag 1 2 3', 'drag 10 10 2000 10', 'scroll down 10 900', 'hover', 'key cmd+return 2 times']) assert.equal(step(bad).do, 'none', bad); for (const bad of ['drag 1 1 2 2', 'scroll down 1 1', 'hover 1 1']) assert.match(step(bad, null).why, /not shown/, bad);
  assert.equal(deedOf(step('drag 0 0 10 10')), null); assert.equal(deedOf(step('final drag 0 0 10 10')), 'account'); assert.equal(questionFor('account', step('final drag 0 0 10 10'), 'CapCut'), 'Drag that in CapCut?');
  // What is clicked there has the name that Claude gives it, and is asked about like any other button.
  const send = step('final click 100 50 "Send"'); assert.equal(send.name, 'Send'); assert.deepEqual(wire(send), { do: 'click', x: 0.1, y: 0.1 }); assert.equal(deedOf(send), 'send'); assert.equal(deedOf(step('click 100 50 “Delete clip”')), 'delete'); assert.equal(deedOf(step('click 100 50 "Buy now"')), 'pay'); assert.equal(deedOf(step('click 100 50 twice "Song"')), null); assert.equal(deedOf(step('final click 100 50')), 'account'); assert.equal(deedOf(step('click 100 50 "Call the plumber"')), null); assert.equal(deedOf(step('click 100 50 right "Delete"')), null);
  assert.ok(step('click 100 50 twice "Right hand"').twice); assert.equal(step('click 100 50 "Right hand"').right, undefined); assert.equal(questionFor('pay', step('click 1 1 "Buy now"'), 'CapCut'), 'Press “Buy now” in CapCut? That can cost money'); assert.match(whyStuck([step('click 1 1 "Export"')], 'CapCut'), /CapCut took “Export”, but nothing in its window changed/);
});

test('an app without words is judged by its picture', async () => {
  const grey = (...dots) => Buffer.from([...dots, ...Array(80).fill(200)]).toString('base64'); assert.equal(samePicture(grey(1), grey(4)), true); assert.equal(samePicture(grey(1), grey(90)), false); assert.equal(samePicture(grey(1), null), null);
  const card = { id: 'c', title: 'Notion', mac: 'Notion' }; const film = (list) => { let n = 0; return async () => ({ data: `p${n}`, w: 100, h: 100, grey: list[Math.min(n++, list.length - 1)] }); }; const doIt = (answers, list) => doing(answers, { said: 'move the clip', card, wordless: true, picture: film(list) });
  // It shows something new: that is told, and nobody has to think harder about it.
  const moved = await doIt(['drag 10 10 to 90 10', 'done "Moved it"'], [grey(1), grey(1), grey(90)]); assert.deepEqual([moved.end.state, moved.minds.length, moved.seen.length], ['done', 1, 2]); assert.match(moved.seen[1], /The picture shows something new/); assert.equal(moved.minds[0].shown, 'p2', 'the one where it is seen');
  // Nothing moves: then "done" is not believed.
  const still = await doIt(['drag 10 10 to 90 10', 'done "Moved it"'], [grey(1)]); assert.equal(still.end.state, 'failed'); assert.match(still.seen[1], /The picture is exactly as before/); assert.match(still.end.say, /So the board cannot say that it worked/);
  // The Mac does not allow pictures yet: that is the reason, and what to press.
  const dark = await doing(['done "Yes"'], { said: 'move the clip', card, wordless: true, picture: async () => ({ why: 'not allowed' }) }); assert.deepEqual([dark.end.state, dark.end.needs, dark.seen.length], ['failed', 'pictures', 0]); assert.match(dark.end.say, /tells the Mac hardly anything.*Press Allow on its card/);
});

test('a button that says nothing about itself is only pressed with what the picture shows there, and is asked about by that', async () => {
  const things = [null, { role: 'AXButton', name: 'no name, top left, 2nd', nth: 0 }, { role: 'AXButton', name: 'Save', nth: 0 }]; const step = (line) => lineStep(line, (n) => things[n]);
  for (const line of ['press 1', 'open 1', 'final press 1', 'press 1 ""', 'press 1 "no name, top left, 2nd"']) assert.match(step(line).why, /without saying what it is/, line); assert.equal(step('press 2 "Delete"').name, undefined, 'what has words of its own keeps them'); assert.equal(step('menu 1').do, 'menu', 'a right click only opens a menu');
  const press = step('press 1 “Delete clip”'); assert.deepEqual(wire(press), { do: 'press', role: 'AXButton', name: 'no name, top left, 2nd', nth: 0 }, 'the reader finds it by where it lies'); assert.equal(deedOf(press), 'delete'); assert.equal(questionFor('delete', press, 'CapCut'), 'Press “Delete clip” in CapCut?'); assert.equal(deedOf(step('press 1 "Play"')), null); assert.equal(deedOf(step('press 1 "Buy"')), 'pay');
  assert.match(whyStuck([press], 'CapCut'), /took “Delete clip”/); assert.equal(mustAsk('account', step('press 1 "Confirm"'), { said: 'confirm it' }), false);
  // By its place as a name it is no way around that either.
  const r = await doing([() => 'press "no name, top left"', 'error "No"'], { said: 'press that one', nameless: true }); assert.match(r.seen[1], /Not possible: pressing \\?"no name, top left\\?" without saying what it is/); assert.equal(r.steps.length, 0);
  const yes = await doing([(i) => `press ${no(i, 'no name, top left')} "Delete clip"`, 'done "Gone"'], { said: 'press that one', nameless: true, reply: true }); assert.deepEqual(yes.asked, ['Press “Delete clip” in Notion?']); assert.equal(yes.steps.length, 1);
});

test('where an app says where its things lie, it clicks and drags at places without a picture', async () => {
  const r = await doing(['click 240 510 "Clip one"\ndrag 350 510 to 240 510', 'done "Shorter now"'], { said: 'make the clip shorter', places: true }); assert.match(r.seen[0], /\(thing #\d+: Clip one\) \[120-360, 480-540\]/); assert.deepEqual(r.steps.map((s) => [s.do, s.x ?? s.line]), [['click', 0.2], ['drag', [[350 / 1200, 0.85], [0.2, 0.85]]]]);
  const none = await doing(['click 240 510 "Clip one"', 'error "No"'], { said: 'click it' }); assert.match(none.seen[1], /in a picture it was not shown/, 'elsewhere it still needs one');
});

test('a task that names another thing than their own words do in the window now does not win over them', async () => {
  const r = await doing([(text) => `press ${no(text, 'Buy milk')}`, 'done "Ticked."'], { said: 'tick the first task', task: 'tick the first task (Pay rent)' });
  assert.match(r.seen[0], /tick the first task \(Pay rent\)\nIn the person's own words: tick the first task\n/); assert.match(r.minds[0].system, /their words and the window count\. Do not ask which/); assert.equal(r.end.state, 'done');
});
test('when it ends early after a line drawn in a picture, it says so', async () => {
  const r = await doing(['picture', 'drag 10 10 to 90 10', 'press "Buy now"'], { said: 'draw a line', card: { id: 'c', title: 'Notion', mac: 'Notion' }, picture: async () => ({ data: 'p', w: 100, h: 100 }), reply: false });
  assert.equal(r.end.state, 'stopped', 'they said no'); assert.match(r.end.say, /Left it there, so that was not done in Notion\. Before that it typed, clicked or dragged in it/);
});
