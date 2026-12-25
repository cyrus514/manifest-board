// Real commands for the board as it is now, with numbers that exist. Pure, no DOM.
import { scenesOf } from '../shared/ops.js';
import { seen } from './words.js';

const claude = (text) => ({ text, claude: true });
const now = (text) => ({ text, claude: false });
const RANK = { waiting: 0, working: 1, idle: 2, ended: 3 };

function facts({ board, sessions = [], sources = [], selection = [] }) {
  const items = seen(board); const byId = new Map(sessions.map((s) => [s.id, s]));
  const cards = items.filter((i) => i.type === 'session').sort((a, b) => (RANK[byId.get(a.sessionId)?.state] ?? 4) - (RANK[byId.get(b.sessionId)?.state] ?? 4) || a.n - b.n);
  const shown = new Set(items.filter((i) => i.type === 'agent').map((i) => i.sessionId));
  const joined = (a, b) => items.some((i) => i.type === 'arrow' && [i.from.id, i.to.id].includes(a.id) && [i.from.id, i.to.id].includes(b.id));
  const plates = items.filter((i) => i.n).sort((a, b) => a.n - b.n);
  const pair = plates.flatMap((a, i) => plates.slice(i + 1, i + 4).map((b) => [a, b])).find(([a, b]) => !joined(a, b));
  return {
    items: plates, cards, pair, scenes: scenesOf(board), picked: selection.map((id) => board.items[id]).filter((i) => i?.n),
    swarm: cards.find((c) => byId.get(c.sessionId)?.subagents?.total > 0 && !shown.has(c.sessionId)),
    fed: plates.filter((i) => i.type === 'visual' && i.feeds?.length).at(-1), usage: plates.some((i) => i.feeds?.some((x) => x.from === 'ai-usage')),
    apps: sources.filter((s) => s.state === 'ready' && !['session', 'ai-usage', 'web', 'github', 'mac', 'screen'].includes(s.id)), screen: sources.find((s) => s.id === 'screen' && s.state === 'ready'),
    drawing: plates.filter((i) => i.type === 'visual').at(-1),
    waiting: sessions.some((s) => s.state === 'waiting'), working: sessions.some((s) => s.state === 'working'), any: sessions.length > 0,
  };
}

const upper = (text) => text.replace(/^./, (c) => c.toUpperCase());

/** Five or six commands for an empty bar. */
export function suggest(state) {
  const f = facts(state); const [a, b] = f.picked;
  return [
    b && now(`Connect ${a.n} to ${b.n}`), f.picked.length > 1 && now('Put these in a row'), a?.type === 'visual' && !b && claude(`Turn ${a.n} into a table`),
    a?.feeds?.length && now(`Refresh ${a.n}`), !f.usage && now('Show my AI usage'), !f.items.some((i) => i.type === 'app') && now('Open Gmail'), f.waiting && now('Show waiting sessions'), f.apps[0] && claude(upper(f.apps[0].say)), f.swarm && now(`Show the swarm of ${f.swarm.n}`),
    (a?.type === 'session' || f.cards[0]) && now(`Show what ${a?.type === 'session' ? a.n : f.cards[0].n} did`), f.any && claude('Chart tool calls per day for the last two weeks'), now('Make a table with columns item, cost and due date'), claude('Make a habit tracker for this week'),
    f.items.length > 3 && now('Tidy up'), f.scenes[0] ? now(`Go to ${f.scenes[0].title}`) : f.items.length > 1 && now('Save this view as Overview'),
    f.items.length > 1 && now('Show everything'), claude('Draw a mind map for planning a launch'), claude('Draw a calendar of this month'), now('Add a note saying ship on Friday'), now('Show sessions'), now('Help'),
  ].filter(Boolean).slice(0, 6);
}

/** Examples for the Skydive panel, in four groups. */
export function examples(state) {
  const f = facts(state); const first = f.cards[0] || f.items[0]; const [a, b] = f.pair || [];
  return [
    ['Track', [now(f.waiting ? 'Show waiting sessions' : f.working ? 'Show working sessions' : 'Show sessions'), f.swarm && now(`Show the swarm of ${f.swarm.n}`), f.cards[0] && now(`Show what ${f.cards[0].n} did`), f.any && now('What did I do today')]],
    ['Draw', [claude('Chart tool calls per day for the last two weeks'), f.drawing ? claude(`Turn ${f.drawing.n} into a table`) : claude('Make a habit tracker for this week'), now('Make a table with columns item, cost and due date'), now(first ? `Add a note next to ${first.n} saying check this first` : 'Add a note saying ship on Friday')]],
    ['Your apps', [now('Show my AI usage'), claude(upper(f.apps[0]?.say || 'show the weather this week')), f.screen && claude(upper(f.screen.say)), now(f.fed ? `Refresh ${f.fed.n}` : 'Show my apps')]],
    ['Arrange', [b && now(`Connect ${a.n} to ${b.n}`), now('Tidy up'), first && now(`Zoom to ${first.n}`), now(f.scenes[0] ? `Go to ${f.scenes[0].title}` : 'Save this view as Launch')]],
  ].map(([title, list]) => [title, list.filter(Boolean)]);
}
