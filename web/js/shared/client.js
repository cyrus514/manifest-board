// The page's copy of the board. Changes show at once, go to the server, and come back to every open page.
import { applyOps, emptyBoard } from './ops.js';

export async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body === undefined ? {} : { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `The board answered ${res.status}`);
  return data;
}

export function createClient() {
  const origin = 'page_' + Math.random().toString(36).slice(2, 10);
  const listeners = new Map();
  const emit = (name, data) => { for (const fn of listeners.get(name) || []) fn(data); };
  const client = {
    origin, board: emptyBoard(), sessions: [], stats: null, jobs: [], ai: null, feeds: {}, sources: { list: [] }, online: false, ready: false,
    /** Events: 'board' {ops,label,origin} | 'reset' | 'sessions' | 'jobs' job | 'online' boolean | 'problem' message | 'feed' key | 'sources'. Returns an unsubscribe function. */
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name).delete(fn); },
    session: (id) => client.sessions.find((s) => s.id === id) || null,
    dispatch, undo: () => inTurn('/api/undo'), redo: () => inTurn('/api/redo'),
    async upload(blob) { const res = await fetch('/api/assets', { method: 'POST', body: blob }); const data = await res.json(); if (!res.ok) throw new Error(data.error); return data.assetId; },
    /** A drawing the board makes by itself. `more`: of (which sessions), saved (what it starts with), title. */
    addReady: (name, at, more = {}) => api('POST', '/api/ready', { name, at, ...more }),
    save, ask: (id, name, values) => api('POST', '/api/feeds/ask', { id, name, values }),
    refresh: (ids) => api('POST', '/api/feeds/refresh', { ids }),
    needsHeight: (id, visualId, h) => api('POST', '/api/visual-height', { id, visualId, h }),
    lookAtSources: () => api('POST', '/api/sources/look', {}),
    /** Reading other apps' windows: 'on', 'off', 'check' or 'settings'. The new state arrives as 'sources'. */
    screen: (what) => api('POST', `/api/screen/${what}`, {}),
    pins: (said, at) => api('POST', '/api/twitch/pins', { said, at }),
    detail: (id) => api('GET', `/api/sessions/${id}`),
    draw: (request) => api('POST', '/api/ai', request),
    cancel: (id) => api('POST', `/api/ai/${id}/cancel`, {}),
    connect,
  };

  let queue = Promise.resolve();
  /** Undo waits for changes that are still being saved, or it would take back the one before. */
  function inTurn(path) { const done = queue.then(() => api('POST', path, {})); queue = done.catch(() => {}); return done; }
  /** Returns the ops as applied, so a caller can read the id and number of what it added. Throws at once on a bad op. */
  function dispatch(ops, label) {
    const { applied } = applyOps(client.board, ops);
    if (!applied.length) return applied;
    emit('board', { ops: applied, label, origin });
    queue = queue.then(async () => {
      try {
        const saved = await api('POST', '/api/ops', { ops: applied, label, origin });
        adoptNumbers(saved.applied);
      } catch (error) {
        emit('problem', client.online ? `That change was not saved: ${error.message}` : 'The board is offline, so that change was not saved');
        await resync();
      }
    });
    return applied;
  }

  /** What a mini-app keeps. It is the item's own data, not a change to the board, so it is no undo step. */
  function save(id, saved) {
    const { applied } = applyOps(client.board, [{ op: 'update', id, patch: { saved } }]);
    emit('board', { ops: applied, label: null, origin });
    const sent = queue.then(() => api('POST', '/api/saved', { id, saved, origin })); queue = sent.catch(() => {});
    return sent;
  }

  /** The server has the last word on plate numbers, in case Claude added something at the same moment. */
  function adoptNumbers(saved) {
    for (const op of saved) {
      const item = op.op === 'add' && client.board.items[op.item.id];
      if (!item || item.n === op.item.n) continue;
      item.n = op.item.n;
      emit('board', { ops: [{ op: 'update', id: item.id, patch: {} }], label: 'Renumbered', origin });
    }
  }

  async function resync() {
    try {
      const state = await api('GET', '/api/state');
      Object.assign(client, { board: state.board, sessions: state.sessions, stats: state.stats, jobs: state.jobs, ai: state.ai, feeds: state.feeds || {}, sources: state.sources || { list: [] }, ready: true });
      emit('reset'); emit('sessions'); emit('jobs', null); emit('sources');
    } catch (error) { emit('problem', `Could not load the board: ${error.message}`); }
  }

  function connect() {
    const events = new EventSource('/api/events');
    // Every (re)connection reloads the whole state, so nothing missed while offline stays missing.
    events.onopen = () => { client.online = true; emit('online', true); queue = queue.then(resync); };
    events.onerror = () => { if (client.online) { client.online = false; emit('online', false); } };
    events.addEventListener('board', (event) => {
      const change = JSON.parse(event.data);
      if (change.origin === origin) return;
      queue = queue.then(async () => {
        try { applyOps(client.board, change.ops); emit('board', change); } catch { await resync(); }
      });
    });
    events.addEventListener('sessions', (event) => { const data = JSON.parse(event.data); client.sessions = data.sessions; client.stats = data.stats; emit('sessions'); });
    events.addEventListener('feed', (event) => { const { key, ...value } = JSON.parse(event.data); client.feeds[key] = value; emit('feed', key); });
    events.addEventListener('sources', (event) => { client.sources = JSON.parse(event.data); emit('sources'); });
    events.addEventListener('job', (event) => {
      const job = JSON.parse(event.data);
      const at = client.jobs.findIndex((j) => j.id === job.id);
      if (at < 0) client.jobs.push(job); else client.jobs[at] = job;
      emit('jobs', job);
    });
  }
  return client;
}
