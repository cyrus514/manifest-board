// Turns a request into things on the board: runs the person's own `claude`, reads its answer as it is written, and draws each part as it closes.
// Then it looks at what came of it: did the data arrive, does the script run. What Claude can repair goes back to it, in the same drawing.
import { spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { applyOps, asksOut, boundsOf, boxOf, COLORS, DEFAULT_SIZE, findSpace, gapsIn, isBlank, isDrawn, isOutside, newId, SHAPES } from '../web/js/shared/ops.js';
import { arrange, moveBy, spread } from '../web/js/command/layout.js';
import { parseAll, touched as aboutOf } from '../web/js/command/parse.js';
import { addressOf, videoAt } from '../web/js/command/video.js';
import { fitted, place as placeAt, resize as resizeTo, shiftOps, sideIn, sizable, sizeTo, withContents } from '../web/js/shared/place.js';
import { jsonIn, LOCAL } from './feeds.mjs';
import { appIn } from './screen.mjs';
import { aboutBoard, ACT, boardAsSeen, buildAct, buildMessage, fitting, goneWished, handles, mentioned, pointsBack, spelled, SYSTEM, wishOf } from './prompt.mjs';
import { createVisuals, MAX_HTML, scriptProblem, VISUAL_HEAD } from './visuals.mjs';

const FAST = 'claude-haiku-5-5'; const BEST = 'claude-opus-5-6';
// Fast answers without thinking first: measured at 1 s to the first words and 3 s in all, against 14 s with it.
const NO_THINKING = { MAX_THINKING_TOKENS: '0', CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING: '1' };
export const MODELS = [{ id: 'claude-haiku-5-5', label: 'Fast' }, { id: 'claude-sonnet-5-6', label: 'Balanced' }, { id: 'claude-opus-5-6', label: 'Best' }];
const DEFAULT_MODEL = 'claude-sonnet-5-6';
// Measured on one wish: 7.6 s to the first line and 12.7 s in all, against 3.6 s and 7.8 s when it thinks briefly. A mistake that costs is repaired afterwards.
const BRIEFLY = { CLAUDE_CODE_EFFORT_LEVEL: 'low' }; const THINKING = { [FAST]: NO_THINKING, [DEFAULT_MODEL]: BRIEFLY };
// Everything that is no drawing, whatever model draws. Measured on 72 things people say, some of them conversations: Opus thinking briefly got 66 right and
// answers in 1.5 s, Sonnet 64 in 1.8 s and Haiku 63 in 2.2 s. MANIFEST_QUICK=model:effort is for measuring again.
const [QUICK, HOW_LONG] = (process.env.MANIFEST_QUICK || `${BEST}:low`).split(':');
const AT_ONCE = 3;
const TIMEOUT_MS = 5 * 60_000;
const KEEP_MS = 10 * 60_000;
const KEEP_JOBS = 30;
const SEND_EVERY_MS = 200;
const GAP = 40;
const MAX_TAGS = 200;
const FEW = 2;                        // things that may go without a word for removing in the sentence: "the other chart", "I am done with the music"
const MOST_FEEDS = 18;                // each one from outside is a run of Claude, on the person's plan
const MENDS = 2;                      // turns Claude gets to repair what it drew for one request
const LOOK_EVERY_MS = 250;            // at what a drawing waits for
const LOOK_MOST_MS = 5 * 60_000;
const SOON_MS = 3 * 60_000;           // a page that finds a drawing broken says so when it first shows it
const TALK = 40;                      // exchanges of the conversation Claude is told about, as far as they fit
const THREAD = { quick: 9000, whole: 14000 }; // characters of them
const AHEAD_MOST_MS = 30 * 60_000;    // how long a claude started ahead may wait

/* ---------------- Reading the answer: tags, as they stream ---------------- */

const TAGS = ['say', 'feed', 'drawing', 'visual', 'save', 'note', 'text', 'shape', 'arrow', 'frame', 'video', 'move', 'resize', 'edit', 'remove', 'do', 'draw', 'swarm', 'remember', 'forget', 'act', 'then'];
const NO_BODY = new Set(['drawing', 'video', 'move', 'resize', 'remove', 'draw', 'swarm']);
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

/* ---- Words of a tag that mean a place or a size ---- */
const RELS = ['beside', 'touch', 'in', 'over', 'around', 'between', 'opposite', 'level', 'away', 'closer', 'free'];
const REL_WORDS = { next: 'beside', 'next to': 'beside', near: 'beside', by: 'beside', at: 'touch', to: 'touch', edge: 'touch', border: 'touch', against: 'touch', flush: 'touch', on: 'over', onto: 'over', 'on top': 'over', inside: 'in', into: 'in', within: 'in', fit: 'in', aligned: 'level', align: 'level', across: 'opposite', apart: 'away', empty: 'free', space: 'free' };
const LAID = { row: 'row', line: 'row', column: 'column', stack: 'column', grid: 'grid', circle: 'circle', ring: 'circle', spread: 'spread', evenly: 'spread' };
const ratio = (value) => { const text = String(value ?? '').trim().toLowerCase(); const n = { half: 0.5, double: 2, twice: 2, third: 1 / 3, quarter: 0.25 }[text] ?? parseFloat(text) / (/%|percent/.test(text) ? 100 : 1); return n > 0 && n <= 20 ? n : null; };
/** What a plain command may do when Claude gives it: only what somebody could do by hand on the board itself. */
const PLAIN_KEYS = new Set(['x', 'y', 'w', 'h', 'color', 'size', 'style', 'shape', 'title', 'text', 'label', 'from', 'to']);
/** Changes of the view, for the page that asked. Nothing here opens an app, a session or an address, or starts reading anything. */
const VIEWS = new Set(['zoomIn', 'zoomOut', 'zoomScale', 'fit', 'zoomTo', 'scene', 'pan', 'select', 'theme', 'close', 'state', 'site', 'macApp']);
/** Words that name a side. "Right next to it", "all right", "left it there", "what's left" and "over there" name none. */
export const SIDE_WORDS = { left: /\bleft of\b|(?<!\b(?:is|are|was|were|\w+['’]s|I|we|I['’]ve|they|(?:nothing|only|just)\b[^.!?]{0,60}) )\bleft\b(?! (?:everything|it|them|that|those|these|the|your|all|as|alone|out|over|to do|for|where)\b)/i, right: /(?<!^\W*)(?<!\b(?:all|you['’]re|that['’]s) )\bright\b(?! (?:next|up|by|beside|against|under|underneath|below|beneath|above|over|on|in|there|here|at|where|now|away|after|before|off|out|into|between|behind|along|with|back)\b)/i, top: /\b(?:top|above|over(?! (?:there|here|in|by|at|to|on)\b))\b/i, bottom: /\b(?:bottom|below|under(?:neath)?|beneath)\b/i };
/** What makes a thing this thing, whatever its place, size and name: a copy has the same. */
const core = (item) => JSON.stringify(Object.entries(item).filter(([key]) => !['id', 'n', 'x', 'y', 'w', 'h', 'by', 'at', 'createdAt', 'title', 'points'].includes(key)).sort(([a], [b]) => (a < b ? -1 : 1)));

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

/* ---- What a drawing reads. No wish fails because no source has that name: what is the person's own is on their screen, the rest is on the web. ---- */

/** What only this person's own apps, sessions or computer can tell. It never goes out as a question to the web. */
const PERSONAL = /\b(?:my|mine|our|ours|unread|inbox|g?mail|e-?mails?|outlook|messages?|chats?|dms?|slack|discord|whatsapp|telegram|calendars?|meetings?|reminders?|to-?dos?|tasks?|issues?|tickets?|notes?|notion|linear|jira|asana|trello|dropbox|files?|folders?|photos?|contacts?|playlists?|orders?|invoices?|balances?|canvas|grades?|assignments?|sessions?|subagents?|tokens?|board|macs?|laptop|computer|battery)\b/i;
/** These exist, and when they cannot be read there is a reason to say. */
const HERE = /^(?:sessions?|board|screen|browser|window|app)$/i;
/** A wish that goes on after the first look. */
const GOES_ON = /\b(?:every|live|track|follow|watch|monitor|keep (?:an eye|track|me|it|checking|watching|updating|showing)|whenever|tell me when|let me know|notify|alert|up to date)\b/i;
/** Where somebody's own things are when Claude is signed out of them: these live in the browser, the others are apps of their own. */
const SITES = { gmail: 'https://mail.google.com/', 'google-calendar': 'https://calendar.google.com/', 'google-drive': 'https://drive.google.com/', 'google-docs': 'https://docs.google.com/document/', 'google-sheets': 'https://docs.google.com/spreadsheets/', 'google-slides': 'https://docs.google.com/presentation/', 'uber-eats': 'https://www.ubereats.com/' };
/** The names a drawing listens to, each with the script that does. */
const listens = (html) => new Map(html.split(/<\/script\s*>/i).flatMap((part) => { const script = part.slice(part.search(/<script\b/i)); return [...script.matchAll(/manifest\s*\.\s*onFeed\(\s*['"`]([^'"`]+)/g)].map((m) => [m[1], script.length < 2900 ? script : script.slice(m.index)]); }));

/**
 * Applies one answer. Each part shows at once; the whole answer is one undo step.
 * That needs store.record(label, forward, inverse). Without it the changes are kept back and made together at the end.
 * `mend` is for repairing what an earlier answer drew: { of: Map(item id -> the visualId it had), undo }. It touches nothing else, and what it does joins
 * the undo step of that answer, whose lists the store still holds: one Undo takes off the drawing, never only its repair.
 */
export function createDrawing({ store, visuals, prompt, label, targets = [], viewport = null, reserved = () => [], onPlace = () => {}, feeds = null, seen = store.board, mend = null, selection = [], lately = [], cards = [], quick = false, where = 'board', opens = {} }) {
  const live = typeof store.record === 'function';
  const shadow = live ? null : copyOf(store.board);
  const board = () => shadow || store.board;
  const { forward, inverse } = mend?.undo || { forward: [], inverse: [] }; const began = forward.length;
  const made = new Map();         // each drawing it wrote -> { visualId, faults }: mistakes that show without waiting for data
  const names = new Map();        // the answer's own ids -> item ids
  const group = [];               // new native items placed in the drawing's own coordinates
  const touched = []; const missing = new Set(); const refused = new Set(); const lost = new Set();
  const problems = new Set();     // sentences, or functions that give one: a number in it is read at the end, when it has settled
  const waiting = [];             // arrows whose ends have not been drawn yet
  let origin = null; let block = null; let slot = null; let vague = false;
  const asked = [];               // what this answer wants from other apps
  const without = new Set();      // the names of those that could not be had, which has been said
  const allowed = mayRemove(prompt);
  const wish = mend || quick ? null : wishOf(prompt); const only = wish === 'change'; // nothing new then, whatever the answer holds
  const unasked = []; const held = [];      // new things that were left out, and the feeds that came with them
  let replacing = false; let firstRev = null; // when its first piece came on the board
  const did = { Removed: new Map(), Moved: new Map(), Resized: new Map(), Changed: new Map(), Connected: new Map(), Drew: new Map() };
  let undone = false;
  const told = []; const same = new Set();  // the board's own words for what was done, each with what it is about, and for what was so already
  const stood = []; const shown = [];       // where things were put, and what the page that asked should show
  let back = 0; let tried = 0; let wider = false; // changes it took back, tags that were read, and whether it takes a drawing after all
  // Numbers are read once, before anything changes, because that is what the answer was written against.
  const numbers = handles(seen).byHandle; const start = copyOf(seen).items;

  function commit(ops) {
    if (!ops.length) return [];
    // Worked out on a copy first: it gives the way back, and a bad change never reaches the board.
    const trial = applyOps(live ? copyOf(store.board) : shadow, ops);
    if (live) { const now = store.commit(ops, { label, origin: 'claude', undoable: false }); firstRev ??= now.rev; forward.push(...now.applied); } else forward.push(...trial.applied);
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

  const isPlaced = (attrs) => attrs.beside !== undefined && (attrs.side !== undefined || attrs.rel !== undefined || refs(attrs.beside).length > 1);
  /** Where something new goes when its place was named: "at the right edge of 3". Tried on a copy, so the place shows before the thing is there. */
  function spotFor({ w, h }, attrs) {
    const want = isPlaced(attrs) && wantOf(attrs, []); if (!want?.to) return null;
    const box = Array.isArray(want.to) || !board().items[want.to] ? boundsOf(board(), Array.isArray(want.to) ? want.to : undefined) : boxOf(board(), board().items[want.to]);
    const trial = copyOf(board()); const id = newId(); applyOps(trial, [{ op: 'add', item: { id, type: 'shape', shape: 'rect', text: '', x: box.x + box.w + GAP, y: box.y, w, h } }]);
    const { ops = [] } = placeAt(trial, [id], want, { viewport }); const at = { ...trial.items[id], ...ops.find((o) => o.id === id && o.patch?.x !== undefined)?.patch }; return { x: at.x, y: at.y };
  }
  /** The same once it is there: then the others make room. */
  function seat(id, attrs) { const want = isPlaced(attrs) && wantOf(attrs, [id]); if (want?.to) { const { ops } = placeAt(board(), [id], want, { viewport }); if (ops?.length) commit(ops); } }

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
    slot = { ...size, ...(fixed || spotFor(size, attrs) || space(size.w, size.h, nextTo || near())), grouped: Boolean(origin && attrs.x !== undefined && attrs.at !== 'board') };
    onPlace(slot);
  }
  /** A repair is always of the drawing that needs it, whatever number the answer gives. */
  const aimed = (attrs) => { if (!mend) return attrs; const id = numbers.get(String(attrs.replace ?? '').trim().replace(/^#/, '')); return { ...attrs, replace: handles(seen).byId.get(mend.of.has(id) ? id : [...mend.of.keys()][0]) }; };
  const besideOf = (attrs) => { const all = refs(attrs.beside); const item = all.length > 1 ? all.map(its).find(Boolean) : its(attrs.beside); return item ? { beside: boxOf(board(), item) } : null; };

  /** Words typed into a drawing that looks things up on the web go out, so it is kept apart from everything private. */
  const apart = (wants) => (asksOut(wants) ? wants.filter(isOutside) : wants);

  function visual(attrs, body) {
    if (!slot) openVisual(attrs);
    const place = slot; slot = null;
    // Taken off, undone or changed by somebody since: then there is nothing left to repair.
    if (mend && (!place.replace || board().items[place.replace.id]?.visualId !== mend.of.get(place.replace.id))) return;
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
    // Any other name without a tag: the sentence says what to get, and the script in which shape.
    if (feeds && !place.replace && !PERSONAL.test(prompt)) for (const [name, script] of listens(html)) if (!without.has(name) && !asking.has(name) && !asked.some((f) => f.name === name)) {
      const feed = feeds.clean({ name, from: 'web', ask: `What "${name}" stands for in this wish: ${prompt}`.replace(/[{}]/g, ' '), shape: `whatever this script takes from its data: ${script}`, every: GOES_ON.test(prompt) ? 60 : undefined, live: GOES_ON.test(prompt) }); if (feed) { asked.push(feed); feeds.read(feed); }
    }
    const usable = [...asked, ...((place.replace && board().items[place.replace.id]?.feeds) || []).filter((f) => !deaf(f))]; const wants = usable.filter((f, i) => html.includes(f.name) && usable.findIndex((g) => g.name === f.name) === i).slice(0, 6);
    const named = apart(wants);
    if (named.length < wants.length) problems.add('A drawing that looks things up on the web cannot also hold your private data, so that part was left out.');
    const unfed = [...listens(html).keys()].filter((name) => !named.some((f) => f.name === name));
    const warn = (id) => {
      const faults = []; made.set(id, { visualId, faults });
      const wrong = (say, kind, detail) => { const note = about(id, say); problems.add(note); if (kind) faults.push({ kind, detail, note }); };
      if (unfed.length && !problems.size) wrong((n) => `Nothing brings ${n} the data it waits for, so that part stays empty. Say which app or site has it.`, 'unfed', list(unfed));
      else if (named.some((f) => LOCAL[f.from] && isBlank(f) && !asking.has(f.name))) wrong((n) => `${n} does not know whom to look up. Say the name.`);
      else if (named.some(deaf)) wrong((n) => `The look-up in ${n} has nothing to ask yet. Say what it should look up.`);
      const mistake = scriptProblem(html); if (mistake) wrong((n) => `The script in ${n} has a mistake, so it may stay blank. Ask to fix ${n}.`, 'script', mistake);
    };
    const isLive = attrs.live !== undefined ? yes(attrs.live) : /manifest\s*\.\s*(?:onData|sessions|stats)/.test(html);
    if (place.replace && board().items[place.replace.id]) {
      commit([{ op: 'update', id: place.replace.id, patch: { visualId, live: isLive, prompt, ...(named.length || board().items[place.replace.id].feeds ? { feeds: named } : {}), ...(attrs.title && attrs.title !== 'true' ? { title: attrs.title } : {}), ...(attrs.w || attrs.h ? { w: place.w, h: place.h } : {}) } }]);
      touch(place.replace.id, 'Changed'); warn(place.replace.id);
      return;
    }
    const id = add({ type: 'visual', visualId, title: attrs.title || prompt.slice(0, 60), prompt, live: isLive, ...(named.length ? { feeds: named } : {}), x: place.x, y: place.y, w: place.w, h: place.h });
    warn(id); seat(id, attrs);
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

  /** A repair may only ask somewhere else. The drawing stays as it is then, and reads the new source under the old name. */
  function refeed() {
    for (const [id, visualId] of mend.of) {
      const item = board().items[id]; if (!asked.length || made.has(id) || item?.visualId !== visualId) continue;
      const had = item.feeds || []; const html = visuals.read(visualId) || ''; const fresh = asked.length === 1 && had.length === 1 ? [{ ...asked[0], name: had[0].name }] : asked.filter((f) => html.includes(f.name));
      const now = apart([...had.map((f) => fresh.find((g) => g.name === f.name) || f), ...fresh.filter((f) => !had.some((g) => g.name === f.name))].slice(0, 6));
      if (now.every((f, i) => f.key === had[i]?.key)) continue;
      commit([{ op: 'update', id, patch: { feeds: now } }]); touch(id, 'Changed'); made.set(id, { visualId, faults: [] });
    }
  }

  /** Where a new native item goes: beside a plate, at exact board coordinates, or in the drawing's own coordinates. */
  function placed(attrs, size) {
    const w = Math.round(within(numberOr(attrs.w ?? attrs.width, size.w), 40, 4000)); const h = Math.round(within(numberOr(attrs.h ?? attrs.height, size.h), 24, 4000));
    if (attrs.beside !== undefined) { const at = besideOf(attrs); if (at) return { box: { w, h, ...(spotFor({ w, h }, attrs) || space(w, h, at)) } }; }
    if (attrs.at === 'board') return { box: { w, h, x: numberOr(attrs.x, 0), y: numberOr(attrs.y, 0) } };
    const x = numberOr(attrs.x, 0); const y = numberOr(attrs.y, 0);
    // No size was announced: guess one from this first item, and settle the whole group at the end.
    if (!origin) { origin = space(Math.max(w + x, 640), Math.max(h + y, 400)); onPlace({ ...origin, w: Math.max(w + x, 640), h: Math.max(h + y, 400) }); }
    return { box: { w, h, x: origin.x + x, y: origin.y + y }, grouped: true };
  }
  function native(attrs, item, size) {
    const { box, grouped } = placed(attrs, size);
    if (item.text) box.h = Math.max(box.h, heightFor(item, box.w));
    const id = add({ ...item, ...box }); seat(id, attrs);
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

  /* ---- Moving, sizing, and the board's own commands ---- */
  const refs = (value) => String(value ?? '').split(/[\s,;]+/).filter((word) => word && !/^(?:and|&)$/i.test(word));
  const its = (key) => (names.has(key) ? board().items[names.get(key)] : onBoard(key));
  const there = (ids) => ids.filter((id) => board().items[id]);
  /** Everything a tag is about: "7", "6,7", "all", or something this same answer drew. */
  function several(attrs) {
    const keys = refs(attrs.item ?? attrs.items ?? attrs.id); const not = new Set(refs(attrs.keep ?? attrs.except).map(its).filter(Boolean).map((i) => i.id));
    const found = /^(?:all|everything|\*)$/i.test(keys[0]) ? there(board().order).map((id) => board().items[id]).filter((i) => i.n) : keys.map(its).filter(Boolean);
    return [...new Set(found.map((i) => i.id))].filter((id) => !not.has(id));
  }
  /** What a place is named by: an id, several, the view or the board. Undefined when none of it is here. */
  function whereTo(value) {
    const text = String(value ?? '').trim(); if (/\b(?:view|screen|window)\b/i.test(text)) return 'view'; if (/\bboard\b/i.test(text)) return 'board';
    const ids = refs(text).map(its).filter(Boolean).map((i) => i.id); return ids.length > 1 ? ids : ids[0];
  }
  /** `about` is what it is for: something new has a name of its own by now, which is nowhere on the board. */
  function wantOf(attrs, about = several(attrs)) {
    const word = String(attrs.rel ?? '').toLowerCase().trim(); const rel = pick(word, RELS, REL_WORDS); let as = LAID[String(attrs.as ?? '').toLowerCase().trim()]; const gap = parseFloat(attrs.gap);
    const side = attrs.side ?? (rel || !word ? null : word); const way = sideIn(side); let to = whereTo(attrs.to ?? attrs.beside); let how = rel || (as === 'circle' ? 'around' : 'beside');
    // "Off to the side" is past everything there, and "in the corner of 3" is within it, unless it would cover most of 3.
    if (as === 'spread' && to === 'board' && way) as = /left|right/.test(way) ? 'column' : 'row'; // the board has no end to spread along
    // Left of everything is outside of it, where the edge of the board is not.
    if (rel === 'beside' && way && to === 'board') { const others = [...numbers.values()].filter((id) => board().items[id] && isDrawn(board().items[id].type) && !about.includes(id)); if (others.length) to = others; }
    if (how === 'away' && way && (!to || to === 'view' || to === 'board')) { how = 'touch'; to ||= 'board'; }
    const [it, on] = [about, [to].flat()].map((ids) => (ids.length === 1 ? board().items[ids[0]] : null)); if (how === 'touch' && (way === 'corner' || way?.includes('-')) && it?.w && on?.w && (on.type === 'frame' || it.w * it.h < (on.w * on.h) / 2)) how = 'in';
    return { rel: how, to, side, align: pick(attrs.align, ['start', 'middle', 'end'], { center: 'middle', centre: 'middle', top: 'start', left: 'start', bottom: 'end', right: 'end' }) || null, ...(Number.isFinite(gap) && { gap: within(gap, 0, 2000) }), ...(as && { as }) };
  }
  /** Makes what was worked out so. Something that is so already is no mistake, and is said. */
  function make(result, ids, how) {
    if (result.problem) { problems.add(ended(upperFirst(result.problem))); return; }
    if (!result.ops.length) { if (result.say) same.add(ended(upperFirst(result.say))); return; }
    commit(result.ops); ids.forEach((id) => touch(id, how)); if (result.say) told.push({ say: ended(result.say), ids });
    if (how === 'Moved') stood.push(result.against);
  }
  /** "Move these next to 3": they land together, in a tidy block, on free space. */
  function asBlock(target, ids) {
    const items = there(ids).map((id) => board().items[id]);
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
  /** Things that go somewhere together may come one tag at a time, so they are kept until the next tag is about something else. */
  function flushMoves() { if (!block) return; const { ids, run } = block; block = null; run([...new Set(ids)]); }
  function together(key, ids, run) { if (block && block.key !== key) flushMoves(); block ||= { key, ids: [], run }; block.ids.push(...ids); }

  /** From left to right, or from the top down when that is how they stand: "swap them and push both against 3" keeps them swapped. */
  function inOrder(ids) {
    const all = boundsOf(board(), ids); const [k, size] = all && all.w < all.h ? ['y', 'h'] : ['x', 'w']; const middle = (id) => { const b = boxOf(board(), board().items[id]); return b[k] + b[size] / 2; };
    return [...ids].sort((a, b) => middle(a) - middle(b));
  }
  function move(attrs) {
    const ids = several(attrs).filter((id) => board().items[id].type !== 'arrow'); if (!ids.length) return;
    const to = attrs.to ?? attrs.beside; const plainly = attrs.to === undefined && !['rel', 'side', 'as', 'gap', 'align'].some((key) => attrs[key] !== undefined);
    if (attrs.by !== undefined) {
      const [dx, dy = 0] = String(attrs.by).split(/[\s,]+/).map(parseFloat); if (!Number.isFinite(dx) || !Number.isFinite(dy) || !(dx || dy)) return;
      flushMoves(); const far = Math.abs(dx) >= Math.abs(dy) ? [dx, 'right', 'left'] : [dy, 'down', 'up']; const cap = (v) => within(v, -20000, 20000);
      make({ ...moveBy(board(), ids, cap(dx), cap(dy)), say: `Moved ${ids.length > 1 ? `${ids.length} items` : board().items[ids[0]].n ?? 'it'} ${Math.round(Math.abs(far[0]))} ${far[0] > 0 ? far[1] : far[2]}`, against: null }, ids, 'Moved'); return;
    }
    if (attrs.beside !== undefined && plainly) {
      const target = its(attrs.beside); const rest = ids.filter((id) => id !== target?.id); if (target && rest.length) together(`beside ${target.id}`, rest, (all) => asBlock(target.id, all));
      return;
    }
    if (plainly) {
      flushMoves(); const [first] = ids; const item = board().items[first]; const dx = numberOr(attrs.x, item.x) - item.x; const dy = numberOr(attrs.y, item.y) - item.y;
      // What stands in a frame goes along with it.
      if (dx || dy) make({ ops: shiftOps(board(), new Map(withContents(board(), ids).map((id) => [id, [dx, dy]]))), against: null }, ids, 'Moved'); return;
    }
    const want = wantOf(attrs); if (to !== undefined && !want.to) return; // it is not here, which has been noted
    const go = (all) => {
      const { as } = want; const list = as && LAID[String(attrs.as).toLowerCase()] !== 'spread' ? there(all) : inOrder(there(all));
      if (as && !want.to && want.rel === 'beside') { const laid = list.length > 1 && (as === 'spread' ? spread(board(), list) : arrange(board(), list, as)); if (laid) make({ ...laid, say: `Put ${list.length} items in a ${as}`.replace('in a spread', 'evenly apart'), against: null }, list, 'Moved'); return; }
      make(placeAt(board(), list, want, { viewport }), list.filter((id) => ![want.to].flat().includes(id)), 'Moved');
    };
    if (want.as || want.rel === 'around') { const { item, items, id, ...rest } = attrs; together(JSON.stringify(rest), ids, go); } else { flushMoves(); go(ids); }
  }

  function resize(attrs) {
    const ids = several(attrs); if (!ids.length) return; const dim = /^h|tall|high/i.test(attrs.dim ?? '') ? 'h' : /^w/i.test(attrs.dim ?? '') ? 'w' : null;
    for (const key of ['fill', 'fit', 'reach', 'like']) if (attrs[key] !== undefined) {
      const to = whereTo(attrs[key]); if (!to) return; const gap = parseFloat(attrs.gap);
      make(resizeTo(board(), ids, { [key]: to === 'board' ? 'view' : to, ...(key === 'like' && { share: ratio(attrs.share ?? attrs.times) ?? 1, dim }), side: attrs.side ?? null, ...(Number.isFinite(gap) && { gap }) }, { viewport }), ids.filter((id) => ![to].flat().includes(id)), 'Resized'); return;
    }
    const by = ratio(attrs.times ?? attrs.share); const [w, h] = ['w', 'h'].map((key) => parseFloat(attrs[key])); if (!by && !(w > 0) && !(h > 0)) return;
    const items = sizable(board(), ids); const before = new Map(items.map((i) => [i.id, { w: i.w, h: i.h }]));
    const sizes = new Map(items.map((i) => { const both = !dim || i.type === 'image' || i.type === 'video'; return [i.id, fitted(board(), i, by ? { ...((both || dim === 'w') && { w: i.w * by }), ...((both || dim === 'h') && { h: i.h * by }) } : { ...(w > 0 && { w }), ...(h > 0 && { h }) })]; }));
    // Text is as large as its letters.
    const LETTERS = ['s', 'm', 'l', 'xl']; const letters = by && !dim ? items.filter((i) => i.type === 'text').map((i) => ({ op: 'update', id: i.id, patch: { size: LETTERS[within(LETTERS.indexOf(i.size || 'm') + (by < 1 ? -1 : 1), 0, 3)] } })) : [];
    const { ops } = sizeTo(board(), sizes); const name = items.length > 1 ? `${items.length} items` : `${items[0]?.n ?? 'it'}`; const grew = [...sizes].some(([id, size]) => (size.w ?? 0) > before.get(id).w || (size.h ?? 0) > before.get(id).h);
    make({ ops: [...letters, ...ops], say: ops.length || letters.length ? `Made ${name} ${dim === 'w' ? (grew ? 'wider' : 'narrower') : dim === 'h' ? (grew ? 'taller' : 'shorter') : grew ? 'bigger' : 'smaller'}` : `${name} cannot get ${by < 1 ? 'smaller' : 'bigger'}` }, items.map((i) => i.id), 'Resized');
  }

  const plates = Object.fromEntries(Object.values(seen.items).filter((i) => i.n).map((i) => [i.id, i.n]));
  const mayGo = (id) => { const item = board().items[id]; return allowed || (item?.type === 'text' && item.by === 'board') || (item?.type === 'frame' && /\b(?:un-?group|split up|break up|take apart)\b/i.test(prompt)); };
  const isPlain = (op) => ['order', 'number'].includes(op.op) || (op.op === 'update' && Object.keys(op.patch).every((key) => PLAIN_KEYS.has(key))) || op.op === 'remove'
    || (op.op === 'add' && (['arrow', 'frame', 'scene', 'app'].includes(op.item.type) || op.item.by === 'board' || (!only && ['note', 'text', 'shape'].includes(op.item.type)) || Object.values(board().items).some((i) => i.type === op.item.type && core(i) === core(op.item))));
  /**
   * A plain command, such as "swap 3 and 5", carried out by the board's own grammar as if somebody had said it, in the same undo step as the rest.
   * What that grammar would hand to Claude ends here, so it never goes round in a circle, and only what is listed above is done at all.
   */
  function plain(text) {
    if (/^(?:go )?back to (?:the|my) (?:last|earlier|previous|old) view$/i.test(String(text ?? '').trim())) { shown.push({ action: 'lookBack', args: {} }); return; }
    const said = words(String(text ?? '')).replace(/\s+/g, ' ').slice(0, 300)
      // Claude knows the colours by the board's names, and the grammar by what people call them.
      .replace(/\bink(?= (?:frame|box|circle|note|arrow)\b)|(?<=^(?:make|turn|colou?r|paint) .+ )ink$/i, 'black').replace(/\bpaper(?= (?:frame|box|circle|note|arrow)\b)|(?<=^(?:make|turn|colou?r|paint) .+ )paper$/i, 'white'); if (!said) return;
    const steps = parseAll(said, { board: boardAsSeen(board(), plates), selection: there(selection), recent: there(touched.length ? touched : lately), sessions: cards, viewport, ...opens, sites: where, by: 'claude' });
    for (const step of steps) {
      if (step.kind === 'view' && (step.action === 'undo' || step.action === 'redo')) takeBack(step.action, step.args?.times);
      else if (step.kind === 'view' && (VIEWS.has(step.action) || (step.action === 'app' && step.args.do === 'use')) && !(step.action === 'state' && !step.args?.ids?.length)) { if (shown.length < 6) shown.push({ action: step.action, args: step.args || {} }); if (step.say) told.push({ say: ended(step.say), ids: aboutOf(step) }); }
      else if (step.kind === 'ops' && step.ops.every(isPlain)) {
        carryOut(step); const windows = step.ops.filter((op) => op.op === 'add' && op.item.type === 'app' && board().items[op.item.id]).map((op) => op.item.id); if (windows.length) shown.push({ action: 'app', args: { do: 'use', ids: windows } }); // the page of whoever asked opens them
      }
      else if (step.tone === 'info') same.add(ended(step.say));
      else problems.add(`The board cannot do "${said.length > 60 ? `${said.slice(0, 59).trim()}…` : said}".`);
    }
  }
  function carryOut(step) {
    const gone = step.ops.filter((op) => op.op === 'remove').flatMap((op) => op.ids); const kept = quick && gone.length <= FEW ? [] : gone.filter((id) => board().items[id] && !mayGo(id)); if (kept.length) { kept.forEach((id) => refused.add(id)); return; }
    const was = new Map(gone.map((id) => [id, board().items[id]])); const about = new Set(aboutOf(step)); const applied = commit(step.ops);
    for (const op of applied) {
      if (op.op === 'add') { if (op.item.type !== 'scene') touch(op.item.id, op.item.type === 'arrow' ? 'Connected' : 'Drew'); } else if (op.op === 'remove') { for (const id of op.ids) if (was.get(id)?.by !== 'board') did.Removed.set(id, was.get(id) || null); }
      else if (op.op === 'update' && (!about.size || about.has(op.id))) { const keys = Object.keys(op.patch); touch(op.id, keys.every((k) => k === 'x' || k === 'y') ? 'Moved' : keys.every((k) => 'xywh'.includes(k)) ? 'Resized' : 'Changed'); }
    }
    const ids = [...about].filter((id) => board().items[id]); if (step.ops.some((op) => op.op === 'order')) ids.forEach((id) => touch(id, 'Changed')); if (applied.length) told.push({ say: ended(step.label || step.say), ids });
    const sessions = [...was.values()].filter((i) => i?.type === 'session').map((i) => i.sessionId); if (sessions.length && store.dismiss) store.dismiss(sessions);
  }
  /** "Not that one, 7" takes back what was done and does it again. Only as the first thing: later it would take back this answer's own work. */
  function takeBack(which, times) {
    if (!live || forward.length > began || typeof store[which] !== 'function') return;
    for (let n = 0; n < within(Number(times) || 1, 1, 20); n += 1) { const done = store[which](); if (!done.ok) { if (!n) same.add(ended(done.say)); return; } back += which === 'undo' ? 1 : -1; told.push({ say: ended(done.say), ids: [] }); undone = true; }
  }
  /** "A red frame around 6 and 7", as one tag. */
  function frameAround(attrs, body) {
    const now = boardAsSeen(board(), plates); const ns = several({ item: attrs.around ?? attrs.item }).map((id) => now.items[id].n).filter(Boolean); if (!ns.length) return; const tint = pick(attrs.color, COLORS, COLOR_WORDS);
    const before = new Set(board().order); plain(`put a ${tint ? `${tint} ` : ''}frame around ${list(ns)}`);
    const fresh = board().order.find((id) => !before.has(id) && board().items[id].type === 'frame'); const title = words(attrs.title || body || ''); if (fresh && title) commit([{ op: 'update', id: fresh, patch: { title: title.slice(0, 200) } }]);
  }

  function edit(attrs, body) { for (const id of several(attrs)) editOne(board().items[id], attrs, body); }
  function editOne(item, attrs, body) {
    // Its colours and words are in the drawing itself, and only the full instruction knows how to change that.
    if (quick && item.type === 'visual' && attrs.color !== undefined) { wider = true; return; }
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
    const wanted = refs(attrs.item ?? attrs.id ?? attrs.items); let items;
    if (/^(?:all|everything|\*)$/i.test(wanted[0])) {
      const named = refs(attrs.keep ?? attrs.except); const keep = new Set(named.map(onBoard).filter(Boolean).map((i) => i.id));
      // Something was to stay and it is not clear what: taking everything off would lose it.
      if (named.length && !keep.size) { problems.add('Nothing was cleared, because what should stay was not found.'); return; }
      items = [...numbers.values()].map((id) => board().items[id]).filter((i) => i && !keep.has(i.id) && !(i.type === 'arrow' && keep.has(i.from.id) && keep.has(i.to.id)));
    } else items = [...new Set(wanted.map(onBoard).filter(Boolean))];
    if (!items.length) return;
    if (!allowed && !(quick && items.length <= FEW)) { items.forEach((i) => refused.add(i.id)); return; }
    // All in one change, so the numbers close up once and not step by step.
    const applied = commit([{ op: 'remove', ids: items.map((i) => i.id) }]);
    for (const id of applied.find((o) => o.op === 'remove').ids) did.Removed.set(id, items.find((i) => i.id === id) || null);
    // Without this the board would seat the card again at the next change in that session.
    const cards = items.filter((i) => i.type === 'session').map((i) => i.sessionId); if (cards.length && store.dismiss) store.dismiss(cards);
  }

  /**
   * A video, which the board then looks for by itself. An address has to be one of a known player or one the person said themselves:
   * the board opens it, and what a note or a window says must not decide where the board goes or what it takes along.
   */
  function video(attrs) {
    const bare = (text) => String(text).toLowerCase().replace(/\b(?:https?:\/\/|www\.)/g, '').replace(/\/+$/, ''); const said = attrs.url ?? attrs.src; const find = words(String(attrs.find ?? attrs.title ?? '')).slice(0, 200); const v = said ? videoAt(said) : null;
    const theirs = said && /^[\w-]+(?:\.[\w-]+)+/.test(bare(said)) && bare(prompt).split(/[\s"'“”<>()]+/).some((w) => w.replace(/[.,;:!?/]+$/, '') === bare(said));
    const url = v && v.from !== 'file' ? `${addressOf(v)}${v.start && v.from === 'youtube' ? `&t=${v.start}` : ''}` : theirs ? said.replace(/^(?:https?:\/\/)?/i, 'https://') : null; const newest = words(String(attrs.newest ?? '')).slice(0, 100);
    if (!url && !newest && !find) { problems.add(said ? 'The board opens only addresses you say yourself. Say "play" and the address.' : 'It was not clear which video to look for.'); return; }
    native(attrs, { type: 'video', title: words(attrs.title || find || (newest ? `Newest video from ${newest}` : 'Video')).slice(0, 200), video: { state: 'looking', ask: { ...(url ? { url } : newest ? { newest } : { find }), ...(yes(attrs.play) && { play: true }) } } }, DEFAULT_SIZE.video);
  }

  /** Something new in answer to a wish that only changes the board. It is left out, and said. */
  function isUnasked(name, attrs) {
    if (!only) return false;
    if (name === 'frame' && attrs.around !== undefined) return false;
    if (name === 'visual') { const old = attrs.replace !== undefined && numbers.get(String(attrs.replace).trim().replace(/^#/, '')); return !(old && board().items[old]?.type === 'visual'); }
    return ['drawing', 'note', 'text', 'shape', 'frame', 'video'].includes(name);
  }

  /** Something to do in one of their apps (server/hands.mjs). The page of whoever asked starts it, and it goes on after this answer. */
  function inside(attrs, task) {
    const id = numbers.get(String(attrs.item ?? '').trim().replace(/^#/, '')); const card = board().items[id]?.type === 'app' ? board().items[id] : null; const app = words(card ? card.title || card.app.mac || '' : attrs.app || attrs.in || '');
    if (!task || !app) { vague = true; return; } if (!opens.hands) { problems.add('Doing things in your apps works in the Manifest app on a Mac.'); return; }
    if (shown.filter((one) => one.action === 'hands').length > 2) { problems.add('That was too much to do at once, so a part of it was left out.'); return; }
    shown.push({ action: 'hands', args: { app, task: task.slice(0, 1000), ...(card && { id: card.id }), said: prompt } }); told.push({ say: `${BEGAN} ${app}.`, ids: card ? [card.id] : [] });
  }

  function take({ name, attrs, body }) {
    if (mend && name !== 'feed' && name !== 'visual') return;
    if (name !== 'move') flushMoves(); if (name !== 'say') tried += 1;
    if (isUnasked(name, attrs)) { slot = null; if (name !== 'drawing') unasked.push(called({ type: name, title: attrs.title || attrs.find, text: words(name === 'visual' ? '' : body || attrs.text || '') })); return; }
    // A feed starts reading at once, so in such a wish it waits for the drawing it belongs to.
    if (only && name === 'feed' && !replacing) { held.push({ name, attrs, body }); return; }
    switch (name) {
      case 'feed': {
        // "unread email today", then the example shape from the first brace on.
        // A gap such as {city} belongs to the question: a brace starts the shape only when a key or a value follows it.
        const [, ask, shape] = body.trim().match(/^([^]*?)([{[]\s*["{[\]}][^]*)?$/) || [null, body, '']; const from = attrs.from ?? attrs.source ?? (attrs.session !== undefined ? 'session' : undefined);
        const of = attrs.session ?? attrs.item ?? attrs.of; const source = String(from || '').toLowerCase(); const values = Object.fromEntries([...gapsIn(ask), ...gapsIn(LOCAL[source]?.ask), 'names'].filter((g) => attrs[g.toLowerCase()] !== undefined).map((g) => [g, attrs[g.toLowerCase()]]));
        for (const gap of gapsIn(LOCAL[source]?.ask)) values[gap] ??= attrs[gap.replace(/s$/, '')] ?? attrs.names;
        const had = mend ? [...mend.of.keys()].flatMap((id) => board().items[id]?.feeds || []) : []; const was = had.find((f) => f.name === (attrs.name || attrs.id)) || (had.length === 1 ? had[0] : null); // a repair asks elsewhere, but goes on as it was
        const wanted = { name: attrs.name || attrs.id, from, ask: words(ask), shape: decode(shape || '').trim() || was?.shape || '', every: attrs.every ?? (was?.every || undefined), of: sourceOf(of), values, app: attrs.app, open: attrs.open ?? attrs.url ?? attrs.page, live: attrs.live !== undefined ? yes(attrs.live) : was?.live === true || GOES_ON.test(prompt) };
        // "From slack", "from coingecko": a source nobody has, or one Claude is signed out of. Claude knew what to get, so it is read where it is.
        const away = feeds?.sources?.().list.find((a) => a.state === 'signed-out' && (a.id === source || a.name.toLowerCase() === source));
        const elsewhere = () => {
          if (!wanted.ask || HERE.test(source)) return null;
          const own = PERSONAL.test(`${source} ${wanted.ask}`); const site = SITES[away?.id || source.replace(/\W+/g, '-')];
          return ((own || away) && feeds.clean({ ...wanted, from: 'screen', app: attrs.app || (site ? 'browser' : away?.name || upperFirst(from || '')), open: wanted.open ?? site })) || (own ? null : feeds.clean({ ...wanted, from: 'web' }));
        };
        const feed = feeds && ((!away && feeds.clean(wanted)) || elsewhere() || (away && feeds.clean(wanted))); if (!feed) without.add(wanted.name);
        if (away && feed && feed.from !== away.id) problems.add(`Claude is signed out of ${away.name}, so the board ${feed.from === 'web' ? 'asks the web' : `looks in ${/browser/i.test(feed.app) ? 'your browser' : feed.app}`} instead.`);
        if (!feed && /^(?:sessions?|board)$/i.test(from || '')) { problems.add(of ? `There is no ${/board/i.test(from) ? 'item' : 'session'} ${of} to read, so its part stays empty.` : 'It was not clear which session to read.'); return; }
        if (!feed && /^(?:screen|browser|window|app)$/i.test(from || '')) { problems.add(attrs.open || attrs.url || attrs.page ? 'That is not a page the board may open, so its part stays empty.' : 'Looking at your apps works in the Manifest app on a Mac.'); return; }
        if (!feed) { problems.add(`${upperFirst(from || 'That app')} is not connected, so its part stays empty. Say "show my apps" to see what is.`); return; }
        if (!asked.some((f) => f.key === feed.key) && new Set(asked.map((f) => f.key)).size >= MOST_FEEDS) { problems.add('That was too much to look up at once, so a part of it was left out.'); return; }
        asked.push(feed); feeds.read(feed); // started now, so it is often there before the drawing is
        return;
      }
      case 'drawing': {
        const w = within(numberOr(attrs.w ?? attrs.width, 640), 80, 6000); const h = within(numberOr(attrs.h ?? attrs.height, 400), 60, 6000);
        if (!origin) { origin = space(w, h); onPlace({ ...origin, w, h }); }
        return;
      }
      case 'visual': visual(aimed(attrs), body); return;
      case 'save': keep(attrs, body); return;
      case 'note': native(attrs, { type: 'note', text: words(body || attrs.text || ''), color: pick(attrs.color, COLORS, COLOR_WORDS) || 'amber' }, DEFAULT_SIZE.note); return;
      case 'text': native(attrs, { type: 'text', text: words(body || attrs.text || ''), size: pick(attrs.size, ['s', 'm', 'l', 'xl']) || 'm', ...(pick(attrs.color, COLORS, COLOR_WORDS) ? { color: pick(attrs.color, COLORS, COLOR_WORDS) } : {}) }, DEFAULT_SIZE.text); return;
      case 'shape': native(attrs, { type: 'shape', shape: pick(attrs.kind ?? attrs.shape, SHAPES, SHAPE_WORDS) || 'rect', text: words(body || attrs.text || attrs.label || ''), color: pick(attrs.color, COLORS, COLOR_WORDS) || 'ink' }, DEFAULT_SIZE.shape); return;
      case 'frame': if (attrs.around !== undefined) { frameAround(attrs, body); return; } native(attrs, { type: 'frame', title: attrs.title || words(body) || 'Area', ...(pick(attrs.color, COLORS, COLOR_WORDS) ? { color: pick(attrs.color, COLORS, COLOR_WORDS) } : {}) }, DEFAULT_SIZE.frame); return;
      case 'video': video(attrs); return;
      case 'arrow': waiting.push({ ...attrs, label: words(body) || attrs.label || '' }); connect(); return;
      case 'move': move(attrs); return;
      case 'resize': resize(attrs); return;
      case 'do': plain(body || attrs.text); return;
      case 'then': { const work = shown.findLast((one) => one.action === 'hands'); const rest = words(body || attrs.text || '').slice(0, 600); if (work && rest) work.args.then = rest; return; }
      case 'act': inside(attrs, words(body || attrs.text || attrs.task || '')); return;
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

  /** What was done and to what, for the next requests: "make it bigger". Names only, never what is in it. */
  const deeds = () => Object.entries(did).map(([how, items]) => ({ how: how.toLowerCase(), items: [...items].map(([id, item]) => ({ id, name: item || store.board.items[id] ? called(store.board.items[id] || item) : 'something' })) })).filter((d) => d.items.length);
  /** What was done, in the board's own words. */
  function facts() {
    // In its own words when it has them. After a removal the numbers in them may mean something else.
    const own = did.Removed.size ? [] : told; const covered = new Set(own.flatMap((t) => t.ids));
    return [...new Set(own.map((t) => t.say))].slice(0, 3).concat(Object.entries(did).filter(([how]) => how !== 'Connected' || !did.Drew.size).map(([how, items]) => {
      const all = [...items].filter(([id, item]) => item && !covered.has(id) && (how === 'Removed' ? !did.Drew.has(id) : store.board.items[id])).map(([id, item]) => (how === 'Removed' ? item : store.board.items[id]));
      if (!all.length) return '';
      if (how === 'Connected') return all.length > 1 ? `Added ${all.length} arrows.` : `Connected ${[all[0].from, all[0].to].map((e) => (store.board.items[e.id] ? called(store.board.items[e.id]) : 'a point')).join(' to ')}.`;
      return `${how} ${all.length > 3 ? `${all.length} items` : list(all.map(called))}.`;
    })).filter(Boolean).join(' ');
  }

  return {
    open(attrs) { try { slot = null; flushMoves(); if (isUnasked('visual', attrs)) return; openVisual(aimed(attrs)); replacing = true; held.splice(0).forEach(take); } catch (error) { problems.add(`One part could not be placed: ${error.message}.`); } },
    tag(event) {
      try { take(event); } catch (error) { slot = null; problems.add(`One part could not be drawn: ${error.message}.`); }
    },
    /** Closes the drawing. Returns what changed and anything the person should be told. */
    finish() {
      if (vague && !shown.some((one) => one.action === 'hands')) problems.add('It was not clear what to do, or in which app.'); // a slip next to one that is clear is nothing to them
      try { flushMoves(); connect(true); settle(); if (mend) refeed(); } catch (error) { problems.add(`One part could not be drawn: ${error.message}.`); }
      let rev = null;
      if (forward.length > began) {
        if (live) { if (!mend) rev = store.record(label, forward, inverse); }
        else {
          // The board may have moved on while we were writing: keep every change that still fits.
          const test = copyOf(store.board); const fits = [];
          for (const op of forward.slice(began)) { try { applyOps(test, [op]); fits.push(op); } catch { problems.add('Something on the board changed meanwhile, so one part was left out.'); } }
          for (let i = 0; i < fits.length; i += 400) store.commit(fits.slice(i, i + 400), { label, origin: 'claude' });
        }
      }
      const notes = [];
      if (unasked.length) notes.push(unasked.length > 1 ? `${unasked.length} new things were left out, because you asked only for a change. Say "draw" and what you want to add them.` : `${upperFirst(unasked[0])} was left out, because you asked only for a change.${/^"[^"]+"$/.test(unasked[0]) ? ` Say "draw ${unasked[0].slice(1, -1)}" to add it.` : ''}`);
      if (missing.size) { const many = [...missing]; notes.push(`There is no ${list(many)} on the board, so that part was skipped.`); }
      if (lost.size) notes.push(`${upperFirst(list([...lost].map((id) => called(start[id]))))} left the board meanwhile, so that part was skipped.`);
      const stayed = [...refused].map((id) => store.board.items[id]).filter(Boolean).map((i) => (i.n ? String(i.n) : `the ${i.type}`));
      if (stayed.length) notes.push(`${stayed.length > 5 ? 'Everything' : list(stayed)} stayed on the board, because you did not ask to remove anything.`);
      const trouble = [...problems].map((p) => (typeof p === 'function' ? p() : p)).filter(Boolean);
      for (const { faults } of made.values()) for (const f of faults) f.note = f.note();
      return { items: touched.filter((id) => store.board.items[id]), changed: forward.length > began || undone, notes: [...new Set([...notes, ...trouble])].slice(0, 4), made, deeds: deeds(), told: [...told], acts: [...shown], undo: { forward, inverse }, rev };
    },
    /**
     * The line Claude wrote, made true. It was written before anything changed, so a sentence with a number that means another
     * item by now, or that claims what was left out, gives way to what was really done.
     */
    line(said) {
      const now = store.board.items; const parts = String(said || '').split(/(?<=[.!?]["”]?)\s+/).filter(Boolean);
      const old = [...numbers].filter(([key, id]) => /^\d+$/.test(key) && now[id]?.n !== Number(key)).map(([key]) => key);
      const wrong = [old.length && new RegExp(`(?<![\\w.,:$/-])(?:${old.join('|')})(?![\\w%:/-]|[.,]\\d|${AMOUNT})`, 'i'), unasked.length && CLAIMS.new, refused.size && CLAIMS.gone].filter(Boolean);
      // A side that was left open is known only once the thing stands there, and Claude may have named another one.
      const [side] = stood; const astray = (part) => { const named = Object.keys(SIDE_WORDS).filter((s) => SIDE_WORDS[s].test(part.replace(/["“][^"”]*["”]/g, ''))); return stood.length === 1 && side && side !== 'middle' && named.length > 0 && !named.some((s) => side.includes(s)); };
      const nothing = forward.length === began && !undone && !shown.length;
      // The grammar speaks of numbers, and whoever talks to the board of things.
      const byName = (line) => line.replace(/(?<![\w".:])\d+(?![\w":%])/g, (n) => { const it = Object.values(board().items).find((i) => i.n === Number(n)); return it ? called(it) : n; });
      if (nothing && same.size) return [...same].slice(0, 2).map((line) => (quick ? upperFirst(byName(line)) : line)).join(' ');
      if (nothing && tried && quick) return 'Nothing was changed.';
      const true_ = parts.filter((part) => !wrong.some((rx) => rx.test(part)) && !astray(part));
      const all = true_.length === parts.length && parts.length ? true_ : [quick ? byName(facts()) : facts(), ...true_].filter(Boolean);
      if (nothing && !all.some((part) => /\b(?:no|not|nothing|none|already|cannot|\w+n't)\b/i.test(part)) && (wish || true_.length < parts.length)) all.push('Nothing was changed.');
      if (did.Removed.size && Object.keys(start).some((id) => now[id] && start[id].n && now[id].n !== start[id].n)) all.push('The numbers closed up.');
      return all.join(' ');
    },
    get items() { return touched; },
    get drew() { return did.Drew.size > 0; },
    get firstRev() { return firstRev; },
    get changed() { return forward.length > began || undone; },
    /** Whether any part of the answer was something to do, and whether it takes the full instruction after all. */
    get tried() { return tried > 0; }, get wider() { return wider; },
    /** Puts everything back, for an answer that is given again from the start. */
    undo() { block = null; if (forward.length > began) { const ways = inverse.splice(0); forward.length = began; for (let i = 0; i < ways.length; i += 400) store.commit(ways.slice(i, i + 400), { label, origin: 'claude', undoable: false }); } for (; back > 0; back -= 1) store.redo(); },
  };
}

/* ---------------- Looking at what came of it ---------------- */

/** Whether an empty answer may simply be true: "any new mail?", "tell me when they post". */
const MAY_BE_NONE = /\b(?:any|anything|anyone|anybody|is there|are there|did|does|has|have|whether|if|new|unread|open|due|overdue|left|missing|today|tonight|errors?|whenever|tell me when|let me know|notify|alert)\b/i;
/** Why a source gave nothing, from the sentence the board shows. Claude is told only the kind: the sentence itself may hold words of a page. */
const TROUBLE = [
  ['limit', /usage limit|plan is used up|under your limit|Claude is not signed in/i, ''], // nothing Claude could repair
  ['not allowed', /may not look|turn on\b|on a mac$/i, 'the board may not look at apps yet'],
  ['signed out', /\b(?:sign|log)(?:ged|ed|ing)?[ -]?(?:in|out)\b/i, 'it asks to sign in there'],
  ['not there', /not open|no window|no browser|private window|no app called|not on this|not installed|was closed|is closed|older one|never (?:reads|presses)|not a browser|not connected/i, 'that app or source cannot be read here'],
  ['slow', /too long|too slowly|still loading|could not (?:be )?read|went to another page/i, 'it took too long or could not be read'],
  ['not found', /./, 'the answer is not there'],
];
const HELPS = /\b(?:say|check|open|press|sign|run|try|install|choose|leave|wait|get it)\b/i;
const NUMBER_WORDS = (key) => key.replace(/([a-z\d])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\d]+/u).filter((w) => w.length > 2);
/** A number by its name, for a null in the example: that is how Claude writes what may be missing, a price as well as a place. */
const COUNTS = /^(?:prices?|costs?|amount|total|count|score|points|percent|pct|share|rate|temp|temperature|usd|eur|gbp|used|left|balance|number|rank|size|weight|speed|minutes|hours)$/;
const alike = (a, b) => a === b || (Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)));
/** The person's own word for a part of the data: "prices" for priceUSD. */
const wordFor = (key, wish) => (wish.toLowerCase().match(/[\p{L}\d]+/gu) || []).find((w) => NUMBER_WORDS(key).some((k) => alike(k, w)));

/** Goes through all values an example stands for at once: the lists with how long they are, and each part with how often it is missing. */
function partsOf(values, example, key = '') {
  if (Array.isArray(example)) { const rows = values.flatMap((v) => (Array.isArray(v) ? v : [])); return { list: rows.length, of: example.length ? partsOf(rows, example[0], key) : { all: rows.length, none: 0, kind: 'values', key } }; }
  if (example && typeof example === 'object') return { parts: Object.entries(example).map(([k, x]) => [k, partsOf(values.map((v) => v?.[k]), x, k)]) };
  return { key, all: values.length, none: values.filter((v) => v === null || v === undefined || v === '').length, kind: example === null ? (typeof values.find((v) => v ?? false) === 'number' || NUMBER_WORDS(key).some((w) => COUNTS.test(w)) ? 'number' : 'text') : { number: 'number', boolean: 'yes or no' }[typeof example] || 'text' };
}
const leaves = (p) => (p.parts ? p.parts.flatMap(([, x]) => leaves(x)) : p.of ? leaves(p.of) : [p]);
const rows = (p) => (p.parts ? p.parts.flatMap(([, x]) => rows(x)) : p.of ? leaves(p.of) : []);
const lists = (p) => (p.parts ? p.parts.flatMap(([, x]) => lists(x)) : p.of ? [p.list] : []);
/** What came back without one word of it. The one who draws never sees the data: a page or a message could tell it what to do. */
const outline = (p) => (p.parts ? `{${p.parts.map(([k, x]) => `${k}: ${outline(x)}`).join(', ')}}` : p.of ? (p.list ? `${p.list} rows of ${outline(p.of)}` : 'an empty list') : !p.none ? p.kind : p.none === p.all ? 'missing' : `${p.kind}, missing in ${p.none} of ${p.all}`);

/**
 * What is wrong with something a drawing reads, or null. `say` is said while it is repaired, `why` when it cannot be, `told` goes to Claude.
 * `mend`: Claude can do something about it. `again`: reading it once more may be enough.
 */
export function faultOf(feed, value, wish = '', { canLook = false } = {}) {
  const where = feed.from === 'web' ? 'the web' : value?.name || feed.app || feed.from; const its = { feed, where };
  if (value?.state === 'failed') {
    const error = String(value.error || '').replace(/[.\s]*$/, '.'); const [kind, , told] = TROUBLE.find(([, rx]) => rx.test(error));
    // Named by the person: then it is that app and no other. What is their own is not asked of the web.
    const named = feed.from === 'screen' && !/browser/i.test(feed.app) && wish.toLowerCase().includes(String(feed.app).toLowerCase());
    const elsewhere = !named && ((feed.from !== 'screen' && canLook) || (feed.from !== 'web' && !PERSONAL.test(`${wish} ${feed.ask}`)));
    return { ...its, kind, again: kind === 'slow', mend: kind === 'limit' ? false : ['slow', 'not found'].includes(kind) || elsewhere, told,
      say: `${kind === 'not found' ? `It was not found ${where === 'the web' ? 'on the web' : `in ${where}`}` : `${upperFirst(where)} could not be read`}, trying another way.`, why: kind === 'limit' || HELPS.test(error) ? error : `${error} Say which app or site has it, such as "look in my browser".` };
  }
  if (value?.state !== 'ready' || LOCAL[feed.from] || ['session', 'board'].includes(feed.from)) return null;
  const example = jsonIn(feed.shape); const got = partsOf([value.data], example ?? (Array.isArray(value.data) ? [] : null)); const each = leaves(got); const long = lists(got);
  const came = outline(got); const missing = (what) => ({ ...its, came, mend: true, why: `${upperFirst(where)} had no ${what}. Say which app or site has ${/s$/.test(what) ? 'them' : 'it'}.` });
  if (long.length ? long.every((n) => !n) : each.every((p) => p.none === p.all)) return feed.from !== 'web' && feed.from !== 'screen' ? null : MAY_BE_NONE.test(wish) ? null : { ...missing('answer to that'), kind: 'empty', told: 'nothing came back', say: `Nothing came back from ${where}, looking somewhere else.` };
  // What they asked for by name, or every number there should be. Beside a list with rows in it, one thing more or less is no fault.
  const gone = each.filter((p) => p.all && p.none === p.all); const numbers = (long.some(Boolean) ? rows(got) : each).filter((p) => p.kind === 'number'); const word = !MAY_BE_NONE.test(wish) && gone.map((p) => wordFor(p.key, wish)).find(Boolean);
  const holes = each.reduce((n, p) => n + p.none, 0) / Math.max(1, each.reduce((n, p) => n + p.all, 0));
  const lacks = Boolean(word) || (numbers.length > 0 && numbers.every((p) => gone.includes(p))); if (!lacks && !(holes > 0.5)) return null;
  return { ...missing(word || 'figures for that'), kind: 'gaps', lacks, told: gone.length ? `${gone.map((p) => `"${p.key}"`).slice(0, 6).join(', ')} came back empty` : 'most of it came back empty', say: `${feed.from === 'web' ? 'That page' : upperFirst(where)} had no ${word || 'figures for that'}, looking somewhere else.` };
}

// Words of a browser about a script. Any other word in such a message is kept only when the script itself holds it: it may come from the data.
const ENGINE = new Set('a access after an and argument arguments array assignment at be before body by call called can cannot cant circular constant constructor convert could create defined does draw empty error evaluating exceeded execute expected failed find for from function has identifier in index initialization initialized instance integer invalid is it iterable iterator json length list match maximum method missing must nan no node not nothing null number object objects of on or parameter parse position properties property provided range read reading readonly regular resolve set size stack string such supported syntax than the there this time to token type undefined unexpected value values variable was with'.split(' '));
export const plainMistake = (message, html) => String(message || '').slice(0, 300).replace(/[\p{L}_$][\p{L}\p{N}_$]*/gu, (word) => (ENGINE.has(word.toLowerCase()) || word.length < 3 || /^[A-Z][a-z]+Error$/.test(word) || new RegExp(`(?<![\\w$])${word.replace(/\$/g, '\\$&')}(?![\\w$])`, 'u').test(html) ? word : '…')).replace(/\d{3,}/g, '…').replace(/(?:…[\s,.;:'"]*){2,}/g, '… ').trim();

/* ---------------- Running claude ---------------- */

const runnable = (file) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } };
export function findClaude(env = process.env) {
  // MANIFEST_PLACES stands in for the usual places, as in `findTool`: empty in the tests, so that none reaches the Claude of whoever runs them.
  const usual = env.MANIFEST_PLACES === undefined ? [join(env.HOME || homedir(), '.local', 'bin'), join(env.HOME || homedir(), '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'] : env.MANIFEST_PLACES.split(delimiter).filter(Boolean);
  const places = [...String(env.PATH || '').split(delimiter).filter(Boolean), ...usual];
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
  if (/not logged in|\/login|invalid api key|invalid (?:x-)?api|authentication|unauthori[sz]ed|oauth|token (?:has )?expired|\b401\b/i.test(t)) return 'Claude is not signed in. Press Sign in, then try again.';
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

/** Something true to say before Claude's first word: which app or drawing the request names. */
function opening(prompt, items, apps) {
  const open = (apps.find((a) => a.id === 'screen')?.open || []).map((name) => ({ name: name.replace(/ \(their browser\)$/, '') }));
  const app = appIn(prompt, open); if (app) return `Working out where that is in ${app.name}.`;
  return items.length === 1 && items[0].type === 'visual' ? `Looking at ${called(items[0])} first.` : '';
}
const pause = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const ended = (text) => (/[.!?"”]$/.test(text) ? text : `${text}.`);
const numbersOf = (board) => Object.fromEntries(board.order.map((id) => board.items[id]).filter((i) => i.n).map((i) => [i.n, i.id]));
/** Whether the numbers in a sentence of the board still mean the things they meant then. */
const BEGAN = 'Began to work in';
const inApp = (act) => act.action === 'hands';
const goesOn = (work) => ['waiting', 'working', 'asking'].includes(work.state);
const tight = (text) => String(text || '').replace(/\s+/g, ' ').trim();
/** How something in an app stands, for the conversation. Nothing may sound done that is not. */
const wentIn = ({ app, task, state, say, question }) => { const words = tight(say).replace(/\.$/, ''); return state === 'asking' ? `in ${app}, not done yet, waiting for their yes: ${question}` : goesOn({ state }) ? `in ${app}, still at it, not done yet: ${task}` : `in ${app}, ${state === 'failed' ? 'it did NOT work: ' : state === 'stopped' ? 'stopped before it was done: ' : ''}${words}`; };
const stillSo = (say, then, board) => (say.match(/\d+/g) || []).every((n) => !then[n] || board.items[then[n]]?.n === Number(n));
/** What only the full instruction can make. In a short answer it means that the request was more than a change. */
const DRAWS = new Set(['draw', 'visual', 'drawing', 'feed', 'video', 'save', 'swarm', 'text', 'shape']);

export function createAI({ store, sessions, dataDir, broadcast = () => {}, port, timeoutMs = TIMEOUT_MS, feeds = null, watched = () => true, needs = () => {}, memory = null, sites = () => 'board', opens = () => ({}), glances = () => new Map() }) {
  const visuals = createVisuals({ dataDir, port });
  const room = join(dataDir, 'claude-runs-here'); // an empty folder, so no project instructions are read
  mkdirSync(room, { recursive: true });
  const jobs = new Map();     // id -> job
  const talk = [];            // the last exchanges: { at, asked, job } or, done without Claude, { at, asked, did, items }. What was said before the last start comes from server/memory.mjs
  for (const e of memory?.thread.slice(-TALK) || []) talk.push({ at: e.at, asked: e.asked, did: e.did, said: e.say, items: e.items, told: [] });
  const talked = () => broadcast('talk', { at: Date.now() });
  const children = new Set();
  let stopped = false;

  const view = ({ id, prompt, state, say, error, at, startedAt, endedAt, items, written, changed, rev, looking, short, acts }) => ({ id, prompt, state, say, ...(error ? { error } : {}), at: looking ? null : at, startedAt, ...(endedAt ? { endedAt } : {}), items: [...items], written, ...(changed && { changed }), ...(rev && { rev }), ...(short && { quick: true }), ...(acts?.length && endedAt && { acts }) });
  function tell(job, now = false) {
    const send = () => { clearTimeout(job.timer); job.timer = null; job.sentAt = Date.now(); broadcast('job', view(job)); };
    const wait = SEND_EVERY_MS - (Date.now() - (job.sentAt || 0));
    if (now || wait <= 0) send(); else if (!job.timer) job.timer = setTimeout(send, wait);
  }
  const says = (job, say) => { if (job.say === say) return; job.say = say; tell(job); };
  const over = (job) => job.endedAt !== undefined;
  function prune() {
    const done = [...jobs.values()].filter(over).sort((a, b) => b.endedAt - a.endedAt);
    done.forEach((job, i) => { if (i >= KEEP_JOBS || Date.now() - job.endedAt > KEEP_MS) jobs.delete(job.id); });
  }

  function info() {
    const available = Boolean(findClaude());
    return { available, ...(available ? {} : { reason: 'Claude is not on this Mac yet. Press Install Claude, then try again.' }), models: MODELS, defaultModel: DEFAULT_MODEL };
  }
  const apps = () => (feeds ? feeds.sources().list : []);
  const itemsOf = (ids) => ids.map((id) => store.board.items[id]).filter(Boolean);

  function start(request = {}) {
    const ids = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === 'string' && store.board.items[id]).slice(0, 200) : []);
    const box = request.viewport; const isBox = box && ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(box[key])) && box.w > 0 && box.h > 0;
    const job = {
      holds: request.holds === true, // windows of other apps can lie on the board of whoever asks
      id: `j_${randomBytes(8).toString('hex')}`, prompt: String(request.prompt || '').trim().slice(0, 8000), state: 'thinking', say: '', at: null, startedAt: Date.now(), items: [], written: 0,
      targets: ids(request.targets), selection: ids(request.selection), viewport: isBox ? { x: box.x, y: box.y, w: box.w, h: box.h, ...(box.scale > 0 && { scale: box.scale }), ...(['x', 'y', 'w', 'h'].every((key) => Number.isFinite(box.clear?.[key])) && { clear: { x: box.clear.x, y: box.clear.y, w: box.clear.w, h: box.clear.h } }) } : null,
      model: MODELS.some((m) => m.id === request.model) ? request.model : DEFAULT_MODEL,
      numbers: Object.fromEntries(Object.values(store.board.items).filter((i) => i.n).map((i) => [i.id, i.n])),
      found: request.found && typeof request.found.text === 'string' ? { app: String(request.found.app || 'the app').slice(0, 60), text: request.found.text.slice(0, 6000) } : null,
      heard: Array.isArray(request.heard) ? request.heard.filter((t) => typeof t === 'string' && t.trim()).map((t) => t.trim().slice(0, 400)).slice(0, 5) : null, made: new Map(), mends: 0, line: '', notes: [], deeds: [],
    };
    job.short = aboutBoard(job.prompt, { board: store.board, targets: job.targets });
    // What the page did by itself since, such as going to a chart: "make it easier to read" is about that.
    for (const one of Array.isArray(request.since) ? request.since.slice(-4) : []) if (typeof one?.said === 'string') heard({ said: one.said, did: String(one.did || 'done'), ids: ids(one.ids) });
    jobs.set(job.id, job);
    if (!job.prompt) end(job, 'failed', { error: 'Say what to draw.' });
    else if (!findClaude()) { needs('claude'); end(job, 'failed', { error: info().reason }); }
    else {
      const named = [...new Set([...job.targets, ...mentioned(job.prompt, store.board)])]; handOver(job.prompt, [...new Set([...named, ...job.selection])]);
      // Something may be selected only because it was the last one touched.
      job.opening = job.short ? '' : opening(job.prompt, itemsOf(named.length || !pointsBack(job.prompt) ? named : job.selection), apps()); job.say = lanes[laneOf(job)].running >= AT_ONCE ? 'Waiting for another drawing to finish.' : job.opening;
      remember({ asked: job.prompt, job }); tell(job, true); work(job).catch((error) => { console.error('Drawing failed:', error); end(job, 'failed', { error: 'Something went wrong on the board while drawing. Try again.' }); });
    }
    prune();
    return view(job);
  }

  function end(job, state, { say, error } = {}) {
    if (over(job)) return;
    clearTimeout(job.deadline);
    Object.assign(job, { state, endedAt: Date.now(), looking: false });
    if (say !== undefined) job.say = say;
    if (error) job.error = error;
    tell(job, true); prune(); const entry = talk.find((e) => e.job === job); if (entry && state === 'done' && !job.acts?.some(inApp)) keep(entry); if (entry) talked(); // what goes on in an app is kept once it is known how it went
  }

  /* ---- What was said before: "do the same for Discord" ---- */
  function remember(entry) { talk.push({ at: Date.now(), ...entry }); if (talk.length > TALK + 1) talk.shift(); talked(); } // the newest is the request itself
  /** Something said and done without Claude. One sentence can come in several changes. */
  function heard({ said, did = '', ops = [], ids: seen = null } = {}) {
    const asked = String(said || '').trim().slice(0, 400); if (!asked) return; const last = talk.at(-1);
    // What only made room for it is not what they were talking about.
    const meant = ops.filter((o) => o.op !== 'update' || Object.keys(o.patch).some((key) => key !== 'x' && key !== 'y')); const all = (meant.length ? meant : ops).flatMap((o) => o.id || o.item?.id || []);
    const now = String(did).slice(0, 300).trim(); const said_ = new Set(now.match(/\d+/g)?.map(Number)); const by = all.filter((id) => said_.has(store.board.items[id]?.n)); const ids = seen ? seen.filter((id) => store.board.items[id]) : meant.length || !by.length ? all : by;
    if (last && !last.job && last.asked === asked && Date.now() - last.at < 5000) { last.items = [...new Set([...last.items, ...ids])]; if (now) last.told.push(now); } else remember({ asked, did: now, items: ids, told: now ? [now] : [] }); talk.at(-1).then = numbersOf(store.board); keep(talk.at(-1));
  }
  /** Something the board does in one of their apps (server/hands.mjs). It is a part of the conversation from the moment it begins, and how it went comes into the
      same place: whoever goes on about it has to know whether it still runs, is done or did not work. `said` comes once, with their words. */
  function works(work, said = null) {
    const { id, app, task, state, say, question = null } = work; const now = { id, app, task, state, say, question }; const runs = goesOn(now);
    if (said !== null) {
      const asked = String(said || task).trim().slice(0, 400); const same = talk.findLast((e) => tight(e.asked).slice(0, 400) === tight(asked)); const last = talk.at(-1); const open = same && (same.job ? (same.job.acts || []).filter(inApp).length > (same.works?.length || 0) : same === last && Date.now() - same.at < 5000);
      if (!open) remember({ asked, did: '', items: [], told: [], then: numbersOf(store.board) }); const entry = open ? same : talk.at(-1); entry.works = [...(entry.works || []), now]; talked(); return;
    }
    for (const entry of talk) { const i = entry.works?.findIndex((w) => w.id === id) ?? -1; if (i < 0) continue; const was = entry.works[i]; entry.works[i] = now; if (was.state !== state) talked(); if (!runs && goesOn(was) && !entry.works.some(goesOn)) keep(entry); }
  }
  /** For another day: their words, and what came of it by name, since the numbers will be others then. */
  function keep(entry) {
    if (!memory) return; const { job } = entry; const ids = job ? [...new Set(job.deeds.flatMap((d) => d.items.map((i) => i.id)))] : entry.items; const names = ids.map((id) => store.board.items[id]).filter(Boolean).slice(0, 3).map(called);
    memory.log({ at: entry.at, asked: entry.asked, did: names.length ? `${job ? '' : 'done, '}with ${list(names)}` : job ? '' : 'done', say: [entry.works ? '' : job ? job.said || job.say : '', ...(entry.told || []), ...(entry.works || []).map((w) => `In ${w.app}: ${w.say}`)].filter(Boolean).join('. '), items: ids });
  }
  /** The conversation as Claude is told it: the person's own words, what the board did by name and number, and what Claude answered. */
  function before(job, board) {
    const { byId } = handles(board); const one = ({ id, name }) => (board.items[id] ? `${byId.get(id) || ''} ${name}`.trim() : `${name} (no longer on the board)`);
    const at = talk.findIndex((e) => e.job === job);
    return talk.slice(0, at < 0 ? talk.length : at).slice(-TALK).map((e) => {
      const deeds = e.job ? e.job.deeds : [{ how: 'done at once, with', items: e.items.filter((id) => board.items[id]).map((id) => ({ id, name: called(board.items[id]) })) }].filter((d) => d.items.length);
      // In the board's own words it is known how as well: "at the right edge of 3".
      const { told = [], then = {} } = e.job || e; const own = told.map((t) => (typeof t === 'string' ? t : t.say).replace(/\.$/, '')).filter((say) => stillSo(say, then, board) && !(e.works && say.startsWith(BEGAN))).slice(0, 4).join('. ');
      const did = [deeds.map(({ how, items }) => `${how} ${items.length > 4 ? `${items.length} items` : list(items.map(one))}`).join(', '), own].filter(Boolean).join(': ');
      const how = !e.job ? (did ? '' : own) : !over(e.job) ? (did ? '' : 'still being drawn') : e.job.state === 'cancelled' ? 'they stopped it' : e.job.state === 'failed' ? 'it did not work out' : '';
      // What Claude said, unless the deeds say the same already.
      const answer = e.job ? (over(e.job) ? e.job.said || (e.job.state === 'done' ? e.job.say : '') : '') : e.said || '';
      const apps = (e.works || []).map(wentIn);
      return { at: e.at, asked: e.asked, did: [[did, how].filter(Boolean).join(', '), ...apps].filter(Boolean).join('; ') || (answer ? '' : e.did && !e.job ? e.did : 'nothing on the board changed'), ...(answer && answer.replace(/\.$/, '') !== own && { said: answer }), items: [...new Set([...deeds.flatMap((d) => d.items.map((i) => i.id)), ...(e.job?.acts || []).flatMap((a) => a.args?.ids || []).filter((id) => board.items[id])])] };
    });
  }
  /** The conversation of now, for whoever wants to read it: what was asked, and what the board answered. */
  function thread() {
    const here = before(null, store.board); const live = talk.map((e, i) => ({ at: e.at, asked: e.asked, items: here[i].items.filter((id) => store.board.items[id]), say: [e.job ? (over(e.job) && !(e.works && !here[i].items.length) ? e.job.error || e.job.say || e.job.said || '' : '') : e.said || e.told.join('. ') || e.did || '', ...(e.works || []).filter((w) => !goesOn(w)).map((w) => `In ${w.app}: ${w.say}`)].filter(Boolean).join(' '), state: (e.job && !over(e.job)) || e.works?.some(goesOn) ? 'working' : e.job?.state === 'failed' || e.works?.some((w) => w.state === 'failed') ? 'failed' : 'done' }));
    const known = new Set(live.map((e) => e.at)); const older = (memory?.thread || []).filter((e) => !known.has(e.at) && e.at < (live[0]?.at ?? Infinity)).map((e) => ({ at: e.at, asked: e.asked, say: e.say || e.did, items: e.items.filter((id) => store.board.items[id]), state: 'done' }));
    return [...older, ...live].slice(-200);
  }
  /** The person goes on about a drawing that is still being looked at. It is theirs then, and Claude's own repairs would only get in the way. */
  function handOver(prompt, about) {
    const back = !about.length && pointsBack(prompt) && talk.at(-1)?.job;
    for (const job of jobs.values()) if (job === back || job.items.some((id) => about.includes(id))) { job.theirs = true; if (job.mending) { job.stopping = 'theirs'; kill(job.child); } }
  }

  /* ---- One claude started ahead for each of the two instructions. It has read nothing, so it costs nothing until a request is written to it. ---- */
  const ahead = new Map(); let awake = false; let model = DEFAULT_MODEL; const LANES = ['act', 'draw'];
  const alive = (child) => Boolean(child) && child.exitCode === null && child.signalCode === null;
  function kill(child) {
    if (!alive(child)) return;
    child.kill('SIGTERM');
    setTimeout(() => { if (alive(child)) child.kill('SIGKILL'); }, 1500).unref();
  }
  const laneOf = (job) => (job.short ? 'act' : 'draw'); const modelIn = (lane, own = model) => (lane === 'act' ? QUICK : own);
  function begin(lane, which, early) {
    const child = spawn(findClaude(), ['-p', ...(early ? ['--input-format', 'stream-json'] : []), '--output-format', 'stream-json', '--include-partial-messages', '--verbose', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', lane === 'act' ? ACT : SYSTEM, '--model', which], { cwd: room, env: { ...cleanEnv(), ...(lane !== 'act' ? THINKING[which] : HOW_LONG === '0' ? NO_THINKING : { CLAUDE_CODE_EFFORT_LEVEL: HOW_LONG }) }, stdio: ['pipe', 'pipe', 'pipe'] });
    children.add(child); child.on('close', () => children.delete(child)); child.stdin.on('error', () => {}); // it may already be gone; its exit says why
    return child;
  }
  const letGo = (lane) => { const was = ahead.get(lane); ahead.delete(lane); if (was) was.child.kill('SIGKILL'); };
  function standBy() {
    for (const lane of LANES) {
      const was = ahead.get(lane); if (was && (was.model !== modelIn(lane) || Date.now() - was.at > AHEAD_MOST_MS || !watched())) letGo(lane);
      if (ahead.has(lane) || stopped || !awake || !watched() || !findClaude()) continue;
      const mine = { child: begin(lane, modelIn(lane), true), model: modelIn(lane), at: Date.now(), hush() {} }; ahead.set(lane, mine);
      for (const out of [mine.child.stdout, mine.child.stderr]) out.on('data', mine.hush);
      mine.gone = () => { if (ahead.get(lane) === mine) ahead.delete(lane); }; mine.child.on('error', mine.gone).on('close', mine.gone);
      mine.child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'ready', request: { subtype: 'initialize' } })}\n`); // so that it loads everything now
    }
  }
  const tick = setInterval(() => { if (ahead.size) standBy(); }, 60_000); tick.unref?.();
  /** Somebody opened the board, so a request may come. */
  function wake() { awake = true; standBy(); }
  function hire(job) {
    const lane = laneOf(job); const which = modelIn(lane, job.model); const waits = ahead.get(lane); const mine = waits?.model === which && alive(waits.child) && Date.now() - waits.at < AHEAD_MOST_MS ? waits : null;
    if (!mine) return { child: begin(lane, which, false), early: false };
    ahead.delete(lane); for (const out of [mine.child.stdout, mine.child.stderr]) out.off('data', mine.hush); mine.child.off('error', mine.gone).off('close', mine.gone);
    return { child: mine.child, early: true };
  }

  /* ---- One turn of Claude ---- */
  // A change of what is there never waits for drawings, which take ten times as long.
  const lanes = { act: { running: 0, line: [] }, draw: { running: 0, line: [] } };
  const slot = (lane) => new Promise((ok) => { const go = () => { lane.running += 1; ok(); }; if (lane.running < AT_ONCE) go(); else lane.line.push(go); });
  const free = (lane) => { lane.running -= 1; lane.line.shift()?.(); };

  /** Writes a request to a claude and reads its answer to the end. Never throws: what went wrong is in the result. */
  function listen(job, { child, early }, message, onText) {
    return new Promise((resolve) => {
      job.child = child; job.leave = () => { finish(null); kill(child); };
      let streamed = false; let whole = ''; let failure = ''; let resetsAt = null; let stderr = ''; let settled = false; let result = false;
      job.deadline = setTimeout(() => { job.stopping = 'timeout'; kill(child); }, timeoutMs);

      function read(textLine) {
        let event;
        try { event = JSON.parse(textLine); } catch { return; } // a stray log line, not ours
        if (event.type === 'stream_event') {
          const delta = event.event && event.event.type === 'content_block_delta' && event.event.delta;
          if (delta && delta.type === 'text_delta' && delta.text) { streamed = true; onText(delta.text); }
        } else if (event.type === 'assistant') {
          const text = ((event.message && event.message.content) || []).filter((part) => part.type === 'text').map((part) => part.text).join('');
          if (event.error || (event.message && event.message.model === '<synthetic>')) failure = `${event.error || ''} ${text}`; else whole += text;
        } else if (event.type === 'rate_limit_event') {
          const limit = event.rate_limit_info || {};
          if (limit.status === 'rejected' && limit.resetsAt) resetsAt = limit.resetsAt * 1000;
        } else if (event.type === 'system' && event.subtype === 'api_retry') {
          if (!streamed) says(job, 'Claude did not answer, trying again.');
        } else if (event.type === 'result') {
          result = true;
          if (event.is_error || (event.subtype && event.subtype !== 'success')) failure = failure || `${event.api_error_status || ''} ${event.result || event.subtype || 'error'}`;
        }
      }
      const decoder = new StringDecoder('utf8'); let rest = '';
      child.stdout.on('data', (chunk) => { const lines = (rest + decoder.write(chunk)).split('\n'); rest = lines.pop(); for (const l of lines) if (l) read(l); if (result) finish(0); });
      child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4000); });
      child.on('error', (error) => { stderr += ` ${error.message}`; finish(null); });
      child.on('close', (code) => { if (rest) read(rest); finish(code); });

      function finish(code) {
        if (settled) return; settled = true;
        clearTimeout(job.deadline); job.child = null;
        if (result) setTimeout(() => kill(child), 3000).unref(); // it has said everything, and is only closing
        const bad = Boolean(job.stopping || failure || (!result && code !== 0));
        if (!streamed && whole && !bad) onText(whole);
        resolve({ bad, streamed, code, failure: (failure || stderr).trim(), resetsAt });
      }

      if (early) child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content: message } })}\n`); else child.stdin.end(message);
    });
  }

  /**
   * What to draw or, with `faults`, what to repair in what was drawn. Resolves to null when nobody waits for it any more.
   * A request about what is there gets the short instruction. { wider: true }: it takes a drawing after all, and nothing was changed.
   */
  /** What Claude took from the person's own words to know next time. */
  function note({ name, body, attrs }) { const text = words(body || attrs.text || '').replace(/\s+/g, ' ').trim(); if (!memory || !text) return; if (name === 'remember') memory.add(text, 'claude'); else { const found = memory.about(text); if (found.length === 1) memory.remove([found[0].id]); } }
  async function turn(job, faults = null) {
    const lane = lanes[laneOf(job)]; await slot(lane);
    try {
      if (over(job) || stopped) return null;
      if (!faults) says(job, job.opening); job.said = '';
      const name = job.prompt.replace(/\s+/g, ' ').slice(0, 80); const seen = faults ? store.board : boardAsSeen(store.board, job.numbers); const quick = job.short && !faults; const said = fitting(before(job, seen), quick ? THREAD.quick : THREAD.whole);
      const of = faults && new Map(faults.map((f) => [f.id, job.made.get(f.id).visualId]));
      const drawing = createDrawing({
        feeds, seen, store, visuals, prompt: job.prompt, label: `Claude, ${name}`, targets: job.targets.length ? job.targets : job.selection, viewport: job.viewport, mend: of && { of, undo: job.undo },
        quick, selection: job.selection, lately: said.at(-1)?.items || [], cards: sessions.list(), where: sites(), opens: { ...opens(), holds: job.holds },
        reserved: () => [...jobs.values()].filter((other) => other !== job && !over(other) && !other.looking && other.at).map((other) => other.at),
        onPlace: ({ x, y, w, h }) => { if (!faults) job.at = { x, y, w, h }; },
      });
      job.since = () => (faults ? null : drawing.firstRev);
      let tags = 0; let whole = false; let wider = false;
      const widen = () => { wider = true; job.leave?.(); };
      const parser = createTagParser((event) => {
        if (wider) return;
        if (quick && DRAWS.has(event.name)) { widen(); return; }
        if (event.name === 'remember' || event.name === 'forget') { if (event.type === 'tag' && event.complete && !faults) note(event); return; }
        if (event.name === 'say') { if (event.type === 'tag') { const line = words(event.body).replace(/\s+/g, ' ').replace(/\bplates? (?=#?\d)/gi, '').slice(0, 1200); if (line) job.said = line; if (line && !quick) job.say = line; } } else {
          if (!quick) job.state = 'drawing';
          if (event.type === 'open') drawing.open(event.attrs);
          // A part cut off by a failure or a stop is not drawn; one that only lacks its end tag is.
          else if ((event.complete || whole) && (tags += 1) <= MAX_TAGS) drawing.tag(event);
          if (quick && drawing.wider) { widen(); return; }
          if (!faults) job.items = [...drawing.items];
        }
        tell(job);
      });
      const known = memory?.forRequest([job.prompt, ...(job.heard || [])].join(' '), { since: said[0]?.at ?? talk.find((e) => e.job === job)?.at, most: quick ? 3 : 6 });
      const common = { memory: known, prompt: job.prompt, found: job.found, readVisual: visuals.read, glances: glances(), values: feeds?.values?.() || {}, heard: job.heard, targets: of ? [...of.keys()] : job.targets, selection: of ? [] : job.selection, viewport: job.viewport, board: seen, sessions: sessions.list(), before: said, macApps: opens().macApps || [], hands: opens().hands };
      const message = quick ? buildAct(common) : buildMessage({ ...common, stats: sessions.stats(), apps: apps(), ...(faults && { mend: { faults, last: job.mends >= MENDS } }) });
      const onText = (text) => { job.written += text.length; parser.push(text); if (!wider) tell(job); };
      if (!quick) model = job.model; const first = hire(job);
      let run = await listen(job, first, message, onText);
      // It waited, and something changed meanwhile: the sign-in, the network. A new one starts from what is true now.
      if (run.bad && first.early && !run.streamed && !job.stopping && !wider) run = await listen(job, { child: begin(laneOf(job), modelIn(laneOf(job), job.model), false), early: false }, message, onText);
      whole = !run.bad; if (!wider) parser.end();
      // Nothing came of it, or this account has no such model: then the full instruction and their own model.
      if (quick && !job.stopping && (wider || (run.bad ? /cannot use that model/.test(plainError(run.failure)) : !drawing.tried && !job.said && !parser.prose))) { drawing.undo(); Object.assign(job, { since: null, items: [], at: null, state: 'thinking' }); return { wider: true }; }
      job.since = null; return { ...run, ...drawing.finish(), said: job.said || (drawing.changed ? '' : parser.prose.replace(/\s+/g, ' ').slice(0, 300)), line: drawing.line, drew: drawing.drew };
    } finally { free(lane); standBy(); }
  }

  /** A request from beginning to end: Claude draws, the board looks at what came of it, and Claude repairs what it can. */
  async function work(job) {
    let done = await turn(job); if (done?.wider) { job.short = false; done = await turn(job); } if (!done) return;
    Object.assign(job, { items: done.items, changed: done.changed, rev: done.rev, undo: done.undo, deeds: done.deeds, told: done.told, then: numbersOf(store.board), acts: done.acts }); know(job, done.made);
    if (!stoppedWell(job, done)) return;
    job.line = done.said || done.changed || done.notes.length ? done.line(done.said) : ''; job.notes = done.notes;
    await follow(job);
  }
  /** False, and the job is over, when Claude did not get to the end. */
  function stoppedWell(job, { bad, failure, resetsAt, code, drew }) {
    const kept = !job.changed ? '' : drew || job.mends ? ' What was drawn so far is on the board. Undo takes it off.' : ' What was changed so far stays. Undo puts it back.';
    if (job.stopping === 'cancel') end(job, 'cancelled', { say: `Stopped.${kept}` });
    else if (job.stopping === 'undo') end(job, 'cancelled', { say: 'Stopped, and what was drawn so far is off the board again.' });
    else if (job.stopping === 'timeout') end(job, 'failed', { error: `That took longer than ${Math.round(timeoutMs / 60_000) || 1} minutes, so it was stopped. Ask for something smaller, then try again.${kept}` });
    else if (bad) { console.error(`Claude stopped (exit ${code}): ${failure.slice(0, 500)}`); const error = plainError(failure, { resetsAt }); if (/^Claude is not signed in/.test(error)) needs('claude'); end(job, 'failed', { error: error + kept }); } else return true;
    return false;
  }

  /* ---- Looking at what came of it ---- */
  /** The drawings of this job that are still as Claude left them. Whatever somebody took off, undid or changed is theirs. */
  const mine = (job) => [...job.made].filter(([id, { visualId }]) => store.board.items[id]?.visualId === visualId).map(([id, one]) => ({ ...one, id, item: store.board.items[id] }));
  const reads = (job) => { const values = feeds?.values?.() || {}; return mine(job).flatMap(({ id, item }) => (item.feeds || []).filter((f) => !isBlank(f)).map((feed) => ({ id, feed, value: values[feed.key] }))); };
  /** Everything that is wrong now: what the script or the page showed first, then what the drawing reads. */
  function faultsOf(job) {
    const canLook = apps().some((a) => a.id === 'screen');
    const own = mine(job).flatMap(({ id, item, visualId, faults }) => faults.map((f) => ({ id, own: true, mend: true, note: f.note, kind: f.kind,
      ...(f.kind === 'unfed' ? { told: `its script waits for ${f.detail}, and no feed brings that`, say: 'The drawing had nothing to read from, finding a source.', why: f.note } : f.kind === 'blank' ? { told: 'it shows nothing at all', say: 'The drawing came out empty, repairing it.', why: `Nothing shows in ${item.n}. Say it another way, or undo it.` }
        : { told: `its script stopped: ${plainMistake(f.detail, visuals.read(visualId) || '')}`, say: 'The drawing stopped on a mistake, repairing it.', why: `The script in ${item.n} has a mistake, so it may stay blank. Say it another way, or undo it.` }) })));
    return [...own, ...reads(job).map(({ id, feed, value }) => { const fault = value && faultOf(feed, value, job.prompt, { canLook }); return fault && { ...fault, id }; }).filter(Boolean)];
  }
  /** Waits until everything it reads has answered. False when it did not in a very long time. */
  async function answered(job) {
    for (const until = Date.now() + LOOK_MOST_MS; !over(job) && !stopped && !job.theirs && !mine(job).some((m) => m.faults.length); await pause(LOOK_EVERY_MS)) {
      const waits = reads(job).filter(({ feed, value }) => value?.state === 'loading' && !(feed.from === 'session' && value.data)); if (!waits.length) return true; if (Date.now() > until) return false;
      const { feed, value } = waits[0]; job.looking = true; says(job, feed.from === 'web' ? 'Looking that up on the web.' : `Reading that in ${value.name || feed.app || feed.from}.`);
    }
    return true;
  }
  async function follow(job) {
    const twice = new Set(); // read once more already
    for (;;) {
      const all = await answered(job); if (over(job) || stopped) return; const faults = faultsOf(job);
      const again = job.theirs ? [] : faults.filter((f) => f.again && !twice.has(f.feed.key));
      if (again.length) { for (const { feed } of again) { twice.add(feed.key); feeds.read(feed, { fresh: true }); } says(job, `${upperFirst(again[0].where)} did not answer, trying once more.`); await pause(LOOK_EVERY_MS); continue; }
      const able = faults.filter((f) => f.mend);
      if (!able.length || job.theirs || job.mends >= MENDS) { conclude(job, faults, all); return; }
      job.mends += 1; job.looking = true; job.mending = true; job.state = 'thinking'; job.say = able[0].say; tell(job, true);
      const done = await turn(job, able); job.mending = false; if (!done || over(job)) return;
      job.changed ||= done.changed;
      if (job.stopping === 'theirs') { job.stopping = null; conclude(job, [], all); return; }
      if (done.bad && !job.stopping) { conclude(job, faults.map((f) => ({ ...f, why: `${f.why} ${plainError(done.failure, done)}` })), all); return; }
      if (!stoppedWell(job, done)) return;
      know(job, done.made);
      // Left as it is, Claude found nothing to repair. What brought nothing stays unmet; what came back thin was all there is.
      const say = done.said ? ended(done.line(done.said)) : ''; const over_ = able.map((f) => f.note); job.notes = [...new Set([...job.notes.filter((n) => !over_.includes(n)), ...done.notes])];
      if (say) job.line = say;
      if (!done.changed) { conclude(job, faultsOf(job).filter((f) => !['empty', 'gaps'].includes(f.kind)), all); return; }
    }
  }
  /** The last word. It is done when there is something to see; otherwise it says why not, and what would help. */
  function conclude(job, faults, all = true) {
    const empty = ({ id, item }) => { const own = faults.filter((f) => f.id === id && (f.kind !== 'gaps' || f.lacks)); return own.length > 0 && (own.some((f) => f.own) || (item.feeds || []).filter((g) => !isBlank(g)).every((g) => own.some((f) => f.feed.key === g.key))); };
    const bare = mine(job).length > 0 && mine(job).every(empty);
    const why = [...new Set(faults.map((f) => f.why))].slice(0, 2).join(' '); const notes = job.notes.filter((n) => !faults.some((f) => f.note === n)); const late = all ? '' : 'It is still being read, and shows as soon as it is there.';
    if (bare) { end(job, 'failed', { error: why }); return; }
    const say = [job.line, ...notes, why, late].filter(Boolean).join(' ');
    if (!say) end(job, 'failed', { error: 'Claude answered without drawing anything. Say it another way, then try again.' }); else end(job, 'done', { say });
  }

  const early = new Map(); // drawing -> what a page saw of it while Claude was still writing the rest
  /** From here on the job knows what it drew, and so what is wrong with it. */
  function know(job, made) { for (const [id, one] of made) { const fault = early.get(one.visualId); if (fault && !one.faults.length) one.faults.push(fault); early.delete(one.visualId); job.made.set(id, one); } }

  /** What a page saw once a drawing was on screen: its script stopped, or there is nothing on it. True when the board takes care of it. */
  function report({ id, visualId, message = '', blank = false } = {}) {
    const fault = () => ({ kind: blank ? 'blank' : 'script', detail: String(message).slice(0, 300), note: '' });
    const job = [...jobs.values()].reverse().find((j) => j.made.get(id)?.visualId === visualId); const one = job?.made.get(id);
    if (!job && store.board.items[id]?.visualId === visualId && [...jobs.values()].some((j) => !over(j) && j.child)) { if (early.size > 50) early.clear(); if (!early.has(visualId)) early.set(visualId, fault()); return true; }
    if (!job || store.board.items[id]?.visualId !== visualId || job.theirs || stopped || one.faults.length) return false;
    if (over(job) && (job.mends >= MENDS || job.state === 'cancelled' || Date.now() - job.endedAt > SOON_MS)) return false;
    one.faults.push(fault());
    if (over(job)) { delete job.endedAt; delete job.error; follow(job).catch((error) => { console.error('Repair failed:', error); end(job, 'failed', { error: 'The board could not repair that drawing. Say it another way, or undo it.' }); }); }
    return true;
  }

  /** Undo while Claude is still drawing means that drawing, and not what the person did before it. It stops, and what it did so far becomes one change:
      the rev of that, for the undo. Nothing when `newest`, the last change that can be undone, came after the drawing began. */
  async function halt(newest) {
    const job = [...jobs.values()].reverse().find((j) => !over(j) && j.child && j.since?.() > newest); if (!job) return undefined;
    job.stopping = 'undo'; kill(job.child); while (!over(job) && !stopped) await pause(10); return job.rev ?? undefined;
  }

  function cancel(id) {
    const job = jobs.get(id);
    if (!job) return { ok: false, say: 'That drawing is no longer running.' };
    if (over(job)) return { ok: false, say: 'That drawing had already finished.', job: view(job) };
    if (!job.child) { end(job, 'cancelled', { say: job.changed ? 'Stopped. What was drawn so far is on the board. Undo takes it off.' : 'Stopped.' }); return { ok: true, say: 'Stopped.', job: view(job) }; }
    job.stopping = 'cancel';
    kill(job.child);
    return { ok: true, say: 'Stopping.', job: view(job) };
  }

  return {
    start, cancel, halt, info, heard, works, report, wake, forgetTalk() { talk.splice(0, talk.length, ...talk.filter((e) => e.job && !over(e.job))); talked(); }, thread,
    jobs: () => { prune(); return [...jobs.values()].map(view); },
    serveVisual: visuals.serve, saveVisual: visuals.save,
    stop() { stopped = true; clearInterval(tick); LANES.forEach(letGo); for (const job of jobs.values()) { clearTimeout(job.timer); clearTimeout(job.deadline); if (job.child) job.stopping = 'cancel'; } for (const child of children) if (alive(child)) child.kill('SIGTERM'); },
  };
}
