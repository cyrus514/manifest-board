// Taking things off the board: one, some, all, or all but a few. Pure, no DOM.
import { sayClosedUp } from '../shared/ops.js';
import { change } from './add.js';
import { counted, fold, idsOfNumbers, keywords, listed, nameOf, numbersIn, Problem, refs, seen, stateOf, wordsOfItem } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
const SURE = { sounds: false }; // Where a wrong guess would lose something, sound-alikes are not read as numbers.
const DROP = '(?:remove|delete|erase|clear|get rid of|take away|throw away|throw out|trash|bin|wipe|rub out|discard|scrap|hide|empty|reset|clean (?:off|out))';
const AWAY = '(?: (?:off|out|away|up|down|completely|entirely|clean))?';
const BOARD = '(?:board|whiteboard|canvas|screen|page)';
const ON = `(?: (?:that(?:'s| is| are) |thats |which (?:is|are) )?(?:on|from|off|in)(?: of)? (?:(?:the|this|my) ${BOARD}|here|there|it))?`;
const STUFF = '(?:stuff|things?|items?|junk|crap|mess|shit)';
const ALL = `(?:(?:the |this |my )?(?:whole |entire )?${BOARD}|every ?(?:thing|single thing)|all(?: of)?(?: (?:it|this|that|them|these|those))?|(?:it|them|this|that|these|those) all|the lot|(?:the |this )?(?:whole|entire) (?:thing|lot|mess)|all(?: of)?(?: (?:the|this|that|these|those|my|your))? ${STUFF}|(?:the|this|that|my|these|those) (?:stuff|junk|crap|mess|shit))`;
const EXCEPT = "(?:,? (?:except(?:ing|ed)?(?: for)?|expect(?: for)?|excluding|but(?: not| for)?|besides?|apart from|aside from|other than|minus|without|save for|and not|not|leaving|(?:that|which)(?:'s| is| are)? ?(?:not|isn'?t|aren'?t)(?: (?:about|for|from))?)(?: (?:just|only|touching|deleting|removing|clearing|keep|delete|remove|clear))*)";
const REST = `(?:the rest|the others?|everything else|anything else|all (?:of )?the (?:rest|others)|all others?|all else|(?:all )?(?:of )?(?:the )?other (?:ones|cards|charts|drawings|${STUFF}))(?: of (?:it|them|the board))?`;
const KEEP = '(?:keep|leave)';

const drawn = (ctx) => seen(ctx.board);
/** What somebody could call a thing: its title, what it says, and the apps it reads. "What needs me" and "What needs you" are one. */
const fold2 = (text) => fold(text).replace(/\b(?:me|i)\b/g, 'you').replace(/\bmy\b/g, 'your');
const calledIn = (item, ctx) => fold2(`${wordsOfItem(item, ctx.sessions)} ${(item.feeds || []).map((f) => `${f.app || ''} ${{ 'ai-usage': 'usage', twitch: 'twitch' }[f.from] || ''}`).join(' ')}`).split(' ').filter(Boolean);
const EMPTY_WORD = /^(?:ones?|cards?|things?|charts?|graphs?|tables?|drawings?|items?|stuff|numbers?|panels?|widgets?|boxe?s?|lists?|visuals?|thing's|just|only|also|please|alone|there|here|one's|your|you)$/;
/** One letter wrong or missing in a longer word still means that word. */
function near(a, b) {
  if (a === b || (a.length > 2 && b.startsWith(a)) || (b.length > 3 && a.startsWith(b) && a.length - b.length < 3)) return true;
  if (a.length < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0; while (i < a.length && a[i] === b[i]) i += 1;
  const [x, y] = [a.slice(i), b.slice(i)]; return x.slice(1) === y.slice(1) || x === y.slice(1) || x.slice(1) === y || (x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2));
}
/** Everything a name fits: "usage", "the twitch one", "my T3 cards". */
function called(name, ctx) {
  const all = keywords(fold2(name)); const words = all.filter((w) => !EMPTY_WORD.test(w)); const need = words.length ? words : all.filter((w) => !/^(?:ones?|cards?|things?|stuff|items?|just|only|also|please)$/.test(w)); if (!need.length) return [];
  return drawn(ctx).filter((i) => { const have = calledIn(i, ctx); return need.every((w) => have.some((h) => near(w, h))); });
}
const broken = (item, ctx) => (item.feeds || []).some((f) => ctx.feeds?.[f.key]?.state === 'failed');
const undo = (n) => `Undo brings ${n > 1 ? 'them' : 'it'} back.`;
const join = (...parts) => parts.filter(Boolean).join(' ');

