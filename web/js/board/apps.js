// Apps: a website that runs in a card. The page itself is a web view of the Mac app (app/Apps.swift) lying over the card, because most sites let nobody
// put them into a page. This file tells it where every card lies, how large it is and what covers it. In an ordinary browser a card has only the way there.
// A card can also hold a window of another app of this Mac (app/Windows.swift): the real one, moved so that it lies over the card. Such a window cannot be
// cut. Once the person allowed pictures of it, it always fills its card and never changes its size because something moves: while the card or the board moves,
// or something covers a part of it, it waits behind the board and the card shows its picture, in the very same place and size. Without pictures it gets the
// largest part of the card that nothing covers. A window the person drags by itself takes its card along.
import { icon } from '../shared/icons.js';
import { hostOf } from '../shared/sites.js';
import { make } from './items.js';
import { labelled } from './visuals.js';

const HEAD = 42; // as in board.css
const MOST = 8; // that run at the same time. The one not looked at for longest makes room
const LEAST = { scale: 0.3, w: 200, h: 120 }; // smaller than this on the screen, a picture of the page does
const HELD = { scale: 0.45, w: 320, h: 240, part: 0.45 }; // smaller than this no app's window is of use, nor when more of the card is covered
const EVERY_MS = 120; const SHOT_MS = 6000; const STILL_MS = 180; const REST_MS = 320; // with a picture in its place, a window has time to come back
const UP_MS = 300; // from the word that a window lies on its card until it surely lies over the picture
const TOUCH = 6; // so far something may reach over a window without covering it
const ROUND = 26; // the corners of a window. Around them a picture of it is black
const LOOK_MS = 1500; // a window that is only a picture now is looked at again this often
const SAID_MS = 15_000; // so long the head of a card says what was done in it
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
const headOf = (box, z) => HEAD * Math.max(1, Math.min(1 / z, (box.h * 0.33) / HEAD)) * z;
export function pageBox(box, cam, size) {
  const { z } = cam; const head = headOf(box, z);
  return { x: size.left + cam.x + (box.x + 1) * z, y: size.top + cam.y + box.y * z + head, w: (box.w - 2) * z, h: box.h * z - head - z };
}

/** The largest part of a card's page that is in view and that nothing covers. Null when too little is left. */
export function freeOf(page, covers, view) {
  const cut = (a, b) => { const x = Math.max(a.x, b.x); const y = Math.max(a.y, b.y); return { x, y, w: Math.min(a.x + a.w, b.x + b.w) - x, h: Math.min(a.y + a.h, b.y + b.h) - y }; };
  let free = cut(page, view);
  for (const c of covers) {
    if (free.w <= 0 || free.h <= 0) return null; const over = cut(free, c); if (!(c.w > 0) || over.w <= 0 || over.h <= 0) continue; const right = free.x + free.w; const end = free.y + free.h;
    free = [{ ...free, w: over.x - free.x }, { ...free, x: over.x + over.w, w: right - over.x - over.w }, { ...free, h: over.y - free.y }, { ...free, y: over.y + over.h, h: end - over.y - over.h }].sort((a, b) => Math.max(0, b.w) * Math.max(0, b.h) - Math.max(0, a.w) * Math.max(0, a.h))[0];
  }
  return free.w >= HELD.w && free.h >= HELD.h && free.w * free.h >= page.w * page.h * HELD.part ? { x: Math.round(free.x), y: Math.round(free.y), w: Math.round(free.w), h: Math.round(free.h) } : null;
}

