// Every transcript here is made up. Never paste lines from a real session into this file.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cleanPrompt, createSessions, describeCall, senderOf, shellQuote } from '../server/sessions.mjs';

const SID = '11111111-2222-4333-8444-555555555555';
const OTHER = '99999999-2222-4333-8444-555555555555';
const CWD = '/tmp/demo-app';
const SLUG = '-tmp-demo-app';
const running = new Set();
const folders = [];
after(() => { for (const s of running) s.stop(); for (const dir of folders) rmSync(dir, { recursive: true, force: true }); });

let serial = 0;
const next = (prefix) => `${prefix}${(serial += 1)}`;
const iso = (ms) => new Date(ms).toISOString();
const base = (at) => ({ isSidechain: false, uuid: next('u'), timestamp: iso(at), cwd: CWD, sessionId: SID, entrypoint: 'cli', gitBranch: 'main' });
const prompt = (text, at = Date.now(), extra = {}) => ({ parentUuid: null, ...base(at), type: 'user', message: { role: 'user', content: text }, turnOrigin: 'human', ...extra });
const usage = (input, output, read = 0, write = 0) => ({ input_tokens: input, output_tokens: output, cache_read_input_tokens: read, cache_creation_input_tokens: write });
const reply = (id, content, { at = Date.now(), use = usage(10, 5), model = 'claude-test-1', ...extra } = {}) => ({ parentUuid: null, ...base(at), type: 'assistant', message: { id, model, role: 'assistant', content: typeof content === 'string' ? [{ type: 'text', text: content }] : content, usage: use, stop_reason: null }, ...extra });
const call = (id, name, input = {}) => ({ type: 'tool_use', id, name, input });
const result = (id, { at = Date.now(), error = false, ...extra } = {}) => ({ parentUuid: null, ...base(at), type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'ok', is_error: error }] }, ...extra });
const text = (lines) => lines.map((l) => `${JSON.stringify(l)}\n`).join('');

function world(lines = [], { slug = SLUG, sid = SID } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'manifest-sessions-'));
  folders.push(root);
  const claudeDir = join(root, 'claude'); const cacheDir = join(root, 'cache');
  mkdirSync(join(claudeDir, 'projects', slug), { recursive: true });
  mkdirSync(join(claudeDir, 'sessions'), { recursive: true });
  const file = join(claudeDir, 'projects', slug, `${sid}.jsonl`);
  if (lines.length) writeFileSync(file, text(lines));
  return {
    claudeDir, cacheDir, file,
    add: (...more) => appendFileSync(file, text(more)),
    live: (more = {}, pid = process.pid) => writeFileSync(join(claudeDir, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: sid, cwd: CWD, startedAt: Date.now() - 60000, entrypoint: 'cli', status: 'busy', updatedAt: Date.now(), ...more })),
    async open() { const s = createSessions({ claudeDir, cacheDir }); running.add(s); await s.start(); return s; },
  };
}
async function until(check, what, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) { const value = await check(); if (value) return value; if (Date.now() > end) assert.fail(`Timed out waiting for ${what}`); await new Promise((r) => setTimeout(r, 25)); }
}
const only = (s) => { const all = s.list(); assert.equal(all.length, 1); return all[0]; };

test('a reply written over several lines is counted once, with its last usage', async () => {
  const w = world([
    prompt('Build it'),
    reply('m1', [{ type: 'thinking', thinking: '' }], { use: usage(10, 1, 100, 20) }),
    reply('m1', 'Working **on** it', { use: usage(10, 1, 100, 20) }),
    reply('m1', [call('t1', 'Edit', { file_path: '/tmp/demo-app/app.css' })], { use: usage(10, 42, 100, 20) }),
    reply('m1', [call('t1', 'Edit', { file_path: '/tmp/demo-app/app.css' })], { use: usage(10, 42, 100, 20) }),
    result('t1'),
    reply('m2', 'Done', { use: usage(5, 8, 200, 30) }),
    reply('s1', 'No response requested.', { model: '<synthetic>', use: usage(0, 0) }),
  ]);
  const s = await w.open();
  const one = only(s);
  assert.deepEqual(one.tokens, { input: 15, output: 50, cacheRead: 300, cacheWrite: 50 });
  assert.equal(one.toolCalls, 1);
  assert.equal(one.contextTokens, 235);
  assert.equal(one.model, 'claude-test-1');
  assert.equal(one.lastReply, 'Done');
  assert.equal(one.filesTouched, 1);
  assert.equal(one.branch, 'main');
  assert.deepEqual(one.topTools.map((t) => [t.name, t.count]), [['Edit', 1]]);
  assert.equal(one.activity.length, 60);
  assert.equal(one.activity.reduce((a, b) => a + b, 0), 4, 'one prompt, two replies, one call');
  assert.deepEqual(s.stats().models, [{ model: 'claude-test-1', messages: 2, outputTokens: 50 }]);
});

