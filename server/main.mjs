// Manifest: a local whiteboard for Claude Code sessions. Serves the page, the board and live events on this Mac only.
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { cpSync, createReadStream, existsSync, mkdirSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { delimiter, extname, join, normalize, resolve, sep } from 'node:path';
import { homedir } from 'node:os';
import { randomBytes, randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createStore } from './store.mjs';
import { createSessions } from './sessions.mjs';
import { cleanEnv, createAI, findClaude } from './ai.mjs';
import { createFeeds } from './feeds.mjs';
import { createHands, createPlaces } from './hands.mjs';
import { createMind } from './mind.mjs';
import { READY } from './ready.mjs';
import { createSettings } from './settings.mjs';
import { createMacApps } from './apps.mjs';
import { createBrowsers } from './browsers.mjs';
import { createMemory, isSecret } from './memory.mjs';
import { createSetup } from './setup.mjs';
import { createEar } from './ear.mjs';
import { createShare } from './share.mjs';
import { createUpdate } from './update.mjs';
import { createVideos } from './video.mjs';
import { VISUAL_HEAD } from './visuals.mjs';
import { boxOf, findSpace, DEFAULT_SIZE } from '../web/js/shared/ops.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const WEB = join(ROOT, 'web');
const PORT = Number(process.env.PORT || 4848);
/** One place for the board however it is started: from the app, the launcher or a terminal. */
const HOME_DATA = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'Manifest') : join(ROOT, 'data');
const DATA = resolve(process.env.DATA_DIR || HOME_DATA);
// Boards used to be kept beside the code. The first start copies one over and leaves the old one where it is.
if (!process.env.DATA_DIR && !existsSync(join(DATA, 'board.json')) && existsSync(join(ROOT, 'data', 'board.json')) && DATA !== join(ROOT, 'data')) cpSync(join(ROOT, 'data'), DATA, { recursive: true });
const CLAUDE = resolve(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'));
const ASSETS = join(DATA, 'assets');
// Tools the board fetched itself, beside its data and not in it: a copy of the board should not carry them along.
const TOOLS = `${DATA} tools`;
process.env.PATH = [process.env.PATH, join(TOOLS, 'bin'), join(TOOLS, 'node', 'bin')].filter(Boolean).join(delimiter);
mkdirSync(ASSETS, { recursive: true });

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.txt': 'text/plain; charset=utf-8' };
const HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`]);
const ORIGINS = new Set([...HOSTS].map((h) => `http://${h}`));
const PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' manifest-live:; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

const store = createStore({ dataDir: DATA });
const sessions = createSessions({ claudeDir: CLAUDE, cacheDir: join(DATA, 'cache') });
const streams = new Set();
const MOST_WAITING = 32 * 1048576; // for a page that stopped listening, such as one that sleeps. It loads the board anew when it wakes up
const broadcast = (event, data) => { const text = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`; for (const res of streams) if (res.writableLength > MOST_WAITING) res.destroy(); else res.write(text); };
const settings = createSettings({ dataDir: DATA });
const memory = createMemory({ dataDir: DATA, onChange: () => broadcast('memory', memory.state()) });
const macApps = createMacApps();
const browsers = createBrowsers({ chosen: () => settings.all().browser });
const setup = createSetup({ tools: TOOLS, cleanEnv, onChange: () => broadcast('setup', setup.state()), onReady: (id) => { if (id === 'claude') { broadcast('ai', ai.info()); feeds.look(); ai.wake(); } } });
const ear = createEar({ tools: TOOLS, onChange: () => broadcast('ear', ear.state()) });
const share = createShare({ root: ROOT, tools: TOOLS });
const update = createUpdate({ root: ROOT, tools: TOOLS, onChange: () => broadcast('update', update.state()) });
/** Something the person asked for needs a thing this Mac does not have yet: a pop-up offers to get it. */
const needs = (id) => setup.needs(id);
const feeds = createFeeds({ store, sessions, dataDir: DATA, broadcast, cleanEnv, watched: () => streams.size > 0, asksPerHour: () => settings.all().asksPerHour, onAsking: () => broadcast('settings', chosen()), needs, screenWith: { prefer: () => browsers.best()?.name || null } });
/** What the Settings panel shows: the choices, and what the board did with them. */
const answered = ({ id, do: what }) => { const job = hands.answer(id, ['yes', 'always'].includes(what)); if (what === 'always' && job.always) { settings.set({ front: 'on' }); broadcast('settings', chosen()); } return job; };
const chosen = () => ({ ...settings.all(), ...feeds.asking(), canShare: share.there, browsers: browsers.state() });
const videos = createVideos({ store, feeds });
/** The card of an app or a website that lies on the board: which app holds it, and which site is in it. */
const cardOf = (id, name) => {
  const bare = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ''); const all = Object.values(store.board.items).filter((i) => i.type === 'app'); const it = store.board.items[id]?.type === 'app' ? store.board.items[id] : all.find((i) => bare(i.title) === bare(name)) || all.find((i) => i.app.mac && !i.app.url && bare(i.app.mac) === bare(name));
  return it ? { id: it.id, title: it.title || it.app.mac, mac: it.app.mac || null, site: it.app.url ? new URL(it.app.url).hostname : null } : null;
};
/** A website that the board shows by itself, now in a window of their own browser. Null when no browser here can do that. */
const through = (id) => { const { use } = browsers.state(); const it = store.board.items[id]; if (!use || !it?.app?.url || it.app.mac) return null; store.commit([{ op: 'update', id, patch: { app: { mac: use, url: it.app.url } } }], { label: `${it.title || it.n} now opens through ${use}`, undoable: false }); return cardOf(id); };
/** What only the page knows, from the Mac app: it is asked, and answers with the same key. Null when no page does. */
const asked = new Map(); const askPage = (name, id, more = {}) => new Promise((ok) => { if (!id || !streams.size) { ok(null); return; } const key = randomUUID(); const end = (p) => { clearTimeout(late); asked.delete(key); ok(p); }; const late = setTimeout(end, 1500, null); asked.set(key, end); broadcast(name, { ...more, key, id }); });
/** The picture a card shows right now, and the window that lies on it. */
const pictureOf = (id) => askPage('shot', id); const places = createPlaces((id, more) => askPage('place', id, more));
/** What helps to understand a task in an app: what was said lately, and what else lies on the board. */
const aroundIt = (job) => { const said = ai.thread().slice(-8).map((e) => `They said: ${e.asked}${e.state === 'working' ? ' | Not done yet' : e.say ? ` | The board${e.state === 'failed' ? ', it did not work' : ''}: ${e.say}` : ''}`); const things = store.board.order.map((id) => store.board.items[id]).filter((i) => i && i.id !== job.item && i.n).slice(-25).map((i) => `${i.n} ${i.type}: ${String(i.title || i.text || i.app?.mac || '').slice(0, 160)}`); return [...said, ...(things.length ? ['On their board:', ...things] : [])].join('\n'); };
const mind = createMind({ find: findClaude, env: cleanEnv, room: join(DATA, 'reads') });
const hands = createHands({ screen: feeds.screen, mind, mode: () => settings.all().hands, front: () => settings.all().front, cardOf, about: aroundIt, picture: pictureOf, placeOf: places.of, through, onHand: (hand) => broadcast('hand', hand), onChange: (list) => broadcast('hands', list), onWork: (work, said) => ai.works(work, said) });
const ai = createAI({ glances: hands.glances, memory, store, sessions, dataDir: DATA, broadcast, port: PORT, feeds, watched: () => streams.size > 0, needs, sites: () => settings.all().sites, opens: () => { const { list, use } = browsers.state(); return { hands: feeds.screen.state().there, macApps: macApps.list(), macIn: settings.all().apps, browser: use ? { name: use } : null, browsers: list.map((b) => b.name) }; } });

store.on('board', (change) => broadcast('board', change));
/** The apps on the board are asked to describe their windows before anybody wants something done in them, which takes some of them seconds. */
const warmed = new Map(); function warmApps() {
  if (!streams.size || !feeds.screen.state().ready) return; const here = Object.values(store.board.items).filter((i) => i.type === 'app' && i.app.mac && !i.app.url); if (!here.length) return; hands.ready();
  for (const it of here) if (Date.now() - (warmed.get(it.id) || 0) > 10 * 60_000) { warmed.set(it.id, Date.now()); feeds.screen.warm(it.app.mac).catch((error) => console.error('Could not get an app ready:', error.message)); }
}
store.on('board', (change) => { if (change.ops?.some((op) => op.op === 'add' && op.item?.type === 'app')) setTimeout(warmApps, 2500).unref(); }); setInterval(warmApps, 60_000).unref();
store.on('unsaved', (say) => broadcast('unsaved', { say }));

/* ---- Session cards arrive on the board by themselves ---- */
function seatSessions(list, { rows = false } = {}) {
  const seated = new Set(Object.values(store.board.items).filter((i) => i.type === 'session').map((i) => i.sessionId));
  const dismissed = new Set(store.board.dismissed);
  for (const [i, session] of list.entries()) {
    if (seated.has(session.id) || dismissed.has(session.id)) continue;
    const { w, h } = DEFAULT_SIZE.session;
    // A new board starts as neat rows of three. Later cards take the nearest free space.
    const at = rows ? { x: (i % 3) * (w + 60), y: Math.floor(i / 3) * (h + 60) } : findSpace(store.board, w, h, { x: 0, y: 0 });
    store.commit([{ op: 'add', item: { type: 'session', sessionId: session.id, ...at, w, h, by: 'board' } }], { label: 'Session arrived', undoable: false });
  }
}
let pushTimer = null;
sessions.on('change', () => {
  if (pushTimer) return;
  pushTimer = setTimeout(() => {
    pushTimer = null;
    seatSessions(sessions.list().filter((s) => s.live));
    broadcast('sessions', { sessions: sessions.list(), stats: sessions.stats() });
  }, 250);
});

/* ---- HTTP helpers ---- */
const json = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }); res.end(JSON.stringify(body)); };
class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }

function readBody(req, limit) {
  return new Promise((ok, no) => {
    const parts = []; let size = 0;
    req.on('data', (chunk) => { size += chunk.length; if (size > limit) { no(new HttpError(413, `That is over the ${Math.round(limit / 1048576)} MB limit`)); req.destroy(); return; } parts.push(chunk); });
    req.on('end', () => ok(Buffer.concat(parts)));
    req.on('error', no);
  });
}
async function readJson(req) {
  if (!String(req.headers['content-type'] || '').startsWith('application/json')) throw new HttpError(415, 'Send JSON');
  try { return JSON.parse((await readBody(req, 4 * 1048576)).toString('utf8') || '{}'); } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, 'That is not valid JSON'); }
}

/** Only this Mac's own pages and tools may talk to the board: blocks other websites and DNS rebinding. */
function guard(req, path) {
  if (!HOSTS.has(req.headers.host)) throw new HttpError(403, 'Open the board at 127.0.0.1 or localhost');
  const { origin } = req.headers;
  if (origin !== undefined && !ORIGINS.has(origin)) throw new HttpError(403, 'Requests from other pages are not allowed');
  if (req.headers['sec-fetch-site'] === 'cross-site' && (req.headers['sec-fetch-mode'] !== 'navigate' || path !== '/')) throw new HttpError(403, 'Requests from other pages are not allowed');
}

const sniff = (b) => {
  if (b.length > 12) {
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
    if (b.subarray(0, 4).toString('latin1') === 'GIF8') return 'gif';
    if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  }
  return null;
};

function sendFile(res, base, name, headers = {}) {
  const file = normalize(join(base, name));
  if (!file.startsWith(base + sep) || !existsSync(file) || !statSync(file).isFile()) throw new HttpError(404, 'Not found');
  res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream', 'x-content-type-options': 'nosniff', 'cache-control': 'no-cache', ...headers });
  createReadStream(file).pipe(res);
}

/* ---- Routes ---- */
const TALLEST = 2200;
const roomy = new Map();
/** How much an app sends is only known once it is there. A new drawing then fits itself to it, as far down as there is free space, and gives back what a shorter answer leaves empty. Once a person sizes it, it stays as they made it. Not an undo step. */
function makeRoom(id, visualId, need) {
  const item = store.board.items[id];
  if (item?.type !== 'visual' || !(item.feeds?.length || item.saved) || item.visualId !== visualId || !Number.isFinite(need)) return null;
  const key = `${id} ${visualId}`; const before = roomy.get(key); if (before && before.h !== item.h) return item.h;
  if (Date.now() - Math.max(item.createdAt || 0, feeds.firstAt(item.feeds || [])) > 5 * 60000) return item.h;
  const least = before ? before.least : item.h;
  const want = Math.max(least, Math.min(TALLEST, Math.ceil(need) + VISUAL_HEAD)); const gap = 24;
  const below = store.board.order.map((other) => store.board.items[other]).filter((o) => o.id !== id && !['arrow', 'scene', 'frame'].includes(o.type)).map((o) => boxOf(store.board, o)).filter((b) => b.x < item.x + item.w && b.x + b.w > item.x && b.y >= item.y + item.h - 1).map((b) => b.y - gap - item.y);
  const h = Math.floor(Math.min(want, ...below));
  if (before ? Math.abs(h - item.h) > 8 && h >= least : h > item.h + 8) store.commit([{ op: 'update', id, patch: { h } }], { label: 'Made room', undoable: false });
  roomy.set(key, { least, h: store.board.items[id].h });
  return store.board.items[id].h;
}

/** Drawings that are the same for everybody come straight from the board: no wait, and nothing off the Claude plan. */
function addReady({ name, at, of, saved, title }) {
  const made = Object.hasOwn(READY, name) && READY[name];
  if (!made) throw new HttpError(404, 'There is no ready-made drawing with that name');
  const called = String(title || made.title).slice(0, 200); const keep = saved ?? made.saved; if (made.valid && !made.valid(keep)) throw new HttpError(400, 'That is not what this drawing keeps');
  const asked = (made.feeds || []).map((f) => feeds.clean({ ...f, of, ...(made.values && { values: made.values(keep) }) })); if (asked.includes(null)) throw new HttpError(404, 'That session is no longer on this Mac');
  if (made.size && !(Array.isArray(keep?.columns) && Array.isArray(keep?.rows))) throw new HttpError(400, 'A table needs columns and rows');
  const { w, h } = made.size ? made.size(keep) : made;
  const near = at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: at.x, y: at.y } : { x: 0, y: 0 };
  const item = { type: 'visual', visualId: ai.saveVisual(made.html), title: called, prompt: called, live: Boolean(asked.length), ...(asked.length && { feeds: asked }), ...(keep && { saved: keep }), w, h, by: 'board', ...findSpace(store.board, w, h, near) };
  try { return store.commit([{ op: 'add', item }], { label: `Added ${called}` }); } catch (error) { throw new HttpError(400, error.message); }
}

async function route(req, res) {
  const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
  let path;
  try { path = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'That address is not valid'); }
  // Fonts are public files. Visuals run in a sandbox with no origin of its own, so a font needs this header to load there.
  if (req.method === 'GET' && path.startsWith('/fonts/') && HOSTS.has(req.headers.host)) return sendFile(res, WEB, path.slice(1), { 'access-control-allow-origin': '*', 'cache-control': 'max-age=604800' });
  guard(req, path);
  const key = `${req.method} ${path}`;

  if (key === 'GET /') return sendFile(res, WEB, 'index.html', { 'content-security-policy': PAGE_CSP, 'referrer-policy': 'no-referrer' });
  if (key === 'GET /api/state') return json(res, 200, { board: store.board, back: store.back, can: store.can, sessions: sessions.list(), stats: sessions.stats(), jobs: ai.jobs(), ai: ai.info(), feeds: feeds.values(), sources: feeds.sources(), settings: chosen(), setup: setup.state(), update: update.state(), ear: ear.state(), memory: memory.state(), macApps: macApps.list(), hands: hands.list() });
  if (key === 'GET /api/events') {
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write('retry: 1000\n\n');
    streams.add(res); feeds.lookIfOld(); feeds.tend(); ai.wake();
    const beat = setInterval(() => res.write(': here\n\n'), 20000);
    req.on('close', () => { clearInterval(beat); streams.delete(res); });
    return undefined;
  }
  if (key === 'POST /api/ops') {
    const body = await readJson(req);
    const removed = (body.ops || []).filter((o) => o && o.op === 'remove').flatMap((o) => o.ids || []).map((id) => store.board.items[id]).filter((i) => i && i.type === 'session').map((i) => i.sessionId);
    const added = (body.ops || []).filter((o) => o && o.op === 'add' && o.item && o.item.type === 'session').map((o) => o.item.sessionId);
    let result;
    try { result = store.commit(body.ops, { label: String(body.label || 'Change').slice(0, 120), origin: String(body.origin || 'cli').slice(0, 40) }); } catch (error) { throw new HttpError(400, error.message); }
    if (removed.length) store.dismiss(removed);
    if (added.length) store.undismiss(added);
    if (body.said) ai.heard({ said: body.said, did: body.label, ops: result.applied });
    return json(res, 200, result);
  }
  if (key === 'POST /api/undo') { const { rev } = await readJson(req); return json(res, 200, store.undo(Number.isInteger(rev) ? rev : await ai.halt(store.newest))); }
  if (key === 'POST /api/redo') return json(res, 200, store.redo());
  if (key === 'POST /api/ai') {
    const body = await readJson(req);
    if (!String(body.prompt || '').trim()) throw new HttpError(400, 'Say what to draw');
    return json(res, 202, ai.start(body));
  }
  if (key === 'POST /api/feeds/refresh') { const { ids } = await readJson(req); return json(res, 200, feeds.refresh(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : [])); }
  if (key === 'POST /api/feeds/ask') { const { id, name, values } = await readJson(req); try { return json(res, 200, feeds.ask(id, name, values && typeof values === 'object' ? values : {})); } catch (error) { throw new HttpError(400, error.message); } }
  if (key === 'POST /api/saved') {
    // What a mini-app keeps goes with its item, so it is copied and removed with it. Typing in it is not an undo step.
    const { id, saved, origin } = await readJson(req); if (store.board.items[id]?.type !== 'visual') throw new HttpError(404, 'That item is no longer on the board');
    try { return json(res, 200, { rev: store.commit([{ op: 'update', id, patch: { saved } }], { label: 'Saved', origin: String(origin || 'cli').slice(0, 40), undoable: false }).rev }); } catch (error) { throw new HttpError(400, error.message); }
  }
  if (key === 'GET /api/talk') return json(res, 200, { turns: ai.thread() });
  if (key === 'POST /api/sites/open') {
    // A website in their own browser, where they are signed in.
    const body = await readJson(req); const title = String(body.title || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    try { const done = await browsers.open(body.url, body.browser || null); if (body.said) ai.heard({ said: body.said, did: `Opened ${title || String(body.url).slice(0, 120)} in ${done.browser || 'their browser'}` }); return json(res, 200, done); } catch (error) { if (!error.plain) throw error; throw new HttpError(400, error.message); }
  }
  if (key === 'POST /api/apps/open') { const body = await readJson(req); try { const done = await macApps.open(body.name); if (body.said) ai.heard({ said: body.said, did: `Opened the app ${done.name}` }); return json(res, 200, done); } catch (error) { if (!error.plain) throw error; throw new HttpError(404, error.message); } }
  if (key === 'POST /api/memory') {
    // What to remember. Everything here is said back, so the person sees what is kept and what is gone.
    const body = await readJson(req); const text = String(body.text || '').slice(0, 400).trim(); const answer = (say, more = {}) => json(res, 200, { say, ...more, ...memory.state() });
    if (body.do === 'on' || body.do === 'off') { memory.turn(body.do === 'on'); return answer(''); }
    if (body.do === 'clear') { memory.clear(); ai.forgetTalk(); return answer('Forgot everything. The board starts to remember anew'); }
    if (body.do === 'fresh') { memory.fresh(); ai.forgetTalk(); return answer('This is a new conversation. What the board knows about you stays'); }
    if (body.do === 'remove') { const gone = memory.remove([String(body.id || '')]); return answer(gone.length ? `Forgot “${gone[0].text}”` : 'That was forgotten already'); }
    if (body.do === 'forget') { const found = memory.about(text); if (found.length > 1) return answer(`${found.length} things fit that, so nothing was forgotten yet. Choose in Settings which ones`, { several: true }); memory.remove(found.map((f) => f.id)); return answer(found.length ? `Forgot “${found[0].text}”` : 'The board remembers nothing like that'); }
    if (body.do !== 'add' || !text) throw new HttpError(400, 'There is nothing to remember in that');
    if (!memory.on) return answer('The memory is off, so nothing was kept. Say “turn on memory” first'); if (isSecret(text)) return answer('The board does not keep passwords, card numbers or keys, so that was not kept');
    const fact = memory.add(text); return answer(`The board will remember: “${fact.text}”`, { id: fact.id });
  }
  if (key === 'GET /api/settings') return json(res, 200, chosen());
  if (key === 'POST /api/settings') {
    const patch = await readJson(req); try { settings.set(patch); } catch (error) { if (!error.plain) throw error; throw new HttpError(400, error.message); }
    feeds.limitChanged(); broadcast('settings', chosen()); return json(res, 200, chosen());
  }
  // Getting what is missing, and a newer version. The page only names what to do: every command, address and place comes from the board's own code.
  if (key === 'POST /api/share') { await readJson(req); try { return json(res, 200, { say: (await share.make()).say }); } catch (error) { if (!error.plain) throw error; throw new HttpError(409, error.message); } }
  if (key === 'POST /api/ear') { const body = await readJson(req); try { return json(res, 202, await ear.act(String(body.do || ''))); } catch (error) { if (!error.plain) throw error; throw new HttpError(400, error.message); } }
  if (key === 'POST /api/setup' || key === 'POST /api/update' || key === 'POST /api/sessions/open') {
    const body = await readJson(req);
    try {
      if (key === 'POST /api/setup') return json(res, 202, await setup.act(String(body.id || ''), String(body.do || ''), { text: typeof body.text === 'string' ? body.text.slice(0, 2000) : '' }));
      if (key === 'POST /api/update') return json(res, 202, await update.act(String(body.do || '')));
      const session = body.id ? sessions.list().find((s) => s.id === body.id) : null; if (body.id && !session) throw new HttpError(404, 'That session is no longer on disk');
      await setup.openSession(session && { id: session.id, cwd: (await sessions.detail(session.id))?.cwd || session.cwd || null }); return json(res, 202, {});
    } catch (error) { if (!error.plain) throw error; throw new HttpError(400, error.message); }
  }
  if (key === 'POST /api/sources/look') { await readJson(req); feeds.look(); return json(res, 202, feeds.sources()); }
  // Looking at other apps' windows. Turning it on makes macOS ask the person; nothing here can say yes for them.
  if (key === 'POST /api/screen/on') { await readJson(req); try { return json(res, 202, await feeds.screen.turnOn()); } catch (error) { throw new HttpError(400, error.message); } }
  if (key === 'POST /api/screen/off') { await readJson(req); return json(res, 200, feeds.screen.turnOff()); }
  if (key === 'POST /api/screen/check') { await readJson(req); return json(res, 200, await feeds.screen.check()); }
  if (key === 'POST /api/screen/settings') { await readJson(req); if (process.platform === 'darwin') execFile('/usr/bin/open', ['x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'], () => {}); return json(res, 202, {}); }
  // Doing things in an app of theirs, because they said so. 'yes' and 'no' answer what the board asked before it sends, deletes or pays, or brings an app to the
  // front. 'always' is a yes to that last one which counts from now on.
  if (key === 'POST /api/hands') {
    const body = await readJson(req);
    try { return json(res, 200, body.do === 'start' ? hands.start(body) : body.do === 'stop' ? { stopped: hands.stop(body.id || null) } : answered(body)); } catch (error) { if (!error.plain) throw error; throw new HttpError(409, error.message); }
  }
  if (key === 'POST /api/hands/place') { const { key: which, id, state, number, why } = await readJson(req); const place = typeof state === 'string' ? { state: state.slice(0, 20), number: Number.isInteger(number) && number > 0 ? number : null, why: String(why || '').slice(0, 200) } : null; if (which) asked.get(which)?.(place); else if (place && store.board.items[id]?.type === 'app') places.tell(id, place); return json(res, 200, {}); }
  if (key === 'POST /api/hands/shot') { const { key: which, data, w, h, grey, why } = await readJson(req); const good = typeof data === 'string' && /^[\w+/=]{100,}$/.test(data) && w > 0 && h > 0; asked.get(which)?.(good ? { data, w: Math.round(w), h: Math.round(h), ...(typeof grey === 'string' && /^[\w+/=]{100,200000}$/.test(grey) && { grey }) } : why === 'not allowed' ? { why } : null); return json(res, 200, {}); }
  if (key === 'POST /api/twitch/pins') {
    // The streamers their own browser shows as pinned go into the list, in front of the ones they typed.
    const { said, at } = await readJson(req); let found;
    try { found = await feeds.pins(String(said || '').slice(0, 600)); } catch (error) { if (!error.plain) throw error; throw new HttpError(409, error.message); }
    const old = Object.values(store.board.items).find((i) => i.type === 'visual' && i.by === 'board' && i.feeds?.some((f) => f.from === 'twitch'));
    const had = old?.saved?.names || []; const names = [...new Set([...found.names, ...had])].slice(0, 20);
    const result = old ? store.commit([{ op: 'update', id: old.id, patch: { saved: { names } } }], { label: 'Filled your Twitch list' }) : addReady({ name: 'twitch-live', at, saved: { names } });
    const id = old?.id || result.applied[0].item.id;
    return json(res, 200, { id, rev: result.rev, n: store.board.items[id].n, names: found.names, pinned: found.pinned, app: found.app, added: !old });
  }
  if (key === 'POST /api/ready') { const body = await readJson(req); const result = addReady(body); if (body.said) ai.heard({ said: body.said, ops: result.applied }); return json(res, 200, result); }
  if (path.startsWith('/video/') || path.startsWith('/api/video')) {
    const { w, h } = DEFAULT_SIZE.video; const place = (at) => findSpace(store.board, w, h, Number.isFinite(at?.x) && Number.isFinite(at?.y) ? { x: at.x, y: at.y } : undefined);
    if (await videos.handle(req, res, url, { body: () => readJson(req), place, json })) return undefined;
  }
  if (key === 'POST /api/visual-problem') { const { id, visualId, message, blank } = await readJson(req); return json(res, 200, { repairing: ai.report({ id, visualId, message, blank: blank === true }) }); }
  if (key === 'POST /api/visual-height') { const { id, visualId, h } = await readJson(req); return json(res, 200, { h: makeRoom(id, visualId, h) }); }
  let match = path.match(/^\/api\/ai\/([\w-]+)\/cancel$/);
  if (match && req.method === 'POST') return json(res, 200, ai.cancel(match[1]));
  match = path.match(/^\/api\/sessions\/([\w-]+)$/);
  if (match && req.method === 'GET') {
    const detail = await sessions.detail(match[1]);
    if (!detail) throw new HttpError(404, 'That session is no longer on disk');
    return json(res, 200, detail);
  }
  match = path.match(/^\/visual\/([\w-]+)$/);
  if (match && req.method === 'GET') return ai.serveVisual(match[1], url.searchParams, res);
  if (key === 'POST /api/assets') {
    const data = await readBody(req, 15 * 1048576);
    const type = sniff(data);
    if (!type) throw new HttpError(415, 'Use a PNG, JPEG, GIF or WebP picture');
    const assetId = `${randomBytes(9).toString('hex')}.${type}`;
    writeFileSync(join(ASSETS, assetId), data);
    return json(res, 200, { assetId });
  }
  match = path.match(/^\/assets\/([\w-]+\.(?:png|jpg|gif|webp))$/);
  if (match && req.method === 'GET') return sendFile(res, ASSETS, match[1], { 'cache-control': 'max-age=31536000, immutable' });
  if (key === 'GET /api/skydive') return json(res, 200, { instructions: readFileSync(join(ROOT, 'docs', 'skydive-instructions.txt'), 'utf8') });
  if (req.method === 'GET' && /^\/(js\/[\w/.-]+\.js|[\w-]+\.css|[\w-]+\.svg)$/.test(path)) return sendFile(res, WEB, path.slice(1));
  throw new HttpError(404, 'Not found');
}

const server = createServer((req, res) => {
  route(req, res).catch((error) => {
    const status = error.status || 500;
    if (status === 500) console.error(error);
    if (res.headersSent) res.end(); else json(res, status, { error: status === 500 ? 'The board hit a problem. The details are in the window it runs in.' : error.message });
  });
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') { console.error(`Port ${PORT} is taken. The board may already be open at http://localhost:${PORT}. To use another port: PORT=4849 npm start`); process.exit(1); }
  throw error;
});

await sessions.start();
if (store.isNew) seatSessions([...sessions.list()].sort((a, b) => Number(b.live) - Number(a.live) || b.updatedAt - a.updatedAt).slice(0, 6), { rows: true });
else seatSessions(sessions.list().filter((s) => s.live));
feeds.screen.check();
server.listen(PORT, '127.0.0.1', () => console.log(`Manifest is open at http://localhost:${PORT}`));

// Started by the Mac app: stop when it does, even if it was forced to quit.
if (process.env.MANIFEST_APP) { process.stdin.on('end', () => close()).on('error', () => {}); process.stdin.resume(); }
let closing = false;
function close() {
  if (closing) return; closing = true;
  ai.stop(); hands.stop(); mind.stop(); feeds.stop(); sessions.stop(); setup.stop(); ear.stop(); update.stop(); memory.stop(); store.saveNow();
  for (const res of streams) res.end();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', close);
process.on('SIGTERM', close);
