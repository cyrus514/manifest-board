// Rules that put something new on the board: notes, words, shapes, frames, session cards. Pure, no DOM.
import { boundsOf, DEFAULT_SIZE, isNumbered, newId } from '../shared/ops.js';
import { arrange, beside, frameBox, lookingAt, roomFor, spaceNear, strangers } from './layout.js';
import { BOARD_COLOR, COLOR, colorOf, counted, fold, keywords, mentions, nameOf, NUMBER, numbersIn, idsOfNumbers, Problem, refs, said, seen, STATE_WORD, STATES, wordToNumber } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
export const SIDES = [
  ['left', '(?:over |just |right )?(?:to |on )?(?:the )?left(?: hand)?(?: side)? of'],
  ['right', '(?:over |just )?(?:to |on )?(?:the )?right(?: hand)?(?: side)? of'],
  ['above', '(?:just |right |directly )?(?:above|over(?! (?:(?:right |just )?(?:next|to|by|beside|near|on|there|here|close|under|below|above|left|right|the (?:left|right)|a)\\b))|on top of|onto)'],
  ['below', '(?:just |right |directly )?(?:below|underneath|beneath|under)'],
  ['next', '(?:right |over |up )?(?:next to|beside|alongside|near to|near|close to|closer to|adjacent to|against|by)'],
];
export const SIDE = SIDES.map(([, s]) => s).join('|');
export const sideOf = (text) => SIDES.find(([, s]) => rx(`^(?:${s})$`).test(text.trim()))[0];
export const SIDE_SAY = { left: 'left of', right: 'right of', above: 'above', below: 'below', next: 'next to' };

/** Makes add ops, with the number each new item will get so the answer can say it. */
export function adder(ctx) {
  const used = new Set(seen(ctx.real || ctx.board).map((i) => i.n)); // see `readAll`: numbers close up after a removal
  return (item) => {
    let n;
    if (isNumbered(item.type)) { n = 1; while (used.has(n)) n += 1; used.add(n); }
    return { op: 'add', item: { id: newId(), by: ctx.by || 'you', ...item, ...(n && { n }) } };
  };
}
export const change = (ops, say, reveal, more) => ({ kind: 'ops', ops, label: say.split('. ')[0].slice(0, 120), say, ...(reveal && { reveal }), ...more });

/* ---- "in blue", "next to 3" ---- */
/** Reads options that come before the words of a note. Every word has to fit, or the answer is null. */
function optionsIn(text, ctx, names = false) {
  const out = {}; let rest = text.trim();
  while (rest) {
    rest = rest.replace(/^(?:,|and\b)\s*/i, '');
    let m = rest.match(rx(`^(?:in |coloured |colored |that is |that's )?(${COLOR})(?: ink| colou?r)?(?=[\\s,]|$)`));
    if (m) { out.color = colorOf(m[1]); rest = rest.slice(m[0].length).trim(); continue; }
    m = rest.match(/^(?:right )?(?:here|on (?:the|this) board|to (?:the|this) board|in the (?:middle|cent(?:er|re)))(?=[\s,]|$)/i);
    if (m) { rest = rest.slice(m[0].length).trim(); continue; }
    m = rest.match(rx(`^(${SIDE}|on|to|for|at) (.+?)(?=,? (?:in|coloured|colored) ${COLOR}$|$)`));
    // "On twitch" may be what a note is about. "Next to twitch", or words that come after "saying", leave no doubt.
    const target = m && refs(m[2], ctx, { sounds: false, everything: false, loose: true, names: names || !/^(?:on|for)$/i.test(m[1]) });
    const far = !target && rest.match(/^(?:at|on|to) (?:the )?(?:very )?(top|bottom|left|right)(?: (?:side|edge))?(?: of (?:the |my |this )?(?:board|page|screen))?(?=[\s,]|$)/i);
    if (far) { out.edge = far[1].toLowerCase(); rest = rest.slice(far[0].length).trim(); continue; }
    if (!target) return null;
    out.near = { ids: target.ids, side: /^(?:on|to|for|at)$/i.test(m[1]) ? 'next' : sideOf(m[1]) };
    rest = rest.slice(m[0].length).trim();
  }
  return out;
}

