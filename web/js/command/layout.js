// Where things go: beside one another, in rows and grids, and the whole board tidied. Pure, no DOM.
import { boundsOf, boxOf, DEFAULT_SIZE, findSpace, isDrawn } from '../shared/ops.js';
import { counted, listed, seen, stateOf } from './words.js';

export const GAP = 40;
const CELL_GAP = 60; // Between cards that do not belong together. Wider than NEAR, so tidying twice changes nothing.
const NEAR = 48; // A loose note this close to a card belongs to it.
const snap = (v) => Math.round(v / 20) * 20;

const overlaps = (a, b, gap = 0) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
const inside = (p, b) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
const union = (boxes) => {
  const x = Math.min(...boxes.map((b) => b.x)); const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
};
const without = (board, ids) => { const skip = new Set(ids); return { items: board.items, order: board.order.filter((id) => !skip.has(id)) }; };
const solid = (item) => item.type !== 'arrow' && item.type !== 'frame' && isDrawn(item.type);

/** The middle of what the person can see, or of the board when nothing says where they are looking. */
export function lookingAt({ board, viewport }) {
  if (viewport && Number.isFinite(viewport.x) && viewport.w > 0) return centre(viewport);
  const all = boundsOf(board);
  return all ? centre(all) : { x: 0, y: 0 };
}

/** A free place for a w x h box at a side of `target`: left, right, above, below, or the nearest free side for 'next'. */
export function beside(board, { w, h }, target, side, ignore = []) {
  const rest = without(board, ignore);
  const taken = rest.order.map((id) => board.items[id]).filter(solid).map((i) => boxOf(board, i));
  const at = {
    right: { x: target.x + target.w + GAP, y: target.y }, left: { x: target.x - GAP - w, y: target.y },
    below: { x: target.x, y: target.y + target.h + GAP }, above: { x: target.x, y: target.y - GAP - h },
  };
  const blocker = (p) => taken.find((b) => overlaps({ ...p, w, h }, b, GAP - 1));
  if (side === 'next') {
    const free = ['right', 'below', 'left', 'above'].map((s) => at[s]).find((p) => !blocker(p));
    return free || findSpace(rest, w, h, centre(target));
  }
  // Slides away from the target until nothing is in the way, so "left of 5" stays true.
  const p = { ...at[side] };
  for (let block = blocker(p); block; block = blocker(p)) {
    if (side === 'right') p.x = block.x + block.w + GAP;
    if (side === 'left') p.x = block.x - GAP - w;
    if (side === 'below') p.y = block.y + block.h + GAP;
    if (side === 'above') p.y = block.y - GAP - h;
  }
  return p;
}

export const spaceNear = (board, w, h, point, ignore = []) => findSpace(without(board, ignore), w, h, point);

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
export function moveOps(board, ids, dx, dy) {
  return shiftOps(board, new Map(withContents(board, ids).map((id) => [id, [Math.round(dx), Math.round(dy)]])));
}

/** Drops arrows, and anything that already sits in a frame being arranged. */
function movable(board, ids) {
  const framed = new Set(ids.filter((id) => board.items[id].type === 'frame').flatMap((id) => withContents(board, [id]).filter((x) => x !== id)));
  return ids.filter((id) => board.items[id].type !== 'arrow' && !framed.has(id));
}

