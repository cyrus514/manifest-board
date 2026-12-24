#!/usr/bin/env node
// Post to the Manifest board from a terminal, a script or a Claude Code session.
import { DEFAULT_SIZE, isDrawn } from '../web/js/shared/ops.js';
import { parse, parseAll } from '../web/js/command/parse.js';

const HELP = `Post to the Manifest board.

  manifest note "text" [--color red] [--near 3]   Add a note
  manifest draw "a chart of ..." [--wait]         Ask Claude to draw; --wait stays until it is done
  manifest do "connect 3 to 5"                    Run a command, as in the bar on the board
  manifest refresh 7                              Read the data behind 7 again; without a number, all of it
  manifest apps                                   List the apps the board can read
  manifest list                                   List what is on the board, by number
  manifest undo                                   Take back the last change
  manifest redo                                   Put it back

  --port 4848                                     The port the board runs on`;

class Stop extends Error {}
const args = process.argv.slice(2);
const flags = {}; const words = [];
const TAKES = new Set(['color', 'near', 'port']); const BARE = new Set(['wait', 'help']);

function read() {
  for (let i = 0; i < args.length; i += 1) {
    const m = args[i].match(/^--([a-z]+)(?:=(.*))?$/) || (args[i] === '-h' && [0, 'help']);
    if (!m) { words.push(args[i]); continue; }
    if (BARE.has(m[1])) flags[m[1]] = true;
    else if (TAKES.has(m[1])) { flags[m[1]] = m[2] ?? args[i += 1]; if (flags[m[1]] === undefined) throw new Stop(`--${m[1]} needs a value`); } else throw new Stop(`There is no option ${args[i]}. Run "manifest help" to see them.`);
  }
}

let base = '';
async function api(method, path, body) {
  let res;
  try { res = await fetch(base + path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) }); } catch { throw new Stop(`The board is not running at ${base}. Start it with "npm start" in the Manifest folder, then try again.`); }
  const data = await res.json().catch(() => null);
  if (!data) throw new Stop(`Something else is running at ${base}. Use --port to say where the board is.`);
  if (!res.ok) throw new Stop(data.error || `The board answered ${res.status}`);
  return data;
}
const change = (step) => api('POST', '/api/ops', { ops: step.ops, label: step.label, origin: 'cli' });

async function note(state, text) {
  if (!text) throw new Stop('Say what the note should say: manifest note "ship on Friday"');
  const where = `${flags.color ? ` in ${flags.color}` : ''}${flags.near ? ` next to ${flags.near}` : ''}`;
  // The placement and colour rules are the board's own. The words go in afterwards, so they are never read as a command.
  const step = parse(`add a note${where} saying x`, { board: state.board, sessions: state.sessions, by: 'cli' });
  if (step.kind !== 'ops') throw new Stop(step.kind === 'problem' ? step.say : `Could not read ${where.trim()}. Use --color red and --near 3.`);
  const { item } = step.ops[0]; item.text = text.slice(0, 8000);
  item.h = Math.max(DEFAULT_SIZE.note.h, Math.min(900, Math.ceil(text.length / 20) * 28 + 48));
  const { applied } = await change(step);
  return `Added note ${applied[0].item.n}${flags.near ? ` next to ${flags.near}` : ''}`;
}

async function drawing(request) {
  const job = await api('POST', '/api/ai', request);
  if (!flags.wait) return 'Claude is drawing it on the board. Use --wait to stay until it is done.';
  let said = '';
  for (;;) {
    await new Promise((ok) => setTimeout(ok, 700));
    const state = await api('GET', '/api/state'); const now = state.jobs.find((j) => j.id === job.id);
    if (!now) throw new Stop('The board lost track of that drawing. It may have been restarted.');
    if (now.say && now.say !== said && !now.endedAt) { said = now.say; console.log(said); }
    if (now.state === 'failed') throw new Stop(now.error || 'Claude could not draw that');
    if (now.state === 'cancelled') throw new Stop(now.say || 'Stopped');
    if (now.state !== 'done') continue;
    const numbers = now.items.map((id) => state.board.items[id]?.n).filter(Boolean);
    return numbers.length ? `Done. ${numbers.length === 1 ? 'It is number' : 'They are numbers'} ${numbers.join(', ')}.` : now.say || 'Done';
  }
}

async function step(which, times = 1) {
  let say = '';
  for (let i = 0; i < times; i += 1) { const done = await api('POST', `/api/${which}`, {}); if (!done.ok) { if (i) break; throw new Stop(done.say); } say = done.say; }
  return say;
}

