// The board: puts the camera, the items, the pointer and the keys together and gives app.js one small surface.
import { icon } from '../shared/icons.js';
import { canBeLive, findSpace, isDrawn, isNumbered, lowestFreeNumber, newId, sayClosedUp } from '../shared/ops.js';
import { createCamera } from './camera.js';
import { createConnect } from './connect.js';
import { createEditor } from './editor.js';
import { MAX_SCALE, clamp, contains, fitCamera, isWholeView, readingOrder, touches, union } from './geometry.js';
import { createGestures } from './gestures.js';
import { createItems, draw, kindOf, make } from './items.js';
import { createJobs } from './jobs.js';
import { createKeys } from './keys.js';
import { createOverlay } from './overlay.js';
import { createVideos } from './video.js';
import { createApps } from './apps.js';
import { createVisuals } from './visuals.js';

const TOOLS = ['select', 'hand', 'note', 'text', 'box', 'ellipse', 'diamond', 'arrow', 'pen', 'frame'];
const COLOR_WORD = { ink: 'black', cobalt: 'blue', red: 'red', green: 'green', amber: 'yellow', paper: 'plain' };

/**
 * root: an empty positioned element. renderers: { session, agent }, each { mount(el, item), update(el, item), unmount?(el) }.
 * onOpen(item): a session or agent card was opened (from a visual: { type, sessionId } only). onStatus(text, tone, change): one visible line, with Undo for that change.
 * onChange(item): "Change" was pressed on a visual, so the command bar can start "Change 7: ". onUndo(): the way back on an empty board.
 */
