// Getting Claude and GitHub with a button, and opening a session in Terminal. Nothing real is started, fetched or signed in: every program, download and account here is a stand-in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { createSetup, sessionScript, wholeCode } from '../server/setup.mjs';

const wait = async (ready, what = 'it', ms = 2000) => { const end = Date.now() + ms; while (!ready()) { if (Date.now() > end) throw new Error(`${what} never happened`); await new Promise((ok) => { setTimeout(ok, 5); }); } };
const rest = (ms = 40) => new Promise((ok) => { setTimeout(ok, ms); });
const ID = '0a1b2c3d-1111-4222-8333-444455556666'; const CODE = 'abcDEF123456_-x#state-98765432';
const PAGE = 'https://claude.ai/oauth/authorize?code=true&state=made-up';
const VERSION = '2.108.0'; const RELEASES = 'https://github.com/cli/cli/releases'; const FILES = 'https://release-assets.githubusercontent.com/made-up';
const ZIP = Buffer.from('a made-up zip'); const sha = (data) => createHash('sha256').update(data).digest('hex');

/** A Mac that is not there. `on` holds what each program does: a function gets the running stand-in ({ say, complain, exit }) and its arguments. */
function mac(t, { claude = true, gh = true, signedIn = true, connected = true, env = {}, ...options } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-setup-')); const tools = join(dir, 'Manifest tools'); const home = join(dir, 'home'); mkdirSync(home);
  const m = { dir, tools, home, claude, gh, signedIn, connected, plan: 'max', extra: {}, at: 1_800_000_000_000, runs: [], told: 0, ready: [], pages: {}, fetched: [], ghState: null, stubborn: false };
  m.on = {
    'claude auth status': (p) => { p.say(JSON.stringify({ loggedIn: m.signedIn, authMethod: m.signedIn ? 'claude.ai' : 'none', email: 'ada@example.com', orgName: 'Ada "loggedIn": true', subscriptionType: m.signedIn ? m.plan : null, ...m.extra }, null, 2)); p.exit(m.signedIn ? 0 : 1); },
    'claude auth login': (p) => { p.say(`Opening browser to sign in…\nIf the browser didn't open, visit: ${PAGE}\nPaste code here if prompted > `); },
    'claude auth logout': (p) => { m.signedIn = false; p.say('Successfully logged out from your Anthropic account.'); p.exit(0); },
    'gh auth status': (p) => { p.say(JSON.stringify({ hosts: m.connected ? { 'github.com': [{ state: 'success', active: true, host: 'github.com', login: 'ada-made-up', tokenSource: 'keyring', ...m.ghState }] } : {} })); p.exit(0); },
    'gh auth login': (p) => { p.complain('\n! First copy your one-time code: \u001b[1mAB12-CD34\u001b[0m\nOpen this URL to continue in your web browser: https://github.com/login/device\n'); },
    'gh auth logout': (p) => { m.connected = false; p.exit(0); },
    'gh --version': (p) => { p.say(`gh version ${VERSION} (2026-12-16)\n`); p.exit(0); },
    bash: (p) => { p.say('Setting up Claude Code...\n'); m.claude = true; m.signedIn = false; p.exit(0); },
    ditto: (p, [, , , to]) => { const bin = join(to, `gh_${VERSION}_macOS_arm64`, 'bin'); mkdirSync(bin, { recursive: true }); writeFileSync(join(bin, 'gh'), 'the new tool'); p.exit(0); },
    open: (p) => p.exit(0),
  };
  const spawn = (file, args, opts) => {
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { typed: '', write(text) { this.typed += text; p.onType?.(text); } }) });
    const name = basename(file); const key = args[0] === 'auth' ? `${name} auth ${args[1]}` : args[0] === '--version' ? `${name} --version` : name;
    const p = { key, file, args, opts, child, over: false, signals: [], typed: () => child.stdin.typed, say: (text) => setImmediate(() => child.stdout.emit('data', Buffer.from(text))), complain: (text) => setImmediate(() => child.stderr.emit('data', Buffer.from(text))), exit: (code) => setImmediate(() => { if (p.over) return; p.over = true; child.emit('exit', code); child.emit('close', code); }) };
    child.kill = (signal) => { p.signals.push(signal); if (!m.stubborn || signal === 'SIGKILL') p.exit(null); }; m.runs.push(p);
    if (m.on[key]) m.on[key](p, args); else setImmediate(() => child.emit('error', Object.assign(new Error(`spawn ${file}`), { code: 'ENOENT' }))); return child;
  };
  const sums = `${sha('other')}  gh_${VERSION}_macOS_amd64.zip\n${sha(ZIP)}  gh_${VERSION}_macOS_arm64.zip\n`; const to = (location) => () => new Response(null, { status: 302, headers: { location } }); const file = (body) => () => new Response(body);
  Object.assign(m.pages, {
    'https://claude.ai/install.sh': to('https://downloads.claude.ai/claude-code-releases/bootstrap.sh'), 'https://downloads.claude.ai/claude-code-releases/bootstrap.sh': file('#!/bin/bash\necho the installer\n'),
    [`${RELEASES}/latest`]: to(`${RELEASES}/tag/v${VERSION}`), [`${RELEASES}/download/v${VERSION}/gh_${VERSION}_checksums.txt`]: to(`${FILES}/sums`), [`${FILES}/sums`]: file(sums),
    [`${RELEASES}/download/v${VERSION}/gh_${VERSION}_macOS_arm64.zip`]: to(`${FILES}/zip`), [`${FILES}/zip`]: file(ZIP),
  });
  const fetch = async (url, { signal, redirect }) => { assert.equal(redirect, 'manual'); signal.throwIfAborted(); m.fetched.push(url); if (!m.pages[url]) throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); return m.pages[url](signal); };
  const ghFile = () => (m.gh ? '/opt/homebrew/bin/gh' : null);
  m.make = () => createSetup({ tools, cleanEnv: () => ({ PATH: '/made/up', ...env }), onChange: () => { m.told += 1; }, onReady: (id) => m.ready.push(id), spawn, fetch, home, platform: 'darwin', arch: 'arm64', clock: () => m.at, find: (name) => (name === 'claude' ? (m.claude ? '/Users/ada/.local/bin/claude' : null) : ghFile()), startAfter: 0, ...options, limits: { end: 20, twice: 3000, ...options.limits } });
  const setup = m.make(); t.after(() => { setup.stop(); rmSync(dir, { recursive: true, force: true }); });
  Object.defineProperties(m, { c: { get: () => setup.state().list[0] }, g: { get: () => setup.state().list[1] }, pop: { get: () => setup.state().pop } });
  Object.assign(m, { setup, act: setup.act, count: (key) => m.runs.filter((p) => p.key === key).length, last: (key) => m.runs.filter((p) => p.key === key).at(-1),
    looked: () => wait(() => setup.state().list.every((one) => one.state !== 'checking'), 'the first look'), scraps: () => (existsSync(tools) ? readdirSync(tools).filter((name) => /^(?:getting|open)-/.test(name)) : []) });
  return m;
}
const names = (one) => one.actions.map((a) => a.do).join(' ');
const silent = (t) => { const was = console.error; console.error = () => {}; t.after(() => { console.error = was; }); };

