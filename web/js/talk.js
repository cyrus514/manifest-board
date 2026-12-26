// The conversation with the board, as a thread: what was said, and what came of it. Claude reads the same thread with every request.
import { icon } from './shared/icons.js';

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en', { weekday: 'long', day: 'numeric', month: 'long' });
const NEAR = 80; // so close to the end still counts as reading the newest

function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) { if (key.startsWith('on')) el.addEventListener(key.slice(2), value); else if (key in el && key !== 'role') el[key] = value; else el.setAttribute(key, value); }
  if (tag === 'button') el.type = 'button';
  el.append(...children.filter(Boolean));
  return el;
}
const button = (text, glyph, onclick, className = 'btn') => { const el = make('button', { className, onclick }); el.innerHTML = icon(glyph, 16); el.append(make('span', {}, text)); return el; };
const dayOf = (at) => new Date(at).toDateString();
/** What stands above the first turn of a day. */
export function dayWords(at, now = Date.now()) { return dayOf(at) === dayOf(now) ? 'Today' : dayOf(at) === dayOf(now - 864e5) ? 'Yesterday' : day.format(at); }

/** Fills the panel. `go` shows items on the board, `fresh` begins a new conversation. Returns a clean-up function. */
export function renderTalk(panel, { client, go, fresh }) {
  const list = make('ol', { className: 'talk', 'aria-label': 'Conversation', 'aria-live': 'off' }); const note = make('p', { className: 'talk-note', role: 'status' }); let shown = ''; let gone = false; let asking = 0;
  const anew = button('New conversation', 'plus', async () => { anew.disabled = true; try { note.textContent = (await fresh()) || ''; await look(); } catch (error) { note.textContent = `That did not work: ${error.message}`; } anew.disabled = false; });
  const close = button('Close', 'x', () => close.dispatchEvent(new CustomEvent('panel-close', { bubbles: true })));

  function draw(turns) {
    // Names and numbers are those of now: an item can have been changed or taken off since.
    const rows = turns.map((t) => ({ ...t, items: t.items.map((id) => client.board.items[id]).filter((i) => i?.n).slice(0, 6).map((i) => ({ id: i.id, n: i.n, name: String(i.title || i.text || i.type).replace(/\s+/g, ' ').slice(0, 40) })) }));
    const key = JSON.stringify(rows); if (key === shown) return; const first = !shown; shown = key;
    const end = first || panel.scrollHeight - panel.scrollTop - panel.clientHeight < NEAR; const held = list.contains(document.activeElement); let last = '';
    list.replaceChildren(...rows.flatMap((t) => {
      const words = dayWords(t.at); const head = words === last ? null : make('li', { className: 'talk-day' }, words); last = words;
      return [head, make('li', { className: 'talk-turn' }, make('p', { className: 'talk-you' }, make('span', { className: 'visually-hidden' }, 'You: '), t.asked),
        make('div', { className: `talk-board${t.state === 'failed' ? ' is-failed' : ''}` }, make('span', { className: 'visually-hidden' }, 'The board: '), make('p', {}, t.state === 'working' ? 'Working on it' : t.say || 'Done.'),
          t.items.length > 0 && make('div', { className: 'talk-items' }, ...t.items.map((i) => make('button', { className: 'talk-item', 'aria-label': `Show ${i.n}, ${i.name}`, onclick: () => go([i.id]) }, make('span', { className: 'num-plate num-plate--small' }, String(i.n)), make('span', {}, i.name)))),
          make('time', { dateTime: new Date(t.at).toISOString() }, clock.format(t.at))))].filter(Boolean);
    }));
    list.hidden = !rows.length; empty.hidden = rows.length > 0; anew.hidden = !rows.length; if (held) panel.querySelector('h2')?.focus({ preventScroll: true });
    if (end) panel.scrollTop = panel.scrollHeight;
  }
  const empty = make('div', { className: 'talk-empty' }, make('p', {}, 'Nothing was said yet. Talk to the board or type in the bar, and it shows up here.'));
  /** Only the newest answer counts, when several are on their way. */
  async function look() { const mine = asking += 1; try { const turns = await client.thread(); if (!gone && mine === asking) draw(turns); } catch (error) { if (!gone && mine === asking) note.textContent = `The conversation could not be loaded: ${error.message}`; } }

  panel.replaceChildren(
    make('div', { className: 'panel-head' }, make('h2', { tabIndex: -1 }, 'Conversation'), close),
    make('div', { className: 'apps talk-panel' }, make('p', { className: 'talk-about' }, 'Claude reads this along with everything you ask. So you can go on from it: “no, the other one”, “like before, but for May”, “what did you say about the second one?”'), empty, list, note, make('div', { className: 'apps-buttons' }, anew)));
  empty.hidden = true; list.hidden = true; anew.hidden = true; look();
  let soon = null; const later = () => { soon ||= setTimeout(() => { soon = null; look(); }, 120); };
  const off = [client.on('talk', later), client.on('board', later)];
  return () => { gone = true; clearTimeout(soon); for (const stop of off) stop(); };
}
