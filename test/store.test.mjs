import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from '../server/store.mjs';
import { applyOps, emptyBoard, findSpace, boxOf, boundsOf, scenesOf } from '../web/js/shared/ops.js';

const dir = () => mkdtempSync(join(tmpdir(), 'manifest-test-'));
const note = (id, x = 0, y = 0) => ({ op: 'add', item: { id, type: 'note', text: id, x, y } });

test('numbers are the lowest free, and arrows have none', () => {
  const b = emptyBoard();
  applyOps(b, [note('a'), note('b'), note('c')]);
  applyOps(b, [{ op: 'remove', ids: ['b'] }]); assert.equal(b.items.c.n, 2, 'the numbers close up');
  applyOps(b, [note('d'), { op: 'add', item: { id: 'r', type: 'arrow', from: { id: 'a' }, to: { id: 'c' } } }]);
  assert.equal(b.items.d.n, 3);
  assert.equal(b.items.r.n, undefined);
});

test('removing an item takes its arrows, and undo restores order, numbers and arrows', () => {
  const s = createStore({ dataDir: dir() });
  s.commit([note('a'), note('b'), note('c'), { op: 'add', item: { id: 'r', type: 'arrow', from: { id: 'a' }, to: { id: 'b' } } }]);
  const before = structuredClone({ items: s.board.items, order: s.board.order });
  s.commit([{ op: 'remove', ids: ['a', 'c'] }], { label: 'Removed' });
  assert.deepEqual(s.board.order, ['b']); assert.equal(s.board.items.b.n, 1);
  assert.equal(s.undo().say, 'Undid: Removed');
  assert.deepEqual({ items: s.board.items, order: s.board.order }, before);
  assert.equal(s.redo().ok, true);
  assert.deepEqual(s.board.order, ['b']);
});

test('a bad op leaves the board as it was', () => {
  const b = emptyBoard();
  applyOps(b, [note('a')]);
  const before = structuredClone(b);
  assert.throws(() => applyOps(b, [note('b'), { op: 'update', id: 'a', patch: { x: 9 } }, { op: 'update', id: 'zz', patch: {} }]));
  assert.deepEqual(b, before);
  assert.throws(() => applyOps(b, [{ op: 'add', item: { type: 'note', x: Infinity } }]));
  assert.throws(() => applyOps(b, [{ op: 'add', item: { type: 'image', assetId: '../../etc/passwd' } }]));
});

test('unknown fields and prototype keys never reach the board', () => {
  const b = emptyBoard();
  applyOps(b, [{ op: 'add', item: JSON.parse('{"id":"a","type":"note","html":"<b>","__proto__":{"x":1},"constructor":"y"}') }]);
  assert.deepEqual(Object.keys(b.items.a).sort(), ['by', 'color', 'createdAt', 'h', 'id', 'n', 'type', 'w', 'x', 'y']);
});

test('ids that name built-in properties are refused', () => {
  const b = emptyBoard();
  for (const id of ['__proto__', 'constructor', 'toString']) {
    assert.throws(() => applyOps(b, [{ op: 'update', id, patch: { x: 5 } }]));
    assert.throws(() => applyOps(b, [note(id)]));
    applyOps(b, [{ op: 'remove', ids: [id] }]);
  }
  assert.equal({}.x, undefined);
});

test('pieces recorded together undo in one step', () => {
  const s = createStore({ dataDir: dir() });
  const one = s.commit([note('a')], { undoable: false });
  const two = s.commit([note('b')], { undoable: false });
  s.record('Drew', [...one.applied, ...two.applied], [...two.inverse, ...one.inverse]);
  s.undo();
  assert.equal(s.board.order.length, 0);
  assert.equal(s.undo().ok, false);
});

test('the board survives a restart, and an unreadable file is kept aside', () => {
  const d = dir();
  const s = createStore({ dataDir: d });
  s.commit([note('a')]); s.saveNow();
  assert.equal(createStore({ dataDir: d }).board.items.a.text, 'a');
  writeFileSync(join(d, 'board.json'), '{broken');
  const quiet = console.error; console.error = () => {};
  assert.equal(createStore({ dataDir: d }).isNew, true);
  console.error = quiet;
  assert.ok(readdirSync(d).some((f) => f.startsWith('board.unreadable-')));
});

test('a scene is saved and undone like anything else, but takes no number and no room', () => {
  const s = createStore({ dataDir: dir() });
  s.commit([note('a')]);
  s.commit([{ op: 'add', item: { id: 'v', type: 'scene', title: 'Launch', x: -500, y: -500, w: 2000, h: 1500 } }], { label: 'Saved the view' });
  assert.equal(s.board.items.v.n, undefined);
  assert.deepEqual(scenesOf(s.board).map((i) => i.title), ['Launch']);
  assert.deepEqual(boundsOf(s.board), { x: 0, y: 0, w: 220, h: 160 });
  assert.deepEqual(findSpace(s.board, 100, 100, { x: 600, y: 600 }), { x: 560, y: 560 });
  s.undo();
  assert.equal(scenesOf(s.board).length, 0);
});

test('a disk that is full does not stop the board: it says so and saves as soon as it can', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] }); const d = dir(); const s = createStore({ dataDir: d }); const said = []; s.on('unsaved', (say) => said.push(say)); const quiet = console.error; console.error = () => {}; t.after(() => { console.error = quiet; });
  mkdirSync(join(d, 'board.json.tmp')); s.commit([note('a')]); t.mock.timers.tick(500); assert.match(said[0], /could not be saved/); rmdirSync(join(d, 'board.json.tmp')); t.mock.timers.tick(10_000); assert.ok(JSON.parse(readFileSync(join(d, 'board.json'), 'utf8')).items.a); assert.equal(said.length, 1);
});

test('findSpace never overlaps what is there', () => {
  const b = emptyBoard();
  for (let i = 0; i < 40; i += 1) applyOps(b, [{ op: 'add', item: { type: 'session', sessionId: `s${i}`, ...findSpace(b, 360, 264) } }]);
  const boxes = b.order.map((id) => boxOf(b, b.items[id]));
  for (let i = 0; i < boxes.length; i += 1) for (let j = 0; j < i; j += 1) {
    const [p, q] = [boxes[i], boxes[j]];
    assert.ok(p.x >= q.x + q.w || q.x >= p.x + p.w || p.y >= q.y + q.h || q.y >= p.y + p.h);
  }
});

test('what a mini-app keeps is plain data of a sensible size', () => {
  const board = emptyBoard(); const add = (saved) => applyOps(board, [{ op: 'add', item: { type: 'visual', visualId: 'v', x: 0, y: 0, saved } }]).applied[0].item;
  assert.deepEqual(add({ rows: [[1, 'a', null, true]] }).saved, { rows: [[1, 'a', null, true]] }); assert.throws(() => add('text'), /list or an object/); assert.throws(() => add({ a: 'x'.repeat(200_001) }), /limit/);
});
