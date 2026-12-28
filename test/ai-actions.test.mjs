// Requests that change the board instead of drawing: what is heard, what Claude is told, what is done, and what is said about it. No real Claude is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createAI, createDrawing, createTagParser, mayRemove, SIDE_WORDS } from '../server/ai.mjs';
import { boardAsSeen, buildMessage, SYSTEM, wishOf } from '../server/prompt.mjs';
import { createStore } from '../server/store.mjs';
import { clearView } from '../web/js/shared/place.js';

process.env.MANIFEST_PLACES = ''; // so that no test ever asks the Claude of whoever runs it
/* ---- Helpers ---- */
const temp = (t) => { const dir = mkdtempSync(join(tmpdir(), 'manifest-actions-')); t.after(async () => { await new Promise((ok) => setTimeout(ok, 150)); rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 100 }); }); return dir; };
function boardOf(t, items) {
  const dataDir = mkdtempSync(join(tmpdir(), 'manifest-actions-')); const store = createStore({ dataDir });
  t.after(() => { store.saveNow(); rmSync(dataDir, { recursive: true, force: true }); });
  items.forEach((item, i) => store.commit([{ op: 'add', item: { x: i * 700, y: 0, ...item } }], { undoable: false }));
  return store;
}
const note = (text, more = {}) => ({ type: 'note', text, ...more });
const drawing = (title, more = {}) => ({ type: 'visual', visualId: `v_${title.replace(/\W/g, '')}`, title, ...more });
const name = (item) => item.title ?? item.text ?? item.type;
/** "1 Costs, 2 Idea": what somebody sees, numbers first. */
const see = (store) => store.board.order.map((id) => store.board.items[id]).sort((a, b) => (a.n ?? 99) - (b.n ?? 99)).map((i) => `${i.n ?? '-'} ${name(i)}`).join(', ');
const at = (store, called) => Object.values(store.board.items).find((i) => name(i) === called);
function answer(store, prompt, text, options = {}) {
  const work = createDrawing({ store, visuals: { save: () => 'v_new' }, prompt, label: `Claude, ${prompt}`, ...options }); let said = '';
  const parser = createTagParser((e) => { if (e.name === 'say') { said = e.body || said; return; } if (e.type === 'open') work.open(e.attrs); else work.tag(e); });
  for (const part of [].concat(text)) if (typeof part === 'function') part(); else parser.push(part);
  parser.end(); const done = work.finish();
  return { ...done, say: [work.line(said), ...done.notes].join(' ') };
}
const USAGE = [drawing('Plan limits'), drawing('T3 Code usage'), drawing('Usage this week')];

/* ---- Hearing it ---- */
test('tells a change to the board from something to draw, through slips and loose words', () => {
  const heard = {
    change: ['clear evrything except my usage and what needs me', 'clera evrything exept the usage', 'can you please get rid of the old ones', 'remvoe the chart and the table', 'just keep the usage stuff', 'ok so clear everything thats not usage',
      'take the twitch one off the board', 'move everything under the note about Ada to the left', 'rename the weather one to Toronto weather', 'connect all the boxes to the usage chart', 'line up all the notes in a row', 'clear the new ones',
      'remove the legend from 3', 'clear the board. i dont understand it', 'delete the note, the chart and 5', 'clear everything, but not my usage. thanks', 'move 3 a bit to the left and delete 5'],
    both: ['clear everything and chart my usage', 'clear everything then usage by model', 'remove 3 and put a pie chart there instead', 'clear it all i want my calendar', 'i dont need the weather one anymore', 'sort my sessions by cost', 'swap 3 and 5',
      'delete the note, draw it as a chart', 'clear it all, timeline of my week', 'delete that and do it again', 'clear the board and show me what needs me', 'drop my calendar next to 3', 'clear twitch and usage'],
    null: ['chart my usage', 'which files did session 2 delete', 'how do i remove a card', 'go to usage in T3 Code and chart it', 'keep track of my water', 'a remote control app', 'remote work stats', 'connect 4', 'connect four game',
      'more charts about my usage', 'what needs me', 'turn 3 into a table', 'color theory wheel', 'move semantics in Rust explained', 'make a checklist to clear my desk', 'zoom out'],
  };
  for (const [want, all] of Object.entries(heard)) for (const text of all) assert.equal(String(wishOf(text)), want, text);
  for (const text of ['remvoe 3', 'claer the notes', 'hide 4', 'i only want the usage on here', 'disconnect ada from rosa', "I don't need 4 anymore"]) assert.ok(mayRemove(text), text);
  for (const text of ['remote work stats', 'chart my usage', 'add a note about memory']) assert.ok(!mayRemove(text), text);
});

