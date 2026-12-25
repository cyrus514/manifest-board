// Rules that change what is already on the board: connect, move, resize, colour, rename, copy, remove, arrange. Pure, no DOM.
import { boundsOf, boxOf, newId } from '../shared/ops.js';
import { adder, change, SIDE, sideOf, SIDE_SAY } from './add.js';
import { clearing, removed, removing } from './clear.js';
import { arrange, beside, frameBox, gapBetween, lookingAt, moveOps, roomFor, spaceNear, tidy, toEdge, withContents } from './layout.js';
import { COLOR, colorOf, counted, leadingRefs, listed, nameOf, NUMBER, Problem, refs, refsOf, said, seen, wordToNumber } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
const SURE = { sounds: false }; // Where a wrong guess would lose something, sound-alikes are not read as numbers.
const NAMES = { names: true, loose: true }; // "twitch" will do for a card called that, and "it" when only one thing is there.
const who = (text, ctx, more) => refs(text, ctx, { ...NAMES, ...more });
const typeOf = (ctx) => (id) => ctx.board.items[id].type;
const itemsOf = (ids, ctx) => ids.map((id) => ctx.board.items[id]);
const solidOnly = (ids, ctx) => ids.filter((id) => !['arrow', 'ink'].includes(typeOf(ctx)(id)));

/* ---- Connect ---- */
const LABEL = '(?:labell?ed(?: as)?|label(?:l?ing)? it|with (?:the |a )?label|called|saying|that says)';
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
  const noun = !verb && cmd.match(rx(`^(?:(?:add|draw|make|put|create) )?(?:an? |the |another )?((?:(?:${COLOR}|dashed|dotted|solid) )*)(?:arrow|line|connection|link|connector)s? (?:that goes |going )?(from|between) (.+)$`));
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
  if (!ops.length) throw new Problem(`Already connected: ${what}`, 'info');
  return change(ops, `Connected ${what}${patch.label ? `, labelled "${patch.label}"` : ''}`, [...new Set(real.flat())]);
}
function pairsIn(text, ctx) {
  const all = (parts) => refsOf(parts, ctx, ONE)?.map((found) => solidOnly(found.ids, ctx)); const get = (part) => all([part])?.[0];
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
    const ends = all([left, right]); if (ends) return ends[0].flatMap((x) => ends[1].map((y) => [x, y]));
  }
  const list = get(text.replace(/ together$/i, ''));
  if (!list) return null;
  if (list.length < 2) throw new Problem('Say what to connect it to, for example "connect 3 to 5".');
  return list.slice(1).map((id, i) => [list[i], id]);
}

function disconnect(cmd, ctx) {
  let m = cmd.match(/^(?:disconnect|unlink|unconnect|detach) (.+?)(?:,? (?:and|from|to|with) (.+))?$/i);
  if (!m) m = cmd.match(/^(?:remove|delete|erase|cut|clear|break|take away) (?:the |all |all the |any )?(?:arrows?|lines?|connections?|links?) (?:between|from|joining) (.+?),? (?:and|to) (.+)$/i);
  if (!m) m = cmd.match(/^(?:remove|delete|erase|cut|clear|break|take away) (?:the |all |all the |any )?(?:arrows?|lines?|connections?|links?) (?:on|to|of|from|at) (.+)$/i);
  if (!m) return null;
  const arrows = seen(ctx.board).filter((i) => i.type === 'arrow');
  const found = refsOf([m[1], m[2]].filter(Boolean), ctx, { ...NAMES, ...SURE }); if (!found) return null; const [a, b] = found;
  const all = [...new Set([...a.ids, ...(b ? b.ids : [])])];
  const ends = (i) => [i.from.id, i.to.id];
  const gone = arrows.filter((i) => (b ? ends(i).every((e) => all.includes(e)) && ends(i).some((e) => a.ids.includes(e)) && ends(i).some((e) => b.ids.includes(e)) : ends(i).some((e) => all.includes(e))));
  if (!gone.length) throw new Problem(b ? `${nameOf(all, ctx.board)} are not connected` : `Nothing is connected to ${nameOf(all, ctx.board)}`);
  return change([{ op: 'remove', ids: gone.map((i) => i.id) }], b ? `Disconnected ${nameOf(all, ctx.board)}` : `Removed ${counted(gone.length, 'arrow')} on ${nameOf(all, ctx.board)}`, all);
}

