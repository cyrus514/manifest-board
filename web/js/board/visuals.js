// Visuals: small pages Claude drew, each in a sandboxed iframe. This is the only place the board talks to them.
import { icon } from '../shared/icons.js';
import { make } from './items.js';

const SAY_NOTHING_MS = 8000;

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
    view.use = labelled('visual-button', 'mouse-pointer-2', 'Use');
    view.change = labelled('visual-button', 'pencil', 'Change');
    view.use.addEventListener('click', () => use(view.id, using !== view.id));
    view.change.addEventListener('click', () => ctx.onChange?.(ctx.items.saved(view.id)));
    head.append(view.plate, view.words, view.problem, view.use, view.change);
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
    if (view.visualId !== it.visualId) { view.visualId = it.visualId; if (view.frame) load(view); }
  }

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
  const data = () => ({ type: 'manifest:data', sessions: client.sessions, stats: client.stats, now: Date.now() });

  window.addEventListener('message', (event) => {
    let view = null;
    for (const v of frames.values()) if (v.frame && v.frame.contentWindow === event.source) { view = v; break; }
    const message = event.data;
    if (!view || !message || typeof message !== 'object') return;
    if (message.type === 'manifest:ready') {
      view.ready = true; clearTimeout(view.timer); view.waiting.hidden = true; view.stage.classList.add('is-ready');
      send(view, data());
    } else if (message.type === 'manifest:open-session') {
      const id = typeof message.id === 'string' ? message.id : '';
      if (client.session(id)) ctx.onOpen?.({ type: 'session', sessionId: id });
    } else if (message.type === 'manifest:error') {
      problem(view, `Problem: ${String(message.message || 'the visual stopped').slice(0, 160)}`);
    }
  });

  let sentAt = 0; let timer = null;
  function push() { timer = null; sentAt = Date.now(); const message = data(); for (const view of frames.values()) if (view.ready) send(view, message); }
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
