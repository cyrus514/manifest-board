// Every session as a departure board: who is waiting on you first, then what is running, idle and over.
import { DEFAULT_SIZE, findSpace } from '../shared/ops.js';
import { attr, button, h, keyed, put, show } from './dom.js';
import { STATES, STATE_ORDER, agoShort, count, number, plural, title } from './format.js';
import { opener } from './open.js';
import { cells, occupant, occupy, panelHead, skeleton } from './panel.js';

const WEEK = 7 * 86_400_000;
const CELLS = [['all', 'All'], ['waiting', 'Waiting'], ['working', 'Working'], ['idle', 'Idle'], ['ended', 'Ended']];

export function createSessionList({ client, clock, near, onStatus }) {
  const views = new Set();
  let problem = null;
  client.on('problem', (message) => { if (!client.ready) { problem = message; refresh(); } });

  function build(panel, options) {
    const view = { panel, options, state: 'all', query: '', older: false };
    const head = panelHead('Sessions');
    view.input = h('input', { type: 'text', id: 'session-filter', class: 'field-input', autocomplete: 'off', spellcheck: 'false', oninput: () => { view.query = view.input.value; render(view); } });
    view.states = cells('Show by state', CELLS, 'all', (key) => { view.state = key; render(view); });
    view.found = h('p', { class: 'visually-hidden', role: 'status' });
    view.board = h('div', { class: 'departures' });
    view.columns = h('p', { class: 'departures-columns', 'aria-hidden': 'true' }, h('span', { text: 'No.' }), h('span', { text: 'Session' }), h('span', { text: 'Last active' }));
    view.groups = h('div');
    view.older_ = button('', { className: 'btn departures-more', onClick: () => { view.older = !view.older; render(view); } });
    view.emptyText = h('p');
    view.clear = button('Show all sessions', { className: 'btn departures-more', onClick: () => { view.query = ''; view.input.value = ''; view.state = 'all'; view.states.set('all'); render(view); view.input.focus(); } });
    view.reload = button('Try again', { iconName: 'refresh-cw', className: 'btn departures-more', onClick: () => location.reload() });
    view.empty = h('div', { class: 'departures-empty' }, view.emptyText, view.clear, view.reload);
    view.begin = opener({ client, name: 'Start a session', spare: true, done: 'Claude is in the Terminal window that just opened. Type there what you want, and the session shows up here.' });
    view.begin.set({ command: 'claude', hint: 'A Terminal window opens with Claude in it, and the session shows up here.' });
    view.loading = skeleton(8);
    view.board.append(view.columns, view.groups, view.older_, view.empty, view.begin.node, view.loading);
    view.root = h('div', { class: 'session-list' }, head.node,
      h('div', { class: 'list-controls' }, h('label', { class: 'field' }, h('span', { text: 'Find a session' }), view.input), view.states.node, view.found),
      view.board);
    view.stop = () => views.delete(view);
    return view;
  }

  const cardOf = (sessionId) => Object.values(client.board.items).find((i) => i.type === 'session' && i.sessionId === sessionId);

  function add(view, session) {
    const { w, h: height } = DEFAULT_SIZE.session;
    try {
      const [{ item }] = client.dispatch([{ op: 'add', item: { type: 'session', sessionId: session.id, ...findSpace(client.board, w, height, near?.()), w, h: height, by: 'you' } }], `Added ${title(session)}`);
      onStatus?.(`Added as card ${item.n}`);
    } catch (error) { onStatus?.(`That session was not added: ${error.message}`); return; }
    render(view);
    view.groups.querySelector(`[data-session="${CSS.escape(session.id)}"] button`)?.focus({ preventScroll: true });
    view.options.onReveal?.(session.id);
  }

  function createRow(view, { session, card }) {
    const title_ = h('span', { class: 'departure-title' }); const time = h('span', { class: 'departure-time' });
    const project = h('span', { class: 'departure-project' }); const prompts = h('b'); const calls = h('b');
    const promptsLabel = h('span'); const callsLabel = h('span');
    const words = [title_, time, h('span', { class: 'departure-meta' }, project, h('span', { class: 'departure-figures' }, prompts, promptsLabel, calls, callsLabel))];
    const num = h('span', { class: 'num-plate' });
    const row = h('li', { 'data-session': session.id }, card
      ? h('button', { type: 'button', class: 'departure', onclick: () => view.options.onReveal?.(session.id) }, num, words)
      : h('div', { class: 'departure' }, button('Add', { className: 'departure-add', onClick: () => add(view, client.session(session.id) || session) }), words));
    row.parts = { title_, time, project, prompts, promptsLabel, calls, callsLabel, num };
    return row;
  }
  function updateRow(row, { session, card }, now) {
    const p = row.parts; const name = title(session);
    put(p.title_, name); put(p.time, agoShort(since(session), now)); put(p.project, session.project);
    put(p.prompts, number(session.prompts)); put(p.promptsLabel, plural(session.prompts, 'prompt')); put(p.calls, number(session.toolCalls)); put(p.callsLabel, plural(session.toolCalls, 'tool call'));
    if (card) put(p.num, card.n);
    attr(row.firstChild.matches('button') ? row.firstChild : row.firstChild.firstChild, 'aria-label', card ? `Show card ${card.n}, ${name}` : `Add ${name} to the board`);
  }
  const since = (s) => (s.state === 'waiting' && s.now?.since) || s.updatedAt;

  function render(view) {
    if (!view.root.isConnected) { view.stop(); return; }
    if (view.panel.hidden) return;
    const now = Date.now();
    const query = view.query.trim().toLowerCase();
    const cards = new Map(Object.values(client.board.items).filter((i) => i.type === 'session').map((i) => [i.sessionId, i]));
    const matches = (s) => !query || [s.title, s.project, s.branch, s.lastPrompt].some((t) => t && t.toLowerCase().includes(query)) || String(cards.get(s.id)?.n) === query;
    const found = client.sessions.filter((s) => (view.state === 'all' || s.state === view.state) && matches(s));
    // A search looks through everything; the plain board keeps ended sessions older than a week behind a button.
    const isOld = (s) => s.state === 'ended' && now - s.updatedAt > WEEK;
    const old = query ? [] : found.filter(isOld);
    const shown = view.older || query ? found : found.filter((s) => !isOld(s));

    const groups = STATE_ORDER.map((state) => {
      const rows = shown.filter((s) => s.state === state);
      // Working rows keep their place, so a row does not move while you reach for it.
      rows.sort(state === 'working' ? (a, b) => b.startedAt - a.startedAt : state === 'waiting' ? (a, b) => since(a) - since(b) : (a, b) => b.updatedAt - a.updatedAt);
      return { state, rows };
    }).filter((g) => g.rows.length);
    keyed(view.groups, groups, (g) => g.state, ({ state }) => h('section', { 'data-state': state }, h('h3', { class: 'departures-state' }, h('span', { class: 'state-mark' }), h('span', { text: STATES[state] }), h('b')), h('ul')), (node, { rows }) => {
      put(node.firstChild.lastChild, rows.length);
      keyed(node.lastChild, rows.map((session) => ({ session, card: cards.get(session.id) })), ({ session, card }) => session.id + (card ? '|on' : ''), (entry) => createRow(view, entry), (row, entry) => updateRow(row, entry, now));
    });

    show(view.columns, shown.length > 0);
    show(view.older_, old.length > 0); put(view.older_.words, view.older ? 'Hide older' : `Show ${old.length} older`);
    show(view.loading, !client.ready && !problem);
    const nothing = !shown.length && !old.length && (client.ready || Boolean(problem));
    show(view.empty, nothing); show(view.reload, !client.ready); show(view.clear, client.ready && client.sessions.length > 0);
    put(view.emptyText, !client.ready ? problem || '' : !client.sessions.length ? 'There are no Claude sessions on this Mac yet.' : query ? `No session matches "${view.query.trim()}".` : `No sessions are ${(STATES[view.state] || 'here').toLowerCase()} right now.`);
    show(view.begin.node, client.ready); attr(view.begin.go, 'class', `btn detail-copy${client.sessions.length ? '' : ' btn--primary'}`);
    put(view.found, client.ready ? count(shown.length, 'session') : '');
  }

  clock.minute(() => refresh());
  function refresh() { if (client.ready) problem = null; for (const view of [...views]) render(view); }

  return {
    /** `filter` is a state ("working"), or words to look for. */
    render(panel, options = {}) {
      let view = occupant(panel);
      if (!view || !views.has(view)) { view = build(panel, options); views.add(view); occupy(panel, view); }
      view.options = options;
      const filter = options.filter ?? null;
      if (filter !== null) {
        const isState = filter === 'all' || filter in STATES;
        view.state = isState ? filter : 'all'; view.query = isState ? '' : String(filter);
        view.input.value = view.query; view.states.set(view.state);
      }
      render(view);
    },
    refresh,
  };
}
