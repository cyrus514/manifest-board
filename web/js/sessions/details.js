// The long form of a session, fetched once however many cards and panels show it, and again when its summary changes.
const GAP = 3000;

export function createDetails(client) {
  const entries = new Map();
  const signature = (id) => {
    const s = client.session(id);
    return s ? [s.updatedAt, s.state, s.prompts, s.toolCalls, s.errors, s.tokens?.output, s.subagents?.total, s.subagents?.running].join('|') : 'gone';
  };
  const entryOf = (id) => {
    if (!entries.has(id)) entries.set(id, { data: null, error: null, loading: false, at: 0, signature: null, timer: null, subs: new Set() });
    return entries.get(id);
  };
  const tell = (entry) => { for (const fn of [...entry.subs]) fn(entry); };

  async function load(id, entry) {
    clearTimeout(entry.timer); entry.timer = null;
    entry.loading = true; entry.at = Date.now(); entry.signature = signature(id);
    try { entry.data = await client.detail(id); entry.error = null; } catch (error) { entry.error = error; }
    entry.loading = false;
    tell(entry);
    check(id);
  }
  function check(id) {
    const entry = entries.get(id);
    if (!entry || !entry.subs.size || entry.loading || entry.timer || document.hidden) return;
    if (entry.signature === signature(id) || (client.ready && !client.session(id))) return;
    entry.timer = setTimeout(() => { entry.timer = null; if (entry.subs.size && !document.hidden) load(id, entry); }, Math.max(0, entry.at + GAP - Date.now()));
  }

  return {
    peek: (id) => entries.get(id) || null,
    /** Calls fn(entry) on every change. Returns a function that stops it. */
    watch(id, fn) {
      const entry = entryOf(id);
      entry.subs.add(fn);
      check(id);
      return () => {
        entry.subs.delete(fn);
        if (entry.subs.size) return;
        clearTimeout(entry.timer); entry.timer = null;
        // A closed session is kept for a quick reopen; the oldest go first.
        const spare = [...entries].filter(([, e]) => !e.subs.size && !e.loading).sort((a, b) => a[1].at - b[1].at);
        for (const [key] of spare.slice(0, Math.max(0, spare.length - 12))) entries.delete(key);
      };
    },
    retry(id) { const entry = entryOf(id); if (!entry.loading) { entry.error = null; load(id, entry); tell(entry); } },
    refresh() { for (const id of entries.keys()) check(id); },
  };
}