/** Takes things off and says so, with the numbers that changed. */
export function removed(found, ctx, as) {
  const items = found.ids.map((id) => ctx.board.items[id]); const ops = [{ op: 'remove', ids: found.ids }]; const now = sayClosedUp(ctx.board, found.ids);
  if (items.length > 1) {
    const plates = items.map((i) => i.n).filter(Boolean); const sessions = items.every((i) => i.type === 'session');
    const what = as || (found.kind ? counted(items.length, found.kind) : items.every((i) => i.type === items[0].type) && !items[0].n ? nameOf(found.ids, ctx.board) : counted(items.length, items.every((i) => i.type === 'note') ? 'note' : sessions ? 'session card' : 'item'));
    return change(ops, join(`Removed ${what}${plates.length === items.length && plates.length <= 5 ? `: ${listed(plates)}` : ''}.`, now, 'Undo brings them back.'));
  }
  const [item] = items;
  if (item.type === 'session') return change(ops, join(`Removed card ${item.n}. The session itself is not affected.`, now));
  if (item.type === 'frame') return change(ops, join(`Removed frame ${item.n}. What was inside stays.`, now));
  return change(ops, now ? `Removed ${nameOf(found.ids, ctx.board)}. ${now}` : `Removed ${nameOf(found.ids, ctx.board)}`);
}
/** The whole board. `cards` false leaves the session cards: "clear the drawings". */
function clearAll(ctx, cards = true) {
  const all = drawn(ctx); const ids = all.filter((i) => cards || (i.type !== 'session' && i.type !== 'agent')).map((i) => i.id);
  if (!ids.length) throw new Problem(all.length ? 'There are no drawings to clear' : 'The board is already empty', 'info');
  if (!cards) return change([{ op: 'remove', ids }], join(`Cleared ${counted(ids.length, 'drawing')}.`, all.length > ids.length && 'Session cards stay.', sayClosedUp(ctx.board, ids), undo(ids.length)));
  return change([{ op: 'remove', ids }], join('Cleared everything.', all.some((i) => i.type === 'session') && 'The sessions themselves are not affected.', undo(ids.length)));
}

