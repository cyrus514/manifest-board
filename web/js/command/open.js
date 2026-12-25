// The words that open an app or a website: in a card on the board when it is on the web, in its own window when it is only on this Mac. Pure, no DOM.
import { DEFAULT_SIZE } from '../shared/ops.js';
import { addressIn, hostOf, isBareAddress, LOOKS, lookup, siteCalled } from '../shared/sites.js';
import { adder, change, place, SIDE, sideOf } from './add.js';
import { lookingAt, spaceNear } from './layout.js';
import { listed, nameOf, Problem, refs, seen, stripLead, stripTail } from './words.js';

const view = (action, args, say) => ({ kind: 'view', action, args, say });
const rx = (source) => new RegExp(source, 'i');
const BOARD = '(?:the |my |this |our )?(?:white ?)?board';
const HERE = `(?:,? (?:(?:up |right )?(?:here|in here|on here)|(?:on|in|inside|inside of|into|onto|to|within) ${BOARD}|as (?:an app|a card|a website|a tab)|in (?:a|its own|a new) (?:card|tab|window|frame)|for me))`;
const OPENS = '(?:open|launch|start|run|load|fire|boot|bring|pull)(?: up)?|go to|take me to|visit|browse(?: to)?|navigate to|head to|switch to';
const PUTS = 'put|place|add|get|have|show|give|stick|drop|run|open|embed|pin';
const KIND = '(?: (?:web ?)?(?:app|site|page|website|webpage|tab|homepage|home page))';
const FORMS = [
  rx(`^(?<verb>${OPENS})(?: me)? (?<what>.+?)(?<kind>${KIND})?${HERE}*(?: (?<side>${SIDE}) (?<near>.+?))?${HERE}*$`),
  rx(`^(?<verb>${PUTS})(?: me)? (?<what>.+?)(?<kind>${KIND})? (?<board>(?:on|in|inside|into|onto|to|within) ${BOARD})$`),
  rx(`^(?<verb>${PUTS})(?: me)? (?<what>.+?)(?<kind>${KIND})? (?<side>${SIDE}) (?<near>.+)$`),
];
/** Only these words also start an app of this Mac, which is no card. */
const STARTS = /^(?:open|launch|start|run|fire|boot|switch)\b/i;
const ON_MAC = /(?: app)? (?:on|from) (?:my|the|this) (?:mac|macbook|computer|laptop|desktop|dock)$|(?: app)? (?:in its own window|outside (?:of )?the board)$| desktop app$/i;
const SEARCH = [rx(`^(?:search|look on|look in|check|browse)(?: on| in)? (?<place>${LOOKS}) (?:for|about) (?<what>.+)$`), rx(`^(?:search|look)(?: up)?(?: for)? (?<what>.+?) (?:on|in|with) (?<place>${LOOKS})$`), /^(?<place>google)(?: up| search)? (?<what>(?!(?:docs?|sheets?|slides?|drive|maps?|calendar|photos|meet|keep|translate|classroom|news|search|chrome|gemini)\b).+)$/i];
const SHUTS = /^(?:close|quit|exit|shut|shut down|kill|stop|leave|get out of)(?: down)? (?<what>.+?)(?: down)?$/i;
const WORK = [
  [rx(`^(?:reload|refresh|re-?load|restart)(?: up)? (?<what>.+?)$`), 'reload'],
  [/^(?:go |take me )?(?:back(?: a page| one page)?) (?:in|on|inside) (?<what>.+)$/i, 'back'], [/^(?<what>.+?) (?:go )?back(?: a page| one page)$/i, 'back'],
  [/^(?:open|show|put|launch) (?<what>.+?) in (?:my|the|a) (?:real |normal |own )?(?:web )?browser$/i, 'out'],
  [/^(?:use|let me use|type in|click in|work in) (?<what>.+)$/i, 'use'],
];
/** What the board makes itself when they ask for one, and better than a window beside it. */
const MADE_HERE = /^(?:the |a |my )?(?:calculator|clock|stopwatch|timer|to-?do list)$/i;

