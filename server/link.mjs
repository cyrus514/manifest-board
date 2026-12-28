// The line to a Manifest Reader that stays (app/Reader.swift, `serve`). The board opens a socket that only this person can reach and starts the reader the way
// the Dock does; the reader connects and answers in milliseconds, where starting it for every step took a second. It ends as soon as the socket does.
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const HELLO_MS = 15_000; const REST_MS = 20 * 60_000;
const launch = (reader, path) => execFile('/usr/bin/open', ['-n', '-g', '-a', reader, '--args', 'serve', '--to', path], () => {});
const problem = (code) => ({ ok: false, problem: code });

export function createLink({ reader, room, start = launch, hello = HELLO_MS, rest = REST_MS, onAllowed = () => {} }) {
  let now = null; let count = 0;
  function connect() {
    const path = process.platform === 'win32' ? `\\\\.\\pipe\\manifest-${randomBytes(6).toString('hex')}` : join(room, `r-${randomBytes(4).toString('hex')}`); // short: a socket's path has at most 104 letters on a Mac
    const line = { waits: new Map(), socket: null, over: false, allowed: null, idle: null };
    line.end = (code) => { if (line.over) return; line.over = true; clearTimeout(line.idle); if (now === line) now = null; line.socket?.destroy(); server.close(); if (process.platform !== 'win32') rmSync(path, { force: true }); for (const w of line.waits.values()) w.ok(problem(code)); line.waits.clear(); line.no?.(new Error(code)); };
    const server = createServer((socket) => {
      if (line.socket) { socket.destroy(); return; } line.socket = socket; server.close(); socket.setNoDelay(true); socket.setEncoding('utf8'); let part = '';
      socket.on('error', () => {}).on('close', () => line.end('ended')).on('data', (chunk) => {
        const lines = (part + chunk).split('\n'); part = lines.pop();
        for (const one of lines) {
          let m; try { m = JSON.parse(one); } catch { continue; } if (typeof m.allowed === 'boolean') { line.allowed = m.allowed; onAllowed(m.allowed); if (m.hello) line.ok?.(line); continue; }
          const w = line.waits.get(m.n); if (!w) continue; if (m.at && m.ok === undefined) { try { w.at?.(m.at); } catch (error) { console.error(error); } continue; } line.waits.delete(m.n); w.ok(m);
        }
      });
    });
    line.ready = new Promise((ok, no) => { line.ok = ok; line.no = no; }); line.ready.catch(() => {}); const late = setTimeout(() => line.end('slow'), hello); line.ready.finally(() => clearTimeout(late)).catch(() => {});
    server.on('error', () => line.end('ended')); server.listen(path, () => { if (process.platform !== 'win32') chmodSync(path, 0o600); start(reader, path); }); now = line; return line;
  }
  const nap = (line) => { clearTimeout(line.idle); line.idle = setTimeout(() => line.end('ended'), rest); line.idle.unref?.(); };
  return {
    /** One request. `at` hears where in the window a step is about to act. Always answers: with { ok: false, problem } when nobody does. */
    async ask(what, { at = null, most = 20_000 } = {}) {
      const line = now || connect(); try { await line.ready; } catch (error) { return problem(error.message); } if (line.over) return problem('ended'); nap(line);
      const n = count += 1; return new Promise((ok) => { const late = setTimeout(() => { line.waits.delete(n); ok(problem('slow')); }, most); line.waits.set(n, { at, ok: (m) => { clearTimeout(late); ok(m); } }); line.socket.write(`${JSON.stringify({ n, ...what })}\n`); });
    },
    /** Without waiting, and only when somebody is there. */
    tell(what) { if (now?.socket && !now.over) now.socket.write(`${JSON.stringify({ n: count += 1, ...what })}\n`); },
    isOn: () => Boolean(now?.socket), stop() { now?.end('ended'); },
  };
}
