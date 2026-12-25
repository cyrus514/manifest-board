import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createShare } from '../server/share.mjs';

const ROOT = '/Users/sam/Applications/Manifest.app/Contents/Resources/board';
function share(t, { root = ROOT, platform = 'darwin', ditto = (args) => writeFileSync(args.at(-1), 'zip'), open = () => {} } = {}) {
  const tools = mkdtempSync(join(tmpdir(), 'manifest share ')); t.after(() => rmSync(tools, { recursive: true, force: true })); const calls = [];
  const run = async (file, args) => { calls.push([file, args]); await null; return file.endsWith('ditto') ? ditto(args) : open(args); };
  return { ...createShare({ root, tools, platform, run }), calls, tools };
}
test('a copy of the app alone is made and shown, and two presses make one', async (t) => {
  const s = share(t); assert.equal(s.there, true); const [a, b] = await Promise.all([s.make(), s.make()]); assert.equal(a, b);
  assert.deepEqual(s.calls.map(([file]) => file), ['/usr/bin/ditto', '/usr/bin/open']); const [, args] = s.calls[0]; assert.equal(args.at(-2), '/Users/sam/Applications/Manifest.app', 'the app, and nothing of the board'); assert.ok(args.includes('--keepParent'));
  assert.equal(readFileSync(a.file, 'utf8'), 'zip'); assert.deepEqual(readdirSync(join(s.tools, 'To share')), ['Manifest.zip']); assert.match(a.say, /drag it into a message/); await s.make(); assert.equal(s.calls.length, 4, 'and a new one the next time');
});
test('a copy that breaks off leaves the one from before, and says so plainly', async (t) => {
  let fail = false; const s = share(t, { ditto: (args) => { writeFileSync(args.at(-1), fail ? 'half' : 'whole'); if (fail) throw Object.assign(new Error('ditto failed'), { stderr: 'ditto: No space left on device' }); } });
  const { file } = await s.make(); fail = true; await assert.rejects(s.make(), (error) => error.plain && /no room/.test(error.message)); assert.equal(readFileSync(file, 'utf8'), 'whole'); assert.deepEqual(readdirSync(join(s.tools, 'To share')), ['Manifest.zip']);
});
test('a Finder that does not open is no failure', async (t) => { const s = share(t, { open: () => { throw new Error('no'); } }); const made = await s.make(); assert.ok(existsSync(made.file)); assert.match(made.say, /is ready, in/); });
test('outside the Mac app there is nothing to copy', async (t) => {
  for (const more of [{ root: '/Users/sam/manifest-board' }, { platform: 'win32' }, { root: '/x/Manifest.app/Contents/Resources/other' }]) { const s = share(t, more); assert.equal(s.there, false); await assert.rejects(s.make(), /in the Manifest app only/); assert.equal(s.calls.length, 0); }
});