/** Asks for fresh data and stays until it is there. */
async function refresh(state, ids) {
  const { names } = await api('POST', '/api/feeds/refresh', { ids });
  if (!names.length) return 'Nothing on the board reads from another app yet';
  const keys = Object.values(state.board.items).filter((i) => !ids.length || ids.includes(i.id)).flatMap((i) => i.feeds || []).map((f) => f.key);
  for (let i = 0; i < 260; i += 1) {
    await new Promise((ok) => setTimeout(ok, 700));
    const { feeds } = await api('GET', '/api/state'); const now = keys.map((key) => feeds[key]).filter(Boolean);
    if (now.some((f) => f.state === 'loading')) continue;
    const failed = now.find((f) => f.state === 'failed'); if (failed) throw new Stop(`${failed.name} was not read: ${failed.error}`);
    return `Up to date: ${names.join(', ')}`;
  }
  throw new Stop('It is taking longer than usual. The board shows it when it is there.');
}
const apps = ({ sources }) => sources.list.map((s) => `${s.name.padEnd(18)}  ${s.state === 'ready' ? `"${s.say}"` : 'Sign in at claude.ai/settings/connectors'}`).join('\n');

async function run(state, text) {
  if (!text) throw new Stop('Say what to do: manifest do "connect 3 to 5"');
  const steps = parseAll(text, { board: state.board, sessions: state.sessions, sources: state.sources?.list, by: 'cli' });
  const HERE = { undo: (a) => step('undo', a.times), redo: (a) => step('redo', a.times), refresh: (a) => refresh(state, a.ids), ready: async (a) => { const { applied } = await api('POST', '/api/ready', a); return `Added ${applied[0].item.title}. It is number ${applied[0].item.n}.`; } };
  const view = steps.find((s) => s.kind === 'view' && s.action !== 'say' && !HERE[s.action] && s.args.name !== 'apps');
  if (view) throw new Stop('That changes what is on screen, so it needs the page. Say it in the bar on the board.');
  const said = [];
  for (const s of steps) {
    if (s.kind === 'problem') { if (s.tone !== 'info') throw new Stop([...said, s.say].join('\n')); said.push(s.say); }
    if (s.kind === 'ai') said.push(await drawing({ prompt: s.prompt, targets: s.targets }));
    if (s.kind === 'view') said.push(s.action === 'say' ? s.say : s.action === 'panel' ? apps(state) : await HERE[s.action](s.args));
    if (s.kind === 'ops') { await change(s); said.push(s.say); }
  }
  return said.join('\n');
}

function list({ board, sessions }) {
  const items = board.order.map((id) => board.items[id]).filter((i) => isDrawn(i.type) && i.n).sort((a, b) => a.n - b.n);
  if (!items.length) return 'The board is empty';
  const width = String(items.at(-1).n).length;
  return items.map((i) => {
    const s = i.type === 'session' && sessions.find((x) => x.id === i.sessionId);
    const text = i.type === 'session' ? (s ? `${s.title} (${s.state})` : 'no longer on disk') : i.text || i.title || '';
    return `${String(i.n).padStart(width)}  ${i.type.padEnd(7)}  ${String(text).replace(/\s+/g, ' ').slice(0, 100)}`.trimEnd();
  }).join('\n');
}

try {
  read();
  const [command, ...rest] = words; const text = rest.join(' ').trim();
  if (!command || command === 'help' || flags.help) { console.log(HELP); process.exit(0); }
  const port = Number(flags.port ?? 4848);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Stop('--port needs a number, for example --port 4848');
  base = `http://localhost:${port}`;
  const COMMANDS = {
    note: async () => note(await api('GET', '/api/state'), text),
    draw: () => { if (!text) throw new Stop('Say what to draw: manifest draw "a chart of tool calls per day"'); return drawing({ prompt: text }); },
    do: async () => run(await api('GET', '/api/state'), text), list: async () => list(await api('GET', '/api/state')),
    refresh: async () => run(await api('GET', '/api/state'), `refresh ${text}`.trim()), apps: async () => apps(await api('GET', '/api/state')),
    undo: () => step('undo'), redo: () => step('redo'),
  };
  if (!Object.hasOwn(COMMANDS, command)) throw new Stop(`There is no command "${command}". Run "manifest help" to see them.`);
  console.log(await COMMANDS[command]());
} catch (error) {
  console.error(error instanceof Stop ? error.message : `That did not work: ${error.message}`);
  process.exitCode = 1;
}
