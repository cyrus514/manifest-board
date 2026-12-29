// Apps: a website that runs in a card. The page itself is a web view of the Mac app (app/Apps.swift) lying over the card, because most sites let nobody
// put them into a page. This file tells it where every card lies, how large it is and what covers it. In an ordinary browser a card has only the way there.
// A card can also hold a window of another app of this Mac (app/Windows.swift): the real one. It lies hidden beneath the board and keeps one size, and the card
// shows a live picture of it (web/js/board/live.js), so what is seen always has the card's own place and size. While the person uses it, the Mac app lets the
// pointer and the keys through to the window itself. All that is said here is how large the window has to be, and where its picture lies while it is in use.
import { icon } from '../shared/icons.js';
import { hostOf } from '../shared/sites.js';
import { make } from './items.js';
import { SHOT_W, cardOf, createLive, hangingOn, insideOf, pictureBox } from './live.js';
import { labelled } from './visuals.js';

const HEAD = 42; // as in board.css
const MOST = 8; // that run at the same time. The one not looked at for longest makes room
const LEAST = { scale: 0.3, w: 200, h: 120 }; // smaller than this on the screen, a picture of the page does
const EVERY_MS = 120; const SHOT_MS = 6000; const STILL_MS = 180;
const SEEN = 60; // a window whose picture is narrower than this on the screen needs none
const SETTLE_MS = 150; // a card that is being made larger tells its window once that is over
const HAND = '<svg viewBox="0 0 24 24" width="30" height="30"><path d="M4 2.5 20 12l-7.2 1.6L9 20.5z" fill="var(--color-accent)" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>';
const WORKED_MS = 1500; // an app can come to the front a moment after the last step
const SAID_MS = 15_000; // so long the head of a card says what was done in it
const OVER = '.glass, .offline, .board-bar'; // what floats over the board
const boards = new Set();
/** While the board listens nothing else may be heard. */
export const quietApps = (on) => { for (const hush of boards) hush(on); };

/** What lies over a card's page, in the page's own corner: [x, y, w, h, radius]. */
export function holesIn(page, covers, over = []) {
  // What hangs on its window reaches over its edge, and the pointer goes to it there as well.
  const on = [page, ...over.map((o) => ({ x: page.x + o.x * page.w, y: page.y + o.y * page.h, w: o.w * page.w, h: o.h * page.h }))];
  return covers.filter((c) => c.w > 0 && c.h > 0 && on.some((p) => c.x < p.x + p.w && c.x + c.w > p.x && c.y < p.y + p.h && c.y + c.h > p.y))
    .map((c) => [c.x - page.x, c.y - page.y, c.w, c.h, Math.min(c.r || 0, c.w / 2, c.h / 2)].map((v) => Math.round(v * 2) / 2)).slice(0, 40);
}
/** The part of a card under its head, on the screen. The head grows when the board is far away, as `--grow` does in the styles. */
const headOf = (box, z) => HEAD * Math.max(1, Math.min(1 / z, (box.h * 0.33) / HEAD)) * z;
export function pageBox(box, cam, size) {
  const { z } = cam; const head = headOf(box, z);
  return { x: size.left + cam.x + (box.x + 1) * z, y: size.top + cam.y + box.y * z + head, w: (box.w - 2) * z, h: box.h * z - head - z };
}

