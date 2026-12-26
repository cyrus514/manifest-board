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
/** Their own browser, said outright: "open Gmail in Chrome". */
const BROWSER = '(?:web )?browser|(?:google )?chrome(?: beta| canary)?|helium|brave|(?:microsoft )?edge|arc|dia|comet|vivaldi|opera|chromium|safari|firefox|zen|orion|duckduckgo|(?:chatgpt )?atlas';
const IN_BROWSER = rx(`^(?<rest>.+?),? (?:in|on|with|using|inside|into|through) (?:(?:my|the|a) )?(?:(?:real|normal|own|usual|default|actual) )?(?<browser>${BROWSER})(?: browser| tab| window)?$`);
/** "In a window on the board": their real browser, lying over a card. */
const IN_WINDOW = rx(`(?:,? (?:in|as) (?:a|its own|my own|a real) (?:browser |chrome )?window)(?: (?:on|in|over|inside) ${BOARD})$`);
const ON_BOARD = rx(`\\b(?:${BOARD}|(?:right |in |on )?here|as (?:an app|a card)|in (?:a|its own|a new) (?:card|frame))$`);
const SHUTS = /^(?:close|quit|exit|shut|shut down|kill|stop|leave|get out of)(?: down)? (?<what>.+?)(?: down)?$/i;
const WORK = [
  [rx(`^(?:reload|refresh|re-?load|restart)(?: up)? (?<what>.+?)$`), 'reload'],
  [/^(?:go |take me )?(?:back(?: a page| one page)?) (?:in|on|inside) (?<what>.+)$/i, 'back'], [/^(?<what>.+?) (?:go )?back(?: a page| one page)$/i, 'back'],
  [/^(?:open|show|put|launch) (?<what>.+?) in (?:my|the|a) (?:real |normal |own )?(?:web )?browser$/i, 'out'],
  [/^(?:use|let me use|type in|click in|work in) (?<what>.+)$/i, 'use'],
];
/** Away from the board, said outright. */
const OUT = /,? (?:in its own window|outside(?: of)? the board)$/i;
/** What the board makes itself when they ask for one, and better than a window beside it. "Open calculator" is the app once the board can hold its window. */
const MADE_HERE = /^(?:the |a |my )?(?:calculator|clock|stopwatch|timer|to-?do list)$/i;

const isApp = (item) => item?.type === 'app';
/** The apps on the board that these words name: "Gmail", "3", "it". Null when it is about something else. */
function appsOn(what, ctx) {
  const said = what.replace(/^(?:the|my) /i, '').replace(rx(`${KIND}$`), ''); const all = seen(ctx.board).filter(isApp); if (!all.length) return null;
  if (/^(?:it|this|that|this one|that one|the app|app|website|page|the website|the page)$/i.test(what)) { const near = [...(ctx.selection || []), ...(ctx.recent || [])].map((id) => ctx.board.items[id]).filter(Boolean); const one = isApp(near[0]) ? near[0] : /app|site|page/i.test(what) && all.length === 1 ? all[0] : null; return one && [one]; }
  if (/^(?:all|every|both)(?: of)?(?: the| my)? ?(?:open )?(?:apps?|websites?|sites?|tabs?|pages?)$|^(?:apps|websites|sites|tabs)$/i.test(said)) return all;
  const site = siteCalled(said); const byName = all.filter((i) => (i.title || '').toLowerCase() === said.toLowerCase() || (site && i.app.url && hostOf(i.app.url) === hostOf(site.url) && i.title === site.title)); if (byName.length) return byName;
  try { const found = refs(what, ctx, { names: 'all' }); const items = found?.ids.map((id) => ctx.board.items[id]) || []; return items.length && items.every(isApp) ? items : null; } catch (error) { if (error instanceof Problem) return null; throw error; }
}
const isThere = (what, ctx) => { try { return Boolean(refs(what, ctx, { names: 'all' })); } catch (error) { if (error instanceof Problem) return seen(ctx.board).some((i) => (i.title || i.text || '').toLowerCase().includes(what.toLowerCase())); throw error; } };
const squeeze = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const SHORT = { vscode: 'visualstudiocode', settingsapp: 'systemsettings', macsettings: 'systemsettings' };
const onMac = (name, ctx) => { const plain = squeeze(name.replace(/^(?:the|my) /i, '')); const said = SHORT[plain] || plain; return said.length > 1 ? (ctx.macApps || []).find((a) => squeeze(a) === said || squeeze(a.replace(/^(?:Microsoft|Google|Adobe|Apple) | (?:\d{4}|X)$/g, '')) === said) || null : null; };