/** The things that stay, from "my usage and what needs me" or "1 and 5". Names that fit nothing are told apart. */
function staying(text, ctx) {
  const words = text.trim().replace(rx(`${ON}$`), '').replace(/^(?:just|only|for) /i, ''); const numbers = numbersIn(words, SURE);
  if (numbers) return { ids: idsOfNumbers(numbers, ctx), missing: [] };
  const ids = new Set(); const missing = []; const all = drawn(ctx); const plates = all.filter((i) => i.n).sort((a, b) => a.n - b.n);
  for (const side of words.split(/,? and |, | & |,? or | plus /i).map((s) => s.trim()).filter(Boolean)) {
    const count = numbersIn(side, SURE); let found = [];
    if (count) found = idsOfNumbers(count, ctx);
    else if (/^(?:the |my )?first(?: \w+)?$/i.test(side)) found = plates.slice(0, 1).map((i) => i.id);
    else if (/^(?:the |my )?(?:last|latest|newest)(?: \w+)?$/i.test(side)) found = [...plates].sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0)).slice(-1).map((i) => i.id);
    else {
      found = called(side, ctx).map((i) => i.id);
      if (/\bneeds? (?:me|my|you)\b|\bwaiting\b/i.test(side)) found.push(...all.filter((i) => i.type === 'session' && stateOf(i, ctx.sessions) === 'waiting').map((i) => i.id));
      if (!found.length) try { found = refs(side, ctx, { ...SURE, everything: false })?.ids || []; } catch { found = []; }
    }
    if (found.length) found.forEach((id) => ids.add(id)); else missing.push(side.replace(/^(?:the|my) /i, ''));
  }
  return { ids: [...ids], missing };
}
function clearBut(text, ctx) {
  if (!drawn(ctx).length) throw new Problem('The board is already empty', 'info');
  const { ids, missing } = staying(text, ctx); const none = missing.length ? `Nothing here is called ${listed(missing.map((m) => `"${m}"`), 'or')}.` : '';
  if (!ids.length) throw new Problem(`${none} So nothing was cleared. Say the numbers to keep, for example "clear everything except ${drawn(ctx).find((i) => i.n)?.n || 1}".`);
  const keep = new Set(ids); const gone = drawn(ctx).filter((i) => !keep.has(i.id) && !(i.type === 'arrow' && keep.has(i.from.id) && keep.has(i.to.id))).map((i) => i.id);
  const kept = nameOf(ids, ctx.board);
  if (!gone.length) throw new Problem(join(`There is nothing else on the board: ${kept} ${ids.length > 1 ? 'are' : 'is'} all there is.`, none), 'info');
  return change([{ op: 'remove', ids: gone }], join(`Cleared ${counted(gone.length, 'item')} and kept ${kept}.`, none, sayClosedUp(ctx.board, gone), undo(gone.length)), ids);
}

