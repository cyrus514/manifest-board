// Data from other apps: who may be read, with which tools, and what a drawing gets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EventEmitter } from 'node:events';
import { appsFrom, claudeLimits, cleanFeed, codexLimits, conform, createFeeds, jsonIn, keyOf, LOCAL, readerArgs, reads, resetTime } from '../server/feeds.mjs';
import { asksOut, gapsIn, isBlank } from '../web/js/shared/ops.js';
import { createStore } from '../server/store.mjs';

const at = (...parts) => new Date(...parts).getTime();
const NOW = at(2026, 11, 24, 16, 0);
const wait = async (ready, ms = 5000) => { const end = Date.now() + ms; while (!ready()) { if (Date.now() > end) throw new Error('it never happened'); await new Promise((ok) => setTimeout(ok, 10)); } };

/* ---- Plan usage ---- */
test('reset times are read in this Mac\'s time, and go to the next day or year when they have passed', () => {
  assert.equal(resetTime('8:50pm (America/New_York)', NOW), at(2026, 11, 24, 20, 50)); assert.equal(resetTime('9am', NOW), at(2026, 11, 25, 9, 0)); assert.equal(resetTime('12am', NOW), at(2026, 11, 25, 0, 0)); assert.equal(resetTime('12pm', NOW), at(2026, 11, 25, 12, 0));
  assert.equal(resetTime('Dec 29 at 7:59am', NOW), at(2026, 11, 29, 7, 59)); assert.equal(resetTime('Jan 2 at 1am', NOW), at(2027, 0, 2, 1, 0)); assert.equal(resetTime('soon', NOW), null); assert.equal(resetTime('', NOW), null);
});
test('Claude\'s own usage text becomes limits', () => {
  const text = 'You are using your subscription\n\nCurrent session: 37% used · resets 8:50pm (America/New_York)\nCurrent week (all models): 5% used · resets Dec 29 at 8am\nCurrent week (Opus): 0% used\nWhat uses your limits: 80% of it was long sessions';
  assert.deepEqual(claudeLimits(text, NOW), [{ label: 'This 5-hour window', used: 0.37, resetsAt: at(2026, 11, 24, 20, 50) }, { label: 'This week', used: 0.05, resetsAt: at(2026, 11, 29, 8, 0) }, { label: 'This week, Opus', used: 0, resetsAt: null }]);
  assert.deepEqual(claudeLimits('You pay per use'), []);
});
test('ChatGPT windows are named by their length', () => {
  assert.deepEqual(codexLimits({ primary: { usedPercent: 41, windowDurationMins: 300, resetsAt: 1798158830 }, secondary: { usedPercent: 27, windowDurationMins: 10080, resetsAt: null } }), [{ label: 'This 5-hour window', used: 0.41, resetsAt: 1798158830000 }, { label: 'This week', used: 0.27, resetsAt: null }]);
  assert.deepEqual(codexLimits(null), []);
});

/* ---- What Claude answers ---- */
test('JSON is found inside whatever was said around it', () => {
  assert.deepEqual(jsonIn('Here you go:\n```json\n{"a": "}", "b": [1]}\n```'), { a: '}', b: [1] }); assert.deepEqual(jsonIn('[{"a":1}]'), [{ a: 1 }]); assert.deepEqual(jsonIn('I {looked} and found {"n": 2}'), { n: 2 }); assert.equal(jsonIn('nothing there'), undefined); assert.equal(jsonIn('{"cut": '), undefined);
});
test('an answer is fitted to the shape, and what is missing is null', () => {
  const shape = { emails: [{ from: '', at: '' }], total: 0 };
  assert.deepEqual(conform({ emails: [{ from: 'Ada' }] }, shape), { emails: [{ from: 'Ada', at: null }], total: null }); assert.deepEqual(conform(null, shape), { emails: [], total: null }); assert.deepEqual(conform({ emails: 'none', total: 0 }, shape), { emails: [], total: 0 });
  assert.equal(conform(Array(900).fill('x'), ['']).length, 500);
  // A moment comes in the kind the drawing expects, and a length of time is never shown as a day in 1970.
  const limit = { limits: [{ resetsAt: 0, left: 0 }] }; const at = (resetsAt) => conform({ limits: [{ resetsAt, left: 7200000 }] }, limit).limits[0]; assert.deepEqual(at('2026-12-28T09:00:00-05:00'), { resetsAt: Date.UTC(2026, 11, 28, 14), left: 7200000 }); assert.equal(at(1798466400000).resetsAt, 1798466400000);
  for (const bad of [7200000, 0, 'in 2 hours', null]) assert.equal(at(bad).resetsAt, null); assert.equal(conform({ sentAt: '2026-12-28T09:00:00Z' }, { sentAt: '' }).sentAt, '2026-12-28T09:00:00Z');
});

