// The words that open an app or a website on the board. Two questions, in this order: is it an app of this Mac? If not, is it a website? Pure, no DOM.
import { boxOf, DEFAULT_SIZE, findSpace } from '../shared/ops.js';
import { addressIn, hostOf, isBareAddress, LOOKS, lookup, siteCalled } from '../shared/sites.js';
import { adder, change, place, SIDE, sideOf } from './add.js';
import { lookingAt, spaceNear } from './layout.js';
import { listed, nameOf, Problem, refs, seen, stripLead, stripTail } from './words.js';

const view = (action, args, say) => ({ kind: 'view', action, args, say });
const rx = (source) => new RegExp(source, 'i');
const BOARD = '(?:the |my |this |our )?(?:white ?)?board';
const HERE = `(?:,? (?:(?:up |right )?(?:here|in here|on here)|(?:on|in|inside|inside of|into|onto|to|within) ${BOARD}|as (?:an app|a card|a website|a tab)|in (?:a|its own|a new) (?:card|tab|window|frame)|for me))`;
const OPENS = '(?:open|launch|start|run|load|fire|boot|bring|pull)(?: up)?|go to|take me to|visit|browse(?: to)?|navigate to|head to|switch to|go (?:on(?: ?to)?|in(?: ?to)?|over to|back to)|(?:hop|jump|get)(?: me)?(?: back)? (?:on(?: ?to)?|in(?: ?to)?)';
const PUTS = 'put|place|add|get|have|show|give|stick|drop|run|open|embed|pin';
const KIND = '(?: (?:(?:web ?)?(?:app|site|page|website|webpage|tab|homepage|home page)|(?:desktop |mac )(?:app|application)|application|program|(?:app )?window))';
const FORMS = [
  rx(`^(?<verb>${OPENS})(?: me)? (?<what>.+?)(?<kind>${KIND})?${HERE}*(?: (?<side>${SIDE}) (?<near>.+?))?${HERE}*$`),
  rx(`^(?<verb>${PUTS})(?: me)? (?<what>.+?)(?<kind>${KIND})? (?<board>(?:on|in|inside|into|onto|to|within) ${BOARD})$`),
  rx(`^(?<verb>${PUTS})(?: me)? (?<what>.+?)(?<kind>${KIND})? (?<side>${SIDE}) (?<near>.+)$`),
];
/** Said without a word for opening: "show me Notion", "I need Spotify open", or only "Notion". Then the name has to be one that means nothing else. */
const WISHES = rx(`^(?:(?:show|give|get)(?: me)?|i(?:'d)? (?:want|need|like)|want|need|see|use|have|look at|check(?: on)?|view)(?: (?:to )?(?:see|use|have))? (?<what>.+?)(?<kind>${KIND})?(?: (?:open(?:ed)?|up|running|started))?${HERE}*$`);
const NAMED = rx(`^(?<what>\\S+(?: \\S+){0,3}?)(?<kind>${KIND})?${HERE}*$`);
/** Only these words also start an app whose name is an everyday word: "open Notes", but not "go to notes". */
const STARTS = /^(?:open|launch|start|run|fire|boot|switch)\b/i;
const EVERYDAY = /^(?:(?:the|my) )?(?:notes?|calendars?|calculators?|clocks?|reminders?|photos?|music|messages?|mail|maps?|books?|news|stocks?|weather|home|contacts?|preview|numbers|pages?|tips?|shortcuts?|podcasts?|tv|files?|games?|journal|dictionary|passwords?|phone|chess|word|things|teams|bear|arc|craft|motion|drafts?|spark|sketch|linear|console|find my|voice memos?|image capture|screenshots?|time machine|launchpad|siri|print center|color meter|grapher)$/i;
/** Said to be a website, and so no app, whatever is on this Mac. */
const ONLINE = /,? (?:(?:on|from|over|through) the (?:web|internet|net)|online)$/i; const PAGE = /site|page|tab|web/i;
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
  if (/^(?:it|this|that|this one|that one|(?:(?:the|this|that) )?(?:app|website|site|page|window))$/i.test(what)) { const near = [...(ctx.selection || []), ...(ctx.recent || [])].map((id) => ctx.board.items[id]).filter(Boolean); const one = isApp(near[0]) ? near[0] : /app|site|page|window/i.test(what) && all.length === 1 ? all[0] : null; return one && [one]; }
  if (/^(?:all|every|both)(?: of)?(?: the| my)? ?(?:open )?(?:apps?|websites?|sites?|tabs?|pages?)$|^(?:apps|websites|sites|tabs)$/i.test(said)) return all;
  const site = siteCalled(said); const byName = all.filter((i) => (i.title || '').toLowerCase() === said.toLowerCase() || (site && i.app.url && hostOf(i.app.url) === hostOf(site.url) && i.title === site.title)); if (byName.length) return byName;
  try { const found = refs(what, ctx, { names: 'all' }); const items = found?.ids.map((id) => ctx.board.items[id]) || []; return items.length && items.every(isApp) ? items : null; } catch (error) { if (error instanceof Problem) return null; throw error; }
}
const isThere = (what, ctx) => { try { return Boolean(refs(what, ctx, { names: 'all' })); } catch (error) { if (error instanceof Problem) return seen(ctx.board).some((i) => (i.title || i.text || '').toLowerCase().includes(what.toLowerCase())); throw error; } };
const squeeze = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const SHORT = { vscode: 'visualstudiocode', vs: 'visualstudiocode', settingsapp: 'systemsettings', macsettings: 'systemsettings', systempreferences: 'systemsettings', imessage: 'messages', imessages: 'messages', texts: 'messages', facetimes: 'facetime' };
const DIGITS = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
/** How an app may be called: "Word" for Microsoft Word, "Zoom" for zoom.us, "Photoshop" for Adobe Photoshop 2026. */
const callsOf = (app) => { const short = app.replace(/^(?:Microsoft|Google|Adobe|Apple) | (?:\d{4}|X)$|\.(?:us|app|com|io)$/gi, ''); return [...new Set([app, short, short.replace(/^(?:Microsoft|Google|Adobe|Apple) | (?:\d{4}|X)$/gi, '')].map(squeeze))]; };
/** Letters that differ, or are missing, or too many. */
function apart(a, b) { let row = [...b, ''].map((_, i) => i); for (let i = 1; i <= a.length; i += 1) { const next = [i]; for (let j = 1; j <= b.length; j += 1) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; } return row[b.length]; }
/** The app of this Mac with that name. `slips`: a letter may be wrong, as when a machine wrote down what was said, if only one app comes that close. */
function onMac(name, ctx, { slips = false } = {}) {
  const plain = squeeze(name.replace(/^(?:the|my) /i, '')); const spoken = squeeze(name.replace(/^(?:the|my) /i, '').replace(/\b[a-z]+\b/gi, (w) => DIGITS[w.toLowerCase()] ?? w)); const said = SHORT[plain] || plain; if (said.length < 2) return null;
  const all = ctx.macApps || []; const sure = all.find((a) => squeeze(a) === said) || all.find((a) => callsOf(a).includes(said)) || all.find((a) => callsOf(a).includes(spoken)); if (sure || !slips || said.length < 5) return sure || null;
  const near = all.filter((a) => callsOf(a).some((c) => c.length > 4 && c[0] === said[0] && apart(c, said) <= (said.length > 7 ? 2 : 1))); return near.length === 1 ? near[0] : null;
}

