// Rules that change what is already on the board: connect, move, resize, colour, rename, copy, remove, arrange. Pure, no DOM.
import { boundsOf, boxOf, DEFAULT_SIZE, newId } from '../shared/ops.js';
import { adder, change, SIDE, sideOf } from './add.js';
import { clearing, removed, removing } from './clear.js';
import { arrange, lookingAt, moveBy, putAt, putNear, sizeTo, spaceNear, spread, swapPlaces, tidy, toEdge, withContents } from './layout.js';
import { apartBy, fitted, place, resize as sizeBy, sideIn, sizable } from '../shared/place.js';
import { COLOR, colorOf, counted, leadingRefs, elsewhere, listed, named, nameOf, NUMBER, Problem, refs, refsOf, said, seen, wordToNumber } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
const SURE = { sounds: false }; // Where a wrong guess would lose something, sound-alikes are not read as numbers.
const NAMES = { names: true, loose: true }; // "twitch" will do for a card called that, and "it" when only one thing is there.
const who = (text, ctx, more) => refs(text, ctx, { ...NAMES, ...more });
const typeOf = (ctx) => (id) => ctx.board.items[id].type;
const itemsOf = (ids, ctx) => ids.map((id) => ctx.board.items[id]);
const twoOf = (one, other, ctx) => refsOf([one, other], ctx, NAMES);
const solidOnly = (ids, ctx) => ids.filter((id) => !['arrow', 'ink'].includes(typeOf(ctx)(id)));
const byNumbers = (ids, ctx) => [...ids].sort((a, b) => (ctx.board.items[a].n || 1e6) - (ctx.board.items[b].n || 1e6));
/** What was done, and what had to give way for it. `both` is what "them" means in the next part of the same sentence. */
function settled({ ops, ids }, say, about, ctx, more = {}) {
  if (!ops.length) throw new Problem(about.length > 1 ? 'They are already like that' : 'It is already there', 'info', about);
  const gave = byNumbers(ids.filter((id) => !about.includes(id)), ctx); const room = gave.length && `${gave.length > 4 ? `${gave.length} others` : nameOf(gave, ctx.board)} made room.`;
  return change(ops, room ? `${say}. ${room}` : say, about, more);
}

/* ---- Connect ---- */
const LABEL = '(?:labell?ed(?: as)?|label(?:l?ing)? it|(?:call|name) it|with (?:the |a )?label|called|saying|that says)';
/** "labelled depends on", "with a dashed line", "in red", off the end of a connect command. */
function lineOptions(text) {
  const out = { patch: {} }; let rest = text;
  for (;;) {
    let m = rest.match(rx(`^(.*?)[\\s,]+(?:and )?(?:(?:with|using|as) (?:a |an )?)?(?:(${COLOR}) )?(dashed|dotted|solid)(?: (${COLOR}))?(?: (?:line|arrow|connection))?$`));
    if (m) { out.patch.style = m[3].toLowerCase() === 'solid' ? 'solid' : 'dashed'; const c = colorOf(m[2] || m[4]); if (c) out.patch.color = c.token; rest = m[1]; continue; }
    m = rest.match(rx(`^(.*?)[\\s,]+(?:and )?(?:in (${COLOR})|(?:with|using) (?:a |an )?(${COLOR}) (?:line|arrow))$`));
    if (m) { out.patch.color = colorOf(m[1 + (m[2] ? 1 : 2)]).token; rest = m[1]; continue; }
    m = rest.match(rx(`^(.*?)[\\s,]+(?:and )?${LABEL}\\s*:? (.+)$`));
    if (m) { out.patch.label = said(m[2]); rest = m[1]; continue; }
    return { ...out, rest };
  }
}
const ONE = { ...NAMES, ranges: false };
function connect(cmd, ctx) {
  const verb = cmd.match(/^(?:connect|link|join|wire|hook up|hook|tie|attach)(?: up)? (.+)$/i) || cmd.match(/^point (?:an? (?:arrow|line) from )?(?=.+ (?:at|to|towards?) )(.+)$/i);
  const noun = !verb && cmd.match(rx(`^(?:(?:add|draw|make|put|create) )?(?:an? |the |another )?((?:(?:${COLOR}|dashed|dotted|solid) )*)(?:arrow|line|connection|link|connector)s? (?:that goes |that points |going |pointing |running )?(from|between) (.+)$`));
  if (!verb && !noun) return null;
  const { patch, rest } = lineOptions((verb ? verb[1] : noun[3]).replace(/,? (?:with|by|using|via) (?:an? )?(?:arrow|line|connection)s?$/i, ''));
  if (noun?.[1]) { const pre = lineOptions(`x with a ${noun[1].trim()} line`); Object.assign(patch, pre.patch); const c = noun[1].match(rx(COLOR)); if (c) patch.color = colorOf(c[0]).token; }
  const body = (/^point/i.test(cmd) ? rest.replace(/ (?:at|towards?) /i, ' to ') : rest).trim().replace(/^to (?=(?:this|it)$)/i, '');
  const pairs = pairsIn(body, ctx);
  if (!pairs) return null;
  const real = pairs.filter(([a, b]) => a !== b);
  if (!real.length) return null;
  if (real.length > 100) throw new Problem('That would add more than 100 arrows. Connect fewer things at once.');
  const add = adder(ctx); const ops = []; const already = [];
  for (const [from, to] of real) {
    const old = seen(ctx.board).find((i) => i.type === 'arrow' && i.from.id === from && i.to.id === to);
    if (!old) ops.push(add({ type: 'arrow', from: { id: from }, to: { id: to }, ...patch }));
    else if (Object.keys(patch).length) ops.push({ op: 'update', id: old.id, patch });
    else already.push(old);
  }
  const name = (id) => nameOf([id], ctx.board);
  const chain = real.length > 1 && real.every(([a], i) => i === 0 || a === real[i - 1][1]);
  const froms = [...new Set(real.map((p) => p[0]))]; const tos = [...new Set(real.map((p) => p[1]))];
  const what = chain ? [real[0][0], ...real.map((p) => p[1])].map(name).join(' to ')
    : froms.length === 1 || tos.length === 1 ? `${nameOf(froms, ctx.board)} to ${nameOf(tos, ctx.board)}` : listed(real.slice(0, 4).map(([a, b]) => `${name(a)} to ${name(b)}`));
  if (!ops.length) throw new Problem(`Already connected: ${what}`, 'info', [...new Set(real.flat())]);
  return change(ops, `Connected ${what}${patch.label ? `, labelled "${patch.label}"` : ''}`, [...new Set(real.flat())]);
}
function pairsIn(text, ctx) {
  // Everything is everything but the frames, which only hold things.
  const ends = (found) => (found.everything ? byNumbers(solidOnly(found.ids, ctx).filter((id) => typeOf(ctx)(id) !== 'frame'), ctx) : solidOnly(found.ids, ctx));
  const all = (parts) => refsOf(parts, ctx, ONE)?.map(ends); const get = (part) => all([part])?.[0];
  // "3 to 5 and 7 to 9" is two pairs. Read any other way it would be a range.
  const both = text.split(/,? and |, /i);
  if (both.length > 1 && both.every((p) => rx(`^#?${NUMBER} (?:to|with) #?${NUMBER}$`).test(p.trim()))) return both.map((p) => p.split(/ (?:to|with) /i).map((x) => get(x)[0]));
  let m = text.match(/^(?:to|with) (.+)$/i);
  if (m) {
    const to = get(m[1]);
    if (to) return who('this', ctx).ids.flatMap((a) => to.map((b) => [a, b]));
  }
  // Each " to " may be the word or the number two, so every way to cut the sentence is tried.
  const cuts = [...text.matchAll(/ (?:to|with|into|and to|on to|onto) /gi)];
  for (const cut of cuts) {
    const left = text.slice(0, cut.index); const right = text.slice(cut.index + cut[0].length);
    if (/ to /i.test(right) && !/^(?:to|too) /i.test(right)) {
      const chain = all(text.split(/ to /i));
      if (chain?.every((c) => c.length === 1)) return chain.slice(1).map((c, i) => [chain[i][0], c[0]]);
    }
    const two = all([left, right]); if (two) return two[0].flatMap((x) => two[1].map((y) => [x, y]));
  }
  const found = who(text.replace(/ (?:all )?together$/i, ''), ctx, { ranges: false, loose: 'all' }); if (!found) return null; const list = ends(found);
  if (list.length < 2) return null;
  return list.slice(1).map((id, i) => [list[i], id]);
}

function disconnect(cmd, ctx) {
  let m = cmd.match(/^(?:disconnect|unlink|unconnect|detach) (.+?)(?:,? (?:and|from|to|with) (.+))?$/i);
  if (!m) m = cmd.match(/^(?:remove|delete|erase|cut|clear|break|take away|get rid of|take out) (?:the |all |all the |any )?(?:arrows?|lines?|connections?|links?) (?:between|from|joining) (.+?),? (?:and|to) (.+)$/i);
  if (!m) m = cmd.match(/^(?:remove|delete|erase|cut|clear|break|take away) (?:the |all |all the |any )?(?:arrows?|lines?|connections?|links?) (?:on|to|of|from|at) (.+)$/i);
  if (!m) return null;
  const arrows = seen(ctx.board).filter((i) => i.type === 'arrow');
  const found = refsOf([m[1], m[2]].filter(Boolean), ctx, { ...NAMES, ...SURE }); if (!found) return null; const [a, b] = found;
  const all = [...new Set([...a.ids, ...(b ? b.ids : [])])];
  const ends = (i) => [i.from.id, i.to.id];
  const gone = arrows.filter((i) => (b ? ends(i).every((e) => all.includes(e)) && ends(i).some((e) => a.ids.includes(e)) && ends(i).some((e) => b.ids.includes(e)) : ends(i).some((e) => all.includes(e))));
  if (a.everything && !b) { if (!gone.length) throw new Problem('There are no arrows on the board', 'info'); return change([{ op: 'remove', ids: gone.map((i) => i.id) }], `Removed ${gone.length === 1 ? 'the arrow' : counted(gone.length, 'arrow')}`); }
  if (!gone.length) throw new Problem(b ? `${nameOf(all, ctx.board)} are not connected` : `Nothing is connected to ${nameOf(all, ctx.board)}`);
  return change([{ op: 'remove', ids: gone.map((i) => i.id) }], b ? `Disconnected ${nameOf(all, ctx.board)}` : `Removed ${counted(gone.length, 'arrow')} on ${nameOf(all, ctx.board)}`, all);
}

