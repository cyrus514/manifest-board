// What the board remembers: what the person wants it to know, and what they asked before. Only words, in a file on this Mac that only they can
// read. It goes to Claude along with a request, like the request itself, and nowhere else.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

const MOST = { facts: 100, words: 300, talk: 600, asked: 600, did: 200, say: 900 };
const line = (text, max) => String(text ?? '').replace(/[<>\p{Cc}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const SMALL = new Set('a an and are as at be but by can could did do does for from get give had has have he her him his how i if in into is it its just like make me my next no not now of on one or our out please put she show so some that the their them then there these they this to too up us was we were what when where which who will with would you your board note notes card cards draw drawing chart move add'.split(' '));
const wordsOf = (text) => [...new Set((String(text).toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) || []).filter((w) => !SMALL.has(w) && !/^\d{1,2}$/.test(w)).map((w) => (w.length > 4 ? w.replace(/(?:'s|es|s)$/, '') : w)))];
const same = (a, b) => wordsOf(a).join(' ') === wordsOf(b).join(' ') && a.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') === b.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** What does not belong in a file of words, whoever wants it there. */
export const isSecret = (text) => /\b(?:password|passcode|passphrase|(?:my|the|his|her|our) pin|pin (?:code|number|is)|cvv|social security|ssn|api key|secret key|access token|recovery (?:code|phrase)|seed phrase)\b/i.test(text) || /(?:\d[ -]?){12,}/.test(text) || /\b(?:sk|ghp|pk|xox[bp])[-_][\w-]{12,}/.test(text);

export function createMemory({ dataDir, onChange = () => {}, clock = Date.now }) {
  const file = join(dataDir, 'memory.json'); let on = true; let facts = []; let talk = []; let since = 0; let late = null; // since: when the conversation of now began
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')); on = kept.on !== false; const list = (v) => (Array.isArray(v) ? v : []);
    facts = list(kept.facts).filter((f) => typeof f?.id === 'string' && line(f.text)).map((f) => ({ id: f.id.slice(0, 40), text: line(f.text, MOST.words), at: Number(f.at) || 0, by: f.by === 'claude' ? 'claude' : 'you' })).slice(-MOST.facts);
    talk = list(kept.talk).filter((e) => line(e?.asked)).map((e) => ({ at: Number(e.at) || 0, asked: line(e.asked, MOST.asked), did: line(e.did, MOST.did), say: line(e.say, MOST.say), items: list(e.items).filter((id) => typeof id === 'string').slice(0, 20) })).slice(-MOST.talk); since = Number(kept.since) || 0;
  } catch { /* nothing is remembered yet */ }
  function write() { clearTimeout(late); late = null; try { writeFileSync(`${file}.tmp`, JSON.stringify({ on, facts, since, talk }), { mode: 0o600 }); renameSync(`${file}.tmp`, file); } catch (error) { console.error('Could not save what to remember:', error.message); } }
  const soon = () => { late ||= setTimeout(write, 1500); late.unref?.(); };
  const state = () => ({ on, facts: facts.map(({ id, text, at, by }) => ({ id, text, at, by })), asked: talk.length });
  const changed = () => { write(); onChange(); };
  /** The facts that speak of all these words, or of most of them when there are many. */
  const about = (text) => { const want = wordsOf(text); if (!want.length) return []; return facts.filter((f) => { const has = new Set(wordsOf(f.text)); return want.filter((w) => has.has(w)).length >= Math.max(1, Math.ceil(want.length * 0.6)); }); };

  return {
    state, about, get on() { return on; }, get talk() { return on ? talk : []; },
    /** What was said since the conversation of now began, the oldest first. */
    get thread() { return on ? talk.filter((e) => e.at > since) : []; },
    /** A new conversation. What was said before stays in the memory, and is found again by its words. */
    fresh() { since = clock(); write(); },
    /** Returns the fact, or null when there is nothing to keep. The same thing twice is kept once, the newest words of it. */
    add(text, by = 'you') {
      const words = line(text, MOST.words); if (!on || !words || isSecret(words)) return null;
      const fact = { id: `m_${randomBytes(6).toString('hex')}`, text: words, at: clock(), by }; facts = [...facts.filter((f) => !same(f.text, words)), fact];
      // What Claude noted by itself goes first when there is too much.
      while (facts.length > MOST.facts) { const i = facts.findIndex((f) => f.by === 'claude'); facts.splice(Math.max(0, i), 1); }
      changed(); return fact;
    },
    remove(ids) { const gone = facts.filter((f) => ids.includes(f.id)); if (gone.length) { facts = facts.filter((f) => !ids.includes(f.id)); changed(); } return gone; },
    clear() { facts = []; talk = []; changed(); },
    turn(to) { on = Boolean(to); changed(); },
    /** One request and what came of it. */
    log({ at = clock(), asked, did = '', say = '', items = [] }) {
      const words = line(asked, MOST.asked); if (!on || !words || isSecret(words)) return; talk = [...talk.filter((e) => e.at !== at), { at, asked: words, did: line(did, MOST.did), say: line(say, MOST.say), items: items.slice(0, 20) }].slice(-MOST.talk); soon();
    },
    /** What goes along with a request: all facts, and the few older requests that share a rare word with it. `since`: those from then on are told anyway. */
    forRequest(prompt, { since: from = Infinity, most = 5 } = {}) {
      if (!on) return { facts: [], older: [] }; const want = wordsOf(prompt); const older = talk.filter((e) => e.at < from); const often = new Map(); const sets = older.map((e) => new Set(wordsOf(`${e.asked} ${e.say || ''} ${e.did}`)));
      for (const set of sets) for (const w of set) often.set(w, (often.get(w) || 0) + 1);
      const found = older.map((e, i) => ({ e, i, score: want.reduce((sum, w) => sum + (sets[i].has(w) ? 1 / Math.sqrt(often.get(w)) : 0), 0) })).filter((f) => f.score > 0).sort((a, b) => b.score - a.score || b.i - a.i);
      return { facts: facts.map((f) => f.text), older: found.slice(0, most).sort((a, b) => a.i - b.i).map(({ e }) => ({ at: e.at, asked: e.asked, did: e.say || e.did })) };
    },
    stop() { if (late) write(); },
  };
}
