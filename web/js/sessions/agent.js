// The subagent card: a smaller plate. Its facts come from the parent session's detail.
import { attr, button, h, put, shield, show } from './dom.js';
import { duration, model, number, plain, plural } from './format.js';
import { stateStrip } from './parts.js';

const WORDS = { working: 'Working', done: 'Done', gone: 'Not on disk', loading: 'Loading', failed: 'Not loaded' };

export function createAgentCards({ client, clock, details, onOpen }) {
  const views = new Map();

  function build(el) {
    const view = { el, item: null };
    view.num = h('span', { class: 'num-plate' });
    view.state = stateStrip(WORDS);
    view.open = shield(button('Open', { className: 'card-button', onClick: () => onOpen?.(view.item) }));
    view.title = h('h3', { class: 'card-title' });
    view.kind = h('p', { class: 'card-where' });
    view.calls = h('b'); view.callsLabel = h('span'); view.ran = h('b'); view.ranLabel = h('span');
    view.plate = h('p', { class: 'agent-plate' }, h('span', {}, view.calls, ' ', view.callsLabel), h('span', {}, view.ran, ' ', view.ranLabel));
    view.root = h('article', { class: 'card card--agent' }, h('div', { class: 'card-face' },
      h('header', { class: 'card-head' }, view.num, view.state.node, view.open),
      h('div', { class: 'card-name' }, view.title, view.kind), view.plate));
    view.tick = (now) => renderTime(view, now);
    el.replaceChildren(view.root);
    return view;
  }

  const agentOf = (view) => details.peek(view.item.sessionId)?.data?.agents?.find((a) => a.id === view.item.agentId) || null;

  function renderTime(view, now) {
    const agent = agentOf(view);
    if (agent) put(view.ran, duration((agent.state === 'working' ? now : agent.updatedAt) - agent.startedAt));
  }

  function render(view) {
    const { item } = view;
    const agent = agentOf(view);
    const entry = details.peek(item.sessionId);
    const state = agent ? agent.state : entry?.data || (client.ready && !client.session(item.sessionId)) ? 'gone' : entry?.error ? 'failed' : 'loading';
    attr(view.root, 'data-state', state);
    view.state.set(state);
    put(view.num, item.n ?? '');
    const name = plain(agent?.title || item.title) || 'Untitled subagent';
    put(view.title, name);
    attr(view.root, 'aria-label', `Card ${item.n}: subagent, ${name}. ${WORDS[state]}`);
    attr(view.open, 'aria-label', `Open ${item.n}, ${name}`);
    show(view.plate, Boolean(agent));
    if (agent) {
      put(view.kind, [agent.type, model(agent.model)].filter(Boolean).join(', '));
      put(view.calls, number(agent.toolCalls)); put(view.callsLabel, plural(agent.toolCalls, 'tool call'));
      put(view.ranLabel, agent.state === 'working' ? 'so far' : 'in all');
      renderTime(view, Date.now());
    } else put(view.kind, { gone: 'This subagent is no longer on disk. You can remove this card.', failed: 'Its details did not load. Open the session to try again.', loading: 'Reading this subagent' }[state]);
    clock.seconds(view.tick, agent?.state === 'working');
  }

  function unwatch(view) { view.stop?.(); view.stop = null; clock.seconds(view.tick, false); }
  function watch(view) { view.watching = view.item.sessionId; view.stop = details.watch(view.watching, () => render(view)); }
  function mount(el, item) { const view = build(el); view.item = item; views.set(el, view); watch(view); render(view); }

  return {
    renderer: {
      mount,
      update(el, item) {
        const view = views.get(el); if (!view) { mount(el, item); return; }
        view.item = item;
        if (view.watching !== item.sessionId) { unwatch(view); watch(view); }
        render(view);
      },
      unmount(el) { const view = views.get(el); if (!view) return; unwatch(view); views.delete(el); },
    },
    refresh() { for (const view of views.values()) render(view); },
  };
}