/* ---- Move ---- */
const MOVE = '(?:move|put|place|bring|shift|slide|drag|position|set|pull|push|shove|stick|get|have|send|throw|drop|stand|sit|scoot|nudge|bump)';
const HOW_FAR = `(?:(?:just |over )?(?:a (?:little |tiny |wee )?bit(?: more)?|a (?:little|touch|tad|lot|smidge|notch|hair)(?: more)?|slightly|some(?: more)?|more|further|farther|far|way|much|a long way|(?:by )?(?:\\d{1,4}|${NUMBER}) ?(?:px|pixels?)|(?:by )?\\d{1,4}))`;
const FAR_FIRST = HOW_FAR.replace('|(?:by )?\\d{1,4}))', '|(?<!(?:and|or|but|except|,) )\\d{3,4}))'); // "Move 1 200 to the left", but "move 1, 2 and 3 up"
function distance(text, verb) {
  const px = text?.match(rx(`^(?:just |over )?(?:by )?(${NUMBER})(?: ?(?:px|pixels?))?$`)); if (px) return wordToNumber(px[1]);
  return /bit|little|slight|touch|tad|smidge|notch|hair/i.test(text || '') || (!text && /^(?:nudge|bump)/i.test(verb)) ? 40 : /lot|far|way|much/i.test(text || '') ? 480 : 160;
}
const CORNER = '(?:(top|bottom|upper|lower)(?:[ -](?:most )?(left|right))?|(?:far )?(left|right)(?:[ -](top|bottom))?)';
/** "To the top", "in the bottom left corner", "to the far right", "out of the way": past everything else. A plain "to the left" is a nudge. */
function edge(cmd, ctx) {
  const m = cmd.match(rx(`^${MOVE} (.+?)(?: over| up| down| all the way)*(?: to| at| in| on| into| near)(?: the)?(?: very| far)? ${CORNER}(?: hand)?(?: (?:edge|side|corner|end))?(?: of (?:the |my |this )?(?:board|screen|page|canvas|view|everything|it all))?$`)) || cmd.match(rx(`^${MOVE} (.+?) (top|bottom|upper|lower)[ -](left|right)(?: corner)?$`)) || cmd.match(rx(`^${MOVE} (.+?) (?:all the way (?:to the )?|(?:to the )?far )(?:(up|down)|(left|right))$`)) || cmd.match(rx(`^${MOVE} (.+?) (?:(?:off )?to (?:the|one) side|out of the way|aside|away from (?:everything(?: else)?|the (?:others|rest)|all the others))$`));
  if (!m) return null;
  const side = (m[3] || m[4] || '').toLowerCase(); const up = { top: 'top', upper: 'top', up: 'top', bottom: 'bottom', lower: 'bottom', down: 'bottom' }[(m[2] || m[5] || '').toLowerCase()];
  if (side && !up && !/ (?:far|all the way|edge|side|corner|end|very)\b|\b(?:at|in|on|into|near) (?:the )?(?:left|right)\b/i.test(cmd)) return null;
  const what = who(m[1], ctx); if (!what) return null;
  const ids = solidOnly(what.ids, ctx); const done = ids.length && toEdge(ctx.board, ids, side || (up ? '' : 'right'), up); if (!done) throw new Problem('There is nothing else on the board to move it past', 'info');
  return settled(done, `Moved ${nameOf(ids, ctx.board, what.kind)} ${up || side ? `to the ${[up, side].filter(Boolean).join(' ')}` : 'out of the way'}`, ids, ctx);
}
/** A frame somebody named, or null. Never a question: "in the frame" can be about something else. */
function frameIn(text, ctx) {
  try { const found = refs(text, ctx, NAMES); return found?.ids.length === 1 && typeOf(ctx)(found.ids[0]) === 'frame' ? found.ids[0] : null; } catch (error) { if (error instanceof Problem) return null; throw error; }
}
/** Where another one is, into a frame or out of it. */
function moveAmong(cmd, ctx) {
  let m = cmd.match(rx(`^${MOVE} (.+?) (?:to )?where (.+?)(?: (?:is|was|sits|are))?(?: now)?$`)); const found = m && twoOf(m[1], m[2], ctx);
  if (found) return swapped([...found[0].ids, ...found[1].ids], ctx);
  m = cmd.match(rx(`^${MOVE} (.+?) (?:further |farther |far )?away$`)); const gone = m && who(m[1], ctx); if (gone && !gone.everything && solidOnly(gone.ids, ctx).length) return put(solidOnly(gone.ids, ctx), { rel: 'away' }, nameOf(gone.ids, ctx.board, gone.kind), ctx);
  m = cmd.match(rx(`^(?:${MOVE}|take) (.+?) out(?: of)? (.+)$`)); let frame = m && frameIn(m[2], ctx); let what = frame && who(m[1], ctx);
  if (what) {
    const held = withContents(ctx.board, [frame]).filter((id) => id !== frame); const ids = solidOnly(what.ids, ctx).filter((id) => held.includes(id)); if (!ids.length) throw new Problem(`${nameOf(what.ids, ctx.board)} ${what.ids.length > 1 ? 'are' : 'is'} not in frame ${ctx.board.items[frame].n}`, 'info', what.ids);
    const out = place(ctx.board, ids, { rel: 'beside', to: frame }); return settled({ ops: out.ops, ids: out.moved }, `Moved ${nameOf(ids, ctx.board, what.kind)} out of frame ${ctx.board.items[frame].n}`, ids, ctx);
  }
  // "Add text to the frame" is about new words.
  m = !/^add (?:text|words|titles?|notes?|box(?:es)?|circles?|diamonds?|shapes?|arrows?|lines?|charts?|images?|pictures?) /i.test(cmd) && cmd.match(rx(`^(?:${MOVE}|add) (.+?) (?:in|into|inside|inside of|within|to) (.+)$`)); frame = m && frameIn(m[2], ctx); what = frame && who(m[1], ctx);
  if (!what || withContents(ctx.board, what.ids).includes(frame)) return null;
  const ids = solidOnly(what.ids, ctx); return ids.length ? put(ids, { rel: 'in', to: frame }, null, ctx, [...ids, frame]) : null;
}
function swapped(ids, ctx) {
  const list = [...new Set(solidOnly(ids, ctx))]; if (list.length !== 2) return null;
  return settled(swapPlaces(ctx.board, ...list), `Swapped ${nameOf(list, ctx.board)}`, list, ctx);
}
/** Beside something: `side` is left, right, top, bottom, or null for the first that is free. */
function besides(what, target, side, ctx) {
  const to = solidOnly(target.ids, ctx); const ids = solidOnly(what.ids, ctx).filter((id) => !to.includes(id)); if (!ids.length || !to.length) return null;
  return put(ids, { rel: 'beside', to, side }, nameOf(ids, ctx.board, what.kind), ctx, [...ids, ...to]);
}
function move(cmd, ctx) {
  let m = ctx.selection.length === 2 && cmd.match(rx(`^${MOVE} (.+?) (?:over )?(?:to |on )?the other side$`)); const across = m && twoOf(m[1], 'both', ctx); const ids = across ? across[0].ids : [];
  if (ids.length === 1 && ctx.selection.includes(ids[0])) return put(ids, { rel: 'opposite', to: ctx.selection.filter((id) => id !== ids[0]) }, null, ctx, ctx.selection);
  m = cmd.match(rx(`^${MOVE} (.+?) (?:over to|to|by) (.+)$`));
  // "Move my tasks to Notion" is about the app, so a bare "to" needs a number, or a word such as "the twitch one".
  const two = m && (/\d|\bcard|note|number|\bone\b|chart|drawing/i.test(m[2]) || /^#?\d/.test(m[1]) || rx(`^${NUMBER}$`).test(m[2])) && twoOf(m[1], m[2], ctx); if (two && !two[1].everything) { const done = besides(...two, null, ctx); if (done) return done; }
  m = cmd.match(rx(`^(${MOVE}) (.+?)(?: (${FAR_FIRST}))?(?: over)?(?: to the| to| towards? the)? (left|right|up|down|upwards?|downwards?|leftwards?|rightwards?|higher|lower)(?:(?: and)?(?: to the| to)? (left|right|up|down))?(?: (${HOW_FAR}))?$`));
  if (m) {
    const what = who(m[2], ctx); if (!what) return null;
    const far = distance(m[3] || m[6], m[1]); const ways = [m[4], m[5]].filter(Boolean).map((w) => w.toLowerCase().replace(/wards?$/, '').replace('higher', 'up').replace('lower', 'down'));
    const [dx, dy] = ways.map((w) => ({ left: [-far, 0], right: [far, 0], up: [0, -far], down: [0, far] })[w]).reduce((a, b) => [a[0] + b[0], a[1] + b[1]]);
    const ids = what.ids.filter((id) => typeOf(ctx)(id) !== 'arrow'); if (!ids.length) return null;
    return settled(moveBy(ctx.board, ids, dx, dy), `Moved ${nameOf(ids, ctx.board, what.kind)} ${ways.join(' and ')}`, ids, ctx);
  }
  m = cmd.match(rx(`^(?:${MOVE}|cent(?:er|re)) (.+?)(?: over| back)? (?:(?:to |right )?(?:here|where i(?:'?m| am) (?:looking|at|now))|(?:to |in front of )me|(?:to )?where i can see (?:it|them)|(?:to|in|into|at) the (middle|cent(?:er|re))(?: of (?:the |my )?(?:screen|view|board|page))?|into view|in view|on (?:the |my )?screen|on ?screen|front and cent(?:er|re))$`));
  if (m) {
    const what = who(m[1], ctx); if (!what) return null; const ids = solidOnly(what.ids, ctx); if (!ids.length) return null;
    const name = nameOf(ids, ctx.board, what.kind); if (m[2]) return settled(putAt(ctx.board, ids, lookingAt(ctx)), `Moved ${name} to the middle`, ids, ctx);
    const { box, ...done } = putNear(ctx.board, ids, lookingAt(ctx)); const v = ctx.viewport; const [x, y] = [box.x + box.w / 2, box.y + box.h / 2];
    return settled(done, !v || (x > v.x && x < v.x + v.w && y > v.y && y < v.y + v.h) ? `Moved ${name} here` : `Moved ${name} to the nearest free place. There was no room right here`, ids, ctx);
  }
  m = cmd.match(/^(?:swap|switch|exchange|trade|flip(?=.* (?:and|with|both|places|positions?) ?))(?: the)?(?: (?:places|positions?|spots?|order)(?: of| for| between)?)? (.+?)(?: around| over|(?: their)? (?:places|positions?|spots?))?$/i);
  const pair = m && who(m[1].replace(/ (?:with|for) /i, ' and '), ctx); if (pair) return swapped(pair.ids, ctx);
  return null;
}

/* ---- Places named by something else ---- */
const SIDE_WORD = '(?:(?:top|bottom|upper|lower|left|right|middle|cent(?:er|re))(?:[ -]?(?:most|hand))?)'; const SIDE_WORDS = `${SIDE_WORD}(?:[ -]${SIDE_WORD})?`;
const RIM = '(?:edges?|egdes?|boa?rders?|boundar(?:y|ies)|rims?|margins?|outlines?|perimeters?|walls?|outside)'; const CORNERED = '(?:corn[eo]rs?|conners?)'; const PART = `(?:${RIM}|${CORNERED}|sides?|ends?)`;
const PREP = '(?:to|too|two|at|on|in|into|onto|inside|within|against|along|by|near|next to|close to|beside|touching|from|over|up to|towards?|with|under)';
const SCREEN = '(?:the |my |this )?(?:whole )?(?:screen|window|view|display|monitor|page|board|whiteboard|canvas)'; const ROOM = '(?:room|space|spots?|places?|areas?)';
/** How something stands to another thing, besides the plain sides of SIDE. */
const RELATED = [
  ['touch', '(?:up |right |flush |flat |tight |snug |butted (?:up )?)*against|touch(?:ing|es)?|flush (?:with|to)|up to|(?:stuck|glued|snapped|docked|attached) (?:on )?to|(?:until|till|so(?: that)?) (?:it|they) (?:touch(?:es)?|meets?|hits?|reach(?:es)?|(?:is|are) touching)|along'],
  ['opposite', '(?:opposite(?: (?:to|of|from))?|across from|facing|(?:(?:to|on|over|over to|over on) )?the (?:other|far|opposite) side of)'],
  ['level', '(?:(?:on a )?level (?:with|to)|in line with|even with|(?:lined up|line up|lines up|aligned|in alignment) (?:with|to)|(?:at|on) the same (?:height|level|line) (?:as|with))'],
  ['around', '(?:(?:all )?a?round|surrounding)'], ['closer', '(?:(?:closer|nearer) (?:to|towards?)|towards?)'], ['away', '(?:(?:further |farther |far )?away from)'],
  ['between', '(?:(?:in |right |just )*between|in the (?:gap|space|middle) between)'], ['over', '(?:covering|over the (?:middle|cent(?:er|re)) of)'],
].map(([rel, words]) => [rel, rx(`^(?:${words}) (.+)$`)]);
const FREE = rx(`^(?:to |in |into |on )?(?:(?:where(?:ver)? (?:there(?:'?s| is| are)|you (?:have|find|see)|it has)|some(?:where|place) (?:with|that has|where there(?:'?s| is))) (?:some |more |any |enough )?(?:free |empty )?${ROOM}|(?:(?:an?|the (?:nearest|next|closest)|some|any) )?(?:empty|free|open|blank|clear|unused) ${ROOM}|(?:some|any)(?:where|place) (?:else|empty|free|open|clear)|elsewhere)(?: (?:on|of) ${SCREEN})?$`);
/** Words about how, in front of the place: "just", "a bit", "centred", "in a row", "20 pixels". */
const MANNER = rx(`^(?:(a (?:little |tiny )?bit(?: more)?|a little|slightly)|(far|way|a long way|well)|(cent(?:ered|red)|(?:in the )?(?:middle|cent(?:er|re))(?= (?:under|below|above|beneath)))|(evenly|equally|spread(?: out)?(?: evenly)?)|in an? (?:(?:single|straight|neat|nice|small|big|long) )*(row|line|column|grid|circle|ring|stack)|(${NUMBER}) ?(?:px|pixels?)|just|over|right(?! (?:of|side|hand|${PART}))|all the way|up|out|down|back|directly|exactly|immediately|straight|close|snug(?:ly)?|tight(?:ly)?|neatly|nicely|half ?way|mid ?way|and|all|so(?: that)? (?:it|they)(?:'?s|'?re| is| are)|sitting|standing|placed) (?=\\S)`);
const ONTO = /^(?:in|into|inside|within|on|onto|over)$/i; const STUCK = /^(?:snap|dock|glue|lean|stick|pin|fix|attach|butt)/i; const NEARBY = /^(?:by|near|next to|close to|beside)$/i; const WITHIN = /^(?:in|into|inside|within)$/i; const LINING = /^(?:align|line|level|even)/i;
/** Reads "to the right edge of 3", "against 3", "centred under 3", "in a row along the bottom". Gives { rel, side, to } and how it was put, or null. `to` are the words for the other thing, 'view', or nothing. */
function spotIn(text, verb) {
  const how = {}; const late = text.match(/^(.+?) (evenly|equally|in an? (?:(?:single|straight|neat|nice|small|big|long) )*(?:row|line|column|grid|circle|ring|stack))$/i); let rest = late ? `${late[2]} ${late[1]}` : text; // "Under 3 in a row"
  for (;;) {
    if (FREE.test(rest)) return { ...how, rel: 'free' }; if (/^in an? (?:\w+ )?(?:circle|ring)$/i.test(rest)) return { ...how, rel: 'around' };
    let m = rest.match(rx(`^(${PREP}) (.*?(?:\\d|'))s ((?:${SIDE_WORDS}(?: ${PART})?)|${PART})$`)); if (m) rest = `${m[1]} the ${m[3]} of ${m[2].replace(/'$/, '')}`; // "3's right edge"
    m = rest.match(rx(`^(?:(${PREP}) )?(?:the |its |an? |one |any )?(?:(?:very|outer|own|nearest|closest|near|(far|other|opposite)) )*(?:(${SIDE_WORDS})(?: |$))?(${PART})?(?:(?:^| ?)of (.+))?$`));
    if (m && (m[3] || m[4]) && (m[5] || m[1])) {
      const [, prep = '', off, words = '', part = '', to] = m; const corner = rx(`^${CORNERED}$`).test(part); const one = sideIn(words); const side = corner && one && !/-/.test(one) ? (/left|right/.test(one) ? `top-${one}` : `${one}-right`) : corner ? one || 'corner' : one;
      const seen = !to || rx(`^${SCREEN}$`).test(to); const rim = corner || rx(`^${RIM}$`).test(part); if (seen && (side === 'middle' || (to ? /board|canvas/i.test(to) && !rim : !rim && !/^along$/i.test(prep) && !how.as))) return null; // "To the left", "to the top of the board": past everything, see `edge`
      return { ...how, part: corner ? 'corner' : rim ? 'rim' : 'side', prep, side, off, to: seen ? 'view' : to };
    }
    if (/^lay/i.test(verb) && (m = rest.match(/^(?:over|across|on|on top of) (.+)$/i))) return { ...how, rel: 'over', to: m[1] };
    for (const [rel, form] of RELATED) if ((m = rest.match(form))) return { ...how, rel, to: m[1] };
    if ((m = rest.match(rx(`^(${SIDE}) (.+)$`)))) return { ...how, rel: 'beside', side: { above: 'top', below: 'bottom', next: null }[sideOf(m[1])] ?? (sideOf(m[1]) === 'next' ? null : sideOf(m[1])), to: m[2] };
    if (LINING.test(verb) && (m = rest.match(/^(?:up )?(?:with|to) (.+)$/i))) return { ...how, rel: 'level', to: m[1] };
    if (/^cent/i.test(verb) && (m = rest.match(/^(?:on|onto|in|inside|within|over) (.+)$/i))) return { ...how, rel: 'in', side: 'middle', to: m[1] };
    if (STUCK.test(verb) && (m = rest.match(/^(to|on|onto) (.+)$/i))) return /^on/i.test(m[1]) ? { ...how, rel: 'in', side: 'top-right', to: m[2] } : { ...how, rel: 'touch', to: m[2] };
    if (/^hang/i.test(verb) && (m = rest.match(/^(?:from|on|off) (.+)$/i))) return { ...how, rel: 'touch', side: 'bottom', to: m[1] };
    m = rest.match(MANNER); if (!m) return null; const [all, bit, far, middle, even, as, gap] = m;
    if (bit) how.bit = true; if (far) how.gap = 240; if (middle) how.align = 'middle'; if (even) how.as = 'spread'; if (as) how.as = { ring: 'circle', stack: 'column' }[as.toLowerCase()] || as.toLowerCase(); if (gap) how.gap = wordToNumber(gap);
    rest = rest.slice(all.length);
  }
}
const PLACING = '(?:move|put|place|bring|shift|slide|drag|position|set|pull|push|shove|stick|get|have|make|keep|send|throw|drop|stand|sit|scoot|nudge|bump|take|snap|dock|hang|tuck|park|lay|rest|lean|glue|pin|fix|squeeze|spread|distribute|space|arrange|line|stack|align|cent(?:er|re)|level|gather|scatter|float|even|butt|attach)';
const SPOT_STARTS = rx(`^(?:${PREP}|a|an|the|its|some|any|where|wherever|somewhere|someplace|anywhere|elsewhere|surrounding|between|flush|flat|snug|tight|butted|touch|touches|until|till|so|stuck|glued|snapped|docked|attached|opposite|across|facing|level|even|evenly|equally|spread|lined?|aligned|round|around|all|closer|nearer|further|farther|far|away|covering|left|right|top|bottom|above|over|below|underneath|beneath|alongside|adjacent|just|up|out|down|back|directly|exactly|immediately|straight|close|half|halfway|mid|midway|way|slightly|cent(?:ered|red)|middle|cent(?:er|re)|and|well|neatly|nicely|sitting|standing|placed|\\d+|${NUMBER}) `);
/** "8 should be", "i want 8", "the notes evenly": what is left is what it is about. */
const bare = (words) => words.replace(/^(?:i (?:want|need)|i'?d (?:like|prefer)|let|make sure(?: that)?|if) /i, '').replace(/ (?:(?:(?:should|must|needs? to|ha(?:s|ve) to|ought to|can|could|would|to) )?(?:be|go|sit|stand|stay|come|get)|belongs?|goes|is|are|was|were)$/i, '').replace(/(?: (?:evenly|equally|neatly|nicely|all|both|out|up|over|back|down|right|just|close|straight))+$/i, '');
/** Where they are now, and what moved for it. A place that is taken already is no mistake. */
function put(ids, want, name, ctx, both = ids) {
  const done = place(ctx.board, ids, want, { viewport: ctx.viewport, name }); if (done.problem) throw new Problem(done.problem, 'info', ids); if (!done.ops.length) throw new Problem(done.say, 'info', ids);
  return change(done.ops, done.say, ids, { both });
}
const others = (ids, ctx) => { const skip = new Set([...ids, ...seen(ctx.board).filter((i) => i.type === 'frame' && withContents(ctx.board, [i.id]).some((id) => ids.includes(id))).map((i) => i.id)]); return seen(ctx.board).filter((i) => i.n && !skip.has(i.id)).map((i) => i.id); };
const THE_REST = /^(?:(?:all (?:of )?)?the (?:rest|others?|other (?:ones|things|cards))|everything(?: else)?|all the others|all)(?: of (?:them|it))?$/i;
/** Moves something to a place named by another thing, by the screen, or by what is free: the sentence is cut where a place begins and what is named on both sides is there. */
function placed(cmd, ctx) {
  // The other thing comes first: "surround 3 with the notes", "put 3 in the middle and the rest around it".
  let m = cmd.match(/^(?:surround|encircle|ring|circle) (.+?) (?:with|by) (.+)$/i) || cmd.match(rx(`^(?:${PLACING}) (.+?) (?:in|at|to) the (?:middle|cent(?:er|re)),? (?:and|with|then) (?:put |place |arrange |move )?(.+?) (?:all )?a?round (?:it|this|that|them)$`));
  if (m) { const hub = who(m[1], ctx); const ring = hub && !hub.everything && (THE_REST.test(m[2]) ? { ids: others(hub.ids, ctx) } : who(m[2], ctx)); if (!ring) return null; const ids = solidOnly(ring.ids, ctx).filter((id) => !hub.ids.includes(id)); return ids.length ? put(ids, { rel: 'around', to: solidOnly(hub.ids, ctx) }, nameOf(ids, ctx.board, ring.kind), ctx, [...ids, ...hub.ids]) : null; }
  m = cmd.match(rx(`^(?:find|get) (?:me )?(?:(?:an?|some|the) )?(?:(?:empty|free|better|good|new|nice) )*${ROOM} for (.+)$`)); if (m) { const what = who(m[1], ctx); const ids = what && !what.everything ? solidOnly(what.ids, ctx) : []; return ids.length ? put(ids, { rel: 'free' }, nameOf(ids, ctx.board, what.kind), ctx) : null; }
  // Only a place: that is about what is picked, or was moved just now.
  if (rx(`^(?:${PREP}|a (?:little )?bit|up|just|right|left|above|below|around|between|flush|snug|level|directly|exactly|cent(?:ered|red)|opposite|closer) `).test(cmd) && ctx.selection.concat(ctx.recent).some((id) => ctx.board.items[id])) { const spot = spotIn(cmd, ''); if (spot?.to && spot.to !== 'view') { const done = placed(`put ${ctx.selection.length + ctx.recent.length > 1 && ctx.both ? 'them' : 'it'} ${cmd}`, ctx); if (done) return done; } }
  const [, verb = '', said] = cmd.match(rx(`^(?:(${PLACING})(?: (?:up|out|over|back))? )?(.+)$`)) || []; const words = (said || '').split(' '); let problem = null; if (words.length < 2 || words.length > 40) return null;
  for (let n = 1; n < words.length; n += 1) {
    const rest = words.slice(n).join(' '); if (!SPOT_STARTS.test(`${rest} `)) continue; const spot = spotIn(rest, verb); if (!spot) continue; const subject = bare(words.slice(0, n).join(' ')); const seen = spot.to === 'view' || !spot.to; if (!subject || (!verb && ((seen && !rx(`^(?:number )?#?(?:\\d+|${NUMBER})$`).test(subject)) || /^(?:a|an|add|draw|write|show|new|what|where|who|how|is|are)\b/i.test(subject)))) continue;
    const remaining = !seen && THE_REST.test(subject); let found; try { found = refsOf(remaining ? [spot.to] : [subject, ...(seen ? [] : [spot.to])], ctx, NAMES); } catch (error) { if (!(error instanceof Problem)) throw error; problem ||= error; continue; }
    if (!found) continue; const [what, target] = remaining ? [{ everything: true, ids: [] }, ...found] : found; if (target?.everything) continue; const to = target ? solidOnly(target.ids, ctx) : []; if (target && !to.length) continue;
    const all = remaining ? others(to, ctx) : what.ids; const ids = solidOnly(all, ctx).filter((id) => !to.includes(id)); if (what.everything && !target) continue;
    if (!ids.length) { if (what.ids.length) throw new Problem(`${nameOf(what.ids, ctx.board)} cannot be put next to itself`, 'info', what.ids); continue; }
    const want = meant(spot, verb, ids, to, ctx); if (want) return put(ids, want, nameOf(ids, ctx.board, what.everything ? 'item' : what.kind), ctx, [...ids, ...to]);
  }
  if (problem) throw problem; return null;
}
/** From the words to what `place` is asked for, now that it is known what is there. */
function meant({ rel, part, prep, side = null, off, to: words, bit, gap, align, as }, verb, ids, to, ctx) {
  const frame = to.length === 1 && typeOf(ctx)(to[0]) === 'frame' ? withContents(ctx.board, to) : null; const held = frame && ids.every((id) => frame.includes(id));
  if (part && LINING.test(verb) && /^(?:to|too|with|on|along|at|by)$/i.test(prep) && words !== 'view') rel = 'level'; // "Align 8 with the top of 3"
  else if (part === 'corner') rel = NEARBY.test(prep) ? 'beside' : words !== 'view' && (ONTO.test(prep) || frame) ? 'in' : 'touch';
  else if (part === 'rim') rel = NEARBY.test(prep) && words !== 'view' ? 'beside' : side && WITHIN.test(prep) && words !== 'view' ? 'in' : 'touch';
  else if (part) rel = words === 'view' || /^(?:along|against|touching)$/i.test(prep) || STUCK.test(verb) ? 'touch' : off ? 'opposite' : side === 'middle' && to.length === 2 ? 'between' : side === 'middle' || WITHIN.test(prep) || (frame && (held || /top|bottom/.test(side))) ? 'in' : 'beside';
  if (rel === 'beside' && /^(?:snap|dock|glue|lean|butt)/i.test(verb)) rel = 'touch'; if (rel === 'between' && to.length !== 2) return null; if (rel === 'opposite') side = null;
  if (/^cent/i.test(verb) && rel === 'beside') align = 'middle'; if (/^(?:spread|distribute|space)/i.test(verb) && (rel === 'touch' || words === 'view')) as = 'spread'; if (/^stack/i.test(verb) && ids.length > 1) as ||= 'column'; if (/^line/i.test(verb) && rel !== 'level') as ||= 'line';
  if (as === 'line') as = /left|right/.test(side || '') ? 'column' : 'row'; if (ids.length < 2) as = null;
  if (bit && rel === 'closer') gap = apartBy(boundsOf(ctx.board, ids), boundsOf(ctx.board, to)) / 2;
  return { rel, to: words === 'view' ? 'view' : to.length ? to : null, side, align, gap, as };
}

/* ---- In front and behind ---- */
/** Whether something is over or under these, so that "on top" means the pile and not the top of the board. */
const piled = (ids, ctx, others = null) => { const mine = withContents(ctx.board, ids); return seen(ctx.board).some((i) => i.type !== 'arrow' && !mine.includes(i.id) && (others ? others.includes(i.id) : i.type !== 'frame') && ids.some((id) => { const [a, b] = [boxOf(ctx.board, i), boxOf(ctx.board, ctx.board.items[id])]; return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y; })); };
function stack(cmd, ctx) {
  // "Bring 3 back" is about something that went away, and "to the top" is a place.
  let m = cmd.match(/^(?:bring|move|send|put|push|get|have) (.+?) (?:(?:to|in|at) (?:the )?(?:very )?(front|back)|(on top(?: of (?:everything|the rest|the others))?|behind(?: everything(?: else)?)?|in front(?: of (?:everything|the rest|the others))?|forwards?|backwards?))$/i) || cmd.match(/^(?:send|push) (.+?) (back)$/i);
  const what = m && who(m[1], ctx);
  if (what) {
    const back = /back|behind/i.test(m[2] || m[3]); const ids = seen(ctx.board).map((i) => i.id).filter((id) => what.ids.includes(id)); const name = nameOf(ids, ctx.board, what.kind);
    if (/^on top$/i.test(m[3] || '') && !piled(ids, ctx)) { const done = toEdge(ctx.board, solidOnly(ids, ctx), '', 'top'); if (done) return settled(done, `Moved ${name} to the top`, ids, ctx); }
    return change((back ? [...ids].reverse() : ids).map((id) => ({ op: 'order', id, to: back ? 'back' : 'front' })), `${back ? 'Sent' : 'Brought'} ${name} to the ${back ? 'back' : 'front'}`, ids);
  }
  m = cmd.match(rx(`^${MOVE} (.+?) (?:(?:right |just )?(behind|after|in back of)|(?:right |just )?(in front of|before|ahead of)) (.+)$`)); const two = m && twoOf(m[1], m[4], ctx); if (!two || two[1].everything) return null;
  // "After 3" and "before 3" are about reading order, "behind" and "in front" about what covers what.
  if (/^(?:after|before|ahead of)$/i.test(m[2] || m[3])) return besides(...two, m[2] ? 'right' : 'left', ctx);
  const ids = solidOnly(two[0].ids, ctx).filter((id) => !two[1].ids.includes(id)); if (!ids.length) return null; if (!piled(ids, ctx, two[1].ids)) return put(ids, { rel: m[2] ? 'behind' : 'over', to: solidOnly(two[1].ids, ctx) }, nameOf(ids, ctx.board, two[0].kind), ctx, [...ids, ...two[1].ids]);
  const at = Math.min(...two[1].ids.map((id) => ctx.board.order.indexOf(id)));
  return change(m[2] ? ids.map((id) => ({ op: 'order', id, to: Math.max(0, at - (ctx.board.order.indexOf(id) < at ? 1 : 0)) })) : ids.map((id) => ({ op: 'order', id, to: 'front' })), `Put ${nameOf(ids, ctx.board, two[0].kind)} ${m[2] ? 'behind' : 'in front of'} ${nameOf(two[1].ids, ctx.board)}`, ids);
}
/** "Flip the arrow", "make the arrow point the other way". */
function reverse(cmd, ctx) {
  const m = cmd.match(/^(?:flip|reverse|invert|turn|switch|swap)(?: around)? (?:the direction of )?(.+?)(?: (?:around|over)|(?:'s)? direction|(?: to)?(?: point| go)? the other way(?: a?round)?)?$/i) || cmd.match(/^(?:make|have) (.+?) (?:point|go|face) (?:the other way(?: a?round)?|the opposite way|in the other direction|backwards?)$/i); const found = m && /\b(?:arrows?|lines?|connect\w*|links?|it|this|that|them|these|those|both|\d+)\b/i.test(m[1]) && who(m[1], ctx, { everything: false });
  const ids = found && found.ids.filter((id) => typeOf(ctx)(id) === 'arrow'); if (!ids?.length || ids.length !== found.ids.length) return null;
  return change(itemsOf(ids, ctx).map((i) => ({ op: 'update', id: i.id, patch: { from: i.to, to: i.from } })), `Turned ${nameOf(ids, ctx.board, found.kind)} around`, ids);
}

/* ---- Size ---- */
const SIZES = ['s', 'm', 'l', 'xl'];
const AMOUNT = '(?:a (?:(?:little |tiny |wee )?bit|little|touch|tad|whole lot|lot|ton)|slightly|some|somewhat|(?:so |very |much |way |far )*(?:much|way|far)|even|still|again|(?:twice|two times|three times|four times|half) as|(?:two|three|four|[2-9]) times|(?:by )?\\d{1,3} ?(?:%|percent)|(?:by )?(?:half|double))';
const SIZE_WORD = '(?:big|bigger|larger|large|huge|massive|giant|smaller|small|tiny|wider|wide|narrower|narrow|thinner|taller|tall|higher|shorter|short|longer)';
const SHORT = { double: 2, two: 2, twice: 2, three: 3, four: 4 };
const LESS = { big: 'smaller', large: 'smaller', huge: 'smaller', small: 'bigger', tiny: 'bigger', wide: 'narrower', narrow: 'wider', thin: 'wider', tall: 'shorter', high: 'shorter', long: 'shorter', short: 'taller' };
/** How many times the size, from "a bit", "twice as", "50 percent". Always 1 or more. */
function factor(much, word) {
  const part = much.match(/(\d+) ?(?:%|percent)/); if (part) { const n = Number(part[1]) / 100; return /small|tiny|narrow|thin|short/.test(word) ? 1 / Math.max(0.1, 1 - Math.min(0.9, n)) : 1 + n; }
  const times = much.match(/\b(twice|double|two|three|four|half|\d)\b/i); if (times) return times[1].toLowerCase() === 'half' ? 2 : SHORT[times[1].toLowerCase()] || Number(times[1]);
  return /bit|little|slight|touch|tad|some/i.test(much) ? 1.12 : /lot|much|way|far|ton/i.test(much) || /huge|tiny|massive|giant/.test(word) ? 1.6 : 1.25;
}
const sized = (ids, ctx) => sizable(ctx.board, ids);
/** The new sizes, and whatever has to give way to them. Null when nothing changes. */
function resized(patches, ctx, say, about) {
  if (!patches.some(([item, patch]) => Object.keys(patch).some((k) => patch[k] !== item[k]))) return null; const letters = patches.filter(([item, { size }]) => size && size !== item.size);
  const now = new Map(sized(about, ctx).map((i) => [i.id, {}])); for (const [item, { size, ...box }] of patches) now.set(item.id, box); const { ops, ids } = sizeTo(ctx.board, now);
  return settled({ ops: [...letters.map(([item, { size }]) => ({ op: 'update', id: item.id, patch: { size } })), ...ops], ids }, say, about, ctx);
}
function resize(said, ctx) {
  const cmd = said.replace(rx(`(?:less|not (?:so|as|that|quite (?:so|as))) (${Object.keys(LESS).join('|')})$`), (_, word) => LESS[word.toLowerCase()]);
  let m = cmd.match(rx(`^(?:make|get|have|turn|resize) (.+?)(?: (${AMOUNT}))?(?: look| be| to be)? (${SIZE_WORD})(?: (${AMOUNT}))?$`));
  let what; let word; let much = '';
  if (m) { [, what, , word] = m; much = `${m[2] || ''} ${m[4] || ''}`; } else {
    m = cmd.match(rx(`^((?:increase|raise|reduce|decrease|lower) the size of|enlarge|increase|decrease|reduce|grow|embiggen|shrink|widen|narrow|lengthen|stretch|(?:scale|size|blow)(?: (?:up|down))?) (.+?)(?: (up|down|out))?(?: (${AMOUNT}))?$`));
    if (m && (/^(?:scale|size|blow)$/i.test(m[1]) ? /up|down/i.test(m[3] || '') : /^stretch$/i.test(m[1]) || !m[3])) { what = m[2]; much = m[4] || ''; word = /shrink|down|reduce|decrease|lower/i.test(m[1] + (m[3] || '')) ? 'smaller' : /widen|stretch/i.test(m[1]) ? 'wider' : /narrow/i.test(m[1]) ? 'narrower' : /length/i.test(m[1]) ? 'taller' : 'bigger'; } else {
      m = cmd.match(/^(?:make )?(.+?) (double|twice|half) (?:the|its) (?:current )?size$/i) || cmd.match(/^(double|halve) (?:the size of )?(.+?)(?:'s size| in size)?$/i) || (m = cmd.match(/^(?:cut|reduce|shrink) (.+?) (?:in|by) half$/i)) && [m[0], 'halve', m[1]];
      if (!m) return null;
      const first = /^(?:double|halve)$/i.test(m[1]); what = first ? m[2] : m[1]; much = 'twice as'; word = /half|halve/i.test(first ? m[1] : m[2]) ? 'smaller' : 'bigger';
    }
  }
  const found = who(what, ctx, { several: true }); if (!found || found.everything) return null;
  word = word.toLowerCase();
  const less = /small|tiny|narrow|thin|short/.test(word); const down = less || /half as|by half/i.test(much);
  const step = factor(much, down && !less ? 'smaller' : word); const by = down ? 1 / step : step; const wide = !/tall|short|long|high/.test(word); const high = !/wid|narrow|thin/.test(word);
  const patches = sized(found.ids, ctx).map((item) => {
    const both = item.type === 'image' || item.type === 'video'; const patch = fitted(ctx.board, item, { ...((wide || both) && { w: item.w * by }), ...((high || both) && { h: item.h * by }) });
    if (item.type === 'text' && wide && high) { const at = SIZES.indexOf(item.size || 'm'); patch.size = SIZES[Math.min(3, Math.max(0, at + (down ? -1 : 1)))]; }
    return [item, patch];
  });
  if (!patches.length) return null;
  const as = { big: 'bigger', large: 'bigger', larger: 'bigger', huge: 'much bigger', massive: 'much bigger', giant: 'much bigger', small: 'smaller', tiny: 'much smaller', wide: 'wider', narrow: 'narrower', thinner: 'narrower', tall: 'taller', higher: 'taller', longer: 'taller', short: 'shorter' }[word] || word;
  const now = !down || less ? as : { wider: 'narrower', taller: 'shorter' }[as] || 'smaller'; const name = nameOf(found.ids, ctx.board, found.kind);
  const done = resized(patches, ctx, `Made ${name} ${now}`, found.ids);
  if (!done) throw new Problem(`${name} cannot get ${now}`, 'problem', found.ids);
  return done;
}
/* ---- Sizes taken from something else ---- */
const SHARES = { half: 0.5, twice: 2, double: 2, triple: 3, third: 1 / 3, quarter: 0.25, fifth: 0.2, 'two thirds': 2 / 3, 'three quarters': 0.75 };
const SHARE = `(?:half|twice|double|triple|(?:a|one) (?:third|quarter|fifth)|two thirds|three quarters|${NUMBER} ?(?:times|%|percent))`;
const shareOf = (text) => { const low = text.toLowerCase(); const n = low.match(rx(`^(${NUMBER}) ?(times|%|percent)$`)); return n ? wordToNumber(n[1]) / (n[2] === 'times' ? 1 : 100) : SHARES[low.replace(/^(?:a|one) /, '')]; };
const dimOf = (word) => (/^wi?d|narrow|thin/i.test(word) ? 'w' : /tall|high|height|short|long/i.test(word) ? 'h' : null); const HOLE = '(?:gap|space|room|hole|area|spot)'; const GROW = '(?:stretch|extend|expand|grow|widen|lengthen|enlarge)';
/** New sizes for `ids`, taken from something else on the board. */
function sizeAs(ids, want, name, ctx, both = ids) {
  const done = sizeBy(ctx.board, ids, want, { viewport: ctx.viewport, name }); if (done.problem || !done.ops.length) throw new Problem(done.problem || done.say, 'info', ids);
  return change(done.ops, done.say, ids, { both });
}
/** "The edge of 3", "3's left side", "the right edge", "the bottom of the screen": what to reach for, and which way when that is said. */
function farEnd(text) {
  const m = text.match(rx(`^(?:the )?(?:(${SIDE_WORDS})(?: |$))?(${PART})?(?:(?:^| ?)of (.+))?$`)) || text.match(rx(`^(.+?)'s (?:${SIDE_WORDS}(?: ${PART})?|${PART})$`)); if (!m) return { to: text }; if (m.length < 4) return { to: m[1] };
  if (!m[1] && !m[2]) return { to: text }; const seen = !m[3] || rx(`^${SCREEN}$`).test(m[3]); return seen ? { to: 'view', side: sideIn(m[1]) } : { to: m[3] };
}
/** "Stretch 8 to reach 3", "fill the gap between 3 and 5 with 8", "fit 8 inside 9", "half as big as 3", "a bit wider than 3". */
function measured(cmd, ctx) {
  const go = (what, words, want) => { const found = twoOf(what, words, ctx); if (!found || found[0].everything || found[1].everything) return null; const to = solidOnly(found[1].ids, ctx); const ids = sized(found[0].ids, ctx).map((i) => i.id).filter((id) => !to.includes(id)); const as = ids.length && want(to); return as ? sizeAs(ids, as, nameOf(ids, ctx.board, found[0].kind), ctx, [...ids, ...to]) : null; };
  const WAY = '(?: (?:out|over|across|all the way|(?:wide|tall|big|long|high) enough|bigger|wider|taller|longer|(?:to the |towards? the )?(left|right|up|down)))*';
  let m = cmd.match(rx(`^${GROW} (.+?)${WAY} (?:to |so (?:that )?(?:it|they) |(?:until|till) (?:it|they) )?(?:reach(?:es)?|touch(?:es)?|meets?|hits?|gets? to)(?: up to| all the way to)? (.+)$`)) || cmd.match(rx(`^(?:make|have|let|get) (.+?)${WAY} (?:to )?reach(?: up to| all the way to)? (.+)$`)) || cmd.match(rx(`^(?:stretch|extend|expand) (.+?)${WAY} (?:up )?(?:to|until|till|as far as) (?!fill|fit)(.+)$`));
  if (m) {
    const { to, side } = farEnd(m[3]); const way = { up: 'top', down: 'bottom' }[m[2]?.toLowerCase()] || m[2]?.toLowerCase() || side; if (to !== 'view') return go(m[1], to, (ids) => ids.length === 1 && { reach: ids[0], side: way });
    const what = who(m[1], ctx); const ids = what && !what.everything ? sized(what.ids, ctx).map((i) => i.id) : []; return ids.length && ctx.viewport ? sizeAs(ids, { reach: 'view', side: way }, nameOf(ids, ctx.board, what.kind), ctx) : null;
  }
  const two = (ids) => ids.length === 2 && { fill: ids };
  m = cmd.match(rx(`^fill (?:up |in )?(?:(?:the|that|this) )?(?:(?:whole|empty) )*${HOLE} (?:in )?between (.+?)(?: (?:with|by|using) (.+))?$`)); if (m && (m[2] || ctx.selection.length === 1)) return go(m[2] || 'this', m[1], two);
  if (m) { let there = null; try { there = who(`the one between ${m[1]}`, ctx); } catch (error) { if (!(error instanceof Problem)) throw error; } return there?.ids.length === 1 ? go(String(ctx.board.items[there.ids[0]].n), m[1], two) : null; }
  m = cmd.match(rx(`^(?:(?:make|have|let|get|use|put|${GROW}) )?(.+?) (?:to |so (?:that )?(?:it|they) )?(?:fills?(?: up| in)?|spans?|takes? up) (?:the )?(?:(?:whole|entire|empty) )*${HOLE} (?:in )?between (.+)$`)); if (m) return go(m[1], m[2], two);
  const inFrame = (as) => (ids) => ids.length === 1 && typeOf(ctx)(ids[0]) === 'frame' && { [as]: ids[0] };
  m = cmd.match(rx(`^(?:make|have|let|get|${GROW}) (.+?) (?:to |so (?:that )?(?:it|they) )?fills? (?:up |in )?(?:all (?:of )?|the whole (?:of )?)?(.+)$`)); if (m) return go(m[1], m[2], inFrame('fill'));
  m = cmd.match(/^(?:fit|squeeze|shrink|resize|scale) (.+?) (?:down )?(?:to fit |so (?:that )?(?:it|they) fits? )?(?:in|into|inside|within)(?: of)? (.+)$/i) || cmd.match(/^(?:make |have |get )?(.+?) fit (?:in|into|inside|within)(?: of)? (.+)$/i); if (m) return go(m[1], m[2], inFrame('fit'));
  const SIZING = '(?:(?:make|get|have|turn|resize|scale|size|set|shrink|grow|enlarge|change|reduce|increase) )?'; const AS = '(big|large|small|wide|tall|high|long)';
  m = cmd.match(rx(`^${SIZING}(.+?) (?:to )?(${SHARE}) (?:(?:as )?${AS} as|(?:of )?(?:the )?(size|width|height) of|of(?: the (size|width|height) of)?) (.+)$`));
  if (m) return go(bare(m[1]), m[6], (ids) => ids.length === 1 && { like: ids[0], share: shareOf(m[2]), dim: dimOf(m[3] || m[4] || m[5] || '') });
  m = cmd.match(rx(`^${SIZING}(.+?)(?: (a (?:little |tiny )?bit|a little|slightly|a touch|much|a lot|way|far))? (bigger|larger|smaller|wider|narrower|thinner|taller|higher|shorter) than (.+)$`)); if (!m) return null;
  const less = /small|narrow|thin|short/i.test(m[3]); const by = /bit|little|slight|touch/i.test(m[2] || '') ? 1.1 : m[2] ? 1.6 : 1.25; const dim = dimOf(m[3]);
  // What is larger already is left as it is.
  return go(bare(m[1]), m[4], (ids) => { if (ids.length !== 1) return null; const model = ctx.board.items[ids[0]]; const what = who(bare(m[1]), ctx); const area = (i) => (dim ? i[dim] : i.w * i.h); if (what.ids.every((id) => (less ? area(ctx.board.items[id]) < area(model) : area(ctx.board.items[id]) > area(model)))) throw new Problem(`${nameOf(what.ids, ctx.board, what.kind)} ${what.ids.length > 1 ? 'are' : 'is'} already ${m[3].toLowerCase()} than ${model.n}`, 'info', what.ids); return { like: ids[0], share: less ? 1 / by : by, dim, than: m[3].toLowerCase() }; });
}
/** "The same size as 5", "as wide as 5", "all the same size", "600 by 400", "600 wide". */
function measure(cmd, ctx) {
  let m = cmd.match(/^(?:resize|make|set|size)(?: the size of)? (.+?)(?: to)?(?: be)? (\d{2,4}) ?(?:px|pixels?)? ?(?:by|x|×) ?(\d{2,4})(?: ?(?:px|pixels?))?$/i); let found = m && who(m[1], ctx);
  if (found) return resized(sized(found.ids, ctx).map((i) => [i, fitted(ctx.board, i, { w: Number(m[2]), h: Number(m[3]) })]), ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${m[2]} by ${m[3]}`, found.ids) || null;
  m = cmd.match(/^(?:resize|make|set) (.+?)(?: to)?(?: be)? (?<px>\d{2,4}) ?(?:px|pixels?)? (?<way>wide|tall|high)$/i) || cmd.match(/^(?:make|set|change) the (?<way>width|height) of (.+?)(?: to)?(?: be)? (?<px>\d{2,4})(?: ?(?:px|pixels?))?$/i); found = m && who(m.find((x, i) => i && x !== m.groups.px && x !== m.groups.way), ctx);
  if (found) { const k = /^wid/i.test(m.groups.way) ? 'w' : 'h'; const done = resized(sized(found.ids, ctx).map((i) => [i, fitted(ctx.board, i, { [k]: Number(m.groups.px) })]), ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${m.groups.px} ${k === 'w' ? 'wide' : 'tall'}`, found.ids); if (done) return done; }
  m = cmd.match(/^(?:make|set|put|get|change) (.+?) (?:back )?(?:to |at )?(?:the |its |their )?(?:normal|default|original|regular|standard|usual) size(?: again)?$/i) || cmd.match(/^reset (?:the )?size of (.+)$/i) || cmd.match(/^reset (.+?)(?:'s)? size$/i); found = m && who(m[1], ctx);
  if (found) { const name = nameOf(found.ids, ctx.board, found.kind); const back = resized(sized(found.ids, ctx).map((i) => [i, fitted(ctx.board, i, DEFAULT_SIZE[i.type] || {})]), ctx, `Gave ${name} the normal size`, found.ids); if (back) return back; throw new Problem(`${name} already ${found.ids.length > 1 ? 'have' : 'has'} the normal size`, 'info', found.ids); }
  m = cmd.match(/^scale (.+?) (?:to|by) (\d{1,3}(?:\.\d+)?) ?(%|percent|times|x)?$/i); found = m && who(m[1], ctx); const by = found && Math.min(8, Math.max(0.1, Number(m[2]) / (/%|per/i.test(m[3] || '') ? 100 : 1)));
  if (found && !found.everything) { const done = resized(sized(found.ids, ctx).map((i) => [i, fitted(ctx.board, i, { w: i.w * by, h: i.h * by })]), ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${by < 1 ? 'smaller' : 'bigger'}`, found.ids); if (done) return done; }
  m = cmd.match(/^(?:make|set|resize|change|get|give|have|size)(?: the size of)? (.+?)(?: to)?(?: be)?(?: all| both)? (?:(?:(?:exactly |about |roughly )?the )?same (size|width|height)(?: as)?|as (big|large|small|wide|tall)(?: as)?|the (size|width|height) of|(match))(?: (?:the size of )?(.+))?$/i);
  if (!m || (!m[6] && !m[2] && !m[5])) return null;
  const all = refsOf([m[1], m[6]].filter(Boolean), ctx, { ...NAMES, loose: 'all' }); if (!all) return null; const [what, like] = all;
  // Everything alike is about the things in the frames, not about the frames.
  const items = sized(what.ids, ctx).filter((i) => !what.everything || !['frame', 'text'].includes(i.type));
  const how = (m[2] || m[3] || m[4] || '').toLowerCase(); if (like ? like.ids.length !== 1 || !sized(like.ids, ctx).length : items.length < 2) return null;
  if (like) { const ids = items.map((i) => i.id).filter((id) => id !== like.ids[0]); return ids.length ? sizeAs(ids, { like: like.ids[0], dim: dimOf(how) }, nameOf(ids, ctx.board, what.everything ? 'item' : what.kind), ctx, [...ids, ...like.ids]) : null; }
  const model = items.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)); const ids = items.map((i) => i.id); const dim = dimOf(how);
  const patches = items.filter((i) => i !== model).map((i) => [i, fitted(ctx.board, i, dim ? { [dim]: model[dim] } : { w: model.w, h: model.h })]);
  const as = { w: 'width', h: 'height' }[dim] || 'size'; const done = resized(patches, ctx, `Made ${nameOf(ids, ctx.board, what.everything ? 'item' : what.kind)} the same ${as}`, ids);
  if (!done) throw new Problem(`They already have the same ${as}`, 'info', ids);
  return done;
}
/** "Make 5 a circle", for a box that was put on the board as a box. */
function reshape(cmd, ctx) {
  const m = cmd.match(/^(?:make|turn|change) (.+?) (?:in ?to |to )?an? (circle|oval|ellipse|box|rectangle|square|diamond)$/i); const found = m && who(m[1], ctx); if (!found || !found.ids.every((id) => typeOf(ctx)(id) === 'shape')) return null;
  const shape = { circle: 'ellipse', oval: 'ellipse', ellipse: 'ellipse', diamond: 'diamond' }[m[2].toLowerCase()] || 'rect';
  return change(found.ids.map((id) => ({ op: 'update', id, patch: { shape } })), `Made ${nameOf(found.ids, ctx.board, found.kind)} a ${m[2].toLowerCase()}`, found.ids);
}

/* ---- Colour ---- */
const TINTED = ['note', 'text', 'shape', 'arrow', 'ink', 'frame'];
function color(cmd, ctx) {
  const m = cmd.match(rx(`^(?:make|turn|set|paint|colou?r(?: in)?|change|mark|fill|highlight) (?:the (?:background |fill )?(?:colou?r )?of )?(.+?)(?:'s (?:background |fill )?colou?r)?(?: from ${COLOR})? (?:to |into |as |in |with )?(${COLOR})$`));
  const found = m && who(m[1], ctx); if (!found) return null;
  const items = itemsOf(found.ids, ctx); const can = items.filter((i) => TINTED.includes(i.type));
  // Claude can recolour a drawing or edit it; a card has only the board's own colours.
  if (!can.length && items.some((i) => i.type === 'visual')) return null;
  const tint = colorOf(m[2]);
  if (!can.length) throw new Problem(`${nameOf(found.ids, ctx.board)} ${items.length > 1 ? 'keep their' : 'keeps its'} colours. Notes, text, shapes, arrows and frames can change.`);
  const ids = can.map((i) => i.id);
  return change(ids.map((id) => ({ op: 'update', id, patch: { color: tint.token } })), `Made ${nameOf(ids, ctx.board, found.kind)} ${tint.word}`, ids);
}
function dash(cmd, ctx) {
  const m = cmd.match(/^(?:make|turn|change) (.+?)(?: (?:in)?to)?(?: a)? (dashed|dotted|solid)(?: line| one)?$/i); const found = m && who(m[1], ctx);
  const ids = found && found.ids.filter((id) => typeOf(ctx)(id) === 'arrow'); if (!ids?.length) return null;
  const style = m[2].toLowerCase() === 'solid' ? 'solid' : 'dashed';
  return change(ids.map((id) => ({ op: 'update', id, patch: { style } })), `Made ${nameOf(ids, ctx.board, found.kind)} ${style}`, ids);
}

/* ---- Words ---- */
/** "Call the twitch one Streamers", "name this frame Plans": the words up to one that says what kind of thing it is. "Rename usage Plans" does without, for a drawing or a frame. */
function leadingName(text, ctx) {
  const m = text.match(/^((?:the|this|that|my) (?:\S+ ){0,4}?(?:one|card|frame|group|note|box|circle|diamond|chart|drawing|table|arrow|picture))[,:]? ([^]+)$/i); const found = m && refs(m[1], ctx, { ...SURE, ...NAMES });
  if (found) return [found.ids, m[2]];
  const words = text.split(/\s+/);
  for (let n = Math.min(words.length - 1, 8); n > 0; n -= 1) {
    const fits = named(words.slice(0, n).join(' '), ctx).filter((i) => ['visual', 'image', 'frame'].includes(i.type)); if (fits.length === 1) return [[fits[0].id], words.slice(n).join(' ')];
    if (fits.length) return null;
  }
  return null;
}
const FIELD = { note: 'text', text: 'text', shape: 'text', arrow: 'label', visual: 'title', image: 'title', video: 'title', app: 'title', frame: 'title' };
const NAME = '(?:text|words|title|label|name|wording)';
function rename(free, ctx) {
  let ids; let text;
  const get = (words, names) => refs(words, ctx, { ...SURE, loose: true, names });
  let m = free.match(/^(?:rename|re-?label|re-?title) (.+?) (?:to|too|as) ([^]+)$/i)
    || free.match(rx(`^(?:change|set|edit|update) (?:the )?${NAME} (?:of|in|on|for) (.+?) (?:to(?: say| read)?|as) ([^]+)$`))
    || free.match(/^give (.+?) (?:the|a new) (?:name|title|label)(?: of)?:? ([^]+)$/i)
    || free.match(/^(?:make|have) (.+?) (?:say|read) ([^]+)$/i)
    || free.match(/^(?:change|edit|update) (.+?) (?:to say|to read|so it says) ([^]+)$/i)
    || free.match(rx(`^(?:change|set|edit|update) (.+?)(?:'s)? ${NAME} (?:to|as) ([^]+)$`));
  if (m) {
    // "Make the legend say calls" is about what is in a drawing, so a bare name only counts where a name is what changes.
    const what = m[1].replace(/^(?:the )?(?:title|name|label) (?:of|on) /i, ''); const names = /^(?:re|give)|\b(?:title|label|name)\b/i.test(free.slice(0, free.indexOf(m[1]) + m[1].length + 8));
    const found = get(what, names) || (names && get(`the ${what}`, names)); if (found?.everything) return null; if (found) { ids = found.ids; [, , text] = m; }
  }
  if (!ids && (m = free.match(rx(`^(?:change|set|edit|update) (?:the |its )?${NAME} (?:to|as) ([^]+)$`)))) { ids = get('this', true).ids; [, text] = m; }
  // "Change note 6 to call Sam". What 6 should become is another matter: "to a chart", "to green".
  if (!ids && (m = free.match(/^(?:change|set) ((?:the |my )?(?:.+ )?(?:note|box|text|heading|title)(?: #?\d+)?) to (?!(?:an?|the|be|something|dark|light|look)\b)([^]+)$/i)) && !rx(`^${COLOR}$`).test(said(m[2]))) { const found = get(m[1], false); if (found) { ids = found.ids; [, , text] = m; } }
  if (!ids) {
    m = free.match(/^(?:call|name|rename|re-?label|re-?title|label|title) ([^]+)$/i); if (!m || /^name (?!#?\d)\w+ [a-z]+s\b/.test(free)) return null; // "name three animals"
    const lead = leadingRefs(m[1], ctx) || leadingName(m[1], ctx); if (!lead) return null;
    [ids, text] = lead;
  }
  text = said(text.replace(/ for me[.!]?$/i, ''));
  if (!text) return null;
  const items = itemsOf(ids, ctx); const can = items.filter((i) => FIELD[i.type]);
  if (!can.length) throw new Problem(`${nameOf(ids, ctx.board)} takes its name from Claude Code. To add your own words, say "add a note next to ${items[0].n} saying ..."`);
  return change(can.map((i) => ({ op: 'update', id: i.id, patch: { [FIELD[i.type]]: text } })), `${/^(?:text|label)$/.test(FIELD[can[0].type]) ? 'Changed' : 'Renamed'} ${nameOf(can.map((i) => i.id), ctx.board)} to "${text.length > 60 ? `${text.slice(0, 57).trim()}...` : text}"`, can.map((i) => i.id));
}

/* ---- Copy ---- */
function duplicate(cmd, ctx) {
  const m = cmd.match(/^(?:duplicate|copy|clone|copy and paste|(?:make|give me|create|i want) (?:a|another|one more) (?:copy|duplicate) of|repeat|(?:make|give me|create|add|i want) (?:another|one more)(?: one)? (?:of|like)) (.+?)(?: once| again)?$/i) || cmd.match(/^(?:make|give me|create) (?:another|one more) (.+)$/i); const found = m && who(m[1], ctx, { everything: false });
  // "Make another note" is a new one, not a copy.
  if (m && /^(?:make|give me|create) (?:another|one more) (?!copy|duplicate)/i.test(cmd) && !/\d/.test(m[1])) return null;
  if (!found) return null;
  const own = found.ids.filter((id) => typeOf(ctx)(id) !== 'session' && typeOf(ctx)(id) !== 'agent'); const list = withContents(ctx.board, own).filter((id) => typeOf(ctx)(id) !== 'session' && typeOf(ctx)(id) !== 'agent'); // a frame goes with what is in it
  if (!list.length) throw new Problem(`${nameOf(found.ids, ctx.board)} shows a live session, so there is one card for it`);
  const add = adder(ctx); const box = boundsOf(ctx.board, list);
  const at = spaceNear(ctx.board, box.w, box.h, { x: box.x + box.w * 1.5 + 40, y: box.y + box.h / 2 });
  const [dx, dy] = [Math.round(at.x - box.x), Math.round(at.y - box.y)]; const ids = new Map(list.map((id) => [id, newId()]));
  const end = (e) => (e.id ? { id: ids.get(e.id) || e.id } : { x: e.x + dx, y: e.y + dy });
  const joined = seen(ctx.board).filter((i) => i.type === 'arrow' && !ids.has(i.id) && ids.has(i.from.id) && ids.has(i.to.id));
  for (const arrow of joined) ids.set(arrow.id, newId());
  const ops = itemsOf([...ids.keys()], ctx).map((i) => { const { n, createdAt, ...rest } = i; return add({ ...rest, by: ctx.by || 'you', id: ids.get(i.id), ...(i.type === 'arrow' ? { from: end(i.from), to: end(i.to) } : { x: i.x + dx, y: i.y + dy }) }); });
  const numbers = own.map((id) => ops.find((o) => o.item.id === ids.get(id))?.item.n).filter(Boolean);
  return change(ops, `Copied ${nameOf(own, ctx.board, found.kind)}. ${numbers.length === 1 ? `The copy is ${numbers[0]}.` : numbers.length <= 5 && numbers.length ? `The copies are ${listed(numbers)}.` : 'The copies are beside them.'}`, ops.map((o) => o.item.id));
}

/* ---- Arrange ---- */
const SET = '(?:put|place|arrange|line|lay|align|stack|organi[sz]e|set|sort|order|move|make|bring|get|have|push|pull|tidy|clean|pack|snap|show|keep|stick|squeeze|bunch|pile)'; const EACH = '(?:each ?other|one another|eachother)';
const NEAT = '(?: (?:single|straight|neat|nice|tidy|clean|vertical|horizontal|long|big|little|simple))*';
const BESIDE = [
  ['row', `(?:side by side|side to side|(?:right |just )?(?:next to|beside|alongside|by) ${EACH}|horizontally|(?:from )?left to right)`],
  ['column', `(?:(?:right |directly )?(?:on top of|under|underneath|below|above|over) ${EACH}|one (?:above|below|under|on top of|over) the other|vertically|(?:from )?top to bottom)`],
  ['near', `(?:(?:(?:close|closer|right|back|all) )?together|(?:close|closer|near|nearer)(?: to)? ${EACH})`],
];
const HOLDS = rx(`^(?:(?:all|every|everything|the|these|those|them|it|this|both|cards?|items?|numbers?|things)\\b|#?${NUMBER}\\b)`);
const MANY = 6; // More than this next to each other is one long strip nobody can read, so they go in rows.
function rows(cmd, ctx) {
  let mode; let columns = 0; let what; let lean = 0; let turned = 0; let strict = false;
  // "In a grid", "arrange in two rows": what is selected, or everything.
  const words = cmd.replace(rx(`^(?:(?:(${SET})(?: up| out)?) )?(?=(?:in|into) (?:an? |one |${NUMBER} )?${NEAT.replace('(?: ', '(?:').replace('))*', ') )*')}(?:rows?|lines?|columns?|cols|grid|stack)$)`), (_, verb) => `${verb || 'put'} them `).replace(/^(?:make |do )?(?:it |them )?(?:an? )?grid(?: view| layout)?$/i, 'put them in a grid');
  let m = words.match(rx(`^${SET}(?: up| out)? (.+?)(?: all)?(?: up| out)? (?:in|into|as|on|to)(?: an?| the| one)?${NEAT}\\s*(rows?|lines?|columns?|cols?|grid|stack|pile|(${NUMBER}) (?:columns|cols)|(${NUMBER}) (?:rows|lines))$`));
  if (m) {
    what = m[1]; mode = /^(?:row|line)$/i.test(m[2]) ? 'row' : /^(?:column|col|stack|pile)$/i.test(m[2]) ? 'column' : 'grid'; if (/vertical/i.test(cmd)) mode = 'column';
    columns = m[3] ? wordToNumber(m[3]) : 0; turned = m[4] ? wordToNumber(m[4]) : 0; strict = true;
  } else if ((m = cmd.match(rx(`^(?:make|create|form|build|do) (?:me )?(?:an? |one )?${NEAT}\\s*(row|line|column|grid|stack|pile) (?:of|out of|from|with|using) (.+)$`)))) {
    if (!HOLDS.test(m[2])) return null; // "make a row of boxes" is something new
    [, mode, what] = m; mode = /row|line/i.test(mode) ? 'row' : /grid/i.test(mode) ? 'grid' : 'column'; strict = true;
  } else {
    for (const [name, near] of BESIDE) if ((m = cmd.match(rx(`^${SET}(?: up| out)? (.+?)(?: all| both| right| out| up)* ${near}$`)))) { what = m[1]; mode = name; break; }
    // Showing things together is a way of drawing them, unless they are named one by one.
    if (m && /^show/i.test(cmd) && !rx(`^(?:(?:the |number |card )*#?${NUMBER},? (?:and |#?${NUMBER}\\b)|(?:them|these|those|both)$)`).test(what)) return null;
  }
  if (!what && (m = cmd.match(/^(?:align|line up) (.+?)(?: up)?(?: (?:to|by|at|on|along))?(?: the)?(?: their)? (left|right|top|bottom|middle|cent(?:er|re))(?: (?:edge|side)s?)?$/i) || (m = cmd.match(/^(left|right|top|bottom|cent(?:er|re))[ -]?align (.+)$/i)) && [m[0], m[2], m[1]])) { what = m[1]; mode = /top|bottom|middle/i.test(m[2]) ? 'row' : 'column'; lean = /right|bottom/i.test(m[2]) ? 1 : /mid|cent/i.test(m[2]) ? 0.5 : 0; strict = true; }
  if (!what) {
    m = cmd.match(/^(line up|align|stack(?: up)?|lay out|arrange|tidy(?: up)?|organi[sz]e|clean up|neaten|straighten(?: up| out)?) (.+?)(?: (neatly|nicely|evenly))?$/i) || cmd.match(/^(line|stack|tidy|clean|pile) (.+?) up$/i) || (m = cmd.match(/^(?:make|get|have) (.+?) (?:all )?(?:look )?(?:(line up|lined up|aligned|in line|straight|even)|neat|tidy|orderly|organi[sz]ed)$/i)) && [m[0], m[2] ? 'line up' : 'tidy', m[1]]; if (!m) return null;
    what = m[2]; mode = /^(?:stack|pile)/i.test(m[1]) ? 'column' : /^(?:line|align)/i.test(m[1]) ? 'row' : 'grid';
  }
  const found = who(what.replace(/ with /i, ' and '), ctx, { loose: 'all' }); if (!found || (found.everything && /^(?:tidy|clean|organi[sz]e|arrange|straighten|neaten)/i.test(words) && !/ (?:in|into|as|on|to|side|next|top|one|under|below|above|closer?|together|near\w*|vertically|horizontally|left|beside|alongside)\b/i.test(words))) return null;
  const ids = inOrder(found, ctx);
  // "Clean up my inbox" is no list of things to line up.
  if (ids.length < 2) return null;
  if (mode === 'near') mode = ids.length > 3 ? 'grid' : 'row'; if (mode === 'row' && !strict && ids.length > MANY) mode = 'grid'; if (turned) columns = Math.ceil(ids.length / turned);
  const as = turned ? `${turned} rows` : columns ? `${columns} columns` : `a ${mode}`;
  return settled(arrange(ctx.board, ids, mode, { columns, lean }), `Put ${nameOf(ids, ctx.board, found.everything ? 'item' : found.kind)} in ${as}`, ids, ctx);
}
/** Everything, or a whole kind, goes by its numbers. Things named one by one keep the order they were said in. */
const inOrder = (found, ctx) => { const ids = found.ids.filter((id) => typeOf(ctx)(id) !== 'arrow'); return found.everything || found.kind ? byNumbers(ids, ctx) : ids; };
const KEYS = { number: (i) => i.n, name: (i) => (i.title || i.text || '').toLowerCase(), size: (i) => -i.w * i.h, kind: (i) => `${i.type} ${String(i.n).padStart(5, '0')}`, colour: (i) => `${i.color || '~'} ${String(i.n).padStart(5, '0')}`, age: (i) => i.createdAt || 0 };
/** "Sort them by name", "put everything in order". */
function sorted(cmd, ctx) {
  const m = cmd.match(/^(?:sort|order|arrange|organi[sz]e|put|line up|lay out|group)(?: up)?(?: (.+?))? (?:by|in)(?: the)?(?: (?:right|correct|proper))?(?: order(?: of|(?= by)))?(?: by)?(?: their)? (numbers?|numerical order|number(?:ed)? order|order|names?|titles?|alphabet(?:ical(?:ly)?)?(?: order)?|size|type|kind|colou?r|age|date|when (?:they|i) .+)$/i) || cmd.match(/^(?:sort|order|arrange)(?: (.+?))? (alphabetically)$/i);
  const found = m && who(m[1] || 'everything', ctx, { loose: 'all' }); const ids = found ? found.ids.filter((id) => ctx.board.items[id].n) : []; if (ids.length < 2) return null;
  const by = /name|title|alpha/i.test(m[2]) ? 'name' : /size/i.test(m[2]) ? 'size' : /type|kind/i.test(m[2]) ? 'kind' : /colou?r/i.test(m[2]) ? 'colour' : /age|date|when/i.test(m[2]) ? 'age' : 'number'; const key = (id) => KEYS[by](ctx.board.items[id]);
  const list = [...ids].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return settled(arrange(ctx.board, list, list.length > 3 ? 'grid' : 'row'), `Sorted ${nameOf(list, ctx.board, found.everything ? 'item' : found.kind)} by ${by}`, list, ctx);
}
const WHOLE = '(?:everything|it all|all|all of (?:it|this|them|the cards)|(?:the |this |my )?(?:whole )?(?:board|whiteboard|layout|canvas|screen|mess|cards|stuff)|things|this place)';
const LAID = `(?: (?:it|this|that|them|these|those|${WHOLE}))`;
const NICE = '(?:neat|neater|tidy|tidier|organi[sz]ed|orderly|clean|cleaner|cluttered|messy|crowded|readable|presentable|in order)';
const OVER = '(?:overlap(?:ping|s|ped)?|cover(?:ing)?(?: each other)?|on top of each other|touch(?:ing)?)';
const TIDY = [
  `(?:tidy|clean|organi[sz]e|arrange|neaten|straighten|sort|re[ -]?arrange|re[ -]?organi[sz]e|declutter|lay out)(?: up| out)?(?: ${WHOLE}|${LAID})?(?: up| out)?(?: neatly| nicely| evenly| better| properly| more| a bit)*`,
  '(?:auto ?-?(?:layout|arrange|tidy)|clean ?up|tidy ?up)',
  `(?:make|get|have|leave|(?:i(?:'?d)? |we )?(?:want|need|like))${LAID}(?: all)?(?: to)?(?: look| be| a bit| a little| much| more| less| really| all| nice and)* ${NICE}(?: again)?`,
  `(?:make|get|have)${LAID}(?: all)? look(?: a bit| a little| much| more| really)* (?:nice|nicer|good|better|pretty|prettier|great|beautiful|right|ok|okay)(?: again)?`,
  `(?:fix|sort out)(?: up)? (?:the |this |my )?(?:layout|board|mess|arrangement|spacing|overlaps?)`,
  `(?:this|it|the board|everything|that)(?:'?s| is| looks(?: like)?| got| has gotten| are)?(?: all| such| so| really| too| kind of| a bit)* (?:a (?:total |complete |big |real |bit of a )?mess|messy|cluttered|chaotic|all over the place|(?:un|dis)organi[sz]ed|crowded)`, "what(?:'s| is)? a mess",
  `(?:things|the cards|some things|some cards|they|everything|cards|the drawings)(?:'re| are| is| keeps?)?(?: all)? ${OVER}`, `(?:put|get)${LAID} (?:back )?(?:in its place|in their places|where (?:it|they) belongs?)`,
  '(?:make|get|have) (?:the |all the )?(?:spacing|gaps?|spaces?)(?: all)? (?:even|equal|the same|right)', '(?:even out|fix) (?:the )?(?:spacing|gaps?|spaces?)', `(?:stop|fix|un)(?: ?(?:the|all|any|${LAID.slice(4, -1)}))*(?: from)? ${OVER}`, `(?:make sure (?:that )?|i want )?(?:nothing|no cards|no things) (?:should |to |is |can )?(?:be )?${OVER}`, `(?:make sure (?:that )?)?(?:they|things|the cards|cards) (?:shouldn'?t|don'?t|do not|should not|aren'?t|are not) ${OVER}`, `(?:don'?t|do not) let (?:them|things|anything|the cards) ${OVER}`,
].map((f) => rx(`^${f}$`));
function tidyUp(cmd, ctx) {
  const by = cmd.match(rx(`^(?:group|sort|arrange|organi[sz]e|tidy(?: up)?|order|split|separate|lay out|put)(?: (?:all|the|my|these|${WHOLE}))*(?: (?:sessions?|cards?))?(?: up| in(?:to)? columns)?(?: by| by their) (state|status|project|repo)$`));
  if (!by && !TIDY.some((form) => form.test(cmd))) return null;
  const picked = (ctx.selection || []).map((id) => ctx.board.items[id]).filter((i) => i && i.type !== 'arrow');
  if (!by && picked.length && !rx(`\\b${WHOLE}\\b`).test(cmd) && /\b(?:it|this|that|them|these|those)\b/i.test(cmd)) {
    // How one drawing looks is for Claude. Several that are picked are tidied among themselves.
    if (picked.length === 1 && picked[0].type === 'visual' && / look /i.test(cmd)) return null;
    if (picked.length > 1) return inGrid(picked.map((i) => i.id), ctx);
  }
  return allTidy(ctx, by && /project|repo/i.test(by[1]) ? 'project' : 'state');
}
const inGrid = (ids, ctx) => settled(arrange(ctx.board, ids, 'grid'), `Tidied up ${nameOf(ids, ctx.board)}`, ids, ctx);
function allTidy(ctx, by = 'state') {
  const done = tidy(ctx.board, ctx.sessions, by);
  if (!done.ops.length) throw new Problem(done.say, 'info');
  if (done.ops.length > 500) throw new Problem('There is too much here to tidy in one go. Tidy part of it, for example "put all notes in a grid".');
  return change(done.ops, done.say, null, { fit: true });
}
const MORE = '(?: (?:evenly|nicely|more|further|a bit|a little|a lot|some more|a bit more|a little more|a little bit))*';
const SPREAD = [
  `(?:spread|space|distribute)(?: ?out)?(?: (.+?))?(?: all)?(?: out| apart)?${MORE}`, `(?:put|leave|give|add|make|i want|i need) (?:some |a bit |a little |a bit of |a little bit of )?(?:more )?(?:room|space)(?: (?:on the board|between (.+?)))?`, `(?:give|leave) (.+?) (?:some |a bit |a little |a bit of )?(?:more )?(?:room|space)(?: to breathe)?`,
  `(?:move|put|pull|push|get|bring) (.+?) (?:further |farther |a bit |more |a little )*apart${MORE}`, `(?:they|things|the cards|everything)(?:'re| are| is)? (?:all )?too close(?: together| to (?:each other|one another))?`,
].map((f) => rx(`^${f}$`));
/** "Spread them out", "give them more room": the layout stays, with more air in it. */
function spreadOut(cmd, ctx) {
  const m = !/^sp(?:read|ace)$/i.test(cmd) && SPREAD.map((form) => cmd.match(form)).find(Boolean); if (!m) return null; const what = m.slice(1).find(Boolean); if (what && /^(?:to|for|in|on)\b/i.test(what)) return null;
  const found = what && !rx(`^(?:${WHOLE}|each other|it)$`).test(what) ? who(what, ctx, { loose: 'all' }) : { ids: seen(ctx.board).map((i) => i.id), everything: true }; if (!found) return null;
  const ids = found.ids.filter((id) => typeOf(ctx)(id) !== 'arrow'); if (ids.length < 2) { if (!found.everything) return null; throw new Problem('Fewer than two things are on the board, so there is nothing to spread out', 'info'); }
  const done = spread(ctx.board, ids); if (!done) return found.everything ? allTidy(ctx) : inGrid(ids, ctx);
  return settled(done, `Spread out ${nameOf(ids, ctx.board, found.everything ? 'item' : found.kind)}`, ids, ctx, found.everything ? { fit: true } : {});
}
/** "Ungroup 3", "ungroup 1 and 5": the frame goes and what was in it stays. */
function ungroup(cmd, ctx) {
  const m = cmd.match(/^(?:ungroup|unframe|break up|split up|take apart|dissolve)(?: (.+))?$/i); if (!m) return null;
  const frames = seen(ctx.board).filter((i) => i.type === 'frame'); const found = m[1] ? who(m[1], ctx, { loose: 'all' }) : { ids: frames.map((i) => i.id) }; if (!found) return null;
  const gone = frames.filter((f) => found.ids.includes(f.id) || found.ids.some((id) => withContents(ctx.board, [f.id]).includes(id))).map((f) => f.id);
  if (!gone.length) { if (!/^un/i.test(cmd)) return null; throw new Problem(frames.length ? `${nameOf(found.ids, ctx.board)} ${found.ids.length > 1 ? 'are' : 'is'} not in a frame` : 'There is no frame on the board', 'info'); }
  return removed({ ids: gone }, ctx);
}

/** What the board cannot do. Saying so beats a picture of the request. */
function cannot(cmd, ctx) {
  if (/^(?:(?:go|make (?:it|this)|enter|exit|leave|switch to|open in) )?full ?-?screen(?: mode)?$/i.test(cmd)) throw new Problem('To fill the screen, press the green button at the top left of the window.', 'info');
  let m = cmd.match(/^(?:print|export|download|share|email|save) (?:(?:this|the|my) (?:board|whiteboard|page|canvas)|this|it|everything)(?: (?:as|to) (?:a |an )?(?:pdf|png|picture|image|file))?$/i); if (m) throw new Problem('The board cannot be printed or sent. A screenshot keeps a picture of it.', 'info');
  m = cmd.match(/^(?:lock|unlock|freeze|unfreeze) (?:down )?(.+?)(?: (?:down|in place))?$/i); if (m && who(m[1], ctx, { loose: 'all' })) throw new Problem('Things on the board cannot be locked. Every change can be undone.', 'info');
  return null;
}

/** In this order: the first rule that fits the whole sentence wins. What none of them is sure about is for Claude. */
export const changing = { free: [rename], cmd: [clearing, spreadOut, tidyUp, ungroup, connect, disconnect, reverse, measured, placed, stack, sorted, rows, edge, moveAmong, move, measure, resize, reshape, color, dash, duplicate, removing, cannot], late: [] };