test('a half written last line waits for its end, and is then counted once', async () => {
  const w = world([prompt('First')]);
  const line = text([reply('m1', 'Zażółć gęślą jaźń 漢字')]);
  const bytes = Buffer.from(line);
  const middle = bytes.indexOf(Buffer.from('漢')) + 1; // inside a character
  appendFileSync(w.file, bytes.subarray(0, middle));
  const s = await w.open();
  assert.equal(only(s).lastReply, null);
  appendFileSync(w.file, bytes.subarray(middle));
  await until(() => only(s).lastReply, 'the rest of the line');
  assert.equal(only(s).lastReply, 'Zażółć gęślą jaźń 漢字');
  assert.equal(only(s).tokens.output, 5);
  assert.equal(only(s).prompts, 1);
});

test('characters split across read chunks survive, and bulk lines are skipped', async () => {
  const head = text([prompt('Start')]);
  const last = text([reply('m1', '漢'.repeat(4000))]);
  // Pad with a line the tracker ignores, so the megabyte edge falls inside the characters.
  const wrap = Buffer.byteLength(text([{ type: 'api-request-blob', data: '' }]));
  const size = (1 << 20) - Buffer.byteLength(head) - wrap - 700;
  for (const shift of [0, 1, 2]) {
    const w = world([prompt('x')]);
    writeFileSync(w.file, head + text([{ type: 'api-request-blob', data: 'x'.repeat(size + shift) }]) + last);
    const s = await w.open();
    assert.equal(only(s).lastReply, `${'漢'.repeat(279)}…`);
    assert.equal(only(s).prompts, 1);
  }
});

test('a file that shrinks, or is swapped for another, is read again from the start', async () => {
  const w = world([prompt('One'), reply('m1', 'Reply one'), prompt('Two'), reply('m2', 'Reply two')]);
  const s = await w.open();
  assert.equal(only(s).prompts, 2);
  const keep = text(readFileSync(w.file, 'utf8').split('\n').slice(0, 2).map((l) => JSON.parse(l)));
  truncateSync(w.file, Buffer.byteLength(keep));
  await until(() => only(s).prompts === 1, 'the shorter file');
  assert.equal(only(s).lastReply, 'Reply one');
  assert.equal(only(s).tokens.output, 5);
  const swap = `${w.file}.new`;
  writeFileSync(swap, text([prompt('Fresh start'), reply('m9', 'A very different and much longer conversation than there was before this one'), prompt('And more')]));
  renameSync(swap, w.file);
  await until(() => only(s).lastPrompt === 'And more', 'the replacement');
  assert.equal(only(s).prompts, 2);
  // Rewritten in place and longer: same file, different past.
  writeFileSync(w.file, text([prompt('Rewritten'), ...Array.from({ length: 12 }, (_, i) => reply(`r${i}`, `Line ${i}`))]));
  await until(() => only(s).lastReply === 'Line 11', 'the rewrite');
  assert.equal(only(s).prompts, 1);
  rmSync(w.file);
  await until(() => s.list().length === 0, 'the deletion');
});

test('state follows the live file and the open question', async () => {
  const w = world([prompt('Choose for me')]);
  const s = await w.open();
  assert.equal(only(s).state, 'ended');
  assert.equal(only(s).live, false);
  w.live();
  await until(() => only(s).state === 'working', 'the live file');
  w.add(reply('m1', [call('q1', 'AskUserQuestion', { questions: [{ question: 'Which colour?' }] })]));
  const asking = await until(() => (only(s).state === 'waiting' ? only(s) : null), 'the question');
  assert.deepEqual([asking.now.tool, asking.now.detail], ['AskUserQuestion', 'Question: Which colour?']);
  w.add(result('q1'), reply('m2', [call('b1', 'Bash', { command: 'npm test', description: 'Run the tests' })]));
  const busy = await until(() => (only(s).now?.tool === 'Bash' ? only(s) : null), 'the next call');
  assert.equal(busy.state, 'working');
  assert.equal(busy.now.detail, 'Bash: Run the tests');
  w.live({ status: 'waiting' });
  await until(() => only(s).state === 'waiting', 'a status that says waiting');
  w.add(result('b1'), reply('m3', 'All done', {}));
  w.live({ status: 'idle' });
  const idle = await until(() => (only(s).state === 'idle' ? only(s) : null), 'idle');
  assert.equal(idle.now, null);
  w.add({ ...reply('m4', 'Bye'), message: { ...reply('m4', 'Bye').message, stop_reason: 'end_turn' } });
  w.live({ status: 'something-new' });
  await until(() => only(s).lastReply === 'Bye', 'the last reply');
  assert.equal(only(s).state, 'idle', 'an unknown status falls back to the transcript');
});