/* ---- Looking ---- */
test('it looks by itself, after the start, and keeps only whether one is signed in and the plan', async (t) => {
  const m = mac(t); assert.deepEqual([m.c.state, m.g.state, m.runs.length], ['checking', 'checking', 0], 'the start waits for nothing'); assert.deepEqual(m.setup.state().pop, null);
  await m.looked(); assert.deepEqual([m.c.id, m.c.name, m.c.needed, m.c.state, m.c.say], ['claude', 'Claude', true, 'ready', 'Signed in, Max plan']); assert.deepEqual([m.g.needed, m.g.state, m.g.say], [false, 'ready', 'Signed in']);
  assert.doesNotMatch(JSON.stringify(m.setup.state()), /ada|example/i, 'no address, no name'); assert.equal(names(m.c), 'switch sign-out'); for (const one of [m.c, m.g]) for (const a of one.actions) assert.match(a.ask, /Terminal and T3 Code/); assert.match(m.c.actions[1].ask, /signs out every other app/);
  const many = m.runs.length; await rest(60); assert.equal(m.runs.length, many, 'nothing goes on by the clock'); assert.ok(m.told > 0);
});
test('every kind of sign-in is told apart', async (t) => {
  const m = mac(t); await m.looked(); const see = async (extra, more = {}) => { Object.assign(m, { extra, signedIn: true, plan: 'pro' }, more); await m.act('claude', 'check'); return m.c; };
  assert.equal((await see({})).say, 'Signed in, Pro plan'); assert.equal((await see({ subscriptionType: null })).say, 'Signed in'); assert.equal((await see({ subscriptionType: 'Ada <b>' })).say, 'Signed in');
  let c = await see({ authMethod: 'api_key', subscriptionType: null }); assert.deepEqual([c.state, c.say, names(c)], ['ready', 'Signed in with an API key', 'check'], 'a key is not changed from here');
  c = await see({ loginExpiresAt: new Date(m.at - 1000).toISOString() }); assert.deepEqual([c.state, names(c)], ['signed-out', 'sign-in']); assert.match(c.say, /run out/); assert.equal((await see({ loginExpiresAt: new Date(m.at + 9e8).toISOString() })).state, 'ready');
  c = await see({}, { signedIn: false }); assert.deepEqual([c.state, c.say, c.actions], ['signed-out', 'Not signed in yet', [{ do: 'sign-in', name: 'Sign in to Claude', main: true }]]);
  c = await see({}, { claude: false }); assert.deepEqual([c.state, c.actions], ['missing', [{ do: 'install', name: 'Install Claude', main: true }]]); assert.match(c.say, /a minute or so and asks for no password/); m.claude = true;
  m.on['claude auth status'] = (p) => { p.complain('error: unknown command'); p.exit(1); }; c = await see({}); assert.deepEqual([c.state, names(c)], ['failed', 'check install']); assert.match(c.say, /did not answer/);
});
test('a tool that does not answer is not waited for, and never stopped halfway', async (t) => {
  const m = mac(t, { limits: { look: 30 } }); m.on['claude auth status'] = () => {}; await m.looked(); assert.equal(m.c.state, 'failed'); m.setup.stop(); await rest(); assert.deepEqual(m.last('claude auth status').signals, [], 'it may be renewing the sign-in');
});
test('GitHub: signed in, not, no longer, offline, a key of their own, and an older tool', async (t) => {
  const m = mac(t); await m.looked(); const see = async (ghState, connected = true) => { Object.assign(m, { ghState, connected }); await m.act('github', 'check'); return m.g; };
  assert.deepEqual([(await see({}, false)).state, names(m.g), m.g.actions[0].name], ['signed-out', 'sign-in', 'Connect GitHub']);
  assert.equal((await see({ state: 'error', error: 'HTTP 401: Bad credentials (https://api.github.com/)' })).state, 'signed-out'); assert.equal((await see({ state: 'refresh_expired' })).state, 'signed-out');
  let g = await see({ state: 'error', error: 'Get "https://api.github.com/": dial tcp: lookup api.github.com: no such host' }); assert.deepEqual([g.state, g.say], ['ready', 'Signed in. GitHub cannot be reached just now'], 'no internet is no sign-out');
  assert.equal(names(await see({ tokenSource: 'GH_TOKEN' })), 'check');
  for (const [code, state, words] of [[0, 'ready', 'Logged in to github.com account ada'], [1, 'signed-out', 'You are not logged into any GitHub hosts.'], [1, 'ready', 'X Timeout trying to log in to github.com account ada']]) { m.on['gh auth status'] = (p, args) => { if (args.includes('--json')) { p.complain('unknown flag: --json\n'); p.exit(1); } else { p.complain(words); p.exit(code); } }; g = await see({}); assert.equal(g.state, state); assert.ok(g.say); assert.doesNotMatch(JSON.stringify(g), /ada/); }
  m.gh = false; g = await see({}); assert.deepEqual([g.state, names(g)], ['missing', 'install']);
});
test('off a Mac nothing is installed and no Terminal is opened, and it says where that works', async (t) => {
  const m = mac(t, { platform: 'linux', claude: false, gh: false }); await m.looked(); assert.deepEqual([names(m.c), names(m.g)], ['check', 'check']); assert.match(m.c.say, /works in the Mac app/);
  for (const id of ['claude', 'github']) await assert.rejects(m.act(id, 'install'), { plain: true, message: /works in the Mac app/ }); await assert.rejects(m.setup.openSession(null), { plain: true, message: /works in the Mac app/ }); assert.deepEqual([m.runs.length, m.fetched.length], [0, 0]);
});
test('only what the board knows can be done', async (t) => {
  const m = mac(t); await m.looked(); const many = m.runs.length;
  for (const id of ['', 'codex', '__proto__', 'constructor']) await assert.rejects(m.act(id, 'install'), { plain: true }); for (const what of ['', 'rm', 'constructor', 'toString']) await assert.rejects(m.act('claude', what), { plain: true, message: /cannot be done/ });
  await assert.rejects(m.act('claude', 'sign-in'), { plain: true, message: 'Claude is signed in already' }); await assert.rejects(m.act('github', 'install'), { plain: true, message: 'GitHub is on this Mac already' }); await assert.rejects(m.act('claude', 'paste', { text: CODE }), { plain: true, message: /Nothing waits/ }); m.setup.needs('codex'); m.setup.needs('__proto__'); assert.equal(m.runs.length, many);
});