/** The whole page of a card, or null when a part of it is out of view, covered, or too small for a window. */
export function wholeOf(page, covers, view) {
  if (page.w < HELD.w || page.h < HELD.h || page.x < view.x - TOUCH || page.y < view.y - TOUCH || page.x + page.w > view.x + view.w + TOUCH || page.y + page.h > view.y + view.h + TOUCH) return null;
  if (covers.some((c) => c.w > 0 && c.h > 0 && Math.min(page.x + page.w, c.x + c.w) - Math.max(page.x, c.x) > TOUCH && Math.min(page.y + page.h, c.y + c.h) - Math.max(page.y, c.y) > TOUCH)) return null;
  return { x: Math.round(page.x), y: Math.round(page.y), w: Math.round(page.w), h: Math.round(page.h) };
}
/** How wide the picture of a window is on its card, in the card's own measure: exactly as wide as the window, so that nobody sees which of the two is there. One that is larger than the card is made to fit. */
export function pictureWidth(real, box) { const w = real.w / real.z; return Math.round(Math.min(w, w > box.w - 2 + TOUCH ? box.w - 2 : w) * 100) / 100; }

/** Where a window goes while its card or the board moves: the same part of the card as before and the same size, so that the other app only has to move it. */
export function carried(box, last, z) { return last && last.z === z ? { x: Math.round(box.x + last.dx), y: Math.round(box.y + last.dy), w: last.w, h: last.h } : null; }

