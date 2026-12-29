// The words that have something done inside an app or a website that is on the board: "mark these tasks as done in Notion", "in Gmail, archive the first
// one". Only what plainly is about the app. Anything less plain goes to Claude, who sees the whole board and can start the same. Pure, no DOM.
import { seen, stripLead, stripTail } from './words.js';

const rx = (source) => new RegExp(source, 'i');
const isApp = (item) => item?.type === 'app';
const bare = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** What somebody does in an app. Not looking, opening or closing: the board does those itself. */
const DEEDS = 'mark|tick|check(?: off)?|uncheck|untick|complete|finish|type|write|fill(?: in| out)?|enter|click(?: on)?|press|tap|hit|select|choose|pick|send|reply|respond|answer|post|comment|message|e-?mail|text|dm|submit|publish|share|invite|archive|star|unstar|flag|pin|unpin|mute|unmute|snooze|label|tag|assign|schedule|reschedule|book|create|make|add|insert|paste|new|start|set|change|edit|update|rename|replace|fix|correct|format|sort|filter|move|drag|copy|duplicate|delete|remove|clear|empty|erase|discard|cancel|undo|play|pause|resume|skip|next|previous|like|unlike|save|follow|unfollow|subscribe|unsubscribe|turn (?:on|off|up|down)|switch (?:on|off)|scroll(?: down| up)?|log|record|upload|download|export|run|merge|close|do|put|search(?: for)?|look up|find|go to|open|read';
/** These mean something on the board as well, so they need the app to be named as the place, in front or at the end. */
const DEED = rx(`^(?:${DEEDS})\\b`);
/** Things of the board, not of an app. */
const OF_BOARD = /\b(?:board|arrows?|connections?|frames?|sticky(?: notes?)?|stickies|plates?|drawings?|visuals?|shapes?|circles?|rectangles?|squares?|box|boxes|borders?|cards?)\b|^(?:\w+ )?#?\d+(?:(?:,| and| to) #?\d+)*(?: (?:to|next|under|above|below|beside|left|right|up|down)\b.*)?$/i;
/** To know something, or to have it drawn, is not to do something in the app. */
const LOOKS = /^read\b|(?:\b(?:and|then)|,) (?:show|tell|draw|list|read|give|summari[sz]e|chart)\b/i;
const BROWSERS = /^(?:google ?)?(?:chrome|safari|firefox|helium|brave|arc|edge|microsoft ?edge|vivaldi|opera|chromium|dia|comet|zen|orion)$/i;
/** Said without the app, these can only be about what an app shows, when an app is what they are busy with. */
const PLAIN = rx('^(?:(?:mark|tick|check|cross)\\b.+\\b(?:done|complete[d]?|finished|off|read|unread|important|as \\w+)|(?:complete|finish|tick|check off|uncheck|untick) (?:all |both )?(?:these|those|this|that|the|my|every|all)\\b.*|(?:reply|respond) (?:to|with|that|saying)\\b.+|(?:archive|star|unstar|snooze|mute|unmute) .+|(?:click|tap|press|hit)(?: on)? (?:the |that |this )?.+|(?:scroll) (?:up|down)(?: .+)?)$');