/** Puts items in a row, a column or a grid, in the order given, clear of everything else. `lean` is where a smaller one sits in its place: 0 is top or left, 1 is bottom or right. */
export function arrange(board, ids, mode, columns = 0, lean = 0) {
  const list = movable(board, ids);
  const boxes = list.map((id) => boxOf(board, board.items[id]));
  const cols = mode === 'row' ? list.length : mode === 'column' ? 1 : Math.min(list.length, columns || Math.ceil(Math.sqrt(list.length)));
  const widths = []; const heights = [];
  boxes.forEach((b, i) => { const c = i % cols; const r = Math.floor(i / cols); widths[c] = Math.max(widths[c] || 0, b.w); heights[r] = Math.max(heights[r] || 0, b.h); });
  const xs = widths.map((_, c) => widths.slice(0, c).reduce((a, w) => a + w + GAP, 0));
  const ys = heights.map((_, r) => heights.slice(0, r).reduce((a, h) => a + h + GAP, 0));
  const w = xs[xs.length - 1] + widths[widths.length - 1]; const h = ys[ys.length - 1] + heights[heights.length - 1];
  const all = union(boxes); const own = withContents(board, list);
  const taken = without(board, own).order.map((id) => board.items[id]).filter(solid).map((i) => boxOf(board, i));
  let at = { x: snap(all.x), y: snap(all.y) };
  if (taken.some((b) => overlaps({ ...at, w, h }, b, GAP / 2))) at = spaceNear(board, w, h, centre(all), own);
  const moves = new Map();
  list.forEach((id, i) => {
    const c = i % cols; const r = Math.floor(i / cols);
    const by = [Math.round(at.x + xs[c] + (mode === 'column' ? (widths[c] - boxes[i].w) * lean : 0) - boxes[i].x), Math.round(at.y + ys[r] + (mode === 'row' ? (heights[r] - boxes[i].h) * lean : 0) - boxes[i].y)];
    for (const part of withContents(board, [id])) moves.set(part, by);
  });
  return { ops: shiftOps(board, moves), box: { ...at, w, h } };
}

/** How far to move items so they end up past everything else on one side, or at one of its corners. Null when nothing else is there. */
export function toEdge(board, ids, side, up) {
  const all = boundsOf(without(board, withContents(board, ids))); const b = boundsOf(board, ids); if (!all) return null;
  const y = up === 'top' ? Math.min(b.y, all.y - GAP - b.h) : up === 'bottom' ? Math.max(b.y, all.y + all.h + GAP) : b.y;
  const x = up ? (side === 'left' ? all.x : side === 'right' ? all.x + all.w - b.w : b.x) : side === 'left' ? Math.min(b.x, all.x - GAP - b.w) : Math.max(b.x, all.x + all.w + GAP);
  return [x - b.x, y - b.y];
}
/** The middle of the gap between two things, or null when the items do not fit in it. */
export function gapBetween(board, ids, one, two) {
  const [a, b] = [one, two].map((id) => boxOf(board, board.items[id])); const s = boundsOf(board, ids); const [p, q] = [centre(a), centre(b)];
  const across = Math.abs(p.x - q.x) >= Math.abs(p.y - q.y); const [k, size] = across ? ['x', 'w'] : ['y', 'h']; const [first, last] = a[k] <= b[k] ? [a, b] : [b, a];
  if (last[k] - first[k] - first[size] < s[size] + GAP) return { across, first: first === a ? one : two, last: first === a ? two : one };
  const mid = (first[k] + first[size] + last[k]) / 2 - s[size] / 2; const side = across ? (p.y + q.y) / 2 - s.h / 2 : (p.x + q.x) / 2 - s.w / 2;
  const at = across ? { x: mid, y: side } : { x: side, y: mid }; const own = withContents(board, ids);
  const blocked = without(board, own).order.map((id) => board.items[id]).filter(solid).some((i) => overlaps({ ...at, w: s.w, h: s.h }, boxOf(board, i)));
  return { across, first: first === a ? one : two, last: first === a ? two : one, ...(!blocked && { by: [at.x - s.x, at.y - s.y] }) };
}
/** Things that grow push what was beside or below them along, so nothing gets covered. `sizes` maps an id to its new { w, h }. */
export function roomFor(board, sizes) {
  const framed = new Set(board.order.filter((id) => board.items[id].type === 'frame').flatMap((id) => withContents(board, [id]).filter((x) => x !== id)));
  const old = new Map(board.order.filter((id) => !framed.has(id) && !['arrow', 'ink'].includes(board.items[id].type) && isDrawn(board.items[id].type)).map((id) => [id, boxOf(board, board.items[id])]));
  const now = new Map([...old].map(([id, b]) => [id, { ...b, ...sizes.get(id) }])); const line = [...sizes.keys()].filter((id) => now.has(id));
  for (let i = 0; i < line.length && i < 400; i += 1) {
    const was = old.get(line[i]); const box = now.get(line[i]);
    for (const [id, other] of now) {
      const from = old.get(id); if (id === line[i] || !overlaps(box, other) || overlaps(was, from)) continue;
      if (from.x >= was.x + was.w) other.x = box.x + box.w + Math.min(GAP, from.x - was.x - was.w); else if (from.y >= was.y + was.h) other.y = box.y + box.h + Math.min(GAP, from.y - was.y - was.h); else continue;
      line.push(id);
    }
  }
  const moves = new Map(); for (const [id, b] of now) { const by = [Math.round(b.x - old.get(id).x), Math.round(b.y - old.get(id).y)]; if (by[0] || by[1]) for (const part of withContents(board, [id])) moves.set(part, by); }
  return shiftOps(board, moves);
}

