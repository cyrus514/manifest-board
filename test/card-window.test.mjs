// The whole server asks the page which window lies on a card, before anything is done in an app. Its parts are tested on their own in hands.test.mjs, with made-up answers;
// here it is the real one, with a reader that is only an empty folder and no Claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

test('a task on a card asks the page for the window that lies on it, and has it fetched', { skip: process.platform !== 'darwin' && 'only on a Mac there is a reader', timeout: 25_000 }, async (t) => {
  const room = mkdtempSync(join(tmpdir(), 'manifest-window-')); const data = join(room, 'data'); mkdirSync(data); mkdirSync(join(room, 'None.app')); mkdirSync(join(room, 'claude')); writeFileSync(join(data, 'screen.json'), '{"on":true}');
  const free = createServer(); await new Promise((ok) => free.listen(0, '127.0.0.1', ok)); const { port } = free.address(); await new Promise((ok) => free.close(ok)); const url = `http://localhost:${port}`;
  const server = spawn(process.execPath, [join(import.meta.dirname, '..', 'server', 'main.mjs')], { stdio: 'ignore', env: { PATH: `${dirname(process.execPath)}:/usr/bin:/bin`, HOME: room, PORT: String(port), DATA_DIR: data, CLAUDE_CONFIG_DIR: join(room, 'claude'), MANIFEST_PLACES: '', MANIFEST_READER: join(room, 'None.app') } });
  const ended = new Promise((ok) => server.on('exit', ok)); const page = new AbortController(); t.after(async () => { page.abort(); server.kill(); await ended; rmSync(room, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  for (let i = 0; i < 100 && !(await fetch(`${url}/api/state`).then((r) => r.ok, () => false)); i += 1) await new Promise((ok) => setTimeout(ok, 100));
  const post = async (path, body) => (await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  const events = await fetch(`${url}/api/events`, { signal: page.signal }); const asked = (async () => { let all = ''; for await (const piece of events.body) { all += Buffer.from(piece).toString(); const hit = /event: place\ndata: (.*)\n\n/.exec(all); if (hit) return JSON.parse(hit[1]); } return null; })();
  await post('/api/ops', { ops: [{ op: 'add', item: { type: 'app', title: 'Made Up', app: { mac: 'Made Up' }, x: 0, y: 0, w: 300, h: 300 } }], label: 'A card' }); const [id] = Object.keys((await (await fetch(`${url}/api/state`)).json()).board.items).slice(-1);
  await post('/api/hands', { do: 'start', app: 'Made Up', task: 'write milk', said: 'write milk', item: id }); const question = await asked; assert.equal(question.id, id); assert.equal(question.bring, true); assert.equal(typeof question.key, 'string');
  await post('/api/hands/place', { key: question.key, state: 'failed', number: null, why: 'It did not start' });
});
