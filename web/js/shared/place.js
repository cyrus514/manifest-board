// Where things go: against, beside, in, over, around and between one another, and how large. Pure, no DOM and no Node: the page's quick commands and the server both use it.
import { boundsOf, boxOf, findSpace, isDrawn, videoSize } from './ops.js';

export const GAP = 40;
const INSET = 20; // From the edge of a card to what is laid over its corner, so its number stays readable.
const HOLD = 40; // Two things touch along at least this much, or it does not look like touching.
const LONGEST = 4000;
// What the app itself shows over the board, in pixels on the screen, with a margin: see EDGE in board/camera.js.
const SHOWN_OVER = { top: 96, left: 88, right: 24, bottom: 140 };

/* ---- Boxes ---- */
export const overlaps = (a, b, gap = 0) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
export const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const inside = (p, b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
export const within = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
export const union = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x)); const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const clamp = (v, a, b) => Math.min(Math.max(v, Math.min(a, b)), Math.max(a, b));
/** What a frame needs around a box: room for its title at the top. */
export const framed = (b) => ({ x: Math.round(b.x - GAP), y: Math.round(b.y - GAP - 24), w: Math.round(b.w + 2 * GAP), h: Math.round(b.h + 2 * GAP + 24) });
/** The room inside a frame: the other way round. */
const roomIn = (f) => ({ x: f.x + GAP, y: f.y + GAP + 24, w: Math.max(0, f.w - 2 * GAP), h: Math.max(0, f.h - 2 * GAP - 24) });
export const without = (board, ids) => { const skip = new Set(ids); return { items: board.items, order: board.order.filter((id) => !skip.has(id)) }; };
export const boxAt = (board, id) => boxOf(board, board.items[id]);

/** The middle of what the person can see, or of the board when nothing says where they are looking. */
export function lookingAt({ board, viewport }) {
  if (viewport && Number.isFinite(viewport.x) && viewport.w > 0) return centre(viewport);
  const all = boundsOf(board);
  return all ? centre(all) : { x: 0, y: 0 };
}
/** The part of the view that nothing of the app covers. `clear` is that part when the page knows it, for example with a panel open. */
export function clearView(viewport) {
  if (!viewport || !['x', 'y', 'w', 'h'].every((k) => Number.isFinite(viewport[k])) || !(viewport.w > 0 && viewport.h > 0)) return null;
  if (viewport.clear?.w > 0 && viewport.clear.h > 0) return viewport.clear;
  const by = 1 / (viewport.scale > 0 ? viewport.scale : 1); const { top, left, right, bottom } = SHOWN_OVER;
  const box = { x: viewport.x + left * by, y: viewport.y + top * by, w: viewport.w - (left + right) * by, h: viewport.h - (top + bottom) * by };
  return box.w > 0 && box.h > 0 ? box : { x: viewport.x, y: viewport.y, w: viewport.w, h: viewport.h };
}

/* ---- What stands where ---- */
/** The smallest frame a thing sits in, or null. */
export function holder(board, box, item) {
  const frames = board.order.map((id) => board.items[id]).filter((f) => f.type === 'frame' && f.id !== item?.id && inside(centre(box), f) && !(item?.type === 'frame' && box.w * box.h >= f.w * f.h));
  return frames.sort((a, b) => a.w * a.h - b.w * b.h)[0]?.id || null;
}
/** The frame that holds all of these, or null. */
export const commonHolder = (board, ids) => { const all = new Set(ids.map((id) => holder(board, boxAt(board, id), board.items[id]))); return all.size === 1 ? [...all][0] : null; };
/** What is in one frame, or on the open board, as [id, box]. A frame with all that is in it counts as one thing. */
export function standing(board, scope, ignore) {
  return board.order.map((id) => board.items[id]).filter((i) => !ignore.has(i.id) && i.type !== 'arrow' && i.type !== 'ink' && isDrawn(i.type)).map((i) => [i.id, boxOf(board, i)]).filter(([id, box]) => holder(board, box, board.items[id]) === scope);
}
/** A free place near a point. Half in a frame is neither in nor out, and with `open` no frame will do. */
export function spaceNear(board, w, h, point, ignore = [], open = false) {
  const rest = without(board, ignore); const frames = rest.order.map((id) => board.items[id]).filter((i) => i.type === 'frame'); const shut = frames.filter((f) => open || !inside(point, f));
  const at = findSpace(rest, w, h, point, shut); const cut = frames.filter((f) => !shut.includes(f) && overlaps({ ...at, w, h }, f) && !within({ ...at, w, h }, f));
  return cut.length ? findSpace(rest, w, h, point, [...shut, ...cut]) : at;
}

/** The ids that travel together: a frame takes what is inside it. */
export function withContents(board, ids) {
  const out = new Set(ids);
  for (const id of ids) {
    const frame = board.items[id];
    if (frame.type !== 'frame') continue;
    for (const other of board.order) {
      const item = board.items[other];
      if (item.type !== 'arrow' && isDrawn(item.type) && other !== id && inside(centre(boxOf(board, item)), frame) && !(item.type === 'frame' && item.w * item.h >= frame.w * frame.h)) out.add(other);
    }
  }
  return [...out];
}

const shiftEnd = (end, dx, dy) => (end.id ? undefined : { x: end.x + dx, y: end.y + dy });
/** Moves items by a distance. An arrow's loose end moves with the thing its other end is tied to. */
export function shiftOps(board, moves) {
  const ops = [];
  for (const [id, [dx, dy]] of moves) {
    const item = board.items[id];
    if (!item || (!dx && !dy) || item.type === 'arrow') continue;
    ops.push({ op: 'update', id, patch: { x: item.x + dx, y: item.y + dy } });
  }
  for (const id of board.order) {
    const arrow = board.items[id];
    if (arrow.type !== 'arrow') continue;
    const by = moves.get(id) || moves.get(arrow.from.id) || moves.get(arrow.to.id);
    if (!by || (!by[0] && !by[1])) continue;
    const from = shiftEnd(arrow.from, ...by); const to = shiftEnd(arrow.to, ...by);
    if (from || to) ops.push({ op: 'update', id, patch: { ...(from && { from }), ...(to && { to }) } });
  }
  return ops;
}

/** Drops arrows, and anything that already sits in a frame being arranged. */
export function movable(board, ids) {
  const held = new Set(ids.filter((id) => board.items[id].type === 'frame').flatMap((id) => withContents(board, [id]).filter((x) => x !== id)));
  return ids.filter((id) => board.items[id].type !== 'arrow' && !held.has(id));
}