/** One name: a web app, an address, or an app of this Mac. */
function target(name, ctx, { sure, mac, asApp = false, opens = false, out = false }) {
  let what = name.trim(); const one = what.match(/^(?:another|an?(?: (?:new|second|other))?|new|some) (.+)$/i); if (one) { const site = siteCalled(one[1]); if (!site || site.weak) return null; [, what] = one; } if (!what) return null;
  if (mac) { const app = onMac(what, ctx); if (app || !out) return app && { app }; }
  const address = addressIn(what); if (address) return ctx.by === 'claude' && !isBareAddress(address.url) ? null : address;
  // "The Spotify app" is the one on their Mac, when they have it.
  if (asApp && ctx.holds && ctx.by !== 'claude') { const app = onMac(what, ctx); if (app) return { app }; }
  const site = siteCalled(what); if (site && (!site.weak || sure || !isThere(what, ctx))) return site;
  if ((MADE_HERE.test(what) && !(opens && ctx.holds && ctx.macIn !== 'own')) || ctx.by === 'claude') return null; const app = onMac(what, ctx); return app && (sure || !isThere(what, ctx)) ? { app } : null;
}
const parts = (text) => text.split(/\s*,\s*(?:and |then )?|\s+(?:and|plus|\+|&)\s+(?:also )?(?:open |launch )?/i).filter(Boolean);

/** The browser of theirs that was named, or the one chosen in Settings. Null when it is not known which that is. */
const browserOf = (said, ctx) => { if (!said) return ctx.browser || null; const plain = squeeze(said); const all = ctx.browsers || []; const name = all.find((b) => squeeze(b) === plain) || all.find((b) => squeeze(b).includes(plain)); return name ? { name } : null; };
/** Where it opens. On the board it is a small window of their own browser, where they are signed in already; without the Mac app there is no such window.
 * Away from the board only when they say so, or chose that in Settings. */
export function put(sites, ctx, { near = null, browser = null, board = false, own = false, out = false } = {}) {
  const chosen = ctx.sites || 'board'; const here = !out && Boolean(near || board || own || chosen !== 'browser'); const named = browser && !/browser$/i.test(browser) ? browser : null;
  // Only the page knows whether it can hold a window, so what Claude opens is worked out there.
  if (ctx.by === 'claude' && chosen === 'window') return view('site', { sites: sites.map(({ title, url }) => ({ title, url })) }, `Opened ${listed(sites.map((s) => s.title))}`);
  const theirs = here && ctx.holds && (own || browser || chosen !== 'board') ? browserOf(named, ctx) : null; if (theirs) return add(sites.map((s) => ({ ...s, mac: theirs.name })), ctx, near);
  if (here && !browser && (near || board || ctx.holds || chosen === 'board')) return add(sites, ctx, near);
  return view('site', { sites: sites.map(({ title, url }) => ({ title, url })), ...(named && { browser: named }) }, `Opened ${listed(sites.map((s) => s.title))} in your browser`);
}
/** A website in a small window: wide enough for most sites, with room for the board around it. */
const MINI = { w: 860, h: 620 };
function add(sites, ctx, near) {
  const made = adder(ctx); const ops = []; let { board } = ctx; const moves = [];
  for (const site of sites) {
    const { w, h } = site.mac && site.url ? MINI : DEFAULT_SIZE.app; let at = null; if (near && !ops.length) { const [spot, room] = place(ctx, { w, h }, { near }); at = spot; moves.push(...room); }
    at ||= spaceNear(board, w, h, lookingAt(ctx)); const op = made({ type: 'app', title: site.title, app: { ...(site.mac && { mac: site.mac }), ...(site.url && { url: site.url }) }, x: at.x, y: at.y, w, h }); ops.push(op);
    board = { ...board, items: { ...board.items, [op.item.id]: op.item }, order: [...board.order, op.item.id] };
  }
  const names = listed(sites.map((s) => s.title)); return change([...ops, ...moves], `Opened ${names} on the board`, ops.map((o) => o.item.id));
}

