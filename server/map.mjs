// The board in words, for Claude: what stands where, as somebody looking at it would say it. Every sentence is worked out from the boxes; nothing here is a guess.
import { boxOf, isDrawn, isNumbered } from '../web/js/shared/ops.js';

const FAR = 400;          // further than this from everything else is alone
const TOUCHING = 4;       // closer than this is edge against edge
const MOST = { named: 4, pairs: 6, listed: 14 };
const KIND = { session: 'session card', agent: 'subagent card', visual: 'drawing', image: 'picture', app: 'app', ink: 'pen mark', shape: 'shape' };
const round = (n) => (n < 20 ? Math.round(n) : Math.round(n / 10) * 10);
const some = (n, name) => `${n} ${name}${n === 1 ? '' : /(?:x|s)$/.test(name) ? 'es' : 's'}`;
const list = (all) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} and ${all.at(-1)}`);
const plates = (items, most = MOST.listed) => (items.length > most ? `${items.length} things` : list(items.map((i) => i.n).sort((a, b) => a - b)));
const area = (b) => b.w * b.h;
const midX = (b) => b.x + b.w / 2; const midY = (b) => b.y + b.h / 2;
/** How much of one side two boxes share, and how far they are apart along it: below 0 they overlap. */
const apartX = (a, b) => Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w);
const apartY = (a, b) => Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h);
const covers = (a, b) => apartX(a, b) < -1 && apartY(a, b) < -1;
const holds = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
const distance = (a, b) => Math.hypot(Math.max(0, apartX(a, b)), Math.max(0, apartY(a, b)));

const SIDES = [
  ['right', 'left of', (a, b) => b.x - a.x - a.w, apartY], ['left', 'right of', (a, b) => a.x - b.x - b.w, apartY],
  ['bottom', 'above', (a, b) => b.y - a.y - a.h, apartX], ['top', 'below', (a, b) => a.y - b.y - b.h, apartX],
];

/** The smallest frame something sits in: its middle is what counts, as when a frame is moved. */
function frameOf(it, frames) {
  return frames.filter((f) => f.id !== it.id && midX(it.box) >= f.box.x && midX(it.box) <= f.box.x + f.box.w && midY(it.box) >= f.box.y && midY(it.box) <= f.box.y + f.box.h && (it.type !== 'frame' || area(it.box) < area(f.box))).sort((a, b) => area(a.box) - area(b.box))[0] || null;
}

/** Rows from the top down, each from left to right. What shares a row stands beside the rest of it, at least half its height. */
function rowsOf(items) {
  const rows = [];
  for (const it of [...items].sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) {
    const row = rows.find((r) => r.every((o) => -apartY(o.box, it.box) >= Math.min(o.box.h, it.box.h) / 2 && apartX(o.box, it.box) >= -1));
    if (row) row.push(it); else rows.push([it]);
  }
  const middle = (r) => r.reduce((sum, i) => sum + midY(i.box), 0) / r.length;
  return rows.map((r) => r.sort((a, b) => a.box.x - b.box.x)).sort((a, b) => middle(a) - middle(b));
}
function standing(items) {
  const rows = rowsOf(items); const says = (r) => r.map((i) => i.n).join(', ');
  if (items.length === 1) return String(items[0].n);
  if (rows.length === 1) return `${says(rows[0])}, side by side from left to right`;
  // Only what is true of every pair is said of all: one under the other, or rows of which each stands lower than the one before.
  if (rows.every((r) => r.length === 1) && rows.slice(1).every((r, i) => apartX(r[0].box, rows[i][0].box) < 0)) return `${rows.map(says).join(', ')}, one below the other`;
  const clean = rows.slice(1).every((r, i) => Math.min(...r.map((o) => midY(o.box))) > Math.max(...rows[i].map((o) => midY(o.box))));
  return `${clean ? 'rows from the top down' : 'roughly in rows, from the top down'}, each from left to right: ${rows.map(says).join(' / ')}`;
}

/** What is next to one thing on each side, and how far. */
function around(it, others) {
  const near = []; const free = [];
  for (const [side, says, gap, across] of SIDES) {
    const [next] = others.filter((o) => across(it.box, o.box) < -1 && gap(it.box, o.box) >= -1).sort((a, b) => gap(it.box, a.box) - gap(it.box, b.box));
    if (!next) { free.push(side); continue; }
    const far = gap(it.box, next.box); near.push(far <= TOUCHING ? `touching ${next.n} with its ${side} edge` : `${round(far)} ${says} ${next.n}`);
  }
  const over = others.filter((o) => covers(it.box, o.box)); const out = { right: 'right of', left: 'left of', bottom: 'below', top: 'above' };
  return [...over.map((o) => (holds(o.box, it.box) ? `${it.at > o.at ? 'on top of' : 'hidden behind'} ${o.n}` : `${it.at > o.at ? 'covering' : 'covered by'} a part of ${o.n}`)), ...near, ...(free.length === 4 ? (over.length ? [] : ['nothing beside, above or below it']) : free.length ? [`nothing ${free.map((s) => out[s]).join(', ').replace(/, (?=[^,]*$)/, ' or ')} it`] : [])].join(', ');
}
const across = (a, b) => [b.y + b.h <= a.y + 1 ? 'up' : b.y >= a.y + a.h - 1 ? 'down' : '', b.x + b.w <= a.x + 1 ? 'to the left' : b.x >= a.x + a.w - 1 ? 'to the right' : ''].filter(Boolean).join(' and ');
const times = (a, b) => { const r = a / b; return Math.abs(r - 1) < 0.003 ? 'as' : r > 0.95 && r < 1 / 0.95 ? 'about as' : r > 1 ? `${Number(r.toFixed(1))} times as` : null; };
/** Two that are talked about together: which way the one is from the other, and how their sizes compare. */
function between(a, b) {
  const way = across(a.box, b.box); const w = times(b.box.w, a.box.w); const h = times(b.box.h, a.box.h);
  const size = [[w, 'wide', times(a.box.w, b.box.w)], [h, 'high', times(a.box.h, b.box.h)]];
  const says = size[0][0] === 'as' && size[1][0] === 'as' ? `${a.n} and ${b.n} are the same size` : size.map(([one, word, other]) => (one ? `${b.n} is ${one} ${word} as ${a.n}` : `${a.n} is ${other} ${word} as ${b.n}`)).join(', ');
  return `${way ? `Seen from ${a.n}, ${b.n} is ${way}` : `${a.n} and ${b.n} lie over each other`}. ${says}.`;
}

/* ---- What they see ---- */
const THIRD = (v, from, size, names) => names[Math.min(2, Math.max(0, Math.floor(((v - from) / size) * 3)))];
function inView(it, view) {
  const part = { x: Math.max(it.box.x, view.x), y: Math.max(it.box.y, view.y) }; Object.assign(part, { w: Math.min(it.box.x + it.box.w, view.x + view.w) - part.x, h: Math.min(it.box.y + it.box.h, view.y + view.h) - part.y });
  if (part.w <= 1 || part.h <= 1) return null;
  const down = THIRD(midY(part), view.y, view.h, ['top', '', 'bottom']); const side = THIRD(midX(part), view.x, view.w, ['left', '', 'right']);
  return { whole: holds(view, it.box), at: [down, side].filter(Boolean).join(' ') || 'middle' };
}
function seen(items, view) {
  const whole = []; const cut = []; const away = new Map();
  for (const it of items) { const at = inView(it, view); if (at) (at.whole ? whole : cut).push(it); else { const way = across(view, it.box); away.set(way, [...(away.get(way) || []), it]); } }
  const out = [];
  if (whole.length === items.length) out.push('All of it is in view.');
  else {
    out.push([whole.length || cut.length ? 'In view:' : 'Nothing is in view.', whole.length ? `${plates(whole)}${cut.length ? '' : '.'}` : '', cut.length ? `${whole.length ? 'and in part' : 'in part'} ${plates(cut)}.` : ''].filter(Boolean).join(' '));
    if (away.size) out.push(`Out of view: ${[...away].map(([way, those]) => `${plates(those)} ${way}`).join('; ')}.`);
  }
  const shown = [...whole, ...cut].filter((i) => i.type !== 'frame'); const off = (i) => Math.hypot(midX(i.box) - midX(view), midY(i.box) - midY(view));
  if (shown.length > 1) out.push(`${shown.sort((a, b) => off(a) - off(b))[0].n} is nearest the middle of the view.`);
  return out;
}
/** The largest empty piece of the view, on a grid of 12 by 8. */
function room(items, view) {
  const [cols, rows] = [12, 8]; const [cw, ch] = [view.w / cols, view.h / rows]; const taken = items.filter((i) => i.type !== 'frame').map((i) => i.box);
  const free = Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (__, c) => !taken.some((b) => covers({ x: view.x + c * cw, y: view.y + r * ch, w: cw, h: ch }, b)))); let best = null;
  for (let r = 0; r < rows; r += 1) for (let c = 0; c < cols; c += 1) {
    let wide = cols - c;
    for (let d = 0; r + d < rows && wide; d += 1) { let n = 0; while (n < wide && free[r + d][c + n]) n += 1; wide = n; if (wide && (!best || wide * cw * (d + 1) * ch > area(best))) best = { x: view.x + c * cw, y: view.y + r * ch, w: wide * cw, h: (d + 1) * ch }; }
  }
  if (!best || best.w < 200 || best.h < 140) return 'There is no empty space in view that a note would fit in.';
  if (area(best) > area(view) * 0.98) return 'The whole view is empty.';
  const at = [THIRD(midY(best), view.y, view.h, ['top', '', 'bottom']), THIRD(midX(best), view.x, view.w, ['left', '', 'right'])].filter(Boolean).join(' ') || 'middle';
  return `The largest empty space in view is ${at}, about ${round(best.w)} by ${round(best.h)}.`;
}

/* ---- All of it ---- */
const WHO = { claude: 'you, Claude', board: 'the board', you: 'the person', cli: 'the person' };
const ago = (ms) => { const min = Math.max(0, Math.round(ms / 60000)); return min < 1 ? 'just now' : min < 120 ? `${min} min ago` : min < 2880 ? `${Math.round(min / 60)} hours ago` : `${Math.round(min / 1440)} days ago`; };

/**
 * whereAll(board, { viewport, about }) → short plain sentences on what stands where. `about` are the ids a request names: they come first and in most detail.
 * More, when known: `selection`, `last` = { ids, did } of the last thing done, `now`, and `brief` for a request that will draw and only needs the lie of the land.
 */
export function whereAll(board, { viewport = null, about = [], selection = [], last = null, now = Date.now(), brief = false } = {}) {
  const all = board.order.map((id, at) => ({ at, id, item: board.items[id] })).filter(({ item }) => isDrawn(item.type) && isNumbered(item.type)).map(({ at, id, item }) => ({ at, id, n: item.n, type: item.type, item, box: boxOf(board, item) }));
  if (!all.length) return ['The board is empty.'];
  const byId = new Map(all.map((i) => [i.id, i])); const frames = all.filter((i) => i.type === 'frame'); const things = all.filter((i) => i.type !== 'frame'); const home = new Map(all.map((i) => [i.id, frameOf(i, frames)]));
  const held = (f) => all.filter((i) => home.get(i.id) === f); const pick = (ids) => [...new Set(ids)].map((id) => byId.get(id)).filter(Boolean); const out = [];
  const view = viewport && viewport.w > 0 && viewport.h > 0 ? viewport : null;

  /* What was named, and how it stands to the rest. */
  const named = pick(about).slice(0, MOST.named);
  if (!brief) {
    for (const it of named) {
      const peers = all.filter((o) => o.id !== it.id && home.get(o.id) === home.get(it.id)); const f = home.get(it.id); const where = view && inView(it, view); const inside = it.type === 'frame' ? held(it) : [];
      const says = [f && `in frame ${f.n}`, peers.length ? around(it, peers) : !f && all.length === 1 ? 'the only thing on the board' : '', it.type === 'frame' && (inside.length ? `holds ${plates(inside)}` : 'empty'), view && (where ? `${where.whole ? 'in view' : 'partly in view'}, ${where.at}` : `out of view, ${across(view, it.box)}`)];
      out.push(`${it.n}: ${says.filter(Boolean).join('; ')}.`);
    }
    for (const it of named.slice(1, 3)) out.push(between(named[0], it));
    const chosen = pick(selection); if (chosen.length) out.push(`Selected: ${plates(chosen)}.`);
    const lately = pick(last?.ids || []); if (lately.length) out.push(`The last thing done was ${last.did ? `${last.did}, ` : ''}about ${plates(lately)}.`);
  }

  /* The whole of it. */
  const free = all.filter((i) => !home.get(i.id)); const arrows = board.order.filter((id) => board.items[id].type === 'arrow').length;
  if (!brief) {
    const kinds = new Map(); for (const i of all) { const name = i.type === 'shape' ? { rect: 'box', ellipse: 'circle', diamond: 'diamond' }[i.item.shape] || 'shape' : KIND[i.type] || i.type; kinds.set(name, (kinds.get(name) || 0) + 1); }
    out.push(`${some(all.length, 'thing')} with a number: ${list([...kinds].map(([name, n]) => some(n, name)))}${arrows ? `. Also ${some(arrows, 'arrow')}` : ''}.`);
  }
  if (all.length > 1 || !named.length) out.push(`${all.length === 1 ? `Only ${all[0].n} is on the board` : `How they stand: ${standing(free)}`}.`);
  for (const f of frames) { const inside = held(f); if (!named.includes(f) || inside.length > 1) out.push(`Frame ${f.n} ${inside.length ? `holds ${standing(inside)}` : 'is empty'}.`); }
  if (view) out.push(...seen(all, view), room(all, view));
  if (brief) return out;

  /* What lies on or against what, those that were named first. */
  const pairs = [];
  for (let i = 0; i < things.length; i += 1) for (let j = i + 1; j < things.length; j += 1) {
    const [a, b] = [things[i], things[j]]; const [x, y] = [apartX(a.box, b.box), apartY(a.box, b.box)];
    if (covers(a.box, b.box)) pairs.push([a, b, `${b.n} lies ${holds(a.box, b.box) ? 'on' : 'partly over'} ${a.n}`]); else if (Math.max(x, y) <= TOUCHING && Math.min(x, y) < -1) pairs.push([a, b, `${a.n} and ${b.n} touch`]);
  }
  const mine = pairs.filter(([a, b]) => !named.includes(a) && !named.includes(b)); if (mine.length) out.push(`${mine.slice(0, MOST.pairs).map((p) => p[2]).join('; ')}${mine.length > MOST.pairs ? `; and ${mine.length - MOST.pairs} more pairs` : ''}.`);
  if (things.length > 2) {
    const alone = things.map((i) => [i, Math.min(...things.filter((o) => o !== i).map((o) => distance(i.box, o.box)))]).filter(([, far]) => far > FAR).sort((a, b) => b[1] - a[1]);
    if (alone.length && alone.length < 3) out.push(`${alone.map(([i, far]) => `${i.n} stands alone, ${round(far)} from the nearest`).join('; ')}.`);
  }
  if (things.length > 1) {
    const bySize = [...things].sort((a, b) => area(b.box) - area(a.box)); const like = (i, b) => Math.abs(area(i.box) / Math.max(1, area(b.box)) - 1) < 0.02; const [most, least] = [things.filter((i) => like(i, bySize[0])), things.filter((i) => like(i, bySize.at(-1)))];
    const biggest = most.length === things.length ? 'All are the same size' : `Biggest: ${plates(most, MOST.pairs)}, smallest: ${plates(least, MOST.pairs)}`;
    const ends = [['left', (i) => i.box.x, Math.min], ['right', (i) => i.box.x + i.box.w, Math.max], ['top', (i) => i.box.y, Math.min], ['bottom', (i) => i.box.y + i.box.h, Math.max]].map(([side, of, best]) => { const edge = best(...things.map(of)); const those = things.filter((i) => Math.abs(of(i) - edge) < 2); return those.length > MOST.pairs ? null : `${side} ${plates(those)}`; }).filter(Boolean);
    out.push(`${biggest}${frames.length ? ' (frames not counted)' : ''}.${ends.length ? ` Furthest ${ends.join(', ')}.` : ''}`);
    const byAge = things.filter((i) => i.item.createdAt).sort((a, b) => b.item.createdAt - a.item.createdAt);
    if (byAge.length > 1 && byAge[0].item.createdAt > byAge[1].item.createdAt) out.push(`Newest: ${byAge[0].n}, added ${ago(now - byAge[0].item.createdAt)} by ${WHO[byAge[0].item.by] || 'the person'}, then ${byAge[1].n}. Oldest: ${byAge.at(-1).n}.`);
  }
  return out;
}