/** The box a frame needs around some items: room for its title at the top. */
export function frameBox(board, ids) {
  const b = boundsOf(board, ids);
  return { x: Math.round(b.x - GAP), y: Math.round(b.y - GAP - 24), w: Math.round(b.w + 2 * GAP), h: Math.round(b.h + 2 * GAP + 24) };
}
/** Other things that would be caught inside a frame drawn around these items. */
export function strangers(board, ids) {
  const mine = new Set(withContents(board, ids)); const box = frameBox(board, ids);
  return board.order.filter((id) => !mine.has(id) && solid(board.items[id]) && overlaps(boxOf(board, board.items[id]), box));
}

/* ---- Tidy up ---- */
const STATE_ORDER = ['waiting', 'working', 'idle', 'ended'];
const STATE_LABEL = { waiting: 'Waiting for you', working: 'Working', idle: 'Idle', ended: 'Ended' };
const COLUMN_HEIGHT = 1400; const SMALL = 480; const FRAME_TITLE = 56;
const WIDE = 1.9; // The shape of the part of the screen that nothing covers.

/** Rows of boxes, left to right, wrapped at a width. */
function shelve(boxes, maxW, gap) {
  const at = []; let x = 0; let y = 0; let rowH = 0; let w = 0;
  for (const b of boxes) {
    if (x > 0 && x + b.w > maxW) { x = 0; y += rowH + gap; rowH = 0; }
    at.push({ x, y }); x += b.w + gap; rowH = Math.max(rowH, b.h); w = Math.max(w, x - gap);
  }
  return { at, w, h: boxes.length ? y + rowH : 0 };
}

const lifted = (cell, by) => ({ w: cell.w, h: cell.h + by, parts: cell.parts.map(([b, dx, dy]) => [b, dx, dy + by]) });
/** Notes and other small things share one block, in rows. */
function together(cells) {
  const packed = shelve(cells, 760, CELL_GAP);
  return { w: packed.w, h: packed.h, parts: cells.flatMap((c, i) => c.parts.map(([b, dx, dy]) => [b, dx + packed.at[i].x, dy + packed.at[i].y])) };
}
/** Fills columns from the top, at the height that brings the whole board closest to the shape of a screen. */
function widest(units, before, tall) {
  const columns = (limit) => {
    const at = []; let x = 0; let y = 0; let colW = 0; let h = 0;
    for (const u of units) {
      if (y > 0 && y + u.h > limit) { x += colW + CELL_GAP; y = 0; colW = 0; }
      at.push({ x, y }); y += u.h + CELL_GAP; colW = Math.max(colW, u.w); h = Math.max(h, y - CELL_GAP);
    }
    return { at, w: x + colW, h };
  };
  const all = units.reduce((sum, u) => sum + u.h + CELL_GAP, 0); const least = Math.max(...units.map((u) => u.h));
  let best = null;
  for (let step = 0; step <= 24; step += 1) {
    const packed = columns(least + ((all - least) * step) / 24);
    const off = Math.abs(Math.log((before + packed.w) / Math.max(tall, packed.h) / WIDE));
    if (!best || off < best.off - 1e-9) best = { ...packed, off };
  }
  return best;
}