const isApp = (item) => item?.type === 'app';
/** The apps on the board that these words name: "Gmail", "3", "it". Null when it is about something else. */
function appsOn(what, ctx) {
  const said = what.replace(/^(?:the|my) /i, '').replace(rx(`${KIND}$`), ''); const all = seen(ctx.board).filter(isApp); if (!all.length) return null;
  if (/^(?:it|this|that|this one|that one|the app|app|website|page|the website|the page)$/i.test(what)) { const near = [...(ctx.selection || []), ...(ctx.recent || [])].map((id) => ctx.board.items[id]).filter(Boolean); const one = isApp(near[0]) ? near[0] : /app|site|page/i.test(what) && all.length === 1 ? all[0] : null; return one && [one]; }
  if (/^(?:all|every|both)(?: of)?(?: the| my)? ?(?:open )?(?:apps?|websites?|sites?|tabs?|pages?)$|^(?:apps|websites|sites|tabs)$/i.test(said)) return all;
  const site = siteCalled(said); const byName = all.filter((i) => (i.title || '').toLowerCase() === said.toLowerCase() || (site && hostOf(i.app.url) === hostOf(site.url) && i.title === site.title)); if (byName.length) return byName;
  try { const found = refs(what, ctx, { names: 'all' }); const items = found?.ids.map((id) => ctx.board.items[id]) || []; return items.length && items.every(isApp) ? items : null; } catch (error) { if (error instanceof Problem) return null; throw error; }
}
const isThere = (what, ctx) => { try { return Boolean(refs(what, ctx, { names: 'all' })); } catch (error) { if (error instanceof Problem) return seen(ctx.board).some((i) => (i.title || i.text || '').toLowerCase().includes(what.toLowerCase())); throw error; } };
const squeeze = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const SHORT = { vscode: 'visualstudiocode', settingsapp: 'systemsettings', macsettings: 'systemsettings' };
const onMac = (name, ctx) => { const plain = squeeze(name.replace(/^(?:the|my) /i, '')); const said = SHORT[plain] || plain; return said.length > 1 ? (ctx.macApps || []).find((a) => squeeze(a) === said || squeeze(a.replace(/^(?:Microsoft|Google|Adobe|Apple) | (?:\d{4}|X)$/g, '')) === said) || null : null; };

/** One name: a web app, an address, or an app of this Mac. */
function target(name, ctx, { sure, mac }) {
  let what = name.trim(); const one = what.match(/^(?:another|an?(?: (?:new|second|other))?|new|some) (.+)$/i); if (one) { const site = siteCalled(one[1]); if (!site || site.weak) return null; [, what] = one; } if (!what) return null;
  if (mac) { const app = onMac(what, ctx); return app && { app }; }
  const address = addressIn(what); if (address) return ctx.by === 'claude' && !isBareAddress(address.url) ? null : address;
  const site = siteCalled(what); if (site && (!site.weak || sure || !isThere(what, ctx))) return site;
  if (MADE_HERE.test(what) || ctx.by === 'claude') return null; const app = onMac(what, ctx); return app && (sure || !isThere(what, ctx)) ? { app } : null;
}
const parts = (text) => text.split(/\s*,\s*(?:and |then )?|\s+(?:and|plus|\+|&)\s+(?:also )?(?:open |launch )?/i).filter(Boolean);

function add(sites, ctx, near) {
  const made = adder(ctx); const ops = []; const { w, h } = DEFAULT_SIZE.app; let { board } = ctx; const moves = [];
  for (const site of sites) {
    let at = null; if (near && !ops.length) { const [spot, room] = place(ctx, { w, h }, { near }); at = spot; moves.push(...room); }
    at ||= spaceNear(board, w, h, lookingAt(ctx)); const op = made({ type: 'app', title: site.title, app: { url: site.url }, x: at.x, y: at.y, w, h }); ops.push(op);
    board = { ...board, items: { ...board.items, [op.item.id]: op.item }, order: [...board.order, op.item.id] };
  }
  const names = listed(sites.map((s) => s.title)); return change([...ops, ...moves], `Opened ${names} on the board`, ops.map((o) => o.item.id));
}