/* ---- Making room ---- */
const pushed = (b, by, way, gap) => ({ right: { x: by.x + by.w + gap }, left: { x: by.x - gap - b.w }, down: { y: by.y + by.h + gap }, up: { y: by.y - gap - b.h } })[way];
/** Where `b` lies as seen from `a`, and how far. */
function lies(a, b) {
  const far = { right: b.x - a.x - a.w, down: b.y - a.y - a.h, left: a.x - b.x - b.w, up: a.y - b.y - b.h };
  const way = ['right', 'down', 'left', 'up'].find((w) => far[w] >= 0); if (way) return { way, far: far[way], all: far };
  const [p, q] = [centre(a), centre(b)]; const [dx, dy] = [(q.x - p.x) / (a.w + b.w || 1), (q.y - p.y) / (a.h + b.h || 1)];
  return { way: Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down', far: -1, all: far };
}
/**
 * Things that were put somewhere or have grown stay there, and what they would cover gives way: along `way`, or away from them.
 * A frame that holds them grows with them, and `into` says which frame one belongs to, where its place alone does not. `placed` maps an id to its new box; an id the board does not know yet is something new.
 * `stay` are the ids that keep their place whatever happens, `under` those that may be covered.
 * Returns { ops, ids }: `ids` are the things that gave way.
 */
export function roomFor(board, placed, way = null, into = null, { stay = [], under = [] } = {}) {
  const at = new Map(placed); const still = new Map(stay.filter((id) => board.items[id] && !placed.has(id)).map((id) => [id, boxAt(board, id)])); const below = new Set(under);
  const own = new Set(withContents(board, [...placed.keys(), ...still.keys()].filter((id) => board.items[id]))); const moves = new Map(); const grown = []; const ids = [];
  const frames = board.order.filter((id) => board.items[id].type === 'frame' && !own.has(id)).sort((a, b) => board.items[a].w * board.items[a].h - board.items[b].w * board.items[b].h);
  const sits = (id, box) => (into && placed.has(id) ? into(id, box) : holder(board, box, board.items[id]));
  // Two that covered each other before may go on doing so. A frame and what is leaving it are no such two.
  const holds = (f, id) => board.items[f].type === 'frame' && inside(centre(boxAt(board, id)), board.items[f]); const before = (a, b) => Boolean(board.items[a]) && overlaps(boxAt(board, a), boxAt(board, b)) && !holds(a, b) && !holds(b, a);
  // The frames around what keeps its place cannot be moved without it.
  const around = [...new Set([...still.keys()].flatMap((id) => { const out = []; for (let f = holder(board, boxAt(board, id), board.items[id]); f && !out.includes(f); f = holder(board, boxAt(board, f), board.items[f])) out.push(f); return out; }))].map((id) => [id, boxAt(board, id)]);
  for (const scope of [...frames, null]) {
    const fixed = [...at].filter(([id, box]) => sits(id, box) === scope); if (!fixed.length) continue;
    const firm = [...fixed, ...[...still, ...around.filter(([id]) => !at.has(id))].filter(([id, box]) => sits(id, box) === scope)];
    const others = new Map(standing(board, scope, new Set([...own, ...at.keys(), ...around.map(([id]) => id)]))); const ways = new Map(); const line = [...firm];
    for (let i = 0; i < line.length && i < 600; i += 1) {
      const [id, box] = line[i]; const was = board.items[id] ? boxAt(board, id) : null; const grew = was && box.x === was.x && box.y === was.y;
      for (const [other, b] of others) {
        const from = boxAt(board, other); if (other === id || !overlaps(box, b) || before(id, other) || (below.has(other) && placed.has(id))) continue;
        const side = way || ways.get(other) || (!grew && ways.get(id)) || lies(grew ? was : box, from).way; const far = was ? lies(was, from).all[side] : 0; ways.set(other, side);
        Object.assign(b, pushed(b, box, side, far > 0 ? Math.min(GAP, Math.max(GAP / 2, far)) : GAP));
        for (let k = 0; k < firm.length; k += 1) { const [f, stays] = firm[k]; if (overlaps(b, stays) && !before(f, other)) { Object.assign(b, pushed(b, stays, side, GAP)); k = -1; } } // Always the same way, so it comes to an end.
        line.push([other, b]);
      }
    }
    const gave = [...others].map(([id, b]) => [id, b, boxAt(board, id)]).filter(([, b, from]) => b.x !== from.x || b.y !== from.y);
    for (const [id, b, from] of gave) { ids.push(id); for (const part of withContents(board, [id])) if (!own.has(part)) moves.set(part, [Math.round(b.x - from.x), Math.round(b.y - from.y)]); }
    if (!scope) continue;
    const frame = boxAt(board, scope); const out = [...fixed.map(([, b]) => b), ...gave.map(([, b]) => b)].filter((b) => !within(b, frame)); const box = out.length ? union([frame, ...out.map(framed)]) : frame;
    at.set(scope, box); if (out.length) grown.push({ op: 'update', id: scope, patch: box });
  }
  return { ops: [...shiftOps(board, moves), ...grown], ids };
}

/** New sizes, as Map id -> { w, h }. Things that grow into each other move on, to the right or down, and the rest makes room. */
export function sizeTo(board, sizes) {
  const list = [...sizes].map(([id, size]) => { const was = boxAt(board, id); return { id, was, now: { ...was, ...size } }; }).sort((a, b) => a.was.x + a.was.y - b.was.x - b.was.y);
  for (let pass = 0, again = true; again && pass < 20; pass += 1) {
    again = false;
    list.forEach((b, i) => { for (const a of list.slice(0, i)) if (overlaps(a.now, b.now) && !overlaps(a.was, b.was)) { const { way, far } = lies(a.was, b.was); Object.assign(b.now, pushed(b.now, a.now, way, Math.min(GAP, Math.max(GAP / 2, far)))); again = true; } });
  }
  const moves = new Map(); for (const { id, was, now } of list) if (now.x !== was.x || now.y !== was.y) for (const part of withContents(board, [id])) moves.set(part, [now.x - was.x, now.y - was.y]);
  const room = roomFor(board, new Map(list.map(({ id, now }) => [id, now])), null, (id) => holder(board, boxAt(board, id), board.items[id])); // Growing over the edge of a frame does not put a thing in it.
  return { ops: [...list.filter(({ was, now }) => now.w !== was.w || now.h !== was.h).map(({ id, now }) => ({ op: 'update', id, patch: { w: now.w, h: now.h } })), ...shiftOps(board, moves), ...room.ops], ids: room.ids };
}

/* ---- Several things as one ---- */
/** Where boxes go in a row, a column or a grid. `lean` is where a smaller one sits in its place: 0 is top or left, 1 is bottom or right. */
export function lay(boxes, mode, columns = 0, lean = 0, gap = GAP) {
  const cols = mode === 'row' ? boxes.length : mode === 'column' ? 1 : Math.min(boxes.length, columns || Math.ceil(Math.sqrt(boxes.length)));
  const widths = []; const heights = [];
  boxes.forEach((b, i) => { const c = i % cols; const r = Math.floor(i / cols); widths[c] = Math.max(widths[c] || 0, b.w); heights[r] = Math.max(heights[r] || 0, b.h); });
  const starts = (sizes) => sizes.map((_, i) => sizes.slice(0, i).reduce((sum, v) => sum + v + gap, 0)); const [xs, ys] = [starts(widths), starts(heights)];
  return {
    w: xs.at(-1) + widths.at(-1), h: ys.at(-1) + heights.at(-1),
    at: boxes.map((b, i) => { const c = i % cols; const r = Math.floor(i / cols); return [xs[c] + (mode === 'column' ? (widths[c] - b.w) * lean : 0), ys[r] + (mode === 'row' ? (heights[r] - b.h) * lean : 0)]; }),
  };
}
/** On a circle, the first one at the top and on from there with the clock. */
function circle(boxes) {
  const reach = Math.max(...boxes.map((b) => Math.hypot(b.w, b.h))) + GAP; const r = boxes.length < 2 ? 0 : Math.max(reach / 2, reach / 2 / Math.sin(Math.PI / boxes.length));
  const spots = boxes.map((b, i) => { const a = (2 * Math.PI * i) / boxes.length - Math.PI / 2; return { x: r * Math.cos(a) - b.w / 2, y: r * Math.sin(a) - b.h / 2, w: b.w, h: b.h }; }); const all = union(spots);
  return { w: all.w, h: all.h, at: spots.map((b) => [b.x - all.x, b.y - all.y]) };
}
/** Several things that move as one keep their shape, unless they are far apart, something stands between them, or `as` says how they should stand. Gives { list, w, h, at: offsets }. */
export function asOne(board, ids, as = null, lean = 0, gap = GAP) {
  const list = movable(board, ids); const boxes = list.map((id) => boxAt(board, id)); const all = union(boxes); const own = new Set(withContents(board, list));
  if (as && list.length > 1) return { list, ...(as === 'circle' ? circle(boxes) : lay(boxes, as, 0, lean, gap)) };
  const apart = list.length > 1 && (boxes.reduce((sum, b) => sum + b.w * b.h, 0) * 2.5 < all.w * all.h || standing(board, commonHolder(board, list), own).some(([, b]) => overlaps(b, all)));
  return { list, ...(apart ? lay(boxes, list.length > 3 ? 'grid' : 'row') : { w: all.w, h: all.h, at: boxes.map((b) => [b.x - all.x, b.y - all.y]) }) };
}
/** Puts a group with its corner at a point. What is in the way gives way. Every way to move things gives { ops, ids }: the changes, and what gave way. */
export function put(board, group, point, way = null, into = null, keep = {}) {
  const moves = new Map(); const placed = new Map();
  group.list.forEach((id, i) => {
    const was = boxAt(board, id); const to = { ...was, x: Math.round(point.x + group.at[i][0]), y: Math.round(point.y + group.at[i][1]) };
    if (board.items[id].type !== 'ink') placed.set(id, to);
    for (const part of withContents(board, [id])) moves.set(part, [to.x - was.x, to.y - was.y]);
  });
  const room = roomFor(board, placed, way, into, keep); return { ops: [...shiftOps(board, moves), ...room.ops], ids: room.ids };
}

/* ---- Spots ---- */
const WAY = { right: 'right', left: 'left', bottom: 'down', top: 'up' };
const OTHER = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
const EDGES = ['right', 'left', 'bottom', 'top'];
const CORNERS = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
const upright = (side) => side === 'left' || side === 'right'; // Along these a thing slides up and down.
/** The word for a side in every form people and Claude use: "Bottom right", "below", "the left side", "centre". Null when it is none. */
export function sideIn(text) {
  const low = String(text ?? '').toLowerCase(); if (!low) return null;
  const v = /\b(?:top|upper|above|over|up|north\w*)\b/.test(low) ? 'top' : /\b(?:bottom|lower|below|under|underneath|beneath|down|south\w*)\b/.test(low) ? 'bottom' : '';
  const h = /\bleft\b|west\b/.test(low) ? 'left' : /\bright\b|east\b/.test(low) ? 'right' : '';
  return v && h ? `${v}-${h}` : v || h || (/\b(?:middle|cent(?:er|re))\b/.test(low) ? 'middle' : /\bcorner\b/.test(low) ? 'corner' : null);
}
/** `first`, then further and further from it, up to the two ends. */
function slide(first, a, b) {
  const [lo, hi] = [Math.min(a, b), Math.max(a, b)]; const from = clamp(first, lo, hi); const out = [from];
  for (let d = 20; d < hi - lo + 20; d += 20) { if (from + d <= hi) out.push(from + d); if (from - d >= lo) out.push(from - d); }
  return [...out, lo, hi];
}
/**
 * The places for a box at one edge of another, the best first. From the outside it stands `gap` away from it, from the inside `gap` within.
 * Lined up as `align` says; without that, `from` (where it is now) or the start comes first and then it slides along. `loose` are the places where it only just holds on.
 */
function edgeSpots(t, { w, h }, side, { gap = 0, inner = false, align = null, from = null, loose = false }) {
  const tall = upright(side); const [k, size, own] = tall ? ['y', 'h', h] : ['x', 'w', w]; const pad = inner ? gap : 0;
  const across = inner ? { left: t.x + gap, right: t.x + t.w - gap - w, top: t.y + gap, bottom: t.y + t.h - gap - h }[side] : { left: Math.floor(t.x - gap - w), right: Math.ceil(t.x + t.w + gap), top: Math.floor(t.y - gap - h), bottom: Math.ceil(t.y + t.h + gap) }[side];
  const start = t[k] + pad; const end = t[k] + t[size] - pad - own; const mid = t[k] + (t[size] - own) / 2; const hold = Math.min(own, t[size], HOLD);
  const spot = (v) => ({ side, [k]: v, [tall ? 'x' : 'y']: across });
  if (align) return loose ? [] : [spot(align === 'middle' ? mid : align === 'end' ? end : start)];
  if (inner && own > t[size] - 2 * pad) return loose ? [] : [spot(start)];
  const first = from ? from[k] : start;
  if (!loose) return slide(first, start, end).map(spot);
  return inner ? [] : slide(clamp(first, start, end), t[k] - own + hold, t[k] + t[size] - hold).map(spot);
}
/** In a corner, from the inside. */
const cornerSpot = (t, { w, h }, corner, gap) => ({ side: corner, x: /left/.test(corner) ? t.x + gap : t.x + t.w - gap - w, y: /top/.test(corner) ? t.y + gap : t.y + t.h - gap - h });

/* ---- Saying it ---- */
const listed = (list) => (list.length < 2 ? String(list[0] ?? '') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const KIND = { visual: 'drawing', image: 'picture', ink: 'pen mark' };
/** "3", "3 and 5", "6 notes". */
function called(board, ids) {
  const items = ids.map((id) => board.items[id]).filter(Boolean); const plates = items.map((i) => i.n).filter(Boolean).sort((a, b) => a - b);
  if (plates.length === items.length && plates.length < 6) return listed(plates);
  const kinds = new Set(items.map((i) => KIND[i.type] || i.type)); const kind = kinds.size === 1 ? [...kinds][0] : 'item';
  return items.length === 1 ? `the ${kind}` : `${items.length} ${kind}${/x$/.test(kind) ? 'es' : 's'}`;
}
const spelt = (side) => side.replace('-', ' ');
const roomSaid = (board, ids) => (ids.length ? `. ${ids.length > 4 ? `${ids.length} others` : called(board, ids)} made room.` : '');
/** The answer both `place` and `resize` give. `words` are [what was done, "3" or "2 notes", how it stands now]. Nothing to change is no mistake: then `ops` is empty and `say` tells that it is so already. */
function answer(board, list, { ops, ids = [] }, [verb, name, where], more = {}) {
  const moved = ids.filter((id) => !list.includes(id)); const many = list.length > 1;
  return { ops, side: null, against: null, moved, say: ops.length ? `${verb} ${name} ${where}${roomSaid(board, moved)}` : `${name} ${many ? 'are' : 'is'} already ${where}`, ...more };
}

/* ---- Placing ---- */
const real = (board, ids) => [...new Set([ids].flat())].filter((id) => typeof id === 'string' && Object.hasOwn(board.items, id));
/**
 * Moves things to a place that is named by something else on the board, by the view, or by a point.
 *
 * want = { rel, to, side, align, gap, as }
 *   rel    'beside' (next to it, the usual gap) · 'touch' (edge against edge; from the inside when it is in that frame, and for the view) · 'in' (in a frame, or laid over anything else) · 'over' (centred on it, in front) · 'behind' (under it, with a corner looking out)
 *          'around' (spread around it; without `to` in a circle) · 'between' (`to` = two ids) · 'opposite' (its other side) · 'level' (only lined up with it) · 'away' · 'closer' · 'free' (the nearest empty space)
 *   to     an id · several ids · 'view' (what the person sees) · 'board' (all there is) · { x, y }
 *   side   'left' 'right' 'top' 'bottom', two of them for a corner ('top-left'), 'corner' for the nearest one, 'middle', or null for the best by itself. Other words, such as "below", are understood.
 *   align  'start' (tops or left edges level), 'middle', 'end', or null for as it comes easiest
 *   gap    in board units, when the usual one is not wanted
 *   as     'row', 'column', 'grid', 'circle' or 'spread' (evenly along that whole edge), for several things
 * viewport is { x, y, w, h, scale }. near is a point to be close to, instead of where the things are now. name is how to call them in `say`.
 *
 * Gives { ops, side, against, moved, say }: `ops` to apply as they are (empty when it is so already), `side` as it was asked for, `against` the side that was taken, `moved` the ids that made room, `say` in the past tense.
 * Or { problem }, when it cannot be done at all.
 */
export function place(board, ids, want = {}, { viewport = null, near = null, name = null } = {}) {
  const rel = want.rel || 'beside'; const point = want.to && Number.isFinite(want.to.x) && Number.isFinite(want.to.y) ? want.to : null; const view = clearView(viewport);
  const wide = want.to === 'view' || want.to === 'board' ? (want.to === 'view' && view ? 'view' : 'board') : null; const targets = point || wide || !want.to ? [] : real(board, want.to);
  const side = sideIn(want.side); const list = movable(board, real(board, ids)).filter((id) => !targets.includes(id)); const call = () => name || called(board, list);
  if (!list.length) return { problem: targets.length ? `${called(board, targets)} cannot be put next to itself` : 'There is nothing to move' };
  if (!targets.length && !point && !wide && !['free', 'around', 'away'].includes(rel)) return { problem: want.to ? 'That is no longer on the board' : 'There is nothing to put it against' };
  if (withContents(board, list).some((id) => targets.includes(id))) return { problem: `${called(board, targets)} is inside ${call()}, so they move together` };
  const more = { side }; const to = { board, list, targets, side, near, want, view, name: call() };

  if (rel === 'free') return toFree(to, point, wide, more);
  if (rel === 'away') return goAway(to, more);
  if (rel === 'around') return around(to, more);
  if (rel === 'between') return targets.length === 2 ? answer(board, list, putBetween(board, list, ...targets), ['Put', call(), `between ${called(board, targets)}`], more) : { problem: 'Between takes two things' };
  if (wide) return atEdge(to, wide, more);
  const t = point ? { x: point.x, y: point.y, w: 0, h: 0 } : boundsOf(board, targets); const frame = targets.length === 1 && board.items[targets[0]].type === 'frame' ? targets[0] : null; const held = frame && list.every((id) => withContents(board, [frame]).includes(id));
  if (rel === 'level') return level(to, t, more);
  if (rel === 'behind') return behind(to, t, more);
  if (rel === 'over' || (point && rel !== 'beside' && rel !== 'touch') || (rel === 'in' && !frame) || side === 'middle') return over(to, t, frame, more);
  if (rel === 'in' && !side) {
    const outside = list.filter((id) => !withContents(board, [frame]).includes(id)); const words = ['Moved', outside.length ? name || called(board, outside) : call(), outside.length ? `into frame ${board.items[frame].n}` : `in frame ${board.items[frame].n}`];
    return answer(board, list, outside.length ? putInto(board, outside, frame) : { ops: [] }, words, { ...more, against: null });
  }
  if (rel === 'in' || (held && rel === 'touch')) return intoFrame(to, frame, rel, more);
  return outside(to, t, rel, more);
}

/** The frame a place belongs to: one that is meant, where the place is in it, and else none. Nothing falls into a frame only because it stands there. */
const landing = (board, ...frames) => (id, box) => frames.find((f) => f && f !== id && inside(centre(box), board.items[f])) || null;
/** What stands in the way in one frame or on the open board, and whether a spot is clear of it. */
function room(board, group, scope, not) {
  const own = new Set(withContents(board, [...group.list, ...not])); const taken = standing(board, scope, own).map(([, b]) => b);
  const inWay = (spot, gap = 0) => { const box = { x: Math.round(spot.x), y: Math.round(spot.y), w: group.w, h: group.h }; return taken.filter((b) => overlaps(box, b, gap)).length; };
  return Object.assign((spot, gap) => !inWay(spot, gap), { inWay });
}
/** The spot where the fewest have to make room, and of those the first. */
const least = (spots, inWay) => spots.map((s) => [inWay(s), s]).reduce((a, b) => (b[0] < a[0] ? b : a))[1];
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
/** Where the group's corner is now, or would be with its middle at `near`. */
const nowAt = (board, group, near) => { const b = boundsOf(board, group.list); return near ? { x: near.x - group.w / 2, y: near.y - group.h / 2 } : { x: b.x + (b.w - group.w) / 2, y: b.y + (b.h - group.h) / 2 }; };
/** Several things at an edge stand in a line along it, so that each of them touches it. */
function lineUp(board, list, side, as, long, gap) {
  if (list.length < 2 || !EDGES.includes(side)) return asOne(board, list, as === 'spread' ? 'row' : as);
  const mode = upright(side) ? 'column' : 'row'; const lean = side === 'left' || side === 'top' ? 1 : 0; const sizes = list.map((id) => boxAt(board, id)[upright(side) ? 'h' : 'w']); const sum = sizes.reduce((a, b) => a + b, 0);
  if (as === 'spread') return asOne(board, list, mode, lean, Math.max(GAP / 2, (long - sum) / (list.length - 1)));
  if (as) return asOne(board, list, as, as === mode ? lean : 0);
  return gap === undefined && sum + GAP * (list.length - 1) <= Math.max(long * 1.5, 900) ? asOne(board, list, mode, lean) : asOne(board, list);
}

/** Beside something or touching it, from the outside. */
function outside({ board, list, targets, side, near, want, name }, t, rel, more) {
  const touch = rel === 'touch'; const into = targets.length ? commonHolder(board, targets) : undefined; const gap = want.gap ?? (touch ? 0 : GAP); const long = (s) => (upright(s) ? t.h : t.w);
  const groups = new Map(); const groupAt = (s) => { if (!groups.has(s)) groups.set(s, touch || want.as ? lineUp(board, list, s, want.as, long(s)) : asOne(board, list)); return groups.get(s); };
  const group = groupAt(null); const now = nowAt(board, group, near); const scope = into === undefined ? holder(board, { ...now, w: group.w, h: group.h }) : into; const frees = new Map(); const free = (s, spot, clear) => { return clearAt(s)(spot, clear); }; const clearAt = (s) => { if (!frees.has(s)) frees.set(s, room(board, groupAt(s), scope, targets)); return frees.get(s); };
  const gapNow = apartBy(boundsOf(board, list), t); let apart = gap; let sides; let from = null; const { align } = want;
  const near4 = () => EDGES.map((s) => [far(now, edgeSpots(t, groupAt(s), s, { gap, from: now })[0]), s]).sort((a, b) => a[0] - b[0]).map(([, s]) => s);
  if (rel === 'closer') { apart = want.gap ?? (gapNow > GAP * 1.5 ? GAP : 0); from = now; sides = near4(); if (gapNow <= apart) return answer(board, list, { ops: [] }, ['Moved', name, `close to ${called(board, targets)}`], more); } else if (rel === 'opposite') { const at = OTHER[facing(t, boundsOf(board, list))]; sides = [at]; from = now; } else if (side && !/-|corner/.test(side)) sides = [side]; else sides = touch ? near4() : EDGES;
  const corners = !side || !/-|corner/.test(side) ? null : side === 'corner' ? [...CORNERS].sort((a, b) => far(now, cornerSpot(t, group, a, 0)) - far(now, cornerSpot(t, group, b, 0))) : [side];
  const spots = (loose) => (corners ? (loose ? [] : corners.flatMap((c) => { const [v, h] = c.split('-'); return [...edgeSpots(t, groupAt(h), h, { gap, align: v === 'top' ? 'start' : 'end' }), ...edgeSpots(t, groupAt(v), v, { gap, align: h === 'left' ? 'start' : 'end' })].sort((a, b) => far(now, a) - far(now, b)).map((s) => ({ ...s, corner: c })); }))
    : sides.flatMap((s) => { const all = edgeSpots(t, groupAt(s), s, { gap: apart, align, from, loose }); return touch || from || loose ? all : all.slice(0, 1); }));
  const first = spots(false); const inFrame = (s) => !scope || within({ x: s.x, y: s.y, w: groupAt(s.side).w, h: groupAt(s.side).h }, board.items[scope]);
  // It may be there already.
  const here = touch && !corners && !align && !want.as && !near && [...first, ...spots(true)].find((s) => (!side || s.side === side) && holdsAt(boundsOf(board, list), t, s.side, gap));
  if (here && list.every((id) => holdsAt(boxAt(board, id), t, here.side, gap)) && free(null, now, 0)) return answer(board, list, { ops: [] }, ['Moved', name, whereSaid(board, targets, t, here.side, rel, true)], { ...more, against: here.side });
  const clears = touch ? [GAP / 2, 0] : [GAP / 2]; const all = [first, ...(touch || from ? [spots(true)] : [])]; let best = null;
  for (const tight of scope ? [true, false] : [false]) for (const some of all) for (const clear of clears) best ||= some.find((s) => (!tight || inFrame(s)) && free(s.side, s, clear));
  best ||= touch && !align ? least(first, (s) => clearAt(s.side).inWay(s)) : first[0]; const at = groupAt(best.side); const taken = best.corner || best.side;
  const done = put(board, at, best, WAY[best.side], into === undefined ? null : () => into, { stay: targets });
  const said = rel === 'closer' ? `closer to ${targets.length ? called(board, targets) : 'there'}` : whereSaid(board, targets, t, side || rel === 'opposite' ? taken : touch ? taken : null, rel, touch);
  return answer(board, list, done, ['Moved', name, said], { ...more, against: taken });
}
/** How far two boxes are apart. */
export const apartBy = (a, b) => Math.hypot(Math.max(0, b.x - a.x - a.w, a.x - b.x - b.w), Math.max(0, b.y - a.y - a.h, a.y - b.y - b.h));
/** Whether a box stands at one side of another, that far from it. */
function holdsAt(a, t, side, gap) {
  const off = { left: t.x - a.x - a.w, right: a.x - t.x - t.w, top: t.y - a.y - a.h, bottom: a.y - t.y - t.h }[side]; const [k, size] = upright(side) ? ['y', 'h'] : ['x', 'w'];
  return Math.abs(off - gap) < 1.5 && Math.min(a[k] + a[size], t[k] + t[size]) - Math.max(a[k], t[k]) >= Math.min(a[size], t[size], HOLD) - 1;
}
/** The side of `t` that `b` is on. */
function facing(t, b) { const [p, q] = [centre(t), centre(b)]; const [dx, dy] = [(q.x - p.x) / (t.w + b.w || 1), (q.y - p.y) / (t.h + b.h || 1)]; return Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'top' : 'bottom'; }
const BESIDE = { left: 'left of', right: 'right of', top: 'above', bottom: 'below' };
function whereSaid(board, targets, t, side, rel, touch) {
  const what = targets.length ? called(board, targets) : 'that point'; if (!side) return `next to ${what}`;
  if (side.includes('-')) return `${touch ? 'to' : 'next to'} the ${spelt(side)} corner of ${what}`;
  return touch ? `against the ${side} edge of ${what}` : `${BESIDE[side]} ${what}`;
}

/** At an edge or in a corner of a frame, from the inside. */
function intoFrame({ board, list, side, near, want, name }, frame, rel, more) {
  const box = board.items[frame]; const touch = rel === 'touch'; const t = touch ? boxAt(board, frame) : roomIn(box); const gap = want.gap ?? 0; const scope = frame; const { n } = box;
  return fromInside({ board, list, side, near, want, name }, t, gap, scope, () => frame, (s) => (s.includes('-') ? `${touch ? 'to' : 'into'} the ${spelt(s)} corner of ${n}` : `${touch ? 'against' : 'to'} the ${s} ${touch ? 'edge' : 'side'} inside ${n}`), more);
}
/** Whether a spot is clear, in the frame the things are in now or on the open board. */
function roomAnywhere(board, group) {
  const home = commonHolder(board, group.list); const open = room(board, group, null, []); const held = home && room(board, group, home, []);
  const which = (spot) => (held && within({ x: spot.x, y: spot.y, w: group.w, h: group.h }, board.items[home]) ? held : open); return Object.assign((spot, gap) => which(spot)(spot, gap), { inWay: (spot) => which(spot).inWay(spot) });
}
/** The nearest spot along the inside of a box: the edge that was named, or the one closest to where they are. */
function fromInside({ board, list, side, near, want, name }, t, gap, scope, into, said, more) {
  const groupAt = (s) => lineUp(board, list, s, want.as, upright(s) ? t.h : t.w); const now = nowAt(board, asOne(board, list), near); const corner = side && /-|corner/.test(side);
  const options = corner ? (side === 'corner' ? CORNERS : [side]).map((c) => cornerSpot(t, asOne(board, list, want.as === 'spread' ? 'row' : want.as), c, gap)).sort((a, b) => far(now, a) - far(now, b))
    : (side ? [side] : EDGES.map((s) => [far(now, edgeSpots(t, groupAt(s), s, { gap, inner: true, from: now })[0]), s]).sort((a, b) => a[0] - b[0]).map(([, s]) => s)).flatMap((s) => edgeSpots(t, groupAt(s), s, { gap, inner: true, align: want.align || (want.as === 'spread' ? 'start' : null), from: now }));
  const cornerGroup = corner && asOne(board, list, want.as === 'spread' ? 'row' : want.as); const groups = new Map(); const of = (s) => { if (cornerGroup) return cornerGroup; if (!groups.has(s)) { const g = groupAt(s); groups.set(s, { ...g, free: scope ? room(board, g, scope, []) : roomAnywhere(board, g) }); } return groups.get(s); }; if (cornerGroup) cornerGroup.free = scope ? room(board, cornerGroup, scope, []) : roomAnywhere(board, cornerGroup);
  const best = options.find((s) => of(s.side).free(s, GAP / 2)) || options.find((s) => of(s.side).free(s, 0)) || least(options, (s) => of(s.side).free.inWay(s)); const group = of(best.side);
  return answer(board, list, put(board, group, best, null, into), ['Moved', name, said(best.side)], { ...more, against: best.side });
}
/** At an edge of what the person sees, or of all there is on the board. */
function atEdge(to, wide, more) {
  const { board, list, side, near, want, view, name } = to; const what = wide === 'view' ? 'the screen' : 'the board'; const said = (s) => (s === 'middle' ? `to the middle of ${what}` : s.includes('-') ? `to the ${spelt(s)} corner of ${what}` : `to the ${s} edge of ${what}`);
  const rest = boundsOf(without(board, withContents(board, list))); const t = wide === 'view' ? view : rest;
  if (!t) return answer(board, list, { ops: [] }, ['Moved', name, 'the only thing on the board'], more);
  if (side === 'middle' || want.rel === 'over' || (!side && want.rel === 'in')) { const group = asOne(board, list, want.as); const c = centre(t); return answer(board, list, put(board, group, { x: c.x - group.w / 2, y: c.y - group.h / 2 }), ['Moved', name, said('middle')], { ...more, against: 'middle' }); }
  const open = new Set(withContents(board, list)); const group = asOne(board, list); const solid = board.order.map((id) => board.items[id]).filter((i) => !open.has(i.id) && i.type !== 'arrow' && i.type !== 'ink' && isDrawn(i.type)).map((i) => boxOf(board, i));
  const inner = fromInside({ board, list, side, near, want, name }, t, want.gap ?? 0, null, landing(board, commonHolder(board, list)), said, more); if (wide === 'view') return inner;
  // Past everything else, where the side itself is taken: the board has no end.
  const at = nowAt(board, group, near); const spot = inner.ops.length && inner.moved.length ? past(board, group, solid, at, side || inner.against) : null;
  return spot ? answer(board, list, put(board, group, spot), ['Moved', name, said(side && side !== 'corner' ? side : inner.against)], { ...more, against: inner.against }) : inner;
}
/** Beyond all the others on one side, or at a corner of them. */
function past(board, group, boxes, now, side) {
  const all = union(boxes); const { w, h } = group;
  return { x: /left/.test(side) ? all.x - GAP - w : /right/.test(side) ? all.x + all.w + GAP : clamp(now.x, all.x, all.x + all.w - w), y: side === 'top' ? all.y - GAP - h : side === 'bottom' ? all.y + all.h + GAP : /top/.test(side) ? all.y : /bottom/.test(side) ? all.y + all.h - h : clamp(now.y, all.y, all.y + all.h - h) };
}

/** Laid over something, in front of it: in its middle, or at a side or corner of it. In a frame, that is in the frame. */
function over({ board, list, targets, side, want, name }, t, frame, more) {
  const group = asOne(board, list, want.as === 'spread' ? 'row' : want.as); const gap = want.gap ?? (targets.length ? INSET : 0); const mid = { x: t.x + (t.w - group.w) / 2, y: t.y + (t.h - group.h) / 2, side: 'middle' };
  const at = !side || side === 'middle' ? mid : side === 'corner' ? CORNERS.map((c) => cornerSpot(t, group, c, gap)).sort((a, b) => far(nowAt(board, group), a) - far(nowAt(board, group), b))[0] : side.includes('-') ? cornerSpot(t, group, side, gap) : edgeSpots(t, group, side, { gap, inner: true, align: want.align || 'middle' })[0];
  const into = frame || (targets.length ? commonHolder(board, targets) : undefined); const done = put(board, group, at, null, into === undefined ? null : () => into, { stay: frame ? [] : targets, under: targets });
  const front = frame ? [] : inFront(board, list, targets); const what = targets.length ? called(board, targets) : 'that point';
  return answer(board, list, { ops: [...done.ops, ...front], ids: done.ids }, ['Put', name, at.side === 'middle' ? (targets.length ? `over the middle of ${what}` : 'there') : `over the ${spelt(at.side)}${at.side.includes('-') ? ' corner' : ''} of ${what}`], { ...more, against: at.side });
}
/** Under something, moved to the top left as far as it takes to see that it is there. What is larger looks out on all sides. */
function behind({ board, list, targets, want, name }, t, more) {
  const group = asOne(board, list, want.as); const at = Object.fromEntries([['x', 'w'], ['y', 'h']].map(([k, size]) => [k, group[size] > t[size] + 2 * GAP ? t[k] + (t[size] - group[size]) / 2 : t[k] - GAP])); const into = commonHolder(board, targets);
  const { ops, ids } = put(board, group, at, null, () => into, { stay: targets, under: targets }); const all = board.order.filter((id) => withContents(board, list).includes(id)); const low = Math.min(...targets.map((id) => board.order.indexOf(id)));
  const down = all.filter((id) => board.order.indexOf(id) > low).map((id, i) => ({ op: 'order', id, to: low + i })); // right below the lowest of them, in the order they have
  return answer(board, list, { ops: [...ops, ...down], ids }, ['Put', name, `behind ${called(board, targets)}`], { ...more, against: 'middle' });
}
/** What is laid over something has to be seen. */
function inFront(board, list, targets) {
  const top = Math.max(-1, ...targets.map((id) => board.order.indexOf(id))); const all = board.order.filter((id) => withContents(board, list).includes(id));
  return all.some((id) => board.order.indexOf(id) < top) ? all.map((id) => ({ op: 'order', id, to: 'front' })) : [];
}

/** Only lined up: up or down until the tops are level, or sideways until the left edges are. The other thing stays, and so does the distance the other way. */
function level({ board, list, targets, side, want, name }, t, more) {
  const group = asOne(board, list, want.as); const b = boundsOf(board, list); const now = nowAt(board, group); const align = want.align || (side === 'middle' ? 'middle' : side === 'bottom' || side === 'right' ? 'end' : 'start');
  const line = (k, size, own) => (align === 'middle' ? t[k] + (t[size] - own) / 2 : align === 'end' ? t[k] + t[size] - own : t[k]);
  const at = { y: { x: now.x, y: line('y', 'h', group.h) }, x: { x: line('x', 'w', group.w), y: now.y } }; const hit = (p) => overlaps({ ...p, w: group.w, h: group.h }, t);
  const asked = side === 'top' || side === 'bottom' ? 'y' : side === 'left' || side === 'right' ? 'x' : null;
  // One below the other can only get level sideways, or it would cover the thing it is lined up with.
  const axis = asked || (hit(at.y) !== hit(at.x) ? (hit(at.y) ? 'x' : 'y') : Math.abs(at.y.y - b.y) <= Math.abs(at.x.x - b.x) ? 'y' : 'x'); const edge = align === 'middle' ? 'middle' : axis === 'y' ? (align === 'end' ? 'bottom' : 'top') : align === 'end' ? 'right' : 'left';
  const theirs = commonHolder(board, targets); if (hit(at[axis])) return outside({ board, list, targets, side: null, near: null, want: { ...want, rel: 'beside', side: null, align }, name }, t, 'beside', more);
  return { ...answer(board, list, put(board, group, at[axis], null, (id, box) => (theirs && overlaps(box, board.items[theirs]) ? theirs : landing(board, commonHolder(board, list))(id, box)), { stay: targets }), ['Lined up', name, `with ${side || align === 'middle' ? `the ${edge} of ` : ''}${called(board, targets)}`], { ...more, against: edge }) };
}

/** Further from something, or past everything, without anything having to make room for it. */
function goAway({ board, list, targets, near, want, name }, more) {
  const group = asOne(board, list, want.as); const now = nowAt(board, group); const skip = new Set(withContents(board, list)); const solid = board.order.map((id) => board.items[id]).filter((i) => !skip.has(i.id) && i.type !== 'arrow' && i.type !== 'ink' && isDrawn(i.type)).map((i) => boxOf(board, i));
  if (!solid.length) return answer(board, list, { ops: [] }, ['Moved', name, 'away from everything'], more);
  if (!targets.length) { const side = EDGES.map((s) => [far(now, past(board, group, solid, now, s)), s]).sort((a, b) => a[0] - b[0])[0][1]; return answer(board, list, put(board, group, past(board, group, solid, now, side)), ['Moved', name, 'out of the way'], { ...more, against: side }); }
  const t = boundsOf(board, targets); const side = sideIn(want.side) || facing(t, near ? { ...near, w: 1, h: 1 } : boundsOf(board, list)); const [dx, dy] = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] }[side] || [1, 0]; const step = want.gap ?? 480;
  for (let d = step; d < step + 40000; d += 40) { const at = { x: now.x + dx * d, y: now.y + dy * d, w: group.w, h: group.h }; if (!solid.some((b) => overlaps(at, b, GAP - 1))) return answer(board, list, put(board, group, at), ['Moved', name, `away from ${called(board, targets)}`], { ...more, against: side }); }
  return { problem: 'There is no room further away' };
}

