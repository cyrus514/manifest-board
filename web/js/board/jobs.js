// A dashed box where Claude is about to draw, with what was asked, how long it has taken and a way to stop it.
import { roughOutline, seedOf } from './geometry.js';
import { draw, make } from './items.js';
import { labelled } from './visuals.js';

export function createJobs(ctx) {
  const boxes = new Map(); let timer = null;
  const open = (job) => (job.state === 'thinking' || job.state === 'drawing') && job.at && [job.at.x, job.at.y, job.at.w, job.at.h].every(Number.isFinite);

  function build(job) {
    const el = make('div', 'job'); el.setAttribute('role', 'group');
    const art = draw('svg', 'item-art'); art.setAttribute('aria-hidden', 'true'); const line = draw('path', 'job-line'); art.append(line);
    const inner = make('div', 'job-inner'); const prompt = make('p', 'job-prompt'); const foot = make('div', 'job-foot'); const state = make('p', 'job-state');
    const cancel = labelled('btn job-cancel', 'x', 'Cancel');
    cancel.addEventListener('click', async () => {
      cancel.disabled = true;
      try { await ctx.client.cancel(job.id); ctx.say('Stopped drawing'); } catch (error) { cancel.disabled = false; ctx.say(`Could not stop it: ${error.message}`); }
    });
    foot.append(state, cancel); inner.append(prompt, foot); el.append(art, inner);
    ctx.layer.append(el);
    const box = { el, line, prompt, state, at: '' }; boxes.set(job.id, box); return box;
  }

  function tick() {
    for (const [id, box] of boxes) {
      const job = ctx.client.jobs.find((j) => j.id === id); if (!job) continue;
      const seconds = Math.max(0, Math.floor((Date.now() - job.startedAt) / 1000));
      box.state.textContent = `${job.state === 'drawing' ? 'Drawing' : 'Thinking'}, ${seconds < 60 ? `${seconds} s` : `${Math.floor(seconds / 60)} min ${seconds % 60} s`}`;
    }
  }

  function sync() {
    const live = ctx.client.jobs.filter(open); const ids = new Set(live.map((job) => job.id));
    for (const [id, box] of boxes) if (!ids.has(id)) { box.el.remove(); boxes.delete(id); }
    for (const job of live) {
      const box = boxes.get(job.id) || build(job); const { x, y, w, h } = job.at; const at = `${x} ${y} ${w} ${h}`;
      if (box.at !== at) { box.at = at; box.el.style.transform = `translate(${x}px, ${y}px)`; box.el.style.width = `${w}px`; box.el.style.height = `${h}px`; box.line.setAttribute('d', roughOutline('rect', w, h, seedOf(job.id), { passes: 1 })); }
      box.prompt.textContent = job.prompt; box.el.setAttribute('aria-label', `Claude is drawing: ${job.prompt}`.slice(0, 160));
    }
    tick();
    if (boxes.size && !timer) timer = setInterval(tick, 1000);
    if (!boxes.size && timer) { clearInterval(timer); timer = null; }
    ctx.message();
  }
  return { sync, get count() { return boxes.size; }, boxes: () => ctx.client.jobs.filter(open).map((job) => job.at) };
}
