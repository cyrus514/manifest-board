// Taking things off the board: one, some, all, or all but a few. Pure, no DOM.
// A sentence is first said the short way ("I want everything gone except 1" is "clear everything except 1"), then one grammar reads it.
import { byNumber, sayClosedUp } from '../shared/ops.js';
import { change } from './add.js';
import { withContents } from './layout.js';
import { COLOR, counted, fold, idsOfNumbers, keywords, listed, mentions, named, nameOf, NUMBER, numbersIn, Problem, refs, seen, STATE_WORD, stateOf, wordToNumber } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
const SURE = { sounds: false }; // Where a wrong guess would lose something, sound-alikes are not read as numbers.
const DROP = '(?:remove|delete|erase|clear|get rid of|take (?:away|off|out|down)|throw (?:away|out)|trash|bin|wipe|rub out|discard|scrap|hide|ditch|dump|drop|lose|toss|chuck|kill|nuke|destroy|purge|eliminate|clean (?:off|out))';
const DROP_ALL = `(?:${DROP}|empty|reset)`; // "Empty 3" and "reset the timer" are about what is in a thing.
const AWAY = '(?: (?:off|out|away|up|down|clean))?';
const BOARD = '(?:board|whiteboard|canvas|screen|page)';
const HERE = `(?:(?:the|this|my) (?:whole |entire )?${BOARD}|here|there)`;
const ON = `(?: (?:that(?:'s| is| are) |which (?:is|are) )?(?:(?:on|from|off|in)(?: of)? (?:${HERE}|it)|here|there)| (?:that )?(?:i|we|you)(?:'ve| have| can| got)* (?:see|have|got)(?: (?:on )?${HERE})?)?`;
const STUFF = '(?:stuff|things?|items?|junk|crap|mess|clutter|shit)';
const ALL = `(?:(?:the |this |my )?(?:whole |entire )?${BOARD}|every ?(?:last |single )*(?:thing|one)(?: of (?:it|them|these|those|this))?|all(?: of)?(?: (?:it|this|that|them|these|those))?|(?:it|them|this|that|these|those) all|the lot|the slate|(?:the |this )?(?:whole|entire) (?:thing|lot|mess)|all(?: of)?(?: (?:the|this|that|these|those|my|your))? ${STUFF}|(?:the|this|that|my|these|those) (?:stuff|junk|crap|mess|clutter|shit))`;
const KEEP = '(?:keep|leave)';
const DONT = `(?:don't|do not|never)(?: (?:${DROP}|touch))`;
const SAVE = '(?:except(?:ing|ed)?|expect|accept|excluding|besides?|apart from|aside from|other than|outside(?: of)?|minus|save for|unrelated to)';
const EXCEPT = `(?:,? (?:and |but |so |please |just |only )*(?:${SAVE}|but|${KEEP}|${DONT}|not|without(?! an? )(?: (?:touching|removing|deleting|clearing))?|(?:that|which)(?:'s| is| are| has| have)? ?(?:not|isn't|aren't|nothing))(?: (?:just|only|for|from|about|related to|to do with))*)`;
const REST = `(?:the rest|the others?|everything else|anything else|all (?:of )?the (?:rest|others)|all others?|all else|(?:all )?(?:of )?(?:the )?other (?:ones|cards|${STUFF}))(?: of (?:it|them|the board))?${ON}`;
const PLURAL = '(?:ones|cards|things|items|stuff|charts|graphs|tables|lists|drawings|visuals|diagrams|widgets|panels|tiles|notes|stickies|sessions|pictures|images|boxes|shapes|circles|arrows|frames)';
const CARD = `(?:${PLURAL}|one|card|thing|item|chart|graph|table|list|drawing|visual|diagram|widget|panel|tile|note|session|picture|image|box|frame)`;
const MANY = rx(`^(?:(?:all|every|each|any|both|everything|anything|whatever|what)\\b|(?:(?:the|my|those|these) )?${PLURAL}\\b)|\\b(?:${PLURAL}|\\w\\w+[^s'\\W]s)$`);