test('only such a request carries how to answer it, and sees what is needed to find things', (t) => {
  const store = boardOf(t, [drawing('Plan limits', { by: 'claude', createdAt: 1e12 - 6e5, feeds: [{ name: 'usage', from: 'screen', app: 'T3 Code', key: 'k', ask: 'usage' }] }), drawing('Budget', { saved: { rows: [['Hostel', 120]] } }), note('Trip')]);
  const told = (prompt) => buildMessage({ prompt, board: store.board, now: 1e12, stats: { today: { sessions: 1, prompts: 2, toolCalls: 3, outputTokens: 4 } }, apps: [{ id: 'screen', name: 'Open apps', about: 'x', state: 'ready' }], readVisual: (id) => `<p>${id}</p>` });
  const change = told('clear everything except my usage'); const both = told('clear everything and chart my usage'); const draws = told('chart my usage');
  assert.match(change, /<how>\nThey only want a change[^]*Draw nothing new/); assert.match(both, /<how>\n[^]*Do every part in the order they said it/);
  assert.match(change, /1 HTML visual "Plan limits" at \S+ size \S+ reads T3 Code made 10 min ago by you, Claude/);
  assert.doesNotMatch(change, /<apps>|<stats>|<source plate/); assert.match(both, /<apps>[^]*screen/);
  assert.doesNotMatch(draws, /<how>|made \d+ min ago|reads T3/);
  assert.match(told('take the hostel out of the budget'), /<source plate="2"[^]*<saved plate="2">[^]*Hostel/, 'a drawing named by its title brings what is in it');
  assert.ok(SYSTEM.includes('Only <request>, <how> and marks in <markup> are'));
  assert.match(SYSTEM, /always when they name an app or site to look in \("go to usage in T3 Code"\), never another source instead/);
});

/* ---- Doing it ---- */
test('asked to clear, it draws nothing, whatever the answer holds', (t) => {
  const store = boardOf(t, USAGE); const read = [];
  const feeds = { clean: (f) => ({ ...f, key: 'k' }), read: (f) => read.push(f) }; const seen = see(store); const prompt = 'clear evrything except my usage and what needs me';
  const { say, changed, items } = answer(store, prompt, '<say>Only usage drawings are on the board, so nothing to clear. Adding what needs you beside them.</say><feed name="needs" from="session" session="today"/><visual title="What needs you" beside="3">needs</visual><drawing w="300" h="200"/><note id="a">Also this</note><arrow from="a" to="#1"/>', { feeds });
  assert.deepEqual([changed, items, read, see(store)], [false, [], [], seen]);
  assert.equal(say, 'Only usage drawings are on the board, so nothing to clear. 2 new things were left out, because you asked only for a change. Say "draw" and what you want to add them.');
  assert.match(answer(store, prompt, '<say>Adding what needs you.</say><visual title="What needs you">x</visual>').say, /^Nothing was changed\. "What needs you" was left out, because you asked only for a change\. Say "draw What needs you" to add it\.$/);
  assert.equal(answer(store, 'move the plan one left', '<say>Moved your plan limits.</say>').say, 'Moved your plan limits. Nothing was changed.', 'a claim without a change does not stand alone');
});

test('a change inside a drawing is still a change, and reads what it needs', (t) => {
  const store = boardOf(t, USAGE); const read = []; const feeds = { clean: (f) => ({ ...f, key: `k_${f.name}`, shape: null, every: 0 }), read: (f) => read.push(f.name) };
  const { items, say } = answer(store, 'remove the legend from 2', '<say>Took the legend off your T3 Code usage.</say><feed name="usage" from="ai-usage"/><visual replace="2">usage</visual>', { feeds });
  assert.deepEqual([items.length, read, at(store, 'T3 Code usage').visualId, say], [1, ['usage'], 'v_new', 'Took the legend off your T3 Code usage.']);
});

test('clears all but some in one change: strokes and loose arrows go, an arrow between two that stay does not', (t) => {
  const store = boardOf(t, [note('A'), note('B'), note('C'), note('D'), { type: 'ink', points: [[0, 0], [9, 9]] }]); const id = (n) => at(store, n).id; const changes = []; store.on('board', (c) => changes.push(c));
  store.commit([{ op: 'add', item: { type: 'arrow', from: { id: id('B') }, to: { id: id('D') }, label: 'stays' } }, { op: 'add', item: { type: 'arrow', from: { id: id('A') }, to: { id: id('B') } } }], { undoable: false }); changes.length = 0; const before = see(store);
  const { say } = answer(store, 'clear everything except B and D', '<say>Cleared the rest and kept B and D.</say><remove item="all" keep="2,4"/>');
  assert.deepEqual(Object.values(store.board.items).map((i) => i.label ?? i.text), ['B', 'D', 'stays']); assert.deepEqual(changes.filter((c) => c.ops.length).map((c) => c.ops.map((o) => o.op)), [['remove', 'number']]);
  assert.equal(say, 'Cleared the rest and kept B and D. The numbers closed up.');
  assert.equal(store.undo().ok, true); assert.equal(see(store), before); assert.equal(store.undo().ok, false, 'one step');
  const kept = answer(store, 'clear everything except the zebra', '<say>Cleared everything.</say><remove item="all" keep="99"/>');
  assert.equal(kept.changed, false); assert.match(kept.say, /what should stay was not found/); assert.equal(see(store), before);
});