/* ---- Move ---- */
const MOVE = '(?:move|put|place|bring|shift|slide|drag|position|set|pull|push|stick|get|have|send|throw|drop|stand|sit)';
const HOW_FAR = `(?:(?:just |over )?(?:a (?:little |tiny |wee )?bit(?: more)?|a (?:little|touch|tad|lot|smidge|notch|hair)(?: more)?|slightly|some more|more|further|farther|far|way|much|a long way|(?:by )?\\d{1,4} ?(?:px|pixels?)?))`;
function distance(text) {
  if (!text) return 160;
  const px = text.match(/\d+/); if (px) return Number(px[0]);
  return /bit|little|slight|touch|tad|smidge|notch|hair/i.test(text) ? 40 : /lot|far|way|much/i.test(text) ? 480 : 160;
}
const CORNER = '(?:(top|bottom|upper|lower)(?:[ -](?:most )?(left|right))?|(?:far )?(left|right)(?:[ -](top|bottom))?)';
/** "To the top", "in the bottom left corner", "to the far right", "out of the way": past everything else. A plain "to the left" is a nudge. */
function edge(cmd, ctx) {
  const m = cmd.match(rx(`^${MOVE} (.+?)(?: over| up| down| all the way)*(?: to| at| in| on| into| near)(?: the)?(?: very| far)? ${CORNER}(?: hand)?(?: (?:edge|side|corner|end))?(?: of (?:the |my |this )?(?:board|screen|page|canvas|view|everything|it all))?$`)) || cmd.match(rx(`^${MOVE} (.+?) (?:all the way (?:to the )?|(?:to the )?far )(?:(up|down)|(left|right))$`)) || cmd.match(rx(`^${MOVE} (.+?) (?:(?:off )?to (?:the|one) side|out of the way|aside|(?:in|to) (?:a|the) corner)$`));
  if (!m) return null;
  const side = (m[3] || m[4] || '').toLowerCase(); const up = { top: 'top', upper: 'top', up: 'top', bottom: 'bottom', lower: 'bottom', down: 'bottom' }[(m[2] || m[5] || '').toLowerCase()];
  if (side && !up && !/ (?:far|all the way|edge|side|corner|end|very)\b|\b(?:at|in|on|into|near) (?:the )?(?:left|right)\b/i.test(cmd)) return null;
  const what = who(m[1], ctx); if (!what) return null;
  const ids = solidOnly(what.ids, ctx); const by = ids.length && toEdge(ctx.board, ids, side || (up ? '' : 'right'), up); if (!by) throw new Problem('There is nothing else on the board to move it past', 'info');
  return moved(moveOps(ctx.board, ids, ...by), `Moved ${nameOf(ids, ctx.board, what.kind)} ${up || side ? `to the ${[up, side].filter(Boolean).join(' ')}` : 'out of the way'}`, ids);
}
/** Between two others, where another one is, away from one, into a frame or out of it. */
function moveAmong(cmd, ctx) {
  let m = cmd.match(rx(`^${MOVE} (.+?) (?:right |just )?(?:in )?between (.+)$`));
  if (m) {
    const found = refsOf([m[1], m[2]], ctx, NAMES); if (!found) return null; const [what, two] = found; const ids = solidOnly(what.ids, ctx).filter((id) => !two.ids.includes(id));
    if (two.ids.length !== 2 || !ids.length) throw new Problem('Say what goes between which two, for example "move 1 between 2 and 3".');
    const at = gapBetween(ctx.board, ids, ...two.ids); const say = `Put ${nameOf(ids, ctx.board, what.kind)} between ${nameOf(two.ids, ctx.board)}`;
    return at.by ? moved(moveOps(ctx.board, ids, ...at.by), say, ids) : moved(arrange(ctx.board, [at.first, ...ids, at.last], at.across ? 'row' : 'column').ops, say, [at.first, ...ids, at.last]);
  }
  m = cmd.match(rx(`^${MOVE} (.+?) (?:to )?where (.+?)(?: (?:is|was|sits|are))?(?: now)?$`)); let found = m && refsOf([m[1], m[2]], ctx, NAMES);
  if (found) return swapped([...found[0].ids, ...found[1].ids], ctx);
  m = cmd.match(rx(`^${MOVE} (.+?) (?:further |farther |far )?away(?: from (.+))?$`)); found = m && refsOf([m[1], m[2]].filter(Boolean), ctx, NAMES);
  if (found) {
    const ids = solidOnly(found[0].ids, ctx).filter((id) => !found[1]?.ids.includes(id)); if (!ids.length) return null; const a = boundsOf(ctx.board, ids); const b = found[1] ? boundsOf(ctx.board, found[1].ids) : { x: a.x - 1, y: a.y, w: 0, h: a.h };
    const [dx, dy] = [a.x + a.w / 2 - b.x - b.w / 2, a.y + a.h / 2 - b.y - b.h / 2]; const by = Math.abs(dx) >= Math.abs(dy) ? [dx < 0 ? -480 : 480, 0] : [0, dy < 0 ? -480 : 480];
    return moved(moveOps(ctx.board, ids, ...by), `Moved ${nameOf(ids, ctx.board, found[0].kind)} away${found[1] ? ` from ${nameOf(found[1].ids, ctx.board)}` : ''}`, ids);
  }
  m = cmd.match(rx(`^(?:${MOVE}|take) (.+?) out(?: of)? (.+)$`)); found = m && refsOf([m[1], m[2]], ctx, NAMES);
  if (found && typeOf(ctx)(found[1].ids[0]) === 'frame') {
    const ids = solidOnly(found[0].ids, ctx); const frame = found[1].ids[0]; const from = boundsOf(ctx.board, ids); const at = beside(ctx.board, from, boundsOf(ctx.board, withContents(ctx.board, [frame])), 'right', ids);
    return moved(moveOps(ctx.board, ids, at.x - from.x, at.y - from.y), `Moved ${nameOf(ids, ctx.board, found[0].kind)} out of ${nameOf([frame], ctx.board)}`, ids);
  }
  m = cmd.match(rx(`^(?:${MOVE}|add) (.+?) (?:in|into|inside|inside of|to) ((?:the |that )?(?:.+ )?(?:frame|group)(?: .+)?|#?${NUMBER})$`)); found = m && refsOf([m[1], m[2]], ctx, NAMES);
  if (!found || found[1].ids.length !== 1 || typeOf(ctx)(found[1].ids[0]) !== 'frame') return null;
  const frame = ctx.board.items[found[1].ids[0]]; const ids = solidOnly(found[0].ids, ctx).filter((id) => id !== frame.id); if (!ids.length) return null;
  const inside = withContents(ctx.board, [frame.id]).filter((id) => id !== frame.id && !ids.includes(id)); const from = boundsOf(ctx.board, ids);
  const at = inside.length ? beside(ctx.board, from, boundsOf(ctx.board, inside), 'right', ids) : { x: frame.x + 40, y: frame.y + 64 }; const need = frameBox({ items: Object.fromEntries([...inside.map((id) => [id, ctx.board.items[id]]), ['new', { type: 'note', ...from, ...at }]]), order: [...inside, 'new'] }, [...inside, 'new']);
  const [x, y] = [Math.min(frame.x, need.x), Math.min(frame.y, need.y)]; const box = { x, y, w: Math.max(frame.x + frame.w, need.x + need.w) - x, h: Math.max(frame.y + frame.h, need.y + need.h) - y };
  return change([...moveOps(ctx.board, ids, at.x - from.x, at.y - from.y), { op: 'update', id: frame.id, patch: box }], `Moved ${nameOf(ids, ctx.board, found[0].kind)} into frame ${frame.n}`, [frame.id]);
}
function swapped(ids, ctx) {
  const list = [...new Set(solidOnly(ids, ctx))]; if (list.length !== 2) throw new Problem('Say two things to swap, for example "swap 1 and 2".');
  const [a, b] = list.map((id) => boxOf(ctx.board, ctx.board.items[id]));
  const by = [Math.round(b.x + b.w / 2 - a.x - a.w / 2), Math.round(b.y + b.h / 2 - a.y - a.h / 2)];
  return moved([...moveOps(ctx.board, [list[0]], ...by), ...moveOps(ctx.board, [list[1]], -by[0], -by[1])], `Swapped ${nameOf(list, ctx.board)}`, list);
}
function move(cmd, ctx) {
  let m = cmd.match(rx(`^${MOVE} (.+?) (${SIDE}) (.+)$`)) || cmd.match(rx(`^${MOVE} (.+?) (over to|to|by) (.+)$`));
  if (m) {
    const plain = /^(?:over to|to|by)$/i.test(m[2]);
    // "Move my tasks to Notion" is about the app, so a bare "to" needs a number, or a word such as "the twitch one".
    const [what, target] = ((!plain || /\d|\bcard|note|number|\bone\b|chart|drawing/i.test(m[3]) || rx(`^${NUMBER}$`).test(m[3])) && refsOf([m[1], m[3]], ctx, NAMES)) || [];
    if (target && !target.everything) {
      const ids = solidOnly(what.ids, ctx).filter((id) => !target.ids.includes(id));
      if (!ids.length) throw new Problem('Say two different things, for example "move 3 next to 5".');
      const side = plain ? 'next' : sideOf(m[2]);
      const from = boundsOf(ctx.board, ids); const at = beside(ctx.board, from, boundsOf(ctx.board, target.ids), side, ids);
      return moved(moveOps(ctx.board, ids, at.x - from.x, at.y - from.y), `Moved ${nameOf(ids, ctx.board, what.kind)} ${SIDE_SAY[side]} ${nameOf(target.ids, ctx.board)}`, ids);
    }
  }
  m = cmd.match(rx(`^(?:nudge|bump|scoot|${MOVE}) (.+?)(?: (${HOW_FAR}))?(?: over)?(?: to the| to| towards? the)? (left|right|up|down|upwards?|downwards?|leftwards?|rightwards?|higher|lower)(?: (${HOW_FAR}))?$`));
  if (m) {
    const what = who(m[1], ctx); if (!what) return null;
    const far = distance(m[2] || m[4]); const way = m[3].toLowerCase().replace(/wards?$/, '').replace('higher', 'up').replace('lower', 'down');
    const [dx, dy] = { left: [-far, 0], right: [far, 0], up: [0, -far], down: [0, far] }[way];
    const ids = what.ids.filter((id) => typeOf(ctx)(id) !== 'arrow');
    return moved(moveOps(ctx.board, ids, dx, dy), `Moved ${nameOf(ids, ctx.board, what.kind)} ${way}`, ids);
  }
  m = cmd.match(rx(`^(?:${MOVE}|cent(?:er|re)) (.+?)(?: over| back)? (?:here|(?:to|in|into|at) the (?:middle|cent(?:er|re))(?: of (?:the |my )?(?:screen|view|board|page))?|into view|in view|on (?:the |my )?screen|on ?screen|front and cent(?:er|re))$`));
  if (m) {
    const what = who(m[1], ctx); if (!what) return null;
    const ids = solidOnly(what.ids, ctx); const from = boundsOf(ctx.board, ids); const at = spaceNear(ctx.board, from.w, from.h, lookingAt(ctx), ids);
    return moved(moveOps(ctx.board, ids, at.x - from.x, at.y - from.y), `Moved ${nameOf(ids, ctx.board, what.kind)} here`, ids);
  }
  m = cmd.match(/^(?:swap|switch|exchange|trade|flip)(?: the)?(?: (?:places|positions?|spots?)(?: of| for| between)?)? (.+?)(?: around| over|(?: their)? (?:places|positions?|spots?))?$/i);
  const pair = m && who(m[1].replace(/ (?:with|for) /i, ' and '), ctx); if (pair) return swapped(pair.ids, ctx);
  return null;
}
function moved(ops, say, ids) {
  if (!ops.length) throw new Problem('It is already there', 'info');
  return change(ops, say, ids);
}