/** One name: an app of this Mac, or else a website. */
function target(name, ctx, { sure, mac, asApp = false, online = false, opens = false, out = false }) {
  let what = name.trim(); const one = what.match(/^(?:another|an?(?: (?:new|second|other))?|new|some) (.+)$/i); if (one) { const site = siteCalled(one[1]); if ((!site || site.weak) && (EVERYDAY.test(one[1]) || !onMac(one[1], ctx))) return null; [, what] = one; } if (!what) return null;
  if (mac) { const app = onMac(what, ctx); if (app || !out) return app && { app }; }
  const address = addressIn(what); if (address) return ctx.by === 'claude' && !isBareAddress(address.url) ? null : address;
  // Without the Mac app no window can lie on the board, so there a website is worth more than an app outside of it.
  const site = siteCalled(what); const plain = EVERYDAY.test(what); const first = !online && (ctx.holds || asApp) && !(MADE_HERE.test(what) && !(opens && ctx.holds && ctx.macIn !== 'own'));
  const app = first ? onMac(what, ctx) : null; if (app && (!plain || asApp || (opens && (sure || (ctx.by === 'claude' ? app === what : what.toLowerCase() === app.toLowerCase() && /s$/i.test(what)) || !isThere(what, ctx))))) return { app, weak: plain };
  if (site && (!site.weak || sure || !isThere(what, ctx))) return site; if (online || (MADE_HERE.test(what) && !first)) return null;
  const last = onMac(what, ctx, { slips: opens || asApp }); return last && (sure || !isThere(what, ctx)) ? { app: last, weak: plain } : null;
}
const parts = (text) => text.split(/\s*,\s*(?:and |then )?|\s+(?:and|plus|\+|&)\s+(?:also )?(?:open |launch )?/i).filter(Boolean);

