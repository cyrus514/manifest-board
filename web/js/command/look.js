// Rules that change what is on screen, not the board: zoom, find, scenes, panels, undo, the drawing model. Pure, no DOM.
import { sceneBox, scenesOf } from '../shared/ops.js';
import { change } from './add.js';
import { removed } from './clear.js';
import { counted, elsewhere, fold, keywords, listed, mentions, nameOf, NUMBER, Problem, refs, said, seen, STATE_WORD, STATES, wordsOfItem, wordToNumber } from './words.js';

const rx = (source) => new RegExp(source, 'i');
const view = (action, args = {}, say = '') => ({ kind: 'view', action, args, say });
const quote = (text) => `"${text}"`;

/* ---- Scenes: saved views with a name ---- */
const VIEW = '(?:scene|view|spot|place)';
function sceneNamed(name, ctx, loose = true) {
  const scenes = scenesOf(ctx.board); const want = fold(name).replace(/^the /, '');
  const exact = scenes.filter((s) => fold(s.title).replace(/^the /, '') === want);
  if (exact.length || !loose) return exact[0] || null;
  const close = scenes.filter((s) => mentions(s.title, keywords(name)) || mentions(name, keywords(s.title)));
  if (close.length > 1) throw new Problem(`${close.length} scenes fit that: ${listed(close.map((s) => quote(s.title)))}. Say the full name.`);
  return close[0] || null;
}
const noScene = (name, ctx) => {
  const all = scenesOf(ctx.board).map((s) => s.title);
  return new Problem(all.length ? `There is no scene called ${quote(name)}. The scenes are ${listed(all.slice(0, 8))}.` : `There is no scene called ${quote(name)}. Say "save this view as ${name}" to make it.`);
};
const showScene = (s) => view('scene', { id: s.id, box: { x: s.x, y: s.y, w: s.w, h: s.h } }, `Showing ${s.title}`);