test('numbers in an answer mean what was shown at the start, also after a removal, and undo gives them back', (t) => {
  const store = boardOf(t, [note('A'), note('B'), note('C'), drawing('D'), { type: 'session', sessionId: 's5' }, note('F')]); const before = see(store); const read = [];
  const feeds = { clean: (f) => { read.push([f.from, f.of]); return { ...f, key: f.name, shape: null, every: 0 }; }, read() {} };
  const { say, notes } = answer(store, 'delete A and C, rename D, connect B to F and make a list of what card 5 did', `<say>Removed 1 and 3, renamed 4 and connected 2 to 6.</say><remove item="1"/><remove item="3"/><remove item="1"/><edit item="4">Plan</edit><arrow from="#2" to="#6"/><feed name="work" from="session" session="5"/><feed name="kept" from="board" item="#4"/><visual title="What it did">work kept</visual>`, { feeds });
  assert.equal(see(store), '1 B, 2 Plan, 3 session, 4 F, 5 What it did, - arrow'); const [arrow] = Object.values(store.board.items).filter((i) => i.type === 'arrow');
  assert.deepEqual([arrow.from.id, arrow.to.id], [at(store, 'B').id, at(store, 'F').id]);
  assert.deepEqual(read, [['session', 's5'], ['board', at(store, 'Plan').id]]);
  assert.deepEqual(notes, []); assert.equal(say, 'Removed "A" and "C". Changed "Plan". Drew "What it did". The numbers closed up.');
  store.undo(); assert.equal(see(store), before); store.redo(); assert.equal(see(store), '1 B, 2 Plan, 3 session, 4 F, 5 What it did, - arrow'); store.undo(); assert.equal(see(store), before);
});

test('the last line names no number that means something else by now, and leaves amounts alone', (t) => {
  const line = (say, prompt = 'delete the first two') => answer(boardOf(t, [note('A'), note('B'), note('C'), drawing('D')]), prompt, `<say>${say}</say><remove item="1,2"/>`).say;
  assert.equal(line('Removed 2 old notes and kept your drawing.'), 'Removed 2 old notes and kept your drawing. The numbers closed up.');
  assert.equal(line('Took off 2 of them.'), 'Took off 2 of them. The numbers closed up.');
  assert.equal(line('Kept 3 beside 4. Nothing is called "tea"; say "make a tea list" to add it.'), 'Removed "A" and "B". Nothing is called "tea"; say "make a tea list" to add it. The numbers closed up.');
  // A problem names the item by the number it has at the end.
  const store = boardOf(t, [note('A'), { type: 'session', sessionId: 's' }]);
  assert.match(answer(store, 'rename the card and delete A', '<say>Did both.</say><edit item="2">x</edit><remove item="1"/>').say, /1 is a live card/);
});

test('says what it could not touch, and claims nothing that did not happen', (t) => {
  const store = boardOf(t, [note('A'), note('B'), note('C')]);
  const kept = answer(store, 'line up all the notes', '<say>Removed B.</say><remove item="2"/>'); assert.equal(kept.say, 'Nothing was changed. 2 stayed on the board, because you did not ask to remove anything.');
  // Somebody else took B off while Claude was writing: 2 is C by now, and C is not touched.
  const { say } = answer(store, 'rename B to Tea', ['<say>Renamed it to Tea.</say>', () => store.commit([{ op: 'remove', ids: [at(store, 'B').id] }]), '<edit item="2">Tea</edit>']);
  assert.equal(see(store), '1 A, 2 C'); assert.equal(say, 'Renamed it to Tea. Nothing was changed. "B" left the board meanwhile, so that part was skipped.');
});

test('does both in the order said, on the space that became free', (t) => {
  const store = boardOf(t, [note('A', { x: 300, y: 200 }), note('B', { x: 600, y: 200 })]); const before = see(store);
  const { say, items } = answer(store, 'clear everything and chart my usage', ['<say>Cleared the board and drew your usage.</say><remove item="all"/>', '<visual title="Usage" w="600" h="400">', () => assert.equal(see(store), ''), 'x</visual>'], { viewport: { x: 0, y: 0, w: 1000, h: 800 } });
  const { x, y, w, h, n } = store.board.items[items[0]]; assert.deepEqual([n, Math.abs(x + w / 2 - 500) <= 10, Math.abs(y + h / 2 - 400) <= 10], [1, true, true]); assert.equal(say, 'Cleared the board and drew your usage.');
  store.undo(); assert.equal(see(store), before);
  // What was moved is out of the way before the place of a new drawing is chosen.
  answer(store, 'move A next to B and make a chart', '<move item="1" beside="2"/><visual title="New" beside="2">x</visual>'); const [a, b] = [at(store, 'A'), at(store, 'New')];
  assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, 'they do not overlap');
});

test('undo gives the old numbers back when a card arrived meanwhile', (t) => {
  const store = boardOf(t, [note('A'), note('B')]);
  answer(store, 'clear everything and make a list', ['<remove item="all"/><visual title="List">x</visual>', () => store.commit([{ op: 'add', item: { type: 'session', sessionId: 's9', y: 3000 } }], { undoable: false })]);
  assert.equal(see(store), '1 List, 2 session'); store.undo(); assert.equal(see(store), '1 A, 2 B, 3 session');
});

