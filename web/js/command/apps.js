// The words for data from other apps: the panel of apps, reading a drawing's data again, and the ready-made AI usage. Pure, no DOM.
import { appsIn, counted, listed, nameOf, Problem, refs, seen } from './words.js';

const view = (action, args = {}, say = '') => ({ kind: 'view', action, args, say });
const fed = (item) => item.type === 'visual' && item.feeds?.length > 0;

const APPS = '(?:apps?|sources?|data sources?|connected apps?|connections?|connectors?|integrations?)';
const PANEL = new RegExp(`^(?:(?:show|open|list|see|view|manage)(?: me)?(?: all)?(?: of)?(?: the| my| your)? ${APPS}(?: (?:panel|list|you can read|i can use|that are connected))?|${APPS}|(?:what|which) ${APPS} (?:can (?:you|i|it|the board|manifest) (?:read|use|see|connect(?: to)?|show|get(?: data from)?)|are (?:connected|there)|do (?:you|i) have)|what can (?:you|the board|it) (?:read|connect to)|connect (?:an|another|a new|my|new) apps?)$`, 'i');

/** "Refresh 7", "update the data", "refresh everything". */
function again(cmd, ctx) {
  const m = cmd.match(/^(?:refresh|reload|re-?fetch|sync|re-?sync|re-?load|re-?check|pull|get|update|bring)(?: (.+?))?(?: again| now| up to date)?$/i); if (!m) return null;
  // "Update everything" can only mean what the drawings read. "Update my plan" is for Claude, unless a drawing here is called that.
  const sure = /^(?:refresh|reload|re-?fetch|re-?sync|re-?load)/i.test(cmd) || /^(?:update|sync|re-?check)(?: (?:it all|everything|every ?one|all(?: of (?:it|them))?|(?:all )?(?:the |my )?(?:board|page|cards|charts|drawings|things)|every (?:card|chart|drawing)|them(?: all)?))?(?: on (?:the|my) board)?$/i.test(cmd) || /up to date$/i.test(cmd); const what = (m[1] || '').replace(/^(?:the |my |all )*(?:latest |new |newest |fresh |live )?(?:data|numbers|info|information)(?: (?:in|on|of|for|from) )?/i, '').trim();
  const named = what !== (m[1] || '').trim(); // it said "the data"
  const mine = !sure && !named && /^update/i.test(cmd) && fits(what, ctx); if (!sure && !named && !mine?.length) return null;
  const all = seen(ctx.board).filter(fed);
  let items = null;
  if (!what || /^(?:it all|everything|all|all of (?:it|them)|(?:all )?(?:the |my )?(?:whole )?(?:board|page|cards|charts|drawings|things)|every (?:card|chart|drawing)|every ?one|them all)(?: on (?:the|my) board)?$/i.test(what)) {
    const picked = (ctx.selection || []).map((id) => ctx.board.items[id]).filter((i) => i && fed(i));
    items = !what && picked.length ? picked : all;
    if (!items.length) throw new Problem('Nothing on the board reads from another app yet. Say "show my AI usage" to try one.', 'info');
  } else {
    const found = mine?.length ? { ids: mine.map((i) => i.id) } : refs(what, ctx, { names: 'all', loose: 'all' });
    if (found) items = found.ids.map((id) => ctx.board.items[id]).filter(fed);
    else { const words = what.toLowerCase().replace(/^(?:the|my) /, ''); items = all.filter((i) => `${i.title || ''} ${i.feeds.map((f) => f.from.replace(/-/g, ' ')).join(' ')}`.toLowerCase().includes(words)); if (!items.length && !sure) return null; }
    if (!items.length && !found && !appsIn(what, ctx.sources).length) return null; // "refresh my resume" is a wish, not a drawing here
    if (!items.length) throw new Problem(found ? `${nameOf(found.ids, ctx.board)} ${found.ids.length === 1 ? 'does not read' : 'do not read'} from another app, so there is nothing to refresh` : `Nothing on the board shows data from "${what}"`, 'info');
  }
  const ids = items.map((i) => i.id);
  return view('refresh', { ids }, `Refreshing ${ids.length > 4 ? counted(ids.length, 'drawing') : nameOf(ids, ctx.board)}`);
}