/** Scene names come from free text, so these see the words before the last full stop goes. */
function saveScene(free, ctx) {
  const m = free.match(rx(`^(?:save|store|remember|keep|bookmark|add)(?: (?:this|the|my|current|what i see|what's on screen))+(?: current)?(?: ${VIEW})?(?: (?:as|called|named)(?: (?:a|the) (?:new )?scene)?(?: (?:called|named))?(?: (.+))?)?$`))
    || free.match(rx(`^(?:save|add|make|create|new)(?: (?:a|the))?(?: new)? scene (?:as |called |named )(.+)$`)) || free.match(/^(?:save|update)(?: the)? scene (.+)$/i) || free.match(/^update(?: the)? (.+) scene$/i) || free.match(/^(?:save|new|add|make|create)(?: a| the)?(?: new)? scene()$/i);
  if (!m || /^(?:save|store|keep) (?:the|this) board$/i.test(free)) return null;
  // "keep this one" and "remember the milk" are not about the view.
  if (!m[1] && !rx(`\\b(?:view|scene|${'what i see|what\'s on screen'})$|^save this$`).test(free)) return null;
  const title = said(m[1] || '') || `Scene ${scenesOf(ctx.board).length + 1}`;
  const v = ctx.viewport;
  if (!v || !(v.w > 0)) throw new Problem('A scene saves what is on screen, so it needs the board open in a browser.');
  const box = sceneBox(ctx.board, v);
  const same = sceneNamed(title, ctx, false);
  if (same) return change([{ op: 'update', id: same.id, patch: box }], `Updated the scene ${same.title}`, null, { scene: same.id });
  const id = `scene_${Math.random().toString(36).slice(2, 12)}`;
  return change([{ op: 'add', item: { id, type: 'scene', title, ...box, by: ctx.by || 'you' } }], `Saved this view as ${title}. Say "go to ${title}" to come back.`, null, { scene: id });
}
function editScene(free, ctx) {
  let m = free.match(/^(?:rename|call) (?:the )?scene (.+?) (?:to|as) (.+)$/i) || free.match(/^(?:rename) (?:the )?(.+?) scene (?:to|as) (.+)$/i);
  if (m) {
    const s = sceneNamed(m[1], ctx); if (!s) throw noScene(said(m[1]), ctx);
    const title = said(m[2]); const taken = sceneNamed(title, ctx, false);
    if (taken && taken !== s) throw new Problem(`There is already a scene called ${quote(taken.title)}`);
    return change([{ op: 'update', id: s.id, patch: { title } }], `Renamed the scene ${s.title} to ${title}`);
  }
  if (/^(?:remove|delete|forget|clear) (?:all )?(?:the |my )?(?:scenes|saved views)$/i.test(free)) {
    const all = scenesOf(ctx.board); if (!all.length) throw new Problem('There are no scenes', 'info');
    return change([{ op: 'remove', ids: all.map((s) => s.id) }], `Removed ${counted(all.length, 'scene')}. Undo brings them back.`);
  }
  m = free.match(/^(?:remove|delete|forget|drop) (?:the )?scene (.+?)\.?$/i) || free.match(/^(?:remove|delete|forget) (?:the )?(.+?) scene\.?$/i);
  if (!m) return null;
  const s = sceneNamed(m[1], ctx); if (!s) throw noScene(said(m[1]), ctx);
  return change([{ op: 'remove', ids: [s.id] }], `Removed the scene ${s.title}`);
}
function goScene(cmd, ctx) {
  const scenes = scenesOf(ctx.board);
  let m = cmd.match(rx(`^(?:(?:go to|show|jump to|switch to|take me to)(?: me)? )?(?:the |my )?(next|previous|prev|last|first) (?:scene|saved view)$`));
  if (m) {
    if (!scenes.length) throw new Problem('There are no scenes yet. Say "save this view as Launch" to make one.', 'info');
    const at = scenes.findIndex((s) => s.id === ctx.scene); const word = m[1].toLowerCase(); const end = scenes.length - 1;
    const i = word === 'first' ? 0 : word === 'last' ? end : word === 'next' ? (at < 0 || at === end ? 0 : at + 1) : at <= 0 ? end : at - 1;
    return showScene(scenes[i]);
  }
  if (/^(?:(?:list|show|read|name|what are)(?: me)?(?: all)?(?: of)?(?: the| my)? )?(?:scenes|saved views)$/i.test(cmd) || /^(?:what|which) scenes (?:are there|do i have)$/i.test(cmd)) {
    return view('say', {}, scenes.length ? `${scenes.length === 1 ? 'There is 1 scene' : `There are ${scenes.length} scenes`}: ${listed(scenes.map((s) => s.title))}` : 'There are no scenes yet. Say "save this view as Launch" to make one.');
  }
  m = cmd.match(/^(?:go(?: back)? to|show|open|jump to|switch to|take me to|return to|zoom to|see|load)(?: me)?(?: the)? (?:scene|saved view)(?: called| named)? (.+)$/i) || cmd.match(/^(?:go(?: back)? to|show|open|jump to|switch to|take me to|return to|zoom to|see|load)(?: me)?(?: the)? (.+?) (?:scene|view)$/i);
  if (m) { const s = sceneNamed(m[1], ctx); if (s) return showScene(s); if (/\bview$/i.test(cmd)) return null; throw noScene(m[1], ctx); }
  m = cmd.match(/^(?:go(?: back)? to|show|open|jump to|switch to|take me to|return to|zoom to|see|load|find)(?: me)? (.+)$/i);
  const s = m && scenes.length && !wordToNumber(m[1]) && sceneNamed(m[1], ctx, false);
  return s ? showScene(s) : null;
}

