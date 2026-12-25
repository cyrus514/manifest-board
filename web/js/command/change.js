// Rules that change what is already on the board: connect, move, resize, colour, rename, copy, remove, arrange. Pure, no DOM.
import { boundsOf, boxOf, newId } from '../shared/ops.js';
import { adder, change, SIDE, sideOf, SIDE_SAY } from './add.js';
import { arrange, beside, lookingAt, moveOps, spaceNear, tidy } from './layout.js';
import { COLOR, colorOf, counted, leadingRefs, listed, nameOf, NUMBER, Problem, refs, said, seen, wordToNumber } from './words.js';

const rx = (source, flags = 'i') => new RegExp(source, flags);
const SURE = { sounds: false }; // Where a wrong guess would lose something, sound-alikes are not read as numbers.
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
const ONE = { ranges: false };
function connect(cmd, ctx) {
  const verb = cmd.match(/^(?:connect|link|join|wire|hook up|hook|tie|attach)(?: up)? (.+)$/i);
  const noun = !verb && cmd.match(rx(`^(?:(?:add|draw|make|put|create) )?(?:an? |the |another )?((?:(?:${COLOR}|dashed|dotted|solid) )*)(?:arrow|line|connection|link|connector)s? (?:that goes |going )?(from|between) (.+)$`));
  if (!verb && !noun) return null;
  const { patch, rest } = lineOptions(verb ? verb[1] : noun[3]);
  if (noun?.[1]) { const pre = lineOptions(`x with a ${noun[1].trim()} line`); Object.assign(patch, pre.patch); const c = noun[1].match(rx(COLOR)); if (c) patch.color = colorOf(c[0]).token; }
  const body = rest.trim().replace(/^to (?=(?:this|it)$)/i, '');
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
  const get = (part) => { const found = refs(part, ctx, { ...ONE, everything: false }); return found && solidOnly(found.ids, ctx); };
  // "3 to 5 and 7 to 9" is two pairs. Read any other way it would be a range.
  const both = text.split(/,? and |, /i);
  if (both.length > 1 && both.every((p) => rx(`^#?${NUMBER} (?:to|with) #?${NUMBER}$`).test(p.trim()))) return both.map((p) => p.split(/ (?:to|with) /i).map((x) => get(x)[0]));
  let m = text.match(/^(?:to|with) (.+)$/i);
  if (m) {
    const to = get(m[1]);
    if (to) return refs('this', ctx).ids.flatMap((a) => to.map((b) => [a, b]));
  }
  // Each " to " may be the word or the number two, so every way to cut the sentence is tried.
  const cuts = [...text.matchAll(/ (?:to|with|into|and to|on to|onto) /gi)];
  for (const cut of cuts) {
    const left = text.slice(0, cut.index); const right = text.slice(cut.index + cut[0].length);
    if (/ to /i.test(right) && !/^(?:to|too) /i.test(right)) {
      const chain = text.split(/ to /i).map((p) => (/ to /.test(p) ? null : get(p)));
      if (chain.every((c) => c?.length === 1)) return chain.slice(1).map((c, i) => [chain[i][0], c[0]]);
    }
    const a = get(left); const b = a && get(right);
    if (a && b) return a.flatMap((x) => b.map((y) => [x, y]));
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
  const a = refs(m[1], ctx, SURE); const b = m[2] && refs(m[2], ctx, SURE);
  if (!a || (m[2] && !b)) return null;
  const all = [...new Set([...a.ids, ...(b ? b.ids : [])])];
  const ends = (i) => [i.from.id, i.to.id];
  const gone = arrows.filter((i) => (b ? ends(i).every((e) => all.includes(e)) && ends(i).some((e) => a.ids.includes(e)) && ends(i).some((e) => b.ids.includes(e)) : ends(i).some((e) => all.includes(e))));
  if (!gone.length) throw new Problem(b ? `${nameOf(all, ctx.board)} are not connected` : `Nothing is connected to ${nameOf(all, ctx.board)}`);
  return change([{ op: 'remove', ids: gone.map((i) => i.id) }], b ? `Disconnected ${nameOf(all, ctx.board)}` : `Removed ${counted(gone.length, 'arrow')} on ${nameOf(all, ctx.board)}`, all);
}

/* ---- Move ---- */
const MOVE = '(?:move|put|place|bring|shift|slide|drag|position|set|pull|stick)';
const HOW_FAR = `(?:a (?:little )?bit|a little|slightly|a touch|a tad|a lot|far|way|much|a long way|(?:by )?\\d{1,4} ?(?:px|pixels?))`;
function distance(text) {
  if (!text) return 160;
  const px = text.match(/\d+/); if (px) return Number(px[0]);
  return /bit|little|slight|touch|tad/i.test(text) ? 40 : 480;
}
function move(cmd, ctx) {
  let m = cmd.match(rx(`^${MOVE} (.+?) (${SIDE}) (.+)$`)) || cmd.match(rx(`^${MOVE} (.+?) (over to|to|by) (.+)$`));
  if (m) {
    const plain = /^(?:over to|to|by)$/i.test(m[2]);
    const what = refs(m[1], ctx); const target = what && (!plain || /\d|card|note|number/i.test(m[3]) || rx(`^${NUMBER}$`).test(m[3])) && refs(m[3], ctx, { everything: false });
    if (target) {
      const ids = solidOnly(what.ids, ctx).filter((id) => !target.ids.includes(id));
      if (!ids.length) throw new Problem('Say two different things, for example "move 3 next to 5".');
      const side = plain ? 'next' : sideOf(m[2]);
      const from = boundsOf(ctx.board, ids); const at = beside(ctx.board, from, boundsOf(ctx.board, target.ids), side, ids);
      return moved(moveOps(ctx.board, ids, at.x - from.x, at.y - from.y), `Moved ${nameOf(ids, ctx.board, what.kind)} ${SIDE_SAY[side]} ${nameOf(target.ids, ctx.board)}`, ids);
    }
  }
  m = cmd.match(rx(`^(?:move|nudge|shift|slide|push|pull|bump|scoot|drag) (.+?)(?: (${HOW_FAR}))?(?: over)?(?: to the| to| towards? the)? (left|right|up|down|upwards?|downwards?|leftwards?|rightwards?)(?: (${HOW_FAR}))?$`));
  if (m) {
    const what = refs(m[1], ctx); if (!what) return null;
    const far = distance(m[2] || m[4]); const way = m[3].toLowerCase().replace(/wards?$/, '');
    const [dx, dy] = { left: [-far, 0], right: [far, 0], up: [0, -far], down: [0, far] }[way];
    const ids = what.ids.filter((id) => typeOf(ctx)(id) !== 'arrow');
    return moved(moveOps(ctx.board, ids, dx, dy), `Moved ${nameOf(ids, ctx.board, what.kind)} ${way}`, ids);
  }
  m = cmd.match(rx(`^${MOVE} (.+?)(?: over)? (?:here|to the (?:middle|cent(?:er|re))(?: of the (?:screen|view|board))?|into view|on ?screen)$`));
  if (m) {
    const what = refs(m[1], ctx); if (!what) return null;
    const ids = solidOnly(what.ids, ctx); const from = boundsOf(ctx.board, ids); const at = spaceNear(ctx.board, from.w, from.h, lookingAt(ctx), ids);
    return moved(moveOps(ctx.board, ids, at.x - from.x, at.y - from.y), `Moved ${nameOf(ids, ctx.board, what.kind)} here`, ids);
  }
  m = cmd.match(/^(?:swap|switch|exchange) (.+?)(?: around| over| places)?$/i);
  if (m) {
    const what = refs(m[1].replace(/ (?:with|for) /i, ' and '), ctx); if (what?.ids.length !== 2) return null;
    const [a, b] = what.ids.map((id) => boxOf(ctx.board, ctx.board.items[id]));
    const by = [Math.round(b.x + b.w / 2 - a.x - a.w / 2), Math.round(b.y + b.h / 2 - a.y - a.h / 2)];
    return moved([...moveOps(ctx.board, [what.ids[0]], ...by), ...moveOps(ctx.board, [what.ids[1]], -by[0], -by[1])], `Swapped ${nameOf(what.ids, ctx.board)}`, what.ids);
  }
  return null;
}
function moved(ops, say, ids) {
  if (!ops.length) throw new Problem('It is already there', 'info');
  return change(ops, say, ids);
}

function stack(cmd, ctx) {
  const m = cmd.match(/^(?:bring|move|send|put|push) (.+?) (?:to (?:the )?)?(front|top|back|bottom|on top|behind(?: everything)?|in front(?: of everything)?|forwards?|backwards?)$/i);
  const what = m && refs(m[1], ctx); if (!what) return null;
  const back = /back|bottom|behind/i.test(m[2]);
  const ids = seen(ctx.board).map((i) => i.id).filter((id) => what.ids.includes(id));
  return change((back ? [...ids].reverse() : ids).map((id) => ({ op: 'order', id, to: back ? 'back' : 'front' })), `${back ? 'Sent' : 'Brought'} ${nameOf(ids, ctx.board, what.kind)} to the ${back ? 'back' : 'front'}`, ids);
}

/* ---- Size ---- */
const MIN = { session: [300, 200], agent: [220, 120], note: [120, 72], text: [48, 24], shape: [48, 36], visual: [300, 220], image: [48, 48], frame: [160, 120] };
const SIZES = ['s', 'm', 'l', 'xl'];
function resize(cmd, ctx) {
  let m = cmd.match(/^make (.+?)(?: (a (?:little )?bit|a little|slightly|much|a lot|way|even|twice as|half as))? (big|bigger|larger|large|huge|smaller|small|tiny|wider|wide|narrower|taller|tall|shorter)(?: (a bit|a little|a lot|again|still))?$/i);
  let what; let word; let much = '';
  if (m) { [, what, , word] = m; much = `${m[2] || ''} ${m[4] || ''}`; } else {
    m = cmd.match(/^(enlarge|grow|shrink|widen|scale up|scale down) (.+?)(?: (a bit|a little|slightly|a lot))?$/i);
    if (m) { what = m[2]; much = m[3] || ''; word = /shrink|down/i.test(m[1]) ? 'smaller' : /widen/i.test(m[1]) ? 'wider' : 'bigger'; } else {
      m = cmd.match(/^(?:make )?(.+?) (double|twice|half) (?:the|its) size$/i) || cmd.match(/^(double|halve) the size of (.+)$/i);
      if (!m) return null;
      const first = /^(?:double|halve)$/i.test(m[1]); what = first ? m[2] : m[1]; much = 'twice as'; word = /half|halve/i.test(first ? m[1] : m[2]) ? 'smaller' : 'bigger';
    }
  }
  const found = refs(what, ctx); if (!found || found.everything) return null;
  word = word.toLowerCase();
  const down = /small|tiny|narrow|short/.test(word) || /half/i.test(much);
  const step = /twice|half/i.test(much) ? 2 : /bit|little|slight/i.test(much) ? 1.12 : /lot|much|way/i.test(much) || /huge|tiny/.test(word) ? 1.6 : 1.25;
  const by = down ? 1 / step : step; const wide = !/tall|short/.test(word); const high = !/wid|narrow/.test(word);
  const ops = [];
  for (const item of itemsOf(found.ids, ctx)) {
    if (item.type === 'arrow' || item.type === 'ink') continue;
    const [minW, minH] = MIN[item.type]; const patch = {};
    const both = item.type === 'image';
    if (wide || both) patch.w = Math.round(Math.min(4000, Math.max(minW, item.w * by)));
    if (high || both) patch.h = Math.round(Math.min(4000, Math.max(minH, item.h * by)));
    if (item.type === 'text' && wide && high) { const at = SIZES.indexOf(item.size || 'm'); patch.size = SIZES[Math.min(3, Math.max(0, at + (down ? -1 : 1)))]; }
    if (Object.keys(patch).some((k) => patch[k] !== item[k])) ops.push({ op: 'update', id: item.id, patch });
  }
  const as = { big: 'bigger', large: 'bigger', larger: 'bigger', huge: 'much bigger', small: 'smaller', tiny: 'much smaller', wide: 'wider', tall: 'taller' }[word] || word;
  if (!ops.length) throw new Problem(`${nameOf(found.ids, ctx.board)} cannot get ${as}`);
  return change(ops, `Made ${nameOf(found.ids, ctx.board, found.kind)} ${/half/i.test(much) ? 'smaller' : as}`, found.ids);
}

/* ---- Colour ---- */
const TINTED = ['note', 'text', 'shape', 'arrow', 'ink', 'frame'];
function color(cmd, ctx) {
  const m = cmd.match(rx(`^(?:make|turn|set|paint|colou?r(?: in)?|change|mark|fill|highlight) (?:the colou?r of )?(.+?)(?:'s colou?r)? (?:to |into |as |in |with )?(${COLOR})$`));
  const found = m && refs(m[1], ctx); if (!found) return null;
  const items = itemsOf(found.ids, ctx); const can = items.filter((i) => TINTED.includes(i.type));
  // Claude can recolour a drawing or edit it; a card has only the board's own colours.
  if (!can.length && items.some((i) => i.type === 'visual')) return null;
  const tint = colorOf(m[2]);
  if (!can.length) throw new Problem(`${nameOf(found.ids, ctx.board)} ${items.length > 1 ? 'keep their' : 'keeps its'} colours. Notes, text, shapes, arrows and frames can change.`);
  const ids = can.map((i) => i.id);
  return change(ids.map((id) => ({ op: 'update', id, patch: { color: tint.token } })), `Made ${nameOf(ids, ctx.board, found.kind)} ${tint.word}`, ids);
}
function dash(cmd, ctx) {
  const m = cmd.match(/^make (.+?) (dashed|dotted|solid)$/i); const found = m && refs(m[1], ctx);
  const ids = found && found.ids.filter((id) => typeOf(ctx)(id) === 'arrow'); if (!ids?.length) return null;
  const style = m[2].toLowerCase() === 'solid' ? 'solid' : 'dashed';
  return change(ids.map((id) => ({ op: 'update', id, patch: { style } })), `Made ${nameOf(ids, ctx.board, found.kind)} ${style}`, ids);
}

/* ---- Words ---- */
function rename(free, ctx) {
  let ids; let text;
  let m = free.match(/^(?:rename|relabel|retitle) (.+?) (?:to|as) ([^]+)$/i)
    || free.match(/^(?:change|set|edit|update) (?:the )?(?:text|words|title|label|name|wording) (?:of|in|on) (.+?) (?:to(?: say| read)?|as) ([^]+)$/i)
    || free.match(/^(?:make|have) (.+?) (?:say|read) ([^]+)$/i)
    || free.match(/^(?:change|edit|update) (.+?) (?:to say|to read|so it says) ([^]+)$/i)
    || free.match(/^change (.+?)'s (?:text|words|title|label|name) to ([^]+)$/i);
  if (m) { const found = refs(m[1], ctx, SURE); if (!found) return null; ids = found.ids; [, , text] = m; } else {
    m = free.match(/^(?:call|name|rename|relabel|title) ([^]+)$/i); const lead = m && leadingRefs(m[1], ctx);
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
  const m = cmd.match(/^(?:duplicate|copy|clone|make (?:a|another) copy of|repeat) (.+)$/i); const found = m && refs(m[1], ctx, { everything: false });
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

/* ---- Remove ---- */
const DROP = '(?:remove|delete|erase|clear|get rid of|take away|throw away|throw out|trash|bin|wipe|rub out|discard|scrap)';
/** "The board" keeps the session cards, which are what it is for. "Everything" means everything. */
function clearBoard(ctx, everything = false) {
  const all = seen(ctx.board); const ids = all.filter((i) => everything || (i.type !== 'session' && i.type !== 'agent')).map((i) => i.id);
  if (everything && ids.length) return change([{ op: 'remove', ids }], `Cleared everything.${all.some((i) => i.type === 'session') ? ' The sessions themselves are not affected.' : ''} Undo brings ${ids.length > 1 ? 'them' : 'it'} back.`);
  const cards = all.length - ids.length;
  if (!ids.length) throw new Problem(cards ? 'There is nothing to clear. Session cards stay. To take one off, say "remove 3".' : 'The board is already empty', 'info');
  return change([{ op: 'remove', ids }], `Cleared ${counted(ids.length, 'drawing')}.${cards ? ' Session cards stay.' : ''} Undo brings ${ids.length > 1 ? 'them' : 'it'} back.`);
}
function remove(cmd, ctx) {
  if (rx(`^(?:${DROP}|empty|reset|clean off)(?: off| out| down)?(?: all)?(?: of)?(?: (?:the|this|my))?(?: whole| entire)? (?:board|whiteboard|canvas|screen|everything|all|it all|all of it|drawings)(?: (?:on|from|off)(?: of)? (?:the|this|my) (?:board|whiteboard|canvas|screen))?(?: (?:off|out|away|up|completely|entirely))?$`).test(cmd)) return clearBoard(ctx, /\b(?:everything|all)\b/i.test(cmd));
  if (/^(?:start (?:over|again|fresh|from scratch)|(?:a )?(?:blank|fresh|clean) (?:board|slate))$/i.test(cmd)) return clearBoard(ctx);
  if (rx(`^${DROP}$`).test(cmd)) throw new Problem('Say what to remove, for example "remove 3" or "clear the board".');
  const m = cmd.match(rx(`^${DROP} (.+?)(?: (?:from|off)(?: of)? (?:the|this|my) (?:board|whiteboard|canvas))?$`)) || cmd.match(/^take (.+?) (?:off|away|down)(?: (?:of )?(?:the|this|my) (?:board|whiteboard))?$/i);
  const found = m && refs(m[1], ctx, SURE); if (!found) return null;
  if (found.everything) return clearBoard(ctx, true);
  return removed(found, ctx);
}
export function removed(found, ctx, as) {
  const items = itemsOf(found.ids, ctx); const ops = [{ op: 'remove', ids: found.ids }];
  if (items.length > 1) {
    const plates = items.map((i) => i.n).filter(Boolean); const sessions = items.every((i) => i.type === 'session');
    const what = as || (found.kind ? counted(items.length, found.kind) : items.every((i) => i.type === items[0].type) && !items[0].n ? nameOf(found.ids, ctx.board) : counted(items.length, items.every((i) => i.type === 'note') ? 'note' : sessions ? 'session card' : 'item'));
    return change(ops, `Removed ${what}${plates.length === items.length && plates.length <= 5 ? `: ${listed(plates)}` : ''}. Undo brings them back.`);
  }
  const [item] = items;
  if (item.type === 'session') return change(ops, `Removed card ${item.n}. The session itself is not affected.`);
  if (item.type === 'frame') return change(ops, `Removed frame ${item.n}. What was inside stays.`);
  return change(ops, `Removed ${nameOf(found.ids, ctx.board)}`);
}

/* ---- Arrange ---- */
function rows(cmd, ctx) {
  let m = cmd.match(rx(`^(?:put|place|arrange|line up|line|lay out|lay|align|stack|organi[sz]e|set|sort|order|move|make|tidy(?: up)?) (.+?)(?: up| out)? (?:in|into|as|on|to)(?: an?| the| one)?(?: single| straight| neat| nice| tidy| vertical| horizontal)*\\s*(row|line|column|col|grid|stack|pile|(${NUMBER}) (?:columns|cols)|(${NUMBER}) rows)$`));
  let mode; let columns = 0; let found;
  if (m) {
    found = refs(m[1], ctx); if (!found) return null;
    mode = /^(?:row|line)$/i.test(m[2]) ? 'row' : /^(?:column|col|stack|pile)$/i.test(m[2]) ? 'column' : 'grid';
    if (/vertical/i.test(cmd)) mode = 'column';
    columns = m[3] ? wordToNumber(m[3]) : m[4] ? Math.ceil(found.ids.length / Math.max(1, wordToNumber(m[4]))) : 0;
  } else {
    m = cmd.match(/^(line up|align|stack|lay out|arrange|tidy(?: up)?|organi[sz]e|clean up|neaten) (.+?)(?: (vertically|horizontally|side by side|neatly))?$/i) || cmd.match(/^(line|stack|tidy|clean) (.+?) up$/i);
    found = m && refs(m[2], ctx, { everything: false }); if (!found) return null;
    mode = /vertical/i.test(m[3] || '') || /^stack/i.test(m[1]) ? 'column' : /^(?:line|align)/i.test(m[1]) || /horizontal|side/i.test(m[3] || '') ? 'row' : 'grid';
  }
  const ids = found.ids.filter((id) => typeOf(ctx)(id) !== 'arrow');
  if (ids.length < 2) throw new Problem('Say at least two things, for example "put 3, 4 and 5 in a row".');
  return moved(arrange(ctx.board, ids, mode, columns).ops, `Put ${nameOf(ids, ctx.board, found.everything ? 'item' : found.kind)} in a ${mode}`, ids);
}
const WHOLE = '(?:everything|it all|all|(?:the |this |my )?(?:whole )?(?:board|layout|canvas|whiteboard|mess)|things)';
function tidyUp(cmd, ctx) {
  const by = cmd.match(rx(`^(?:group|sort|arrange|organi[sz]e|tidy(?: up)?|order|split|separate|lay out|put)(?: (?:all|the|my|these|${WHOLE}))*(?: (?:sessions?|cards?))?(?: up| in(?:to)? columns)?(?: by| by their) (state|status|project|repo)$`));
  const plain = rx(`^(?:tidy|clean|organi[sz]e|arrange|neaten|straighten|sort|re-?arrange|declutter|lay out)(?: up| out)?(?: ${WHOLE})?(?: up| out)?(?: neatly| nicely)?$`).test(cmd) || /^(?:tidy|clean|sort|straighten) (?:it|this) (?:up|out)$/i.test(cmd) || /^(?:auto ?layout|cleanup)$/i.test(cmd);
  if (!by && !plain) return null;
  const done = tidy(ctx.board, ctx.sessions, by && /project|repo/i.test(by[1]) ? 'project' : 'state');
  if (!done.ops.length) throw new Problem(done.say, 'info');
  if (done.ops.length > 500) throw new Problem('There is too much here to tidy in one go. Tidy part of it, for example "put all notes in a grid".');
  return change(done.ops, done.say, null, { fit: true });
}

/** In this order: the first rule that fits the whole sentence wins. */
export const changing = { free: [rename], cmd: [tidyUp, connect, disconnect, stack, rows, move, resize, color, dash, duplicate, remove] };