/* ---- Claude: installing ---- */
test('Install Claude runs the maker\'s installer from a file of its own, once, and then offers the sign-in', async (t) => {
  const m = mac(t, { claude: false }); await m.looked(); let there; m.on.bash = (p, args) => { there = [readFileSync(args[0], 'utf8'), dirname(args[0])]; };
  await Promise.all([m.act('claude', 'install'), m.act('claude', 'install'), m.act('claude', 'install')]); await wait(() => m.last('bash'), 'the installer'); assert.equal(m.count('bash'), 1); assert.deepEqual([m.c.state, m.c.say, names(m.c)], ['working', 'Installing Claude. This takes a minute or so', 'cancel']);
  const p = m.last('bash'); assert.deepEqual([p.file, p.args.length, there[0]], ['/bin/bash', 1, '#!/bin/bash\necho the installer\n']); assert.equal(dirname(there[1]), m.tools); assert.deepEqual([p.opts.shell, p.opts.stdio[0], p.opts.env.HOME, p.opts.env.PATH], [undefined, 'ignore', m.home, '/made/up:/usr/bin:/bin:/usr/sbin:/sbin']); assert.deepEqual(m.fetched, ['https://claude.ai/install.sh', 'https://downloads.claude.ai/claude-code-releases/bootstrap.sh']);
  p.say('Setting up Claude Code...\n'); await wait(() => /Almost there/.test(m.c.say)); m.claude = true; m.signedIn = false; p.exit(0); await wait(() => m.c.state === 'signed-out'); assert.deepEqual([m.c.say, names(m.c)], ['Not signed in yet', 'sign-in']); assert.deepEqual(m.scraps(), [], 'the installer is thrown away');
});
test('an install that goes wrong says why and can be tried again', async (t) => {
  silent(t); const m = mac(t, { claude: false, limits: { quiet: 60 } }); await m.looked(); const first = 'https://claude.ai/install.sh'; const good = m.pages[first];
  const fails = async (words, setting) => { setting?.(); await m.act('claude', 'install'); await wait(() => m.c.state === 'failed', `"${words}"`); assert.match(m.c.say, words); assert.deepEqual([m.c.actions, m.scraps()], [[{ do: 'install', name: 'Try again', main: true }], []]); m.pages[first] = good; };
  await fails(/cannot be reached\. Check the internet/, () => { delete m.pages[first]; }); await fails(/may not be offered where you are/, () => { m.pages[first] = () => new Response('<!DOCTYPE html><p>Not here'); }); await fails(/did not hand over/, () => { m.pages[first] = () => new Response('', { status: 503 }); });
  for (const elsewhere of ['http://downloads.claude.ai/x', 'https://claude.ai.example.com/x', 'https://claude.ai:8443/x', 'https://claude.ai@example.com/x', 'file:///etc/hosts']) await fails(/not the maker's/, () => { m.pages[first] = () => new Response(null, { status: 302, headers: { location: elsewhere } }); });
  await fails(/not the maker's/, () => { m.pages[first] = () => new Response(null, { status: 302, headers: { location: first } }); }); await fails(/far larger/, () => { m.pages[first] = () => new Response(Buffer.alloc(2 << 20)); }); assert.equal(m.count('bash'), 0, 'nothing of that was run');
  await fails(/cannot be reached/, () => { m.pages[first] = (signal) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(4)); signal.addEventListener('abort', () => c.error(signal.reason)); } })); });
  for (const [out, words] of [['curl: (6) Could not resolve host: downloads.claude.ai', /cannot be reached/], ['Checksum verification failed', /damaged, so it was thrown away/], ['tar: write error: No space left on device', /no room left/], ['curl: (23) Failure writing output', /no room left/], ['Failed to get a valid version from downloads.claude.ai', /may not be offered/], ['Something odd', /could not be installed/]]) await fails(words, () => { m.on.bash = (p) => { p.complain(`${out}\n`); p.exit(1); }; });
  await fails(/finished, but Claude is not there/, () => { m.on.bash = (p) => p.exit(0); }); m.on.bash = (p) => { m.claude = true; p.exit(0); }; await m.act('claude', 'install'); await wait(() => m.c.state === 'ready'); assert.deepEqual(m.ready, ['claude']);
});
test('a disk without room, an install that never ends, and one that is cancelled', async (t) => {
  silent(t); const m = mac(t, { claude: false, limits: { install: 60 } }); await m.looked(); m.on.bash = () => {};
  await m.act('claude', 'install'); await wait(() => m.c.state === 'failed'); assert.match(m.c.say, /took too long/); assert.deepEqual(m.last('bash').signals, ['SIGTERM']);
  const n = mac(t, { claude: false }); await n.looked(); n.on.bash = () => {}; n.stubborn = true; await n.act('claude', 'install'); await wait(() => n.last('bash')); await n.act('claude', 'cancel'); await wait(() => n.c.state === 'missing'); assert.deepEqual(n.last('bash').signals, ['SIGTERM', 'SIGKILL'], 'also when it does not listen'); assert.deepEqual([names(n.c), n.scraps()], ['install', []]);
  writeFileSync(join(n.dir, 'file'), ''); const o = mac(t, { claude: false, tools: join(n.dir, 'file', 'x') }); await o.looked(); await o.act('claude', 'install'); await wait(() => o.c.state === 'failed'); assert.ok(o.c.say.length > 10);
});