test('a call that should have started long ago is waiting for a permission', async () => {
  const at = Date.now() - 90000;
  const open = [prompt('Go', at), reply('m1', [call('a', 'Bash', { command: 'ls' })], { at })];
  const started = { type: 'call-started', sessionId: SID, timestamp: iso(at), toolUseId: 'a', name: 'Bash', input: { command: 'ls' } };
  const w = world([...open, started, result('a', { at }), reply('m2', [call('b', 'Bash', { command: 'rm x' })], { at })]);
  w.live({ startedAt: at - 1000 });
  assert.equal(only(await w.open()).state, 'waiting');
  const older = world(open); // versions that never write call-started cannot tell, so they stay "working"
  older.live({ startedAt: at - 1000 });
  assert.equal(only(await older.open()).state, 'working');
});

test('work cut off by a restart is not shown as going on', async () => {
  const at = Date.now() - 90000;
  const w = world([prompt('Go', at), reply('m1', [call('q', 'AskUserQuestion', { questions: [{ question: 'Which?' }] })], { at })]);
  const dir = join(w.claudeDir, 'projects', SLUG, SID, 'subagents');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'agent-a1.jsonl'), text([prompt('Do it', at, { isSidechain: true })]));
  w.live({ startedAt: at + 30000, status: 'idle' }); // the process now running began after all of that
  const one = only(await w.open());
  assert.deepEqual([one.state, one.now, one.subagents.running], ['idle', null, 0]);
});

test('leftover live files do not count', async () => {
  const w = world([prompt('Hello')]);
  const gone = spawnSync(process.execPath, ['-e', '0']).pid;
  w.live({}, gone);
  w.live({ procStart: 'Mon Jan  1 00:00:00 2001' }); // this pid is alive but belongs to another process
  const s = await w.open();
  assert.equal(only(s).state, 'ended');
  const real = execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(process.pid)], { env: { TZ: 'UTC', LC_ALL: 'C' } }).toString().trim();
  w.live({ procStart: real });
  await until(() => only(s).live, 'the matching process');
});

test('only what the person typed counts as a prompt', async () => {
  const w = world([
    prompt('<system-reminder>Context for you</system-reminder>\nMake the header blue'),
    prompt('Hidden', undefined, { isMeta: true }),
    prompt('Side', undefined, { isSidechain: true }),
    prompt('Summary of the talk so far', undefined, { isCompactSummary: true }),
    prompt('<task-notification>agent done</task-notification>', undefined, { turnOrigin: 'task_notification' }),
    prompt('<command-name>/clear</command-name>'),
    prompt('<bash-input>ls</bash-input>'),
    prompt('<local-command-stdout>ok</local-command-stdout>', undefined, { turnOrigin: undefined }),
    prompt('[Request interrupted by user]'),
    prompt('Please continue from where you left off.', undefined, { turnOrigin: 'auto_continuation' }),
    prompt('[T3 Code: the agent in T3 thread "abc" sent this message, not the user.]\nCheck the build', undefined, { turnOrigin: 'sdk', entrypoint: 't3-code' }),
    prompt('Note: the T3 server restarted, and this background work was cancelled before it finished.\n- subagent: x', undefined, { turnOrigin: 'sdk', entrypoint: 't3-code' }),
    prompt('Update on pull request #7 (https://example.test/7), which T3 Code is watching for you:\n- merged', undefined, { turnOrigin: 'sdk', entrypoint: 't3-code' }),
    prompt('Typed in T3', undefined, { turnOrigin: 'sdk', entrypoint: 't3-code' }),
    prompt('Sent by a script', undefined, { turnOrigin: 'sdk', entrypoint: 'sdk-cli' }),
    { parentUuid: null, ...base(Date.now()), attachment: { type: 'queued_command', prompt: 'And the footer too', commandMode: 'prompt', origin: { kind: 'human' }, source_uuid: 'q1' }, type: 'attachment' },
    { parentUuid: null, ...base(Date.now()), attachment: { type: 'queued_command', prompt: '<task-notification>x</task-notification>', commandMode: 'task-notification' }, type: 'attachment' },
    prompt('<pasted_content id="1">\nlots of log lines\n</pasted_content>\n why does this\nfail?'),
  ]);
  const s = await w.open();
  const one = only(s);
  assert.equal(one.prompts, 4);
  assert.equal(one.lastPrompt, 'why does this fail?');
  assert.equal(one.title, 'Make the header blue');
  const { timeline } = await s.detail(SID);
  assert.deepEqual(timeline.filter((t) => t.kind === 'prompt').map((t) => t.text), ['Make the header blue', 'From another agent: Check the build', 'Typed in T3', 'From another agent: Sent by a script', 'And the footer too', 'why does this fail?']);
  assert.equal(cleanPrompt('Context handoff (full_thread_summary):\nold talk\n\nUser message:\nmerge it'), 'merge it');
  assert.equal(cleanPrompt('<pasted_content id="1">\nlog\n</pasted_content>'), 'Pasted text');
  assert.equal(senderOf({}, 'plain'), 'person');
});

