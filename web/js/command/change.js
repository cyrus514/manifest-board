// Rules that change what is already on the board: connect, move, resize, colour, rename, copy, remove, arrange. Pure, no DOM.
import { boundsOf, boxOf, DEFAULT_SIZE, newId } from '../shared/ops.js';
import { adder, change, SIDE, sideOf, SIDE_SAY } from './add.js';
import { clearing, removed, removing } from './clear.js';
import { arrange, frameBox, lookingAt, moveBy, putAt, putBeside, putBetween, putInto, putNear, sizeTo, spaceNear, spread, swapPlaces, tidy, toEdge, withContents } from './layout.js';
import { COLOR, colorOf, counted, leadingRefs, elsewhere, listed, named, nameOf, NUMBER, Problem, refs, refsOf, said, seen, wordToNumber } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
const SURE = { sounds: false }; // Where a wrong guess would lose something, sound-alikes are not read as numbers.
const NAMES = { names: true, loose: true }; // "twitch" will do for a card called that, and "it" when only one thing is there.
const who = (text, ctx, more) => refs(text, ctx, { ...NAMES, ...more });
const typeOf = (ctx) => (id) => ctx.board.items[id].type;
const itemsOf = (ids, ctx) => ids.map((id) => ctx.board.items[id]);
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
  const { patch, rest } = lineOptions(verb ? verb[1] : noun[3]);
  if (noun?.[1]) { const pre = lineOptions(`x with a ${noun[1].trim()} line`); Object.assign(patch, pre.patch); const c = noun[1].match(rx(COLOR)); if (c) patch.color = colorOf(c[0]).token; }
  const body = (/^point/i.test(cmd) ? rest.replace(/ (?:at|towards?) /i, ' to ') : rest).trim().replace(/^to (?=(?:this|it)$)/i, '');
  const pairs = pairsIn(body, ctx);
  if (!pairs) return null;
  const real = pairs.filter(([a, b]) => a !== b);
  if (!real.length) throw new Problem('Pick two different things to connect, for example "connect 3 to 5".');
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
  if (list.length < 2) throw new Problem('Say what to connect it to, for example "connect 3 to 5".');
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
  const m = cmd.match(rx(`^${MOVE} (.+?)(?: over| up| down| all the way)*(?: to| at| in| on| into| near)(?: the)?(?: very| far)? ${CORNER}(?: hand)?(?: (?:edge|side|corner|end))?(?: of (?:the |my |this )?(?:board|screen|page|canvas|view|everything|it all))?$`)) || cmd.match(rx(`^${MOVE} (.+?) (top|bottom|upper|lower)[ -](left|right)(?: corner)?$`)) || cmd.match(rx(`^${MOVE} (.+?) (?:all the way (?:to the )?|(?:to the )?far )(?:(up|down)|(left|right))$`)) || cmd.match(rx(`^${MOVE} (.+?) (?:(?:off )?to (?:the|one) side|out of the way|aside|(?:in|to|into) (?:a|the) corner|away from (?:everything(?: else)?|the (?:others|rest)|all the others))$`));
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
/** Between two others, where another one is, away from one, into a frame or out of it. */
function moveAmong(cmd, ctx) {
  let m = cmd.match(rx(`^${MOVE} (.+?) (?:right |just )?(?:in )?between (.+)$`));
  if (m) {
    const found = refsOf([m[1], m[2]], ctx, NAMES); if (!found) return null; const [what, two] = found; const ids = solidOnly(what.ids, ctx).filter((id) => !two.ids.includes(id));
    if (two.ids.length !== 2 || !ids.length) throw new Problem('Say what goes between which two, for example "move 1 between 2 and 3".');
    return settled(putBetween(ctx.board, ids, ...two.ids), `Put ${nameOf(ids, ctx.board, what.kind)} between ${nameOf(two.ids, ctx.board)}`, ids, ctx, { both: [...ids, ...two.ids] });
  }
  m = cmd.match(rx(`^${MOVE} (.+?) (?:to )?where (.+?)(?: (?:is|was|sits|are))?(?: now)?$`)); let found = m && refsOf([m[1], m[2]], ctx, NAMES);
  if (found) return swapped([...found[0].ids, ...found[1].ids], ctx);
  m = cmd.match(rx(`^${MOVE} (.+?) (?:further |farther |far )?away(?: from (.+))?$`)); found = m && refsOf([m[1], m[2]].filter(Boolean), ctx, NAMES);
  if (found) {
    const ids = solidOnly(found[0].ids, ctx).filter((id) => !found[1]?.ids.includes(id)); if (!ids.length) return null; const a = boundsOf(ctx.board, ids); const b = found[1] ? boundsOf(ctx.board, found[1].ids) : { x: a.x - 1, y: a.y, w: 0, h: a.h };
    const [dx, dy] = [a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2]; const by = Math.abs(dx) >= Math.abs(dy) ? [dx < 0 ? -480 : 480, 0] : [0, dy < 0 ? -480 : 480];
    return settled(moveBy(ctx.board, ids, ...by), `Moved ${nameOf(ids, ctx.board, found[0].kind)} away${found[1] ? ` from ${nameOf(found[1].ids, ctx.board)}` : ''}`, ids, ctx);
  }
  m = cmd.match(rx(`^(?:${MOVE}|take) (.+?) out(?: of)? (.+)$`)); let frame = m && frameIn(m[2], ctx); let what = frame && who(m[1], ctx);
  if (what) {
    const held = withContents(ctx.board, [frame]).filter((id) => id !== frame); const ids = solidOnly(what.ids, ctx).filter((id) => held.includes(id)); if (!ids.length) throw new Problem(`${nameOf(what.ids, ctx.board)} ${what.ids.length > 1 ? 'are' : 'is'} not in frame ${ctx.board.items[frame].n}`, 'info', what.ids);
    return settled(putBeside(ctx.board, ids, [frame], 'next'), `Moved ${nameOf(ids, ctx.board, what.kind)} out of frame ${ctx.board.items[frame].n}`, ids, ctx);
  }
  // "Add text to the frame" is about new words.
  m = !/^add (?:text|words|titles?|notes?|box(?:es)?|circles?|diamonds?|shapes?|arrows?|lines?|charts?|images?|pictures?) /i.test(cmd) && cmd.match(rx(`^(?:${MOVE}|add) (.+?) (?:in|into|inside|inside of|within|to) (.+)$`)); frame = m && frameIn(m[2], ctx); what = frame && who(m[1], ctx);
  if (!what || withContents(ctx.board, what.ids).includes(frame)) return null;
  const held = withContents(ctx.board, [frame]); const all = solidOnly(what.ids, ctx); const ids = all.filter((id) => !held.includes(id)); if (!all.length) return null; const { n } = ctx.board.items[frame];
  if (!ids.length) throw new Problem(`${nameOf(all, ctx.board)} ${all.length > 1 ? 'are' : 'is'} already in frame ${n}`, 'info', all);
  return settled(putInto(ctx.board, ids, frame), `Moved ${nameOf(ids, ctx.board, what.kind)} into frame ${n}`, ids, ctx, { both: [...ids, frame] });
}
function swapped(ids, ctx) {
  const list = [...new Set(solidOnly(ids, ctx))]; if (list.length !== 2) throw new Problem('Say two things to swap, for example "swap 1 and 2".');
  return settled(swapPlaces(ctx.board, ...list), `Swapped ${nameOf(list, ctx.board)}`, list, ctx);
}
/** Beside something: `side` is left, right, above, below or next. */
function besides(what, target, side, ctx) {
  const ids = solidOnly(what.ids, ctx).filter((id) => !target.ids.includes(id));
  if (!ids.length) throw new Problem('Say two different things, for example "move 3 next to 5".');
  if (withContents(ctx.board, ids).some((id) => target.ids.includes(id))) throw new Problem(`${nameOf(target.ids, ctx.board)} is inside ${nameOf(ids, ctx.board)}, so they move together`, 'info');
  return settled(putBeside(ctx.board, ids, target.ids, side), `Moved ${nameOf(ids, ctx.board, what.kind)} ${SIDE_SAY[side]} ${nameOf(target.ids, ctx.board)}`, ids, ctx, { both: [...ids, ...target.ids] });
}
function move(cmd, ctx) {
  let m = cmd.match(rx(`^${MOVE} (.+?) (?:over )?(?:to |on )?the other side(?: of (.+))?$`)); const across = m && refsOf([m[1], m[2] || (ctx.selection.length === 2 ? 'both' : '')], ctx, NAMES);
  if (across && !across[1].everything) {
    const [a, b] = across.map((found) => boundsOf(ctx.board, found.ids)); const [dx, dy] = [a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2];
    return besides(...across, Math.abs(dx) >= Math.abs(dy) ? (dx < 0 ? 'right' : 'left') : dy < 0 ? 'below' : 'above', ctx);
  }
  m = cmd.match(rx(`^${MOVE} (.+?) (${SIDE}) (.+)$`)) || cmd.match(rx(`^${MOVE} (.+?) (over to|to|by) (.+)$`));
  if (m) {
    const plain = /^(?:over to|to|by)$/i.test(m[2]);
    // "Move my tasks to Notion" is about the app, so a bare "to" needs a number, or a word such as "the twitch one".
    const [what, target] = ((!plain || /\d|\bcard|note|number|\bone\b|chart|drawing/i.test(m[3]) || /^#?\d/.test(m[1]) || rx(`^${NUMBER}$`).test(m[3])) && refsOf([m[1], m[3]], ctx, NAMES)) || [];
    if (target && !target.everything) return besides(what, target, plain ? 'next' : sideOf(m[2]), ctx);
  }
  m = cmd.match(rx(`^(${MOVE}) (.+?)(?: (${FAR_FIRST}))?(?: over)?(?: to the| to| towards? the)? (left|right|up|down|upwards?|downwards?|leftwards?|rightwards?|higher|lower)(?:(?: and)?(?: to the| to)? (left|right|up|down))?(?: (${HOW_FAR}))?$`));
  if (m) {
    const what = who(m[2], ctx); if (!what) return null;
    const far = distance(m[3] || m[6], m[1]); const ways = [m[4], m[5]].filter(Boolean).map((w) => w.toLowerCase().replace(/wards?$/, '').replace('higher', 'up').replace('lower', 'down'));
    const [dx, dy] = ways.map((w) => ({ left: [-far, 0], right: [far, 0], up: [0, -far], down: [0, far] })[w]).reduce((a, b) => [a[0] + b[0], a[1] + b[1]]);
    const ids = what.ids.filter((id) => typeOf(ctx)(id) !== 'arrow'); if (!ids.length) return null;
    return settled(moveBy(ctx.board, ids, dx, dy), `Moved ${nameOf(ids, ctx.board, what.kind)} ${ways.join(' and ')}`, ids, ctx);
  }
  m = cmd.match(rx(`^(?:${MOVE}|cent(?:er|re)) (.+?)(?: over| back)? (?:here|to me|(?:to|in|into|at) the (middle|cent(?:er|re))(?: of (?:the |my )?(?:screen|view|board|page))?|into view|in view|on (?:the |my )?screen|on ?screen|front and cent(?:er|re))$`));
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
  m = cmd.match(rx(`^${MOVE} (.+?) (?:(?:right |just )?(behind|after|in back of)|(?:right |just )?(?:in front of|before|ahead of)) (.+)$`)); const two = m && refsOf([m[1], m[3]], ctx, NAMES); if (!two || two[1].everything) return null;
  // Side by side, one is "behind" the other in reading order.
  const ids = solidOnly(two[0].ids, ctx).filter((id) => !two[1].ids.includes(id)); if (!ids.length || !piled(ids, ctx, two[1].ids)) return besides(...two, m[2] ? 'right' : 'left', ctx);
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
const MIN = { session: [300, 200], agent: [220, 120], note: [120, 72], text: [48, 24], shape: [48, 36], visual: [300, 220], image: [48, 48], video: [320, 223], frame: [160, 120] };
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
/** Kept to what the thing can be. A frame stays as large as what is in it. */
function fitted(item, patch, ctx) {
  let [minW, minH] = MIN[item.type]; const held = item.type === 'frame' ? withContents(ctx.board, [item.id]).filter((id) => id !== item.id) : [];
  if (held.length) { const need = frameBox(ctx.board, held); minW = Math.max(minW, need.x + need.w - item.x); minH = Math.max(minH, need.y + need.h - item.y); }
  return { ...(patch.w && { w: Math.round(Math.min(4000, Math.max(minW, patch.w))) }), ...(patch.h && { h: Math.round(Math.min(4000, Math.max(minH, patch.h))) }) };
}
const sized = (ids, ctx) => itemsOf(ids, ctx).filter((i) => i.type !== 'arrow' && i.type !== 'ink');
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
    const both = item.type === 'image' || item.type === 'video'; const patch = fitted(item, { ...((wide || both) && { w: item.w * by }), ...((high || both) && { h: item.h * by }) }, ctx);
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
/** "The same size as 5", "as wide as 5", "all the same size", "600 by 400", "600 wide". */
function measure(cmd, ctx) {
  let m = cmd.match(/^(?:resize|make|set|size)(?: the size of)? (.+?)(?: to)?(?: be)? (\d{2,4}) ?(?:px|pixels?)? ?(?:by|x|×) ?(\d{2,4})(?: ?(?:px|pixels?))?$/i); let found = m && who(m[1], ctx);
  if (found) return resized(sized(found.ids, ctx).map((i) => [i, fitted(i, { w: Number(m[2]), h: Number(m[3]) }, ctx)]), ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${m[2]} by ${m[3]}`, found.ids) || null;
  m = cmd.match(/^(?:resize|make|set) (.+?)(?: to)?(?: be)? (?<px>\d{2,4}) ?(?:px|pixels?)? (?<way>wide|tall|high)$/i) || cmd.match(/^(?:make|set|change) the (?<way>width|height) of (.+?)(?: to)?(?: be)? (?<px>\d{2,4})(?: ?(?:px|pixels?))?$/i); found = m && who(m.find((x, i) => i && x !== m.groups.px && x !== m.groups.way), ctx);
  if (found) { const k = /^wid/i.test(m.groups.way) ? 'w' : 'h'; const done = resized(sized(found.ids, ctx).map((i) => [i, fitted(i, { [k]: Number(m.groups.px) }, ctx)]), ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${m.groups.px} ${k === 'w' ? 'wide' : 'tall'}`, found.ids); if (done) return done; }
  m = cmd.match(/^(?:make|set|put|get|change) (.+?) (?:back )?(?:to |at )?(?:the |its |their )?(?:normal|default|original|regular|standard|usual) size(?: again)?$/i) || cmd.match(/^reset (?:the )?size of (.+)$/i) || cmd.match(/^reset (.+?)(?:'s)? size$/i); found = m && who(m[1], ctx);
  if (found) { const name = nameOf(found.ids, ctx.board, found.kind); const back = resized(sized(found.ids, ctx).map((i) => [i, fitted(i, DEFAULT_SIZE[i.type] || {}, ctx)]), ctx, `Gave ${name} the normal size`, found.ids); if (back) return back; throw new Problem(`${name} already ${found.ids.length > 1 ? 'have' : 'has'} the normal size`, 'info', found.ids); }
  m = cmd.match(/^scale (.+?) (?:to|by) (\d{1,3}(?:\.\d+)?) ?(%|percent|times|x)?$/i); found = m && who(m[1], ctx); const by = found && Math.min(8, Math.max(0.1, Number(m[2]) / (/%|per/i.test(m[3] || '') ? 100 : 1)));
  if (found && !found.everything) { const done = resized(sized(found.ids, ctx).map((i) => [i, fitted(i, { w: i.w * by, h: i.h * by }, ctx)]), ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${by < 1 ? 'smaller' : 'bigger'}`, found.ids); if (done) return done; }
  m = cmd.match(/^(?:make|set|resize|change|get|have|size)(?: the size of)? (.+?)(?: to)?(?: be)?(?: all| both)? (?:(?:(?:exactly |about |roughly )?the )?same (size|width|height)(?: as)?|as (big|large|small|wide|tall)(?: as)?|the (size|width|height) of|(match))(?: (?:the size of )?(.+))?$/i);
  if (!m || (!m[6] && !m[2] && !m[5])) return null;
  const all = refsOf([m[1], m[6]].filter(Boolean), ctx, { ...NAMES, loose: 'all' }); if (!all) return null; const [what, like] = all;
  // Everything alike is about the things in the frames, not about the frames.
  const items = sized(what.ids, ctx).filter((i) => !what.everything || !['frame', 'text'].includes(i.type));
  if (like ? like.ids.length !== 1 || !sized(like.ids, ctx).length : items.length < 2) throw new Problem(like ? 'Say one thing to take the size from, for example "make 1 the same size as 2".' : 'Say what it should be as big as, for example "make 1 the same size as 2".');
  const model = like ? ctx.board.items[like.ids[0]] : items.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)); const how = (m[2] || m[3] || m[4] || '').toLowerCase();
  const patches = items.filter((i) => i !== model).map((i) => [i, fitted(i, { ...(!/height|tall/.test(how) && { w: model.w }), ...(!/wid/.test(how) && { h: model.h }) }, ctx)]); const ids = items.map((i) => i.id); const name = nameOf(items.filter((i) => !like || i !== model).map((i) => i.id), ctx.board, what.everything ? 'item' : what.kind);
  const as = /wid/.test(how) ? 'width' : /height|tall/.test(how) ? 'height' : 'size'; const done = patches.length && resized(patches, ctx, `Made ${name} the same ${as}${like ? ` as ${nameOf([model.id], ctx.board)}` : ''}`, ids);
  if (!done) throw new Problem(`${like ? `${name} already ${items.length > 1 ? 'have' : 'has'}` : 'They already have'} the same ${as}`, 'info', ids);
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
    if (fits.length) throw new Problem(`${fits.length} things fit "${words.slice(0, n).join(' ')}": ${listed(fits.map((i) => i.n))}. Say the number you mean.`);
  }
  return null;
}
const FIELD = { note: 'text', text: 'text', shape: 'text', arrow: 'label', visual: 'title', image: 'title', video: 'title', frame: 'title' };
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
  if (!text) throw new Problem('Say the new words, for example "rename 3 to Launch plan".');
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
  if (ids.length < 2) { if (/^(?:tidy|clean|organi[sz]e|arrange|sort|order|make|get|have)/i.test(cmd) && !/\d/.test(cmd)) return null; throw new Problem('Say at least two things, for example "put 3, 4 and 5 in a row".'); }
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

/* ---- Asking for the rest ---- */
const ASK = {
  where: (n, other) => `Say where, for example "move ${n} ${other ? `next to ${other}" or "move ${n} up` : 'left'}".`, how: (n, other) => `Say how, for example "make ${n} bigger"${other ? ` or "make ${n} the same size as ${other}"` : ''}.`, name: (n) => `Say the new name, for example "rename ${n} to Plans".`,
  swap: (n, other) => `Say what to swap it with, for example "swap ${n} and ${other || 2}".`, colour: (n) => `Say the colour, for example "colour ${n} red".`, line: (n, other) => `Say at least two things, for example "line up ${n} and ${other || 2}".`,
};
const ask = (which, ids, ctx) => { const items = seen(ctx.board).filter((i) => i.n).sort((a, b) => a.n - b.n); const n = ctx.board.items[ids[0]]?.n || items[0]?.n || 1; return new Problem(ASK[which](n, items.find((i) => i.n !== n)?.n), 'problem', ids); };
const SHOVE = '(?:move|shift|slide|drag|shove|scoot|nudge|bump|push|pull)';
const OPEN_END = [
  ['name', /^(?:rename|re-?label|re-?title) (.+)$/i], ['name', /^(?:change|edit|update) (?:the )?(?:name|title) (?:of|on) (.+)$/i], ['name', /^give (.+?) (?:a|another) (?:(?:new|different|better) )?(?:name|title)$/i], ['how', /^(?:resize|rescale) (.+)$/i], ['how', /^(?:change|adjust) the size of (.+)$/i],
  ['colour', /^(?:recolou?r|colou?r|paint) (.+)$/i], ['colour', /^(?:change|edit) the colou?r of (.+)$/i], ['colour', /^give (.+?) (?:a|another) (?:(?:new|different) )?colou?r$/i], ['swap', /^swap (.+)$/i], ['line', /^(?:align|line up) (.+)$/i],
  ['where', rx(`^${SHOVE} (.+?)(?:(?: over| around| somewhere(?: else)?| elsewhere| a (?:little )?bit| a little))*$`)],
];
/** A command that stops too early is asked about here: Claude could only guess at it. */
function unfinished(cmd, ctx) {
  if (/^(?:(?:do (?:it|that)|try) again|again|once more|(?:(?:a (?:little )?bit|a little|a lot|even|some) )?more(?: of (?:that|it))?|keep going)$/i.test(cmd)) { const n = Math.min(...seen(ctx.board).map((i) => i.n || 1e6)); throw new Problem(`Say it in full, for example "make ${n < 1e6 ? n : 1} bigger" or "zoom in".`); }
  for (const [which, form] of OPEN_END) { const m = cmd.match(form); const found = m && who(m[1], ctx, { loose: 'all' }); if (found && !(which === 'colour' && found.ids.every((id) => typeOf(ctx)(id) === 'visual'))) throw ask(which, found.ids, ctx); }
  return null;
}
/** What should move is plain and where to is not. Making one thing into another, or taking it to an app, is for Claude. */
function stuck(cmd, ctx) {
  const m = cmd.match(rx(`^(?:${SHOVE}|(?:put|place)(?= .+ (?:first|last|over|somewhere|at the (?:start|end|front|back|beginning)|in (?:the )?(?:way|place|position))\\b)) (.+)$`)); if (!m || m[1].split(' ').length > 12 || elsewhere(cmd, ctx.sources) || /\b(?:in ?to|as|in|to|on ?to|with|from|by) (?:an?|one|another|my|your|our)\b/i.test(m[1])) return null;
  const words = m[1].split(' ');
  for (let n = words.length - 1; n > 0; n -= 1) {
    let found = null; try { found = who(words.slice(0, n).join(' '), ctx, { sounds: false }); } catch (error) { if (!(error instanceof Problem)) throw error; }
    if (found?.ids.length && !found.everything && !/^(?:of|in|on|from)\b/i.test(words[n])) throw ask('where', found.ids, ctx);
  }
  return null;
}
/** What the board cannot do. Saying so beats a picture of the request. */
function cannot(cmd, ctx) {
  if (/^(?:(?:go|make (?:it|this)|enter|exit|leave|switch to|open in) )?full ?-?screen(?: mode)?$/i.test(cmd)) throw new Problem('To fill the screen, press the green button at the top left of the window.', 'info');
  let m = cmd.match(/^(?:print|export|download|share|email|save) (?:(?:this|the|my) (?:board|whiteboard|page|canvas)|this|it|everything)(?: (?:as|to) (?:a |an )?(?:pdf|png|picture|image|file))?$/i); if (m) throw new Problem('The board cannot be printed or sent. A screenshot keeps a picture of it.', 'info');
  m = cmd.match(/^(?:lock|unlock|freeze|unfreeze) (?:down )?(.+?)(?: (?:down|in place))?$/i); if (m && who(m[1], ctx, { loose: 'all' })) throw new Problem('Things on the board cannot be locked. Every change can be undone.', 'info');
  return null;
}

/** In this order: the first rule that fits the whole sentence wins. `late` is asked when nothing else, however it was read, made sense. */
export const changing = { free: [rename], cmd: [clearing, spreadOut, tidyUp, ungroup, connect, disconnect, reverse, stack, sorted, rows, edge, moveAmong, move, measure, resize, reshape, color, dash, duplicate, removing, cannot, unfinished], late: [stuck] };