/** The nearest empty space: in the view when there is some, or near a point or a thing. */
function toFree({ board, list, targets, near, want, view, name }, point, wide, more) {
  const group = asOne(board, list, want.as); const own = withContents(board, list); const now = nowAt(board, group); const from = point || near || (targets.length ? centre(boundsOf(board, targets)) : null); const go = (at) => answer(board, list, put(board, group, at), ['Moved', name, 'to an empty space'], more);
  if (from) return go(spaceNear(board, group.w, group.h, from, own));
  const skip = new Set(own); const solid = board.order.map((id) => board.items[id]).filter((i) => !skip.has(i.id) && i.type !== 'arrow' && isDrawn(i.type)).map((i) => boxOf(board, i));
  const clear = (at, gap) => !solid.some((b) => overlaps({ ...at, w: group.w, h: group.h }, b, gap)); const seen = wide === 'board' ? null : view;
  // A place in view that has room on all sides, else one that is just free, and else the nearest anywhere.
  const inView = (at) => !seen || within({ ...at, w: group.w, h: group.h }, seen); if (clear(now, 2 * GAP) && inView(now)) return answer(board, list, { ops: [] }, ['Moved', name, 'in an empty space'], more);
  if (seen) for (const gap of [2 * GAP, GAP - 1]) { let best = null; for (let y = Math.ceil(seen.y); y + group.h <= seen.y + seen.h; y += 20) for (let x = Math.ceil(seen.x); x + group.w <= seen.x + seen.w; x += 20) { const d = far({ x, y }, now); if ((!best || d < best.d) && clear({ x, y }, gap)) best = { x, y, d }; } if (best) return go(best); }
  const big = 2 * GAP; const at = spaceNear(board, group.w + big, group.h + big, seen ? { x: clamp(now.x + group.w / 2, seen.x, seen.x + seen.w), y: clamp(now.y + group.h / 2, seen.y, seen.y + seen.h) } : { x: now.x + group.w / 2, y: now.y + group.h / 2 }, own, true);
  return go({ x: at.x + GAP, y: at.y + GAP });
}