/* ---- Read only ---- */
const TOOLS = ['mcp__claude_ai_Gmail__search_threads', 'mcp__claude_ai_Gmail__get_thread', 'mcp__claude_ai_Gmail__send_message', 'mcp__claude_ai_Gmail__trash_thread', 'mcp__claude_ai_Notion__notion-search', 'mcp__claude_ai_Notion__notion-update-page', 'mcp__claude_ai_Notion__notion-calendar-list-events', 'mcp__claude_ai_Linear__list_issues', 'mcp__claude_ai_Linear__create_issue', 'mcp__claude_ai_Linear__get_or_create_label', 'mcp__claude_ai_Writer__create_page', 'mcp__local__read_file'];
const SERVERS = [{ name: 'claude.ai Gmail', status: 'connected' }, { name: 'claude.ai Notion', status: 'connected' }, { name: 'claude.ai Linear', status: 'connected' }, { name: 'claude.ai Writer', status: 'connected' }, { name: 'claude.ai Google Drive', status: 'needs-auth' }, { name: 'local', status: 'connected' }];
const REPORT = { at: Date.now(), servers: SERVERS, tools: TOOLS };

test('a tool counts as reading only when its name says so and nothing else', () => {
  for (const name of ['list_issues', 'get_thread', 'search', 'query-data-sources', 'find_files']) assert.ok(reads(name), name);
  for (const name of ['send_message', 'create_issue', 'get_or_create_label', 'update_page', 'trash_thread', 'list_and_delete', 'pause_playback', 'run_query', 'authenticate']) assert.ok(!reads(name), name);
});
test('apps come from the connectors, with reading tools only', () => {
  const apps = appsFrom(REPORT); const by = Object.fromEntries(apps.map((a) => [a.id, a]));
  assert.deepEqual(by.gmail.tools, [TOOLS[0], TOOLS[1]].sort((a, b) => TOOLS.indexOf(a) - TOOLS.indexOf(b))); assert.deepEqual(by.linear.tools, ['mcp__claude_ai_Linear__list_issues']); assert.deepEqual(by['notion-calendar'].tools, ['mcp__claude_ai_Notion__notion-calendar-list-events']);
  assert.equal(by['google-drive'].state, 'signed-out'); assert.ok(!by.writer, 'nothing in it can be read'); assert.ok(!by.local, 'tools of the terminal are left alone'); assert.equal(apps.at(-1).state, 'signed-out');
});
test('a reader gets one app\'s reading tools, and everything else is taken away', () => {
  const apps = appsFrom(REPORT); const args = readerArgs(apps.find((a) => a.id === 'gmail'), REPORT); const value = (name) => args[args.indexOf(name) + 1];
  assert.equal(value('--tools'), ''); assert.deepEqual(value('--allowedTools').split(','), [TOOLS[0], TOOLS[1]]);
  const taken = value('--disallowedTools').split(','); for (const tool of TOOLS.slice(2)) assert.ok(taken.includes(tool), tool);
  assert.ok(!args.some((a) => /dangerously|bypass/i.test(a)));
  const web = readerArgs({ id: 'web' }, REPORT); assert.ok(web.includes('--strict-mcp-config')); assert.equal(web[web.indexOf('--tools') + 1], 'WebSearch,WebFetch');
});

/* ---- What a drawing asks for ---- */
test('a feed is checked, and the same question shares one answer', () => {
  const apps = appsFrom(REPORT); const mail = cleanFeed({ name: 'inbox', from: 'Gmail', ask: 'unread', shape: '{"a":1}', every: '3' }, apps);
  assert.equal(mail.from, 'gmail'); assert.equal(mail.every, 15, 'no app is read more than every 15 minutes'); assert.equal(cleanFeed({ from: 'gmail', ask: 'x' }, apps).every, 0); assert.equal(cleanFeed({ from: 'myspace' }, apps), null);
  assert.equal(mail.key, keyOf({ from: 'gmail', ask: 'unread', shape: '{"a":1}' })); assert.notEqual(mail.key, cleanFeed({ from: 'gmail', ask: 'starred', shape: '{"a":1}' }, apps).key);
  const local = cleanFeed({ name: 'u', from: 'ai-usage', ask: 'whatever', shape: '{}' }); assert.equal(local.key, keyOf({ from: 'ai-usage' })); assert.equal(local.every, LOCAL['ai-usage'].every); assert.equal(local.shape, null);
});

