// Joins the parts: the board, the session views, the command bar, and the shell around them.
import { createClient } from './shared/client.js';
import { icon } from './shared/icons.js';
import { liquify } from './shared/glass.js';
import { DEFAULT_SIZE, boxOf, findSpace, newId } from './shared/ops.js';
import { createBoard } from './board/index.js';
import { createSessionViews } from './sessions/index.js';
import { createCommand } from './command/index.js';
import { renderSkydive } from './command/skydive.js';
import { renderApps } from './apps.js';
import { renderTalk } from './talk.js';
import { renderSettings } from './settings.js';
import { createPopup } from './popup.js';
import { startSetup } from './setup.js';
import { createScenes } from './scenes.js';
import { createVoice } from './voice.js';
import { quiet } from './board/video.js';
import { quietApps } from './board/apps.js';

const $ = (id) => document.getElementById(id);
const client = createClient();
const panel = $('panel');
const stage = document.querySelector('.stage');
let open = null; // { name, args } of the panel on screen
let closePanelContent = null;
let command = null;
const status = (text, tone, change) => command && command.status(text, tone, change);
const popup = createPopup();

/* ---- Theme ---- */
const systemNight = matchMedia('(prefers-color-scheme: dark)');
const isNight = () => { const set = document.documentElement.dataset.theme; return set ? set === 'night' : systemNight.matches; };
function setTheme(name) {
  document.documentElement.dataset.theme = name;
  try { localStorage.setItem('manifest-theme', name); } catch { /* lasts for this visit */ }
  themeChanged();
}
function themeChanged() {
  $('toggle-theme').innerHTML = `${icon(isNight() ? 'sun' : 'moon')}<span>${isNight() ? 'Day' : 'Night'}</span>`;
  $('toggle-theme').setAttribute('aria-label', isNight() ? 'Switch to day colours' : 'Switch to night colours');
  // The Mac app paints its title bar in the colour at the top of the sky.
  $('theme-color').content = (getComputedStyle(document.documentElement).getPropertyValue('--board-sky').match(/(?:oklch|rgba?)\([^)]*\)|#\w+/) || ['#cde7fb'])[0];
  dispatchEvent(new CustomEvent('manifest-theme', { detail: isNight() ? 'night' : 'day' }));
}

/* ---- Side panel ---- */
const PANELS = {
  sessions: (args) => views.renderList(panel, { onReveal: revealSession, ...args }),
  session: (args) => views.renderDetail(panel, args.sessionId),
  apps: () => renderApps(panel, { client, open: openPanel, run: (text) => command.run(text) }),
  talk: () => renderTalk(panel, { client, go: (ids) => board.fit(ids), fresh: async () => (await client.remember({ do: 'fresh' })).say }),
  skydive: () => renderSkydive(panel, { client, run: (text) => command.run(text) }),
  settings: ({ at } = {}) => renderSettings(panel, { at, client, ask: popup.ask, open: openPanel, talks: Boolean(voice), holds: board.apps.holds }),
};
function openPanel(name, args = {}) {
  closePanelContent?.();
  closePanelContent = null;
  panel.replaceChildren();
  panel.hidden = false;
  panel.scrollTop = 0;
  stage.classList.add('has-panel');
  open = { name, args };
  // A panel that cannot be drawn says so. An empty one tells nobody anything.
  try {
    const cleanup = PANELS[name](args);
    if (typeof cleanup === 'function') closePanelContent = cleanup;
  } catch (error) {
    console.error(error);
    const head = document.createElement('div'); head.className = 'panel-head';
    const title = document.createElement('h2'); title.textContent = 'This did not open';
    const close = document.createElement('button'); close.type = 'button'; close.className = 'btn'; close.innerHTML = `${icon('x', 16)}<span>Close</span>`; close.addEventListener('click', closePanel);
    const why = document.createElement('p'); why.className = 'panel-problem'; why.textContent = `Something in the app went wrong: ${error.message}. The board still works by typing in the bar.`;
    head.append(title, close); panel.replaceChildren(head, why);
  }
  markPanelButtons();
}
function closePanel() {
  if (!open) return;
  const from = open.name;
  closePanelContent?.();
  closePanelContent = null;
  open = null;
  panel.hidden = true;
  panel.replaceChildren();
  stage.classList.remove('has-panel');
  markPanelButtons();
  $(`open-${from}`)?.focus({ preventScroll: true });
}
const togglePanel = (name) => (open && open.name === name ? closePanel() : openPanel(name));
function markPanelButtons() {
  for (const name of ['talk', 'sessions', 'apps', 'skydive', 'settings']) $(`open-${name}`).setAttribute('aria-expanded', String(open?.name === name));
}
panel.addEventListener('panel-close', closePanel);

/* ---- Sessions on the board ---- */
const itemOf = (sessionId) => client.board.order.map((id) => client.board.items[id]).find((i) => i.type === 'session' && i.sessionId === sessionId);
const openSession = (sessionId) => openPanel('session', { sessionId });
function revealSession(sessionId) {
  const item = itemOf(sessionId);
  if (item) { board.select([item.id]); board.reveal([item.id]); } else openSession(sessionId);
}

const SWARM_MAX = 12;
/** Lays a session's subagents out in a frame beside its card, joined by one arrow. */
async function showSwarm(item) {
  let detail; let name = item.n ? `session ${item.n}` : 'that session';
  try { detail = await client.detail(item.sessionId); } catch (error) { status(`Could not read the subagents: ${error.message}`, 'problem'); return; }
  // Reading takes a moment. The card can have another number by now, or be gone.
  item = client.board.items[item.id]; if (!item) { status(`The card of ${name} was removed meanwhile`); return; }
  name = `session ${item.n}`;
  if (!detail.agents.length) { status(`Nothing to show: ${name} has no subagents`); return; }
  const onBoard = Object.values(client.board.items).filter((i) => i.type === 'agent' && i.sessionId === item.sessionId);
  const seated = new Set(onBoard.map((i) => i.agentId));
  const wanted = [...detail.agents].sort((a, b) => Number(b.state === 'working') - Number(a.state === 'working') || b.updatedAt - a.updatedAt).slice(0, SWARM_MAX);
  const fresh = wanted.filter((a) => !seated.has(a.id));
  if (!fresh.length) { board.fit([item.id, ...onBoard.map((i) => i.id)]); status(`The swarm of ${name} is already on the board`); return; }

  const { w, h } = DEFAULT_SIZE.agent;
  const gap = 24;
  const columns = Math.min(3, Math.ceil(Math.sqrt(fresh.length)));
  const rows = Math.ceil(fresh.length / columns);
  const inner = { w: columns * w + (columns - 1) * gap, h: rows * h + (rows - 1) * gap };
  const size = { w: inner.w + 64, h: inner.h + 104 };
  const box = boxOf(client.board, item);
  const at = findSpace(client.board, size.w, size.h, { x: box.x + box.w + 160 + size.w / 2, y: box.y + size.h / 2 });
  const frameId = newId();
  const ops = [{ op: 'add', item: { id: frameId, type: 'frame', ...at, ...size, title: `Swarm of ${client.sessions.find((s) => s.id === item.sessionId)?.title || 'a session'}`.slice(0, 80), by: 'board' } }];
  fresh.forEach((agent, i) => ops.push({ op: 'add', item: { type: 'agent', sessionId: item.sessionId, agentId: agent.id, title: agent.title.slice(0, 200), x: at.x + 32 + (i % columns) * (w + gap), y: at.y + 72 + Math.floor(i / columns) * (h + gap), w, h, by: 'board' } }));
  ops.push({ op: 'add', item: { type: 'arrow', from: { id: item.id }, to: { id: frameId }, color: 'ink', by: 'board' } });
  const applied = client.dispatch(ops, `Showed the swarm of ${item.n}`);
  board.fit([item.id, ...applied.filter((o) => o.op === 'add').map((o) => o.item.id)]);
  const count = detail.agents.length;
  status(count > SWARM_MAX ? `Showing the ${SWARM_MAX} most recent of ${count} subagents of ${name}` : `Showing ${count === 1 ? 'the 1 subagent' : `all ${count} subagents`} of ${name}`);
}

/* ---- Parts ---- */
const views = createSessionViews({ client, onOpen: (item) => openSession(item.sessionId), onSwarm: showSwarm, onStatus: status, onSteps: (id) => command?.steps(id, Object.values(client.board.items).find((i) => i.type === 'session' && i.sessionId === id)) });
const board = createBoard({
  root: $('board'), client, renderers: views.renderers, onStatus: status,
  onOpen: (item) => openSession(item.sessionId),
  onChange: (item) => command.prefill(`Change ${item.n}: `, item.id), onUndo: () => step('undo'),
});
command = createCommand({ root: $('command'), client, board, openSession, openPanel, closePanel, onSwarm: showSwarm, setTheme });
const voice = createVoice({ root: $('command'), client, board, command, onListen: (on) => { quietApps(on); return quiet(on); } });

/* ---- Tool rail ---- */
const TOOLS = [
  ['select', 'mouse-pointer-2', 'Select', 'v1'], ['hand', 'hand', 'Move', 'h'], ['note', 'sticky-note', 'Note', 'n'],
  ['text', 'type', 'Text', 't8'], ['box', 'square', 'Box', 'r2'], ['ellipse', 'circle', 'Circle', 'o4'], ['diamond', 'diamond', 'Diamond', 'd3'],
  ['arrow', 'move-up-right', 'Arrow', 'a5'], ['pen', 'pencil', 'Pen', 'p7'], ['frame', 'square-dashed', 'Frame', 'f'],
];
for (const [name, glyph, label, keys] of TOOLS) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'tool';
  button.dataset.tool = name;
  button.innerHTML = `${icon(glyph, 20)}<span>${label}</span>`;
  button.title = `${label} (${keys[0].toUpperCase()})`;
  button.addEventListener('click', () => board.setTool(name));
  $('tools').append(button);
}
const markTool = () => { for (const b of $('tools').children) b.setAttribute('aria-pressed', String(b.dataset.tool === board.tool)); };
board.on('tool', markTool);
markTool();

