import test from 'node:test';
import assert from 'node:assert/strict';
import * as g from '../web/js/board/geometry.js';
import { freshness } from '../web/js/board/fresh.js';
import { applyOps, emptyBoard } from '../web/js/shared/ops.js';

const near = (a, b, by = 0.01) => assert.ok(Math.abs(a - b) <= by, `${a} is not within ${by} of ${b}`);
const box = (x, y, w, h) => ({ x, y, w, h });
const PAD = { top: 96, left: 88, right: 24, bottom: 96 };

test('zoomAt keeps the point under the pointer still and stays within 10% to 400%', () => {
  const cam = { x: 120, y: -40, z: 0.8 }; const p = { x: 431, y: 210 }; const before = g.toWorld(cam, p);
  for (const z of [0.1, 0.33, 1, 2.7, 4]) { const at = g.toWorld(g.zoomAt(cam, p, z), p); near(at.x, before.x); near(at.y, before.y); }
  assert.equal(g.zoomAt(cam, p, 99).z, 4);
  assert.equal(g.zoomAt(cam, p, 0.001).z, 0.1);
});

test('zoom steps always move and stop at the ends', () => {
  let z = 1; const up = []; while (z < 4) { z = g.nextStep(z, 1); up.push(z); }
  assert.deepEqual(up, [1.25, 1.5, 2, 3, 4]);
  assert.equal(g.nextStep(4, 1), 4); assert.equal(g.nextStep(0.1, -1), 0.1); assert.equal(g.nextStep(0.76, 1), 0.8); assert.equal(g.nextStep(0.76, -1), 0.65);
});

test('fitCamera puts everything inside the clear part of the view and never enlarges past the limit', () => {
  const view = { w: 1356, h: 844 };
  for (const b of [box(-500, -300, 4000, 900), box(0, 0, 300, 5000), box(900, 900, 100, 100)]) {
    const cam = g.fitCamera(b, view, PAD, 1); const s = g.boxToScreen(cam, b);
    assert.ok(cam.z <= 1);
    assert.ok(s.x >= 87 && s.y >= 95 && s.x + s.w <= view.w - 23 && s.y + s.h <= view.h - 95, JSON.stringify(s));
  }
});

test('a saved view comes back as the same view', () => {
  const cam = { x: -340, y: 95, z: 0.62 }; const view = { w: 1356, h: 844 };
  const saved = box(-cam.x / cam.z, -cam.y / cam.z, view.w / cam.z, view.h / cam.z);
  assert.ok(g.isWholeView(saved, view)); assert.ok(!g.isWholeView(box(0, 0, 400, 400), view));
  const back = g.fitCamera(saved, view, { top: 0, left: 0, right: 0, bottom: 0 }, 4);
  near(back.x, cam.x, 1); near(back.y, cam.y, 1); near(back.z, cam.z, 0.001);
});

test('tweenCamera starts and ends where it should and zooms about one fixed point', () => {
  const a = { x: 0, y: 0, z: 1 }; const b = { x: -300, y: -100, z: 2 };
  assert.deepEqual(g.tweenCamera(a, b, 0), a); assert.deepEqual(g.tweenCamera(a, b, 1), b);
  const world = { x: 300, y: 100 }; const start = g.toScreen(a, world);
  for (const t of [0.2, 0.5, 0.9]) { const s = g.toScreen(g.tweenCamera(a, b, t), world); near(s.x, start.x); near(s.y, start.y); }
  near(g.tweenCamera(a, { x: 50, y: 0, z: 1 }, 0.5).x, 25);
});

test('the hand is steady: same seed, same line; other seed, other line; no broken numbers at any size', () => {
  const seed = g.seedOf('i_abc');
  for (const shape of ['rect', 'ellipse', 'diamond']) {
    assert.equal(g.roughOutline(shape, 200, 112, seed), g.roughOutline(shape, 200, 112, seed));
    assert.notEqual(g.roughOutline(shape, 200, 112, seed), g.roughOutline(shape, 200, 112, seed + 1));
    for (const [w, h] of [[0, 0], [1, 1], [4000, 3]]) assert.doesNotMatch(g.roughOutline(shape, w, h, seed), /NaN|Infinity/);
  }
  const numbers = (d) => d.match(/-?\d+(\.\d+)?/g).map(Number);
  const a = numbers(g.roughOutline('rect', 200, 100, seed)); const b = numbers(g.roughOutline('rect', 201, 100, seed));
  assert.equal(a.length, b.length); a.forEach((v, i) => near(v, b[i], 1.6));
  for (const v of a) assert.ok(v > -8 && v < 208);
});

