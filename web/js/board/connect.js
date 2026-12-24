// Growing a diagram from an item: a connected copy, or a connected note, on one side of it.
// The four handles beside a selection, their click, their drag, and Command with an arrow key all end here.
import { DEFAULT_SIZE, newId } from '../shared/ops.js';
import { connectedPlace } from './geometry.js';
import { icon } from '../shared/icons.js';
import { make } from './items.js';

const CONNECTS = new Set(['shape', 'note', 'text', 'visual', 'image', 'session']);
const SIDES = { up: 'top', right: 'right', down: 'bottom', left: 'left' };
export const HANDLE = 32;
/** From the item's edge to the near side of a handle: clear of the resize handles, which reach 18px out. */
const OUT = 24;
export const CLEARANCE = OUT + HANDLE + 10;

export function createConnect(ctx) {
  const { items } = ctx;
  const handles = {};
  for (const [direction, side] of Object.entries(SIDES)) {
    const button = make('button', 'connect'); button.type = 'button'; button.hidden = true; button.dataset.connect = direction; button.dataset.side = side;
    button.innerHTML = icon('plus', 18);
    button.addEventListener('click', () => { const [id] = ctx.selection; if (id) grow(id, direction); });
    handles[direction] = button; ctx.over.append(button);
  }

  /** What a new neighbour looks like: the same again for drawn things, a note for printed ones. */
  function likeness(it, box) {
    if (it.type === 'shape') return { type: 'shape', shape: it.shape, color: it.color || 'ink', w: it.w, h: it.h };
    if (it.type === 'text') return { type: 'text', size: it.size || 'm', color: it.color || 'ink', w: 160, h: Math.min(box.h, 72) };
    if (it.type === 'note') return { type: 'note', color: it.color || 'amber', w: it.w, h: Math.min(it.h, DEFAULT_SIZE.note.h) };
    return { type: 'note', color: ctx.ink.note, ...DEFAULT_SIZE.note };
  }

  /** Add a neighbour with an arrow to it and start writing in it. `at` is a dropped point; otherwise the next free place on that side. */
  function grow(id, direction, at = null) {
    const it = items.saved(id); const box = items.boxOf(id);
    if (!it || !box || !CONNECTS.has(it.type)) return false;
    ctx.editor.finish();
    const like = likeness(it, box); let place;
    if (at) place = { x: at.x - (direction === 'left' ? like.w : direction === 'right' ? 0 : like.w / 2), y: at.y - (direction === 'up' ? like.h : direction === 'down' ? 0 : like.h / 2) };
    else {
      const others = [...items.views.values()].filter((v) => v.id !== id && !['arrow', 'frame', 'ink'].includes(v.type)).map((v) => v.box);
      place = connectedPlace(box, direction, others, { w: like.w, h: like.h });
    }
    const next = { ...like, id: newId(), by: 'you', createdAt: Date.now(), text: '', x: Math.round(place.x), y: Math.round(place.y) };
    const arrow = { id: newId(), type: 'arrow', from: { id }, to: { id: next.id }, color: it.type === 'shape' || it.type === 'text' ? it.color || 'ink' : 'ink', by: 'you', createdAt: Date.now() };
    ctx.addDrafts([next, arrow], (list) => `Added ${list[0].type === 'shape' ? { rect: 'box', ellipse: 'ellipse', diamond: 'diamond' }[list[0].shape] : list[0].type} ${list[0].n}, connected from ${it.n}`);
    ctx.select([next.id], true); ctx.reveal([next.id], { quiet: true });
    ctx.editor.start(next.id, { hold: direction === 'left' ? 'right' : direction === 'right' ? 'left' : 'middle' });
    return true;
  }

  /** Which item the handles belong to now, or null. */
  function update(it) {
    const on = Boolean(it) && CONNECTS.has(it.type);
    for (const [direction, button] of Object.entries(handles)) {
      button.hidden = !on;
      if (on) button.setAttribute('aria-label', `Connect from the ${SIDES[direction]} of ${it.n}`);
    }
    return on;
  }
  /** `s` is the item's box on screen. Bare words keep their number on the left, so that handle stands further out. */
  function sync(s, type) {
    const half = HANDLE / 2; const cx = s.x + s.w / 2 - half; const cy = s.y + s.h / 2 - half;
    const put = (direction, x, y) => { handles[direction].style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`; };
    put('up', cx, s.y - OUT - HANDLE); put('down', cx, s.y + s.h + OUT);
    put('left', s.x - OUT - HANDLE - (type === 'text' ? 28 : 0), cy); put('right', s.x + s.w + OUT, cy);
  }
  return { grow, update, sync };
}
