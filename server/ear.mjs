// "Better listening": a larger speech model that hears every sentence a second time, on this Mac. Here it is fetched, switched on and off, and deleted,
// and only when the person presses the button for it in Settings. app/Second.swift uses it when it is there; nothing in here ever hears a sound.
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, createReadStream, existsSync, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { join } from 'node:path';

const MB = 1e6;
/** One exact release each, checked against its checksum. Another whisper.cpp needs a look at app/Ear.c as well, and the names are in app/Second.swift. */
export const PARTS = [
  { name: 'whisper-b5907', from: 'GitHub', url: 'https://github.com/ggml-org/whisper.cpp/releases/download/b5907/whisper-b5907-xcframework.zip', size: 67242929, sum: '2482ad38f3c8f25a0521d284c9ad3e5838aaa812f57c936f32624b9b7b1bc36c', inside: 'build-apple/whisper.xcframework/macos-arm64_x86_64/whisper.framework/Versions/A/whisper' },
  { name: 'ggml-large-v3-turbo-q5_0.bin', from: 'Hugging Face', url: 'https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo-q5_0.bin', size: 574041195, sum: '394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2' },
];
const say = (message) => Object.assign(new Error(message), { plain: true });
const unzip = (zip, inside) => new Promise((ok, no) => { execFile('/usr/bin/unzip', ['-p', zip, inside], { encoding: 'buffer', maxBuffer: 200 * MB }, (error, out) => (error ? no(error) : ok(out))); });
const sumOf = async (file) => { const hash = createHash('sha256'); for await (const part of createReadStream(file)) hash.update(part); return hash.digest('hex'); };

export function createEar({ tools, onChange = () => {}, fetch = globalThis.fetch, open = unzip, parts = PARTS, quiet = 30_000, there = process.platform === 'darwin' && process.arch === 'arm64' }) {
  const dir = join(tools, 'ear'); const at = (name) => join(dir, name); const has = () => parts.every((p) => existsSync(at(p.name)));
  let job = null; let trouble = ''; let share = -1;

  /** 'none' | 'getting' | 'on' | 'off'. `done` is from 0 to 1, `mb` what is still to come. */
  const state = () => ({ there, state: job ? 'getting' : has() ? (existsSync(at('off')) ? 'off' : 'on') : 'none', done: job ? Math.max(0, share) / 100 : 0, mb: Math.round(parts.reduce((n, p) => n + (existsSync(at(p.name)) ? 0 : p.size), 0) / MB), say: trouble });

  /** What arrived stays in <name>.part, so that a broken connection does not start it all again. Its place it gets only when it is exactly the right one. */
  async function get(part, mine, before) {
    const file = at(`${part.name}.part`); let have = existsSync(file) ? statSync(file).size : 0; if (have > part.size) { rmSync(file); have = 0; }
    const still = new AbortController(); let timer; const beat = () => { clearTimeout(timer); timer = setTimeout(() => still.abort(), quiet); }; let to = null;
    if (have < part.size) try {
      beat(); const res = await fetch(part.url, { signal: AbortSignal.any([mine.signal, still.signal]), ...(have && { headers: { range: `bytes=${have}-` } }) });
      if (!res.ok || !res.body) { res.body?.cancel().catch(() => {}); throw say(`${part.from} did not hand over the download. Try again later`); }
      if (res.status !== 206) have = 0; to = openSync(file, have ? 'a' : 'w', 0o600);
      for await (const bytes of res.body) {
        beat(); have += bytes.length; if (have > part.size) break; writeSync(to, bytes);
        const now = Math.floor(((before + have) / parts.reduce((n, p) => n + p.size, 0)) * 100); if (now !== share) { share = now; onChange(); }
      }
    } catch (error) {
      if (mine.signal.aborted || error.plain || error.code === 'ENOSPC') throw error; throw say('The connection broke off. Try again, and it goes on from there');
    } finally { clearTimeout(timer); if (to !== null) closeSync(to); }
    if (have < part.size) throw say('The connection broke off. Try again, and it goes on from there');
    const sum = await sumOf(file); if (mine.signal.aborted) throw say(''); if (have !== part.size || sum !== part.sum) { rmSync(file); throw say('What arrived is not what was published, so it was thrown away. Try again'); }
    if (part.inside) { const inner = await open(file, part.inside); if (mine.signal.aborted) throw say(''); writeFileSync(at(`${part.name}.new`), inner, { mode: 0o600 }); renameSync(at(`${part.name}.new`), at(part.name)); rmSync(file); } else renameSync(file, at(part.name));
  }
  async function getAll(mine) {
    try {
      mkdirSync(dir, { recursive: true }); let before = 0;
      for (const part of parts) { if (!existsSync(at(part.name))) await get(part, mine, before); before += part.size; }
      for (const name of readdirSync(dir)) if (!parts.some((p) => p.name === name)) rmSync(at(name), { recursive: true, force: true }); // from an earlier version, and "off"
    } catch (error) {
      if (!mine.signal.aborted) { if (!error.plain) console.error('Better listening:', error.code || error.message); trouble = error.code === 'ENOSPC' ? 'There is not enough free space on this Mac' : error.plain ? error.message : 'That did not work. Try again'; }
    }
    if (mine.dropped) rmSync(dir, { recursive: true, force: true }); if (job === mine) job = null; onChange();
  }

  return {
    state,
    async act(what) {
      if (!there) throw say('Better listening needs a Mac with an Apple chip');
      if (what === 'get') { if (!job && !has()) { trouble = ''; share = -1; job = new AbortController(); job.over = getAll(job); } }
      else if (what === 'cancel') { if (job) { const mine = job; mine.dropped = true; mine.abort(); await mine.over; } }
      else if (what === 'on') rmSync(at('off'), { force: true });
      else if (what === 'off') { if (has()) writeFileSync(at('off'), ''); }
      else if (what === 'delete') { if (!job) rmSync(dir, { recursive: true, force: true }); }
      else throw say('That cannot be done here');
      onChange(); return state();
    },
    stop() { job?.abort(); },
  };
}