export function createApps(ctx) {
  const views = new Map(); const { client } = ctx; const mac = window.webkit?.messageHandlers?.apps; const awake = new Map(); // id -> when it was last seen
  const held = new Set(); // cards whose window was asked for since the page was loaded. Nothing is started or moved by itself
  let pictures = null; // 'on' or 'ask': whether the Mac lets the board have pictures of these windows. Without them there is nothing to see
  let movedAt = 0; let camAt = ''; let using = null; let latest = null; let queued = false; let sent = '[]'; let scale = 0; let still = 0; let beat = 0; let shotAt = 0; let down = 0;
  const saved = (id) => ctx.items.saved(id); const send = (message) => { try { mac?.postMessage(message); } catch { /* the window is closing */ } };
  boards.add((on) => send({ do: 'quiet', on }));

  /** What the board is doing in this app right now, or has just done. */
  const doing = (id) => { const w = client.working.findLast((one) => one.item === id); return !w || (w.endedAt && Date.now() - w.endedAt > SAID_MS) ? '' : w.state === 'asking' ? 'Asks you something below' : w.say; };
  /** Whether the board works in this app now. Such an app may bring itself to the front, and the Mac app keeps it beneath the board then. */
  const worksIn = (id) => client.working.some((w) => w.item === id && w.state !== 'waiting' && (!w.endedAt || Date.now() - w.endedAt < WORKED_MS));
  /* ---- The board's own pointer: it goes over the picture to what the board is about to press. The person's stays where it is. ---- */
  client.on('hand', ({ item, at, does, back }) => {
    if (back) { if (views.has(item)) send({ do: 'behind', id: item }); return; }
    const hand = views.get(item)?.hand; if (!hand) return; if (!at) { hand.classList.remove('is-there', 'is-pressing'); return; } const [x, y, w, h] = at; const place = () => { hand.style.left = `${(x + w / 2) * 100}%`; hand.style.top = `${(y + h / 2) * 100}%`; };
    if (!hand.classList.contains('is-there')) { hand.style.transition = 'none'; place(); hand.getBoundingClientRect(); hand.style.transition = ''; hand.classList.add('is-there'); } else place(); // it appears where it is needed, and glides from then on
    hand.classList.remove('is-pressing'); if (does !== 'scroll') { hand.getBoundingClientRect(); hand.classList.add('is-pressing'); }
  });
  // Whoever works in an app wants to see it. A page without the picture says so at once.
  client.on('shot', async ({ key, id }) => { if (!mac || !views.has(id)) return; const view = views.get(id); lay(); client.shot({ key, ...(pictures === 'ask' && isWindow(id) ? { why: 'not allowed' } : await live.shot(id, view.over, view.px * 0.9).catch(() => null)) }).catch(() => {}); });
  // The board works in exactly the window that lies on the card, never in another one of the same app. Is there none, it is fetched: they want something done in it.
  client.on('place', ({ key, id, bring, front }) => {
    const view = views.get(id); if (!mac || !view || !isWindow(id)) return; if (bring) fetch(view); if (front) send({ do: 'front', id });
    client.place({ key, state: !held.has(id) ? 'away' : view.state || 'opening', number: view.number || null, why: view.why }).catch(() => {});
  });
  client.on('hands', () => { if (using && isWindow(using) && client.working.some((w) => w.item === using && !w.endedAt)) use(using, false); for (const w of client.working) { const view = views.get(w.item); if (!view || !saved(w.item)) continue; face(view); lay(); if (w.endedAt) setTimeout(lay, WORKED_MS + 50); if (w.endedAt) setTimeout(() => { if (views.get(w.item) === view && saved(w.item)) face(view); }, SAID_MS + 100); } });
  const isWindow = (id) => Boolean(saved(id)?.app.mac); const live = createLive({ busy: () => Date.now() - movedAt < STILL_MS });
  for (const [name, on] of [['pointerdown', true], ['pointermove', null], ['pointerup', false], ['pointercancel', false]]) if (mac) addEventListener(name, (event) => { const now = on ?? event.buttons > 0; if (now === Boolean(down)) return; down = now ? Date.now() : 0; if (!now) lay(); }, { capture: true, passive: true });

  /* ---- The card ---- */
  function build(view) {
    const head = make('div', 'visual-head'); view.words = make('span', 'visual-title'); view.by = make('span', 'video-by');
    view.back = labelled('visual-button app-back', 'arrow-left', 'Back'); view.again = labelled('visual-button app-again', 'refresh-cw', 'Reload');
    view.out = make('a', 'visual-button app-out'); view.out.target = '_blank'; view.out.rel = 'noopener noreferrer'; view.out.innerHTML = icon('external-link', 16); view.out.append(make('span', '', 'Browser'));
    view.use = labelled('visual-button visual-use', 'mouse-pointer-2', 'Use'); head.append(view.plate, view.words, view.by, view.back, view.again, view.out, view.use);
    const stage = make('div', 'app-stage'); view.picture = make('img', 'app-picture'); view.picture.alt = ''; view.picture.draggable = false; view.picture.hidden = true; view.live = make('canvas', 'app-live'); view.live.hidden = true;
    view.cover = make('div', 'app-cover'); const globe = make('span', 'app-globe'); globe.innerHTML = icon('globe', 32); view.note = make('p', 'app-note'); view.note.setAttribute('role', 'status');
    view.doors = make('div', 'app-doors'); view.retry = labelled('btn', 'refresh-cw', 'Try again'); view.away = make('a', 'btn'); view.away.target = '_blank'; view.away.rel = 'noopener noreferrer'; view.away.innerHTML = icon('external-link', 16); view.away.append(make('span', '', 'Open in your browser'));
    view.doors.append(view.retry, view.away); view.cover.append(globe, view.note, view.doors); view.shield = make('div', 'app-shield'); view.hand = make('div', 'app-hand'); view.hand.innerHTML = HAND; view.hand.setAttribute('aria-hidden', 'true'); stage.append(view.picture, view.live, view.shield, view.hand, view.cover); view.over = []; view.above = make('div', 'app-above'); view.above.setAttribute('aria-hidden', 'true'); view.body.append(head, stage); view.body.after(view.above);
    view.page = {}; view.back.addEventListener('click', () => work('back', view.id)); view.again.addEventListener('click', () => work('reload', view.id)); view.retry.addEventListener('click', () => work('reload', view.id));
    view.fit = (it) => fitOf(view, it); view.leftAt = 0; view.use.addEventListener('click', () => use(view.id, using !== view.id && Date.now() - view.leftAt > 700)); // a press here ends the use of a window by itself
    view.out.addEventListener('click', (event) => { if (through(view)) event.preventDefault(); });
    // One press on the page starts using it. A drag that ends there moved the card, and is none.
    let from = null; view.shield.addEventListener('pointerdown', (event) => { from = [event.clientX, event.clientY]; });
    view.shield.addEventListener('click', (event) => { const press = from && Math.hypot(event.clientX - from[0], event.clientY - from[1]) < 4; from = null; if (!press || ctx.tool !== 'select' || event.shiftKey || event.altKey) return;
      use(view.id); if (using === view.id && isWindow(view.id)) { put(); send({ do: 'press', id: view.id }); } }); // the same press goes on to the window
        view.door = labelled('btn btn--primary', 'app-window', 'Bring it here'); view.doors.prepend(view.door); view.door.addEventListener('click', () => { const how = doorOf(view); if (how?.send) { hold(view.id); send({ do: how.send, id: view.id }); } else use(view.id); }); view.globe = globe;
    views.set(view.id, view); if (mac && !beat) beat = setInterval(tick, EVERY_MS); lay();
  }
  const say = (el, text) => { if (el.textContent !== text) el.textContent = text; }; const show = (el, on) => { if (el.hidden === on) el.hidden = !on; };
  /** What a card says about the window it holds, and what its button does. Without `send` the button asks for the window. */
  const DOORS = {
    away: { say: (name, why, through) => (through ? `${name} opens here through ${through}, where you are signed in` : `${name} opens in its own window. The board can hold that window here`), door: 'Bring it here' }, opening: { say: (name) => `Opening ${name}` },
    asks: { say: () => 'Your Mac asks whether Manifest may move windows. Press Allow, then Open System Settings, and switch on Manifest Windows. Is it on already? Press Allow and switch it on once more', door: 'Allow', send: 'allow' },
    there: { say: (name) => `Opening ${name}` }, gone: { say: (name, why) => why || `${name} was closed`, door: 'Open it again', send: 'reload' },
    blind: { say: (name) => `Your Mac asks whether the board may show ${name} here. Press Allow, then switch on Manifest Windows in the list that opens. macOS calls it screen recording; the picture stays on this board`, door: 'Allow', send: 'pictures' },
    stopped: { say: (name) => `The picture of ${name} was switched off in the menu bar`, door: 'Show it again', send: 'reload' }, full: { say: () => 'While the board fills the whole screen, no other window can lie on it', door: 'Leave full screen', send: 'window' },
    failed: { say: (name, why) => why || `${name} did not open`, door: 'Try again', send: 'reload' },
  };
  /** The real window lies in front of the board, because they went to that app by themselves. Its picture beneath it would look like a second window. */
  const IN_FRONT = { say: (name) => `${name} is open in front of the board. Press the board to have it back here` };
  const doorOf = (view) => (view.front && held.has(view.id) && view.state === 'there') ? IN_FRONT : DOORS[!held.has(view.id) ? 'away' : view.state === 'there' && pictures === 'ask' ? 'blind' : view.state || 'opening'];
  function faceOfWindow(view, it) {
    const app = it.app.mac; const name = `${it.n || ''} ${it.title || app}`.trim(); const how = doorOf(view); const inUse = using === view.id; if (!view.editing) say(view.words, it.title || app); say(view.by, doing(view.id) || (it.app.url ? `${hostOf(it.app.url)}, in ${app}` : app === it.title ? 'On your Mac' : app));
    for (const el of [view.back, view.again, view.out, view.retry, view.away]) show(el, false); show(view.use, Boolean(mac) && held.has(view.id) && view.state === 'there'); say(view.use.lastChild, inUse ? 'Done' : 'Use'); view.use.setAttribute('aria-label', `${inUse ? 'Stop using' : 'Use'} ${name}`);
    const shown = held.has(view.id) && view.state === 'there' && pictures !== 'ask' && Boolean(view.frames) && !view.front; show(view.picture, false); show(view.live, shown); show(view.above, shown);
    say(view.note, mac ? how.say(it.app.url ? it.title || app : app, view.why, it.app.url && app) : `${app} is an app on a Mac. The Manifest app there can hold its window here`); show(view.cover, !shown); show(view.door, Boolean(mac && how.door)); if (how.door) say(view.door.lastChild, how === DOORS.away && it.app.url ? 'Open it here' : how.door);
    view.el.classList.toggle('is-using', inUse); view.el.classList.toggle('is-window', true);
  }
  /** Asks for the window of a card. The rest goes by where the card lies. */
  function hold(id) { if (held.has(id)) return; const view = views.get(id); if (!view) return; held.add(id); view.state = 'opening'; view.why = ''; face(view); lay(); }
  /** The window of a card that was closed or did not come is asked for once more. */
  function fetch(view) { if (!held.has(view.id)) hold(view.id); else if (['gone', 'failed'].includes(view.state)) { view.state = 'opening'; view.why = ''; face(view); send({ do: 'reload', id: view.id }); } }
  function paint(view, it) {
    if (it.app.mac) {
      const what = `${it.app.mac} ${it.app.url || ''}`; if (view.what !== what) { if (view.what) { held.delete(view.id); view.state = ''; if (using === view.id) using = null; } view.what = what; bare(view); } // "no, the app": another window belongs here now
      awake.delete(view.id); faceOfWindow(view, it); lay(); return;
    }
    view.what = '';
    held.delete(view.id); bare(view); view.el.classList.remove('is-window'); show(view.live, false); show(view.door, false);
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
    if (isWindow(id)) {
      if (!mac) return false; const view = views.get(id); if (!on) { if (using === id) { using = null; face(view); lay(); } return true; }
      if (!held.has(id)) { hold(id); return true; } if (view.state !== 'there' || !view.frames || using === id) return true;
      if (using) use(using, false); using = id; if (ctx.tool !== 'select') ctx.setTool('select'); face(view); lay(); return true;
    }
    const was = views.get(using); if (was && (!on || using !== id)) { using = null; face(was); if (!isWindow(was.id)) send({ do: 'shot', id: was.id }); }
    const view = views.get(id); if (!on || !view || !mac) { lay(); return Boolean(view); } if (using !== id) { using = id; awake.set(id, Date.now()); if (ctx.tool !== 'select') ctx.setTool('select'); face(view); } lay(); return true;
  }
  document.addEventListener('pointerdown', (event) => { if (using && !views.get(using)?.el.contains(event.target)) use(using, false); }, true);

  /** What hangs on its window now. Each has a picture of its own at its own place, also beyond the edge of the card. */
  function hang(view, list) {
    const now = hangingOn(view.real, list); const was = view.over; view.over = now.map((at) => { const old = was.find((o) => o.n === at.n); const o = old || { n: at.n, id: `${view.id}.${at.n}`, canvas: make('canvas') }; if (!old) o.canvas.hidden = true; o.at = at; o.canvas.style.cssText = `left:${at.x * 100}%;top:${at.y * 100}%;width:${at.w * 100}%;height:${at.h * 100}%`; return o; });
    for (const o of was) if (!view.over.includes(o)) { live.stop(o.id); o.canvas.remove(); } view.over.forEach((o, i) => { if (view.above.children[i] !== o.canvas) view.above.insertBefore(o.canvas, view.above.children[i] || null); });
  }
  const unhang = (view) => { for (const o of view.over) { live.stop(o.id); o.canvas.remove(); } view.over = []; };
  /** Nothing is known about its window any more. */
  function bare(view) { unhang(view); view.front = false; live.stop(view.id); view.number = null; view.real = null; view.size = null; view.frames = 0; view.px = 0; }
  /** The size a card has on the board: exactly that of its window, also when the app did not get as small as the card. While its size is being changed it is the person's. */
  function fitOf(view, it) { const { real } = view; if (!real || !it.app.mac) return null; const size = insideOf(it); return size.w === real.for.w && size.h === real.for.h ? cardOf(it, real) : null; }
  /** The window is this large now. */
  function sized(view, { w, h, for: told }) { if (!(w >= 40) || !(h >= 40) || !(told?.w >= 1) || !(told.h >= 1)) return; const { real } = view; if (real && real.w === w && real.h === h && real.for.w === told.w && real.for.h === told.h) return; view.real = { w, h, for: { w: told.w, h: told.h } }; ctx.repaint([view.id]); lay(); }

  /* ---- Where the pages lie ---- */
  function lay() { if (!mac || queued) return; queued = true; queueMicrotask(() => { queued = false; put(); }); }
  function put() {
    if (!client.ready || !ctx.camera) return; const { cam, size } = ctx.camera; const now = Date.now();
    // While the board zooms the pages are pictures: a page takes a moment to draw itself in another size.
    if (scale !== cam.z) { if (scale) { still = now + STILL_MS; setTimeout(lay, STILL_MS + 10); } scale = cam.z; }
    const calm = now >= still && !document.querySelector('.popup-scrim:not([hidden])') && cam.z >= LEAST.scale; const inView = [];
    const windows = []; const cam_ = `${cam.x} ${cam.y} ${cam.z}`; if (camAt !== cam_) { if (camAt) movedAt = now; camAt = cam_; }
    for (const view of views.values()) if (held.has(view.id)) { const at = `${view.box.x} ${view.box.y} ${view.box.w} ${view.box.h}`; if (view.at !== at) { if (view.at) movedAt = now; view.at = at; } }
    const moving = now - movedAt < STILL_MS; if (moving && held.size) { clearTimeout(settling); settling = setTimeout(lay, STILL_MS + 10); }
    for (const view of views.values()) {
      const box = pageBox(view.box, cam, size); if (saved(view.id)?.app.mac) { view.lying = null; if (held.has(view.id)) windows.push(view); else { live.stop(view.id); unhang(view); } continue; }
      const on = box.x < size.left + size.w && box.x + box.w > size.left && box.y < size.top + size.h && box.y + box.h > size.top && box.w >= LEAST.w && box.h >= LEAST.h;
      if (on && !view.failed) inView.push({ view, box }); view.lying = on ? box : null;
    }
    for (const { view } of inView) if (awake.has(view.id) || awake.size < MOST) awake.set(view.id, now); else { const [oldest] = [...awake].filter(([id]) => id !== using && !inView.some((v) => v.view.id === id)).sort((a, b) => a[1] - b[1]); if (oldest) { awake.delete(oldest[0]); awake.set(view.id, now); } }
    while (awake.size > MOST) { const [oldest] = [...awake].filter(([id]) => id !== using).sort((a, b) => a[1] - b[1]); awake.delete(oldest[0]); }
    const used = isWindow(using) && views.get(using); const open = used && Boolean(document.querySelector('.popup-scrim:not([hidden])')); if (open) { using = null; face(used); }
    const floating = (calm && inView.length) || (used && !open) ? [...document.querySelectorAll(OVER)].map(roundBox) : [];
    const covering = (view) => [...ctx.items.views.values()].filter((v) => v !== view && v.z > view.z && v.type !== 'arrow' && v.type !== 'ink').map((v) => ({ x: size.left + cam.x + v.box.x * cam.z, y: size.top + cam.y + v.box.y * cam.z, w: v.box.w * cam.z, h: v.box.h * cam.z, r: 8 }));
    const apps = [...awake.keys()].filter((id) => views.has(id)).map((id) => {
      const view = views.get(id); const box = view.lying; const visible = Boolean(calm && box && !view.failed); const base = { id, url: view.url, show: visible, use: visible && using === id }; if (!visible) return base;
      const above = covering(view); return { ...base, x: Math.round(box.x * 2) / 2, y: Math.round(box.y * 2) / 2, w: Math.round(box.w * 2) / 2, h: Math.round(box.h * 2) / 2, z: Number(cam.z.toFixed(3)), holes: holesIn(box, [...floating, ...above]) };
    });
    for (const view of windows) {
      const { mac: name, url } = saved(view.id).app; const { profile } = client.settings.browsers?.use === name ? client.settings.browsers : {}; const it = ctx.items.item(view.id); const box = pictureBox(view.box, cam, size);
      // Its size is the card's own, never what it looks like from far or near. A card in the person's hand is waited for.
      const want = insideOf(it); if (!view.size) view.size = want; else if (want.w !== view.size.w || want.h !== view.size.h) { if (view.want?.w !== want.w || view.want?.h !== want.h) { view.want = want; view.wantAt = now; } if (!down && now - view.wantAt >= SETTLE_MS) view.size = want; else { clearTimeout(view.settles); view.settles = setTimeout(lay, SETTLE_MS + 10); } }
      const seen = !document.hidden && box.w >= SEEN && box.x < size.left + size.w && box.x + box.w > size.left && box.y < size.top + size.h && box.y + box.h > size.top;
      // Whoever works in it has to see it, also when its card is out of view or tiny.
      const works = worksIn(view.id) && !document.hidden; const sees = seen || works; const sharpest = Math.ceil((view.real?.w || view.size.w) * devicePixelRatio);
      if (!moving || !view.px) view.px = Math.min(Math.ceil((box.w * devicePixelRatio) / 64) * 64, sharpest); if (works) view.px = Math.max(view.px, Math.min(SHOT_W, sharpest)); // as sharp as it is seen, and no sharper
      if (sees && pictures !== 'ask' && view.state === 'there') live.start(view.id, view.live, () => { view.frames += 1; if (view.frames === 1) face(view); }); else live.stop(view.id); for (const o of view.over) if (live.runs(view.id)) live.start(o.id, o.canvas, () => { o.canvas.hidden = false; }); else live.stop(o.id);
      const inUse = using === view.id && seen; if (using === view.id && !seen) { using = null; face(view); }
      apps.push({ id: view.id, mac: name, ...(url && { url }), ...(url && profile && { profile }), show: sees, w: view.size.w, h: view.size.h, px: view.px, ...(worksIn(view.id) && { works: true }), ...(inUse && { use: true, at: [box.x, box.y, box.w, box.h].map((v) => Math.round(v * 100) / 100), holes: holesIn(box, [...floating, ...covering(view)], view.over.map((o) => o.at)) }) });
    }
    for (const view of views.values()) { if (saved(view.id)?.app.mac) continue; const asleep = !awake.has(view.id) && Boolean(view.lying); if (view.asleep !== asleep) { view.asleep = asleep; face(view); } }
    const text = JSON.stringify(apps); if (text !== sent) { sent = text; send({ do: 'lay', apps }); }
  }
  const radii = new WeakMap();
  function roundBox(el) { const b = el.getBoundingClientRect(); if (!b.width) return { w: 0, h: 0 }; if (!radii.has(el)) radii.set(el, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0); return { x: b.left, y: b.top, w: b.width, h: b.height, r: radii.get(el) }; }
  let settling = 0;
  function tick() {
    put(); const now = Date.now(); if (document.hidden || now - shotAt < SHOT_MS) return; shotAt = now; for (const app of JSON.parse(sent || '[]')) if (!app.mac && app.show) send({ do: 'shot', id: app.id });
  }
  /** The person takes the window itself by its upper edge, or by a corner. Its card goes along with it, and keeps the size it is let go with. */
  function follow(view, { dx, dy, w, h }, done) {
    const it = saved(view.id); if (!it || !view.real || ![dx, dy, w, h].every(Number.isFinite)) return; const { scale } = cardOf(it, view.real); const at = { x: Math.round(it.x + dx * scale), y: Math.round(it.y + dy * scale) };
    if (!done) { ctx.previews.set(view.id, at); ctx.repaint([view.id]); return; } ctx.previews.delete(view.id); const other = Math.abs(w - view.real.w) > 2 || Math.abs(h - view.real.h) > 2; if (!other && at.x === it.x && at.y === it.y) { ctx.repaint([view.id]); return; }
    const patch = { ...at, ...(other && { w: Math.round(Math.max(LEAST.w, w * scale + 2)), h: Math.round(Math.max(LEAST.h, h * scale + HEAD + 2)) }) }; ctx.commit([{ op: 'update', id: view.id, patch }], `${other ? 'Resized' : 'Moved'} ${it.title || it.n}`, { quiet: true });
  }
  client.on('reset', () => { sent = ''; lay(); }); if (mac) { addEventListener('resize', lay); document.addEventListener('visibilitychange', lay); }

  /** News from the Mac app: what page is open, a picture of it, or why there is none. */
  if (mac) window.manifestApps = (news) => {
    if (news?.type === 'pictures') { if (['on', 'ask'].includes(news.state) && news.state !== pictures) { pictures = news.state; for (const one of views.values()) if (held.has(one.id)) face(one); lay(); } return; }
    if (news?.type === 'live') { live.from(String(news.from)); lay(); return; }
    const view = views.get(news?.id); if (!view) return;
    if (news.type === 'lies') { if (held.has(view.id)) sized(view, news); return; }
    if (news.type === 'left') { if (using === view.id) { using = null; view.leftAt = Date.now(); face(view); lay(); } return; }
    if (news.type === 'over') { if (held.has(view.id) && view.state === 'there') { hang(view, news.list); lay(); put(); } return; }
    if (news.type === 'front') { if (view.front !== (news.on === true)) { view.front = news.on === true; if (held.has(view.id)) face(view); } return; }
    if (news.type === 'moved') { if (held.has(view.id)) follow(view, news, news.done === true); return; }
    if (news.type === 'window') {
      if (Object.hasOwn(DOORS, news.state) && news.state !== 'away') { view.state = news.state; view.why = String(news.why || '').slice(0, 200); view.number = view.state === 'there' && news.number > 0 ? Math.round(news.number) : null; client.place({ id: view.id, state: view.state, number: view.number, why: view.why }).catch(() => {}); if (view.state !== 'there') { view.frames = 0; view.front = false; unhang(view); if (using === view.id) using = null; } lay(); }
      if (/^data:image\/png;base64,[\w+/=]+$/.test(news.icon || '')) { const img = make('img', 'app-icon'); img.src = news.icon; img.alt = ''; view.globe.replaceChildren(img); } face(view); return;
    }
    if (news.type === 'page') { view.page = { title: String(news.title || '').slice(0, 200), url: String(news.url || ''), back: news.back === true }; view.failed = null; }
    else if (news.type === 'shot' && /^data:image\/jpeg;base64,[\w+/=]+$/.test(news.src)) { if (view.what) return; view.picture.src = news.src; view.picture.hidden = false; }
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
  function drop(view) { unhang(view); live.stop(view.id); if (using === view.id) using = null; views.delete(view.id); awake.delete(view.id); held.delete(view.id); lay(); if (!views.size && beat) { clearInterval(beat); beat = 0; } }
  /** How high the head of a card with another app's window is on the screen, and how much of it its own button takes at the right. */
  const headRoom = (id) => { const view = views.get(id); return mac && view && saved(id)?.app.mac ? { h: HEAD * ctx.camera.cam.z, right: 100 } : null; };
  send({ do: 'live' }); // where the pictures of windows come from
  return { build, paint, drop, use, lay, work, headRoom, get using() { return using; }, /** The one they worked in last. */ get latest() { return views.has(latest) ? latest : null; }, runs: Boolean(mac), holds: Boolean(mac) };
}
