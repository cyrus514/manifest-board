// The panel that sets up Skydive, and shows what to say to the board.
import { api } from '../shared/client.js';
import { icon } from '../shared/icons.js';
import { examples } from './suggest.js';

const SOURCE = 'https://help.openai.com/en/articles/20001745-using-skydive-on-your-mac';

function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) { if (key.startsWith('on')) el.addEventListener(key.slice(2), value); else if (key in el && key !== 'role') el[key] = value; else el.setAttribute(key, value); }
  if (tag === 'button') el.type = 'button';
  el.append(...children.filter(Boolean));
  return el;
}
const button = (text, glyph, onclick, className = 'btn') => { const el = make('button', { className, onclick }); if (glyph) el.innerHTML = icon(glyph, 16); el.append(make('span', {}, text)); return el; };
const step = (n, title, ...children) => make('li', { className: 'skydive-step' }, make('span', { className: 'num-plate', 'aria-hidden': 'true' }, String(n)), make('div', {}, make('h3', {}, title), ...children));

/** Fills the panel. Closing it is the page's job: the Close button sends `panel-close` up to it. Returns a clean-up function. */
export function renderSkydive(panel, { client, run } = {}) {
  let text = ''; let gone = false;
  const box = make('pre', { className: 'skydive-text', tabIndex: 0, 'aria-label': 'Instructions for Skydive' }, 'Loading the instructions');
  const told = make('p', { role: 'status' }); told.hidden = true;
  const tell = (words) => { told.textContent = words; told.hidden = false; };
  const copy = button('Copy instructions', 'copy', async () => {
    try { await navigator.clipboard.writeText(text); tell('Copied. Now paste it into Skydive.'); } catch {
      const range = document.createRange(); range.selectNodeContents(box); const picked = getSelection(); picked.removeAllRanges(); picked.addRange(range);
      tell('The browser did not allow copying. The text is selected, so press Command+C.');
    }
  }, 'btn btn--primary');
  copy.disabled = true;
  async function load() {
    try { text = (await api('GET', '/api/skydive')).instructions.trim(); if (gone) return; box.textContent = text; copy.disabled = false; again.hidden = true; } catch (error) { if (!gone) { box.textContent = `The instructions did not load: ${error.message}`; again.hidden = false; } }
  }
  const again = button('Try again', 'refresh-cw', load); again.hidden = true;

  const says = make('div', { className: 'skydive-says' });
  const drawExamples = () => says.replaceChildren(...examples({ board: client?.board || { items: {}, order: [] }, sessions: client?.sessions, sources: client?.sources?.list }).map(([title, list]) => make('section', {}, make('h4', {}, title), make('ul', { className: 'skydive-list' }, ...list.map(({ text: words }) => make('li', {}, make('span', {}, words), run && Object.assign(button('Try it', null, () => run(words)), { ariaLabel: `Try it: ${words}` })))))));
  drawExamples();
  // The examples use numbers that are on the board, and apps that are connected, so they follow both. The button that was just pressed keeps the keyboard.
  const follow = () => {
    const at = [...says.querySelectorAll('button')].indexOf(document.activeElement); const top = panel.scrollTop; drawExamples();
    if (at >= 0) says.querySelectorAll('button')[at]?.focus({ preventScroll: true }); panel.scrollTop = top;
  };
  const off = [...['reset', 'sources', 'board'].map((event) => client?.on(event, follow))];

  const close = button('Close', 'x', () => close.dispatchEvent(new CustomEvent('panel-close', { bubbles: true })), 'btn');
  const source = make('a', { className: 'btn', href: SOURCE, target: '_blank', rel: 'noreferrer' }); source.innerHTML = icon('external-link', 16); source.append(make('span', {}, 'Read OpenAI’s guide'));
  const keys = (...parts) => make('p', {}, ...parts); const key = (name) => make('kbd', {}, name);

  panel.replaceChildren(
    make('div', { className: 'panel-head' }, make('h2', { tabIndex: -1 }, 'Talk to the board with Skydive'), close),
    make('div', { className: 'skydive' },
      make('p', {}, 'Skydive is part of the ChatGPT app for Mac. It listens, watches the screen, then clicks and types for you. In the Manifest app you can also press Talk and do this without Skydive.'),
      make('ol', { className: 'skydive-steps' },
        step(1, 'Copy the instructions', box, copy, again, told),
        step(2, 'Paste them into Skydive', make('p', {}, 'In the ChatGPT app, open Settings, then Skydive. Press Edit next to Custom instructions, then paste.')),
        step(3, 'Start talking', keys('Keep the board in front. Press ', key('Control+Space'), ' and talk.'))),
      make('section', {}, make('h3', {}, 'Things to say'), says),
      make('section', {}, make('h3', {}, 'Good to know'), make('ul', { className: 'skydive-facts' }, ...[
        'Skydive needs a ChatGPT Pro plan or a Business Premium seat. There is also a free holiday trial of up to 60 minutes a week, rolling out until 2 January 2027.',
        'It uses your plan’s shared allowance. Background listening counts even when nobody is speaking.',
        'Pressing Escape twice stops it. Moving the mouse pauses it.',
      ].map((words) => make('li', {}, words))), make('div', {}, source))),
  );
  load();
  return () => { gone = true; for (const stop of off) stop?.(); };
}
