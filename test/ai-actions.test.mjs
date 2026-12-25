// Requests that change the board instead of drawing: what is heard, what Claude is told, what is done, and what is said about it. No real Claude is called.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createAI, createDrawing, createTagParser, mayRemove } from '../server/ai.mjs';
import { boardAsSeen, buildMessage, SYSTEM, wishOf } from '../server/prompt.mjs';
import { createStore } from '../server/store.mjs';

/* ---- Helpers ---- */
const temp = (t) => { const dir = mkdtempSync(join(tmpdir(), 'manifest-actions-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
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
  const { ai, ended } = artist(t, store); for (let i = 0; i < 3; i += 1) ai.start({ prompt: `slow ${i}` });
  const { id } = ai.start({ prompt: 'colour the third one, 3, green' });
  store.commit([{ op: 'remove', ids: [at(store, 'A').id] }]); store.commit([{ op: 'add', item: note('New') }]);
  const job = await ended(id); assert.equal(at(store, 'C').color, 'green'); assert.equal(at(store, 'D').color, 'amber');
  const seen = readFileSync(claude.file('claude.seen'), 'utf8'); assert.match(seen, /said in the request: 3 note amber "C"/); assert.match(seen, /\n2 note amber "B"[^]*\n4 note amber "D"/);
  assert.deepEqual([job.say, job.changed], ['Changed "C".', true]);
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