/** Every way to say it. The first rule that fits wins. */
export function clearing(cmd, ctx) {
  const words = cmd.replace(/\bthats\b/gi, "that's"); const start = '(?:,? (?:and |then )*(?:start (?:over|again|fresh|new)|begin again))?';
  let m = words.match(rx(`^${DROP}${AWAY} ${ALL}${ON}${AWAY}${ON}(?:${EXCEPT}|,? (?:and |but )?(?:just |only )?${KEEP}(?: only| just)?) (.+)$`)); if (m) return clearBut(m[1], ctx);
  m = words.match(rx(`^${DROP}${AWAY} ${REST}${AWAY}(?:(?:,? (?:and|but))? (?:just |only )?${KEEP}(?: only| just)? (.+))?$`));
  if (m?.[1]) return clearBut(m[1], ctx);
  if (m) {
    const stay = (ctx.selection?.length ? ctx.selection : ctx.recent || []).filter((id) => ctx.board.items[id]);
    if (!stay.length) throw new Problem('Say what stays, for example "keep only 1" or "clear everything except the usage".');
    const keep = drawn(ctx).filter((i) => stay.includes(i.id)); const gone = drawn(ctx).filter((i) => !stay.includes(i.id)).map((i) => i.id);
    if (!gone.length) throw new Problem('There is nothing else on the board', 'info');
    return change([{ op: 'remove', ids: gone }], join(`Cleared ${counted(gone.length, 'item')} and kept ${nameOf(keep.map((i) => i.id), ctx.board)}.`, sayClosedUp(ctx.board, gone), undo(gone.length)));
  }
  m = words.match(rx(`^(?:(?:just|only) )*${KEEP}(?: only| just)? (.+?),? (?:and |then |but )*${DROP}${AWAY} ${REST}${AWAY}$`)) || words.match(rx(`^(?:(?:just|only) )+${KEEP} (.+)$`)) || words.match(rx(`^${KEEP} (?:only|just) (.+)$`));
  if (m) return clearBut(m[1], ctx);
  m = words.match(rx(`^${KEEP} (.+)$`)); if (m && staying(m[1], ctx).ids.length) throw new Problem(`To clear everything else, say "keep only ${m[1]}".`, 'info');
  if (rx(`^(?:clear|wipe|empty)(?: (?:it|this))?$`).test(words) && !(/ /.test(words) && (ctx.selection?.length || ctx.recent?.length))) return clearAll(ctx);
  // "All of them" after picking some means those.
  if (rx(`^${DROP} (?:all of (?:these|those|them|this)|(?:them|these|those) all)$`).test(words) && ctx.selection?.length) return removed({ ids: ctx.selection.filter((id) => ctx.board.items[id]) }, ctx);
  if (rx(`^${DROP}${AWAY} ${ALL}${AWAY}${ON}${AWAY}${start}$`).test(words)) return clearAll(ctx);
  if (/^(?:start (?:over|again|fresh|from scratch|new)|(?:a |give me a |i want a )?(?:blank|fresh|clean|empty) (?:board|slate|canvas)|everything (?:needs to|has to|must|should|can) go|make (?:the |this |my )?(?:board|canvas|it|this|everything) (?:blank|empty|clean again)|take everything (?:off|away|down)(?: (?:of )?the board)?)$/i.test(words)) return clearAll(ctx);
  if (rx(`^${DROP}(?: all)?(?: of)?(?: the| my| these)? drawings${ON}$`).test(words)) return clearAll(ctx, false);
  if (rx(`^${DROP}(?: all)?(?: of)?(?: the| any| my)? (?:(?:duplicates?|doubles|repeats|copies|extras)(?: (?:ones|cards|things))?|(?:duplicated|repeated|double) (?:ones|cards|things))${ON}$`).test(words)) {
    const groups = new Map(); for (const i of drawn(ctx).filter((x) => x.n && (x.title || x.text))) { const key = `${i.type} ${fold(i.title || i.text)}`; groups.set(key, [...(groups.get(key) || []), i]); }
    const ids = [...groups.values()].flatMap((list) => [...list].sort((a, b) => Number(broken(a, ctx)) - Number(broken(b, ctx)) || (b.createdAt || 0) - (a.createdAt || 0)).slice(1)).map((i) => i.id);
    if (!ids.length) throw new Problem('No two things on the board have the same name', 'info'); return removed({ ids }, ctx);
  }
  if (rx(`^${DROP}(?: all)?(?: of)?(?: the| any| my)? (?:(?:broken|failed|failing|dead|red|errored) (?:ones?|cards?|things?|charts?|drawings?)|(?:ones?|cards?|things?|charts?|drawings?) that (?:(?:are|is) (?:broken|failing|red|empty)|(?:have |has )?failed|(?:don'?t|doesn'?t|do not|does not|didn'?t|did not) (?:work|load)|(?:aren'?t|isn'?t|are not|is not) working|(?:have|has|had) (?:an )?errors?))${ON}$`).test(words)) {
    const ids = drawn(ctx).filter((i) => broken(i, ctx)).map((i) => i.id); if (!ids.length) throw new Problem('Nothing on the board has failed to load', 'info'); return removed({ ids }, ctx);
  }
  return null;
}
/** One or more by name or number, when nothing above fits. "The usage ones" are all of them; "the usage one" has to be one. */
export function removing(cmd, ctx) {
  if (rx(`^${DROP}$`).test(cmd)) throw new Problem('Say what to remove, for example "remove 3" or "clear everything".');
  const m = cmd.match(rx(`^${DROP}${AWAY} (.+?)${ON}$`)) || cmd.match(/^take (.+?) (?:off|away|down)(?: (?:of )?(?:the|this|my) (?:board|whiteboard))?$/i); if (!m) return null;
  const many = m[1].match(/^(?:all )?(?:of )?(?:the |my |those |these )?(.+) (?:ones|cards|things|charts|graphs|tables|drawings|panels|widgets|stuff)$/i);
  const all = many && called(many[1], ctx); if (all?.length > 1) return removed({ ids: all.map((i) => i.id) }, ctx);
  const found = refs(m[1], ctx, SURE); if (found) return found.everything ? clearAll(ctx) : removed(found, ctx);
  const named = called(m[1], ctx); if (!named.length) return null;
  if (named.length > 1) { const plates = named.map((i) => i.n).filter(Boolean); throw new Problem(`${named.length} things fit that: ${listed(plates)}. Say "remove ${listed(plates)}", or the one you mean.`); }
  return removed({ ids: named.map((i) => i.id) }, ctx);
}