/* ---- Zoom and undo ---- */
/** The same as saying it, and what is being typed stays. */
function step(which) { return command.run(which, { keep: true }); }
const zoomLabel = document.createElement('span');
for (const [label, glyph, run] of [
  ['Undo', 'undo-2', () => step('undo')], ['Redo', 'redo-2', () => step('redo')], null,
  ['Zoom in', 'plus', () => board.zoomIn()], ['Zoom to actual size', zoomLabel, () => board.zoomTo(1)], ['Zoom out', 'minus', () => board.zoomOut()], ['Show everything', 'maximize', () => board.fit()],
].map((entry) => entry || [])) {
  if (!label) { $('zoom').append(document.createElement('hr')); continue; }
  const button = document.createElement('button');
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.title = label; button.dataset.step = label.toLowerCase();
  if (typeof glyph === 'string') button.innerHTML = icon(glyph); else button.append(glyph);
  button.addEventListener('click', run);
  $('zoom').append(button);
}
/** Greyed when there is nothing to take back or put back. They still answer a press, with words, and keep the focus. */
const markSteps = () => { for (const which of ['undo', 'redo']) $('zoom').querySelector(`[data-step="${which}"]`).setAttribute('aria-disabled', String(!client.can[which])); };
client.on('history', markSteps); markSteps();
$('open-scenes').innerHTML = `${icon('layout-grid')}<span>Scenes</span>`;
$('open-scenes').setAttribute('aria-label', 'Scenes');
createScenes({ button: $('open-scenes'), menu: $('scenes'), client, board, onStatus: status });
const markZoom = () => { zoomLabel.textContent = `${Math.round(board.viewport().scale * 100)}%`; };
board.on('viewport', markZoom);
markZoom();

