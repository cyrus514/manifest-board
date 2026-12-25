// The pieces a card and the panel share: state strip, action line, figures, activity strip, pull request links.
import { icon } from '../shared/icons.js';
import { attr, h, keyed, put, show } from './dom.js';
import { STATES, activityAt, ago, count, duration, money, nowOf, number, plural, safeUrl } from './format.js';

export function stateStrip(states = STATES) {
  const word = h('span', { class: 'state-word' });
  const when = h('span', { class: 'state-when' });
  const node = h('p', { class: 'state-strip' }, h('span', { class: 'state-mark' }), word, ' ', when);
  return { node, set(state, whenText = '') { attr(node, 'data-state', state); put(word, states[state] || state); put(when, whenText); show(when, Boolean(whenText)); } };
}

/** The words at the right of the state strip: how long you have been waited on, or when it was last active. */
export function whenText(session, now = Date.now()) {
  if (session.state === 'working') return '';
  if (session.state === 'waiting') return `for ${duration(Math.max(60_000, now - (session.now?.since || session.updatedAt))).split(' ').slice(0, 2).join(' ')}`;
  return ago(session.updatedAt, now);
}

/** A line never breaks inside a flag such as --verbose: each of its hyphens is tied to the next letter. */
const keepFlags = (text) => text.replace(/(^|\s)(-{1,2})(?=\w)/g, (_, space, dashes) => space + dashes.replace(/-/g, '-\u2060'));

export function nowLine() {
  const label = h('span', { class: 'now-label' });
  const words = h('span', { class: 'now-words' });
  const time = h('span', { class: 'now-time' });
  const asked = h('p', { class: 'now-asked' });
  const node = h('div', { class: 'now' }, h('p', { class: 'now-text' }, label, words), time, asked);
  let since = null;
  const tick = (at = Date.now()) => { put(time, since === null ? '' : duration(at - since)); show(time, since !== null); };
  return {
    node, tick,
    /** Returns true while the time has to count seconds. */
    set(session) {
      const now = nowOf(session);
      put(label, now.label ? `${now.label} ` : ''); show(label, Boolean(now.label));
      put(words, keepFlags(now.text));
      attr(node, 'data-live', now.live);
      since = now.live ? now.since : null;
      put(asked, now.live && session.lastPrompt ? `You asked: ${session.lastPrompt.replace(/\s+/g, ' ').trim()}` : ''); show(asked, asked.textContent !== '');
      tick();
      return since !== null;
    },
  };
}

const FIGURES = {
  prompts: (s) => [number(s.prompts), plural(s.prompts, 'prompt')],
  tools: (s) => [number(s.toolCalls), plural(s.toolCalls, 'tool call')],
  cost: (s) => [money(s.costUSD), 'cost'],
  context: (s) => [number(s.contextTokens), 'in context'],
  written: (s) => [number(s.tokens?.output), 'tokens written'],
  errors: (s) => [number(s.errors), plural(s.errors, 'error')],
};

/** A figure over its label. A value the logs do not hold says so instead of showing a zero. */
export function figures(keys) {
  const cells = keys.map((key) => {
    const value = h('dd'); const label = h('dt');
    return { key, value, label, node: h('div', { 'data-figure': key }, label, value) };
  });
  return {
    node: h('dl', { class: 'figures' }, cells.map((c) => c.node)),
    set(session) {
      for (const cell of cells) {
        const [value, label] = FIGURES[cell.key](session);
        put(cell.value, value); put(cell.label, label);
        attr(cell.value, 'data-none', value === 'not recorded');
      }
    },
  };
}

const SVG = 'http://www.w3.org/2000/svg';
const bar = (i, height) => `M${i} 100v${-height}h.72v${height}z`;