/** Spread around something: as many at each side as its length asks for, and each one goes to the side it is nearest to. */
function around({ board, list, targets, near, want, name }, more) {
  if (!targets.length) { const group = asOne(board, list, 'circle'); const c = near || centre(boundsOf(board, list)); return answer(board, list, put(board, group, spaceNear(board, group.w, group.h, c, withContents(board, list))), ['Put', name, 'in a circle'], more); }
  const t = boundsOf(board, targets); if (list.length === 1) return outside({ board, list, targets, side: null, near, want: { ...want, rel: 'beside' }, name }, t, 'closer', more);
  const gap = want.gap ?? GAP; const boxes = new Map(list.map((id) => [id, boxAt(board, id)])); const mean = (k) => list.reduce((sum, id) => sum + boxes.get(id)[k], 0) / list.length; const mid = centre(t);
  // How many at each side, going round with the clock from the top.
  const need = { top: mean('w') + gap, bottom: mean('w') + gap, left: mean('h') + gap, right: mean('h') + gap }; const long = { top: t.w + gap, bottom: t.w + gap, left: t.h + gap, right: t.h + gap }; const each = list.length < 4 ? 0 : 1; const count = { top: each, right: each, bottom: each, left: each };
  for (let i = 4 * each; i < list.length; i += 1) count[['top', 'bottom', 'right', 'left'].map((s) => [((count[s] + 0.5) * need[s]) / long[s], s]).sort((p, q) => p[0] - q[0])[0][1]] += 1;
  const slots = (many) => ['top', 'right', 'bottom', 'left'].flatMap((s) => Array.from({ length: many[s] || 0 }, (_, i) => { const turn = s === 'bottom' || s === 'left' ? many[s] - 1 - i : i; const off = (turn - (many[s] - 1) / 2) * need[s]; return { s, x: s === 'left' ? t.x - gap - mean('w') / 2 : s === 'right' ? t.x + t.w + gap + mean('w') / 2 : mid.x + off, y: s === 'top' ? t.y - gap - mean('h') / 2 : s === 'bottom' ? t.y + t.h + gap + mean('h') / 2 : mid.y + off }; }));
  const angle = (p) => (Math.atan2(p.y - mid.y, p.x - mid.x) + 2.5 * Math.PI) % (2 * Math.PI); const byAngle = [...list].sort((p, q) => angle(centre(boxes.get(p))) - angle(centre(boxes.get(q)))); let best = null;
  // The way round that moves them the least. Two stand across from each other.
  for (const ring of (list.length === 2 ? [{ left: 1, right: 1 }, { top: 1, bottom: 1 }] : [count]).map(slots)) for (let turn = 0; turn < list.length; turn += 1) { const cost = byAngle.reduce((sum, id, i) => sum + far(centre(boxes.get(id)), ring[(i + turn) % list.length]), 0); if (!best || cost < best.cost - 1e-6) best = { cost, turn, ring }; }
  const on = { top: [], right: [], bottom: [], left: [] }; best.ring.forEach((slot, i) => { const id = byAngle[(i - best.turn + list.length) % list.length]; if (slot.s === 'top' || slot.s === 'right') on[slot.s].push(id); else on[slot.s].unshift(id); });
  const run = (s, k) => on[s].reduce((sum, id) => sum + boxes.get(id)[k] + gap, -gap); const half = Math.max(t.w, run('top', 'w'), run('bottom', 'w')) / 2; const spot = new Map();
  for (const s of ['top', 'bottom']) { let x = mid.x - run(s, 'w') / 2; for (const id of on[s]) { const b = boxes.get(id); spot.set(id, [x, s === 'top' ? t.y - gap - b.h : t.y + t.h + gap]); x += b.w + gap; } }
  for (const s of ['left', 'right']) { let y = mid.y - run(s, 'h') / 2; for (const id of on[s]) { const b = boxes.get(id); spot.set(id, [s === 'left' ? mid.x - half - gap - b.w : mid.x + half + gap, y]); y += b.h + gap; } }
  const into = commonHolder(board, targets); return answer(board, list, put(board, { list, at: list.map((id) => spot.get(id)) }, { x: 0, y: 0 }, null, () => into, { stay: targets }), ['Put', name, `around ${called(board, targets)}`], more);
}