/** The browser of theirs that was named, or the one chosen in Settings. Null when it is not known which that is. */
const browserOf = (said, ctx) => { if (!said) return ctx.browser || null; const plain = squeeze(said); const all = ctx.browsers || []; const name = all.find((b) => squeeze(b) === plain) || all.find((b) => squeeze(b).includes(plain)); return name ? { name } : null; };
/** Where it opens. On the board it is a small window of their own browser, where they are signed in already; without the Mac app there is no such window.
 * Away from the board only when they say so, or chose that in Settings. */
export function put(sites, ctx, { near = null, browser = null, board = false, own = false, out = false } = {}) {
  const chosen = ctx.sites || 'board'; const here = !out && Boolean(near || board || own || chosen !== 'browser'); const named = browser && !/browser$/i.test(browser) ? browser : null;
  // Only the page knows whether it can hold a window, so what Claude opens is worked out there.
  if (ctx.by === 'claude' && chosen === 'window' && !(ctx.holds && ctx.browser)) return view('site', { sites: sites.map(({ title, url }) => ({ title, url })) }, `Opened ${listed(sites.map((s) => s.title))}`);
  const theirs = here && ctx.holds && (own || browser || chosen !== 'board') ? browserOf(named, ctx) : null; if (theirs) return add(sites.map((s) => ({ ...s, mac: theirs.name })), ctx, near);
  if (here && !browser && (near || board || ctx.holds || chosen === 'board')) return add(sites, ctx, near);
  return view('site', { sites: sites.map(({ title, url }) => ({ title, url })), ...(named && { browser: named }) }, `Opened ${listed(sites.map((s) => s.title))} in your browser`);
}
/** A website in a small window: wide enough for most sites, with room for the board around it. */
const MINI = { w: 860, h: 620 };
/** Further on at the same side, where a window has room without shoving everything there aside. Null when that is too far. */
function further(board, { x, y }, { w, h }, side) {
  const [dx, dy] = { left: [-1, 0], above: [0, -1], below: [0, 1] }[side] || [1, 0]; const frames = board.order.map((id) => board.items[id]).filter((i) => i.type === 'frame').map((i) => boxOf(board, i)); // nor on a frame
  for (let far = 0; far <= 1600; far += 20) { const at = { x: Math.round((x + dx * far) / 20) * 20, y: Math.round((y + dy * far) / 20) * 20 }; const free = findSpace(board, w, h, { x: at.x + w / 2, y: at.y + h / 2 }, frames); if (free.x === at.x && free.y === at.y) return free; } return null;
}
function add(sites, ctx, near) {
  const made = adder(ctx); const ops = []; let { board } = ctx; const moves = [];
  for (const site of sites) {
    const { w, h } = site.mac && site.url ? MINI : DEFAULT_SIZE.app; let at = null; if (near && !ops.length) { const [spot, room] = place(ctx, { w, h }, { near }); const beyond = room.length > 1 ? further(board, spot, { w, h }, near.side) : null; at = beyond || spot; if (!beyond) moves.push(...room); }
    at ||= spaceNear(board, w, h, lookingAt(ctx)); const op = made({ type: 'app', title: site.title, app: { ...(site.mac && { mac: site.mac }), ...(site.url && { url: site.url }) }, x: at.x, y: at.y, w, h }); ops.push(op);
    board = { ...board, items: { ...board.items, [op.item.id]: op.item }, order: [...board.order, op.item.id] };
  }
  const names = listed(sites.map((s) => s.title)); return change([...ops, ...moves], `Opened ${names} on the board`, ops.map((o) => o.item.id));
}