function opening(free, ctx) {
  const cmd = stripTail(stripLead(free)); if (cmd.length > 400 || /\n/.test(cmd)) return null;
  if (ctx.by !== 'claude') for (const form of SEARCH) { const m = cmd.match(form); if (m) { const site = lookup(m.groups.place, m.groups.what.replace(/^["']|["']$/g, '')); if (site) return { ...add([site], ctx), say: `Looking up “${m.groups.what}” on the board` }; } }
  for (const [form, what] of WORK) { const m = cmd.match(form); if (!m || ctx.by === 'claude') continue; const on = appsOn(m.groups.what, ctx); if (on) return view('app', { do: what, ids: on.map((i) => i.id) }, ''); if (what === 'out') return null; }
  const mac = ON_MAC.test(cmd); const text = mac ? cmd.replace(ON_MAC, '') : cmd;
  for (const form of FORMS) {
    const m = text.match(form); if (!m) continue; const { verb, kind, near } = m.groups; let { what } = m.groups; what = what.replace(/^["'“]|["'”]$/g, '');
    // "Show my Gmail" asks for a drawing of what is in it. "Show Gmail on the board", and all that says open, wants the app itself.
    if (/^(?:show|give|have|get|add|put|place)/i.test(verb) && /^my /i.test(what) && !kind) continue; if (/^twitch$/i.test(what) && !kind && !mac && form === FORMS[0]) return null;
    const sure = Boolean(kind) || mac; const here = !mac && !near && appsOn(what, ctx); if (here && !/\b(?:another|new|second)\b/i.test(cmd)) return view('zoomTo', { ids: here.map((i) => i.id) }, `${listed(here.map((i) => i.title || i.n))} ${here.length > 1 ? 'are' : 'is'} on the board already`);
    if (near && !/^(?:it|this|that)$/i.test(what) && isThere(what, ctx) && !sure) continue; const wanted = parts(what).map((name) => target(name, ctx, { sure, mac })); if (!wanted.length || wanted.length > 8 || wanted.some((t) => !t)) { const whole = target(what, ctx, { sure, mac }); if (!whole) continue; wanted.splice(0, wanted.length, whole); }
    // "Bring up my calendar" may as well be a drawing of what is in it, which Claude can make.
    if (/^(?:bring|pull|load|run|start)/i.test(verb) && /^my /i.test(what) && wanted.some((t) => t.weak) && !sure) return null;
    const sites = wanted.filter((t) => t.url); const own = wanted.filter((t) => t.app).map((t) => t.app);
    if (own.length) { if (sites.length || near || !STARTS.test(verb) || / board$/i.test(text)) continue; return view('macApp', { names: own }, ''); }
    let beside_ = null; if (near) { let found = null; try { found = refs(near, ctx, { names: 'all' }); } catch (error) { if (error instanceof Problem) throw error; } if (!found) continue; beside_ = { ids: found.ids, side: sideOf(m.groups.side) }; }
    return add(sites, ctx, beside_);
  }
  return null;
}

/** Closing takes the card away. Undo brings it back, and who was signed in still is. */
function shutting(free, ctx) {
  const cmd = stripTail(stripLead(free)); const m = cmd.match(SHUTS); if (!m) return null; const on = appsOn(m.groups.what, ctx); if (!on) return null;
  const ids = on.map((i) => i.id); return change([{ op: 'remove', ids }], `Closed ${on.length > 4 ? `${on.length} apps` : listed(on.map((i) => i.title || nameOf([i.id], ctx.board)))}`);
}
export const opens = [opening, shutting];
