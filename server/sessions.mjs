// Reads Claude Code's own session files and turns them into summaries. Strictly read only towards ~/.claude.
import { EventEmitter } from 'node:events';
import { execFile } from 'node:child_process';
import { chmodSync, mkdirSync, renameSync, watch, writeFileSync } from 'node:fs';
import { open, readdir, readFile, stat } from 'node:fs/promises';
import { basename, join, sep } from 'node:path';
import { helperNotice, work } from './work.mjs';

const SCHEMA = 3;            // raise when the parsed shape changes: old caches are then rebuilt
const CHUNK = 1 << 20;
const MINUTE = 60000;
const TIMELINE = 80;
const POLL_MS = 2000;
const SCAN_SHARE = 100;       // a full look at the folder may take at most 1/100 of the time
const SETTLE_MS = 120;       // wait this long after a file event so a burst of lines is read once
const SAVE_MS = 10000;
const PERMISSION_MS = 30000; // a call that normally starts within seconds and has not after this long is waiting for a permission
const QUIET_AGENT_MS = 15 * MINUTE;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/* ---- Text ---- */
const cut = (text, max) => (text.length > max ? `${text.slice(0, max - 1).replace(/[\uD800-\uDBFF]$/, '').trimEnd()}…` : text);
const oneLine = (text, max) => cut(String(text ?? '').replace(/\s+/g, ' ').trim(), max);
const plain = (text) => text.replace(/\[([^\]]+)\]\((?:https?:|\/|file:)[^)]*\)/g, '$1').replace(/^#{1,6} +/gm, '').replace(/\*\*|`/g, '');
const WRAPPERS = /<(system-reminder|pasted_content|ide_opened_file|ide_selection|ide_diagnostics|new-diagnostics|local-command-caveat)\b[^>]*>[\s\S]*?<\/\1[^>]*>/g;
const INJECTED = /^<(command-|local-command|bash-|task-notification|cross-session-message|agent-message|teammate-message|user-prompt-submit-hook|user-memory-input)/;
const FROM_T3_AGENT = /^\[T3 Code: the agent in T3 thread [^\n]*?not the user\.\]\s*/;

const textOf = (content) => (typeof content === 'string' ? content : Array.isArray(content) ? content.filter((b) => b?.type === 'text').map((b) => b.text || '').join('\n') : '');

/** The words a person typed, without what tools wrapped around them. */
export function cleanPrompt(raw) {
  let text = raw;
  // T3 puts a whole recap in front of the typed message when a thread changes hands.
  if (/^Context handoff \(/.test(text)) { const cutAt = text.lastIndexOf('\nUser message:\n'); if (cutAt >= 0) text = text.slice(cutAt + 15); }
  const pasted = /<pasted_content\b/.test(text);
  text = text.replace(WRAPPERS, ' ').replace(FROM_T3_AGENT, '').replace(/\[File: ([^;\]]+); ref=[^\]]*\]/g, '[File: $1]').trim();
  return text || (pasted ? 'Pasted text' : '');
}

