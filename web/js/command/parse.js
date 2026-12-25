// What a sentence means. Simple board commands come back as changes to make at once; anything else goes to Claude. Pure, no DOM.
import { applyOps, byNumber } from '../shared/ops.js';
import { adding } from './add.js';
import { reading } from './apps.js';
import { changing } from './change.js';
import { looking, plainZoom } from './look.js';
import { mend, working } from './work.js';
import { COLOR, elsewhere, BOARD_COLOR, NUMBER, noSuch, Problem, straighten, stripLead, stripTail, wordToNumber } from './words.js';

const context = (ctx = {}) => ({ selection: [], recent: [], sessions: [], sources: [], viewport: null, ...ctx, board: ctx.board || { items: {}, order: [] } });

/**
 * parse(text, { board, selection, sessions, viewport, sources?, recent?, scene?, by? }) returns one of
 *   {kind:'ops', ops, label, say, reveal?, fit?, scene?} · {kind:'view', action, args, say} · {kind:'ai', prompt, targets} · {kind:'problem', say, tone?:'info'}
 * `recent` is what the last command touched, for "it" when nothing is selected. `scene` is the id of the scene last shown.
 */
export function parse(text, options) {
  const ctx = context(options); const raw = straighten(text);
  const free = stripLead(raw) || raw; const cmd = plainZoom(stripTail(free)).replace(/\bclaude(?:'s)?(?: code)? (?=sessions?\b)/gi, '');
  if (!cmd) return { kind: 'problem', say: 'Type or say what the board should do, for example "connect 3 to 5".' };
  try {
    const found = follow(free, cmd, ctx); if (found) return found;
    const other = plainly(cmd); const again = other !== cmd && follow(other, other, ctx); if (again) return again;
    return { kind: 'ai', prompt: raw, targets: targetsIn(cmd, ctx) };
  } catch (error) {
    if (error instanceof Problem) return { kind: 'problem', say: error.message, ...(error.tone === 'info' && { tone: 'info' }) };
    throw error;
  }
}

function follow(free, cmd, ctx) {
  for (const [rules, words] of [[looking.free, free], [looking.first, cmd], [reading, cmd], [working, cmd], [adding.first, free], [changing.free, free], [changing.cmd, cmd], [adding.last, cmd], [looking.last, cmd]]) {
    for (const rule of rules) { const found = rule(words, ctx); if (found) return found; }
  }
  return null;
}

/* ---- The same command in fewer words ---- */
const OUT_LOUD = /(?:^|(?<=\s)|,\s*)(?:u+h*m+|u+h+|er+m*|hm+|basically|actually|really|literally|maybe|perhaps|please|just|kind of|kinda|sort of|somehow|you know|i mean|i guess|or something|also|like(?=,)|(?<=, )like)(?=[\s,]|$),?/gi;
const NO_WAIT = rx(`(#?\\b${NUMBER})[\\s,.]+(?:oh |uh |um )?(?:no wait|wait no|no no|no|wait|sorry|i mean(?:t)?|make that|or rather|rather|oops|scratch that)[\\s,.]+(?:(?:no|not that|i mean(?:t)?|sorry|to|number|make (?:it|that)) )*(#?${NUMBER})\\b`);
const BIG = "(?:(?:a (?:little )?bit|a little|a lot|much|way|far|even|slightly|twice as|half as) )*(?:big|bigger|larger|large|huge|smaller|small|tiny|wider|wide|narrower|taller|tall|shorter)(?: (?:a (?:little )?bit|a little|a lot))?";
const AT = `(?:(?:right |just |over )?(?:next to|beside|near|close to|closer to|above|below|under|underneath|on top of|between|inside)|(?:to |on )?the (?:left|right)(?: side)? of|left of|right of|away from) .+`;
const LAID = '(?:side by side|next to (?:each other|one another)|together|in (?:a|one) (?:row|line|column|grid|frame|group|stack)|on top of each other|(?:to|on|at|in) the (?:left|right|top|bottom|middle|cent(?:er|re))(?: (?:left|right|corner|side))?|(?:further |more )?(?:up|down|left|right)(?: a (?:bit|little|lot))?|higher|lower|here|out of the way|in (?:front|the back)|closer together)';
const WANT = "(?:i (?:think|guess|wish|want|need|prefer|would (?:like|love|prefer)|like)|i'd (?:like|love|prefer|rather)|it(?:'d| would) be (?:nice|good|great|better|cool|nicer)(?: if| to have)?|what if|how about|what about|can|could|let|have|get|would|should|shouldn't|see|to (?:have|see|get)|that)";
const BE = "(?:(?:(?:should|needs?|must|has|have|ought|could|can|would|might|to|supposed) ?)+(?:to )?(?:be|go|get|sit|come|look|move|stay|appear)|was|were|is|are|be|go|goes|belongs?)";
/** Ways round a command, each with the plain command it stands for. Only read when the sentence was no command as it came, and what comes out has to be one completely. */
const ROUND = [
  [/^(?:would you mind|do you mind|mind|how about|what about|try|start|keep|consider|i suggest|help me with|help with) (\w+?)ing\b/i, (_, stem) => VERBS.find((v) => v === stem || v === `${stem}e` || `${v}${v.at(-1)}` === stem) || `${stem}ing`],
  [/\b(next|close|closer) (?:too|two|2) (?=\S)/gi, '$1 to '], [/ too (?=(?:the |number |card |#)?\S)(?!small|big|large|wide|tall|far|close|tiny|long|short|high|low)/gi, ' to '], [/(?<!\b(?:to|and|with)) too$/i, ''],
  [NO_WAIT, '$2'], [rx(`^(.*\\b${NUMBER}),? not (?:to )?(?:number )?#?${NUMBER}$`), '$1'],
  [/^(?:take|grab|get|pick up|pick|select|find) (.+?),? and (?:then )?(move|put|place|make|connect|link|bring|send|set|drag|slide|stick|push|pull|turn|resize|shrink|enlarge|duplicate|copy|swap) (?:it|them|that|this|those|these)\b/i, '$2 $1'],
  [rx(`^(${AT.replace('.+', '(?:#|number |card |the )?\\S+(?: one)?')}),? (?:i want |i need |please )?(?:put|place|move|add|stick) (?!an? |another )(.+)$`), 'put $2 $1'],
  [/^(?:make|have) (.+?) (?:point|go|lead|connect) to (.+)$/i, 'connect $1 to $2'], [/^stack (.+?) ((?:right )?(?:on top of|on|under|underneath|below|above)) (.+)$/i, 'put $1 $2 $3'], [/^(put .+?) on (?=(?:the )?\S+(?: one)?$)(?!(?:the )?(?:left|right|top|bottom|board|screen)\b)/i, '$1 on top of '],
  [/^(?:move|go|shift|nudge|scoot|slide)(?: over)?(?: to the| to)? (left|right|up|down)( .+)?$/i, 'move it $1$2'], [rx(`^(?:make |even |a bit |a little |much |way )*(${BIG})$`), 'make it $1'],
  [/^(?:show|see|view|let me see|i want to see|open|look at)(?: me)? (.+?) (?:bigger|closer|larger|up close|close up|in (?:more )?detail|full size|on its own)$/i, 'zoom to $1'],
];
/** Wishes and statements: "1 should be next to 4", "it's too small". The first that fits is what they want. */
const WISHES = [
  [rx(`^(?:${WANT} )*(.+? and .+?) (?:${BE} )?(?:switch(?:ed)?|swap(?:ped)?|traded?)(?: places| around| over)?$`), 'swap $1'],
  [rx(`^(?:${WANT} )*(.+?)(?:'?s| is| are|'re| looks?| seems?)(?: way| a bit| a little| just| far| much)* too (?:(big|large|huge)|(small|tiny)|(wide)|(narrow|thin)|(tall|long|high)|(short))$`), (all, what, big, small, wide, thin, tall) => `make ${what} ${big ? 'smaller' : small ? 'bigger' : wide ? 'narrower' : thin ? 'wider' : tall ? 'shorter' : 'taller'}`],
  [rx(`^(?:${WANT} )*(.+?) (?:${BE} )?(?:called|named|renamed(?: to)?) (.+)$`), (all, what, name) => (new RegExp(`^(?:${WANT} |.*\\b${BE} )`, 'i').test(all) ? `rename ${what} to ${name}` : all)],
  [rx(`^(?:${WANT} )*(.+?) (?:${BE} )?(?:connected|linked|joined|tied|hooked up) (?:to|with) (.+)$`), 'connect $1 to $2'], [rx(`^(?:${WANT} )*(.+? and .+?) (?:${BE} )?(?:connected|linked|joined)(?: together)?$`), 'connect $1'],
  [rx(`^(?:an? )?(?:arrow|line)s? (from|between) (.+)$`), 'draw an arrow $1 $2'], [rx(`^(#?${NUMBER}|.+? one) (?:points?|goes|leads|connects) to (.+)$`), 'connect $1 to $2'],
  [rx(`^(?:${WANT} )*(.+?) (?:${BE} )?(${BIG}|(?:all )?(?:the )?same (?:size|width|height)(?: as .+)?|as (?:big|wide|tall|small) as .+)$`), 'make $1 $2'],
  [rx(`^(?:${WANT} )*(.+?) (?:${BE} )?(?:moved |put |placed )?(${AT}|${LAID})$`), 'put $1 $2'],
  [rx(`^(?:${WANT} )+(.+?) (?:${BE} )?(${COLOR})$`), 'make $1 $2'],
];
const VERBS = 'move put make place bring connect link swap resize rename zoom tidy clean group arrange stack align line organize organise sort refresh update reload undo redo select show duplicate copy change turn switch color colour shrink enlarge go'.split(' ');
const STARTS = rx(`^(?!(?:get|show)\\b)(?:${VERBS.join('|')}|draw|add|write|open|find|remove|delete|clear)\\b`);
// What a note says, a label or a new name is left as it is.
const SAID = /\b(?:saying|says?|called|named|titled|labell?ed)\b|:|"|^(?:re-?(?:name|label|title)|call|(?:change|set|edit) the (?:name|title|text)) .+? (?:to|as) /i;
function plainly(cmd) {
  const at = cmd.search(SAID); const head = at < 0 ? cmd : /^(?:re|call|change|set|edit)/i.test(cmd.slice(at)) ? '' : cmd.slice(0, at);
  let out = `${head.replace(OUT_LOUD, ' ')}${cmd.slice(head.length)}`.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim(); out = stripTail(stripLead(out)) || out;
  for (const [form, to] of ROUND) out = out.replace(form, to).replace(/\s+/g, ' ').trim();
  const wish = !STARTS.test(out) && WISHES.find(([form]) => form.test(out)); return wish ? out.replace(...wish) : out;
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
const VERB = '(?:connect|link|join|disconnect|unlink|move|nudge|shift|slide|push|pull|put|place|bring|send|swap|make|get|enlarge|shrink|grow|scale|resize|double|widen|colou?r|paint|turn|rename|change|duplicate|copy|remove|delete|clear|group|ungroup|frame|tidy|clean|organi[sz]e|sort|arrange|line|stack|align|spread|add|write|zoom|show|fit|focus|cent(?:er|re)|go|jump|find|open|close|select|deselect|undo|redo|save|use|switch|draw|create|refresh|reload|update|(?:dark|light|night|day) mode)';
const FREE_TEXT = /\b(?:saying|says?|called|named|titled|labell?ed|reads?|reading|text|heading|title|rename|call|(?:write|jot|note) down|save|remember)\b|:|"/i;
// "Rename 5 to Live and make it bigger": no name goes on like that. In a note it could.
const NEW_NAME = /^(?:re-?(?:name|label|title)|(?:change|set) the (?:name|title))\b/i; const GOES_FOR = rx(`^(?:please )?(?:${VERB} (?:up |to |in on |on )?(?:it|that|them|this|those|the \\S+ one|(?:number |card |#)?${NUMBER}|everything)\\b|zoom (?:in|out)|undo|tidy up|refresh$|(?:dark|light) mode)`);
const JOINT = "(?:and )?(?:then|after that|after this|afterwards?|next,|(?:once|when) (?:that|you|it)(?:'s| is|'re| are) done|finally|lastly)";

/** Cuts at "then" and new lines, and at "and" or a full stop when a new command clearly follows. Quoted words are never cut. */
export function split(text) {
  const kept = []; const safe = straighten(text).replace(/"[^"]*"/g, (q) => `"${kept.push(q) - 1}"`);
  const back = (s) => s.replace(/"(\d+)"/g, (_, i) => kept[Number(i)]).trim();
  const parts = [];
  for (const piece of safe.split(new RegExp(`\\n+|[\\s,;.]+${JOINT}[\\s,]+|;\\s+`, 'i'))) {
    let rest = piece;
    const next = new RegExp(`(?:,? (?:and|plus|but) (?:also |then |please |can you |could you |just )*|\\.\\s+(?:and |also |now |oh )*|, (?:also |and |now |please )*)(?=(?:please )?${VERB}\\b)`, 'i');
    for (let m = rest.match(next); m; m = rest.match(next)) {
      const head = rest.slice(0, m.index);
      if (FREE_TEXT.test(head) && !(NEW_NAME.test(stripLead(head)) && GOES_FOR.test(rest.slice(m.index + m[0].length)))) break; // What follows may be part of the note.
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
/** "Move 1 next to 5 make it bigger", with no pause heard, and "make 1 bigger and 5 smaller", where the second leaves its verb out. */
function otherCuts(text) {
  const cmd = stripTail(stripLead(straighten(text))); if (FREE_TEXT.test(cmd) || cmd.length > 200) return [];
  const bare = cmd.split(new RegExp(` (?=(?:and )?(?:${VERB})\\b)`, 'i')).map((p) => p.replace(/^and /i, '')); const verb = (cmd.match(rx(`^${VERB}\\b`)) || [])[0];
  const short = verb ? cmd.split(rx(`,? and (?=(?:the |number |card |#)?(?:${NUMBER}|\\S+ one)\\b)`)).map((p, i) => (i && !rx(`^${VERB}\\b`).test(p) ? `${verb} ${p}` : p)) : [];
  return [short, bare].filter((list) => list.length > 1 && list.length < 7);
}
function readAll(text, options) {
  const steps = readParts(text, split(text), options); if (steps[0].kind !== 'ai') return steps;
  for (const parts of otherCuts(text)) { const again = readParts(text, parts, options); if (again.length > 1 && again.every((s) => s.kind === 'ops' || s.kind === 'view')) return again; }
  return steps;
}
function readParts(text, parts, options) {
  const ctx = context(options);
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
