// Every number, time and name the session views print goes through here, so they all read the same way.

export const NOT_RECORDED = 'not recorded';
const MIN = 60_000; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const locale = typeof navigator !== 'undefined' && /^en/i.test(navigator.language || '') ? navigator.language : 'en-US';
const finite = (v) => typeof v === 'number' && Number.isFinite(v);
const short = (v) => (v < 99.95 ? v.toFixed(1).replace(/\.0$/, '') : String(Math.round(v)));

/** 1,284 / 12.9K / 368K / 1.2M */
export function number(n) {
  if (!finite(n)) return NOT_RECORDED;
  if (Math.abs(n) < 10_000) return Math.round(n).toLocaleString('en-US');
  if (n < 999_500) return `${short(n / 1e3)}K`;
  if (n < 999_500_000) return `${short(n / 1e6)}M`;
  return `${short(n / 1e9)}B`;
}

export function money(n) {
  if (!finite(n)) return NOT_RECORDED;
  if (n > 0 && n < 0.01) return '<$0.01';
  if (n < 1000) return `$${n.toFixed(2)}`;
  return `$${number(n)}`;
}

export const plural = (n, one, many = `${one}s`) => (n === 1 ? one : many);
export const count = (n, one, many) => `${number(n)} ${plural(n, one, many)}`;

/** "42 s", "3 min", "2 h 10 min", "3 d 4 h" */
export function duration(ms) {
  if (!finite(ms)) return NOT_RECORDED;
  const t = Math.max(0, ms);
  if (t < MIN) return `${Math.floor(t / 1000)} s`;
  if (t < HOUR) return `${Math.floor(t / MIN)} min`;
  const [big, small, a, b] = t < DAY ? [HOUR, MIN, 'h', 'min'] : [DAY, HOUR, 'd', 'h'];
  const rest = Math.floor((t % big) / small);
  return `${Math.floor(t / big)} ${a}${rest ? ` ${rest} ${b}` : ''}`;
}

const sameYear = (a, b) => new Date(a).getFullYear() === new Date(b).getFullYear();
export const date = (at, now = Date.now()) => new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(sameYear(at, now) ? {} : { year: 'numeric' }) }).format(at);
export const clockTime = (at) => new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(at);

/** "just now", "4 min ago", "3 h ago", "2 days ago", then the date */
export function ago(at, now = Date.now()) {
  if (!finite(at)) return NOT_RECORDED;
  const t = Math.max(0, now - at);
  if (t < MIN) return 'just now';
  if (t < HOUR) return `${Math.floor(t / MIN)} min ago`;
  if (t < DAY) return `${Math.floor(t / HOUR)} h ago`;
  if (t < 7 * DAY) return `${Math.floor(t / DAY)} ${plural(Math.floor(t / DAY), 'day')} ago`;
  return date(at, now);
}

/** The same, cut down for a narrow column: "now", "4 min", "3 h", "2 d", "12 Dec" */
export function agoShort(at, now = Date.now()) {
  if (!finite(at)) return '';
  const t = Math.max(0, now - at);
  if (t < MIN) return 'now';
  if (t < HOUR) return `${Math.floor(t / MIN)} min`;
  if (t < DAY) return `${Math.floor(t / HOUR)} h`;
  if (t < 7 * DAY) return `${Math.floor(t / DAY)} d`;
  return date(at, now);
}

export function dayName(at, now = Date.now()) {
  const start = (v) => new Date(v).setHours(0, 0, 0, 0);
  const days = Math.round((start(now) - start(at)) / DAY);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : date(at, now);
}

