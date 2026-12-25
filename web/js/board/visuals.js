// Visuals: small pages Claude drew, each in a sandboxed iframe. This is the only place the board talks to them.
import { icon } from '../shared/icons.js';
import { make } from './items.js';
import { asksOut, canBeLive, gapsIn, isBlank, isLive } from '../shared/ops.js';
import { freshness } from './fresh.js';

const SAY_NOTHING_MS = 8000;
const SAVE_AFTER_MS = 400;
const AGES_MS = 5000; // how often "Checked 20 s ago" is worked out again
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
const when = (at) => (new Date(at).toDateString() === new Date().toDateString() || Date.now() - at < 12 * 3600000 ? clock.format(at) : day.format(at));

export function labelled(className, name, text) {
  const button = make('button', className); button.type = 'button';
  if (name) button.innerHTML = icon(name, 16);
  button.append(make('span', '', text));
  return button;
}

export function createVisuals(ctx) {
  const frames = new Map(); // item id -> view
  const { client } = ctx;
  let using = null;

  const theme = () => { const set = document.documentElement.dataset.theme; return set === 'day' || set === 'night' ? set : matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day'; };

  function build(view) {
    const head = make('div', 'visual-head');
    view.words = make('span', 'visual-title');
    view.problem = make('span', 'visual-problem'); view.problem.setAttribute('role', 'status'); view.problem.hidden = true;
    view.age = make('span', 'visual-age');
    view.fresh = make('span', 'visual-fresh'); view.fresh.hidden = true; view.fresh.append(make('span', 'live-mark'), view.age);
    view.again = labelled('visual-button visual-refresh', 'refresh-cw', 'Refresh'); view.again.hidden = true;
    view.again.addEventListener('click', () => { view.asked = true; client.refresh([view.id]).catch((error) => ctx.say(`Could not refresh: ${error.message}`)); });
    view.stop = labelled('visual-button visual-stop', 'pause', 'Stop'); view.stop.lastChild.append(make('span', 'visual-more', ' checking')); view.stop.hidden = true;
    view.stop.addEventListener('click', () => { ctx.keepChecking(view.id, false); (view.again.hidden ? view.use : view.again).focus({ preventScroll: true }); });
    view.use = labelled('visual-button visual-use', 'mouse-pointer-2', 'Use');
    view.change = labelled('visual-button', 'pencil', 'Change');
    view.use.addEventListener('click', () => use(view.id, using !== view.id));
    view.change.addEventListener('click', () => ctx.onChange?.(ctx.items.saved(view.id)));
    view.stop.title = 'Stop checking'; view.use.title = 'Use'; view.change.title = 'Change'; // A small card shows icons only.
    head.append(view.plate, view.words, view.problem, view.fresh, view.again, view.stop, view.use, view.change);
    const stage = make('div', 'visual-stage');
    view.waiting = make('p', 'visual-waiting', 'Loading this visual');
    view.shield = make('div', 'visual-shield');
    stage.append(view.waiting, view.shield);
    view.stage = stage;
    view.body.append(head, stage);
    frames.set(view.id, view);
  }

  function paint(view, it) {
    const name = it.title || 'Visual';
    view.use.setAttribute('aria-label', `${using === view.id ? 'Done with' : 'Use'} ${it.n || ''} ${name}`);
    view.change.setAttribute('aria-label', `Change ${it.n || ''} ${name}`);
    if (view.frame) view.frame.title = name;
    fresh(view, it);
    if (view.visualId !== it.visualId) { view.visualId = it.visualId; if (view.frame) load(view); return; }
    if (!view.ready || !it.type) return;
    // Something it keeps or reads was changed from outside: an undo, Claude, or the same board in another window.
    const next = {};
    if (!view.unsaved && kept(it) !== view.kept) { next.saved = it.saved ?? null; view.kept = kept(it); }
    if (keys(it) !== view.keys) { next.feeds = feedValues(it); view.keys = keys(it); }
    if (Object.keys(next).length) send(view, { type: 'manifest:data', ...next });
  }

  /* ---- What a mini-app keeps ---- */
  const kept = (it) => JSON.stringify(it?.saved ?? null);
  const keys = (it) => feedsOf(it).map((f) => f.key).join();
  /** Typing sends a change per word; the board is told when it pauses. */
  function keep(view, value) {
    view.unsaved = { value }; view.kept = JSON.stringify(value);
    clearTimeout(view.saving); view.saving = setTimeout(() => flush(view), SAVE_AFTER_MS);
  }
  function flush(view) {
    clearTimeout(view.saving); if (!view.unsaved) return;
    const { value } = view.unsaved; view.unsaved = null;
    if (!client.board.items[view.id]) return;
    const refuse = (error) => send(view, { type: 'manifest:refused', message: `Not saved: ${error.message}` });
    try { client.save(view.id, value).catch(refuse); } catch (error) { refuse(error); }
  }
  window.addEventListener('pagehide', () => { for (const view of frames.values()) flush(view); });

  /* ---- Data from other apps ---- */
  const feedsOf = (it) => it?.feeds || [];
  const valueOf = (feed) => client.feeds[feed.key];
  const appOf = (feed) => valueOf(feed)?.name || client.sources.list.find((s) => s.id === feed.from)?.name || feed.from;
  /** Says in the header how old the data is, and why when it could not be read again. */
  function fresh(view, it) {
    const list = feedsOf(it); view.fresh.hidden = !list.length; view.el.classList.toggle('has-feeds', Boolean(list.length));
    const live = isLive(it); view.stop.hidden = !live; view.again.hidden = !list.length; if (!list.length) return;
    const { text, title, mark, failed, reading, blank } = freshness(list, { valueOf, appOf, when });
    // Every second something can have come in, and mostly nothing here is new. Only what is, is touched.
    if (view.age.textContent !== text) { const [, lead, rest] = text.match(/^(Checked )(.+)$/) || [null, null, text]; view.age.replaceChildren(...(lead ? [make('span', 'visual-lead', lead)] : []), rest); } // A small card leaves out "Checked".
    set(view.fresh, 'title', title); view.fresh.classList.toggle('is-failed', failed);
    if (view.fresh.dataset.live !== (mark || '')) view.fresh.dataset.live = mark || '';
    // What looks by itself needs no Refresh, only what no longer does.
    view.again.hidden = blank || (live && !failed && mark === 'on'); view.again.disabled = reading;
    label(view.again, `Refresh ${it.n || ''} ${it.title || 'Visual'}. ${text}`); label(view.stop, `Stop checking ${it.n || ''} ${it.title || 'Visual'}`);
    if (live && !ages) ages = setInterval(tellAges, AGES_MS);
  }
  const set = (el, what, value) => { if (el[what] !== value) el[what] = value; }; const label = (el, text) => { if (el.getAttribute('aria-label') !== text) el.setAttribute('aria-label', text); };
  let ages = null;
  function tellAges() {
    const live = [...frames.values()].filter((view) => isLive(ctx.items.saved(view.id))); if (!live.length) { clearInterval(ages); ages = null; }
    for (const view of live) fresh(view, ctx.items.saved(view.id));
  }
  client.on('feed', (key) => {
    for (const view of frames.values()) {
      const it = ctx.items.saved(view.id); if (!feedsOf(it).some((f) => f.key === key)) continue;
      fresh(view, it); hand(view, it);
      // Whoever pressed Refresh is told why it did not work, also without pointing at the small words.
      const now = client.feeds[key]; if (!view.asked || !now || now.state === 'loading') continue;
      view.asked = false; if (now.state === 'failed' && now.error) ctx.say(now.error);
    }
  });
  /** A drawing hears of its feeds when there is something new in them, and only while it is near the view. Being looked at again is nothing new. */
  function hand(view, it) {
    if (!view.ready) return;
    if (!view.near) { view.owed = true; return; }
    const feeds = feedValues(it); const told = JSON.stringify(Object.values(feeds).map((f) => [f.key, f.state, f.at, f.error])); view.owed = false;
    if (told !== view.told) { view.told = told; send(view, { type: 'manifest:data', feeds }); }
  }
  const feedValues = (it) => Object.fromEntries(feedsOf(it).map((f) => {
    const value = valueOf(f) || {}; const { data = null, error = null } = value; const again = f.live && value.live && data !== null; // read over and over: the last answer stands meanwhile
    const state = again && value.state === 'loading' ? 'ready' : value.state || (isBlank(f) ? 'blank' : 'loading');
    return [f.name, { key: f.key, state, data, at: (again && value.changedAt) || value.at || null, error, app: appOf(f), asked: gapsIn(f.ask).length > 0 }];
  }));

  /** Loaded the first time it comes near the view, then kept. */
  function near(view, isNear) { if (isNear && (!view.frame || view.stale)) load(view); else if (isNear && view.owed) hand(view, ctx.items.saved(view.id)); }

  function load(view) {
    flush(view); view.ready = false; view.stale = false;
    view.stage.classList.remove('is-ready');
    view.waiting.hidden = false; view.waiting.textContent = 'Loading this visual';
    problem(view, '');
    if (!view.frame) {
      const frame = document.createElement('iframe');
      frame.className = 'visual-frame'; frame.setAttribute('sandbox', 'allow-scripts'); frame.tabIndex = -1;
      frame.title = view.words.textContent || 'Visual';
      view.frame = frame;
    }
    view.frame.src = `/visual/${encodeURIComponent(view.visualId)}?theme=${theme()}`;
    if (!view.frame.isConnected) view.stage.prepend(view.frame);
    clearTimeout(view.timer);
    view.timer = setTimeout(() => { if (!view.ready) view.waiting.textContent = 'This visual did not start. Choose Change and say what it should show.'; }, SAY_NOTHING_MS);
  }

  function problem(view, text) { view.problem.textContent = text; view.problem.title = text; view.problem.hidden = !text; }

  /* ---- The bridge ---- */
  // A sandboxed frame has no origin to name, so messages to it go to '*'. They hold only what the page already shows.
  const send = (view, message) => view.frame?.contentWindow?.postMessage(message, '*');
  // Each drawing is handed the feeds it asked for, and never what another one reads.
  // One that can send typed words to the web is not handed any session, so that nothing private can go along.
  const data = (view) => { const it = ctx.items.saved(view.id); const open = !asksOut(feedsOf(it)); return { type: 'manifest:data', sessions: open ? client.sessions : [], stats: open ? client.stats : null, now: Date.now(), feeds: feedValues(it) }; };

  window.addEventListener('message', (event) => {
    let view = null;
    for (const v of frames.values()) if (v.frame && v.frame.contentWindow === event.source) { view = v; break; }
    const message = event.data;
    if (!view || !message || typeof message !== 'object') return;
    if (message.type === 'manifest:ready') {
      view.ready = true; clearTimeout(view.timer); view.waiting.hidden = true; view.stage.classList.add('is-ready');
      const it = ctx.items.saved(view.id); view.kept = kept(it); view.keys = keys(it); view.told = null;
      send(view, { ...data(view), saved: it?.saved ?? null });
    } else if (message.type === 'manifest:save') {
      if (message.value && typeof message.value === 'object') keep(view, message.value);
    } else if (message.type === 'manifest:ask') {
      const name = String(message.name); const values = message.values && typeof message.values === 'object' ? message.values : {};
      client.ask(view.id, name, values).then(({ key }) => send(view, { type: 'manifest:asked', name, key }), (error) => send(view, { type: 'manifest:refused', name, message: error.message }));
    } else if (message.type === 'manifest:pressed') {
      use(view.id, true); view.frame.focus({ preventScroll: true });
    } else if (message.type === 'manifest:open-session') {
      const id = typeof message.id === 'string' ? message.id : '';
      if (client.session(id)) ctx.onOpen?.({ type: 'session', sessionId: id });
    } else if (message.type === 'manifest:size') {
      const it = ctx.items.saved(view.id); if (isLive(it) && message.h <= view.frame.offsetHeight) return; // a live list gets longer and shorter, and the card would go up and down with it
      if ((feedsOf(it).length || it?.saved) && Number.isFinite(message.h)) client.needsHeight(view.id, view.visualId, message.h).catch(() => {}); // it scrolls instead
    } else if (message.type === 'manifest:error') {
      // One that fails in a timer says so many times a second. Once is enough.
      if (view.failing !== view.visualId) client.report(view.id, view.visualId, { message: String(message.message || '').slice(0, 300), blank: message.blank === true }).catch(() => {});
      view.failing = view.visualId; problem(view, `Problem: ${String(message.message || 'the visual stopped').slice(0, 160)}`);
    }
  });

  let sentAt = 0; let timer = null;
  function push() { timer = null; sentAt = Date.now(); for (const view of frames.values()) { if (view.ready) send(view, data(view)); fresh(view, ctx.items.saved(view.id)); } }
  client.on('sessions', () => { if (!timer) timer = setTimeout(push, Math.max(0, 1000 - (Date.now() - sentAt))); });

  let shown = theme();
  function retheme() {
    const now = theme(); if (now === shown) return; shown = now;
    for (const view of frames.values()) { if (!view.frame) continue; if (view.near) load(view); else view.stale = true; }
  }
  window.addEventListener('manifest-theme', retheme);
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', retheme);

  /* ---- Use and Done ---- */
  function use(id, on = true) {
    if (using && (!on || using !== id)) {
      const view = frames.get(using); using = null;
      if (view) { view.el.classList.remove('is-using'); view.use.querySelector('span').textContent = 'Use'; paint(view, ctx.items.saved(view.id) || {}); if (view.frame) view.frame.tabIndex = -1; }
    }
    if (!on || using === id) return;
    const view = frames.get(id); if (!view) return;
    using = id;
    view.el.classList.add('is-using'); view.use.querySelector('span').textContent = 'Done'; paint(view, ctx.items.saved(id));
    if (view.frame) view.frame.tabIndex = 0;
    ctx.say(`Using ${ctx.items.saved(id).n || 'this visual'}. Press Done to move it again.`);
  }
  // Anywhere outside the visual puts the shield back.
  document.addEventListener('pointerdown', (event) => { if (using && !frames.get(using)?.el.contains(event.target)) use(using, false); }, true);

  /** A plain click on a drawing nobody is using: when a control is under it, it works at once. */
  function press(id, event) {
    const view = frames.get(id); if (!view?.ready || using === id) return;
    const box = view.frame.getBoundingClientRect(); const scale = box.width / view.frame.offsetWidth || 1;
    send(view, { type: 'manifest:press', x: (event.clientX - box.left) / scale, y: (event.clientY - box.top) / scale });
  }

  function drop(view) { clearTimeout(view.timer); clearTimeout(view.saving); if (using === view.id) using = null; frames.delete(view.id); }

  return { build, paint, near, drop, use, press, get using() { return using; } };
}
