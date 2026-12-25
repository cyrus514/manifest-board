// Rows, grids and the whole board tidied, and the moves that name no other thing. What stands where, making room and every place beside, against or in something is in shared/place.js. Pure, no DOM.
import { boundsOf, boxOf, DEFAULT_SIZE } from '../shared/ops.js';
import { asOne, boxAt, centre, commonHolder, framed, GAP, inside, lay, lookingAt, movable, overlaps, put, roomFor, shiftOps, sizeTo, spaceNear, standing, union, withContents, within, without } from '../shared/place.js';
import { counted, listed, seen, stateOf } from './words.js';

export { GAP, lookingAt, roomFor, sizeTo, spaceNear, withContents };
const CELL_GAP = 60; // Between cards that do not belong together. Wider than NEAR, so tidying twice changes nothing.
const NEAR = 48; // A loose note this close to a card belongs to it.
const WAY = { right: 'right', left: 'left', below: 'down', above: 'up' };
const snap = (v) => Math.round(v / 20) * 20;

/* ---- Moving ---- */
/** A place for a box right beside some things: left, right, above, below, or for 'next' the first side that is free. What stands there has to give way along `way`, and `into` is the frame both are in then. */
export function beside(board, { w, h }, targets, side, ignore = []) {
  const target = boundsOf(board, targets); const own = new Set(withContents(board, [...ignore, ...targets]));
  const at = {
    right: { x: target.x + target.w + GAP, y: target.y }, left: { x: target.x - GAP - w, y: target.y },
    below: { x: target.x, y: target.y + target.h + GAP }, above: { x: target.x, y: target.y - GAP - h },
  };
  const into = commonHolder(board, targets); const taken = standing(board, into, own); const free = (s) => !taken.some(([, b]) => overlaps({ ...at[s], w, h }, b, GAP / 2));
  const sides = ['right', 'left', 'below', 'above'].filter(free); const inFrame = into && sides.find((s) => within({ ...at[s], w, h }, board.items[into]));
  const on = side === 'next' ? inFrame || sides[0] || 'right' : side;
  return { ...at[on], way: WAY[on], into };
}
/** Every way to move things gives { ops, ids }: the changes, and what gave way. */
export function putNear(board, ids, point) { const group = asOne(board, ids); const at = spaceNear(board, group.w, group.h, point, withContents(board, ids)); return { ...put(board, group, at), box: { ...at, w: group.w, h: group.h } }; }
/** With its middle on a point, whatever is there now. */
export function putAt(board, ids, point) { const group = asOne(board, ids); return put(board, group, { x: point.x - group.w / 2, y: point.y - group.h / 2 }); }
export function moveBy(board, ids, dx, dy) {
  const list = movable(board, ids); const boxes = list.map((id) => boxAt(board, id)); const way = Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'left' : 'right') : dy < 0 ? 'up' : 'down';
  return put(board, { list, at: boxes.map((b) => [b.x, b.y]) }, { x: dx, y: dy }, way);
}
/** Past everything else on one side, or at one of the corners. Null when nothing else is there. */
export function toEdge(board, ids, side, up) {
  const all = boundsOf(without(board, withContents(board, ids))); if (!all) return null; const group = asOne(board, ids); const b = boundsOf(board, group.list);
  const y = up === 'top' ? Math.min(b.y, all.y - GAP - group.h) : up === 'bottom' ? Math.max(b.y, all.y + all.h + GAP) : b.y;
  const x = up ? (side === 'left' ? all.x : side === 'right' ? all.x + all.w - group.w : b.x) : side === 'left' ? Math.min(b.x, all.x - GAP - group.w) : Math.max(b.x, all.x + all.w + GAP);
  return put(board, group, { x, y });
}
/** Two things trade places. Neighbours keep the gap between them, whatever their sizes. */
export function swapPlaces(board, one, two) {
  const [a, b] = [boxAt(board, one), boxAt(board, two)];
  const along = (k, size) => {
    const [lo, hi] = a[k] <= b[k] ? [a, b] : [b, a]; const gap = hi[k] - lo[k] - lo[size]; if (gap < 0 || gap > 3 * GAP) return [b[k], a[k]];
    const ends = [hi[k] + hi[size] - lo[size], lo[k]]; return lo === a ? ends : ends.reverse();
  };
  const [[ax, bx], [ay, by]] = [along('x', 'w'), along('y', 'h')];
  return put(board, { list: [one, two], at: [[ax, ay], [bx, by]] }, { x: 0, y: 0 });
}
/** More room between things in the layout they have. Null when some cover each other: then they have to be laid out anew. */
export function spread(board, ids) {
  const list = movable(board, ids).filter((id) => board.items[id].type !== 'ink'); const boxes = list.map((id) => boxAt(board, id)); if (list.length < 2 || boxes.some((a, i) => boxes.some((b, j) => j > i && overlaps(a, b)))) return null;
  const by = 1 + (2 * GAP) / (boxes.reduce((sum, b) => sum + (b.w + b.h) / 2, 0) / boxes.length); const all = union(boxes); const at = boxes.map((b) => { const c = centre(b); return [(c.x - all.x) * by - b.w / 2, (c.y - all.y) * by - b.h / 2]; });
  const [x, y] = [0, 1].map((k) => Math.min(...at.map((p) => p[k]))); return put(board, { list, at }, { x: all.x - x, y: all.y - y });
}