export function createApps(ctx) {
  const views = new Map(); const { client } = ctx; const mac = window.webkit?.messageHandlers?.apps; const awake = new Map(); // id -> when it was last seen
  const held = new Set(); // cards whose window was asked for since the page was loaded. Nothing is started or moved by itself
  let pictures = null; // 'on', 'ask' or 'no': whether the Mac lets the board have pictures of these windows
  let camAt = ''; let movedAt = 0; let using = null; let latest = null; let queued = false; let sent = '[]'; let scale = 0; let still = 0; let beat = 0; let shotAt = 0; let down = 0;
  const saved = (id) => ctx.items.saved(id); const send = (message) => { try { mac?.postMessage(message); } catch { /* the window is closing */ } };
  boards.add((on) => send({ do: 'quiet', on }));

  /** What the board is doing in this app right now, or has just done. */
  const doing = (id) => { const w = client.working.findLast((one) => one.item === id); return !w || (w.endedAt && Date.now() - w.endedAt > SAID_MS) ? '' : w.state === 'asking' ? 'Asks you something below' : w.say; };
  client.on('hands', () => { for (const w of client.working) { const view = views.get(w.item); if (!view || !saved(w.item)) continue; face(view); if (w.endedAt) setTimeout(() => { if (views.get(w.item) === view && saved(w.item)) face(view); }, SAID_MS + 100); } });
  const pictured = (view) => pictures === 'on' && view.shotAt > 0;
  for (const [name, on] of [['pointerdown', true], ['pointermove', null], ['pointerup', false], ['pointercancel', false]]) if (mac) addEventListener(name, (event) => { const now = on ?? event.buttons > 0; if (now === Boolean(down)) return; down = now ? Date.now() : 0; if (!now) lay(); }, { capture: true, passive: true });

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
    view.use.addEventListener('click', () => use(view.id, using !== view.id)); view.out.addEventListener('click', (event) => { if (through(view)) event.preventDefault(); });
    // One press on the page starts using it. A drag that ends there moved the card, and is none.
    let from = null; view.shield.addEventListener('pointerdown', (event) => { from = [event.clientX, event.clientY]; });
    view.shield.addEventListener('click', (event) => { const press = from && Math.hypot(event.clientX - from[0], event.clientY - from[1]) < 4; from = null; if (!press || ctx.tool !== 'select' || event.shiftKey || event.altKey) return;
      if (held.has(view.id) && (!view.lies || view.state === 'small')) ctx.show?.([view.id]); use(view.id); }); // a picture of a window is no window: the board goes there first
    view.show = labelled('btn', 'eye', 'Show a picture of it'); view.show.hidden = true; view.doors.prepend(view.show); view.show.addEventListener('click', () => send({ do: 'pictures', id: view.id }));
    view.door = labelled('btn btn--primary', 'app-window', 'Bring it here'); view.doors.prepend(view.door); view.door.addEventListener('click', () => { const how = DOORS[view.state]; if (how?.send) { hold(view.id); send({ do: how.send, id: view.id }); } else use(view.id); }); view.globe = globe;
    views.set(view.id, view); if (mac && !beat) beat = setInterval(tick, EVERY_MS); lay();
  }
  const say = (el, text) => { if (el.textContent !== text) el.textContent = text; }; const show = (el, on) => { if (el.hidden === on) el.hidden = !on; };
  /** What a card says about the window it holds, and what its button does. Without `send` the button asks for the window. */
  const DOORS = {
    away: { say: (name, why, through) => (through ? `${name} opens here through ${through}, where you are signed in` : `${name} opens in its own window. The board can hold that window here`), door: 'Bring it here' }, opening: { say: (name) => `Opening ${name}` },
    asks: { say: () => 'Your Mac asks whether Manifest may move windows. Press Allow, then Open System Settings, and switch on Manifest Windows. Is it on already? Press Allow and switch it on once more', door: 'Allow', send: 'allow' },
    there: { say: (name) => `${name} is behind the board. It comes back when this card is in view and large enough` }, gone: { say: (name, why) => why || `${name} was closed`, door: 'Open it again', send: 'reload' },
    small: { say: (name) => `${name} does not get as small as this card. Zoom in, or make the card larger` }, full: { say: () => 'While the board fills the whole screen, no other window can lie on it', door: 'Leave full screen', send: 'window' },
    failed: { say: (name, why) => why || `${name} did not open`, door: 'Try again', send: 'reload' },
  };
  function faceOfWindow(view, it) {
    const app = it.app.mac; const name = `${it.n || ''} ${it.title || app}`.trim(); const how = DOORS[held.has(view.id) ? view.state || 'opening' : 'away']; if (!view.editing) say(view.words, it.title || app); say(view.by, doing(view.id) || (it.app.url ? `${hostOf(it.app.url)}, in ${app}` : app === it.title ? 'On your Mac' : app));
    for (const el of [view.back, view.again, view.out, view.retry, view.away]) show(el, false); show(view.use, Boolean(mac) && held.has(view.id) && view.state === 'there'); say(view.use.lastChild, 'Use'); view.use.setAttribute('aria-label', `Use ${name}`);
    const seen = ['there', 'small', 'full'].includes(view.state) && held.has(view.id); const shot = seen && view.state !== 'full' && Boolean(view.shotAt); show(view.picture, shot); show(view.show, seen && !shot && pictures === 'ask');
    say(view.note, mac ? how.say(it.app.url ? it.title || app : app, view.why, it.app.url && app) : `${app} is an app on a Mac. The Manifest app there can hold its window here`); show(view.cover, !shot); show(view.door, Boolean(mac && how.door)); if (how.door) say(view.door.lastChild, how === DOORS.away && it.app.url ? 'Open it here' : how.door);
    view.el.classList.toggle('is-using', false); view.el.classList.toggle('is-window', true);
  }
  /** Asks for the window of a card. The rest goes by where the card lies. */
  function hold(id) { if (held.has(id)) return; const view = views.get(id); if (!view) return; held.add(id); view.state = 'opening'; view.why = ''; face(view); lay(); }
  function paint(view, it) {
    if (it.app.mac) {
      const what = `${it.app.mac} ${it.app.url || ''}`; if (view.what !== what) { if (view.what) { held.delete(view.id); view.state = ''; view.lies = null; } view.what = what; view.shotAt = 0; view.real = null; view.at = ''; live(view, false); sizePicture(view); view.picture.removeAttribute('src'); } // "no, the app": another window belongs here now
      awake.delete(view.id); faceOfWindow(view, it); lay(); return;
    }
    view.what = '';
    held.delete(view.id); live(view, false); view.real = null; sizePicture(view); view.el.classList.remove('is-window'); show(view.door, false);
    if (view.url !== it.app.url) { view.url = it.app.url; view.page = {}; view.failed = null; view.picture.hidden = true; view.picture.removeAttribute('src'); view.out.href = it.app.url; view.away.href = it.app.url; }
    face(view, it); lay();
  }
  function face(view, it = saved(view.id)) {
    if (!it) return; if (it.app.mac) { faceOfWindow(view, it); return; } const name = `${it.n || ''} ${it.title || 'App'}`.trim(); const host = hostOf(view.page.url || it.app.url); if (!view.editing) say(view.words, it.title || host); say(view.by, view.page.title && view.page.title !== it.title ? view.page.title : host); view.by.title = host;
    for (const el of [view.back, view.again, view.use]) show(el, Boolean(mac)); view.back.disabled = !view.page.back; view.back.setAttribute('aria-label', `Go back in ${name}`); view.again.setAttribute('aria-label', `Reload ${name}`); view.out.setAttribute('aria-label', `Open ${name} in your browser`);
    say(view.use.lastChild, using === view.id ? 'Done' : 'Use'); view.use.setAttribute('aria-label', `${using === view.id ? 'Stop using' : 'Use'} ${name}`);
    const words = !mac ? `${it.title || host} runs right here in the Manifest app on a Mac. In a browser it can only open in a tab of its own.` : view.failed || (view.asleep ? `${MOST} apps run at a time. Press to run this one` : view.picture.hidden ? `Opening ${it.title || host}` : '');
    say(view.note, words); show(view.cover, Boolean(words)); show(view.retry, Boolean(mac && view.failed)); show(view.away, !mac || Boolean(view.failed)); view.el.classList.toggle('is-using', using === view.id);
  }

  /** The page takes clicks, scrolling and keys only while it is in use. Otherwise the board can be moved with the pointer over it, as over any card. */
  function use(id, on = true) {
    if (on) latest = id;
    if (saved(id)?.app.mac) { if (!mac || !on) return Boolean(mac); const fresh = !held.has(id); hold(id); if (fresh) return true; const one = views.get(id);
      // Not on its card yet: it would come up where it was before. A window that cannot come there is given to them where it is.
      if (one && pictured(one) && !one.live) { one.wants = Date.now(); setTimeout(() => { if (one.wants && Date.now() - one.wants > 1400) { one.wants = 0; send({ do: 'use', id }); } }, 1500); lay(); } else send({ do: 'use', id }); return true; }
    const was = views.get(using); if (was && (!on || using !== id)) { using = null; face(was); send({ do: 'shot', id: was.id }); }
    const view = views.get(id); if (!on || !view || !mac) { lay(); return Boolean(view); } if (using !== id) { using = id; awake.set(id, Date.now()); if (ctx.tool !== 'select') ctx.setTool('select'); face(view); } lay(); return true;
  }
  document.addEventListener('pointerdown', (event) => { if (using && !views.get(using)?.el.contains(event.target)) use(using, false); }, true);

  /** Whether the window itself lies over the picture now. Then the picture is not shown: at the edges, or when the person drags the window, there would be two. */
  function live(view, on) { if (!on) clearTimeout(view.landing); if (Boolean(view.live) === on) return; view.live = on; view.el.classList.toggle('is-live', on); }
  /** The window lies where it was told to, and is this large. */
  function landed(view, { w, h }) {
    if (!(w > 0) || !(h > 0)) return; if (view.lies) { view.real = { w, h, z: view.lies.z }; sizePicture(view); } if (pictures === null) send({ do: 'shot', id: view.id });
    land(view, UP_MS);
  }
  function land(view, ms) { clearTimeout(view.landing); view.landing = setTimeout(() => { if (!view.shows || view.state !== 'there') return; live(view, true); if (view.wants) { view.wants = 0; send({ do: 'use', id: view.id }); } }, ms); }
  // Whoever comes back to the board by pressing it has it in front for a moment, until the windows lie over it again.
  if (mac) addEventListener('focus', () => { for (const view of views.values()) if (view.live) { live(view, false); land(view, 2 * UP_MS); } });
  function sizePicture(view) { const { style } = view.picture; if (!view.real) { style.width = ''; style.borderRadius = ''; return; } style.width = `${pictureWidth(view.real, view.box)}px`; style.borderRadius = `${Math.round(ROUND / view.real.z)}px`; }

  /* ---- Where the pages lie ---- */
  function lay() { if (!mac || queued) return; queued = true; queueMicrotask(() => { queued = false; put(); }); }
  function put() {
    if (!client.ready || !ctx.camera) return; const { cam, size } = ctx.camera; const now = Date.now();
    // While the board zooms the pages are pictures: a page takes a moment to draw itself in another size.
    if (scale !== cam.z) { if (scale) { still = now + STILL_MS; setTimeout(lay, STILL_MS + 10); } scale = cam.z; }
    const calm = now >= still && !document.querySelector('.popup-scrim:not([hidden])') && cam.z >= LEAST.scale; const inView = [];
    const windows = []; const cam_ = `${cam.x} ${cam.y}`; if (camAt !== cam_) { if (camAt) movedAt = now; camAt = cam_; }
    for (const view of views.values()) if (held.has(view.id)) { const at = `${view.box.x} ${view.box.y}${pictured(view) ? ` ${view.box.w} ${view.box.h}` : ''}`; if (view.at !== at) { if (view.at && !view.byHand) movedAt = now; view.at = at; view.byHand = false; } }
    const rest = pictures === 'on' ? REST_MS : STILL_MS; const moving = held.size > 0 && (now - movedAt < rest || (pictures === 'on' && down > 0 && movedAt > down)); if (moving) { clearTimeout(settling); settling = setTimeout(lay, rest + 10); }
    for (const view of views.values()) {
      const box = pageBox(view.box, cam, size); if (saved(view.id)?.app.mac) { view.lying = null; if (held.has(view.id)) windows.push({ view, box }); continue; }
      const on = box.x < size.left + size.w && box.x + box.w > size.left && box.y < size.top + size.h && box.y + box.h > size.top && box.w >= LEAST.w && box.h >= LEAST.h;
      if (on && !view.failed) inView.push({ view, box }); view.lying = on ? box : null;
    }
    for (const { view } of inView) if (awake.has(view.id) || awake.size < MOST) awake.set(view.id, now); else { const [oldest] = [...awake].filter(([id]) => id !== using && !inView.some((v) => v.view.id === id)).sort((a, b) => a[1] - b[1]); if (oldest) { awake.delete(oldest[0]); awake.set(view.id, now); } }
    while (awake.size > MOST) { const [oldest] = [...awake].filter(([id]) => id !== using).sort((a, b) => a[1] - b[1]); awake.delete(oldest[0]); }
    const floating = calm && (inView.length || (windows.length && !moving)) ? [...document.querySelectorAll(OVER)].map(roundBox) : [];
    const covering = (view) => [...ctx.items.views.values()].filter((v) => v !== view && v.z > view.z && v.type !== 'arrow' && v.type !== 'ink').map((v) => ({ x: size.left + cam.x + v.box.x * cam.z, y: size.top + cam.y + v.box.y * cam.z, w: v.box.w * cam.z, h: v.box.h * cam.z, r: 8 }));
    const apps = [...awake.keys()].filter((id) => views.has(id)).map((id) => {
      const view = views.get(id); const box = view.lying; const visible = Boolean(calm && box && !view.failed); const base = { id, url: view.url, show: visible, use: visible && using === id }; if (!visible) return base;
      const above = covering(view); return { ...base, x: Math.round(box.x * 2) / 2, y: Math.round(box.y * 2) / 2, w: Math.round(box.w * 2) / 2, h: Math.round(box.h * 2) / 2, z: Number(cam.z.toFixed(3)), holes: holesIn(box, [...floating, ...above]) };
    });
    for (const { view, box } of windows) {
      const { mac: name, url } = saved(view.id).app; view.near = box.x < size.left + size.w && box.x + box.w > size.left && box.y < size.top + size.h && box.y + box.h > size.top;
      // A picture moves along with its card better than any window can. The window comes back once all lies still.
      if (pictured(view) && (moving || !calm)) { if (!view.asked) { view.asked = true; send({ do: 'shot', id: view.id }); } view.shows = false; live(view, false); apps.push({ id: view.id, mac: name, ...(url && { url }), show: false }); continue; }
      if (moving && calm) { // nothing is measured then
        live(view, false);
        if (!view.lies || view.lies.z !== cam.z || !view.near) { apps.push({ id: view.id, mac: name, ...(url && { url }), show: false }); continue; }
        apps.push({ id: view.id, mac: name, ...(url && { url }), show: true, moving: true, ...carried(box, view.lies, cam.z) }); continue;
      }
      view.asked = false; const free = calm && cam.z >= HELD.scale ? (pictures === 'on' ? wholeOf : freeOf)(box, [...floating, ...covering(view)], { x: size.left, y: size.top, w: size.w, h: size.h }) : null; const { profile } = client.settings.browsers?.use === name ? client.settings.browsers : {};
      view.shows = Boolean(free); if (!free) live(view, false); if (calm) view.lies = free && { dx: free.x - box.x, dy: free.y - box.y, w: free.w, h: free.h, z: cam.z };
      apps.push({ id: view.id, mac: name, ...(url && { url }), ...(url && profile && { profile }), show: Boolean(free), ...free });
    }
    for (const view of views.values()) { if (saved(view.id)?.app.mac) continue; const asleep = !awake.has(view.id) && Boolean(view.lying); if (view.asleep !== asleep) { view.asleep = asleep; face(view); } }
    const text = JSON.stringify(apps); if (text !== sent) { sent = text; send({ do: 'lay', apps }); }
  }
  const radii = new WeakMap();
  function roundBox(el) { const b = el.getBoundingClientRect(); if (!b.width) return { w: 0, h: 0 }; if (!radii.has(el)) radii.set(el, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0); return { x: b.left, y: b.top, w: b.width, h: b.height, r: radii.get(el) }; }
  let settling = 0; let lookAt = 0;
  function tick() {
    put(); const now = Date.now(); if (document.hidden) return; const all = now - shotAt >= SHOT_MS; if (!all && now - lookAt < LOOK_MS) return; lookAt = now; if (all) shotAt = now;
    for (const app of JSON.parse(sent || '[]')) if (app.mac ? pictures !== 'no' && pictures !== 'ask' && views.get(app.id)?.near && (all || !app.show) && ['there', 'small', 'full'].includes(views.get(app.id).state) : all && app.show) send({ do: 'shot', id: app.id });
  }
  /** The person dragged or resized the window itself: its card goes to where it is now. */
  function follow(view, { x, y, w, h }) {
    const last = view.lies; const it = saved(view.id); if (!last || !it || ![x, y, w, h].every(Number.isFinite)) { sent = ''; lay(); return; } const { cam, size } = ctx.camera; const box = pageBox(view.box, cam, size);
    const patch = { x: Math.round(it.x + (x - box.x - last.dx) / cam.z), y: Math.round(it.y + (y - box.y - last.dy) / cam.z), ...((Math.abs(w - last.w) > 2 || Math.abs(h - last.h) > 2) && { w: Math.round(Math.max(LEAST.w, it.w + (w - last.w) / cam.z)), h: Math.round(Math.max(LEAST.h, it.h + (h - last.h) / cam.z)) }) };
    view.lies = { ...last, w: Math.round(w), h: Math.round(h) }; view.byHand = true; sent = ''; if (!ctx.commit([{ op: 'update', id: view.id, patch }], `Moved ${it.title || it.n}`)) lay();
  }
  client.on('reset', () => { sent = ''; lay(); }); if (mac) addEventListener('resize', lay);

  /** News from the Mac app: what page is open, a picture of it, or why there is none. */
  if (mac) window.manifestApps = (news) => {
    if (news?.type === 'pictures') { if (['on', 'ask', 'no'].includes(news.state) && news.state !== pictures) { pictures = news.state; for (const one of views.values()) if (held.has(one.id)) face(one); } return; }
    const view = views.get(news?.id); if (!view) return;
    if (news.type === 'lies') { if (held.has(view.id)) landed(view, news); return; }
    if (news.type === 'moved') { if (held.has(view.id)) follow(view, news); return; }
    if (news.type === 'window') {
      if (Object.hasOwn(DOORS, news.state) && news.state !== 'away') { view.state = news.state; view.why = String(news.why || '').slice(0, 200); }
      if (/^data:image\/png;base64,[\w+/=]+$/.test(news.icon || '')) { const img = make('img', 'app-icon'); img.src = news.icon; img.alt = ''; view.globe.replaceChildren(img); } face(view); return;
    }
    if (news.type === 'page') { view.page = { title: String(news.title || '').slice(0, 200), url: String(news.url || ''), back: news.back === true }; view.failed = null; }
    else if (news.type === 'shot' && /^data:image\/jpeg;base64,[\w+/=]+$/.test(news.src)) { view.picture.src = news.src; view.shotAt = Date.now(); if (view.what) sizePicture(view); else view.picture.hidden = false; }
    else if (news.type === 'failed') { view.failed = String(news.why || 'This page did not open').slice(0, 200); view.picture.hidden = true; if (using === view.id) use(view.id, false); lay(); }
    face(view);
  };

  /** Gives a card with sign-ins of its own a window of their own browser in its place. Tells whether it could, and whether they want websites that way. */
  function through(view) {
    const it = saved(view.id); const { sites, browsers } = client.settings; if (!mac || !it?.app.url || it.app.mac || sites !== 'window' || !browsers?.use) return false;
    if (!ctx.commit([{ op: 'update', id: view.id, patch: { app: { mac: browsers.use, url: it.app.url } } }], `${it.title || it.n} now opens through ${browsers.use}`)) return false; hold(view.id); return true;
  }
  /** The page that is open in the card, in their own browser. Where the board cannot start one, the browser it runs in opens it. */
  function out(view, it) { const url = view.page.url || it.app.url; client.openSite({ url, title: it.title }).catch(() => window.open(url, '_blank', 'noopener')); }
  /** A command about one app, done and put into words. */
  function work(what, id) {
    const view = views.get(id); const it = saved(id); if (!view || !it) return { say: 'That app is no longer on the board', tone: 'problem' }; const name = it.title || String(it.n);
    if (it.app.mac) {
      if (!mac) return { say: `${it.app.mac} can lie on the board only in the Manifest app on your Mac`, tone: 'problem' };
      if (what === 'use' || (what === 'out' && it.app.url)) { ctx.show?.([id]); const fresh = !held.has(id); use(id); return { say: fresh ? `Bringing ${name} here` : `You can use ${name} now` }; }
      if (what === 'reload') { hold(id); send({ do: 'reload', id }); return { say: `Looking for the window of ${name} again` }; }
      return { say: what === 'back' ? `Press Back in ${name} itself` : `${name} is in its own window already` };
    }
    if (what === 'out' && through(view)) return { say: `${name} now opens here through ${client.settings.browsers.use}` };
    if (what === 'out') { out(view, it); return { say: `Opened ${name} in your browser` }; }
    if (!mac) return { say: `${name} runs in the Manifest app on your Mac, not in a browser`, tone: 'problem' };
    if (what === 'use') { use(id); return { say: `You can use ${name} now. Press anywhere else on the board when you are done` }; }
    if (what === 'back' && !view.page.back) return { say: `There is no page before this one in ${name}` };
    view.failed = null; awake.set(id, Date.now()); face(view); lay(); send({ do: what, id }); return { say: what === 'back' ? `Went back in ${name}` : `Reloading ${name}` };
  }
  function drop(view) { clearTimeout(view.landing); if (using === view.id) using = null; views.delete(view.id); awake.delete(view.id); held.delete(view.id); lay(); if (!views.size && beat) { clearInterval(beat); beat = 0; } }
  /** How high the head of a card with another app's window is on the screen, and how much of it its own button takes at the right. */
  const headRoom = (id) => { const view = views.get(id); return mac && view && saved(id)?.app.mac ? { h: headOf(view.box, ctx.camera.cam.z), right: 100 } : null; };
  return { build, paint, drop, use, lay, work, headRoom, get using() { return using; }, /** The one they worked in last. */ get latest() { return views.has(latest) ? latest : null; }, runs: Boolean(mac), holds: Boolean(mac) };
}
