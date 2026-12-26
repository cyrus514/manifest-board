// What a sentence means. Simple board commands come back as changes to make at once; anything else goes to Claude. Pure, no DOM.
import { applyOps, boundsOf, boxOf, byNumber, numbered } from '../shared/ops.js';
import { corrected, correctionIn } from '../voice.js';
import { adding } from './add.js';
import { reading } from './apps.js';
import { changing } from './change.js';
import { clearing, removing } from './clear.js';
import { looking, plainZoom } from './look.js';
import { choosing } from './settings.js';
import { withContents } from '../shared/place.js';
import { videos } from './video.js';
import { opens, other } from './open.js';
import { doingAll, handling } from './hands.js';
import { remembering } from './memory.js';
import { mend, working } from './work.js';
import { COLOR, elsewhere, BOARD_COLOR, listed, named, NUMBER, noSuch, numbersFor, Problem, refs, straighten, stripLead, stripTail, wordToNumber } from './words.js';

const context = (ctx = {}) => ({ selection: [], recent: [], sessions: [], sources: [], viewport: null, ...ctx, board: ctx.board || { items: {}, order: [] } });

/**
 * parse(text, { board, selection, sessions, viewport, sources?, recent?, scene?, by?, last?, places? }) returns one of
 *   {kind:'ops', ops, label, say, reveal?, fit?, scene?} · {kind:'view', action, args, say} · {kind:'ai', prompt, targets, otherwise?} · {kind:'problem', say, tone?:'info'}
 * `recent` is what the last command touched, for "it" when nothing is selected. `scene` is the id of the scene last shown. `last` is what `remember` made of the
 * last command, for "a bit further", and `places` where things were before they were moved: { id: box }.
 * A 'problem' is certain: there is nothing to do. What was only not understood goes to Claude, and `otherwise` is what to say when Claude cannot be asked.
 */