/** "No, the app", "I meant the website": the card that was just opened turns into the other one of the two. */
const THE_OTHER = /^(?:(?:no|nope|sorry|wait|actually|not that(?: one)?|wrong one)[\s,.]+)*(?:not the (?:web ?site|site|web ?page|page|browser|web version|app)[\s,.]+(?:but )?)?(?:(?:i (?:meant?|want(?:ed)?|said|need(?:ed)?)|use|open|give me|show me|switch(?: it)? to|make it|it's|do) )*(?:the |my |an? )?(?:(?:real|actual|normal|own) )*(?<kind>(?:desktop |mac )?app(?:lication)?|web ?site|site|web version|browser version|web ?page)(?: version| one)?(?: (?:of|for) (?:it|that|this))?(?:[\s,.]+not (?:the )?(?:web ?site|site|web ?page|browser|web version|app))?(?: instead)?$/i;
const NOT_ONE = /^(?:(?:no|nope|sorry|wait|actually)[\s,.]+)*not the (?<not>web ?site|site|web ?page|page|browser|web version|app)(?: version)?$/i;
const CORRECTS = /^(?:no|nope|sorry|wait|actually|wrong one|not|i (?:meant?|said))\b/i;
export function other(free, ctx) {
  if (ctx.by === 'claude') return null; const cmd = straightened(free); const m = cmd.match(THE_OTHER); const not = !m && cmd.match(NOT_ONE); if (!m && !not) return null;
  // Moved by hand or looked at since: then the app card that came last, when it is said as a correction.
  const last = () => (CORRECTS.test(cmd) || CORRECTS.test(ctx.raw || '') ? Object.values(ctx.board.items).filter(isApp).sort((a, b) => (b.n || 0) - (a.n || 0))[0] : null);
  const near = [...(ctx.selection || []), ...(ctx.recent || [])].map((id) => ctx.board.items[id]).find(isApp) || last(); if (!near?.title) return null;
  const app = m ? /app/i.test(m.groups.kind) : !/app/i.test(not.groups.not); const mac = app && onMac(near.title, ctx); const site = !app && siteCalled(near.title); const theirs = site && ctx.holds && browserOf(null, ctx);
  if (app === !near.app.url) return { kind: 'problem', tone: 'info', say: `${near.title} is the ${app ? 'app' : 'website'} already`, fixes: true };
  if (!mac && !site) return { kind: 'problem', tone: 'info', say: app ? `There is no app called ${near.title} on this Mac, so it stays a website` : `I know no website for ${near.title}`, fixes: true };
  return { ...change([{ op: 'update', id: near.id, patch: { app: mac ? { mac } : { ...(theirs && { mac: theirs.name }), url: site.url } } }], `Opened the ${near.title} ${app ? 'app' : 'website'} instead`, [near.id]), fixes: true };
}
const straightened = (text) => text.trim().replace(/[\s.!?]+$/, '').replace(/^(?:(?:hey|ok(?:ay)?|oh|um+|uh+|so)[\s,.]+)+/i, '');

function opening(free, ctx) {
  let cmd = stripTail(stripLead(free)); if (cmd.length > 400 || /\n/.test(cmd)) return null; const web = ONLINE.test(cmd); if (web) cmd = cmd.replace(ONLINE, '');
  const out = OUT.test(cmd); const theirs = cmd.replace(OUT, '').match(IN_BROWSER); const browser = theirs && !(ctx.by !== 'claude' && WORK.some(([form, what]) => what === 'out' && form.test(cmd) && appsOn(cmd.match(form).groups.what, ctx))) ? theirs.groups.browser : null; if (browser) cmd = theirs.groups.rest;
  const own = !browser && IN_WINDOW.test(cmd); if (own) cmd = cmd.replace(IN_WINDOW, ''); const board = !browser && (own || ON_BOARD.test(cmd) || ON_BOARD.test(free.replace(/[\s.!?]+$/, ''))); const where = { browser, board, own, out }; const chosen = ctx.sites || 'board'; const named = browser && !/browser$/i.test(browser);
  if (ctx.by !== 'claude') for (const form of SEARCH) { const m = cmd.match(form); if (m) { const site = lookup(m.groups.place, m.groups.what.replace(/^["']|["']$/g, '')); if (site) { const done = put([site], ctx, where); return { ...done, say: `Looking up “${m.groups.what}” ${done.kind === 'view' ? 'in your browser' : 'on the board'}` }; } } }
  for (const [form, what] of WORK) { const m = cmd.match(form); if (!m || ctx.by === 'claude') continue; const on = appsOn(m.groups.what, ctx); if (on) return view('app', { do: what, ids: on.map((i) => i.id) }, ''); if (what === 'out') return null; }
  const mac = ON_MAC.test(cmd); const text = mac ? cmd.replace(ON_MAC, '') : cmd;
  for (const form of ctx.by === 'claude' ? FORMS : [...FORMS, WISHES, NAMED]) {
    const m = text.match(form); if (!m) continue; const { verb = '', kind, near } = m.groups; let { what } = m.groups; const loose = form === WISHES || form === NAMED; if (loose && !kind && (EVERYDAY.test(what) || /^my /i.test(what) || siteCalled(what)?.weak)) continue; what = what.replace(/^["'“]|["'”]$/g, '');
    // "Show my Gmail" asks for a drawing of what is in it. "Show Gmail on the board", and all that says open, wants the app itself.
    if (/^(?:show|give|have|get|add|put|place)/i.test(verb) && /^my /i.test(what) && !kind) continue; if (/^twitch$/i.test(what) && !kind && !mac && (loose || form === FORMS[0])) return null;
    const online = web || Boolean(browser) || (PAGE.test(kind || '') && !/^ web ?app$/i.test(kind)); const sure = Boolean(kind) || mac; const asApp = !online && /app|program/i.test(kind || '') && !/^ web/i.test(kind); const opens = STARTS.test(verb); const how = { sure, mac, asApp, online, opens, out }; const first = parts(what).length === 1 ? target(what, ctx, how) : null; if (loose && !(first && (first.app || !ctx.macApps?.length || form === WISHES || kind)) && !appsOn(what, ctx)) continue;
    const away = out || named || (browser && chosen !== 'window') || (chosen === 'browser' && !board && first?.url); let here = !mac && !near && !away && appsOn(what, ctx);
    // A card with the website is not the app they ask for now, nor the other way round. "Go to Notion" means the one that is there.
    if (here && (opens || asApp || online) && first && ctx.holds && here.length === 1 && Boolean(here[0].app.url) !== Boolean(first.url)) here = null; if (here && !/\b(?:another|new|second)\b/i.test(cmd)) return here.every((i) => i.app.mac) ? view('app', { do: 'use', ids: here.map((i) => i.id) }, '') : view('zoomTo', { ids: here.map((i) => i.id) }, `${listed(here.map((i) => i.title || i.n))} ${here.length > 1 ? 'are' : 'is'} on the board already`);
    if (near && !/^(?:it|this|that)$/i.test(what) && !(ctx.by === 'claude' && opens && ctx.macApps?.includes(what)) && isThere(what, ctx) && !sure) continue; let wanted = parts(what).map((name) => target(name, ctx, how)); if (!wanted.length || wanted.length > 8 || wanted.some((t) => !t)) { const whole = target(what, ctx, how); if (!whole) continue; wanted = [whole]; }
    // "Bring up my calendar" may as well be a drawing of what is in it, which Claude can make.
    if (/^(?:bring|pull|load|run|start)/i.test(verb) && /^my /i.test(what) && wanted.some((t) => t.weak) && !sure) return null;
    const hold = ctx.holds && !mac && !out && (board || near || ctx.macIn !== 'own'); const theirs = browserOf(null, ctx);
    if (wanted.some((t) => t.app && t.weak) && !opens && !sure) continue; // "put notes on the board" may be about notes
    // Some of them apps, the others websites: side by side only where both can be windows. Otherwise all of them as websites.
    if (wanted.some((t) => t.app) && wanted.some((t) => t.url) && !(hold && theirs && chosen !== 'browser')) { wanted = parts(what).map((name) => target(name, ctx, { ...how, online: true })); if (wanted.some((t) => !t)) continue; }
    const sites = wanted.filter((t) => t.url); const macs = wanted.filter((t) => t.app).map((t) => t.app);
    if (macs.length && !hold) { if (sites.length || near || / board$/i.test(text) || (ctx.by !== 'claude' && !opens && !sure && !ctx.holds)) continue; return view('macApp', { names: macs }, ''); }
    let beside_ = null; if (near) { let found = null; try { found = refs(near, ctx, { names: 'all' }); } catch (error) { if (error instanceof Problem) throw error; } if (!found) continue; beside_ = { ids: found.ids, side: sideOf(m.groups.side) }; }
    if (macs.length) return add(wanted.map((t) => (t.app ? { title: t.app, mac: t.app } : { ...t, mac: theirs.name })), ctx, beside_); return put(sites, ctx, { near: beside_, ...where });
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
export const opens = [whereTo, other, opening, shutting];