const FREE_SIDE = `${SIDES[0][1]}|${SIDES[1][1]}|(?:right )?(?:next to|beside)`;
/** Takes "next to 3" and "in blue" off the end of free text. What is left is what the note says. */
function optionsAfter(text, ctx) {
  const out = {}; let rest = text;
  for (;;) {
    let m = !out.color && rest.match(rx(`^([^]*\\S)[\\s,]+(?:in|coloured|colored|(?:and )?(?:make|colou?r) it|(?:and )?make that) (${BOARD_COLOR})[.\\s]*$`));
    if (m) { out.color = colorOf(m[2]); rest = m[1]; continue; }
    m = !out.near && (rest.match(rx(`^([^]*\\S)[\\s,]+(?:and )?(?:put|place|stick|pin|leave) (?:it|that) (${SIDE}) (.+?)[.\\s]*$`)) || rest.match(rx(`^([^]*\\S)[\\s,]+(${FREE_SIDE}) (.+?)[.\\s]*$`)));
    // Only a plain number places the note. "Next to one" and "next to the door" are part of what it says.
    const numbers = m && !/^one$/i.test(m[3]) && numbersIn(m[3], { sounds: false });
    if (numbers) { out.near = { ids: idsOfNumbers(numbers, ctx), side: sideOf(m[2]) }; rest = m[1]; continue; }
    return [said(rest), out];
  }
}

