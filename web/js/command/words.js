// Reads the words people say: numbers, lists of numbers, names, colours and filler. Pure, no DOM.
import { byNumber, isDrawn, isNumbered } from '../shared/ops.js';

/** Whether a sentence names a place outside the board: their browser, an app that is open or connected, or a website. */
export function elsewhere(text, sources = []) {
  if (/\b(?:my|the|in|on|from) (?:browser|screen|other apps?)\b|\b[\w-]+\.(?:com|org|net|edu|io|tv|co|app|dev)\b/i.test(text)) return true;
  // "Go to Canvas and chart my grades": nobody says that about a card.
  if (/^(?:go (?:to|on|in|into)|open|check|look (?:at|in|on|through)|log ?in to) (?!#?\d)(?!(?:the |my )?(?:cards?|notes?|sessions?|board|table|chart|list|drawing)\b).+? and (?:then )?(?:chart|graph|plot|make|draw|show|list|tell|put|visuali[sz]e|get|pull|check|see|find|count|compare|read)\b/i.test(text)) return true;
  const names = (sources || []).flatMap((s) => (s.id === 'screen' ? (s.open || []).map((n) => n.replace(/ \(.*\)$/, '')) : ['session', 'web', 'mac'].includes(s.id) ? [] : [s.name]));
  const low = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, ' ')} `;
  return names.some((n) => n && low.includes(` ${n.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, ' ').trim()} `));
}

/** Thrown by the grammar when a command is clear but cannot be done. `parse` turns it into {kind:'problem'}. */
export class Problem extends Error {
  constructor(say, tone = 'problem') { super(say); this.tone = tone; }
}

/* ---- Filler ---- */
const LEAD = /^(?:(?:ok(?:ay)?|so|u[mh]+|er+m?|hey|hi|well|now|please|just|alright|all right|and|then|also|manifest|claude|actually|yeah|yes|great|cool|perfect|maybe|go ahead and|(?:can|could|would|will) you|(?:can|could|may) i|(?:can|could) we|i(?: would|'d) like (?:you )?to|i (?:want|need) (?:you )?to|let's|let us|let me)(?=[\s,.!?:;-]|$)[\s,.!?:;-]*)+/i;
const TAIL = /[\s,.!?;:]*(?:(?<=[\s,.!?;:])(?:please|thanks|thank you|now|right now|for me|okay|ok|will you|would you|if you can))?[\s,.!?;:]*$/i;

export const straighten = (text) => String(text ?? '').replace(/[“”„]/g, '"').replace(/[‘’]/g, "'").replace(/→|->/g, ' to ').replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').trim();
export const stripLead = (text) => text.replace(LEAD, '').trim();
export function stripTail(text) {
  let out = text; let before;
  do { before = out; out = out.replace(TAIL, ''); } while (out !== before);
  return out;
}

/* ---- Free text: what a note should say, a label, a name ---- */
/** The user's own words, without the full stop dictation adds and without quotes around the whole. */
export function said(text) {
  let out = text.trim().replace(/(?<=\S)[\s,]+please[.!]?$/i, '').replace(/^[:,]\s*/, '').trim();
  const quoted = out.match(/^(["'])([^]*)\1[.!]?$/);
  if (quoted && !quoted[2].includes(quoted[1])) return quoted[2].trim();
  if (/[^.]\.$/.test(out) && !/[.!?]\s/.test(out)) out = out.slice(0, -1);
  return out.replace(/,$/, '').trim();
}

/* ---- Numbers ---- */
const SMALL = Object.fromEntries('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ').map((w, i) => [w, i]));
const TENS = Object.fromEntries('twenty thirty forty fifty sixty seventy eighty ninety'.split(' ').map((w, i) => [w, (i + 2) * 10]));
TENS.fourty = 40;
// Only read as numbers where a number is the only thing that fits. See `numbersIn`.
const SOUNDS_LIKE = { to: 2, too: 2, for: 4, fore: 4, ate: 8, won: 1 };

/** Reads a number at tokens[i], in digits or words. Returns [value, next index] or null. */
export function numberAt(tokens, i) {
  const word = tokens[i];
  if (word === undefined) return null;
  if (/^\d{1,5}$/.test(word)) return [Number(word), i + 1];
  if ((word === 'a' || SMALL[word] > 0) && tokens[i + 1] === 'hundred') {
    const base = (word === 'a' ? 1 : SMALL[word]) * 100;
    const rest = numberAt(tokens, tokens[i + 2] === 'and' ? i + 3 : i + 2);
    return rest && rest[0] < 100 && !/^\d/.test(tokens[rest[1] - 1]) ? [base + rest[0], rest[1]] : [base, i + 2];
  }
  if (TENS[word]) { const unit = SMALL[tokens[i + 1]]; return unit > 0 && unit < 10 ? [TENS[word] + unit, i + 2] : [TENS[word], i + 1]; }
  return word in SMALL ? [SMALL[word], i + 1] : null;
}
export function wordToNumber(text) {
  const tokens = tokensOf(text); const read = numberAt(tokens, 0);
  return read && read[1] === tokens.length ? read[0] : null;
}
export const NUMBER = `(?:\\d{1,5}|(?:${[...Object.keys(TENS), ...Object.keys(SMALL)].join('|')}|a hundred)(?:[ -](?:hundred|${Object.keys(SMALL).slice(1, 10).join('|')}))?)`;

function tokensOf(text) {
  return text.toLowerCase().replace(/[.!?;:]+$/, '')
    .replace(/(\d)\s*[-–]\s*(?=\d)/g, '$1 to ').replace(/([a-z])-(?=[a-z])/g, '$1 ')
    .replace(/\bno\.?\s*(?=\d)/g, '').replace(/#\s*(?=\d)/g, '').replace(/&/g, ' and ').replace(/,/g, ' , ')
    .split(/\s+/).filter(Boolean);
}

const SEPARATOR = new Set([',', 'and', 'plus']);
const RANGE = new Set(['to', 'through', 'thru', 'until']);
const BEFORE_NUMBER = /^(?:the|both|numbers?|num|items?|cards?|sessions?|agents?|subagents?|notes?|sticky|stickies|box|boxes|circles?|diamonds?|shapes?|texts?|charts?|graphs?|visuals?|diagrams?|drawings?|images?|pictures?|frames?|plates?)$/;

/** "3, 4 and 5", "three to six", "cards 7 and 9". Every word must fit, or the answer is null. */
export function numbersIn(text, { sounds = true, ranges = true } = {}) {
  const tokens = tokensOf(text);
  const edge = (t) => t === undefined || SEPARATOR.has(t);
  if (sounds) tokens.forEach((t, i) => { if (t in SOUNDS_LIKE && (edge(tokens[i - 1]) || BEFORE_NUMBER.test(tokens[i - 1])) && edge(tokens[i + 1])) tokens[i] = String(SOUNDS_LIKE[t]); });
  const out = [];
  let i = 0; let wantItem = true;
  while (i < tokens.length) {
    if (SEPARATOR.has(tokens[i])) { if (!out.length) return null; wantItem = true; i += 1; continue; }
    while (BEFORE_NUMBER.test(tokens[i] || '')) i += 1;
    const first = numberAt(tokens, i);
    if (!first) return null;
    let [value, next] = first;
    if (ranges && RANGE.has(tokens[next])) {
      let j = next + 1;
      while (BEFORE_NUMBER.test(tokens[j] || '')) j += 1;
      const last = numberAt(tokens, j);
      if (!last || last[0] < value || last[0] - value > 500) return null;
      for (; value < last[0]; value += 1) out.push(value);
      next = last[1];
    }
    out.push(value); i = next; wantItem = false;
  }
  return wantItem ? null : [...new Set(out)];
}

/* ---- Colours ---- */
const COLOR_WORDS = { red: 'red', green: 'green', blue: 'cobalt', cobalt: 'cobalt', navy: 'cobalt', amber: 'amber', yellow: 'amber', orange: 'amber', gold: 'amber', black: 'ink', white: 'paper', grey: 'paper', gray: 'paper', plain: 'paper' };
const OTHER_COLORS = ['purple', 'violet', 'pink', 'brown', 'teal', 'turquoise', 'cyan', 'magenta', 'lime', 'beige', 'maroon', 'silver', 'lilac', 'indigo'];
export const COLOR = `(?:(?:dark |light |bright )?(?:${[...Object.keys(COLOR_WORDS), ...OTHER_COLORS].join('|')}))`;
export const BOARD_COLOR = `(?:${Object.keys(COLOR_WORDS).join('|')})`;
/** A spoken colour to {token, word}. A colour the board does not have is a problem, not a guess. */
export function colorOf(text) {
  if (!text) return null;
  const word = text.trim().toLowerCase().replace(/^(?:dark|light|bright) /, '');
  if (COLOR_WORDS[word]) return { token: COLOR_WORDS[word], word };
  if (OTHER_COLORS.includes(word)) throw new Problem(`The board has no ${word}. It has red, green, blue, amber, black and white.`);
  return null;
}

/* ---- Kinds of item ---- */
const KINDS = [
  ['sticky notes?|stickies|sticky|post-?its?|notes?', 'note', (i) => i.type === 'note'],
  ['session cards?|sessions?', 'session', (i) => i.type === 'session'],
  ['subagents?|sub-?agents?|sub agents?|agent cards?|agents?', 'agent', (i) => i.type === 'agent'],
  ['boxes|box|rectangles?|squares?', 'box', (i) => i.type === 'shape' && i.shape === 'rect'],
  ['circles?|ovals?|ellipses?', 'circle', (i) => i.type === 'shape' && i.shape === 'ellipse'],
  ['diamonds?', 'diamond', (i) => i.type === 'shape' && i.shape === 'diamond'],
  ['shapes?', 'shape', (i) => i.type === 'shape'],
  ['texts?|headings?|titles?', 'text', (i) => i.type === 'text'],
  ['arrows?|lines?|connections?|connectors?|links?', 'arrow', (i) => i.type === 'arrow'],
  ['pen strokes?|pen marks?|scribbles?|doodles?|ink', 'pen mark', (i) => i.type === 'ink'],
  ['charts?|graphs?|visuals?|diagrams?|visualizations?|visualisations?', 'drawing', (i) => i.type === 'visual'],
  ['images?|pictures?|photos?|screenshots?', 'picture', (i) => i.type === 'image'],
  ['frames?|groups?', 'frame', (i) => i.type === 'frame'],
  ['cards?', 'card', (i) => i.type === 'session' || i.type === 'agent'],
  ['items?|things?|ones?', 'item', () => true],
].map(([words, name, test]) => ({ re: new RegExp(`^(?:${words})$`), name, test }));
const PLURAL = /(?:s|stickies|ink)$/;
const kindOf = (word) => KINDS.find((k) => k.re.test(word)) || null;

export const STATES = { working: 'working', running: 'working', active: 'working', busy: 'working', waiting: 'waiting', blocked: 'waiting', stuck: 'waiting', idle: 'idle', quiet: 'idle', ended: 'ended', finished: 'ended', closed: 'ended', stopped: 'ended', done: 'ended', dead: 'ended', old: 'ended' };
export const STATE_WORD = Object.keys(STATES).join('|');
/** A card whose session is no longer listed has ended. */
export const stateOf = (item, sessions) => sessions.find((s) => s.id === item.sessionId)?.state || 'ended';

const PRONOUN = /^(?:this|it|that|these|those|them|both|both of (?:them|these|those)|all of (?:these|those|them)|(?:the |my |this )?(?:current )?selection|(?:the )?selected (?:items?|things?|ones?|cards?|notes?)|(?:what(?:'s| is)|everything|all) selected|(?:this|that) (?:one|card|note|item|box|chart|session|frame|shape|text|drawing|picture)|(?:these|those) (?:ones|cards|notes|items|boxes|charts|sessions|things|shapes|two|three|four))$/;
const EVERYTHING = /^(?:everything|all|all of it|all (?:the )?(?:items|things)|everything on (?:the|this) board|the (?:whole )?board|the lot)$/;

/** Titles come from Claude Code, so a session is found by its title, project or branch. */
export const wordsOfItem = (item, sessions) => {
  if (item.type === 'session') { const s = sessions.find((x) => x.id === item.sessionId); return s ? [s.title, s.project, s.branch].filter(Boolean).join(' ') : ''; }
  return [item.text, item.title, item.label].filter(Boolean).join(' ');
};
export const fold = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const SKIP = new Set('a an the my of for in on to about with that which called named titled saying is are and'.split(' '));
export const keywords = (text) => fold(text).split(' ').filter((w) => w && !SKIP.has(w));
/** True when every keyword starts a word of the text. */
export function mentions(text, words) {
  const have = fold(text).split(' ');
  return words.length > 0 && words.every((w) => have.some((h) => h === w || (w.length > 2 && h.startsWith(w))));
}

/** Everything a person can see on the board. Scenes are saved views, not things. */
export const seen = (board) => board.order.map((id) => board.items[id]).filter((i) => isDrawn(i.type));
const listOf = (ctx) => seen(ctx.board);
const VAGUE = /^(?:new|first|next|other|same|big|small|right|left|top|bottom|middle|whole|entire|different|single|second|third|main)$/;

/**
 * Turns a spoken reference into items: numbers, "this", "all notes", "ended sessions", "the parser session".
 * Returns { ids, kind? } where kind is a plain name when the phrase named one kind, or null when the words are not a reference.
 * Throws Problem for an unknown number, an empty selection, or a name that fits two things.
 */
export function refs(phrase, ctx, options = {}) {
  const text = phrase.trim().toLowerCase().replace(/[.!?,;:]+$/, '').replace(/\s+/g, ' ');
  if (!text) return null;
  if (PRONOUN.test(text)) {
    const live = (ids) => (ids || []).filter((id) => ctx.board.items[id]);
    const ids = live(ctx.selection).length ? live(ctx.selection) : live(ctx.recent);
    if (!ids.length) throw new Problem('Nothing is selected. Say which one by the number on its plate.');
    return { ids };
  }
  if (EVERYTHING.test(text)) return options.everything === false ? null : { ids: listOf(ctx).map((i) => i.id), everything: true };

  const numbers = numbersIn(text, options);
  if (numbers) return { ids: idsOfNumbers(numbers, ctx) };

  const many = text.match(new RegExp(`^(?:(?:all|every|each)(?: of)? )?(?:the |my |those |these )?(?:(${STATE_WORD}) |(${COLOR}) )?(.+)$`));
  const kind = many && kindOf(many[3]);
  const sweeping = /^(?:all|every|each)\b/.test(text);
  if (kind && (sweeping || PLURAL.test(many[3]))) {
    const color = many[2] ? colorOf(many[2]) : null;
    const found = listOf(ctx).filter((i) => kind.test(i) && (!color || i.color === color.token) && (!many[1] || ((i.type === 'session') && stateOf(i, ctx.sessions) === STATES[many[1]])));
    const name = [many[1], color?.word, kind.name].filter(Boolean).join(' ');
    if (many[1] && !['session', 'card'].includes(kind.name)) return null;
    if (!found.length && name === 'card' && listOf(ctx).some((i) => i.n)) return { ids: listOf(ctx).filter((i) => i.n).map((i) => i.id) }; // no session cards: people mean what is there
    if (!found.length) throw new Problem(`There are no ${plural(name)} on the board`);
    return { ids: found.map((i) => i.id), kind: name };
  }

  const one = oneNamed(text, ctx);
  if (one) return { ids: [one.id] };

  // "3 and the red note": each side has to be a reference by itself.
  if (/ and |, /.test(text)) {
    const sides = text.split(/,? and |, /).filter(Boolean);
    if (sides.length > 1 && sides.length < 12) {
      const parts = sides.map((side) => refs(side, ctx, options));
      if (parts.every(Boolean)) return { ids: [...new Set(parts.flatMap((p) => p.ids))] };
    }
  }
  return null;
}

/** "the note", "the red box", "the last note", "the parser session", "the note about billing": only when exactly one thing fits. */
function oneNamed(text, ctx) {
  const about = text.match(/^(?:the |my )?(\S+)(?: that's| that is)? (?:called|named|titled|labelled|labeled|about|saying|that says) (.+)$/);
  const plain = !about && text.match(/^(?:the |my )(?:(.+) )?(\S+)$/);
  const kind = kindOf(about ? about[1] : plain ? plain[2] : '');
  if (!kind) return null;
  const all = listOf(ctx).filter(kind.test);
  const name = about ? about[2] : plain[1];
  let found;
  if (!name) found = all;
  else if (/^(?:last|latest|newest|most recent)$/.test(name)) found = all.length ? [all.reduce((a, b) => ((b.createdAt || 0) >= (a.createdAt || 0) ? b : a))] : [];
  else if (VAGUE.test(name)) return null;
  else {
    const color = !about && new RegExp(`^${COLOR}$`).test(name) ? colorOf(name) : null;
    const words = keywords(name);
    found = color ? all.filter((i) => i.color === color.token) : all.filter((i) => mentions(wordsOfItem(i, ctx.sessions), words));
  }
  if (found.length > 1) {
    const plates = found.map((i) => i.n).filter(Boolean);
    throw new Problem(plates.length ? `${plates.length} things fit that: ${listed(plates)}. Say the number you mean.` : `There are ${found.length} of those. Say which items it is between.`);
  }
  return found[0] || null;
}

export function idsOfNumbers(numbers, ctx) {
  const found = numbers.map((n) => [n, byNumber(ctx.board, n)]);
  const missing = found.filter(([, item]) => !item).map(([n]) => n);
  if (missing.length) throw new Problem(noSuch(missing, ctx.board));
  return found.map(([, item]) => item.id);
}
export function noSuch(numbers, board) {
  const highest = Math.max(0, ...board.order.map((id) => board.items[id].n || 0));
  return `There is no ${listed(numbers, 'or')} on the board. ${highest ? `The highest number is ${highest}.` : 'The board is empty.'}`;
}

/** The longest run of words at the start that names items by number: "3 and 4 parser work" gives [ids, "parser work"]. */
export function leadingRefs(text, ctx, options = {}) {
  const words = text.trim().split(/\s+/);
  for (let n = Math.min(words.length - 1, 12); n > 0; n -= 1) {
    const head = words.slice(0, n).join(' ');
    if (/(?:,|\band|\bto)$/i.test(head)) continue;
    if (n === 1 && PRONOUN.test(head.toLowerCase())) return [refs(head, ctx).ids, words.slice(n).join(' ')];
    const numbers = numbersIn(head, { ...options, sounds: false });
    if (numbers) return [idsOfNumbers(numbers, ctx), words.slice(n).join(' ')];
  }
  return null;
}

/* ---- Saying things back ---- */
export function listed(list, joiner = 'and') {
  if (list.length < 2) return String(list[0] ?? '');
  return `${list.slice(0, -1).join(', ')} ${joiner} ${list[list.length - 1]}`;
}
export const plural = (name) => (/(?:x|s|ch|sh)$/.test(name) ? `${name}es` : `${name}s`);
export const counted = (n, name) => `${n} ${n === 1 ? name : plural(name)}`;
/** "3", "3 and 5", "6 notes": how an answer names a set of items. */
export function nameOf(ids, board, kind) {
  const items = ids.map((id) => board.items[id]).filter(Boolean);
  const plates = items.filter((i) => isNumbered(i.type));
  if (kind && items.length > 1) return counted(items.length, kind);
  if (plates.length && plates.length <= 5 && plates.length === items.length) return listed(plates.map((i) => i.n));
  if (items.length === 1) return items[0].type === 'arrow' ? 'the arrow' : 'the pen mark';
  const types = new Set(items.map((i) => i.type));
  return counted(items.length, types.size === 1 ? { shape: 'shape', visual: 'drawing', image: 'picture', ink: 'pen mark' }[items[0].type] || items[0].type : 'item');
}
