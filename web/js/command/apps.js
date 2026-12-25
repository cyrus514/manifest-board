// The words for data from other apps: the panel of apps, reading a drawing's data again, and the ready-made AI usage. Pure, no DOM.
import { counted, listed, nameOf, Problem, refs, seen } from './words.js';

const view = (action, args = {}, say = '') => ({ kind: 'view', action, args, say });
const fed = (item) => item.type === 'visual' && item.feeds?.length > 0;

const APPS = '(?:apps?|sources?|data sources?|connected apps?|connections?|connectors?|integrations?)';
const PANEL = new RegExp(`^(?:(?:show|open|list|see|view|manage)(?: me)?(?: all)?(?: of)?(?: the| my| your)? ${APPS}(?: (?:panel|list|you can read|i can use|that are connected))?|${APPS}|(?:what|which) ${APPS} (?:can (?:you|i|it|the board|manifest) (?:read|use|see|connect(?: to)?|show|get(?: data from)?)|are (?:connected|there)|do (?:you|i) have)|what can (?:you|the board|it) (?:read|connect to)|connect (?:an|another|a new|my|new) apps?)$`, 'i');

/** "Refresh 7", "update the data", "refresh everything". */
function again(cmd, ctx) {
  const m = cmd.match(/^(?:refresh|reload|re-?fetch|sync|resync|pull|get|update)(?: (.+?))?(?: again| now)?$/i); if (!m) return null;
  const sure = /^(?:refresh|reload|re-?fetch|re-?sync)/i.test(cmd); const what = (m[1] || '').replace(/^(?:the |my |all )*(?:latest |new |newest |fresh |live )?(?:data|numbers|info|information)(?: (?:in|on|of|for|from) )?/i, '').trim();
  const named = what !== (m[1] || '').trim(); // it said "the data"
  if (!sure && !named) return null;
  const all = seen(ctx.board).filter(fed);
  let items = null;
  if (!what || /^(?:everything|all|all of (?:it|them)|the board|the page|every ?one|them all)$/i.test(what)) {
    const picked = (ctx.selection || []).map((id) => ctx.board.items[id]).filter((i) => i && fed(i));
    items = !what && picked.length ? picked : all;
    if (!items.length) throw new Problem('Nothing on the board reads from another app yet. Say "show my AI usage" to try one.', 'info');
  } else {
    const found = refs(what, ctx);
    if (found) items = found.ids.map((id) => ctx.board.items[id]).filter(fed);
    else { const words = what.toLowerCase().replace(/^(?:the|my) /, ''); items = all.filter((i) => `${i.title || ''} ${i.feeds.map((f) => f.from.replace(/-/g, ' ')).join(' ')}`.toLowerCase().includes(words)); if (!items.length && !sure) return null; }
    if (!items.length) throw new Problem(found ? `${nameOf(found.ids, ctx.board)} ${found.ids.length === 1 ? 'does not read' : 'do not read'} from another app, so there is nothing to refresh` : `Nothing on the board shows data from "${what}"`, 'info');
  }
  const ids = items.map((i) => i.id);
  return view('refresh', { ids }, `Refreshing ${ids.length > 4 ? counted(ids.length, 'drawing') : nameOf(ids, ctx.board)}`);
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

function apps(cmd, ctx) { return PANEL.test(cmd) ? view('panel', { name: 'apps' }, ctx.sources?.length ? `Opened your apps. The board can read ${listed(ctx.sources.filter((s) => s.state === 'ready').map((s) => s.name))}` : 'Opened your apps') : null; }

export const reading = [apps, again, usage];
