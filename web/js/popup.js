// Pop-ups: something to do in the middle of the window, or a note in a corner of it. One at a time, the others wait their turn.
// alert() and confirm() are no use here: the Mac app shows neither.
import { icon } from './shared/icons.js';
import { liquify } from './shared/glass.js';
import { attr, button, h, keyed, put, show } from './sessions/dom.js';

const REACHABLE = 'a[href], button, input, textarea, select, [tabindex="0"]';

/** The one that is on screen: a question goes first and the newest of them on top, then what is in the middle, then a note in a corner. */
export function foremost(line) {
  const rank = (p) => (p.front ? 2 : p.modal ? 1 : 0);
  return line.reduce((best, p) => (!best || rank(p) > rank(best) || (p.front && best.front) ? p : best), null);
}
/** What stands in a box to type in, or nothing when it is no such box. */
export const typedIn = (el) => ((el?.isContentEditable ? el.textContent : el?.matches?.('textarea, input:not([type="radio"], [type="checkbox"])') ? el.value : '') || '').trim();

export function createPopup() {
  const line = []; let shown = null; let from = null; let later = null; let typedAt = 0; let held = false; let count = 0; let asleep = [];
  const scrim = h('div', { class: 'popup-scrim', hidden: true }); const heard = h('p', { class: 'visually-hidden', role: 'status' });
  const root = h('div', { class: 'popups' }, scrim, heard); document.body.append(root);

  document.addEventListener('input', () => { typedAt = Date.now(); }, true);
  for (const [type, down] of [['pointerdown', true], ['pointerup', false], ['pointercancel', false]]) addEventListener(type, () => { held = down; }, true);
  document.addEventListener('focusin', ({ target }) => { if (!root.contains(target)) from = target; });
  // A press beside the pop-up does not take the keyboard out of it, and keys never reach the board behind it.
  scrim.addEventListener('pointerdown', (event) => event.preventDefault());
  document.addEventListener('keydown', (event) => { if (!shown?.modal || root.contains(event.target)) return; event.stopPropagation(); if (event.key === 'Tab') event.preventDefault(); shown.box.focus({ preventScroll: true }); if (event.key === 'Escape') close(shown, 'escape'); }, true);

  /** Dragging something, or in the middle of a sentence: there are words in the box and the last key was less than `pause` ago. */
  const busy = (pause) => held || (Date.now() - typedAt < pause && Boolean(typedIn(document.activeElement)));

  function next() {
    clearTimeout(later);
    const waits = (p) => p.modal && p.polite && !p.seen && busy(p.polite);
    if (line.some(waits)) later = setTimeout(next, 400);
    const want = foremost(line.filter((p) => !waits(p))); if (want === shown) return;
    const active = document.activeElement; const inside = root.contains(active) || active === document.body;
    if (!shown?.modal && active === document.body) from = null;
    if (shown) { shown.at = shown.box.contains(active) ? active : null; show(shown.box, false); }
    shown = want; show(scrim, Boolean(want?.modal));
    for (const el of asleep) el.inert = false;
    asleep = want?.modal ? [...document.body.children].filter((el) => el !== root && !el.inert) : []; for (const el of asleep) el.inert = true;
    if (want) { want.seen = true; show(want.box, true); }
    if (want?.modal) (want.at?.isConnected && want.at.getClientRects().length ? want.at : want.box.querySelector('[data-first]') || want.box).focus({ preventScroll: true });
    else { if (inside && from?.isConnected) from.focus({ preventScroll: true }); if (want) say(want); }
  }
  /** A note takes no focus, so a screen reader is told that it is there. */
  function say(p) { if (!p.modal && p === shown) put(heard, [p.heading.textContent, ...[...p.told.children].map((el) => el.textContent)].join('. ').replace(/([.?])\./g, '$1')); }

  function close(p, by = null) {
    const at = line.indexOf(p); if (at < 0) return;
    line.splice(at, 1); next(); p.box.remove(); document.getElementById(p.box.style.backdropFilter.match(/#(glass-\d+)/)?.[1])?.remove();
    p.onClose?.(by);
  }

  function keys(p, event) {
    event.stopPropagation(); // a letter here is not a tool on the board
    if (event.isComposing) return;
    if (event.key === 'Escape') { event.preventDefault(); close(p, 'escape'); }
    if (event.key !== 'Tab' || !p.modal) return;
    // Safari steps over buttons with Tab, unless a setting of the Mac says otherwise. So the steps are made here.
    const all = [...p.box.querySelectorAll(REACHABLE)].filter((el) => !el.disabled && el.getClientRects().length); if (!all.length) { event.preventDefault(); return; }
    const at = all.indexOf(document.activeElement); event.preventDefault();
    all[at < 0 ? (event.shiftKey ? all.length - 1 : 0) : (at + (event.shiftKey ? -1 : 1) + all.length) % all.length].focus();
  }

  /**
   * `words` is a sentence or several, `body` a node, `icon` a name from icons.js. `modal: false` puts it in a corner, where it takes neither the keyboard nor the view.
   * `actions` are `{ name, main, first, stay, run }`: a press closes it and then runs, with `stay` it only runs. `first` has the keyboard at the start.
   * `polite` waits for somebody who is typing, until there was no key for that many ms. `front` goes before all others, which come back after it.
   * `onClose(by)` is told how: the action, 'escape', or null when the page closed it.
   * Returns `{ set(what changed), close(), box }`. Everything in it changes in place, and the keyboard stays where it is.
   */
  function open({ title, words, body, actions, onClose, icon: glyph, modal = true, front = false, polite = 0 }) {
    const id = `popup-${count += 1}`; const mark = h('span', { class: 'popup-icon' }); const heading = h('h2', { id: `${id}-title` });
    const told = h('div', { class: 'popup-words', id: `${id}-words` }); const room = h('div', { class: 'popup-body' }); const foot = h('div', { class: 'popup-actions' });
    const box = h('div', { class: `popup glass glass--thick ${modal ? 'popup--middle' : 'popup--corner'}`, role: 'dialog', 'aria-modal': modal && 'true', 'aria-labelledby': `${id}-title`, 'aria-describedby': `${id}-words`, tabindex: '-1' },
      h('div', { class: 'popup-head' }, mark, heading), h('div', { class: 'popup-scroll' }, told, room), foot);
    const p = { modal, front, polite, onClose, box, heading, told, seen: false, at: null };
    box.addEventListener('keydown', (event) => keys(p, event));

    function set(now) {
      const active = document.activeElement; const inside = box.contains(active);
      if ('title' in now) put(heading, now.title);
      if ('icon' in now) { if (mark.dataset.name !== (now.icon || '')) { mark.dataset.name = now.icon || ''; mark.innerHTML = now.icon ? icon(now.icon, 20) : ''; } show(mark, Boolean(now.icon)); }
      if ('words' in now) keyed(told, [now.words || []].flat().filter(Boolean), (text) => text, (text) => h('p', { text }));
      show(told, told.childElementCount > 0);
      if ('body' in now) { if (room.firstChild !== now.body) room.replaceChildren(...(now.body ? [now.body] : [])); show(room, Boolean(now.body)); }
      if ('actions' in now) {
        const list = [...(now.actions || [])].sort((a, b) => Boolean(a.main) - Boolean(b.main));
        keyed(foot, list, (a) => a.id || a.name, () => { const node = button('', { onClick: () => press(node.action, node) }); return node; }, (node, a) => { node.action = a; put(node.words, a.name); attr(node, 'class', `btn${a.main ? ' btn--primary' : ''}`); attr(node, 'data-first', a.first); });
        show(foot, list.length > 0);
      }
      if (p === shown) { if (inside && !box.contains(document.activeElement)) box.focus({ preventScroll: true }); if ('title' in now || 'words' in now) say(p); }
    }
    function press(action, node) { if (action.stay) { action.run?.(node); return; } close(p, action); action.run?.(node); }

    set({ title, words, body, actions, icon: glyph }); show(box, false); root.append(box); liquify(box);
    line.push(p); p.handle = { set, close: () => close(p), box }; next();
    return p.handle;
  }

  /** A question with two answers. Gives back whether it was yes. */
  function ask({ title, words, yes = 'Yes', no = 'Cancel' }) {
    return new Promise((ok) => { const agree = { name: yes, main: true }; open({ title, words, front: true, actions: [{ name: no, first: true }, agree], onClose: (by) => ok(by === agree) }); });
  }

  return { open, ask, close: () => { if (shown) close(shown); }, get current() { return shown?.handle || null; } };
}