/* ---- Waiting its turn ---- */
function fakeClaude(t, body) {
  const dir = temp(t); const file = join(dir, 'claude');
  writeFileSync(file, `#!${process.execPath}
const fs = require('node:fs'); const { setTimeout: wait } = require('node:timers/promises'); const input = fs.readFileSync(0, 'utf8');
const line = (o) => process.stdout.write(JSON.stringify(o) + '\\n'); const say = (text) => line({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text } } });
(async () => { ${body} line({ type: 'result', subtype: 'success', is_error: false }); })();
`); chmodSync(file, 0o755);
  const old = process.env.PATH; process.env.PATH = `${dir}${delimiter}${old}`; t.after(() => { process.env.PATH = old; }); return { file: (n) => join(dir, n) };
}
function artist(t, store) {
  const ai = createAI({ store, sessions: { list: () => [], stats: () => null }, dataDir: temp(t), port: 4852 }); t.after(() => ai.stop());
  const ended = (id) => new Promise((ok) => { const look = setInterval(() => { const job = ai.jobs().find((j) => j.id === id); if (job?.endedAt) { clearInterval(look); ok(job); } }, 10); });
  return { ai, ended };
}

test('a request that waited means the numbers its person saw', async (t) => {
  const store = boardOf(t, [note('A'), note('B'), note('C'), note('D')]);
  const claude = fakeClaude(t, `if (/<request>\\s*slow/.test(input)) await wait(400); else { fs.writeFileSync(process.argv[1] + '.seen', input); say('<say>Turned 3 green.</say><edit item="3" color="green"/>'); }`);
  const { ai, ended } = artist(t, store); const slow = [0, 1, 2].map((i) => ai.start({ prompt: `slow ${i}` }).id);
  const { id } = ai.start({ prompt: 'colour the third one, 3, green' });
  store.commit([{ op: 'remove', ids: [at(store, 'A').id] }]); store.commit([{ op: 'add', item: note('New') }]);
  const job = await ended(id); assert.equal(at(store, 'C').color, 'green'); assert.equal(at(store, 'D').color, 'amber');
  const seen = readFileSync(claude.file('claude.seen'), 'utf8'); assert.match(seen, /<things>\n3 amber note "C"/); assert.match(seen, /\n2 amber note "B"[^]*\n4 amber note "D"/);
  assert.deepEqual([job.say, job.changed], ['Changed "C".', true]); await Promise.all(slow.map(ended));
  const board = { order: ['x', 'y'], items: { x: { id: 'x', n: 1 }, y: { id: 'y', n: 2 } } };
  assert.equal(boardAsSeen(board, { x: 1, y: 2 }), board); assert.deepEqual(Object.values(boardAsSeen(board, { x: 2 }).items).map((i) => i.n), [2, 3]);
});

test('a removal by itself: said as it was done, and a stop says what stays', async (t) => {
  const store = boardOf(t, [note('A'), note('B'), note('C')]); const { ai, ended } = artist(t, store);
  fakeClaude(t, `say('<say>Removed the first note.</say><remove item="1"/>'); if (input.includes('slowly')) await wait(60000);`);
  const job = await ended(ai.start({ prompt: 'delete the first note' }).id); assert.deepEqual([job.state, job.say, job.items, job.changed], ['done', 'Removed the first note. The numbers closed up.', [], true]);
  const { id } = ai.start({ prompt: 'delete the first note slowly' }); while (Object.keys(store.board.items).length > 1) await new Promise((ok) => setTimeout(ok, 10));
  ai.cancel(id); assert.equal((await ended(id)).say, 'Stopped. What was changed so far stays. Undo puts it back.'); store.undo(); assert.equal(see(store), '1 B, 2 C');
});

/* ---- Moving, sizing and plain commands, in the words the board itself uses ---- */
const VIEW = { x: 0, y: 0, w: 1440, h: 900, scale: 1 };
const box = (item) => [item.x, item.y, item.x + item.w, item.y + item.h];
/** Whether two things stand edge against edge, and at which side of the second the first is. */
const touchesAt = (a, b) => { const [l, t, r, d] = box(a); const [L, T, R, D] = box(b); const across = l < R && r > L; const down = t < D && d > T; return down && l === R ? 'right' : down && r === L ? 'left' : across && t === D ? 'bottom' : across && d === T ? 'top' : null; };
const clear = (store) => { const all = Object.values(store.board.items).filter((i) => i.w && !['frame', 'arrow'].includes(i.type)); return all.every((a, i) => all.slice(i + 1).every((b) => !(a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y))); };

