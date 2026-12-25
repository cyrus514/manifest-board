// The numbers people say out loud: always 1, 2, 3 without a gap, the same on every page, and back where they were after an undo.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.mjs';
import { createClient } from '../web/js/shared/client.js';
import { applyOps, closedUp, emptyBoard, numbered, sayClosedUp, sayMoved } from '../web/js/shared/ops.js';

const note = (id, more = {}) => ({ op: 'add', item: { id, type: 'note', text: id, ...more } });
const remove = (...ids) => [{ op: 'remove', ids }];
/** "a b c": who has number 1, 2 and 3. Fails when a number is missing or given twice. */
function line(board) {
  const all = numbered(board); assert.deepEqual(all.map((i) => i.n), all.map((_, i) => i + 1), 'the numbers run from 1 without a gap');
  return all.map((i) => i.id).join(' ');
}
const whole = (board) => structuredClone({ items: board.items, order: board.order });
/** A store in a folder of its own. `saved` is a board that was there before. */
function open(t, saved) {
  const dataDir = mkdtempSync(join(tmpdir(), 'manifest-numbers-')); if (saved) writeFileSync(join(dataDir, 'board.json'), JSON.stringify(saved));
  const s = createStore({ dataDir }); t.after(() => { s.saveNow(); rmSync(dataDir, { recursive: true, force: true, maxRetries: 5 }); }); return s;
}
function shop(t, ids = 'a b c d') { const s = open(t); s.commit(ids.split(' ').map((id) => note(id)), { undoable: false }); return s; }

/* ---- The model ---- */
test('a removal closes the numbers up, and arrows, pen strokes and scenes never count', () => {
  const b = emptyBoard();
  applyOps(b, [note('a'), { op: 'add', item: { id: 'v', type: 'scene', title: 'Launch' } }, note('b'), { op: 'add', item: { id: 'ink', type: 'ink', points: [[0, 0], [9, 9]] } }, note('c'), note('d')]);
  applyOps(b, [{ op: 'add', item: { id: 'ab', type: 'arrow', from: { id: 'a' }, to: { id: 'b' } } }]);
  assert.equal(line(b), 'a b c d');
  const { applied } = applyOps(b, remove('b'));
  assert.equal(line(b), 'a c d'); assert.deepEqual(applied.at(-1), { op: 'number', of: { c: 2, d: 3 } }); assert.ok(!b.items.ab && b.items.v && b.items.ink);
  assert.deepEqual(applyOps(b, remove('d')).applied, [{ op: 'remove', ids: ['d'] }], 'nothing after it, so no number changes');
  assert.deepEqual(applyOps(b, remove('ink')).applied.map((o) => o.op), ['remove']);
});

test('numbers follow the order people see them in, not the stacking', () => {
  const b = emptyBoard(); applyOps(b, 'a b c d e'.split(' ').map((id) => note(id)));
  applyOps(b, [{ op: 'order', id: 'b', to: 'front' }, { op: 'order', id: 'e', to: 'back' }]); assert.equal(line(b), 'a b c d e');
  applyOps(b, remove('a', 'c')); assert.equal(line(b), 'b d e');
});

test('a bad change puts every number back', () => {
  const b = emptyBoard(); applyOps(b, 'a b c d'.split(' ').map((id) => note(id))); const before = structuredClone(b);
  assert.throws(() => applyOps(b, [...remove('b'), note('x'), { op: 'number', of: { d: 1 } }, { op: 'update', id: 'gone', patch: { x: 1 } }])); assert.deepEqual(b, before);
  assert.throws(() => applyOps(b, [{ op: 'number', of: { a: 2, b: 2 } }]), /two items/); assert.deepEqual(b, before);
});

test('what changed is said in one breath', () => {
  const b = emptyBoard(); applyOps(b, 'a b c d e f g h i j k l'.split(' ').map((id) => note(id))); const n = (...ids) => sayClosedUp(b, ids);
  assert.equal(n('l'), ''); assert.equal(n('k'), '12 is now 11.'); assert.equal(n('j'), '11 and 12 are now 10 and 11.'); assert.equal(n('c'), '4 to 12 are now 3 to 11.');
  assert.equal(n('b', 'd'), '3 is now 2, and 5 to 12 are now 3 to 10.'); assert.match(n('a', 'c', 'e', 'g', 'i'), /other numbers changed/);
  assert.equal(sayMoved([[2, 3], [3, 4]]), '2 and 3 are now 3 and 4.'); assert.deepEqual(closedUp(b), {});
});