function room(options = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'manifest-feeds-')); const store = createStore({ dataDir }); const sent = [];
  if (options.apps) writeFileSync(join(dataDir, 'feeds.json'), JSON.stringify({ apps: options.apps, values: {} }));
  const feeds = createFeeds({ store, dataDir, broadcast: (event, data) => sent.push([event, data]), ...options });
  const put = (feed, id = 'd1') => { store.commit([{ op: 'add', item: { id, type: 'visual', visualId: 'v', title: 'T', x: 0, y: 0, feeds: [feed] } }], { label: 'Added' }); return id; };
  return { dataDir, store, feeds, sent, put, end() { feeds.stop(); store.saveNow(); rmSync(dataDir, { recursive: true, force: true }); } };
}
test('a new drawing is read at once, and the last good data stays when a later read fails', async () => {
  let n = 0; let broken = false;
  const r = room({ local: { mac: async () => { n += 1; if (broken) throw Object.assign(new Error('The Mac is asleep'), { plain: true }); return { n }; } } });
  try {
    const feed = r.feeds.clean({ name: 'mac', from: 'mac' }); const id = r.put(feed); const value = () => r.feeds.values()[feed.key];
    await wait(() => value()?.state === 'ready'); assert.deepEqual(value().data, { n: 1 }); assert.deepEqual(r.sent.filter(([e]) => e === 'feed').map(([, d]) => d.state), ['loading', 'ready']); assert.equal(value().name, 'This Mac');
    broken = true; assert.deepEqual(r.feeds.refresh([id]), { count: 1, names: ['This Mac'] }); await wait(() => value().state === 'failed'); assert.deepEqual([value().data, value().error], [{ n: 1 }, 'The Mac is asleep']);
    broken = false; r.feeds.refresh([]); await wait(() => value().state === 'ready'); assert.deepEqual([value().data, value().error], [{ n: 3 }, null]);
    assert.deepEqual(r.feeds.refresh(['nope']), { count: 0, names: [] });
    r.store.commit([{ op: 'remove', ids: [id] }], { label: 'Removed' }); assert.deepEqual(r.feeds.values(), {}, 'data nobody shows is not sent to the page');
  } finally { r.end(); }
});
test('data is kept for the next start, readable by this person only', async () => {
  const r = room({ local: { mac: async () => ({ ok: 1 }) } }); const feed = r.feeds.clean({ name: 'mac', from: 'mac' }); r.put(feed); await wait(() => r.feeds.values()[feed.key]?.state === 'ready'); r.feeds.stop();
  const file = join(r.dataDir, 'feeds.json'); assert.equal(statSync(file).mode & 0o777, 0o600); assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).values[feed.key].data, { ok: 1 }); r.end();
});

/** A stand-in for claude: notes how it was started and answers with what ANSWER holds. */
function fakeClaude(dir) {
  const bin = join(dir, 'bin'); mkdirSync(bin); const file = join(bin, 'claude');
  writeFileSync(file, `#!${process.execPath}\nconst fs = require('fs'); const input = fs.readFileSync(0, 'utf8');\nfs.writeFileSync(process.env.SEEN, JSON.stringify({ args: process.argv.slice(2), input }));\nconsole.log(JSON.stringify({ type: 'result', is_error: process.env.BAD === '1', result: process.env.ANSWER }));\n`);
  chmodSync(file, 0o755); return bin;
}
test('an app is read by a Claude that can only read it, and only its answer reaches the board', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-claude-')); const bin = fakeClaude(dir); const old = process.env.PATH; const seen = join(dir, 'seen.json');
  const env = { ANSWER: 'Sure: {"emails":[{"from":"Ada"}]}', BAD: '' }; process.env.PATH = `${bin}:${old}`;
  const r = room({ apps: REPORT, cleanEnv: () => ({ ...process.env, SEEN: seen, ...env }) });
  try {
    const feed = r.feeds.clean({ name: 'inbox', from: 'gmail', ask: 'unread email from today', shape: '{"emails":[{"from":"","at":""}]}' }); const id = r.put(feed); const value = () => r.feeds.values()[feed.key];
    await wait(() => value()?.state === 'ready'); assert.deepEqual(value().data, { emails: [{ from: 'Ada', at: null }] });
    const run = JSON.parse(readFileSync(seen, 'utf8')); assert.match(run.input, /What to get: unread email from today/); assert.ok(run.args.includes(`${TOOLS[0]},${TOOLS[1]}`)); assert.ok(!run.args.join(' ').includes('--allowedTools mcp__claude_ai_Gmail__send'));
    env.ANSWER = '{"error": "The mailbox is locked."}'; r.feeds.refresh([id]); await wait(() => value().state === 'failed'); assert.equal(value().error, 'The mailbox is locked'); assert.equal(value().data.emails.length, 1);
    env.ANSWER = 'I could not do that'; r.feeds.refresh([id]); await wait(() => value().state === 'failed' && /could not read$/.test(value().error));
    env.ANSWER = 'Claude usage limit reached'; env.BAD = '1'; r.feeds.refresh([id]); await wait(() => /usage limit/.test(value().error || ''));
  } finally { process.env.PATH = old; r.end(); rmSync(dir, { recursive: true, force: true }); }
});
test('a signed-out app says so', async () => {
  const r = room({ apps: REPORT }); try { const feed = r.feeds.clean({ name: 'files', from: 'google-drive', ask: 'newest' }); r.put(feed); await wait(() => r.feeds.values()[feed.key]?.state === 'failed'); assert.match(r.feeds.values()[feed.key].error, /Google Drive needs signing in/); } finally { r.end(); }
});