test('puts things where the words say, several at once, and says what was so already', (t) => {
  const items = () => [drawing('Chart', { x: 0, y: 0, w: 640, h: 480 }), drawing('Twitch', { x: 700, y: 0, w: 480, h: 520 }), note('Red', { x: 200, y: 700 }), note('Blue', { x: 500, y: 700 }), note('Green', { x: 800, y: 700 }), { type: 'frame', title: 'Ideas', x: 0, y: 1000, w: 700, h: 500 }, note('In it', { x: 60, y: 1080 })];
  const done = (text, prompt = 'do it', more = {}) => { const store = boardOf(t, items()); const out = answer(store, prompt, text, { viewport: VIEW, ...more }); return { store, out, at: (called) => at(store, called) }; };
  let r = done('<move item="3" to="1" rel="touch" side="bottom"/><say>Put it there.</say>'); assert.equal(touchesAt(r.at('Red'), r.at('Chart')), 'bottom'); assert.equal(r.out.say, 'Put it there.'); r.store.undo(); assert.deepEqual([r.at('Red').x, r.at('Red').y], [200, 700]);
  r = done('<move item="3,4 and 5" to="2" as="column" side="right"/>'); assert.ok(clear(r.store)); assert.equal(new Set(['Red', 'Blue', 'Green'].map((n) => r.at(n).x)).size, 1); assert.ok(r.at('Red').x >= r.at('Twitch').x + r.at('Twitch').w);
  r = done('<move item="3" to="1" rel="around"/><move item="4" to="1" rel="around"/><move item="5" to="1" rel="around"/>'); const c = r.at('Chart'); assert.ok(new Set(['Red', 'Blue', 'Green'].map((n) => { const [l, tt, rr, d] = box(r.at(n)); return rr <= c.x ? 'left' : l >= c.x + c.w ? 'right' : d <= c.y ? 'top' : tt >= c.y + c.h ? 'bottom' : 'on'; })).size === 3, 'one tag each still goes around it');
  r = done('<move item="3" to="view" side="left"/>'); assert.equal(r.at('Red').x, clearView(VIEW).x);
  r = done('<move item="3" to="1" rel="touch" side="top-left"/>'); assert.ok(r.at('Red').x >= 0 && r.at('Red').x < 60 && r.at('Red').y >= 0 && r.at('Red').y < 90, 'a corner is within it');
  r = done('<move item="2" rel="away" side="right"/>'); assert.ok(r.at('Twitch').x >= 1020, 'off to the side is past everything there');
  r = done('<move item="3" by="40,-20"/>'); assert.deepEqual([r.at('Red').x, r.at('Red').y], [240, 680]);
  r = done('<move item="6" x="100" y="1000"/>'); assert.deepEqual([r.at('Ideas').x, r.at('In it').x], [100, 160], 'what stands in a frame goes along');
  r = done('<move item="3" to="6" rel="in"/>'); assert.ok(r.at('Red').y > 1000 && r.at('Red').x > 0); assert.ok(clear(r.store));
  r = done('<move item="3" to="99" rel="touch"/>'); assert.match(r.out.say, /no 99 on the board/); assert.ok(!r.out.changed);
  r = done('<move item="3" to="1" rel="touch" side="bottom"/>'); const again = answer(r.store, 'again', '<move item="3" to="1" rel="touch" side="bottom"/><say>Moved it to the bottom.</say>', { viewport: VIEW }); assert.ok(!again.changed); assert.match(again.say, /^3 is already /);
  r = done('<move item="3" to="1" rel="touch"/><say>Put the red note against the top of the chart.</say>'); assert.notEqual(touchesAt(r.at('Red'), r.at('Chart')), 'top'); assert.doesNotMatch(r.out.say, /\btop\b/, 'the side it really took'); assert.match(r.out.say, new RegExp(touchesAt(r.at('Red'), r.at('Chart'))));
});

test('sizes by another thing, by a share, and up to an edge', (t) => {
  const items = [drawing('Chart', { x: 0, y: 0, w: 640, h: 480 }), note('Red', { x: 0, y: 700, w: 220, h: 160 }), note('Blue', { x: 800, y: 700, w: 220, h: 160 }), { type: 'text', text: 'Big', size: 'm', x: 0, y: 1000, w: 200, h: 40 }];
  const done = (text, more = {}) => { const store = boardOf(t, items); const out = answer(store, 'do it', text, { viewport: VIEW, ...more }); return { store, out, at: (called) => at(store, called) }; };
  let r = done('<resize item="2" like="1" dim="w"/>'); assert.deepEqual([r.at('Red').w, r.at('Red').h], [640, 160]);
  r = done('<resize item="2,3" like="1" share="0.5"/>'); assert.deepEqual([r.at('Red').w, r.at('Red').h, r.at('Blue').w], [320, 240, 320]);
  r = done('<resize item="2" reach="3"/>'); assert.equal(r.at('Red').x + r.at('Red').w, 800);
  r = done('<resize item="1" times="50%"/>'); assert.deepEqual([r.at('Chart').w, r.at('Chart').h], [320, 240]);
  r = done('<resize item="4" times="1.6"/>'); assert.equal(r.at('Big').size, 'l'); assert.equal(r.out.deeds.find((d) => d.how === 'resized').items[0].name, '"Big"');
});

