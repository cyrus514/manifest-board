// Rules that change what is on screen, not the board: zoom, find, scenes, panels, undo, the drawing model. Pure, no DOM.
import { boxOf, canBeLive, isLive, sceneBox, scenesOf } from '../shared/ops.js';
import { withContents } from '../shared/place.js';
import { change } from './add.js';
import { removed } from './clear.js';
import { backIn } from './hands.js';
import { COLOR, colorOf, counted, described, elsewhere, fold, keywords, listed, mentions, named, nameOf, NUMBER, plural, Problem, refs, said, seen, STATE_WORD, stateOf, STATES, unsure, wordsOfItem, wordToNumber } from './words.js';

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
/** Only the board knows its scenes, so asking Claude would not help. "Show the opening scene" without any may be something to draw. */
const noScene = (name, ctx, sure = true) => {
  const all = scenesOf(ctx.board).map((s) => s.title);
  return new Problem(all.length ? `There is no scene called ${quote(name)}. The scenes are ${listed(all.slice(0, 8))}.` : `There is no scene called ${quote(name)}. Say "save this view as ${name}" to make it.`, 'problem', null, sure || all.length > 0);
};
const showScene = (s) => view('scene', { id: s.id, box: { x: s.x, y: s.y, w: s.w, h: s.h } }, `Showing ${s.title}`);