/* ---- Undo, zoom, theme, model ---- */
/** "Zoom me out", "zoom the board way out", "zoom out so I can see it all": said out loud, a zoom comes with more words round it. */
export function plainZoom(cmd) {
  const m = cmd.match(/^zoom(?: (?:me|us|it|this|that|everything|(?:the |this |my )?(?:whole )?(?:board|whiteboard|view|screen|canvas)))?(?: (back|way|far|right|all the way))? (in|out)\b(.*)$/i);
  if (!m) return cmd;
  const [, far, way, rest] = m; const all = '(?:everything|it all|all of it|all of them|the (?:whole|entire|full) (?:board|thing|picture))';
  if (/out/i.test(way) && new RegExp(`^,?(?: so| to| until| till)(?: that)?(?: (?:i|we))?(?: can| could)?(?: see)? ${all}$`, 'i').test(rest)) return 'show everything';
  return `zoom ${/right|all/i.test(far || '') && !rest ? `all the way ${way}` : `${way}${/way|far/i.test(far || '') ? ' a lot' : ''}`}${rest}`;
}
const times = (text) => (/twice/i.test(text) ? 2 : wordToNumber((text.match(rx(`(${NUMBER}) times`)) || [])[1] || '') || 1);
function simple(cmd) {
  let m = cmd.match(rx(`^(?:undo|reverse|revert|take (?:that|it) back|put (?:that|it) back|oops)(?: (?:that|it|this|the last (?:one|thing|change|step|command|action)|last|my last change))?( twice| ${NUMBER} times| again)?$`));
  if (m) return view('undo', { times: Math.min(20, times(m[1] || '')) });
  m = cmd.match(rx(`^redo(?: (?:that|it|this|the last (?:one|thing|change)))?( twice| ${NUMBER} times| again)?$`));
  if (m) return view('redo', { times: Math.min(20, times(m[1] || '')) });
  if (/^(?:zoom (?:all the way|right) out|zoom out (?:all the way|completely|fully)|(?:show|see|view|fit|find)(?: me)? (?:everything|all|it all|all of it|the (?:whole|entire|full) (?:board|thing|picture)|the board|the overview)|fit(?: (?:to|on|in)(?: the)? (?:screen|window|view))?|zoom to fit|fit (?:everything|it all) (?:in|on(?: the)? screen)|(?:the )?(?:whole|entire) board|overview|zoom to everything|everything)$/i.test(cmd)) return view('fit', {}, 'Showing everything');
  m = cmd.match(rx(`^(?:zoom (in|out)|(?:go |get |move )?(closer|further out|further away|farther out)|make (?:everything|it all|the board) (bigger|smaller|larger))( a (?:bit|little|lot)(?: more)?| more| again| further| twice| ${NUMBER} times)*$`));
  if (m) {
    const out = /out|away|smaller/i.test(m[1] || m[2] || m[3]); const n = /a lot/i.test(cmd) ? 3 : Math.min(8, times(cmd));
    return view(out ? 'zoomOut' : 'zoomIn', { times: n }, out ? 'Zoomed out' : 'Zoomed in');
  }
  m = cmd.match(/^(?:zoom |set (?:the )?zoom )(?:to |in to |out to )?(\d{1,3}) ?(?:%|percent)$/i);
  if (m) return view('zoomScale', { scale: Number(m[1]) / 100 }, `Zoomed to ${m[1]}%`);
  if (/^(?:(?:zoom to )?actual size|reset (?:the )?zoom|zoom to normal|normal size|normal zoom)$/i.test(cmd)) return view('zoomScale', { scale: 1 }, 'Zoomed to 100%');
  if (/^zoom$/i.test(cmd)) throw new Problem('Say "zoom in", "zoom out" or "zoom to 3".');
  if (/^(?:scroll|pan)(?: (?:the )?(?:board|view|screen))?(?: a (?:bit|little|lot))?(?: to the)?(?: (?:left|right|up|down))?(?: a (?:bit|little|lot))?$/i.test(cmd)) throw new Problem('To get around, say "show everything", "zoom to 3" or "find" and a word.');
  m = cmd.match(/^(?:(?:switch|change|go|turn|set|use|put|make)(?: it| the board| the theme| the colou?rs| on)?(?: back)?(?: to| in| into| on)?(?: the)? )?(day|night|light|dark)(?: mode| theme| time| colou?rs?)?(?: on)?$/i);
  if (m) { const night = /night|dark/i.test(m[1]); return view('theme', { theme: night ? 'night' : 'day' }, `Switched to ${night ? 'night' : 'day'} colours`); }
  if (/^(?:switch|toggle|change|flip) (?:the )?(?:theme|colou?rs|day and night)$/i.test(cmd)) return view('theme', { theme: 'toggle' }, 'Switched colours');
  m = cmd.match(/^(?:(?:use|switch to|change to|set|pick|choose|go)(?: the)?(?: model)?(?: to)?(?: the)? )?(fast|fastest|quick|quickest|balanced|best|smartest)(?: model| one| mode| drawing| drawings)?$/i);
  if (m) { const model = /fast|quick/i.test(m[1]) ? 'fast' : /balanced/i.test(m[1]) ? 'balanced' : 'best'; return view('model', { model }, `Drawing with ${model[0].toUpperCase()}${model.slice(1)}`); }
  if (/^(?:stop|cancel|abort|halt|never ?mind|forget (?:it|that))(?: (?:that|it|this|everything|all|drawing|working|(?:the|all|that|this|my) (?:drawings?|jobs?|charts?|requests?)|all drawings))?$/i.test(cmd)) return view('stop');
  if (/^save(?: (?:the|this|my) (?:board|whiteboard)| it| everything)?$/i.test(cmd)) return view('say', {}, 'The board saves itself after every change');
  if (/^(?:help(?: me)?|what can i (?:say|do|ask)(?: here)?|(?:show|open)(?: me)?(?: the)? (?:skydive(?: (?:help|instructions|panel|setup))?|help|commands|instructions|examples)|skydive(?: help)?|how (?:does|do) (?:this|it|i) (?:work|use (?:this|it|skydive)))$/i.test(cmd)) return view('panel', { name: 'skydive' }, 'Opened the Skydive help');
  if (/^(?:close|hide|dismiss|shut)(?: (?:it|this|that|(?:the |this |that )?(?:side )?(?:panel|details?|list|sessions?|session list|sessions list|help|skydive|window|sidebar)))?$/i.test(cmd)) return view('close', {}, 'Closed the panel');
  if (/^(?:(?:show|open|list|see|view)(?: me)?(?: all)?(?: of)?(?: the| my)? (?:sessions|session list|list of sessions|sessions list|sessions panel)|sessions)$/i.test(cmd)) return view('panel', { name: 'sessions', args: {} }, 'Opened the list of sessions');
  return null;
}