/** The cards of apps and websites, the one they are busy with first. */
export function appsHere(ctx) {
  const all = seen(ctx.board).filter(isApp); const near = [...(ctx.selection || []), ...(ctx.recent || []), ctx.using].map((id) => ctx.board.items[id]).filter(isApp); return [...new Set([...near, ...all])];
}
const namesOf = (it) => [...new Set([it.title, !it.app.url && it.app.mac].filter(Boolean).flatMap((n) => [n, n.replace(/^(?:Microsoft|Google|Adobe|Apple) /i, '')]).map(bare))];
/** The card that these words name: "Notion", "my Gmail", "the Notion app", "the app", "it", "7". */
export function appCalled(words, ctx) {
  const said = words.trim().replace(/^(?:the|my|that|this|our) /i, '').replace(/ (?:app|application|window|site|website|page|tab|card)$/i, ''); const all = appsHere(ctx); if (!all.length || !said) return null;
  const name = bare(said); const found = all.find((i) => namesOf(i).includes(name)); if (found) return found; const n = said.match(/^(?:number )?#?(\d+)$/i); if (n) return all.find((i) => i.n === Number(n[1])) || null;
  if (!/^(?:it|there|here|app|application|window|site|website|page|tab)$/i.test(said)) return null; const kind = /^(?:site|website|page|tab)$/i.test(said) ? all.filter((i) => i.app.url) : all; const busy = kind.find((i) => [ctx.using, ...(ctx.selection || []), ...(ctx.recent || [])].includes(i.id)); return busy || (kind.length === 1 ? kind[0] : null);
}
/** What only a browser has: tabs, an address bar, bookmarks. */
const TABS = /^(?:(?:open|make|create|start|add|give me|get me) )?(?:up )?(?:(?:a|an|another|one more) )?(?:new|fresh|empty|blank|another)(?: (?:empty|blank|incognito|private))? tab\b|^(?:close|shut|pin|unpin|duplicate|reopen|mute|unmute|reload|refresh|switch to|go to|jump to|change to) (?:(?:this|that|these|the|my|all|every|last|next|previous|other|first|second|third) )+(?:[\w.-]+ ){0,4}?tabs?$/i;
const BAR = /^(?:type|write|enter|put|paste|search|click|press|clear|use|select)\b.*\b(?:address|url|search) bar\b|\bin (?:a|another|its own) (?:new |separate )?tab\b|^bookmark (?:this|that|the|it)\b/i;
const PAGE = /^(?:reload|refresh)(?: (?:it|this|that|the)(?: (?:page|tab|site|website))?)?$|^(?:go|navigate|browse) to (?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?:\/\S*)?$/i; const BACK = /^(?:go|take me) (?:back|forwards?)(?: (?:a|one|to the (?:last|previous)) page)?$/i; const SEEK = /^(?:now |then )?(?:google|search(?: the (?:web|internet))?(?: for)?|look up) \S/i;
const isBrowser = (item) => isApp(item) && !item.app.url && BROWSERS.test(item.app.mac || '');
/** "Open a new tab" with Helium on the board: in there, not on the board. When they are busy with something else, only if there is just one browser, and Claude looks when that is another app. */
function browsing(cmd, ctx) {
  const all = appsHere(ctx).filter(isBrowser); if (!all.length) return null; const near = [...(ctx.selection || []), ...(ctx.recent || []), ctx.using].map((id) => ctx.board.items[id]).find(Boolean);
  const m = cmd.match(/^(.+) (?:in|on|with|using) (?:my |the )?(\S+(?: \S+){0,2})$/i); const named = m && all.find((i) => i === appCalled(m[2], ctx)); if (named && [TABS, BAR, PAGE, BACK].some((form) => form.test(m[1]))) return work(named, m[1], ctx);
  const at = ctx.board.items[ctx.using]; const item = isBrowser(at) ? at : isBrowser(near) ? near : isApp(near) || all.length > 1 ? null : all[0]; if (!item) return null;
  return TABS.test(cmd) || BAR.test(cmd) || (item === (at || near) && PAGE.test(cmd)) || (item === at && SEEK.test(cmd) && !OF_BOARD.test(cmd)) || (BACK.test(cmd) && (item === at || (item === near && ctx.last?.kind !== 'ops'))) ? work(item, cmd, ctx) : null;
}
const work = (item, task, ctx) => ({ kind: 'view', action: 'hands', args: { app: item.title || item.app.mac, task, id: item.id, said: ctx.raw || task }, say: '' });
/** "Undo that", right after the board did something in an app: that is what they mean, and only the app can take it back. The board's own undo would take the card away, or whatever else came before. */
export function backIn(ctx, times = 1) {
  const { last, worked } = ctx; const item = worked && ctx.board.items[worked.item]; if (ctx.by === 'claude' || !ctx.holds || !isApp(item)) return null;
  const its = last?.action === 'hands' ? last.args?.id === item.id : last?.kind === 'ai' && !last.changes?.length && worked.startedAt >= last.at; if (!its) return null;
  return { ...work(item, `undo what was just done here${times > 1 ? `, ${Math.min(20, times)} steps back` : ''}: ${String(worked.task).slice(0, 300)}`, ctx), takesBack: true };
}
const IN = '(?:in|on|inside|inside of|within|into|with|using|through|from|to|at)';

/** The whole sentence at once, also when it says several things: what is said in front is about all of it. */
export function doingAll(text, ctx) {
  if (ctx.by === 'claude' || !ctx.holds) return null; const cmd = stripTail(stripLead(text)).trim(); const m = cmd.match(/^(?:go (?:in)?to|in|on|inside|over in|using|with|use) (?<app>[^,:]{2,40}?)(?:\s*[,:]\s*(?:and |then |please )?|\s+(?:and|then|to|please)\s+)(?<task>.+)$/is);
  for (const { groups } of [m, named(cmd, ctx)].filter(Boolean)) { const item = appCalled(groups.app, ctx); const task = stripLead(groups.task); if (item && DEED.test(task) && !LOOKS.test(task)) return work(item, task, ctx); } return browsing(cmd, ctx);
}
/** The names of the apps here, for a pattern, the longest first. */
const namesHere = (ctx) => [...new Set(appsHere(ctx).flatMap((i) => [i.title, !i.app.url && i.app.mac]).filter(Boolean))].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
/** "In Notion write a poem", with nothing said between the two. */
const named = (cmd, ctx) => { const names = namesHere(ctx); return names ? cmd.match(rx(`^(?:in|on|inside|using|with) (?:my |the )?(?<app>(?:${names})(?: app| window| website| site)?) (?<task>.+)$`)) : null; };
function doing(free, ctx) {
  if (ctx.by === 'claude' || !ctx.holds) return null; const whole = doingAll(free, ctx); if (whole) return whole; const cmd = stripTail(stripLead(free)).trim(); if (!DEED.test(cmd)) return null;
  // The last "in …" that names an app here: "write a note in the list of today in Notion".
  const at = [...cmd.matchAll(new RegExp(`\\s${IN}\\s+`, 'gi'))].reverse();
  for (const m of at) {
    const where = cmd.slice(m.index + m[0].length); const item = appCalled(where, ctx); if (!item) continue; const task = cmd.slice(0, m.index).trim(); const within = /^\s(?:in|on|inside|inside of|within|using|through)\s/i.test(m[0]);
    if (OF_BOARD.test(task.replace(/^\S+ /, '')) || LOOKS.test(task) || !/\s/.test(task) || (BROWSERS.test(item.title || item.app.mac) && (item.app.url ? /^(?:open|go to|put|play)\b/i : /^(?:put|play)\b/i).test(task))) return null; if (/\d$/.test(where) && (!/^\s(?:in|inside|within)\s/i.test(m[0]) || /^(?:put|move|drag|set|make|add|copy|pick)\b/i.test(task))) return null;
    // "Send this to Notion", "add 3 to Notion": what is meant lies on the board, so Claude has to see it first.
    if (!within && /\b(?:this|that|these|those|it|them|\d+|next|closer|close|over)\b/i.test(task)) return null; return work(item, within ? task : cmd, ctx);
  }
  // "Make a new page in Notion called Trips".
  const names = namesHere(ctx); if (names && rx(`\\s(?:in|inside|within|using) (?:my |the )?(?:${names})\\s`).test(cmd) && !OF_BOARD.test(cmd) && !LOOKS.test(cmd)) { const item = appCalled(cmd.match(rx(`\\s(?:in|inside|within|using) (?:my |the )?(${names})\\s`))[1], ctx); if (item) return work(item, cmd, ctx); }
  // "Mark these tasks as done" with an app in front of them. A drawing that was touched last can have such a list too, and then Claude looks.
  const near = [...(ctx.selection || []), ...(ctx.recent || []), ctx.using].map((id) => ctx.board.items[id]).find(Boolean); if (/^scroll (?:up|down)$/i.test(cmd) && near?.id !== ctx.using) return null; return isApp(near) && PLAIN.test(cmd) && !OF_BOARD.test(cmd) && !/^\S+ (?:off )?(?:number )?#?\d/i.test(cmd) ? work(near, cmd, ctx) : null;
}
export const handling = [doing];

/** What "yes" and "no" sound like when the board has just asked. "Always" is a yes that counts from now on. Null when it is something else. */
export function yesOrNo(text) {
  const said = String(text || '').toLowerCase().replace(/[^\p{L}\s']+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:(?:yes|yeah|sure|ok|okay|please|do (?:it|that)|allow (?:it|that)|allow) )*(?:always|every time|from now on)(?: (?:yes|please|do (?:it|that)|allow (?:it|that)|allow))*$/.test(said)) return 'always';
  if (/^(?:(?:yes|yeah|yep|yup|sure|ok|okay|please|correct|right|absolutely|definitely|of course|go ahead|go for it|do it|do that|send it|post it|delete it|pay|press it|that's (?:right|fine|ok|okay)|sounds good|yes i do|confirm|allow|allow it|continue|go on)(?: |$))+$/.test(said)) return true;
  if (/^(?:(?:no|nope|nah|don't|do not|no don't|cancel|cancel it|stop|stop it|leave it|never mind|nevermind|not now|not yet|wait|hold on|no thanks|no thank you|don't do (?:it|that)|don't send it|please)(?: |$))+$/.test(said)) return false; return null;
}
