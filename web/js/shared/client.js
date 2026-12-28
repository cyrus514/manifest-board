// The page's copy of the board. Changes show at once, go to the server, and come back to every open page.
import { applyOps, emptyBoard, isDrawn, numbered } from './ops.js';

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
    origin, board: emptyBoard(), back: 0, can: { undo: false, redo: false }, last: null, sessions: [], stats: null, jobs: [], ai: null, feeds: {}, sources: { list: [] }, memory: { on: true, facts: [], asked: 0 }, macApps: [], working: [], settings: { asksPerHour: null, asked: 0, usedUpUntil: null }, setup: { list: [], pop: null }, update: { state: 'off', say: '' }, online: false, ready: false,
    /** `back` is how many things the next undo puts back, `can` whether there is anything to undo or redo, `last` the change this page made last.
     * Events: 'board' {ops,label,origin} and the rev of what another page did | 'numbers' {moved: [{id, from, to}], gone: [number], own} after items got another number | 'history' when `back` or `can` changed | 'step' {verb, of, say} after an undo or redo on another page | 'reset' | 'sessions' | 'jobs' job | 'online' boolean | 'problem' message | 'feed' key | 'sources' | 'ai' | 'settings' | 'setup' | 'update'. Returns an unsubscribe function. */
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name).delete(fn); },
    session: (id) => client.sessions.find((s) => s.id === id) || null,
    /** Without a change it takes back the newest one, whoever made it. */
    dispatch, undo: (change) => inTurn('/api/undo', () => (!change ? {} : Number.isInteger(change.rev) ? { rev: change.rev } : null)), redo: () => inTurn('/api/redo', () => ({})),
    async upload(blob) { const res = await fetch('/api/assets', { method: 'POST', body: blob }); const data = await res.json(); if (!res.ok) throw new Error(data.error); return data.assetId; },
    /** A drawing the board makes by itself. `more`: of (which sessions), saved (what it starts with), title. */
    addReady: (name, at, more = {}) => api('POST', '/api/ready', { name, at, ...more }),
    save, ask: (id, name, values) => api('POST', '/api/feeds/ask', { id, name, values }),
    refresh: (ids) => api('POST', '/api/feeds/refresh', { ids }),
    /** A drawing stopped on a mistake, or shows nothing. The board has Claude repair it when it was only just drawn. */
    report: (id, visualId, { message, blank }) => api('POST', '/api/visual-problem', { id, visualId, message, blank }),
    needsHeight: (id, visualId, h) => api('POST', '/api/visual-height', { id, visualId, h }),
    lookAtSources: () => api('POST', '/api/sources/look', {}),
    /** Reading other apps' windows: 'on', 'off', 'check' or 'settings'. The new state arrives as 'sources'. */
    screen: (what) => api('POST', `/api/screen/${what}`, {}),
    /** What is chosen in Settings, such as { asksPerHour: 30 }. Every open page hears of it as 'settings'. */
    choose: async (patch) => { client.settings = await api('POST', '/api/settings', patch); emit('settings'); },
    lookAtSettings: async () => { client.settings = await api('GET', '/api/settings'); emit('settings'); },
    /** Doing something in an app of theirs: { do: 'start', app, task, item, said }, { do: 'yes' | 'no' | 'stop', id }. How it goes comes in `working`. */
    hands: (what) => api('POST', '/api/hands', what), shot: (what) => api('POST', '/api/hands/shot', what), place: (what) => api('POST', '/api/hands/place', what),
    /** What the board remembers: { do: 'add' | 'forget', text }, { do: 'remove', id }, { do: 'clear' | 'fresh' | 'on' | 'off' }. Gives back what to say. */
    /** Starts an app of this Mac in its own window. */
    openMacApp: (name, said) => api('POST', '/api/apps/open', { name, said }),
    /** Opens a website in their own browser: { url, title, browser, said }. Gives back which one it was. */
    openSite: (site) => api('POST', '/api/sites/open', site),
    /** The conversation of now, the oldest first: [{ at, asked, say, items, state }]. 'talk' tells that it went on. */
    thread: async () => (await api('GET', '/api/talk')).turns,
    remember: async (what) => { const { say, several, id, ...now } = await api('POST', '/api/memory', what); client.memory = now; emit('memory'); return { say, several, id }; },
    /** Gets something this Mac is missing, such as ('claude', 'sign-in'). How it goes arrives as 'setup'. */
    getReady: (id, what, text) => api('POST', '/api/setup', { id, do: what, ...(text && { text }) }),
    /** The larger speech model: 'get', 'cancel', 'on', 'off' or 'delete'. How it goes arrives as 'ear'. */
    listening: (what) => api('POST', '/api/ear', { do: what }),
    /** 'check', 'start' or 'seen'. How it goes arrives as 'update'. */
    updating: (what) => api('POST', '/api/update', { do: what }),
    /** Makes a copy of the app to give to somebody, and shows it in the Finder. */
    share: () => api('POST', '/api/share', {}),
    /** Goes on with a session in a Terminal window that is ready to type in, or begins a new one. */
    openTerminal: (id) => api('POST', '/api/sessions/open', id ? { id } : {}),
    pins: (said, at) => api('POST', '/api/twitch/pins', { said, at }),
    detail: (id) => api('GET', `/api/sessions/${id}`),
    draw: (request) => api('POST', '/api/ai', request),
    cancel: (id) => api('POST', `/api/ai/${id}/cancel`, {}),
    connect,
  };

  let queue = Promise.resolve();
  const withNumbers = ({ say, numbers }) => (numbers ? `${say.replace(/\.$/, '')}. ${numbers}` : say);
  /** Undo waits for changes that are still being saved, or it would take back the one before. */
  function inTurn(path, body) {
    const done = queue.then(() => { const sent = body(); return sent ? api('POST', path, sent) : { ok: false, say: 'That change was not saved, so there is nothing to take back' }; }).then((r) => { if (r.ok) ours.add(r.rev); return { ...r, say: withNumbers(r) }; });
    queue = done.catch(() => {}); return done;
  }

  const waiting = new Set(); // what this page changed and the server has not confirmed yet
  const done = new Set(); // what it did confirm, until the news has caught up with it
  const ours = new Set(); // what an undo here did: it comes back as news from the server
  let loaded = 0; let heard = -1; let left = null; let newest = { rev: -1, plates: null, order: null };
  /** Every change to this copy goes through here, so that whoever shows a number hears when it moves. */
  function change(ops, more) {
    const before = new Map(numbered(client.board).map((i) => [i.id, i.n]));
    const { applied, inverse } = applyOps(client.board, ops);
    // The server says this too, a moment later. The words on an empty board should not change twice.
    if (more.undoable && applied.length) history(inverse.filter((o) => o.op === 'add' && isDrawn(o.item.type)).length, { undo: true, redo: false });
    if (applied.length) { emit('board', { ...more, ops: applied }); numbersFrom(before, Boolean(more.own) || more.origin === origin); }
    return applied;
  }
  function numbersFrom(before, own) {
    const moved = numbered(client.board).filter((i) => before.has(i.id) && before.get(i.id) !== i.n).map((i) => ({ id: i.id, from: before.get(i.id), to: i.n }));
    if (moved.length) emit('numbers', { moved, gone: [...before].filter(([id]) => !client.board.items[id]).map(([, n]) => n), own });
  }
  /** Returns the ops as applied, so a caller can read the id and number of what it added. Throws at once on a bad op. */
  function dispatch(ops, label, said) {
    const mark = { rev: null }; const before = client.last; client.last = mark; let applied;
    try { applied = change(ops, { label, origin, undoable: true }); } catch (error) { client.last = before; throw error; }
    if (!applied.length) { client.last = before; return applied; }
    // The server numbers things itself: this page may not have seen yet what another one did.
    const sent = applied.filter((o) => o.op !== 'number').map((o) => (o.op === 'add' ? { ...o, item: { ...o.item, n: undefined } } : o));
    const mine = { ops: sent }; waiting.add(mine);
    queue = queue.then(async () => {
      try {
        const saved = await api('POST', '/api/ops', { ops: sent, label, origin, ...(said && { said }) }); waiting.delete(mine);
        if (saved.applied.length) { mark.rev = saved.rev; done.add({ rev: saved.rev, ops: saved.applied }); }
        hear(saved); if (!settle()) await resync();
      } catch (error) {
        waiting.delete(mine);
        emit('problem', client.online ? `That change was not saved: ${error.message}` : 'The board is offline, so that change was not saved');
        await resync();
      }
    });
    return applied;
  }

  /** What a mini-app keeps. It is the item's own data, not a change to the board, so it is no undo step. */
  function save(id, saved) {
    const ops = [{ op: 'update', id, patch: { saved } }]; const mine = { ops };
    change(ops, { label: null, origin }); waiting.add(mine);
    const sent = queue.then(() => api('POST', '/api/saved', { id, saved, origin })).finally(() => { waiting.delete(mine); }); queue = sent.catch(() => {}).then(settle);
    return sent;
  }

  /** What can still be done of these changes here: something edited there may be gone here already. */
  function land(ops, more) {
    const here = new Set(client.board.order);
    const able = ops.filter((o) => { if (o.op === 'add') return !here.has(o.item.id) && here.add(o.item.id); return !['update', 'order'].includes(o.op) || here.has(o.id); });
    if (able.length) change(able, more);
  }
  /** Answers and news can overtake each other, so only the newest of each counts. */
  function hear({ rev, back, can, plates, order }) {
    if (back !== undefined && rev >= heard) { heard = rev; left = [back, can]; }
    if (plates && rev >= newest.rev) newest = { rev, plates, order };
  }
  function history(back, can) {
    if (client.back === back && client.can.undo === can.undo && client.can.redo === can.redo) return;
    Object.assign(client, { back, can }); emit('history');
  }
  /** The server has the last word on numbers and on what lies on top. While a change of our own is on its way they stay as this page worked them out, so nothing jumps to and fro. False when something is missing or too much here. */
  function settle() {
    if (waiting.size) return true;
    if (left) { history(...left); left = null; }
    if (!newest.plates) return true;
    if (!done.size && (newest.order.length !== client.board.order.length || newest.order.some((id) => !client.board.items[id]))) return false;
    const inLine = (ids, by) => { const place = new Map(by.map((id, i) => [id, i])); return [...ids].sort((a, b) => (place.get(a) ?? place.size) - (place.get(b) ?? place.size)); };
    const { board } = client; const order = inLine(board.order, newest.order); const of = {};
    if (order.some((id, i) => id !== board.order[i])) { board.order = order; emit('board', { ops: [], label: null, origin: 'server' }); }
    inLine(numbered(board).map((i) => i.id), newest.plates).forEach((id, i) => { if (board.items[id].n !== i + 1) of[id] = i + 1; });
    if (Object.keys(of).length) change([{ op: 'number', of }], { label: null, origin: 'server' });
    return true;
  }

  async function resync() {
    try {
      const state = await api('GET', '/api/state');
      const before = new Map(numbered(client.board).map((i) => [i.id, i.n]));
      done.clear(); left = null; loaded = heard = state.board.rev; newest = { rev: loaded, plates: numbered(state.board).map((i) => i.id), order: [...state.board.order] };
      // What was done here since and is still in the queue belongs on top.
      for (const { ops } of waiting) try { applyOps(state.board, ops); } catch { /* what it was about is gone */ }
      Object.assign(client, { board: state.board, back: state.back || 0, can: state.can || client.can, sessions: state.sessions, stats: state.stats, jobs: state.jobs, ai: state.ai, feeds: state.feeds || {}, sources: state.sources || { list: [] }, settings: state.settings || client.settings, setup: state.setup || client.setup, update: state.update || client.update, ear: state.ear || null, ready: true });
      emit('reset'); numbersFrom(before, false); emit('history'); emit('sessions'); emit('jobs', null); emit('sources'); emit('settings'); emit('setup'); emit('update'); emit('ear'); if (state.macApps) client.macApps = state.macApps; client.working = state.hands || []; emit('hands'); if (state.memory) { client.memory = state.memory; emit('memory'); }
    } catch (error) { emit('problem', `Could not load the board: ${error.message}`); }
  }

  function connect() {
    const events = new EventSource('/api/events');
    // Every (re)connection reloads the whole state, so nothing missed while offline stays missing.
    events.onopen = () => { client.online = true; emit('online', true); queue = queue.then(resync); };
    events.onerror = () => { if (client.online) { client.online = false; emit('online', false); } };
    events.addEventListener('board', (event) => {
      const news = JSON.parse(event.data);
      queue = queue.then(async () => {
        if (news.origin === origin) { for (const mine of done) if (mine.rev <= news.rev) done.delete(mine); if (!settle()) await resync(); return; }
        if (news.rev <= loaded && news.ops.length) return; // already in what was loaded
        hear(news);
        try {
          const own = ours.delete(news.rev); land(news.ops, { label: news.label, origin: news.origin, rev: news.rev, own });
          // This news is from before what was done here, so what was done here goes on top again. Or a card removed here would come back.
          for (const mine of [...done, ...waiting]) if (!(mine.rev < news.rev)) land(mine.ops, { label: null, origin: 'server' });
          if (!settle()) await resync();
          if (news.step && !own) emit('step', { ...news.step, say: withNumbers(news.step) });
        } catch (error) { console.error(error); await resync(); }
      });
    });
    events.addEventListener('unsaved', (event) => emit('problem', JSON.parse(event.data).say));
    events.addEventListener('sessions', (event) => { const data = JSON.parse(event.data); client.sessions = data.sessions; client.stats = data.stats; emit('sessions'); });
    events.addEventListener('feed', (event) => { const { key, ...value } = JSON.parse(event.data); client.feeds[key] = value; emit('feed', key); });
    events.addEventListener('sources', (event) => { client.sources = JSON.parse(event.data); emit('sources'); });
    for (const name of ['ai', 'settings', 'setup', 'update', 'ear', 'memory']) events.addEventListener(name, (event) => { client[name] = JSON.parse(event.data); emit(name); });
    events.addEventListener('hands', (event) => { client.working = JSON.parse(event.data); emit('hands'); });
    for (const name of ['hand', 'shot', 'place']) events.addEventListener(name, (event) => emit(name, JSON.parse(event.data)));
    events.addEventListener('talk', () => emit('talk'));
    events.addEventListener('job', (event) => {
      const job = JSON.parse(event.data);
      const at = client.jobs.findIndex((j) => j.id === job.id);
      if (at < 0) client.jobs.push(job); else client.jobs[at] = job;
      emit('jobs', job);
    });
  }
  return client;
}
