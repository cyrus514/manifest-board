// Turns a request into things on the board: runs the person's own `claude`, reads its answer as it is written, and draws each part as it closes.
import { spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { applyOps, asksOut, boundsOf, boxOf, COLORS, DEFAULT_SIZE, findSpace, gapsIn, isDrawn, isOutside, newId, SHAPES } from '../web/js/shared/ops.js';
import { jsonIn, LOCAL } from './feeds.mjs';
import { boardAsSeen, buildMessage, goneWished, handles, spelled, SYSTEM, wishOf } from './prompt.mjs';
import { createVisuals, MAX_HTML, scriptProblem, VISUAL_HEAD } from './visuals.mjs';

const FAST = 'claude-haiku-5-5';
// Fast answers without thinking first: measured at 1 s to the first words and 3 s in all, against 14 s with it.
const NO_THINKING = { MAX_THINKING_TOKENS: '0', CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING: '1' };
export const MODELS = [{ id: 'claude-haiku-5-5', label: 'Fast' }, { id: 'claude-sonnet-5-5', label: 'Balanced' }, { id: 'claude-opus-5-5', label: 'Best' }];
const DEFAULT_MODEL = 'claude-sonnet-5-5';
const AT_ONCE = 3;
const TIMEOUT_MS = 5 * 60_000;
const KEEP_MS = 10 * 60_000;
const KEEP_JOBS = 30;
const SEND_EVERY_MS = 200;
const GAP = 40;
const MAX_TAGS = 200;

/* ---------------- Reading the answer: tags, as they stream ---------------- */

const TAGS = ['say', 'feed', 'drawing', 'visual', 'save', 'note', 'text', 'shape', 'arrow', 'frame', 'move', 'edit', 'remove', 'swarm'];
const NO_BODY = new Set(['drawing', 'move', 'remove', 'swarm']);
const OPEN = new RegExp(`<(${TAGS.join('|')})(?=[\\s/>])`, 'i');
const CLOSE = new RegExp(`</(?:${TAGS.join('|')})?\\s*>`, 'i');
const HTML_START = /<(?:!doctype|html|style|svg|div|section|main|article|table|script)\b/i;
const LONGEST_TAG = 10;

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
});
/** Words for a note or a shape: line breaks kept, stray inline markup taken off. */
const words = (body) => decode(body.replace(/<br\s*\/?>/gi, '\n').replace(/<\/?(?:b|i|u|em|strong|p|span|small)\b[^>]*>/gi, '')).split('\n').map((l) => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();

/** Attributes of one tag. Takes quoted, unquoted and bare ones; an unquoted title may run over several words. */
export function parseAttrs(source) {
  const attrs = {};
  const text = source.replace(/[“”]/g, '"').replace(/\/\s*$/, '')
    .replace(/\b(title|text|label)\s*=\s*([^\s"'=<>]+(?:[ \t]+[^\s"'=<>]+(?=\s|$)(?!\s*=))+)/gi, '$1="$2"');
  const each = /([a-z][\w:-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>]+)))?/gi;
  for (const [, name, double, single, bare] of text.matchAll(each)) {
    const key = name.toLowerCase();
    if (attrs[key] === undefined) attrs[key] = decode(double ?? single ?? bare ?? 'true');
  }
  return attrs;
}

/** A drawing sometimes holds its own <feed> tags. They are ours, not HTML: this takes them out. A script is left as it is. */
export function feedsWithin(html) {
  const feeds = []; const ATTRS = `(?=[\\s/>])((?:[^>"']|"[^"]*"|'[^']*')*?)`;
  const take = (all, attrs, body) => { feeds.push({ attrs: parseAttrs(attrs), body: typeof body === 'string' ? body : '' }); return ''; };
  const closed = new RegExp(`<feed${ATTRS}/>`, 'gi'); const open = new RegExp(`<feed${ATTRS}>([^]*?)</feed\\s*>`, 'gi');
  const rest = html.split(/(<script[\s>][^]*?<\/script\s*>)/i).map((part, i) => (i % 2 ? part : part.replace(closed, (all, attrs) => take(all, attrs)).replace(open, take))).join('');
  return { html: rest, feeds };
}

/** Index of the ">" that ends the tag starting at `from`, or -1 when it has not arrived. A ">" inside quotes does not count. */
function endOfTag(text, from) {
  let quote = null; let afterEquals = false;
  for (let i = from + 1; i < text.length; i += 1) {
    const c = text[i];
    if (quote) { if (c === quote) quote = null; continue; }
    if (c === '>') return i;
    if ((c === '"' || c === "'") && afterEquals) quote = c;
    if (c === '=') afterEquals = true; else if (!/\s/.test(c)) afterEquals = false;
  }
  // A quote that never closes would swallow the rest of the answer, so after a while take the first ">".
  return text.length - from > 1200 ? text.indexOf('>', from) : -1;
}

/**
 * A forgiving streaming parser. push(text) as it arrives, end() once.
 * Emits {type:'open', name, attrs} when a visual starts, and {type:'tag', name, attrs, body, complete} when any tag closes.
 */
export function createTagParser(emit) {
  let buffer = '';
  let tag = null;     // the open tag: { name, attrs, at (where to look next), script }
  let prose = '';
  let raw = false;    // the whole answer is bare HTML, with no tags of ours round it
  let count = 0;

  const close = (body, complete = true) => { const { name, attrs } = tag; tag = null; count += 1; emit({ type: 'tag', name, attrs, body, complete }); };

  /** Where the open visual ends: a </visual> inside a script is part of the script. */
  function endOfVisual() {
    for (;;) {
      if (tag.script) {
        const end = buffer.slice(tag.at).search(/<\/script/i);
        if (end < 0) { tag.at = Math.max(tag.at, buffer.length - 8); return null; }
        tag.script = false; tag.at += end + 8;
      }
      const found = /<script(?=[\s>])|<\/visual\s*>|<visual(?=\s)|<say>/i.exec(buffer.slice(tag.at));
      if (!found) { tag.at = Math.max(tag.at, buffer.length - LONGEST_TAG); return null; }
      const at = tag.at + found.index;
      if (/^<script/i.test(found[0])) { tag.script = true; tag.at = at + 7; continue; }
      return { at, next: /^<\/visual/i.test(found[0]) ? at + found[0].length : at };
    }
  }

  function step(last) {
    if (raw) return false;
    if (!tag) {
      const found = OPEN.exec(buffer);
      if (!found) {
        const hold = buffer.lastIndexOf('<');
        const cut = !last && hold >= 0 && buffer.length - hold <= LONGEST_TAG ? hold : buffer.length;
        prose += buffer.slice(0, cut); buffer = buffer.slice(cut);
        return false;
      }
      const name = found[1].toLowerCase();
      if (name !== 'say' && name !== 'visual' && HTML_START.test(prose + buffer.slice(0, found.index))) { raw = true; return false; }
      const end = endOfTag(buffer, found.index);
      if (end < 0) { prose += buffer.slice(0, found.index); buffer = buffer.slice(found.index); return false; }
      prose += buffer.slice(0, found.index);
      const inside = buffer.slice(found.index + found[0].length, end);
      buffer = buffer.slice(end + 1);
      tag = { name, attrs: parseAttrs(inside), at: 0, script: false };
      if (name === 'visual') emit({ type: 'open', name, attrs: tag.attrs });
      if (NO_BODY.has(name) || (/\/\s*$/.test(inside) && name !== 'visual')) close('');
      return true;
    }
    if (tag.name === 'visual') {
      const end = endOfVisual();
      if (!end) return false;
      const body = buffer.slice(0, end.at); buffer = buffer.slice(end.next); close(body);
      return true;
    }
    // Any closing tag of ours ends it, and so does the next opening one: a forgotten or wrong end tag costs nothing.
    const ends = CLOSE.exec(buffer); const next = OPEN.exec(buffer);
    if (!ends && !next) return false;
    const at = ends && (!next || ends.index < next.index) ? ends : next;
    const body = buffer.slice(0, at.index); buffer = buffer.slice(at === ends ? at.index + at[0].length : at.index); close(body);
    return true;
  }

  return {
    push(text) { buffer += text; while (step(false)); },
    end() {
      for (;;) {
        while (step(true));
        if (!tag) break;
        if (tag.name === 'visual') {
          // A script that never closed hid the end from us: use the first </visual> with nothing but our own tags after it.
          const ends = [...buffer.matchAll(/<\/visual\s*>/gi)];
          const real = ends.find((m) => { const after = buffer.slice(m.index + m[0].length).trim(); return !after || /^```\s*$/.test(after) || OPEN.exec(after)?.index === 0; }) || ends.at(-1);
          if (real) { const body = buffer.slice(0, real.index); buffer = buffer.slice(real.index + real[0].length); close(body); continue; }
        }
        const body = buffer.replace(/<\/?\w{0,8}$/, ''); buffer = ''; close(body, false);
        break;
      }
      if (raw || (!count && HTML_START.test(prose + buffer))) {
        const all = prose + buffer; buffer = '';
        tag = { name: 'visual', attrs: {} }; close(all.slice(all.search(HTML_START)).replace(/<\/visual\s*>\s*$/i, ''));
      }
    },
    /** What was written outside the tags. */
    get prose() { return prose.replace(/```\w*/g, '').trim(); },
  };
}

/* ---------------- From tags to changes on the board ---------------- */

const COLOR_WORDS = { blue: 'cobalt', navy: 'cobalt', yellow: 'amber', orange: 'amber', gold: 'amber', black: 'ink', grey: 'ink', gray: 'ink', white: 'paper', pink: 'red', teal: 'green' };
const SHAPE_WORDS = { box: 'rect', rectangle: 'rect', square: 'rect', circle: 'ellipse', oval: 'ellipse', rhombus: 'diamond', decision: 'diamond' };
const pick = (value, list, other = {}) => { const v = String(value ?? '').toLowerCase().trim(); return list.includes(v) ? v : other[v]; };
const numberOr = (value, fallback) => { const n = parseFloat(value); return Number.isFinite(n) ? n : fallback; };
const within = (n, low, high) => Math.min(high, Math.max(low, n));
const yes = (value) => /^(?:true|1|yes|live)\b/i.test(String(value ?? ''));
const REMOVE_WORDS = /\b(?:remove|delete|clear|erase|wipe|trash|discard|bin|scrap|drop|rid of|take (?:\w+ ){0,3}(?:off|away|out|down)|clean|tidy|throw|cut|undo|empty|hide|lose|ditch|dump|toss|chuck|reset|wip(?:e|ing)|disconnect|unlink|detach|everything else|the rest|start over|replace|swap|merge|combine|supprim\w*|efface\w*|borra\w*|elimin\w*|l[öo]sch\w*|entfern\w*)\b/i;
export const mayRemove = (prompt) => REMOVE_WORDS.test(spelled(prompt)) || goneWished(prompt);
/** What to call a thing in a sentence: its title or first words, never its number, which may change in the same request. */
function called(item) {
  const text = item.type === 'session' ? '' : String(item.title || item.text || '').replace(/\s+/g, ' ').trim();
  return text ? `"${text.length > 40 ? `${text.slice(0, 39).trim()}…` : text}"` : { session: 'a session card', agent: 'a subagent card', arrow: 'an arrow', ink: 'a pen mark', visual: 'a drawing', image: 'a picture' }[item.type] || `a ${item.type}`;
}
// What Claude's own line may claim although it did not happen.
const CLAIMS = { new: /(?:^|\b(?:and|then|while) |[,;] )(?:add(?:ing|ed)|draw(?:ing)?|drew|chart(?:ing|ed)|show(?:ing|ed)|making|made|creat(?:ing|ed)|build(?:ing)?|built|put(?:ting)?|plac(?:ing|ed))\b/i, gone: /(?:^|\b(?:and|then|while) |[,;] )(?:(?:remov|clear|delet|eras|wip)(?:ing|ed)|taking|took|hiding|hid)\b/i };
// "3 usage drawings" and "2 of them" are amounts; "kept 3" may be a number on the board.
const AMOUNT = "(?: of (?:them|those|these|the)\\b|(?: (?!(?:and|or|to|from|in|on|at|by|with|next|beside|under|over|above|below|is|was|are|now|as|the|an?|it|which|that|also)\\b)[a-z-]+){0,2} (?!(?:this|its|was|has|is|as|stays|shows|holds|needs|sits|keeps|goes)\\b)[a-z-]+s\\b)";
const list = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
const overlap = (a, b, gap = 0) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
const copyOf = (board) => ({ ...board, order: [...board.order], items: Object.fromEntries(Object.entries(board.items).map(([id, item]) => [id, { ...item }])) });

// How the board sets handwriting (web/board.css): letter size, line height, and how much of a shape's box its words may use.
const HAND = { note: [19.2, 1.32], shape: [19.2, 1.32], s: [19.2, 1.32], m: [27.6, 1.3], l: [43.2, 1.2], xl: [69.7, 1.12] };
const ROOM = { rect: { across: 1, down: 1 }, ellipse: { across: 0.72, down: 0.72 }, diamond: { across: 0.5, down: 0.5 } };
/** The height some words need at this width. The board grows a box to fit too; knowing it here keeps neighbours from touching. */
export function heightFor(item, w) {
  const [size, leading] = HAND[item.type === 'text' ? item.size || 'm' : item.type];
  const room = ROOM[item.shape] || ROOM.rect;
  const width = item.type === 'note' ? w - 36 : item.type === 'shape' ? (w - (item.shape === 'rect' ? 16 : 0)) * room.across : w;
  const letters = Math.max(4, Math.floor(width / (size * 0.54)));
  let lines = 0;
  for (const paragraph of String(item.text || '').split('\n')) {
    let used = 0; lines += 1;
    for (const word of paragraph.split(/\s+/)) { const long = word.length; if (used && used + 1 + long > letters) { lines += 1; used = 0; } used += (used ? 1 : 0) + long; while (used > letters) { lines += 1; used -= letters; } }
  }
  const tall = lines * size * leading;
  return Math.ceil(item.type === 'note' ? tall + 36 : item.type === 'shape' ? tall / room.down + 16 : tall);
}

/**
 * Applies one answer. Each part shows at once; the whole answer is one undo step.
 * That needs store.record(label, forward, inverse). Without it the changes are kept back and made together at the end.
 */
export function createDrawing({ store, visuals, prompt, label, targets = [], viewport = null, reserved = () => [], onPlace = () => {}, feeds = null, seen = store.board }) {
  const live = typeof store.record === 'function';
  const shadow = live ? null : copyOf(store.board);
  const board = () => shadow || store.board;
  const forward = []; const inverse = [];
  const names = new Map();        // the answer's own ids -> item ids
  const group = [];               // new native items placed in the drawing's own coordinates
  const touched = []; const missing = new Set(); const refused = new Set(); const lost = new Set();
  const problems = new Set();     // sentences, or functions that give one: a number in it is read at the end, when it has settled
  const waiting = [];             // arrows whose ends have not been drawn yet
  let origin = null; let beside = null; let slot = null;
  const asked = [];               // what this answer wants from other apps
  const allowed = mayRemove(prompt);
  const wish = wishOf(prompt); const only = wish === 'change'; // nothing new then, whatever the answer holds
  const unasked = []; const held = [];      // new things that were left out, and the feeds that came with them
  let replacing = false;
  const did = { Removed: new Map(), Moved: new Map(), Changed: new Map(), Connected: new Map(), Drew: new Map() };
  // Numbers are read once, before anything changes, because that is what the answer was written against.
  const numbers = handles(seen).byHandle; const start = copyOf(seen).items;

  function commit(ops) {
    if (!ops.length) return [];
    // Worked out on a copy first: it gives the way back, and a bad change never reaches the board.
    const trial = applyOps(live ? copyOf(store.board) : shadow, ops);
    if (live) forward.push(...store.commit(ops, { label, origin: 'claude', undoable: false }).applied); else forward.push(...trial.applied);
    inverse.unshift(...trial.inverse);
    return trial.applied;
  }
  const touch = (id, how) => { if (!touched.includes(id)) touched.push(id); if (how) did[how].set(id, board().items[id]); };
  /** A sentence about one item. Its number is read at the end, and without the item there is nothing to say. */
  const about = (id, say) => () => { const n = board().items[id]?.n; return n ? say(n) : null; };
  function add(item) {
    const full = { ...item, id: newId(), by: 'claude' };
    commit([{ op: 'add', item: full }]); touch(full.id, item.type === 'arrow' ? 'Connected' : 'Drew');
    return full.id;
  }

  /** A plate number, "#7", or a handle such as arrow-2. */
  function onBoard(ref) {
    const key = String(ref ?? '').trim().replace(/^#/, '').toLowerCase();
    if (!key) return null;
    const id = numbers.get(key);
    if (id && board().items[id]) return board().items[id];
    // Gone since: with an arrow's end, or by this answer, that needs no word. Somebody else's removal does.
    if (!id) missing.add(key); else if (!did.Removed.has(id)) lost.add(id);
    return null;
  }
  /** Claude sometimes guesses the number its new drawing will get. Nothing was skipped then, unless the person named that number. */
  const forNew = (ref) => { const known = new Set(missing); const item = onBoard(ref); if (!item) for (const key of missing) if (!known.has(key) && !new RegExp(`(?<!\\w)${key.replace(/[^\w-]/g, '')}(?!\\w)`, 'i').test(prompt)) missing.delete(key); return item; };
  /** A source named by number means the item shown under it, not the one that has the number by now. */
  const sourceOf = (of) => names.get(of) ?? (typeof of === 'string' ? of.split(/([\s,]+)/).map((word) => {
    const id = numbers.get(word.replace(/^#/, '')); const item = id && board().items[id];
    return !id || (item && String(item.n) === word.replace(/^#/, '')) ? word : !item ? 'gone' : item.type === 'session' ? item.sessionId : item.id;
  }).join('') : of);

  const near = () => {
    const box = boundsOf(board(), targets.filter((id) => board().items[id] && board().items[id].type !== 'frame')) || boundsOf(board(), targets);
    if (box) return { beside: box };
    if (viewport) return { x: viewport.x + viewport.w / 2, y: viewport.y + viewport.h / 2 };
    const all = boundsOf(board());
    return all ? { x: all.x + all.w / 2, y: all.y + all.h / 2 } : { x: 0, y: 0 };
  };
  function space(w, h, at = near(), ignore = []) {
    const from = ignore.length ? { ...board(), order: board().order.filter((id) => !ignore.includes(id)) } : board();
    const point = at.beside ? { x: at.beside.x + at.beside.w + GAP + w / 2, y: at.beside.y + Math.max(h, at.beside.h) / 2 } : at;
    return findSpace(from, w, h, point, reserved());
  }

  const visualSize = (attrs, fallback) => ({
    w: Math.round(within(numberOr(attrs.w ?? attrs.width, fallback.w), 280, 1600)),
    h: Math.round(within(numberOr(attrs.h ?? attrs.height, fallback.h - VISUAL_HEAD), 160, 1200)) + VISUAL_HEAD,
  });
  /** Decides where a new visual goes as soon as its first tag arrives, so the page can show the place being drawn on. */
  function openVisual(attrs) {
    if (attrs.replace !== undefined) {
      const old = forNew(attrs.replace);
      if (old && old.type === 'visual') { slot = { replace: old, x: old.x, y: old.y, ...((attrs.w || attrs.h) ? visualSize({ w: attrs.w ?? old.w, h: attrs.h ?? old.h - VISUAL_HEAD }, old) : { w: old.w, h: old.h }) }; onPlace(slot); return; }
      if (old) slot = { ...visualSize(attrs, DEFAULT_SIZE.visual), at: { beside: boxOf(board(), old) } };
    }
    const size = slot && !slot.replace ? { w: slot.w, h: slot.h } : visualSize(attrs, DEFAULT_SIZE.visual);
    const nextTo = slot && slot.at ? slot.at : attrs.beside !== undefined ? besideOf(attrs) : null;
    const fixed = attrs.at === 'board' && attrs.x !== undefined ? { x: numberOr(attrs.x, 0), y: numberOr(attrs.y, 0) } : origin && attrs.x !== undefined ? { x: origin.x + numberOr(attrs.x, 0), y: origin.y + numberOr(attrs.y, 0) } : null;
    slot = { ...size, ...(fixed || space(size.w, size.h, nextTo || near())), grouped: Boolean(origin && attrs.x !== undefined && attrs.at !== 'board') };
    onPlace(slot);
  }
  const besideOf = (attrs) => { const item = onBoard(attrs.beside); return item ? { beside: boxOf(board(), item) } : null; };

  function visual(attrs, body) {
    if (!slot) openVisual(attrs);
    const place = slot; slot = null;
    const inside = feedsWithin(body); const html = inside.html.trim();
    for (const f of inside.feeds) take({ name: 'feed', ...f });
    if (!html) return;
    if (html.length > MAX_HTML) { problems.add('One drawing was too large to keep.'); return; }
    const visualId = visuals.save(html);
    // A drawing keeps the feeds its script reads: the new ones, and on a change the ones it already had.
    // onFeed('twitch') with no <feed> tag: there is only one thing that can mean.
    for (const [, name] of html.matchAll(/manifest\s*\.\s*(?:onFeed|ask)\(\s*['"`]([^'"`]+)/g)) if (Object.hasOwn(LOCAL, name) && !asked.some((f) => f.name === name) && !(place.replace && board().items[place.replace.id]?.feeds || []).some((f) => f.name === name && f.from === name)) { const feed = feeds?.clean({ name, from: name }); if (feed) { asked.push(feed); feeds.read(feed); } }
    // An old one that cannot be asked anything is no use to a drawing that now asks.
    const asking = new Set([...html.matchAll(/manifest\s*\.\s*ask\(\s*['"`]([^'"`]+)/g)].map((m) => m[1])); const deaf = (f) => asking.has(f.name) && !gapsIn(f.ask).length;
    const usable = [...asked, ...((place.replace && board().items[place.replace.id]?.feeds) || []).filter((f) => !deaf(f))]; const wants = usable.filter((f, i) => html.includes(f.name) && usable.findIndex((g) => g.name === f.name) === i).slice(0, 6);
    // Words typed into this one go out to the web, so it is kept apart from everything private.
    const apart = asksOut(wants); const named = wants.filter((f) => !apart || isOutside(f));
    if (apart && named.length < wants.length) problems.add('A drawing that looks things up on the web cannot also hold your private data, so that part was left out.');
    const unfed = [...new Set([...html.matchAll(/manifest\s*\.\s*onFeed\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]))].filter((name) => !named.some((f) => f.name === name));
    const warn = (id) => { if (unfed.length && !problems.size) problems.add(about(id, (n) => `${n} asks for data it has no source for, so that part stays empty. Say what ${n} should show.`)); else if (named.some(deaf)) problems.add(about(id, (n) => `The look-up in ${n} has nothing to ask yet. Say what it should look up.`)); if (scriptProblem(html)) problems.add(about(id, (n) => `The script in ${n} has a mistake, so it may stay blank. Ask to fix ${n}.`)); };
    const isLive = attrs.live !== undefined ? yes(attrs.live) : /manifest\s*\.\s*(?:onData|sessions|stats)/.test(html);
    if (place.replace && board().items[place.replace.id]) {
      commit([{ op: 'update', id: place.replace.id, patch: { visualId, live: isLive, prompt, ...(named.length || board().items[place.replace.id].feeds ? { feeds: named } : {}), ...(attrs.title && attrs.title !== 'true' ? { title: attrs.title } : {}), ...(attrs.w || attrs.h ? { w: place.w, h: place.h } : {}) } }]);
      touch(place.replace.id, 'Changed'); warn(place.replace.id);
      return;
    }
    const id = add({ type: 'visual', visualId, title: attrs.title || prompt.slice(0, 60), prompt, live: isLive, ...(named.length ? { feeds: named } : {}), x: place.x, y: place.y, w: place.w, h: place.h });
    warn(id);
    if (attrs.id) names.set(attrs.id, id);
    if (place.grouped) group.push(id);
  }

  /** What a mini-app on the board keeps: a new row, a task ticked off. */
  function keep(attrs, body) {
    const ref = attrs.item ?? attrs.id; const item = names.has(ref) ? board().items[names.get(ref)] : onBoard(ref);
    if (!item) return;
    const saved = jsonIn(decode(body));
    if (item.type !== 'visual' || !saved || typeof saved !== 'object') { problems.add(about(item.id, (n) => (item.type === 'visual' ? `What ${n} should keep could not be read, so it was left as it is.` : `${n} keeps no data of its own.`))); return; }
    commit([{ op: 'update', id: item.id, patch: { saved } }]); touch(item.id, 'Changed');
  }

  /** Where a new native item goes: beside a plate, at exact board coordinates, or in the drawing's own coordinates. */
  function placed(attrs, size) {
    const w = Math.round(within(numberOr(attrs.w ?? attrs.width, size.w), 40, 4000)); const h = Math.round(within(numberOr(attrs.h ?? attrs.height, size.h), 24, 4000));
    if (attrs.beside !== undefined) { const at = besideOf(attrs); if (at) return { box: { w, h, ...space(w, h, at) } }; }
    if (attrs.at === 'board') return { box: { w, h, x: numberOr(attrs.x, 0), y: numberOr(attrs.y, 0) } };
    const x = numberOr(attrs.x, 0); const y = numberOr(attrs.y, 0);
    // No size was announced: guess one from this first item, and settle the whole group at the end.
    if (!origin) { origin = space(Math.max(w + x, 640), Math.max(h + y, 400)); onPlace({ ...origin, w: Math.max(w + x, 640), h: Math.max(h + y, 400) }); }
    return { box: { w, h, x: origin.x + x, y: origin.y + y }, grouped: true };
  }
  function native(attrs, item, size) {
    const { box, grouped } = placed(attrs, size);
    if (item.text) box.h = Math.max(box.h, heightFor(item, box.w));
    const id = add({ ...item, ...box });
    if (attrs.id) names.set(attrs.id, id);
    if (grouped) group.push(id);
    connect();
  }

  function endOf(ref) {
    const key = String(ref ?? '').trim();
    if (names.has(key)) return { id: names.get(key) };
    if (/^#?\d+$/.test(key)) { const item = onBoard(key); return item ? { id: item.id } : null; }
    return undefined; // may still be drawn
  }
  function connect(last = false) {
    for (const arrow of waiting.splice(0)) {
      const from = endOf(arrow.from); const to = endOf(arrow.to);
      if (from === undefined || to === undefined) { if (!last) waiting.push(arrow); else if (!unasked.length) problems.add('One arrow had nothing to point at, so it was left out.'); continue; }
      if (!from || !to || from.id === to.id) continue;
      add({ type: 'arrow', from, to, style: pick(arrow.style, ['solid', 'dashed']) || 'solid', ...(arrow.label ? { label: arrow.label } : {}), ...(pick(arrow.color, COLORS, COLOR_WORDS) ? { color: pick(arrow.color, COLORS, COLOR_WORDS) } : {}) });
    }
  }

  /** "Move these next to 3": they land together, in a tidy block, on free space. */
  function flushMoves() {
    if (!beside) return;
    const { target, ids } = beside; beside = null;
    const items = ids.map((id) => board().items[id]).filter(Boolean);
    if (!items.length || !board().items[target]) return;
    const anchor = boxOf(board(), board().items[target]);
    const w = Math.max(...items.map((i) => i.w)); const h = Math.max(...items.map((i) => i.h));
    const across = Math.min(items.length, Math.max(1, Math.round(Math.sqrt((items.length * (h + GAP) * 1.3) / (w + GAP)))));
    const down = Math.ceil(items.length / across);
    const size = { w: across * (w + GAP) - GAP, h: down * (h + GAP) - GAP };
    const at = space(size.w, size.h, { beside: anchor }, ids);
    commit(items.map((item, i) => ({ op: 'update', id: item.id, patch: { x: at.x + (i % across) * (w + GAP), y: at.y + Math.floor(i / across) * (h + GAP) } })));
    items.forEach((i) => touch(i.id, 'Moved'));
  }

  function move(attrs) {
    const item = onBoard(attrs.item ?? attrs.id);
    if (!item) return;
    if (item.type === 'arrow') return;
    if (attrs.beside !== undefined) {
      const target = onBoard(attrs.beside);
      if (!target || target.id === item.id) return;
      if (beside && beside.target !== target.id) flushMoves();
      beside = beside || { target: target.id, ids: [] };
      beside.ids.push(item.id);
      return;
    }
    const x = numberOr(attrs.x, item.x); const y = numberOr(attrs.y, item.y);
    if (x === item.x && y === item.y) return;
    commit([{ op: 'update', id: item.id, patch: { x, y } }]); touch(item.id, 'Moved');
  }

  function edit(attrs, body) {
    const item = onBoard(attrs.item ?? attrs.id);
    if (!item) return;
    const text = attrs.text !== undefined ? words(attrs.text) : words(body);
    const patch = {};
    if (text) { const field = { note: 'text', text: 'text', shape: 'text', arrow: 'label', visual: 'title', frame: 'title', image: 'title' }[item.type]; if (field) patch[field] = text; }
    if (attrs.title && ['visual', 'frame', 'image'].includes(item.type)) patch.title = attrs.title;
    if (attrs.label && item.type === 'arrow') patch.label = attrs.label;
    const color = pick(attrs.color, COLORS, COLOR_WORDS); if (color && !['visual', 'image', 'session', 'agent'].includes(item.type)) patch.color = color;
    const shape = pick(attrs.kind ?? attrs.shape, SHAPES, SHAPE_WORDS); if (shape && item.type === 'shape') patch.shape = shape;
    const size = pick(attrs.size, ['s', 'm', 'l', 'xl']); if (size && item.type === 'text') patch.size = size;
    const style = pick(attrs.style, ['solid', 'dashed']); if (style && item.type === 'arrow') patch.style = style;
    if (item.type !== 'arrow' && item.type !== 'ink') for (const key of ['w', 'h', 'x', 'y']) if (attrs[key] !== undefined) patch[key] = key === 'w' || key === 'h' ? within(numberOr(attrs[key], item[key]), 40, 4000) : numberOr(attrs[key], item[key]);
    if (HAND[item.type] || item.type === 'text') { const need = heightFor({ ...item, ...patch }, patch.w ?? item.w); if (need > (patch.h ?? item.h)) patch.h = need; }
    if (!Object.keys(patch).length) { if (item.type === 'session' || item.type === 'agent') problems.add(about(item.id, (n) => `${n} is a live card, so its words cannot be changed.`)); return; }
    commit([{ op: 'update', id: item.id, patch }]); touch(item.id, 'Changed');
  }

  function remove(attrs) {
    const refs = (value) => String(value ?? '').split(/[\s,]+/).filter(Boolean);
    const wanted = refs(attrs.item ?? attrs.id ?? attrs.items); let items;
    if (/^(?:all|everything|\*)$/i.test(wanted[0])) {
      const named = refs(attrs.keep ?? attrs.except); const keep = new Set(named.map(onBoard).filter(Boolean).map((i) => i.id));
      // Something was to stay and it is not clear what: taking everything off would lose it.
      if (named.length && !keep.size) { problems.add('Nothing was cleared, because what should stay was not found.'); return; }
      items = [...numbers.values()].map((id) => board().items[id]).filter((i) => i && !keep.has(i.id) && !(i.type === 'arrow' && keep.has(i.from.id) && keep.has(i.to.id)));
    } else items = [...new Set(wanted.map(onBoard).filter(Boolean))];
    if (!items.length) return;
    if (!allowed) { items.forEach((i) => refused.add(i.id)); return; }
    // All in one change, so the numbers close up once and not step by step.
    const applied = commit([{ op: 'remove', ids: items.map((i) => i.id) }]);
    for (const id of applied.find((o) => o.op === 'remove').ids) did.Removed.set(id, items.find((i) => i.id === id) || null);
    // Without this the board would seat the card again at the next change in that session.
    const cards = items.filter((i) => i.type === 'session').map((i) => i.sessionId); if (cards.length && store.dismiss) store.dismiss(cards);
  }

  /** Something new in answer to a wish that only changes the board. It is left out, and said. */
  function isUnasked(name, attrs) {
    if (!only) return false;
    if (name === 'visual') { const old = attrs.replace !== undefined && numbers.get(String(attrs.replace).trim().replace(/^#/, '')); return !(old && board().items[old]?.type === 'visual'); }
    return ['drawing', 'note', 'text', 'shape', 'frame'].includes(name);
  }

  function take({ name, attrs, body }) {
    if (name !== 'move') flushMoves();
    if (isUnasked(name, attrs)) { slot = null; if (name !== 'drawing') unasked.push(called({ type: name, title: attrs.title, text: words(name === 'visual' ? '' : body || attrs.text || '') })); return; }
    // A feed starts reading at once, so in such a wish it waits for the drawing it belongs to.
    if (only && name === 'feed' && !replacing) { held.push({ name, attrs, body }); return; }
    switch (name) {
      case 'feed': {
        // "unread email today", then the example shape from the first brace on.
        // A gap such as {city} belongs to the question: a brace starts the shape only when a key or a value follows it.
        const [, ask, shape] = body.trim().match(/^([^]*?)([{[]\s*["{[\]}][^]*)?$/) || [null, body, '']; const from = attrs.from ?? attrs.source ?? (attrs.session !== undefined ? 'session' : undefined);
        const of = attrs.session ?? attrs.item ?? attrs.of; const values = Object.fromEntries([...gapsIn(ask), 'names'].filter((g) => attrs[g.toLowerCase()] !== undefined).map((g) => [g, attrs[g.toLowerCase()]]));
        const feed = feeds && feeds.clean({ name: attrs.name || attrs.id, from, ask: words(ask), shape: decode(shape || '').trim(), every: attrs.every, of: sourceOf(of), values, app: attrs.app, open: attrs.open ?? attrs.url ?? attrs.page });
        if (!feed && /^(?:sessions?|board)$/i.test(from || '')) { problems.add(of ? `There is no ${/board/i.test(from) ? 'item' : 'session'} ${of} to read, so its part stays empty.` : 'It was not clear which session to read.'); return; }
        if (!feed && /^(?:screen|browser|window|app)$/i.test(from || '')) { problems.add(attrs.open || attrs.url || attrs.page ? 'That is not a page the board may open, so its part stays empty.' : 'Looking at your apps works in the Manifest app on a Mac.'); return; }
        if (!feed) { problems.add(`${upperFirst(from || 'That app')} is not connected, so its part stays empty. Say "show my apps" to see what is.`); return; }
        asked.push(feed); feeds.read(feed); // started now, so it is often there before the drawing is
        return;
      }
      case 'drawing': {
        const w = within(numberOr(attrs.w ?? attrs.width, 640), 80, 6000); const h = within(numberOr(attrs.h ?? attrs.height, 400), 60, 6000);
        if (!origin) { origin = space(w, h); onPlace({ ...origin, w, h }); }
        return;
      }
      case 'visual': visual(attrs, body); return;
      case 'save': keep(attrs, body); return;
      case 'note': native(attrs, { type: 'note', text: words(body || attrs.text || ''), color: pick(attrs.color, COLORS, COLOR_WORDS) || 'amber' }, DEFAULT_SIZE.note); return;
      case 'text': native(attrs, { type: 'text', text: words(body || attrs.text || ''), size: pick(attrs.size, ['s', 'm', 'l', 'xl']) || 'm', ...(pick(attrs.color, COLORS, COLOR_WORDS) ? { color: pick(attrs.color, COLORS, COLOR_WORDS) } : {}) }, DEFAULT_SIZE.text); return;
      case 'shape': native(attrs, { type: 'shape', shape: pick(attrs.kind ?? attrs.shape, SHAPES, SHAPE_WORDS) || 'rect', text: words(body || attrs.text || attrs.label || ''), color: pick(attrs.color, COLORS, COLOR_WORDS) || 'ink' }, DEFAULT_SIZE.shape); return;
      case 'frame': native(attrs, { type: 'frame', title: attrs.title || words(body) || 'Area', ...(pick(attrs.color, COLORS, COLOR_WORDS) ? { color: pick(attrs.color, COLORS, COLOR_WORDS) } : {}) }, DEFAULT_SIZE.frame); return;
      case 'arrow': waiting.push({ ...attrs, label: words(body) || attrs.label || '' }); connect(); return;
      case 'move': move(attrs); return;
      case 'edit': edit(attrs, body); return;
      case 'remove': remove(attrs); return;
      default:
    }
  }

  /** The guess about size was wrong and the group landed on something: shift all of it, together, to where it fits. */
  function settle() {
    const mine = new Set(group.filter((id) => board().items[id]));
    if (!mine.size) return;
    const box = boundsOf(board(), [...mine]);
    const hit = board().order.some((id) => { const item = board().items[id]; return !mine.has(id) && item.type !== 'arrow' && item.type !== 'frame' && isDrawn(item.type) && overlap(box, boxOf(board(), item)); });
    if (!hit) return;
    const at = space(box.w, box.h, targets.length ? near() : { x: box.x + box.w / 2, y: box.y + box.h / 2 }, [...mine]);
    const dx = at.x - box.x; const dy = at.y - box.y;
    if (dx || dy) commit([...mine].map((id) => ({ op: 'update', id, patch: { x: board().items[id].x + dx, y: board().items[id].y + dy } })));
  }

  /** What was done, in the board's own words. */
  function facts() {
    return Object.entries(did).filter(([how]) => how !== 'Connected' || !did.Drew.size).map(([how, items]) => {
      const all = [...items].filter(([id, item]) => item && (how === 'Removed' ? !did.Drew.has(id) : store.board.items[id])).map(([id, item]) => (how === 'Removed' ? item : store.board.items[id]));
      if (!all.length) return '';
      if (how === 'Connected') return all.length > 1 ? `Added ${all.length} arrows.` : `Connected ${[all[0].from, all[0].to].map((e) => (store.board.items[e.id] ? called(store.board.items[e.id]) : 'a point')).join(' to ')}.`;
      return `${how} ${all.length > 3 ? `${all.length} items` : list(all.map(called))}.`;
    }).filter(Boolean).join(' ');
  }

  return {
    open(attrs) { try { slot = null; flushMoves(); if (isUnasked('visual', attrs)) return; openVisual(attrs); replacing = true; held.splice(0).forEach(take); } catch (error) { problems.add(`One part could not be placed: ${error.message}.`); } },
    tag(event) {
      try { take(event); } catch (error) { slot = null; problems.add(`One part could not be drawn: ${error.message}.`); }
    },
    /** Closes the drawing. Returns what changed and anything the person should be told. */
    finish() {
      try { flushMoves(); connect(true); settle(); } catch (error) { problems.add(`One part could not be drawn: ${error.message}.`); }
      if (forward.length) {
        if (live) store.record(label, forward, inverse);
        else {
          // The board may have moved on while we were writing: keep every change that still fits.
          const test = copyOf(store.board); const fits = [];
          for (const op of forward) { try { applyOps(test, [op]); fits.push(op); } catch { problems.add('Something on the board changed meanwhile, so one part was left out.'); } }
          for (let i = 0; i < fits.length; i += 400) store.commit(fits.slice(i, i + 400), { label, origin: 'claude' });
        }
      }
      const notes = [];
      if (unasked.length) notes.push(unasked.length > 1 ? `${unasked.length} new things were left out, because you asked only for a change. Say "draw" and what you want to add them.` : `${upperFirst(unasked[0])} was left out, because you asked only for a change.${/^"[^"]+"$/.test(unasked[0]) ? ` Say "draw ${unasked[0].slice(1, -1)}" to add it.` : ''}`);
      if (missing.size) { const many = [...missing]; notes.push(`There is no ${list(many)} on the board, so that part was skipped.`); }
      if (lost.size) notes.push(`${upperFirst(list([...lost].map((id) => called(start[id]))))} left the board meanwhile, so that part was skipped.`);
      const stayed = [...refused].map((id) => store.board.items[id]).filter(Boolean).map((i) => (i.n ? String(i.n) : `the ${i.type}`));
      if (stayed.length) notes.push(`${stayed.length > 5 ? 'Everything' : list(stayed)} stayed on the board, because you did not ask to remove anything.`);
      const told = [...problems].map((p) => (typeof p === 'function' ? p() : p)).filter(Boolean);
      return { items: touched.filter((id) => store.board.items[id]), changed: forward.length > 0, notes: [...new Set([...notes, ...told])].slice(0, 4) };
    },
    /**
     * The line Claude wrote, made true. It was written before anything changed, so a sentence with a number that means another
     * item by now, or that claims what was left out, gives way to what was really done.
     */
    line(said) {
      const now = store.board.items; const parts = String(said || '').split(/(?<=[.!?]["”]?)\s+/).filter(Boolean);
      const old = [...numbers].filter(([key, id]) => /^\d+$/.test(key) && now[id]?.n !== Number(key)).map(([key]) => key);
      const wrong = [old.length && new RegExp(`(?<![\\w.,:$/-])(?:${old.join('|')})(?![\\w%:/-]|[.,]\\d|${AMOUNT})`, 'i'), unasked.length && CLAIMS.new, refused.size && CLAIMS.gone].filter(Boolean);
      const true_ = parts.filter((part) => !wrong.some((rx) => rx.test(part)));
      const all = true_.length === parts.length && parts.length ? true_ : [facts(), ...true_].filter(Boolean);
      if (!forward.length && !all.some((part) => /\b(?:no|not|nothing|none|already|cannot|\w+n't)\b/i.test(part)) && (wish || true_.length < parts.length)) all.push('Nothing was changed.');
      if (did.Removed.size && Object.keys(start).some((id) => now[id] && start[id].n && now[id].n !== start[id].n)) all.push('The numbers closed up.');
      return all.join(' ');
    },
    get items() { return touched; },
    get drew() { return did.Drew.size > 0; },
    get changed() { return forward.length > 0; },
  };
}

/* ---------------- Running claude ---------------- */

const runnable = (file) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } };
export function findClaude(env = process.env) {
  const places = [...String(env.PATH || '').split(delimiter).filter(Boolean), join(env.HOME || homedir(), '.local', 'bin'), join(env.HOME || homedir(), '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'];
  return places.map((dir) => join(dir, 'claude')).find(runnable) || null;
}

// What a signed-in setup may rely on. Every other CLAUDE_CODE_ variable describes the session the server was started from.
const LOGIN = /^CLAUDE_CODE_(?:OAUTH_|USE_(?:BEDROCK|VERTEX|FOUNDRY|MANTLE|ANTHROPIC_AWS)|SKIP_\w+_AUTH|API_KEY|CLIENT_(?:CERT|KEY)|CUSTOM_OAUTH|PROXY_)/;
export function cleanEnv(env = process.env) {
  const out = {};
  for (const [key, value] of Object.entries(env)) {
    if (/^(?:CLAUDECODE|CLAUDE_PID|CLAUDE_EFFORT|AI_AGENT|CLAUDE_AGENT_SDK_\w+)$/.test(key)) continue;
    if (key.startsWith('CLAUDE_CODE_') && !LOGIN.test(key)) continue;
    out[key] = value;
  }
  // The default is ten retries over several minutes; a person at a whiteboard should hear about it within seconds.
  out.CLAUDE_CODE_MAX_RETRIES = '4';
  return out;
}

/** One plain sentence for any way a run can fail. */
export function plainError(text, { resetsAt = null } = {}) {
  const t = String(text || '');
  if (/not logged in|\/login|invalid api key|invalid (?:x-)?api|authentication|unauthori[sz]ed|oauth|token (?:has )?expired|\b401\b/i.test(t)) return 'Claude is not signed in. Run claude in a terminal and sign in, then try again.';
  if (/rate.?limit|usage limit|session limit|weekly limit|limit reached|hit your|reached your|out of (?:extra )?usage|\b429\b/i.test(t)) {
    const when = resetsAt ? ` It resets ${new Date(resetsAt).toDateString() === new Date().toDateString() ? 'at' : `on ${new Intl.DateTimeFormat('en', { weekday: 'long' }).format(resetsAt)} at`} ${new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(resetsAt)}.` : '';
    return `You have reached your Claude usage limit.${when} Try again ${when ? 'after that' : 'later'}.`;
  }
  if (/credit balance|billing|payment/i.test(t)) return 'Your Claude account has no credit left. Add some, then try again.';
  if (/overloaded|\b529\b|\b503\b|at capacity|temporarily unavailable|server is busy/i.test(t)) return 'Claude is busy right now. Wait a minute, then try again.';
  if (/ENOTFOUND|ECONN\w+|EAI_AGAIN|ENETUNREACH|ETIMEDOUT|EHOSTUNREACH|getaddrinfo|fetch failed|connection (?:error|refused|reset|closed)|unable to connect|network|offline|internet/i.test(t)) return 'Claude cannot be reached. Check the internet connection, then try again.';
  if (/selected model|model.{0,40}(?:not (?:found|exist|available)|no access|may not exist)|\b404\b/i.test(t)) return 'Your account cannot use that model. Choose another one, then try again.';
  if (/prompt is too long|too many tokens|context (?:length|window)|\b413\b/i.test(t)) return 'That is too much to read at once. Choose fewer items, then try again.';
  if (/\b5\d\d\b|internal server error|api_error/i.test(t)) return 'Claude had a problem on its side. Try again in a moment.';
  return 'Claude stopped before it finished. Try again.';
}

const upperFirst = (text) => String(text).replace(/^./, (c) => c.toUpperCase());

export function createAI({ store, sessions, dataDir, broadcast = () => {}, port, timeoutMs = TIMEOUT_MS, feeds = null }) {
  const visuals = createVisuals({ dataDir, port });
  const room = join(dataDir, 'claude-runs-here'); // an empty folder, so no project instructions are read
  mkdirSync(room, { recursive: true });
  const jobs = new Map();     // id -> job
  const line = [];            // waiting to start
  let running = 0; let stopped = false;

  const view = ({ id, prompt, state, say, error, at, startedAt, endedAt, items, written, changed }) => ({ id, prompt, state, say, ...(error ? { error } : {}), at, startedAt, ...(endedAt ? { endedAt } : {}), items: [...items], written, ...(changed && { changed }) });
  function tell(job, now = false) {
    const send = () => { clearTimeout(job.timer); job.timer = null; job.sentAt = Date.now(); broadcast('job', view(job)); };
    const wait = SEND_EVERY_MS - (Date.now() - (job.sentAt || 0));
    if (now || wait <= 0) send(); else if (!job.timer) job.timer = setTimeout(send, wait);
  }
  const over = (job) => job.endedAt !== undefined;
  function prune() {
    const done = [...jobs.values()].filter(over).sort((a, b) => b.endedAt - a.endedAt);
    done.forEach((job, i) => { if (i >= KEEP_JOBS || Date.now() - job.endedAt > KEEP_MS) jobs.delete(job.id); });
  }

  function info() {
    const available = Boolean(findClaude());
    return { available, ...(available ? {} : { reason: 'Claude Code is not installed on this Mac. Install it, sign in, then open the board again.' }), models: MODELS, defaultModel: DEFAULT_MODEL };
  }

  function start(request = {}) {
    const ids = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === 'string' && store.board.items[id]).slice(0, 200) : []);
    const box = request.viewport; const isBox = box && ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(box[key])) && box.w > 0 && box.h > 0;
    const job = {
      id: `j_${randomBytes(8).toString('hex')}`, prompt: String(request.prompt || '').trim().slice(0, 8000), state: 'thinking', say: '', at: null, startedAt: Date.now(), items: [], written: 0,
      targets: ids(request.targets), selection: ids(request.selection), viewport: isBox ? { x: box.x, y: box.y, w: box.w, h: box.h } : null,
      model: MODELS.some((m) => m.id === request.model) ? request.model : DEFAULT_MODEL,
      numbers: Object.fromEntries(Object.values(store.board.items).filter((i) => i.n).map((i) => [i.id, i.n])),
    };
    jobs.set(job.id, job);
    if (!job.prompt) end(job, 'failed', { error: 'Say what to draw.' });
    else if (!findClaude()) end(job, 'failed', { error: info().reason });
    else { if (running >= AT_ONCE) job.say = 'Waiting for another drawing to finish.'; line.push(job); tell(job, true); pump(); }
    prune();
    return view(job);
  }

  function end(job, state, { say, error } = {}) {
    if (over(job)) return;
    clearTimeout(job.deadline);
    Object.assign(job, { state, endedAt: Date.now(), at: job.at });
    if (say !== undefined) job.say = say;
    if (error) job.error = error;
    tell(job, true); prune();
  }

  function pump() {
    while (!stopped && running < AT_ONCE && line.length) {
      const job = line.shift();
      if (over(job)) continue;
      running += 1;
      run(job).catch((error) => { console.error('Drawing failed:', error); end(job, 'failed', { error: 'Something went wrong on the board while drawing. Try again.' }); }).finally(() => { running -= 1; pump(); });
    }
  }

  function kill(job) {
    const { child } = job;
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    child.kill('SIGTERM');
    setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL'); }, 1500).unref();
  }

  function run(job) {
    job.say = '';
    const short = job.prompt.replace(/\s+/g, ' ').slice(0, 80);
    const seen = boardAsSeen(store.board, job.numbers);
    const drawing = createDrawing({
      feeds, seen, store, visuals, prompt: job.prompt, label: `Claude, ${short}`, targets: job.targets.length ? job.targets : job.selection, viewport: job.viewport,
      reserved: () => [...jobs.values()].filter((other) => other !== job && !over(other) && other.at).map((other) => other.at),
      onPlace: ({ x, y, w, h }) => { job.at = { x, y, w, h }; },
    });
    let tags = 0;
    const parser = createTagParser((event) => {
      if (event.name === 'say') { if (event.type === 'tag') { const said = words(event.body).replace(/\s+/g, ' ').replace(/\bplates? (?=#?\d)/gi, '').slice(0, 300); if (said) job.say = said; } } else {
        job.state = 'drawing';
        if (event.type === 'open') drawing.open(event.attrs);
        // A part cut off by a failure or a stop is not drawn; one that only lacks its end tag is.
        else if ((event.complete || job.endedWell) && (tags += 1) <= MAX_TAGS) drawing.tag(event);
        job.items = [...drawing.items];
      }
      tell(job);
    });

    return new Promise((resolve) => {
      const child = spawn(findClaude(), ['-p', '--output-format', 'stream-json', '--include-partial-messages', '--verbose', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', SYSTEM, '--model', job.model], { cwd: room, env: { ...cleanEnv(), ...(job.model === FAST ? NO_THINKING : {}) }, stdio: ['pipe', 'pipe', 'pipe'] });
      job.child = child;
      let streamed = false; let whole = ''; let failure = ''; let resetsAt = null; let stderr = ''; let settled = false; let result = false;
      job.deadline = setTimeout(() => { job.stopping = 'timeout'; kill(job); }, timeoutMs);

      function read(textLine) {
        let event;
        try { event = JSON.parse(textLine); } catch { return; } // a stray log line, not ours
        if (event.type === 'stream_event') {
          const delta = event.event && event.event.type === 'content_block_delta' && event.event.delta;
          if (delta && delta.type === 'text_delta' && delta.text) { streamed = true; job.written += delta.text.length; parser.push(delta.text); tell(job); }
        } else if (event.type === 'assistant') {
          const text = ((event.message && event.message.content) || []).filter((part) => part.type === 'text').map((part) => part.text).join('');
          if (event.error || (event.message && event.message.model === '<synthetic>')) failure = `${event.error || ''} ${text}`; else whole += text;
        } else if (event.type === 'rate_limit_event') {
          const limit = event.rate_limit_info || {};
          if (limit.status === 'rejected' && limit.resetsAt) resetsAt = limit.resetsAt * 1000;
        } else if (event.type === 'system' && event.subtype === 'api_retry') {
          if (!streamed) { job.say = 'Claude did not answer, trying again.'; tell(job); }
        } else if (event.type === 'result') {
          result = true;
          if (event.is_error || (event.subtype && event.subtype !== 'success')) failure = failure || `${event.api_error_status || ''} ${event.result || event.subtype || 'error'}`;
        }
      }
      const decoder = new StringDecoder('utf8'); let rest = '';
      child.stdout.on('data', (chunk) => { const lines = (rest + decoder.write(chunk)).split('\n'); rest = lines.pop(); for (const l of lines) if (l) read(l); });
      child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
      child.stdin.on('error', () => {}); // the child may already be gone; its exit says why
      child.on('error', (error) => { stderr += ` ${error.message}`; finish(null); });
      child.on('close', (code) => { if (rest) read(rest); finish(code); });

      function finish(code) {
        if (settled) return; settled = true;
        job.child = null;
        const bad = job.stopping || failure || (!result && code !== 0);
        job.endedWell = !bad;
        if (!streamed && whole && !bad) { job.written = whole.length; parser.push(whole); }
        parser.end();
        const { items, changed, notes } = drawing.finish();
        job.items = items;
        job.changed = changed;
        const kept = !changed ? '' : drawing.drew ? ' What was drawn so far is on the board. Undo takes it off.' : ' What was changed so far stays. Undo puts it back.';
        if (job.stopping === 'cancel') end(job, 'cancelled', { say: `Stopped.${kept}` });
        else if (job.stopping === 'timeout') end(job, 'failed', { error: `That took longer than ${Math.round(timeoutMs / 60_000) || 1} minutes, so it was stopped. Ask for something smaller, then try again.${kept}` });
        else if (bad) { console.error(`Claude stopped (exit ${code}): ${(failure || stderr).trim().slice(0, 500)}`); end(job, 'failed', { error: plainError(failure || stderr, { resetsAt }) + kept }); } else {
          const spoken = job.say || (changed ? '' : parser.prose.replace(/\s+/g, ' ').slice(0, 300));
          const say = [spoken || changed || notes.length ? drawing.line(spoken) : '', ...notes].filter(Boolean).join(' ');
          if (!say) end(job, 'failed', { error: 'Claude answered without drawing anything. Say it another way, then try again.' }); else end(job, 'done', { say });
        }
        resolve();
      }

      child.stdin.end(buildMessage({ prompt: job.prompt, targets: job.targets, selection: job.selection, viewport: job.viewport, board: seen, sessions: sessions.list(), stats: sessions.stats(), apps: feeds ? feeds.sources().list : [], readVisual: visuals.read }));
    });
  }

  function cancel(id) {
    const job = jobs.get(id);
    if (!job) return { ok: false, say: 'That drawing is no longer running.' };
    if (over(job)) return { ok: false, say: 'That drawing had already finished.', job: view(job) };
    if (!job.child) { end(job, 'cancelled', { say: 'Stopped.' }); return { ok: true, say: 'Stopped.', job: view(job) }; }
    job.stopping = 'cancel';
    kill(job);
    return { ok: true, say: 'Stopping.', job: view(job) };
  }

  return {
    start, cancel, info,
    jobs: () => { prune(); return [...jobs.values()].map(view); },
    serveVisual: visuals.serve, saveVisual: visuals.save,
    stop() { stopped = true; for (const job of jobs.values()) { clearTimeout(job.timer); clearTimeout(job.deadline); if (job.child) { job.stopping = 'cancel'; job.child.kill('SIGTERM'); } } },
  };
}
