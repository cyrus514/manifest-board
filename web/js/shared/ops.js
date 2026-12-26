// The board's data model. Pure, no DOM and no Node APIs: the server and the page both run this file.

import { webAddress } from './sites.js';

export const TYPES = ['session', 'agent', 'note', 'text', 'shape', 'arrow', 'ink', 'visual', 'image', 'video', 'app', 'frame', 'scene'];

// A scene is a saved view with a name, as in Freeform. It has a box but nothing is drawn for it.
export const isDrawn = (type) => type !== 'scene';
// The four markers in a whiteboard tray, plus the two board colours.
export const COLORS = ['ink', 'cobalt', 'red', 'green', 'amber', 'paper'];
export const SHAPES = ['rect', 'ellipse', 'diamond'];

// Items a person can call by number. Arrows and ink have none, so the numbers stay short.
export const isNumbered = (type) => type !== 'arrow' && type !== 'ink' && type !== 'scene';

export const DEFAULT_SIZE = {
  session: { w: 360, h: 288 },
  agent: { w: 272, h: 148 },
  note: { w: 220, h: 160 },
  text: { w: 320, h: 48 },
  shape: { w: 200, h: 112 },
  visual: { w: 640, h: 440 },
  image: { w: 400, h: 300 },
  video: { w: 640, h: 403 },
  app: { w: 960, h: 680 },
  frame: { w: 800, h: 560 },
  scene: { w: 1200, h: 800 },
  arrow: { w: 0, h: 0 },
  ink: { w: 0, h: 0 },
};

/* A video keeps the shape of its picture, 16 to 9, under a head of 42 and inside an edge of 1. */
const VIDEO_TOP = 44; const highFor = (w) => Math.round(((w - 2) * 9) / 16) + VIDEO_TOP; const wideFor = (h) => Math.round(((h - VIDEO_TOP) * 16) / 9) + 2;
/** The size nearest to what was asked for. The side that changed most decides the other. */
export function videoSize({ w, h }, was = DEFAULT_SIZE.video) { if (Math.abs(h - highFor(w)) <= 2) return { w, h }; const wider = Math.abs(w / was.w - 1) >= Math.abs(h / was.h - 1); return wider || h <= VIDEO_TOP ? { w, h: highFor(w) } : { w: wideFor(h), h }; }

const LIMIT = { coord: 1e6, size: 8000, text: 8000, title: 200, points: 4000, ops: 5000, items: 2000, saved: 200_000 };

export function emptyBoard() {
  return { schema: 1, rev: 0, items: {}, order: [], dismissed: [] };
}

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return 'i_' + Array.from(bytes, (b) => (b % 36).toString(36)).join('');
}

export function lowestFreeNumber(board) {
  const used = new Set();
  for (const id of board.order) if (board.items[id].n) used.add(board.items[id].n);
  let n = 1;
  while (used.has(n)) n += 1;
  return n;
}

export function byNumber(board, n) {
  return board.order.map((id) => board.items[id]).find((item) => item.n === n) || null;
}

/** Everything with a number, in the order of the numbers. */
export const numbered = (board) => board.order.map((id) => board.items[id]).filter((i) => isNumbered(i.type)).sort((a, b) => (a.n || 1e6) - (b.n || 1e6));

/** The numbers have no gaps: with 1, 2, 4 and 5 left, 4 becomes 3 and 5 becomes 4. Gives { id: new number } for those that change. */
export function closedUp(board, without = []) {
  const gone = new Set(without);
  return Object.fromEntries(numbered(board).filter((i) => !gone.has(i.id)).map((item, i) => [item, i + 1]).filter(([item, n]) => item.n !== n).map(([item, n]) => [item.id, n]));
}
/** Which numbers changed, for people who call things by number: [[4, 3], [5, 4], [6, 5]] is "4 to 6 are now 3 to 5." Empty when none did. */
export function sayMoved(moved) {
  const runs = [];
  for (const [from, to] of [...moved].sort((a, b) => a[0] - b[0])) { const run = runs.at(-1); if (run && from === run.from + run.more + 1 && to === run.to + run.more + 1) run.more += 1; else runs.push({ from, to, more: 0 }); }
  if (runs.length > 3) return 'The other numbers changed too, so none is missing.';
  const span = (first, more) => (more > 1 ? `${first} to ${first + more}` : more ? `${first} and ${first + 1}` : String(first));
  const all = runs.map(({ from, to, more }) => `${span(from, more)} ${more ? 'are' : 'is'} now ${span(to, more)}`);
  return all.length ? `${all.length > 1 ? `${all.slice(0, -1).join(', ')}, and ${all.at(-1)}` : all[0]}.` : '';
}
/** Says which numbers a removal changes. */
export const sayClosedUp = (board, without) => sayMoved(Object.entries(closedUp(board, without)).map(([id, n]) => [board.items[id].n, n]));