/* ---- Top bar ---- */
$('open-talk').innerHTML = `${icon('message-square')}<span>Chat</span>`;
$('open-talk').setAttribute('aria-label', 'Conversation with the board');
$('open-talk').addEventListener('click', () => togglePanel('talk'));
$('open-sessions').innerHTML = `${icon('list')}<span>Sessions</span>`;
$('open-sessions').setAttribute('aria-label', 'Sessions');
$('open-apps').innerHTML = `${icon('blocks')}<span>Apps</span>`;
$('open-apps').setAttribute('aria-label', 'Apps the board can read');
$('open-skydive').innerHTML = `${icon(voice ? 'laptop' : 'mic')}<span>Skydive</span>`;
$('open-skydive').setAttribute('aria-label', 'Talk to the board with Skydive');
$('open-settings').innerHTML = `${icon('settings')}<span>Settings</span>`;
$('open-settings').setAttribute('aria-label', 'Settings');
$('open-settings').addEventListener('click', () => togglePanel('settings'));
$('open-sessions').addEventListener('click', () => togglePanel('sessions'));
$('open-apps').addEventListener('click', () => togglePanel('apps'));
$('open-skydive').addEventListener('click', () => togglePanel('skydive'));
$('toggle-theme').addEventListener('click', () => setTheme(isNight() ? 'day' : 'night'));
systemNight.addEventListener('change', themeChanged);
themeChanged();
views.tally($('tally'), (state) => {
  const items = client.sessions.filter((s) => s.state === state).map((s) => itemOf(s.id)).filter(Boolean).map((i) => i.id);
  if (items.length) { board.select(items); board.reveal(items); } else openPanel('sessions', { filter: state });
});

