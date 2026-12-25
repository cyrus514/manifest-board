// One session in full, in the right-hand panel. Built once, then updated in place so scroll and focus stay put.
import { attr, button, h, keyed, put, show } from './dom.js';
import { NOT_RECORDED, ago, clockTime, count, dayName, duration, entrypoint, eventWords, filePath, homePath, model, number, plain, title, tool } from './format.js';
import { cells, longList, occupant, occupy, panelHead, skeleton } from './panel.js';
import { activityStrip, figures, nowLine, prLinks, stateStrip, whenText } from './parts.js';

const FILTERS = [['all', 'All'], ['prompt', 'Prompts'], ['tool', 'Tools'], ['error', 'Errors']];
const NONE = { all: 'Nothing has happened yet.', prompt: 'No prompts in the latest events.', tool: 'No tools in the latest events.', error: 'No errors in the latest events.' };

export function createDetailPanel({ client, clock, details, onStatus, onSteps }) {
  const views = new Set();

  function build(panel, sessionId) {
    const view = { panel, sessionId, filter: 'all', copied: null };
    const head = panelHead('Session');
    view.num = h('span', { class: 'num-plate' });
    head.node.prepend(view.num);
    view.heading = head.heading;
    view.state = stateStrip();
    view.now = nowLine();
    view.figures = figures(['prompts', 'tools', 'cost', 'context', 'written', 'errors']);
    view.strip = activityStrip();
    view.summary = h('div', { class: 'detail-summary' }, view.state.node,
      h('section', { class: 'detail-plate', 'aria-label': 'Now' }, view.now.node, view.figures.node, view.strip.node));

    view.steps = button('Show what it did, step by step', { iconName: 'list', className: 'btn detail-copy', onClick: () => onSteps?.(sessionId) });
    view.copy = button('Copy resume command', { iconName: 'copy', className: 'btn detail-copy', onClick: () => copy(view) });
    view.command = h('code', { class: 'detail-command' });
    view.copyNote = h('p', { class: 'quiet', role: 'status' });
    view.resume = h('section', { class: 'detail-part' }, onSteps ? view.steps : null, view.copy, view.command, view.copyNote);

    view.facts = Object.fromEntries(['Project', 'Branch', 'Pull requests', 'Model', 'Started', 'Last active', 'Opened from', 'Lines changed', 'Compacted'].map((name) => { const value = h('dd'); return [name, { value, node: h('div', {}, h('dt', { text: name }), value) }]; }));
    view.prs = prLinks(); view.facts['Pull requests'].value.append(view.prs.node);
    const facts = h('section', { class: 'detail-part' }, h('h3', { text: 'Facts' }), h('dl', { class: 'facts' }, Object.values(view.facts).map((f) => f.node)));

    view.tools = h('ol', { class: 'ranked' });
    view.noTools = h('p', { class: 'quiet', text: 'No tools used yet.' });
    const tools = h('section', { class: 'detail-part' }, h('h3', { text: 'Most used tools' }), view.tools, view.noTools);

    view.agentsHead = h('h3');
    view.agents = longList({ first: 6, className: 'rows', empty: 'No subagents in this session.', keyOf: (a) => a.id, create: agentRow, update: updateAgentRow });
    view.filesHead = h('h3');
    view.files = longList({ first: 8, className: 'rows', empty: 'No files touched yet.', keyOf: (f) => f.path, create: fileRow, update: (node, file) => updateFileRow(node, file, client.session(sessionId)?.cwd) });
    view.filters = cells('Show in the timeline', FILTERS, 'all', (key) => { view.filter = key; renderTimeline(view, details.peek(sessionId)?.data); });
    view.timeline = h('ol', { class: 'timeline' });
    view.noEvents = h('p', { class: 'quiet' });
    view.long = h('div', {},
      h('section', { class: 'detail-part' }, view.agentsHead, view.agents.nodes),
      h('section', { class: 'detail-part' }, view.filesHead, view.files.nodes),
      h('section', { class: 'detail-part' }, h('h3', { text: 'Timeline' }), view.filters.node, view.timeline, view.noEvents));
    view.loading = h('div', { 'aria-busy': 'true' },
      ...[['Subagents', 3], ['Files touched', 4], ['Timeline', 8]].map(([name, rows]) => h('section', { class: 'detail-part' }, h('h3', { text: name }), skeleton(rows))));
    view.problemText = h('p');
    view.problem = h('section', { class: 'detail-part detail-problem', role: 'alert' }, view.problemText, button('Try again', { iconName: 'refresh-cw', onClick: () => details.retry(sessionId) }));
    view.gone = h('section', { class: 'detail-part' }, h('p', { text: 'This session is no longer on disk. Its log file was moved or deleted, so there is nothing left to show.' }), h('p', { class: 'quiet', text: 'To clear its card, choose Remove card on the board.' }));
    view.rest = h('div', {}, view.resume, facts, tools, view.long, view.loading, view.problem);
    view.root = h('div', { class: 'detail' }, head.node, view.summary, view.rest, view.gone);
    view.tick = (now) => view.now.tick(now);
    view.stop = () => { unwatch(view); clock.seconds(view.tick, false); clearTimeout(view.copied); views.delete(view); };
    return view;
  }

  /** Follows the session only while the panel can be seen. */
  function watch(view) { if (!view.unwatch) view.unwatch = details.watch(view.sessionId, () => render(view)); }
  function unwatch(view) { view.unwatch?.(); view.unwatch = null; }

  async function copy(view) {
    const command = view.command.textContent;
    let done = true;
    try { await navigator.clipboard.writeText(command); } catch { done = false; }
    if (!done) { const range = document.createRange(); range.selectNodeContents(view.command); const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range); done = document.execCommand('copy'); }
    put(view.copy.words, done ? 'Copied' : 'Copy resume command');
    put(view.copyNote, done ? 'Paste it in a terminal to pick this session up again.' : 'The browser blocked copying. The command is selected: press Command and C.');
    if (done) onStatus?.('Resume command copied');
    clearTimeout(view.copied);
    view.copied = setTimeout(() => { put(view.copy.words, 'Copy resume command'); put(view.copyNote, ''); }, 8000);
  }

  function agentRow() { return h('li', { class: 'row' }, h('span', { class: 'state-mark' }), h('p', { class: 'row-title' }), h('span', { class: 'row-value' }), h('p', { class: 'row-meta' })); }
  function updateAgentRow(node, agent) {
    attr(node, 'data-state', agent.state === 'working' ? 'working' : 'ended');
    put(node.children[1], plain(agent.title) || 'Untitled subagent');
    const working = agent.state === 'working';
    const ran = duration((working ? Date.now() : agent.updatedAt) - agent.startedAt);
    put(node.children[2], working ? `${ran} so far` : ran);
    put(node.children[3], [working && 'Working', agent.type, model(agent.model), count(agent.toolCalls, 'tool call')].filter(Boolean).join(', '));
  }
  function fileRow() { return h('li', { class: 'row row--file' }, h('p', { class: 'row-title' }), h('span', { class: 'row-value' }), h('p', { class: 'row-meta' })); }
  function updateFileRow(node, file, cwd) {
    const path = filePath(file.path, cwd); const cut = path.lastIndexOf('/') + 1;
    put(node.children[0], path.slice(cut)); put(node.children[1], count(file.edits, 'edit')); put(node.children[2], path.slice(0, cut) || 'In the project folder');
  }

  function renderTimeline(view, data) {
    if (!data) return;
    const events = [...data.timeline].reverse().filter((e) => view.filter === 'all' || e.kind === view.filter || (view.filter === 'tool' && e.kind === 'agent'));
    const rows = []; let day = null;
    for (const event of events) {
      const name = dayName(event.at);
      if (name !== day) { day = name; rows.push({ day: name }); }
      rows.push(event);
    }
    keyed(view.timeline, rows, (e) => (e.day ? `day ${e.day}` : `${e.at}|${e.kind}|${e.tool || ''}|${e.text.slice(0, 60)}`), (event) => {
      if (event.day) return h('li', { class: 'timeline-day', text: event.day });
      const [kind, words] = eventWords(event);
      return h('li', { class: 'event', 'data-kind': event.kind },
        h('time', { datetime: new Date(event.at).toISOString(), text: clockTime(event.at) }),
        h('p', {}, h('b', { text: kind }), words ? ` ${words}` : ''));
    });
    show(view.timeline, rows.length > 0);
    put(view.noEvents, rows.length ? '' : NONE[view.filter]); show(view.noEvents, !rows.length);
  }

  const fact = (view, name, text) => { put(view.facts[name].value, text || NOT_RECORDED); attr(view.facts[name].value, 'data-none', !text || text === NOT_RECORDED); };

  function render(view) {
    if (!view.root.isConnected) { view.stop(); return; }
    if (view.panel.hidden) { unwatch(view); clock.seconds(view.tick, false); return; }
    watch(view);
    const entry = details.peek(view.sessionId);
    const session = client.session(view.sessionId) || (client.ready ? null : entry?.data);
    const gone = !session && client.ready;
    show(view.summary, Boolean(session)); show(view.rest, !gone); show(view.gone, gone);
    const card = Object.values(client.board.items).find((i) => i.type === 'session' && i.sessionId === view.sessionId);
    put(view.num, card?.n ?? ''); show(view.num, Boolean(card));
    put(view.heading, session ? title(session) : gone ? 'Not on disk' : 'Loading');
    if (!session) { clock.seconds(view.tick, false); return; }

    view.figures.set(session);
    clock.seconds(view.tick, view.now.set(session));
    const { data, error } = entry || {};
    const command = data?.resumeCommand || `claude --resume ${session.id}`;
    // Flags keep to one line, so none breaks after its hyphens. The text stays exactly the command.
    if (view.command.textContent !== command) view.command.replaceChildren(...command.split(/( --?\w+)/).map((part) => (/^ -/.test(part) ? h('span', { text: part }) : part)));
    renderTimes(view, session);
    fact(view, 'Project', homePath(session.cwd)); fact(view, 'Branch', session.branch);
    fact(view, 'Model', model(session.model)); fact(view, 'Opened from', entrypoint(session.entrypoint));
    view.prs.set(session.prs); show(view.facts['Pull requests'].node, session.prs?.length > 0);
    fact(view, 'Lines changed', session.linesAdded === null || session.linesAdded === undefined ? '' : `${number(session.linesAdded)} added, ${number(session.linesRemoved)} removed`);
    fact(view, 'Compacted', count(session.compactions, 'time')); show(view.facts.Compacted.node, session.compactions > 0);

    const most = Math.max(...(session.topTools || []).map((t) => t.count), 1);
    keyed(view.tools, session.topTools || [], (t) => t.name, (t) => h('li', {}, h('span', { class: 'ranked-name', text: t.label || tool(t.name) }), h('span', { class: 'ranked-track' }, h('span', { class: 'ranked-bar' })), h('b')), (node, t) => {
      node.children[1].firstChild.style.transform = `scaleX(${Math.max(0.01, t.count / most)})`; put(node.children[2], number(t.count));
    });
    show(view.tools, session.topTools?.length > 0); show(view.noTools, !session.topTools?.length);

    show(view.long, Boolean(data)); show(view.loading, !data && !error); show(view.problem, Boolean(error));
    if (error) put(view.problemText, `${data ? 'The newest details did not load' : 'The details did not load'}: ${error.message}.`);
    if (data) {
      const agents = [...data.agents].sort((a, b) => (b.state === 'working') - (a.state === 'working') || b.startedAt - a.startedAt);
      const running = agents.filter((a) => a.state === 'working').length;
      put(view.agentsHead, agents.length ? `${count(agents.length, 'subagent')}${running ? `, ${running} working` : ''}` : 'Subagents'); view.agents.set(agents);
      put(view.filesHead, data.files.length ? `Files touched, ${data.files.length < session.filesTouched ? `latest ${data.files.length} of ${number(session.filesTouched)}` : data.files.length}` : 'Files touched'); view.files.set(data.files);
      renderTimeline(view, data);
    }
  }

  function renderTimes(view, session, now = Date.now()) {
    view.state.set(session.state, whenText(session, now));
    view.strip.set(session, now);
    const when = (at) => (at ? `${dayName(at, now)} ${clockTime(at)}` : '');
    fact(view, 'Started', session.startedAt ? when(session.startedAt) : '');
    fact(view, 'Last active', session.updatedAt ? `${when(session.updatedAt)}, ${ago(session.updatedAt, now)}` : '');
  }

  clock.minute((now) => { for (const view of [...views]) { const session = client.session(view.sessionId); if (view.root.isConnected && !view.panel.hidden && session) renderTimes(view, session, now); } });

  return {
    render(panel, sessionId) {
      let view = occupant(panel);
      if (!view || view.sessionId !== sessionId || !views.has(view)) { view = build(panel, sessionId); views.add(view); occupy(panel, view); }
      render(view);
      if (details.peek(sessionId)?.error) details.retry(sessionId);
    },
    refresh() { for (const view of [...views]) render(view); },
  };
}
