// What a sentence means. Simple board commands come back as changes to make at once; anything else goes to Claude. Pure, no DOM.
import { applyOps, byNumber } from '../shared/ops.js';
import { adding } from './add.js';
import { reading } from './apps.js';
import { changing } from './change.js';
import { looking, plainZoom } from './look.js';
import { mend, working } from './work.js';
import { elsewhere, BOARD_COLOR, NUMBER, noSuch, Problem, straighten, stripLead, stripTail, wordToNumber } from './words.js';

const context = (ctx = {}) => ({ selection: [], recent: [], sessions: [], sources: [], viewport: null, ...ctx, board: ctx.board || { items: {}, order: [] } });

/**
 * parse(text, { board, selection, sessions, viewport, sources?, recent?, scene?, by? }) returns one of
 *   {kind:'ops', ops, label, say, reveal?, fit?, scene?} · {kind:'view', action, args, say} · {kind:'ai', prompt, targets} · {kind:'problem', say, tone?:'info'}
 * `recent` is what the last command touched, for "it" when nothing is selected. `scene` is the id of the scene last shown.
 */
export function parse(text, options) {
  const ctx = context(options); const raw = straighten(text);
  const free = stripLead(raw) || raw; const cmd = plainZoom(stripTail(free));
  if (!cmd) return { kind: 'problem', say: 'Type or say what the board should do, for example "connect 3 to 5".' };
  try {
    for (const [rules, words] of [[looking.free, free], [looking.first, cmd], [reading, cmd], [working, cmd], [adding.first, free], [changing.free, free], [changing.cmd, cmd], [adding.last, cmd], [looking.last, cmd]]) {
      for (const rule of rules) { const found = rule(words, ctx); if (found) return found; }
    }
    return { kind: 'ai', prompt: raw, targets: targetsIn(cmd, ctx) };
  } catch (error) {
    if (error instanceof Problem) return { kind: 'problem', say: error.message, ...(error.tone === 'info' && { tone: 'info' }) };
    throw error;
  }
}

/* ---- What a request for Claude points at ---- */
const KIND = '(?:cards?|items?|notes?|sessions?|agents?|box(?:es)?|charts?|graphs?|visuals?|diagrams?|drawings?|shapes?|frames?|images?|pictures?|circles?|plates?|numbers?)';
const SURE_VERB = '(?:turn|change|update|edit|redo|redraw|fix|explain|summari[sz]e|compare|improve|rewrite|simplify|extend|expand|describe|convert|animate|annotate|rebuild|replace|translate|finish|connect|colou?r|move|rename|remove|delete)';
const SOFT_WORD = '(?:make|draw|give|show|use|take|split|label|highlight|about|on|in|of|with|beside|near|next to|under|above|below|between|around|to|from|for|into|inside|like|and|what)';
const COUNTED = /^\s*(?:%|°|[.:/-]\d|k\b|m\b|x\b|px\b|st\b|nd\b|rd\b|th\b|am\b|pm\b|(?:more|other|most|biggest|largest|longest|latest|recent|best|top|different|new|separate|main|key|random|busiest|big|small|by|or|percent|day|week|hour|minute|month|year|second|step|column|row|part|point|line|page|word|people|person|out of)\b|(?!(?:is|has|was|as|this|its|does|plus|across|vs|versus|looks|says|shows|less)\b)[a-z]+s\b)/i;
const GOES_ON = rx(`^\\s*(?:$|[,.;:!?]|(?:to|into|and|so|as|a|an|the|with|in|on|by|from|look|more|less|like|that|which|is|has|for|using|again|instead|but|show|did|does|needs|${BOARD_COLOR}|\\w+er)\\b)`);
function rx(source) { return new RegExp(source, 'i'); }

/** Plate numbers a request names: "turn 7 into", "card 3", "#5". Not amounts: "14 days", "top 5". Throws Problem when a plain reference has no item. */
function targetsIn(text, ctx) {
  const out = new Set(); const missing = [];
  const each = new RegExp(`(?:(#|\\b${KIND} (?:number |#)?)|\\b(${SURE_VERB} (?:the |number |up )?)|\\b(${SOFT_WORD} ))(${NUMBER})(?![\\w])`, 'gi');
  let m;
  while ((m = each.exec(text))) {
    const rest = text.slice(each.lastIndex); const before = text.slice(0, m.index);
    const n = wordToNumber(m[4]); const digits = /^\d/.test(m[4]); const sure = Boolean(m[1] || m[2]);
    if (COUNTED.test(rest) || /\b(?:top|last|first|past|next|step|version|section|chapter|part|least|than|every|scale|out)\s*$/i.test(before)) continue;
    // A bare "one" or "from 1 to 10" is an amount far more often than a plate.
    if (!sure && (!GOES_ON.test(rest) || (!digits && n < 3) || (/^(?:from|to)/i.test(m[3]) && rx(`from ${NUMBER} to `).test(text)))) continue;
    if (m[2] && !digits && n === 1 && !GOES_ON.test(rest)) continue;
    const take = (value, must) => { const item = byNumber(ctx.board, value); if (item) out.add(item.id); else if (must) missing.push(value); };
    take(n, sure);
    // "compare 3, 5 and 7": the list goes on.
    if (!sure) continue;
    const more = new RegExp(`^(?:,? and |, )(${NUMBER})(?![\\w])`, 'i'); let tail = rest; let next;
    while ((next = tail.match(more)) && !COUNTED.test(tail.slice(next[0].length))) { take(wordToNumber(next[1]), true); tail = tail.slice(next[0].length); }
  }
  if (missing.length) throw new Problem(noSuch([...new Set(missing)], ctx.board));
  if (/\b(?:this|these|it|them|those|selected|selection)\b/i.test(text)) for (const id of ctx.selection) if (ctx.board.items[id]) out.add(id);
  // "Make it a pie chart" right after a drawing means that drawing.
  if (!out.size && /^(?:turn|change|make|redo|redraw|update|convert|fix|explain|simplify|improve|animate|extend|give|add|edit)\b.*\b(?:it|this|that|them)\b/i.test(text)) for (const id of ctx.recent) if (ctx.board.items[id]) out.add(id);
  return [...out];
}