const fail = (message) => { throw new Error(message); };
const num = (v, name, max) => (Number.isFinite(v) && Math.abs(v) <= max ? Math.round(v * 100) / 100 : fail(`${name} must be a number up to ${max}`));
const str = (v, name, max) => (typeof v === 'string' ? v.slice(0, max) : fail(`${name} must be text`));
const oneOf = (v, name, list) => (list.includes(v) ? v : fail(`${name} must be one of ${list.join(', ')}`));
// Names every object already has, such as "constructor", are refused as ids.
const idText = (v, name) => (typeof v === 'string' && /^[\w-]{1,80}$/.test(v) && !(v in Object.prototype) ? v : fail(`${name} is not a valid id`));
const itemAt = (board, id) => (typeof id === 'string' && Object.hasOwn(board.items, id) ? board.items[id] : null);

/** The words a person typed into a drawing to look something up. */
const words = (v) => Object.fromEntries(Object.entries(v).slice(0, 4).filter(([k]) => /^[a-z]\w{0,19}$/i.test(k) && !(k in Object.prototype)).map(([k, t]) => [k, str(t, k, 600)]));

function end(v, name) {
  if (v && typeof v === 'object' && typeof v.id === 'string') return { id: idText(v.id, name) };
  if (v && typeof v === 'object') return { x: num(v.x, `${name}.x`, LIMIT.coord), y: num(v.y, `${name}.y`, LIMIT.coord) };
  return fail(`${name} must be an item or a point`);
}

const VIDEO_ID = { youtube: /^[\w-]{11}$/, vimeo: /^\d{5,12}(?:\/[0-9a-f]{6,20})?$/, twitch: /^[a-z0-9_]{2,25}$/, 'twitch-video': /^\d{5,15}$/, file: null, page: null };