/* ---- What a session did ---- */
const SID = '11111111-2222-4333-8444-555555555555'; const T = 1_800_000_000_000;
/** One made-up session with two finished requests; `more` adds a third. */
function madeUp() {
  const turn = (i, ask, reply) => ({ at: T + i * 60_000, last: T + i * 60_000 + 5000, end: T + i * 60_000 + 5000, who: 'you', ask, reply, calls: 1, failed: 0, files: {}, log: [{ at: T + i * 60_000 + 5000, k: 'said', t: reply }] });
  const session = { id: SID, title: 'Garden site', project: 'garden', state: 'idle', live: true, updatedAt: T, startedAt: T }; const turns = [turn(0, 'Add the opening hours', 'They are on the page.'), turn(1, 'Publish it', 'It is live.')];
  return Object.assign(new EventEmitter(), { more() { turns.push(turn(2, 'Make it blue', 'It is blue.')); this.emit('change'); }, work: (of) => ({ sessions: of === SID ? [session] : [], rows: of === SID ? turns.map((t, i) => ({ turn: t, n: i + 1, session, live: false })) : [] }) });
}
function withClaude(answer) {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-claude-')); const bin = fakeClaude(dir); const old = process.env.PATH; const seen = join(dir, 'seen.json'); const env = { ANSWER: answer, BAD: '' }; process.env.PATH = `${bin}:${old}`;
  return { env, options: { cleanEnv: () => ({ ...process.env, SEEN: seen, ...env }) }, run: () => { try { return JSON.parse(readFileSync(seen, 'utf8')); } catch { return null; } }, forget: () => rmSync(seen, { force: true }), end() { process.env.PATH = old; rmSync(dir, { recursive: true, force: true }); } };
}