/* ---- The short way to say it ---- */
const GO = '(?:go(?: away)?|disappear|vanish|be (?:gone|deleted|removed|cleared|erased))';
const GONE = `(?:gone|cleared(?: (?:off|out|away))?|deleted|removed|erased|wiped|away|out of here|off(?: of)?(?: ${HERE})?|to ${GO})`;
const TAIL = `(${EXCEPT} .+)?`;
const MUST = '(?:needs? to|ha(?:s|ve) to|must|should|can|could|may)';
const MAY = '(?:should |can |may |must )?';
const EMPTY = `(?:blank|empty|clean|fresh|new)(?: ${BOARD}| slate)?`;
const START = `(?:start|begin)(?:ing)?(?: all)?(?: (?:over|again|anew|afresh|fresh|new|from (?:scratch|zero|the beginning)|with (?:an? |the )?${EMPTY}))+`;
const NOT_STAYING = '(?!.*\\b(?:but|except|only|keep|leave|just)\\b)'; // "So I only see 1" says what stays, so that is no reason to skip.
const SHORT = [
  [/\bthats\b/gi, "that's"], [/\bwhats\b/gi, "what's"], [/\b(do|does|did|is|are|wo|ca|could)nt\b/gi, "$1n't"], [/\b(?:teh|hte|tthe)\b/gi, 'the'], [/\b(?:wat|wht|waht)\b/gi, 'what'], [/^(?:rm|del) /i, 'delete '], [rx(`^(${DROP})#?(?=\\d)`), '$1 '], [/^cut (?:out )?(?=(?:number |card |#)?\d+$)/i, 'remove '], [/\bneeds? (?:my |your )?attention\b/gi, 'needs me'],
  [/\s*[.;!?]+\s+(?!\d)/g, ', '], [/\b(?:absolutely|literally|completely|totally|entirely|fully|actually|basically|honestly|seriously|quickly|fucking|freaking|damn|bloody) ?/gi, ''],
  [/^(?:(?:so|like|yo|no|nah|nope|oh|ugh|wait|hold on|never ?mind|look|again|i (?:said|meant|mean)|i(?: just)? (?:told|asked|want|need) you to|i think(?: (?:you|we|i) should)?|(?:(?:would|do) you )?mind|help me(?: to)?|(?:you|we) (?:can|should|need to|have to|must)|i(?:'ve)? (?:have to|got to|gotta|wanna)|(?:it's )?time to|make sure to|go)(?=[\s,])[\s,]*)+/i, ''],
  [/^(clear|empty|trash|throw)ing\b/i, '$1'], [/^getting\b/i, 'get'], [/^(delet|remov|eras|wip|tak)ing\b/i, '$1e'], [/^(?:claire?|cleer|clere|clr) (?=(?:every|all|the board|it all))/i, 'clear '],
  // "It's a mess, clear it all", and what they said first by mistake.
  [rx(`^(?!.*\\b(?:add|draw|make|write|note|chart|put|show|say\\w*)\\b).*\\b(?:mess|messy|clutter|cluttered|crowded|chaos|chaotic|full|confusing|ugly|junk|(?:too|so) much(?: stuff)?),? (?:so |please |just |now |and |then )*(?=${DROP_ALL}${AWAY} ${ALL}\\b)`), ''],
  [rx(`^(${DROP_ALL}) (?:(?!\\bi mean).)+?(?:,? (?:oh|no|sorry|or))*,? (?:i mean(?:t)?|make that|scratch that|no wait|wait no|oops|sorry|(?<!\\b(?:and|but),? )no(?=,? (?:number |card )?#?\\d+$)),? (?!it$|(?:every|all\\b|the (?:whole|lot)))(.+)$`), (all, drop, rest) => (rx(`^(?:(?:just|only) )*(?:${DROP_ALL}|${KEEP})\\b`).test(rest) ? rest : `${drop} ${rest.replace(/^(?:just|only) /i, '')}`)],
  // Why, or what comes after.
  [rx(`(?<=\\S)(?:,? (?:and |then |so |that |to |just )*(?:(?:i|we)(?: can| could|'ll| will| want to| need to)? )?${START}|,? (?:and |then )*(?:leave|make|keep|give) (?:it|this|me|the board)(?: with)? (?:an? )?${EMPTY})$`), ''],
  [rx(`,? (?:because|cause|cuz|since (?=(?:i|it|they|we|this|there)\\b)|i mean\\b|i (?:don't|do not|no longer) (?:need|want|use|like|understand) (?:it|them|this|that|those|these|any of)\\b)${NOT_STAYING}.*$`), ''], [rx(`, (?:it|they|there|this)(?:'s|'re| is| are| looks?| does| do)\\b${NOT_STAYING}.*$`), ''],
  [/(?<!\b(?:start|begin))(?:,? (?:please and thank you|please|again|at once|immediately|right away|right now|now|asap|already|for good|forever|for real|for me|any ?more|any longer|too|as well|also|instead|if possible|if you can|though|anyway|ok|okay|then)|, (?:all of it|everything|every last one|the lot))+$/i, ''], [/^(.{6,}?),? \1$/i, '$1'],
  [rx(`^(${DROP_ALL}${AWAY} (?:${ALL}|(?:number |card )?#?\\d+)${ON}),? (?:it'?s|it is|they'?re|this is) (?!.*\\b(?:but|except|keep|leave)\\b).+$`), '$1'], [rx(`^(${DROP}${AWAY} (?!${ALL}\\b).+?),? (?:(?:and|but) )+${KEEP} (?:${REST}|everything|(?:the )?(?:whole )?${BOARD})$`), '$1'],
  [rx("\\b(?:everything|all|what|(?:the |all )*(?:ones|cards|things))(?: that)?(?: i(?:'ve| have)?|'s| is| are)? (?:just )?(?:selected|picked|highlighted)\\b", 'gi'), 'the selection'], [rx(`^(${DROP}) selected$`), '$1 the selection'],
  // Nothing but 1; only 1.
  [/^i (?:just |only )?(?:want|need) nothing (?:else )?(?:but|except(?: for)?|besides|other than) /i, 'i only want '], [/^(?:leave|keep) nothing (?:but|except(?: for)?) /i, 'keep only '], [/^(?:(?:show|have)(?: me)? )?nothing (?:but|except(?: for)?) |^(?:only show|show(?: me)? only)(?: me)? /i, 'keep '],
  // Only 1 should stay; 1 stays and the rest goes; except 1, clear everything; clear everything but 1 can stay.
  [/^i (?:only|just) (?:want|need) to (?:keep|have|leave) /i, 'keep only '], [rx(`^i (?:only|just) (?:want|need) (?!to |an? |some )(.+?) (?:to stay|left|on (?:the|this|my) board|here)$`), 'keep only $1'], [/^i (?:only|just) (?:want|need)(?: to see)? (?!to |an? |some )/i, 'keep '],
  [rx(`^(?:only|just) (.+?) ${MAY}(?:stays?|remains?)$`), 'keep only $1'], [rx(`^(.+?) ${MAY}(?:stays?|remains?),?(?: and| but)? (?:${REST} (?:${MUST} )?(?:goes|${GO})|${DROP}${AWAY} ${REST})$`), 'keep only $1'],
  [rx(`^${SAVE}(?: for)? (.+?),? (${DROP} .+)$`), '$2 except $1'], [rx(`^(${DROP_ALL}${AWAY} (?:${ALL}|${REST}))(?:,| but| and)+ (?!.*\\b${KEEP}\\b)(.+?) ${MAY}(?:stays?|remains?)$`), '$1 except $2'], [rx(`^(?:(?:just|only) )*${KEEP} (.+?) only$`), 'keep only $1'], [rx(`^only (?!${DROP_ALL}\\b|${KEEP}\\b)`), 'keep '],
  // I want it gone; make it disappear; it has to go; get it off the board; I don't need it anymore.
  [rx(`^i(?: want| need|'d like| would like) (.+?) (?:to be )?${GONE}${TAIL}$`), 'clear $1$2'], [rx(`^(?:make|have|let) (.+?) (?:${GO}|gone)${TAIL}$`), 'clear $1$2'], [rx(`^(.+?) ${MUST}(?: all| both)? ${GO}${TAIL}$`), 'clear $1$2'],
  [rx(`^(?:take (.+?) (?:off|away|down|out)|get (.+?) (?:off|out of(?= here))|(?:throw|toss|chuck|put) (.+?) (?:away|out|in the (?:bin|trash|garbage)))(?: of)?(?: ${HERE})?${TAIL}$`), 'clear $1$2$3$4'],
  [rx(`^(?:move|drag|send|drop|slide|put) (.+?) (?:in|into|to|onto|on) the (?:bin|trash|garbage|rubbish|recycle bin)$`), 'clear $1'], [rx(`^(everything|all .+|it all) (?:off|out|away|gone)(?: of)?(?: ${HERE})?${TAIL}$`), 'clear $1$2'],
  [rx(`^i (?:don't|do not|no longer) (?:need|want) (?:anything|everything|any of (?:it|this|that|them|these))${ON}(${EXCEPT} .+)$`), 'clear everything$1'], [rx(`^i (?:don't|do not|never) want (?:you |it |the board )?to (?=${DROP}\\b)`), "don't "], [rx(`^i (?:don't|do not|never) want (.+?) (?:to be )?${GONE}$`), 'keep $1'],
  [/^i (?:don't|do not|no longer) (?:need|want) any of (?=it|this|that|them|these)/i, 'clear all of '],
  [rx(`^i (?:don't|do not|no longer) (?:need|want) (?!to |an? |any)(.+?)(?: (?:any ?more|any longer|on (?:the|this|my) board|here))+$`), 'clear $1'], [rx(`^(?:i |we )?(?:don't|do not|no longer) (?:need|want) (?!to |an? |any|you |every|all\\b|(?:the |my |this )?${BOARD}\\b)(.+)$`), 'clear $1'],
  [/^(.+?) (?:is|are)(?:n't| not| no longer)(?: really)? (?:needed|wanted|necessary)(?: (?:any ?more|any longer|here|on (?:the|this|my) board))*$/i, 'clear $1'], [rx(`^(${DROP}) (?:only|just) `), '$1 '], [rx(`^(?:only|just) (?=${DROP} )`), ''],
];
const short = (cmd) => SHORT.reduce((text, [from, to]) => text.replace(from, to), cmd).trim();

/* ---- What the words mean on this board ---- */
const drawn = (ctx) => seen(ctx.board);
const numbered = (ctx) => drawn(ctx).filter((i) => i.n).sort((a, b) => a.n - b.n);
const idsOf = (items) => items.map((i) => i.id);
const itemsOf = (ids, ctx) => ids.map((id) => ctx.board.items[id]);
/** What is selected, or what the last command was about. */
const pointedAt = (ctx) => (ctx.selection?.length ? ctx.selection : ctx.recent || []).filter((id) => ctx.board.items[id]);
const attempt = (fn) => { try { return { found: fn() }; } catch (error) { if (error instanceof Problem) return { problem: error }; throw error; } };
const read = (words, ctx) => attempt(() => refs(words.replace(/\bdrawing(?=s?$)/i, 'visual'), ctx, { ...SURE, everything: false, names: true, loose: true }));
const titleOf = (i) => fold(i.title || i.text || '');
const exactly = (words, ctx) => numbered(ctx).filter((i) => titleOf(i) && [words, words.replace(/^(?:the|my) /i, '')].some((w) => fold(w) === titleOf(i)));
/** Words for what is in a drawing. When one is picked they are about that, and Claude can change it. */
const PART = rx('\\b(?:titles?|headings?|legends?|bars?|ax[ei]s|labels?|lines?|links?|rows?|columns?|cells?|numbers?|texts?|words?|colou?rs?|background|border|days?|weeks?|weekends?|months?|years?|hours?|values?|points?|slices?|buttons?|icons?|dates?|emoji)$');
const picked = (ctx) => (ctx.selection?.length === 1 && ctx.board.items[ctx.selection[0]]?.type === 'visual' ? ctx.selection[0] : null);
/** All of a kind or a name, whether they said "note" or "notes". */
function group(words, ctx) {
  const bare = words.replace(/^(?:(?:all|every|each|any|both|of|the|my|these|those|this|that) )+/i, ''); const kind = read(`all ${bare}`, ctx).found; if (kind?.kind || (kind && rx(`^${PLURAL}$`).test(bare))) return kind.ids;
  const name = keywords(bare.replace(/ (?:ones?|cards?|things?|items?|stuff)$/i, '')); if (name.every((w) => /^(?:me|i|we|us|you|it|by|at|or|not|no|what|which|who|so|be|do|does)$/.test(w))) return idsOf(exactly(bare, ctx));
  return idsOf(drawn(ctx).filter((i) => named(bare, ctx).includes(i) || mentions(titleOf(i), name)));
}
const plates = (ids, ctx) => itemsOf(ids, ctx).map((i) => i.n).filter(Boolean).sort((a, b) => a - b);
const whichOne = (ids, ctx, one) => { const list = plates(ids, ctx); return new Problem(list.length && list.length < 9 ? `${ids.length} things fit that: ${listed(list)}. ${one ? `Say the one you mean, for example "remove ${list[0]}".` : `Say "remove ${listed(list)}", or the one you mean.`}` : `${ids.length} things fit that. Say the number you mean.`); };
const byAge = (items) => [...items].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0) || a.n - b.n);

const broken = (item, ctx) => (item.feeds || []).some((f) => ctx.feeds?.[f.key]?.state === 'failed');
const nothingIn = (item, ctx, words) => (item.type === 'frame' ? /\bframes?\b/i.test(words) && withContents(ctx.board, [item.id]).length === 1 : item.type === 'visual' ? item.feeds?.length > 0 && item.feeds.every((f) => ctx.feeds?.[f.key]?.state === 'failed' && ctx.feeds[f.key].data == null) : ['note', 'text', 'shape'].includes(item.type) && !(item.text || '').trim());
/** Things with one name, the one that stays first: one that works, then the one with the most typed into it, then the newest. */
function doubles(ctx) {
  const groups = new Map(); for (const i of numbered(ctx).filter(titleOf)) { const key = `${i.type} ${titleOf(i)}`; groups.set(key, [...(groups.get(key) || []), i]); }
  const typed = (i) => (i.saved ? JSON.stringify(i.saved).length : 0);
  return [...groups.values()].filter((list) => list.length > 1).map((list) => list.sort((a, b) => Number(broken(a, ctx)) - Number(broken(b, ctx)) || typed(b) - typed(a) || (b.createdAt || 0) - (a.createdAt || 0)));
}
const LACKS = "(?:without|with no|(?:has|have|got) no|(?:do|does)(?:n't| not) have)(?: an?| any)?";
const TRAITS = [
  [/\b(?:duplicated?s?|dupes?|doubled?s?|twice|repeat(?:s|ed)?|cop(?:y|ies)|extras?|identical|(?:that are |with )?the same(?: name| title)?)\b/i, (ctx) => doubles(ctx).flatMap((list) => idsOf(list.slice(1))), 'No two things on the board have the same name'],
  [/\b(?:broken|fail(?:ed|ing)(?: to (?:load|work|open))?|errored|(?:with |showing |have |has |had )?(?:(?:an?|the|some) )?errors?|(?:do|does|did|wo|ca|could|is|are)(?:n't|n?not| not) (?:even )?(?:work|load|open|show up|show anything)(?:ing)?|not (?:working|loading))\b/i, (ctx) => idsOf(drawn(ctx).filter((i) => broken(i, ctx))), 'Nothing on the board has failed to load'],
  [rx(`\\b(?:untitled|unnamed|nameless|(?:that )?${LACKS} (?:titles?|names?))\\b`), (ctx) => idsOf(numbered(ctx).filter((i) => ['visual', 'image', 'frame'].includes(i.type) && !titleOf(i))), 'Every drawing, picture and frame has a name'],
  [rx(`\\b(?:empty|blank|(?:that )?${LACKS} (?:text|words|data|contents?|anything (?:in|on) (?:it|them))|with nothing (?:in|on) (?:it|them))\\b`), (ctx, words) => idsOf(drawn(ctx).filter((i) => nothingIn(i, ctx, words))), 'Nothing on the board is empty'],
  [/\b(?:that|which|what|whatever) (?:(?:still|actually|do|does) )*(?:works?|loads?|loaded)\b/i, (ctx) => idsOf(numbered(ctx).filter((i) => !broken(i, ctx))), 'Nothing on the board has loaded'],
];
const AROUND = rx(`\\b(?:all|any|every|each|of|the|my|that|which|is|are|have|has|had|those|these|this|there|here|everything|anything|whatever|what|ones?|cards?|${STUFF})\\b|'(?:s|re|ve)\\b`, 'gi');
/** "The duplicates", "anything that did not load", "the broken weather card". */
function traits(words, ctx, keep) {
  for (const [re, find, none] of TRAITS) {
    if (!re.test(words)) continue; const name = words.replace(re, ' ').replace(AROUND, ' ').replace(/\s+/g, ' ').trim(); const of = name && !rx(`^${CARD}$`).test(name) || read(`all ${name}`, ctx).found ? group(name, ctx) : null;
    if (name && (of ? !of.length : !rx(`^${CARD}$`).test(name)) || (name && named(words, ctx).length)) return null; // "the error log" is a name
    const twins = re === TRAITS[0][0]; const ids = (twins && keep ? idsOf(doubles(ctx).flat()) : find(ctx, words)).filter((id) => !of || of.includes(id)); if (!ids.length) throw new Problem(none, 'info');
    if (ids.length > 1 && !keep && !MANY.test(words)) throw whichOne(ids, ctx);
    return { ids, twins };
  }
  return null;
}
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
/** "The first two notes", "the last usage card", "the old usage card", "the one you just made". */
function inOrder(words, ctx) {
  const made = words.match(rx(`^(?:the |that )?(?:last |new )?(${CARD}|what)(?: that| which)? (?:you|i|we|claude)(?:'ve| have)?(?: just)? (?:made|drew|added|created|put (?:up|on|here|there))$`));
  const m = made ? [0, 'newest', '', made[1].replace(/^what$/i, '')] : words.match(rx(`^(?:the |my )?(?:very )?(${NTH.join('|')}|last|latest|newest|most recent|newer|new|oldest|older|old)(?: (${NUMBER}))?(?: (.+))?$`)); if (!m || exactly(words, ctx).length) return null;
  const word = m[1].toLowerCase(); const rest = m[3] || ''; const plain = !rest || /^(?:ones?|things?|items?)$/i.test(rest); const count = (m[2] && wordToNumber(m[2])) || 1; const age = /^(?:old|new)(?:er)?$/.test(word);
  const pool = plain ? numbered(ctx) : itemsOf(group(rest, ctx), ctx).filter((i) => i.n).sort((a, b) => a.n - b.n); if (!pool.length) return null;
  const twins = pool.length > 1 && new Set(pool.map(titleOf)).size === 1 && titleOf(pool[0]).startsWith(fold(rest.replace(/s$/i, '')) || ' '); // "the last tool calls", but not "the last day"
  if (age && twins && MANY.test(rest)) return { ids: idsOf(/^old/.test(word) ? byAge(pool).slice(0, -1) : byAge(pool).slice(-1)) };
  if (age && (plain ? !/^new.* (?:one|thing|item)$/i.test(`${word} ${rest}`) : MANY.test(rest))) return null; // "old sessions" have ended
  if (rest && !twins && !rx(`(?:^| )${CARD}$`).test(rest)) return null; // "the last row" is part of something
  const nth = Math.max(0, NTH.indexOf(word)); if (nth + count > pool.length) throw new Problem(`There ${pool.length === 1 ? 'is only 1' : `are only ${pool.length}`} of those on the board`);
  const by = NTH.includes(word) ? 0 : /^old/.test(word) ? 1 : -1;
  return { ids: idsOf([...pool].sort((a, b) => by * ((a.createdAt || 0) - (b.createdAt || 0) || a.n - b.n)).slice(nth, nth + count).sort((a, b) => a.n - b.n)) };
}
/** "Everything in the frame", "frame 4 and what is in it", "the notes in the frame". */
function inFrame(words, ctx, keep) {
  const what = `(?:(?:everything|anything|all|whatever|what)(?:'s| is| that's| that is)?|(?:all )?(?:of )?(?:the |its |their )?(?:${CARD}|contents?)(?: that are)?)`; const within = '(?:in|inside|within)(?: of)?';
  let m = words.match(rx(`^(.+?),? (?:and|with|plus|including|along with) (?:${what} ${within}(?: (?:it|there|them))?|(?:all )?(?:of )?(?:its|the|their) contents?)$`));
  if (m) { const left = things(m[1], ctx, keep); return left && { ids: withContents(ctx.board, left.ids) }; }
  m = words.match(rx(`^(${what}|.+?(?: that are)?) (?:${within}|of) (.+)$`)); if (!m || (/ of$/i.test(words.slice(0, words.length - m[2].length).trim()) && !rx(`^${what}$`).test(m[1]))) return null;
  // Of several frames, the one that has something in it.
  const { found, problem } = read(m[2], ctx); const full = problem && /^(?:the |my )?frame$/i.test(m[2]) ? drawn(ctx).filter((i) => i.type === 'frame' && withContents(ctx.board, [i.id]).length > 1) : []; if (full.length > 1) throw new Problem(`Say which frame: ${listed(plates(idsOf(full), ctx), 'or')}.`); const ids = full.length ? idsOf(full) : found?.ids; if (!ids?.length || !itemsOf(ids, ctx).every((i) => i.type === 'frame')) return null;
  const inside = withContents(ctx.board, ids).filter((id) => !ids.includes(id)); if (!inside.length) throw new Problem('There is nothing in that frame', 'info');
  const some = rx(`^${what}$`).test(m[1]) && !read(`all ${m[1].replace(/^(?:all |of |the )+/i, '')}`, ctx).found?.kind ? null : attempt(() => things(m[1], ctx, true)).found; if (!some) return rx(`^${what}$`).test(m[1]) ? { ids: inside } : null;
  const those = inside.filter((id) => some.ids.includes(id)); if (!those.length) throw new Problem('Nothing like that is in the frame', 'info'); return { ids: those };
}
/** "The legend from 2", "the last row of the table", "ada from my twitch list": something inside a thing, which Claude can change. */
function partOf(words, ctx) {
  const m = words.match(/^(.+?) (from|out of|off(?: of)?|in|inside|within|on|under|above|below|next to|beside|between|of) (.+)$/i); if (!m) return false;
  if ((/^of$/i.test(m[2]) && rx(`^(?:(?:all|any|both|the|my) ?)*(?:${CARD})?$`).test(m[1])) || rx(`^(?:(?:all|the|my) )*${CARD} (?:called|named|titled|saying|that says?|about) `).test(words) || numbered(ctx).some((i) => rx(` ${m[2]} `).test(` ${titleOf(i)} `) && ` ${fold(words)} `.includes(` ${titleOf(i)} `))) return false; // "the chart of errors"
  const { found, problem } = read(m[3], ctx); return Boolean(found || problem) || rx(`^(?:the|my) ${CARD}$`).test(m[3]);
}
/** "Everything after 3", "from 3 to 5", "4 and up", by the numbers people see. "Everything after 2020" is about something else. */
function span(words, ctx, keep) {
  const some = `(?:(?:everything|anything|all|whatever|(?:(?:all|of|the|any) )*(?:${PLURAL}|numbers))(?: (?:with|that|which|is|are|has|have|numbered|a|the|numbers?))* )`; const n = `(?:number |card |#)?(${NUMBER})`; const last = numbered(ctx).length;
  const fits = (form) => words.match(rx(`^${form}$`))?.slice(1).map((w) => w && wordToNumber(w)); let ends;
  if (fits(`${some}?(?:from )?${n} (?:to|through|thru|until|up to) ${n}`)) ends = fits(`${some}?(?:from )?${n} (?:to|through|thru|until|up to) ${n}`);
  else if (fits(`${some}?between ${n} and ${n}`)) {
    ends = fits(`${some}?between ${n} and ${n}`); const [a, b] = ends; if (b > last || a >= b || picked(ctx)) return null;
    if (!keep) throw new Problem(b - a > 1 ? `Say "remove ${a} to ${b}" to take ${a} and ${b} off as well, or "remove ${b - a > 2 ? `${a + 1} to ${b - 1}` : a + 1}".` : `There is nothing between ${a} and ${b}. Say "remove ${a} and ${b}" to take both off.`);
  } else {
    const [from] = fits(`${some}?(?:from ${n} (?:on|up|to the end)|(?:from )?${n} (?:onwards?|upwards?|and (?:up|on|onwards?|above|after|higher|later)|or (?:higher|above|more)))`)?.filter(Boolean) || []; const [after] = fits(`${some}(?:after|past|beyond|higher than) ${n}`) || []; const [before] = fits(`${some}(?:before|lower than) ${n}`) || []; const [upTo] = fits(`${some}(?:up to|until) ${n}`) || [];
    if (from) ends = [from, last]; else if (after) ends = [after + 1, last]; else if (before) ends = [1, before - 1]; else if (upTo) ends = [1, upTo]; else return null;
    if ((from || after || before || upTo) > last) return null; if (ends[0] > ends[1]) throw new Problem(`There is nothing ${after ? 'after' : 'before'} ${after || before}`, 'info');
  }
  if (picked(ctx) || ends[0] > ends[1] || ends[0] > last) return null;
  return { ids: idsOfNumbers(Array.from({ length: Math.min(500, ends[1] - ends[0] + 1) }, (_, i) => ends[0] + i), ctx) };
}
const A_TYPE = { visual: 'a drawing', image: 'a picture', session: 'a session card', agent: 'a subagent card' };
/** "Note 3" when 3 is a drawing: they may count in a way of their own, so it is asked. */
function asCalled(words, ids, ctx, keep) {
  const kind = words.match(/^(?:(?:the|my|all|both) )*(note|sticky|stickies|session|frame|chart|graph|diagram|drawing)/i)?.[1]?.toLowerCase(); if (!kind) return ids;
  const types = /^(?:note|stick)/.test(kind) ? ['note'] : kind === 'session' ? ['session', 'agent'] : kind === 'frame' ? ['frame'] : ['visual', 'image']; const odd = itemsOf(ids, ctx).find((i) => !types.includes(i.type)); if (!odd) return ids;
  throw new Problem(`${odd.n} is ${A_TYPE[odd.type] || `a ${odd.type}`}, not a ${/^stick/.test(kind) ? 'note' : kind}.${keep ? '' : ` If you mean it, say "remove ${listed(plates(ids, ctx))}".`}`);
}
/** What only they can know. */
const THEIRS = rx(`^(?:(?:(?:all|any|of|the|my|those|these) )*(?:everything|anything|all|whatever|what|ones?|cards?|notes|charts|drawings|${STUFF}))(?: that| which| what)? (?:i|we) (?:(?:really|still|actually|do|no longer|never|don't|do not|didn't|did not|won't|will not|can't|will|might|just) )*(?:need|want|use|like|love|care about|read|look at|wanted|needed|used|liked)(?: (?:any ?more|any longer|right now|today|most|to (?:see|keep|have)))*$`);
const SAY_WHICH = (ctx) => { const [a, b] = numbered(ctx); return `Say which by number, for example "remove ${a?.n || 3}"${b ? ` or "remove ${a.n} and ${b.n}"` : ''}.`; };

/** What some words mean: { ids, kind? }, or null when they are not about things on the board. Throws Problem when it has to be asked. `keep` takes all that fit. */
function things(said, ctx, keep = false) {
  const inside = inFrame(said, ctx, keep); if (inside) return inside;
  let words = said.trim().replace(rx(`${ON}$`), '').replace(/\b(\d+)(?:st|nd|rd|th)\b(?: (?:one|card|item|thing))?/gi, '$1').replace(/\b(session|agent|subagent) card(?=s?$)/i, '$1').replace(/\b(?:sticky|post-?it) note(?=s?$)/i, 'note'); if (!words) return null;
  const numbers = numbersIn(words, SURE); if (numbers) return { ids: asCalled(words, idsOfNumbers(numbers, ctx), ctx, keep) };
  const run = span(words, ctx, keep); if (run) return run;
  const these = words.match(rx(`^all (?:of )?(?:these|those) (${PLURAL})$`)); if (these) return ctx.selection?.length ? { ids: pointedAt(ctx) } : things(`all ${these[1]}`, ctx, keep);
  if (/^(?:this|it|that|these|those|them|both(?: of (?:them|these|those))?|all of (?:these|those|them)|(?:the |my )?(?:current )?selection|the selected .+|(?:this|that|these|those) (?:one|ones|two|three|four|card|cards))$/i.test(words)) { const { found, problem } = read(words, ctx); if (problem) throw problem; return found; }
  words = words.replace(/^(?:this|that|these|those) (?=\S+ \S)/i, 'the ');
  if (THEIRS.test(words) && !exactly(words, ctx).length) throw new Problem(`The board cannot tell which those are. ${keep ? FOR_EXAMPLE(ctx) : SAY_WHICH(ctx)}`);
  const red = words.match(rx(`^(?:(?:everything|anything|all)(?: that's| that is| in)? )?(${COLOR})$`)); if (red && !exactly(words, ctx).length) return things(`all ${red[1]} items`, ctx, keep);
  const sort = words.match(/^(?:everything|anything|all)(?: that| which)?(?:'s| is| are) (?:an? )?(.+)$/i); const sorted = sort && read(`all ${sort[1]}`, ctx).found; if (sorted?.kind) return sorted;
  const old = words.match(rx(`^(?:(?:all|any|of|the|my) )*(?:(${STATE_WORD}) (?:ones|cards|${STUFF})|(?:ones|sessions|cards)(?: that| which)?(?:'s|'re| is| are| have| has)? (${STATE_WORD}))$`)); const state = old && read(`all ${old[1] || old[2]} sessions`, ctx).found; if (state) return state;
  if (keep) words = words.replace(/^(?:an?|any|some|either|(?:any|some|all|both|one) of) (?=\S)/i, '');
  // The only card there is, or the one just made. Otherwise "the card" could be any of them.
  if (/^(?:(?:the|my) )?(?:card|thing|item|widget|panel|tile|one)$/i.test(words)) { const all = numbered(ctx); const it = pointedAt(ctx); if (it.length === 1) return { ids: it }; if (all.length === 1) return { ids: idsOf(all) }; if (!all.length) throw new Problem('The board is already empty', 'info'); if (!keep) throw new Problem(SAY_WHICH(ctx)); }
  // "One of the notes", "a usage card", "2 notes": all of them only when there are no more.
  const few = keep ? null : words.match(rx(`^(an?|one|some|any|either|a few|a couple|several|half|most|${NUMBER})(?: of)? ((?:the |my |these |those )*(?:(?:two|three|four) )?.+)$`)); const twin = few && attempt(() => traits(few[2], ctx)).found;
  if (few && !/^any$/i.test(few[1]) && !exactly(words, ctx).length && (twin || /\bof\b/.test(few[0].slice(0, few[0].length - few[2].length)) || /^an?$/i.test(few[1]) || rx(`^(?:\\S+ )?${CARD}$`).test(few[2]))) {
    if (twin?.ids.length === 1) return twin; const pool = /^(?:them|these|those|it)$/i.test(few[2]) ? pointedAt(ctx) : twin?.ids || group(few[2].replace(/^(?:(?:the|my|these|those) )*(?:(?:two|three|four) )?/i, ''), ctx);
    const count = /^an?$/i.test(few[1]) ? 0 : wordToNumber(few[1]); if (pool.length && (pool.length === count || (!count && pool.length === 1 && /^an?$|^either$/i.test(few[1])))) return { ids: pool };
    if (pool.length > 1 && !(count > 1)) throw whichOne(pool, ctx, true); if (pool.length || rx(`^(?:them|these|those|it|(?:\\S+ )?${CARD})$`).test(few[2])) throw new Problem(SAY_WHICH(ctx));
  }
  if (!keep && /^(?:the |my )?(?:ones|things|items)$/i.test(words)) throw new Problem(SAY_WHICH(ctx));
  const found = inOrder(words, ctx) || traits(words, ctx, keep); if (found) return found;
  const sum = words.match(rx(`^(?:both|(?:the|my|these|those|all)(?: of the| the)? (${NUMBER}))(?: of)?(?: the| my)?(?: (.+))?$`)); const whole = sum?.[1] && !sum[2]; const pool = sum && (whole ? idsOf(numbered(ctx)) : sum[2] ? group(sum[2], ctx) : null);
  if (pool?.length) { if (pool.length !== (sum[1] ? wordToNumber(sum[1]) : 2) && !keep) throw whole ? new Problem(SAY_WHICH(ctx)) : whichOne(pool, ctx); return { ids: pool }; }
  // "Tool calls 4", "number 4 tool calls": both have to fit.
  const both = words.match(/^(.+?),? (?:number |card |#)*(\d{1,3})$/i) || words.match(/^(?:number |card |#)*(\d{1,3}),? (?:the )?(.+)$/i)?.map((s, i, all) => all[[0, 2, 1][i]]); const that = both && byNumber(ctx.board, Number(both[2])); if (that && group(both[1], ctx).includes(that.id)) return { ids: [that.id] };
  const other = words.match(/^(?:all )?(?:the |my )?other (.+)$/i);
  if (other) { const stay = pointedAt(ctx); const ids = group(other[1], ctx).filter((id) => !stay.includes(id)); if (!ids.length) return null; if (!stay.length || (ids.length > 1 && !MANY.test(words))) throw whichOne(ids, ctx); return { ids }; }
  const waiting = /\bneeds? (?:me|you)\b|\bwaiting\b/i.test(words) ? drawn(ctx).filter((i) => i.type === 'session' && stateOf(i, ctx.sessions) === 'waiting') : []; if (waiting.length) return { ids: [...new Set(idsOf([...named(words, ctx), ...waiting]))] };
  if (partOf(words, ctx)) return null;
  const about = words.match(rx(`^(?:(?:all|any|every|of|the|my) )*(?:everything|anything|all|${CARD}|${PLURAL})(?: that(?:'s| is| are| have)?)? (?:about|with|on|for|from|related to|to do with|(?:that )?(?:mentions?|says?|shows?|tells(?: me)?|has|lists?|tracks?|counts?|reads?)|called|named) (.+)$`)); const topic = about ? group(about[1], ctx) : []; if (topic.length > 1 && !keep && !MANY.test(words)) throw whichOne(topic, ctx); if (topic.length) return { ids: topic };
  const title = words.match(rx(`^(?:the |my )?${CARD} (?:(?:that(?:'s| is) )?(?:called|named|titled)|saying|that says) (.+)$`)); const by = title ? idsOf(named(title[1], ctx)) : []; if (by.length) { if (by.length > 1 && !keep) throw whichOne(by, ctx); return { ids: by }; }
  const list = words.split(/,? and (?:also )?|, | & | \/ |,? plus |,? as well as /i).map((s) => s.trim()).filter(Boolean); const one = read(/^\S+$/.test(words) ? `the ${words}` : words, ctx); const sides = list.length > 1 ? list.map((side) => attempt(() => things(side, ctx, keep))) : [];
  if (sides.length && (sides.every((x) => x.found || x.problem) || keep)) { const wrong = sides.find((x) => x.problem); if (wrong) throw wrong.problem; if (sides.every((x) => x.found)) return { ids: [...new Set(sides.flatMap((x) => x.found.ids))] }; }
  if (!keep && picked(ctx) && PART.test(words) && !group(words, ctx).includes(picked(ctx))) return null;
  if (keep || MANY.test(words)) { const ids = one.found?.kind ? one.found.ids : group(words, ctx);
    // "Calls" fits a chart of tool calls and a note about calling the bank.
    if (!keep && !one.found?.kind && !rx(`^(?:all|every|each|any|both)\\b|\\b${PLURAL}$`).test(words) && new Set(itemsOf(ids, ctx).map(titleOf)).size > 1) throw whichOne(ids, ctx);
    if (ids.length) return { ids, kind: one.found?.kind }; }
  if (one.found?.ids.length) return one.found;
  const sheets = /^(?:(?:all|the|my|any|every|of) )*(?:tables?|spread ?sheets?|sheets?)$/i.test(words) ? idsOf(numbered(ctx).filter((i) => i.saved?.columns)) : []; if (sheets.length) { if (sheets.length > 1 && !keep && !MANY.test(words)) throw whichOne(sheets, ctx); return { ids: sheets }; }
  if (one.problem && !keep && ctx.selection?.length === 1 && group(words, ctx).includes(ctx.selection[0])) return { ids: pointedAt(ctx) };
  const lost = list.filter((side, i) => sides.length && !sides[i].found); if (lost.length && lost.length < list.length && !keep && !picked(ctx) && lost.every((side) => /^(?:(?:the|my) .+|\S+)$/i.test(side) && !PART.test(side))) throw new Problem(`Nothing on the board is called ${listed(lost.map((side) => `"${side.replace(/^(?:the|my) /i, '')}"`), 'or')}. Nothing was removed.`);
  const either = keep ? null : words.match(/^(.+?),? (?:or maybe|or|maybe|perhaps) (.+)$/i)?.slice(1).map((side) => things(side, ctx)); if (either?.every(Boolean)) throw new Problem(`Say which one: ${listed(either.map((s) => nameOf(s.ids, ctx.board)), 'or')}.`);
  // Of a kind the board knows but has none of now. In a drawing there may be some.
  const kind = words.match(/^(?:the |my )?(\S+)$/i); const none = [one.problem, kind && read(`all ${kind[1]}`, ctx).problem].find((p) => /^There are no /.test(p?.message)); if (none) { if (PART.test(words) && drawn(ctx).some((i) => i.type === 'visual')) return null; throw new Problem(none.message, 'info'); }
  if (keep) return null; if (one.problem) throw one.problem;
  const item = words.match(rx(`^(?:(?:the|my|all|any|every|both|of) )+(.+?) ${CARD}$`)) || words.match(/^(\S+) (?:cards?|ones?|widgets?|panels?|tiles?|notes?|frames?)$/i); if (!item) return null;
  if (!drawn(ctx).length) throw new Problem('The board is already empty', 'info');
  const maybe = numbered(ctx).filter((i) => mentions(i.prompt || '', keywords(item[1]))); // what they once asked for
  throw new Problem(`Nothing on the board is called "${item[1]}". ${maybe.length === 1 ? `Did you mean ${maybe[0].n}? Say "remove ${maybe[0].n}".` : `Say the number, for example "remove ${numbered(ctx)[0]?.n || 3}".`}`);
}

/* ---- What is said back ---- */
const undo = (n) => `Undo brings ${n > 1 ? 'them' : 'it'} back.`;
const join = (...parts) => parts.filter(Boolean).join(' ');
const ended = (text) => text.replace(/\.?$/, '.');
const still = (items) => { const n = items.filter((i) => i.type === 'session').length; return n > 1 ? 'The sessions themselves are not affected.' : n ? 'The session itself is not affected.' : ''; };
const KIND = { session: 'card', agent: 'subagent card', visual: 'drawing', image: 'picture' };
/** "Drawing 2", "3 and 5", "6, 7 and the arrow". One number alone would read as an amount: "kept 3". */
function called(ids, ctx) {
  const list = plates(ids, ctx); const [item, ...more] = itemsOf(ids, ctx); if (!more.length) return item.n ? `${KIND[item.type] || item.type} ${item.n}` : nameOf(ids, ctx.board);
  const plain = ids.filter((id) => !ctx.board.items[id].n); return list.length && list.length < 6 ? listed([...list, ...(plain.length ? [nameOf(plain, ctx.board)] : [])]) : nameOf(ids, ctx.board);
}

/** Takes things off and says so, with the numbers that changed. `more` is one sentence of its own, such as what was kept. */
export function removed(found, ctx, as, more) {
  const items = itemsOf(found.ids, ctx); const ops = [{ op: 'remove', ids: found.ids }]; const now = sayClosedUp(ctx.board, found.ids);
  if (items.length > 1) {
    const list = plates(found.ids, ctx); const sessions = items.every((i) => i.type === 'session');
    const what = as || (found.kind ? counted(items.length, found.kind) : items.every((i) => i.type === items[0].type) && !items[0].n ? nameOf(found.ids, ctx.board) : counted(items.length, items.every((i) => i.type === 'note') ? 'note' : sessions ? 'session card' : 'item'));
    return change(ops, join(`Removed ${what}${list.length === items.length && list.length <= 5 ? `: ${listed(list)}` : ''}.`, more, still(items), now, 'Undo brings them back.'));
  }
  const say = `Removed ${called(found.ids, ctx)}`; const rest = join(more, still(items), items[0].type === 'frame' && withContents(ctx.board, found.ids).length > 1 && 'What was inside stays.', now);
  return change(ops, rest ? `${say}. ${rest}` : say);
}
/** One of each name stays, and which one is said. */
function without(found, ctx) {
  const rest = found.kind === 'card' && drawn(ctx).length > found.ids.length; if (rest) return removed(found, ctx, null, 'The rest stays. To remove that too, say "clear everything".');
  const stay = found.twins ? doubles(ctx).filter((list) => list.some((i) => found.ids.includes(i.id))).map((list) => list[0]) : [];
  return removed(found, ctx, null, stay.length && stay.length < 6 ? `Kept ${called(idsOf(stay), ctx)}, with the same ${stay.length > 1 ? 'names' : 'name'}.` : '');
}
/** The whole board. `cards` false leaves the session cards: "clear the drawings". */
function clearAll(ctx, cards = true) {
  const all = drawn(ctx); const gone = all.filter((i) => cards || (i.type !== 'session' && i.type !== 'agent')); const ids = idsOf(gone);
  if (!ids.length) throw new Problem(all.length ? 'There are no drawings to clear' : 'The board is already empty', 'info');
  if (!cards) return change([{ op: 'remove', ids }], join(`Cleared ${counted(ids.length, gone.every((i) => i.type === 'visual') ? 'drawing' : 'item')}.`, all.length > ids.length && 'Session cards stay.', sayClosedUp(ctx.board, ids), undo(ids.length)));
  return change([{ op: 'remove', ids }], join('Cleared everything.', still(all), undo(ids.length)));
}

/* ---- All but some ---- */
/** Why it stays, and one more command: neither is a name. */
const WHY = rx(`,? (?:because|since|cause|so (?:that )?(?:i|we|it)|which (?:i|we|is|are)) .+$|,? (?:i|we) (?:(?:still|really|just|actually|do|will|might) )*(?:need|want|use|like|love)\\b.*$|,? (?:it|they)(?:'?s|'re| is| are) .+$|,? (?:and |then |but )+(?:also |please |just )*${DROP_ALL} .+$`);
const ALSO = rx(`(?:^|(?:,? (?:and|but|also|or))*,? )(?:${SAVE}|${KEEP}|${DONT}|not)(?: (?:for|also|only|just|even))* `, 'gi');
/** The things that stay, from "my usage and what needs me" or "1 and 5". Names that fit nothing are told apart. */
function staying(text, ctx) {
  const words = text.trim().replace(/(?:,? (?:alone|untouched|where (?:it|they) (?:is|are)|as (?:it|they) (?:is|are)|as is|be|in place))+$/i, '').replace(rx(`${ON}$`), '').replace(/^(?:just|only|for) /i, ''); const bare = (side) => side.replace(/^(?:the|my|an?) /i, '');
  const whole = attempt(() => things(words, ctx, true)); if (whole.found?.ids.length) return { ids: whole.found.ids, missing: [] }; if (whole.problem && THEIRS.test(words)) return { ids: [], missing: [], ask: whole.problem };
  const told = words.replace(WHY, '').replace(ALSO, ', ').replace(/^, /, '').replace(/(?: too|,? as well|,? also)$/i, ''); const sides = told.split(/,? and |, | & | \/ |,? or | plus /i).map((s) => s.trim()).filter(Boolean); if (sides.length < 2 && told === words) return { ids: [], missing: [bare(words)], ask: whole.problem };
  const ids = new Set(); const missing = []; let ask;
  for (const side of sides) { const { found, problem } = attempt(() => things(side, ctx, true)); ask ||= problem; if (found?.ids.length) found.ids.forEach((id) => ids.add(id)); else missing.push(bare(side)); }
  return { ids: [...ids], missing, ask };
}
const FOR_EXAMPLE = (ctx) => `Say the numbers to keep, for example "clear everything except ${numbered(ctx)[0]?.n || 1}".`;
const WHAT_STAYS = (ctx) => `Say what stays, for example "clear everything except ${numbered(ctx)[0]?.n || 1}".`;
/** Everything, or `base`, without what stays. What is in a frame stays with it, and so do both ends of an arrow, which is gone without them. */
function clearBut(text, ctx, base = null) {
  if (!drawn(ctx).length) throw new Problem('The board is already empty', 'info');
  const within = text.match(/^(?:in|inside|within)(?: of)? (.+)$/i); // "What is not in the frame": the frame stays too.
  const { ids: kept, missing, ask } = staying(within ? within[1] : text, ctx); const [names, numbers] = [missing.filter((m) => !numbersIn(m, SURE)), missing.flatMap((m) => numbersIn(m, SURE) || [])];
  const none = join(names.length && `Nothing here is called ${listed(names.map((m) => `"${m}"`), 'or')}.`, numbers.length && `There is no ${listed(numbers, 'or')} on the board.`);
  if (!kept.length) {
    const at = text.match(/ (?:from|in|on|of) (?:number |card |#)?(\d+)$/i); if ((at && byNumber(ctx.board, Number(at[1]))) || (picked(ctx) && PART.test(text)) || (PART.test(text.replace(/ (?:from|in|on|of) .+$/i, '')) && partOf(text, ctx))) return null; // "Everything but the title from 4"
    throw new Problem(ask ? `${ended(ask.message)} Nothing was cleared.` : `${none} So nothing was cleared. ${FOR_EXAMPLE(ctx)}`);
  }
  return clearTo(kept, ctx, base, none);
}
function clearTo(kept, ctx, base, none) {
  const keep = new Set(withContents(ctx.board, kept)); for (const i of itemsOf(kept, ctx)) if (i.type === 'arrow') [i.from.id, i.to.id].filter(Boolean).forEach((id) => keep.add(id));
  const more = keep.size - kept.length; const some = plates([...keep], ctx).length < 6;
  const gone = drawn(ctx).filter((i) => !keep.has(i.id) && (base ? base.ids.includes(i.id) : !(i.type === 'arrow' && keep.has(i.from.id) && keep.has(i.to.id)))); const ids = idsOf(gone);
  const name = plates(kept, ctx).length < 6 ? called(kept, ctx) : counted(base ? kept.length : drawn(ctx).length - ids.length, 'item'); const with_ = more && itemsOf(kept, ctx).every((i) => i.type === 'frame') ? `${name}${kept.length > 1 ? ',' : ''} and what is inside` : some ? called([...keep], ctx) : counted(drawn(ctx).length - ids.length, 'item');
  if (!ids.length) throw new Problem(base ? join('There is nothing else to remove.', none) : join(`There is nothing else on the board: ${with_} ${keep.size > 1 ? 'are' : 'is'} all there is.`, none), 'info');
  if (base) return removed({ ids, kind: base.kind }, ctx, null, join(`Kept ${name}.`, none));
  return change([{ op: 'remove', ids }], join(`Cleared ${counted(ids.length, 'item')} and kept ${with_}.`, none, still(gone), sayClosedUp(ctx.board, ids), undo(ids.length)), [...keep]);
}

/* ---- The grammar ---- */
const POINTING = /^(?:it|this|that|them|these|those)\b/i;
const TAKEN_BACK = rx(`^${DROP_ALL}\\b.*?(?<!\\b(?:the|my|called|a|an)),? (?:(?:oh |no,? )?wait|no,? don't|wait,? no|never ?mind|nvm|scratch that|actually,? no|cancel that|forget (?:it|that)|just kidding)$`);
/** The whole board, all but some, only some. The first rule that fits wins. */
export function clearing(cmd, ctx) {
  if (TAKEN_BACK.test(cmd)) throw new Problem('Nothing was removed');
  const words = short(cmd); const all = `${DROP_ALL}${AWAY} ${ALL}${ON}${AWAY}${ON}`; let m;
  if (rx(`^(?:how (?:do|can|would|should) (?:i|you|we)|is there (?:a|any) way to|what do i (?:say|type) to) (?:${all}|${DROP} (?:an?|the|one|some)? ?${CARD})$`).test(words)) throw new Problem('Say "remove 3" for one thing, or "clear everything" for the whole board. Undo brings it back.', 'info');
  if (/^(?:(?:bring|put|get|give me) (?:everything|it(?: all)?|that|them(?: all)?|those|these|all of (?:it|them)|my (?:stuff|cards)|the cards) back|(?:restore|recover|undelete) (?:everything|it(?: all)?|that|them(?: all)?|all of (?:it|them)|the board)|undo (?:the|that) (?:clear(?:ing)?|delet(?:e|ion)|removal|remove))$/i.test(words)) return { kind: 'view', action: 'undo', args: { times: 1 }, say: '' };
  if (/^(?:(?:start|make|create|open|add|get|give me|i want|i need) )?(?:me )?(?:an? |another |the )?(?:new|second|another|different) (?:board|whiteboard|canvas)$/i.test(words)) throw new Problem('There is one board. To empty it, say "clear everything". Undo brings it back.', 'info');
  if (/^(?:reset(?: (?:it|this|that))?|restart(?: (?:it|this|that|the board))?)$/i.test(words)) throw new Problem('Say "clear everything" to empty the board, or "remove 3" to take one thing off.');
  if (rx(`^${DROP_ALL} nothing$`).test(words)) throw new Problem('Nothing was removed', 'info');
  // "Don't delete 1" is "keep 1", and what follows says what does go.
  m = words.match(rx(`^${DONT} (?:anything|any of (?:it|this|them|these))${ON}(?:,? (?:and |but )*(?:${SAVE}|but)(?: for)?) (.+)$`)); if (m) { const only = things(m[1], ctx); return only && without(only, ctx); }
  m = words.match(rx(`^${DONT} (.+?)(?:,? (?:and |but |just |only |instead )*(?:${DROP}|just|only) (.+))?$`));
  if (m) {
    const sweeping = rx(`^(?:${ALL}|any ?thing|any of (?:it|this|them|these))${ON}$`).test(m[1]); if (m[2] && rx(`^${REST}$`).test(m[2])) return clearBut(m[1], ctx);
    if (!m[2]) { if (sweeping || staying(m[1], ctx).ids.length) throw new Problem('Nothing was removed'); return null; }
    const found = things(m[2], ctx); return !found ? null : sweeping ? without(found, ctx) : clearBut(m[1], ctx, found);
  }
  const drop = `(?:${DROP_ALL}|clean)${AWAY}`; const everything = `(?:${ALL}|${REST}|anything)`;
  if (rx(`^${drop} ${everything}${ON}${AWAY}(?:,? (?:and |but )*(?:${SAVE}|${KEEP})(?: (?:for|only|just))*| (?:that )?i (?:don't|do not|no longer) (?:need|want|use|like))$`).test(words)) throw new Problem(WHAT_STAYS(ctx));
  m = words.match(rx(`^${DROP}${AWAY} ((?:every ?thing|all) .+)$`)); const told = m && !rx(`^${ALL}${ON}${AWAY}${ON}$`).test(m[1]) && !rx(`^${ALL}${ON}${AWAY}${ON}(?:,? (?:and |but )*(?:${SAVE}|but|${KEEP}))`).test(m[1]) && traits(m[1], ctx); if (told) return without(told, ctx); // "everything that is not working"
  m = words.match(rx(`^${drop} ${everything}${ON}${AWAY}${ON}${EXCEPT} (.+)$`)); if (m) return clearBut(m[1], ctx);
  m = words.match(rx(`^(?:clear|wipe|empty|erase)${AWAY}(?: (?:it|this))?${AWAY}${EXCEPT} (.+)$`)); if (m && staying(m[1], ctx).ids.some((id) => !(ctx.selection || []).includes(id))) return clearBut(m[1], ctx);
  if (rx(`^${drop} ${REST}${AWAY}$`).test(words)) {
    if (!drawn(ctx).length) throw new Problem('The board is already empty', 'info'); const stay = pointedAt(ctx);
    if (!stay.length) throw new Problem(WHAT_STAYS(ctx)); return clearTo(stay, ctx, null, '');
  }
  m = words.match(rx(`^(?:(?:just|only) )*${KEEP}(?: only| just)? (.+?),? (?:and |then |but )*${drop} ${REST}${AWAY}$`)) || words.match(rx(`^(?:(?:just|only) )+${KEEP} (.+)$`)) || words.match(rx(`^${KEEP} (?:only|just) (.+)$`)); if (m) return clearBut(m[1], ctx);
  m = words.match(rx(`^${KEEP} (.+?)(?: (?:alone|untouched|there|as (?:it|they) (?:is|are)|as is|the way (?:it|they) (?:is|are)))?$`));
  if (m && (rx(`^${ALL}$`).test(m[1]) || (POINTING.test(m[1]) && !/ /.test(m[1]) && !pointedAt(ctx).length))) throw new Problem('Everything stays as it is', 'info');
  const stays = m && staying(m[1], ctx); if (stays?.ids.length && !stays.missing.length) throw new Problem(`Nothing was removed. To clear everything else, say "keep only ${plates(stays.ids, ctx).length === stays.ids.length && stays.ids.length < 6 ? listed(plates(stays.ids, ctx)) : m[1]}".`);
  // "All of them" after picking some means those.
  if (rx(`^${DROP} (?:all (?:of )?(?:these|those|them|this|that)|(?:them|these|those) all)$`).test(words) && ctx.selection?.length) return removed({ ids: pointedAt(ctx) }, ctx);
  if (rx(`^(?:clear|wipe|empty)(?: (?:it|this))?${AWAY}$`).test(words) && !(/ (?:it|this)\b/.test(words) && pointedAt(ctx).length)) return clearAll(ctx);
  if (rx(`^(?:${all}(?:,? (?:including|even) (?!.*\\b(?:scenes?|views?)\\b).+)?|clean ${ALL} (?:off|out))$`).test(words)) return clearAll(ctx);
  // "A clean board" is an empty one. "Make it clean" is said of a mess too, so that tidies up.
  if (rx(`^(?:${START}|(?:an? |give me an? |i want an? |i need an? )(?:blank|fresh|clean|empty) (?:${BOARD}|slate)|(?:(?:blank|fresh|empty) (?:${BOARD}|slate)|clean slate|fresh start)|make (?:it|this|everything|(?:the |this |my )(?:whole |entire )?${BOARD}) (?:blank|empty))$`).test(words)) {
    // "Clear everything except 1, then give me a clean board" is one wish, and 1 stays.
    const left = numbered(ctx); if (ctx.real && left.length && left.every((i) => pointedAt(ctx).includes(i.id))) throw new Problem('What you kept stays', 'info'); return clearAll(ctx);
  }
  if (rx(`^${DROP}(?: all)?(?: of)?(?: the| my| these)? drawings${ON}$`).test(words)) return clearAll(ctx, false);
  m = words.match(/^empty(?: out)? (.+)$/i); const full = m && read(m[1], ctx).found?.ids; if (full?.length && itemsOf(full, ctx).every((i) => i.type === 'frame')) return removed(things(`everything in ${m[1]}`, ctx), ctx);
  return /^clear /.test(words) && !rx(`^(?:.+ )?${DROP}\\b`).test(cmd) ? removing(cmd, ctx) : null; // "Throw 3 away" is not a move
}

const WHICH = rx(`^(?:(?:the|my|just|only) )*(?:very )?(${NTH.join('|')}|last|latest|newest|newer|new|most recent|oldest|older|old|original)(?: ${CARD})?$`);
/** One or more by name or number, when nothing above fits. "The usage ones" are all of them; "the usage one" has to be one. */
export function removing(cmd, ctx) {
  if (rx(`^${DROP}$`).test(cmd)) throw new Problem('Say what to remove, for example "remove 3" or "clear everything".');
  if (exactly(cmd, ctx).length) return null; // "Clear sky forecast" is a name
  const m = short(cmd).match(rx(`^(${DROP}|close|dismiss)${AWAY} (?!an? (?!couple |few |lot ).+ (?:of|for|with|on)\\b)(.+?)${AWAY}$`)); if (!m || (/^drop$/i.test(m[1]) && / (?:on|onto|in|into) /i.test(m[2]))) return null;
  const whole = attempt(() => things(m[2], ctx)); // "The ones that do not work" has a "not" of its own.
  const but = !whole.found && m[2].match(rx(`^(.+?)${EXCEPT} (.+)$`));
  if (but) {
    const some = rx(`^(?:(?:all|the|my|of|any|every) )*(ones?|items?|things?|drawings|cards?)$`).exec(but[1])?.[1].toLowerCase(); const cards = (id) => ['session', 'agent'].includes(ctx.board.items[id].type);
    const every = some && !(/^card/.test(some) && staying(but[2], ctx).ids.every(cards)); // "All cards except the usage": then everything is a card
    const { found: base } = every ? { found: { ids: idsOf(drawn(ctx).filter((i) => some !== 'drawings' || !cards(i.id))) } } : attempt(() => things(but[1], ctx));
    // "The old usage cards and keep the new one", "the duplicates but keep the oldest": out of those.
    const which = base && but[2].match(WHICH)?.[1].toLowerCase(); const lists = base?.twins ? doubles(ctx).filter((list) => list.some((i) => base.ids.includes(i.id))) : base?.ids.length > 1 ? [itemsOf(base.ids, ctx)] : [];
    if (which && !lists.length) return removed(base, ctx);
    if (which) return clearTo(lists.map((list) => (/^(?:old|orig)/.test(which) ? byAge(list)[0] : NTH.includes(which) ? [...list].sort((a, b) => a.n - b.n)[NTH.indexOf(which)] || list[0] : byAge(list).at(-1)).id), ctx, { ids: idsOf(lists.flat()) }, '');
    const stay = base?.twins ? staying(but[2], ctx).ids : []; const from = base?.twins ? { ids: lists.flatMap((list) => (list.some((i) => stay.includes(i.id)) ? idsOf(list) : idsOf(list.slice(1)))) } : base;
    const left = base && attempt(() => clearBut(but[2], ctx, from)); if (left?.found) return left.found; if (left && !whole.problem) { if (left.problem) throw left.problem; return null; }
  }
  if (whole.problem) throw whole.problem; const { found } = whole; if (!found?.ids.length) return null;
  const only = found.ids.length === 1 && ctx.board.items[found.ids[0]];
  // To clear a list can mean to empty it.
  if (only && /^(?:clear|wipe|erase)$/i.test(m[1]) && /^(?:clear|wipe|erase)/i.test(cmd) && (only.type === 'frame' ? withContents(ctx.board, found.ids).length > 1 : only.saved && /\b(?:table|list|sheet|spreadsheet|form|timer|counter|score|game)$/i.test(m[2]))) throw new Problem(only.type === 'frame' ? `Say "remove ${only.n}" for the frame, or "remove everything in ${only.n}" for what is inside.` : `To take ${only.n} off the board, say "remove ${only.n}".`);
  return without(found, ctx);
}