/** One bar for each of the last 60 minutes, newest at the right. Point at it, or focus it and use the arrow keys, to read a minute. */
export function activityStrip() {
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 60 100'); svg.setAttribute('preserveAspectRatio', 'none'); svg.setAttribute('aria-hidden', 'true');
  const bars = document.createElementNS(SVG, 'path'); bars.setAttribute('class', 'strip-bars');
  const pick = document.createElementNS(SVG, 'path'); pick.setAttribute('class', 'strip-pick');
  svg.append(bars, pick);
  const plot = h('div', { class: 'strip-plot', role: 'img', tabindex: '0' }, svg);
  const read = h('p', { class: 'strip-read', role: 'status', hidden: true });
  const label = h('p', { class: 'strip-label', text: 'Last hour' });
  const quiet = h('p', { class: 'strip-quiet', text: 'Quiet for the last hour' });
  const node = h('div', { class: 'strip' }, label, plot, quiet, read);
  let values = []; let heights = []; let at = null;

  const drawPick = () => {
    if (at === null) { pick.setAttribute('d', ''); show(read, false); return; }
    pick.setAttribute('d', bar(at, Math.max(heights[at], 6)));
    const back = 59 - at;
    put(read, `${back ? `${back} min ago` : 'This minute'}: ${values[at] ? count(values[at], 'step') : 'nothing'}`);
    // It takes the place of the label, or the far end when the chosen bar would be under it.
    attr(read, 'data-far-end', at < 24);
    show(read, true);
  };
  const choose = (next) => { at = next === null ? null : Math.min(59, Math.max(0, next)); drawPick(); };
  plot.addEventListener('pointermove', (event) => { const box = plot.getBoundingClientRect(); if (box.width) choose(Math.floor(((event.clientX - box.left) / box.width) * 60)); });
  plot.addEventListener('pointerleave', () => choose(document.activeElement === plot ? at : null));
  plot.addEventListener('focus', () => { if (plot.matches(':focus-visible')) choose(values.lastIndexOf(Math.max(...values))); });
  plot.addEventListener('blur', () => choose(null));
  plot.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, Home: -60, End: 60 }[event.key];
    if (!step) return;
    event.preventDefault(); event.stopPropagation();
    choose((at ?? 59) + step);
  });

  return {
    node,
    set(session, now = Date.now()) {
      const next = activityAt(session, now);
      if (values.length && next.every((v, i) => v === values[i])) return;
      values = next;
      const top = Math.max(...values); const total = values.reduce((a, b) => a + b, 0);
      heights = values.map((v) => (v ? Math.max(12, (v / top) * 100) : 0));
      bars.setAttribute('d', heights.map((v, i) => (v ? bar(i, v) : '')).join(''));
      show(plot, total > 0); show(label, total > 0); show(quiet, total === 0);
      if (total) plot.setAttribute('aria-label', `Activity in the last hour: ${count(total, 'prompt, reply and tool step', 'prompts, replies and tool steps')}. The busiest minute had ${number(top)}.`);
      if (at !== null) { if (total) drawPick(); else choose(null); }
    },
  };
}

/** Pull request links, newest first. Only https addresses become links. */
export function prLinks() {
  const node = h('div', { class: 'prs' });
  return {
    node,
    set(prs = [], limit = Infinity) {
      const newest = [...prs].reverse();
      const shown = newest.slice(0, limit).map((pr) => ({ ...pr, href: safeUrl(pr.url) }));
      if (newest.length > limit) shown.push({ more: newest.length - limit });
      keyed(node, shown, (pr) => (pr.more ? 'more' : `${pr.href}|${pr.repo}|${pr.number}`), (pr) => {
        if (pr.more) return h('span', { class: 'prs-more' });
        const link = pr.href ? h('a', { class: 'pr', href: pr.href, target: '_blank', rel: 'noopener noreferrer' }) : h('span', { class: 'pr' });
        link.innerHTML = icon('git-pull-request', 16);
        link.append(h('span', { text: `PR ${pr.number}` }));
        if (pr.repo) link.append(h('span', { class: 'visually-hidden', text: ` in ${pr.repo}` }));
        return link;
      }, (child, pr) => { if (pr.more) put(child, `${pr.more} more`); });
      show(node, shown.length > 0);
    },
  };
}
