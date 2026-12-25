// Better listening: getting the larger speech model, and choosing between what the two have heard. Nothing here goes online or makes a sound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PARTS, createEar } from '../server/ear.mjs';
import { better, createSentences } from '../web/js/voice.js';

const LIB = Buffer.from('a zip with a library'); const MODEL = Buffer.from('a model, '.repeat(100));
const sum = (bytes) => createHash('sha256').update(bytes).digest('hex');
/** A made-up GitHub and Hugging Face. `answer` can stand in for one download. */
function world(t, { answer = null, wrong = false } = {}) {
  const tools = mkdtempSync(join(tmpdir(), 'manifest-ear-')); t.after(() => rmSync(tools, { recursive: true, force: true })); const asked = []; const seen = [];
  const parts = [{ name: 'lib', from: 'GitHub', url: 'https://a/lib', size: LIB.length, sum: sum(LIB), inside: 'x/lib' }, { name: 'model', from: 'Hugging Face', url: 'https://b/model', size: MODEL.length, sum: wrong ? '0'.repeat(64) : sum(MODEL) }];
  const fetch = async (url, { headers, signal }) => { const from = Number(headers?.range?.match(/\d+/)?.[0] || 0); asked.push([url, from]); const own = await answer?.(url, from, signal); return own || new Response((url.endsWith('lib') ? LIB : MODEL).subarray(from), { status: from ? 206 : 200 }); };
  const ear = createEar({ tools, parts, fetch, there: true, open: async (zip, inside) => Buffer.from(`${inside} of ${readFileSync(zip)}`), onChange: () => seen.push(ear.state()) });
  const settled = async () => { for (let i = 0; i < 400 && ear.state().state === 'getting'; i += 1) await new Promise((ok) => { setTimeout(ok, 5); }); return ear.state(); };
  return { ear, asked, seen, settled, list: () => (existsSync(join(tools, 'ear')) ? readdirSync(join(tools, 'ear')).sort() : []), dir: join(tools, 'ear'), get: async () => { await ear.act('get'); return settled(); } };
}
/** Hands over half, and then nothing more until it is stopped, or breaks off. */
const half = (signal, breaks) => new Response(new ReadableStream({ start(c) { c.enqueue(MODEL.subarray(0, 300)); if (breaks) setTimeout(() => c.error(new Error('gone')), 5); else signal.addEventListener('abort', () => c.error(signal.reason)); } }));

test('nothing is fetched before the button, and then it is there, can be off, on and gone', async (t) => {
  const w = world(t); assert.equal(w.ear.state().state, 'none'); assert.deepEqual([w.asked.length, w.list().length], [0, 0]);
  const now = await w.get(); assert.deepEqual([now.state, now.say, w.list()], ['on', '', ['lib', 'model']]); assert.equal(readFileSync(join(w.dir, 'lib'), 'utf8'), `x/lib of ${LIB}`); assert.ok(w.seen.some((s) => s.state === 'getting' && s.done > 0));
  assert.equal((await w.ear.act('off')).state, 'off'); assert.equal((await w.ear.act('on')).state, 'on'); assert.equal((await w.ear.act('delete')).state, 'none'); assert.ok(!existsSync(w.dir)); assert.equal(w.asked.length, 2);
  await assert.rejects(w.ear.act('rm -rf'), /cannot be done/);
});
test('what has the wrong checksum is thrown away and never used', async (t) => {
  const w = world(t, { wrong: true }); const now = await w.get(); assert.equal(now.state, 'none'); assert.match(now.say, /not what was published/); assert.deepEqual(w.list(), ['lib']);
});
test('cancel stops it and leaves nothing behind', async (t) => {
  const w = world(t, { answer: (url, from, signal) => (url.endsWith('model') ? half(signal) : null) }); await w.ear.act('get');
  for (let i = 0; i < 400 && !w.list().includes('model.part'); i += 1) await new Promise((ok) => { setTimeout(ok, 5); });
  const now = await w.ear.act('cancel'); assert.deepEqual([now.state, now.say, w.list()], ['none', '', []]);
});
test('after a broken connection it goes on from there', async (t) => {
  let first = true; const w = world(t, { answer: (url, from, signal) => { if (!url.endsWith('model') || !first) return null; first = false; return half(signal, true); } });
  assert.match((await w.get()).say, /broke off/); assert.equal((await w.get()).state, 'on'); assert.deepEqual(w.asked.map(([, from]) => from), [0, 0, 300]); assert.deepEqual(readFileSync(join(w.dir, 'model')), MODEL);
});
test('it is only for Macs with an Apple chip, and the app looks for the same files', async () => {
  await assert.rejects(createEar({ tools: '/nowhere', there: false }).act('get'), /Apple chip/); const swift = readFileSync(new URL('../app/Second.swift', import.meta.url), 'utf8');
  for (const part of PARTS) { assert.ok(swift.includes(`"${part.name}"`)); assert.match(part.url, /^https:/); assert.match(part.sum, /^[0-9a-f]{64}$/); }
});

test('the larger model counts, and what macOS heard stays to choose from', () => {
  assert.deepEqual(better('move ate to the boarder', 'Move 8 to the border.', ['move eight']), { text: 'Move 8 to the border.', others: ['move ate to the boarder', 'move eight'] });
  assert.deepEqual(better('Zoom out', 'zoom out.'), { text: 'Zoom out', others: [] }, 'the same is no other reading'); assert.equal(better('remove two', ' [music] Remove 3. ').text, 'Remove 3.');
});
test('what the larger model makes up does not count', () => {
  for (const made of ['', ' [BLANK_AUDIO]', '(wind blowing)', 'Thank you.', 'Thanks for watching!', 'you', 'zoom '.repeat(40)]) assert.deepEqual(better('zoom out', made), { text: 'zoom out', others: [] }, made);
  assert.equal(better('hm', 'Holiday plans.', [], ['Holiday plans']).text, 'hm', 'a name it was told, out of nothing'); assert.equal(better('soo mount', 'zoom out', [], ['zoom out']).text, 'zoom out'); assert.equal(better('holiday plants', 'Holiday plans', [], ['Holiday plans']).text, 'Holiday plans');
  assert.equal(better('', 'Move eight to the left').text, '', 'macOS heard nothing at all'); assert.equal(better('thank you', 'Thank you.').text, 'thank you');
});
test('an answer that comes too late changes nothing and runs nothing twice', () => {
  const t = createSentences({ read: () => [{ kind: 'view' }], twice: () => true }); t.begin(0); t.heard({ run: 1, text: 'zoom out' }, 100); let at = 100; let what; while (!(what = t.look(at))?.over) { at += 50; assert.ok(at < 4000); }
  assert.equal(what.over, 'zoom out'); t.take(); t.heard({ run: 1, final: true, ...better('zoom out', 'Zoom in.') }, at + 500); assert.equal(t.said, '');
});