test('an arrow leaves and meets its items at their edges and crosses neither', () => {
  const cases = [
    [{ box: box(0, 0, 200, 100), shape: 'rect' }, { box: box(500, 40, 200, 100), shape: 'rect' }],
    [{ box: box(0, 0, 200, 100), shape: 'ellipse' }, { box: box(100, 400, 160, 160), shape: 'diamond' }],
    [{ box: box(0, 0, 360, 264), shape: 'rect' }, { box: box(-700, -500, 220, 160), shape: 'ellipse' }],
    [{ box: box(0, 0, 200, 100), shape: 'rect' }, { box: box(204, 0, 200, 100), shape: 'rect' }],
  ];
  for (const [a, b] of cases) {
    const c = g.routeArrow(a, b);
    for (let i = 0; i <= 40; i += 1) { const p = g.curveAt(c, i / 40); assert.ok(!g.insideOutline(a.shape, a.box, p, -1), `crosses the first at ${i}`); assert.ok(!g.insideOutline(b.shape, b.box, p, -1), `crosses the second at ${i}`); }
    assert.ok(g.insideOutline(a.shape, a.box, c[0], 14)); assert.ok(g.insideOutline(b.shape, b.box, c[3], 14));
  }
});

test('there and back, and two arrows between the same items, do not lie on each other', () => {
  const a = { box: box(0, 0, 200, 100), shape: 'rect' }; const b = { box: box(600, 0, 200, 100), shape: 'rect' };
  const there = g.curveAt(g.routeArrow(a, b), 0.5); const back = g.curveAt(g.routeArrow(b, a), 0.5); const second = g.curveAt(g.routeArrow(a, b, { lane: 1 }), 0.5);
  assert.ok(Math.abs(there.y - back.y) > 20); assert.ok(Math.abs(there.y - second.y) > 12);
});

test('arrows survive odd ends: overlapping, nested, same place, free points', () => {
  const a = { box: box(0, 0, 200, 100), shape: 'rect' };
  for (const [from, to] of [[a, { box: box(50, 50, 200, 100), shape: 'rect' }], [a, { box: box(-300, -300, 900, 900), shape: 'rect' }], [a, a], [{ x: 5, y: 5 }, { x: 5, y: 5 }], [a, { x: 100, y: 50 }], [{ x: -200, y: 0 }, a]]) {
    const c = g.routeArrow(from, to); assert.equal(c.length, 4);
    for (const p of c) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y));
    assert.doesNotMatch(Object.values(g.roughArrow(c, 1)).join(), /NaN/);
  }
});

test('moves snap to edges and centres within reach only', () => {
  const others = [box(0, 0, 100, 100)];
  assert.deepEqual([g.snapMove(box(4, 300, 60, 60), others, 6).dx, g.snapMove(box(-26, 300, 60, 60), others, 6).dx], [-4, -4]);
  assert.equal(g.snapMove(box(20 + 3, 300, 60, 60), others, 6).dx, -3, 'centre to centre');
  assert.equal(g.snapMove(box(400, 300, 60, 60), others, 6).dx, 0);
  const { guides } = g.snapMove(box(4, 300, 60, 60), others, 6);
  assert.ok(guides.some((l) => l.axis === 'x' && l.at === 0 && l.from === 0 && l.to === 360));
});

test('an item between two neighbours snaps to equal gaps and shows both', () => {
  const others = [box(0, 0, 100, 90), box(400, 0, 100, 90)];
  const snap = g.snapMove(box(203, 20, 100, 41), others, 6);
  assert.equal(snap.dx, -3);
  const gaps = snap.guides.filter((l) => l.gap);
  assert.deepEqual(gaps.map((l) => [l.from, l.to]), [[100, 200], [300, 400]]);
  assert.equal(g.snapMove(box(230, 20, 100, 41), others, 6).guides.filter((l) => l.gap).length, 0);
  assert.equal(g.spacingFor(box(200, 500, 100, 41), others).length, 0, 'not in their row');
});

test('resizing holds the other edge, the minimum and the ratio', () => {
  const b = box(100, 100, 200, 100);
  assert.deepEqual(g.resizeBox(b, 'se', 50, 20), box(100, 100, 250, 120));
  assert.deepEqual(g.resizeBox(b, 'nw', 50, 20), box(150, 120, 150, 80));
  assert.deepEqual(g.resizeBox(b, 'w', 900, 0, { minW: 60 }), box(240, 100, 60, 100));
  const r = g.resizeBox(b, 'se', 100, 0, { ratio: true }); near(r.w / r.h, 2); assert.equal(r.w, 300);
  const c = g.resizeBox(b, 'e', 10, 0, { centre: true }); assert.deepEqual([c.x, c.w], [90, 220]);
  assert.deepEqual(g.scaleInto(box(50, 0, 50, 50), box(0, 0, 100, 100), box(0, 0, 200, 100)), box(100, 0, 100, 50));
});