test('an arrow to something that is gone is left out, and the note made with it stays', () => {
  const b = emptyBoard(); applyOps(b, [note('a')]); const arrow = { op: 'add', item: { id: 'r', type: 'arrow', from: { id: 'gone' }, to: { id: 'x' } } };
  const { applied, inverse } = applyOps(b, [note('x'), arrow]); assert.deepEqual(b.order, ['a', 'x']); assert.deepEqual(applied.map((o) => o.item.id), ['x']); applyOps(b, inverse); assert.deepEqual(b.order, ['a']);
  assert.deepEqual(applyOps(b, [arrow]), { applied: [], inverse: [] });
});

/* ---- Undo and redo ---- */
test('undo and redo give each item its own number back, in any order of removing', (t) => {
  const s = shop(t, 'a b c d e f'); s.commit([{ op: 'add', item: { id: 'r', type: 'arrow', from: { id: 'c' }, to: { id: 'e' } } }], { undoable: false }); const steps = [whole(s.board)];
  for (const ids of [['b'], ['e', 'a'], ['f'], ['c', 'd']]) { s.commit(remove(...ids), { label: 'Removed' }); steps.push(whole(s.board)); line(s.board); }
  assert.equal(s.board.order.length, 0);
  for (let i = steps.length - 2; i >= 0; i -= 1) { assert.equal(s.undo().ok, true); assert.deepEqual(whole(s.board), steps[i]); }
  for (let i = 1; i < steps.length; i += 1) { assert.equal(s.redo().ok, true); assert.deepEqual(whole(s.board), steps[i]); }
});

test('undo says which numbers moved', (t) => {
  const s = shop(t); s.commit(remove('b'), { label: 'Removed 2' });
  const { say, numbers } = s.undo(); assert.equal(say, 'Undid: Removed 2'); assert.equal(numbers, '2 and 3 are now 3 and 4.');
  assert.equal(s.redo().numbers, '3 and 4 are now 2 and 3.'); s.undo(); s.commit([{ op: 'update', id: 'a', patch: { text: 'x' } }]); assert.equal(s.undo().numbers, '');
});

test('a card that arrives between a removal and its undo goes behind what comes back', (t) => {
  const s = shop(t, 'a b c'); s.commit(remove('b'), { label: 'Removed 2' });
  s.commit([{ op: 'add', item: { id: 'new', type: 'session', sessionId: 's1' } }], { undoable: false }); assert.equal(line(s.board), 'a c new');
  s.undo(); assert.equal(line(s.board), 'a b c new'); s.redo(); assert.equal(line(s.board), 'a c new'); s.undo(); assert.equal(line(s.board), 'a b c new');
});

test('the Undo beside a line takes back that change, also when another page did something since', (t) => {
  const s = shop(t); const mine = s.commit(remove('b'), { label: 'Removed 2' }); s.commit([note('x')], { label: 'Added note 4' });
  const done = s.undo(mine.rev); assert.equal(done.label, 'Removed 2'); assert.equal(line(s.board), 'a b c d x'); assert.equal(done.numbers, '2 to 4 are now 3 to 5.');
  assert.equal(s.undo(mine.rev).say, 'That was taken back already'); assert.equal(s.redo().label, 'Removed 2'); assert.equal(line(s.board), 'a c d x');
  s.undo(mine.rev); assert.equal(s.undo().label, 'Added note 4'); assert.equal(line(s.board), 'a b c d');
});

test('a number in the words of an old change that means something else by now is explained', (t) => {
  const s = shop(t); const wrote = s.commit([{ op: 'update', id: 'd', patch: { text: 'milk' } }], { label: 'Wrote on 4' }); s.commit(remove('b'), { label: 'Removed 2' });
  assert.equal(s.undo(wrote.rev).numbers, '4 is now 3.'); assert.equal(s.undo().numbers, '2 and 3 are now 3 and 4.');
});

test('undoing a clear says how much came back, and the board knows whether there is anything to undo or redo', (t) => {
  const s = shop(t); assert.deepEqual(s.can, { undo: false, redo: false }); s.commit(remove(...s.board.order), { label: 'Cleared everything' }); assert.deepEqual(s.can, { undo: true, redo: false });
  const { say, numbers } = s.undo(); assert.equal(`${say}. ${numbers}`, 'Undid: Cleared everything. 4 items are back.'); assert.deepEqual(s.can, { undo: false, redo: true });
});

