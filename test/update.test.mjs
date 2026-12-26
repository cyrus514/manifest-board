// Updating: noticing a newer version, and the two scripts that build it and put it in place. Everything happens in temporary folders, with
// a made-up repository and stand-ins for what belongs to a Mac. Nothing here builds, opens, closes or copies anything real.
import { before, after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createUpdate } from '../server/update.mjs';

const REPO = fileURLToPath(new URL('..', import.meta.url)); const WINDOWS = process.platform === 'win32';
const BASH = WINDOWS ? 'C:/Program Files/Git/usr/bin/bash.exe' : '/bin/bash'; const slash = (path) => path.replaceAll('\\', '/');
const wait = async (ready, what = 'it', ms = PATIENCE - 10_000) => { const end = Date.now() + ms; while (!ready()) { if (Date.now() > end) throw new Error(`${what} never happened`); await new Promise((ok) => setTimeout(ok, 15)); } };
const PATIENCE = WINDOWS ? 170_000 : 60_000; const text = (file) => { try { return readFileSync(file, 'utf8'); } catch { return ''; } };
const FINE = 'import test from "node:test";\ntest("fine", () => {});\n';

/* ---- A Mac made of files ---- */
// An app that opens is two programs that wait. "broken" in the board's code means that its server stops at once.
const STAND_INS = `
swiftc() { echo "$*" >> "$STAND/swiftc"
  case "$*" in --version) echo "Stand-in Swift"; return 0;; *-target*) if [ -e "$STAND/no-14" ]; then echo "main.swift:1: error: only in macOS 15 or newer" >&2; return 1; fi;; esac
  while [ $# -gt 0 ]; do if [ "$1" = -o ]; then echo program > "$2"; fi; shift; done; }
cc() { while [ $# -gt 0 ]; do if [ "$1" = -o ]; then echo ear > "$2"; fi; shift; done; }
codesign() { return 0; }; caffeinate() { return 0; }; pgrep() { return 1; }; sysctl() { echo 1; }; nice() { shift 2; "$@"; }
ditto() { cp -R "$1" "$2"; }; tccutil() { echo "$*" >> "$STAND/tccutil"; }; pbcopy() { cat > "$STAND/copied"; }; sleep() { /bin/sleep 0.05; }
sw_vers() { if [ "$1" = -productVersion ]; then echo 27.0.1; else echo "ProductVersion: 27.0.1"; fi; }
xcode-select() { if [ "$1" = --install ]; then echo asked >> "$STAND/asked"; rm -f "$STAND/no-tools"; return 0; fi; if [ -e "$STAND/no-tools" ]; then return 2; fi; echo "$STAND/Developer"; }
xcrun() { if [ -e "$STAND/no-tools" ]; then return 1; fi; echo swiftc; }
open() { if [ "$1" = -n ]; then echo "$3 $5" >> "$STAND/tryout"; shift 5; fi; echo "$1" >> "$STAND/opened"; local code; read -r code < "$1/Contents/Resources/board/server/main.mjs"
  /bin/sleep 120 </dev/null >/dev/null 2>&1 & echo "$! $1/Contents/MacOS/Manifest" >> "$STAND/running"; case "$code" in *broken*) return 0;; esac
  /bin/sleep 120 </dev/null >/dev/null 2>&1 & echo "$! /usr/local/bin/node $1/Contents/Resources/board/server/main.mjs" >> "$STAND/running"; }
ps() { local pid command; case "$*" in *-p*) if [ -e "$STAND/other" ]; then echo /usr/sbin/other; else echo "/bin/bash scripts/install.sh"; fi; return 0;; esac
  echo "    1 /sbin/launchd"; if [ -e "$STAND/running" ]; then while read -r pid command; do if kill -0 "$pid" 2>/dev/null; then echo "  $pid $command"; fi; done < "$STAND/running"; fi; }
`;
const NAMES = [...STAND_INS.matchAll(/^([\w-]+)\(\) \{|; ([\w-]+)\(\) \{/gm)].map((m) => m[1] || m[2]);
/** The real one has tests of its own. This one takes a moment. */
const QUICK = `#!/bin/bash
set -e; cd "\${0%/*}/.."; N="$1/Manifest.app/Contents"; if [ -e "$STAND/no-build" ]; then echo "main.swift:2: error: it does not compile in $HOME"; exit 1; fi
mkdir -p "$N/Resources/board/server"; cp server/main.mjs "$N/Resources/board/server/"; echo '<key>CFBundleIdentifier</key><string>local.manifest.board</string>' > "$N/Info.plist"
echo "{ \\"commit\\": \\"$(git rev-parse HEAD)\\", \\"branch\\": \\"$(git symbolic-ref --short HEAD)\\", \\"from\\": \\"$(git config remote.origin.url)\\", \\"at\\": $(date +%s)000, \\"changed\\": false }" > "$N/Resources/board/made.json"
`;
const ENV = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^(?:GIT_|NODE_|XDG_|BASH_ENV$)/.test(key)));
Object.assign(ENV, { GIT_AUTHOR_NAME: 'Ada', GIT_AUTHOR_EMAIL: 'ada@example.com', GIT_COMMITTER_NAME: 'Ada', GIT_COMMITTER_EMAIL: 'ada@example.com', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: WINDOWS ? 'NUL' : '/dev/null', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.autocrlf', GIT_CONFIG_VALUE_0: 'false', PORT: '4999' });

function run(file, args, { cwd, env = ENV, ok = true } = {}) {
  return new Promise((done, no) => {
    const child = spawn(file, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let out = '';
    child.stdout.on('data', (part) => { out += part; }); child.stderr.on('data', (part) => { out += part; });
    child.on('error', no).on('close', (code) => (ok && code ? no(new Error(`${file} ${args.join(' ')}: ${out}`)) : done({ code, out })));
  });
}
const git = async (cwd, ...args) => (await run('git', args, { cwd })).out.trim();
let shared; let first; // the repository as every test finds it

async function begin() {
  shared = realpathSync(mkdtempSync(join(tmpdir(), 'manifest update '))); const online = join(shared, 'online');
  const files = {
    'app/Manifest.swift': '// app\n', 'app/Voice.swift': '// voice\n', 'app/Second.swift': '// second\n', 'app/Ear.c': '// ear\n', 'app/Reader.swift': '// reader\n', 'app/Reader.plist': '<plist/>\n', 'app/Windows.swift': '// windows\n', 'app/Windows.plist': '<plist/>\n', 'app/Manifest.icns': 'icon', 'server/main.mjs': '// board 1\n', 'web/index.html': '<p>board</p>\n', 'docs/a.txt': 'a\n', 'bin/a.mjs': '//\n',
    'package.json': '{\n  "version": "1.0.0"\n}\n', 'test/fine.test.mjs': FINE, '.gitignore': 'data/\n', 'scripts/install.sh': text(join(REPO, 'scripts', 'install.sh')), 'scripts/make-app.sh': QUICK,
    // Instead of the real one, which goes to the internet.
    'scripts/get-node.sh': '#!/bin/bash\necho "Downloading, 50%"; if [ -e "$STAND/no-net" ]; then echo "This Mac could not reach nodejs.org."; exit 1; fi\nmkdir -p "$1/node/bin"; echo "Node.js is ready"\n',
  };
  for (const [name, body] of Object.entries(files)) { mkdirSync(dirname(join(online, name)), { recursive: true }); writeFileSync(join(online, name), body); }
  await git(online, 'init', '--quiet', '--initial-branch=main'); await git(online, 'add', '-A'); await git(online, 'commit', '--quiet', '-m', 'The first one'); first = await git(online, 'rev-parse', 'HEAD');
}

/** A home folder, the repository online and a folder it was cloned to, all with spaces in their names. */
async function mac(t) {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'manifest update '))); const at = (...parts) => join(base, ...parts); const updates = [];
  const stand = slash(at('stand ins')); for (const dir of ['stand ins/Developer/usr/bin', 'bin', 'home', 'tmp']) mkdirSync(at(dir), { recursive: true }); cpSync(join(shared, 'online'), at('online'), { recursive: true });
  const all = `${STAND_INS}${existsSync('/bin/zsh') ? '' : 'zsh() { bash "$@"; }\n'}`; writeFileSync(at('stand ins', 'all.sh'), all); writeFileSync(at('stand ins', 'Developer', 'usr', 'bin', 'git'), '');
  const put = (name, body) => { writeFileSync(at('bin', name), body); chmodSync(at('bin', name), 0o755); };
  for (const name of NAMES) put(name, `#!/bin/bash\n. "$STAND/all.sh"\n${name} "$@"\n`);
  // Always first on the path. Windows takes long to start a program, so there bash knows them as functions as well.
  const env = { ...ENV, HOME: at('home'), TMPDIR: at('tmp'), STAND: stand, PATH: [at('bin'), dirname(process.execPath), ENV.PATH].join(delimiter), ...(WINDOWS && { BASH_ENV: `${stand}/all.sh` }) };
  const bash = (line, ...args) => run(BASH, ['-c', line, 'x', ...args], { env });
  // A script among the stand-ins is started through bash, because Windows cannot start one by itself.
  const launch = (file, args, how) => (file === '/bin/bash' ? spawn(BASH, args.map(slash), how) : existsSync(at('bin', file)) ? spawn(BASH, [slash(at('bin', file)), ...args], how) : spawn(file, args, how));
  t.after(async () => {
    for (const update of updates) update.stop();
    await bash('cd "$STAND" && [ ! -e running ] || while read -r pid rest; do kill "$pid" 2>/dev/null; done < running; exit 0');
    rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  const online = at('online'); const app = at('home', 'Applications', 'Manifest.app'); const root = join(app, 'Contents', 'Resources', 'board'); const support = at('home', 'Library', 'Application Support'); const tools = join(support, 'Manifest tools');
  const launched = []; const asked = [];
  return {
    at, stand, put, bash, online, one: first, app, root, support, tools, launched, asked, launch, git: (...args) => git(online, ...args),
    async commit(title, files = {}) {
      for (const [name, body] of Object.entries(files)) writeFileSync(join(online, name), body); if (Object.keys(files).length) await git(online, 'add', '-A');
      await git(online, 'commit', '--quiet', '--allow-empty', '-m', title); return git(online, 'rev-parse', 'HEAD');
    },
    flag: (name, on = true) => (on ? writeFileSync(join(stand, name), '1') : rmSync(join(stand, name), { force: true })), seen: (name) => text(join(stand, name)),
    made: () => JSON.parse(text(join(root, 'made.json'))), up: async () => (await bash('ps -xww')).out.split('\n').filter((l) => l.includes('Manifest')).length,
    /** An app as the installer leaves it. */
    place(commit, more = {}) {
      mkdirSync(join(root, 'server'), { recursive: true }); writeFileSync(join(app, 'Contents', 'Info.plist'), '<key>CFBundleIdentifier</key><string>local.manifest.board</string>\n'); writeFileSync(join(root, 'server', 'main.mjs'), '// board 1\n');
      writeFileSync(join(root, 'made.json'), JSON.stringify({ commit, branch: 'main', from: slash(online), of: Date.now() - 60000, at: Date.now() - 50000, changed: false, ...more }));
    },
    /** Opens it the way the installer does, so that it is seen as running. */
    async opened(where = app) { await bash('open "$(cd "$1" && pwd -P)"', slash(where)); },
    async clone() { const mine = at('my folder'); await git(base, 'clone', '--quiet', slash(online), mine); return mine; },
    /** By hand, in a terminal. */
    install: (cwd) => run(BASH, ['scripts/install.sh'], { cwd, env, ok: false }),
    update(options = {}) {
      const update = createUpdate({ root, tools, platform: 'linux', first: 1e9, beat: 30, pause: 20, needs: (id) => asked.push(id), env, launch: (file, args, how) => { if (file === '/bin/bash') launched.push(args); return launch(file, args, how); }, ...options }); updates.push(update); return update;
    },
  };
}
const settled = (update) => wait(() => !['checking', 'working'].includes(update.state().state), 'the end of it');
const checked = async (update) => { await update.act('check'); await settled(update); return update.state(); };
const lines = (out) => out.split(/\r?\n/).filter(Boolean);

// Most of the time they wait for other programs, so a few go on side by side.
describe('updating', { concurrency: 3 }, () => {
  before(begin); after(() => rmSync(shared, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })); const it = (name, fn, skip = false) => test(name, { timeout: PATIENCE, skip }, fn);
  // A whole install starts some hundred programs. That takes a Mac a moment, and Windows most of a minute.
  const long = (name, fn) => it(name, fn, WINDOWS && !process.env.UPDATE_ALL && 'takes long on Windows: set UPDATE_ALL=1');

  /* ---- By hand ---- */
  long('by hand: builds, tests, copies the board, puts it in place and opens it', async (t) => {
    const m = await mac(t); const names = ['2026-01-01-1000', '2026-02-01-1000', '2026-03-01-1000', '2026-04-01-1000', '2026-05-01-1000', '2026-06-01-100000'].map((d) => `Manifest backup ${d}`); const others = ['Manifest backup', 'Manifest backup mine', 'Manifest backup 2020-01-01-1000 old', 'Manifest', 'Manifest tools', 'Other'];
    for (const name of [...names, ...others]) { mkdirSync(join(m.support, name), { recursive: true }); writeFileSync(join(m.support, name, 'board.json'), `{"of":"${name}"}`); }
    cpSync(join(REPO, 'scripts', 'make-app.sh'), join(m.online, 'scripts', 'make-app.sh')); // the real one
    const one = await m.commit('A race', { 'test/late.test.mjs': 'import test from "node:test"; import { existsSync, writeFileSync } from "node:fs";\ntest("late", () => { const mark = `${process.env.STAND}/late`; if (!existsSync(mark)) { writeFileSync(mark, ""); throw new Error("lost a race"); } });\n' });
    const { code, out } = await m.install(await m.clone()); assert.equal(code, 0, out + m.seen('copied'));
    assert.deepEqual(lines(out), ['1 of 4  Building a trial copy', '2 of 4  Running the tests', '3 of 4  Saving a copy of your board', '4 of 4  Putting it in place', 'Done. Manifest is open.', 'In Manifest, press Apps and then Turn on, and switch on Manifest Reader. Press Talk and allow the microphone.']);
    const { commit, branch, from, changed, at, of } = m.made(); assert.deepEqual([commit, branch, from, changed], [one, 'main', slash(m.online), false]); assert.ok(at >= of && Date.now() - at < 60000);
    assert.match(m.seen('swiftc'), /-target arm64-apple-macosx14\.0 .*main\.swift app\/Voice\.swift/); assert.match(m.seen('swiftc'), /-target arm64-apple-macosx14\.0 .*Manifest Reader app\/Reader\.swift/); assert.match(m.seen('swiftc'), /-target arm64-apple-macosx14\.0 .*Manifest Windows app\/Windows\.swift/);
    assert.match(text(join(m.app, 'Contents', 'Info.plist')), /<key>LSMinimumSystemVersion<\/key><string>14\.0</); assert.ok(existsSync(join(m.root, 'scripts', 'get-node.sh')));
    // The newest five copies stay, with the one of just now. What has another name is not its business.
    const left = readdirSync(m.support); for (const name of [...others, ...names.slice(2)]) assert.ok(left.includes(name), name); for (const name of names.slice(0, 2)) assert.ok(!left.includes(name), name);
    const fresh = left.filter((name) => !names.includes(name) && !others.includes(name)); assert.equal(fresh.length, 1, String(fresh)); assert.equal(text(join(m.support, fresh[0], 'board.json')), '{"of":"Manifest"}');
    assert.equal(await m.up(), 2); assert.equal(m.seen('copied'), ''); assert.match(m.seen('tccutil'), /reset Microphone local\.manifest\.board/); assert.match(m.seen('tccutil'), /reset Accessibility local\.manifest\.windows/, 'the switch of an older helper looks on and does nothing');
    // The next version has the same helper: what was allowed stays allowed.
    rmSync(m.at('stand ins', 'tccutil')); rmSync(m.at('my folder'), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); await m.commit('Only the board', { 'server/main.mjs': '// board, newer\n' }); const again = await m.install(await m.clone()); assert.equal(again.code, 0, again.out + m.seen('copied')); assert.match(m.seen('tccutil'), /reset Microphone/); assert.doesNotMatch(m.seen('tccutil'), /windows/);
    assert.deepEqual(readdirSync(m.at('tmp')), []); assert.deepEqual(readdirSync(m.tools), ['board.json']); assert.deepEqual(readdirSync(dirname(m.app)), ['Manifest.app']);
  });
  long('by hand: a second one at the same time does not start, one that was cut off does not matter, and what goes wrong is copied', async (t) => {
    const m = await mac(t); const mine = await m.clone(); mkdirSync(m.tools, { recursive: true }); const lock = join(m.tools, 'installing');
    writeFileSync(lock, (await m.bash('/bin/sleep 60 </dev/null >/dev/null 2>&1 & echo $! | tee -a "$STAND/running"')).out);
    let { code, out } = await m.install(mine); assert.equal(code, 3); assert.deepEqual(lines(out), ['Manifest is already being installed.']); assert.ok(existsSync(lock));
    // The number belongs to something else now. This time it runs, and the code does not compile.
    m.flag('other'); m.flag('no-build'); ({ code, out } = await m.install(mine)); assert.equal(code, 1);
    assert.deepEqual(lines(out).slice(-3), ['The trial copy could not be built', 'Your Manifest is still the one you had.', 'What went wrong is copied. Go back to the chat and press Command and V.']);
    assert.match(m.seen('copied'), /error: it does not compile in ~/); assert.ok(!existsSync(lock)); assert.ok(!existsSync(m.app)); assert.equal(m.seen('opened'), '');
  });
  long('the app knows where it came from, without a name or a password', async (t) => {
    const m = await mac(t); const mine = await m.clone(); const out = m.at('out here'); cpSync(join(REPO, 'scripts', 'make-app.sh'), join(mine, 'scripts', 'make-app.sh'));
    const made = async () => { await m.bash('cd "$1" && zsh scripts/make-app.sh "$2"', slash(mine), slash(out)); return JSON.parse(text(join(out, 'Manifest.app/Contents/Resources/board/made.json')) || 'null'); };
    await git(mine, 'remote', 'set-url', 'origin', 'https://ada:s%40cret@github.com/ada/board.git?token=1'); m.flag('no-14');
    let now = await made(); assert.equal(now.from, 'https://github.com/ada/board.git'); assert.equal(now.changed, true); assert.match(text(join(out, 'Manifest.app/Contents/Info.plist')), /<key>LSMinimumSystemVersion<\/key><string>27\.0</, 'an app for this Mac alone');
    const branch = WINDOWS ? 'try/this' : 'try/"this"'; await git(mine, 'remote', 'set-url', 'origin', 'git@github.com:ada/board.git'); await git(mine, 'checkout', '--quiet', '-b', branch); m.flag('no-14', false); const built = (file) => m.seen('swiftc').split(file).length, before = [built('Reader.swift'), built('Windows.swift')];
    now = await made(); assert.equal(now.from, 'git@github.com:ada/board.git'); assert.equal(now.branch, branch); assert.deepEqual([built('Reader.swift'), built('Windows.swift')], before, 'the reader and the one that moves windows stay the ones that were allowed');
  });

  /* ---- Noticing ---- */
  it('a board that was started from its code has nothing to update', async (t) => {
    const m = await mac(t); mkdirSync(m.root, { recursive: true }); const update = m.update(); assert.equal(update.state().state, 'off'); await assert.rejects(update.act('start'), (error) => error.plain); await assert.rejects(update.act('format the disk'), (error) => error.plain);
    for (const bad of ['{', '{}', '{"commit":"abc","from":"x"}', `{"commit":"${m.one}","from":"--upload-pack=x"}`]) { writeFileSync(join(m.root, 'made.json'), bad); assert.equal(m.update().state().state, 'off', bad); }
  });
  it('a newer version is offered with what is new, and only when it goes on from this one', async (t) => {
    const m = await mac(t); m.place(m.one, { changed: true }); const update = m.update();
    let now = await checked(update); assert.equal(now.state, 'current'); assert.equal(now.say, 'You have the newest Manifest'); assert.match(now.version, /^\d{1,2} [A-Z][a-z]{2}, \d\d:\d\d$/); assert.ok(now.checkedAt);
    writeFileSync(m.at('ten'), Array.from({ length: 10 }, (_, i) => (i === 9 ? 'Say \u202e"hello"\ton the board' : `Change ${i + 1}`)).map((title, i) => `commit refs/heads/main\ncommitter Ada <ada@example.com> ${1766000000 + i} +0000\ndata ${Buffer.byteLength(title)}\n${title}\n${i ? '' : 'from refs/heads/main^0\n'}\n`).join(''));
    await m.bash('cd "$1" && git fast-import --quiet < "$2"', slash(m.online), slash(m.at('ten')));
    now = await checked(update); assert.equal(now.state, 'ready'); assert.match(now.say, /^A newer Manifest is ready\. Yours was made with changes on this Mac/); assert.deepEqual(now.news, ['Say "hello" on the board', ...[9, 8, 7, 6, 5, 4, 3].map((i) => `Change ${i}`)]);
    // Without a connection it stays true.
    renameSync(m.online, `${m.online} away`); assert.equal((await checked(update)).state, 'ready'); const other = m.update(); now = await checked(other); assert.equal(now.state, 'current'); assert.match(now.say, /Is this Mac online/); assert.deepEqual(m.asked, []); renameSync(`${m.online} away`, m.online);
    // The branch was written anew, and does not hold this version any more.
    await m.git('checkout', '--quiet', '--orphan', 'again'); await m.commit('Another start'); await m.git('branch', '-M', 'main'); now = await checked(update); assert.equal(now.state, 'current'); assert.match(now.say, /does not go on from yours/); assert.deepEqual(now.news, []);
    m.place('f'.repeat(40)); assert.match((await checked(m.update())).say, /not online/);
  });
  it('a branch that is finished leads to the main one, and a clone that broke is made again', async (t) => {
    const m = await mac(t); await m.git('checkout', '--quiet', '-b', 'side'); const side = await m.commit('On the side'); m.place(side, { branch: 'side' }); let now; const update = m.update(); assert.equal((await checked(update)).say, 'You have the newest Manifest');
    await m.git('checkout', '--quiet', 'main'); await m.git('merge', '--quiet', '--no-ff', '-m', 'Merge side', 'side'); const merged = await m.commit('After it'); now = await checked(update); assert.equal(now.state, 'ready', 'also while the finished branch is still there'); assert.deepEqual(now.news, ['After it']); await m.git('branch', '-D', 'side');
    writeFileSync(join(m.tools, 'source', '.git', 'config'), 'no config at all ['); now = await checked(m.update()); assert.equal(now.state, 'ready'); assert.deepEqual(now.news, ['After it']);
    assert.equal(await git(join(m.tools, 'source'), 'rev-parse', 'refs/manifest/new'), merged);
  });
  it('when GitHub does not know who asks, the pop-up opens only for a person', async (t) => {
    const m = await mac(t); m.place(m.one, { from: 'https://github.com/ada/board.git' }); const real = (await m.bash('type -P git')).out.trim();
    m.put('git', `#!/bin/sh\ncase "$*" in *" fetch "*) echo "$GIT_TERMINAL_PROMPT$GIT_ASKPASS" >> "$STAND/fetched"; echo "fatal: could not read Username for 'https://github.com': terminal prompts disabled" >&2; exit 128;; esac; exec "${real}" "$@"\n`);
    const quiet = m.update({ first: 20 }); await wait(() => /Connect GitHub/.test(quiet.state().say), 'the first look'); assert.deepEqual(m.asked, []); assert.equal(m.seen('fetched').trim(), '0');
    await checked(quiet); assert.deepEqual(m.asked, ['github']);
  });
  it('Apple\'s own window for its tools opens only when a person asked', async (t) => {
    const m = await mac(t); m.place(m.one); await m.commit('Newer'); m.flag('no-tools'); const says = new Set(); const how = { platform: 'darwin', appleTools: m.at('none') };
    const quiet = m.update({ ...how, first: 20 }); await wait(() => /needs Apple's developer tools/.test(quiet.state().say), 'the first look'); assert.equal(m.seen('asked'), '');
    const update = m.update({ ...how, onChange: () => says.add(update.state().say) }); assert.equal((await checked(update)).state, 'ready'); assert.equal(m.seen('asked').trim(), 'asked'); assert.ok([...says].some((s) => s.startsWith('Press Install in Apple\'s window')));
  });

  /* ---- Installing ---- */
  long('one button: the new version replaces the old one, and says so after it opened', async (t) => {
    const m = await mac(t); m.place(m.one); await m.opened(); mkdirSync(join(m.support, 'Manifest'), { recursive: true }); writeFileSync(join(m.support, 'Manifest', 'board.json'), '{}');
    const two = await m.commit('Cards can be folded', { 'server/main.mjs': '// board 2\n' }); m.flag('no-tools'); const steps = []; const update = m.update({ onChange: () => { const { state, step, say } = update.state(); if (state === 'working') steps.push(`${step} ${say}`); } });
    await update.act('start'); await update.act('start'); assert.equal((await update.act('check')).state, 'working'); await settled(update);
    assert.equal(update.state().state, 'done', JSON.stringify(update.state())); assert.equal(m.launched.length, 1); const made = m.made(); assert.deepEqual([made.commit, made.branch, made.from], [two, 'main', slash(m.online)]);
    for (const word of [/^1 Press Install in Apple's window/, /^1 Building/, /^2 Running the tests, 1 of 1/]) assert.ok(steps.some((s) => word.test(s)), `${word} in ${steps}`);
    assert.equal(await m.up(), 2, 'the old one was closed'); assert.deepEqual(readdirSync(dirname(m.app)), ['Manifest.app']); assert.equal(m.seen('copied'), ''); assert.equal(readdirSync(m.support).filter((n) => n.startsWith('Manifest backup ')).length, 1);
    assert.match(m.seen('tryout'), /^PORT=4999 DATA_DIR=.*\/Manifest\s*$/); assert.equal(m.seen('tccutil'), '', 'another port is a try-out');
    // The new board starts, finds the word that was left for it, and keeps it until it was seen.
    const next = m.update(); assert.equal(next.state().state, 'done'); assert.deepEqual(next.state().news, ['Cards can be folded']); assert.equal((await next.act('seen')).state, 'current'); assert.equal(m.update().state().state, 'current');
  });
  long('a version that fails its tests never closes the old one', async (t) => {
    const m = await mac(t); m.place(m.one); await m.opened(); await m.commit('Bad', { 'test/fine.test.mjs': 'import test from "node:test";\ntest("fine", () => { throw new Error(`no good in ${process.env.HOME}`); });\n' });
    const update = m.update(); await update.act('start'); await settled(update); const now = update.state();
    assert.equal(now.state, 'failed'); assert.equal(now.say, 'A test did not pass. Your Manifest is still the one you had.'); assert.match(now.details, /fine\.test\.mjs[\s\S]*no good in /); if (!WINDOWS) assert.ok(!now.details.includes(m.at('home')));
    assert.equal(lines(m.seen('opened')).length, 1); assert.equal(await m.up(), 2); assert.equal(m.seen('copied'), ''); assert.equal((await update.act('seen')).state, 'ready', 'it can be tried again');
  });
  long('a version whose board does not stay open makes way for the old one', async (t) => {
    const m = await mac(t); m.place(m.one); await m.opened(); await m.commit('Worse', { 'server/main.mjs': '// broken\n' }); const update = m.update(); await update.act('start'); await settled(update);
    const now = m.update().state(); assert.equal(now.state, 'failed'); assert.equal(now.say, 'The new Manifest did not start. Your Manifest is still the one you had.'); assert.equal(m.made().commit, m.one);
    assert.equal(lines(m.seen('opened')).length, 3); assert.equal(await m.up(), 2, 'the old one is open again'); assert.deepEqual(readdirSync(dirname(m.app)), ['Manifest.app']);
  });
  long('after a cut in the last step, the Manifest that was moved aside can put things right', async (t) => {
    const m = await mac(t); m.place(m.one); const aside = m.app.replace('.app', ' old.app'); renameSync(m.app, aside); await m.opened(aside); const two = await m.commit('Newer');
    const update = m.update({ root: join(aside, 'Contents', 'Resources', 'board') }); await update.act('start'); await settled(update); assert.equal(update.state().state, 'done', JSON.stringify(update.state()));
    assert.equal(m.made().commit, two); assert.equal(await m.up(), 2); assert.deepEqual(readdirSync(dirname(m.app)), ['Manifest.app']);
  });
  it('an installer that ends without a word is noticed', async (t) => {
    const m = await mac(t); m.place(m.one); const two = await m.commit('Newer'); mkdirSync(m.tools, { recursive: true }); const file = join(m.tools, 'update.json'); const word = (more) => writeFileSync(file, JSON.stringify({ state: 'working', step: 2, steps: 4, pid: 4321, at: Date.now(), say: 'Running the tests, 3 of 9', ...more }));
    // This board opened again in the middle of it, and then the installer was gone.
    let there = true; word(); const open = m.update({ alive: () => there }); assert.equal(open.state().step, 2); await new Promise((ok) => setTimeout(ok, 200)); assert.equal(open.state().state, 'working'); there = false; await settled(open);
    assert.equal(open.state().state, 'failed'); assert.match(open.state().details, /step 2 of 4: Running the tests, 3 of 9/); assert.equal(m.update().state().state, 'failed', 'also after a restart'); assert.equal((await open.act('seen')).state, 'current'); assert.ok(!existsSync(file));
    // Silent for too long, or from before the Mac was started, when its number belongs to something else.
    word(); const mute = m.update({ alive: () => true, silent: 150 }); await settled(mute); assert.equal(mute.state().state, 'failed'); m.place(m.one, { at: 1 }); word({ at: 1000 }); const older = m.update({ alive: () => true }); await settled(older); assert.equal(older.state().state, 'failed');
    // It was cut off when the new one was already there.
    m.place(two); writeFileSync(join(m.tools, 'update-for.json'), JSON.stringify({ from: m.one, to: two, news: ['Newer'] })); word({ step: 4 }); const done = m.update({ alive: () => false }); await settled(done); assert.equal(done.state().state, 'done'); assert.deepEqual(done.state().news, ['Newer']);
    // A word about a Manifest that was replaced since says nothing about this one, and half a file says nothing at all.
    word({ state: 'failed', at: Date.now() - 100000 }); assert.equal(m.update().state().state, 'current'); writeFileSync(file, '{ "state": "fai'); assert.equal(m.update().state().state, 'current');
    // One that cannot even start.
    m.place(m.one); const none = m.update({ launch: (name, args, how) => (name === '/bin/bash' ? spawn(m.at('not there'), args, how) : m.launch(name, args, how)) }); await none.act('start'); await settled(none); assert.equal(none.state().state, 'failed');
  });
});