function opening(free, ctx) {
  let cmd = stripTail(stripLead(free)); if (cmd.length > 400 || /\n/.test(cmd)) return null;
  const out = OUT.test(cmd); const theirs = cmd.replace(OUT, '').match(IN_BROWSER); const browser = theirs && !(ctx.by !== 'claude' && WORK.some(([form, what]) => what === 'out' && form.test(cmd) && appsOn(cmd.match(form).groups.what, ctx))) ? theirs.groups.browser : null; if (browser) cmd = theirs.groups.rest;
  const own = !browser && IN_WINDOW.test(cmd); if (own) cmd = cmd.replace(IN_WINDOW, ''); const board = !browser && (own || ON_BOARD.test(cmd) || ON_BOARD.test(free.replace(/[\s.!?]+$/, ''))); const where = { browser, board, own, out }; const chosen = ctx.sites || 'board'; const named = browser && !/browser$/i.test(browser);
  if (ctx.by !== 'claude') for (const form of SEARCH) { const m = cmd.match(form); if (m) { const site = lookup(m.groups.place, m.groups.what.replace(/^["']|["']$/g, '')); if (site) { const done = put([site], ctx, where); return { ...done, say: `Looking up “${m.groups.what}” ${done.kind === 'view' ? 'in your browser' : 'on the board'}` }; } } }
  for (const [form, what] of WORK) { const m = cmd.match(form); if (!m || ctx.by === 'claude') continue; const on = appsOn(m.groups.what, ctx); if (on) return view('app', { do: what, ids: on.map((i) => i.id) }, ''); if (what === 'out') return null; }
  const mac = ON_MAC.test(cmd); const text = mac ? cmd.replace(ON_MAC, '') : cmd;
  for (const form of FORMS) {
    const m = text.match(form); if (!m) continue; const { verb, kind, near } = m.groups; let { what } = m.groups; what = what.replace(/^["'“]|["'”]$/g, '');
    // "Show my Gmail" asks for a drawing of what is in it. "Show Gmail on the board", and all that says open, wants the app itself.
    if (/^(?:show|give|have|get|add|put|place)/i.test(verb) && /^my /i.test(what) && !kind) continue; if (/^twitch$/i.test(what) && !kind && !mac && form === FORMS[0]) return null;
    const sure = Boolean(kind) || mac; const asApp = /app/i.test(kind || ''); const opens = /^(?:open|launch)/i.test(verb); const away = out || named || (browser && chosen !== 'window') || (chosen === 'browser' && !board && target(what, ctx, { sure, mac, asApp, opens })?.url); const here = !mac && !near && !away && appsOn(what, ctx); if (here && !/\b(?:another|new|second)\b/i.test(cmd)) return here.every((i) => i.app.mac) ? view('app', { do: 'use', ids: here.map((i) => i.id) }, '') : view('zoomTo', { ids: here.map((i) => i.id) }, `${listed(here.map((i) => i.title || i.n))} ${here.length > 1 ? 'are' : 'is'} on the board already`);
    if (near && !/^(?:it|this|that)$/i.test(what) && isThere(what, ctx) && !sure) continue; const wanted = parts(what).map((name) => target(name, ctx, { sure, mac, asApp, opens, out })); if (!wanted.length || wanted.length > 8 || wanted.some((t) => !t)) { const whole = target(what, ctx, { sure, mac, asApp, opens, out }); if (!whole) continue; wanted.splice(0, wanted.length, whole); }
    // "Bring up my calendar" may as well be a drawing of what is in it, which Claude can make.
    if (/^(?:bring|pull|load|run|start)/i.test(verb) && /^my /i.test(what) && wanted.some((t) => t.weak) && !sure) return null;
    const sites = wanted.filter((t) => t.url); const macs = wanted.filter((t) => t.app).map((t) => t.app); const hold = ctx.holds && !mac && (board || near || ctx.macIn !== 'own');
    if (macs.length && !STARTS.test(verb) && !sure) continue; // "put notes on the board" may be about notes
    if (macs.length && !(hold && !browser && !sites.length)) { if (sites.length || near || !STARTS.test(verb) || / board$/i.test(text)) continue; return browser ? null : view('macApp', { names: macs }, ''); }
    let beside_ = null; if (near) { let found = null; try { found = refs(near, ctx, { names: 'all' }); } catch (error) { if (error instanceof Problem) throw error; } if (!found) continue; beside_ = { ids: found.ids, side: sideOf(m.groups.side) }; }
    if (macs.length) return add(macs.map((name) => ({ title: name, mac: name })), ctx, beside_); return put(sites, ctx, { near: beside_, ...where });
  }
  return null;
}

/** Closing takes the card away. Undo brings it back, and who was signed in still is. */
function shutting(free, ctx) {
  const cmd = stripTail(stripLead(free)); const m = cmd.match(SHUTS); if (!m) return null; const on = appsOn(m.groups.what, ctx); if (!on) return null;
  const ids = on.map((i) => i.id); return change([{ op: 'remove', ids }], `Closed ${on.length > 4 ? `${on.length} apps` : listed(on.map((i) => i.title || nameOf([i.id], ctx.board)))}`);
}
/** "Open websites in Chrome", "always open sites on the board", "outside the board": where they open from now on, and in which browser. */
const ALWAYS = rx(`^(?:(?:from now on|always|by default|please)[, ]+)*(?:(?:open|launch|run|start|show|put|load)(?: up)?|i want)(?: me)?(?: (?:all|every|my|the|any))*(?: (?:always|by default))? (?:web ?sites?|sites?|web ?pages?|links?|web ?apps?)(?: (?:always|by default|to open|opened|open))* (?:in|on|inside|with|using) (?:(?:my|the|a) )?(?:(?:real|normal|own|usual|default|actual) )?(?<where>${BROWSER}|(?:white ?)?board)(?: browser)?(?<out>,? (?:outside(?: of)?|away from|not on) (?:the )?board)?(?: (?:from now on|always|by default|instead))*$`);
const MINE = rx(`^(?:(?:from now on|always|please)[, ]+)*(?:use (?<one>${BROWSER}) (?:for (?:all )?(?:my |the )?(?:web ?sites?|sites?|links?|everything)|as (?:my|the) (?:default )?browser)|my (?:default |usual |main )?browser is (?<two>${BROWSER}))(?: from now on)?$`);
const AWAY = /^(?:(?:from now on|always|please)[, ]+)*(?:open|launch|put|show)(?: (?:all|every|my|the))* (?:web ?sites?|sites?|web ?pages?|links?) outside(?: of)? the board(?: from now on)?$/i;
function whereTo(free, ctx) {
  if (ctx.by === 'claude') return null; const cmd = stripTail(stripLead(free)); if (AWAY.test(cmd)) return view('websites', { sites: 'browser' }, ''); const m = cmd.match(ALWAYS) || cmd.match(MINE); if (!m) return null; const said = m.groups.where || m.groups.one || m.groups.two;
  if (/board$/i.test(said)) return view('websites', { sites: 'window' }, ''); // naming a browser says which one, and nothing about the board
  return view('websites', { sites: m.groups.out || ctx.sites === 'browser' ? 'browser' : 'window', browser: /^(?:web )?browser$/i.test(said) ? null : said }, '');
}
export const opens = [whereTo, opening, shutting];