/* ---- Claude: signing in and out ---- */
test('signing in waits for the browser, and is done by itself when that is', async (t) => {
  const m = mac(t, { signedIn: false }); await m.looked(); m.setup.needs('claude'); await wait(() => m.pop); assert.equal(m.pop.id, 'claude');
  await Promise.all([m.act('claude', 'sign-in'), m.act('claude', 'sign-in')]); await wait(() => m.c.actions.length === 3); assert.equal(m.count('claude auth login'), 1); assert.deepEqual([m.c.state, m.c.say, names(m.c), m.c.code], ['waiting', 'Your browser opens. Sign in there', 'sign-in page cancel', null]); assert.match(m.c.paste, /paste it here/); assert.doesNotMatch(JSON.stringify(m.setup.state()), /oauth|made-up/, 'the address stays here');
  const p = m.last('claude auth login'); assert.deepEqual([p.args, p.opts.shell, p.opts.stdio[0]], [['auth', 'login'], undefined, 'pipe']); m.signedIn = true; p.say('Login successful.\n'); p.exit(0); await wait(() => m.c.state === 'ready'); assert.deepEqual([m.c.say, m.c.paste, m.pop, m.ready], ['Signed in, Max plan', null, null, ['claude']], 'the pop-up closes by itself');
});
test('a code from the page can be pasted, however it was copied', async (t) => {
  const m = mac(t, { signedIn: false }); await m.looked(); await m.act('claude', 'sign-in'); await wait(() => m.c.actions.length === 3); const p = m.last('claude auth login');
  for (const text of ['', '   ', 'AB12', 'abcDEF123456', 'https://claude.ai/login', `${CODE}\nrm -rf x; ls`, `${CODE}'`]) await assert.rejects(m.act('claude', 'paste', { text }), { plain: true, message: /not the whole code/ }, text); assert.deepEqual([p.typed(), m.c.state], ['', 'waiting']);
  await m.act('claude', 'page'); assert.deepEqual([m.last('open').file, m.last('open').args], ['/usr/bin/open', [PAGE]]); assert.match(m.c.say, /paste the code/);
  await m.act('claude', 'paste', { text: ` ${CODE.slice(0, 9)}\n ${CODE.slice(9)}\n` }); assert.equal(p.typed(), `${CODE}\n`); assert.equal(m.c.say, 'Checking the code');
  p.complain('Invalid code. Please make sure the full code was copied.\n'); await wait(() => /not the whole code/.test(m.c.say)); assert.deepEqual([m.c.state, names(m.c)], ['waiting', 'sign-in page cancel'], 'it can be pasted again');
  await m.act('claude', 'paste', { text: CODE }); p.complain('Login failed: Request failed with status code 400\n'); p.exit(1); await wait(() => m.c.state === 'failed'); assert.deepEqual([m.c.say, m.c.actions[0].name], ['Claude did not accept that code. Try again, and copy the whole code', 'Try again']);
  assert.equal(wholeCode(`https://platform.claude.com/oauth/code/callback?code=abcDEF123456&state=state-98765432`), 'abcDEF123456#state-98765432'); assert.equal(wholeCode('https://platform.claude.com/oauth/code/callback?code=abcDEF123456'), null); assert.equal(wholeCode(null), null);
});
test('a closed browser window does not hang it: a time limit, Cancel, and the page once more', async (t) => {
  const m = mac(t, { signedIn: false }); await m.looked(); await m.act('claude', 'sign-in'); await wait(() => m.c.state === 'waiting'); const first = m.last('claude auth login');
  m.at += 1000; await m.act('claude', 'sign-in'); assert.equal(m.count('claude auth login'), 1, 'a double press'); m.at += 9000; await m.act('claude', 'sign-in'); await wait(() => m.count('claude auth login') === 2); assert.deepEqual([first.signals, m.c.state], [['SIGTERM'], 'waiting']);
  await m.act('claude', 'cancel'); await wait(() => m.c.state === 'signed-out'); assert.deepEqual([m.last('claude auth login').signals, m.c.say, m.c.actions[0].name], [['SIGTERM'], 'Not signed in yet', 'Sign in to Claude']);
  const n = mac(t, { signedIn: false, limits: { signIn: 50 } }); await n.looked(); await n.act('claude', 'sign-in'); await wait(() => n.c.state === 'failed'); assert.match(n.c.say, /Nobody finished signing in/); assert.deepEqual([n.c.actions[0].name, n.last('claude auth login').signals], ['Try again', ['SIGTERM']]);
});
test('a sign-in that fails says why in plain words', async (t) => {
  silent(t); const m = mac(t, { signedIn: false }); await m.looked();
  for (const [text, words] of [['Login failed: getaddrinfo ENOTFOUND claude.ai', /cannot be reached/], ['Login failed: your new credentials could not be saved to the macOS Keychain', /could not be saved on this Mac/], ['Login failed: ENOSPC: no space left on device', /no room left/], ['Login failed: for ada@example.com', /^Signing in did not work\. Try again$/]]) {
    m.on['claude auth login'] = (p) => { p.complain(`${text}\n`); p.exit(1); }; await m.act('claude', 'sign-in'); await wait(() => words.test(m.c.say), text); assert.deepEqual([m.c.state, m.c.paste], ['failed', null]); assert.doesNotMatch(JSON.stringify(m.c), /ada/);
  }
  m.on['claude auth login'] = (p) => p.exit(0); await m.act('claude', 'sign-in'); await wait(() => /still not signed in/.test(m.c.say)); delete m.on['claude auth login']; await m.act('claude', 'sign-in'); await wait(() => /did not work/.test(m.c.say)); assert.equal(m.c.state, 'failed');
});
test('another account keeps the first one until it is done, and signing out ends in the sign-in', async (t) => {
  const m = mac(t); await m.looked(); await m.act('claude', 'switch'); await wait(() => m.c.state === 'waiting'); assert.equal(m.count('claude auth logout'), 0); m.last('claude auth login').complain('Login failed: fetch failed\n'); m.last('claude auth login').exit(1); await wait(() => m.c.state === 'ready'); assert.equal(m.c.say, 'Signed in, Max plan. Claude cannot be reached. Check the internet connection, then try again');
  await m.act('claude', 'switch'); await wait(() => m.c.state === 'waiting'); m.plan = 'pro'; m.last('claude auth login').exit(0); await wait(() => m.c.say === 'Signed in, Pro plan'); assert.deepEqual(m.ready, ['claude']);
  let end; m.on['claude auth logout'] = (p) => { end = () => { m.signedIn = false; p.exit(0); }; }; await Promise.all([m.act('claude', 'sign-out'), m.act('claude', 'sign-out')]); assert.deepEqual([m.c.state, m.c.say, m.c.actions, m.count('claude auth logout')], ['working', 'Signing out of Claude', [], 1]); await m.act('claude', 'cancel'); assert.deepEqual(m.last('claude auth logout').signals, [], 'half a sign-out is no good'); end(); await wait(() => m.c.state === 'signed-out'); assert.equal(names(m.c), 'sign-in'); await assert.rejects(m.act('claude', 'sign-out'), { plain: true, message: 'Claude is signed out already' });
});