export function createBoard({ root, client, renderers = {}, onOpen, onStatus, onChange, onUndo }) {
  root.classList.add('is-board');
  root.dataset.tool = 'select';
  const grid = draw('svg', 'board-grid'); grid.setAttribute('aria-hidden', 'true');
  const defs = draw('defs'); const pattern = draw('pattern'); pattern.id = 'board-dots'; pattern.setAttribute('patternUnits', 'userSpaceOnUse'); pattern.append(draw('circle', 'board-dot')); defs.append(pattern);
  const sheet = draw('rect'); sheet.setAttribute('width', '100%'); sheet.setAttribute('height', '100%'); sheet.setAttribute('fill', 'url(#board-dots)'); grid.append(defs, sheet);
  const stage = make('div', 'board-stage'); stage.tabIndex = -1;
  const before = make('span', 'board-edge'); before.tabIndex = -1; const after = make('span', 'board-edge'); after.tabIndex = -1;
  const layer = make('div', 'board-layer'); const overlay = make('div', 'board-overlay');
  const message = make('div', 'board-message'); const words = make('p'); words.setAttribute('role', 'status');
  const wayBack = make('button', 'btn board-back'); wayBack.type = 'button'; wayBack.innerHTML = icon('undo-2'); wayBack.append(make('span')); wayBack.addEventListener('click', () => { stage.focus({ preventScroll: true }); onUndo?.(); }); message.append(words, wayBack);
  const live = make('p', 'visually-hidden'); live.setAttribute('aria-live', 'polite');
  stage.append(before, layer, after, overlay);
  root.append(grid, message, stage, live);

  const listeners = { selection: new Set(), viewport: new Set(), tool: new Set() };
  const emit = (name, data) => { for (const fn of listeners[name]) fn(data); };

  const ctx = {
    root, stage, layer, over: overlay, before, after, client, renderers, onOpen, onChange,
    drafts: new Map(), previews: new Map(), selection: new Set(), tool: 'select', ink: { mark: 'ink', note: 'amber' },
    say: (text, change) => onStatus?.(text, 'info', change),
    changed: () => ctx.overlay.update(),
    select, announce, setTool, named, next: (text) => `${text} ${lowestFreeNumber(client.board)}`,
    commit, addDrafts, dropDrafts, saveDrafts, repaint, gather, cloneItems,
    duplicate, remove, removeSelected, keepChecking, bringForward, recolor, resizeText, activate, reveal, focusItem, message: showMessage,
  };
  let culledAt = 0; let started = false; let settled = false; let roving = null;

  ctx.visuals = createVisuals(ctx);
  ctx.videos = createVideos(ctx);
  ctx.apps = createApps(ctx); ctx.show = (ids) => fit(ids);
  ctx.items = createItems(ctx);
  const { items } = ctx;
  ctx.camera = createCamera({
    root, layer, grid, pattern, isBusy: () => Boolean(ctx.gestures?.busy),
    onFrame() {
      ctx.gestures?.follow(); ctx.overlay?.sync(); ctx.apps.lay();
      const now = performance.now(); if (now - culledAt > 100) { culledAt = now; items.cull(camera.viewport()); }
      emit('viewport', camera.viewport());
    },
    onSettle() { items.cull(camera.viewport()); ctx.overlay.update(); ctx.apps.lay(); },
  });
  const { camera } = ctx;
  ctx.overlay = createOverlay(ctx);
  ctx.editor = createEditor(ctx);
  ctx.gestures = createGestures(ctx);
  ctx.connect = createConnect(ctx);
  ctx.jobs = createJobs(ctx);
  ctx.keys = createKeys(ctx);

  /* ---- Words for what happened ---- */
  function named(verb, ids, withKind = false) {
    const list = [ids].flat().map((id) => items.saved(id)).filter(Boolean);
    if (list.length !== 1) return `${verb} ${list.length} items`;
    const [it] = list; const article = /^[aei]/.test(kindOf(it)) ? 'an' : 'a';
    return it.n ? `${verb} ${withKind ? `${kindOf(it)} ` : ''}${it.n}` : `${verb} ${article} ${kindOf(it)}`;
  }

  /* ---- Changing the board: one call, one undo step ---- */
  function commit(ops, label, { quiet = false } = {}) {
    ctx.keys.flush();
    // A drag takes seconds, and meanwhile another page can remove one of the things in hand. The others still move.
    const able = ops.filter((o) => !['update', 'order'].includes(o.op) || client.board.items[o.id]); if (!able.length) { ctx.say('That was removed meanwhile, so there is nothing to change'); return null; }
    try { const applied = client.dispatch(able, label); if (!quiet && applied.length) ctx.say(label); return applied; } catch (error) { ctx.say(`That did not work: ${error.message}`); refresh(); return null; }
  }

  /* Drafts are drawn on the board like any item but are saved only when they are finished. */
  let draftLabel = null;
  function addDrafts(list, label) {
    for (const it of list) ctx.drafts.set(it.id, it);
    numberDrafts(); draftLabel = label;
    repaint(list.map((it) => it.id)); items.stack(); showMessage();
  }
  /** A draft shows the number it will get, which is another one when something comes or goes meanwhile. Returns the ids that changed. */
  function numberDrafts() {
    let n = lowestFreeNumber(client.board); const changed = [];
    for (const it of ctx.drafts.values()) if (isNumbered(it.type)) { if (it.n !== n) { it.n = n; changed.push(it.id); } n += 1; }
    return changed;
  }
  function dropDrafts() {
    const ids = [...ctx.drafts.keys()]; ctx.drafts.clear();
    for (const id of ids) { ctx.previews.delete(id); if (!client.board.items[id]) items.drop(id); ctx.selection.delete(id); }
    ctx.overlay.update(); showMessage();
  }
  function saveDrafts(patches = {}) {
    const list = [...ctx.drafts.values()].map((it) => ({ ...it, ...(patches[it.id] || {}) }));
    if (!list.length) return null;
    const label = draftLabel ? draftLabel(list) : named('Added', list.map((it) => it.id));
    for (const it of list) ctx.previews.delete(it.id);
    ctx.drafts.clear();
    const done = commit(list.map((item) => ({ op: 'add', item })), label);
    for (const it of list) if (!client.board.items[it.id]) items.drop(it.id);
    if (done && !done.length) ctx.say('What it should join is gone, so there is no arrow');
    return done;
  }

  function repaint(ids) { for (const id of ids) items.paint(id); const grown = items.measure(); items.reroute([...ids, ...grown]); ctx.overlay?.update(); }

  /** The given ids plus what their frames hold and the arrows that join two of them. */
  function gather(ids) {
    const all = new Set(ids);
    for (const id of ids) if (items.views.get(id)?.type === 'frame') for (const inside of items.inFrame(id)) all.add(inside);
    for (const id of client.board.order) { const it = client.board.items[id]; if (it.type === 'arrow' && all.has(it.from.id) && all.has(it.to.id)) all.add(id); }
    return client.board.order.filter((id) => all.has(id));
  }
  function cloneItems(list, dx, dy) {
    const source = list.map((it) => (typeof it === 'string' ? items.saved(it) : it)).filter(Boolean);
    const ids = new Map(source.map((it) => [it.id, newId()]));
    const end = (e) => (e.id ? (ids.has(e.id) ? { id: ids.get(e.id) } : client.board.items[e.id] ? { id: e.id } : null) : { x: e.x + dx, y: e.y + dy });
    return source.map((it) => {
      const copy = { ...structuredClone(it), id: ids.get(it.id), by: 'you', createdAt: Date.now() }; delete copy.n;
      if (it.type === 'arrow') { copy.from = end(it.from); copy.to = end(it.to); return copy.from && copy.to ? copy : null; }
      copy.x = it.x + dx; copy.y = it.y + dy; return copy;
    }).filter(Boolean);
  }

  function duplicate() {
    const ids = gather([...ctx.selection]); if (!ids.length) { ctx.say('Select something to copy first'); return []; }
    const box = union(ids.map((id) => items.boxOf(id)));
    const at = findSpace(client.board, Math.ceil(box.w), Math.ceil(box.h), { x: box.x + box.w * 1.5 + 40, y: box.y + box.h / 2 });
    const made = cloneItems(ids, at.x - box.x, at.y - box.y); if (!made.length) return [];
    const label = named('Copied', ids);
    if (!commit(made.map((item) => ({ op: 'add', item })), label, { quiet: true })) return [];
    const fresh = made.map((it) => it.id); select(fresh); reveal(fresh, { quiet: true });
    const n = made.length === 1 && client.board.items[fresh[0]]?.n; ctx.say(n ? `${label}. The copy is ${n}` : label);
    return fresh;
  }
  function removeSelected(verb) {
    const ids = [...ctx.selection].filter((id) => client.board.items[id]); if (!ids.length) { ctx.say('Select something to remove first'); return; }
    remove(ids, verb); stage.focus({ preventScroll: true });
  }
  /** Says what went, and which numbers closed up behind it. */
  function remove(ids, verb = 'Removed') {
    const label = named(verb, ids, true); const now = sayClosedUp(client.board, ids);
    if (commit([{ op: 'remove', ids }], label, { quiet: true })) ctx.say(`${label}. ${now && `${now} `}Undo brings ${ids.length > 1 ? 'them' : 'it'} back.`);
  }
  /** A live drawing keeps looking at its app or page until it is stopped. What it shows stays. */
  function keepChecking(id, on) {
    const it = client.board.items[id]; if (!it?.feeds) return;
    const feeds = it.feeds.map((f) => ({ ...f, live: on && canBeLive(f) }));
    if (commit([{ op: 'update', id, patch: { feeds } }], named(on ? 'Started checking' : 'Stopped checking', id), { quiet: true })) ctx.say(on ? `${it.n} now checks by itself while the board is open` : `${it.n} no longer checks by itself. Refresh still works`);
  }
  function bringForward() {
    const ids = client.board.order.filter((id) => ctx.selection.has(id)); if (!ids.length) return;
    commit(ids.map((id) => ({ op: 'order', id, to: 'front' })), `${named('Brought', ids)} to the front`);
  }
  function recolor(color) {
    const ids = [...ctx.selection].filter((id) => client.board.items[id]); if (!ids.length) return;
    for (const id of ids) ctx.ink[client.board.items[id].type === 'note' ? 'note' : 'mark'] = color;
    commit(ids.map((id) => ({ op: 'update', id, patch: { color } })), `${named('Made', ids)} ${COLOR_WORD[color]}`);
  }
  function resizeText(size) {
    const ids = [...ctx.selection].filter((id) => client.board.items[id]?.type === 'text'); if (!size || !ids.length) return;
    const ops = ids.map((id) => {
      const { el, words } = items.views.get(id); const it = client.board.items[id];
      words.style.width = 'max-content'; const flows = words.offsetWidth <= it.w + 4; el.dataset.size = size; const w = Math.ceil(words.offsetWidth) + 2; words.style.width = '';
      return { op: 'update', id, patch: flows ? { size, w } : { size } };
    });
    commit(ops, named('Changed the size of', ids));
  }

  /* ---- Selection ---- */
  function select(ids, quiet = false) {
    const next = new Set([ids].flat().filter((id) => items.views.has(id)));
    if (next.size === ctx.selection.size && [...next].every((id) => ctx.selection.has(id))) return;
    ctx.keys?.flush();
    for (const id of ctx.selection) if (!next.has(id)) items.views.get(id)?.el.classList.remove('is-selected');
    for (const id of next) items.views.get(id).el.classList.add('is-selected');
    ctx.selection.clear(); for (const id of next) ctx.selection.add(id);
    ctx.overlay.update(); emit('selection', [...ctx.selection]);
    if (!quiet) announce();
  }
  function announce() {
    const ids = [...ctx.selection];
    live.textContent = !ids.length ? 'Nothing selected' : ids.length === 1 ? `Selected ${items.nameOf(items.item(ids[0]))}` : `Selected ${ids.length} items`;
  }
  /** One item at a time is in the page's tab order: the last one used, or the first a person would read. */
  function rove(id) {
    if (roving === id && items.views.has(id)) return;
    const old = items.views.get(roving); if (old) old.el.tabIndex = -1;
    roving = id; const view = items.views.get(id); if (view) view.el.tabIndex = 0;
  }
  function roveFirst() { if (roving && items.views.has(roving)) return; const [first] = readingOrder([...items.views.values()].map((v) => ({ id: v.id, box: v.box }))); rove(first || null); }
  function focusItem(id) { rove(id); items.views.get(id)?.el.focus({ preventScroll: true }); }
  layer.addEventListener('focusin', (event) => { const id = event.target.closest('.item')?.dataset.id; if (id) { rove(id); if (event.target.matches('.item:focus-visible') && !ctx.selection.has(id)) select([id]); } });

  function setTool(name) {
    if (!TOOLS.includes(name)) throw new Error(`There is no tool called ${name}`);
    ctx.editor.finish(); ctx.gestures.dropArrow();
    if (ctx.tool === name) return;
    ctx.tool = name; root.dataset.tool = name;
    if (name !== 'select' && name !== 'hand') { select([]); ctx.say(ctx.gestures.hint(name)); }
    ctx.overlay.update(); emit('tool', name);
  }

  function activate(id) {
    const it = items.saved(id); if (!it) return;
    if (it.type === 'session' || it.type === 'agent') onOpen?.(it);
    else if (it.type === 'visual') ctx.visuals.use(id);
    else if (it.type === 'video') ctx.videos.activate(id);
    else if (it.type === 'app') ctx.apps.use(id);
    else if (!editText(id)) ctx.say('There are no words to edit on this one');
  }
  function editText(id) {
    if (!items.views.has(id)) return false;
    setTool('select'); select([id], true); reveal([id], { quiet: true });
    return ctx.editor.start(id);
  }

  /* ---- Camera ---- */
  const bounds = (ids) => union((ids || [...items.views.keys()]).map((id) => items.boxOf(id)).filter(Boolean).concat(ids ? [] : ctx.jobs.boxes()));
  function fit(ids, instant = false) {
    settled = true; camera.measure();
    const box = bounds(ids?.length ? ids : null);
    if (box) camera.fit(box, ids?.length ? 1.5 : 1, instant); else camera.fit({ x: 0, y: 0, w: 0, h: 0 }, 1, instant);
  }
  /** Fly to a box. A view saved from viewport() comes back as the same view; any other box is kept clear of the controls. */
  function showBox(box) {
    if (![box?.x, box?.y, box?.w, box?.h].every(Number.isFinite)) return;
    settled = true; camera.measure();
    camera.fit(box, MAX_SCALE, false, isWholeView(box, camera.size) ? { top: 0, left: 0, right: 0, bottom: 0 } : camera.pad);
  }
  /** Bring items into view. Does not move when they already are, and keeps the scale when it can. */
  function reveal(ids, { quiet = false } = {}) {
    const list = [ids].flat().filter((id) => items.views.has(id)); const box = bounds(list.length ? list : ['']); if (!box) return;
    settled = true;
    if (!contains(camera.clear(), box) || (!quiet && camera.cam.z < 0.4)) {
      const need = fitCamera(box, camera.size, camera.pad, 1); const z = clamp(camera.cam.z, Math.min(need.z, 0.6), need.z);
      const middle = camera.middle();
      camera.fly({ x: Math.round(middle.x - (box.x + box.w / 2) * z), y: Math.round(middle.y - (box.y + box.h / 2) * z), z });
    }
    if (!quiet) for (const id of list) { const { el } = items.views.get(id); el.classList.remove('is-shown'); requestAnimationFrame(() => el.classList.add('is-shown')); }
  }
  layer.addEventListener('animationend', (event) => event.target.closest('.item')?.classList.remove(event.animationName === 'item-shown' ? 'is-shown' : 'is-new'));
  // Until the person moves the camera or picks something, a first visit keeps everything in view as cards arrive.
  for (const name of ['pointerdown', 'wheel', 'keydown']) root.addEventListener(name, () => { settled = true; }, { capture: true, passive: true });

  /* ---- The board's own states ---- */
  let trouble = false;
  function showMessage() {
    const empty = !client.board.order.some((id) => isDrawn(client.board.items[id].type)) && !ctx.drafts.size && !ctx.jobs?.count;
    message.hidden = client.ready && !empty;
    // Empty because it was cleared is good news, and nothing is lost. "Nothing here yet" would be wrong then.
    const back = client.ready && client.back; const text = back ? 'The board is clear.\nSay or type what you want to see.' : client.ready ? `${client.board.rev ? 'The board is empty. New' : 'Nothing here yet. Your'} Claude sessions appear on their own. Say or type what you want to see.` : trouble ? 'The board did not load. Check that Manifest is still running, then reload this page.' : 'Loading the board';
    if (words.textContent !== text) words.textContent = text;
    wayBack.hidden = !back; if (back) wayBack.lastChild.textContent = back > 1 ? `Bring ${back} items back` : 'Bring the last item back';
  }
  client.on('history', showMessage);
  window.addEventListener('pagehide', () => { ctx.editor.finish(); }); // or a reload would lose the words being written

  /* ---- Keeping up with the data ---- */
  function refresh() {
    const { board } = client; numberDrafts();
    if (ctx.editor.id && !items.saved(ctx.editor.id)) rescue(ctx.editor.finish());
    for (const id of [...items.views.keys()]) if (!board.items[id] && !ctx.drafts.has(id)) items.drop(id);
    for (const id of [...board.order, ...ctx.drafts.keys()]) items.paint(id);
    catchUp([...items.views.keys()]);
  }
  /** What was being written on is gone, by another page or by Claude. The words typed so far are not lost with it: they get an item of their own. */
  function rescue(lost, change) {
    if (!lost) return;
    setTimeout(() => {
      const { item, text } = lost; const kind = kindOf(item); const gone = `The ${kind} you were writing on was removed`;
      if (!text) { ctx.say(change ? `${gone}. Undo brings it back` : gone, change); return; }
      const id = newId(); if (commit([{ op: 'add', item: { ...item, id, n: undefined, text, createdAt: Date.now() } }], `Kept your words in a new ${kind}`, { quiet: true })) { select([id], true); ctx.say(`${gone}. Your words are in a new one, ${client.board.items[id].n}`); }
    }, 0);
  }
  function catchUp(ids) {
    const gone = [...ctx.selection].filter((id) => !items.views.has(id));
    items.stack(); const grown = items.measure(); items.reroute([...ids, ...grown]); items.cull(camera.viewport()); roveFirst(); showMessage();
    if (gone.length) { for (const id of gone) ctx.selection.delete(id); emit('selection', [...ctx.selection]); }
    ctx.gestures.checkArrow(); ctx.editor.relabel(); ctx.overlay.update();
  }

  client.on('reset', () => {
    refresh();
    if (started) return;
    started = true;
    const box = bounds(); const last = camera.remembered();
    const seen = last && { x: -last.x / last.z, y: -last.y / last.z, w: camera.size.w / last.z, h: camera.size.h / last.z };
    if (last && (!box || touches(seen, box))) { settled = true; camera.jump(last); } else { fit(null, true); settled = false; }
  });
  client.on('board', ({ ops, origin, rev }) => {
    const touched = new Set(); const arrived = []; const removed = [];
    for (const op of ops) {
      if (op.op === 'add') { touched.add(op.item.id); if (origin !== client.origin) arrived.push(op.item.id); }
      else if (op.op === 'update') touched.add(op.id);
      else if (op.op === 'number') for (const id of [...Object.keys(op.of), ...items.arrowsOf(Object.keys(op.of))]) touched.add(id); // an arrow is called after the numbers it joins
      else if (op.op === 'remove') removed.push(...op.ids);
    }
    if (ctx.editor.id && removed.includes(ctx.editor.id) && !client.board.items[ctx.editor.id]) rescue(ctx.editor.finish(), rev && { rev });
    for (const id of removed) if (!client.board.items[id]) items.drop(id);
    for (const id of numberDrafts()) touched.add(id);
    for (const id of touched) if (items.saved(id)) items.paint(id);
    for (const id of arrived) items.views.get(id)?.el.classList.add('is-new');
    catchUp([...touched]);
    if (arrived.length && !settled && !contains(camera.clear(), bounds())) { fit(); settled = false; }
  });
  client.on('sessions', () => { for (const view of items.views.values()) if (view.type === 'session') view.el.setAttribute('aria-label', items.nameOf(items.item(view.id))); });
  client.on('jobs', () => ctx.jobs.sync());
  client.on('problem', () => { trouble = true; showMessage(); });
  document.fonts?.addEventListener?.('loadingdone', () => { items.measureAll(); ctx.overlay.update(); });
  showMessage();
  if (client.ready) { refresh(); ctx.jobs.sync(); started = true; fit(null, true); }

  return {
    setTool, get tool() { return ctx.tool; },
    zoomIn() { settled = true; camera.step(1); }, zoomOut() { settled = true; camera.step(-1); }, zoomTo(scale) { settled = true; camera.zoomTo(scale); },
    fit: (ids) => fit(ids), reveal: (ids) => reveal(ids), showBox,
    select: (ids) => select(ids || []), get selection() { return [...ctx.selection]; },
    viewport: () => ({ ...camera.viewport(), clear: camera.clear() }),
    on(name, fn) { if (!listeners[name]) throw new Error(`The board has no event called ${name}`); listeners[name].add(fn); return () => listeners[name].delete(fn); },
    refresh(type) { for (const view of items.views.values()) if (!type || view.type === type) items.paint(view.id); catchUp([]); },
    duplicate, removeSelected: () => removeSelected(), editText, video: ctx.videos, apps: ctx.apps,
  };
}