/* ---- Keys. Control+Space and Command+D belong to Skydive, so they are never used here. ---- */
const typing = (el) => el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
addEventListener('keydown', (event) => {
  if (event.defaultPrevented || typing(event.target)) return;
  const mod = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  if (mod && key === 'z') { event.preventDefault(); step(event.shiftKey ? 'redo' : 'undo'); return; }
  if (mod && (key === '=' || key === '+')) { event.preventDefault(); board.zoomIn(); return; }
  if (mod && key === '-') { event.preventDefault(); board.zoomOut(); return; }
  if (mod && key === '0') { event.preventDefault(); board.zoomTo(1); return; }
  if (mod || event.altKey) return;
  if (key === '/') { event.preventDefault(); command.focus(); return; }
  if (event.shiftKey && event.code === 'Digit1') { event.preventDefault(); board.fit(); return; }
  if (event.shiftKey) return;
  const tool = TOOLS.find(([, , , keys]) => keys.includes(key));
  if (tool) { event.preventDefault(); board.setTool(tool[0]); }
});

/* ---- What this Mac still needs, and a newer version: pop-ups instead of commands. The Mac app's own menu opens the panel ---- */
startSetup({ client, popup, openPanel });
addEventListener('manifest-open', ({ detail }) => { openPanel('settings'); if (detail === 'updates') client.updating('check').catch((error) => status(`Could not look for a newer version: ${error.message}`, 'problem')); });

/* ---- Glass ---- */
for (const pane of document.querySelectorAll('.glass')) liquify(pane);

/* ---- Connection ---- */
let offlineTimer = null;
client.on('online', (online) => {
  clearTimeout(offlineTimer);
  if (online) { $('offline').hidden = true; return; }
  // A blink while the board restarts is not worth a warning.
  offlineTimer = setTimeout(() => { $('offline').hidden = false; $('offline').textContent = client.update.state === 'working' ? 'Manifest is opening again. This takes a moment.' : 'The board stopped. Open Manifest again and this page picks up where it was.'; }, 2500);
});
client.on('problem', (message) => status(message, 'problem'));
client.connect();