test('titles fall back in order, and transcripts without a conversation are left out', async () => {
  const w = world([{ type: 'ai-title', aiTitle: 'Guessed title', sessionId: SID }, prompt('a'.repeat(80))]);
  writeFileSync(join(w.claudeDir, 'projects', SLUG, `${OTHER}.jsonl`), text([{ type: 'mode', mode: 'normal', sessionId: OTHER }, { type: 'cost-state', sessionId: OTHER, totalCostUSD: 0 }]));
  const s = await w.open();
  assert.equal(only(s).title, 'Guessed title');
  w.live({ name: 'Live name' });
  await until(() => only(s).title === 'Live name', 'the live name');
  w.add({ type: 'custom-title', customTitle: 'Chosen title', sessionId: SID });
  await until(() => only(s).title === 'Chosen title', 'the chosen title');
  const plain = only(await world([prompt('a'.repeat(80))]).open());
  assert.equal(plain.title, `${'a'.repeat(59)}…`);
  assert.equal(plain.project, 'demo-app');
});

test('days are local, zero filled, and end today', async () => {
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const yesterday = new Date(midnight); yesterday.setDate(yesterday.getDate() - 1);
  const key = (d) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-');
  const old = new Date(midnight); old.setDate(old.getDate() - 40);
  const w = world([
    prompt('Long ago', old.getTime()),
    reply('m0', 'Old', { at: old.getTime(), use: usage(1, 1000) }),
    prompt('Late', midnight.getTime() - 60000),
    reply('m1', [call('t1', 'Read', { file_path: '/x' })], { at: midnight.getTime() - 1000, use: usage(1, 7) }),
    // The same reply goes on after midnight: it belongs to the day it began.
    reply('m1', [call('t2', 'Read', { file_path: '/y' })], { at: midnight.getTime() + 1000, use: usage(1, 9) }),
  ]);
  const stats = (await w.open()).stats();
  assert.equal(stats.days.length, 14);
  assert.deepEqual(stats.days.at(-1), { date: key(midnight), sessions: 1, prompts: 0, toolCalls: 1, outputTokens: 0 });
  assert.deepEqual(stats.days.at(-2), { date: key(yesterday), sessions: 1, prompts: 1, toolCalls: 1, outputTokens: 9 });
  assert.deepEqual(stats.days[0], { date: stats.days[0].date, sessions: 0, prompts: 0, toolCalls: 0, outputTokens: 0 });
  assert.equal(new Set(stats.days.map((d) => d.date)).size, 14);
  assert.deepEqual(stats.today, { sessions: 1, prompts: 0, toolCalls: 1, outputTokens: 0 });
  assert.deepEqual(stats.projects, [{ project: 'demo-app', cwd: CWD, sessions: 1, prompts: 2, toolCalls: 2, outputTokens: 1009, costUSD: null }]);
});