/** "claude-opus-5-6" to "Opus 5.6". An id it does not know is shown as it is. */
export function model(id) {
  if (!id || id.startsWith('<')) return null;
  const name = id.replace(/^.*claude-/, '').replace(/\[.*$/, '').replace(/[@:].*$/, '').replace(/-v\d+$/, '').replace(/-\d{8}$/, '').replace(/-latest$/, '');
  const parts = name.split('-');
  const family = parts.find((p) => /^[a-z]{3,}$/.test(p));
  if (!/claude-/.test(id) || !family) return id;
  const version = parts.filter((p) => /^\d{1,2}$/.test(p)).join('.');
  return family[0].toUpperCase() + family.slice(1) + (version ? ` ${version}` : '');
}

const ENTRY = { cli: 'Terminal', 't3-code': 'T3 Code', 'claude-desktop': 'Claude desktop app', 'claude-vscode': 'VS Code', 'claude-jetbrains': 'JetBrains', 'sdk-ts': 'Another app (Agent SDK, TypeScript)', 'sdk-py': 'Another app (Agent SDK, Python)', 'sdk-cli': 'A script (claude -p)' };
export const entrypoint = (id) => (id ? ENTRY[id] || id : NOT_RECORDED);

/** "mcp__github__create_issue" to "github create issue" */
export const tool = (name) => (!name ? '' : name.startsWith('mcp__') ? name.slice(5).replace(/__/g, ' ').replace(/_/g, ' ').trim() : name === 'Task' ? 'Agent' : name);

/** "/Users/ada/code/shop" to "~/code/shop" */
export const homePath = (path) => String(path || '').replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, '~');
/** A file as the project sees it. */
export const filePath = (path, cwd) => (cwd && path.startsWith(`${cwd}/`) ? path.slice(cwd.length + 1) : homePath(path));

/** Session text as one plain line: Markdown marks and line breaks out, words untouched. */
export function plain(text) {
  return String(text || '')
    .replace(/```[\w-]*\n?/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}|>|[-*+])\s+/gm, '')
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export const STATES = {
  waiting: 'Waiting on you',
  working: 'Working',
  idle: 'Idle',
  ended: 'Ended',
};
export const STATE_ORDER = Object.keys(STATES);

const UNTITLED = 'Untitled session';
export const title = (session) => plain(session && session.title) || UNTITLED;
export const isUntitled = (session) => title(session) === UNTITLED;

const ASKS = /^(AskUserQuestion)$|__(request_secret|request_access)$/;
const PLANS = /^(ExitPlanMode|EnterPlanMode)$/;

/** What a session is doing, or the last thing said. `since` is set only when an elapsed time means something. */
export function nowOf(session) {
  const { state, now, lastReply, lastPrompt } = session;
  // The tracker already writes the call as one line, such as "Edit app.css".
  const action = now ? plain(now.detail) || tool(now.tool) : '';
  if (state === 'working') return { label: '', text: action || 'Thinking', since: now && finite(now.since) ? now.since : null, live: true };
  if (state === 'waiting' && now) {
    const label = ASKS.test(now.tool) ? 'Question' : PLANS.test(now.tool) ? 'Plan' : 'Needs your OK';
    return { label, text: action.replace(/^(Question|Plan): /, ''), since: null };
  }
  if (lastReply) return { label: 'Last reply', text: plain(lastReply), since: null };
  if (lastPrompt) return { label: 'You asked', text: plain(lastPrompt), since: null };
  return { label: '', text: 'Nothing said yet', since: null };
}

const KINDS = { prompt: 'Prompt', reply: 'Reply', tool: 'Tool', agent: 'Subagent', compact: 'Context compacted', error: 'Error' };
/** A timeline entry as [label, words]. A tool's own name is its label: "Edit app.css" reads as Edit, app.css. */
export function eventWords(event) {
  const text = plain(event.text);
  const cut = (label) => [label, text.slice(label.length).replace(/^[:\s]+/, '')];
  if (event.kind === 'tool') {
    const name = tool(event.tool);
    if (name && text.startsWith(name)) return cut(name);
    const before = /^([^:]{1,60}): /.exec(text);
    return before ? cut(before[1]) : [text || name || KINDS.tool, ''];
  }
  if (event.kind === 'agent') return [KINDS.agent, text.replace(/^(Agent|Task):?\s*/, '')];
  if (event.kind === 'error' && text.startsWith('Failed')) return cut('Failed');
  const label = KINDS[event.kind] || event.kind;
  return text.toLowerCase().startsWith(label.toLowerCase()) && event.kind === 'compact' ? cut(label) : [label, text];
}

/** The 60 one-minute counts, moved on to the present: minutes that passed since the last update had nothing in them. */
export function activityAt(session, now = Date.now()) {
  const source = session.activity || [];
  const passed = Math.max(0, Math.floor((now - (session.activityEndsAt || now)) / MIN));
  return Array.from({ length: 60 }, (_, i) => source[i + passed + source.length - 60] || 0);
}

export function safeUrl(url) {
  try { const u = new URL(url); return u.protocol === 'https:' ? u.href : null; } catch { return null; }
}
