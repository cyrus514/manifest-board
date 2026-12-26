// Apps: a website that runs in a card. The page itself is a web view of the Mac app (app/Apps.swift) lying over the card, because most sites let nobody
// put them into a page. This file tells it where every card lies, how large it is and what covers it. In an ordinary browser a card has only the way there.
import { icon } from '../shared/icons.js';
import { hostOf } from '../shared/sites.js';
import { make } from './items.js';
import { labelled } from './visuals.js';

const HEAD = 42; // as in board.css
const MOST = 8; // that run at the same time. The one not looked at for longest makes room
const LEAST = { scale: 0.3, w: 200, h: 120 }; // smaller than this on the screen, a picture of the page does
const EVERY_MS = 120; const SHOT_MS = 6000; const STILL_MS = 180;
const OVER = '.glass, .offline, .board-bar'; // what floats over the board
const boards = new Set();
/** While the board listens nothing else may be heard. */
export const quietApps = (on) => { for (const hush of boards) hush(on); };

/** What lies over a card's page, in the page's own corner: [x, y, w, h, radius]. */
export function holesIn(page, covers) {
  return covers.filter((c) => c.w > 0 && c.h > 0 && c.x < page.x + page.w && c.x + c.w > page.x && c.y < page.y + page.h && c.y + c.h > page.y)
    .map((c) => [c.x - page.x, c.y - page.y, c.w, c.h, Math.min(c.r || 0, c.w / 2, c.h / 2)].map((v) => Math.round(v * 2) / 2)).slice(0, 40);
}
/** The part of a card under its head, on the screen. The head grows when the board is far away, as `--grow` does in the styles. */
export function pageBox(box, cam, size) {
  const { z } = cam; const head = HEAD * Math.max(1, Math.min(1 / z, (box.h * 0.33) / HEAD)) * z;
  return { x: size.left + cam.x + (box.x + 1) * z, y: size.top + cam.y + box.y * z + head, w: (box.w - 2) * z, h: box.h * z - head - z };
}