test('cost is null until it is recorded, then the latest one', async () => {
  const w = world([prompt('Hi')]);
  const s = await w.open();
  assert.deepEqual([only(s).costUSD, only(s).linesAdded, only(s).linesRemoved], [null, null, null]);
  const cost = (usd, added, removed) => ({ type: 'cost-state', sessionId: SID, totalCostUSD: usd, totalLinesAdded: added, totalLinesRemoved: removed });
  w.add(cost(1.5, 10, 2), cost(2.25, 30, 4));
  await until(() => only(s).costUSD !== null, 'the cost');
  assert.deepEqual([only(s).costUSD, only(s).linesAdded, only(s).linesRemoved], [2.25, 30, 4]);
  assert.equal(s.stats().projects[0].costUSD, 2.25);
});

test('after a compaction the context is what was kept', async () => {
  const w = world([prompt('Hi'), reply('m1', 'Hello', { use: usage(5, 5, 90000, 0) }),
    { parentUuid: null, ...base(Date.now()), type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'auto', preTokens: 90005, postTokens: 3000 } }]);
  const s = await w.open();
  assert.equal(only(s).contextTokens, 3000);
  assert.equal(only(s).compactions, 1);
  assert.equal((await s.detail(SID)).timeline.at(-1).text, 'Context compacted from 90,005 to 3,000 tokens');
  assert.equal(only(await world([prompt('Nothing yet')]).open()).contextTokens, null);
});