test('undo passes over a change of which nothing is left, and redo brings back what an undo took along', (t) => {
  const s = shop(t, 'a'); const add = s.commit([note('x')], { label: 'Added note 2' }); s.commit([{ op: 'add', item: { id: 'r', type: 'arrow', from: { id: 'a' }, to: { id: 'x' } } }], { label: 'Connected 1 to 2' });
  s.undo(add.rev); assert.deepEqual(s.board.order, ['a']); s.redo(); assert.deepEqual(s.board.order, ['a', 'x', 'r'], 'the arrow comes back with its note');
  s.undo(add.rev); assert.equal(s.undo().say, 'Nothing to undo');
});

test('a full board can be cleared and brought back, and says how much waits behind Undo', (t) => {
  const s = open(t);
  for (let i = 0; i < 20; i += 1) s.commit(Array.from({ length: 100 }, (_, j) => note(`n${i}_${j}`)), { undoable: false });
  const before = whole(s.board); const { back } = s.commit(remove(...s.board.order), { label: 'Cleared everything' });
  assert.equal(back, 2000); assert.equal(s.back, 2000); assert.equal(s.undo().ok, true); assert.deepEqual(whole(s.board), before); assert.equal(s.back, 0);
});

test('clearing and undoing keeps account of which session cards the person took off', (t) => {
  const s = open(t); s.commit([{ op: 'add', item: { id: 'card', type: 'session', sessionId: 's1' } }], { label: 'Added a card' });
  s.undo(); assert.deepEqual(s.board.dismissed, ['s1'], 'or it would be put back at once'); s.redo(); assert.deepEqual(s.board.dismissed, []);
});

test('a board from before, with gaps, doubles or no numbers at all, is put right when it is opened', (t) => {
  const item = (id, n) => ({ id, type: 'note', text: id, x: 0, y: 0, w: 220, h: 160, by: 'you', createdAt: 1, ...(n && { n }) });
  const s = open(t, { schema: 1, rev: 9, items: { a: item('a', 7), b: item('b', 3), c: item('c', 3), d: item('d') }, order: ['a', 'b', 'c', 'd'], dismissed: [] }); assert.equal(line(s.board), 'b c a d');
});

/* ---- A drawing on its way ---- */
test('a drawing that arrives in pieces keeps its own items while the person removes others', (t) => {
  const s = shop(t); const pieces = []; const draw = (id) => pieces.push(s.commit([note(id)], { undoable: false }));
  draw('p'); s.commit(remove('b', 'c'), { label: 'Removed 2 notes' }); draw('q'); s.record('Claude, two notes', pieces.flatMap((p) => p.applied), pieces.toReversed().flatMap((p) => p.inverse));
  assert.equal(line(s.board), 'a d p q'); s.undo(); assert.equal(line(s.board), 'a d'); s.undo(); assert.equal(line(s.board), 'a b c d'); s.redo(); s.redo(); assert.equal(line(s.board), 'a d p q');
});

test('the Undo beside what Claude drew takes back that drawing and not what came after it', (t) => {
  const s = shop(t, 'a b'); const gone = s.commit(remove('a'), { undoable: false }); const rev = s.record('Claude, tidy up', gone.applied, gone.inverse); assert.ok(rev > gone.rev); assert.equal(s.record('Claude, nothing', [], []), null);
  s.commit([note('x')], { label: 'Added note 2' }); assert.equal(s.undo(rev).label, 'Claude, tidy up'); assert.equal(line(s.board), 'a b x');
});

