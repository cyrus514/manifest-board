// Rules that change what is on screen, not the board: zoom, find, scenes, panels, undo, the drawing model. Pure, no DOM.
import { canBeLive, isLive, sceneBox, scenesOf } from '../shared/ops.js';
import { change } from './add.js';
import { removed } from './clear.js';
import { COLOR, counted, elsewhere, fold, keywords, listed, mentions, named, nameOf, NUMBER, Problem, refs, said, seen, STATE_WORD, STATES, wordsOfItem, wordToNumber } from './words.js';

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
    if (!one) throw new Problem(`Say which scene, for example "delete the scene ${all[0].title}". The scenes are ${listed(all.slice(0, 8).map((s) => s.title))}.`);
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
  if (m) return view('undo', { times: Math.min(20, times(m[1] || '')) });
  m = cmd.match(rx(`^(?:redo|undo (?:the|that|my) undo|go forwards?)(?: (?:that|it|this|the last (?:one|thing|change)))?( twice| ${NUMBER} times| again)?$`));
  if (m) return view('redo', { times: Math.min(20, times(m[1] || '')) });
  if (/^undo (?:everything|it all|all(?: (?:of )?(?:it|that|this|them))?)(?: (?:that )?(?:i|you|we)(?:'ve| have)?(?: just)? (?:did|done|changed))?$/i.test(cmd)) throw new Problem('Say how many changes to take back, for example "undo 5 times".', 'info');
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
  if (/^zoom$/i.test(cmd)) throw new Problem('Say "zoom in", "zoom out" or "zoom to 3".');
  if (/^(?:(?:scroll|pan)(?: (?:the )?(?:board|view|screen))?|go(?: over)?|look|(?:move|slide|shift) (?:the |my )?(?:view|screen|camera|window))(?: a (?:bit|little|lot))?(?: to the| to)?(?: (?:left|right|up|down))(?: a (?:bit|little|lot)| more)?$|^(?:scroll|pan)(?: around)?$/i.test(cmd)) throw new Problem('To get around, say "show everything", "zoom to 3" or "find" and a word.');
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
  if (/^(?:show|open)(?: me)?(?: the| a)? (?:side ?)?(?:panel|bar)$/i.test(cmd)) throw new Problem('Say which one, for example "show my sessions", "show my apps" or "help".');
  m = cmd.match(/^(?:show|open|close|hide)(?: me)?(?: the)? (\w+) (?:panel|side ?bar|side ?panel)$/i); if (m && !/^(?:side|apps?|sources?|connections?|connectors?|integrations?)$/i.test(m[1])) throw new Problem(`There is no ${m[1].toLowerCase()} panel. You can open sessions, apps or help.`, 'info');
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
  // "Open twitch" may mean the site. "Open the twitch card" cannot.
  const names = /^(?:open|click|press)\b/i.test(cmd) && (!elsewhere(cmd, ctx.sources) || /\b(?:card|one|chart|drawing|session|note|frame)$/i.test(cmd));
  const found = m && refs(m[1], ctx, { everything: false, loose: true, names }); if (!found) return away(cmd, ctx);
  const item = ctx.board.items[found.ids[0]];
  if (found.ids.length > 1) { if (/^(?:open|show)/i.test(cmd)) throw new Problem(`Open one at a time, for example "open ${item.n || 3}".`); return null; }
  if (item.type === 'session' || item.type === 'agent') return view('openSession', { sessionId: item.sessionId, id: item.id }, `Opened ${nameOf(found.ids, ctx.board)}`);
  return /^(?:open|click|press|show)/i.test(cmd) ? view('zoomTo', { ids: found.ids }, `Showing ${nameOf(found.ids, ctx.board)}`) : null;
}
/** "Show the billing session" when it has no card: its details open all the same. */
function away(cmd, ctx) {
  const m = cmd.match(/^(?:show|open|see|view)(?: me)?(?: up)? (?:the |my )?(.+?)( session)?$/i); if (!m) return null;
  const list = ctx.sessions.filter((s) => (m[2] ? mentions(s.title || '', keywords(m[1])) : fold(s.title || '') === fold(m[1]))); if (!list.length) return null;
  if (list.length > 1) throw new Problem(`${list.length} sessions fit that: ${listed(list.slice(0, 4).map((s) => quote(s.title)))}. Say more of the title.`);
  return view('openSession', { sessionId: list[0].id }, `Opened ${quote(list[0].title)}`);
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
  if (away) throw new Problem(`"${away.title}" is not on the board. Say "add session ${query} back" to put it there.`);
  if ((go && !/^(?:zoom|go|jump|take me)/i.test(cmd)) || /^(?:(?:go|jump|take me)(?: back| over)? to my|find out) /i.test(cmd)) return null;
  if (elsewhere(cmd, ctx.sources)) return null; // "Find my grades in Helium" is about that app, and Claude can have it read.
  if (/^(?:find|search(?: for)?|look for|where (?:is|are))(?: me)? (?:my|all my|some|any|a|an|the (?:best|latest|newest|next|nearest|closest|cheapest|most)|good|cheap|nearby) /i.test(cmd)) return null; // Something of theirs that is not here: Claude can look in their apps.
  throw new Problem(`Nothing on the board mentions "${query}"`);
}

/** "Show the usage" when a drawing here is called that. "Show my unread email from today" asks for something newer, so every word has to be in its name. */
function shown(text, ctx) {
  const ids = named(text, ctx).filter((i) => ['visual', 'image', 'frame'].includes(i.type)).map((i) => i.id); return ids.length ? { ids } : null;
}

export const looking = { free: [saveScene, editScene], first: [simple, live, goScene, byState, swarm, select, hands, fill, details, edit], last: [find] };