test('subagents count towards the session and report their own state', async () => {
  const now = Date.now();
  const w = world([prompt('Split the work', now - 5000), reply('m1', [call('t1', 'Agent', { description: 'Build the tracker', prompt: 'x' })], { at: now - 4000 })]);
  w.live();
  const dir = join(w.claudeDir, 'projects', SLUG, SID, 'subagents');
  mkdirSync(dir, { recursive: true });
  const side = { isSidechain: true, agentId: 'a1' };
  writeFileSync(join(dir, 'agent-a1.jsonl'), text([prompt('Do it', now - 3000, side), reply('n1', [call('t2', 'Write', { file_path: '/tmp/demo-app/a.js' })], { at: now - 2000, use: usage(1, 70), ...side }), result('t2', { at: now - 1000, ...side })]));
  writeFileSync(join(dir, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Build the tracker', model: 'claude-test-2', toolUseId: 't1' }));
  const s = await w.open();
  const one = only(s);
  assert.deepEqual(one.subagents, { total: 1, running: 1 });
  assert.deepEqual([one.prompts, one.toolCalls, one.tokens.output, one.filesTouched], [1, 2, 75, 1]);
  assert.equal(one.now.detail, 'Agent: Build the tracker');
  const detail = await s.detail(SID);
  assert.deepEqual(detail.agents, [{ id: 'a1', title: 'Build the tracker', type: 'general-purpose', model: 'claude-test-1', state: 'working', startedAt: now - 3000, updatedAt: now - 1000, toolCalls: 1, outputTokens: 70 }]);
  assert.deepEqual(detail.files, [{ path: '/tmp/demo-app/a.js', edits: 1 }]);
  assert.equal(detail.timeline.at(-1).kind, 'agent');
  writeFileSync(join(dir, 'agent-a1.meta.json'), JSON.stringify({ agentType: 'general-purpose', description: 'Build the tracker', finished: true }));
  await until(() => only(s).subagents.running === 0, 'the agent to finish');
  assert.equal((await s.detail(SID)).agents[0].state, 'done');
  assert.equal(await s.detail(OTHER), null);
});

test('failed calls are errors, refusals are not, and one outage counts once', async () => {
  const down = (n) => ({ parentUuid: null, ...base(Date.now()), type: 'system', subtype: 'api_error', retryAttempt: n, error: { message: 'Connection error.', formatted: 'Connection lost' } });
  const w = world([prompt('Go'), reply('m1', [call('a', 'Edit', { file_path: '/x/a.js' }), call('b', 'Bash', { command: 'rm x' })]),
    result('a', { error: true }), result('b', { error: true, toolDenialKind: 'user-rejected' }), down(1), down(2), down(3), reply('m2', 'Back')]);
  const s = await w.open();
  assert.equal(only(s).errors, 2);
  assert.equal(only(s).filesTouched, 0, 'an edit that failed touched nothing');
  assert.deepEqual((await s.detail(SID)).timeline.filter((t) => t.kind === 'error').map((t) => t.text), ['Failed: Edit a.js', 'Connection lost']);
});

test('a restart uses the cache, goes on from where it was, and survives a broken one', async () => {
  const w = world([prompt('Remember me'), reply('m1', 'First')]);
  const first = await w.open();
  const before = only(first);
  first.stop();
  const cache = join(w.cacheDir, 'sessions.json');
  assert.equal(statSync(cache).mode & 0o777, 0o600);
  // Same size, time and file, other content: only a cache hit can still say "First".
  const { atime, mtime } = statSync(w.file);
  const other = readFileSync(w.file, 'utf8').replace('First', 'Other');
  writeFileSync(w.file, other);
  utimesSync(w.file, atime, mtime);
  const stamp = JSON.parse(readFileSync(cache, 'utf8'));
  const rel = Object.keys(stamp.files)[0];
  stamp.files[rel].mtime = statSync(w.file).mtimeMs; // utimes rounds; line the two up
  writeFileSync(cache, JSON.stringify(stamp));
  const second = await w.open();
  assert.equal(only(second).lastReply, 'First');
  assert.deepEqual(only(second).tokens, before.tokens);
  second.stop();
  // Growth while the board was closed is added to the cached part, not counted again.
  w.add(reply('m1', 'First, still going', { use: usage(10, 9) }), reply('m2', 'Second'));
  const third = await w.open();
  assert.equal(only(third).tokens.output, 14);
  assert.equal(only(third).prompts, 1);
  third.stop();
  for (const broken of ['{"schema":1,"files":{', '{}', JSON.stringify({ ...stamp, files: { [rel]: { offset: 5 } } }), JSON.stringify({ ...stamp, schema: -1 })]) {
    writeFileSync(cache, broken);
    const again = await w.open();
    assert.equal(only(again).tokens.output, 14);
    again.stop();
  }
});

test('change fires for real changes only', async () => {
  const w = world([prompt('Hi', Date.now() - 3 * 3600000)]);
  const s = await w.open();
  let changes = 0;
  s.on('change', () => { changes += 1; });
  w.add({ type: 'api-request', sessionId: SID, body: 'x' }, { type: 'mode', mode: 'normal', sessionId: SID });
  await new Promise((r) => setTimeout(r, 2600)); // past the watcher and one poll
  assert.equal(changes, 0);
  w.add(reply('m1', 'Now something happened'));
  await until(() => changes > 0, 'the change');
  assert.equal(only(s).lastReply, 'Now something happened');
});

test('a new session is found without a restart, and a missing folder is fine', async () => {
  const w = world();
  const s = await w.open();
  assert.deepEqual(s.list(), []);
  w.add(prompt('Hello there'));
  await until(() => s.list().length === 1, 'the new transcript');
  const empty = createSessions({ claudeDir: join(w.claudeDir, 'nope'), cacheDir: w.cacheDir });
  running.add(empty);
  await empty.start();
  assert.deepEqual(empty.list(), []);
  assert.equal(empty.stats().days.length, 14);
});

test('the resume command survives any folder name', async () => {
  const cwd = `/tmp/it's "my" $HOME \`app\``;
  const w = world([{ ...prompt('Hi'), cwd: `${cwd}/deeper` }, { ...prompt('Hi'), cwd }], { slug: cwd.replace(/[^a-zA-Z0-9]/g, '-') });
  const detail = await (await w.open()).detail(SID);
  assert.equal(detail.cwd, cwd, 'the folder the session belongs to, not a subfolder it wandered into');
  assert.equal(detail.resumeCommand, `cd '/tmp/it'\\''s "my" $HOME \`app\`' && claude --resume ${SID}`);
  assert.equal(execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(cwd)}`]).toString(), cwd);
});

test('calls are described in a few words', () => {
  assert.equal(describeCall('Edit', { file_path: '/a/b/app.css' }), 'Edit app.css');
  assert.equal(describeCall('Bash', { command: 'npm  test\n--all' }), 'Bash: npm test --all');
  assert.equal(describeCall('mcp__t3-code__preview_open', { url: 'http://localhost' }), 'Preview open (T3 code): http://localhost');
  assert.equal(describeCall('Grep', { pattern: 'x' }), 'Grep: x');
  assert.equal(describeCall('Unheard', null), 'Unheard');
});

test('nothing is ever written inside the Claude folder', async () => {
  const w = world([prompt('Hi'), reply('m1', 'Hello')]);
  w.live();
  const look = () => readdirSync(w.claudeDir, { recursive: true }).sort().map((f) => { const i = statSync(join(w.claudeDir, f)); return [f, i.size, i.mtimeMs, i.ino, i.mode]; });
  const before = look();
  const s = await w.open();
  await new Promise((r) => setTimeout(r, 2300));
  s.stop();
  assert.deepEqual(look(), before);
});