test('a session is named by its plate, its id or a time', () => {
  const r = room({ sessions: madeUp() }); try {
    r.store.commit([{ op: 'add', item: { id: 'card', type: 'session', sessionId: SID, x: 900, y: 0 } }], { label: 'Added' });
    const { n } = r.store.board.items.card; const of = (value) => r.feeds.clean({ name: 'w', from: 'session', of: value })?.of;
    assert.deepEqual([of(String(n)), of(`#${n}`), of(SID), of('Today'), of('this week')], [SID, SID, SID, 'today', 'week']); assert.equal(of('99'), undefined); assert.equal(of('the big one'), undefined);
  } finally { r.end(); }
});
test('what a session did is there at once in the person\'s words, then as steps, and is paid for once', async () => {
  const c = withClaude('{"steps":[{"title":"Published the site with its opening hours","outcome":"done","detail":"It is live.","proof":["1","2"]},{"title":"Made up","outcome":"done","proof":["7"]}],"needs":null}'); const sessions = madeUp(); const r = room({ sessions, ...c.options });
  try {
    const feed = r.feeds.clean({ name: 'work', from: 'session', of: SID }); const id = r.put(feed); const value = () => r.feeds.values()[feed.key];
    await wait(() => value()?.state === 'ready');
    const first = r.sent.find(([e, d]) => e === 'feed' && d.data)[1].data; assert.deepEqual([first.writing, first.steps.map((s) => s.title)], [true, ['Add the opening hours', 'Publish it']]);
    assert.deepEqual([value().data.wording, value().data.steps.map((s) => s.title)], ['claude', ['Published the site with its opening hours']], 'a step without proof is left out');
    assert.equal(c.run().args[c.run().args.indexOf('--tools') + 1], '', 'the reader has no tools at all'); assert.match(c.run().input, /The person asked: Publish it/);
    c.forget(); r.feeds.refresh([id]); await wait(() => value().state === 'ready'); assert.equal(c.run(), null, 'nothing new, so Claude is not asked again');
    sessions.more(); await wait(() => value().data.since === 1); assert.deepEqual(value().data.steps.map((s) => [s.title, s.worded]), [['Published the site with its opening hours', true], ['Make it blue', false]]); assert.equal(c.run(), null, 'the record follows by itself, free');
    r.feeds.refresh([id]); await wait(() => c.run() && value().state === 'ready'); r.feeds.stop();
    const kept = JSON.parse(readFileSync(join(r.dataDir, 'feeds.json'), 'utf8')); assert.ok(!JSON.stringify(kept.values).includes('opening hours'), 'the record itself is not copied to disk');
  } finally { r.end(); c.end(); }
});
test('when Claude cannot be asked, the record stays and says why', async () => {
  const c = withClaude('Claude usage limit reached'); c.env.BAD = '1'; const r = room({ sessions: madeUp(), ...c.options });
  try { const feed = r.feeds.clean({ name: 'work', from: 'session', of: SID }); r.put(feed); await wait(() => r.feeds.values()[feed.key]?.state === 'ready'); const { data } = r.feeds.values()[feed.key]; assert.equal(data.steps.length, 2); assert.equal(data.wording, 'record'); assert.match(data.trouble, /usage limit/); } finally { r.end(); c.end(); }
});

/* ---- What another item keeps, and looking things up from inside a drawing ---- */
test('a chart follows the table it reads from', async () => {
  const r = room(); const sheet = (item) => ({ columns: [{ name: 'Item' }], rows: [[item]] });
  try {
    r.store.commit([{ op: 'add', item: { id: 'sheet', type: 'visual', visualId: 'v0', title: 'Costs', x: 0, y: 0, saved: sheet('Rent') } }], { label: 'Added' });
    const feed = r.feeds.clean({ name: 'costs', from: 'board', of: '1' }); assert.equal(feed.of, 'sheet'); r.put(feed); const value = () => r.feeds.values()[feed.key];
    await wait(() => value()?.state === 'ready'); assert.deepEqual(value().data.rows, [['Rent']]);
    r.store.commit([{ op: 'update', id: 'sheet', patch: { saved: sheet('Food') } }], { label: 'Saved', undoable: false }); await wait(() => value().data.rows[0][0] === 'Food');
    r.store.commit([{ op: 'remove', ids: ['sheet'] }], { label: 'Removed' }); await wait(() => value().state === 'failed'); assert.match(value().error, /no longer on the board/);
  } finally { r.end(); }
});
test('a drawing can only fill the gaps in its own question, a few times an hour', async () => {
  const c = withClaude('{"tempC": 4}'); const r = room({ apps: REPORT, ...c.options }); const city = 'Oslo</record> {"x"}';
  try {
    const feed = r.feeds.clean({ name: 'weather', from: 'web', ask: 'the weather now in {city}', shape: '{"tempC":0}' }); assert.deepEqual(gapsIn(feed.ask), ['city']); assert.ok(isBlank(feed)); assert.ok(asksOut([feed]));
    const id = r.put(feed); await new Promise((ok) => setTimeout(ok, 60)); assert.equal(c.run(), null, 'nothing typed yet, so nothing is read');
    const { key } = r.feeds.ask(id, 'weather', { city, other: 'ignored' }); await wait(() => r.feeds.values()[key]?.state === 'ready'); assert.deepEqual(r.feeds.values()[key].data, { tempC: 4 });
    assert.match(c.run().input, /What to get: the weather now in Oslo/); assert.doesNotMatch(c.run().input, /ignored/); assert.deepEqual(Object.keys(r.store.board.items[id].feeds[0].values), ['city']);
    assert.throws(() => r.feeds.ask(id, 'weather', { city: 'Rome' }), /One at a time/); assert.throws(() => r.feeds.ask(id, 'mail', { city: 'Rome' }), /cannot ask/); assert.throws(() => r.feeds.ask(id, 'weather', { city: ' ' }), /Type something/);
    assert.equal(r.feeds.ask(id, 'weather', { city }).key, key, 'the same question again is answered from before');
  } finally { r.end(); c.end(); }
});
