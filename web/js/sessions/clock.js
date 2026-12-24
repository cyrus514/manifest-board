// One timer for every relative time on the page. It ticks once a second only while something counts seconds,
// otherwise once a minute, and stops while the page is hidden.
export function createClock() {
  const subs = { second: new Set(), minute: new Set() };
  let timer = null;
  let lastMinute = Date.now();
  const run = (set, now) => { for (const fn of [...set]) fn(now); };

  function plan() {
    clearTimeout(timer); timer = null;
    if (document.hidden) return;
    const now = Date.now();
    if (subs.second.size) timer = setTimeout(tick, 1000 - (now % 1000));
    else if (subs.minute.size) timer = setTimeout(tick, Math.max(50, lastMinute + 60_000 - now));
  }
  function tick() {
    const now = Date.now();
    run(subs.second, now);
    if (now - lastMinute >= 60_000) { lastMinute = now; run(subs.minute, now); }
    plan();
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { lastMinute = Date.now(); run(subs.second, lastMinute); run(subs.minute, lastMinute); }
    plan();
  });
  const add = (set, fn) => { if (set.has(fn)) return; const first = !set.size; set.add(fn); if (first) plan(); };
  return {
    minute: (fn) => { add(subs.minute, fn); return () => subs.minute.delete(fn); },
    /** Turn a once-a-second callback on or off. Safe to call on every render. */
    seconds(fn, on) { if (on) add(subs.second, fn); else subs.second.delete(fn); },
  };
}