function stack(cmd, ctx) {
  // "Bring 3 back" is about something that went away, and "to the top" is a place.
  const m = cmd.match(/^(?:bring|move|send|put|push|get|have) (.+?) (?:(?:to|in|at) (?:the )?(?:very )?(front|back)|(on top(?: of (?:everything|the rest|the others))?|behind(?: everything(?: else)?)?|in front(?: of (?:everything|the rest|the others))?|forwards?|backwards?))$/i) || cmd.match(/^(?:send|push) (.+?) (back)$/i);
  const what = m && who(m[1], ctx); if (!what) return null;
  const back = /back|behind/i.test(m[2] || m[3]);
  const ids = seen(ctx.board).map((i) => i.id).filter((id) => what.ids.includes(id));
  return change((back ? [...ids].reverse() : ids).map((id) => ({ op: 'order', id, to: back ? 'back' : 'front' })), `${back ? 'Sent' : 'Brought'} ${nameOf(ids, ctx.board, what.kind)} to the ${back ? 'back' : 'front'}`, ids);
}

/* ---- Size ---- */
const MIN = { session: [300, 200], agent: [220, 120], note: [120, 72], text: [48, 24], shape: [48, 36], visual: [300, 220], image: [48, 48], frame: [160, 120] };
const SIZES = ['s', 'm', 'l', 'xl'];
const AMOUNT = '(?:a (?:(?:little |tiny |wee )?bit|little|touch|tad|whole lot|lot|ton)|slightly|some|somewhat|(?:so |very |much |way |far )*(?:much|way|far)|even|still|again|(?:twice|two times|three times|four times|half) as|(?:two|three|four|[2-9]) times|(?:by )?\\d{1,3} ?(?:%|percent)|(?:by )?(?:half|double))';
const SIZE_WORD = '(?:big|bigger|larger|large|huge|massive|giant|smaller|small|tiny|wider|wide|narrower|narrow|thinner|taller|tall|higher|shorter|short|longer)';
const SHORT = { double: 2, two: 2, twice: 2, three: 3, four: 4 };
/** How many times the size, from "a bit", "twice as", "50 percent". Always 1 or more. */
function factor(much, word) {
  const part = much.match(/(\d+) ?(?:%|percent)/); if (part) { const n = Number(part[1]) / 100; return /small|narrow|thin|short/.test(word) ? 1 / Math.max(0.1, 1 - Math.min(0.9, n)) : 1 + n; }
  const times = much.match(/\b(twice|double|two|three|four|half|\d)\b/i); if (times) return times[1].toLowerCase() === 'half' ? 2 : SHORT[times[1].toLowerCase()] || Number(times[1]);
  return /bit|little|slight|touch|tad|some/i.test(much) ? 1.12 : /lot|much|way|far|ton/i.test(much) || /huge|tiny|massive|giant/.test(word) ? 1.6 : 1.25;
}
const fitted = (item, patch) => { const [minW, minH] = MIN[item.type]; const out = {}; if (patch.w) out.w = Math.round(Math.min(4000, Math.max(minW, patch.w))); if (patch.h) out.h = Math.round(Math.min(4000, Math.max(minH, patch.h))); return out; };
const sized = (ids, ctx) => itemsOf(ids, ctx).filter((i) => i.type !== 'arrow' && i.type !== 'ink');
/** The new sizes, and whatever has to give way to them. */
function resized(patches, ctx, say, about) {
  const ops = patches.filter(([item, patch]) => Object.keys(patch).some((k) => patch[k] !== item[k])).map(([item, patch]) => ({ op: 'update', id: item.id, patch }));
  if (!ops.length) return null;
  return change([...ops, ...roomFor(ctx.board, new Map(patches.map(([item, { w = item.w, h = item.h }]) => [item.id, { w, h }])))], say, about);
}
function resize(cmd, ctx) {
  let m = cmd.match(rx(`^(?:make|get|have|turn) (.+?)(?: (${AMOUNT}))?(?: look| be)? (${SIZE_WORD})(?: (${AMOUNT}))?$`));
  let what; let word; let much = '';
  if (m) { [, what, , word] = m; much = `${m[2] || ''} ${m[4] || ''}`; } else {
    m = cmd.match(rx(`^(enlarge|grow|embiggen|shrink|widen|narrow|lengthen|(?:scale|size|blow)(?: (?:up|down))?|(?:increase|raise|reduce|decrease|lower) the size of) (.+?)(?: (up|down))?(?: (${AMOUNT}))?$`));
    if (m && (/^(?:scale|size|blow)$/i.test(m[1]) ? m[3] : !m[3])) { what = m[2]; much = m[4] || ''; word = /shrink|down|reduce|decrease|lower/i.test(m[1] + (m[3] || '')) ? 'smaller' : /widen/i.test(m[1]) ? 'wider' : /narrow/i.test(m[1]) ? 'narrower' : /length/i.test(m[1]) ? 'taller' : 'bigger'; } else {
      m = cmd.match(/^(?:make )?(.+?) (double|twice|half) (?:the|its) (?:current )?size$/i) || cmd.match(/^(double|halve) (?:the size of )?(.+?)(?:'s size| in size)?$/i);
      if (!m) return null;
      const first = /^(?:double|halve)$/i.test(m[1]); what = first ? m[2] : m[1]; much = 'twice as'; word = /half|halve/i.test(first ? m[1] : m[2]) ? 'smaller' : 'bigger';
    }
  }
  const found = who(what, ctx); if (!found || found.everything) return null;
  word = word.toLowerCase();
  const down = /small|tiny|narrow|thin|short/.test(word) || /half as|by half/i.test(much);
  const step = factor(much, down ? 'smaller' : word); const by = down ? 1 / step : step; const wide = !/tall|short|long|high/.test(word); const high = !/wid|narrow|thin/.test(word);
  const patches = sized(found.ids, ctx).map((item) => {
    const both = item.type === 'image'; const patch = fitted(item, { ...((wide || both) && { w: item.w * by }), ...((high || both) && { h: item.h * by }) });
    if (item.type === 'text' && wide && high) { const at = SIZES.indexOf(item.size || 'm'); patch.size = SIZES[Math.min(3, Math.max(0, at + (down ? -1 : 1)))]; }
    return [item, patch];
  });
  const as = { big: 'bigger', large: 'bigger', larger: 'bigger', huge: 'much bigger', massive: 'much bigger', giant: 'much bigger', small: 'smaller', tiny: 'much smaller', wide: 'wider', narrow: 'narrower', thinner: 'narrower', tall: 'taller', higher: 'taller', longer: 'taller', short: 'shorter' }[word] || word;
  const done = resized(patches, ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${/half/i.test(much) ? 'smaller' : as}`, found.ids);
  if (!done) throw new Problem(`${nameOf(found.ids, ctx.board)} cannot get ${as}`);
  return done;
}
/** "The same size as 5", "as wide as 5", "all the same size", "600 by 400". */
function measure(cmd, ctx) {
  let m = cmd.match(/^(?:resize|make|set|size)(?: the size of)? (.+?)(?: to)?(?: be)? (\d{2,4}) ?(?:px|pixels?)? ?(?:by|x|×) ?(\d{2,4})(?: ?(?:px|pixels?))?$/i); let found = m && who(m[1], ctx);
  if (found) return resized(sized(found.ids, ctx).map((i) => [i, fitted(i, { w: Number(m[2]), h: Number(m[3]) })]), ctx, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${m[2]} by ${m[3]}`, found.ids) || null;
  m = cmd.match(/^(?:make|set|resize|change|get|have|size)(?: the size of)? (.+?)(?: to)?(?: be)?(?: all| both)? (?:(?:(?:exactly |about |roughly )?the )?same (size|width|height)(?: as)?|as (big|large|small|wide|tall)(?: as)?|the (size|width|height) of|(match))(?: (?:the size of )?(.+))?$/i);
  if (!m || (!m[6] && !m[2])) return null;
  const all = refsOf([m[1], m[6]].filter(Boolean), ctx, { ...NAMES, loose: 'all' }); if (!all) return null; const [what, like] = all; const items = sized(what.ids, ctx);
  if (like ? like.ids.length !== 1 : items.length < 2) throw new Problem(like ? 'Say one thing to take the size from, for example "make 1 the same size as 2".' : 'Say what it should be as big as, for example "make 1 the same size as 2".');
  const model = like ? ctx.board.items[like.ids[0]] : items.reduce((a, b) => (b.w * b.h > a.w * a.h ? b : a)); const how = (m[2] || m[3] || m[4] || '').toLowerCase();
  const patches = items.filter((i) => i !== model).map((i) => [i, fitted(i, { ...(!/height|tall/.test(how) && { w: model.w }), ...(!/wid/.test(how) && { h: model.h }) })]); const name = nameOf(items.filter((i) => !like || i !== model).map((i) => i.id), ctx.board, what.kind);
  const as = /wid/.test(how) ? 'width' : /height|tall/.test(how) ? 'height' : 'size'; const done = patches.length && resized(patches, ctx, `Made ${name} the same ${as}${like ? ` as ${nameOf([model.id], ctx.board)}` : ''}`, items.map((i) => i.id));
  if (!done) throw new Problem(`${like ? `${name} already has` : 'They already have'} the same ${as}`, 'info');
  return done;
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
/** "Call the twitch one Streamers", "name this frame Plans": the words up to one that says what kind of thing it is. */
function leadingName(text, ctx) {
  const m = text.match(/^((?:the|this|that) (?:\S+ ){0,4}?(?:one|card|frame|group|note|box|circle|diamond|chart|drawing|table|arrow|picture))[,:]? ([^]+)$/i); const found = m && refs(m[1], ctx, { ...SURE, ...NAMES });
  return found ? [found.ids, m[2]] : null;
}
function rename(free, ctx) {
  let ids; let text;
  let m = free.match(/^(?:rename|relabel|retitle) (.+?) (?:to|as) ([^]+)$/i)
    || free.match(/^(?:change|set|edit|update) (?:the )?(?:text|words|title|label|name|wording) (?:of|in|on|for) (.+?) (?:to(?: say| read)?|as) ([^]+)$/i)
    || free.match(/^give (.+?) (?:the|a new) (?:name|title|label)(?: of)?:? ([^]+)$/i)
    || free.match(/^(?:make|have) (.+?) (?:say|read) ([^]+)$/i)
    || free.match(/^(?:change|edit|update) (.+?) (?:to say|to read|so it says) ([^]+)$/i)
    || free.match(/^(?:change|set|edit|update) (.+?)'s (?:text|words|title|label|name) (?:to|as) ([^]+)$/i);
  if (m) {
    // "Make the legend say calls" is about what is in a drawing, so a bare name only counts where a name is what changes.
    const found = refs(m[1].replace(/^(?:the )?(?:title|name|label) (?:of|on) /i, ''), ctx, { ...SURE, loose: true, names: /^(?:re|give)|\b(?:title|label|name)\b/i.test(free.slice(0, free.indexOf(m[1]) + m[1].length + 8)) }); if (!found || found.everything) return null; ids = found.ids; [, , text] = m;
  } else {
    m = free.match(/^(?:call|name|rename|relabel|retitle|label|title) ([^]+)$/i); const lead = m && (leadingRefs(m[1], ctx) || leadingName(m[1], ctx));
    if (!lead) return null;
    [ids, text] = lead;
  }
  text = said(text);
  if (!text) throw new Problem('Say the new words, for example "rename 3 to Launch plan".');
  const items = itemsOf(ids, ctx);
  const field = { note: 'text', text: 'text', shape: 'text', arrow: 'label', visual: 'title', image: 'title', frame: 'title' };
  const can = items.filter((i) => field[i.type]);
  if (!can.length) throw new Problem(`${nameOf(ids, ctx.board)} takes its name from Claude Code. To add your own words, say "add a note next to ${items[0].n} saying ..."`);
  return change(can.map((i) => ({ op: 'update', id: i.id, patch: { [field[i.type]]: text } })), `${/^(?:text|label)$/.test(field[can[0].type]) ? 'Changed' : 'Renamed'} ${nameOf(can.map((i) => i.id), ctx.board)} to "${text.length > 60 ? `${text.slice(0, 57).trim()}...` : text}"`, can.map((i) => i.id));
}

/* ---- Copy ---- */
function duplicate(cmd, ctx) {
  const m = cmd.match(/^(?:duplicate|copy|clone|copy and paste|(?:make|give me|create|i want) (?:a|another|one more) (?:copy|duplicate) of|repeat) (.+?)(?: once| again)?$/i) || cmd.match(/^(?:make|give me|create) (?:another|one more) (.+)$/i); const found = m && who(m[1], ctx, { everything: false });
  // "Make another note" is a new one, not a copy.
  if (m && /^(?:make|give me|create) (?:another|one more) (?!copy|duplicate)/i.test(cmd) && !/\d/.test(m[1])) return null;
  if (!found) return null;
  const list = found.ids.filter((id) => typeOf(ctx)(id) !== 'session' && typeOf(ctx)(id) !== 'agent');
  if (!list.length) throw new Problem(`${nameOf(found.ids, ctx.board)} shows a live session, so there is one card for it`);
  const add = adder(ctx); const box = boundsOf(ctx.board, list);
  const at = spaceNear(ctx.board, box.w, box.h, { x: box.x + box.w * 1.5 + 40, y: box.y + box.h / 2 });
  const [dx, dy] = [Math.round(at.x - box.x), Math.round(at.y - box.y)]; const ids = new Map(list.map((id) => [id, newId()]));
  const end = (e) => (e.id ? { id: ids.get(e.id) || e.id } : { x: e.x + dx, y: e.y + dy });
  const joined = seen(ctx.board).filter((i) => i.type === 'arrow' && !ids.has(i.id) && ids.has(i.from.id) && ids.has(i.to.id));
  for (const arrow of joined) ids.set(arrow.id, newId());
  const ops = itemsOf([...ids.keys()], ctx).map((i) => { const { n, createdAt, ...rest } = i; return add({ ...rest, by: ctx.by || 'you', id: ids.get(i.id), ...(i.type === 'arrow' ? { from: end(i.from), to: end(i.to) } : { x: i.x + dx, y: i.y + dy }) }); });
  const numbers = ops.map((o) => o.item.n).filter(Boolean);
  return change(ops, `Copied ${nameOf(list, ctx.board, found.kind)}. ${numbers.length === 1 ? `The copy is ${numbers[0]}.` : numbers.length <= 5 && numbers.length ? `The copies are ${listed(numbers)}.` : 'The copies are beside them.'}`, ops.map((o) => o.item.id));
}

/* ---- Arrange ---- */
const SET = '(?:put|place|arrange|line|lay|align|stack|organi[sz]e|set|sort|order|move|make|bring|get|have|push|pull|tidy|clean|pack|snap|show|keep|stick|squeeze)'; const EACH = '(?:each ?other|one another|eachother)';
const NEAT = '(?: (?:single|straight|neat|nice|tidy|clean|vertical|horizontal|long|big|little|simple))*';
const BESIDE = [
  ['row', `(?:side by side|side to side|(?:right |just )?(?:next to|beside|alongside|by) ${EACH}|horizontally|(?:from )?left to right)`],
  ['column', `(?:(?:right |directly )?(?:on top of|under|underneath|below|above|over) ${EACH}|one (?:above|below|under|on top of|over) the other|vertically|(?:from )?top to bottom)`],
  ['near', `(?:(?:(?:close|closer|right|back|all) )?together|(?:close|closer|near|nearer)(?: to)? ${EACH})`],
];
const HOLDS = rx(`^(?:(?:all|every|everything|the|these|those|them|it|this|both|cards?|items?|numbers?|things)\\b|#?${NUMBER}\\b)`);
function rows(cmd, ctx) {
  let mode; let columns = 0; let what; let lean = 0; let turned = false;
  let m = cmd.match(rx(`^${SET}(?: up| out)? (.+?)(?: all)?(?: up| out)? (?:in|into|as|on|to)(?: an?| the| one)?${NEAT}\\s*(rows?|lines?|columns?|cols?|grid|stack|pile|(${NUMBER}) (?:columns|cols)|(${NUMBER}) rows)$`));
  if (m) {
    what = m[1]; mode = /^(?:row|line)$/i.test(m[2]) ? 'row' : /^(?:column|col|stack|pile)$/i.test(m[2]) ? 'column' : 'grid'; if (/vertical/i.test(cmd)) mode = 'column';
    columns = m[3] ? wordToNumber(m[3]) : 0; turned = m[4] ? wordToNumber(m[4]) : 0;
  } else if ((m = cmd.match(rx(`^(?:make|create|form|build|do) (?:me )?(?:an? |one )?${NEAT}\\s*(row|line|column|grid|stack|pile) (?:of|out of|from|with|using) (.+)$`)))) {
    if (!HOLDS.test(m[2])) return null; // "make a row of boxes" is something new
    [, mode, what] = m; mode = /row|line/i.test(mode) ? 'row' : /grid/i.test(mode) ? 'grid' : 'column';
  } else {
    for (const [name, words] of BESIDE) if ((m = cmd.match(rx(`^${SET}(?: up| out)? (.+?)(?: all| both| right)? ${words}$`)))) { what = m[1]; mode = name; break; }
    // Showing things together is a way of drawing them.
    if (m && /^show/i.test(cmd)) return null;
  }
  if (!what && (m = cmd.match(/^(?:align|line up) (.+?)(?: up)? (?:to|by|at|on|along)(?: the)?(?: their)? (left|right|top|bottom|middle|cent(?:er|re))(?: (?:edge|side)s?)?$/i))) { what = m[1]; mode = /top|bottom|middle/i.test(m[2]) ? 'row' : 'column'; lean = /right|bottom/i.test(m[2]) ? 1 : /mid|cent/i.test(m[2]) ? 0.5 : 0; }
  if (!what) {
    m = cmd.match(/^(line up|align|stack(?: up)?|lay out|arrange|tidy(?: up)?|organi[sz]e|clean up|neaten|straighten(?: up| out)?) (.+?)(?: (neatly|nicely|evenly))?$/i) || cmd.match(/^(line|stack|tidy|clean|pile) (.+?) up$/i); if (!m) return null;
    what = m[2]; mode = /^(?:stack|pile)/i.test(m[1]) ? 'column' : /^(?:line|align)/i.test(m[1]) ? 'row' : 'grid';
  }
  const found = who(what.replace(/ with /i, ' and '), ctx, { loose: 'all' }); if (!found || (found.everything && /^(?:tidy|clean|organi[sz]e|arrange|straighten|neaten)/i.test(cmd) && !/ (?:in|into|as|on|to|side|next|top|one|under|below|above|closer?|together|near\w*|vertically|horizontally|left|beside|alongside)\b/i.test(cmd))) return null;
  const ids = inOrder(found, ctx);
  // "Clean up my inbox" is no list of things to line up.
  if (ids.length < 2) { if (/^(?:tidy|clean|organi[sz]e|arrange|sort|order)/i.test(cmd) && !/\d/.test(cmd)) return null; throw new Problem('Say at least two things, for example "put 3, 4 and 5 in a row".'); }
  if (mode === 'near') mode = ids.length > 3 ? 'grid' : 'row'; if (turned) columns = Math.ceil(ids.length / turned);
  return moved(arrange(ctx.board, ids, mode, columns, lean).ops, `Put ${nameOf(ids, ctx.board, found.everything ? 'item' : found.kind)} in a ${mode}`, ids);
}
/** Everything, or a whole kind, goes by its numbers. Things named one by one keep the order they were said in. */
const inOrder = (found, ctx) => { const ids = found.ids.filter((id) => typeOf(ctx)(id) !== 'arrow'); return found.everything || found.kind ? [...ids].sort((a, b) => (ctx.board.items[a].n || 1e6) - (ctx.board.items[b].n || 1e6)) : ids; };
const KEYS = { number: (i) => i.n, name: (i) => (i.title || i.text || '').toLowerCase(), size: (i) => -i.w * i.h, kind: (i) => `${i.type} ${String(i.n).padStart(5, '0')}`, age: (i) => i.createdAt || 0 };
/** "Sort them by name", "put everything in order". */
function sorted(cmd, ctx) {
  const m = cmd.match(/^(?:sort|order|arrange|organi[sz]e|put|line up|lay out|group)(?: up)?(?: (.+?))? (?:by|in)(?: the)?(?: order(?: of|(?= by)))?(?: by)?(?: their)? (numbers?|numerical order|number order|order|names?|titles?|alphabet(?:ical(?:ly)?)?(?: order)?|size|type|kind|age|date|when (?:they|i) .+)$/i) || cmd.match(/^(?:sort|order|arrange)(?: (.+?))? (alphabetically)$/i);
  const found = m && who(m[1] || 'everything', ctx, { loose: 'all' }); const ids = found ? found.ids.filter((id) => ctx.board.items[id].n) : []; if (ids.length < 2) return null;
  const by = /name|title|alpha/i.test(m[2]) ? 'name' : /size/i.test(m[2]) ? 'size' : /type|kind/i.test(m[2]) ? 'kind' : /age|date|when/i.test(m[2]) ? 'age' : 'number'; const key = (id) => KEYS[by](ctx.board.items[id]);
  const list = [...ids].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
  return moved(arrange(ctx.board, list, list.length > 3 ? 'grid' : 'row').ops, `Sorted ${nameOf(list, ctx.board, found.everything ? 'item' : found.kind)} by ${by}`, list);
}
const WHOLE = '(?:everything|it all|all|all of (?:it|this|them|the cards)|(?:the |this |my )?(?:whole )?(?:board|whiteboard|layout|canvas|screen|mess|cards)|things|this place)';
const LAID = `(?: (?:it|this|that|them|these|those|${WHOLE}))`;
const TIDY = [
  `(?:tidy|clean|organi[sz]e|arrange|neaten|straighten|sort|re-?arrange|re-?organi[sz]e|declutter|lay out|spread|space)(?: up| out)?(?: ${WHOLE}|${LAID})?(?: up| out)?(?: neatly| nicely| evenly| better| properly| more| a bit)*`,
  '(?:auto ?-?(?:layout|arrange|tidy)|clean ?up|tidy ?up)',
  `(?:make|get|have|leave)${LAID}(?: all)?(?: look| be| a bit| a little| much| more| less| really| all| nice and)* (?:neat|neater|tidy|tidier|organi[sz]ed|orderly|clean|cleaner|cluttered|messy|crowded|readable|presentable|in order)(?: again)?`,
  `(?:make|get|have)${LAID}(?: all)? look(?: a bit| a little| much| more| really)* (?:nice|nicer|good|better|pretty|prettier|great|beautiful|right|ok|okay)(?: again)?`,
  `(?:fix|sort out)(?: up)? (?:the |this |my )?(?:layout|board|mess|arrangement|spacing|overlaps?)`, `(?:spread|space)${LAID}(?: all)? (?:out|apart)(?: evenly| nicely| more| a bit)*`, `(?:give|leave)${LAID} (?:some |more |a bit of |some more )?(?:room|space)(?: to breathe)?`, '(?:make )?(?:some |more |some more )?(?:room|space) (?:on the board|between (?:them|things|everything|the cards))',
  `(?:this|it|the board|everything|that)(?:'s| is| looks(?: like)?| got| has gotten| are)?(?: all| such| so| really| too| kind of| a bit)* (?:a (?:total |complete |big |real |bit of a )?mess|messy|cluttered|chaotic|all over the place|(?:un|dis)organi[sz]ed|crowded)`, 'what a mess',
  `(?:things|the cards|some things|they|everything|cards|the drawings)(?: are| is)?(?: all)? (?:overlap(?:ping|s)?|covering each other|on top of each other)`, `(?:put|get)${LAID} (?:back )?(?:in its place|in their places|where (?:it|they) belongs?)`,
].map((f) => rx(`^${f}$`));
function tidyUp(cmd, ctx) {
  const by = cmd.match(rx(`^(?:group|sort|arrange|organi[sz]e|tidy(?: up)?|order|split|separate|lay out|put)(?: (?:all|the|my|these|${WHOLE}))*(?: (?:sessions?|cards?))?(?: up| in(?:to)? columns)?(?: by| by their) (state|status|project|repo)$`));
  if (!by && !TIDY.some((form) => form.test(cmd))) return null;
  const picked = (ctx.selection || []).map((id) => ctx.board.items[id]).filter((i) => i && i.type !== 'arrow');
  if (!by && picked.length && !rx(`\\b${WHOLE}\\b`).test(cmd) && /\b(?:it|this|that|them|these|those)\b/i.test(cmd)) {
    // How one drawing looks is for Claude. Several that are picked are tidied among themselves.
    if (picked.length === 1 && picked[0].type === 'visual' && / look /i.test(cmd)) return null;
    if (picked.length > 1) return moved(arrange(ctx.board, picked.map((i) => i.id), 'grid').ops, `Tidied up ${nameOf(picked.map((i) => i.id), ctx.board)}`, picked.map((i) => i.id));
  }
  const done = tidy(ctx.board, ctx.sessions, by && /project|repo/i.test(by[1]) ? 'project' : 'state');
  if (!done.ops.length) throw new Problem(done.say, 'info');
  if (done.ops.length > 500) throw new Problem('There is too much here to tidy in one go. Tidy part of it, for example "put all notes in a grid".');
  return change(done.ops, done.say, null, { fit: true });
}
/** "Ungroup 3", "ungroup 1 and 5": the frame goes and what was in it stays. */
function ungroup(cmd, ctx) {
  const m = cmd.match(/^(?:ungroup|unframe|break up|split up|take apart|dissolve)(?: (.+))?$/i); if (!m) return null;
  const frames = seen(ctx.board).filter((i) => i.type === 'frame'); const found = m[1] ? who(m[1], ctx, { loose: 'all' }) : { ids: frames.map((i) => i.id) }; if (!found) return null;
  const gone = frames.filter((f) => found.ids.includes(f.id) || found.ids.some((id) => withContents(ctx.board, [f.id]).includes(id))).map((f) => f.id);
  if (!gone.length) { if (!/^un/i.test(cmd)) return null; throw new Problem(frames.length ? `${nameOf(found.ids, ctx.board)} ${found.ids.length > 1 ? 'are' : 'is'} not in a frame` : 'There is no frame on the board', 'info'); }
  return removed({ ids: gone }, ctx);
}
/** A command that stops too early is asked about here: Claude could only guess at it. */
function unfinished(cmd, ctx) {
  const m = cmd.match(/^(move|resize|rename|relabel|swap|colou?r|paint|recolou?r|align|line up) (.+)$/i); const found = m && who(m[2], ctx, { loose: 'all' }); if (!found) return null;
  const n = ctx.board.items[found.ids[0]]?.n || 1; const other = seen(ctx.board).find((i) => i.n && i.n !== n)?.n || 2;
  throw new Problem({ m: `Say where, for example "move ${n} next to ${other}" or "move ${n} up".`, r: `Say how, for example "make ${n} bigger" or "make ${n} the same size as ${other}".`, n: `Say the new name, for example "rename ${n} to Plans".`, s: `Say what to swap it with, for example "swap ${n} and ${other}".`, c: `Say the colour, for example "colour ${n} red".`, a: `Say at least two things, for example "line up ${n} and ${other}".` }[/^(?:rename|relabel)/i.test(m[1]) ? 'n' : /^(?:recol|colo|paint)/i.test(m[1]) ? 'c' : /^(?:align|line)/i.test(m[1]) ? 'a' : m[1][0].toLowerCase()]);
}
/** What the board cannot do. Saying so beats a picture of the request. */
function cannot(cmd, ctx) {
  if (/^(?:(?:go|make (?:it|this)|enter|exit|leave|switch to|open in) )?full ?-?screen(?: mode)?$/i.test(cmd)) throw new Problem('To fill the screen, press the green button at the top left of the window.', 'info');
  let m = cmd.match(/^(?:print|export|download|share|email) (?:(?:this|the|my) (?:board|whiteboard|page|canvas)|this|it|everything)(?: (?:as|to) (?:a |an )?(?:pdf|png|picture|image|file))?$/i); if (m) throw new Problem('The board cannot be printed or sent. A screenshot keeps a picture of it.', 'info');
  m = cmd.match(/^(?:lock|unlock|freeze|unfreeze) (?:down )?(.+?)(?: (?:down|in place))?$/i); if (m && who(m[1], ctx, { loose: 'all' })) throw new Problem('Things on the board cannot be locked. Every change can be undone.', 'info');
  return null;
}

/** In this order: the first rule that fits the whole sentence wins. */
export const changing = { free: [rename], cmd: [clearing, tidyUp, ungroup, connect, disconnect, stack, sorted, rows, edge, moveAmong, move, measure, resize, color, dash, duplicate, removing, cannot, unfinished] };