/* ---- Rows, columns and grids ---- */
/** Puts items in a row, a column or a grid, in the order given and clear of everything else, where as many as possible can stay. `pad` leaves room for a frame around them. */
export function arrange(board, ids, mode, { columns = 0, lean = 0, pad = false } = {}) {
  const list = movable(board, ids); const boxes = list.map((id) => boxAt(board, id)); const own = withContents(board, list); const scope = commonHolder(board, list); const all = union(boxes);
  const taken = standing(board, scope, new Set(own)).map(([, b]) => b); const group = { list, ...lay(boxes, mode, columns, lean) }; const pair = list.length === 2;
  const corner = { x: snap(all.x), y: snap(all.y) }; const stay = (g) => g.list.map((id, i) => { const b = boxAt(board, id); return [g, { x: b.x - g.at[i][0], y: b.y - g.at[i][1] }]; });
  // Side by side, either may be the left one when only that leaves the rest alone.
  const turned = pair && mode === 'row' && !lean ? stay({ list: [...list].reverse(), ...lay([...boxes].reverse(), mode) }) : [];
  const tries = [...(pair ? [] : [[group, corner]]), ...stay(group), [group, corner], ...turned];
  const clear = ([g, p]) => (pad ? [framed({ ...p, w: g.w, h: g.h })] : g.list.map((id, i) => ({ ...boxAt(board, id), x: p.x + g.at[i][0], y: p.y + g.at[i][1] }))).every((box) => !taken.some((b) => overlaps(box, b, pad ? 0 : GAP / 2)));
  const grow = pad ? framed({ x: 0, y: 0, w: group.w, h: group.h }) : { x: 0, y: 0, w: group.w, h: group.h };
  const [best, at] = tries.find(clear) || [group, scope ? corner : (() => { const p = spaceNear(board, grow.w, grow.h, centre(all), own, true); return { x: p.x - grow.x, y: p.y - grow.y }; })()];
  return { ...put(board, best, at, scope ? 'down' : null), box: { ...at, w: best.w, h: best.h } };
}

/** The box a frame needs around some items. */
export const frameBox = (board, ids) => framed(boundsOf(board, ids));
/** Other things that would be caught inside a frame drawn around these items. */
export function strangers(board, ids) {
  const box = frameBox(board, ids); return standing(board, commonHolder(board, ids), new Set(withContents(board, ids))).filter(([, b]) => overlaps(b, box)).map(([id]) => id);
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