test('reading order goes along each row, then down', () => {
  const e = (id, x, y, w = 200, h = 150) => ({ id, box: box(x, y, w, h) });
  assert.deepEqual(g.readingOrder([e('d', 0, 400), e('b', 300, 20), e('a', 0, 40), e('c', 600, 0), e('e', 300, 390)]), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(g.readingOrder([]), []);
});

test('a connected copy goes straight on, or beside that when the place is taken', () => {
  const b = box(0, 0, 200, 100);
  assert.deepEqual(g.connectedPlace(b, 'right', []), box(290, 0, 200, 100));
  assert.deepEqual(g.connectedPlace(b, 'up', [], { w: 100, h: 60 }), box(50, -150, 100, 60));
  const taken = [box(290, 0, 200, 100)]; const next = g.connectedPlace(b, 'right', taken);
  assert.ok(!g.touches(next, taken[0])); assert.equal(next.x, 290);
});

test('the toolbar never covers the selection while there is room', () => {
  const view = { w: 1356, h: 844, top: 68, left: 10, right: 10, bottom: 116 }; const bar = { w: 560, h: 48 };
  for (const s of [box(500, 300, 200, 100), box(500, 70, 200, 100), box(10, 80, 300, 640), box(1040, 80, 300, 640)]) {
    const at = g.placeBar(s, bar, view, { above: 66, beside: 66 }); assert.ok(at);
    assert.ok(!g.touches({ ...at, ...bar }, s), at.side);
    assert.ok(at.x >= 10 && at.y >= 68 && at.x + bar.w <= 1346 && at.y + bar.h <= 728);
  }
  assert.equal(g.placeBar(box(-900, 0, 100, 100), bar, view), null);
  assert.equal(g.placeBar(box(-100, -100, 3000, 3000), bar, view).side, 'inside');
});

test('pen strokes: simplify keeps the shape, outlines are closed and finite, a dot is a dot', () => {
  const wave = Array.from({ length: 300 }, (_, i) => [i, Math.sin(i / 20) * 30]);
  const kept = g.simplify(wave, 0.5); assert.ok(kept.length < 80 && kept.length > 8);
  assert.deepEqual([kept[0], kept.at(-1)], [wave[0], wave.at(-1)]);
  for (const points of [kept, [[0, 0]], [[0, 0], [0, 0]], [[0, 0], [40, 0], [0, 0]]]) { const d = g.inkOutline(points, 4); assert.match(d, /^M.*z$/); assert.doesNotMatch(d, /NaN|Infinity/); }
});

test('a marquee touches lines only where they run', () => {
  const line = [{ x: 0, y: 0 }, { x: 100, y: 100 }];
  assert.ok(g.lineTouches(line, box(40, 40, 10, 10))); assert.ok(!g.lineTouches(line, box(70, 0, 20, 20)));
  assert.ok(g.lineTouches([{ x: 5, y: 5 }], box(0, 0, 10, 10)));
});

test('a drawing says live only while something keeps looking', () => {
  const now = 1_000_000_000; const feed = (more) => ({ name: 'x', from: 'screen', key: 'k', ask: 'threads', live: true, ...more });
  const say = (value, more = {}, others = []) => freshness([feed(more), ...others], { valueOf: (f) => (f.key === 'k' ? value && { state: 'ready', data: [], at: now - 1000, ...value } : { state: 'ready', data: [], at: now - 7200000 }), appOf: () => 'T3 Code', when: (at) => `${(now - at) / 1000}`, now });
  const on = { state: 'on', every: 1, note: null }; const words = (...a) => { const { text, mark } = say(...a); return [text, mark]; };
  assert.deepEqual(words({ live: on }), ['Live', 'on']); assert.deepEqual(words({ live: on, state: 'loading' }), ['Live', 'on'], 'reading again is no news');
  assert.deepEqual(words({ live: on, at: now - 45000 }), ['Checked 40 s ago', 'held']); assert.deepEqual(words({ live: { ...on, every: 30 }, at: now - 25000 }), ['Checked 20 s ago', 'on']);
  assert.deepEqual(words({ live: { state: 'away', every: 1, note: 'T3 Code is on another page.' } }), ['T3 Code is on another page', 'held']); assert.deepEqual(words({ live: { state: 'slow', every: 600 }, at: now - 240000 }), ['Slow, checked 4 min ago', 'held']);
  assert.deepEqual(words({ live: { state: 'off', every: 0, note: null } }), ['Not checking right now', null]); assert.deepEqual(words({}), ['Updated 1', null], 'asked for, but nobody does it'); assert.deepEqual(words({ live: on }, { live: false }), ['Updated 1', null], 'stopped here');
  assert.deepEqual(words({ live: on, state: 'failed', error: 'It is not open' }), ['Not updated since 1', null]); assert.deepEqual(words(null), ['Reading T3 Code', null]); assert.deepEqual(words({ live: on }, {}, [feed({ key: 'old', live: false })]), ['Partly live', 'on']);
});

test('a feed keeps that it is live, and only a plain yes counts', () => {
  const b = emptyBoard(); const feeds = [true, 'true', false, undefined].map((live, i) => ({ name: `f${i}`, from: 'screen', key: `k${i}`, ask: 'threads', live }));
  applyOps(b, [{ op: 'add', item: { id: 'v', type: 'visual', visualId: 'x', title: 'Threads', feeds } }]); assert.deepEqual(b.items.v.feeds.map((f) => f.live), [true, undefined, undefined, undefined]);
});