/** The drawings with data that a number, "it" or a name is about. */
function fits(what, ctx) {
  try { const found = refs(what, ctx, { names: 'all' }); return found ? found.ids.map((id) => ctx.board.items[id]).filter(fed) : []; } catch (error) { if (error instanceof Problem) return []; throw error; }
}

/** Only the plan limits. "Chart my Claude usage this week" is about sessions, and goes to Claude. */
const PLAN = "(?:(?:ai|claude(?: code)?|chat ?gpt|codex|ai and chat ?gpt|claude and (?:chat ?gpt|codex)|chat ?gpt and claude|subscriptions?)(?:'s)?)";
const USAGE = new RegExp(`^(?:(?:show|get|open|add|put up|bring up|pull up|give|check|see|view|display|track|what(?:'s| is))(?: me)?(?: up)? )?(?:the |my |our )?(?:(?:all )?(?:the |my )?ai (?:plans?|usage|limits?|plans? usage|usage limits?|plan limits?|subscriptions?)(?: usage| limits?)?|${PLAN} (?:plans?|plan usage|usage limits?|plan limits?|limits?|rate limits?|quota)|(?:usage|limits?|quota)(?: left)? (?:on|of|for|from) (?:all )?(?:the |my )?(?:ai|claude|chat ?gpt)(?: and (?:claude|chat ?gpt|codex))?(?: ai)? (?:plans?|subscriptions?|accounts?)|plan usage|usage limits?|usage on (?:my )?(?:ai|plans))(?: (?:usage|right now|now|left|on the board|here))*$`, 'i');
const LEFT = /^how much(?: of)?(?: my| the)? (?:claude|chat ?gpt|codex|ai|ai plan|claude plan|chat ?gpt plan|plan|usage|quota|limit)(?: (?:usage|plan|quota|limit|time))?(?: (?:do i have|have i got|is|has been|have i))? (?:left|used|remaining)(?: (?:on|of|in) (?:my )?(?:claude|chat ?gpt|codex|ai|plans?)(?: plans?)?)?(?: this week| today| right now)?$/i;
function usage(cmd, ctx) {
  if (!USAGE.test(cmd) && !LEFT.test(cmd)) return null;
  const old = seen(ctx.board).filter((i) => fed(i) && i.by === 'board' && i.feeds.some((f) => f.from === 'ai-usage'));
  if (old.length) return view('refresh', { ids: [old[0].id], show: true }, `Your AI usage is number ${old[0].n}`);
  return view('ready', { name: 'ai-usage', added: 'Added your AI usage' }, 'Added your AI usage');
}