test('a plain command goes through the grammar of the board, in one undo step with the rest', (t) => {
  const items = () => [note('A', { x: 0 }), note('B', { x: 400 }), drawing('Chart', { x: 800, w: 640, h: 480, feeds: [{ name: 'usage', from: 'usage', key: 'usage' }] })];
  let store = boardOf(t, items()); let out = answer(store, 'swap a and b and make b red', '<do>swap 1 and 2</do><edit item="2" color="red"/><say>Swapped them.</say>', { viewport: VIEW });
  assert.deepEqual([at(store, 'A').x, at(store, 'B').x, at(store, 'B').color, out.say], [400, 0, 'red', 'Swapped them.']); store.undo(); assert.deepEqual([at(store, 'A').x, at(store, 'B').x, at(store, 'B').color], [0, 400, 'amber']);
  out = answer(store, 'box them', '<frame around="1,2" color="red" title="Pair"/>'); const frame = at(store, 'Pair'); assert.equal(frame.color, 'red'); assert.ok(frame.x < 0 && frame.x + frame.w > 620); store.undo();
  out = answer(store, 'a line around both', '<do>put a ink frame around 1 and 2</do>'); assert.ok(out.changed); assert.equal(store.board.order.filter((id) => store.board.items[id].type === 'frame').length, 1); store.undo();
  out = answer(store, 'swap them and push both against the chart', '<do>swap 1 and 2</do><move item="1,2" to="3" rel="touch" side="bottom"/>', { viewport: VIEW }); assert.ok(at(store, 'B').x < at(store, 'A').x, 'they stay swapped'); assert.equal(touchesAt(at(store, 'A'), at(store, 'Chart')), 'bottom'); store.undo();
  out = answer(store, 'one more of the chart', '<do>duplicate 3</do>'); assert.equal(Object.values(store.board.items).filter((i) => i.visualId === 'v_Chart').length, 2); store.undo();
  // Something to do inside an app too, with the person's own words: they decide what may be done without asking.
  out = answer(store, 'tick the milk', '<act app="Notion">mark Buy milk as done</act><say>Working in Notion.</say>', { quick: true, opens: { hands: true } }); assert.deepEqual([out.acts, out.changed, out.say], [[{ action: 'hands', args: { app: 'Notion', task: 'mark Buy milk as done', said: 'tick the milk' } }], false, 'Working in Notion.']);
  out = answer(store, 'tick the milk', '<act app="Notion">mark Buy milk as done</act>', { opens: {} }); assert.deepEqual(out.acts, []); assert.match(out.say, /Manifest app on a Mac/); assert.deepEqual(answer(store, 'x', '<act app="Notion"></act><act>do it</act>', { opens: { hands: true } }).acts, []);
  // A slip beside one that is clear is nothing to them. Alone it is said.
  out = answer(store, 'tick the milk', '<act item="1">placeholder</act><act app="Notion">mark Buy milk as done</act><say>On it.</say>', { quick: true, opens: { hands: true } }); assert.deepEqual([out.acts.length, out.say], [1, 'On it.']);
  out = answer(store, 'tick the milk', '<act item="1">placeholder</act>', { quick: true, opens: { hands: true } }); assert.deepEqual(out.acts, []); assert.match(out.say, /not clear what to do/);
  // What only the page can do goes to the page that asked, and is no change.
  out = answer(store, 'closer look at the chart', '<do>zoom to 3</do><say>Here is the chart.</say>', { viewport: VIEW, quick: true }); assert.deepEqual([out.acts, out.changed, out.say], [[{ action: 'zoomTo', args: { ids: [at(store, 'Chart').id] } }], false, 'Here is the chart.']);
  out = answer(store, 'scroll down', '<do>scroll down</do><say>Further down.</say>', { viewport: VIEW, quick: true }); assert.deepEqual([out.acts.map((a) => a.action), out.changed], [['pan'], false]);
});

test('a plain command does nothing that nobody asked for, and nothing outside the board', (t) => {
  const store = boardOf(t, [note('A'), note('B'), drawing('Chart', { feeds: [{ name: 'usage', from: 'usage', key: 'usage' }] })]); const before = see(store);
  const tell = (text, prompt = 'make it look nice') => answer(store, prompt, text, { viewport: VIEW, quick: true, cards: [{ id: 's1', title: 'Fix it', state: 'waiting' }] });
  store.commit([{ op: 'add', item: { type: 'note', text: 'C', x: 2100, y: 0 } }], { undoable: false }); const all = see(store); for (const said of ['clear the board', 'delete everything except 3']) { const out = tell(`<do>${said}</do><say>Cleared it.</say>`); assert.equal(see(store), all, said); assert.match(out.say, /stayed on the board/); assert.doesNotMatch(out.say, /Cleared/); }
  assert.match(tell('<do>remove 4</do><say>Closed it.</say>', 'I am done with C').say, /Closed it/, 'one or two may go without a word for it: Undo is beside it'); assert.equal(see(store), before);
  for (const said of ['refresh 3', 'refresh everything', 'play the newest video from Ada', 'open session s1', 'open settings', 'show my apps', 'use the best model', 'draw a map of the city', 'stop', 'keep 3 live', 'update the app', 'https://example.com']) { const out = tell(`<do>${said}</do>`); assert.equal(see(store), before, said); assert.deepEqual([out.changed, out.acts], [false, []], said); }
  assert.deepEqual(tell('<do>go back to the last view</do>').acts, [{ action: 'lookBack', args: {} }]);
  assert.match(tell('<do>juggle 1 and 2</do><say>Juggled them.</say>').say, /^Nothing was changed\. The board cannot do "juggle 1 and 2"\.$/);
  tell('<do>remove 1</do>', 'get rid of the first note'); assert.equal(see(store), '1 B, 2 Chart');
});

