// Everything on the board that is printed rather than drawn: session cards, subagent cards, the panel and the top-bar counts.
import { createAgentCards } from './agent.js';
import { createSessionCards } from './card.js';
import { createClock } from './clock.js';
import { createDetailPanel } from './detail.js';
import { createDetails } from './details.js';
import { createSessionList } from './list.js';
import { createTally } from './tally.js';

/**
 * onOpen(item), onSwarm(item) get the board item of the card. onStatus(text) shows a line above the command bar.
 * near() may return {x,y}, the board point a session added from the list should land close to.
 */
export function createSessionViews({ client, onOpen, onSwarm, onStatus, onSteps, near }) {
  const clock = createClock();
  const details = createDetails(client);
  const cards = createSessionCards({ client, clock, onOpen, onSwarm, onStatus });
  const agents = createAgentCards({ client, clock, details, onOpen });
  const detail = createDetailPanel({ client, clock, details, onStatus, onSteps });
  const list = createSessionList({ client, clock, near, onStatus });
  const tally = createTally({ client });

  // Several events can land in one go; each view still renders once.
  let queued = false;
  const later = (fn) => { if (queued) return; queued = true; queueMicrotask(() => { queued = false; fn(); }); };
  function refresh() { later(() => { details.refresh(); for (const view of [cards, agents, detail, list, tally]) view.refresh(); }); }

  client.on('sessions', refresh);
  client.on('reset', refresh);
  client.on('board', ({ ops }) => { if (ops.some((op) => op.op === 'add' || op.op === 'remove')) refresh(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

  return {
    renderers: { session: cards.renderer, agent: agents.renderer },
    renderDetail: detail.render,
    renderList: list.render,
    tally: tally.render,
    refresh,
  };
}