/* ---- Several commands in one breath ---- */
const VERB = '(?:connect|link|disconnect|move|put|place|bring|send|swap|make|colou?r|paint|turn|rename|change|duplicate|copy|remove|delete|clear|group|frame|tidy|arrange|line up|stack|align|add|write|zoom|show|go|find|open|close|select|undo|redo|save|use|switch|draw|create|refresh)';
const FREE_TEXT = /\b(?:saying|says?|called|named|titled|labell?ed|reads?|reading|text|heading|title|rename|call|down|save|remember)\b|:|"/i;

/** Cuts at "then" and new lines, and at "and" or a full stop when a new command clearly follows. Quoted words are never cut. */
export function split(text) {
  const kept = []; const safe = straighten(text).replace(/"[^"]*"/g, (q) => `"${kept.push(q) - 1}"`);
  const back = (s) => s.replace(/"(\d+)"/g, (_, i) => kept[Number(i)]).trim();
  const parts = [];
  for (const piece of safe.split(/\n+|[\s,;.]+(?:and )?then[\s,]+|;\s+/i)) {
    let rest = piece;
    const next = new RegExp(`(?:,? and (?:also )?|\\.\\s+|, )(?=(?:please )?${VERB}\\b)`, 'i');
    for (let m = rest.match(next); m; m = rest.match(next)) {
      const head = rest.slice(0, m.index);
      if (FREE_TEXT.test(head)) break; // What follows may be part of the note.
      parts.push(head); rest = rest.slice(m.index + m[0].length);
    }
    parts.push(rest);
  }
  return parts.map(back).filter((p) => stripTail(p));
}

const clone = (board) => ({ ...board, items: Object.fromEntries(Object.entries(board.items).map(([id, item]) => [id, { ...item }])), order: [...board.order] });
/** The ids a result is about, which is what "it" means next. */
export const touched = (result) => (result.kind === 'ops' ? result.reveal : result.args?.ids || (result.args?.id && !result.args.box ? [result.args.id] : null)) || [];

/**
 * The commands in a sentence, in order. More than one only when every part is a simple command by itself; otherwise the whole
 * sentence is one request. Each part is read against the board as the parts before it leave it, so "it" and new numbers work.
 */
export function parseAll(text, options) {
  const steps = readOrMend(text, options); if (steps.length > 1 || steps[0].kind !== 'ai') return steps;
  // "Clear the board. I don't understand it." People say why. That is no reason to ask Claude, unless they also want something.
  const m = straighten(text).match(/^([^.!?\n"]+)[.!?]+\s+((?:i|i'm|it|it's|that|that's|this|there|there's|sorry|thanks?|because|cause)\b[^]*)$/i);
  if (!m || /\b(?:want|need|like|would|should|please|make|draw|show|put|add|can you|could|let's|chart|table)\b/i.test(m[2].replace(/\b(?:don't|didn't|doesn't|do not|did not|never) (?:want|need|like)\b/gi, ''))) return steps;
  const first = readOrMend(m[1], options);
  return first.every((s) => s.kind === 'view' || s.kind === 'ops') && !/\b(?:add|write|create|new|connect|link)\b/i.test(m[1]) ? first : steps;
}
function readOrMend(text, options) {
  const heard = readAll(text, options); const sure = (steps) => steps.every((s) => s.kind === 'ops' || s.kind === 'view');
  const better = sure(heard) ? text : mend(text); if (better === text) return heard;
  const again = readAll(better, options);
  if (sure(again)) return again;
  // Claude gets the words as they came, and reads through a lost letter by itself. What they point at is worked out here.
  if (heard[0].kind === 'ai') return again[0].kind === 'ai' ? [{ ...heard[0], targets: again[0].targets.length ? again[0].targets : heard[0].targets }] : again;
  return heard;
}
function readAll(text, options) {
  const ctx = context(options); const parts = split(text);
  if (parts.length < 2 || parts.length > 12) return [parse(text, ctx)];
  const steps = []; const now = { ...ctx, board: clone(ctx.board) }; const real = clone(ctx.board);
  // "Remove 3 and move 4 left": 4 is the one they see as 4, although it is 3 once the other is gone. So the numbers they see stay valid.
  const change = (ops) => { applyOps(real, ops); now.real = real; now.board = clone(real); for (const item of Object.values(ctx.board.items)) if (item.n && now.board.items[item.id]) now.board.items[item.id].n = item.n; };
  for (const part of parts) {
    const step = parse(part, now);
    if (step.kind === 'ai') return [parse(text, ctx)];
    if (step.kind === 'problem' && step.tone !== 'info') {
      const whole = parse(text, ctx);
      return [whole.kind === 'ops' || whole.kind === 'view' || (whole.kind === 'ai' && elsewhere(text, ctx.sources)) ? whole : { kind: 'problem', say: `${step.say.replace(/\.?$/, '.')} Nothing was changed.` }];
    }
    if (step.kind === 'ops') { change(step.ops); if (step.scene) now.scene = step.scene; }
    if (step.args?.box) now.scene = step.args.id;
    const about = touched(step).filter((id) => now.board.items[id]);
    if (about.length) { now.selection = about; now.recent = about; }
    steps.push(step);
  }
  return steps;
}