/* ---- GitHub ---- */
test('Connect GitHub gets the maker\'s tool, checks it, puts it in place, and shows the code', async (t) => {
  const m = mac(t, { gh: false, connected: false, env: { GH_TOKEN: 'x', GITHUB_TOKEN: 'y', GH_FORCE_TTY: '1' } }); await m.looked(); assert.deepEqual([m.g.state, m.g.actions], ['missing', [{ do: 'install', name: 'Connect GitHub', main: true }]]);
  mkdirSync(join(m.tools, 'bin'), { recursive: true }); await Promise.all([m.act('github', 'install'), m.act('github', 'install')]); await wait(() => m.g.state === 'waiting');
  assert.deepEqual([m.g.code, m.g.say, names(m.g), m.g.paste], [{ text: 'AB12-CD34', url: 'https://github.com/login/device' }, 'Copy this code, open the page and enter it there', 'sign-in cancel', null]); assert.equal(readFileSync(join(m.tools, 'bin', 'gh'), 'utf8'), 'the new tool'); assert.equal(m.fetched.filter((url) => /zip/.test(url)).length, 2);
  const p = m.last('gh auth login'); assert.deepEqual([p.file, p.args], [join(m.tools, 'bin', 'gh'), ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web']]); assert.deepEqual([p.opts.stdio[0], p.opts.env.GH_PROMPT_DISABLED, p.opts.env.GH_TOKEN, p.opts.env.GITHUB_TOKEN, p.opts.env.GH_FORCE_TTY], ['ignore', '1', undefined, undefined, undefined]);
  m.connected = true; p.complain('✓ Authentication complete.\n✓ Logged in as ada\n'); p.exit(0); await wait(() => m.g.state === 'ready'); assert.deepEqual([m.g.code, m.ready, m.scraps()], [null, ['github'], []]); assert.equal(m.last('gh auth status').opts.env.GH_TOKEN, 'x', 'what the drawings use is what is looked at');
});
test('a tool for GitHub that is not what it should be is never kept', async (t) => {
  silent(t); const m = mac(t, { gh: false, connected: false, limits: { quiet: 60 } }); await m.looked(); const zip = `${FILES}/zip`; const sums = `${FILES}/sums`; const latest = `${RELEASES}/latest`; const pages = { ...m.pages }; const on = { ...m.on }; mkdirSync(join(m.tools, 'bin'), { recursive: true });
  const fails = async (words, setting) => { setting(); await m.act('github', 'install'); await wait(() => m.g.state === 'failed', `"${words}"`); assert.match(m.g.say, words); assert.deepEqual([m.g.actions, m.scraps(), readdirSync(join(m.tools, 'bin')), m.count('gh auth login')], [[{ do: 'install', name: 'Try again', main: true }], [], [], 0]); Object.assign(m.pages, pages); Object.assign(m.on, on); };
  await fails(/not what GitHub published, so it was thrown away/, () => { m.pages[zip] = () => new Response('something else'); }); assert.equal(m.count('ditto'), 0, 'not even opened');
  await fails(/does not say how to check/, () => { m.pages[sums] = () => new Response(`${sha(ZIP)}  gh_${VERSION}_linux_arm64.zip\n`); }); await fails(/cannot be reached/, () => { delete m.pages[latest]; }); await fails(/cannot be reached/, () => { delete m.pages[zip]; }); await fails(/did not hand over/, () => { m.pages[latest] = () => new Response('<html>'); });
  await fails(/not the maker's/, () => { m.pages[latest] = () => new Response(null, { status: 302, headers: { location: 'https://example.com/cli/cli/releases/tag/v9.9.9' } }); }); await fails(/not the maker's/, () => { m.pages[sums] = () => new Response(null, { status: 302, headers: { location: 'http://github.com/x' } }); });
  await fails(/no room left/, () => { m.pages[zip] = () => new Response(new ReadableStream({ pull(c) { c.error(Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })); } })); }); await fails(/no room left/, () => { m.on.ditto = (p) => { p.complain('ditto: No space left on device'); p.exit(1); }; });
  await fails(/cannot be reached/, () => { m.pages[zip] = (signal) => new Response(new ReadableStream({ start(c) { signal.addEventListener('abort', () => c.error(signal.reason)); } })); });
  await fails(/did not hold the tool/, () => { m.on.ditto = (p) => p.exit(0); }); await fails(/does not start on this Mac/, () => { m.on['gh --version'] = (p) => p.exit(126); }); await fails(/does not start on this Mac/, () => { m.on['gh --version'] = (p) => { p.say('gh version 1.0.0'); p.exit(0); }; });
});
test('cancelled in the middle of the download, nothing stays behind', async (t) => {
  const m = mac(t, { gh: false, connected: false }); await m.looked(); let cut = false; m.pages[`${FILES}/zip`] = (signal) => new Response(new ReadableStream({ start(c) { c.enqueue(new Uint8Array(4)); signal.addEventListener('abort', () => { cut = true; c.error(signal.reason); }); } }));
  await m.act('github', 'install'); await wait(() => m.fetched.includes(`${FILES}/zip`) && m.scraps().length); assert.equal(m.g.state, 'working'); await m.act('github', 'cancel'); await wait(() => m.g.state === 'missing'); assert.ok(cut); assert.deepEqual([m.scraps(), m.count('ditto'), existsSync(join(m.tools, 'bin'))], [[], 0, false]);
});
test('the code runs out, is refused, asked anew, and GitHub is signed out again', async (t) => {
  silent(t); const m = mac(t, { connected: false }); await m.looked(); const n = mac(t, { connected: false, limits: { code: 50 } }); await n.looked(); await n.act('github', 'sign-in'); await wait(() => n.g.state === 'failed'); assert.match(n.g.say, /code ran out/); assert.deepEqual([n.g.code, n.g.actions[0].name], [null, 'Try again']);
  await m.act('github', 'sign-in'); await wait(() => m.g.code); m.on['gh auth login'] = (p) => p.complain('! First copy your one-time code: EF56-GH78\n'); m.at += 60_000; await m.act('github', 'sign-in'); await wait(() => m.g.code?.text === 'EF56-GH78'); assert.equal(m.count('gh auth login'), 2); await m.act('github', 'cancel'); await wait(() => m.g.state === 'signed-out'); assert.equal(m.g.code, null);
  for (const [text, words] of [['failed to authenticate via web browser: The device_code has expired. (expired_token)', /code ran out/], ['failed to authenticate via web browser: access_denied', /not allowed on GitHub's page/], ['Post "https://github.com/login/device/code": dial tcp: lookup github.com: no such host', /cannot be reached/], ['odd', /did not work/]]) { m.on['gh auth login'] = (p) => { p.complain(text); p.exit(1); }; await m.act('github', 'sign-in'); await wait(() => words.test(m.g.say) && m.g.state === 'failed', text); }
  m.on['gh auth login'] = (p) => { m.connected = true; p.exit(0); }; await m.act('github', 'sign-in'); await wait(() => m.g.state === 'ready'); await m.act('github', 'sign-out'); await wait(() => m.g.state === 'signed-out'); assert.deepEqual(m.last('gh auth logout').args, ['auth', 'logout', '--hostname', 'github.com', '--user', 'ada-made-up']); m.connected = true; await m.act('github', 'check'); m.on['gh auth logout'] = (p) => p.exit(0); await m.act('github', 'sign-out'); await wait(() => /Another account is still/.test(m.g.say)); assert.equal(m.g.state, 'ready');
});

/* ---- The pop-up ---- */
test('the pop-up opens when something is really missing, not for a hiccup, and rests after Later', async (t) => {
  const m = mac(t, { claude: false }); await m.looked(); m.setup.needs('claude'); await wait(() => m.pop); assert.deepEqual(m.pop, { id: 'claude', at: m.at });
  await m.act('claude', 'later'); assert.equal(m.pop, null); m.at += 9 * 60_000; m.setup.needs('claude'); await rest(); assert.equal(m.pop, null); await m.act('claude', 'offer'); assert.equal(m.pop.id, 'claude', 'pressed by the person themselves'); await m.act('', 'later'); assert.equal(m.pop, null); m.at += 10 * 60_000; m.setup.needs('claude'); await wait(() => m.pop);
  m.claude = true; await m.act('claude', 'check'); assert.equal(m.pop, null, 'closed because it is ready now'); await m.act('claude', 'offer'); m.setup.needs('claude'); await rest(); assert.equal(m.pop, null, 'a passing hiccup');
  m.at += 1000; m.setup.needs('claude'); await rest(); assert.equal(m.pop, null, 'two drawings that failed together are one hiccup'); m.at += 60_000; m.setup.needs('claude'); await wait(() => m.pop); assert.deepEqual([m.c.state, m.c.say, names(m.c)], ['signed-out', 'Claude no longer accepts this sign-in. Sign in again', 'sign-in'], 'refused twice, whatever the tool says');
  await m.act('claude', 'sign-in'); await wait(() => m.c.state === 'waiting'); m.last('claude auth login').exit(0); await wait(() => m.c.state === 'ready'); assert.deepEqual([m.pop, m.ready], [null, ['claude', 'claude']]); m.at += 11 * 60_000; m.setup.needs('claude'); await rest(); assert.equal(m.pop, null);
});
test('stop ends what is under way and tells nobody', async (t) => {
  const m = mac(t, { signedIn: false, gh: false }); await m.looked(); m.pages[`${RELEASES}/latest`] = (signal) => new Promise((_, no) => { signal.addEventListener('abort', () => no(signal.reason)); }); await m.act('claude', 'sign-in'); await m.act('github', 'install'); await wait(() => m.c.state === 'waiting' && m.fetched.length); const told = m.told; const many = m.runs.length;
  m.setup.stop(); await rest(); assert.deepEqual([m.last('claude auth login').signals, m.told, m.runs.length], [['SIGTERM'], told, many]); m.setup.needs('claude'); await m.act('claude', 'sign-in'); await rest(); assert.equal(m.runs.length, many);
  const n = mac(t, { startAfter: 30 }); n.setup.stop(); await rest(60); assert.equal(n.runs.length, 0);
});

/* ---- Sessions in Terminal ---- */
test('a session goes on in Terminal, in its own folder, with nothing to type', async (t) => {
  const m = mac(t); await m.looked(); const cwd = join(m.dir, 'my project'); mkdirSync(cwd); let made; m.on.open = (p, args) => { made = { args, text: readFileSync(args[2], 'utf8'), mode: statSync(args[2]).mode & 0o777, folder: statSync(dirname(args[2])).mode & 0o777 }; p.exit(0); };
  await m.setup.openSession({ id: ID, cwd }); assert.equal(m.last('open').file, '/usr/bin/open'); assert.deepEqual(made.args.slice(0, 2), ['-a', 'Terminal']); assert.match(made.args[2], /\.command$/); assert.equal(made.text, sessionScript({ claude: '/Users/ada/.local/bin/claude', cwd, id: ID })); assert.match(made.text, new RegExp(`exec '/Users/ada/.local/bin/claude' --resume '${ID}'\\n$`)); assert.deepEqual([made.mode, made.folder], [0o700, 0o700]);
  await m.setup.openSession(null); assert.ok(made.text.includes(`cd -- '${m.home}'`)); assert.match(made.text, /exec '\/Users\/ada\/.local\/bin\/claude'\n$/); assert.equal(m.scraps().length, 2, 'they take themselves away when Terminal runs them');
  m.setup.stop(); const again = m.make(); t.after(() => again.stop()); await wait(() => !m.scraps().length, 'clearing what was left');
});
test('what cannot be opened says so, and starts nothing', async (t) => {
  const m = mac(t, { limits: { terminal: 30 } }); await m.looked(); const no = (session, message) => assert.rejects(m.setup.openSession(session), { plain: true, message });
  for (const id of ['', '--help', `${ID}; ls`, `${ID}\n`, '../x', undefined]) await no({ id, cwd: m.home }, /cannot be opened/); writeFileSync(join(m.dir, 'file'), ''); for (const cwd of [null, undefined, '', 'home', '.', join(m.dir, 'gone'), join(m.dir, 'file'), `${m.home}\0`]) await no({ id: ID, cwd }, /folder of that session is no longer/); assert.equal(m.count('open'), 0);
  m.on.open = (p) => p.exit(1); await no({ id: ID, cwd: m.home }, /Terminal could not be opened/); assert.deepEqual(m.scraps(), []); m.on.open = (p) => p.exit(0); await m.setup.openSession(null); await wait(() => !m.scraps().length, 'clearing one that Terminal never ran');
  m.claude = false; await no(null, /Press Install Claude/); assert.equal(m.pop.id, 'claude');
});
test('no folder name can break out of the file for Terminal', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-setup-')); t.after(() => rmSync(dir, { recursive: true, force: true })); const claude = join(dir, "it's claude"); writeFileSync(claude, '#!/bin/sh\npwd > "$OUT"\necho "$@" >> "$OUT"\n'); chmodSync(claude, 0o755);
  for (const [i, name] of ["a'; touch x; '", '$(touch x)', '`touch x`', '-rf', "'''", 'a b & touch x', ...(process.platform === 'win32' ? [] : ["'\\''", 'a"b\n; touch x']), "é ' $HOME"].entries()) {
    const cwd = join(dir, `in ${i}`, name); mkdirSync(cwd, { recursive: true }); const own = join(dir, `open-${i}`); mkdirSync(own); const file = join(own, 'Claude session.command'); const out = join(dir, `out ${i}`); writeFileSync(file, sessionScript({ claude, cwd, id: ID }), { mode: 0o700 });
    execFileSync(file.replaceAll('\\', '/'), [], { env: { ...process.env, OUT: out, TERM: 'dumb' }, stdio: ['ignore', 'ignore', 'pipe'] }); const said = readFileSync(out, 'utf8'); assert.ok(said.endsWith(`/${name}\n--resume ${ID}\n`), said); assert.deepEqual(readdirSync(cwd), []); assert.ok(!existsSync(join(dir, 'x')) && !existsSync('x')); assert.ok(!existsSync(own), 'it took itself away');
  }
});

/* ---- With real programs, small stand-ins that start and wait as the real ones do ---- */
test('a program that really waits gets the code, and is really stopped', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-setup-')); const claude = join(dir, 'claude'); const flag = join(dir, 'in');
  writeFileSync(claude, `#!/bin/sh\nF='${flag.replace(/\\/g, '/')}'\ncase "$2" in\nstatus) if [ -f "$F" ]; then echo '{"loggedIn": true, "subscriptionType": "pro"}'; else echo '{"loggedIn": false}'; exit 1; fi;;\nlogin) echo "visit: ${PAGE} "; read -r line; if [ "$line" = '${CODE}' ]; then : > "$F"; echo 'Login successful.'; else echo 'Login failed: no' >&2; exit 1; fi;;\nesac\n`); chmodSync(claude, 0o755);
  const setup = createSetup({ tools: join(dir, 'tools'), platform: 'darwin', home: dir, find: (name) => (name === 'claude' ? claude : null), startAfter: 0, limits: { end: 200 } }); t.after(() => { setup.stop(); rmSync(dir, { recursive: true, force: true }); }); const c = () => setup.state().list[0];
  await wait(() => c().state === 'signed-out', 'the look', 9000); await setup.act('claude', 'sign-in'); await wait(() => c().actions.length === 3, 'the page', 9000); await setup.act('claude', 'cancel'); await wait(() => c().state === 'signed-out', 'cancelling', 9000);
  await setup.act('claude', 'sign-in'); await wait(() => c().actions.length === 3, 'the page', 9000); await setup.act('claude', 'paste', { text: CODE }); await wait(() => c().state === 'ready', 'signing in', 9000); assert.equal(c().say, 'Signed in, Pro plan');
});