/* ---- Pages: the real client against the real store, with a slow and uneven line between them ---- */
function world(t, { seed = 1, slow = 6 } = {}) {
  let r = seed; const random = () => { r = (r * 1103515245 + 12345) % 2147483648; return r / 2147483648; };
  const store = open(t); const streams = new Set(); const late = () => new Promise((ok) => setTimeout(ok, random() * slow));
  store.on('board', (news) => { const data = JSON.stringify(news); for (const s of streams) s.push(data); });
  const old = { fetch: globalThis.fetch, EventSource: globalThis.EventSource }; t.after(() => Object.assign(globalThis, old));
  globalThis.fetch = async (path, { body } = {}) => {
    await late(); const sent = body ? JSON.parse(body) : {}; let answer;
    try {
      answer = path === '/api/state' ? { board: store.board, back: store.back, can: store.can, sessions: [], jobs: [] } : path === '/api/ops' ? store.commit(sent.ops, sent) : path === '/api/undo' ? store.undo(sent.rev) : path === '/api/redo' ? store.redo()
        : path === '/api/saved' ? store.commit([{ op: 'update', id: sent.id, patch: { saved: sent.saved } }], { origin: sent.origin, undoable: false }) : assert.fail(path);
      answer = { ok: true, status: 200, text: JSON.stringify(answer) };
    } catch (error) { answer = { ok: false, status: 400, text: JSON.stringify({ error: error.message }) }; }
    await late(); return { ...answer, json: async () => JSON.parse(answer.text) };
  };
  globalThis.EventSource = class {
    constructor() { this.on = {}; this.sent = Promise.resolve(); streams.add(this); setTimeout(() => this.onopen(), 0); }
    addEventListener(name, fn) { this.on[name] = fn; }
    push(data) { this.sent = this.sent.then(late).then(() => this.on.board({ data })); }
  };
  const quiet = async () => { for (let still = 0, seen = ''; still < 6;) { await new Promise((ok) => setTimeout(ok, slow * 2)); const now = pages.map((p) => line(p.board)).concat(store.board.rev).join('|'); still = now === seen ? still + 1 : 0; seen = now; } };
  const pages = [];
  return { store, random, quiet, async page() { const p = createClient(); p.told = []; p.on('numbers', (n) => p.told.push(n)); p.on('board', () => line(p.board)); pages.push(p); p.connect(); await quiet(); return p; } };
}
const agree = (w, ...pages) => { for (const p of pages) { assert.equal(line(p.board), line(w.store.board)); assert.deepEqual(p.board.items, JSON.parse(JSON.stringify(w.store.board.items))); assert.deepEqual(p.board.order, w.store.board.order); } };

test('two pages that remove and add at the same moment end up with the same numbers', async (t) => {
  const w = world(t); const a = await w.page(); const b = await w.page();
  a.dispatch('a b c d'.split(' ').map((id) => note(id)), 'Added 4 notes'); await w.quiet(); agree(w, a, b);
  a.dispatch(remove('b'), 'Removed 2'); b.dispatch([note('x')], 'Added note 5'); assert.equal(line(b.board), 'a b c d x'); await w.quiet();
  assert.equal(line(w.store.board), 'a c d x'); agree(w, a, b);
  a.dispatch(remove('c'), 'Removed 2'); b.dispatch(remove('c'), 'Removed 2'); await w.quiet(); assert.equal(line(w.store.board), 'a d x'); agree(w, a, b);
  const said = await b.undo(); await w.quiet(); assert.match(said.say, /^Undid: Removed 2\. 2 and 3 are now 3 and 4\.$/); agree(w, a, b);
});

test('undo right after a change of this page takes back that change, whatever came in between', async (t) => {
  const w = world(t); const a = await w.page(); const b = await w.page(); a.dispatch('a b c d'.split(' ').map((id) => note(id)), 'Added'); await w.quiet();
  a.dispatch(remove('b'), 'Removed 2'); const mine = a.last; await w.quiet(); b.dispatch([note('x')], 'Added note 4'); await w.quiet();
  assert.equal((await a.undo(mine)).say, 'Undid: Removed 2. 2 to 4 are now 3 to 5.'); await w.quiet(); assert.equal(line(w.store.board), 'a b c d x'); agree(w, a, b);
});

test('an undo is news on the other pages, with the change it was about, and undo and redo look the same everywhere', async (t) => {
  const w = world(t); const a = await w.page(); const b = await w.page(); const news = { a: [], b: [] }; a.on('step', (s) => news.a.push(s)); b.on('step', (s) => news.b.push(s));
  a.dispatch('a b c'.split(' ').map((id) => note(id)), 'Added'); await w.quiet(); a.dispatch(remove('a', 'b', 'c'), 'Cleared everything'); assert.equal(a.back, 3, 'at once, before the server has answered'); const cleared = a.last; await w.quiet();
  for (const p of [a, b]) { assert.equal(p.back, 3); assert.deepEqual(p.can, { undo: true, redo: false }); }
  await b.undo(); await w.quiet(); assert.deepEqual(news.b, []); assert.deepEqual(news.a, [{ verb: 'undo', of: cleared.rev, say: 'Undid: Cleared everything. 3 items are back.', numbers: '3 items are back.' }]);
  for (const p of [a, b]) { assert.equal(p.back, 0); assert.deepEqual(p.can, { undo: true, redo: true }); }
});