/** "Tell me who's live on Twitch", "is ninja live on twitch", "track ninja and shroud on twitch". Anything longer goes to Claude, which can read Twitch too. */
const ASK = "(?:(?:show|tell|give|get|check|see|track|find(?: out)?|let me know|make|add|put up|open)(?: me)?(?: (?:a|the|my))?(?: (?:list|table|board) (?:of|with))? )?";
const PEOPLE = "(?:(?:of )?(?:my |the )?(?:favou?rite |pinned |followed )?(?:streamers?|channels?|people|streams?)(?: (?:i (?:follow|have pinned|like|pinned)|that|who))*)";
const WHO = new RegExp(`^${ASK}(?:(?:who(?:'?s| is| are)?|which|what)(?: ${PEOPLE})?(?: (?:is|are))?(?: currently| now)? (?:live|streaming|online)|live (?:streams?|streamers?|channels?)|${PEOPLE}(?: (?:is|are))? (?:live|streaming|online)|live)(?: right)?(?: now)? on twitch(?: right now| now| today| tonight| at the moment)?$`, 'i');
// Without "is" or "tell me" the first word may be a wish: "keep live on twitch", "copy live on twitch".
const THEM = [/^(?=.*\b(?:is|are)\b|tell|check|see|find out|let|show)(?:(?:tell me|check|see|find out|let me know|show me)(?: if| whether)? )?(?:is|are)? ?(.+?) (?:is |are )?(?:live|streaming|online)(?: right)?(?: now)? on twitch(?: right now| now| today| tonight)?$/i, /^(?:track|follow|watch|add) (.+?) (?:on|to|from) (?:my )?twitch(?: list)?$/i];
/** What is pinned is only in their browser. The Mac app can read it there once they allow it; a board without it opens the list and says how. */
const PINS = /\b(?:pinned|pins?|follow(?:ing|ed)?|favou?rites?|browser|side ?bar)\b/i;
function twitch(cmd, ctx) {
  // A drawing called "Live on Twitch" can be named in a wish to change it.
  if (!/\btwitch\b/i.test(cmd) || /^(?:remove|delete|clear|erase|hide|close|get rid|take|move|rename)\b/i.test(cmd)) return null;
  const old = seen(ctx.board).find((i) => fed(i) && i.by === 'board' && i.feeds.some((f) => f.from === 'twitch'));
  const pins = PINS.test(cmd) && !/^(?:track|follow|watch|add)\b/i.test(cmd) && /\b(?:live|streaming|online|streamers?|channels?|ones|who(?:m|ever)?|people)\b/i.test(cmd);
  if (pins && ctx.sources?.some((s) => s.id === 'screen')) return view('pins', { said: cmd });
  if (WHO.test(cmd) || /^(?:open |show (?:me )?)?twitch$/i.test(cmd)) return old ? view('refresh', { ids: [old.id], show: true }, `Number ${old.n} shows who is live`) : view('ready', { name: 'twitch-live', added: 'Added Twitch. Type the streamers you want in it' }, 'Added Twitch');
  if (pins) {
    const how = 'I cannot see inside your browser. Type the names in it, or have Skydive read them and say "track ada and bob on Twitch"';
    return old ? view('refresh', { ids: [old.id], show: true }, `Your Twitch list is number ${old.n}. ${how}`) : view('ready', { name: 'twitch-live', added: `Added a Twitch list. ${how}` }, `Added a Twitch list. ${how}`);
  }
  const said = THEM.map((form) => cmd.match(form)?.[1]).find(Boolean); if (!said) return null;
  const names = said.split(/\s*,\s*(?:and |or )?|\s+(?:and|or)\s+/i).map((w) => w.trim().replace(/^@/, '').toLowerCase()).filter(Boolean)
    // Said out loud, "kai cenat" has a space. On Twitch no name has one.
    .map((w) => (w.split(' ').length <= 3 && !/\b(?:a|an|the|my|any|some|of|note|who|what)\b/.test(w) ? w.replace(/ /g, '') : w));
  if (!names.length || !names.every((n) => /^[a-z0-9_]{2,25}$/.test(n)) || names.some((n) => /^(?:who|anyone|anybody|someone|my|me|it|they|he|she|them|streamers?|channels?|everyone)$/.test(n))) return null;
  if (old) {
    const had = old.saved?.names || []; const more = names.filter((n) => !had.includes(n));
    if (!more.length) return view('refresh', { ids: [old.id], show: true }, `Number ${old.n} already has ${listed(names)}`);
    return { kind: 'ops', ops: [{ op: 'update', id: old.id, patch: { saved: { names: [...had, ...more].slice(0, 20) } } }], label: `Added ${listed(more)} to Twitch`, say: `Added ${listed(more)} to your Twitch list, number ${old.n}`, reveal: [old.id] };
  }
  return view('ready', { name: 'twitch-live', saved: { names }, added: `Added Twitch with ${listed(names)}` }, `Added Twitch with ${listed(names)}`);
}

/** "Let Manifest look at my apps", "turn on screen reading": only they can press it, so the panel opens at the button. */
const ALLOW = /^(?:(?:let|allow) (?:manifest|the board|yourself|it|you) (?:to )?(?:look at|read|see|use)|turn on (?:reading|looking at|access to)|(?:give|grant) (?:manifest|the board|it|yourself) (?:access|permission) to)(?: all)?(?: of)?(?: my| the)? (?:open |other )?(?:apps?|screen|windows?|browser)$|^turn on (?:screen|app|window) reading$/i;
function apps(cmd, ctx) {
  if (ALLOW.test(cmd)) return view('panel', { name: 'apps' }, ctx.sources?.find((s) => s.id === 'screen')?.state === 'ready' ? 'The board can already read your open apps. Say what you want to see' : 'Opened your apps. Press Turn on');
  return PANEL.test(cmd) ? view('panel', { name: 'apps' }, ctx.sources?.length ? `Opened your apps. The board can read ${listed(ctx.sources.filter((s) => s.state === 'ready').map((s) => s.name))}` : 'Opened your apps') : null;
}

export const reading = [apps, again, usage, twitch];
