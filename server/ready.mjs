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
};