/** In the middle of the gap between two things. Too narrow, and the second one moves on. */
export function putBetween(board, ids, one, two) {
  const group = asOne(board, ids); const [a, b] = [boxAt(board, one), boxAt(board, two)]; const [p, q] = [centre(a), centre(b)];
  const across = Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w) >= Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h); const [k, size] = across ? ['x', 'w'] : ['y', 'h']; const [first, last] = a[k] <= b[k] ? [a, b] : [b, a];
  const mid = (first[k] + first[size] + last[k] - group[size]) / 2; const middle = across ? { x: mid, y: (p.y + q.y - group.h) / 2 } : { x: (p.x + q.x - group.w) / 2, y: mid };
  const own = new Set([...withContents(board, ids), one, two]); const wide = last[k] - first[k] - first[size] >= group[size] + GAP;
  const free = wide && !standing(board, commonHolder(board, [one, two]), own).some(([, s]) => overlaps({ ...middle, w: group.w, h: group.h }, s, GAP / 2));
  const home = commonHolder(board, [one, two]); const into = (id) => (ids.includes(id) ? home : holder(board, boxAt(board, id), board.items[id])); if (free) return put(board, group, middle, null, into);
  const at = { x: first.x, y: first.y, [k]: first[k] + first[size] + GAP }; const next = at[k] + group[size] + GAP; const way = across ? 'right' : 'down'; const on = last === a ? one : two;
  if (wide || last[k] >= next || withContents(board, group.list).includes(on)) return put(board, group, at, way, into);
  // The second one moves on, also when it stands a little to the side and would not be covered.
  const done = put(board, { list: [...group.list, on], at: [...group.at.map(([x, y]) => [x + at.x, y + at.y]), [last.x, last.y].map((v, i) => (i === (across ? 0 : 1) ? next : v))] }, { x: 0, y: 0 }, way, into); return { ops: done.ops, ids: [on, ...done.ids] };
}
/** Into a frame: in the first free spot there, and when there is none the frame grows. */
export function putInto(board, ids, id) {
  const frame = board.items[id]; const group = asOne(board, ids); const there = standing(board, id, new Set(withContents(board, ids))).map(([, b]) => b); const [x0, y0] = [frame.x + GAP, frame.y + GAP + 24];
  let at = null;
  for (let y = y0; !at && y + group.h <= frame.y + frame.h - GAP / 2; y += 20) for (let x = x0; !at && x + group.w <= frame.x + frame.w - GAP / 2; x += 20) if (!there.some((b) => overlaps({ x, y, w: group.w, h: group.h }, b, GAP / 2))) at = { x, y };
  const all = there.length && union(there); at ||= !all ? { x: x0, y: y0 } : all.w > all.h * 1.4 ? { x: all.x, y: all.y + all.h + GAP } : { x: all.x + all.w + GAP, y: all.y };
  return put(board, group, at, null, () => id);
}