export function createApps(ctx) {
  const views = new Map(); const { client } = ctx; const mac = window.webkit?.messageHandlers?.apps; const awake = new Map(); // id -> when it was last seen
  let using = null; let queued = false; let sent = '[]'; let scale = 0; let still = 0; let beat = 0; let shotAt = 0;
  const saved = (id) => ctx.items.saved(id); const send = (message) => { try { mac?.postMessage(message); } catch { /* the window is closing */ } };
  boards.add((on) => send({ do: 'quiet', on }));

  /* ---- The card ---- */
  function build(view) {
    const head = make('div', 'visual-head'); view.words = make('span', 'visual-title'); view.by = make('span', 'video-by');
    view.back = labelled('visual-button app-back', 'arrow-left', 'Back'); view.again = labelled('visual-button app-again', 'refresh-cw', 'Reload');
    view.out = make('a', 'visual-button app-out'); view.out.target = '_blank'; view.out.rel = 'noopener noreferrer'; view.out.innerHTML = icon('external-link', 16); view.out.append(make('span', '', 'Browser'));
    view.use = labelled('visual-button visual-use', 'mouse-pointer-2', 'Use'); head.append(view.plate, view.words, view.by, view.back, view.again, view.out, view.use);
    const stage = make('div', 'app-stage'); view.picture = make('img', 'app-picture'); view.picture.alt = ''; view.picture.draggable = false; view.picture.hidden = true;
    view.cover = make('div', 'app-cover'); const globe = make('span', 'app-globe'); globe.innerHTML = icon('globe', 32); view.note = make('p', 'app-note'); view.note.setAttribute('role', 'status');
    view.doors = make('div', 'app-doors'); view.retry = labelled('btn', 'refresh-cw', 'Try again'); view.away = make('a', 'btn'); view.away.target = '_blank'; view.away.rel = 'noopener noreferrer'; view.away.innerHTML = icon('external-link', 16); view.away.append(make('span', '', 'Open in your browser'));
    view.doors.append(view.retry, view.away); view.cover.append(globe, view.note, view.doors); view.shield = make('div', 'app-shield'); stage.append(view.picture, view.shield, view.cover); view.body.append(head, stage);
    view.page = {}; view.back.addEventListener('click', () => work('back', view.id)); view.again.addEventListener('click', () => work('reload', view.id)); view.retry.addEventListener('click', () => work('reload', view.id));
    view.use.addEventListener('click', () => use(view.id, using !== view.id));
    // One press on the page starts using it. A drag that ends there moved the card, and is none.
    let from = null; view.shield.addEventListener('pointerdown', (event) => { from = [event.clientX, event.clientY]; });
    view.shield.addEventListener('click', (event) => { const held = from && Math.hypot(event.clientX - from[0], event.clientY - from[1]) < 4; from = null; if (held && ctx.tool === 'select' && !event.shiftKey && !event.altKey) use(view.id); });
    views.set(view.id, view); if (mac && !beat) beat = setInterval(tick, EVERY_MS); lay();
  }
  const say = (el, text) => { if (el.textContent !== text) el.textContent = text; }; const show = (el, on) => { if (el.hidden === on) el.hidden = !on; };
  function paint(view, it) {
    if (view.url !== it.app.url) { view.url = it.app.url; view.page = {}; view.failed = null; view.picture.hidden = true; view.picture.removeAttribute('src'); view.out.href = it.app.url; view.away.href = it.app.url; }
    face(view, it); lay();
  }
  function face(view, it = saved(view.id)) {
    if (!it) return; const name = `${it.n || ''} ${it.title || 'App'}`.trim(); const host = hostOf(view.page.url || it.app.url); if (!view.editing) say(view.words, it.title || host); say(view.by, view.page.title && view.page.title !== it.title ? view.page.title : host); view.by.title = host;
    for (const el of [view.back, view.again, view.use]) show(el, Boolean(mac)); view.back.disabled = !view.page.back; view.back.setAttribute('aria-label', `Go back in ${name}`); view.again.setAttribute('aria-label', `Reload ${name}`); view.out.setAttribute('aria-label', `Open ${name} in your browser`);
    say(view.use.lastChild, using === view.id ? 'Done' : 'Use'); view.use.setAttribute('aria-label', `${using === view.id ? 'Stop using' : 'Use'} ${name}`);
    const words = !mac ? `${it.title || host} runs right here in the Manifest app on a Mac. In a browser it can only open in a tab of its own.` : view.failed || (view.asleep ? `${MOST} apps run at a time. Press to run this one` : view.picture.hidden ? `Opening ${it.title || host}` : '');
    say(view.note, words); show(view.cover, Boolean(words)); show(view.retry, Boolean(mac && view.failed)); show(view.away, !mac || Boolean(view.failed)); view.el.classList.toggle('is-using', using === view.id);
  }

  /** The page takes clicks, scrolling and keys only while it is in use. Otherwise the board can be moved with the pointer over it, as over any card. */
  function use(id, on = true) {
    const was = views.get(using); if (was && (!on || using !== id)) { using = null; face(was); send({ do: 'shot', id: was.id }); }
    const view = views.get(id); if (!on || !view || !mac) { lay(); return Boolean(view); } if (using !== id) { using = id; awake.set(id, Date.now()); if (ctx.tool !== 'select') ctx.setTool('select'); face(view); } lay(); return true;
  }
  document.addEventListener('pointerdown', (event) => { if (using && !views.get(using)?.el.contains(event.target)) use(using, false); }, true);

  /* ---- Where the pages lie ---- */
  function lay() { if (!mac || queued) return; queued = true; queueMicrotask(() => { queued = false; put(); }); }
  function put() {
    if (!client.ready || !ctx.camera) return; const { cam, size } = ctx.camera; const now = Date.now();
    // While the board zooms the pages are pictures: a page takes a moment to draw itself in another size.
    if (scale !== cam.z) { if (scale) { still = now + STILL_MS; setTimeout(lay, STILL_MS + 10); } scale = cam.z; }
    const calm = now >= still && !document.querySelector('.popup-scrim:not([hidden])') && cam.z >= LEAST.scale; const inView = [];
    for (const view of views.values()) {
      const box = pageBox(view.box, cam, size); const on = box.x < size.left + size.w && box.x + box.w > size.left && box.y < size.top + size.h && box.y + box.h > size.top && box.w >= LEAST.w && box.h >= LEAST.h;
      if (on && !view.failed) inView.push({ view, box }); view.lying = on ? box : null;
    }
    for (const { view } of inView) if (awake.has(view.id) || awake.size < MOST) awake.set(view.id, now); else { const [oldest] = [...awake].filter(([id]) => id !== using && !inView.some((v) => v.view.id === id)).sort((a, b) => a[1] - b[1]); if (oldest) { awake.delete(oldest[0]); awake.set(view.id, now); } }
    while (awake.size > MOST) { const [oldest] = [...awake].filter(([id]) => id !== using).sort((a, b) => a[1] - b[1]); awake.delete(oldest[0]); }
    const floating = calm && inView.length ? [...document.querySelectorAll(OVER)].map(roundBox) : [];
    const apps = [...awake.keys()].filter((id) => views.has(id)).map((id) => {
      const view = views.get(id); const box = view.lying; const visible = Boolean(calm && box && !view.failed); const base = { id, url: view.url, show: visible, use: visible && using === id }; if (!visible) return base;
      const above = [...ctx.items.views.values()].filter((v) => v !== view && v.z > view.z && v.type !== 'arrow' && v.type !== 'ink').map((v) => ({ x: size.left + cam.x + v.box.x * cam.z, y: size.top + cam.y + v.box.y * cam.z, w: v.box.w * cam.z, h: v.box.h * cam.z, r: 8 }));
      return { ...base, x: Math.round(box.x * 2) / 2, y: Math.round(box.y * 2) / 2, w: Math.round(box.w * 2) / 2, h: Math.round(box.h * 2) / 2, z: Number(cam.z.toFixed(3)), holes: holesIn(box, [...floating, ...above]) };
    });
    for (const view of views.values()) { const asleep = !awake.has(view.id) && Boolean(view.lying); if (view.asleep !== asleep) { view.asleep = asleep; face(view); } }
    const text = JSON.stringify(apps); if (text !== sent) { sent = text; send({ do: 'lay', apps }); }
  }
  const radii = new WeakMap();
  function roundBox(el) { const b = el.getBoundingClientRect(); if (!b.width) return { w: 0, h: 0 }; if (!radii.has(el)) radii.set(el, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0); return { x: b.left, y: b.top, w: b.width, h: b.height, r: radii.get(el) }; }
  function tick() { put(); const now = Date.now(); if (now - shotAt < SHOT_MS || document.hidden) return; shotAt = now; for (const app of JSON.parse(sent)) if (app.show) send({ do: 'shot', id: app.id }); }
  client.on('reset', () => { sent = ''; lay(); }); if (mac) addEventListener('resize', lay);

  /** News from the Mac app: what page is open, a picture of it, or why there is none. */
  if (mac) window.manifestApps = (news) => {
    const view = views.get(news?.id); if (!view) return;
    if (news.type === 'page') { view.page = { title: String(news.title || '').slice(0, 200), url: String(news.url || ''), back: news.back === true }; view.failed = null; }
    else if (news.type === 'shot' && /^data:image\/jpeg;base64,[\w+/=]+$/.test(news.src)) { view.picture.src = news.src; view.picture.hidden = false; }
    else if (news.type === 'failed') { view.failed = String(news.why || 'This page did not open').slice(0, 200); view.picture.hidden = true; if (using === view.id) use(view.id, false); lay(); }
    face(view);
  };

  /** The page that is open in the card, in their own browser. Where the board cannot start one, the browser it runs in opens it. */
  function out(view, it) { const url = view.page.url || it.app.url; client.openSite({ url, title: it.title }).catch(() => window.open(url, '_blank', 'noopener')); }
  /** A command about one app, done and put into words. */
  function work(what, id) {
    const view = views.get(id); const it = saved(id); if (!view || !it) return { say: 'That app is no longer on the board', tone: 'problem' }; const name = it.title || String(it.n);
    if (what === 'out') { out(view, it); return { say: `Opened ${name} in your browser` }; }
    if (!mac) return { say: `${name} runs in the Manifest app on your Mac, not in a browser`, tone: 'problem' };
    if (what === 'use') { use(id); return { say: `You can use ${name} now. Press anywhere else on the board when you are done` }; }
    if (what === 'back' && !view.page.back) return { say: `There is no page before this one in ${name}` };
    view.failed = null; awake.set(id, Date.now()); face(view); lay(); send({ do: what, id }); return { say: what === 'back' ? `Went back in ${name}` : `Reloading ${name}` };
  }
  function drop(view) { if (using === view.id) using = null; views.delete(view.id); awake.delete(view.id); lay(); if (!views.size && beat) { clearInterval(beat); beat = 0; } }
  return { build, paint, drop, use, lay, work, get using() { return using; }, runs: Boolean(mac) };
}
