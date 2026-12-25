// Where things end up when they are put against, beside, in, over, around or between others, or sized by them: over many made-up boards, and in the words people use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, boundsOf, boxOf, emptyBoard, findSpace, numbered, videoSize } from '../web/js/shared/ops.js';
import { clearView, holder, place, resize, sideIn, withContents } from '../web/js/shared/place.js';
import { parseAll } from '../web/js/command/parse.js';

/* ---- Boards made at random, the same ones each time ---- */
function dice(seed) { let s = seed; return () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const SIZES = { visual: [[640, 440], [560, 560], [480, 320]], session: [[360, 288]], note: [[220, 160], [320, 300]], video: [[640, 403], [480, 313]], image: [[400, 300], [301, 457]], shape: [[200, 112]], text: [[320, 48]] };
const MORE = { visual: { visualId: 'v' }, session: { sessionId: 's' }, note: { text: 'hi' }, video: { video: { state: 'looking' } }, image: { assetId: 'a.png' }, shape: { shape: 'rect' }, text: { text: 'Plans' } };
function madeUp(seed) {
  const roll = dice(seed); const pick = (list) => list[Math.floor(roll() * list.length)]; const b = emptyBoard(); const add = (item) => applyOps(b, [{ op: 'add', item: { createdAt: 1000, ...item } }]);
  const one = () => { const type = pick(Object.keys(SIZES)); const [w, h] = pick(SIZES[type]); return { type, ...MORE[type], w, h }; }; let n = 0; const reach = pick([500, 1500, 3000]);
  if (roll() < 0.6) {
    const held = Array.from({ length: Math.floor(roll() * 4) }, one); let x = 40; const [fx, fy] = [Math.round(roll() * 2000 - 1000), Math.round(roll() * 2000 - 1000)];
    const w = Math.max(400, held.reduce((sum, i) => sum + i.w + 40, 40)); const h = Math.max(300, 104 + Math.max(0, ...held.map((i) => i.h))); add({ id: 'frame', type: 'frame', title: 'Ideas', x: fx, y: fy, w, h }); for (const i of held) { add({ ...i, id: `in${n += 1}`, x: fx + x, y: fy + 64 }); x += i.w + 40; }
  }
  for (let k = 3 + Math.floor(roll() * 10); k > 0; k -= 1) { const i = one(); const f = b.items.frame; add({ ...i, id: `i${n += 1}`, ...findSpace(b, i.w, i.h, { x: roll() * reach, y: roll() * reach }, f ? [boxOf(b, f)] : []) }); }
  const ids = b.order.filter((id) => id !== 'frame'); add({ id: 'arrow', type: 'arrow', from: { id: pick(ids) }, to: { x: 77, y: 88 } }); add({ id: 'ink', type: 'ink', points: [[0, 0], [30, 40]], x: 5, y: 5 });
  return { b, roll, pick, ids };
}
const over = (a, b, gap = 0) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
/** Pairs that cover each other. A frame may hold things; half over its edge they may not be. */
function covered(b) {
  const list = b.order.map((id) => b.items[id]).filter((i) => !['arrow', 'ink', 'scene'].includes(i.type)); const out = new Set();
  list.forEach((p, i) => list.slice(i + 1).forEach((q) => { if ((p.type === 'frame') !== (q.type === 'frame')) { const [f, x] = p.type === 'frame' ? [p, q] : [q, p]; const held = holder(b, boxOf(b, x), x) === f.id; if (over(x, f) && !held) out.add([p.id, q.id].sort().join(' ')); return; } if (over(p, q)) out.add([p.id, q.id].sort().join(' ')); })); return out;
}
const SEEDS = Array.from({ length: Number(process.env.BOARDS) || 120 }, (_, i) => i + 1); // BOARDS=400 looks at more of them
/** Does it and checks what has to be true of every move: nothing new is covered, sizes stay, what stands in a frame stays in it, and the words are plain. */
function does(b, ids, answer, { sized = false, may = [], free = [] } = {}) {
  assert.ok(!answer.problem, answer.problem); const now = structuredClone(b); if (answer.ops.length) applyOps(now, answer.ops); const list = [ids].flat(); const told = `${JSON.stringify(answer.say)} ${JSON.stringify(answer.ops).slice(0, 300)}`;
  assert.match(answer.say, /^[A-Z0-9t]/); assert.doesNotMatch(answer.say, /undefined|null|NaN|  /, told); const old = covered(b);
  for (const pair of covered(now)) { const [p, q] = pair.split(' '); assert.ok(old.has(pair) || (may.includes(p) && list.includes(q)) || (may.includes(q) && list.includes(p)), `${pair} cover each other: ${told}`); }
  for (const id of b.order) {
    const [p, q] = [b.items[id], now.items[id]]; if (p.type === 'arrow') continue; if (p.type !== 'frame' && !(sized && list.includes(id))) assert.deepEqual([q.w, q.h], [p.w, p.h], `${id} kept its size: ${told}`);
    if (p.type === 'video') assert.deepEqual(videoSize(q), { w: q.w, h: q.h }, `${id} has the shape of its picture`);
    if (![...list, ...free, 'ink'].includes(id) && !list.some((x) => b.items[x].type === 'frame')) assert.equal(holder(now, boxOf(now, q), q), holder(b, boxOf(b, p), p), `${id} stayed in or out of the frame: ${told}`);
    if (![...list, ...answer.moved, 'ink'].includes(id) && !(p.type === 'frame') && !withContents(b, [...list, ...answer.moved]).includes(id)) assert.deepEqual([q.x, q.y], [p.x, p.y], `${id} moved and nothing says so: ${told}`);
  }
  return now;
}
const EDGE = { left: (a, t) => t.x - a.x - a.w, right: (a, t) => a.x - t.x - t.w, top: (a, t) => t.y - a.y - a.h, bottom: (a, t) => a.y - t.y - t.h };
const INNER = { left: (a, t) => a.x - t.x, right: (a, t) => t.x + t.w - a.x - a.w, top: (a, t) => a.y - t.y, bottom: (a, t) => t.y + t.h - a.y - a.h };
const beside = (a, t, side) => (side === 'left' || side === 'right' ? a.y < t.y + t.h && a.y + a.h > t.y : a.x < t.x + t.w && a.x + a.w > t.x);
const box = (b, id) => boxOf(b, b.items[id]); const SIDES = ['left', 'right', 'top', 'bottom']; const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const about = (v, want, off = 1.5) => Math.abs(v - want) < off;
const each = (name, seeds, check) => test(name, () => { for (const seed of seeds) { try { check(madeUp(seed), seed); } catch (error) { throw new Error(`board ${seed}: ${error.message}`, { cause: error }); } } });
/** Two different things, of which the first does not hold the second. */
function pair({ b, pick, ids }, all = ids) { const a = pick(all); const rest = b.order.filter((id) => id !== a && !['arrow', 'ink'].includes(id) && !withContents(b, [a]).includes(id)); return [a, pick(rest)]; }
const heldBy = (b, a, t) => b.items[t].type === 'frame' && withContents(b, [t]).includes(a);

each('against something: edge against edge, nothing covered, the thing itself stays', SEEDS, (made) => {
  const { b, pick } = made; const [a, t] = pair(made); const side = pick([null, null, ...SIDES]); const answer = place(b, a, { rel: 'touch', to: t, side }); const now = does(b, a, answer); if (side) assert.equal(answer.against, side); const inner = heldBy(b, a, t);
  assert.deepEqual(inner ? null : box(now, t), inner ? null : b.items[t].type === 'frame' ? box(now, t) : box(b, t), 'it did not move'); assert.ok(SIDES.includes(answer.against)); assert.ok(about((inner ? INNER : EDGE)[answer.against](box(now, a), box(now, t)), 0), `touches: ${answer.say} ${JSON.stringify([box(now, a), box(now, t)])}`); assert.ok(beside(box(now, a), box(now, t), answer.against));
  assert.equal(place(now, a, { rel: 'touch', to: t, side }).ops.length, 0, 'twice is once');
});
each('at a corner', SEEDS.slice(0, 200), (made) => {
  const { b, pick } = made; const [a, t] = pair(made); const side = pick([...CORNERS, 'corner']); const answer = place(b, a, { rel: 'touch', to: t, side }); const now = does(b, a, answer); assert.ok(CORNERS.includes(answer.against)); if (side !== 'corner') assert.equal(answer.against, side);
  const [v, h] = answer.against.split('-'); const [p, q] = [box(now, a), box(now, t)]; const level = v === 'top' ? about(p.y, q.y) : about(p.y + p.h, q.y + q.h); const flush = h === 'left' ? about(p.x, q.x) : about(p.x + p.w, q.x + q.w);
  if (heldBy(b, a, t)) assert.ok(level && flush, answer.say); else assert.ok((about(EDGE[h](p, q), 0) && level) || (about(EDGE[v](p, q), 0) && flush), answer.say);
});
each('beside, opposite and closer', SEEDS, (made) => {
  const { b, pick } = made; const [a, t] = pair(made); const side = pick([null, ...SIDES]); const align = pick([null, 'start', 'middle', 'end']); const now = does(b, a, place(b, a, { rel: 'beside', to: t, side, align })); const [p, q] = [box(now, a), box(now, t)];
  const at = SIDES.find((s) => about(EDGE[s](p, q), 40) && beside(p, q, s)); assert.ok(at && (!side || at === side), `${side}: ${JSON.stringify([p, q])}`); if (align) { const [k, s] = ['left', 'right'].includes(at) ? ['y', 'h'] : ['x', 'w']; assert.ok(about(align === 'middle' ? p[k] + p[s] / 2 - q[s] / 2 : align === 'end' ? p[k] + p[s] - q[s] : p[k], q[k]), align); }
  const far = Math.hypot(...['x', 'y'].map((k) => box(b, a)[k] - box(b, t)[k])); const closer = place(b, a, { rel: 'closer', to: t }); const near = does(b, a, closer); if (closer.ops.length) { const gap = (x) => Math.hypot(Math.max(0, box(x, t).x - box(x, a).x - box(x, a).w, box(x, a).x - box(x, t).x - box(x, t).w), Math.max(0, box(x, t).y - box(x, a).y - box(x, a).h, box(x, a).y - box(x, t).y - box(x, t).h)); assert.ok(gap(near) < gap(b) || (gap(b) === 0 && heldBy(b, a, t)), `closer: ${gap(b)} to ${gap(near)}, ${far}`); }
  const across = place(b, a, { rel: 'opposite', to: t }); does(b, a, across); assert.ok(SIDES.includes(across.against));
});
each('in a frame, and laid over anything else', SEEDS, (made) => {
  const { b, pick } = made; const [a, t] = pair(made); const side = pick([null, 'middle', ...SIDES, ...CORNERS]); const answer = place(b, a, { rel: 'in', to: t, side }); const now = does(b, a, answer, { may: [t] }); const [p, q] = [box(now, a), box(now, t)];
  if (b.items[t].type === 'frame') { assert.equal(holder(now, p, now.items[a]), t); assert.ok(INNER.left(p, q) >= 0 && INNER.right(p, q) >= 0 && INNER.top(p, q) >= 0 && INNER.bottom(p, q) >= 0, `inside: ${answer.say} ${JSON.stringify([p, q])}`); return; }
  assert.ok(over(p, q)); assert.ok(now.order.indexOf(a) > now.order.indexOf(t), 'in front'); assert.deepEqual(q, box(b, t)); if (CORNERS.includes(side)) { const [v, h] = side.split('-'); assert.ok(about(INNER[v](p, q), 20) && about(INNER[h](p, q), 20), side); }
});
each('between two others', SEEDS.slice(0, 200), (made) => {
  const { b, pick } = made; const [a, t] = pair(made); const others = b.order.filter((id) => ![a, t, 'frame', 'arrow', 'ink'].includes(id) && holder(b, box(b, id), b.items[id]) === holder(b, box(b, t), b.items[t])); if (t === 'frame' || !others.length) return; const u = pick(others); const now = does(b, a, place(b, a, { rel: 'between', to: [t, u] })); const c = (x) => [box(now, x).x + box(now, x).w / 2, box(now, x).y + box(now, x).h / 2];
  const [m, p, q] = [c(a), c(t), c(u)]; assert.ok([0, 1].some((k) => m[k] > Math.min(p[k], q[k]) && m[k] < Math.max(p[k], q[k])), JSON.stringify([m, p, q]));
});
each('lined up: one way only, and the other thing stays', SEEDS, (made) => {
  const { b, pick } = made; const [a, t] = pair(made); if (heldBy(b, a, t)) return; const side = pick([null, 'middle']); const answer = place(b, a, { rel: 'level', to: t, side }); const now = does(b, a, answer); const [p, q, was] = [box(now, a), box(now, t), box(b, a)]; assert.deepEqual([q.x, q.y], [box(b, t).x, box(b, t).y]);
  const even = [about(p.y, q.y), about(p.x, q.x), about(p.y + p.h / 2, q.y + q.h / 2), about(p.x + p.w / 2, q.x + q.w / 2)]; assert.ok(side ? even[2] || even[3] : even[0] || even[1], `${answer.say} ${JSON.stringify([p, q])}`); if (!over(was, q)) assert.ok(was.x === p.x || was.y === p.y || about(SIDES.map((s) => EDGE[s](p, q)).find((v) => about(v, 40)) ?? 0, 40), 'one way');
});
each('around something: on more than one side, none on it', SEEDS, (made) => {
  const { b, roll, ids } = made; const [, t] = pair(made); const some = ids.filter((id) => id !== t && !withContents(b, [t]).includes(id) && roll() < 0.5); if (some.length < 2) return; const answer = place(b, some, { rel: 'around', to: t }); const now = does(b, some, answer); const q = box(now, t); assert.deepEqual([q.x, q.y], [box(b, t).x, box(b, t).y]);
  const at = some.map((id) => SIDES.find((s) => EDGE[s](box(now, id), q) >= 38)); assert.ok(at.every(Boolean), 'clear of it'); assert.ok(new Set(at).size > 1 && (some.length < 4 || new Set(at).size === 4), at.join(' ')); assert.equal(place(now, some, { rel: 'around', to: t }).ops.length, 0, 'twice is once');
});
each('away and free: nothing has to make room', SEEDS, (made) => {
  const { b, pick } = made; const [a, t] = pair(made); const away = place(b, a, { rel: 'away', to: t }); const gone = does(b, a, away); assert.deepEqual(away.moved, []); if (!heldBy(b, a, t)) assert.ok(Math.hypot(box(gone, a).x - box(b, a).x, box(gone, a).y - box(b, a).y) >= 479);
  const scale = pick([1, 0.5, 0.25]); const viewport = pick([null, { x: 0, y: 0, w: 1440 / scale, h: 900 / scale, scale }]); const free = place(b, a, { rel: 'free' }, { viewport }); const now = does(b, a, free); assert.deepEqual(free.moved, []);
  for (const id of now.order) if (![a, 'arrow', 'ink'].includes(id) && now.items[id].type !== 'frame') assert.ok(!over(box(now, a), box(now, id), 38), `room around it: ${id}`);
});
each('at the edge of the screen: inside it, clear of the bars, nothing covered', SEEDS, (made) => {
  const { b, pick } = made; const [a] = pair(made); const scale = pick([1, 0.5, 0.25]); const viewport = { x: -200, y: 100, w: 1440 / scale, h: 900 / scale, scale }; const v = clearView(viewport); const side = pick([null, 'corner', ...SIDES, ...CORNERS]); const answer = place(b, a, { rel: 'touch', to: 'view', side }, { viewport }); const now = does(b, a, answer); const p = box(now, a);
  assert.ok(v.x - viewport.x >= 88 / scale && v.y - viewport.y >= 96 / scale); const taken = answer.against.split('-'); assert.ok(taken.every((s) => about(INNER[s](p, v), 0) || p.w > v.w || p.h > v.h), `${answer.say} ${JSON.stringify([p, v])}`); if (p.w <= v.w && p.h <= v.h) assert.ok(SIDES.every((s) => INNER[s](p, v) > -1), `in view: ${JSON.stringify([p, v])}`);
});
each('at the edge of the board', SEEDS.slice(0, 200), (made) => {
  const { b, pick } = made; const [a] = pair(made); const side = pick([null, ...SIDES, ...CORNERS]); const answer = place(b, a, { rel: 'touch', to: 'board', side }); const now = does(b, a, answer); const all = boundsOf(now, now.order.filter((id) => !['arrow', 'ink'].includes(id))); assert.ok(answer.against.split('-').every((s) => INNER[s](box(now, a), all) < 42), `${answer.say} ${JSON.stringify([box(now, a), all])}`);
});

/* ---- Sizes ---- */
each('a size like another, or a part of it', SEEDS, (made) => {
  const { b, pick } = made; const [a, t] = pair(made); if (['ink', 'arrow'].includes(b.items[a].type)) return; const share = pick([1, 0.5, 2]); const dim = pick([null, 'w', 'h']); const answer = resize(b, a, { like: t, share, dim }); const now = does(b, a, answer, { sized: true, free: withContents(b, [a]) }); const [p, q] = [box(now, a), box(b, t)]; const free = !['video', 'image'].includes(b.items[a].type);
  for (const k of ['w', 'h']) { const want = q[k] * share; if (free && (!dim || dim === k)) assert.ok(about(p[k], want, 2) || p[k] > want || p[k] === 4000, `${k} ${p[k]} for ${want}`); if (free && dim && dim !== k) assert.equal(p[k], box(b, a)[k]); }
});
each('stretched until it touches', SEEDS, (made) => {
  const { b } = made; const [a, t] = pair(made); if (['ink', 'arrow'].includes(b.items[a].type)) return; const was = box(b, a); const answer = resize(b, a, { reach: t }); if (answer.problem) { assert.match(answer.problem, /already goes past|too far/); return; } const own = holder(b, was, b.items[a]); const out = own && !heldBy(b, t, own) && t !== own; // Out of its frame: the edge of the frame goes along, so it may come to lie over what is there.
  const now = out ? structuredClone(b) : does(b, a, answer, { sized: true }); if (out && answer.ops.length) applyOps(now, answer.ops); const [p, q] = [box(now, a), box(now, t)];
  const inner = heldBy(b, a, t); assert.ok(about((inner ? INNER : EDGE)[answer.against](p, q), 0, 2) && beside(p, q, answer.against), `${answer.say} ${JSON.stringify([was, p, q])}`); assert.ok(p.w >= was.w && p.h >= was.h);
});
each('filling the gap between two, or a frame', SEEDS, (made) => {
  const { b, pick, ids } = made; const [a, t] = pair(made); if (['ink', 'arrow'].includes(b.items[a].type) || t === 'frame') return; const u = pick(ids.filter((id) => id !== a && id !== t && holder(b, box(b, id), b.items[id]) === holder(b, box(b, t), b.items[t])).concat('')); if (u) { const now = does(b, a, resize(b, a, { fill: [t, u] }), { sized: true }); const p = box(now, a); assert.ok([t, u].every((x) => !over(p, box(now, x)))); }
  if (!b.items.frame) return; const free = withContents(b, ['frame']); const full = resize(b, a, { fill: 'frame' }); const now = does(b, a, full, { sized: true, free }); assert.equal(holder(now, box(now, a), now.items[a]), 'frame'); const fit = does(b, a, resize(b, a, { fit: 'frame' }), { sized: true, free }); assert.equal(holder(fit, box(fit, a), fit.items[a]), 'frame');
});

/* ---- By example, with the numbers written out ---- */
const note = (text, x, y, more) => ({ type: 'note', text, x, y, w: 220, h: 160, ...more }); const chart = (title, x, y, w, h) => ({ type: 'visual', visualId: `v${x}-${y}`, title, x, y, w, h });
function board(items) { const b = emptyBoard(); items.forEach((item, i) => applyOps(b, [{ op: 'add', item: { createdAt: 1000 + i, ...item } }])); return b; }
const after = (b, answer) => { assert.ok(!answer.problem, answer.problem); const now = structuredClone(b); applyOps(now, answer.ops); return now; };
const xy = (b, id) => { const { x, y } = box(b, id); return [x, y]; };
test('the edge of the screen: as far in as the bars and buttons reach, however far out the view is', () => {
  const b = board([note('one', 600, 400, { id: 'a' })]); const to = (side, viewport) => xy(after(b, place(b, 'a', { rel: 'touch', to: 'view', side }, { viewport })), 'a');
  const view = { x: 0, y: 0, w: 1440, h: 900, scale: 1 }; assert.deepEqual(to('top-left', view), [88, 96]); assert.deepEqual(to('bottom-right', view), [1440 - 24 - 220, 900 - 140 - 160]); assert.deepEqual(to('right', view), [1196, 400]);
  assert.deepEqual(to('top-left', { x: -1000, y: -1000, w: 2880, h: 1800, scale: 0.5 }), [-1000 + 176, -1000 + 192]); assert.deepEqual(to('top-left', { ...view, clear: { x: 300, y: 50, w: 900, h: 700 } }), [300, 50], 'what the page says is clear comes first');
  assert.ok(place(b, 'a', { rel: 'touch', to: 'view' }, {}).ops, 'and without a view it is no crash');
});
test('a video keeps the shape of its picture, and so does an image', () => {
  const b = board([{ id: 'v', type: 'video', video: { state: 'looking' }, x: 0, y: 0, w: 640, h: 403 }, { id: 'i', type: 'image', assetId: 'a.png', x: 0, y: 800, w: 400, h: 200 }, { ...chart('Sales', 1500, 0, 900, 900), id: 'c' }]);
  for (const want of [{ like: 'c' }, { like: 'c', share: 0.5 }, { like: 'c', dim: 'h' }, { reach: 'c' }]) for (const id of ['v', 'i']) { const p = after(b, resize(b, id, want)).items[id]; if (id === 'v') assert.deepEqual(videoSize(p), { w: p.w, h: p.h }); else assert.ok(about(p.w / p.h, 2, 0.02), `${p.w} by ${p.h}`); }
});
test('room is made by what stands loose; the thing it is put against, its frame and what is beside the way stay', () => {
  const b = board([{ ...chart('Sales', 0, 0, 500, 400), id: 't' }, note('in the way', 500, 100, { id: 'w' }), note('far off', 3000, 0, { id: 'far' }), note('mine', 0, 2000, { id: 'a' })]); const answer = place(b, 'a', { rel: 'touch', to: 't', side: 'right', align: 'start' }); const now = after(b, answer);
  assert.deepEqual([xy(now, 't'), xy(now, 'far')], [[0, 0], [3000, 0]]); assert.equal(box(now, 'a').x, 500); assert.ok(!over(box(now, 'a'), box(now, 'w'))); assert.deepEqual(answer.moved, ['w']); assert.match(answer.say, /made room/); assert.deepEqual(place(b, 'a', { rel: 'touch', to: 't', side: 'right' }).moved, [], 'further along the same edge there is room');
});
test('behind: mostly hidden, and right under it in the pile', () => {
  const b = board([note('under all', 100, 100, { id: 'low' }), { ...chart('Sales', 0, 0, 500, 400), id: 't' }, note('mine', 0, 2000, { id: 'a' })]); const now = after(b, place(b, 'a', { rel: 'behind', to: 't' }));
  assert.ok(over(box(now, 'a'), box(now, 't'))); assert.equal(now.order.indexOf('a'), now.order.indexOf('t') - 1); assert.ok(now.order.indexOf('low') < now.order.indexOf('a')); assert.ok(box(now, 'a').x < 0 || box(now, 'a').y < 0, 'a corner still shows, to take hold of'); assert.deepEqual(box(now, 't'), box(b, 't'));
});
test('a frame goes with what it holds, and what it holds is not left behind', () => {
  const b = board([{ ...chart('Sales', 0, 0, 500, 400), id: 't' }, { id: 'f', type: 'frame', title: 'Ideas', x: 2000, y: 0, w: 600, h: 400 }, note('held', 2050, 100, { id: 'h' })]); const now = after(b, place(b, 'f', { rel: 'touch', to: 't', side: 'right' }));
  assert.deepEqual(xy(now, 'f'), [500, 0]); assert.deepEqual(xy(now, 'h'), [550, 100]);
});
test('nothing sensible to do is a sentence, not a crash', () => {
  const b = board([note('one', 0, 0, { id: 'a' }), note('two', 260, 0, { id: 'b' })]); for (const want of [{ rel: 'touch', to: 'gone' }, { rel: 'touch', to: [] }, { rel: 'between', to: ['b'] }, { rel: 'beside', to: 'a' }, {}, { rel: 'nonsense', to: 'b' }]) { const answer = place(b, 'a', want); assert.ok(answer.problem || answer.ops, JSON.stringify(want)); if (answer.problem) assert.match(answer.problem, /^[A-Z0-9]/); }
  for (const want of [{ like: 'gone' }, { reach: 'gone' }, { fill: ['b', 'gone'] }, { fit: 'b' }, {}]) { const answer = resize(b, 'a', want); assert.ok(answer.problem || answer.ops, JSON.stringify(want)); }
});

/* ---- The same in the words people type and dictate ---- */
/** 1 sales, 2 costs, 3 weather, 4 and 5 notes, 6 a frame with note 7 in it, 8 tool calls. */
const DESK = [chart('Sales', 0, 0, 560, 420), chart('Costs', 1400, 0, 480, 320), chart('Weather', 700, 700, 640, 440), note('Call the bank', 0, 900), note('Ship on Friday', 0, 1200), { type: 'frame', title: 'Ideas', x: 1700, y: 900, w: 700, h: 500 }, note('Paint the door', 1760, 1000), chart('Tool calls', -900, 0, 560, 420)];
const VIEW = { x: 0, y: 0, w: 1440, h: 900, scale: 1 }; const CLEAR = clearView(VIEW);
function say(text, { pick = [], recent = [] } = {}) {
  const before = board(DESK); const ids = (list) => list.map((n) => numbered(before).find((i) => i.n === n).id); const steps = parseAll(text, { board: structuredClone(before), selection: ids(pick), recent: ids(recent), sessions: [], sources: [], viewport: VIEW });
  assert.deepEqual(steps.map((s) => s.kind), ['ops'], `${text}: ${steps.map((s) => `${s.kind} ${s.say || ''}`).join(' | ')}`); const b = structuredClone(before); applyOps(b, steps[0].ops); assert.doesNotMatch(steps[0].say, /undefined|null|NaN/);
  const of = (from) => (n) => boxOf(from, numbered(from).find((i) => i.n === n)); return { at: of(b), was: of(before), b, before, said: steps[0].say, order: (n) => b.order.indexOf(numbered(b).find((i) => i.n === n).id) };
}
/** Every sentence does what the check says, and nothing covers anything it did not cover before (`may` are the two that should). */
const ways = (name, sentences, check, { may = false, ...how } = {}) => test(`said: ${name}`, () => { assert.ok(sentences.length >= 5); for (const text of sentences) { const r = say(text, how); const old = covered(r.before); if (!may) for (const pair of covered(r.b)) assert.ok(old.has(pair), `${text}: something is covered`); try { check(r); } catch (error) { throw new Error(`${text}: ${error.message}. ${r.said}`, { cause: error }); } } });
const touches = (p, q, sides = SIDES) => assert.ok(sides.some((s) => about(EDGE[s](p, q), 0) && beside(p, q, s)), `does not touch: ${JSON.stringify([p, q])}`); const next = (p, q, sides = SIDES, gap = 40) => assert.ok(sides.some((s) => about(EDGE[s](p, q), gap, 2) && beside(p, q, s)), `not beside: ${JSON.stringify([p, q])}`);
const still = ({ at, was }, n) => assert.deepEqual([at(n).x, at(n).y, at(n).w, at(n).h], [was(n).x, was(n).y, was(n).w, was(n).h], `${n} stays`); const mid = (p) => [p.x + p.w / 2, p.y + p.h / 2];

ways('to the border of another', ['move 8 to the border of 3', 'move eight to the border of three', 'move 8 to the boarder of 3', 'move 8 two the egde of 3', 'put 8 on the border of 3', 'put 8 against 3', '8 to the edge of 3', '8 should be at the edge of 3', 'i want 8 touching 3', 'snap 8 to 3', 'move 8 up against 3', 'move 8 until it touches 3', 'can you move the tool calls to the border of the weather', 'slide 8 over so it touches 3', 'move 8 to 3\'s edge'],
  (r) => { touches(r.at(8), r.at(3)); still(r, 3); });
ways('to its right edge', ['move 8 to the right edge of 3', 'move eight to the right border of three', 'put 8 against the right side of 3', 'i want 8 against the right edge of 3', 'dock 8 to the right of 3', 'move 8 to 3\'s right edge', 'attach 8 to the right side of 3', 'put 8 along the right side of 3'], (r) => { touches(r.at(8), r.at(3), ['right']); still(r, 3); });
ways('to a corner of it', ['move 8 to the corner of 3', 'move eight to the corner of three', 'put 8 at the corner of 3', 'move 8 to the conner of 3', 'put 8 right at the corner of 3', '8 at the corner of 3 please'], (r) => { const [p, q] = [r.at(8), r.at(3)]; assert.ok(SIDES.some((s) => about(EDGE[s](p, q), 0) && (/left|right/.test(s) ? about(p.y, q.y) || about(p.y + p.h, q.y + q.h) : about(p.x, q.x) || about(p.x + p.w, q.x + q.w)))); still(r, 3); });
ways('in its top left corner', ['put 4 in the top left corner of 3', 'move 4 into the upper left corner of 3', 'stick 4 on the top left corner of 3', 'put four in the top left corner of three', 'put 4 onto the left top corner of 3'], (r) => { const [p, q] = [r.at(4), r.at(3)]; assert.ok(over(p, q) && about(p.x, q.x, 22) && about(p.y, q.y, 22)); assert.ok(r.order(4) > r.order(3)); still(r, 3); }, { may: true });
ways('beside it, on a side', ['move 8 to the right of 3', 'put 8 to the right side of 3', 'put 8 right of 3', 'move eight to the right of three', '8 on the right of 3', 'put 8 on the right side of 3', 'put 8 just to the right of 3'], (r) => { next(r.at(8), r.at(3), ['right']); still(r, 3); });
ways('centred under it', ['center 4 under 3', 'put 4 centered below 3', 'put 4 centred under 3', 'centre four beneath three', 'put 4 in the middle below 3'], (r) => { next(r.at(4), r.at(3), ['bottom']); assert.ok(about(mid(r.at(4))[0], mid(r.at(3))[0])); still(r, 3); });
ways('between two', ['put 4 between 1 and 2', 'move four in between one and two', 'put 4 halfway between 1 and 2', 'put 4 in the middle of 1 and 2', 'i want 4 right between 1 & 2', 'squeeze 4 between 1 and 2'], (r) => { const [x] = mid(r.at(4)); assert.ok(x > r.at(1).x + r.at(1).w && x < r.at(2).x); });
ways('behind it', ['put 4 behind 3', 'move four behind three', 'put 4 right behind 3', 'move the bank note behind the weather', 'place 4 behind 3'], (r) => { assert.ok(over(r.at(4), r.at(3))); assert.ok(r.order(4) < r.order(3)); still(r, 3); }, { may: true });
ways('in front of it', ['put 4 in front of 3', 'move four in front of three', 'put 4 right in front of 3', 'place the bank note in front of the weather', 'lay 4 over 3'], (r) => { assert.ok(over(r.at(4), r.at(3))); assert.ok(r.order(4) > r.order(3)); still(r, 3); }, { may: true });
ways('lined up with it', ['line 4 up with 3', 'line up 4 with 3', 'align 4 with 3', 'put 4 level with 3', 'put four in line with three', 'put 4 on the same height as 3', 'align 4 with the top of 3'], (r) => { assert.ok(about(r.at(4).y, r.at(3).y)); assert.equal(r.at(4).x, r.was(4).x); still(r, 3); });
ways('closer to it', ['move 8 closer to 3', 'bring 8 a bit closer to 3', 'move eight closer two three', 'move 8 nearer to 3', 'pull 8 towards 3'], (r) => { const d = (of) => Math.hypot(...[0, 1].map((k) => mid(of(8))[k] - mid(of(3))[k])); assert.ok(d(r.at) < d(r.was)); still(r, 3); });
ways('away from it, and where there is room', ['move 4 away from 3', 'move 4 to where there is room', 'put 4 somewhere empty', 'find an empty spot for 4', 'move four to a free space', 'move 4 somewhere else', 'move 4 further away from 3'], (r) => { assert.notDeepEqual([r.at(4).x, r.at(4).y], [r.was(4).x, r.was(4).y]); for (const n of [1, 2, 3, 5, 7, 8]) { still(r, n); assert.ok(!over(r.at(4), r.at(n), 20), `clear of ${n}`); } });
ways('into the frame', ['move 4 into the frame', 'put 4 in ideas', 'move four inside the frame', 'put 4 in 6', 'move the bank note into the ideas frame'], (r) => { const [x, y] = mid(r.at(4)); const f = r.at(6); assert.ok(x > f.x && x < f.x + f.w && y > f.y && y < f.y + f.h); });
ways('what is in a frame, to its border', ['move 7 to the right edge of 6', 'move seven to the right border of six', 'put 7 against the right edge of 6', 'put 7 at the right edge of the frame', 'push 7 up against the right side of ideas'], (r) => { assert.ok(about(INNER.right(r.at(7), r.at(6)), 0) || INNER.right(r.at(7), r.at(6)) <= 40); assert.ok(INNER.right(r.at(7), r.at(6)) >= 0, 'still in it'); });
ways('to the edge of the screen', ['move 4 to the right edge of the screen', 'move four to the right edge of the screen', 'put 4 against the right wall', 'move 4 to the right border', 'put 4 at the right edge of my screen', 'stick 4 to the right side of the screen'], (r) => assert.ok(about(r.at(4).x + r.at(4).w, CLEAR.x + CLEAR.w)));
ways('in a corner of the screen', ['move 4 to the top left corner of the screen', 'put four in the top left corner of the screen', 'move 4 to the top left corner', 'put 4 in the upper left corner', '4 to the top left corner of my screen'], (r) => assert.deepEqual([r.at(4).x, r.at(4).y], [CLEAR.x, CLEAR.y]));
ways('what is picked, with only a place', ['against the right edge of 3', 'put it against the right edge of 3', 'move this to the right edge of 3', 'up against the right side of 3', 'to the right border of 3'], (r) => { touches(r.at(8), r.at(3), ['right']); still(r, 3); }, { pick: [8] });

ways('as large as another', ['make 8 the same size as 3', 'make eight the same size as three', 'make 8 as big as 3', 'make 8 the size of 3', 'resize 8 to the size of 3'], (r) => { assert.deepEqual([r.at(8).w, r.at(8).h], [640, 440]); still(r, 3); });
ways('half as large', ['make 8 half as big as 3', 'make 8 half the size of 3', 'make eight half the size of three', 'make 8 50 percent of 3', 'shrink 8 to half the size of 3'], (r) => assert.deepEqual([r.at(8).w, r.at(8).h], [320, 220]));
ways('one way like another', ['make 8 as wide as 3', 'make 8 the same width as 3', 'make eight as wide as three', 'make 8 the width of 3', 'give 8 the same width as 3'], (r) => assert.deepEqual([r.at(8).w, r.at(8).h], [640, 420]));
ways('stretched to another', ['stretch 1 to reach 2', 'make 1 reach 2', 'stretch one until it touches two', 'extend 1 to the edge of 2', 'widen 1 until it reaches 2', 'stretch 1 to the right until it touches 2'], (r) => { assert.ok(about(r.at(1).x + r.at(1).w, r.at(2).x)); assert.equal(r.at(1).x, 0); still(r, 2); });
ways('filling a gap', ['make 4 fill the space between 1 and 2', 'fill the gap between 1 and 2 with 4', 'fill the space between one and two with four', 'stretch 4 to fill the gap between 1 and 2', 'let 4 fill the gap between 1 and 2'], (r) => { touches(r.at(4), r.at(1), ['right']); touches(r.at(4), r.at(2), ['left']); });
ways('filling or fitting a frame', ['make 4 fill 6', 'fit 4 inside 6', 'make 4 fit in the frame', 'shrink 4 to fit in 6', 'make four fit inside ideas'], (r) => { const [p, f] = [r.at(4), r.at(6)]; assert.ok(SIDES.every((s) => INNER[s](p, f) >= 0)); });

ways('a row under something', ['put the notes in a row under 3', 'put 4, 5 and 7 in a line under 3', 'arrange the notes in a row below three', 'line the notes up under 3', 'move the notes under 3 in a row'], (r) => { const [a, c, d] = [4, 5, 7].map(r.at); assert.ok(a.y === c.y && c.y === d.y, 'level'); assert.ok(new Set([a.x, c.x, d.x]).size === 3 && about(a.y, r.at(3).y + r.at(3).h + 40)); still(r, 3); });
ways('around something', ['put the notes around 3', 'surround 3 with the notes', 'arrange the notes around three', 'put the notes in a circle around 3', 'place the notes all around 3'], (r) => { const at = [4, 5, 7].map((n) => SIDES.find((s) => EDGE[s](r.at(n), r.at(3)) >= 38)); assert.ok(at.every(Boolean) && new Set(at).size > 1); still(r, 3); });
ways('evenly along the bottom of the screen', ['spread the notes evenly along the bottom', 'spread the notes along the bottom of the screen', 'distribute the notes evenly along the bottom edge', 'space the notes evenly along the bottom of the screen', 'spread 4, 5 and 7 out along the bottom of the screen'], (r) => { const [a, c, d] = [4, 5, 7].map(r.at).sort((p, q) => p.x - q.x); for (const p of [a, c, d]) assert.ok(about(p.y + p.h, CLEAR.y + CLEAR.h)); assert.ok(about(c.x - a.x - a.w, d.x - c.x - c.w, 3) && about(a.x, CLEAR.x) && about(d.x + d.w, CLEAR.x + CLEAR.w)); });
ways('everything else around one', ['arrange everything around 3', 'put 3 in the middle and the rest around it', 'put everything else around 3', 'arrange everything else around three', 'put all the others around 3'], (r) => { const at = [1, 2, 4, 5, 6, 8].map((n) => SIDES.find((s) => EDGE[s](r.at(n), r.at(3)) >= 38)); assert.ok(at.every(Boolean)); assert.equal(new Set(at).size, 4); still(r, 3); });
ways('a pile beside something', ['stack the notes to the right of 3', 'put the notes in a column to the right of 3', 'stack 4, 5 and 7 right of three', 'arrange the notes in a column right of 3', 'put the notes in a stack to the right of 3'], (r) => { const all = [4, 5, 7].map(r.at); assert.ok(all.every((p) => about(p.x, all[0].x) && about(p.x, 1380, 2))); assert.equal(new Set(all.map((p) => p.y)).size, 3); still(r, 3); });

test('what is not clear is for Claude, never "say where"; what is certainly wrong is said', () => {
  const ask = (text) => { const b = board(DESK); return parseAll(text, { board: b, selection: [], recent: [], sessions: [], sources: [], viewport: VIEW }); };
  for (const text of ['move 8', 'move 8 over', 'swap 8', 'resize 8', 'line up 8', 'rename 8', 'move the title of 3 to the top', 'draw a chart of my sales next to 3', 'show the weather in the top right corner', 'put milk on my shopping list']) { const [step, ...more] = ask(text); assert.equal(step.kind, 'ai', `${text}: ${step.say}`); assert.equal(more.length, 0); }
  for (const [text, words] of [['move 12 to the border of 3', /^There is no 12 on the board/], ['move 8 to the border of 12', /^There is no 12 on the board/], ['move 3 next to 3', /cannot be put next to itself/], ['make 3 bigger than 4', /already bigger than 4/]]) { const [step] = ask(text); assert.equal(step.kind, 'problem', text); assert.match(step.say, words); }
});