/* ---- Sizes ---- */
const LEAST = { session: [300, 200], agent: [220, 120], note: [120, 72], text: [48, 24], shape: [48, 36], visual: [300, 220], image: [48, 48], video: [320, 223], app: [320, 240], frame: [160, 120] };
/** Kept to what the thing can be. A frame stays as large as what is in it, and a video keeps the shape of its picture. */
export function fitted(board, item, patch, most = LONGEST) {
  let [minW, minH] = LEAST[item.type]; const held = item.type === 'frame' ? withContents(board, [item.id]).filter((id) => id !== item.id) : [];
  if (held.length) { const need = framed(boundsOf(board, held)); minW = Math.max(minW, need.x + need.w - item.x); minH = Math.max(minH, need.y + need.h - item.y); }
  const out = { ...(patch.w && { w: Math.round(clamp(patch.w, minW, most)) }), ...(patch.h && { h: Math.round(clamp(patch.h, minH, most)) }) };
  return item.type === 'video' && (out.w || out.h) ? videoSize({ w: out.w || item.w, h: out.h || item.h }, item) : out;
}
export const sizable = (board, ids) => ids.map((id) => board.items[id]).filter((i) => i && LEAST[i.type]);
const shaped = (item) => item.type === 'image' || item.type === 'video';
/** One side of a thing gets this long. Pictures look wrong when only one side changes; for a video the other side is worked out in `fitted`. */
const longer = (item, k, long) => ({ [k]: long, ...(item.type === 'image' && { [k === 'w' ? 'h' : 'w']: (item[k === 'w' ? 'h' : 'w'] * long) / item[k] }) });