test('the Undo of a change that was never saved leaves what others did alone', async (t) => {
  const w = world(t); const a = await w.page(); const b = await w.page(); a.dispatch('a b'.split(' ').map((id) => note(id)), 'Added'); await w.quiet();
  b.dispatch(remove('b'), 'Removed 2'); a.dispatch([{ op: 'update', id: 'b', patch: { text: 'typed too late' } }], 'Wrote on 2'); const late = a.last; await w.quiet();
  assert.equal(late.rev, null); assert.match((await a.undo(late)).say, /was not saved/); await w.quiet(); assert.equal(line(w.store.board), 'a'); agree(w, a, b);
});

test('a page edits what another one just removed: the removal wins, and undo has the item as it was', async (t) => {
  const w = world(t); const a = await w.page(); const b = await w.page(); const troubles = []; b.on('problem', (m) => troubles.push(m)); a.dispatch('a b c'.split(' ').map((id) => note(id)), 'Added'); await w.quiet();
  a.dispatch(remove('b'), 'Removed 2'); b.dispatch([{ op: 'update', id: 'b', patch: { text: 'typed too late' } }], 'Wrote on 2'); b.dispatch([note('y')], 'Added note 4'); await w.quiet();
  agree(w, a, b); assert.ok(w.store.board.items.y, 'what was done after it is kept'); assert.equal(Boolean(w.store.board.items.b), false); assert.ok(troubles.length <= 1);
});

test('pages hear which numbers moved, and whether they did it themselves', async (t) => {
  const w = world(t); const a = await w.page(); const b = await w.page(); a.dispatch('a b c'.split(' ').map((id) => note(id)), 'Added'); await w.quiet(); a.told.length = b.told.length = 0;
  a.dispatch(remove('a'), 'Removed 1'); await w.quiet(); const moved = [{ id: 'b', from: 2, to: 1 }, { id: 'c', from: 3, to: 2 }];
  assert.deepEqual(a.told, [{ moved, gone: [1], own: true }]); assert.deepEqual(b.told, [{ moved, gone: [1], own: false }]); a.told.length = 0; await a.undo(); await w.quiet(); assert.equal(a.told.length, 1); assert.equal(a.told[0].own, true);
});

test('any mix of changes on three pages ends with the same board everywhere', async (t) => {
  for (let seed = 1; seed <= Number(process.env.SEEDS || 8); seed += 1) {
    const w = world(t, { seed: seed * 7919, slow: 4 }); const pages = [await w.page(), await w.page(), await w.page()]; let made = 0;
    pages[0].dispatch(Array.from({ length: 6 }, () => note(`s${(made += 1)}`)), 'Added'); await w.quiet();
    for (let i = 0; i < 40; i += 1) {
      const p = pages[Math.floor(w.random() * 3)]; const ids = p.board.order; const some = ids.filter(() => w.random() < 0.3); const pick = w.random();
      if (pick < 0.35) p.dispatch([note(`s${(made += 1)}`)], 'Added'); else if (pick < 0.45 && ids.length > 1) p.dispatch([{ op: 'add', item: { id: `r${(made += 1)}`, type: 'arrow', from: { id: ids[0] }, to: { id: ids.at(-1) } } }], 'Connected'); else if (pick < 0.65 && some.length) p.dispatch(remove(...some), 'Removed'); else if (pick < 0.75 && ids.length) p.dispatch([{ op: 'update', id: ids[0], patch: { x: i } }, { op: 'order', id: ids.at(-1), to: 'back' }], 'Moved');
      else if (pick < 0.85) p.undo().catch(() => {}); else if (pick < 0.92) p.redo().catch(() => {}); else w.store.commit([{ op: 'add', item: { type: 'session', sessionId: `live${i}` } }], { undoable: false });
      line(p.board); if (w.random() < 0.6) await new Promise((ok) => setTimeout(ok, w.random() * 6));
    }
    await w.quiet(); line(w.store.board); try { agree(w, ...pages); } catch (error) { error.message = `seed ${seed}: ${error.message}`; throw error; }
  }
});
