// Data from other apps: who may be read, with which tools, and what a drawing gets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { EventEmitter } from 'node:events';
import { appsFrom, claudeLimits, cleanFeed, codexLimits, conform, createFeeds, jsonIn, keyOf, LOCAL, readerArgs, reads, resetTime } from '../server/feeds.mjs';
import { asksOut, gapsIn, isBlank } from '../web/js/shared/ops.js';
import { createStore } from '../server/store.mjs';

process.env.MANIFEST_PLACES = ''; // so that no test ever asks the Claude of whoever runs it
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
  for (const bad of [7200000, 0, -5, null, true, 'soon', 'Tuesday', '2 hours', '7200000', '2026-13-45', 1.8e15, 18 * 86400000]) assert.equal(at(bad).resetsAt, null, String(bad)); assert.equal(conform({ sentAt: '2026-12-28T09:00:00Z' }, { sentAt: '' }).sentAt, '2026-12-28T09:00:00Z');
});
test('a moment is understood however it was written, in this Mac\'s own time', () => {
  const as = (value, example, key = 'resetsAt') => conform({ [key]: value }, { [key]: example })[key]; const MIN = 60000;
  assert.equal(as('2026-12-28', 0), at(2026, 11, 28), 'a day alone is that day here, not the evening before'); assert.equal(as('2026-12-28T09:00', 0), at(2026, 11, 28, 9)); assert.equal(as('2026-12-28T09:00:00+01:00', 0), Date.UTC(2026, 11, 28, 8));
  assert.equal(as(1798466400, 0), 1798466400000, 'seconds'); assert.equal(as('1798466461', 0), 1798466461000); assert.equal(as('1798466400000', 0), 1798466400000);
  for (const [text, minutes] of [['in 2h 15m', 135], ['Resets in 2 hr 15 min', 135], ['in 4d 7h', 6180], ['in 1 day, 3 hours and 2 min', 1622], ['in an hour', 60], ['an hour ago', -60], ['3 days ago', -4320], ['90 seconds from now', 1.5]]) {
    assert.ok(Math.abs(as(text, 0) - Date.now() - minutes * MIN) < 2000, text); assert.ok(Math.abs(Date.parse(as(text, '')) - Date.now() - minutes * MIN) < 2000, `${text}, as text`);
  }
  for (const words of ['soon', 'in the evening', 'in May', 'in 2', 'Tuesday', '2026-12-28']) assert.equal(as(words, ''), words, words);
  // Without a name that says so, the example tells what a value is. A place in a list is no moment.
  assert.equal(as('2026-12-28T09:00:00Z', 1798158830000, 'reset'), Date.UTC(2026, 11, 28, 9)); assert.equal(as(1798466400000, '2026-12-24T09:00:00-05:00', 'due'), new Date(1798466400000).toISOString()); assert.equal(as(7200000, 1798158830000, 'reset'), null);
  assert.equal(as(3, 1, 'at'), 3); assert.equal(as(7200000, 0, 'left'), 7200000); assert.equal(as('in 2h', '', 'detail'), 'in 2h'); assert.deepEqual(as(['x'], [''], 'seenAt'), ['x']);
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
  assert.equal(mail.from, 'gmail'); assert.equal(mail.every, 3); assert.equal(cleanFeed({ from: 'gmail', ask: 'x', every: '0.2' }, apps).every, 1, 'no other app is read more than once a minute'); assert.equal(cleanFeed({ from: 'gmail', ask: 'x' }, apps).every, 0); assert.equal(cleanFeed({ from: 'myspace' }, apps), null);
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

test('a broken or an old feeds.json does no harm', async () => {
  const start = async (text) => {
    const dataDir = mkdtempSync(join(tmpdir(), 'manifest-feeds-')); writeFileSync(join(dataDir, 'feeds.json'), text); const store = createStore({ dataDir }); const feeds = createFeeds({ store, dataDir, local: { mac: async () => ({ ok: 1 }) } });
    try { const feed = feeds.clean({ name: 'mac', from: 'mac' }); store.commit([{ op: 'add', item: { id: 'd', type: 'visual', visualId: 'v', x: 0, y: 0, feeds: [feed] } }], { label: 'Added' }); await wait(() => feeds.values()[feed.key]?.state === 'ready'); assert.ok(Array.isArray(feeds.sources().list)); feeds.stop(); return JSON.parse(readFileSync(join(dataDir, 'feeds.json'), 'utf8')); } finally { feeds.stop(); store.saveNow(); rmSync(dataDir, { recursive: true, force: true }); }
  };
  for (const text of ['', 'null', '[]', '"x"', '7', '{"apps":', '{"apps":{"at":1,"servers":null,"tools":["x"]}}', '{"apps":{"servers":[null],"tools":[]}}', '{"values":[1],"told":"x","ways":7}', '{"values":{"a":null,"b":3},"told":{"c":null,"d":{"at":1}},"ways":{"a":"x","b":[{}],"c":[{"act":"press"}]}}']) assert.equal(Object.keys((await start(text)).values).length, 1, text);
  const old = await start('{"apps":{"at":5,"servers":[],"tools":[]},"values":{"a":{"state":"ready","data":{"n":2},"at":9}}}'); assert.deepEqual([old.apps.at, old.values.a.data, old.ways], [5, { n: 2 }, {}], 'what fits is kept, also from before there were ways');
});

/** A stand-in for claude: notes how it was started and answers with what ANSWER holds. */
function fakeClaude(dir) {
  const bin = join(dir, 'bin'); mkdirSync(bin); const file = join(bin, 'claude');
  writeFileSync(file, `#!${process.execPath}\nconst fs = require('fs'); const input = fs.readFileSync(0, 'utf8');\nfs.writeFileSync(process.env.SEEN, JSON.stringify({ args: process.argv.slice(2), input }));\nif (process.env.RESETS) console.log(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: Number(process.env.RESETS) } }));\nconsole.log(JSON.stringify({ type: 'result', is_error: process.env.BAD === '1', result: process.env.ANSWER }));\n`);
  chmodSync(file, 0o755); return bin;
}
test('an app is read by a Claude that can only read it, and only its answer reaches the board', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-claude-')); const bin = fakeClaude(dir); const old = process.env.PATH; const seen = join(dir, 'seen.json');
  const env = { ANSWER: 'Sure: {"emails":[{"from":"Ada"}]}', BAD: '' }; process.env.PATH = `${bin}${delimiter}${old}`;
  const r = room({ apps: REPORT, cleanEnv: () => ({ ...process.env, SEEN: seen, ...env }) });
  try {
    const feed = r.feeds.clean({ name: 'inbox', from: 'gmail', ask: 'unread email from today', shape: '{"emails":[{"from":"","at":""}]}' }); const id = r.put(feed); const value = () => r.feeds.values()[feed.key];
    await wait(() => value()?.state === 'ready'); assert.deepEqual(value().data, { emails: [{ from: 'Ada', at: null }] });
    const run = JSON.parse(readFileSync(seen, 'utf8')); assert.match(run.input, /What to get: unread email from today/); assert.ok(run.args.includes(`${TOOLS[0]},${TOOLS[1]}`)); assert.ok(!run.args.join(' ').includes('--allowedTools mcp__claude_ai_Gmail__send'));
    env.ANSWER = '{"error": "The mailbox is locked."}'; r.feeds.refresh([id]); await wait(() => value().state === 'failed'); assert.equal(value().error, 'The mailbox is locked'); assert.equal(value().data.emails.length, 1);
    env.ANSWER = 'I could not do that'; r.feeds.refresh([id]); await wait(() => value().state === 'failed' && /could not read$/.test(value().error));
    env.ANSWER = 'Claude usage limit reached'; env.BAD = '1'; r.feeds.refresh([id]); await wait(() => /usage limit/.test(value().error || '')); env.ANSWER = 'Not logged in · Please run /login'; r.feeds.refresh([id]); await wait(() => /^Claude is not signed in/.test(value().error || ''));
  } finally { process.env.PATH = old; r.end(); rmSync(dir, { recursive: true, force: true }); }
});
/* ---- Live: a page of the public web ---- */
/** Stands in for server/live.mjs: takes the temperature out of the words by itself. */
const reading = ({ every, kept, onChange, now }) => {
  let data = kept?.data ?? null; let at = null; let live = { state: 'slow', every, note: null }; const value = () => ({ data, at, changedAt: at, live }); const tell = (state, note = null) => { live = { state, every, note }; onChange(value()); return value(); };
  return { see(text) { data = { degrees: Number(text.match(/(-?\d+) degrees/)[1]) }; at = now(); return tell('on'); }, trouble: (note) => tell('away', note), away: (note) => tell('away', note), stop: value, state: value, kept: () => ({ data }) };
};
async function weather(answer, page) {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-claude-')); const old = process.env.PATH; const seen = join(dir, 'seen.json'); process.env.PATH = `${fakeClaude(dir)}${delimiter}${old}`; const env = { ANSWER: JSON.stringify(answer), BAD: '' }; const now = { at: 1_800_000_000_000 }; const asked = [];
  const r = room({ follow: reading, clock: () => now.at, beat: 0, cleanEnv: () => ({ ...process.env, SEEN: seen, ...env }), page: async (url, more) => { asked.push([now.at, url]); return page(url, more); } });
  const feed = r.feeds.clean({ name: 'w', from: 'web', ask: 'how warm it is in Lisbon', shape: '{"degrees":0}', live: true }); r.put(feed); const value = () => r.feeds.values()[feed.key]; await wait(() => value()?.state === 'ready' && value().live);
  return { r, feed, value, env, now, asked, seen: () => JSON.parse(readFileSync(seen, 'utf8')), forget: () => rmSync(seen, { force: true }), later: async (seconds) => { now.at += seconds * 1000; r.feeds.pulse(); await new Promise((ok) => setTimeout(ok, 15)); }, end() { process.env.PATH = old; r.end(); rmSync(dir, { recursive: true, force: true }); } };
}
test('a live question about the web finds a page once, and then reads that page itself', async () => {
  let degrees = 14; let wait30 = 0; const w = await weather({ answer: { degrees: 14 }, page: 'https://weather.example/lisbon' }, async (url, { last }) => ({ url, title: 'x', text: `It is ${degrees} degrees`, same: last?.degrees === degrees, wait: wait30, at: w.now.at }));
  try {
    assert.deepEqual(w.value().data, { degrees: 14 }); const { args, input } = w.seen(); assert.match(args[args.indexOf('--system-prompt') + 1], /"page"/); assert.match(input, /how warm it is in Lisbon/); w.forget(); assert.equal(w.asked.length, 0);
    await w.later(1); await wait(() => w.value().live.state === 'on'); assert.deepEqual([w.asked[0][1], w.value().live.every], ['https://weather.example/lisbon', 30]); degrees = 15; for (let i = 0; i < 29; i += 1) await w.later(1); assert.deepEqual([w.asked.length, w.value().data.degrees], [1, 14]); await w.later(1); assert.deepEqual([w.asked.length, w.value().data.degrees], [2, 15]);
    wait30 = 120_000; await w.later(30); assert.equal(w.asked.length, 3); await w.later(100); assert.equal(w.asked.length, 3, 'a site that wants to be left alone for longer'); await w.later(20); assert.equal(w.asked.length, 4); assert.throws(() => w.seen(), 'Claude was not asked again');
  } finally { w.end(); }
});
test('a page that does not answer is tried less often, and one the board cannot read goes back to Claude now and then', async () => {
  let error = Object.assign(new Error('weather.example did not answer'), { plain: true, problem: 'no answer', wait: 60_000 }); const w = await weather({ answer: { degrees: 14 }, page: 'https://weather.example/lisbon' }, async () => { throw error; });
  try {
    w.forget(); await w.later(1); assert.deepEqual([w.value().live.state, w.value().live.note, w.value().state, w.value().data], ['away', 'weather.example did not answer', 'ready', { degrees: 14 }]); await w.later(59); assert.equal(w.asked.length, 1); await w.later(2); assert.equal(w.asked.length, 2); await w.later(110); assert.equal(w.asked.length, 2); await w.later(11); assert.equal(w.asked.length, 3);
    error = Object.assign(new Error('weather.example only shows this page in a browser'), { plain: true, problem: 'needs a browser' }); await w.later(300); assert.deepEqual([w.value().live.state, w.value().live.every, w.value().live.note], ['slow', 120, 'weather.example only shows this page in a browser'], 'and it says why'); assert.throws(() => w.seen());
    // Claude knows no better page: it is asked again after two minutes, then after four.
    w.env.ANSWER = '{"answer":{"degrees":14},"page":null}'; const claude = () => { try { w.seen(); return true; } catch { return false; } }; await w.later(110); assert.equal(claude(), false); await w.later(11); await wait(() => claude() && w.value().state === 'ready'); assert.deepEqual([w.value().live.every, w.value().live.note], [240, 'Claude looks this up again now and then']); w.forget(); await w.later(200); assert.equal(claude(), false);
    w.env.ANSWER = '{"error":"There is no forecast."}'; await w.later(60); await wait(() => w.value().state === 'failed'); assert.deepEqual([w.value().error, w.value().data], ['There is no forecast', { degrees: 14 }]);
    // A page that is found again and again but cannot be read costs a question less and less often too.
    w.env.ANSWER = '{"answer":{"degrees":14},"page":"https://other.example/"}'; for (const every of [900, 900]) { w.forget(); await w.later(901); await wait(() => claude() && w.value().state === 'ready'); await w.later(1); assert.equal(w.asked.at(-1)[1], 'https://other.example/'); assert.equal(w.value().live.every, every); }
  } finally { w.end(); }
});
test('what the board asks Claude by itself has no limit in an hour or a day', async () => {
  let n = 14; const w = await weather({ answer: { degrees: n }, page: null }, async () => { throw new Error('no page'); }); const asked = () => { try { w.seen(); w.forget(); return 1; } catch { return 0; } };
  try {
    w.forget(); let count = 0; for (let i = 0; i < 50; i += 1) { w.env.ANSWER = JSON.stringify({ answer: { degrees: n += 1 }, page: null }); w.now.at += 121_000; w.r.feeds.pulse(); await wait(() => w.value().data.degrees === n && w.value().state === 'ready'); count += asked(); }
    assert.equal(count, 50, 'in less than two hours, something new every time'); assert.equal(w.value().live.every, 120, 'and it stays that quick');
  } finally { w.end(); }
});
test('when the plan is used up nothing is asked until it starts again, but what the person asks for is tried', async () => {
  const w = await weather({ answer: { degrees: 14 }, page: null }, async () => { throw new Error('no page'); }); const claude = () => { try { w.seen(); return true; } catch { return false; } }; const settled = () => wait(() => claude() && w.value().state !== 'loading'); const right = JSON.stringify({ answer: { degrees: 20 }, page: null });
  try {
    w.forget(); w.now.at += 3_600_000; const until = w.now.at + 3 * 3_600_000; Object.assign(w.env, { BAD: '1', ANSWER: 'Claude usage limit reached', RESETS: String(until / 1000) }); w.r.feeds.pulse(); await settled(); assert.match(w.value().error, /usage limit/); assert.equal(w.value().data.degrees, 14);
    w.forget(); Object.assign(w.env, { BAD: '', ANSWER: right, RESETS: '' }); while (w.now.at < until - 1_000_000) await w.later(960); assert.equal(claude(), false, 'not once in all that time'); assert.match(w.value().live.note, /plan is used up for now/);
    w.now.at = until + 1; await w.later(901); await settled(); assert.deepEqual([w.value().state, w.value().data.degrees], ['ready', 20], 'and it goes on by itself');
    // Nobody says when it starts again: a few minutes later it is tried once more. Refresh does not wait for that.
    Object.assign(w.env, { BAD: '1', ANSWER: 'Claude usage limit reached' }); w.forget(); await w.later(901); await settled(); assert.equal(w.value().state, 'failed'); w.forget(); await w.later(200); assert.equal(claude(), false); Object.assign(w.env, { BAD: '', ANSWER: right }); w.r.feeds.refresh(['d1']); await settled(); assert.equal(w.value().state, 'ready');
  } finally { w.end(); }
});
test('why a page cannot be followed is said, whatever the reason', async () => {
  for (const problem of ['needs a browser', 'refused', 'not public', 'gone']) {
    const w = await weather({ answer: { degrees: 14 }, page: 'https://weather.example/lisbon' }, async () => { throw Object.assign(new Error(`weather.example: ${problem}`), { plain: true, problem }); });
    try { await w.later(1); assert.deepEqual([w.value().live, w.value().data, w.value().state], [{ state: 'slow', every: 120, note: `weather.example: ${problem}` }, { degrees: 14 }, 'ready']); } finally { w.end(); }
  }
});
test('a site that asks programs to stay away is left alone until the person asks', async () => {
  const w = await weather({ answer: { degrees: 14 }, page: 'https://weather.example/lisbon' }, async () => { throw Object.assign(new Error('weather.example asks programs not to check this page'), { plain: true, problem: 'not allowed' }); });
  const off = { state: 'off', every: 30, note: 'weather.example asks programs not to check this page' }; const claude = () => { try { w.seen(); return true; } catch { return false; } }; const idle = async () => { for (let i = 0; i < 4; i += 1) { await w.later(7200); w.r.feeds.tend(); } };
  try {
    w.forget(); await w.later(1); assert.deepEqual([w.value().live, w.value().data, w.value().state], [off, { degrees: 14 }, 'ready']); await idle(); assert.deepEqual([w.asked.length, claude()], [1, false]);
    w.r.feeds.stop(); const kept = JSON.parse(readFileSync(join(w.r.dataDir, 'feeds.json'), 'utf8')); assert.deepEqual([kept.values[w.feed.key].live, kept.lives[w.feed.key]], [off, undefined], 'also after a restart');
  } finally { w.end(); }
  // The person asks: with Refresh, or by switching it off and on again.
  const again = await weather({ answer: { degrees: 14 }, page: 'https://weather.example/lisbon' }, async () => { throw Object.assign(new Error('Stay away'), { plain: true, problem: 'not allowed' }); }); const { r, feed } = again; const asked = () => { try { again.seen(); return true; } catch { return false; } };
  try {
    await again.later(1); assert.equal(again.value().live.state, 'off'); again.forget(); again.env.ANSWER = '{"answer":{"degrees":20},"page":"https://weather.example/lisbon"}'; const id = 'd1'; r.feeds.refresh([id]); await wait(() => again.value().data.degrees === 20 && again.value().state === 'ready'); await again.later(1); assert.deepEqual([again.value().live.state, again.asked.length], ['off', 2]);
    again.forget(); const live = (on) => r.store.commit([{ op: 'update', id, patch: { feeds: [{ ...feed, live: on }] } }], { label: 'x' }); live(false); assert.equal(again.value().live, null); assert.equal(asked(), false); live(true); await wait(() => asked() && again.value().state === 'ready'); await again.later(1); assert.equal(again.value().live.state, 'off');
  } finally { again.end(); }
});
test('a signed-out app says so', async () => {
  const c = withClaude(''); const r = room({ apps: REPORT, ...c.options }); try { const feed = r.feeds.clean({ name: 'files', from: 'google-drive', ask: 'newest' }); r.put(feed); await wait(() => r.feeds.values()[feed.key]?.state === 'failed'); assert.match(r.feeds.values()[feed.key].error, /Google Drive needs signing in/); } finally { r.end(); c.end(); }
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
  const dir = mkdtempSync(join(tmpdir(), 'manifest-claude-')); const bin = fakeClaude(dir); const old = process.env.PATH; const seen = join(dir, 'seen.json'); const env = { ANSWER: answer, BAD: '' }; process.env.PATH = `${bin}${delimiter}${old}`;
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