const MARK = /(?:^|[\s,]+)(?:saying|that says?|which says|that reads|which reads|reading|says|to say|with the (?:text|words?|message|label|title)|with text|titled|called|named|labell?ed(?: as)?|labell?ed)(?:\s*:)?(?=\s|$|")|\s*:(?=\s|$|")/i;
/** Splits " in blue next to 3 saying hello" into options and words. Null when there is no such marker and no quotes. */
function wordsAfter(text, ctx, marks = MARK) {
  const quoted = text.match(/^([^"]*?)[\s,:]*"([^"]+)"[\s,]*([^"]*)$/);
  if (quoted) {
    const lead = quoted[1].replace(rx(`(?:${marks.source.split('|\\s*:')[0]})\\s*$`), '').replace(/[\s,]*(?:saying|that says|reading|called|labell?ed|named|titled)$/i, '');
    const before = optionsIn(lead, ctx, true); const after = before && optionsIn(quoted[3].replace(/[.,]$/, ''), ctx);
    return after ? [quoted[2].trim(), { ...before, ...after }] : null;
  }
  const m = text.match(marks);
  if (!m) return null;
  const before = optionsIn(text.slice(0, m.index), ctx, true);
  if (!before) return null;
  const [words, after] = optionsAfter(text.slice(m.index + m[0].length), ctx);
  return [words, { ...after, ...before }];
}

/* ---- Sizes that fit the words ---- */
function noteSize(text) {
  const lines = (w) => text.split('\n').reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / (w / 11))), 0);
  const w = text.length > 160 ? 320 : 220;
  return { w, h: Math.max(160, Math.min(900, lines(w) * 28 + 48)) };
}
function shapeSize(text, shape) {
  const [w, h] = text.length <= 24 ? [200, 112] : text.length <= 60 ? [260, 140] : [340, 200];
  return shape === 'rect' ? { w, h } : { w: Math.round(w * 1.2), h: Math.round(h * 1.25) };
}
const textSize = (text, size) => { const per = { s: 9, m: 11, l: 16, xl: 22 }[size]; const long = Math.max(...text.split('\n').map((l) => l.length)); return { w: Math.max(120, Math.min(720, Math.round(long * per + 24))), h: DEFAULT_SIZE.text.h }; };

/** Where something new goes, and what moves along for it: right beside what was named, or the free spot nearest to where they look. */
export function place(ctx, size, options) {
  const all = !options.near && options.edge && boundsOf(ctx.board); const { w, h } = size;
  if (all) return [{ top: { x: all.x, y: all.y - 40 - h }, bottom: { x: all.x, y: all.y + all.h + 40 }, left: { x: all.x - 40 - w, y: all.y }, right: { x: all.x + all.w + 40, y: all.y } }[options.edge], []];
  if (!options.near) return [spaceNear(ctx.board, size.w, size.h, lookingAt(ctx)), []];
  const { way, into, ...at } = beside(ctx.board, size, options.near.ids, options.near.side);
  return [at, roomFor(ctx.board, new Map([['new', { ...at, ...size }]]), way, () => into).ops];
}
const where = (ctx, options) => (options.near ? ` ${SIDE_SAY[options.near.side]} ${nameOf(options.near.ids, ctx.board)}` : '');
function addOne(ctx, item, options, name) {
  const [at, room] = place(ctx, { w: item.w, h: item.h }, options); const add = adder(ctx)({ ...item, ...at, ...(options.color && { color: options.color.token }) });
  return change([add, ...room], `Added ${options.color ? `${options.color.word} ` : ''}${name} ${add.item.n}${where(ctx, options)}`, [add.item.id]);
}

/* ---- Notes ---- */
const ADD = '(?:add|write|stick|put|make|create|leave|post|drop|place|pin|attach|insert|new|give me|draw)(?: up| down| me)?';
const SMALL_TALK = '(?:(?:new|quick|little|small|short|big|large|blank|empty|another) )*';
const NOTE = rx(`^(?:(${ADD}) )?(?:(a|an|another|one|the) )?${SMALL_TALK}(?:(${COLOR}) )?${SMALL_TALK}(?:sticky note|sticky|post-?it note|post-?it|note)\\b([^]*)$`);
const NOT_WORDS = /^\s*(?:$|\d|to|on|in|for|about|with|that|which|of|from|at|by|as|next|near|beside|under|above|below|between|per|\w+ing)\b/i;
const NOT_A_NOTE = /^\s*(?:cards?|sections?|apps?|lists?|boards?|templates?|icons?|systems?|widgets?|pads?|trackers?|tables?|pages?|forms?|columns?|fields?|box(?:es)?|areas?|back|again|charts?|frames?|style|styled|shaped|sized|like)\b/i;
const TASK = /^\s*to (?!(?:the|an?|my|this|that|these|those|it|each|every|all|both|everything|everyone|me|explain|describe|summari[sz]e|show|list|track|count|compare|say|read|chart|draw|go)\b)(?=[a-z]+ \S)/i; // "A note to call mum"
const CLAUSE = /^\s*that (?=(?:the|a|an|we|i|it|this|our|my|you|they|there|he|she|\S+ (?:is|are|was|were|has|have|needs?|must|should|will|can|did|does))\b)/i;

export function note(free, ctx) {
  const m = free.match(NOTE);
  if (!m) return null;
  const [, verb, article, color, rest] = m;
  if (article && /^the$/i.test(article) && !(MARK.test(rest) && /^(?:add|write|new|make|create)/i.test(verb || ''))) return null;
  let found = wordsAfter(rest, ctx);
  if (!found && CLAUSE.test(rest)) found = optionsAfter(rest.replace(CLAUSE, ''), ctx);
  if (!found && /^to self\b[\s:,]*/i.test(rest.trim())) found = optionsAfter(rest.trim().replace(/^to self\b[\s:,]*/i, ''), ctx);
  if (!found) {
    // "a note by seven, call Sam": the place, a pause, then the words.
    const cut = rest.match(/^([^,:;]*?)\s*[,:;]\s*(\S[^]*)$/); const place = cut && (cut[1] || verb) && !/^(?:please|thanks|thank you|now|ok|okay)\b\W*$/i.test(cut[2]) && optionsIn(cut[1], ctx);
    if (place) found = [cut[2], place];
  }
  if (!found && verb) {
    const options = optionsIn(rest, ctx);
    if (!options && TASK.test(rest)) found = optionsAfter(rest.replace(TASK, ''), ctx); if (!found && !options && article && !/^the$/i.test(article) && !NOT_WORDS.test(rest) && !NOT_A_NOTE.test(rest)) found = optionsAfter(rest, ctx);
    if (options) return (article || /^(?:add|new)/i.test(verb)) ? { ...addOne(ctx, { type: 'note', text: '', ...DEFAULT_SIZE.note }, { ...options, ...(color && { color: colorOf(color) }) }, 'an empty note'.replace(/^an /, options.color || color ? '' : 'an ')) } : null;
    if (!article && /^(?:add|new|write)$/i.test(verb) && !NOT_WORDS.test(rest)) found = optionsAfter(rest, ctx);
  }
  if (!found) return null;
  const [text, options] = found;
  if (!text) return addOne(ctx, { type: 'note', text: '', ...DEFAULT_SIZE.note }, { ...options, ...(color && { color: colorOf(color) }) }, options.color || color ? 'empty note' : 'an empty note');
  if (color) options.color = colorOf(color);
  return addOne(ctx, { type: 'note', text, ...noteSize(text) }, options, 'note');
}
function jot(free, ctx) {
  const m = free.match(/^(?:write|jot|note) down(?: that| this)?\s*:?\s+(?!what|how|why|which|who|when|where|a summary|the|every|all|some|each)([^]+)$/i);
  if (m && /\b(?:in|as|into) an? (?:\w+ )?(?:map|chart|table|diagram|timeline|list|checklist|graph|plan)[.\s]*$/i.test(m[1])) return null; // that is a drawing
  // "Note buy milk".
  const short = !m && free.match(rx(`^note (?!(?:the|an?|one|that|this|to|on|in|for|about|with|of|from|at|over|up|down|left|right|taking|is|are|should|needs?|has|saying|says|${SIDE}|${COLOR}|bigger|smaller|wider|taller)\\b|#?\\d)([a-z]\\S* \\S.*)$`)); if (!m && !short) return null;
  const [text, options] = optionsAfter((m || short)[1], ctx);
  return addOne(ctx, { type: 'note', text, ...noteSize(text) }, options, 'note');
}
/** "Add eggs to note 6": one more line in it. */
function append(free, ctx) {
  const m = free.match(/^(?:add|write|put) (?!(?:an?|the|some|more|my|another|all|each|every|this|that|these|those|it|them|notes?|arrows?|lines?|text|colou?r|details?|links?|\d+)\b)([^]+?) (?:to|on|onto|in|into) ((?:the )?(?:note|sticky)(?: number)? #?\d+|(?:the |my )?(?:\S+ ){0,3}note)[.\s]*$/i); if (!m || MARK.test(m[1])) return null;
  const found = refs(m[2], ctx, { names: true, sounds: false, everything: false }); const item = found?.ids.length === 1 && ctx.board.items[found.ids[0]]; if (!item || item.type !== 'note' || item.id === ctx.board.items[refs(m[1], ctx, { names: 'all', sounds: false })?.ids[0]]?.id) return null;
  const text = [item.text, said(m[1])].filter(Boolean).join('\n'); const h = Math.max(item.h, noteSize(text).h);
  return change([{ op: 'update', id: item.id, patch: { text, ...(h > item.h && { h }) } }, ...(h > item.h ? roomFor(ctx.board, new Map([[item.id, { x: item.x, y: item.y, w: item.w, h }]])).ops : [])], `Added "${said(m[1])}" to ${item.n}`, [item.id]);
}
/** "Add three notes", "make 4 boxes": empty ones, side by side. */
function many(cmd, ctx) {
  const m = cmd.match(rx(`^(?:add|make|create|put|give me|draw) (${NUMBER}|a couple(?: of)?|a few) (?:(?:more|new|empty|blank|sticky|little|big) )*(?:(${COLOR}) )?(?:(?:more|new|empty|blank|sticky|little|big) )*(notes|stickies|boxes|circles|diamonds)$`)); if (!m) return null;
  const n = /couple/i.test(m[1]) ? 2 : /few/i.test(m[1]) ? 3 : wordToNumber(m[1]); if (!(n > 1 && n <= 20)) return null;
  const kind = { n: 'note', s: 'note', b: 'box', c: 'circle', d: 'diamond' }[m[3][0].toLowerCase()]; const shape = { box: 'rect', circle: 'ellipse', diamond: 'diamond' }[kind]; const color = m[2] && colorOf(m[2]);
  const size = shape ? shapeSize('', shape) : DEFAULT_SIZE.note; const cols = Math.min(n, Math.max(4, Math.ceil(Math.sqrt(n)))); const rows = Math.ceil(n / cols); const [w, h] = [cols * (size.w + 40) - 40, rows * (size.h + 40) - 40];
  const at = spaceNear(ctx.board, w, h, lookingAt(ctx)); const add = adder(ctx);
  const ops = Array.from({ length: n }, (_, i) => add({ type: shape ? 'shape' : 'note', ...(shape && { shape }), text: '', x: at.x + (i % cols) * (size.w + 40), y: at.y + Math.floor(i / cols) * (size.h + 40), ...size, ...(color && { color: color.token }) }));
  return change(ops, `Added ${n} ${color ? `${color.word} ` : ''}${kind === 'box' ? 'boxe' : kind}s: ${ops[0].item.n} to ${ops.at(-1).item.n}`, ops.map((o) => o.item.id));
}

/* ---- Words straight on the board ---- */
const TEXT = rx(`^(add|write|put|insert|place|type|create|make)(?: me)? (?:(some|a|an|the|another) )?(?:(big|large|huge|small|little|new) )?(?:(${COLOR}) )?(text|title|heading|headline|caption)\\b([^]*)$`);
export function words(free, ctx) {
  let text; let options; let size = 'm'; let color = null;
  const m = free.match(TEXT);
  if (m) {
    const [, verb, article, big, tint, kind, rest] = m;
    if (/^\s*$/.test(rest)) throw new Problem('Say what to write, for example "add text Release plan".');
    [text, options] = wordsAfter(rest, ctx) || (/^(?:add|write|insert|type)$/i.test(verb) && (!/^the$/i.test(article || '') || /^(?:title|heading|headline)$/i.test(kind)) && !/^\s*(?:back|again)\b/i.test(rest) && !NOT_WORDS.test(rest) && !/^\s*(?:labels?|box(?:es)?)\b/i.test(rest) ? optionsAfter(rest, ctx) : []);
    if (text === undefined) return null;
    if (/^(?:title|heading|headline)$/i.test(kind) || /^(?:big|large|huge)$/i.test(big || '')) size = 'l';
    if (/^(?:small|little)$/i.test(big || '') || /^caption$/i.test(kind)) size = 's';
    if (tint) color = colorOf(tint);
  } else {
    const quoted = free.match(/^write\s+"([^"]+)"\s*([^"]*)$/i);
    const plain = !quoted && free.match(/^(?:write|type) (?!a |an |the |some |my |what|how|why|who|when|where|down|out|up |every|all |each |code|notes)([^]+?) on (?:the|this) (?:board|whiteboard)[.\s]*$/i);
    const by = !quoted && !plain && free.match(rx(`^write (?!a |an |the |some |my |what|how|why|who|when|where|down|out|up |every|all |each |code|notes)([^]+?) (${SIDE}) (#?\\d+)[.\\s]*$`));
    if (quoted) { text = quoted[1]; options = optionsIn(quoted[2].replace(/\.$/, ''), ctx); } else if (plain) { text = said(plain[1]); options = {}; } else if (by) { text = said(by[1]); options = { near: { ids: idsOfNumbers([Number(by[3].replace('#', ''))], ctx), side: sideOf(by[2]) } }; }
    if (!options) return null;
  }
  if (!text) throw new Problem('Say what to write, for example "add text Release plan".');
  return addOne(ctx, { type: 'text', text, size, ...textSize(text, size) }, color ? { ...options, color } : options, 'text');
}

/* ---- Boxes, circles, diamonds ---- */
const SHAPE = rx(`^(${ADD}) (?:(a|an|another|the|one) )?${SMALL_TALK}(?:(${COLOR}) )?${SMALL_TALK}(box|rectangle|square|circle|oval|ellipse|diamond|rhombus|decision)\\b([^]*)$`);
const SHAPE_KIND = { box: 'rect', rectangle: 'rect', square: 'rect', circle: 'ellipse', oval: 'ellipse', ellipse: 'ellipse', diamond: 'diamond', rhombus: 'diamond', decision: 'diamond' };
export function shape(free, ctx) {
  const m = free.match(SHAPE);
  if (!m || /^the$/i.test(m[2] || '')) return null;
  const [, , , color, word, rest] = m; const kind = SHAPE_KIND[word.toLowerCase()];
  let found = wordsAfter(rest, ctx);
  if (!found) { const options = optionsIn(rest, ctx); if (options) found = ['', options]; }
  if (!found) return null;
  const [text, options] = found;
  if (color) options.color = colorOf(color);
  return addOne(ctx, { type: 'shape', shape: kind, text, ...shapeSize(text, kind) }, options, kind === 'rect' ? 'box' : kind === 'ellipse' ? 'circle' : 'diamond');
}

/* ---- Frames ---- */
const NAMED = '(?:called|named|titled|labelled|labeled|as|with the title|(?:and )?(?:call|name) (?:it|them|that))';
export function frame(free, ctx) {
  let m = free.match(rx(`^(?:add|put|draw|make|create|place) (?:a |an |another )?(?:(${COLOR}) )?(?:frame|box|border|rectangle|group|section)(?: ${NAMED} (.+?))? a?round (.+?)(?:,? ${NAMED} (.+))?$`));
  let parts = m && { color: m[1], title: m[2] || m[4], what: m[3] };
  if (!m) {
    m = free.match(rx(`^(?:group|frame|wrap|gather|box) (.+?)(?: together| up)?(?:,? (?:in|into|inside|with|under)(?: a| an| one| the)?(?: (${COLOR}))? (?:frame|group|box|section))?(?:,? ${NAMED} (.+))?$`))
      || free.match(rx(`^(?:put|place|move) (.+?) (?:in|into|inside) (?:a |an |one )(?:(${COLOR}) )?(?:frame|group|section|box)(?:,? ${NAMED} (.+))?$`));
    parts = m && { what: m[1], color: m[2], title: m[3] };
    if (!m && (m = free.match(rx(`^(?:make|create|form|add) (?:a |an |one )?(?:(${COLOR}) )?(?:group|frame|section) (?:of|with|from|out of|for|containing) (.+?)(?:,? ${NAMED} (.+))?$`)))) { parts = { what: m[2], color: m[1], title: m[3] }; if (!refs(parts.what, ctx, { names: true })) return null; }
  }
  if (!m) {
    m = free.match(rx(`^(?:add|draw|make|create|new) (?:a |an |another )?(?:(${COLOR}) )?frame(?:,? ${NAMED} (.+))?$`));
    if (!m) return null;
    const title = said(m[2] || '');
    return addOne(ctx, { type: 'frame', title, ...DEFAULT_SIZE.frame }, m[1] ? { color: colorOf(m[1]) } : {}, title ? `"${title}" as frame` : 'frame');
  }
  const found = refs(parts.what, ctx, { names: true, loose: true });
  if (!found) return null;
  const ids = found.ids.filter((id) => ctx.board.items[id].type !== 'arrow');
  if (!ids.length) throw new Problem('There is nothing there to group.');
  const title = said(parts.title || '');
  // Things in between would end up in the frame by accident, so then the group is brought together first.
  let ops = []; let box = frameBox(ctx.board, ids);
  if (ids.length > 1 && strangers(ctx.board, ids).length) {
    const laid = arrange(ctx.board, ids, 'grid', { pad: true }); ops = laid.ops;
    box = { x: laid.box.x - 40, y: laid.box.y - 64, w: laid.box.w + 80, h: laid.box.h + 104 };
  }
  const add = adder(ctx)({ type: 'frame', title, ...box, ...(parts.color && { color: colorOf(parts.color).token }) });
  return change([...ops, add], `Grouped ${nameOf(ids, ctx.board, found.kind)} in frame ${add.item.n}${title ? `, "${title}"` : ''}`, [add.item.id]);
}

/* ---- Session cards, by title ---- */
const UNDONE = { kind: 'view', action: 'undo', args: { times: 1 }, say: '' };
export function bringBack(cmd, ctx) {
  // "Bring 3 back": numbers close up, so what was 3 is only found by taking the last change back.
  const one = cmd.match(/^(?:bring|put|get|restore) (?:back )?((?:number |card |#)?\d+|(?:the |my )?.+? (?:one|card|chart|drawing|note))(?: back)?$/i) || cmd.match(/^(?:bring|put|get|give me|restore) (?:back )?(.+?)(?: back)?$/i); let here = null;
  if (one && /\bback\b|^restore/i.test(cmd) && !/session/i.test(cmd)) try { here = refs(one[1], ctx, { names: 'all' }); } catch (error) { if (!(error instanceof Problem)) throw error; if (ctx.last?.gone) return UNDONE; throw new Problem('To bring back what was just removed, say "undo".'); }
  if (here) return { kind: 'view', action: 'zoomTo', args: { ids: here.ids }, say: `${nameOf(here.ids, ctx.board)} ${here.ids.length > 1 ? 'are' : 'is'} on the board. To bring back what was just removed, say "undo"` };
  let m = cmd.match(rx(`^(?:add|put|bring|restore)(?: back)? (?:all )?(?:of )?(?:the |my )?(?:(${STATE_WORD}) )?sessions(?: back)?(?: (?:on|to|onto) (?:the )?board)?$`));
  const seated = new Set(seen(ctx.board).filter((i) => i.type === 'session').map((i) => i.sessionId));
  if (m) {
    const state = m[1] && STATES[m[1].toLowerCase()];
    const list = ctx.sessions.filter((s) => !seated.has(s.id) && (!state || s.state === state)).slice(0, 24);
    if (!list.length) throw new Problem(`Every ${state ? `${state} ` : ''}session is already on the board`, 'info');
    return seat(list, ctx, `Added ${counted(list.length, 'session card')}`);
  }
  m = cmd.match(/^(?:add|put|bring|restore)(?: back)? (?:the |my |a )?(?:session|card)(?: card)?(?: (?:called|named|titled|about|for|on))? (.+?)(?: back)?(?: (?:on|to|onto) (?:the )?board)?$/i)
    || cmd.match(/^(?:add|put|bring|restore)(?: back)? (?:the |my )?(.+?) session(?: card)?(?: back)?(?: (?:on|to|onto) (?:the )?board)?$/i)
    || cmd.match(/^(?:add|bring|put) back (?:the )?(.+)$/i);
  if (!m || /^(?:that|this|it)$/i.test(m[1])) return null;
  const query = said(m[1]); const terms = keywords(query); if (/ (?:in|of|on|from) (?:number |card |#)?\d+$/i.test(query)) return null;
  const exact = ctx.sessions.filter((s) => fold(s.title || '') === fold(query));
  const byTitle = ctx.sessions.filter((s) => mentions(s.title || '', terms));
  const any = ctx.sessions.filter((s) => mentions([s.title, s.project, s.branch].filter(Boolean).join(' '), terms));
  const hits = [exact, byTitle, any].find((l) => l.length) || [];
  const away = hits.filter((s) => !seated.has(s.id));
  if (!hits.length && ctx.last?.gone && /\bback\b|^restore/i.test(cmd)) return UNDONE;
  if (!hits.length) throw new Problem(`No session title matches "${query}". Say "show sessions" to see them all${/\bback\b|^restore/i.test(cmd) ? ', or "undo" to bring back what was just removed' : ''}.`);
  if (!away.length) {
    const item = seen(ctx.board).find((i) => i.type === 'session' && i.sessionId === hits[0].id);
    return { kind: 'view', action: 'zoomTo', args: { ids: [item.id] }, say: `That session is already on the board as ${item.n}` };
  }
  // Of several with that name, the one last worked on, and which one is said.
  const [latest] = [...away].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); const result = seat([latest], ctx);
  return away.length > 1 ? { ...result, say: `${result.say}, the latest of ${away.length} that fit` } : result;
}
function seat(list, ctx, say) {
  const add = adder(ctx); const ops = []; const extra = [];
  for (const s of list) {
    const { w, h } = DEFAULT_SIZE.session;
    const at = spaceNear({ items: { ...ctx.board.items, ...Object.fromEntries(extra) }, order: [...ctx.board.order, ...extra.map(([id]) => id)] }, w, h, lookingAt(ctx));
    const op = add({ type: 'session', sessionId: s.id, ...at, w, h });
    ops.push(op); extra.push([op.item.id, op.item]);
  }
  return change(ops, say || `Added "${list[0].title}" as ${ops[0].item.n}`, ops.map((o) => o.item.id));
}

export const adding = { first: [frame, many, append, note, jot, words, shape], last: [bringBack] };
