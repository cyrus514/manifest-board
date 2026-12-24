// Visuals: small pages Claude drew, each in a sandboxed iframe. This is the only place the board talks to them.
import { icon } from '../shared/icons.js';
import { make } from './items.js';

const SAY_NOTHING_MS = 8000;
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
const when = (at) => (new Date(at).toDateString() === new Date().toDateString() ? clock.format(at) : day.format(at));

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
    view.fresh = make('span', 'visual-fresh'); view.fresh.hidden = true;
    view.again = labelled('visual-button visual-refresh', 'refresh-cw', 'Refresh'); view.again.hidden = true;
    view.again.addEventListener('click', () => { client.refresh([view.id]).catch((error) => ctx.say(`Could not refresh: ${error.message}`)); });
    view.use = labelled('visual-button visual-use', 'mouse-pointer-2', 'Use');
    view.change = labelled('visual-button', 'pencil', 'Change');
    view.use.addEventListener('click', () => use(view.id, using !== view.id));
    view.change.addEventListener('click', () => ctx.onChange?.(ctx.items.saved(view.id)));
    head.append(view.plate, view.words, view.problem, view.fresh, view.again, view.use, view.change);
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
    if (view.visualId !== it.visualId) { view.visualId = it.visualId; if (view.frame) load(view); }
  }

  /* ---- Data from other apps ---- */
  const feedsOf = (it) => it?.feeds || [];
  const valueOf = (feed) => client.feeds[feed.key];
  const appOf = (feed) => valueOf(feed)?.name || client.sources.list.find((s) => s.id === feed.from)?.name || feed.from;
  /** Says in the header how old the data is, and why when it could not be read again. */
  function fresh(view, it) {
    const list = feedsOf(it); view.again.hidden = view.fresh.hidden = !list.length; view.el.classList.toggle('has-feeds', Boolean(list.length));
    if (!list.length) return;
    const reading = list.filter((f) => !valueOf(f) || valueOf(f).state === 'loading'); const failed = list.find((f) => valueOf(f)?.state === 'failed');
    const ages = list.map((f) => valueOf(f)?.at).filter(Boolean); const old = ages.length ? when(Math.min(...ages)) : '';
    const text = reading.length ? `Reading ${appOf(reading[0])}` : failed ? (old ? `Not updated since ${old}` : 'Could not be read') : `Updated ${old}`;
    view.fresh.textContent = text; view.fresh.title = failed && !reading.length ? valueOf(failed).error : ''; view.fresh.classList.toggle('is-failed', Boolean(failed) && !reading.length);
    view.again.disabled = Boolean(reading.length); view.again.setAttribute('aria-label', `Refresh ${it.n || ''} ${it.title || 'Visual'}. ${text}`);
  }
  client.on('feed', (key) => {
    for (const view of frames.values()) {
      const it = ctx.items.saved(view.id); if (!feedsOf(it).some((f) => f.key === key)) continue;
      fresh(view, it); if (view.ready) send(view, { type: 'manifest:data', feeds: feedValues(it) });
    }
  });
  const feedValues = (it) => Object.fromEntries(feedsOf(it).map((f) => { const { state = 'loading', data: value = null, at = null, error = null } = valueOf(f) || {}; return [f.name, { state, data: value, at, error, app: appOf(f) }]; }));

  /** Loaded the first time it comes near the view, then kept. */
  function near(view, isNear) { if (isNear && (!view.frame || view.stale)) load(view); }

  function load(view) {
    view.ready = false; view.stale = false;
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
  const data = (view) => ({ type: 'manifest:data', sessions: client.sessions, stats: client.stats, now: Date.now(), feeds: feedValues(ctx.items.saved(view.id)) });

  window.addEventListener('message', (event) => {
    let view = null;
    for (const v of frames.values()) if (v.frame && v.frame.contentWindow === event.source) { view = v; break; }
    const message = event.data;
    if (!view || !message || typeof message !== 'object') return;
    if (message.type === 'manifest:ready') {
      view.ready = true; clearTimeout(view.timer); view.waiting.hidden = true; view.stage.classList.add('is-ready');
      send(view, data(view));
    } else if (message.type === 'manifest:open-session') {
      const id = typeof message.id === 'string' ? message.id : '';
      if (client.session(id)) ctx.onOpen?.({ type: 'session', sessionId: id });
    } else if (message.type === 'manifest:size') {
      if (feedsOf(ctx.items.saved(view.id)).length && Number.isFinite(message.h)) client.needsHeight(view.id, view.visualId, message.h).catch(() => {}); // it scrolls instead
    } else if (message.type === 'manifest:error') {
      problem(view, `Problem: ${String(message.message || 'the visual stopped').slice(0, 160)}`);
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

  function drop(view) { clearTimeout(view.timer); if (using === view.id) using = null; frames.delete(view.id); }

  return { build, paint, near, drop, use, get using() { return using; } };
}