/**
 * Sizes that are named by something else on the board. want is one of
 *   { like, share, dim }   as large as `like` (an id or 'view'), or `share` of that (0.5 is half as big), in 'w', 'h' or both. `than` is the word for it when it was only "wider than"
 *   { reach, side }        stretched on one side until it touches `reach` (an id or 'view'): the side that faces it, or the one named
 *   { fill }               [a, b] fills the gap between two · a frame's id or 'view' fills that
 *   { fit }                a frame's id or 'view': no larger than what fits in there, and put in there
 * Gives the same kind of answer as `place`.
 */
export function resize(board, ids, want = {}, { viewport = null, name = null } = {}) {
  const other = [want.like, want.reach, want.fill, want.fit].flat().filter((x) => x && x !== 'view'); const targets = real(board, other); const list = sizable(board, real(board, ids).filter((id) => !targets.includes(id))).map((i) => i.id); const view = clearView(viewport); const call = name || called(board, list);
  if (!list.length) return { problem: 'There is nothing to resize' };
  if (targets.length !== other.length || (!targets.length && !view)) return { problem: 'There is nothing to take the size from' };
  const to = { board, list, targets, view, want, name: call };
  return want.fill ? fill(to, true) : want.fit ? fill(to, false) : want.reach ? reach(to) : like(to);
}
/** New sizes, and new places for the same things, in one go. `boxes` maps an id to its new box. */
function setBoxes(board, boxes, way, stay, into) {
  const sizes = [...boxes].filter(([id, b]) => b.w !== board.items[id].w || b.h !== board.items[id].h).map(([id, { w, h }]) => ({ op: 'update', id, patch: { w, h } })); const moves = new Map();
  for (const [id, b] of boxes) for (const part of withContents(board, [id])) moves.set(part, [b.x - board.items[id].x, b.y - board.items[id].y]);
  const { ops, ids } = roomFor(board, boxes, way, into, { stay }); return { ops: [...sizes, ...shiftOps(board, moves), ...ops], ids };
}
function like({ board, list, targets, view, want, name }) {
  const model = targets.length ? boxAt(board, targets[0]) : view; const share = want.share > 0 ? want.share : 1; const dim = /^h|tall|high/.test(want.dim || '') ? 'h' : /^w/.test(want.dim || '') ? 'w' : null;
  const sizes = new Map(list.map((id) => { const item = board.items[id]; const both = { w: model.w * share, h: model.h * share }; const patch = dim ? longer(item, dim, both[dim]) : item.type === 'image' ? shrunk(item, both, true) : both; return [id, fitted(board, item, patch)]; }));
  const same = [...sizes].every(([id, s]) => Object.keys(s).every((k) => s[k] === board.items[id][k])); const what = targets.length ? called(board, targets) : 'the screen'; const times = [[0.5, 'half'], [2, 'twice'], [3, 'three times'], [4, 'four times'], [1 / 3, 'a third'], [0.25, 'a quarter'], [2 / 3, 'two thirds']].find(([v]) => Math.abs(v - share) < 0.004)?.[1] ?? `${Math.round(share * 100)} percent`;
  const as = want.than ? `${want.than} than ${what}` : share === 1 ? `the same ${{ w: 'width', h: 'height' }[dim] || 'size'} as ${what}` : `${times} as ${{ w: 'wide', h: 'tall' }[dim] || 'big'} as ${what}`;
  return same ? { ops: [], side: null, against: null, moved: [], say: `${name} ${list.length > 1 ? 'are' : 'is'} already ${as}` } : answer(board, list, sizeTo(board, sizes), ['Made', name, as]);
}
function reach({ board, list, targets, view, want, name }) {
  const t = targets.length ? boxAt(board, targets[0]) : view; const boxes = new Map(); const what = targets.length ? called(board, targets) : 'the edge of the screen'; let taken = null; const frame = targets.length && board.items[targets[0]].type === 'frame' ? targets[0] : null;
  for (const id of list) {
    const item = board.items[id]; const b = boxAt(board, id); const inner = !targets.length || (frame && withContents(board, [frame]).includes(id));
    const side = [sideIn(want.side)].find((s) => EDGES.includes(s)) || (inner ? EDGES.map((s) => [{ left: b.x - t.x, right: t.x + t.w - b.x - b.w, top: b.y - t.y, bottom: t.y + t.h - b.y - b.h }[s], s]).map(([d, s]) => [d < 0 ? 1e7 : d, s]).sort((p, q) => p[0] - q[0])[0][1] : OTHER[facing(t, b)]); taken = inner ? side : OTHER[side];
    const gap = want.gap ?? 0; const [k, size] = upright(side) ? ['x', 'w'] : ['y', 'h']; const [k2, size2] = upright(side) ? ['y', 'h'] : ['x', 'w']; const now = { ...b };
    const edge = inner ? (side === 'left' || side === 'top' ? t[k] + gap : t[k] + t[size] - gap) : side === 'left' || side === 'top' ? t[k] + t[size] + gap : t[k] - gap; const long = side === 'left' || side === 'top' ? b[k] + b[size] - edge : edge - b[k];
    if (long < b[size] || long > 8000) return { problem: long > 8000 ? `${what} is too far away for ${name} to reach` : `${name} already goes past ${targets.length ? 'the edge of ' : ''}${what}` };
    const grown = fitted(board, item, longer(item, size, long), 8000); Object.assign(now, grown); if (side === 'left' || side === 'top') now[k] = b[k] + b[size] - now[size];
    // Past it, above or below, it would reach nothing: then it comes level first.
    if (inner) now[k2] = Math.round(now[size2] < t[size2] ? clamp(now[k2], t[k2], t[k2] + t[size2] - now[size2]) : now[k2]); else now[k2] = Math.round(clamp(now[k2], t[k2] + Math.min(HOLD, t[size2]) - now[size2], t[k2] + t[size2] - Math.min(HOLD, t[size2]))); boxes.set(id, now);
  }
  const theirs = targets.length && !list.some((id) => withContents(board, [id]).includes(targets[0])) ? commonHolder(board, targets) : null; // What it reaches for is in a frame: then it gets in there too.
  return answer(board, list, setBoxes(board, boxes, null, fixedOnes(board, targets, list), (id) => theirs || holder(board, boxAt(board, id), board.items[id])), ['Stretched', name, `to ${what}`], { against: taken });
}
/** The targets that keep their place. A frame that holds the things is no obstacle to them. */
const fixedOnes = (board, targets, list) => targets.filter((id) => !(board.items[id].type === 'frame' && list.some((x) => withContents(board, [id]).includes(x))));
function fill({ board, list, targets, view, want, name }, whole) {
  const target = (want.fill || want.fit); const two = targets.length === 2; const id = list[0]; const item = board.items[id]; const gap = want.gap ?? 0;
  if (two) {
    if (list.length > 1) { const sized = list.map((x) => board.items[x]); if (sized.length) return { problem: 'Only one thing can fill a gap' }; }
    const [a, b] = targets.map((x) => boxAt(board, x)); const apart = { x: Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w), y: Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h) }; const flat = apart.x >= apart.y; const [k, size, k2, size2] = flat ? ['x', 'w', 'y', 'h'] : ['y', 'h', 'x', 'w'];
    const [first, last] = a[k] + a[size] / 2 <= b[k] + b[size] / 2 ? [a, b] : [b, a]; const from = first[k] + first[size] + gap; const long = last[k] - gap - from;
    // As high as the part where both stand, or as high as the lower one when they do not stand side by side.
    const [lo, hi] = [Math.max(a[k2], b[k2]), Math.min(a[k2] + a[size2], b[k2] + b[size2])]; const [lo2, hi2] = hi - lo >= HOLD ? [lo, hi] : [Math.min(a[k2] + a[size2], b[k2] + b[size2]) - HOLD, Math.max(a[k2], b[k2]) + HOLD];
    const size0 = fitted(board, item, { [size]: Math.max(1, long), [size2]: hi2 - lo2 }, 8000); const box = { ...size0, [k]: Math.round(from), [k2]: Math.round(lo2) }; if (shaped(item)) box[k2] = Math.round((lo2 + hi2 - size0[size2]) / 2);
    const into = commonHolder(board, targets); const tight = size0[size] > long + 1; const stay = tight ? [first === a ? targets[0] : targets[1]] : targets;
    return answer(board, list, setBoxes(board, new Map([[id, box]]), tight ? (flat ? 'right' : 'down') : null, stay, () => into), [tight ? 'Put' : 'Filled the gap between', tight ? name : called(board, targets), tight ? `between ${called(board, targets)}` : `with ${name}`], { against: 'middle' });
  }
  const frame = targets[0]; if (frame && board.items[frame].type !== 'frame') return like({ board, list, targets, view, want: { share: 1 }, name });
  const box = frame ? roomIn(board.items[frame]) : view; const what = frame ? `frame ${board.items[frame].n}` : 'the screen';
  if (whole && list.length === 1) { const size = fitted(board, item, shaped(item) ? shrunk(item, box, true) : { w: box.w, h: box.h }); return answer(board, list, setBoxes(board, new Map([[id, { ...size, x: Math.round(box.x), y: Math.round(box.y) }]]), null, [], frame ? () => frame : null), ['Made', name, `fill ${what}`], { against: 'middle' }); }
  const sizes = new Map(list.map((x) => { const i = board.items[x]; return [x, i.w <= box.w && i.h <= box.h ? { w: i.w, h: i.h } : fitted(board, i, shaped(i) ? shrunk(i, box) : { w: Math.min(i.w, box.w), h: Math.min(i.h, box.h) })]; })); const next = structuredClone({ items: board.items, order: board.order }); const sized = [...sizes].filter(([x, s]) => s.w !== board.items[x].w || s.h !== board.items[x].h).map(([x, s]) => { Object.assign(next.items[x], s); return { op: 'update', id: x, patch: s }; });
  const there = frame && list.every((x) => within(boxAt(next, x), board.items[frame])); const done = there ? { ops: [], ids: [] } : frame ? putInto(next, list, frame) : put(next, asOne(next, list), { x: box.x, y: box.y });
  return answer(board, list, { ops: [...sized, ...done.ops], ids: done.ids }, ['Made', name, `fit ${frame ? 'in' : 'on'} ${what}`], { against: null });
}
/** The largest size of the same shape that fits. */
const shrunk = (item, box, grow = false) => { const by = Math.min(box.w / item.w, box.h / item.h, grow ? Infinity : 1); return { w: item.w * by, h: item.h * by }; };