// One checker per field. A field that is not listed here never reaches the board.
const FIELD = {
  x: (v) => num(v, 'x', LIMIT.coord),
  y: (v) => num(v, 'y', LIMIT.coord),
  w: (v) => Math.max(0, num(v, 'w', LIMIT.size)),
  h: (v) => Math.max(0, num(v, 'h', LIMIT.size)),
  text: (v) => str(v, 'text', LIMIT.text),
  title: (v) => str(v, 'title', LIMIT.title),
  label: (v) => str(v, 'label', LIMIT.title),
  prompt: (v) => str(v, 'prompt', LIMIT.text),
  color: (v) => oneOf(v, 'color', COLORS),
  shape: (v) => oneOf(v, 'shape', SHAPES),
  style: (v) => oneOf(v, 'style', ['solid', 'dashed']),
  size: (v) => oneOf(v, 'size', ['s', 'm', 'l', 'xl']),
  sessionId: (v) => idText(v, 'sessionId'),
  agentId: (v) => idText(v, 'agentId'),
  visualId: (v) => idText(v, 'visualId'),
  assetId: (v) => (typeof v === 'string' && /^[\w-]{1,80}\.(png|jpg|gif|webp)$/.test(v) ? v : fail('assetId is not valid')),
  live: (v) => Boolean(v),
  from: (v) => end(v, 'from'),
  to: (v) => end(v, 'to'),
  by: (v) => oneOf(v, 'by', ['you', 'claude', 'cli', 'board']),
  createdAt: (v) => num(v, 'createdAt', 1e14),
  width: (v) => Math.min(24, Math.max(1, num(v, 'width', 24))),
  // What a drawing reads from other apps: a name for its script, where it comes from, and what to ask for.
  feeds: (v) => {
    if (!Array.isArray(v) || v.length > 6) fail('feeds must be a list of up to 6');
    return v.map((f) => ({ name: str(f?.name, 'feed name', 40), from: idText(f.from, 'feed source'), key: idText(f.key, 'feed key'), ask: str(f.ask ?? '', 'feed ask', 600), shape: f.shape ? str(f.shape, 'feed shape', 3000) : null, every: Math.min(1440, Math.max(0, num(f.every ?? 0, 'every', 1e6))), ...(f.of && { of: /^[\w,-]{1,400}$/.test(f.of) ? f.of : fail('feed of is not valid') }), ...(f.app && { app: str(f.app, 'feed app', 60) }), ...(f.open && { open: /^https:\/\/[^\s"'<>]{4,200}$/.test(f.open) ? f.open : fail('feed open must be a web address') }), ...(f.values && { values: words(f.values) }), ...(f.live === true && { live: true }) }));
  },
  // What a mini-app keeps: the rows of a table, a list, a score. Any plain data, nothing that runs.
  saved: (v) => {
    const text = JSON.stringify(v);
    if (text === undefined || typeof v !== 'object') fail('saved must be a list or an object');
    if (text.length > LIMIT.saved) fail(`saved is over the limit of ${LIMIT.saved / 1000} KB`);
    return JSON.parse(text);
  },
  // What a video card plays: an id at a site with a player of its own, or the address of a file. Never HTML, so nothing from outside can run by it.
  video: (v) => {
    if (!v || typeof v !== 'object') fail('video must be an object');
    const web = (u) => (typeof u === 'string' && u.length <= 2000 && /^https:\/\/[a-z0-9._-]+(?:[/?#][^\s"'<>\\]*)?$/i.test(u) ? u : fail('a video address must be a plain web address'));
    const source = (o) => { const from = oneOf(o.from, 'video from', Object.keys(VIDEO_ID)); const id = VIDEO_ID[from]; if (id && !(typeof o.id === 'string' && id.test(o.id))) fail('that is not a video id'); return { from, ...(id ? { id: o.id } : { url: web(o.url) }) }; };
    const about = (o) => ({ ...(o.by && { by: str(o.by, 'video by', 100) }), ...(o.length && { length: str(o.length, 'video length', 12) }), ...(o.live === true && { live: true }) });
    const state = oneOf(v.state, 'video state', ['looking', 'ready', 'missing', 'closed', 'offline']); const { ask } = v;
    return {
      state, ...(v.from ? source(v) : state === 'ready' ? fail('a video needs a source') : {}), ...about(v), ...(v.start && { start: Math.min(359_999, Math.max(0, num(v.start, 'video start', 1e7))) }), ...(v.picture && { picture: web(v.picture) }), ...(v.note && { note: str(v.note, 'video note', 300) }),
      ...(ask && typeof ask === 'object' && { ask: { ...(ask.url && { url: web(ask.url) }), ...(ask.find && { find: str(ask.find, 'video find', 200) }), ...(ask.newest && { newest: str(ask.newest, 'video newest', 100) }), ...(ask.exact === true && { exact: true }), ...(ask.play === true && { play: true }) } }),
      ...(Array.isArray(v.others) && v.others.length && { others: v.others.slice(0, 6).map((o) => ({ ...source(o), title: str(o.title, 'video title', LIMIT.title), ...about(o) })) }),
    };
  },
  // A website that runs in a card, only its address: https and out on the internet, never something on this Mac. Or, with `mac`, an app of this Mac by name,
  // whose own window lies over the card. With both it is a window of that browser with the address in it.
  app: (v) => { const url = v?.url === undefined && v?.mac ? null : webAddress(typeof v?.url === 'string' ? v.url : '') || fail('an app needs a plain https address'); return { ...(v.mac && { mac: /^[^/\\:\p{Cc}<>]{1,80}$/u.test(v.mac) && String(v.mac) === v.mac && v.mac[0] !== '.' ? v.mac : fail('that is not the name of an app') }), ...(url && { url }) }; },
  points: (v) => {
    if (!Array.isArray(v) || v.length < 1 || v.length > LIMIT.points) fail(`points must hold 1 to ${LIMIT.points} pairs`);
    return v.map((p) => [num(p[0], 'point', LIMIT.coord), num(p[1], 'point', LIMIT.coord)]);
  },
};

/* A question can have gaps, as in "the weather in {city}". The drawing fills them in while it is used. */
export const BLANKS = /\{([a-z]\w{0,19})\}/gi;
export const gapsIn = (ask) => [...new Set([...String(ask || '').matchAll(BLANKS)].map((m) => m[1]))].slice(0, 4);
/** A question whose gaps are all empty waits for the person to type something. */
export const isBlank = (feed) => { const gaps = gapsIn(feed.ask); return gaps.length > 0 && !gaps.some((g) => feed.values?.[g]); };
/** What the board can keep looking at by itself: a window of another app, or a public page. */
export const canBeLive = (feed) => ['screen', 'web'].includes(feed.from) && !isBlank(feed);
export const isLive = (item) => Boolean(item?.feeds?.some((f) => f.live));
/** A drawing that sends typed words to the web may hold nothing private, or its script could send that along. */
export const isOutside = (feed) => feed.from === 'web' || feed.from === 'twitch' || feed.from === 'youtube';
export const asksOut = (feeds) => (feeds || []).some((f) => isOutside(f) && gapsIn(f.ask).length > 0);

const REQUIRED = {
  session: ['sessionId'], agent: ['sessionId', 'agentId'], note: [], text: [], shape: ['shape'],
  arrow: ['from', 'to'], ink: ['points'], visual: ['visualId'], image: ['assetId'], video: ['video'], app: ['app'], frame: [], scene: ['title'],
};

function cleanFields(source, allowNull) {
  const out = {};
  for (const [key, value] of Object.entries(source)) {
    if (!Object.hasOwn(FIELD, key)) continue;
    if (value === undefined) continue;
    if (value === null) { if (allowNull) out[key] = null; continue; }
    out[key] = FIELD[key](value);
  }
  return out;
}

export function cleanItem(raw) {
  if (!raw || typeof raw !== 'object') fail('item must be an object');
  const type = oneOf(raw.type, 'type', TYPES);
  const item = { id: raw.id ? idText(raw.id, 'id') : newId(), type, x: 0, y: 0, ...DEFAULT_SIZE[type], ...cleanFields(raw, false) };
  if (isNumbered(type) && Number.isInteger(raw.n) && raw.n > 0 && raw.n < 1e5) item.n = raw.n;
  for (const key of REQUIRED[type]) if (item[key] === undefined) fail(`${type} needs ${key}`);
  if (type === 'video') Object.assign(item, videoSize(item));
  if (type === 'note' && !item.color) item.color = 'amber';
  if (!item.by) item.by = 'you';
  if (!item.createdAt) item.createdAt = Date.now();
  return item;
}

/**
 * Apply ops to a board in place. All or nothing: a bad op throws and the board is left as it was.
 * Ops: {op:'add', item, index?} · {op:'update', id, patch} · {op:'remove', ids} · {op:'order', id, to:'front'|'back'|index} · {op:'number', of:{id: number}}
 * Whatever is done, the numbers run from 1 without a gap afterwards, and those that changed come last in `applied`.
 * Returns { applied, inverse }. `applied` is what other clients replay; `inverse` undoes it.
 */
export function applyOps(board, ops) {
  if (!Array.isArray(ops) || ops.length === 0) fail('ops must be a non-empty list');
  if (ops.length > LIMIT.ops) fail(`at most ${LIMIT.ops} changes at once`);
  let applied = [];
  let inverse = [];
  const before = new Map(numbered(board).map((i) => [i.id, i.n]));
  try {
    for (const op of ops) applyOne(board, op, applied, inverse);
  } catch (error) {
    for (const op of inverse) applyOne(board, op, [], []);
    for (const [id, n] of before) { if (n) board.items[id].n = n; else delete board.items[id].n; }
    throw error;
  }
  // An arrow to something another page just removed is left out. What was made together with it stays.
  const loose = new Set(applied.filter((o) => o.op === 'add' && o.item.type === 'arrow' && [o.item.from, o.item.to].some((e) => e.id && !itemAt(board, e.id))).map((o) => o.item.id));
  if (loose.size) {
    applied = applied.filter((o) => !loose.has(o.id || o.item?.id)); inverse = inverse.filter((o) => !(o.op === 'remove' && loose.has(o.ids[0])) && !loose.has(o.id));
    for (const id of loose) delete board.items[id];
    board.order = board.order.filter((id) => !loose.has(id));
  }
  for (const [id, n] of Object.entries(closedUp(board))) board.items[id].n = n;
  // Numbers go last both ways: only when everything is back in its place can each one get its own number again.
  const told = new Map([...before, ...applied.filter((o) => o.op === 'add').map((o) => [o.item.id, o.item.n])]);
  const now = Object.fromEntries(numbered(board).filter((i) => i.n !== told.get(i.id)).map((i) => [i.id, i.n]));
  const was = Object.fromEntries([...before].filter(([id, n]) => n && board.items[id]?.n !== n));
  if (Object.keys(now).length) applied.push({ op: 'number', of: now });
  if (Object.keys(was).length) inverse.push({ op: 'number', of: was });
  if (applied.length) board.rev += 1;
  return { applied, inverse };
}

function applyOne(board, op, applied, inverse) {
  const undo = (entry) => inverse.unshift(entry);
  switch (op && op.op) {
    case 'add': {
      const item = cleanItem(op.item);
      if (itemAt(board, item.id)) fail(`item ${item.id} already exists`);
      if (board.order.length >= LIMIT.items) fail(`the board is full at ${LIMIT.items} items`);
      if (isNumbered(item.type) && (!item.n || byNumber(board, item.n))) item.n = lowestFreeNumber(board);
      const index = Number.isInteger(op.index) ? Math.min(Math.max(0, op.index), board.order.length) : (item.type === 'frame' ? 0 : board.order.length);
      board.items[item.id] = item;
      board.order.splice(index, 0, item.id);
      applied.push({ op: 'add', item: { ...item }, index });
      undo({ op: 'remove', ids: [item.id] });
      return;
    }
    case 'update': {
      const item = itemAt(board, op.id);
      if (!item) fail('that item is no longer on the board');
      const patch = cleanFields(op.patch || {}, true);
      if (item.type === 'video' && (patch.w || patch.h)) Object.assign(patch, videoSize({ w: patch.w || item.w, h: patch.h || item.h }, item));
      const before = {};
      for (const key of Object.keys(patch)) before[key] = item[key] === undefined ? null : item[key];
      if (!Object.keys(patch).length) return;
      for (const [key, value] of Object.entries(patch)) { if (value === null) delete item[key]; else item[key] = value; }
      applied.push({ op: 'update', id: op.id, patch });
      undo({ op: 'update', id: op.id, patch: before });
      return;
    }
    case 'remove': {
      if (!Array.isArray(op.ids)) fail('remove needs ids');
      const gone = new Set(op.ids.filter((id) => itemAt(board, id)));
      for (const id of board.order) {
        const item = board.items[id];
        if (item.type === 'arrow' && (gone.has(item.from.id) || gone.has(item.to.id))) gone.add(id);
      }
      if (!gone.size) return;
      const removed = board.order.map((id, index) => ({ id, index })).filter(({ id }) => gone.has(id));
      // Restored lowest index first, so every index is right at the moment it is used.
      for (const { id, index } of [...removed].reverse()) undo({ op: 'add', item: { ...board.items[id] }, index });
      for (const { id } of removed) delete board.items[id];
      board.order = board.order.filter((id) => !gone.has(id));
      applied.push({ op: 'remove', ids: [...gone] });
      return;
    }
    case 'number': {
      const of = new Map(Object.entries(op.of || {}).filter(([id, n]) => itemAt(board, id) && isNumbered(board.items[id].type) && Number.isInteger(n) && n > 0 && n < 1e5));
      const taken = new Set(of.values()); if (taken.size !== of.size) fail('two items cannot have one number');
      // What it does not name, such as an item that came meanwhile, keeps its place in line and takes the numbers left over.
      let n = 0; const next = () => { do n += 1; while (taken.has(n)); return n; };
      for (const item of numbered(board)) item.n = of.get(item.id) ?? next();
      return; // applyOps tells which ones changed
    }
    case 'order': {
      const at = board.order.indexOf(op.id);
      if (at < 0) fail('that item is no longer on the board');
      board.order.splice(at, 1);
      const to = op.to === 'front' ? board.order.length : op.to === 'back' ? 0 : Math.min(Math.max(0, Number(op.to) || 0), board.order.length);
      board.order.splice(to, 0, op.id);
      applied.push({ op: 'order', id: op.id, to });
      undo({ op: 'order', id: op.id, to: at });
      return;
    }
    default:
      fail(`unknown change "${op && op.op}"`);
  }
}

/** What a scene keeps of a view. A very wide view is larger than any item may be, so it is kept to what is on the board. */
export function sceneBox(board, view) {
  const all = view.w > LIMIT.size || view.h > LIMIT.size ? boundsOf(board) || view : view;
  return { x: Math.round(all.x), y: Math.round(all.y), w: Math.round(Math.min(LIMIT.size, all.w)), h: Math.round(Math.min(LIMIT.size, all.h)) };
}

/** Saved views in the order they were made. */
export const scenesOf = (board) => board.order.map((id) => board.items[id]).filter((item) => item.type === 'scene');

/** The box an item covers, for arrows and ink too. */
export function boxOf(board, item) {
  if (item.type === 'ink') {
    const xs = item.points.map((p) => p[0]); const ys = item.points.map((p) => p[1]);
    const x = Math.min(...xs); const y = Math.min(...ys);
    return { x: item.x + x, y: item.y + y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
  }
  if (item.type === 'arrow') {
    const point = (e) => { const t = e.id && board.items[e.id]; return t ? { x: t.x + t.w / 2, y: t.y + t.h / 2 } : { x: e.x || 0, y: e.y || 0 }; };
    const a = point(item.from); const b = point(item.to);
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  }
  return { x: item.x, y: item.y, w: item.w, h: item.h };
}

export function boundsOf(board, ids = board.order) {
  const boxes = ids.map((id) => board.items[id]).filter((item) => item && isDrawn(item.type)).map((item) => boxOf(board, item));
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x)); const y = Math.min(...boxes.map((b) => b.y));
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
}

const GAP = 40;
const hits = (a, b, gap) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

/** The nearest empty place for a w x h box, searched outward in rings from `near` (the box's wanted centre). */
export function findSpace(board, w, h, near = { x: 0, y: 0 }, extra = []) {
  const taken = board.order.map((id) => board.items[id]).filter((i) => i.type !== 'arrow' && i.type !== 'frame' && isDrawn(i.type)).map((i) => boxOf(board, i)).concat(extra);
  const start = { x: Math.round((near.x - w / 2) / 20) * 20, y: Math.round((near.y - h / 2) / 20) * 20 };
  const free = (x, y) => !taken.some((box) => hits({ x, y, w, h }, box, GAP - 1));
  if (free(start.x, start.y)) return start;
  const step = 80;
  for (let ring = 1; ring < 80; ring += 1) {
    let best = null;
    for (let i = -ring; i <= ring; i += 1) {
      for (const [dx, dy] of [[i, -ring], [i, ring], [-ring, i], [ring, i]]) {
        const x = start.x + dx * step; const y = start.y + dy * step;
        if (!free(x, y)) continue;
        const distance = Math.hypot(dx, dy * 1.4);
        if (!best || distance < best.distance) best = { x, y, distance };
      }
    }
    if (best) return { x: best.x, y: best.y };
  }
  const all = boundsOf(board) || { x: 0, y: 0, w: 0, h: 0 };
  return { x: all.x, y: all.y + all.h + GAP };
}