test('not that one but this: takes back the last thing first, and never its own work', (t) => {
  const store = boardOf(t, [note('A', { x: 0 }), note('B', { x: 400 })]); store.commit([{ op: 'update', id: at(store, 'A').id, patch: { color: 'red' } }], { label: 'Made 1 red' });
  const out = answer(store, 'not that one, 2', '<do>undo</do><edit item="2" color="red"/><say>Made the second one red instead.</say>', { quick: true }); assert.deepEqual([at(store, 'A').color, at(store, 'B').color, out.changed], ['amber', 'red', true]);
  answer(store, 'and undo', '<edit item="1" color="green"/><do>undo</do>', { quick: true }); assert.deepEqual([at(store, 'A').color, at(store, 'B').color], ['green', 'red']);
});

test('something new goes to the side that was named', (t) => {
  const store = boardOf(t, [drawing('Chart', { x: 0, y: 0, w: 640, h: 480 })]);
  answer(store, 'chart my cost at the right edge of 1', '<visual title="Cost" beside="1" side="right" rel="touch" w="400" h="300"><p>x</p></visual>', { viewport: VIEW }); assert.equal(touchesAt(at(store, 'Cost'), at(store, 'Chart')), 'right');
  answer(store, 'a note left of 1', '<note beside="1" side="left">Left</note>', { viewport: VIEW }); assert.ok(at(store, 'Left').x + at(store, 'Left').w <= 0); assert.ok(clear(store));
});

