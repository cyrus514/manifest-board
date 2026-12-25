// The session card: a sign with its number, its state, what it is doing now and the figures that matter.
import { icon } from '../shared/icons.js';
import { sayClosedUp } from '../shared/ops.js';
import { attr, button, h, put, shield, show } from './dom.js';
import { count, isUntitled, model, title } from './format.js';
import { activityStrip, figures, nowLine, prLinks, stateStrip, whenText } from './parts.js';

export function createSessionCards({ client, clock, onOpen, onSwarm, onStatus }) {
  const views = new Map();

  function build(el) {
    const view = { el, item: null };
    view.num = h('span', { class: 'num-plate' });
    view.state = stateStrip({ waiting: 'Waiting on you', working: 'Working', idle: 'Idle', ended: 'Ended', gone: 'Not on disk', loading: 'Loading' });
    view.title = h('h3', { class: 'card-title' });
    view.project = h('span', { class: 'card-project' });
    view.branch = h('span', { class: 'card-branch' });
    view.branch.innerHTML = icon('git-branch', 14);
    view.branchName = h('span'); view.branch.append(view.branchName);
    view.now = nowLine(); view.figures = figures(['prompts', 'tools', 'cost', 'context']); view.strip = activityStrip();
    view.prs = prLinks(); view.model = h('span', { class: 'card-model' });
    view.swarm = button('Swarm', { iconName: 'bot', className: 'card-button', onClick: () => onSwarm?.(view.item) });
    view.open = button('Open', { iconName: 'eye', className: 'card-button', onClick: () => onOpen?.(view.item) });
    view.remove = button('Remove card', { iconName: 'trash-2', className: 'card-button', onClick: () => {
      const { id, n } = view.item; const now = sayClosedUp(client.board, [id]);
      client.dispatch([{ op: 'remove', ids: [id] }], `Removed card ${n}`);
      onStatus?.(`Removed card ${n}. ${now && `${now} `}Undo brings it back.`);
    } });
    view.live = [
      h('div', { class: 'card-plate' }, h('div', { class: 'card-plate-rows' }, view.now.node, view.figures.node, view.strip.node)),
      h('footer', { class: 'card-foot' }, view.prs.node, view.model, shield(view.swarm), shield(view.open)),
    ];
    shield(view.prs.node);
    view.goneText = h('p', { text: 'Its log file was moved or deleted, so there is nothing left to track. Notes and arrows around it stay.' });
    view.gone = [h('div', { class: 'card-gone' }, view.goneText), h('footer', { class: 'card-foot' }, h('span', { class: 'card-model' }), shield(view.remove))];
    view.loading = [h('div', { class: 'card-plate' }, h('div', { class: 'card-plate-rows card-skeleton', 'aria-hidden': 'true' }, h('span'), h('span'), h('span'))), h('footer', { class: 'card-foot' })];
    view.body = h('div', { class: 'card-body' });
    view.where = h('p', { class: 'card-where' }, view.project, view.branch);
    view.face = h('div', { class: 'card-face' },
      h('header', { class: 'card-head' }, view.num, view.state.node),
      h('div', { class: 'card-name' }, view.title, view.where),
      view.body);
    view.root = h('article', { class: 'card card--session' }, view.face);
    view.tick = (at) => view.now.tick(at);
    el.replaceChildren(view.root);
    return view;
  }

  function mode(view, name) {
    if (view.mode === name) return;
    view.mode = name;
    view.body.replaceChildren(...view[name]);
  }

  function render(view) {
    const { item } = view;
    const session = client.session(item.sessionId);
    put(view.num, item.n ?? '');
    const state = session ? session.state : client.ready ? 'gone' : 'loading';
    attr(view.root, 'data-state', state);
    mode(view, session ? 'live' : state);
    if (!session) {
      clock.seconds(view.tick, false);
      view.state.set(state);
      const heading = state === 'gone' ? 'This session is no longer on disk' : 'Reading this session';
      put(view.title, heading); show(view.where, false);
      attr(view.root, 'aria-label', `Card ${item.n}: ${heading}`);
      return;
    }
    const name = title(session);
    put(view.title, name); attr(view.title, 'data-untitled', isUntitled(session));
    put(view.project, session.project); put(view.branchName, session.branch || ''); show(view.branch, Boolean(session.branch)); show(view.where, true);
    view.figures.set(session);
    const madeBy = model(session.model);
    put(view.model, madeBy || ''); show(view.model, !session.prs?.length);
    const total = session.subagents?.total || 0; const running = session.subagents?.running || 0;
    const swarms = total > 0 && Boolean(onSwarm);
    show(view.swarm, swarms);
    view.prs.set(session.prs, swarms || session.prs?.length > 2 ? 1 : 2);
    put(view.swarm.words, `Swarm ${total}`);
    attr(view.swarm, 'aria-label', `Swarm ${total}: put ${count(total, 'subagent')} on the board${running ? `, ${running} running` : ''}`);
    attr(view.open, 'aria-label', `Open ${item.n}, ${name}`);
    clock.seconds(view.tick, view.now.set(session));
    renderTimes(view, Date.now(), session);
  }

  function renderTimes(view, now, session = client.session(view.item.sessionId)) {
    if (!session) return;
    const when = whenText(session, now);
    view.state.set(session.state, when);
    view.strip.set(session, now);
    attr(view.root, 'aria-label', `Card ${view.item.n}: ${title(session)}. ${view.state.node.textContent}`);
  }

  clock.minute((now) => { for (const view of views.values()) renderTimes(view, now); });

  function mount(el, item) { const view = build(el); view.item = item; views.set(el, view); render(view); }

  return {
    renderer: {
      mount,
      update(el, item) { const view = views.get(el); if (!view) { mount(el, item); return; } view.item = item; render(view); },
      unmount(el) { const view = views.get(el); if (!view) return; clock.seconds(view.tick, false); views.delete(el); },
    },
    refresh() { for (const view of views.values()) render(view); },
  };
}
