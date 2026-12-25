// What Manifest needs on this Mac, and getting it with a button: nobody has to type a command for it.
// Every command and address is written here. The page only says which button was pressed.
import { spawn as spawnReal } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, chmodSync, closeSync, constants, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { findClaude } from './ai.mjs';
import { findTool } from './feeds.mjs';

const SECOND = 1000; const MINUTE = 60 * SECOND;
const LIMITS = {
  look: 30 * SECOND,     // how long an answer about a sign-in is waited for
  hang: 3 * MINUTE,      // when such a question counts as stuck
  quiet: 40 * SECOND,    // a download that stands still
  install: 20 * MINUTE,  // Claude is over 200 MB
  signIn: 10 * MINUTE,
  code: 16 * MINUTE,     // GitHub's code itself is good for 15
  signOut: 2 * MINUTE,
  end: 3 * SECOND,       // between asking a program to stop and stopping it
  twice: 3 * SECOND,     // a second press this soon is the same press
  later: 10 * MINUTE,
  hiccup: 5 * SECOND,
  terminal: 2 * MINUTE,
};
const ABOUT = {
  claude: { name: 'Claude', about: 'draws, and reads your apps', needed: true },
  github: { name: 'GitHub', about: 'shows your repositories, pull requests and issues', needed: false },
};
const INSTALLER = 'https://claude.ai/install.sh'; const ANTHROPIC = ['claude.ai', 'claude.com', 'anthropic.com'];
const GH = 'https://github.com/cli/cli/releases'; const GITHUB = ['github.com', 'githubusercontent.com'];
const DEVICE = 'https://github.com/login/device'; const UNREACHED = 'Signed in. GitHub cannot be reached just now';
const SESSION = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const say = (message) => Object.assign(new Error(message), { plain: true });
const STOPPED = Symbol('stopped');
/** Whether an address is one of the maker's own, safely fetched. */
const theirs = (url, hosts) => url.protocol === 'https:' && !url.port && hosts.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
const noColour = (text) => text.replace(/\u001b\[[\d;?]*[A-Za-z]/g, '');
const runnable = (file) => { try { accessSync(file, constants.X_OK); return true; } catch { return false; } };
/** One word for the shell, whatever is in it. */
const quoted = (text) => `'${String(text).replace(/'/g, "'\\''")}'`;

const FULL = /ENOSPC|EDQUOT|no space left|not enough space|disk (?:is )?full|curl: \(23\)/i;
const OFFLINE = /ENOTFOUND|EAI_AGAIN|ECONN\w+|ENETUNREACH|ENETDOWN|ETIMEDOUT|EHOSTUNREACH|UND_ERR|could not resolve|no such host|failed to connect|fetch failed|getaddrinfo|dial tcp|network is|timed? ?out|unable to connect|connection (?:error|refused|reset|closed)|curl: \((?:5|6|7|18|28|35|52|55|56)\)/i;
/** Why something did not work, in words, from what a program or Node said about it. */
function why(text, name, other) {
  if (FULL.test(text)) return 'This Mac has no room left for it. Make some room, then try again';
  if (OFFLINE.test(text)) return `${name} cannot be reached. Check the internet connection, then try again`;
  if (/EACCES|EPERM|EROFS|permission denied|operation not permitted/i.test(text)) return 'This Mac did not let it be written. Restart the Mac, then try again';
  return other;
}
/** What the page after signing in shows, as claude wants it: code#state. Some copy the address of that page instead. Null when a part is missing. */
export function wholeCode(text) {
  const t = String(text || '').replace(/\s+/g, '');
  const at = /^https?:/i.test(t) && URL.canParse(t) ? new URL(t).searchParams : null; const code = at ? `${at.get('code')}#${at.get('state')}` : t;
  return /^[\w.~-]{8,}#[\w.~-]{8,}$/.test(code) ? code : null;
}
/** What Terminal runs: it takes itself away, goes to the folder, and becomes the session. */
export const sessionScript = ({ claude, cwd, id = null }) => `#!/bin/bash
rm -f -- "$0"; rmdir -- "\${0%/*}" 2>/dev/null
cd -- ${quoted(cwd)} || { echo 'That folder is no longer there.'; exit 1; }
clear
exec ${quoted(claude)}${id ? ` --resume ${quoted(id)}` : ''}
`;

export function createSetup({ tools, cleanEnv = () => ({ ...process.env }), onChange = () => {}, onReady = () => {}, spawn = spawnReal, fetch = globalThis.fetch, home = homedir(), platform = process.platform, arch = process.arch, clock = Date.now, find = (name) => (name === 'claude' ? findClaude() : findTool(name)), startAfter = SECOND, limits: some = {} }) {
  const limits = { ...LIMITS, ...some }; const mac = platform === 'darwin';
  const things = Object.fromEntries(Object.keys(ABOUT).map((id) => [id, { found: null, looking: null, asked: false, job: null, note: null, doubt: false, refusedAt: null, laterAt: null }]));
  let pop = null; let stopped = false; let told = ''; const timers = new Set();

  const fileOf = (id) => { if (id === 'claude') return find('claude'); const own = join(tools, 'bin', 'gh'); return find('gh') || (runnable(own) ? own : null); };
  const envOf = (id, { signing = false } = {}) => {
    const env = { ...cleanEnv(), HOME: home, NO_COLOR: '1' }; delete env.FORCE_COLOR; delete env.CLICOLOR_FORCE; if (id === 'claude') return env;
    // GitHub's tool may ask nothing here, and a key somebody set for the Mac stops it from signing in at all.
    for (const key of ['GH_FORCE_TTY', 'GH_DEBUG', 'DEBUG', 'GH_HOST', ...(signing ? ['GH_TOKEN', 'GITHUB_TOKEN'] : [])]) delete env[key];
    return { ...env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' };
  };

  /* ---- Starting programs ---- */
  /** Runs something to its end: { code, out, err, late }. With a job it stops when the job does. `group` also stops what it started itself. */
  function run(file, args, { env, cwd, job = null, typed = false, group = false, limit = limits.hang, onText = null } = {}) {
    if (job?.stop.signal.aborted) return Promise.reject(STOPPED);
    return new Promise((ok, no) => {
      let child; let out = ''; let err = ''; let late = false; let over = false; const waits = [];
      const wait = (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); waits.push(timer); };
      const end = (code, error = null) => {
        if (over) return; over = true; waits.forEach(clearTimeout); job?.runs.delete(halt); if (job?.type) job.type = null;
        if (job?.stop.signal.aborted) no(STOPPED); else ok({ code, out, err: error ? `${err}\n${error.code || ''} ${error.message}` : err, late });
      };
      const kill = (signal) => { try { if (!group || !(child.pid > 1)) throw 0; process.kill(-child.pid, signal); } catch { try { child.kill(signal); } catch { /* it is gone */ } } };
      const halt = () => { if (over) return; kill('SIGTERM'); wait(() => kill('SIGKILL'), limits.end); wait(() => end(null), limits.end * 2); };
      try { child = spawn(file, args, { env, cwd, stdio: [typed ? 'pipe' : 'ignore', 'pipe', 'pipe'], detached: group }); } catch (error) { end(null, error); return; }
      job?.runs.add(halt); wait(() => { late = true; halt(); }, limit);
      child.on('error', (error) => end(null, error)); child.on('close', (code) => end(code));
      child.on('exit', (code) => wait(() => end(code), 500)); // something it started may hold the line open
      const hear = (which) => (chunk) => { if (which === 'out') out = (out + noColour(String(chunk))).slice(-65536); else err = (err + noColour(String(chunk))).slice(-65536); if (!over) onText?.(`${out}\n${err}`); };
      child.stdout?.on('data', hear('out')); child.stderr?.on('data', hear('err'));
      if (typed) { child.stdin.on('error', () => {}); job.type = (text) => child.stdin.write(`${text}\n`); }
    });
  }
  /** Asks a tool about its sign-in. It is never stopped halfway, not even when the board closes: both tools may be renewing the sign-in just then, and stopping that can sign the person out. */
  function ask(id, args) {
    let timer; const slow = new Promise((ok) => { timer = setTimeout(() => ok({ code: null, out: '', err: '', late: true }), limits.look); timer.unref?.(); });
    return Promise.race([run(fileOf(id), args, { env: envOf(id), cwd: home }), slow]).finally(() => clearTimeout(timer));
  }

  /* ---- Looking ---- */
  // Of what comes back only this is kept: signed in or not, and the plan. It also holds an address and names, which go no further than here.
  const LOOKS = {
    async claude() {
      if (!fileOf('claude')) return { state: 'missing' };
      const { out } = await ask('claude', ['auth', 'status', '--json']); const value = (key) => out.match(new RegExp(`(?<!\\\\)"${key}"\\s*:\\s*(?:"([^"\\\\]*)"|(\\w+))`))?.slice(1).find(Boolean);
      const signed = value('loggedIn'); if (signed !== 'true') return { state: signed === 'false' ? 'signed-out' : 'unsure' };
      if (Date.parse(value('loginExpiresAt')) < clock()) return { state: 'signed-out', say: 'Your sign-in has run out. Sign in again' };
      const plan = /^[a-z]{2,20}$/.test(value('subscriptionType') || '') ? value('subscriptionType') : null; const how = value('authMethod');
      // A key or a company's own setup is not something these buttons change.
      return { state: 'ready', fixed: ['api_key', 'api_key_helper', 'oauth_token', 'third_party'].includes(how), say: plan && plan !== 'null' ? `Signed in, ${plan[0].toUpperCase()}${plan.slice(1)} plan` : how?.startsWith('api_key') ? 'Signed in with an API key' : 'Signed in' };
    },
    async github() { return fileOf('github') ? (await account()).found : { state: 'missing' }; },
  };
  /** The GitHub account in use. Its name is only for signing it out. */
  async function account() {
    const args = ['auth', 'status', '--hostname', 'github.com']; const { out, err } = await ask('github', [...args, '--active', '--json', 'hosts']);
    if (/unknown (?:flag|shorthand)/.test(err)) { // a tool from before 2025
      const old = await ask('github', args); if (old.late) return { found: { state: 'unsure' } };
      return { found: old.code === 0 ? { state: 'ready', say: 'Signed in' } : OFFLINE.test(`${old.out}\n${old.err}`) ? { state: 'ready', say: UNREACHED } : { state: 'signed-out' } };
    }
    let one; try { const list = JSON.parse(out).hosts['github.com'] || []; one = list.find((a) => a.active) || list[0]; } catch { return { found: { state: 'unsure' } }; } if (!one) return { found: { state: 'signed-out' } };
    const user = /^[\w-]{1,100}$/.test(one.login) ? one.login : null; const fixed = /_TOKEN$/.test(one.tokenSource || '');
    if (one.state === 'success') return { user, found: { state: 'ready', fixed, say: 'Signed in' } };
    if (one.state === 'refresh_expired' || /\b401\b|bad credentials/i.test(one.error || '')) return { user, found: { state: 'signed-out', say: 'Your sign-in no longer works. Connect GitHub again' } };
    return { user, found: { state: 'ready', fixed, say: UNREACHED } };
  }
  /** Looks at one thing. Who asks meanwhile gets the same answer, unless something changed since that look began. */
  function look(id, { again = false } = {}) {
    const thing = things[id]; if (thing.looking && !again) return thing.looking;
    const mine = (thing.looking || Promise.resolve()).then(() => LOOKS[id]()).catch(() => ({ state: 'unsure' })).then((found) => {
      if (thing.looking === mine) thing.looking = null; if (stopped) return;
      const was = thing.found; thing.found = found; if (was && was.state !== 'ready' && found.state === 'ready') ready(id); changed();
    });
    thing.looking = mine; return mine;
  }
  const isReady = (thing) => thing.found?.state === 'ready' && !thing.doubt && !thing.job;
  const ready = (id) => { try { onReady(id); } catch (error) { console.error(error); } };
  function changed() {
    if (stopped) return; if (pop && isReady(things[pop.id])) pop = null;
    const now = JSON.stringify(state()); if (now !== told) { told = now; onChange(); }
  }

  /* ---- What the page shows ---- */
  const WORDS = {
    claude: {
      missing: mac ? 'Not on this Mac yet. Installing it takes a minute or so and asks for no password' : 'Not on this computer yet. Installing it works in the Mac app',
      'signed-out': 'Not signed in yet', refused: 'Claude no longer accepts this sign-in. Sign in again', unsure: 'Claude is installed, but it did not answer',
      get: 'Install Claude', in: 'Sign in to Claude',
      switch: 'Every app on this Mac that uses Claude Code changes to the other account too, such as Terminal and T3 Code. The account you have now stays until you have signed in with the other one.',
      out: 'This also signs out every other app on this Mac that uses Claude Code, such as Terminal and T3 Code, and Claude Code forgets its sign-ins to other services. The board cannot draw until you sign in again.',
    },
    github: {
      missing: mac ? 'Not connected yet. The board gets a small tool from GitHub, then you sign in' : 'Not connected yet. Connecting works in the Mac app',
      'signed-out': 'Not connected yet', refused: 'GitHub no longer accepts this sign-in. Connect GitHub again', unsure: 'The tool for GitHub is installed, but it did not answer',
      get: 'Connect GitHub', in: 'Connect GitHub',
      switch: 'Every app on this Mac that uses GitHub\'s own tool changes to the other account too, such as Terminal and T3 Code. The account you have now stays until you have signed in with the other one.',
      out: 'This also signs out every other app on this Mac that uses GitHub\'s own tool, such as Terminal and T3 Code, and sending code to GitHub from this Mac may ask you to sign in again.',
    },
  };
  function buttons(id, { found, doubt, job }) {
    const words = WORDS[id]; const cancel = { do: 'cancel', name: 'Cancel' };
    if (job) return job.waiting ? [{ do: 'sign-in', name: id === 'claude' ? 'Open the page again' : 'Get a new code' }, ...(job.url && mac ? [{ do: 'page', name: 'Use a code instead' }] : []), cancel] : job.fixed ? [] : [cancel];
    const get = { do: 'install', name: words.get, main: true }; const signIn = { do: 'sign-in', name: words.in, main: true }; const check = { do: 'check', name: 'Look again' };
    if (!found) return [];
    if (found.state === 'missing') return mac ? [get] : [check];
    if (found.state === 'signed-out' || doubt) return [signIn];
    if (found.state === 'unsure') return [{ ...check, main: true }, ...(mac ? [{ ...get, name: id === 'claude' ? 'Install Claude again' : 'Get it again', main: undefined }] : [])];
    return found.fixed ? [check] : [{ do: 'switch', name: 'Use another account', ask: words.switch }, { do: 'sign-out', name: 'Sign out', ask: words.out }];
  }
  function view(id) {
    const thing = things[id]; const { found, job, note, doubt } = thing; const words = WORDS[id]; const actions = buttons(id, thing).map(({ main, ...a }) => ({ ...a, ...(main && { main }) }));
    const show = (now, line, more = {}) => ({ id, ...ABOUT[id], state: now, say: line, actions, code: null, paste: null, ...more });
    if (job) return show(job.waiting ? 'waiting' : 'working', job.say, job.waiting && { code: job.code, paste: job.type ? 'If the page shows a code, paste it here' : null });
    if (!found || thing.asked) return show('checking', `Looking at ${ABOUT[id].name}`, { actions: [] });
    const line = doubt ? words.refused : found.say || words[found.state];
    if (isReady(thing)) return show('ready', note ? `${line}. ${note.say}` : line);
    if (note) return show('failed', note.say, { actions: actions.map((a) => (a.main && a.do === note.what ? { ...a, name: 'Try again' } : a)) });
    return show(found.state === 'unsure' ? 'failed' : doubt ? 'signed-out' : found.state, line);
  }
  const state = () => ({ list: Object.keys(things).map(view), pop: pop && { ...pop } });

  /* ---- Doing one thing at a time ---- */
  function begin(id, what, work, { fixed = false } = {}) {
    const thing = things[id]; const job = { id, what, fixed, say: '', since: clock(), stop: new AbortController(), runs: new Set(), folder: null, waiting: false, code: null, url: null, type: null, again: false };
    job.tell = (line, more = {}) => { Object.assign(job, { say: line, waiting: false, code: null, url: null }, more); changed(); };
    Object.assign(thing, { job, note: null, laterAt: null });
    (async () => {
      let bad = null; let done = false;
      try { await work(job); done = true; } catch (error) { if (error !== STOPPED && !job.stop.signal.aborted) { if (!error?.plain) console.error(`Setup, ${id} ${what}:`, error?.code || error?.name || 'failed'); bad = error?.plain ? error.message : why(`${error?.code} ${error?.cause?.code} ${error?.message}`, ABOUT[id].name, 'That did not work. Try again'); } }
      if (job.folder) { try { rmSync(job.folder, { recursive: true, force: true }); } catch { /* the next start clears it */ } }
      if (stopped) return;
      job.fixed = true; job.tell(`Looking at ${ABOUT[id].name}`); await look(id, { again: true }); if (stopped) return;
      const now = thing.found.state; const renewed = done && now === 'ready' && (what === 'switch' || thing.doubt);
      if (done && what === 'sign-out') bad = now === 'ready' ? 'Another account is still signed in' : null;
      else if (done && id === 'claude' && what === 'install') bad = now === 'missing' ? 'The installer finished, but Claude is not there. Try again' : null;
      else if (done && ['missing', 'signed-out'].includes(now)) bad = 'It finished, but you are still not signed in. Try again';
      thing.job = null; thing.note = bad && { what, say: bad };
      if (done && !bad) Object.assign(thing, { doubt: false, refusedAt: null });
      if (renewed) ready(id); changed();
    })();
    changed();
  }
  const folderFor = (job) => { mkdirSync(tools, { recursive: true }); job.folder = mkdtempSync(join(tools, 'getting-')); return job.folder; };
  const failed = ({ out, err, late }, name, other) => say(late ? 'That took too long, so it was stopped. Check the internet connection, then try again' : why(`${err}\n${out}`, name, other));

  /** Fetches from the maker's own addresses, and looks at every redirect on the way. Gives back the bytes, or with `file` the checksum of what was written there, or with `until` what that found in an address it was sent to. */
  async function get(job, url, { hosts, most, file = null, until = null }) {
    const still = new AbortController(); let timer; const beat = () => { clearTimeout(timer); timer = setTimeout(() => still.abort(), limits.quiet); timer.unref?.(); };
    const signal = AbortSignal.any([job.stop.signal, still.signal, AbortSignal.timeout(limits.install)]); let to = null;
    try {
      for (let at = new URL(url), hops = 0; ; hops += 1) {
        if (hops > 5 || !theirs(at, hosts)) throw say('The download led to an address that is not the maker\'s, so it was stopped');
        beat(); const res = await fetch(at.href, { redirect: 'manual', signal });
        if (res.status >= 300 && res.status < 400) { at = new URL(res.headers.get('location'), at); res.body?.cancel().catch(() => {}); const m = until && at.href.match(until); if (m) return m[1]; continue; }
        if (!res.ok || until || !res.body) { res.body?.cancel().catch(() => {}); throw say(`${ABOUT[job.id].name} did not hand over the download. Try again later`); }
        const hash = createHash('sha256'); const parts = []; let size = 0; if (file) to = openSync(file, 'wx', 0o600);
        for await (const part of res.body) { beat(); size += part.length; if (size > most) throw say('The download was far larger than it should be, so it was stopped'); if (file) { hash.update(part); writeFileSync(to, part); } else parts.push(part); }
        return file ? hash.digest('hex') : Buffer.concat(parts);
      }
    } catch (error) {
      if (job.stop.signal.aborted) throw STOPPED; if (signal.aborted) throw say(`${ABOUT[job.id].name} cannot be reached. Check the internet connection, then try again`); throw error;
    } finally { clearTimeout(timer); if (to !== null) closeSync(to); }
  }

  /** Claude's own installer, as code.claude.com/docs/en/setup has it: it fetches Claude, checks it, and puts it in ~/.local/bin. */
  async function installClaude(job) {
    job.tell('Installing Claude. This takes a minute or so');
    const text = await get(job, INSTALLER, { hosts: ANTHROPIC, most: 1 << 20 });
    if (!/^#![^\n]*\bbash\b/.test(text.toString('latin1', 0, 80))) throw say('Claude\'s installer did not come. Claude may not be offered where you are, or something on this network is in the way'); // a page instead of the installer
    const file = join(folderFor(job), 'install.sh'); writeFileSync(file, text, { mode: 0o600 });
    const env = envOf('claude'); env.PATH = [env.PATH, '/usr/bin:/bin:/usr/sbin:/sbin'].filter(Boolean).join(':'); // it needs curl and shasum, which the app may not have been given
    const done = await run('/bin/bash', [file], { env, cwd: home, job, group: true, limit: limits.install, onText: (all) => { if (/setting up claude/i.test(all) && !/Almost/.test(job.say)) job.tell('Almost there. Claude is being set up'); } });
    if (done.code !== 0) throw failed(done, 'Claude', /checksum/i.test(done.err) ? 'The download arrived damaged, so it was thrown away. Try again' : /valid version|supported-countries/i.test(done.err) ? 'Claude could not be fetched. It may not be offered where you are' : 'Claude could not be installed. Try again');
  }
  /** Without a terminal `claude auth login` opens the browser, prints a second address and waits, for ever: for the browser to come back, or for a line with the code which the page of that second address shows. */
  async function signInClaude(job) {
    let done;
    do {
      job.again = false; let heard = 0; job.pasted = false; job.tell('Your browser opens. Sign in there', { waiting: true });
      done = await run(fileOf('claude'), ['auth', 'login'], { env: envOf('claude'), cwd: home, job, typed: true, limit: limits.signIn, onText: (all) => {
        if (!job.url) { job.url = (all.match(/https:\/\/\S+(?=\s)/g) || []).find((page) => URL.canParse(page) && theirs(new URL(page), ANTHROPIC)) || null; changed(); }
        const wrong = (all.match(/invalid code|full code|try (?:pasting|copying)/gi) || []).length; if (wrong > heard) { heard = wrong; job.pasted = false; job.tell('That was not the whole code. Copy all of it, then paste it again', { waiting: true, url: job.url }); }
      } });
    } while (job.again);
    if (done.late) throw say('Nobody finished signing in, so it stopped waiting. Try again when you are ready');
    if (done.code !== 0) throw failed(done, 'Claude', /could not be saved|not saved|lock file/i.test(done.err) ? 'The sign-in could not be saved on this Mac. Restart the Mac, then try again' : job.pasted ? 'Claude did not accept that code. Try again, and copy the whole code' : 'Signing in did not work. Try again');
  }
  async function signOutClaude(job) {
    job.tell('Signing out of Claude'); const done = await run(fileOf('claude'), ['auth', 'logout'], { env: envOf('claude'), cwd: home, job, limit: limits.signOut });
    if (done.code !== 0) throw failed(done, 'Claude', 'Signing out did not work. Try again');
  }

  /** GitHub's own tool from its own releases: checked against the published list, tried, and only then put in place. */
  async function getGh(job) {
    job.tell('Getting the tool for GitHub'); const cpu = { arm64: 'arm64', x64: 'amd64' }[arch]; if (!cpu) throw say('There is no tool for GitHub for this Mac');
    const version = await get(job, `${GH}/latest`, { hosts: GITHUB, until: /^https:\/\/github\.com\/cli\/cli\/releases\/tag\/v(\d+\.\d+\.\d+)$/ });
    const name = `gh_${version}_macOS_${cpu}`; const from = `${GH}/download/v${version}/`;
    const sums = (await get(job, `${from}gh_${version}_checksums.txt`, { hosts: GITHUB, most: 1 << 20 })).toString('utf8');
    const sum = sums.split('\n').map((line) => line.trim().split(/\s+\*?/)).find(([hash, file]) => file === `${name}.zip` && /^[0-9a-f]{64}$/.test(hash))?.[0]; if (!sum) throw say('GitHub does not say how to check that download, so it was not used. Try again later');
    const folder = folderFor(job); const zip = join(folder, 'gh.zip'); const out = join(folder, 'out');
    if (await get(job, `${from}${name}.zip`, { hosts: GITHUB, most: 200 << 20, file: zip }) !== sum) throw say('The download is not what GitHub published, so it was thrown away. Try again');
    const open = await run('/usr/bin/ditto', ['-x', '-k', zip, out], { job }); if (open.code !== 0) throw failed(open, 'GitHub', 'The download could not be opened. Try again');
    const fresh = join(out, name, 'bin', 'gh'); let file = false; try { file = lstatSync(fresh).isFile(); } catch { /* not in there */ } if (!file) throw say('The download did not hold the tool. Try again later');
    chmodSync(fresh, 0o755); const tried = await run(fresh, ['--version'], { env: envOf('github'), job }); if (tried.code !== 0 || !tried.out.includes(`gh version ${version}`)) throw say('The tool for GitHub does not start on this Mac, so it was not kept');
    mkdirSync(join(tools, 'bin'), { recursive: true }); renameSync(fresh, join(tools, 'bin', 'gh'));
  }
  /** Without a terminal it asks nothing: it prints a code, and waits until somebody typed that on GitHub's page. */
  async function signInGithub(job) {
    let done;
    do {
      job.again = false; job.tell('Asking GitHub for a code');
      done = await run(fileOf('github'), ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web'], { env: envOf('github', { signing: true }), cwd: home, job, limit: limits.code, onText: (all) => {
        const code = all.match(/one-time code:?\s*\(?([A-Z0-9]{4}-[A-Z0-9]{4})(?![\w-])/)?.[1]; if (code && !job.code) job.tell('Copy this code, open the page and enter it there', { waiting: true, code: { text: code, url: DEVICE } });
      } });
    } while (job.again);
    if (done.late || (done.code !== 0 && /expired/i.test(done.err))) throw say('The code ran out before it was used. Try again for a new one');
    if (done.code !== 0) throw failed(done, 'GitHub', /denied|cancel/i.test(done.err) ? 'It was not allowed on GitHub\'s page. Try again to allow it' : 'Connecting GitHub did not work. Try again');
  }
  async function signOutGithub(job) {
    job.tell('Signing out of GitHub'); const { user } = await account();
    const done = await run(fileOf('github'), ['auth', 'logout', '--hostname', 'github.com', ...(user ? ['--user', user] : [])], { env: envOf('github', { signing: true }), cwd: home, job, limit: limits.signOut });
    if (done.code !== 0) throw failed(done, 'GitHub', 'Signing out did not work. Try again');
  }
  const WORK = {
    claude: { install: installClaude, 'sign-in': signInClaude, switch: signInClaude, 'sign-out': signOutClaude },
    github: { install: async (job) => { await getGh(job); await signInGithub(job); }, 'sign-in': signInGithub, switch: signInGithub, 'sign-out': signOutGithub },
  };
  const halt = (job) => { job.stop.abort(); for (const end of [...job.runs]) end(); };

  /* ---- Buttons ---- */
  async function act(id, what, { text = '' } = {}) {
    if (stopped) return state(); const known = Object.hasOwn(things, id); const thing = known ? things[id] : null;
    if (what === 'check' && (known || !id)) {
      const all = (known ? [id] : Object.keys(things)).filter((one) => !things[one].job); for (const one of all) Object.assign(things[one], { asked: true, note: null, doubt: false }); changed();
      await Promise.all(all.map((one) => look(one))); for (const one of all) things[one].asked = false; changed(); return state();
    }
    if (what === 'later') { const one = thing || (pop && things[pop.id]); if (one) one.laterAt = clock(); if (!known || pop?.id === id) pop = null; changed(); return state(); }
    if (!known) throw say('There is nothing like that to set up'); const { name } = ABOUT[id];
    if (what === 'offer') { if (!thing.job) await look(id); if (!stopped && !isReady(thing)) { thing.laterAt = null; pop = { id, at: clock() }; changed(); } return state(); }
    if (what === 'cancel') { if (thing.job && !thing.job.fixed) { halt(thing.job); thing.job.fixed = true; thing.job.tell('Stopping'); } return state(); }
    if (what === 'paste') {
      const { job } = thing; if (!job?.type) throw say(`Nothing waits for a code now. Press ${WORDS[id].in} first`);
      const code = wholeCode(text); if (!code) throw say('That is not the whole code. Copy all of it from the page, then paste it again');
      job.pasted = true; job.tell('Checking the code', { waiting: true, url: job.url }); job.type(code); return state();
    }
    if (what === 'page') { const { job } = thing; if (job?.url && mac) { const { url } = job; job.tell('Sign in on the page that opens, then paste the code it shows here', { waiting: true, url }); await run('/usr/bin/open', [url], { limit: limits.look }); } return state(); }
    if (!Object.hasOwn(WORK[id], what)) throw say('That cannot be done here');
    if (!thing.found && !thing.job) await look(id); if (stopped) return state();
    if (thing.job) {
      const { job } = thing; if (what !== 'sign-in' || !job.waiting || clock() - job.since < limits.twice) return state();
      job.again = true; job.since = clock(); for (const end of [...job.runs]) end(); return state();
    }
    // A page that was open for long may show a button for something that is so by now.
    if (!buttons(id, thing).some((a) => a.do === what)) {
      if (what === 'install' && !mac) throw say('Installing it works in the Mac app'); if (isReady(thing)) throw say(what === 'install' ? `${name} is on this Mac already` : `${name} is signed in already`);
      if (what === 'sign-out') throw say(`${name} is signed out already`); return act(id, 'offer');
    }
    begin(id, what, WORK[id][what], { fixed: what === 'sign-out' }); return state();
  }

  /** Something the person asked for failed for want of this. Looks first: a passing hiccup opens nothing, a second refusal does. */
  async function missed(id) {
    const thing = Object.hasOwn(things, id) ? things[id] : null; if (!thing || stopped) return; if (!thing.job) await look(id); if (stopped) return; const now = clock();
    if (!thing.job && (isReady(thing) || thing.found.state === 'unsure')) {
      const since = thing.refusedAt === null ? Infinity : now - thing.refusedAt; if (since > limits.later) { thing.refusedAt = now; return; } if (since < limits.hiccup) return;
      thing.doubt = thing.found.state === 'ready';
    }
    if (thing.laterAt === null || now - thing.laterAt >= limits.later) pop = { id, at: now }; changed();
  }

  /** A Terminal window in which that session goes on, or a new one begins. */
  async function openSession(session = null) {
    if (!mac) throw say('Opening a session in Terminal works in the Mac app');
    const id = session ? String(session.id || '') : null; const cwd = session ? session.cwd : home;
    if (session && !SESSION.test(id)) throw say('That session cannot be opened');
    let there = false; try { there = typeof cwd === 'string' && isAbsolute(cwd) && !cwd.includes('\0') && statSync(cwd).isDirectory(); } catch { /* it is gone */ } if (!there) throw say('The folder of that session is no longer on this Mac');
    const claude = fileOf('claude'); if (!claude) { await missed('claude'); throw say('Claude is not on this Mac yet. Press Install Claude, then try again'); }
    let folder = null; const clear = () => { try { if (folder) rmSync(folder, { recursive: true, force: true }); } catch { /* the next start clears it */ } }; let done;
    try {
      mkdirSync(tools, { recursive: true }); folder = mkdtempSync(join(tools, 'open-')); chmodSync(folder, 0o700); const file = join(folder, 'Claude session.command');
      writeFileSync(file, sessionScript({ claude, cwd, id }), { mode: 0o700, flag: 'wx' }); done = await run('/usr/bin/open', ['-a', 'Terminal', file], { limit: limits.look });
    } catch (error) { clear(); throw say(why(`${error.code} ${error.message}`, 'Terminal', 'Terminal could not be opened')); }
    if (done.code !== 0) { clear(); throw say('Terminal could not be opened'); }
    const timer = setTimeout(() => { timers.delete(timer); clear(); }, limits.terminal); timer.unref?.(); timers.add(timer); // it removes itself, unless Terminal never ran it
  }

  // What a start that was cut off left behind. Then a first look, once the board itself is up.
  const first = setTimeout(() => {
    timers.delete(first); try { for (const name of readdirSync(tools)) if (/^(?:getting|open)-\w{6}$/.test(name)) rmSync(join(tools, name), { recursive: true, force: true }); } catch { /* there are no tools yet */ }
    for (const id of Object.keys(things)) if (!things[id].found) look(id);
  }, startAfter); first.unref?.(); timers.add(first);

  return {
    state, act, openSession, needs: (id) => { missed(id).catch((error) => console.error(error)); },
    stop() { stopped = true; for (const timer of timers) clearTimeout(timer); timers.clear(); for (const { job } of Object.values(things)) if (job) halt(job); },
  };
}
