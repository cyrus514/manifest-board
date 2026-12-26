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
const OF_BOARD = /\b(?:board|arrows?|connections?|frames?|sticky(?: notes?)?|stickies|plates?|drawings?|visuals?|shapes?|circles?|rectangles?|cards?)\b|^(?:\w+ )?#?\d+(?:(?:,| and| to) #?\d+)*(?: (?:to|next|under|above|below|beside|left|right|up|down)\b.*)?$/i;
/** To have it on the board, or to know something, is not to do something in the app. */
const LOOKS = /^(?:search|look up|find|go to|open|read|close|next|new|start|run)\b/i;
/** Said without the app, these can only be about what an app shows, when an app is what they are busy with. */
const PLAIN = rx('^(?:(?:mark|tick|check|cross)\\b.+\\b(?:done|complete[d]?|finished|off|read|unread|important|as \\w+)|(?:complete|finish|tick|check off|uncheck|untick) (?:all |both )?(?:these|those|this|that|the|my|every|all)\\b.*|(?:reply|respond) (?:to|with|that|saying)\\b.+|(?:archive|star|unstar|snooze|mute|unmute) .+|(?:click|tap|press|hit)(?: on)? (?:the |that |this )?.+|(?:scroll) (?:up|down)(?: .+)?)$');

/** The cards of apps and websites, the one they are busy with first. */
export function appsHere(ctx) {
  const all = seen(ctx.board).filter(isApp); const near = [ctx.using, ...(ctx.selection || []), ...(ctx.recent || [])].map((id) => ctx.board.items[id]).filter(isApp); return [...new Set([...near, ...all])];
}
const namesOf = (it) => [...new Set([it.title, !it.app.url && it.app.mac].filter(Boolean).flatMap((n) => [n, n.replace(/^(?:Microsoft|Google|Adobe|Apple) /i, '')]).map(bare))];
/** The card that these words name: "Notion", "my Gmail", "the Notion app", "the app", "it", "7". */
export function appCalled(words, ctx) {
  const said = words.trim().replace(/^(?:the|my|that|this|our) /i, '').replace(/ (?:app|application|window|site|website|page|tab|card)$/i, ''); const all = appsHere(ctx); if (!all.length || !said) return null;
  const name = bare(said); const found = all.find((i) => namesOf(i).includes(name)); if (found) return found; const n = said.match(/^(?:number )?#?(\d+)$/i); if (n) return all.find((i) => i.n === Number(n[1])) || null;
  if (!/^(?:it|there|here|app|application|window|site|website|page|tab)$/i.test(said)) return null; const busy = all.find((i) => [ctx.using, ...(ctx.selection || []), ...(ctx.recent || [])].includes(i.id)); return busy || (all.length === 1 ? all[0] : null);
}
const work = (item, task, ctx) => ({ kind: 'view', action: 'hands', args: { app: item.title || item.app.mac, task, id: item.id, said: ctx.raw || task }, say: '' });
const IN = '(?:in|on|inside|inside of|within|into|with|using|through|from|to|at)';

/** The whole sentence at once, also when it says several things: what is said in front is about all of it. */
export function doingAll(text, ctx) {
  if (ctx.by === 'claude' || !ctx.holds) return null; const cmd = stripTail(stripLead(text)).trim(); const m = cmd.match(/^(?:go (?:in)?to|in|on|inside|over in|using|with|use) (?<app>[^,:]{2,40}?)(?:\s*[,:]\s*(?:and |then |please )?|\s+(?:and|then|to|please)\s+)(?<task>.+)$/is); if (!m) return null;
  const item = appCalled(m.groups.app, ctx); const task = stripLead(m.groups.task); return item && DEED.test(task) ? work(item, task, ctx) : null;
}
function doing(free, ctx) {
  if (ctx.by === 'claude' || !ctx.holds) return null; const whole = doingAll(free, ctx); if (whole) return whole; const cmd = stripTail(stripLead(free)).trim(); if (!DEED.test(cmd)) return null;
  // The last "in …" that names an app here: "write a note in the list of today in Notion".
  const at = [...cmd.matchAll(new RegExp(`\\s${IN}\\s+`, 'gi'))].reverse();
  for (const m of at) {
    const item = appCalled(cmd.slice(m.index + m[0].length), ctx); if (!item) continue; const task = cmd.slice(0, m.index).trim(); if (OF_BOARD.test(task.replace(/^\S+ /, '')) || LOOKS.test(task) || !/\s/.test(task)) return null;
    // "Send this to Notion", "add 3 to Notion": what is meant lies on the board, so Claude has to see it first.
    if (/^\s(?:to|into|from|with|at)\s/i.test(m[0]) && /\b(?:this|that|these|those|it|them|\d+)$/i.test(task)) return null; return work(item, /^\s(?:in|on|inside|inside of|within|using|through)\s/i.test(m[0]) ? task : cmd, ctx);
  }
  // "Mark these tasks as done" with an app in front of them. A drawing that was touched last can have such a list too, and then Claude looks.
  const near = [...(ctx.selection || []), ctx.using, ...(ctx.recent || [])].map((id) => ctx.board.items[id]).find(Boolean); return isApp(near) && PLAIN.test(cmd) && !OF_BOARD.test(cmd) && !/^\S+ (?:off )?(?:number )?#?\d/i.test(cmd) ? work(near, cmd, ctx) : null;
}
export const handling = [doing];

/** What "yes" and "no" sound like when the board has just asked. Null when it is something else. */
export function yesOrNo(text) {
  const said = String(text || '').toLowerCase().replace(/[^\p{L}\s']+/gu, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:(?:yes|yeah|yep|yup|sure|ok|okay|please|correct|right|absolutely|definitely|of course|go ahead|go for it|do it|do that|send it|post it|delete it|pay|press it|that's (?:right|fine|ok|okay)|sounds good|yes i do|confirm|allow|allow it|continue|go on)(?: |$))+$/.test(said)) return true;
  if (/^(?:(?:no|nope|nah|don't|do not|no don't|cancel|cancel it|stop|stop it|leave it|never mind|nevermind|not now|not yet|wait|hold on|no thanks|no thank you|don't do (?:it|that)|don't send it|please)(?: |$))+$/.test(said)) return false; return null;
}
