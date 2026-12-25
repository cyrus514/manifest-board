// Fetching Node.js for a Mac that has none: scripts/get-node.sh, with a made-up nodejs.org behind a stand-in for curl. Nothing here goes online.
import { after, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = resolve(fileURLToPath(new URL('../scripts/get-node.sh', import.meta.url)));
const BASH = process.platform === 'win32' ? 'bash' : '/bin/bash'; // the old one that comes with every Mac
const put = (file, text) => { writeFileSync(file, text); chmodSync(file, 0o755); };
/** What a Node says about itself is all that is asked of it, so a line of shell can stand in for one. */
const nodeOf = (version) => `#!/bin/sh\n${version ? `echo ${version}` : 'exit 1'}\n`;
const lts = (version, name, ...files) => ({ version, date: '2026-12-17', files: ['linux-x64', ...files], npm: '11.0.0', lts: name, security: false });
const BOTH = ['osx-arm64-tar', 'osx-x64-pkg', 'osx-x64-tar'];
const LIST = [lts('v27.1.0', false, ...BOTH), lts('v26.9.0', 'Lithium', ...BOTH), lts('v26.15.1', 'Lithium', 'osx-arm64-tar'), lts('v24.24.0', 'Krypton', ...BOTH), lts('v20.20.0', 'Iron', ...BOTH)];

const CURL = `#!/bin/sh
echo "$@" >> "$SITE/asked.txt"
while [ $# -gt 1 ]; do case "$1" in -o) OUT="$2"; shift;; -D) HEAD="$2"; shift;; esac; shift; done
[ -z "$FAILS" ] || exit "$FAILS"
FILE="$SITE/\${1#https://nodejs.org/dist/}"; [ -f "$FILE" ] || exit 22
printf 'HTTP/2 200\\r\\ncontent-length: %s\\r\\n\\r\\n' "$(($(wc -c < "$FILE")))" > "$HEAD"
case "$1" in *.tar.gz) if [ -n "$HALF" ]; then head -c 100 "$FILE" > "$OUT"; [ "$HALF" = cancel ] || exit "$HALF"; until [ -f "$SITE/enough" ]; do sleep 0.1; done; kill -TERM $PPID; exec sleep 60; fi;; esac
cp "$FILE" "$OUT"
`;

const packs = mkdtempSync(join(tmpdir(), 'manifest-packs-')); after(() => rmSync(packs, { recursive: true, force: true })); const packed = new Map();
/** The archive as nodejs.org packs it, with one that only says its version. Made once for all tests that need the same. */
function pack(name, runs) {
  const key = `${name} ${runs}`; if (packed.has(key)) return packed.get(key);
  const dir = join(packs, String(packed.size)); mkdirSync(join(dir, name, 'bin'), { recursive: true }); put(join(dir, name, 'bin', 'node'), nodeOf(runs)); writeFileSync(join(dir, name, 'README.md'), 'made up');
  execFileSync('tar', ['-czf', 'pack.tar.gz', name], { cwd: dir }); packed.set(key, readFileSync(join(dir, 'pack.tar.gz'))); return packed.get(key);
}

/** A made-up nodejs.org and the programs around the script. `runs`: what the Node in the archive says; `wrong`: the published checksum is another one. */
function world(t, { list = LIST, version = 'v26.15.1', cpu = 'arm64', runs = version, wrong = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-node-')); t.after(() => rmSync(dir, { recursive: true, force: true }));
  const site = join(dir, 'site'); const bin = join(dir, 'bin'); const name = `node-${version}-darwin-${cpu}`; const file = `${name}.tar.gz`;
  mkdirSync(join(site, version), { recursive: true }); mkdirSync(bin); const bytes = pack(name, runs); writeFileSync(join(site, version, file), bytes);
  const sum = createHash('sha256').update(wrong ? 'something else' : bytes).digest('hex');
  writeFileSync(join(site, version, 'SHASUMS256.txt'), `${'0'.repeat(64)}  node-${version}.pkg\n${sum}  ${file}\n${'1'.repeat(64)}  ${name}.tar.xz\n`);
  writeFileSync(join(site, 'index.json'), `[\n${list.map((v) => JSON.stringify(v)).join(',\n')}\n]\n`);
  put(join(bin, 'curl'), CURL); put(join(bin, 'uname'), '#!/bin/sh\necho "$MACHINE"\n'); put(join(bin, 'sysctl'), '#!/bin/sh\necho "${TRANSLATED:-0}"\n');
  const tools = join(dir, 'Application Support', 'Manifest tools'); mkdirSync(join(dir, 'Application Support'));
  return {
    tools, list: () => readdirSync(tools),
    /** Puts an earlier Node there. */
    had(version, where = 'node') { mkdirSync(join(tools, where, 'bin'), { recursive: true }); put(join(tools, where, 'bin', 'node'), nodeOf(version)); },
    is: () => readFileSync(join(tools, 'node', 'bin', 'node'), 'utf8'),
    asked: () => (existsSync(join(site, 'asked.txt')) ? readFileSync(join(site, 'asked.txt'), 'utf8').trim().split('\n') : []),
    async run(env = {}) {
      const { PATH = '', ...rest } = Object.fromEntries(Object.entries(process.env).map(([k, v]) => [k.toUpperCase() === 'PATH' ? 'PATH' : k, v]));
      const child = spawn(BASH, [SCRIPT, tools], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...rest, PATH: [bin, PATH].join(delimiter), SITE: site, MACHINE: cpu === 'x64' ? 'x86_64' : 'arm64', ...env } });
      let said = ''; let stderr = ''; child.stdout.on('data', (d) => { said += d; if (/%/.test(said)) writeFileSync(join(site, 'enough'), ''); }); child.stderr.on('data', (d) => { stderr += d; });
      const status = await new Promise((ok, no) => { child.on('error', no).on('close', ok); });
      const lines = said.trim().split(/\r?\n/); return { ok: status === 0, status, lines, last: lines.at(-1), stderr };
    },
  };
}

