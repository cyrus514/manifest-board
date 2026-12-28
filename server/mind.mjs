// One Claude that stays for a whole task. It reads what it is told once and keeps it, so each next step only costs what is new: about half a second, where
// starting `claude` again for every step took three. What it writes is handed on while it writes. One is started ahead, so the first step does not wait either.
import { spawn as spawnReal } from 'node:child_process';

const say = (message, needs = null) => Object.assign(new Error(message), { plain: true, ...(needs && { needs }) });
const AHEAD_MS = 30 * 60_000;
/** How long it may think before it answers: '0' is not at all. */
const thinking = (effort) => (effort === '0' ? { MAX_THINKING_TOKENS: '0', CLAUDE_CODE_DISABLE_ADAPTIVE_THINKING: '1' } : { CLAUDE_CODE_EFFORT_LEVEL: effort });
function whyNot(text) {
  if (/not logged in|\/login\b|invalid api key|oauth token/i.test(text)) return say('Claude is not signed in. Press Sign in to Claude', 'claude');
  if (/limit/i.test(text)) return say('You have reached your Claude usage limit');
  return new Error(`claude: ${text.slice(0, 300) || 'no answer'}`);
}

/** `find()` gives the person's `claude`, `env()` the environment it runs in, `room` an empty folder. */
export function createMind({ find, env = () => ({ ...process.env }), room, spawn = spawnReal, clock = Date.now }) {
  const all = new Set(); let ahead = null; const key = (s) => `${s.model} ${s.effort} ${s.system}`;
  function start(spec) {
    const file = find(); if (!file) throw say('Claude Code is not installed yet. Press Install Claude', 'claude');
    const child = spawn(file, ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--include-partial-messages', '--verbose', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', spec.system, '--model', spec.model], { cwd: room, env: { ...env(), ...thinking(spec.effort) }, stdio: ['pipe', 'pipe', 'pipe'] });
    const one = { child, key: key(spec), at: clock(), turn: null, gone: false, stderr: '' }; all.add(one); let rest = '';
    const end = () => { one.gone = true; all.delete(one); if (ahead === one) ahead = null; const t = one.turn; one.turn = null; t?.no(whyNot(one.stderr)); };
    child.on('error', (error) => { one.stderr += error.message; end(); }).on('close', end); child.stdin.on('error', () => {}); child.stderr.on('data', (d) => { one.stderr = (one.stderr + d).slice(-2000); });
    child.stdout.on('data', (chunk) => {
      const lines = (rest + chunk).split('\n'); rest = lines.pop();
      for (const line of lines) {
        let m; try { m = JSON.parse(line); } catch { continue; } const t = one.turn; if (!t) continue;
        const more = m.type === 'stream_event' && m.event?.delta?.type === 'text_delta' ? m.event.delta.text : ''; if (more) { t.text += more; t.first ||= clock() - t.at; try { t.on(more); } catch (error) { console.error('Could not take in what Claude wrote:', error); } }
        if (m.type !== 'result') continue; one.turn = null; if (m.is_error) t.no(whyNot(`${m.result || ''} ${one.stderr}`)); else t.ok({ text: t.text || m.result || '', first: t.first, took: clock() - t.at, usage: m.usage || null });
      }
    });
    child.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: 'ready', request: { subtype: 'initialize' } })}\n`); // so that it loads everything now
    return one;
  }
  const end = (one) => { if (!one || one.gone) return; one.gone = true; all.delete(one); if (ahead === one) ahead = null; one.child.kill('SIGKILL'); };
  return {
    /** Has one waiting for the next task. It has read nothing, so it costs nothing. */
    ready(spec) { try { if (ahead && !ahead.gone && ahead.key === key(spec) && clock() - ahead.at < AHEAD_MS) return; end(ahead); ahead = start(spec); } catch { /* it is said when somebody needs it */ } },
    open(spec) {
      const fits = ahead && !ahead.gone && ahead.key === key(spec) && clock() - ahead.at < AHEAD_MS; const one = fits ? ahead : start(spec); if (fits) ahead = null;
      return {
        /** Says something and gives back the whole answer; `on` hears it while it is being written. `picture` is a JPEG in base64. */
        say: (text, { on = () => {}, picture = null, most = 60_000 } = {}) => new Promise((ok, no) => {
          if (one.gone) { no(whyNot(one.stderr)); return; }
          const late = setTimeout(() => { end(one); one.turn = null; no(say('Claude took too long to answer')); }, most); const over = (fn) => (v) => { clearTimeout(late); fn(v); };
          one.turn = { ok: over(ok), no: over(no), on, text: '', first: 0, at: clock() };
          one.child.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content: picture ? [{ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: picture } }, { type: 'text', text }] : text } })}\n`);
        }),
        close() { const t = one.turn; one.turn = null; end(one); t?.no(say('stopped', null)); },
      };
    },
    stop() { for (const one of [...all]) end(one); },
  };
}