/** Scene names come from free text, so these see the words before the last full stop goes. */
function saveScene(free, ctx) {
  const m = free.match(rx(`^(?:save|store|remember|keep|bookmark|add)(?: (?:this|the|my|current|what i see|what's on screen))+(?: current)?(?: ${VIEW})?(?: (?:as|called|named)(?: (?:a|the) (?:new )?scene)?(?: (?:called|named))?(?: (.+))?)?$`))
    || free.match(rx(`^(?:save|add|make|create|new)(?: (?:a|the))?(?: new)? scene (?:as |called |named )(.+)$`)) || free.match(/^(?:save|update)(?: the)? scene (.+)$/i) || free.match(/^update(?: the)? (.+) scene$/i) || free.match(/^(?:save|new|add|make|create)(?: a| the)?(?: new)? scene()$/i) || free.match(/^save view()$/i) || free.match(rx(`^(?:call|name) (?:this|the|my) (?:current )?${VIEW} (.+)$`));
  if (!m || /^(?:save|store|keep) (?:the|this) board$| as an? (?:pdf|png|jpe?g|picture|image|photo|file|document|screenshot)$/i.test(free)) return null;
  // "keep this one" and "remember the milk" are not about the view.
  if (!m[1] && !rx(`\\b(?:view|scene|spot|place|${'what i see|what\'s on screen'})$|^save this$`).test(free)) return null;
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
  if (/^(?:remove|delete|forget|drop|clear) (?:the |my |this |that )?(?:scene|saved view)\.?$/i.test(free)) {
    const all = scenesOf(ctx.board); if (!all.length) throw new Problem('There are no scenes', 'info'); const one = all.length === 1 ? all[0] : /th(?:is|at) /i.test(free) && all.find((s) => s.id === ctx.scene);
    if (!one) throw new Problem(`Say which scene, for example "delete the scene ${all[0].title}". The scenes are ${listed(all.slice(0, 8).map((s) => s.title))}.`, 'problem', null, true);
    return change([{ op: 'remove', ids: [one.id] }], `Removed the scene ${one.title}`);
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
  if (m) { const s = sceneNamed(m[1], ctx); if (s) return showScene(s); if (/\bview$/i.test(cmd)) return null; throw noScene(m[1], ctx, !/^(?:show|see|open|load)/i.test(cmd)); }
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
const ALL = '(?:everything|it all|all(?: of (?:it|them|these|those|the (?:cards|things)))?|them all|(?:the )?(?:whole )?board|the (?:text|cards|things) all)';
const times = (text) => (/twice/i.test(text) ? 2 : wordToNumber((text.match(rx(`(${NUMBER})(?: times| (?:last )?(?:changes|things|steps|actions|commands|moves))?$`)) || [])[1] || '') || 1);
const LOST = '(?:deleted|removed|cleared|erased|lost|threw (?:away|out)|got rid of|took (?:off|away)|did|moved|changed|had)';
const GONE = `(?:that|it|this|them|those|these|(?:it|them|those|these|that) all|all of (?:it|them|that|this|those)|everything|all|the (?:board|whole (?:board|thing)|lot)|(?:what(?:ever)?|everything|all|all that|the (?:ones?|things?|cards?|stuff|charts?|drawings?))(?: that)? (?:(?:i|you|we)(?: have|'ve| had)?(?: just)? ${LOST}|was(?: just)? (?:there|here|${LOST})|(?:is|are|went) (?:gone|missing))|the (?:last|deleted|removed|missing|old) (?:ones?|things?|cards?|stuff|charts?|drawings?))`;
const HOW_IT_WAS = `(?: (?:to )?(?:(?:where|how|the way|what|as|like) (?:it|they|that|everything) (?:was|were|looked)|the way (?:it|they) (?:was|were)|its place))?(?: before)?`;
/** Taking the last change back, in the words people have for it. "Go back to Launch" is a scene and "bring session 3 back" a card. */
const BACK = [
  `(?:bring|put|get|give me|have|take|change|move|turn|switch|set) ${GONE} back${HOW_IT_WAS}(?: again)?`, `(?:bring|put|get|give me|take) back ${GONE}`, `(?:restore|undelete|unremove|recover|un-?clear|revert)(?: ${GONE})?${HOW_IT_WAS}`, `i (?:want|need) ${GONE} back`,
  `(?:go|step|take me|move|jump) back(?: (?:a|one) (?:step|change|bit)| once| one| to (?:before|how (?:it|things|everything) (?:was|were)|the way (?:it|things) (?:was|were)))?(?: before| again)?`, 'back(?: (?:a|one) step| one)?', '(?:no,? )*not (?:that|this|like (?:that|this))',
  `undo (?:the |my |that |this )?(?:last |previous |latest )?(?:deletion|delete|removal|remove|clear(?:ing)?|move|change|command|action|step|edit|thing|one|connection|resize|tidy(?: up)?)(?: (?:that )?(?:i|you|we)(?: just)? (?:did|made))?`, '(?:get rid of|cancel|drop|discard|take back) (?:that|the|my|this)(?: last)? change', `(?:make (?:it|everything) |put (?:it|everything) )?(?:back to |like )(?:(?:how|the way|what) (?:it|things|everything) (?:was|were)(?: before)?|before)`,
  `(?:i|it|you|claude)(?: just)? (?:accidentally|mistakenly) ${LOST}(?: \\S+){1,4}`, `(?:i|it|you|claude)(?: just)? ${LOST}(?: \\S+){1,4} by (?:accident|mistake)`, 'undo what (?:i|you|we) (?:just )?did', '(?:whoops|oops|my bad)(?: (?:undo|go back)(?: (?:that|it))?)?',
  `(?:that|this|it)(?: was|'s| is)(?: a| an)? (?:mistake|accident|wrong|not (?:right|what i (?:want(?:ed)?|meant|said|asked(?: for)?)))`, `i (?:didn't|did not|didnt) (?:mean|want|ask for|say)(?: to(?: do)?)? (?:that|it|this)`, `(?:don't|do not|dont) do that`,
].map((f) => rx(`^${f}$`));
const ALL_SEEN = [
  '(?:zoom (?:all the way|right) out|zoom out (?:all the way|completely|fully)|zoom to (?:fit|everything)|(?:the )?(?:whole|entire) board|overview|everything|full view|bird\'?s? ?eye view)',
  '(?:show|see|view|fit|find|frame|cent(?:er|re)|get)(?: me)?(?: back)?(?: to)? (?:everything|all|it all|all of it|all of them|all the (?:cards|things)|the (?:whole|entire|full) (?:board|thing|picture|view)|the board|the view|the overview|my (?:whole )?board)(?: (?:in|on|into|to|at)(?: (?:the|my|one))? ?(?:screen|window|view|page|once|the same time|in))?',
  'fit(?: (?:it|this|the board|my board))?(?: (?:all|everything))?(?: (?:to|on|in|into)(?: (?:the|my))? ?(?:screen|window|view|page)?)?', "(?:i )?(?:can'?t|cannot|can not|don'?t) see (?:everything|it all|all of it|all of them|the whole (?:thing|board)|anything)", "where(?:'s| is| are| did)? (?:everything|my (?:stuff|things|cards|board)|all my (?:stuff|things|cards))(?: go| gone)?", "i(?:'m| am) lost", '(?:reset|cent(?:er|re)) (?:the |my )?(?:view|camera|position)',
  '(?:go|take me|bring me|get me)(?: back)?(?: to)?(?: the)? (?:home|start|beginning)',
].map((f) => rx(`^${f}$`));
const NIGHT = '(?:night|dark|darker)'; const DAY = '(?:day|light|lighter|bright|brighter)'; const PAGE = '(?:background|back ground|board|whiteboard|theme|colou?rs?|colou?r scheme|screen|page|canvas|app|mode|everything|whole thing)';
/** Day or night colours, or null. "Make it white" is about a thing, so black and white need the word for the page. */
function shade(cmd) {
  if (/^(?:turn |switch )?(?:off (?:the )?lights?|(?:the )?lights? (?:off|out))$/i.test(cmd)) return 'night'; if (/^(?:turn |switch )?(?:on (?:the )?lights?|(?:the )?lights? (?:back )?on)$/i.test(cmd)) return 'day';
  let m = cmd.match(rx(`^(?:(?:it|this|that|(?:the |my )?${PAGE})(?:'?s| is| are| looks?)? |still )*(?:way |far |a (?:little )?bit |a little |much |just )*too (?:(bright|light|white)|dark|black|dim)(?: in here| for me| for my eyes| now)?$`)); if (m) return m[1] ? 'night' : 'day';
  m = cmd.match(rx(`^(?:turn off|switch off|disable|exit|leave|stop|get out of|get rid of|no(?: more)?|no longer)(?: using)?(?: the)? (?:(${NIGHT})|${DAY})(?: ${PAGE})$`)) || cmd.match(rx(`^(?:turn |switch )?(?:the )?(?:(${NIGHT})|${DAY}) ${PAGE} off$`)); if (m) return m[1] ? 'day' : 'night';
  m = cmd.match(rx(`^(?:(?:(?:switch|change|go|turn|set|use|put|make|have|give me|show(?: me)?|enable|activate|i (?:want|prefer|like))(?: (?:back|over))?(?: (?:it|this|me|(?:the |my |this )?(?:whole )?${PAGE}(?: ${PAGE})?|on))?(?: (?:back|over|all|look|be))?(?: to| in| into| on)?(?: (?:the|a|an))?(?: more)? )|(?:${PAGE} (?:in|to) ))?(?:(${NIGHT}|black)|(${DAY}|white))(?: ${PAGE}| time| version)?(?: on| again)?$`)); if (!m) return null;
  return /\b(?:black|white)$|\b(?:black|white) /i.test(cmd) && !rx(`\\b${PAGE.replace('|colou?rs?', '').replace('|everything|whole thing', '')}\\b`).test(cmd) ? null : m[1] ? 'night' : 'day';
}
function simple(cmd, ctx) {
  let m = cmd.match(rx(`^(?:undo|reverse|revert|take (?:that|it) back|put (?:that|it) back|oops)(?: (?:that|it|this|the last (?:one|thing|change|step|command|action)|last|my last change))?( twice| ${NUMBER} times| again)?$`)) || cmd.match(rx(`^(?:undo|go back)(?: (?:the |my )?last)?( ${NUMBER}(?: (?:changes|things|steps|actions|commands|moves|times))?)$`)) || (BACK.some((form) => form.test(cmd)) && ['', '']);
  if (m) return backIn(ctx, times(m[1] || '')) || view('undo', { times: Math.min(20, times(m[1] || '')) });
  m = cmd.match(rx(`^(?:redo|undo (?:the|that|my) undo|go forwards?)(?: (?:that|it|this|the last (?:one|thing|change)))?( twice| ${NUMBER} times| again)?$`));
  if (m) return view('redo', { times: Math.min(20, times(m[1] || '')) });
  if (/^undo (?:everything|it all|all(?: (?:of )?(?:it|that|this|them))?)(?: (?:that )?(?:i|you|we)(?:'ve| have)?(?: just)? (?:did|done|changed))?$/i.test(cmd)) return view('undo', { times: 1, more: true });
  if (ALL_SEEN.some((form) => form.test(cmd))) return view('fit', {}, 'Showing everything');
  m = cmd.match(rx(`^(?:zoom (in|out)|(?:go |get |move |come )?(closer|further out|further away|farther out|back (?:up|away|out|off))|make ${ALL} (?:look |appear )?(?:a (?:little )?bit |a little |a lot |much |even |way )*(bigger|smaller|larger)(?: on (?:the |my )?screen)?)( a (?:(?:little )?bit|little|lot)(?: more)?| more| again| further| twice| ${NUMBER} times)*$`));
  // "It's too small", with nothing picked, is about how close they are.
  if (m && ctx.selection?.length && /\b(?:them|these|those)\b/i.test(cmd)) m = null; m ||= cmd.match(rx(`^(?:enlarge|blow up|(shrink|zoom out)) ${ALL}(?: a (?:(?:little )?bit|little|lot))?$`)); if (m && !m[2] && !m[3] && /^(?:enl|blow|shr)/i.test(cmd)) m = [m[0], m[1] ? 'out' : 'in'];
  const far = !m && !ctx.selection?.length && cmd.match(/^(?:(?:it|this|that|everything|the board|the text|the (?:words|cards))(?:'?s| is| are|'re)|still|(?=too))(?: ?(?:all|way|a bit|a little|just|still))* ?too (small|tiny|far(?: away)?|big|large|close|zoomed (?:in|out))(?: to (?:read|see))?$/i); if (far) m = ['', /small|tiny|far|out$/i.test(far[1]) ? 'in' : 'out'];
  if (m) {
    const out = /out|away|smaller|back/i.test(m[1] || m[2] || m[3]); const n = /a lot/i.test(cmd) ? 3 : Math.min(8, times((m[0].match(rx(`(twice|${NUMBER} times)`)) || [''])[0]));
    return view(out ? 'zoomOut' : 'zoomIn', { times: n }, out ? 'Zoomed out' : 'Zoomed in');
  }
  m = cmd.match(rx(`^(?:zoom |set (?:the )?zoom )(?:to |in to |out to |in |out )?(${NUMBER}) ?(?:%|percent)$`)); const per = m && wordToNumber(m[1]);
  if (per > 0 && per < 1000) return view('zoomScale', { scale: per / 100 }, `Zoomed to ${per}%`);
  if (/^(?:(?:zoom to )?actual size|reset (?:the )?zoom|zoom to normal|normal size|normal zoom)$/i.test(cmd)) return view('zoomScale', { scale: 1 }, 'Zoomed to 100%');
  if (/^zoom$/i.test(cmd)) return ctx.selection?.length ? view('zoomTo', { ids: ctx.selection }, `Showing ${nameOf(ctx.selection, ctx.board)}`) : view('zoomIn', { times: 1 }, 'Zoomed in');
  if (/^(?:(?:scroll|pan)(?: (?:the )?(?:board|view|screen))?|go(?: over)?|look|(?:move|slide|shift) (?:the |my )?(?:view|screen|camera|window))(?: a (?:bit|little|lot))?(?: to the| to)?(?: (?:left|right|up|down))(?: a (?:bit|little|lot)| more)?$|^(?:scroll|pan)(?: around)?$/i.test(cmd)) {
    const way = cmd.match(/\b(left|right|up|down)\b/i)?.[1].toLowerCase(); if (!way) return view('fit', {}, 'Showing everything');
    const far = /bit|little/i.test(cmd) ? 0.25 : /\blot\b/i.test(cmd) ? 1 : 0.6; return view('pan', { x: { left: -far, right: far }[way] || 0, y: { up: -far, down: far }[way] || 0 }, way === 'up' || way === 'down' ? `Moved the view ${way}` : `Moved the view to the ${way}`);
  }
  const theme = shade(cmd); if (theme) return view('theme', { theme }, `Switched to ${theme} colours`);
  if (/^(?:switch|toggle|change|flip|swap) (?:the )?(?:theme|colou?rs|mode|day and night|background|(?:light|dark)(?: and | or |\/)(?:light|dark)(?: mode)?)$/i.test(cmd)) return view('theme', { theme: 'toggle' }, 'Switched colours');
  if (rx(`^(?:make|turn|change|set|colou?r|paint) the (?:background|board|whiteboard|canvas|page|theme)(?: colou?r)?(?: to| into)? ${COLOR}$|^${COLOR} (?:background|board|theme)$`).test(cmd)) throw new Problem('The board itself is light or dark. Say "dark mode" or "light mode".', 'info');
  m = cmd.match(/^(?:(?:use|switch to|change to|set|pick|choose|go)(?: the)?(?: model)?(?: to)?(?: the)? )?(fast|fastest|quick|quickest|balanced|best|smartest)(?: model| one| mode| drawing| drawings)?$/i);
  if (m) { const model = /fast|quick/i.test(m[1]) ? 'fast' : /balanced/i.test(m[1]) ? 'balanced' : 'best'; return view('model', { model }, `Drawing with ${model[0].toUpperCase()}${model.slice(1)}`); }
  if (/^(?:stop|cancel|abort|halt|never ?mind|forget (?:it|that))(?: (?:that|it|this|everything|all|drawing|working|(?:the|all|that|this|my) (?:drawings?|jobs?|charts?|requests?)|all drawings))?$/i.test(cmd)) return view('stop');
  if (/^save(?: (?:the|this|my) (?:board|whiteboard)| it| everything)?$/i.test(cmd)) return view('say', {}, 'The board saves itself after every change');
  if (/^(?:help(?: me)?|what (?:can|could) (?:i|you) (?:say|do|ask)(?: here| for me)?|what are you able to do|(?:show|open)(?: me)?(?: the)? (?:skydive(?: (?:help|instructions|panel|setup))?|help|commands|instructions|examples)|skydive(?: help)?|how (?:does|do) (?:this|it|i) (?:work|use (?:this|it|skydive)))$/i.test(cmd)) return view('panel', { name: 'skydive' }, 'Opened the Skydive help');
  if (/^(?:close|hide|dismiss|shut)(?: (?:it|this|that|(?:the |this |that )?(?:side )?(?:panel|details?|list|sessions?|session list|sessions list|help|skydive|window|sidebar)))?$/i.test(cmd)) return view('close', {}, 'Closed the panel');
  if (/^(?:(?:show|open|list|see|view|find|bring up|pull up|go to)(?: me)?(?: a list of)?(?: all)?(?: of)?(?: the| my)?(?: recent| latest| other)? (?:sessions|session list|list of sessions|sessions list|sessions panel)|(?:my |all (?:of )?my |all )?sessions|(?:what|which) sessions (?:do i have|are there|have i got)|where are (?:all )?my sessions)$/i.test(cmd)) return view('panel', { name: 'sessions', args: {} }, 'Opened the list of sessions');
  if (/^(?:show|open)(?: me)?(?: the| a)? (?:side ?)?(?:panel|bar)$/i.test(cmd)) return view('panel', { name: 'sessions', args: {} }, 'Opened the list of sessions');
  return null;
}

/* ---- Drawings that keep checking by themselves ---- */
const SELF = '(?:by (?:itself|themselves)|itself|themselves|on (?:its|their) own|automatically|all the time|constantly|continuously|live|non ?-?stop|in real ?-?time|every (?:single )?(?:second|minute|few seconds|\\d+ seconds))';
const LOOKING = '(?:checking|following|watching|updating|refreshing|monitoring|tracking|syncing|keeping (?:an eye on|track of)|looking at)'; const UPDATES = 'live (?:updates?|checking|checks?|following|mode)'; const OF = '(?: (?:for|of|on|in) (.+?))?';
const GO_LIVE = [`(?:make|set|turn|switch|have) (.+?) (?:to |go |be )?live`, `keep (.+?) (?:live|up to date|updated|current|fresh|updating|checking|refreshing|in sync)(?: ${SELF})*`, `(?:make|have|let|get) (.+?) (?:to )?(?:keep )?(?:update|check|refresh|updating|checking|refreshing)(?: ${SELF})+`, `(?:update|refresh|check|sync|reload) (.+?)(?: ${SELF})+`,
  `(?:keep ${LOOKING}|keep (?:an eye|tabs) on|keep track of|start ${LOOKING}|follow|watch|monitor|track) (.+?)(?: again| ${SELF})*`, `(?:turn on|switch on|start|resume|continue|restart|enable)(?: the| my| all)* ${UPDATES}${OF}(?: again)?`, `(?:turn|switch) (?:the )?${UPDATES} (?:back )?on${OF}(?: again)?`, '(?:resume|unpause) (.+)'].map((f) => rx(`^${f}$`));
const NOT_LIVE = [`(?:stop|quit|pause|end|don'?t keep|no more) ${LOOKING}(?: (.+?))?(?: ${SELF})*`, `(?:stop|keep) (.+?) from (?:checking|updating|refreshing|following|being live|going live)(?: ${SELF})*`, `(?:make|set|turn|switch) (.+?) (?:to )?(?:not live|static|off live)`, `(?:turn off|switch off|stop|pause|end|disable|cancel)(?: the| my| all)* ${UPDATES}${OF}`, `(?:turn|switch) (?:the )?${UPDATES} off${OF}`, '(?:unfollow|pause) (.+)'].map((f) => rx(`^${f}$`));
/** "Make 3 live", "keep 3 up to date", "stop checking 2", "pause the live updates". Only what is read from an app's window or a web page can be followed; "keep an eye on my orders" is a wish for something new. */
function live(cmd, ctx) {
  const off = NOT_LIVE.map((form) => cmd.match(form)).find(Boolean); const m = off || GO_LIVE.map((form) => cmd.match(form)).find(Boolean); if (!m) return null;
  const drawings = seen(ctx.board).filter((i) => i.type === 'visual' && i.feeds?.length); const on = drawings.filter(isLive); const able = drawings.filter((i) => isLive(i) || i.feeds.some(canBeLive));
  const what = (m[1] || '').trim(); let found; let all = !what;
  if (!all) {
    // With nothing picked, "that" is the only one it can be about.
    const near = off ? on : able; const vague = /^(?:it|this|that|them|these|those)$/i.test(what); if (vague && !ctx.selection?.length && !ctx.recent?.length && (near.length === 1 || (near.length && /^th[eo]/i.test(what)))) found = { ids: near.map((i) => i.id) };
    found ||= refs(what, ctx, { names: 'all', loose: 'all', sounds: false }); if (!found) return null; all = Boolean(found.everything);
  }
  const items = all ? (off ? on : able) : found.ids.map((id) => ctx.board.items[id]); const chosen = items.filter((i) => able.includes(i));
  if (!chosen.length) {
    if (/^(?:un)?pause |^resume /i.test(cmd) && !all) return null; // "Pause 5" can be about a session.
    const rest = all ? drawings : items.filter((i) => drawings.includes(i)); const name = nameOf(rest.map((i) => i.id), ctx.board); const s = rest.length === 1 ? 's' : '';
    if (off && all) throw new Problem('No drawing is following an app or a page right now', 'info');
    // "Keep track of my ideas" is no question about the frame called Ideas.
    if (!rest.length) { if (!all && !/\d|^(?:it|this|that|them|these|those)$/i.test(what) && !/^(?:make|stop|turn|set)/i.test(cmd)) return null; throw new Problem(`${all ? 'Nothing on the board reads' : `${nameOf(items.map((i) => i.id), ctx.board)} read${items.length === 1 ? 's' : ''} nothing`} from an app or the web, so there is nothing to ${off ? 'stop' : 'keep checking'}`, 'info'); }
    if (rest.every((i) => i.feeds.every((f) => ['session', 'board'].includes(f.from)))) throw new Problem(`${name} show${s} what the board itself knows, so ${s ? 'it is' : 'they are'} always up to date`, 'info');
    const often = rest.map((i) => Math.min(...i.feeds.map((f) => (['youtube', 'mac'].includes(f.from) ? 1 : f.every || (['twitch', 'ai-usage', 'github'].includes(f.from) ? 5 : Infinity))))); const most = Math.max(...often); const every = most === 1 ? 'every minute' : most <= 10 ? 'every few minutes' : `every ${most} minutes`;
    throw new Problem(most < Infinity ? `${name} ${off ? `check${s} again ${every}. To end that, remove ${s ? 'it' : 'them'}` : `already check${s} again ${every} while the board is open`}` : `${name} cannot check by ${s ? 'itself' : 'themselves'}. Say "refresh ${rest[0].n}" to read it again.`, 'info');
  }
  const change_ = chosen.filter((i) => (off ? isLive(i) : i.feeds.some((f) => canBeLive(f) && !f.live))); const ids = (change_.length ? change_ : chosen).map((i) => i.id); const name = nameOf(ids, ctx.board); const s = ids.length === 1;
  if (!change_.length) throw new Problem(off ? `${name} ${s ? 'is' : 'are'} not checking by ${s ? 'itself' : 'themselves'}` : `${name} already check${s ? 's' : ''} by ${s ? 'itself' : 'themselves'}`, 'info', ids);
  const left = items.filter((i) => !able.includes(i)); const but = left.length && !all ? ` ${nameOf(left.map((i) => i.id), ctx.board)} cannot do that.` : '';
  return change(change_.map((i) => ({ op: 'update', id: i.id, patch: { feeds: i.feeds.map(({ live: was, ...f }) => (!off && (was || canBeLive(f)) ? { ...f, live: true } : f)) } })), `${off ? `${name} no longer check${s ? 's' : ''} by ${s ? 'itself' : 'themselves'}. "Refresh ${change_[0].n}" still works.` : `${name} now check${s ? 's' : ''} by ${s ? 'itself' : 'themselves'} while the board is open${but && '.'}`}${but}`, ids);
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
    if (item.type !== 'session') throw new Problem(`${nameOf(found.ids, ctx.board)} is not a session, so it has no subagents`);
  } else {
    const cards = seen(ctx.board).filter((i) => i.type === 'session' && ctx.sessions.find((s) => s.id === i.sessionId)?.subagents?.total > 0);
    // Of several, the one that has most of them at work now. Which one that is, is said.
    const busy = (c) => { const s = ctx.sessions.find((x) => x.id === c.sessionId); return [s.subagents.running || 0, s.updatedAt || 0]; };
    item = cards.find((c) => (ctx.selection || []).includes(c.id)) || [...cards].sort((a, b) => busy(b)[0] - busy(a)[0] || busy(b)[1] - busy(a)[1])[0];
    if (!item) throw new Problem('No session on the board has subagents', 'info');
    const more = cards.filter((c) => c !== item).map((c) => c.n); if (more.length) return view('swarm', { id: item.id, sessionId: item.sessionId }, `Showing the swarm of ${item.n}. ${listed(more)} ${more.length > 1 ? 'have' : 'has'} one too`);
  }
  return view('swarm', { id: item.id, sessionId: item.sessionId }, `Showing the swarm of ${item.n}`);
}
function details(cmd, ctx) {
  const m = cmd.match(/^(?:show|open|see|give|view|get)(?: me)?(?: the)? details?(?: (?:of|for|about|on))? (.+)$/i) || cmd.match(/^(?:show|open)(?: me)? (.+?)'s? details$/i)
    || cmd.match(/^(?:details?) (?:of|for|about|on) (.+)$/i) || cmd.match(/^what(?:'s| is) (.+?) (?:doing|up to|working on)(?: right)?$/i) || cmd.match(/^(?:tell me about) (.+)$/i) || cmd.match(/^(?:open|click|press)(?: up)? (.+?)(?: up)?$/i);
  // "Open twitch" may mean the site. "Open the twitch card" cannot.
  const names = /^(?:open|click|press)\b/i.test(cmd) && (!elsewhere(cmd, ctx.sources) || /\b(?:card|one|chart|drawing|session|note|frame)$/i.test(cmd));
  const found = m && refs(m[1], ctx, { everything: false, loose: true, names }); if (!found) return away(cmd, ctx);
  const item = ctx.board.items[found.ids[0]];
  if (found.ids.length > 1) return /^(?:open|show)/i.test(cmd) ? view('zoomTo', { ids: found.ids }, `Showing ${nameOf(found.ids, ctx.board, found.kind)}`) : null;
  if (item.type === 'session' || item.type === 'agent') return view('openSession', { sessionId: item.sessionId, id: item.id }, `Opened ${nameOf(found.ids, ctx.board)}`);
  return /^(?:open|click|press|show)/i.test(cmd) ? view('zoomTo', { ids: found.ids }, `Showing ${nameOf(found.ids, ctx.board)}`) : null;
}
/** "Show the billing session" when it has no card: its details open all the same. */
function away(cmd, ctx) {
  const m = cmd.match(/^(?:show|open|see|view)(?: me)?(?: up)? (?:the |my )?(.+?)( session)?$/i); if (!m) return null;
  const list = ctx.sessions.filter((s) => (m[2] ? mentions(s.title || '', keywords(m[1])) : fold(s.title || '') === fold(m[1]))); if (!list.length) return null;
  const [last] = [...list].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)); return view('openSession', { sessionId: last.id }, `Opened ${quote(last.title)}${list.length > 1 ? `, the latest of ${list.length} that fit` : ''}`);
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
  if (/^(?:de-?select|un-?select)(?: (?:all|everything|it|them|this|that|all of (?:it|them)))?$|^(?:clear|drop|cancel|undo) (?:the |my )?selection$|^select (?:nothing|none)$|^let go(?: of (?:it|them|everything))?$/i.test(cmd)) return view('select', { ids: [] }, 'Nothing is selected now');
  let m = cmd.match(/^add (.+) to (?:the |my |what'?s )?select(?:ion|ed)$/i); let found = m && refs(m[1], ctx, { names: 'all' });
  if (found) { const ids = [...new Set([...(ctx.selection || []), ...found.ids])]; return view('select', { ids }, `Selected ${nameOf(ids, ctx.board)}`); }
  m = cmd.match(/^(?:select|pick(?: out| up)?|choose|grab|click(?: on)?|tap(?: on)?|mark|highlight)(?: also)? (.+?)(?: too| as well)?$/i); found = m && refs(m[1], ctx, { names: 'all', loose: 'all' });
  if (!found) return null;
  const ids = found.ids.filter((id) => ctx.board.items[id].type !== 'arrow' || !found.everything);
  return view('select', { ids }, `Selected ${nameOf(ids, ctx.board, found.kind)}`);
}
function edit(cmd, ctx) {
  const m = cmd.match(/^edit(?: the (?:text|words) (?:of|in|on))? (.+)$/i); const found = m && refs(m[1], ctx, { everything: false });
  const item = only(found, ctx, ['note', 'text', 'shape', 'frame']);
  return item ? view('edit', { id: item.id }, `Type the new words for ${item.n}`) : null;
}
/** "Fit 1 to the screen", "make it full size", "make 2 readable". */
function fill(cmd, ctx) {
  const m = cmd.match(/^(?:fit|zoom|enlarge|expand) (.+?) (?:to|on|in|into) (?:the |my )?(?:whole |entire |full )?(?:screen|window|view)$/i) || cmd.match(/^(?:make|have|let) (.+?) (?:fit|fill|take up|cover)(?: (?:to |in |on |into )?(?:the |my )?(?:whole |entire |full )?(?:screen|window|view))?$/i)
    || cmd.match(/^(?:make|show|open|view)(?: me)? (.+?) (?:in |at |to )?full[ -]?(?:size|screen|width|view)$/i) || cmd.match(/^maximi[sz]e (.+)$/i);
  const found = m && refs(m[1], ctx, { names: true, loose: true }); if (!found) return null;
  return found.everything ? view('fit', {}, 'Showing everything') : view('zoomTo', { ids: found.ids }, `Showing ${nameOf(found.ids, ctx.board, found.kind)}`);
}
const isHere = (text, ctx) => { try { return Boolean(refs(text, ctx, { names: 'all', sounds: false })); } catch (error) { if (error instanceof Problem) return false; throw error; } };
function find(cmd, ctx) {
  let m = cmd.match(/^(?:zoom|go|jump|fly|move|take me|bring me|focus|cent(?:er|re)|navigate|get|scroll|head)(?: me)?(?: in| over| back| closer| up)?(?: to| on| onto| into) (?:where )?(.+?)(?: is| are)?$/i); const go = Boolean(m);
  if (!m) m = cmd.match(/^(?:show|see|view|look at|look for|find|reveal|locate|search for|search|where is|wheres|where's|where are|where did|bring up|pull up|point to|point at|focus|let me see|take a look at|have a look at|i (?:can'?t|cannot) (?:see|read|find))(?: me)?(?: where)? (.+?)(?: is| are| went| go)?$/i) || cmd.match(rx(`^(?:zoom|cent(?:er|re)|enlarge on)(?: in)? ((?:number |card )?#?${NUMBER}|(?:the|that|this) .+|it|this|that)$`));
  if (!m && (m = cmd.match(/^(?:zoom|cent(?:er|re))(?: in)?(?: on)? (.+)$/i)) && !isHere(m[1], ctx)) m = null;
  if (!m) return null;
  const found = refs(m[1], ctx, { loose: true, names: go || /^(?:look for|find|locate|search|where|zoom|cent|point)/i.test(cmd) ? 'all' : false }) || shown(m[1], ctx);
  if (found) return found.everything ? view('fit', {}, 'Showing everything') : view('zoomTo', { ids: found.ids }, `Showing ${nameOf(found.ids, ctx.board, found.kind)}`);
  if (/^(?:show|see|view|look at|reveal|bring up|pull up|let me|take a|have a|focus)/i.test(cmd)) return null; // "Show tool calls by project" is for Claude.
  const query = said(m[1]).replace(/^(?:the|a|an|my|any|anything|something|everything|things?|notes?|cards?|sessions?)(?: (?:about|with|that says?|mentioning|called|saying|on))? /i, '');
  if (/ (?:in|of|on|from) (?:number |card |#)?\d+$/i.test(query)) return null; // "Zoom in on last week in 7" is about what is in that drawing.
  if (/ (?:in|on|of|to|for|from|near|under|around|between|that|who|which|where|with) \S/i.test(` ${query}`) || /^\w+ing\b/i.test(query)) return null; // "Find flights to Paris", "go back to showing days": more than a word to look for.
  const terms = keywords(query).filter((w) => !/^(?:session|sessions|note|notes|card|cards|box|chart|drawing)$/.test(w));
  const hits = terms.length ? seen(ctx.board).filter((i) => mentions(wordsOfItem(i, ctx.sessions), terms)) : [];
  if (hits.length) { const ids = hits.map((i) => i.id); return view('zoomTo', { ids }, hits.length === 1 ? `Found it: ${nameOf(ids, ctx.board)}` : `Found ${counted(hits.length, 'match')}: ${listed(hits.slice(0, 8).map((i) => i.n || 'an arrow'))}`); }
  // A question about the sessions, such as "find the longest session", is for Claude to work out.
  if (/\b(?:most|least|longest|biggest|busiest|slowest|oldest|\w{3,}est|which|why|how|what|average|total|between|per)\b/i.test(query) || query.split(' ').length > 6) return null;
  const away = ctx.sessions.find((s) => mentions(s.title || '', terms));
  if (away) return view('openSession', { sessionId: away.id }, `${quote(away.title)} has no card on the board, so here are its details`);
  if ((go && !/^(?:zoom|go|jump|take me)/i.test(cmd)) || /^(?:(?:go|jump|take me)(?: back| over)? to my|find out) /i.test(cmd)) return null;
  if (elsewhere(cmd, ctx.sources)) return null; // "Find my grades in Helium" is about that app, and Claude can have it read.
  if (/^(?:find|search(?: for)?|look for|where (?:is|are))(?: me)? (?:my|all my|some|any|a|an|the (?:best|latest|newest|next|nearest|closest|cheapest|most)|good|cheap|nearby) /i.test(cmd)) return null; // Something of theirs that is not here: Claude can look in their apps.
  throw unsure(`Nothing on the board mentions "${query}"`);
}

/* ---- Questions about the board: answered in words, with the thing shown ---- */
const A = { session: 'a session', agent: 'a subagent', visual: 'a drawing', image: 'a picture', video: 'a video', app: 'an app', ink: 'a pen mark', arrow: 'an arrow', text: 'text' };
const brief = (text, most = 60) => { const line = String(text || '').replace(/\s+/g, ' ').trim(); return line.length > most ? `${line.slice(0, most - 1).trim()}…` : line; };
const titleOf = (i, ctx) => brief(i.type === 'session' ? ctx.sessions.find((s) => s.id === i.sessionId)?.title : i.title || i.text);
/** "a note, "Call Sam"", "a session, "Fix the parser", working". */
const what = (i, ctx) => { const title = titleOf(i, ctx); const shape = i.type === 'shape' && { rect: 'a box', ellipse: 'a circle', diamond: 'a diamond' }[i.shape]; return `${shape || A[i.type] || `a ${i.type}`}${title ? `, ${quote(title)}` : ['note', 'text', 'shape'].includes(i.type) ? ' with nothing on it' : ''}${i.type === 'session' ? `, ${stateOf(i, ctx.sessions)}` : ''}`; };
const tell = (say, ids = []) => view('say', ids.length ? { ids } : {}, say);
/** "2, a drawing, "Live on Twitch"; 6, a note": a few in full, and more of them by number. */
const each = (items, ctx) => (items.length < 4 ? items.map((i) => `${i.n}, ${what(i, ctx)}`).join('; ') : listed(items.map((i) => i.n)));
const SIDE_OF = { left: 'to the left of', right: 'to the right of', above: 'above', below: 'below' };
/** Where one thing is, from what is nearest to it. */
function whereabouts(item, ctx) {
  const frame = seen(ctx.board).find((i) => i.type === 'frame' && i !== item && withContents(ctx.board, [i.id]).includes(item.id)); const a = boxOf(ctx.board, item); let best = null;
  for (const other of seen(ctx.board)) {
    if (!other.n || other === item || other === frame || (other.type === 'frame' && !frame) || withContents(ctx.board, [item.id]).includes(other.id)) continue; const b = boxOf(ctx.board, other); const dx = Math.max(b.x - a.x - a.w, a.x - b.x - b.w); const dy = Math.max(b.y - a.y - a.h, a.y - b.y - b.h); if (dx < 0 && dy < 0) continue;
    const off = Math.hypot(Math.max(0, dx), Math.max(0, dy)); if (!best || off < best.off) best = { off, other, side: dx > dy ? (a.x < b.x ? 'left' : 'right') : a.y < b.y ? 'above' : 'below' };
  }
  return [frame && `in frame ${frame.n}`, best && `${SIDE_OF[best.side]} ${best.other.n}`].filter(Boolean).join(', ');
}
const THERE = "(?: (?:(?:are|is|do) )?(?:there|(?:i|we) have|have i|got))?(?: (?:right )?(?:here|now|in total|altogether))?(?: on (?:the |my |this )?(?:board|whiteboard|canvas|screen))?";
const COLOR_SAY = { ink: 'black', cobalt: 'blue', red: 'red', green: 'green', amber: 'amber', paper: 'white' };
function asking(cmd, ctx) {
  const all = seen(ctx.board).filter((i) => i.n).sort((a, b) => a.n - b.n); const itemsOf = (ids) => ids.map((id) => ctx.board.items[id]).filter((i) => i?.n); let m;
  const get = (words, more) => { try { return refs(words, ctx, { names: 'all', loose: true, everything: false, sounds: false, ...more }); } catch (error) { if (error instanceof Problem && error.sure) throw error; return null; } }; const one = (words) => { const found = get(words); return found?.ids.length === 1 ? ctx.board.items[found.ids[0]] : null; };
  if (/^(?:(?:what|tell me what)(?:'s| is| do (?:i|we) have)?(?: all)?(?: (?:here|there))? on (?:the|my|this) (?:board|whiteboard|canvas|screen)(?: (?:right )?now)?|what do (?:i|we) have here|(?:describe|list) (?:the|my|this) (?:board|whiteboard)|(?:list|name) (?:everything|all (?:the )?(?:things|cards|items))(?: on (?:the|my) board)?)$/i.test(cmd)) {
    if (!all.length) return tell('The board is empty'); const kinds = new Map(); for (const i of all) { const kind = { session: 'session', agent: 'subagent', visual: 'drawing', image: 'picture' }[i.type] || (i.type === 'text' ? 'text' : i.type); kinds.set(kind, (kinds.get(kind) || 0) + 1); }
    return tell(`${counted(all.length, 'thing')} on the board: ${listed([...kinds].map(([kind, n]) => counted(n, kind)))}${all.length < 9 ? `. ${all.map((i) => `${i.n} is ${titleOf(i, ctx) ? quote(titleOf(i, ctx)) : what(i, ctx)}`).join(', ')}` : ''}`, all.map((i) => i.id));
  }
  if (/^what(?:'s| is| do i have| have i(?: got)?) selected$/i.test(cmd)) { const items = itemsOf(ctx.selection || []); return tell(items.length ? `Selected: ${each(items, ctx)}` : 'Nothing is selected', items.map((i) => i.id)); }
  // "How many notes are there", "how many cards are next to 3".
  m = cmd.match(rx(`^(?:how many|(?:what is|what's) the number of|count(?: up)?(?: all)?(?: the| my)?) (.+?)${THERE}$`)); m = m && m[1].replace(/^(?:of )?(?:the|my) /i, '').replace(/ (?:are|is|do)$/i, '');
  if (m) {
    const state = m.match(rx(`^(?:(${STATE_WORD}) (?:claude )?sessions|(?:claude )?sessions(?: are| that are)? (${STATE_WORD})|(?:claude )?sessions)$`));
    if (state && !/\bboard\b/i.test(cmd)) { const want = STATES[(state[1] || state[2] || '').toLowerCase()]; const list = ctx.sessions.filter((s) => !want || s.state === want); const cards = all.filter((i) => i.type === 'session' && list.some((s) => s.id === i.sessionId)); return tell(`${want ? `${counted(list.length, 'session')} ${STATE_SAY[want][list.length === 1 ? 0 : 1]}` : `There ${list.length === 1 ? 'is' : 'are'} ${counted(list.length, 'session')}`}${list.length ? `, ${cards.length ? `${cards.length === list.length ? 'all' : cards.length} with a card on the board` : 'none with a card on the board'}` : ''}`, cards.map((i) => i.id)); }
    if (/^(?:things|cards|items|stuff|plates)$/i.test(m)) return tell(all.length ? `There ${all.length === 1 ? 'is' : 'are'} ${counted(all.length, 'thing')} on the board` : 'The board is empty', all.map((i) => i.id));
    let found; try { found = refs(`all ${m.replace(/ (?:are|is) /i, ' that are ')}`, ctx, { loose: 'all', sounds: false }) || described(m.replace(/ (?:are|is) /i, ' '), ctx); } catch (error) { if (!(error instanceof Problem) || !error.sure) return null; return tell(error.message); }
    if (!found) return null; const drawn = seen(ctx.board).filter((i) => found.ids.includes(i.id)); const plates = itemsOf(found.ids).map((i) => i.n); const name = found.kind || 'thing';
    return tell(`There ${drawn.length === 1 ? 'is' : 'are'} ${counted(drawn.length, name)}${plates.length && plates.length < 9 ? `: ${listed(plates.sort((a, b) => a - b))}` : ''}`, found.ids);
  }
  // "What is next to 3", "what's in the frame", "which notes are below 5", "which one is the newest", "which ones are empty".
  m = cmd.match(/^(?:what(?:'s| is| are| lies| sits| stands| do i have)|who(?:'s| is)) (.+)$/i); if (m) { const place = m[1].replace(/^(?:right |just |directly )?(?:standing |sitting |lying )?/i, ''); const head = /^(?:to |on |at )?the (?:left|right)(?: side)? of |^(?:left|right|next|beside|near|close|above|over|on top|below|under\w*|beneath|a?round|between|in|inside|within|connected|linked|joined) /i; if (!head.test(place) || /^(?:in|on) (?:the |my )?(?!frame|group|\d|it$|there$)\w+$/i.test(place)) m = null; else m = ['', `everything ${place}`, place]; }
  const which = !m && cmd.match(rx(`^(?:which|what)(?: (?:one|ones|of (?:them|these|those)|(card|note|session|drawing|chart|frame|box|picture|thing|item)(s)?))?(?: (?:is|are)|'s)? (.+)$`));
  if (m) { let found; try { found = described(m[1], ctx); } catch (error) { if (!(error instanceof Problem) || !error.sure) return null; return tell(error.message, error.about || []); } if (!found) return null; const items = itemsOf(found.ids); return items.length ? tell(`${items.length < 4 ? each(items, ctx) : `${listed(items.map((i) => i.n))}`}`.replace(/^(\d+), /, '$1 is there: ').replace(/^(\d+) is there: (.+)$/, items.length === 1 ? `It is $1, $2` : '$1, $2'), found.ids) : null; }
  if (which && !/^(?:do|does|did|was|were|has|have|can|should|will|would)\b/i.test(which[3])) {
    const kind = which[1]?.toLowerCase(); const rest = which[3].replace(/^(?:the|my) /i, '').replace(/ (?:one|card|thing)$/i, ''); if (/^(?:number|card)\b|^#?\d/.test(rest)) return number(cmd, ctx, one);
    if (!rx(`^(?:what|which)(?: (?:one|ones|of|${kind || '-'}s?)\\b)?.*\\b(?:is|are|'s)\\b|^which `).test(cmd)) return null; const several = which[2] || /\bones\b| are /i.test(cmd) || (/^what(?:'s| is) (?:on|at|in|along) /i.test(cmd));
    const phrases = several ? [`all ${rest} ${kind ? plural(kind) : 'ones'}`, `all ${kind ? plural(kind) : 'things'} ${rest}`] : [`the ${rest} ${kind || 'one'}`, `the ${kind || 'one'} ${rest}`, ...(kind ? [] : [`the ${rest}`])];
    for (const phrase of phrases) {
      let found; try { found = described(phrase, ctx) || refs(phrase, ctx, { everything: false, sounds: false }); } catch (error) { if (!(error instanceof Problem)) throw error; if (error.sure) return tell(error.message, error.about || []); const close = (error.message.match(/: ([\d, and]+)\./)?.[1].match(/\d+/g) || []).map(Number); const items = all.filter((i) => close.includes(i.n)); if (!items.length || items.length > 8) return null; return tell(`It is close between ${listed(items.map((i) => i.n))}`, items.map((i) => i.id)); }
      const items = found ? itemsOf(found.ids) : []; if (!items.length) continue; const as = rest.toLowerCase(); const adjective = /^(?:\w+est|last|latest|top|bottom|left|right|middle|only)\b/.test(as);
      return tell(several || items.length > 1 ? `${each(items, ctx)}` : `${items[0].n} is ${adjective ? `the ${as}` : as}: ${what(items[0], ctx)}`, found.ids);
    }
  }
  return number(cmd, ctx, one);
}
/** "What is 4", "where is twitch", "what does 6 say", "what colour is 7", "is 3 connected to 5", "is there a note about milk", "which number is the calendar". */
function number(cmd, ctx, one) {
  let m = cmd.match(rx(`^(?:what(?:'s| is| are)|which (?:one )?is|what kind of thing is) ((?:(?:number|card|note|session|drawing|chart|frame|box|item|plate) )?#?${NUMBER}|this|that|it|(?:this|that) (?:one|thing|card|note|box|drawing))$`)); let item = m && one(m[1]);
  if (item) return tell(`${item.n || 'That'} is ${what(item, ctx)}${item.type === 'frame' ? `, with ${counted(withContents(ctx.board, [item.id]).length - 1, 'thing')} in it` : ''}`, [item.id]);
  m = cmd.match(/^(?:where(?:'s| is| are| did| has)?|do you (?:know|see) where) (.+?)(?: (?:is|are|go|gone|went|now|on the board))*$/i); const found = m && !/^(?:everything|all|my (?:stuff|things|cards|board))$/i.test(m[1]) ? m[1] : null; item = found && one(found);
  if (item?.n) { const near = whereabouts(item, ctx); return view('zoomTo', { ids: [item.id] }, `${titleOf(item, ctx) ? `${quote(titleOf(item, ctx))} is ${item.n}` : `${item.n} is here`}${near ? `, ${near}` : ''}`); }
  m = cmd.match(/^(?:what|which)(?: is the)? number (?:is|does|has|of|for) (.+?)(?: have)?$/i); item = m && one(m[1]); if (item?.n) return tell(`${titleOf(item, ctx) ? quote(titleOf(item, ctx)) : 'It'} is number ${item.n}`, [item.id]);
  m = cmd.match(/^(?:what does (.+?) say|what(?:'s| is) (?:written |the text )?(?:on|in) ((?:note|text|box) #?\d+|#?\d+)|read(?: me)?(?: out)? (.+))$/i); item = m && one(m[1] || m[2] || m[3]); if (item && ['note', 'text', 'shape'].includes(item.type)) return tell(item.text ? `${item.n} says ${quote(brief(item.text, 400))}` : `Nothing is written on ${item.n}`, [item.id]);
  m = cmd.match(/^(?:what|which) colou?r (?:is|does) (.+?)(?: have)?$/i); item = m && one(m[1]); if (item && COLOR_SAY[item.color]) return tell(`${item.n} is ${COLOR_SAY[item.color]}`, [item.id]);
  m = cmd.match(rx(`^is (.+?) (${COLOR})$`)); item = m && one(m[1]); if (item && COLOR_SAY[item.color]) { const { token } = colorOf(m[2]); return tell(token === item.color ? `Yes, ${item.n} is ${COLOR_SAY[token]}` : `No, ${item.n} is ${COLOR_SAY[item.color]}`, [item.id]); }
  m = cmd.match(/^(?:how (?:big|large|wide|tall|high) is|what(?:'s| is) the (?:size|width|height) of) (.+)$/i); item = m && one(m[1]); if (item) { const b = boxOf(ctx.board, item); return tell(`${item.n || 'It'} is ${Math.round(b.w)} wide and ${Math.round(b.h)} high`, [item.id]); }
  m = cmd.match(/^(?:is|are) (.+?) (?:(?:connected|linked|joined) (?:to|with)|(bigger|larger|smaller|wider|taller|higher|narrower|shorter) than) (.+)$/i) || cmd.match(/^(?:is|are) (.+?) and (.+?) (?:connected|linked|joined)$/i);
  if (m) {
    const [a, b] = [one(m[1]), one(m[3] || m[2])]; if (!a?.n || !b?.n) return null; const word = m[3] && m[2]?.toLowerCase(); const ids = [a.id, b.id];
    if (word) { const size = (i) => { const x = boxOf(ctx.board, i); return /wid|narr/.test(word) ? x.w : /tall|high|short/.test(word) ? x.h : x.w * x.h; }; const less = /small|narr|short/.test(word); const yes = less ? size(a) < size(b) : size(a) > size(b); return tell(size(a) === size(b) ? `${a.n} and ${b.n} are the same` : yes ? `Yes, ${a.n} is ${word} than ${b.n}` : `No, ${b.n} is ${word} than ${a.n}`, ids); }
    const joined = seen(ctx.board).some((i) => i.type === 'arrow' && ids.includes(i.from.id) && ids.includes(i.to.id)); return tell(joined ? `Yes, ${a.n} and ${b.n} are connected` : `No, ${a.n} and ${b.n} are not connected`, ids);
  }
  m = cmd.match(/^(?:is there|are there|do i have|have i got|do we have)(?: already)? (?:an?|any|some)?\s*(notes?|cards?|drawings?|charts?|frames?|box(?:es)?|pictures?|sessions?|things?|ones?)?(?: (?:called|named|about|for|with|that says?|saying|on))? ?(.*?)( on (?:the|my|this) board| here)?$/i);
  if (m && (m[1] || m[3])) {
    const kind = (m[1] || '').toLowerCase(); const about = m[2].trim(); let ids = []; const those = kind && !/^(?:things?|ones?|cards?)$/.test(kind) ? (() => { try { return refs(`all ${/s$/.test(kind) ? kind : plural(kind)}`, ctx, { loose: 'all' })?.ids || []; } catch (error) { if (error instanceof Problem) return []; throw error; } })() : null;
    if (!about && !those) return null; ids = about ? [...new Set([...named(about, ctx).map((i) => i.id), ...seen(ctx.board).filter((i) => mentions(wordsOfItem(i, ctx.sessions), keywords(about))).map((i) => i.id)])].filter((id) => !those || those.includes(id)) : those; const items = ids.map((id) => ctx.board.items[id]).filter((i) => i.n);
    if (items.length) return tell(`Yes: ${each(items, ctx)}`, ids); if (!m[3] && about) return null; // it may be somewhere else than on the board
    return tell(`No, there is nothing like that on the board`);
  }
  return null;
}

/** "Show the usage" when a drawing here is called that. "Show my unread email from today" asks for something newer, so every word has to be in its name. */
function shown(text, ctx) {
  const ids = named(text, ctx).filter((i) => ['visual', 'image', 'frame'].includes(i.type)).map((i) => i.id); return ids.length ? { ids } : null;
}

export const looking = { free: [saveScene, editScene], first: [simple, live, goScene, byState, asking, swarm, select, hands, fill, details, edit], last: [find] };