/** Who sent a user line: 'person', 'agent' (another agent or a script), or null for text the tools injected. */
export function senderOf(line, raw) {
  if (line.isMeta || line.isSidechain || line.isCompactSummary || line.isVisibleInTranscriptOnly) return null;
  const origin = line.turnOrigin ?? line.origin?.kind ?? null;
  if (origin && origin !== 'human' && origin !== 'sdk') return null;
  const text = raw.replace(WRAPPERS, ' ').trim();
  if (INJECTED.test(text) || text.startsWith('[Request interrupted by user')) return null;
  // T3's own notices arrive marked like typed messages, so only their wording gives them away.
  if (/^Update on pull request #\d+ [^\n]*T3 Code is watching|^Note: the T3 server restarted, and /.test(text)) return null;
  if (FROM_T3_AGENT.test(text) || text.startsWith('Delegated task node:')) return 'agent';
  // T3 Code drives sessions through the SDK, so its typed messages say 'sdk'. Plain scripts use an 'sdk-…' entrypoint.
  if (origin !== 'human' && /^sdk/.test(line.entrypoint || '')) return 'agent';
  return 'person';
}

const words = (name) => { const s = name.replace(/[_-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };
export function toolLabel(name) {
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (!mcp) return name;
  return SESSION_ID.test(mcp[1]) ? words(mcp[2]) : `${words(mcp[2])} (${words(mcp[1])})`;
}
/** One short human line for a tool call, such as "Edit app.css" or "Bash: Run the tests". */
export function describeCall(name, input) {
  const i = input && typeof input === 'object' ? input : {};
  const say = (label, value) => { const v = typeof value === 'string' ? oneLine(value, 140) : ''; return v ? `${label}: ${v}` : label; };
  switch (name) {
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': return `${name} ${basename(String(i.file_path || '')) || 'a file'}`;
    case 'NotebookEdit': return `Edit ${basename(String(i.notebook_path || '')) || 'a notebook'}`;
    case 'Bash': return say('Bash', i.description || i.command);
    case 'Agent': case 'Task': return say('Agent', i.description || i.subagent_type);
    case 'AskUserQuestion': return say('Question', i.questions?.[0]?.question);
    case 'ExitPlanMode': return 'Plan ready to review';
    default: return say(toolLabel(name), [i.description, i.title, i.query, i.pattern, i.skill, i.subject, i.url, i.name].find((v) => typeof v === 'string' && v));
  }
}
const editedPath = (name, input) => (/^(Edit|Write|MultiEdit)$/.test(name) ? input?.file_path : name === 'NotebookEdit' ? input?.notebook_path : null) || null;
/** Calls that stop until the person answers. */
const asksPerson = (name) => /^(AskUserQuestion|ExitPlanMode|EnterPlanMode)$|__(request_secret|request_access)$/.test(name);

export const shellQuote = (text) => `'${String(text).replace(/'/g, `'\\''`)}'`;

/* ---- Local days ---- */
const pad = (n) => String(n).padStart(2, '0');
const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const quarterDays = new Map();
/** Local date of a moment. Cached per quarter hour: no time zone changes its date inside one. */
function dayOf(ms) {
  const q = Math.floor(ms / 900000);
  let key = quarterDays.get(q);
  if (!key) { key = dayKey(new Date(ms)); quarterDays.set(q, key); }
  return key;
}

/* ---- One transcript, parsed ---- */
const MAPS = ['msgs', 'calls', 'asks', 'files', 'minutes', 'open'];
const fresh = (slug, agent) => ({
  slug, agent, rev: 0, offset: 0, size: 0, mtime: 0, ino: 0, sig: '',
  first: 0, last: 0, home: null, firstCwd: null, branch: null, entrypoint: null,
  customTitle: null, agentName: null, aiTitle: null, firstPrompt: null, firstSent: null, lastPrompt: null, lastReply: null,
  model: null, context: null, compactions: 0, cost: null, added: null, removed: null, errors: 0, down: false, turnOpen: false,
  prs: [], timeline: [], starts: [], turns: [], // turns: each request and what came of it, see work.mjs
  msgs: new Map(),    // message id -> [day, model, input, output, cacheRead, cacheWrite]
  calls: new Map(),   // tool call id -> [day, name]
  asks: new Map(),    // prompt uuid -> day
  files: new Map(),   // path -> edits
  minutes: new Map(), // epoch minute -> calls plus messages
  open: new Map(),    // tool call id -> {name, detail, at, msg, path, side, started}
});
const pack = (s) => { const out = { ...s }; for (const k of MAPS) out[k] = [...s[k]]; return out; };
const unpack = (raw) => { const s = { ...fresh(), ...raw }; for (const k of MAPS) { if (!Array.isArray(raw[k])) throw new Error('bad cache'); s[k] = new Map(raw[k]); } return s; };

const slugify = (path) => path.replace(/[^a-zA-Z0-9]/g, '-');
/** Claude names a project folder after its path; very long ones are cut and get a hash. */
const belongs = (path, slug) => { const s = slugify(path); return s === slug || (s.length > 200 && slug.startsWith(s.slice(0, 200))); };

function touch(s, at) { if (!at) return; if (!s.first || at < s.first) s.first = at; if (at > s.last) s.last = at; }
function bump(s, at) {
  if (!at) return;
  const minute = Math.floor(at / MINUTE);
  s.minutes.set(minute, (s.minutes.get(minute) || 0) + 1);
  if (s.minutes.size > 240) { const newest = Math.max(...s.minutes.keys()); for (const m of s.minutes.keys()) if (m < newest - 60) s.minutes.delete(m); }
}
function log(s, entry) {
  if (s.agent) return;
  s.timeline.push({ ...entry, text: oneLine(entry.text, 200) });
  if (s.timeline.length > TIMELINE + 40) s.timeline.splice(0, s.timeline.length - TIMELINE);
}
function trouble(s, at, text) { if (!s.down) { s.errors += 1; log(s, { at, kind: 'error', text: text || 'The connection to Claude failed' }); } s.down = true; }

function addPrompt(s, id, at, raw, who, picture, queued = false) {
  s.open.clear();
  s.turnOpen = true;
  const text = cleanPrompt(raw) || (picture ? 'Picture' : '');
  if (!helperNotice(raw) && (who === 'agent' || !s.asks.has(id))) work.request(s, { at, who, ask: text, queued });
  if (who === 'agent') { s.firstSent ??= cut(text, 300); log(s, { at, kind: 'prompt', text: `From another agent: ${text}` }); return; }
  if (s.asks.has(id)) return;
  s.asks.set(id, at ? dayOf(at) : '');
  bump(s, at);
  s.firstPrompt ??= cut(text, 300);
  s.lastPrompt = oneLine(text, 280);
  log(s, { at, kind: 'prompt', text });
}

function applyUser(s, o, at, side) {
  const content = o.message?.content;
  const blocks = Array.isArray(content) ? content : [];
  const results = blocks.filter((b) => b?.type === 'tool_result');
  const mine = !s.agent && !side;
  touch(s, at);
  for (const result of results) {
    const call = s.open.get(result.tool_use_id);
    s.open.delete(result.tool_use_id);
    if (!side) s.turnOpen = true;
    // Saying no to a call, or stopping it, is the person's choice and not a failure.
    if (result.is_error) {
      const no = /^(user-rejected|interrupted)$/.test(o.toolDenialKind || '');
      if (!no) { s.errors += 1; log(s, { at, kind: 'error', text: `Failed: ${call?.detail || 'a tool call'}`, tool: call?.name }); }
      if (mine) work[no ? 'refused' : 'failed'](s, at, call?.detail || 'A step');
    } else {
      if (call?.path) { s.files.set(call.path, (s.files.get(call.path) || 0) + 1); if (mine) work.edited(s, call.path); }
      if (mine && call?.name === 'AskUserQuestion') work.answered(s, at, textOf(result.content));
    }
  }
  if (results.length || s.agent || side) return;
  const raw = textOf(content);
  const picture = blocks.some((b) => b?.type === 'image');
  if (!raw.trim() && !picture) return;
  if (raw.trimStart().startsWith('[Request interrupted by user')) { work.stopped(s, at); return; }
  const back = helperNotice(raw);
  if (back) work.helper(s, at, back);
  const who = senderOf(o, raw);
  if (who) addPrompt(s, o.uuid || `${at}`, at, raw, who, picture);
}

function applyAssistant(s, o, at, side) {
  const m = o.message || {};
  touch(s, at);
  const mine = !s.agent && !side;
  if (o.isApiErrorMessage) { trouble(s, at, textOf(m.content)); s.down = false; s.turnOpen = false; if (mine) work.broke(s, at, textOf(m.content) || 'The connection to Claude failed'); return; }
  if (!m.id || m.model === '<synthetic>') return;
  s.down = false;
  // A reply is written as one line per block, each repeating the usage: keep one record per message id, the last one.
  const u = m.usage || {};
  const known = s.msgs.get(m.id);
  if (!known) bump(s, at);
  s.msgs.set(m.id, [known ? known[0] : at ? dayOf(at) : '', m.model || '', u.input_tokens || 0, u.output_tokens || 0, u.cache_read_input_tokens || 0, u.cache_creation_input_tokens || 0]);
  if (!side) {
    if (m.model) s.model = m.model;
    const context = (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
    if (context) s.context = context;
    // A new reply can only begin once the last one's calls are settled, so anything older was abandoned.
    for (const [id, call] of s.open) if (!call.side && call.msg !== m.id) s.open.delete(id);
    s.turnOpen = m.stop_reason !== 'end_turn';
  }
  for (const block of Array.isArray(m.content) ? m.content : []) {
    if (block?.type === 'text' && !side && block.text?.trim()) {
      const text = plain(block.text);
      s.lastReply = oneLine(text, 280);
      log(s, { at, kind: 'reply', text });
      if (mine) work.said(s, at, block.text, m.stop_reason === 'end_turn');
    } else if (block?.type === 'tool_use' && block.id && !s.calls.has(block.id)) {
      const name = String(block.name || 'Tool');
      const detail = describeCall(name, block.input);
      s.calls.set(block.id, [at ? dayOf(at) : '', name]);
      s.open.set(block.id, { name, detail, at, msg: m.id, path: editedPath(name, block.input), side, started: false });
      bump(s, at);
      if (!side) log(s, { at, kind: /^(Agent|Task)$/.test(name) ? 'agent' : 'tool', text: detail, tool: name });
      if (mine) work.did(s, at, name, block.input);
    }
  }
}

function apply(s, o) {
  const at = o.timestamp ? Date.parse(o.timestamp) || 0 : 0;
  const side = !s.agent && o.isSidechain === true;
  if (o.cwd) { s.firstCwd ??= o.cwd; if (!s.home && belongs(o.cwd, s.slug)) s.home = o.cwd; }
  if (o.entrypoint) s.entrypoint = o.entrypoint;
  if (o.gitBranch) s.branch = o.gitBranch === 'HEAD' ? null : o.gitBranch; // 'HEAD' means no repository or no branch
  switch (o.type) {
    case 'user': applyUser(s, o, at, side); break;
    case 'assistant': applyAssistant(s, o, at, side); break;
    case 'attachment': {
      // A message typed while Claude is working is only ever written here.
      const a = o.attachment || {};
      if (a.type !== 'queued_command' || a.commandMode !== 'prompt' || s.agent || side) break;
      const raw = textOf(a.prompt);
      const back = helperNotice(raw); if (back) work.helper(s, at, back);
      const who = senderOf({ isMeta: a.isMeta, origin: a.origin, entrypoint: o.entrypoint }, raw);
      if (!who || !raw.trim()) break;
      const running = new Map(s.open);
      touch(s, at);
      addPrompt(s, a.source_uuid || o.uuid, at, raw, who, false, true);
      s.open = running;
      break;
    }
    case 'system':
      if (o.subtype === 'api_error') trouble(s, at, o.error?.formatted || o.error?.message);
      else if (o.subtype === 'compact_boundary' && !side) {
        const { preTokens, postTokens } = o.compactMetadata || {};
        s.compactions += 1;
        s.context = Number.isFinite(postTokens) ? postTokens : null;
        const n = (v) => v.toLocaleString('en-US');
        log(s, { at, kind: 'compact', text: Number.isFinite(preTokens) && Number.isFinite(postTokens) ? `Context compacted from ${n(preTokens)} to ${n(postTokens)} tokens` : 'Context compacted' });
      }
      break;
    case 'custom-title': s.customTitle = o.customTitle || null; break;
    case 'agent-name': s.agentName = o.agentName || null; break;
    case 'ai-title': s.aiTitle = o.aiTitle || null; break;
    case 'relocated': if (o.relocatedCwd && belongs(o.relocatedCwd, s.slug)) s.home = o.relocatedCwd; break;
    case 'pr-link': if (o.prUrl && !s.prs.some((p) => p.url === o.prUrl)) { s.prs.push({ number: o.prNumber, url: o.prUrl, repo: o.prRepository }); if (!s.agent && !side) work.link(s, at, `pull request ${o.prNumber} in ${o.prRepository}`); } break;
    case 'cost-state':
      if (Number.isFinite(o.totalCostUSD)) s.cost = o.totalCostUSD;
      if (Number.isFinite(o.totalLinesAdded)) s.added = o.totalLinesAdded;
      if (Number.isFinite(o.totalLinesRemoved)) s.removed = o.totalLinesRemoved;
      break;
    case 'call-started': {
      const call = s.open.get(o.toolUseId);
      if (call) call.started = true;
      if (o.name && !s.starts.includes(o.name)) s.starts.push(o.name);
      break;
    }
    default:
  }
}

const WANTED = new Set(['user', 'assistant', 'system', 'attachment', 'custom-title', 'agent-name', 'ai-title', 'relocated', 'pr-link', 'cost-state', 'call-started']);
/** Decide from the first bytes whether a line is worth parsing. Most of the volume is not. */
function feed(s, line) {
  if (line.length < 3) return;
  const head = line.toString('latin1', 0, 400);
  if (head.startsWith('{"type":"') && !WANTED.has(head.slice(9, head.indexOf('"', 9)))) return;
  // Unescaped, so this is structure and never quoted text. Messages put "message" here instead.
  const attached = head.indexOf('"attachment":{"type":"');
  if (attached >= 0 && !head.startsWith('queued_command"', attached + 22)) return;
  // One damaged or unfamiliar line must not cost the rest of the file.
  try { const parsed = JSON.parse(line.toString('utf8')); if (parsed && typeof parsed === 'object') { s.rev += 1; apply(s, parsed); } } catch { /* skip it */ }
}

/** Bring one parsed transcript up to date. Returns the state to keep and whether anything changed. */
async function readTranscript(path, previous, slug, agent) {
  const same = (s, i) => s.ino === i.ino && s.size === i.size && s.mtime === i.mtimeMs;
  if (previous && same(previous, await stat(path))) return { state: previous, changed: false };
  const file = await open(path, 'r');
  try {
    let info = await file.stat();
    let s = previous;
    const signature = async (end) => {
      const length = Math.min(64, end);
      const { buffer, bytesRead } = await file.read(Buffer.alloc(length), 0, length, end - length);
      return buffer.toString('base64', 0, bytesRead);
    };
    // Continue only when the file simply grew. Anything else means it was cut, replaced or rewritten.
    if (!s || s.ino !== info.ino || info.size <= s.size || (s.offset && (await signature(s.offset)) !== s.sig)) s = fresh(slug, agent);
    let at = s.offset;
    let carry = [];
    const buffer = Buffer.allocUnsafe(Math.min(CHUNK, Math.max(65536, info.size - at + 1)));
    for (;;) {
      const { bytesRead } = await file.read(buffer, 0, buffer.length, at);
      if (!bytesRead) {
        info = await file.stat();
        if (info.size > at) continue;
        break;
      }
      const chunk = buffer.subarray(0, bytesRead);
      let start = 0;
      for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
        let line = chunk.subarray(start, end);
        if (carry.length) { carry.push(line); line = Buffer.concat(carry); carry = []; }
        feed(s, line);
        start = end + 1;
        s.offset = at + start;
      }
      if (start < bytesRead) carry.push(Buffer.from(chunk.subarray(start)));
      at += bytesRead;
    }
    // Lines are joined as bytes before decoding, so a character split across reads stays whole.
    s.size = at; s.mtime = info.mtimeMs; s.ino = info.ino;
    s.sig = s.offset ? await signature(s.offset) : '';
    return { state: s, changed: true };
  } finally { await file.close(); }
}

/* ---- Is the process behind a live file still the same one? ---- */
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
/** A leftover file can name a pid the system has since given to something else, so compare start times once. */
const sameProcess = (pid, procStart) => new Promise((ok) => {
  const expected = Date.parse(`${procStart} UTC`);
  if (!Number.isFinite(expected)) { ok(true); return; }
  execFile('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { TZ: 'UTC', LC_ALL: 'C' }, timeout: 2000 }, (error, out) => {
    const actual = Date.parse(`${String(out || '').trim()} UTC`);
    ok(!Number.isFinite(actual) || Math.abs(actual - expected) <= 2000);
  });
});

export function createSessions({ claudeDir, cacheDir }) {
  const projectsDir = join(claudeDir, 'projects');
  const liveDir = join(claudeDir, 'sessions');
  const cacheFile = join(cacheDir, 'sessions.json');
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const events = new EventEmitter();
  events.setMaxListeners(0);

  const files = new Map();    // relative path -> {rel, sid, agentId, slug, state, meta, metaAt}
  let sessions = new Map();   // session id -> {id, main, agents, rev, totals}
  let live = new Map();       // session id -> the live file's content
  const liveFiles = new Map();
  const sameProcessCache = new Map();
  let version = 0;
  let statsCache = null;
  let cached = {};
  let watchers = [];
  let timers = [];
  const dirty = new Set();
  let settleTimer = null;
  let saveTimer = null;
  let unsaved = false;
  let draining = null;
  let polling = false;
  let stopped = true;
  let nextScan = 0;
  let lastSignature = '';
  let lastMinute = 0;
  let hadActivity = false;

  /* ---- Files on disk ---- */
  function place(rel) {
    const parts = rel.split(sep);
    if (parts.length === 2 && parts[1].endsWith('.jsonl')) { const sid = parts[1].slice(0, -6); return SESSION_ID.test(sid) ? { rel, sid, agentId: null, slug: parts[0] } : null; }
    const name = parts.at(-1);
    if (parts.length >= 4 && parts[2] === 'subagents' && SESSION_ID.test(parts[1]) && /^agent-[\w-]+\.jsonl$/.test(name)) return { rel, sid: parts[1], agentId: name.slice(6, -6), slug: parts[0] };
    return null;
  }
  function regroup() {
    const next = new Map();
    for (const f of files.values()) {
      if (!f.state) continue;
      let group = next.get(f.sid);
      if (!group) { group = { id: f.sid, main: null, agents: [], rev: -1, totals: null }; next.set(f.sid, group); }
      if (f.agentId) group.agents.push(f);
      else if (!group.main || f.state.last > group.main.state.last) group.main = f;
    }
    for (const [id, group] of next) if (!group.main || !(group.main.state.asks.size || group.main.state.msgs.size || group.main.state.firstSent)) next.delete(id);
    for (const group of next.values()) group.agents.sort((a, b) => a.state.first - b.state.first);
    sessions = next;
  }
  async function sync(rel) {
    let f = files.get(rel);
    if (!f) { const where = place(rel); if (!where) return false; f = { ...where, state: null, meta: null, metaAt: 0 }; }
    const path = join(projectsDir, rel);
    let changed = false;
    try {
      const previous = f.state || cached[rel] || null;
      const read = await readTranscript(path, previous, f.slug, Boolean(f.agentId));
      changed = read.changed || !f.state;
      if (read.changed) unsaved = true;
      f.state = read.state;
      files.set(rel, f);
    } catch (error) {
      // Gone, or not readable right now. A deleted transcript leaves the list; other trouble keeps the last known state.
      if (error.code === 'ENOENT') { changed = files.delete(rel); if (changed) unsaved = true; }
      else if (!f.state) return false;
    } finally { delete cached[rel]; }
    if (f.agentId && files.has(rel)) {
      const metaPath = `${path.slice(0, -6)}.meta.json`;
      try {
        const info = await stat(metaPath);
        if (info.mtimeMs !== f.metaAt) { f.meta = JSON.parse(await readFile(metaPath, 'utf8')); f.metaAt = info.mtimeMs; changed = true; }
      } catch { /* not written yet, or half written: the next pass reads it */ }
    }
    if (changed) version += 1;
    return changed;
  }
  async function scan() {
    let found;
    try { found = await readdir(projectsDir, { recursive: true }); } catch { found = []; }
    const seen = new Set(found.filter((rel) => rel.endsWith('.jsonl') && place(rel)));
    for (const rel of seen) dirty.add(rel);
    for (const rel of files.keys()) if (!seen.has(rel)) dirty.add(rel);
  }
  async function drain() {
    while (draining) await draining;
    if (!dirty.size) return;
    draining = (async () => {
      let changed = false;
      while (dirty.size && !stopped) {
        const batch = [...dirty];
        dirty.clear();
        const next = async () => { while (batch.length && !stopped) changed = (await sync(batch.pop())) || changed; };
        await Promise.all([next(), next(), next(), next()]);
      }
      if (changed) { regroup(); saveSoon(); }
    })().finally(() => { draining = null; });
    await draining;
  }

  /* ---- Live processes ---- */
  async function readLive() {
    let names = [];
    try { names = (await readdir(liveDir)).filter((n) => /^\d+\.json$/.test(n)); } catch { /* no live folder: nothing is running */ }
    for (const name of liveFiles.keys()) if (!names.includes(name)) liveFiles.delete(name);
    const next = new Map();
    for (const name of names) {
      const pid = Number(name.slice(0, -5));
      if (!alive(pid)) { liveFiles.delete(name); continue; }
      try { liveFiles.set(name, JSON.parse(await readFile(join(liveDir, name), 'utf8'))); } catch { /* caught mid-write: keep what was there */ }
      const info = liveFiles.get(name);
      if (!info || !SESSION_ID.test(info.sessionId || '')) continue;
      if (info.procStart) {
        const key = `${pid} ${info.procStart}`;
        if (!sameProcessCache.has(key)) sameProcessCache.set(key, await sameProcess(pid, info.procStart));
        if (!sameProcessCache.get(key)) continue;
      }
      const other = next.get(info.sessionId);
      if (!other || (info.updatedAt || 0) > (other.updatedAt || 0)) next.set(info.sessionId, info);
    }
    live = next;
  }

  /* ---- Numbers ---- */
  /** Everything counted once per session, its subagents included. Recomputed only after a change. */
  function totalsOf(group) {
    const parts = [group.main, ...group.agents];
    const rev = parts.reduce((sum, p) => sum + p.state.rev, 0);
    if (group.totals && group.rev === rev) return group.totals;
    const seen = new Set();
    const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    const tools = new Map();
    const edits = new Map();
    let toolCalls = 0; let errors = 0; let updatedAt = 0;
    for (const { state: s } of parts) {
      for (const [id, m] of s.msgs) { if (seen.has(id)) continue; seen.add(id); tokens.input += m[2]; tokens.output += m[3]; tokens.cacheRead += m[4]; tokens.cacheWrite += m[5]; }
      for (const [id, [, name]] of s.calls) { if (seen.has(id)) continue; seen.add(id); toolCalls += 1; tools.set(name, (tools.get(name) || 0) + 1); }
      for (const [path, count] of s.files) edits.set(path, (edits.get(path) || 0) + count);
      errors += s.errors;
      updatedAt = Math.max(updatedAt, s.last);
    }
    group.rev = rev;
    group.totals = { tokens, toolCalls, errors, updatedAt, edits, topTools: topTools(tools, 5) };
    return group.totals;
  }
  const topTools = (tools, max) => [...tools].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([name, count]) => ({ name, label: toolLabel(name), count }));

  function agentWorking(agent, info, now) {
    if (!info) return false;
    const { last } = agent.state;
    // An agent does not outlive its process, so one last heard from before this process began is over.
    // Claude marks an agent finished as it writes the last line. Later lines mean it was sent back to work.
    if (agent.meta?.finished && last <= agent.metaAt + 3000) return false;
    return last >= (info.startedAt || 0) && now - last < QUIET_AGENT_MS;
  }
  /** Calls still without a result. One from before this process began died with the old one. */
  const openCalls = (s, info) => [...s.open.values()].filter((c) => !c.side && c.at >= (info.startedAt || 0));
  function stateOf(s, info, running, now) {
    if (!info) return 'ended';
    const status = String(info.status || '').toLowerCase();
    const calls = openCalls(s, info);
    if (info.waitingFor || /wait|permission|approv|input|block|requires_action/.test(status) || calls.some((c) => asksPerson(c.name))) return 'waiting';
    const newest = calls.at(-1);
    if (status !== 'idle' && newest && !newest.started && s.starts.includes(newest.name) && now - newest.at > PERMISSION_MS) return 'waiting';
    if (/^(busy|working|running|active)/.test(status) || running) return 'working';
    if (status === 'idle' || status === 'shell') return 'idle';
    return s.turnOpen ? 'working' : 'idle'; // a status this build does not know: go by the transcript
  }
  const isScratch = (cwd) => /\/\.t3\/scratch\/|\/scratch-workspaces\//.test(cwd);
  const folderOf = (group) => group.main.state.home || live.get(group.id)?.cwd || group.main.state.firstCwd || '';

  function summarize(group, now) {
    const s = group.main.state;
    const info = live.get(group.id) || null;
    const totals = totalsOf(group);
    const running = group.agents.filter((a) => agentWorking(a, info, now));
    const state = stateOf(s, info, running.length, now);
    const cwd = folderOf(group);
    const endMinute = Math.floor(now / MINUTE);
    const activity = new Array(60).fill(0);
    for (const { state: part } of [group.main, ...group.agents]) for (const [minute, count] of part.minutes) { const slot = minute - endMinute + 59; if (slot >= 0 && slot < 60) activity[slot] += count; }
    let doing = null;
    if (state === 'working' || state === 'waiting') {
      const calls = openCalls(s, info);
      const call = (state === 'waiting' && calls.findLast((c) => asksPerson(c.name))) || calls.at(-1);
      if (call) doing = { tool: call.name, detail: call.detail, since: call.at };
      else if (running.length && String(info.status).toLowerCase() === 'idle') { const a = running.at(-1); doing = { tool: 'Agent', detail: `Agent: ${agentTitle(a)}`, since: a.state.first }; }
    }
    return {
      id: group.id,
      title: s.customTitle || info?.name || s.agentName || s.aiTitle || oneLine(s.firstPrompt || s.firstSent, 60) || 'Untitled session',
      project: !cwd ? 'Unknown folder' : isScratch(cwd) ? 'Scratch' : basename(cwd) || cwd,
      cwd, branch: s.branch, state, live: Boolean(info),
      entrypoint: info?.entrypoint || s.entrypoint || 'unknown',
      startedAt: s.first || info?.startedAt || 0, updatedAt: totals.updatedAt || info?.startedAt || 0,
      model: s.model, lastPrompt: s.lastPrompt, lastReply: s.lastReply, now: doing,
      prompts: s.asks.size, toolCalls: totals.toolCalls, topTools: totals.topTools, filesTouched: totals.edits.size,
      tokens: totals.tokens, contextTokens: s.context, compactions: s.compactions,
      costUSD: s.cost, linesAdded: s.added, linesRemoved: s.removed,
      subagents: { total: group.agents.length, running: running.length },
      prs: s.prs, errors: totals.errors, activity, activityEndsAt: (endMinute + 1) * MINUTE,
    };
  }
  const agentTitle = (a) => oneLine(a.meta?.description, 100) || 'Untitled agent';

  function list() {
    const now = Date.now();
    return [...sessions.values()].map((group) => summarize(group, now)).sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async function detail(id) {
    const group = sessions.get(id);
    if (!group) return null;
    const now = Date.now();
    const info = live.get(id) || null;
    const { cwd, ...rest } = summarize(group, now);
    return {
      ...rest, cwd,
      agents: group.agents.map((a) => ({
        id: a.agentId, title: agentTitle(a), type: a.meta?.agentType || 'agent', model: a.state.model || a.meta?.model || null,
        state: agentWorking(a, info, now) ? 'working' : 'done', startedAt: a.state.first, updatedAt: a.state.last,
        toolCalls: a.state.calls.size, outputTokens: [...a.state.msgs.values()].reduce((sum, m) => sum + m[3], 0),
      })),
      timeline: group.main.state.timeline.slice(-TIMELINE),
      files: [...totalsOf(group).edits].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 30).map(([path, edits]) => ({ path, edits })),
      resumeCommand: `${cwd ? `cd ${shellQuote(cwd)} && ` : ''}claude --resume ${id}`,
    };
  }

  /**
   * What sessions really did, request by request. `of` is session ids, or 'today', 'yesterday' or 'week' for everything in that time.
   * Returns { sessions, rows: [{ turn, n, session, live }] }, oldest first. For one session n counts all its requests.
   */
  function workOf(of) {
    const now = Date.now(); const midnight = new Date(now).setHours(0, 0, 0, 0); const DAY = 24 * 60 * MINUTE;
    const span = { today: [midnight, Infinity], yesterday: [new Date(midnight - DAY / 2).setHours(0, 0, 0, 0), midnight], week: [new Date(midnight - 5.5 * DAY).setHours(0, 0, 0, 0), Infinity] }[of];
    const groups = span ? [...sessions.values()] : String(of).split(',').map((id) => sessions.get(id)).filter(Boolean);
    const seen = new Set(); // a forked session starts with a copy of its parent's requests
    let rows = [];
    for (const group of groups) {
      const s = group.main.state; const session = summarize(group, now); const gone = s.turnsGone || 0;
      s.turns.forEach((turn, i) => {
        if (span && !(turn.last >= span[0] && turn.at < span[1])) return;
        const key = `${turn.at}|${turn.ask}`; if (groups.length > 1 && turn.at && seen.has(key)) return; seen.add(key);
        rows.push({ turn, n: gone + i + 1, session, live: session.live && i === s.turns.length - 1 });
      });
    }
    if (groups.length > 1) { rows.sort((a, b) => a.turn.at - b.turn.at); rows = rows.slice(-300).map((r, i) => ({ ...r, n: i + 1 })); }
    const used = new Set(rows.map((r) => r.session.id));
    return { sessions: groups.map((g) => summarize(g, now)).filter((x) => !span || used.has(x.id)), rows };
  }

  function stats() {
    const today = dayKey(new Date());
    if (statsCache && statsCache.version === version && statsCache.today === today) return statsCache.value;
    const zero = () => ({ sessions: 0, prompts: 0, toolCalls: 0, outputTokens: 0 });
    const days = new Map();
    const [y, m, d] = today.split('-').map(Number);
    for (let back = 13; back >= 0; back -= 1) days.set(dayKey(new Date(y, m - 1, d - back, 12)), zero());
    const seen = new Set(); // a forked session copies its parent's lines, ids and all: count each once
    const once = (id) => !seen.has(id) && Boolean(seen.add(id));
    const projects = new Map(); const models = new Map(); const tools = new Map();
    for (const group of [...sessions.values()].sort((a, b) => a.main.state.last - b.main.state.last)) {
      const cwd = folderOf(group);
      const name = !cwd ? 'Unknown folder' : isScratch(cwd) ? 'Scratch' : basename(cwd) || cwd;
      const key = name === 'Scratch' ? name : cwd;
      const project = projects.get(key) || { project: name, cwd, ...zero(), costUSD: null };
      projects.set(key, project);
      project.cwd = cwd; // sessions come oldest first, so a shared row ends on the newest folder
      project.sessions += 1;
      if (group.main.state.cost !== null) project.costUSD = (project.costUSD || 0) + group.main.state.cost;
      const active = new Set();
      for (const { state: s } of [group.main, ...group.agents]) {
        for (const [id, day] of s.asks) { active.add(day); if (once(id)) { project.prompts += 1; if (days.has(day)) days.get(day).prompts += 1; } }
        for (const [id, [day, tool]] of s.calls) {
          active.add(day);
          if (once(id)) { project.toolCalls += 1; tools.set(tool, (tools.get(tool) || 0) + 1); if (days.has(day)) days.get(day).toolCalls += 1; }
        }
        for (const [id, [day, model, , output]] of s.msgs) {
          active.add(day);
          if (!once(id)) continue;
          project.outputTokens += output;
          if (days.has(day)) days.get(day).outputTokens += output;
          const row = models.get(model) || { model, messages: 0, outputTokens: 0 };
          row.messages += 1; row.outputTokens += output;
          models.set(model, row);
        }
      }
      for (const day of active) if (days.has(day)) days.get(day).sessions += 1;
    }
    const value = {
      today: { ...days.get(today) },
      days: [...days].map(([date, row]) => ({ date, ...row })),
      projects: [...projects.values()].sort((a, b) => b.toolCalls - a.toolCalls || b.prompts - a.prompts),
      models: [...models.values()].filter((r) => r.model).sort((a, b) => b.outputTokens - a.outputTokens),
      tools: topTools(tools, 12),
    };
    statsCache = { version, today, value };
    return value;
  }

  /* ---- Telling others ---- */
  function notice() {
    if (stopped) return;
    const now = list();
    const minute = Math.floor(Date.now() / MINUTE);
    const signature = JSON.stringify(now.map(({ activity, activityEndsAt, ...rest }) => rest));
    const active = now.some((s) => s.activity.some(Boolean));
    const changed = signature !== lastSignature;
    // The activity strip slides with the clock: worth a redraw once a minute, and only while it shows something.
    const slid = minute !== lastMinute && (active || hadActivity);
    if (!changed && !slid) return;
    lastSignature = signature; lastMinute = minute; hadActivity = active;
    events.emit('change');
  }

  /* ---- Cache ---- */
  async function loadCache() {
    cached = {};
    try {
      const raw = JSON.parse(await readFile(cacheFile, 'utf8'));
      if (raw.schema !== SCHEMA || raw.zone !== zone || raw.root !== projectsDir) return;
      for (const [rel, entry] of Object.entries(raw.files)) cached[rel] = unpack(entry);
    } catch { cached = {}; }
  }
  function saveNow() {
    clearTimeout(saveTimer); saveTimer = null;
    if (!unsaved) return;
    const out = {};
    for (const [rel, f] of files) if (f.state) out[rel] = pack(f.state);
    try {
      mkdirSync(cacheDir, { recursive: true });
      const temporary = `${cacheFile}.${process.pid}.tmp`;
      // It holds pieces of private conversations, so only this user may read it.
      writeFileSync(temporary, JSON.stringify({ schema: SCHEMA, zone, root: projectsDir, files: out }), { mode: 0o600 });
      chmodSync(temporary, 0o600);
      renameSync(temporary, cacheFile);
      unsaved = false;
    } catch (error) { console.error(`Could not save the session cache: ${error.message}`); }
  }
  function saveSoon() { if (!unsaved || saveTimer || stopped) return; saveTimer = setTimeout(saveNow, SAVE_MS); saveTimer.unref(); }

  /* ---- Watching ---- */
  function settle() {
    if (settleTimer || stopped) return;
    settleTimer = setTimeout(async () => { settleTimer = null; await drain(); notice(); }, SETTLE_MS);
    settleTimer.unref();
  }
  function startWatching() {
    const add = (dir, options, fn) => {
      try {
        const watcher = watch(dir, { persistent: false, ...options }, fn);
        watcher.on('error', () => { watcher.close(); watchers = watchers.filter((w) => w !== watcher); });
        watchers.push(watcher);
      } catch { /* the folder is not there yet: the poll and the rescan cover it */ }
    };
    add(projectsDir, { recursive: true }, (_event, name) => {
      if (!name) { nextScan = 0; return; }
      const rel = String(name).replace(/\.meta\.json$/, '.jsonl');
      if (rel.endsWith('.jsonl') && place(rel)) { dirty.add(rel); settle(); }
    });
    add(liveDir, {}, () => { poll(); });
  }
  async function poll() {
    if (polling || stopped) return;
    polling = true;
    try {
      await readLive();
      // File events only make this quicker: macOS drops some, so what is on disk is always compared as well.
      // With very many transcripts the full look gets rarer, and only the running sessions are checked every time.
      const full = Date.now() >= nextScan;
      const began = performance.now();
      if (full) await scan();
      else for (const id of live.keys()) { const group = sessions.get(id); if (group) for (const f of [group.main, ...group.agents]) dirty.add(f.rel); }
      await drain();
      if (full) nextScan = Date.now() + Math.min(MINUTE, (performance.now() - began) * SCAN_SHARE);
      notice();
    } finally { polling = false; }
  }

  return {
    async start() {
      if (!stopped) return;
      stopped = false;
      // Watch first, so nothing written while the first load runs is missed.
      startWatching();
      await Promise.all([loadCache(), readLive(), scan()]);
      await drain();
      cached = {};
      if (stopped) return;
      lastSignature = JSON.stringify(list().map(({ activity, activityEndsAt, ...rest }) => rest));
      lastMinute = Math.floor(Date.now() / MINUTE);
      const timer = setInterval(poll, POLL_MS);
      timer.unref();
      timers.push(timer);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      for (const w of watchers) w.close();
      for (const t of timers) clearInterval(t);
      watchers = []; timers = [];
      clearTimeout(settleTimer); settleTimer = null;
      saveNow();
    },
    list, detail, stats, work: workOf,
    on(name, fn) { events.on(name, fn); return () => events.off(name, fn); },
  };
}
