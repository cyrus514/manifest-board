// Taking things off the board: one, some, all, or all but a few. Pure, no DOM.
// A sentence is first said the short way ("I want everything gone except 1" is "clear everything except 1"), then one grammar reads it.
import { sayClosedUp } from '../shared/ops.js';
import { change } from './add.js';
import { withContents } from './layout.js';
import { COLOR, counted, fold, idsOfNumbers, keywords, listed, mentions, named, nameOf, NUMBER, numbersIn, Problem, refs, seen, STATE_WORD, stateOf, wordToNumber } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
const SURE = { sounds: false }; // Where a wrong guess would lose something, sound-alikes are not read as numbers.
const DROP = '(?:remove|delete|erase|clear|get rid of|take (?:away|off|out|down)|throw (?:away|out)|trash|bin|wipe|rub out|discard|scrap|hide|ditch|drop|lose|toss|chuck|kill|nuke|destroy|purge|eliminate|clean (?:off|out))';
const DROP_ALL = `(?:${DROP}|empty|reset|dump)`; // "Empty 3" and "reset the timer" are about what is in a thing.
const AWAY = '(?: (?:off|out|away|up|down|clean))?';
const BOARD = '(?:board|whiteboard|canvas|screen|page)';
const HERE = `(?:(?:the|this|my) (?:whole |entire )?${BOARD}|here|there)`;
const ON = `(?: (?:that(?:'s| is| are) |which (?:is|are) )?(?:(?:on|from|off|in)(?: of)? (?:${HERE}|it)|here|there)| (?:that )?(?:i|we|you)(?:'ve| have| can| got)* (?:see|have|got)(?: (?:on )?${HERE})?)?`;
const STUFF = '(?:stuff|things?|items?|junk|crap|mess|clutter|shit)';
const ALL = `(?:(?:the |this |my )?(?:whole |entire )?${BOARD}|every ?(?:last |single )*(?:thing|one)(?: of (?:it|them|these|those|this))?|all(?: of)?(?: (?:it|this|that|them|these|those))?|(?:it|them|this|that|these|those) all|the lot|the slate|(?:the |this )?(?:whole|entire) (?:thing|lot|mess)|all(?: of)?(?: (?:the|this|that|these|those|my|your))? ${STUFF}|(?:the|this|that|my|these|those) (?:stuff|junk|crap|mess|clutter|shit))`;
const KEEP = '(?:keep|leave)';
const DONT = `(?:don't|do not|never)(?: (?:${DROP}|touch))`;
const SAVE = '(?:except(?:ing|ed)?|expect|accept|excluding|besides?|apart from|aside from|other than|outside of|minus|save for|unrelated to)';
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
  [/\bthats\b/gi, "that's"], [/\bwhats\b/gi, "what's"], [/\b(do|does|did|is|are|wo|ca|could)nt\b/gi, "$1n't"], [/\b(?:teh|hte|tthe)\b/gi, 'the'], [/\bneeds? (?:my |your )?attention\b/gi, 'needs me'],
  [/\s*[.;!?]+\s+(?!\d)/g, ', '], [/\b(?:absolutely|literally|completely|totally|entirely|fully|actually|basically|honestly|seriously|quickly|fucking|freaking|damn|bloody) ?/gi, ''],
  [/^(?:(?:so|like|yo|no|nah|nope|oh|ugh|wait|hold on|never ?mind|look|again|i (?:said|meant|mean)|i(?: just)? (?:told|asked|want|need) you to|(?:(?:would|do) you )?mind|help me(?: to)?|(?:you|we) (?:can|should|need to|have to|must)|i(?:'ve)? (?:have to|got to|gotta|wanna)|(?:it's )?time to|make sure to|go)(?=[\s,])[\s,]*)+/i, ''],
  [/^(clear|empty|trash|throw)ing\b/i, '$1'], [/^getting\b/i, 'get'], [/^(delet|remov|eras|wip|tak)ing\b/i, '$1e'], [/^(?:claire?|cleer|clere|clr) (?=(?:every|all|the board|it all))/i, 'clear '],
  // Why, or what comes after.
  [rx(`(?<=\\S)(?:,? (?:and |then |so |that |to |just )*(?:(?:i|we)(?: can| could|'ll| will| want to| need to)? )?${START}|,? (?:and |then )*(?:leave|make|keep) (?:it|this|me|the board)(?: with)? (?:an? )?${EMPTY})$`), ''],
  [rx(`,? (?:because|cause|cuz|since (?=(?:i|it|they|we|this|there)\\b)|i mean\\b|i (?:don't|do not|no longer) (?:need|want|use|like|understand) (?:it|them|this|that|those|these|any of)\\b)${NOT_STAYING}.*$`), ''], [rx(`, (?:it|they|there|this)(?:'s|'re| is| are| looks?| does| do)\\b${NOT_STAYING}.*$`), ''],
  [/(?<!\b(?:start|begin))(?:,? (?:please and thank you|please|again|at once|immediately|right away|right now|now|asap|already|for good|forever|for real|for me|too|as well|also|instead|if possible|if you can|though|anyway|ok|okay|then)|, (?:all of it|everything|every last one|the lot))+$/i, ''], [/^(.{6,}?),? \1$/i, '$1'],
  [rx("\\b(?:everything|all|what|(?:the |all )*(?:ones|cards|things))(?: that)?(?: i(?:'ve| have)?|'s| is| are)? (?:just )?(?:selected|picked|highlighted)\\b", 'gi'), 'the selection'],
  // Only 1 should stay; 1 stays and the rest goes; except 1, clear everything; clear everything but 1 can stay.
  [/^i (?:only|just) (?:want|need) to (?:keep|have|leave) /i, 'keep only '], [rx(`^i (?:only|just) (?:want|need) (?!to |an? |some )(.+?) (?:to stay|left|on (?:the|this|my) board|here)$`), 'keep only $1'], [/^i (?:only|just) (?:want|need)(?: to see)? (?!to |an? |some )/i, 'keep '],
  [rx(`^(?:only|just) (.+?) ${MAY}(?:stays?|remains?)$`), 'keep only $1'], [rx(`^(.+?) ${MAY}(?:stays?|remains?),?(?: and| but)? ${REST} (?:${MUST} )?(?:goes|${GO})$`), 'keep only $1'],
  [rx(`^${SAVE}(?: for)? (.+?),? (${DROP} .+)$`), '$2 except $1'], [rx(`^(${DROP_ALL}${AWAY} (?:${ALL}|${REST}))(?:,| but| and)+ (?!.*\\b${KEEP}\\b)(.+?) ${MAY}(?:stays?|remains?)$`), '$1 except $2'], [rx(`^(?:(?:just|only) )*${KEEP} (.+?) only$`), 'keep only $1'],
  // I want it gone; make it disappear; it has to go; get it off the board; I don't need it anymore.
  [rx(`^i(?: want| need|'d like| would like) (.+?) (?:to be )?${GONE}${TAIL}$`), 'clear $1$2'], [rx(`^(?:make|have|let) (.+?) (?:${GO}|gone)${TAIL}$`), 'clear $1$2'], [rx(`^(.+?) ${MUST}(?: all| both)? ${GO}${TAIL}$`), 'clear $1$2'],
  [rx(`^(?:take (.+?) (?:off|away|down|out)|get (.+?) (?:off|out of(?= here))|(?:throw|toss|chuck|put) (.+?) (?:away|out|in the (?:bin|trash|garbage)))(?: of)?(?: ${HERE})?${TAIL}$`), 'clear $1$2$3$4'],
  [rx(`^(everything|all .+|it all) (?:off|out|away)(?: of)?(?: ${HERE})?$`), 'clear $1'], [/^i (?:don't|do not|no longer) (?:need|want) any of (?=it|this|that|them|these)/i, 'clear all of '],
  [rx(`^i (?:don't|do not|no longer) (?:need|want) (?!to |an? |any)(.+?)(?: (?:any ?more|any longer|on (?:the|this|my) board|here))+$`), 'clear $1'], [rx(`^(${DROP}) (?:only|just) `), '$1 '], [rx(`^(?:only|just) (?=${DROP} )`), ''],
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
/** All of a kind or a name, whether they said "note" or "notes". */
function group(words, ctx) {
  const bare = words.replace(/^(?:(?:all|every|each|any|both|of|the|my|these|those|this|that) )+/i, ''); const kind = read(`all ${bare}`, ctx).found; if (kind?.kind || (kind && rx(`^${PLURAL}$`).test(bare))) return kind.ids;
  const name = keywords(bare.replace(/ (?:ones?|cards?|things?|items?|stuff)$/i, '')); return idsOf(drawn(ctx).filter((i) => named(bare, ctx).includes(i) || mentions(titleOf(i), name)));
}
const whichOne = (ids, ctx) => { const plates = itemsOf(ids, ctx).map((i) => i.n).filter(Boolean); return new Problem(plates.length && plates.length < 9 ? `${ids.length} things fit that: ${listed(plates)}. Say "remove ${listed(plates)}", or the one you mean.` : `${ids.length} things fit that. Say the number you mean.`); };
const titleOf = (i) => fold(i.title || i.text || '');

const broken = (item, ctx) => (item.feeds || []).some((f) => ctx.feeds?.[f.key]?.state === 'failed');
/** Things with one name, the one that stays first: one that works before one that does not, then the newest. */
function doubles(ctx) {
  const groups = new Map(); for (const i of numbered(ctx).filter(titleOf)) { const key = `${i.type} ${titleOf(i)}`; groups.set(key, [...(groups.get(key) || []), i]); }
  return [...groups.values()].filter((list) => list.length > 1).map((list) => list.sort((a, b) => Number(broken(a, ctx)) - Number(broken(b, ctx)) || (b.createdAt || 0) - (a.createdAt || 0)));
}
const TRAITS = [
  [/\b(?:duplicated?s?|dupes?|doubled?s?|repeat(?:s|ed)?|cop(?:y|ies)|extras?|identical|(?:that are |with )?the same(?: name| title)?)\b/i, (ctx) => doubles(ctx).flatMap((list) => idsOf(list.slice(1))), 'No two things on the board have the same name'],
  [/\b(?:broken|fail(?:ed|ing)(?: to (?:load|work|open))?|errored|(?:with |showing |have |has |had )?(?:an? )?errors?|(?:do|does|did|wo|ca|could|is|are)(?:n't|n?not| not) (?:even )?(?:work|load|open|show up|show anything)(?:ing)?|not (?:working|loading))\b/i, (ctx) => idsOf(drawn(ctx).filter((i) => broken(i, ctx))), 'Nothing on the board has failed to load'],
  [/\b(?:empty|blank|without (?:any )?(?:text|words)|with nothing (?:in|on) (?:it|them))\b/i, (ctx) => idsOf(drawn(ctx).filter((i) => (['note', 'text', 'shape'].includes(i.type) && !(i.text || '').trim()) || broken(i, ctx))), 'Nothing on the board is empty'],
];
const AROUND = rx(`\\b(?:all|any|every|each|of|the|my|that|which|is|are|have|has|had|those|these|this|everything|anything|whatever|what|ones?|cards?|${STUFF})\\b|'(?:s|re|ve)\\b`, 'gi');
/** "The duplicates", "anything that did not load", "the broken weather card". */
function traits(words, ctx) {
  for (const [re, find, none] of TRAITS) {
    if (!re.test(words)) continue; const name = words.replace(re, ' ').replace(AROUND, ' ').replace(/\s+/g, ' ').trim(); const of = name && !rx(`^${CARD}$`).test(name) || read(`all ${name}`, ctx).found ? group(name, ctx) : null;
    if (name && (of ? !of.length : !rx(`^${CARD}$`).test(name)) || (name && named(words, ctx).length)) return null; // "the error log" is a name
    const ids = find(ctx).filter((id) => !of || of.includes(id)); if (!ids.length) throw new Problem(none, 'info');
    if (ids.length > 1 && !MANY.test(words)) throw whichOne(ids, ctx);
    return { ids, twins: re === TRAITS[0][0] };
  }
  return null;
}
const NTH = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth'];
/** "The first two notes", "the last usage card", "the old usage card", "the one you just made". */
function inOrder(words, ctx) {
  const made = words.match(rx(`^(?:the |that )?(?:last |new )?(${CARD}|what)(?: that| which)? (?:you|i|we|claude)(?:'ve| have)?(?: just)? (?:made|drew|added|created|put (?:up|on|here|there))$`));
  const m = made ? [0, 'newest', '', made[1].replace(/^what$/i, '')] : words.match(rx(`^(?:the |my )?(?:very )?(${NTH.join('|')}|last|latest|newest|most recent|newer|new|oldest|older|old)(?: (${NUMBER}))?(?: (.+))?$`)); if (!m) return null;
  const word = m[1].toLowerCase(); const rest = m[3] || ''; const plain = !rest || /^(?:ones?|things?|items?)$/i.test(rest); const count = (m[2] && wordToNumber(m[2])) || 1;
  if (/^(?:old|new)(?:er)?$/.test(word) && (plain || MANY.test(rest))) return null; // "old sessions" have ended
  if (rest && !rx(`(?:^| )${CARD}$`).test(rest)) return null; // "the last row" is part of something
  const pool = plain ? numbered(ctx) : itemsOf(group(rest, ctx), ctx).filter((i) => i.n).sort((a, b) => a.n - b.n); if (!pool.length) return null;
  const nth = Math.max(0, NTH.indexOf(word)); if (nth + count > pool.length) throw new Problem(`There ${pool.length === 1 ? 'is only 1' : `are only ${pool.length}`} of those on the board`);
  const by = NTH.includes(word) ? 0 : /^old/.test(word) ? 1 : -1;
  return { ids: idsOf([...pool].sort((a, b) => by * ((a.createdAt || 0) - (b.createdAt || 0) || a.n - b.n)).slice(nth, nth + count).sort((a, b) => a.n - b.n)) };
}
/** "Everything in the frame", "frame 4 and what is in it". */
function inFrame(words, ctx) {
  const what = `(?:(?:everything|anything|all|whatever|what)(?:'s| is| that's| that is)?|(?:all )?(?:of )?(?:the |its |their )?(?:${CARD}|contents?)(?: that are)?)`; const within = '(?:in|inside|within)(?: of)?';
  let m = words.match(rx(`^(.+?),? (?:and|with|plus|including|along with) (?:${what} ${within}(?: (?:it|there|them))?|(?:all )?(?:of )?(?:its|the|their) contents?)$`));
  if (m) { const left = things(m[1], ctx); return left && { ids: withContents(ctx.board, left.ids) }; }
  m = words.match(rx(`^${what} (?:${within}|of) (.+)$`)); const ids = m && read(m[1], ctx).found?.ids; if (!ids?.length || !itemsOf(ids, ctx).every((i) => i.type === 'frame')) return null;
  const inside = withContents(ctx.board, ids).filter((id) => !ids.includes(id)); if (!inside.length) throw new Problem('There is nothing in that frame', 'info'); return { ids: inside };
}
/** "The legend from 2", "the last row of the table", "ada from my twitch list": something inside a thing, which Claude can change. */
function partOf(words, ctx) {
  const m = words.match(/^(.+?) (from|out of|off(?: of)?|in|inside|within|on|under|above|below|next to|beside|between|of) (.+)$/i); if (!m) return false;
  if ((/^of$/i.test(m[2]) && rx(`^(?:(?:all|any|both|the|my) ?)*(?:${CARD})?$`).test(m[1])) || rx(`^(?:(?:all|the|my) )*${CARD} (?:called|named|titled|saying|that says?|about) `).test(words) || numbered(ctx).some((i) => rx(` ${m[2]} `).test(` ${titleOf(i)} `) && ` ${fold(words)} `.includes(` ${titleOf(i)} `))) return false; // "the chart of errors"
  const { found, problem } = read(m[3], ctx); return Boolean(found || problem) || rx(`^(?:the|my) ${CARD}$`).test(m[3]);
}

/** What some words mean: { ids, kind? }, or null when they are not about things on the board. Throws Problem when it has to be asked. `keep` takes all that fit. */
function things(said, ctx, keep = false) {
  const inside = inFrame(said, ctx); if (inside) return inside;
  let words = said.trim().replace(rx(`${ON}$`), '').replace(/\b(\d+)(?:st|nd|rd|th)\b(?: (?:one|card|item|thing))?/gi, '$1'); if (!words) return null;
  const numbers = numbersIn(words, SURE); if (numbers) return { ids: idsOfNumbers(numbers, ctx) };
  const these = words.match(rx(`^all (?:of )?(?:these|those) (${PLURAL})$`)); if (these) return ctx.selection?.length ? { ids: pointedAt(ctx) } : things(`all ${these[1]}`, ctx, keep);
  if (/^(?:this|it|that|these|those|them|both(?: of (?:them|these|those))?|all of (?:these|those|them)|(?:the |my )?(?:current )?selection|the selected .+|(?:this|that|these|those) (?:one|ones|two|three|four|card|cards))$/i.test(words)) { const { found, problem } = read(words, ctx); if (problem) throw problem; return found; }
  words = words.replace(/^(?:this|that|these|those) (?=\S+ \S)/i, 'the ');
  const red = words.match(rx(`^(?:everything|anything|all)(?: that's| that is| in)? (${COLOR})$`)); if (red) return things(`all ${red[1]} items`, ctx, keep);
  const old = words.match(rx(`^(?:(?:all|any|of|the|my) )*(?:(${STATE_WORD}) (?:ones|cards|${STUFF})|(?:ones|sessions|cards)(?: that| which)?(?:'s|'re| is| are| have| has)? (${STATE_WORD}))$`)); const state = old && read(`all ${old[1] || old[2]} sessions`, ctx).found; if (state) return state;
  if (!keep && (rx(`^(?:an?|one|some|a few|a couple|several|half|most|${NUMBER})(?: of)? (?:the |my |these |those )?(?:them|these|those|it|(?:\\S+ )?${CARD})$`).test(words) || /^(?:the |my )?(?:ones|things|items)$/i.test(words))) throw new Problem('Say which by number, for example "remove 3" or "remove 3 and 4".');
  const found = inOrder(words, ctx) || traits(words, ctx); if (found) return found;
  const few = words.match(rx(`^(?:both|(?:the|my|these|those|all)(?: of the| the)? (${NUMBER}))(?: of)?(?: the| my)? (.+)$`)); const pool = few && group(few[2], ctx);
  if (pool?.length) { if (pool.length !== (few[1] ? wordToNumber(few[1]) : 2) && !keep) throw whichOne(pool, ctx); return { ids: pool }; }
  const other = words.match(/^(?:all )?(?:the |my )?other (.+)$/i);
  if (other) { const stay = pointedAt(ctx); const ids = group(other[1], ctx).filter((id) => !stay.includes(id)); if (!ids.length) return null; if (!stay.length || (ids.length > 1 && !MANY.test(words))) throw whichOne(ids, ctx); return { ids }; }
  const waiting = /\bneeds? (?:me|you)\b|\bwaiting\b/i.test(words) ? drawn(ctx).filter((i) => i.type === 'session' && stateOf(i, ctx.sessions) === 'waiting') : []; if (waiting.length) return { ids: [...new Set(idsOf([...named(words, ctx), ...waiting]))] };
  if (partOf(words, ctx)) return null;
  const about = words.match(rx(`^(?:(?:all|any|every|of|the|my) )*(?:everything|anything|all|ones|cards|${STUFF}|${PLURAL})(?: that(?:'s| is| are| have)?)? (?:about|with|on|for|from|related to|to do with|(?:that )?(?:mentions?|says?)|called|named) (.+)$`)); const topic = about ? group(about[1], ctx) : []; if (topic.length) return { ids: topic };
  const title = words.match(rx(`^(?:the |my )?${CARD} (?:(?:that(?:'s| is) )?(?:called|named|titled)|saying|that says) (.+)$`)); const by = title ? idsOf(named(title[1], ctx)) : []; if (by.length) { if (by.length > 1 && !keep) throw whichOne(by, ctx); return { ids: by }; }
  const list = words.split(/,? and (?:also )?|, | & |,? plus |,? as well as /i).map((s) => s.trim()).filter(Boolean); const one = read(words, ctx);
  if (list.length > 1) { const sides = list.map((side) => attempt(() => things(side, ctx, keep))); if (sides.every((x) => x.found || x.problem) || keep) { const wrong = sides.find((x) => x.problem); if (wrong) throw wrong.problem; if (sides.every((x) => x.found)) return { ids: [...new Set(sides.flatMap((x) => x.found.ids))] }; } }
  if (keep || MANY.test(words)) { const ids = one.found?.kind ? one.found.ids : group(words, ctx); if (ids.length) return { ids, kind: one.found?.kind }; }
  if (one.found?.ids.length) return one.found;
  const either = keep ? null : words.match(/^(.+?),? or (.+)$/i)?.slice(1).map((side) => things(side, ctx)); if (either?.every(Boolean)) throw new Problem(`Say which one: ${listed(either.map((s) => nameOf(s.ids, ctx.board)), 'or')}.`);
  if (keep) return null; if (one.problem) throw one.problem;
  const item = words.match(rx(`^(?:(?:the|my|all|any|every|both|of) )+(.+?) ${CARD}$`)); if (!item) return null;
  if (!drawn(ctx).length) throw new Problem('The board is already empty', 'info');
  const maybe = numbered(ctx).filter((i) => mentions(i.prompt || '', keywords(item[1]))); // what they once asked for
  throw new Problem(`Nothing on the board is called "${item[1]}". ${maybe.length === 1 ? `Did you mean ${maybe[0].n}? Say "remove ${maybe[0].n}".` : `Say the number, for example "remove ${numbered(ctx)[0]?.n || 3}".`}`);
}

/* ---- What is said back ---- */
const undo = (n) => `Undo brings ${n > 1 ? 'them' : 'it'} back.`;
const join = (...parts) => parts.filter(Boolean).join(' ');
const ended = (text) => text.replace(/\.?$/, '.');
const still = (items) => { const n = items.filter((i) => i.type === 'session').length; return n > 1 ? 'The sessions themselves are not affected.' : n ? 'The session itself is not affected.' : ''; };

/** Takes things off and says so, with the numbers that changed. `more` is one sentence of its own, such as what was kept. */
export function removed(found, ctx, as, more) {
  const items = itemsOf(found.ids, ctx); const ops = [{ op: 'remove', ids: found.ids }]; const now = sayClosedUp(ctx.board, found.ids);
  if (items.length > 1) {
    const plates = items.map((i) => i.n).filter(Boolean); const sessions = items.every((i) => i.type === 'session');
    const what = as || (found.kind ? counted(items.length, found.kind) : items.every((i) => i.type === items[0].type) && !items[0].n ? nameOf(found.ids, ctx.board) : counted(items.length, items.every((i) => i.type === 'note') ? 'note' : sessions ? 'session card' : 'item'));
    return change(ops, join(`Removed ${what}${plates.length === items.length && plates.length <= 5 ? `: ${listed([...plates].sort((a, b) => a - b))}` : ''}.`, more, still(items), now, 'Undo brings them back.'));
  }
  const [item] = items;
  if (item.type === 'session') return change(ops, join(`Removed card ${item.n}.`, more, still(items), now));
  if (item.type === 'frame') return change(ops, join(`Removed frame ${item.n}.`, more, 'What was inside stays.', now));
  return change(ops, now || more ? join(`Removed ${nameOf(found.ids, ctx.board)}.`, more, now) : `Removed ${nameOf(found.ids, ctx.board)}`);
}
/** One of each name stays, and which one is said. */
function without(found, ctx) {
  const stay = found.twins ? doubles(ctx).filter((list) => list.some((i) => found.ids.includes(i.id))).map((list) => list[0].n) : [];
  return removed(found, ctx, null, stay.length && stay.length < 6 ? `Kept ${listed(stay)}, with the same ${stay.length > 1 ? 'names' : 'name'}.` : '');
}
/** The whole board. `cards` false leaves the session cards: "clear the drawings". */
function clearAll(ctx, cards = true) {
  const all = drawn(ctx); const ids = idsOf(all.filter((i) => cards || (i.type !== 'session' && i.type !== 'agent')));
  if (!ids.length) throw new Problem(all.length ? 'There are no drawings to clear' : 'The board is already empty', 'info');
  if (!cards) return change([{ op: 'remove', ids }], join(`Cleared ${counted(ids.length, 'drawing')}.`, all.length > ids.length && 'Session cards stay.', sayClosedUp(ctx.board, ids), undo(ids.length)));
  return change([{ op: 'remove', ids }], join('Cleared everything.', all.some((i) => i.type === 'session') && 'The sessions themselves are not affected.', undo(ids.length)));
}

/* ---- All but some ---- */
/** The things that stay, from "my usage and what needs me" or "1 and 5". Names that fit nothing are told apart. */
function staying(text, ctx) {
  const words = text.trim().replace(/(?:,? (?:alone|untouched|where (?:it|they) (?:is|are)|as (?:it|they) (?:is|are)|as is|be|in place))+$/i, '').replace(rx(`${ON}$`), '').replace(/^(?:just|only|for) /i, ''); const bare = (side) => side.replace(/^(?:the|my|an?) /i, '');
  const whole = attempt(() => things(words, ctx, true)); if (whole.found?.ids.length) return { ids: whole.found.ids, missing: [] };
  const sides = words.split(/,? and |, | & |,? or | plus /i).map((s) => s.trim()).filter(Boolean); if (sides.length < 2) return { ids: [], missing: [bare(words)], ask: whole.problem };
  const ids = new Set(); const missing = []; let ask;
  for (const side of sides) { const { found, problem } = attempt(() => things(side, ctx, true)); ask ||= problem; if (found?.ids.length) found.ids.forEach((id) => ids.add(id)); else missing.push(bare(side)); }
  return { ids: [...ids], missing, ask };
}
const FOR_EXAMPLE = (ctx) => `Say the numbers to keep, for example "clear everything except ${numbered(ctx)[0]?.n || 1}".`;
/** Everything, or `base`, without what stays. What is in a frame stays with it, and so do both ends of an arrow, which is gone without them. */
function clearBut(text, ctx, base = null) {
  if (!drawn(ctx).length) throw new Problem('The board is already empty', 'info');
  const { ids: kept, missing, ask } = staying(text, ctx); const none = missing.length ? `Nothing here is called ${listed(missing.map((m) => `"${m}"`), 'or')}.` : '';
  if (!kept.length) throw new Problem(ask ? `${ended(ask.message)} Nothing was cleared.` : `${none} So nothing was cleared. ${FOR_EXAMPLE(ctx)}`);
  return clearTo(kept, ctx, base, none);
}
function clearTo(kept, ctx, base, none) {
  const keep = new Set(withContents(ctx.board, kept)); for (const i of itemsOf(kept, ctx)) if (i.type === 'arrow') [i.from.id, i.to.id].filter(Boolean).forEach((id) => keep.add(id));
  const name = nameOf(kept, ctx.board); const more = keep.size - kept.length; const with_ = !more ? name : itemsOf(kept, ctx).every((i) => i.type === 'frame') ? `${name} and what is inside` : `${name} and ${counted(more, 'item')} with ${kept.length > 1 ? 'them' : 'it'}`;
  const gone = drawn(ctx).filter((i) => !keep.has(i.id) && (base ? base.ids.includes(i.id) : !(i.type === 'arrow' && keep.has(i.from.id) && keep.has(i.to.id)))); const ids = idsOf(gone);
  if (!ids.length) throw new Problem(base ? join('There is nothing else to remove.', none) : join(`There is nothing else on the board: ${with_} ${keep.size > 1 ? 'are' : 'is'} all there is.`, none), 'info');
  if (base) return removed({ ids, kind: base.kind }, ctx, null, join(`Kept ${name}.`, none));
  return change([{ op: 'remove', ids }], join(`Cleared ${counted(ids.length, 'item')} and kept ${with_}.`, none, still(gone), sayClosedUp(ctx.board, ids), undo(ids.length)), [...keep]);
}

/* ---- The grammar ---- */
const POINTING = /^(?:it|this|that|them|these|those)\b/i;
/** The whole board, all but some, only some. The first rule that fits wins. */
export function clearing(cmd, ctx) {
  const words = short(cmd); const all = `${DROP_ALL}${AWAY} ${ALL}${ON}${AWAY}${ON}`; let m;
  if (rx(`^(?:how (?:do|can|would|should) (?:i|you|we)|is there (?:a|any) way to|what do i (?:say|type) to) (?:${all}|${DROP} (?:an?|the|one|some)? ?${CARD})$`).test(words)) throw new Problem('Say "remove 3" for one thing, or "clear everything" for the whole board. Undo brings it back.', 'info');
  if (/^(?:(?:bring|put|get|give me) (?:everything|it(?: all)?|that|them(?: all)?|those|these|all of (?:it|them)|my (?:stuff|cards)|the cards) back|(?:restore|recover|undelete) (?:everything|it(?: all)?|that|them(?: all)?|all of (?:it|them)|the board)|undo (?:the|that) (?:clear(?:ing)?|delet(?:e|ion)|removal|remove))$/i.test(words)) return { kind: 'view', action: 'undo', args: { times: 1 }, say: '' };
  if (/^(?:(?:start|make|create|open|add|get|give me|i want|i need) )?(?:me )?(?:an? |another |the )?(?:new|second|another|different) (?:board|whiteboard|canvas)$/i.test(words)) throw new Problem('There is one board. To empty it, say "clear everything". Undo brings it back.', 'info');
  if (/^(?:reset(?: (?:it|this|that))?|restart(?: (?:it|this|that|the board))?)$/i.test(words)) throw new Problem('Say "clear everything" to empty the board, or "remove 3" to take one thing off.');
  // "Don't delete 1" is "keep 1", and what follows says what does go.
  m = words.match(rx(`^${DONT} (.+?)(?:,? (?:and |but |just |only |instead )*(?:${DROP}|just|only) (.+))?$`));
  if (m) {
    const sweeping = rx(`^(?:${ALL}|any ?thing|any of (?:it|this|them|these))${ON}$`).test(m[1]); if (m[2] && rx(`^${REST}$`).test(m[2])) return clearBut(m[1], ctx);
    if (!m[2]) { if (sweeping || staying(m[1], ctx).ids.length) throw new Problem('Nothing was removed'); return null; }
    const found = things(m[2], ctx); return !found ? null : sweeping ? without(found, ctx) : clearBut(m[1], ctx, found);
  }
  const drop = `(?:${DROP_ALL}|clean)${AWAY}`;
  if (rx(`^${drop} (?:${ALL}|${REST})${ON}${AWAY}(?:,? (?:and |but )*(?:${SAVE}|${KEEP})(?: (?:for|only|just))*| (?:that )?i (?:don't|do not|no longer) (?:need|want|use|like))$`).test(words)) throw new Problem(`Say what stays. ${FOR_EXAMPLE(ctx)}`);
  m = words.match(rx(`^${DROP}${AWAY} ((?:every ?thing|all) .+)$`)); const told = m && !rx(`^${ALL}${ON}${AWAY}${ON}$`).test(m[1]) && !rx(`^${ALL}${ON}${AWAY}${ON}(?:,? (?:and |but )*(?:${SAVE}|but|${KEEP}))`).test(m[1]) && traits(m[1], ctx); if (told) return without(told, ctx); // "everything that is not working"
  m = words.match(rx(`^${drop} (?:${ALL}|${REST})${ON}${AWAY}${ON}${EXCEPT} (.+)$`)); if (m) return clearBut(m[1], ctx);
  if (rx(`^${drop} ${REST}${AWAY}$`).test(words)) {
    if (!drawn(ctx).length) throw new Problem('The board is already empty', 'info'); const stay = pointedAt(ctx);
    if (!stay.length) throw new Problem('Say what stays, for example "keep only 1" or "clear everything except the usage".'); return clearTo(stay, ctx, null, '');
  }
  m = words.match(rx(`^(?:(?:just|only) )*${KEEP}(?: only| just)? (.+?),? (?:and |then |but )*${drop} ${REST}${AWAY}$`)) || words.match(rx(`^(?:(?:just|only) )+${KEEP} (.+)$`)) || words.match(rx(`^${KEEP} (?:only|just) (.+)$`)); if (m) return clearBut(m[1], ctx);
  m = words.match(rx(`^${KEEP} (.+?)(?: (?:alone|untouched|there|as (?:it|they) (?:is|are)|as is|the way (?:it|they) (?:is|are)))?$`));
  if (m && (rx(`^${ALL}$`).test(m[1]) || (POINTING.test(m[1]) && !/ /.test(m[1]) && !pointedAt(ctx).length))) throw new Problem('Everything stays as it is', 'info');
  const stays = m && staying(m[1], ctx); if (stays?.ids.length && !stays.missing.length) throw new Problem(`Nothing was removed. To clear everything else, say "keep only ${stays.ids.length < 6 && POINTING.test(m[1]) ? nameOf(stays.ids, ctx.board) : m[1]}".`);
  // "All of them" after picking some means those.
  if (rx(`^${DROP} (?:all of (?:these|those|them|this)|(?:them|these|those) all)$`).test(words) && ctx.selection?.length) return removed({ ids: pointedAt(ctx) }, ctx);
  if (rx(`^(?:clear|wipe|empty)(?: (?:it|this))?${AWAY}$`).test(words) && !(/ (?:it|this)\b/.test(words) && pointedAt(ctx).length)) return clearAll(ctx);
  if (rx(`^(?:${all}(?:,? (?:including|even) (?!.*\\b(?:scenes?|views?)\\b).+)?|clean ${ALL} (?:off|out)|${START}|(?:an? |give me an? |i want an? |i need an? )?(?:(?:blank|fresh|clean|empty) (?:${BOARD}|slate)|fresh start)|make (?:it|this|everything|(?:the |this |my )(?:whole |entire )?${BOARD}) (?:blank|empty|clean(?: again)?))$`).test(words)) return clearAll(ctx);
  if (rx(`^${DROP}(?: all)?(?: of)?(?: the| my| these)? drawings${ON}$`).test(words)) return clearAll(ctx, false);
  return /^clear /.test(words) && !rx(`^(?:.+ )?${DROP}\\b`).test(cmd) ? removing(cmd, ctx) : null; // "Throw 3 away" is not a move
}

/** One or more by name or number, when nothing above fits. "The usage ones" are all of them; "the usage one" has to be one. */
export function removing(cmd, ctx) {
  if (rx(`^${DROP}$`).test(cmd)) throw new Problem('Say what to remove, for example "remove 3" or "clear everything".');
  const m = short(cmd).match(rx(`^(${DROP}|close|dismiss)${AWAY} (?!an? .+ (?:of|for|with|on)\\b)(.+?)${AWAY}$`)); if (!m || (/^drop$/i.test(m[1]) && / (?:on|onto|in|into) /i.test(m[2]))) return null;
  const whole = attempt(() => things(m[2], ctx)); // "The ones that do not work" has a "not" of its own.
  const but = !whole.found && m[2].match(rx(`^(.+?)${EXCEPT} (.+)$`));
  if (but) {
    const every = rx(`^(?:(?:all|the|my|of) )*(ones|items|things|drawings)$`).exec(but[1])?.[1]; const { found: base } = every ? { found: { ids: idsOf(drawn(ctx).filter((i) => every !== 'drawings' || !['session', 'agent'].includes(i.type))) } } : attempt(() => things(but[1], ctx));
    const left = base && attempt(() => clearBut(but[2], ctx, base)); if (left?.found) return left.found; if (left && !whole.problem) throw left.problem;
  }
  if (whole.problem) throw whole.problem; const { found } = whole; if (!found?.ids.length) return null;
  const only = found.ids.length === 1 && ctx.board.items[found.ids[0]];
  // To clear a list can mean to empty it.
  if (only && /^(?:clear|wipe|erase)$/i.test(m[1]) && /^(?:clear|wipe|erase)/i.test(cmd) && (only.type === 'frame' ? withContents(ctx.board, found.ids).length > 1 : only.saved && /\b(?:table|list|sheet|spreadsheet|form|timer|counter|score|game)$/i.test(m[2]))) throw new Problem(only.type === 'frame' ? `Say "remove ${only.n}" for the frame, or "remove everything in ${only.n}" for what is inside.` : `To take ${only.n} off the board, say "remove ${only.n}".`);
  return without(found, ctx);
}