// Each has a folder of its own, so they need not wait for one another.
describe('getting Node.js', { concurrency: 4 }, () => {
  test('the newest long-term version is fetched, checked, tried and put in place, in a folder with spaces in its name', async (t) => {
    const w = world(t); const got = await w.run();
    assert.equal(got.last, 'Node.js is ready', got.stderr); assert.ok(got.ok); assert.deepEqual(w.list(), ['node']); assert.equal(w.is(), nodeOf('v26.15.1'));
    assert.deepEqual(got.lines.filter((l) => !/%$/.test(l)), ['Looking for the newest version', 'Downloading', 'Checking it', 'Unpacking it', 'Trying it', 'Node.js is ready']);
    assert.equal(w.asked().length, 3); for (const line of w.asked()) { assert.match(line, / --proto =https .* https:\/\/nodejs\.org\/dist\/\S+$/); assert.doesNotMatch(line, / (-L|-k|--location|--insecure) /); }
  });
  test('a second run finds it there and downloads nothing', async (t) => {
    const w = world(t); w.had('v26.15.1'); const got = await w.run();
    assert.ok(got.ok); assert.equal(got.last, 'Node.js is already here'); assert.equal(w.asked().length, 1); assert.deepEqual(w.list(), ['node']);
  });
  for (const [what, before] of [['an older one', 'v24.24.0'], ['one that no longer runs', null]]) test(`${what} is replaced`, async (t) => {
    const w = world(t); w.had(before); assert.ok((await w.run()).ok); assert.equal(w.is(), nodeOf('v26.15.1')); assert.deepEqual(w.list(), ['node']);
  });
  test('a Mac with an Intel chip gets the newest one that is made for it', async (t) => {
    const w = world(t, { version: 'v26.9.0', cpu: 'x64' }); assert.equal((await w.run()).last, 'Node.js is ready'); assert.equal(w.is(), nodeOf('v26.9.0'));
  });
  test('an Apple chip gets its own, also when a program made for Intel asks', async (t) => { const w = world(t); assert.equal((await w.run({ MACHINE: 'x86_64', TRANSLATED: '1' })).last, 'Node.js is ready'); });
  /** Whatever goes wrong: it says why, and what was there before is there and nothing else. */
  const stops = (name, why, env, { had = true, ...how } = {}) => test(name, async (t) => {
    const w = world(t, how); if (had) w.had('v24.24.0'); const got = await w.run(env); assert.equal(got.status, 1, got.last); assert.match(got.last, why);
    if (had) { assert.deepEqual(w.list(), ['node']); assert.equal(w.is(), nodeOf('v24.24.0')); } else assert.ok(!existsSync(w.tools), 'the folder it made is gone again');
    if (how.wrong) assert.ok(!got.lines.includes('Unpacking it'));
  });
  stops('a wrong checksum: it is not even unpacked', /not what nodejs\.org published/, {}, { wrong: true });
  stops('a wrong checksum on a Mac that had none', /not what nodejs\.org published/, {}, { wrong: true, had: false });
  stops('cancelled halfway', /^Downloading, \d+%$/, { HALF: 'cancel' });
  stops('cancelled halfway on a Mac that had none', /^Downloading, \d+%$/, { HALF: 'cancel' }, { had: false });
  stops('no internet', /could not reach nodejs\.org.*online/, { FAILS: '6' }, { had: false });
  stops('a network that is not safe', /not safe.*Wi-Fi/, { FAILS: '60' });
  stops('nodejs.org sends nothing', /did not send it/, { FAILS: '22' });
  stops('broken off halfway', /broke off/, { HALF: '56' });
  stops('a full disk', /free space/, { HALF: '23' });
  stops('no version that is new enough', /did not say which version/, {}, { list: LIST.slice(-1) });
  stops('a kind of Mac there is none for', /no Node\.js for this kind of Mac/, { MACHINE: 'ppc' });
  stops('one that does not run on this Mac', /26\.15\.1 does not run on this Mac/, {}, { runs: null });
  test('what a run left behind that was cut off is cleared, and a Node it had moved aside comes back', async (t) => {
    const w = world(t); w.had('v24.24.0', join('.node-99999999', 'old')); const got = await w.run({ FAILS: '7' });
    assert.ok(!got.ok); assert.deepEqual(w.list(), ['node']); assert.equal(w.is(), nodeOf('v24.24.0'));
  });
});