/* ---- Sessions ---- */
const STATE_SAY = { working: ['is working', 'are working'], waiting: ['is waiting for you', 'are waiting for you'], idle: ['is idle', 'are idle'], ended: ['has ended', 'have ended'] };
function byState(cmd, ctx) {
  let m = cmd.match(rx(`^(?:show|find|see|list|open|zoom to|go to|which|what|where are)(?: me)?(?: all| only| just)*(?: of)?(?: the| my)? (${STATE_WORD})(?: (?:sessions?|ones|cards))?$`))
    || cmd.match(rx(`^(?:which|what|who|whose)(?: (?:sessions?|ones|cards))?(?: is| are|'s| has| have)? (?:currently |still )?(${STATE_WORD}|needs? me|need my attention)(?: (?:for|on) me| right)?$`)) || cmd.match(/^(?:show(?: me)? )?(?:what|who) (needs? me|needs? my attention|needs? attention)$/i);
  m ||= cmd.match(rx(`^(?:(?:show|find|see|list|open|zoom to|go to)(?: me)?(?: all| only| just)?(?: of)? )?(?:the |my |any )?(?:ones|sessions?|cards)(?: (?:that|which|who)(?:'s| is|'re| are| have| has)?)?(?: currently| still)? (${STATE_WORD})(?: right)?$`));
  if (!m) return null;
  const state = /^need/i.test(m[1]) ? 'waiting' : STATES[m[1].toLowerCase()];
  const list = ctx.sessions.filter((s) => s.state === state);
  if (!list.length) throw new Problem(`No session ${STATE_SAY[state][0]}${state === 'ended' ? '' : ' right now'}`, 'info');
  const items = seen(ctx.board).filter((i) => i.type === 'session' && list.some((s) => s.id === i.sessionId));
  const say = `${counted(list.length, 'session')} ${STATE_SAY[state][list.length === 1 ? 0 : 1]}${items.length ? `: ${nameOf(items.map((i) => i.id), ctx.board, items.length > 5 ? 'on the board' : '').replace('on the boards', 'on the board')}` : ', not on the board'}`;
  return view('state', { state, ids: items.map((i) => i.id) }, say);
}
const only = (found, ctx, types) => found && found.ids.length === 1 && types.includes(ctx.board.items[found.ids[0]].type) ? ctx.board.items[found.ids[0]] : null;
function swarm(cmd, ctx) {
  let m = cmd.match(/^(?:hide|close|collapse|remove|delete|put away|clear) (?:the )?(?:swarm|subagents|sub-?agents|agents)(?: (?:of|for|from|in) (.+))?$/i);
  if (m) {
    const card = m[1] ? only(refs(m[1], ctx, { sounds: false }), ctx, ['session']) : null; if (m[1] && !card) return null;
    const agents = seen(ctx.board).filter((i) => i.type === 'agent' && (!card || i.sessionId === card.sessionId));
    if (!agents.length) throw new Problem('There are no subagent cards on the board', 'info');
    const owners = new Set(agents.map((a) => a.sessionId));
    const frames = seen(ctx.board).filter((i) => i.type === 'frame' && i.by === 'board' && /^Swarm of /.test(i.title || '') && seen(ctx.board).some((c) => c.type === 'session' && owners.has(c.sessionId) && (i.title === `Swarm of ${c.n}` || seen(ctx.board).some((a) => a.type === 'arrow' && a.from.id === c.id && a.to.id === i.id))));
    return removed({ ids: [...frames, ...agents].map((i) => i.id) }, ctx, counted(agents.length, 'subagent card'));
  }
  m = cmd.match(/^(?:show|open|see|expand|reveal|display|view)?(?: me)?(?: ?the)? ?(?:swarm|subagents?|sub-?agents?|agents)(?: (?:of|for|from|in|on|under) (.+)| (\S+))?$/i) || cmd.match(/^(?:show|open|see|expand)(?: me)? (.+?)'s (?:swarm|subagents|sub-?agents|agents)$/i);
  if (!m || (!m[1] && !m[2] && /^(?:agents?|subagents?)$/i.test(cmd))) return null;
  const named = m[1] || m[2]; let item;
  if (named) {
    const found = refs(named, ctx); if (!found) return null;
    item = ctx.board.items[found.ids[0]];
    if (found.ids.length > 1) throw new Problem('Show one swarm at a time, for example "show the swarm of 3".');
    if (item.type !== 'session') throw new Problem(`${nameOf(found.ids, ctx.board)} is not a session. Say the number on a session card.`);
  } else {
    const cards = seen(ctx.board).filter((i) => i.type === 'session' && ctx.sessions.find((s) => s.id === i.sessionId)?.subagents?.total > 0);
    item = cards.find((c) => (ctx.selection || []).includes(c.id)) || (cards.length === 1 ? cards[0] : null);
    if (!item) throw new Problem(cards.length ? `Say which one, for example "show the swarm of ${cards[0].n}". Sessions with subagents: ${listed(cards.map((c) => c.n))}.` : 'No session on the board has subagents', cards.length ? 'problem' : 'info');
  }
  return view('swarm', { id: item.id, sessionId: item.sessionId }, `Showing the swarm of ${item.n}`);
}
function details(cmd, ctx) {
  const m = cmd.match(/^(?:show|open|see|give|view|get)(?: me)?(?: the)? details?(?: (?:of|for|about|on))? (.+)$/i) || cmd.match(/^(?:show|open)(?: me)? (.+?)'s? details$/i)
    || cmd.match(/^(?:details?) (?:of|for|about|on) (.+)$/i) || cmd.match(/^what(?:'s| is) (.+?) (?:doing|up to|working on)(?: right)?$/i) || cmd.match(/^(?:tell me about) (.+)$/i) || cmd.match(/^(?:open|click|press)(?: up)? (.+?)(?: up)?$/i);
  const found = m && refs(m[1], ctx, { everything: false }); if (!found) return null;
  const item = ctx.board.items[found.ids[0]];
  if (found.ids.length > 1) { if (/^(?:open|show)/i.test(cmd)) throw new Problem(`Open one at a time, for example "open ${item.n || 3}".`); return null; }
  if (item.type === 'session' || item.type === 'agent') return view('openSession', { sessionId: item.sessionId, id: item.id }, `Opened ${nameOf(found.ids, ctx.board)}`);
  return /^(?:open|click|press|show)/i.test(cmd) ? view('zoomTo', { ids: found.ids }, `Showing ${nameOf(found.ids, ctx.board)}`) : null;
}
/** The board only watches sessions. Saying so beats drawing a picture of the request. */
function hands(cmd, ctx) {
  const m = cmd.match(/^(?:stop|kill|end|quit|cancel|pause|resume|restart|terminate) (.+)$/i); const talk = !m && cmd.match(rx(`^(?:tell|ask|message|reply to|answer|prompt) ((?:(?:session|card|number) )?#?${NUMBER})\\b(?: .+)?$`));
  let found = null; if (m || talk) found = refs((m || talk)[1], ctx, { sounds: false, everything: false });
  if (!found || !found.ids.every((id) => ['session', 'agent'].includes(ctx.board.items[id].type))) return null;
  const name = nameOf(found.ids, ctx.board);
  throw new Problem(talk ? `The board only watches sessions. To talk to ${name}, use the window it runs in. "Open ${name}" shows how to resume it.` : `The board only watches sessions. To stop or restart ${name}, use the window it runs in.`);
}

/* ---- Select, find, zoom to ---- */
function select(cmd, ctx) {
  if (/^(?:deselect|unselect)(?: (?:all|everything|it|them|this|that))?$|^(?:clear|drop|cancel) (?:the |my )?selection$|^select (?:nothing|none)$/i.test(cmd)) return view('select', { ids: [] }, 'Nothing is selected now');
  let m = cmd.match(/^add (.+) to (?:the |my )?selection$/i); let found = m && refs(m[1], ctx);
  if (found) { const ids = [...new Set([...(ctx.selection || []), ...found.ids])]; return view('select', { ids }, `Selected ${nameOf(ids, ctx.board)}`); }
  m = cmd.match(/^(?:select|pick|choose|grab)(?: also)? (.+?)(?: too| as well)?$/i); found = m && refs(m[1], ctx);
  if (!found) return null;
  const ids = found.ids.filter((id) => ctx.board.items[id].type !== 'arrow' || !found.everything);
  return view('select', { ids }, `Selected ${nameOf(ids, ctx.board, found.kind)}`);
}
function edit(cmd, ctx) {
  const m = cmd.match(/^edit(?: the (?:text|words) (?:of|in|on))? (.+)$/i); const found = m && refs(m[1], ctx, { everything: false });
  const item = only(found, ctx, ['note', 'text', 'shape', 'frame']);
  return item ? view('edit', { id: item.id }, `Type the new words for ${item.n}`) : null;
}
function find(cmd, ctx) {
  let m = cmd.match(/^(?:zoom|go|jump|fly|move|take me|focus|cent(?:er|re)|navigate|get)(?: in| over| back| closer)?(?: to| on| onto| into) (.+)$/i); const go = Boolean(m);
  if (!m) m = cmd.match(/^(?:show|see|view|look at|look for|find|reveal|locate|search for|search|where is|where's|where are|bring up|point to|point at|focus)(?: me)?(?: where)? (.+?)(?: is| are)?$/i);
  if (!m) return null;
  const found = refs(m[1], ctx);
  if (found) return found.everything ? view('fit', {}, 'Showing everything') : view('zoomTo', { ids: found.ids }, `Showing ${nameOf(found.ids, ctx.board, found.kind)}`);
  if (/^(?:show|see|view|look at|reveal|bring up|focus)/i.test(cmd)) return null; // "Show tool calls by project" is for Claude.
  const query = said(m[1]).replace(/^(?:the|a|an|my|any|anything|something|everything|things?|notes?|cards?|sessions?)(?: (?:about|with|that says?|mentioning|called|saying|on))? /i, '');
  const terms = keywords(query).filter((w) => !/^(?:session|sessions|note|notes|card|cards|box|chart|drawing)$/.test(w));
  const hits = terms.length ? seen(ctx.board).filter((i) => mentions(wordsOfItem(i, ctx.sessions), terms)) : [];
  if (hits.length) { const ids = hits.map((i) => i.id); return view('zoomTo', { ids }, hits.length === 1 ? `Found it: ${nameOf(ids, ctx.board)}` : `Found ${counted(hits.length, 'match')}: ${listed(hits.slice(0, 8).map((i) => i.n || 'an arrow'))}`); }
  // A question about the sessions, such as "find the longest session", is for Claude to work out.
  if (/\b(?:most|least|longest|biggest|busiest|slowest|oldest|\w{3,}est|which|why|how|what|average|total|between|per)\b/i.test(query) || query.split(' ').length > 6) return null;
  const away = ctx.sessions.find((s) => mentions(s.title || '', terms));
  if (away) throw new Problem(`"${away.title}" is not on the board. Say "add session ${query} back" to put it there.`);
  if (go && !/^(?:zoom|go|jump|take me)/i.test(cmd)) return null;
  if (elsewhere(cmd, ctx.sources)) return null; // "Find my grades in Helium" is about that app, and Claude can have it read.
  throw new Problem(`Nothing on the board mentions "${query}"`);
}

export const looking = { free: [saveScene, editScene], first: [simple, goScene, byState, swarm, select, hands, details, edit], last: [find] };
