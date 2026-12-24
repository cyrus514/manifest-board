// The counts in the top bar, and today's figures as quiet text.
import { attr, h, keyed, put, show } from './dom.js';
import { STATES, count } from './format.js';

const SHOWN = ['working', 'waiting', 'idle'];

export function createTally({ client }) {
  const roots = new Map();

  function render({ root, buttons, today, onPick }) {
    const totals = Object.fromEntries(SHOWN.map((state) => [state, client.sessions.filter((s) => s.state === state).length]));
    keyed(buttons, client.ready ? SHOWN.filter((state) => state !== 'waiting' || totals.waiting) : [], (state) => state,
      (state) => h('button', { type: 'button', class: `tally-button is-${state}`, onclick: () => onPick?.(state) }, h('b'), h('span', { text: STATES[state] })),
      (node, state) => { put(node.firstChild, totals[state]); node.disabled = !totals[state]; attr(node, 'aria-label', `${totals[state]} ${STATES[state]}`); });
    const day = client.stats?.today;
    put(today, client.ready ? (day ? `Today: ${count(day.prompts, 'prompt')}, ${count(day.toolCalls, 'tool call')}` : '') : 'Reading your sessions');
    show(today, today.textContent !== '');
    attr(root, 'aria-busy', client.ready ? null : 'true');
  }

  return {
    render(root, onPick) {
      const view = { root, onPick, buttons: h('div', { class: 'tally-counts' }), today: h('p', { class: 'tally-today' }) };
      root.replaceChildren(view.buttons, view.today);
      roots.set(root, view); render(view);
    },
    refresh() { for (const view of roots.values()) render(view); },
  };
}
