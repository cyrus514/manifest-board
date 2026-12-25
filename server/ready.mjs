// Drawings the board can make by itself, at once.
export const READY = {
  'ai-usage': {
    title: 'AI plan usage', w: 560, h: 560, feeds: [{ name: 'usage', from: 'ai-usage' }],
    html: `<style>
.plans { display: flex; flex-direction: column; gap: var(--space-lg); justify-content: center; padding-block: var(--space-xs); }
.plan { display: grid; gap: var(--space-sm); }
.plan h2 { display: flex; align-items: baseline; gap: var(--space-xs); font-size: var(--text-md); }
.plan h2 span { font-weight: 400; font-size: var(--text-sm); color: var(--color-muted); }
.limit { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px var(--space-md); align-items: baseline; }
.limit b { font-size: var(--text-lg); line-height: 1.1; }
.limit small { grid-column: 1 / -1; margin-top: -2px; color: var(--color-muted); }
.meter { grid-column: 1 / -1; height: 10px; border-radius: 5px; background: color-mix(in oklab, var(--color-accent) 16%, var(--color-paper-3)); overflow: hidden; }
.meter i { display: block; height: 100%; min-width: 3px; border-radius: 5px; background: var(--color-accent); }
.meter.is-high i { background: var(--color-error); }
.rest { padding-top: var(--space-sm); border-top: 1px solid var(--color-rule); color: var(--color-muted); font-size: var(--text-sm); max-width: none; }
</style>
<p class="lead" id="found"></p>
<div class="plans fill" id="plans"></div>
<p class="rest" id="rest" hidden></p>
<script>
const { h, fmt } = manifest;
const left = (at) => !at ? 'No reset time given' : at <= manifest.now ? 'Has been reset' : at - manifest.now > 20 * 3600000 ? 'Resets ' + fmt.day(at) + ' at ' + fmt.time(at) : 'Resets in ' + fmt.duration(at - manifest.now) + ', at ' + fmt.time(at);
let last = null;
function draw(data) {
  last = data;
  const shown = data.plans.filter((p) => p.limits.length || !/does not share/i.test(p.missing || ''));
  const closed = data.plans.filter((p) => !shown.includes(p));
  const all = shown.flatMap((p) => p.limits.map((l) => ({ ...l, plan: p.name })));
  const top = all.sort((a, b) => b.used - a.used)[0];
  document.getElementById('found').textContent = !top ? 'No plan shared its usage' : top.used >= 1 ? top.plan + ' is used up for now' : top.used >= 0.8 ? top.plan + ' is close to its limit' : 'Plenty left: the most used is ' + top.plan + ', at ' + fmt.percent(top.used);
  document.getElementById('plans').replaceChildren(...shown.map((p) => h('section', { class: 'plan' },
    h('h2', null, p.name, p.plan ? h('span', { text: p.plan }) : null),
    p.limits.map((l) => h('div', { class: 'limit' }, h('span', { text: l.label }), h('b', { text: fmt.percent(l.used) }),
      h('div', { class: 'meter' + (l.used >= 0.9 ? ' is-high' : ''), role: 'meter', 'aria-valuenow': Math.round(l.used * 100), 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': p.name + ', ' + l.label }, h('i', { style: { width: Math.min(100, l.used * 100) + '%' } })),
      h('small', { text: left(l.resetsAt) }))),
    p.limits.length ? null : h('p', { class: 'muted', text: p.missing || 'Nothing was reported' }))));
  const rest = document.getElementById('rest'); rest.hidden = !closed.length;
  rest.textContent = closed.map((p) => p.name).join(', ').replace(/, ([^,]*)$/, ' and $1') + (closed.length === 1 ? ' does' : ' do') + ' not share usage with other apps.';
}
manifest.onFeed('usage', draw);
setInterval(() => { if (last) draw(last); }, 30000);
</script>`,
  },
  'session-steps': {
    title: 'What it did', w: 640, h: 720, feeds: [{ name: 'work', from: 'session' }],
    html: `<style>
.facts { display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-md); align-items: center; color: var(--color-muted); font-size: var(--text-sm); }
.need { padding: var(--space-sm) var(--space-md); border-radius: var(--radius-control); background: var(--color-paper-2); max-width: none; }
.need b { font-weight: 600; }
#steps { min-height: 0; }
</style>
<p class="lead" id="found"></p>
<div class="facts" id="facts"></div>
<p class="need" id="need" hidden></p>
<div class="fill" id="steps"></div>
<p class="small muted" id="note" hidden></p>
<script>
const { h, fmt } = manifest;
const el = (id) => document.getElementById(id);
const STATE = { working: 'Working', waiting: 'Waiting for you', idle: 'Idle', ended: 'Ended' };
let work = null;
const count = (n, one, many) => n + ' ' + (n === 1 ? one : many);
function draw() {
  if (!work) return;
  const { sessions, steps } = work; const one = sessions.length === 1 ? sessions[0] : null;
  const of = (o) => steps.filter((s) => s.outcome === o).length;
  const parts = [[of('done'), 'done'], [of('part'), 'partly done'], [of('planned'), 'only planned'], [of('failed') + of('stopped'), 'did not work out'], [of('working'), 'going on now']].filter(([n]) => n);
  el('found').textContent = !steps.length ? 'Nothing recorded yet' : count(steps.length, 'step', 'steps') + ': ' + parts.map(([n, w]) => n + ' ' + w).join(', ');
  const asks = sessions.filter((s) => s.state === 'waiting');
  el('facts').replaceChildren(...(one ? [h('span', { class: 'state', 'data-state': one.state, text: STATE[one.state] || 'State not recorded' }), h('span', { text: 'Last active ' + fmt.ago(one.updatedAt) }), h('span', { text: one.project || '' })] : [h('span', { text: count(sessions.length, 'session', 'sessions') }), h('span', { text: count(work.requests.length, 'request', 'requests') })]));
  const need = asks.length ? 'It is waiting for your answer' + (one ? '' : ': ' + asks.map((s) => s.title).join(', ')) : work.needs || null;
  el('need').hidden = false;
  el('need').replaceChildren(h('b', { text: need ? 'You are needed. ' : work.wording === 'claude' && !work.since ? 'You are not needed. ' : 'Nothing is waiting for you. ' }), need ? need + (/[.!?]$/.test(need) ? '' : '.') : work.wording === 'claude' && !work.since ? 'The record leaves no question open.' : 'No question is open in the record.');
  const many = sessions.length > 1; const titles = new Map(sessions.map((s) => [s.id, s.title]));
  manifest.steps('#steps', { rows: steps.map((s) => ({ ...s, note: many ? titles.get(s.sessionId) : null })), empty: 'Nothing is recorded for this time yet' });
  const note = work.writing ? 'Claude is putting this into steps. Until then these are your own words.' : work.trouble ? work.trouble + '. These are your own words from the record.' : work.wording === 'record' ? 'In your own words, from the record.' : work.since ? 'Worded by Claude from the record. The newest ' + (work.since === 1 ? 'one is' : work.since + ' are') + ' in your own words until you press Refresh.' : 'Worded by Claude from the record. Press Why on a step to see what it rests on.';
  el('note').hidden = !steps.length; el('note').textContent = note;
}
manifest.onFeed('work', (data) => { work = data; draw(); });
setInterval(draw, 60000);
</script>`,
  },
  'twitch-live': {
    title: 'Live on Twitch', w: 560, h: 480, feeds: [{ name: 'live', from: 'twitch' }], saved: { names: [] },
    /** What is typed in it is what it asks for. */
    values: ({ names }) => ({ names: names.join(', ') }), valid: (saved) => Array.isArray(saved?.names) && saved.names.every((n) => typeof n === 'string'),
    html: `<style>
#rows { display: flex; flex-direction: column; overflow-y: auto; }
.who { display: grid; grid-template-columns: 44px minmax(0, 1fr) auto 40px; gap: var(--space-sm); align-items: center; padding: var(--space-xs) 0; border-top: 1px solid var(--color-rule); }
.who:first-child { border-top: 0; }
.who img, .who i { width: 44px; height: 44px; border-radius: 50%; display: grid; place-items: center; background: var(--color-paper-3); font-style: normal; font-weight: 600; }
.who.is-off img { opacity: 0.55; }
.who b { display: block; font-weight: 600; } .who p { margin: 0; color: var(--color-muted); font-size: var(--text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: none; }
.is-live { color: var(--color-success); font-weight: 600; } .is-live::before { content: ""; display: inline-block; width: 8px; height: 8px; margin-right: 6px; border-radius: 50%; background: currentColor; }
.who button { width: 40px; height: 40px; padding: 0; display: grid; place-items: center; background: none; }
</style>
<p class="lead" id="found">Add the streamers you want to follow</p>
<form class="row" id="form"><input id="name" type="text" aria-label="Streamer names" placeholder="Streamer name" autocomplete="off" spellcheck="false" style="flex:1;height:40px"><button class="button primary" id="add" style="height:40px">Add</button></form>
<div class="fill" id="rows"></div>
<script>
const { h, fmt } = manifest; const el = (id) => document.getElementById(id);
let names = []; let asked = null; let told = false; let seen = new Map();
const tidy = (text) => String(text || '').split(/[\\s,;]+/).map((w) => w.replace(/^(https?:..)?(www[.]|m[.])?twitch[.]tv./i, '').replace(/^@/, '').replace(/[^a-z0-9_].*$/i, '').toLowerCase()).filter((w) => w.length > 1);
function look() { const text = names.join(', '); if (text === asked) return; asked = text; if (names.length) manifest.ask('live', { names: text }); }
function draw() {
  const rows = names.map((name, i) => ({ name, i, ...(seen.get(name) || { shown: name, waiting: true }) })).sort((a, b) => (b.live === true) - (a.live === true) || a.i - b.i);
  const live = rows.filter((r) => r.live); const waiting = rows.some((r) => r.waiting);
  el('found').textContent = !rows.length ? 'Add the streamers you want to follow' : waiting && !live.length ? 'Looking on Twitch' : !live.length ? (rows.length > 1 ? 'Nobody on your list is live' : rows[0].shown + (rows[0].found === false ? ' is not on Twitch' : rows[0].found === null ? ' could not be checked' : ' is offline')) : live.length === 1 ? live[0].shown + ' is live' : live.length + ' of ' + rows.length + ' are live';
  el('rows').replaceChildren(...rows.map((r) => h('div', { class: 'who' + (r.live ? '' : ' is-off') },
    r.logo ? h('img', { src: r.logo, alt: '' }) : h('i', { 'aria-hidden': 'true', text: r.shown.charAt(0).toUpperCase() }),
    h('div', null, h('b', { text: r.shown }), h('p', { text: r.live ? r.title || 'No title given' : r.found === false ? 'Check the spelling' : '', title: r.title || '' })),
    h('span', { class: r.live ? 'is-live' : 'muted', text: r.waiting ? 'Checking' : r.live ? 'Live' + (r.since ? ' for ' + fmt.duration(Date.now() - r.since) : '') : r.found === false ? 'Not on Twitch' : r.found === null ? 'No answer' : 'Offline' }),
    h('button', { 'aria-label': 'Remove ' + r.shown, title: 'Remove', 'data-key': 'x-' + r.name, onclick: () => { names = names.filter((n) => n !== r.name); keep(); } }, h('svg', { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': 'true' }, h('path', { d: 'M3 3l8 8M11 3l-8 8', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' }))))));
}
function keep() { manifest.save({ names }); draw(); look(); }
el('form').onsubmit = (e) => { e.preventDefault(); const more = tidy(el('name').value).filter((n) => !names.includes(n)); el('name').value = ''; if (more.length) { names = [...new Set([...names, ...more])].slice(0, 20); keep(); } el('name').focus(); };
manifest.onSaved((saved) => { names = [...new Set(((saved && saved.names) || []).flatMap(tidy))].slice(0, 20); draw(); if (told) look(); told = true; });
manifest.onFeed('live', (data) => { for (const c of (data && data.channels) || []) seen.set(c.name, c); if (asked === null) { asked = ''; if (names.some((n) => !seen.has(n))) look(); else asked = names.join(', '); } draw(); });
setTimeout(() => { if (asked === null) look(); }, 1500);
setInterval(draw, 60000);
</script>`,
  },
  table: {
    title: 'Table', saved: { columns: [{ name: 'Name' }, { name: 'Amount', kind: 'number' }], rows: [[null, null], [null, null], [null, null]] },
    /** Wide and tall enough for what is in it, up to a size that still fits on the screen. */
    size: ({ columns, rows }) => ({ w: Math.min(1100, Math.max(420, 72 + columns.length * 150)), h: Math.min(840, 56 + 32 + 38 + 41 + 60 + Math.max(1, rows.length) * 37) }),
    html: `<div id="table" class="fill"></div>
<script>
manifest.sheet('#table');
</script>`,
  },
};