export function parse(text, options) {
  const raw = straighten(text); const ctx = { ...context(options), raw };
  const free = (stripLead(raw) || raw).replace(FIRST, ''); const cmd = plainZoom(stripTail(free)).replace(/\bclaude(?:'s)?(?: code)? (?=sessions?\b)/gi, '').replace(/^(?:(?:no|nope|nah|wait|ok|okay|sorry|actually)[\s,]+)*(?:take|get|pull|bring|move) (.+?) (?:back )?out(?: again)?$/i, (all, what) => outOfFrame(what, ctx) || all);
  if (!cmd) return { kind: 'problem', say: 'Type or say what the board should do, for example "connect 3 to 5".' };
  let doubt = null; const read = (one, two) => { try { return follow(one, two, ctx); } catch (error) { if (error instanceof Problem && !error.sure) { doubt ||= error; return null; } return asProblem(error); } };
  // "Line up the ones on the left": which ones comes before where to.
  const those = /\bthe ones? (?:on|at|in|to) the\b/i.test(cmd) && !SAID.test(cmd) ? numbersFor(cmd, ctx, { safe: true }) : null; const named_ = those?.ids.length ? those.text : null;
  let found = named_ ? read(named_, named_) : read(free, cmd); if (found) return found;
  // What would take something off is never read a second way.
  const other = doubt?.last ? cmd : plainly(cmd, ctx); if (other !== cmd && (found = read(other, other))) return found;
  const at = other.search(SAID); const head = at < 0 ? other : other.slice(0, at); const there = numbersFor(head, ctx, { safe: Boolean(doubt?.last) }); const exact = there.text + other.slice(head.length);
  if (there.ids.length && !doubt?.last && exact !== other && (found = read(exact, exact))) return found;
  try { return { kind: 'ai', prompt: raw, targets: [...new Set([...targetsIn(there.ids.length ? exact : cmd, ctx), ...there.ids])], ...(doubt && { otherwise: doubt.message }) }; } catch (error) { return asProblem(error); }
}
/** "Take 6 out" of the frame it is in, and only off the board when it is in none. */
function outOfFrame(what, ctx) {
  let ids = null; try { ids = refs(what, ctx, { names: true, loose: true, sounds: false })?.ids; } catch (error) { if (error instanceof Problem) return null; throw error; }
  const frame = ids?.length && numbered(ctx.board).find((f) => { const held = f.type === 'frame' && withContents(ctx.board, [f.id]); return held && ids.every((id) => id !== f.id && held.includes(id)); });
  return frame && ids.every((id) => ctx.board.items[id].n) ? `take ${listed(ids.map((id) => ctx.board.items[id].n))} out of ${frame.n}` : null;
}
function asProblem(error) {
  if (!(error instanceof Problem)) throw error;
  return { kind: 'problem', say: error.message, ...(error.tone === 'info' && { tone: 'info' }), ...(error.about && { about: error.about }) };
}

/** The first rule that understands the sentence wins. One that only thinks it does leaves the word to the next, except where something would be taken off. */
function follow(free, cmd, ctx) {
  let doubt = null;
  for (const [rules, words] of [[handling, free], [videos, free], [opens, free], [looking.free, free], [looking.first, cmd], [remembering, free], [choosing, cmd], [reading, cmd], [working, cmd], [adding.first, free], [changing.free, free], [changing.cmd, cmd], [adding.last, cmd], [looking.last, cmd]]) {
    for (const rule of rules) {
      try { const found = rule(words, ctx); if (found) return found; } catch (error) { if (!(error instanceof Problem) || error.sure) throw error; if (rule === clearing || rule === removing) throw Object.assign(error, { last: true }); doubt ||= error; }
    }
  }
  if (doubt) throw doubt; return null;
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
  [/\b(that|what|where|there|here)s\b/gi, "$1's"], [/^its (?=(?:an?|too|so|way|still|all|not|very|really|kind)\b)/i, "it's "],
  [/^(?:still |way |far |much |a (?:little )?bit )*too (?=(?:big|small|large|wide|tall|narrow|short|tiny)$)/i, "it's too "], [/(?<=\w) (?:once more|(?:once |yet )?again|one more time)$/i, ''], [rx(` next (?=#?${NUMBER}$)`), ' next to '],
  [/^(?:is|are) (.+?) (?:still )?(?:up to date|current|fresh)$/i, 'refresh $1'], [/^(?:make sure|check|see)(?: that| if| whether)? (.+?)(?: is| are|'?s|'re) (?:still )?(?:up to date|current|fresh)$/i, 'refresh $1'], [/^update (it|this|that|these|those)$/i, 'refresh $1'], [/^(?:get|bring|have) (.+?) up to date$/i, 'refresh $1'], [/^(?:get|show|give|fetch|pull|load)(?: me)?(?: in)? (?:the )?(?:latest|newest|new|fresh)(?: (?:data|numbers|figures|info|version|stuff|values))?$/i, 'refresh everything'], [/^refresh (?:things|the (?:info|data|numbers|figures))$/i, 'refresh everything'],
  [rx(` so (?:that )?(?:it|they)(?:'?s| is|'re| are| goes| sits?)(?: right| just)? (?=${AT}$)`), ' '], [rx(`^(.+?) (?:to|on) (.+?)'s (left|right)(?: side)?$`), '$1 $3 of $2'],
  [/^(align|line up) the (top|bottom|left|right|middle|cent(?:er|re))s?(?: (?:edge|side)s?)? of (.+)$/i, 'align $3 to the $2'], [/^(make|have|get) (.+?) (?:an )?equal(?: in)?(?: sized?)?$/i, '$1 $2 the same size'], [rx(`,? (?:to |into )?the colou?r (${COLOR})$`), ' $1'], [rx(`^(?:change|set|turn|make) the colou?r of (.+?) (?:to |into )?(${COLOR}|dark|light)$`), 'make $1 $2'], [/^(?:go|come) (?:and )?(see|look at) /i, '$1 '], [/^make it so (?:that )?(?:i|we) can (see .+)$/i, '$1'], [/^(?:sticky(?: note)?|post-?it(?: note)?|note)$/i, 'add a note'],
  [/^(.+?) (?:should|needs? to|has to|must) (?:connect|link|point) to (.+)$/i, 'connect $1 to $2'], [/^close (?:up )?(?:the |all the )?gaps?$/i, 'put everything closer together'], [/^(?:bring|move|get|pull|push|put) (everything|all|them|all of them|the \w+s) closer$/i, 'put $1 closer together'],
  [/^(.+?)(?: is| are|'s|'re) (?:too |so |really )?(?:hard|difficult|impossible|tricky|small) to (?:read|see)$/i, 'zoom to $1'], [/^make (.+?) (?:readable|legible|easier to (?:read|see))$/i, 'zoom to $1'],
  [/\b(next|close|closer) (?:too|two|2) (?=\S)/gi, '$1 to '], [/ too (?=(?:the |number |card |#)?\S)(?!small|big|large|wide|tall|far|close|tiny|long|short|high|low)/gi, ' to '], [/(?<!\b(?:to|and|with)) too$/i, ''],
  [NO_WAIT, '$2'], [rx(`^(.*\\b${NUMBER}),? not (?:to )?(?:number )?#?${NUMBER}$`), '$1'],
  [/^(?:take|grab|get|pick up|pick|select|find) (.+?),? and (?:then )?(move|put|place|make|connect|link|bring|send|set|drag|slide|stick|push|pull|turn|resize|shrink|enlarge|duplicate|copy|swap|drop|throw) (?:it|them|that|this|those|these)\b/i, '$2 $1'],
  [rx(`^(${AT.replace('.+', '(?:#|number |card |the )?\\S+(?: one)?')}),? (?:i want |i need |please )?(?:put|place|move|add|stick) (?!an? |another )(.+)$`), 'put $2 $1'],
  [/^(?:make|have) (.+?) (?:point|go|lead|connect) to (.+)$/i, 'connect $1 to $2'], [/^stack (.+?) ((?:right )?(?:on top of|on|under|underneath|below|above)) (.+)$/i, 'put $1 $2 $3'], [/^(put .+?) on (?=(?:the )?\S+(?: one)?$)(?!(?:the )?(?:left|right|top|bottom|board|screen)\b)/i, '$1 on top of '],
  [/^(?:move|shift|nudge|scoot|slide)(?: over)?(?: to the| to)? (left|right|up|down)( .+)?$/i, 'move it $1$2'], [rx(`^(?:in |to )?(${COLOR})$`), 'make it $1'], [/^(?:(a (?:little )?(?:bit|little|lot)|slightly) )?(?:more |further |over )*(?:to the )?(left|right|up|down)( a (?:little )?(?:bit|little|lot))?$/i, (all, bit, way, late) => `move it ${way}${late || (bit ? ` ${bit}` : '')}`], [/^line (.+?) up (?:with|to) (.+)$/i, 'line up $1 and $2'], [rx(`^(?:make |even |a bit |a little |much |way )*(${BIG})$`), 'make it $1'],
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
const VERBS = 'move put make place bring connect link swap resize rename zoom tidy clean group arrange stack align line organize organise sort refresh update reload undo redo select show duplicate copy change turn switch color colour shrink enlarge go drop stick slide shift nudge push pull drag send set throw scoot'.split(' ');
const STARTS = rx(`^(?!(?:get|show)\\b)(?:${VERBS.join('|')}|draw|add|write|open|find|remove|delete|clear)\\b`);
// What a note says, a label or a new name is left as it is.
const SAID = /\b(?:saying|says?|called|named|titled|labell?ed)\b|:|"|^(?:re-?(?:name|label|title)|call|(?:change|set|edit) the (?:name|title|text)) .+? (?:to|as) /i;
function plainly(cmd, ctx) {
  const at = cmd.search(SAID); const head = at < 0 ? cmd : /^(?:re|call|change|set|edit)/i.test(cmd.slice(at)) ? '' : cmd.slice(0, at);
  let out = `${head.replace(OUT_LOUD, ' ')}${cmd.slice(head.length)}`.replace(/\s+/g, ' ').replace(/ ,/g, ',').trim(); out = stripTail(stripLead(out)) || out;
  for (const [form, to] of ROUND) out = out.replace(form, to).replace(/\s+/g, ' ').trim();
  if (/^refresh (?:it|this|that)$/i.test(out) && !ctx.selection.length && !ctx.recent.length) return 'refresh everything';
  const wish = !STARTS.test(out) && WISHES.find(([form]) => form.test(out)); return wish ? out.replace(...wish) : out;
}

/* ---- What a request for Claude points at ---- */
const KIND = '(?:cards?|items?|notes?|sessions?|agents?|box(?:es)?|charts?|graphs?|visuals?|diagrams?|drawings?|shapes?|frames?|images?|pictures?|circles?|plates?|numbers?)';
const SURE_VERB = '(?:turn|change|update|edit|redo|redraw|fix|explain|summari[sz]e|compare|improve|rewrite|simplify|extend|expand|describe|convert|animate|annotate|rebuild|replace|translate|finish|connect|colou?r|move|rename|remove|delete)';
const SOFT_WORD = '(?:make|draw|give|show|use|take|put|place|bring|push|pull|resize|swap|shift|slide|drag|group|split|label|highlight|about|on|in|of|with|beside|near|next to|under|above|below|between|around|to|from|for|into|inside|like|and|what)';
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
  // "Make twitch blue", "turn my usage into a table": the drawing called that, when only one is.
  const words = out.size ? [] : (text.match(rx(`^${SURE_VERB.replace('(?:', '(?:make|')} (.+)$`))?.[1] || '').split(' ');
  for (let n = Math.min(words.length - 1, 7); n > 0; n -= 1) {
    const next = words.slice(n).join(' '); const fits = GOES_ON.test(next) || /^(?:compare|only|start|stop|count|use|include|list|group|sort|display|chart|card)\b/i.test(next) ? named(words.slice(0, n).join(' '), ctx) : []; if (!fits.length) continue;
    if (fits.length === 1 && ['visual', 'image'].includes(fits[0].type)) out.add(fits[0].id); break;
  }
  return [...out];
}

/* ---- Several commands in one breath ---- */
const VERB = '(?:connect|link|join|disconnect|unlink|move|nudge|shift|slide|push|pull|put|place|bring|send|swap|make|get|enlarge|shrink|grow|scale|resize|double|widen|colou?r|paint|turn|rename|change|duplicate|copy|remove|delete|clear|group|ungroup|frame|tidy|clean|organi[sz]e|sort|arrange|line|stack|align|spread|add|write|zoom|show|fit|focus|cent(?:er|re)|go|jump|find|open|close|select|deselect|undo|redo|save|use|switch|draw|create|refresh|reload|update|(?:dark|light|night|day) mode)';
const FREE_TEXT = /\b(?:saying|says?|called|named|titled|labell?ed|reads?|reading|text|heading|title|rename|call|(?:write|jot|note) down|save|remember)\b|:|"/i;
// "Rename 5 to Live and make it bigger": no name goes on like that. In a note it could.
const NEW_NAME = /^(?:re-?(?:name|label|title)|(?:change|set) the (?:name|title))\b|^(?!.*(?:\bsaying\b|\bsays?\b|:|")).*\b(?:called|named|titled|(?:call|name|label) (?:it|this|that|them))\b/i; const GOES_FOR = rx(`^(?:please )?(?:${VERB} (?:up |to |in on |on )?(?:it|that|them|this|those|the \\S+ one|(?:number |card |#)?${NUMBER}|everything)\\b|(?:add|draw|make|put) (?:a|an|another) (?:\\S+ )?(?:note|box|circle|diamond|frame|arrow|text)\\b|zoom (?:in|out)|undo|tidy up|refresh$|(?:dark|light) mode)`);
const THING = '(?:box|circle|diamond|note|frame|square|sticky)'; const FIRST = rx(`^(?:first(?:ly| of all| off)?|to start(?: with)?|start by),? (?=${VERB}\\b)`); const JOINT = "(?:and )?(?:then|after that|after this|afterwards?|next,|(?:once|when) (?:that|you|it)(?:'s| is|'re| are) done|finally|lastly)";

const SAYS = '(?:(?:that|which) (?:says?|reads?)|saying|reading)'; const MORE = new RegExp(`(?:,? and|,)(?: then| also)? (?:(?:add|make|put) )?(?:another|an?|one(?: more)?|the other|the (?:second|third|last))(?: (${COLOR}))?(?: one| sticky note| (${THING}))? (?=${SAYS}\\b)`, 'gi');
/** "A note that says call the dentist and another one that says buy milk" is two notes, and so is "two notes, one that says … and one that says …". */
function eachSays(text) {
  const m = stripLead(text).match(rx(`^((?:add|draw|make|put|create|write|stick) (?:me )?)(?:(?:an?|another|one) (?:\\S+ ){0,2}?(${THING})s?(?: note)? (?=[^]*?${SAYS})|(?:${NUMBER}|some|a couple(?: of)?|a few) (?:\\S+ )?(${THING})(?:e?s)?(?: notes)?[,:]? (?=(?:one|an?) ))`)); if (!m) return text;
  const kind = (m[2] || m[3]).replace(/^sticky$/i, 'note'); const body = m[3] ? stripLead(text).slice(m[0].length).replace(rx(`^(?:one|an?)(?: (${COLOR}))?(?: one)? (?=${SAYS}\\b)`), (_, color) => `add a ${color ? `${color} ` : ''}${kind} `) : stripLead(text);
  if (m[3] && !/^add a /.test(body)) return text;
  return body.replace(MORE, (_, color, other) => ` then add a ${color ? `${color} ` : ''}${other || kind} `);
}

/** Cuts at "then" and new lines, and at "and" or a full stop when a new command clearly follows. Quoted words are never cut. */
export function split(text) {
  const kept = []; let safe = straighten(text).replace(/"[^"]*"/g, (q) => `"${kept.push(q) - 1}"`);
  // "Rename 1 to Plans and 2 to Money".
  if (/^re-?(?:name|label|title)\b/i.test(stripLead(safe))) safe = safe.replace(rx(`,? and (?=(?:number |card |#)?${NUMBER} to \\S)`), ' then rename ');
  const back = (s) => s.replace(/"(\d+)"/g, (_, i) => kept[Number(i)]).trim();
  // "Draw a circle called Start and a box called End".
  if (rx(`^(?:add|draw|make|put|create) (?:an?|another) (?:\\S+ )?${THING}\\b(?!.*(?:\\bsaying\\b|\\bsays?\\b|:))`).test(stripLead(safe))) safe = safe.replace(rx(`,? and (?=(?:an?|another) (?:\\S+ )?${THING}(?: (?:called|named|labell?ed|next to|under|above|below|beside)\\b|$))`), ' then add ');
  safe = eachSays(safe);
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
export const touched = (result) => (result.kind === 'ops' ? result.reveal : result.about || result.args?.ids || (result.args?.id && !result.args.box ? [result.args.id] : null)) || [];

/**
 * The commands in a sentence, in order. More than one only when every part is a simple command by itself, or when the last part is for Claude and has nothing to
 * do with those before it; otherwise the whole sentence is one request. Each part is read against the board as the parts before it leave it, so "it" and new
 * numbers work.
 */
export function parseAll(text, options) {
  const ctx = context(options); const raw = straighten(text);
  // "No, the website" is about the card that was opened, whatever was done with it since. It does not take the last step back.
  const swap = other(stripTail(raw), { ...ctx, raw }); if (swap) return [swap];
  // "In Notion, tick the first one and delete the second" is one piece of work in one app.
  const work = doingAll(raw, { ...ctx, raw }); if (work) return [work];
  const next = onward(text, ctx); if (next) return [next];
  const steps = heardOut(text, options); if (steps.length > 1 || steps[0].kind !== 'ai') return steps;
  return misheard(text, ctx) || steps;
}
function heardOut(text, options) {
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
  const otherwise = heard[0].otherwise || again[0].otherwise;
  if (heard[0].kind === 'ai') return again[0].kind === 'ai' ? [{ ...heard[0], targets: again[0].targets.length ? again[0].targets : heard[0].targets, ...(otherwise && { otherwise }) }] : again;
  return heard;
}
const done = (step) => step.kind === 'ops' || step.kind === 'view' || step.tone === 'info';
/** "Move 1 next to 5 make it bigger", with no pause heard. */
function noPause(text) {
  const cmd = stripTail(stripLead(straighten(text))); if (FREE_TEXT.test(cmd) || cmd.length > 200) return [];
  const parts = cmd.split(new RegExp(` (?=(?:and )?(?:${VERB})\\b)`, 'i')).map((p) => p.replace(/^and /i, '')); return parts.length < 7 ? parts : [];
}
const CARRIED = rx('^(?:connect|link|join|disconnect|unlink|move|nudge|shift|slide|push|pull|put|place|bring|send|swap|make|enlarge|shrink|widen|resize|colou?r|paint|turn|duplicate|copy|group|refresh|align|stack)\\b');
/** "Make usage smaller, twitch bigger and 3 wider": a verb said once goes for all of them. The longest first part that is a command by itself counts, so "make 1 and 2 bigger" stays whole. */
function shared(said, verb, ctx, deep = 0) {
  const part = stripTail(stripLead(said)); if (!part || deep > 6 || part.length > 200 || FREE_TEXT.test(part)) return null;
  const whole = verb && !rx(`^${VERB}\\b`).test(part) ? `${verb} ${part}` : part; if (whole !== part && done(parse(whole, ctx))) return [whole];
  const [again] = whole.match(CARRIED) || []; if (!again) return null;
  for (const cut of [...whole.matchAll(/,? (?:and|then) |, /gi)].reverse()) {
    const first = whole.slice(0, cut.index); const step = parse(first, ctx); if (!done(step)) continue;
    const about = touched(step); const now = about.length ? { ...ctx, selection: about, recent: about } : ctx; const rest = whole.slice(cut.index + cut[0].length); const next = rx(`^${VERB}\\b`).test(rest) ? rest : `${again} ${rest}`; const more = done(parse(next, now)) ? [next] : shared(next, again, now, deep + 1);
    if (more) return [first, ...more];
  }
  return null;
}
function readAll(text, options) {
  const steps = readParts(text, split(text), options); if (steps[0].kind !== 'ai') return steps;
  const parts = noPause(text); const again = parts.length > 1 ? readParts(text, parts, options) : steps;
  return again.length > 1 && again.every(done) ? again : steps;
}
function readParts(text, parts, options) {
  const ctx = context(options);
  if (parts.length < 2) { const step = parse(text, ctx); const several = !done(step) && shared(text, '', ctx); if (!several) return [step]; parts = several; }
  if (parts.length > 12) return [parse(text, ctx)];
  const steps = []; const now = { ...ctx, board: clone(ctx.board) }; const real = clone(ctx.board);
  // "Remove 3 and move 4 left": 4 is the one they see as 4, although it is 3 once the other is gone. So the numbers they see stay valid.
  const change = (ops) => { applyOps(real, ops); now.real = real; now.board = clone(real); for (const item of Object.values(ctx.board.items)) if (item.n && now.board.items[item.id]) now.board.items[item.id].n = item.n; };
  const queue = [...parts]; const all = new Set(); let verb = '';
  while (queue.length) {
    const part = queue.shift(); const step = (!steps.length && onward(part, now)) || parse(part, now); const several = !done(step) && steps.length < 12 && shared(part, verb, now); if (several && several[0] !== part) { queue.unshift(...several); continue; }
    verb = stripLead(part).match(CARRIED)?.[0] || '';
    if (step.kind === 'ai') {
      const at = steps.length ? straighten(text).lastIndexOf(part) : -1; const rest = at > 0 && restFor(steps, straighten(text).slice(at), now); if (rest) return [...steps, rest];
      const whole = parse(text, ctx); return [whole.kind === 'ai' && step.otherwise && !whole.otherwise ? { ...whole, otherwise: step.otherwise } : whole];
    }
    if (step.kind === 'problem' && step.tone !== 'info') {
      const whole = parse(text, ctx);
      return [whole.kind === 'ops' || whole.kind === 'view' || (whole.kind === 'ai' && elsewhere(text, ctx.sources)) ? whole : { kind: 'problem', say: `${step.say.replace(/\.?$/, '.')} Nothing was changed.` }];
    }
    if (step.kind === 'ops') { change(step.ops); if (step.scene) now.scene = step.scene; now.made = step.ops.filter((o) => o.op === 'add').map((o) => o.item.id); }
    if (step.args?.box) now.scene = step.args.id;
    const about = touched(step).filter((id) => now.board.items[id]);
    if (about.length) { now.selection = about; now.recent = about; for (const id of about) all.add(id); now.both = about.length > 1 ? about : step.both || (all.size > 1 ? [...all] : null); }
    SAID_AS.set(step, part); steps.push(step);
  }
  if (steps.length > 1) for (const step of steps) ONE_OF_SEVERAL.add(step);
  return steps;
}
/** What is left for Claude after some certain steps, or null when those could change what it means: then Claude gets all of it. */
const APART = ['theme', 'model', 'panel', 'close', 'zoomIn', 'zoomOut', 'zoomScale', 'fit', 'pan', 'limit', 'update'];
const POINTS = rx(`\\b(?:it|its|this|that|them|these|those|they|their|there|here|ones?|everything|all|rest|others?|same|next|first|last|${NUMBER})\\b`);
const NEW_THING = /^(?:draw|make|create|show|chart|plot|build|add|open|find|get|give)(?: me)? (?:an?|my|some|the) (?!(?:\S+ )?(?:summary|comparison|overview|legend|title|label|heading|note|copy|list)$)\S/i;
/** "Go to Canvas and show my grades": the grades are in Canvas, so opening it is only the way there. */
const FROM_THERE = /^(?:show|list|tell|get|give|find|check|see|read|chart|graph|plot|draw|make)(?: me)? (?:a (?:chart|graph|table|list|summary) of |all )?(?:my|the|our|who|what|which|how)\b/i;
function restFor(steps, text, ctx) {
  const words = stripLead(text); if (FROM_THERE.test(words) && steps.at(-1).ops?.some((o) => o.op === 'add' && o.item.type === 'app')) return null;
  if (!steps.every((s) => (s.kind === 'view' && APART.includes(s.action)) || (!POINTS.test(words) && NEW_THING.test(words) && (s.kind === 'ops' || s.action === 'undo')))) return null;
  const step = parse(text, { ...ctx, selection: [], recent: [] }); return step.kind === 'ai' ? step : null;
}

/* ---- What is said about the last command: "a bit further", "too far", "no, the other side", "not that one, 7", "the same for 5" ---- */
const ONE_OF_SEVERAL = new WeakSet(); const SAID_AS = new WeakMap(); // the words behind a step, where a sentence had more than one or the board found them
export const boxesOf = (ids, board) => Object.fromEntries((ids || []).filter((id) => board.items[id] && board.items[id].type !== 'arrow').map((id) => { const { x, y, w, h } = boxOf(board, board.items[id]); return [id, { x, y, w, h }]; }));
/** What to keep of a command for `ctx.last`. `was` is `boxesOf` what it touches, from before it was carried out. */
export function remember(step, text, was, board) {
  const ids = touched(step).filter((id) => board.items[id]); const now = boxesOf(ids, board); const both = ids.filter((id) => was[id] && now[id]); const by = both.map((id) => [now[id].x - was[id].x, now[id].y - was[id].y]);
  const lead = both.find((id, i) => Math.hypot(...by[i]) > 2 || was[id].w !== now[id].w || was[id].h !== now[id].h) || both[0]; const [a, b] = [was[lead], now[lead]];
  return { text: SAID_AS.get(step) || text, several: ONE_OF_SEVERAL.has(step), kind: step.kind, action: step.action || null, ids, both: step.both || null, gone: step.kind === 'ops' && step.ops.some((o) => o.op === 'remove'), was, args: step.args || null, laid: by.length > 1 && by.some(([x, y]) => Math.hypot(x - by[0][0], y - by[0][1]) > 2), moved: lead ? [b.x + b.w / 2 - a.x - a.w / 2, b.y + b.h / 2 - a.y - a.h / 2] : [0, 0], grew: lead ? [b.w / a.w, b.h / a.h] : [1, 1], size: b ? [b.w, b.h] : null };
}
const OTHER_WAY = { left: 'right', right: 'left', top: 'bottom', bottom: 'top', up: 'down', down: 'up', above: 'below', below: 'above', under: 'above', bigger: 'smaller', smaller: 'bigger', larger: 'smaller', wider: 'narrower', narrower: 'wider', taller: 'shorter', shorter: 'taller' };
const LESS_OF = { big: 'smaller', large: 'smaller', small: 'bigger', tiny: 'bigger', wide: 'narrower', narrow: 'wider', tall: 'shorter', high: 'shorter', short: 'taller' }; const MORE_OF = { big: 'bigger', large: 'bigger', small: 'smaller', tiny: 'smaller', wide: 'wider', narrow: 'narrower', tall: 'taller', high: 'taller', short: 'shorter' };
const WAYS = new RegExp(`\\b(?:${Object.keys(OTHER_WAY).join('|')})\\b`, 'gi');
const turnedRound = (text) => { const joined = text.match(/^((?:connect|link|join) )(.+) (to|with) (.+)$/i); if (joined) return `${joined[1]}${joined[4]} ${joined[3]} ${joined[2]}`; const out = text.replace(/\bzoom (in|out)\b/i, (_, w) => `zoom ${/in/i.test(w) ? 'out' : 'in'}`).replace(WAYS, (w) => OTHER_WAY[w.toLowerCase()]); return out === text ? null : out; };
const BIT = '(?:(?:just )?(?:a )?(?:(?:little|tiny|wee) )?(?:bit|touch|tad|little)|slightly|some)'; const LOT = '(?:much|a lot|lots|way|far|a whole lot)';
const SIZES = '(?:big|large|small|tiny|wide|narrow|tall|high|short)';
const FIT = {
  again: /^(?:(?:do|try) (?:(?:it|that|this)|(?:exactly )?the same(?: thing)?) )?(?:again|once more|one more time|another time)$|^(?:do )?(?:exactly )?the same(?: thing)? again$|^repeat(?: (?:it|that))?$/i,
  more: rx(`^(?:(?:and|even|still|go|keep|move it|make it|${BIT}|${LOT}) )*(?:more|further|farther)(?: (?:of (?:that|it)|(?:in )?that (?:way|direction)|over|away|off|apart))?(?: (?:${BIT}|${LOT}))?$|^(?:keep going|go on|continue|a little bit|a bit)$`),
  less: rx(`^(?:(?:(?:that|it|this|they|now it|which)(?:'?s| is| was|'re| are)|still|way|much|${BIT}|just|far|now|not) )*(?:too (?:far|much|(${SIZES}))|(?:so|that|quite so|as) (?:far|much|(${SIZES}))|less(?: far| much)?|(?:go |come |move (?:it )?)?back (?:${BIT}|half ?way)|half(?: of)? (?:that|as (?:much|far)))$`),
  way: rx(`^(?:(?:go|move it|${BIT}|${LOT}|even|still|and) )*(?:more|further|farther)(?: over)?(?: to(?:wards?)?)?(?: the)? (left|right|top|bottom|up|down)$`), close: rx(`^(?:(?:(?:that|it|this|they)(?:'?s| is|'re| are)|still|way|much|${BIT}|not|quite) )*(?:(?:too|so|that) (?:close|near|tight))(?: together)?$`),
  short: rx(`^(?:(?:(?:that|it|this|they)(?:'?s| is|'re| are)|still) )*not (?:nearly |quite )?(?:far|(${SIZES})) enough$`), view: /^(?:(?:go|zoom|take me|bring me|move|and) )*back(?: again)?(?: (?:to )?where (?:i|we) (?:was|were)(?: before)?)?$/i,
  side: /^(?:on |to |at )?(?:the |its |to )*(?:(?:other|opposite|wrong) (?:side|way|direction|end)(?: round| around)?|opposite|reverse)(?: of (?:it|that))?$/i,
  near: rx(`^(?:(?:${BIT}|${LOT}|even|still|not|move it|bring it) )*(?:closer|nearer|close enough|near enough)(?: together)?(?: ${BIT})?$`),
  at: /^(?:on |to |at |in )?(?:the )?(left|right|top|bottom|above|below|under|underneath|middle|cent(?:er|re))(?: hand)?(?: side| edge| corner)?(?: of (?:it|that))?$/i,
  same: /^(?:(?:do |and |now )*(?:exactly )?(?:the )?same(?: thing)?(?: again)? (?:for|with|to|on) (.+)|(.+?) (?:too|as well|also)|(?:and|also|now|then|next) ((?:number |card )?#?\d+(?:(?:,| and|, and) #?\d+)*))$/i,
  back: /^(?:put|move|bring|get|take|set) (.+?) back(?: (?:to )?(?:where|how|the way|as) (?:it|they)(?:'d| had)?(?: (?:was|were|been|used to be))?(?: before)?| (?:in|to) (?:its|their|the) (?:(?:old|original|last|previous) )?(?:places?|spots?|positions?))$/i,
};
/** What a sentence asks for that only makes sense after the last command, or null. A correction comes back as {kind:'view', action:'instead', args:{text}}: the last command is taken back and `text` is done in its place. */
function onward(text, ctx) {
  const { last, places = {} } = ctx; const raw = straighten(text).replace(/[\s,.!?]+$/, '');
  const alive = (ids) => (ids || []).filter((id) => ctx.board.items[id]); const plates = (ids) => listed(ids.map((id) => ctx.board.items[id].n).filter(Boolean));
  const plain = stripTail(raw.replace(/^(?:(?:ok(?:ay)?|oh|ah|h+m+|u+h+|u+m+|well|so|please|yeah|yes)(?=[\s,.])[\s,.]+)+/i, '')); let m = plain.replace(/^(?:no|wait)[\s,.]+/i, '').match(FIT.back);
  if (m) {
    let ids = null; try { ids = refs(m[1], ctx, { names: true, loose: true, sounds: false })?.ids; } catch (error) { if (!(error instanceof Problem)) throw error; if (error.sure) return asProblem(error); }
    if (last?.kind === 'ops' && (!ids || last.gone || (ids.length === last.ids.length && ids.every((id) => last.ids.includes(id))))) return { kind: 'view', action: 'undo', args: { times: 1 }, say: '' };
    const known = (ids || []).filter((id) => places[id]); if (!known.length) return null; const say = `Put ${plates(known)} back where ${known.length > 1 ? 'they were' : 'it was'}`;
    return { kind: 'ops', ops: known.map((id) => ({ op: 'update', id, patch: { x: places[id].x, y: places[id].y } })), label: say, say, reveal: known };
  }
  const never = /^(?:no+|nope|nah|wrong)$/i.test(plain); if (!last || last.kind === 'ai') return never && last?.changes?.length ? { kind: 'view', action: 'undo', args: { times: 1 }, say: '' } : null;
  const like = plain.match(/^(?:(?:do )?(?:the )?same(?: thing)?|like (?:before|that|last time))(?: again| as before)?,? (?:but|only|just|except)(?: now| this time)? (.+)$/i); const no = like || /^(?:no|nope|nah|wait|sorry|wrong|not (?:that|this|there|like that)|i mean|i meant|i said|rather|actually)\b/i.test(plain) || /\binstead$/i.test(raw);
  const words = like ? like[1] : plain.replace(/^(?:(?:no|nope|nah|wait|sorry|wrong|actually|not (?:that|this|there|like that)(?! one)|i mean|i meant|i said|rather|but|and)(?=[\s,.])[\s,.]+)+/i, '').replace(/^(?:put|move|place|make) (?:it|them) (?=(?:on |to |at )?(?:the )?(?:other|opposite)\b)/i, '');
  const mine = alive(last.ids); const picked = alive(ctx.selection); const here = picked.length ? picked : mine; const it = here.length > 1 ? 'them' : 'it';
  const [dx, dy] = last.moved; const [gw, gh] = last.grew; const grew = Math.abs(gw - 1) > 0.02 || Math.abs(gh - 1) > 0.02; const moved = !grew && Math.hypot(dx, dy) > 2; const across = Math.abs(dx) >= Math.abs(dy);
  const others = alive(last.both).filter((id) => !last.ids.includes(id)); const target = others.length ? others : ctx.board.order.filter((id) => !last.ids.includes(id) && ctx.board.items[id].n && last.ids.length && (last.text.match(/\d+/g) || []).map(Number).includes(ctx.board.items[id].n)); const beside = moved && target.length > 0;
  const run = (said, ids = here) => { const step = parse(said, { ...ctx, last: null, selection: ids, recent: ids }); if (!done(step)) return null; SAID_AS.set(step, said); return step; };
  const instead = (said) => (said && readAll(said, { ...ctx, last: null, selection: last.gone ? ctx.selection : mine }).every(done) ? { kind: 'view', action: 'instead', args: { text: said }, say: '' } : null);
  // What stood right against it does so on the other side as well.
  const across_ = () => { const [a, b] = [boundsOf(ctx.board, here), boundsOf(ctx.board, target)]; const at = (v) => Math.abs(v) < 1; return at(b.y - a.y - a.h) ? 'bottom' : at(a.y - b.y - b.h) ? 'top' : at(b.x - a.x - a.w) ? 'right' : at(a.x - b.x - b.w) ? 'left' : null; };
  const opposite = () => { const edge = across_(); return (edge && run(`move ${it} to the ${edge} edge of ${plates(target)}`)) || run(`move ${it} to the other side of ${plates(target)}`); }; const zoomed = ['zoomIn', 'zoomOut', 'pan', 'undo', 'redo'].includes(last.action);
  if (never && !last.view) return last.kind === 'ops' ? { kind: 'view', action: 'undo', args: { times: 1 }, say: '' } : null;

  if (last.view && (never || FIT.view.test(words))) return { kind: 'view', action: 'lookAt', args: { box: last.view }, say: 'Back to where you were' };
  if (/^zoom(?:In|Out)$/.test(last.action) && !picked.length && /^(?:bigger|larger|closer|smaller)$/i.test(words)) return run(/smaller/i.test(words) ? 'zoom out' : 'zoom in');
  // The same, or more of it. After something was taken off, nobody can tell what "again" would take.
  if (FIT.again.test(words)) return last.gone ? null : run(last.text);
  m = words.match(FIT.way); if (m && (moved || last.action === 'pan')) return run(last.action === 'pan' ? `scroll ${{ top: 'up', bottom: 'down' }[m[1].toLowerCase()] || m[1]}` : `move ${it} ${{ top: 'up', bottom: 'down' }[m[1].toLowerCase()] || m[1]}${rx(`\\b${BIT}\\b`).test(words) ? ' a bit' : ''}`);
  m = words.match(FIT.short); if (m) return m[1] ? run(`make ${it} ${MORE_OF[m[1].toLowerCase()]}`) : onward('further', ctx);
  // Beside another one, "further" and "closer" are about the space between the two.
  const apart = (by) => { const [a, b] = [boundsOf(ctx.board, here), boundsOf(ctx.board, target)]; const way = a.x >= b.x + b.w ? 'right' : a.x + a.w <= b.x ? 'left' : a.y >= b.y + b.h ? 'down' : 'up'; const step = run(`move ${it} ${way} ${by} pixels`); return step && Object.assign(step, { both: [...here, ...target] }); };
  if (beside && FIT.close.test(words)) return apart(80);
  if (FIT.more.test(words) && !last.gone) {
    const much = rx(`\\b${LOT}\\b`).test(words) ? 'a lot ' : rx(`\\b${BIT}\\b`).test(words) ? 'a bit ' : '';
    if (zoomed) return run(last.text); if (grew) return run(`make ${it} ${much}${Math.abs(gw - gh) < 0.05 ? (gw > 1 ? 'bigger' : 'smaller') : Math.abs(gw - 1) > Math.abs(gh - 1) ? (gw > 1 ? 'wider' : 'narrower') : gh > 1 ? 'taller' : 'shorter'}`);
    if (beside) return /further|farther|away|apart/i.test(words) ? (/lot/.test(much) ? run(`move ${it} away from ${plates(target)}`) : apart(much ? 80 : 160)) : null; if (!moved || last.laid) return null;
    const ways = [Math.abs(dx) > Math.abs(dy) * 0.4 && (dx < 0 ? 'left' : 'right'), Math.abs(dy) > Math.abs(dx) * 0.4 && (dy < 0 ? 'up' : 'down')].filter(Boolean); return run(`move ${it} ${ways.join(' and ')}${much ? ` ${much.trim()}` : ''}`);
  }
  if (FIT.near.test(words) && target.length && moved) return run(`move ${it} closer to ${plates(target)}`);
  m = words.match(FIT.less);
  if (m && !last.gone) {
    if (last.action === 'zoomIn' || last.action === 'zoomOut') return run(last.action === 'zoomIn' ? 'zoom out' : 'zoom in');
    if (last.action === 'pan') return { kind: 'view', action: 'pan', args: { x: -last.args.x / 2, y: -last.args.y / 2 }, say: 'Moved the view back a bit' }; const size = (m[1] || m[2] || '').toLowerCase();
    if (grew || size) {
      const much = /big|large|wide|tall|high/.test(size); const same = !size || (/wide|narrow/.test(size) ? gw : /tall|high|short/.test(size) ? gh : gw * gh) > 1 === much; if (!grew || !same) return size && last.kind === 'ops' ? run(`make ${it} ${LESS_OF[size]}`) : null;
      if (Math.abs(gw - gh) < 0.05) return run(`scale ${it} to ${(100 / Math.sqrt(gw)).toFixed(1)}%`); const flat = Math.abs(gw - 1) > Math.abs(gh - 1); const less = run(`make ${it} ${Math.round(flat ? last.size[0] / Math.sqrt(gw) : last.size[1] / Math.sqrt(gh))} ${flat ? 'wide' : 'tall'}`); return less && Object.assign(less, { say: `Made ${plates(here)} ${flat ? (gw > 1 ? 'narrower' : 'wider') : gh > 1 ? 'shorter' : 'taller'}` });
    }
    if (moved && !beside) return run(`move ${it} ${across ? (dx < 0 ? 'right' : 'left') : dy < 0 ? 'down' : 'up'} ${Math.max(10, Math.round(Math.max(Math.abs(dx), Math.abs(dy)) / 2))} pixels`); return null;
  }
  // The other side of the same thing, or the other way.
  if (last.several && /round|reverse|opposite$/i.test(words)) return null; // "6 bigger and 7 smaller": all of it, and only the last step is known here
  if (FIT.side.test(words)) return (beside && /side|end/i.test(words) && opposite()) || instead(turnedRound(last.text)) || (beside ? opposite() : null);
  m = words.match(FIT.at);
  if (m && (no || /^(?:on|at) /i.test(words))) {
    const side = m[1].toLowerCase(); const at = { left: 'to the left of', right: 'to the right of', top: 'above', above: 'above', bottom: 'below', below: 'below', under: 'below', underneath: 'below' }[side];
    if (beside && at) { const found = run(`move ${it} ${at} ${plates(target)}`); if (found) return found; } const said = last.text.replace(WAYS, side === 'underneath' || side === 'under' ? 'below' : side); return said !== last.text ? instead(said) : null;
  }
  m = words.match(FIT.same) || plain.match(FIT.same) || raw.match(FIT.same);
  if (m) {
    const what = (m[1] || m[2] || m[3]).replace(/^(?:number|card) /i, ''); let ids = null; try { ids = refs(what, ctx, { names: true, sounds: false, everything: false })?.ids; } catch (error) { if (!(error instanceof Problem)) throw error; if (error.sure) return asProblem(error); }
    const said = ids && plates(ids) && last.text.replace(rx(`\\b(?:it|this|that|them|these|those)\\b|(?:\\b(?:number|card) )?#?\\b\\d+(?:(?:, and|,| and) #?\\d+)*\\b`), plates(ids)); return said && (said !== last.text || alive(last.ids).join() === ids.join()) ? run(said, ids) : null;
  }
  // Another place or order for the same things: "no, in a column", "no, next to 5".
  if (no && (moved || last.laid) && mine.length && mine.every((id) => last.was[id]) && /^(?:in|into|on|onto|at|to|next|beside|under|below|above|over|between|near|around|by|against|inside) /i.test(words)) { const found = instead(`put ${plates(mine)} ${words}`); if (found) return found; }
  // "No, only 3": in the place of whatever words stood for all of them.
  const only = words.match(/^(?:just|only) (.+)$/i);
  if (only && !last.gone && mine.length > 1) {
    const found = numbersFor(only[1], { ...ctx, selection: mine }); const ids = found.ids.length ? found.ids : (() => { try { return refs(only[1], ctx, { names: true })?.ids || []; } catch (error) { if (error instanceof Problem) return []; throw error; } })();
    const all = last.text.split(' '); const plated = (ids) => ids.map((id) => ctx.board.items[id].n).filter(Boolean).sort().join(); const key = plated(mine); const them = (said) => { try { return plated(refs(said, { ...ctx, selection: mine }, { names: true, loose: true })?.ids || []); } catch (error) { if (error instanceof Problem) return ''; throw error; } };
    if (ids.length) for (let n = Math.min(6, all.length - 1); n; n -= 1) for (let i = 1; i + n <= all.length; i += 1) if (them(all.slice(i, i + n).join(' ')) === key) { const done_ = instead([...all.slice(0, i), plates(ids), ...all.slice(i + n)].join(' ')); if (done_) return done_; }
    return { kind: 'ai', prompt: raw, targets: ids };
  }
  // "Not that one, 7", "no, the red one", "I meant 5", "no, move it up".
  const fix = no && (like ? { words, not: '', sure: true } : correctionIn(raw)); if (!fix || !fix.words) return null;
  const first = (said) => stripLead(said).split(' ')[0].toLowerCase(); if (first(words) === first(last.text) && words.split(' ').length > 1) return instead(words);
  const meant = numbersFor(/^(?:the|that|those|my) /i.test(fix.words) ? fix.words : `the ${fix.words}`, { ...ctx, selection: mine }); const read = (said) => readAll(said, { ...ctx, last: null, selection: last.gone ? ctx.selection : mine });
  // "Scale it to 90%" is what "too big" came to: a number after that is another one of them, not another size.
  // "Not that one, 7" is about what was just moved or changed, "no, 7" about the last number that was said.
  const wrong = /\b(?:not (?:that|this)|wrong) one\b/i.test(raw) && mine.length === 1 && ctx.board.items[mine[0]].n; const right = meant.ids.length ? plates(meant.ids) : fix.words.match(/^#?(\d+)$/)?.[1];
  if (wrong && right) { const other = last.text.replace(rx(`(?<![\\w.])${wrong}(?![\\w%])`), right); const found = other !== last.text && instead(other); if (found) return found; }
  if (meant.ids.length || /^#?\d+$/.test(fix.words)) { const other = last.text.replace(/\b(?:it|them)\b/i, meant.ids.length ? plates(meant.ids) : fix.words); if (other !== last.text && /\d/.test(last.text) && /%|\b(?:pixels|wide|tall)$/.test(last.text)) return instead(other); }
  return instead(corrected(last.text, { ...fix, words: meant.ids.length ? plates(meant.ids) : fix.words }, read));
}

/* ---- Words heard as other words ---- */
const HEARD = {
  won: '1', wan: '1', to: '2', too: '2', tree: '3', free: '3', for: '4', fore: '4', fife: '5', sicks: '6', sics: '6', ate: '8', nein: '9', nigh: '9', tent: '10', tin: '10', boarder: 'border', bored: 'border', broader: 'border', conner: 'corner', coroner: 'corner', hedge: 'edge', etch: 'edge', ledge: 'edge', bellow: 'below', blow: 'below',
  rite: 'right', write: 'right', wright: 'right', sight: 'side', site: 'side', sighed: 'side', besides: 'beside', mood: 'move', moved: 'move', swab: 'swap', swamp: 'swap', collect: 'connect', roe: 'row', raw: 'row', greed: 'grid', nodes: 'notes', knots: 'notes', node: 'note', digger: 'bigger', wilder: 'wider', tailor: 'taller', blew: 'blue', read: 'red',
};
const SETS = /^(?:move|put|place|bring|send|push|pull|shift|slide|drag|connect|link|join|swap|switch|make|resize|align|line|stack|group|zoom|colou?r|paint|turn|duplicate|copy)$/;
/** "Move ate to the boarder of tree": the fewest words read as what they sound like, so that it becomes a command completely. Only when nothing else fits, never for a word that is a name here, and never to take something off. */
function misheard(text, ctx) {
  const cmd = stripTail(stripLead(straighten(text))); const words = cmd.split(' '); const bare = words.map((w) => w.toLowerCase().replace(/[,.]$/, '')); if (words.length < 2 || words.length > 16 || !SETS.test(HEARD[bare[0]] || bare[0]) || FREE_TEXT.test(cmd) || elsewhere(cmd, ctx.sources)) return null;
  // "To the" and "for my" are what they seem, and more than four doubtful words are no slip.
  const at = bare.flatMap((w, i) => (HEARD[w] && (i || SETS.test(HEARD[w])) && !(/^(?:to|too|for)$/.test(w) && /^(?:the|a|an|my|its|this|that|left|right|top|bottom|be|me)$/.test(bare[i + 1] || '')) && !named(w, ctx).length ? [i] : [])); if (!at.length || at.length > 4) return null;
  const several = split(cmd).length > 1; const heard = (said) => (several ? readAll(said, { ...ctx, last: null }) : [parse(said, { ...ctx, last: null })]); const sets = Array.from({ length: 2 ** at.length - 1 }, (_, k) => at.filter((_i, b) => (k + 1) & (1 << b))).sort((a, b) => a.length - b.length);
  let best = null; let size = 0;
  for (const set of sets) {
    if (best && set.length > size) break; const said = words.map((w, i) => (set.includes(i) ? HEARD[bare[i]] : w)).join(' '); const steps = heard(said);
    if (!steps.every((s) => done(s) && s.kind !== 'problem' && !s.ops?.some((o) => o.op === 'remove'))) continue; const key = JSON.stringify(steps.map((s) => (s.ops ? s.ops.map((o) => (o.op === 'add' ? { ...o.item, id: 0 } : o)) : s.args)));
    if (best && best.key !== key) return null; best ||= { steps, key }; size = set.length; if (steps.length === 1) SAID_AS.set(steps[0], said);
  }
  return best && best.steps;
}