test('what is still to do with the answer of an app goes along, and a note can stand under two things', (t) => {
  const store = boardOf(t, [drawing('Costs', { x: 0, y: 0, w: 400, h: 300 }), drawing('Sales', { x: 500, y: 0, w: 400, h: 300 })]); const quick = { quick: true, viewport: VIEW, opens: { hands: true } };
  const out = answer(store, 'find the mail and put it by the costs', '<act app="Mail">find it</act><then>put it on a note beside 1</then><say>Working in Mail.</say>', quick); assert.deepEqual(out.acts.map((a) => [a.action, a.args.task, a.args.then]), [['hands', 'find it', 'put it on a note beside 1']]);
  assert.deepEqual(answer(store, 'x', '<then>alone</then>', quick).acts, []); answer(store, 'write under both that they fit', '<note beside="1,2" side="bottom">They fit</note><say>Wrote it.</say>', quick); const note_ = at(store, 'They fit'); assert.ok(note_.y >= 300 && note_.x >= 0 && note_.x < 900, JSON.stringify([note_.x, note_.y]));
});
test('a request about what is there gets the short instruction, and one that needs a drawing still gets it', async (t) => {
  const store = boardOf(t, [note('A', { x: 0, y: 0 }), note('B', { x: 900, y: 0 }), drawing('Chart', { x: 0, y: 500, w: 640, h: 480 })]); const { ai, ended } = artist(t, store);
  const claude = fakeClaude(t, `const args = process.argv; const act = args[args.indexOf('--system-prompt') + 1].startsWith('You are the mind'); fs.appendFileSync(args[1] + '.seen', JSON.stringify([act, args[args.indexOf('--model') + 1], input]) + '\\n');
    if (!act) say('<say>Drawing it.</say><visual title="Drawn"><p>x</p></visual>'); else if (/gizmo/.test(input)) say('<move item="1" to="2" rel="beside"/><draw/>'); else if (/blue/.test(input)) say('<edit item="3" color="cobalt"/><say>Made it blue.</say>'); else if (/nothing/.test(input)) say(' '); else say('<move item="1" to="2" rel="touch" side="left"/><do>zoom to 1</do><say>Put A against the left of B.</say>');`);
  const seen = () => readFileSync(claude.file('claude.seen'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); const run = async (prompt, more = {}) => ended(ai.start({ prompt, model: 'claude-sonnet-5-6', viewport: VIEW, ...more }).id);
  let job = await run('shove A right up against B'); assert.deepEqual([job.state, job.say, job.quick, job.acts.map((a) => a.action)], ['done', 'Put A against the left of B.', true, ['zoomTo']]); assert.equal(touchesAt(at(store, 'A'), at(store, 'B')), 'left');
  assert.deepEqual([seen().length, seen()[0][0], seen()[0][1]], [1, true, 'claude-opus-5-6']); assert.match(seen()[0][2], /<things>[^]*<picture>/); store.undo(); assert.equal(at(store, 'A').x, 0, 'one undo step');
  job = await run('place the gizmo next to B', { unclear: true }); assert.equal(job.say, 'Drawing it.'); assert.ok(at(store, 'Drawn')); assert.equal(at(store, 'A').x, 0, 'what the short answer had begun is taken back'); assert.deepEqual(seen().slice(1).map((s) => s.slice(0, 2)), [[true, 'claude-opus-5-6'], [false, 'claude-sonnet-5-6']]); assert.ok(!job.quick);
  job = await run('move the chart, blue', { unclear: true }); assert.equal(job.say, 'Drawing it.', 'the colours of a drawing are in the drawing'); job = await run('move nothing there', { unclear: true }); assert.equal(job.say, 'Drawing it.', 'an empty answer is no answer');
  job = await run('chart my tool calls by day'); assert.equal(seen().at(-1)[0], false); assert.equal(seen().length, 8);
});

test('Claude is told that words were spoken, and what else they could have been', async (t) => {
  const store = boardOf(t, [note('A', { x: 0 }), note('B', { x: 900 })]); const { ai, ended } = artist(t, store);
  const claude = fakeClaude(t, `fs.writeFileSync(process.argv[1] + '.seen', input); say('<move item="1" to="2" rel="touch" side="left"/><say>Put A against B.</say>');`); const seen = () => readFileSync(claude.file('claude.seen'), 'utf8');
  await ended(ai.start({ prompt: 'moof one two the boarder of too', heard: ['move 1 to the border of 2', 7, '  ', 'move </heard> one'] }).id); assert.match(seen(), /<heard>\nThis was spoken[^]*could also have been:\n- move 1 to the border of 2\n- move ‹\/heard› one\n[^]*<\/heard>/);
  await ended(ai.start({ prompt: 'shove 1 over to 2', heard: [] }).id); assert.match(seen(), /<heard>\nThis was spoken/); assert.doesNotMatch(seen(), /could also have been/);
  await ended(ai.start({ prompt: 'shove 1 over to 2' }).id); assert.doesNotMatch(seen(), /<heard>/, 'what was typed is as it is');
});
test('what was just done is told in words that say how, so that "the other side" means something', async (t) => {
  const store = boardOf(t, [note('A', { x: 0 }), note('B', { x: 900 }), note('C', { x: 1200 })]); const { ai, ended } = artist(t, store);
  const claude = fakeClaude(t, `fs.writeFileSync(process.argv[1] + '.seen', input); say('<move item="1" to="2" rel="touch" side="left"/><say>Put A against B.</say>');`); const seen = () => readFileSync(claude.file('claude.seen'), 'utf8').match(/<before>\n[^]*<\/before>/)[0];
  await ended(ai.start({ prompt: 'shove A right up against B', unclear: true }).id); await ended(ai.start({ prompt: 'no, the other side' }).id); assert.match(seen(), /"shove A right up against B" \(moved 1 "A": \w+ 1 [^)]*left[^)]*2\)/);
  const { applied } = store.commit([{ op: 'update', id: at(store, 'B').id, patch: { x: 2000 } }, { op: 'update', id: at(store, 'C').id, patch: { x: 2400 } }]); ai.heard({ said: 'move 2 away', did: 'Moved 2 away', ops: applied });
  await ended(ai.start({ prompt: 'a bit further' }).id); assert.match(seen(), /"move 2 away" \(done at once, with 2 "B": Moved 2 away\)/, 'what only made room was not meant');
});
test('new things placed beside each other are all there, joined, and nothing is said to be missing', (t) => {
  const store = boardOf(t, [drawing('Tool calls')]);
  const done = answer(store, 'draw how rain forms in three boxes below 1', '<say>Drawing three boxes for how rain forms, below plate 1.</say><shape id="evap" kind="rect" beside="1" side="below" rel="beside" w="200" h="112">Vapor rises</shape><shape id="cond" kind="rect" beside="evap" side="right" rel="beside" w="200" h="112">Clouds</shape><shape id="rain" kind="rect" beside="cond" side="right" rel="beside" w="200" h="112">Rain</shape><arrow from="evap" to="cond">cools</arrow><arrow from="cond" to="rain">merges</arrow>');
  assert.doesNotMatch(done.say, /There is no|skipped/); const [a, b, c, on] = ['Vapor rises', 'Clouds', 'Rain', 'Tool calls'].map((called) => at(store, called)); assert.ok(a.y >= on.y + on.h, 'below 1'); assert.ok(a.x + a.w <= b.x && b.x + b.w <= c.x, 'in a row'); assert.ok(Math.abs(a.y - b.y) < 2 && Math.abs(b.y - c.y) < 2);
  assert.deepEqual(Object.values(store.board.items).filter((i) => i.type === 'arrow').map((i) => [i.from.id, i.to.id]), [[a.id, b.id], [b.id, c.id]]);
});

test('words that only sound like a side do not make an answer untrue', () => {
  const of = (s) => Object.keys(SIDE_WORDS).filter((k) => SIDE_WORDS[k].test(s)).join();
  for (const [s, want] of [['The note sits right next to your budget now.', ''], ["Right, that's done.", ''], ['All right, moved it.', ''], ['Snug, right up against the plan.', ''], ['I left the rest where it was.', ''], ["Just Notion and Spotify left!", ''], ["What's left is the dentist.", ''], ["It's over there by the budget.", ''], ['Put it to the right of the budget.', 'right'], ['It hangs on the left of the plan.', 'left'], ['Left of the plan it goes.', 'left'], ['Now on its right.', 'right'], ["The logo's left of the plan now.", 'left'], ['Hung it above the plan.', 'top'], ['It is under the calendar.', 'bottom'], ['It sits right under the calendar.', 'bottom']]) assert.equal(of(s), want, s);
});
