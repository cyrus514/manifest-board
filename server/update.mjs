// A newer version of Manifest: noticing it, and putting it in place with one button.
//
// scripts/make-app.sh writes board/made.json into the app: which commit it is, from which branch and address. This looks there in a clone
// of its own, <tools>/source, never in a folder of the person's. scripts/install.sh of the new version does the work. It closes the app and
// this server with it, so it runs on its own and says how far it is in <tools>/update.json. <tools>/update-for.json holds what is new.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { homedir, uptime } from 'node:os';

const FIRST_MS = 60_000; // after the start, when the board has settled
const EVERY_MS = 6 * 3_600_000;
const AGAIN_MS = 3_600_000; // when there was no internet
const GIT_MS = 30_000; const FETCH_MS = 180_000;
const TOOLS_MS = 30 * 60_000; // for the person to press Install, and for Apple's tools to arrive
const SILENT_MS = 20 * 60_000; // no single step of the installer takes that long
const NEWS = 8;
const NEW = 'refs/manifest/new';
const APPLE_TOOLS = '/Library/Developer/CommandLineTools';
const PRESS_INSTALL = 'Press Install in Apple\'s window. Manifest goes on by itself';
const STILL = 'Your Manifest is still the one you had.';

const plain = (message) => Object.assign(new Error(message), { plain: true });
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms).unref());
const readJson = (file) => { try { const value = JSON.parse(readFileSync(file, 'utf8')); return value && typeof value === 'object' ? value : null; } catch { return null; } };
const writeJson = (file, value) => { writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 }); renameSync(`${file}.tmp`, file); };
const line = (text) => String(text ?? '').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim().slice(0, 200);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dated = (at) => { const d = new Date(at); return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const isThere = (pid) => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

/** What only this server was told is no business of git, of the installer or of the app it opens. */
const NOT_THEIRS = /^(?:PORT|DATA_DIR|HAVE|MANIFEST_\w+|CLAUDE\w*|ANTHROPIC_\w+|AI_AGENT|NODE_\w+|GIT_\w+|SSH_ASKPASS\w*|DEVELOPER_DIR)$/;
const outside = (env) => Object.fromEntries(Object.entries(env).filter(([key]) => !NOT_THEIRS.test(key)));
/** Nothing here may stop to ask for a name or a password, in a terminal or in a window. */
const GIT_ENV = { LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', GCM_INTERACTIVE: 'never', GIT_SSH_COMMAND: 'ssh -oBatchMode=yes' };

/** Why git could not get something. What it says is English, because of LC_ALL. */
function reason({ err, late }) {
  if (/terminal prompts disabled|could not read (?:username|password)|authentication failed|invalid credentials|permission denied \(|repository (?:'[^']*' )?not found|returned error: 40[13]/i.test(err)) return 'signed-out';
  if (/couldn't find remote ref/i.test(err)) return 'gone';
  if (late || /resolve host|failed to connect|could ?n[o']t connect|timed out|unreachable|too slow|connection|could not read from remote|early eof|hung up|ssl|tls/i.test(err)) return 'offline';
  return 'broken';
}

/** What made.json says, when it is whole and this board runs inside an app that can be replaced. */
function madeIn(root) {
  const app = resolve(root, '..', '..', '..'); const made = readJson(join(root, 'made.json'));
  if (!made || !/\.app$/.test(app) || !/^[0-9a-f]{40,64}$/.test(made.commit) || typeof made.from !== 'string' || !made.from || made.from.startsWith('-')) return null;
  const branch = /^(?!-)[^\s~^:?*[\\\p{Cc}]+$/u.test(made.branch) ? made.branch : ''; const time = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  return { app, commit: made.commit, branch, from: made.from, of: time(made.of), at: time(made.at), changed: made.changed === true };
}

/** `needs(id)` opens the pop-up for something the person has to do first. The rest of the options are for the tests. */
export function createUpdate({ root, tools, onChange = () => {}, needs = () => {}, platform = process.platform, first = FIRST_MS, beat = 1000, pause = 5000, silent = SILENT_MS, appleTools = APPLE_TOOLS, alive = isThere, launch = spawn, env: own = process.env }) {
  const made = madeIn(root);
  const source = join(tools, 'source'); const said = join(tools, 'update.json'); const wanted = join(tools, 'update-for.json');
  let found = { state: 'current', say: 'Manifest looks for a newer version by itself' };
  let target = null; // the version that is offered: { from, to, on, news }
  let looking = null; // what to say while the person waits for an answer
  let job = null; // the last word of the installer, or of this server about it
  let checkedAt = null; let child = null; let watch = null; let stopped = false; let shown = ''; let developer = null;
  const running = new Set();

  function state() {
    if (!made) return { state: 'off', say: '', version: null, news: [], step: null, steps: null, details: null, checkedAt: null };
    const now = { ...found, version: dated(made.of || made.at), news: found.state === 'ready' ? target?.news || [] : [], step: null, steps: null, details: null, checkedAt };
    if (job) return { ...now, state: job.state, say: line(job.say), news: job.state === 'done' ? job.news || [] : [], ...(job.state === 'working' && { step: job.step, steps: job.steps }), details: job.state === 'failed' ? String(job.details || '').slice(0, 20_000) || null : null };
    return looking ? { ...now, state: 'checking', say: looking, news: [] } : now;
  }
  /** What the person waits for, whichever button it was. */
  function waiting(say) { if (job) job = { ...job, say }; else looking = say; changed(); }
  function changed() { if (stopped) return; const text = JSON.stringify(state()); if (text === shown) return; shown = text; onChange(); }

  /* ---- Programs ---- */
  /** Without a terminal and in a group of its own, so that what it started ends with it. */
  function run(file, args, { ms = GIT_MS, env = {} } = {}) {
    return new Promise((ok) => {
      const group = process.platform !== 'win32'; let out = ''; let err = ''; let late = false; let one;
      try { one = launch(file, args, { env: { ...outside(own), ...(developer && { DEVELOPER_DIR: developer }), ...env }, detached: group, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (error) { ok({ ok: false, out, err: error.message, late }); return; }
      const end = (signal) => { try { if (group) process.kill(-one.pid, signal); else one.kill(signal); } catch { /* it has just ended */ } };
      const timer = setTimeout(() => { late = true; end('SIGTERM'); setTimeout(() => end('SIGKILL'), 2000).unref(); }, ms);
      const over = (done, more = '') => { clearTimeout(timer); running.delete(end); ok({ ok: done && !late, out, err: err + more, late }); };
      running.add(end); one.stdout.setEncoding('utf8'); one.stderr.setEncoding('utf8'); one.stdout.on('data', (part) => { out += part; }); one.stderr.on('data', (part) => { err = (err + part).slice(-8000); });
      one.on('error', (error) => over(false, error.message)).on('close', (code) => over(code === 0));
    });
  }
  // The folder is always named. Git would otherwise look for a clone in the folders above, and the next one up could be the person's own.
  const inside = (args, options) => run('git', [`--git-dir=${join(source, '.git')}`, `--work-tree=${source}`, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'core.autocrlf=false', ...args], { ...options, env: GIT_ENV });
  /** Whoever signed in to GitHub with its own program needs nothing more for git. */
  const online = (args) => inside(['-c', 'credential.https://github.com.helper=!gh auth git-credential', '-c', 'http.lowSpeedLimit=500', '-c', 'http.lowSpeedTime=30', ...args], { ms: FETCH_MS });

  /** Without Apple's tools the git of a Mac only opens a window that offers them. By itself this never does that. */
  async function hasGit(asked) {
    if (platform !== 'darwin') return true;
    const at = async () => { const told = (await run('xcode-select', ['-p'])).out.trim(); const dir = [told, appleTools].find((d) => d && existsSync(join(d, 'usr', 'bin', 'git'))); developer = dir && dir !== told ? dir : null; return Boolean(dir); };
    if (await at()) return true;
    if (asked) {
      await run('xcode-select', ['--install']); const before = job?.say || looking; waiting(PRESS_INSTALL);
      for (let left = TOOLS_MS; left > 0 && !stopped; left -= pause) { await wait(pause); if (await at()) { waiting(before); return true; } }
    }
    if (found.state !== 'ready') found = { state: 'current', say: asked ? 'Apple\'s developer tools did not arrive, and Manifest needs them to look for a newer version' : 'To look for a newer version, Manifest needs Apple\'s developer tools. Press Check for updates to get them' };
    return false;
  }

  /* ---- Looking ---- */
  async function ready() {
    if (!existsSync(join(source, '.git', 'HEAD'))) {
      rmSync(source, { recursive: true, force: true }); mkdirSync(tools, { recursive: true });
      return run('git', ['init', '--quiet', '--template=', source], { env: GIT_ENV });
    }
    return { ok: true };
  }
  /** The newest on a branch: { is: 'same' | 'newer' | 'other' | 'unknown', to, on }, or { why } when it could not be fetched. */
  async function newest(on) {
    const got = await online(['fetch', '--quiet', '--no-tags', '--force', made.from, `refs/heads/${on}:${NEW}`]); if (!got.ok) return { why: reason(got) };
    const to = (await inside(['rev-parse', '--verify', '--quiet', `${NEW}^{commit}`])).out.trim(); if (to === made.commit) return { is: 'same' };
    if (!to || !(await inside(['cat-file', '-e', `${made.commit}^{commit}`])).ok) return { is: 'unknown' };
    return (await inside(['merge-base', '--is-ancestor', made.commit, to])).ok ? { is: 'newer', to, on } : { is: 'other' };
  }
  /** On the branch this one was built from. When there is nothing newer on it, or it is gone, the work may have gone on in the main one. */
  async function find() {
    const begun = await ready(); if (!begun.ok) return { why: reason(begun) };
    const own = made.branch ? await newest(made.branch) : { why: 'gone' }; if (own.is === 'newer' || (own.why && own.why !== 'gone')) return own;
    const told = await online(['ls-remote', '--symref', made.from, 'HEAD']); const main = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(told.out)?.[1];
    if (!told.ok || !main || main === made.branch) return own.why && !told.ok ? { why: reason(told) } : own;
    const other = await newest(main); return other.is === 'newer' || own.why ? other : own;
  }
  async function look(asked) {
    if (stopped || !await hasGit(asked)) return;
    let got = await find();
    // A clone that was cut off in the middle is not worth mending.
    if (got.why === 'broken' && !stopped) { rmSync(source, { recursive: true, force: true, maxRetries: 3 }); got = await find(); }
    if (stopped) return;
    if (got.why) {
      if (got.why === 'offline') nextAt = Date.now() + AGAIN_MS;
      const github = /^(?:https?:\/\/|ssh:\/\/)?(?:git@)?github\.com[/:]/i.test(made.from); if (got.why === 'signed-out' && github && asked) needs('github');
      if (found.state === 'ready') return; // still true
      found = { state: 'current', say: { 'signed-out': github ? 'GitHub did not let Manifest look for a newer version. Connect GitHub with an account that may see it' : 'The place Manifest comes from did not let this Mac in', gone: 'The place Manifest comes from has nothing newer any more', offline: 'Manifest could not look for a newer version. Is this Mac online?', broken: 'Looking for a newer version did not work. Manifest tries again later' }[got.why] };
      return;
    }
    const news = got.is === 'newer' ? (await inside(['log', '--no-merges', `--max-count=${NEWS}`, '--format=%s', `${made.commit}..${got.to}`])).out.split('\n').map(line).filter(Boolean) : [];
    if (stopped) return;
    checkedAt = Date.now(); target = got.is === 'newer' ? { from: made.commit, to: got.to, on: got.on, news } : null;
    // Only what goes on from this one is offered. Anything else would take away what only this one has.
    found = target ? { state: 'ready', say: `A newer Manifest is ready${made.changed ? '. Yours was made with changes on this Mac that the new one may not have' : ''}` } : { state: 'current', say: { same: 'You have the newest Manifest', other: 'You have the newest Manifest. The one online does not go on from yours', unknown: 'Your Manifest was made from work that is not online, so there is nothing newer' }[got.is] };
  }
  // One at a time: they share the clone.
  let turn = Promise.resolve(); let nextAt = Date.now() + first;
  function check(asked) {
    nextAt = Date.now() + EVERY_MS; if (asked) { looking = 'Looking for a newer version'; changed(); }
    turn = turn.then(() => look(asked)).catch(() => { if (found.state !== 'ready') found = { state: 'current', say: 'Looking for a newer version did not work. Manifest tries again later' }; }).then(() => { if (asked) looking = null; changed(); });
    return turn;
  }
  // By the clock and not by one long timer, which stands still while the Mac sleeps.
  const clock = made && setInterval(() => { if (Date.now() >= nextAt && job?.state !== 'working' && !looking) check(false); }, Math.min(60_000, Math.max(20, first))); clock?.unref?.();

  /* ---- Installing ---- */
  function forget() { job = null; for (const file of [said, wanted]) try { rmSync(file, { force: true }); } catch { /* the next one is written over it */ } }
  /** Keeps it, so that it is still said after the board was closed. */
  function settle(state, say, details) { job = { state, say, details, at: Date.now() }; try { mkdirSync(tools, { recursive: true }); writeJson(said, job); } catch { /* then it is said until the board closes */ } }
  const failed = (say, details) => settle('failed', `${say} ${STILL}`, details);
  /** The installer's last word. What is new was noted by the server that started it, and holds only when this is that version. */
  function heard() {
    const word = readJson(said); if (!word || !['working', 'failed', 'done'].includes(word.state)) return null;
    const goal = readJson(wanted); const reached = goal?.to === made.commit; if (word.state !== 'done') return { ...word, reached };
    if (!reached) return { ...word, reached, say: 'The new Manifest is in place. Quit Manifest and open it again to use it' };
    return { ...word, reached, news: Array.isArray(goal.news) ? goal.news.slice(0, NEWS).map(line).filter(Boolean) : [] };
  }
  function follow() {
    let quiet = 0; let missed = 0; let last = ''; clearInterval(watch);
    watch = setInterval(() => {
      const word = heard(); const text = JSON.stringify(word);
      if (word && text !== last) { last = text; quiet = 0; job = word; changed(); } else quiet += beat; // counted, because a Mac that sleeps makes no progress either
      if (job.state !== 'working') { clearInterval(watch); return; }
      missed = child || (alive(job.pid) && job.at >= Date.now() - uptime() * 1000) ? 0 : missed + 1;
      if (missed > 1 || quiet > silent) gone();
    }, beat); watch.unref();
  }
  /** The installer ended without its last word. */
  function gone() {
    clearInterval(watch); const word = heard(); if (word && word.state !== 'working') { job = word; changed(); return; }
    if (!word && !job) return;
    const { step, steps, say, reached } = word || job;
    if (reached) { settle('done', 'Manifest is up to date'); job = heard() || job; } // cut off when the new one was already there
    else failed('Updating stopped halfway, without saying why.', `Manifest install stopped without a word at step ${step} of ${steps}: ${line(say)}`);
    changed();
  }
  async function install() {
    let set = false;
    for (let round = 0; round < 2 && !set; round += 1) {
      await (target ? turn : check(true)); if (stopped) return;
      if (!target) { job = null; changed(); return; } // what the look found says why
      if (!await hasGit(true)) { failed('Apple\'s developer tools did not arrive.', 'Manifest install did not start: this Mac has no developer tools.'); changed(); return; }
      // Every byte as it is online, whatever this Mac's own settings say, and the address, which make-app.sh writes into the next app.
      const steps = [['config', 'core.autocrlf', 'false'], ['config', 'remote.origin.url', made.from], ['symbolic-ref', 'HEAD', `refs/heads/${target.on}`], ['reset', '--hard', '--quiet', target.to], ['clean', '-ffdxq']]; set = true;
      for (const args of steps) if (set) set = (await inside(args, { ms: FETCH_MS })).ok;
      if (!set) { target = null; found = { state: 'current', say: '' }; rmSync(source, { recursive: true, force: true, maxRetries: 3 }); } // a clone that was cut off in the middle
    }
    if (stopped) return;
    if (!set) throw new Error('git could not lay out the files');
    rmSync(said, { force: true }); writeJson(wanted, { from: target.from, to: target.to, news: target.news });
    // The tests of the new version run on the same Node as this board.
    const env = outside(own); const dirs = String(env.PATH || '').split(delimiter); const node = dirname(process.execPath);
    if (dirs.find((dir) => existsSync(join(dir, 'node')) || existsSync(join(dir, 'node.exe'))) !== node) env.PATH = [node, ...dirs].join(delimiter);
    const one = launch('/bin/bash', [join(source, 'scripts', 'install.sh'), '--app', made.app, '--tools', tools, ...(/^\d+$/.test(own.PORT) && own.PORT !== '4848' ? ['--port', own.PORT] : [])], { cwd: source, env, detached: true, stdio: 'ignore', windowsHide: true });
    child = one; let over = false;
    const ended = (code) => {
      if (over || stopped) return; over = true; child = null;
      if (code === 3 && !heard()) { clearInterval(watch); failed('Manifest is being installed from another window already.', 'Manifest install did not start: another one is going on.'); changed(); } else if (code !== 3) gone();
    };
    one.on('error', () => ended(null)).on('exit', ended); one.unref(); follow();
  }

  if (made) {
    job = heard();
    if (job && !(job.at >= made.at)) forget(); // about the Manifest before this one
    if (job?.state === 'done' && !job.reached) job = null;
    if (job?.state === 'working') follow();
  }
  return {
    state,
    async act(what) {
      if (!['check', 'start', 'seen'].includes(what)) throw plain('Manifest cannot do that');
      if (!made) { if (what === 'seen') return state(); throw plain('This board was started from its code, so there is nothing to update here'); }
      if (job?.state === 'working') return state();
      if (what !== 'start' && looking) return state();
      forget(); changed();
      if (what === 'check') check(true);
      if (what === 'start') {
        job = { state: 'working', step: 1, steps: 4, say: 'Getting the new version', at: Date.now(), pid: process.pid }; changed();
        install().catch((error) => { failed('The new version could not be made ready.', line(error.message).replaceAll(homedir(), '~')); changed(); });
      }
      return state();
    },
    stop() { stopped = true; clearInterval(clock); clearInterval(watch); for (const end of running) end('SIGTERM'); },
  };
}
