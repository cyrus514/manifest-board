// Reads the words people say: numbers, lists of numbers, names, colours and filler. Pure, no DOM.
import { boxOf, byNumber, isDrawn, isLive, isNumbered } from '../shared/ops.js';
import { withContents } from '../shared/place.js';

/** Whether a sentence names a place outside the board: their browser, an app that is open or connected, or a website. */
export function elsewhere(text, sources = []) {
  if (/\b(?:my|the|in|on|from) (?:browser|screen|other apps?)\b|\b[\w-]+\.(?:com|org|net|edu|io|tv|co|app|dev)\b/i.test(text)) return true;
  // "Go to Canvas and chart my grades": nobody says that about a card.
  if (/^(?:go (?:to|on|in|into)|open|check|look (?:at|in|on|through)|log ?in to) (?!#?\d)(?!(?:the |my )?(?:cards?|notes?|sessions?|board|table|chart|list|drawing)\b).+? and (?:then )?(?:chart|graph|plot|make|draw|show|list|tell|put|visuali[sz]e|get|pull|check|see|find|count|compare|read)\b/i.test(text)) return true;
  return appsIn(text, sources).length > 0;
}
// Apps people name although nothing on this Mac has told the board about them.
const KNOWN = ['discord', 'slack', 'youtube', 'reddit', 'instagram', 'whatsapp', 'telegram', 'facebook', 'tiktok', 'netflix', 'amazon', 'google', 'gmail', 'outlook', 'github', 'figma', 'jira', 'trello', 'notion', 'spotify', 'safari', 'chrome', 'firefox', 'finder', 'photoshop', 'excel', 'powerpoint', 'xcode', 'vs code', 't3 code', 't3 chat', 'chatgpt'];
const spaced = (text) => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, ' ').trim()} `;
export function appsIn(text, sources) {
  const names = (sources || []).flatMap((s) => (s.id === 'screen' ? (s.open || []).map((n) => n.replace(/ \(.*\)$/, '')) : ['session', 'web', 'mac'].includes(s.id) ? [] : [s.name]));
  const low = spaced(text); return [...new Set([...names.filter(Boolean).map((n) => spaced(n).trim()), ...KNOWN])].filter((n) => n && low.includes(` ${n} `));
}
/** "Usage in T3 Code", "my messages from Discord": what they mean is in that app, whatever is on the board. */
function insideApp(text, sources) {
  const low = spaced(text); return elsewhere(text) || appsIn(text, sources).some((n) => new RegExp(`\\S (?:in|on|from|inside|at|via) (?:the |my )?${n.replace(/\./g, '\\.')} `).test(low));
}

/**
 * Thrown by the grammar instead of a command. `sure` says which of two things it is: there really is nothing to do ("There is no 12 on the board"), or the
 * quick grammar did not understand. The first is said, the second goes to Claude, with these words only for when Claude cannot be asked. Words that ask for
 * other words ("Say which one") are of the second kind by themselves. `about` holds the ids it is about, for the "them" that may follow.
 */
export class Problem extends Error {
  constructor(say, tone = 'problem', about = null, sure = tone === 'info' || !/\b(?:Say|Pick|Did you mean)\b/.test(say)) { super(say); Object.assign(this, { tone, about, sure }); }
}
export const unsure = (say, about = null) => new Problem(say, 'problem', about, false);

/* ---- Filler ---- */
const LEAD = /^(?:(?:ok(?:ay)?|so|like|pl[sz]|no(?=,|,? (?:undo|go|put|move|bring|make|not|i|that)\b)|u+h*m+|u+h+|er+m?|hm+|hey|hi|yo|well|now|please|just(?! (?:keep|leave)\b)|alright|all right|and|then|also|manifest|claude|actually|basically|yeah|yep|yes|great|cool|nice|perfect|maybe|go ahead and|go and|(?:can|could|would|will) (?:you|u|ya)|(?:can|could|may) i|(?:can|could) we|you (?:can|could|should)|we (?:should|need to|have to)|i(?: would|'?d)? (?:like|love) (?:(?:you|u) )?to|i (?:want|need|have) (?:(?:you|u) )?to|i (?:wanna|gotta)|i'?m trying to|(?:is|would) it (?:be )?possible (?:for you )?to|i was (?:wondering|hoping) (?:if )?(?:you|we|i) (?:could|can|would)|is there (?:a|any) way to|are you able to|let's|lets|let us|let me)(?=[\s,.!?:;-]|$)[\s,.!?:;-]*)+/i;
const TAIL = /[\s,.!?;:]*(?:(?<=[\s,.!?;:])(?:please|pl[sz]|(?:and )?(?:thanks|thank you|thx|ty)(?: (?:so|very) much| a lot)?|now|already|right now|for me|okay|ok|lol|will you|would you|if (?:you can|you could|possible|you don'?t mind)|real quick|quickly|instead|as well|or something|or whatever|you know)|(?<=,\s?)(?:claude|manifest|man|bro|dude|buddy|mate))?[\s,.!?;:]*$/i;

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
  ['charts?|graphs?|visuals?|diagrams?|drawings?|visualizations?|visualisations?', 'drawing', (i) => i.type === 'visual'],
  ['images?|pictures?|photos?|screenshots?', 'picture', (i) => i.type === 'image'],
  ['videos?|clips?|vids?|movies?|trailers?', 'video', (i) => i.type === 'video'],
  ['apps?|websites?|sites?|webpages?|browsers?|tabs?|windows?', 'app', (i) => i.type === 'app'],
  ['frames?|groups?', 'frame', (i) => i.type === 'frame'],
  ['cards?', 'card', (i) => i.type === 'session' || i.type === 'agent'],
  ['items?|things?|ones?', 'item', () => true],
].map(([words, name, test]) => ({ re: new RegExp(`^(?:${words})$`), words, name, test }));
const PLURAL = /(?:s|stickies|ink)$/;
const IN_DRAWINGS = /^(?:text|arrow|picture|circle|box|shape|diamond)$/;
const kindOf = (word) => KINDS.find((k) => k.re.test(word)) || null;

export const STATES = { working: 'working', running: 'working', active: 'working', busy: 'working', waiting: 'waiting', blocked: 'waiting', stuck: 'waiting', idle: 'idle', quiet: 'idle', ended: 'ended', finished: 'ended', closed: 'ended', stopped: 'ended', done: 'ended', dead: 'ended', old: 'ended' };
export const STATE_WORD = Object.keys(STATES).join('|');
/** A card whose session is no longer listed has ended. */
export const stateOf = (item, sessions) => sessions.find((s) => s.id === item.sessionId)?.state || 'ended';

const PRONOUN = /^(?:this|it|that|these|those|them|both|both of (?:them|these|those)|(?:them|these|those) (?:both|all)|all of (?:these|those|them)|(?:the |my |this )?(?:current )?selection|(?:the )?selected (?:items?|things?|ones?|cards?|notes?)|(?:what(?:'s| is)|everything|all) selected|(?:this|that) (?:one|card|note|item|box|chart|session|frame|shape|text|drawing|picture|video|app|window|website|site|page|browser|tab)|(?:these|those) (?:ones|cards|notes|items|boxes|charts|sessions|things|shapes|apps|windows|two|three|four)|the (?:new )?cop(?:y|ies))$/;
const SEVERAL = /^(?:these|those|them|both|all|the (?:new )?copies)\b/;
const EVERYTHING = /^(?:(?:every ?(?:thing|single thing)|all|all of it|all(?: of)?(?: (?:the|my|this|these))? (?:items|things|stuff)|it all|the whole thing)(?: (?:on|in) (?:the|this|my) (?:whole )?(?:board|screen))?|the (?:whole )?board|the lot)$/;
const EXCEPT = /^(.+?),? (?:except(?: for)?|but(?: not)?|besides|apart from|other than) (.+)$/;
const REST = /^(?:everything else|(?:all )?the (?:rest|others|other ones)|all the others?)$/;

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
const NTH = 'first second third fourth fifth sixth seventh eighth ninth tenth'.split(' ');
const VAGUE = /^(?:next|other|same|whole|entire|different|single|main)$/;

/* ---- Names: "twitch", "the usage", "what needs me" ---- */
const A_KIND = /^(?:ones?|cards?|things?|items?|stuff|tiles?|panels?|widgets?|charts?|graphs?|tables?|lists?|drawings?|visuals?|box(?:es)?|notes?|sessions?)$/;
const WEAK = /^(?:you|your|what|who|which|it|its|this|that|there|here|just|only|also|ones?|things?|cards?|items?|stuff)$/;
/** "What needs me" and "What needs you" are one name. */
const spoken = (text) => fold(text.replace(/['\u2019]s\b/g, '')).replace(/\b(?:me|i|us)\b/g, 'you').replace(/\b(?:my|our)\b/g, 'your');
/** What somebody could call a thing: its title, what it says, and the apps it reads. */
const calledIn = (item, ctx) => spoken([wordsOfItem(item, ctx.sessions), ...(item.feeds || []).map((f) => (['session', 'web', 'board', 'mac'].includes(f.from) ? '' : f.from === 'screen' ? f.app || '' : f.from === 'ai-usage' ? 'ai claude usage' : f.from.replace(/-/g, ' ')))].join(' ')).split(' ');
/** One letter wrong, missing, doubled or swapped with the next. */
export function oneOff(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i += 1; const x = a.slice(i), y = b.slice(i);
  return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
const stem = (w) => w.replace(/ies$/, 'y').replace(/(?<=[^s]{2})s$/, '');
const same = (said, word, slips) => said === word || stem(said) === stem(word) || (said.length > 3 && word.startsWith(said)) || (slips && said.length > 3 && word.length > 4 && oneOff(said, word));

/** Everything on the board that a bare name fits. "A usage chart" is a new one, so it fits nothing. */
export function named(phrase, ctx, among = null) {
  const text = spoken(phrase).replace(/^(?:the|your) /, ''); if (!text || /^(?:a|an|another|some|any|new|more) /.test(text)) return [];
  const all = (among || listOf(ctx)).filter((i) => i.n); const bare = text.replace(/ (?:ones?|cards?|things?|charts?|drawings?|panels?)$/, '');
  const exact = all.filter((i) => [text, bare].includes(spoken(i.title || i.text || '').replace(/^(?:the|your) /, ''))); if (exact.length) return exact;
  if (insideApp(phrase, ctx.sources)) return [];
  const words = text.split(' ').filter((w) => !SKIP.has(w)); const told = words.filter((w) => !A_KIND.test(w));
  const asked = words.filter((w) => !/^(?:ones?|cards?|things?|items?|stuff)$/.test(w)); if (!asked.some((w) => !WEAK.test(w))) return [];
  for (const [need, slips] of [[asked, false], [told, false], [told, true]]) {
    const found = need.some((w) => !WEAK.test(w)) ? all.filter((i) => { const have = calledIn(i, ctx); return need.every((w) => have.some((h) => same(w, h, slips))); }) : [];
    if (found.length) return found;
  }
  return [];
}
const whichOne = (found, name) => { const plates = found.map((i) => i.n).filter(Boolean); return unsure(plates.length ? `${plates.length} things fit ${name ? `"${name}"` : 'that'}: ${listed(plates)}. Say the number you mean.` : `There are ${found.length} of those. Say which items it is between.`); };

/** "The second one", "the left one", "the biggest chart": by number, place or size. All that come too close to call, or null when the word is none of these. */
const LONG_WAY = { wide: ['w', -1], narrow: ['w', 1], thin: ['w', 1], tall: ['h', -1], high: ['h', -1], short: ['h', 1] };
function standing(word, all, ctx) {
  const way = word.match(/^(wid|narrow|thin|tall|high|short)e?(?:n?er|n?est|r|st)?$/); // "the widest", "the tall one"
  if (way) { const [k, by] = LONG_WAY[way[1] === 'wid' ? 'wide' : way[1]]; const size = (i) => by * boxOf(ctx.board, i)[k]; const order = [...all].sort((a, b) => size(a) - size(b)); return order.filter((i) => size(i) - size(order[0]) <= Math.abs(size(order[0])) * 0.03); }
  if (NTH.includes(word)) return all.filter((i) => i.n).sort((a, b) => a.n - b.n).slice(NTH.indexOf(word)).slice(0, 1);
  if (/^(?:last|latest|new|newest|most recent|oldest)$/.test(word)) { const by = word === 'oldest' ? -1 : 1; return all.length ? [all.reduce((a, b) => (by * ((b.createdAt || 0) - (a.createdAt || 0)) >= 0 ? b : a))] : []; }
  const side = word.match(/^(?:far )?(?:(top|upper|bottom|lower|middle|cent(?:er|re))(?:most)?)?(?:(?:^| )(?:far )?(left|right)(?:most)?)?(?: hand)?$/); const size = word.match(/^(?:(big|large|huge)|small|tiny)(?:g?er|g?est|r|st)?$/);
  if (!size && !(side && (side[1] || side[2]))) return null;
  const box = new Map(all.map((i) => [i, boxOf(ctx.board, i)])); const mid = (i) => { const b = box.get(i); return [b.x + b.w / 2, b.y + b.h / 2]; };
  const [xs, ys] = [0, 1].map((k) => all.map((i) => mid(i)[k])); const want = [side?.[2] === 'left' ? Math.min(...xs) : side?.[2] ? Math.max(...xs) : null, /top|upper/.test(side?.[1]) ? Math.min(...ys) : /bottom|lower/.test(side?.[1]) ? Math.max(...ys) : null];
  if (side && want.every((v) => v === null)) [xs, ys].forEach((v, k) => { want[k] = (Math.min(...v) + Math.max(...v)) / 2; });
  const off = (i) => (size ? (size[1] ? -1 : 1) * box.get(i).w * box.get(i).h : Math.hypot(...mid(i).map((v, k) => (want[k] === null ? 0 : v - want[k]))));
  const order = all.map((i) => [off(i), i]).sort((a, b) => a[0] - b[0]); const near = size ? Math.abs(order[0]?.[0] || 0) * 0.05 : 60;
  return order.filter(([v]) => v - order[0][0] <= near).map(([, i]) => i);
}

/* ---- Named by where it is or what it is like: "the one next to 3", "the red one on the right", "the empty one", "the note I just added" ---- */
const RIGHT_BY = '(?:(?:just|right|directly|immediately|straight|over|all|up|down) )*';
const RELATIONS = [
  ['left', `${RIGHT_BY}(?:to |on |at )?(?:the )?left(?: hand)?(?: side)? of`], ['right', `(?:(?:just|directly|immediately|over) )*(?:to |on |at )?(?:the )?right(?: hand)?(?: side)? of`],
  ['next', `${RIGHT_BY}(?:next to|beside|alongside|near(?:est)?(?: to)?|clos(?:e|est) to|touching|adjacent to|bordering|by(?= (?:#|\\d|number |card |it$|this|that)))`], ['around', `${RIGHT_BY}(?:a?round|surrounding)`],
  ['above', `${RIGHT_BY}(?:above|over|on top of)`], ['below', `${RIGHT_BY}(?:below|under|underneath|beneath)`], ['between', '(?:in )?between'], ['in', '(?:in|inside|within)(?: of)?'],
  ['joined', '(?:connected|linked|joined|attached) (?:to|with)'], ['far', '(?:furthest|farthest)(?: away)? from'],
];
const RELATION = RELATIONS.map(([, words]) => words).join('|'); export const relationIn = (words) => RELATIONS.find(([, form]) => new RegExp(`^(?:${form})$`, 'i').test(words))?.[0] || null;
const BEING = "(?:,? (?:that|which|who)?(?:(?:'s|'re| is| are|(?<=that|which) (?:sits?|stands?|lies)))?(?: (?:sitting|standing|lying|placed|right|currently))?)?";
const POINT = '(?:(?:very |far )?(?:top|bottom|upper|lower)(?:most)?(?:[ -](?:left|right))?|(?:very |far )?(?:left|right)(?:most)?|middle|cent(?:er|re))';
const SPOT = new RegExp(`^(.+?)${BEING}(?: over| up| down| all the way)?(?: (?:on|at|to|in|near|along))(?: the| my)? (${POINT})(?: hand)?(?: (?:side|corner|edge|end|half|part))?( of (?:the |my |this )?(?:whole )?(?:board|screen|page|view|canvas))?$`);
const JUST = new RegExp(`^(.+?)(?:,? (?:that|which))? (i|we|you|claude|the board)(?:'ve| have| has)?(?: (?:just|last|recently))* (?:(added|made|drew|drawn|created|wrote|written|placed|pasted|put (?:on|up|in|there|here|down))|(moved|changed|touched|resized|renamed|coloured|colored))(?: (?:last|just now|a (?:moment|minute|second) ago|on the board|here))*$`);
const FROM_SIDE = new RegExp(`^(?:the |my )?(${NTH.join('|')}|last)(?: (\\S+))? (?:from|on|at|in) the (left|right|top|bottom)$`);
const LINE_OF = /^(?:everything in |all (?:of )?(?:the )?(?:\S+ )?in |the \S+ in )?(?:the |that )?(top|bottom|left|right|upper|lower|first|last)(?:most)?(?: hand)? (row|column)$/;
const KIND_WORDS = KINDS.map((k) => k.words).join('|');
const MOST = '(?:big|large|small|wid|narrow|thin|tall|high|short|tini|new|old|lat)(?:g?est)|biggest|most recent';
const TRAITS = { empty: 'empty|blank', broken: 'broken|failed|failing', untitled: 'untitled|unnamed|nameless', live: 'live' };
const TRAIT = Object.values(TRAITS).join('|');
const HEAD = new RegExp(`^(?:(everything|anything|whatever|what|all|stuff|(?:the |all the |all )?(?:stuff|things|ones|cards|items))|(?:(the|my|that|this|a|an|any|every|each|all(?: of)?(?: the| my)?|both|those|these) )?((?:(?:very |only |single )?(?:${MOST}|${POINT}|${COLOR}|${TRAIT}|${STATE_WORD}|other) ?(?:and )?)*)(${KIND_WORDS})?)$`);
/** Nothing written on it, nothing in it, or nothing it could show. */
export const isEmpty = (item, ctx) => (item.type === 'frame' ? withContents(ctx.board, [item.id]).length === 1 : item.type === 'visual' ? item.feeds?.length > 0 && item.feeds.every((f) => ctx.feeds?.[f.key]?.state === 'failed' && ctx.feeds[f.key].data == null) : ['note', 'text', 'shape'].includes(item.type) && !(item.text || '').trim());
export const isBroken = (item, ctx) => (item.feeds || []).some((f) => ctx.feeds?.[f.key]?.state === 'failed');
const HAS = { empty: isEmpty, broken: isBroken, untitled: (i) => ['visual', 'image', 'frame'].includes(i.type) && !(i.title || '').trim(), live: (i) => i.type === 'visual' && isLive(i) };

const apart = (a, b) => [Math.max(0, b.x - a.x - a.w, a.x - b.x - b.w), Math.max(0, b.y - a.y - a.h, a.y - b.y - b.h)];
/** How far each thing is from a box in one direction, nearest first. What lies straight there comes before what is off to the side. */
function nearby(side, target, items, ctx) {
  const mid = (b) => [b.x + b.w / 2, b.y + b.h / 2]; const [tx, ty] = mid(target); const out = [];
  for (const item of items) {
    const b = boxOf(ctx.board, item); const [dx, dy] = apart(target, b); const [x, y] = mid(b);
    if (side === 'far') { out.push([-Math.hypot(x - tx, y - ty), item]); continue; }
    if (side === 'next' || side === 'around') { out.push([Math.hypot(dx, dy), item]); continue; }
    const flat = side === 'left' || side === 'right'; const there = { left: x < tx && b.x < target.x, right: x > tx && b.x + b.w > target.x + target.w, above: y < ty && b.y < target.y, below: y > ty && b.y + b.h > target.y + target.h }[side];
    if (there && (flat ? dx : dy) * 1.5 >= (flat ? dy : dx)) out.push([flat ? dx + 3 * dy : dy + 3 * dx, item, (flat ? dy : dx) === 0]);
  }
  return out.sort((a, b) => a[0] - b[0]);
}
/** The one that is clearly meant. On a close call it is not for the grammar to choose, and before something is taken off (`safe`) nearly everything is one. */
function clearly(list, safe) {
  if (!list.length) return null; const [[best, item]] = list; const close = list.filter(([d]) => d <= best + Math.max(safe ? 120 : 24, Math.abs(best) * (safe ? 0.8 : 0.2))); if (close.length > 1) throw whichOne(close.map(([, i]) => i)); return item;
}
const inSight = (items, { viewport: v }) => { const there = v?.w > 0 ? items.filter((i) => { const x = i.x + i.w / 2; const y = i.y + i.h / 2; return x > v.x && x < v.x + v.w && y > v.y && y < v.y + v.h; }) : []; return there.length > 1 ? there : items; };
/** Those on one side of the board or the screen: the outer third, and always the outermost one. */
function onSide(point, items, ctx) {
  const mid = new Map(items.map((i) => { const b = boxOf(ctx.board, i); return [i, [b.x + b.w / 2, b.y + b.h / 2]]; })); const ends = [0, 1].map((k) => { const v = [...mid.values()].map((p) => p[k]); return [Math.min(...v), Math.max(...v)]; });
  const share = (i, k) => (ends[k][1] - ends[k][0] < 60 ? 0.5 : (mid.get(i)[k] - ends[k][0]) / (ends[k][1] - ends[k][0]));
  return items.filter((i) => [[/left/, 0, -1], [/right/, 0, 1], [/top|upper/, 1, -1], [/bottom|lower/, 1, 1]].every(([re, k, way]) => !re.test(point) || (way < 0 ? share(i, k) < 0.33 : share(i, k) > 0.67)) && (!/^(?:middle|cent)/.test(point) || [0, 1].every((k) => share(i, k) > 0.2 && share(i, k) < 0.8)));
}
/** What the words before the place say: which kind, how many, and what else is told of it. */
function headIn(text, ctx) {
  const m = text.trim().match(HEAD); if (!m || !(m[1] || m[3] || m[4])) return null; const told = m[3] || ''; const word = m[4] || ''; const kind = word ? kindOf(word) : null;
  const words = [...told.matchAll(new RegExp(`${MOST}|${POINT}|${COLOR}|${TRAIT}|${STATE_WORD}|other`, 'g'))].map((w) => w[0]); const best = words.filter((w) => new RegExp(`^(?:${MOST}|${POINT})$`).test(w)); const rest = words.filter((w) => !best.includes(w));
  if (!word && !m[1] && !new RegExp(`^(?:${MOST}|\\w+most)$`).test(words.at(-1))) return null; // "the top" and "the left" are places
  let pool = listOf(ctx).filter((i) => (i.n || ['arrow', 'pen mark'].includes(kind?.name)) && (!kind || kind.test(i)));
  for (const w of rest) {
    const trait = Object.keys(TRAITS).find((k) => new RegExp(`^(?:${TRAITS[k]})$`).test(w));
    if (trait) pool = pool.filter((i) => HAS[trait](i, ctx)); else if (STATES[w]) pool = pool.filter((i) => i.type === 'session' && stateOf(i, ctx.sessions) === STATES[w]);
    else if (w === 'other') { const now = [ctx.selection, ctx.recent].find((ids) => ids?.length) || []; if (!now.length) return null; pool = pool.filter((i) => !now.includes(i.id)); } else { if (OTHER_COLORS.some((c) => w.endsWith(c))) return null; const { token } = colorOf(w); pool = pool.filter((i) => i.color === token); }
  }
  return { pool, best, told: rest, kind, many: Boolean(m[1]) || /^(?:every|each|all|both|those|these)\b/.test(m[2] || '') || (PLURAL.test(word) && !best.length), all: Boolean(m[1]) || /^(?:every|all)/.test(m[2] || ''), generic: !kind || kind.name === 'item' };
}
/** Among all there is, a frame is always the biggest and next to everything in it, so it only counts when it is asked for. */
const loose = (items, head) => { const some = head.generic ? items.filter((i) => i.type !== 'frame') : items; return some.length ? some : items; };
function chosen(items, head, ctx, safe) {
  let left = items; for (const word of [...head.best].reverse()) left = standing(word, loose(left, head), ctx) || left;
  if (left.length > 1) throw whichOne(left); if (safe && head.best.length && items.length > 1) { const next = standing(head.best[0], loose(items, head).filter((i) => i !== left[0]), ctx)?.[0]; const area = (i) => i.w * i.h; if (next && /est$/.test(head.best[0]) && !/^(?:new|old|lat)/.test(head.best[0]) && Math.abs(area(next) - area(left[0])) < area(left[0]) * 0.15) throw whichOne([left[0], next]); }
  return left[0] || null;
}
const back = (items, head) => (items.length ? { ids: items.map((i) => i.id), ...(head.many && !head.generic && items.length > 1 && { kind: [...head.told, head.kind.name].join(' ') }) } : null);
/** { ids, kind? }, or null when the words name nothing this way. Throws a Problem that is not sure on a close call, and one that is when nothing is there. `safe`: something will be taken off. */
export function described(phrase, ctx, options = {}) {
  let text = phrase.trim().toLowerCase().replace(/[.!?,;:]+$/, '').replace(/\s+/g, ' ').replace(/ (?:that|which)(?:'s|'re| is| are) (?=\S+$)/, ' that is '); const { safe = false } = options; if (!/ /.test(text) || text.length > 160 || !listOf(ctx).length) return null;
  text = text.replace(/ (?:(?:that|which) (?:has|have|says?) nothing(?: (?:in|on) (?:it|them))?|with nothing (?:in|on) (?:it|them)|(?:with no|without(?: any)?) (?:text|words))$/, ' that is empty').replace(/ (?:that|which) (?:failed(?: to load)?|(?:does|do|did)(?:n't| not) (?:work|load)|is(?:n't| not) working)$/, ' that is broken');
  const after = text.match(new RegExp(`^(the |all the |those )?(.+?) that is ((?:${TRAIT}|${COLOR}|${STATE_WORD})(?: and (?:${TRAIT}|${COLOR}))*)$`)); if (after) text = `${after[1] || ''}${after[3]} ${after[2]}`; // "the one that is empty" is "the empty one"
  text = text.replace(/^(everything|anything|all) (red|green|blue|black|white|yellow|amber|orange|empty|blank|broken)$/, 'all the $2 ones').replace(/^(\S+) (everything|anything|all)$/, 'all the $1 ones');
  let m = text.match(new RegExp(`^(?:the |my )?(closest|nearest|furthest|farthest)(?: (${KIND_WORDS}))?(?: (?:to|from) (.+))?$`)); if (m) text = `the ${m[2] || 'one'} ${/^[cn]/.test(m[1]) ? 'nearest to' : 'furthest from'} ${m[3] || 'it'}`;
  const pointedAt = (words) => refs(words.replace(/^(?:number|card) (?=\d)/, ''), ctx, { names: true, loose: true, sounds: !safe, everything: false });

  m = text.match(FROM_SIDE);
  if (m && (m[1] !== 'last' || / from /.test(text))) {
    const head = headIn(`the ${m[2] || 'one'}`, ctx); if (!head) return null; const k = /left|right/.test(m[3]) ? 'x' : 'y'; const by = /left|top/.test(m[3]) ? 1 : -1; const at = (i) => { const b = boxOf(ctx.board, i); return by * (b[k] + b[k === 'x' ? 'w' : 'h'] / 2); };
    const line = loose(inSight(head.pool, ctx), head).sort((a, b) => at(a) - at(b)); const nth = m[1] === 'last' ? line.length - 1 : NTH.indexOf(m[1]); const it = line[nth]; if (!it) return null;
    if ([line[nth - 1], line[nth + 1]].some((other) => other && Math.abs(at(other) - at(it)) < 40)) throw whichOne(line); return { ids: [it.id] };
  }
  m = text.match(LINE_OF);
  if (m) {
    const kind = text.match(/^(?:all (?:of )?(?:the )?|the )(\S+) in /)?.[1]; const head = headIn(kind ? `all ${kind}` : 'all items', ctx); if (!head) return null; const pool = loose(head.pool, head); const [k, size] = m[2] === 'row' ? ['y', 'h'] : ['x', 'w']; const end = /bottom|right|lower|last/.test(m[1]); if ((k === 'y') === /left|right/.test(m[1])) return null;
    const box = (i) => boxOf(ctx.board, i); const far = pool.reduce((a, b) => ((end ? box(b)[k] + box(b)[size] > box(a)[k] + box(a)[size] : box(b)[k] < box(a)[k]) ? b : a), pool[0]); if (!far) return null; const f = box(far);
    return back(pool.filter((i) => { const b = box(i); return Math.min(b[k] + b[size], f[k] + f[size]) - Math.max(b[k], f[k]) > Math.min(b[size], f[size]) / 2; }), { ...head, many: true });
  }
  m = text.match(JUST);
  if (m) {
    const head = headIn(m[1].replace(/\b(?:last|latest|newest|new) ?/, ''), ctx) || (/^the (?:last|latest|new|newest)$/.test(m[1]) ? headIn('the one', ctx) : null); if (!head) return null;
    const recent = (ctx.recent || []).map((id) => ctx.board.items[id]).filter((i) => i && head.pool.includes(i));
    if (m[4]) { if (recent.length > 1 && !head.many) throw whichOne(recent); return back(recent, head); }
    const mine = head.pool.filter((i) => (/^(?:you|claude)$/.test(m[2]) ? i.by === 'claude' : i.by !== 'claude' && i.by !== 'board')); const pool = mine.length ? mine : head.pool; const newest = standing('newest', pool, ctx); if (!newest.length) return null;
    return back(head.many ? pool.filter((i) => recent.includes(i) || Math.abs((i.createdAt || 0) - (newest[0].createdAt || 0)) < 2000) : newest, head);
  }

  // Lazy, so "the note next to the one below 5" is cut at the first place word that leaves something on both sides.
  for (const cut of text.matchAll(new RegExp(`${BEING} (${RELATION})(?= )`, 'g'))) {
    const head = cut.index && headIn(text.slice(0, cut.index), ctx); if (!head) continue; const rel = relationIn(cut[1]); const words = text.slice(cut.index + cut[0].length + 1);
    if (rel === 'in' && !/\d|frame|group|it|that|this/.test(words)) continue;
    const found = pointedAt(words); if (!found || found.everything) continue; const said_ = `${rel === 'joined' ? 'connected to' : { next: 'next to', left: 'to the left of', right: 'to the right of', in: 'in', far: 'far from' }[rel] || rel} ${nameOf(found.ids, ctx.board)}`;
    const target = found.ids.map((id) => ctx.board.items[id]); const holds = new Set(withContents(ctx.board, found.ids)); const all = head.pool.filter((i) => !found.ids.includes(i.id)); let near;
    const none = () => new Problem(`${head.generic ? 'Nothing' : `No ${head.kind.name}`}${head.told.length ? ` that is ${head.told.join(' and ')}` : ''} is ${said_}`, 'info', found.ids);
    if (rel === 'in') { if (!target.every((i) => i.type === 'frame')) return null; near = all.filter((i) => holds.has(i.id)).map((i) => [0, i]); } else if (rel === 'joined') {
      const ends = new Set(listOf(ctx).filter((i) => i.type === 'arrow').flatMap((i) => (found.ids.includes(i.from.id) ? [i.to.id] : found.ids.includes(i.to.id) ? [i.from.id] : []))); near = all.filter((i) => ends.has(i.id)).map((i) => [0, i]);
    } else {
      const around = loose(all.filter((i) => !holds.has(i.id) && !(i.type === 'frame' && withContents(ctx.board, [i.id]).some((id) => found.ids.includes(id)))), head); const boxes = target.map((i) => boxOf(ctx.board, i));
      const x = Math.min(...boxes.map((b) => b.x)); const y = Math.min(...boxes.map((b) => b.y)); const box = { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y };
      if (rel === 'between') { if (target.length !== 2) return null; near = around.filter((i) => { const b = boxOf(ctx.board, i); return b.x + b.w / 2 > x && b.x + b.w / 2 < x + box.w && b.y + b.h / 2 > y && b.y + b.h / 2 < y + box.h; }).map((i) => [0, i]); } else near = nearby(rel, box, around, ctx);
      if (head.many && ['next', 'around'].includes(rel)) {
        const reach = Math.min(700, Math.max(200, (near[0]?.[0] || 0) * 1.5)); const beyond = near.find(([d]) => d > reach); near = near.filter(([d]) => d <= reach);
        if (safe && near.length && beyond && beyond[0] < reach * 2) throw whichOne([...near.map(([, i]) => i), beyond[1]]); // how far "around" goes is a guess
      } else if (head.many && !head.all && near.some(([, , straight]) => straight)) near = near.filter(([, , straight]) => straight); else if (head.many && rel === 'far') near = [];
    }
    if (!near.length) throw none(); if (head.many) return back(near.map(([, i]) => i), head);
    return head.best.length ? back([chosen(near.map(([, i]) => i), head, ctx, safe)].filter(Boolean), head) : back([clearly(near, safe)], head);
  }

  m = text.match(SPOT);
  if (m) {
    const head = headIn(m[1], ctx); if (!head) return null; const pool = loose(m[3] && !/screen|view/.test(m[3]) ? head.pool : inSight(head.pool, ctx), head); if (!pool.length) return null;
    if (head.many) return back(onSide(m[2], pool, ctx), head); if (head.best.length) return back([chosen(onSide(m[2], pool, ctx), head, ctx, safe)].filter(Boolean), head);
    const there = standing(m[2].replace(/^very /, '').replace('-', ' '), pool, ctx) || []; if (there.length > 1) throw whichOne(there);
    // What is on the left of the screen need not be on the left of the board.
    if (safe && !m[3] && standing(m[2], loose(head.pool, head), ctx)?.[0] !== there[0]) throw whichOne([there[0], standing(m[2], loose(head.pool, head), ctx)[0]]); return back(there, head);
  }

  // "The biggest", "the empty one", "the biggest red note", "the other note". What one word before a kind means is read further on.
  const head = /^(?:the|my|all|both|every|those|these) /.test(text) ? headIn(text, ctx) : null; if (!head || !(head.best.length || head.told.length)) return null;
  if (head.kind?.name === 'session' && head.best.length) return null; // The longest or newest session is about its work.
  const own = head.told.some((w) => new RegExp(`^(?:${TRAIT}|other)$`).test(w)); if (!own && !(head.best.length && (!head.kind || head.told.length || head.best.length > 1 || /^(?:wid|narrow|thin|tall|high|short)/.test(head.best[0])))) return null; if (!head.pool.length) return null;
  if (head.many) return back(head.pool, head); if (head.best.length) return back([chosen(head.best.some((w) => new RegExp(`^${POINT}$`).test(w)) ? inSight(head.pool, ctx) : head.pool, head, ctx, safe)].filter(Boolean), head);
  if (head.pool.length > 1) throw whichOne(head.pool); return back(head.pool, head);
}
const LAST_IS_MOST = new RegExp(`(?:^| )(?:${MOST})$`, 'i');
// "Make the biggest smaller" and "move the newest to 3" are about the board. "The biggest country" and "the newest iphone" are not.
const AFTER_MOST = new RegExp(`^(?:$|[,.;:!?]|(?:to|into|and|or|but|so|as|a|an|the|with|on|onto|by|from|at|in|for|next|beside|near|under|underneath|below|beneath|above|over|between|around|against|behind|inside|out|off|away|up|down|left|right|back|here|there|half|twice|double|more|less|than|that|which|is|are|was|has|it|them|please|now|again|too|also|instead|then|slightly|same|\\d+|of (?:them|these|those|the|all (?:the|my|of))|bigger|larger|smaller|wider|narrower|taller|shorter|higher|lower|closer|further|darker|lighter|${COLOR})\\b)`, 'i');
/** Every part of a sentence that names things that way, with their numbers in its place: { text, ids }. So "move the one next to 3 below 5" is as plain as "move 7 below 5". */
export function numbersFor(text, ctx, options = {}) {
  const words = text.split(' '); const out = []; const ids = new Set(); let doubt = null;
  for (let i = 0; i < words.length; i += 1) {
    let found = null; let n = 0;
    if (/^(?:the|that|those|these|everything|all|whatever|what|anything|every|any|both|my)$/i.test(words[i])) for (n = Math.min(words.length - i, 14); n > 1; n -= 1) {
      try { found = described(words.slice(i, i + n).join(' '), ctx, options); } catch (error) { if (!(error instanceof Problem)) throw error; doubt ||= error; if (error.sure) break; }
      if (found?.ids.every((id) => ctx.board.items[id].n) && (!LAST_IS_MOST.test(words.slice(i, i + n).join(' ')) || AFTER_MOST.test(words.slice(i + n).join(' ')))) break; found = null;
    }
    if (found) { found.ids.forEach((id) => ids.add(id)); out.push(`${listed(found.ids.map((id) => ctx.board.items[id].n))}${/,$/.test(words[i + n - 1]) ? ',' : ''}`); i += n - 1; } else out.push(words[i]);
  }
  return { text: out.join(' '), ids: [...ids], doubt };
}

/**
 * Turns a spoken reference into items: numbers, "this", "all notes", "ended sessions", "the parser session".
 * Returns { ids, kind? } where kind is a plain name when the phrase named one kind, or null when the words are not a reference.
 * Throws Problem for an unknown number, an empty selection, or a name that fits two things.
 */
export function refs(phrase, ctx, options = {}) {
  const text = phrase.trim().toLowerCase().replace(/[.!?,;:]+$/, '').replace(/\s+/g, ' ').replace(/ (?:&|\+|plus) /g, ' and ');
  if (!text) return null;
  const live = (ids) => (ids || []).filter((id) => ctx.board.items[id]); const meant = SEVERAL.test(text) && live(ctx.both).length > 1 ? live(ctx.both) : live(ctx.selection).length ? live(ctx.selection) : live(ctx.recent); // `both`: what the commands before it in the same sentence were about
  if (!listOf(ctx).length && (PRONOUN.test(text) || (options.everything !== false && EVERYTHING.test(text)))) throw new Problem('The board is empty', 'info');
  if (PRONOUN.test(text)) {
    const plates = listOf(ctx).filter((i) => i.n).map((i) => i.id); const several = SEVERAL.test(text);
    if (meant.length > (several && options.loose === 'all' ? 1 : 0)) return { ids: meant };
    // "It" with one thing on the board, "both" with two: nothing else can be meant. "Line them up" is about everything.
    if (options.loose && plates.length === (several ? 2 : 1)) return { ids: plates };
    if (options.loose === 'all' && several && !/both|two|three|four/.test(text) && plates.length) return { ids: plates, everything: true };
    // The only thing on screen, or what came last a moment ago. Not when something will be taken off.
    const there = options.loose && !options.safe && !several && ctx.viewport ? inSight(listOf(ctx).filter((i) => i.n), ctx) : []; const fresh = there.length && Date.now() - Math.max(...there.map((i) => i.createdAt || 0)) < 120000 ? standing('newest', there, ctx) : []; if (fresh.length === 1) return { ids: [fresh[0].id] };
    throw unsure('Nothing is selected. Say which one by the number on its plate.');
  }
  if (EVERYTHING.test(text)) return options.everything === false ? null : { ids: listOf(ctx).map((i) => i.id), everything: true };
  const but = options.everything === false ? null : REST.test(text) ? { all: 'everything', less: meant } : text.match(EXCEPT);
  if (but) {
    const all = refs(but.all || but[1], ctx, options); const less = all && (but.less || refs(but[2], ctx, options)?.ids);
    if (all?.ids.length > 1 && less?.length) return { ids: all.ids.filter((id) => !less.includes(id)) };
  }

  // Something called "Won" is meant by "won" before 1 is.
  const title = text in SOUNDS_LIKE && options.names ? named(text, ctx) : []; if (title.length === 1) return { ids: [title[0].id] };
  const numbers = numbersIn(text, options);
  if (numbers) return { ids: idsOfNumbers(numbers, ctx) };
  const there = described(text, ctx, options); if (there) return there;

  const many = text.match(new RegExp(`^(?:(?:all|every|each|both)(?: of)? )?(?:the |my |those |these )?(?:(${STATE_WORD}) |(${COLOR}) )?(.+)$`));
  const kind = many && kindOf(many[3]);
  const sweeping = /^(?:all|every|each|both)\b/.test(text);
  if (kind && (sweeping || PLURAL.test(many[3]))) {
    const color = many[2] ? colorOf(many[2]) : null;
    const found = listOf(ctx).filter((i) => kind.test(i) && (!color || i.color === color.token) && (!many[1] || ((i.type === 'session') && stateOf(i, ctx.sessions) === STATES[many[1]])));
    const name = [many[1], color?.word, kind.name].filter(Boolean).join(' ');
    if (many[1] && !['session', 'card'].includes(kind.name)) return null;
    if (found.length < (options.loose === 'all' || (options.loose && options.several && sweeping) ? 2 : 1) && name === 'card' && listOf(ctx).some((i) => i.n)) return { ids: listOf(ctx).filter((i) => i.n).map((i) => i.id), everything: options.loose === 'all' }; // hardly any session cards: people mean what is there
    if (!found.length && name === 'video' && /\bmy\b/.test(text)) return null; // their own videos are somewhere else
    // "The titles" and "the lines" may be those in a drawing.
    if (!found.length) throw new Problem(`There are no ${plural(name)} on the board`, 'problem', null, !(IN_DRAWINGS.test(kind.name) && listOf(ctx).some((i) => i.type === 'visual')));
    if (/^both\b/.test(text) && found.length !== 2) throw found.length > 2 ? whichOne(found) : unsure(`There is only one ${name} on the board: ${found[0].n || 'an arrow'}`);
    return { ids: found.map((i) => i.id), kind: name };
  }

  const run = text.match(new RegExp(`^(?:the |my )?(first|last) (?:(couple)|(${NUMBER}))(?: (?:of them|ones|cards|things|items|charts|drawings))?$`));
  if (run) { const list = listOf(ctx).filter((i) => i.n).sort((a, b) => a.n - b.n); const n = run[2] ? 2 : wordToNumber(run[3]); if (n > 0 && n <= list.length) return { ids: (run[1] === 'first' ? list.slice(0, n) : list.slice(-n)).map((i) => i.id) }; }

  // "Move session next to usage": the little word gets lost, and then only one thing may fit.
  const bare = options.names && !text.includes(' ') && kindOf(text) && !/^(?:one|thing|item|title|group)$/.test(text) ? listOf(ctx).filter(kindOf(text).test) : []; if (bare.length === 1) return { ids: [bare[0].id] };
  const one = oneNamed(text.replace(/^(?:the |that )?(one|card|thing|chart|note|box) (?:that's |that is )?(?:on|at|in|to)(?: the)? ((?:far |top |bottom )?(?:left|right|top|bottom|middle|cent(?:er|re)))(?: (?:side|corner))?$/, 'the $2 $1'), ctx);
  if (one) return { ids: [one.id] };

  // "The usage ones" are all of them. A bare "usage" has to be one.
  const group = text.match(/^(?:(?:all|both)(?: of)? )?(?:the |my |those |these )?(?:two |three |four )?(.+?) (?:ones|cards|things|charts|graphs|tables|drawings|panels|lists)$/);
  const some = group && (options.names || /ones$/.test(text)) ? named(group[1], ctx) : []; if (some.length) return { ids: some.map((i) => i.id) };
  const exact = options.names && / and |, /.test(text) ? named(text, ctx) : []; if (exact.length === 1) return { ids: [exact[0].id] };

  // "3 and the red note": each side has to be a reference by itself.
  if (/ and |, /.test(text)) {
    const sides = text.split(/,? and |, /).filter(Boolean);
    if (sides.length > 1 && sides.length < 12) {
      const parts = sides.map((side) => refs(side, ctx, options));
      // "Usage twitch and the parser": no comma is heard between two names.
      if (options.names) parts.forEach((part, i) => { parts[i] ||= inARow(sides[i], ctx); });
      if (parts.every(Boolean)) return { ids: [...new Set(parts.flatMap((p) => p.ids))] };
    }
  }
  const fits = options.names ? named(text, ctx) : []; if (fits.length > 1 && options.names !== 'all') throw whichOne(fits, text.replace(/^(?:the|my) /, ''));
  return fits.length ? { ids: fits.map((i) => i.id) } : null;
}
/** Names said one after the other, each of which fits one thing. */
function inARow(text, ctx) {
  const words = text.split(' '); const ids = [];
  for (let i = 0; i < words.length;) {
    let n = words.length - i; let found = []; for (; n > 0 && found.length !== 1; n -= 1) found = named(words.slice(i, i + n).join(' '), ctx);
    if (found.length !== 1) return null; ids.push(found[0].id); i += n + 1;
  }
  return ids.length > 1 ? { ids } : null;
}
/** Several references a command needs at once: null when one of them is none, so "put my usage next to my calendar" is not asked about before it is known to be a move. */
export function refsOf(phrases, ctx, options = {}) {
  let problem = null; const found = phrases.map((p) => { try { return refs(p, ctx, options); } catch (error) { if (!(error instanceof Problem)) throw error; problem ||= error; return error; } });
  if (found.some((f) => !f)) return null; if (problem) throw problem;
  return found;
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
  else if (VAGUE.test(name)) return null;
  else if (!about && all.length && (found = standing(name, all, ctx))) { /* by place, size or order */ } else {
    const color = !about && new RegExp(`^${COLOR}$`).test(name) ? colorOf(name) : null;
    const words = keywords(name);
    found = color ? all.filter((i) => i.color === color.token) : all.filter((i) => mentions(wordsOfItem(i, ctx.sessions), words));
    if (!found.length && !color) found = named(name, ctx, all);
  }
  // Right after "connect 6 to 1", "the arrow" is the new one.
  if (found.length > 1) { const fresh = found.filter((i) => ctx.made?.includes(i.id)); if (fresh.length === 1) return fresh[0]; throw whichOne(found); }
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
    if (n < 3 && PRONOUN.test(head.toLowerCase())) return [refs(head, ctx).ids, words.slice(n).join(' ')];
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