/**
 * Sessions in labelled columns by state (or project), each with its agents and notes under it; drawings to their right;
 * everything else below the drawings. Things that belong together keep their shape: a frame and its contents, a sketch, a diagram.
 * Returns { ops, say, count }.
 */
export function tidy(board, sessions, by = 'state') {
  const items = seen(board);
  const box = new Map(items.map((i) => [i.id, boxOf(board, i)]));
  const labels = items.filter((i) => i.type === 'text' && i.by === 'board');
  const isLabel = new Set(labels.map((i) => i.id));
  const rank = (i) => i.n || 1e6 + board.order.indexOf(i.id);

  /* Blocks: sets of ids that move as one. `home` maps each id to its block. */
  const home = new Map();
  const block = (ids, kind, lead) => { const b = { ids, kind, lead, box: union(ids.map((id) => box.get(id))), rank: rank(lead) }; ids.forEach((id) => home.set(id, b)); return b; };
  const blocks = [];
  const loose = (i) => i.type !== 'arrow' && !isLabel.has(i.id) && !home.has(i.id);
  for (const frame of items.filter((i) => i.type === 'frame').sort((a, b) => b.w * b.h - a.w * a.h)) {
    if (loose(frame)) blocks.push(block(withContents(board, [frame.id]).filter((id) => !home.has(id) && !isLabel.has(id)), 'frame', frame));
  }
  // Pen marks and words written on top of something stay on it.
  const pinned = new Map();
  for (const mark of items.filter((i) => loose(i) && (i.type === 'ink' || i.type === 'text'))) {
    const b = box.get(mark.id);
    const under = items.filter((i) => loose(i) && i.id !== mark.id && !['ink', 'text'].includes(i.type) && inside(centre(b), box.get(i.id))).sort((p, q) => q.w * q.h - p.w * p.h).pop();
    if (under) pinned.set(mark.id, under.id);
  }
  const marksOn = (id) => [...pinned].filter(([, on]) => on === id).map(([mark]) => mark);
  const free = (i) => loose(i) && !pinned.has(i.id);

  // Pen strokes that touch make one sketch.
  const strokes = items.filter((i) => free(i) && i.type === 'ink');
  while (strokes.length) {
    const sketch = [strokes.shift()];
    for (let k = 0; k < sketch.length; k += 1) {
      for (let j = strokes.length - 1; j >= 0; j -= 1) if (overlaps(box.get(sketch[k].id), box.get(strokes[j].id), GAP)) sketch.push(...strokes.splice(j, 1));
    }
    blocks.push(block(sketch.map((i) => i.id), 'other', sketch[0]));
  }

  const ties = items.filter((i) => i.type === 'arrow' && i.from.id && i.to.id).map((i) => [i.from.id, i.to.id]);
  const tiedTo = (id) => ties.filter((t) => t.includes(id)).map((t) => (t[0] === id ? t[1] : t[0]));
  // Shapes joined to one another are a diagram: it keeps the layout the person gave it, unless parts of it overlap.
  const soft = (id) => board.items[id] && free(board.items[id]) && ['shape', 'note', 'text'].includes(board.items[id].type);
  for (const shape of items.filter((i) => i.type === 'shape')) {
    if (!free(shape)) continue;
    const parts = [shape.id];
    for (let k = 0; k < parts.length; k += 1) for (const id of tiedTo(parts[k])) if (soft(id) && !parts.includes(id)) parts.push(id);
    const clash = parts.some((a, i) => parts.some((b, j) => j > i && overlaps(box.get(a), box.get(b))));
    if (parts.length > 1 && !clash) blocks.push(block(parts.flatMap((id) => [id, ...marksOn(id)]), 'other', shape));
  }

  for (const item of items) {
    if (!free(item)) continue;
    const kind = item.type === 'session' ? 'session' : item.type === 'visual' || item.type === 'image' ? 'visual' : item.type === 'agent' ? 'agent' : 'other';
    blocks.push(block([item.id, ...marksOn(item.id)], kind, item));
  }
  blocks.sort((a, b) => a.rank - b.rank);

  /* Cells: a card or a drawing with what belongs under it. */
  const owner = new Map();
  const cards = blocks.filter((b) => b.kind === 'session');
  const anchors = blocks.filter((b) => b.kind === 'session' || b.kind === 'visual' || b.kind === 'frame');
  for (const b of blocks.filter((x) => x.kind === 'agent')) {
    const card = cards.find((c) => c.lead.sessionId === b.lead.sessionId);
    if (card) owner.set(b, card);
  }
  // A diagram of several shapes is too wide to sit under a card, so it stays with the rest.
  const followers = blocks.filter((b) => b.kind === 'other' && b.lead.type !== 'ink' && b.ids.filter((id) => board.items[id].type === 'shape').length < 2);
  for (let changed = true; changed;) {
    changed = false;
    for (const b of followers) {
      if (owner.has(b)) continue;
      const near = b.ids.flatMap(tiedTo).map((id) => home.get(id)).filter((x) => x && x !== b);
      const to = near.find((x) => anchors.includes(x)) || near.map((x) => owner.get(x)).find(Boolean);
      if (to) { owner.set(b, to); changed = true; }
    }
  }
  const apart = (a, b) => Math.hypot(Math.max(0, b.x - a.x - a.w, a.x - b.x - b.w), Math.max(0, b.y - a.y - a.h, a.y - b.y - b.h));
  // Near a card, or near something that already belongs to it: a tidied stack reads the same the next time.
  const alone = followers.filter((b) => !owner.has(b) && !b.ids.some((id) => tiedTo(id).length) && ['note', 'text'].includes(b.lead.type));
  for (let changed = true; changed;) {
    changed = false;
    for (const b of alone) {
      if (owner.has(b)) continue;
      const near = blocks.map((x) => [apart(x.box, b.box), owner.get(x) || x]).filter(([d, x]) => d <= NEAR && x !== b && (x.kind === 'session' || x.kind === 'visual')).sort((p, q) => p[0] - q[0])[0];
      if (near) { owner.set(b, near[1]); changed = true; }
    }
  }
  // Notes tied only to one another, or to a lone shape, still stay together.
  for (const b of followers) {
    if (owner.has(b) || b.lead.type === 'shape' || [...owner.values()].includes(b)) continue;
    const to = b.ids.flatMap(tiedTo).map((id) => home.get(id)).find((x) => x && x !== b && !owner.has(x));
    if (to) owner.set(b, to);
  }
  const cell = (anchor) => {
    const under = blocks.filter((b) => owner.get(b) === anchor).sort((a, b) => Number(b.kind === 'agent') - Number(a.kind === 'agent') || a.rank - b.rank);
    if (!under.length) return { w: anchor.box.w, h: anchor.box.h, parts: [[anchor, 0, 0]] };
    const area = under.reduce((sum, b) => sum + (b.box.w + GAP) * (b.box.h + GAP), 0);
    const packed = shelve(under.map((b) => b.box), Math.max(anchor.box.w, ...under.map((b) => b.box.w), Math.sqrt(area * 1.6)), GAP);
    const top = anchor.box.h + GAP;
    return { w: Math.max(anchor.box.w, packed.w), h: top + packed.h, parts: [[anchor, 0, 0], ...under.map((b, i) => [b, packed.at[i].x, top + packed.at[i].y])] };
  };

  if (!blocks.length) return { ops: [], count: 0, say: 'There is nothing on the board to tidy' };
  const start = union([...blocks.map((b) => b.box), ...labels.map((i) => box.get(i.id))]);
  const x0 = snap(start.x); const y0 = snap(start.y);
  const moves = new Map(); const labelOps = []; const spare = [...labels].sort((a, b) => rank(a) - rank(b));
  const put = ({ parts }, x, y) => { for (const [b, dx, dy] of parts) for (const id of b.ids) moves.set(id, [Math.round(x + dx - b.box.x), Math.round(y + dy - b.box.y)]); };

  /* Session columns */
  const sessionOf = (b) => sessions.find((s) => s.id === b.lead.sessionId);
  const keyOf = (b) => (by === 'project' ? sessionOf(b)?.project || 'Other sessions' : stateOf(b.lead, sessions));
  const keys = by === 'project' ? [...new Set(cards.map(keyOf))].sort((a, b) => a.localeCompare(b)) : STATE_ORDER.filter((s) => cards.some((b) => keyOf(b) === s));
  let x = x0; const labelH = DEFAULT_SIZE.text.h + 16; let tall = 0;
  for (const key of keys) {
    const cells = cards.filter((b) => keyOf(b) === key).map(cell);
    const left = x; let y = y0 + labelH; let colW = 0;
    for (const c of cells) {
      if (y > y0 + labelH && y + c.h > y0 + labelH + COLUMN_HEIGHT) { x += colW + CELL_GAP; y = y0 + labelH; colW = 0; }
      put(c, x, y); y += c.h + CELL_GAP; colW = Math.max(colW, c.w); tall = Math.max(tall, y - CELL_GAP - y0 - labelH);
    }
    const text = by === 'project' ? key : STATE_LABEL[key];
    const want = { x: left, y: y0, w: Math.max(DEFAULT_SIZE.text.w, Math.min(360, x + colW - left)), h: DEFAULT_SIZE.text.h, text, size: 'l' };
    const old = spare.shift();
    if (!old) labelOps.push({ op: 'add', item: { type: 'text', by: 'board', ...want } });
    else if (Object.keys(want).some((k) => old[k] !== want[k])) labelOps.push({ op: 'update', id: old.id, patch: want });
    x += colW + CELL_GAP + 20;
  }
  if (spare.length) labelOps.push({ op: 'remove', ids: spare.map((i) => i.id) });

  /* Drawings, then frames, then the rest, in columns to the right of the sessions, so it all fits a wide screen */
  const right = keys.length ? x + GAP : x0; const top = keys.length ? y0 + labelH : y0;
  const cells = (...kinds) => blocks.filter((b) => kinds.includes(b.kind) && !owner.has(b)).map(cell);
  const rest = cells('other', 'agent'); const small = rest.filter((c) => c.w <= SMALL && c.h <= SMALL);
  const units = [...cells('visual'), ...cells('frame').map((c) => lifted(c, FRAME_TITLE)), ...rest.filter((c) => !small.includes(c)), ...(small.length ? [together(small)] : [])];
  if (units.length) {
    const packed = widest(units, right - x0, tall);
    // With no sessions the drawings set the top edge, and it must be the same the next time.
    const lift = keys.length ? 0 : Math.min(...units.flatMap((u, k) => u.parts.map(([, , dy]) => packed.at[k].y + dy)));
    units.forEach((u, k) => put(u, right + packed.at[k].x, top + packed.at[k].y - lift));
  }

  const ops = [...shiftOps(board, moves), ...labelOps];
  const n = { session: 0, drawing: 0, note: 0, item: 0 };
  for (const i of items) { if (i.type === 'arrow' || isLabel.has(i.id)) continue; n[i.type === 'session' ? 'session' : i.type === 'visual' ? 'drawing' : i.type === 'note' ? 'note' : 'item'] += 1; }
  const parts = [n.session && `${counted(n.session, 'session')} by ${by}`, n.drawing && counted(n.drawing, 'drawing'), n.note && counted(n.note, 'note'), n.item && (n.session || n.drawing || n.note ? counted(n.item, 'other item') : counted(n.item, 'item'))].filter(Boolean);
  return { ops, count: blocks.length, say: ops.length ? `Tidied up ${listed(parts)}` : 'The board is already tidy' };
}
