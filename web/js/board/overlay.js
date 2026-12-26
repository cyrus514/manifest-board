// What lies over the items and never scales with them: handles, guides, the marquee and the toolbar.
import { COLORS, canBeLive, isLive } from '../shared/ops.js';
import { CLEARANCE } from './connect.js';
import { boxToScreen, placeBar, toScreen, union } from './geometry.js';
import { draw, make } from './items.js';
import { labelled } from './visuals.js';

const HANDLES = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
// "Paper" is the quiet one: white on a note, grey for a marker.
const NOTE_COLORS = { amber: 'Yellow', paper: 'White', cobalt: 'Blue', red: 'Red', green: 'Green', ink: 'Black' };
const MARK_COLORS = { ink: 'Ink', cobalt: 'Blue', red: 'Red', green: 'Green', amber: 'Amber', paper: 'Grey' };
const COLORED = new Set(['note', 'text', 'shape', 'arrow', 'ink', 'frame']);
const TEXT_SIZES = ['s', 'm', 'l', 'xl'];

export function createOverlay(ctx) {
  const { over: overlay, camera } = ctx;
  const group = make('div', 'sel-group'); group.hidden = true;
  const handles = {};
  for (const name of HANDLES) { const el = make('div', `sel-handle sel-handle--${name}`); el.dataset.handle = name; handles[name] = el; group.append(el); }
  const ends = {};
  for (const name of ['from', 'to']) { const el = make('div', 'sel-end'); el.dataset.handle = name; el.hidden = true; ends[name] = el; }
  const marquee = make('div', 'marquee'); marquee.hidden = true;
  const guides = draw('svg', 'guides'); guides.setAttribute('aria-hidden', 'true'); const guidePath = draw('path', 'guides-path'); guides.append(guidePath);
  overlay.append(guides, group, ends.from, ends.to, marquee);

  const bar = make('div', 'board-bar glass'); bar.setAttribute('role', 'toolbar'); bar.setAttribute('aria-label', 'Selected item'); bar.hidden = true;
  ctx.root.append(bar);
  let barKey = ''; let barSize = { w: 0, h: 0 }; let box = null; let calm = true; let joint = null;

  const shownHandles = (it) => (it.type === 'text' ? ['e', 'w'] : HANDLES);

  /** Recompute what is selected: called when the selection or a selected item changes, not while the camera moves. */
  function update() {
    const ids = [...ctx.selection].filter((id) => ctx.items.views.has(id) && ctx.items.saved(id)); // removed by another page a moment ago: its element goes next
    const views = ids.map((id) => ctx.items.views.get(id));
    const only = views.length === 1 ? views[0] : null;
    const it = only && ctx.items.item(only.id);
    const sized = views.filter((view) => view.type !== 'arrow');
    box = union(views.map((view) => view.box));
    const writing = Boolean(ctx.editor?.id);
    const arrow = it && it.type === 'arrow';
    group.hidden = !views.length || arrow || !sized.length || writing;
    group.classList.toggle('is-many', views.length > 1);
    if (!group.hidden) { const shown = only ? shownHandles(it) : ['nw', 'ne', 'se', 'sw']; for (const name of HANDLES) handles[name].hidden = !shown.includes(name); }
    for (const name of ['from', 'to']) ends[name].hidden = !arrow || writing;
    joint = ctx.connect?.update(it && !writing && ctx.tool === 'select' && ctx.visuals.using !== it.id ? it : null) ? it.type : null;
    renderBar(views, it, writing);
    sync();
  }

  function sync() {
    const { cam } = camera;
    if (box) box = union([...ctx.selection].map((id) => ctx.items.boxOf(id)).filter(Boolean));
    if (box && !group.hidden) {
      const s = boxToScreen(cam, box); const pad = 4;
      group.style.transform = `translate(${s.x - pad}px, ${s.y - pad}px)`; group.style.width = `${s.w + pad * 2}px`; group.style.height = `${s.h + pad * 2}px`;
      group.classList.toggle('is-tight', s.w < 72 || s.h < 72);
    }
    if (!ends.from.hidden) {
      const view = ctx.items.views.get([...ctx.selection][0]);
      if (view?.curve) for (const [name, at] of [['from', 0], ['to', 3]]) { const p = toScreen(cam, view.curve[at]); ends[name].style.transform = `translate(${p.x}px, ${p.y}px)`; }
    }
    if (joint && box) ctx.connect.sync(boxToScreen(cam, box), joint);
    if (!bar.hidden) placeTools();
  }

  function placeTools() {
    if (bar.dataset.pinned !== undefined) { bar.style.transform = `translate(${Math.max(8, Math.round((camera.size.w - barSize.w) / 2))}px, ${camera.pad.top - 4}px)`; bar.style.visibility = calm ? '' : 'hidden'; return; }
    // Another app's window fills its card, and nothing of the board can lie over it. There the toolbar goes into the head of the card.
    const room = box && ctx.selection.size === 1 && ctx.apps?.headRoom([...ctx.selection][0]); const s = room && boxToScreen(camera.cam, box); const wide = Boolean(room && s.w >= 600); const fits = wide && s.y > camera.pad.top - 20 && s.x + s.w < camera.size.w && s.x + s.w > 500;
    if (('head' in bar.dataset) !== fits) { if (fits) bar.dataset.head = ''; else delete bar.dataset.head; barSize = { w: bar.offsetWidth, h: bar.offsetHeight }; }
    const at = box && calm && !camera.flying && (fits || !wide) ? fits ? { x: Math.round(s.x + s.w - room.right - barSize.w), y: Math.round(s.y + (room.h - barSize.h) / 2) } : placeBar(boxToScreen(camera.cam, box), barSize, { w: camera.size.w, h: camera.size.h, top: camera.pad.top - 6, left: camera.pad.left - 6, right: camera.pad.right - 16, bottom: camera.pad.bottom - 14 }, joint ? { above: CLEARANCE, beside: CLEARANCE } : undefined) : null;
    bar.style.visibility = at ? '' : 'hidden';
    if (at) bar.style.transform = `translate(${at.x}px, ${at.y}px)`;
  }

  /* ---- The toolbar ---- */
  const divider = () => { const el = make('span', 'bar-divider'); el.setAttribute('aria-hidden', 'true'); return el; };
  function swatches(kind, current, onPick) {
    const names = kind === 'note' ? NOTE_COLORS : MARK_COLORS;
    const set = make('div', 'swatches'); set.setAttribute('role', 'group'); set.setAttribute('aria-label', 'Colour');
    for (const color of Object.keys(names).filter((c) => COLORS.includes(c))) {
      const button = make('button', `swatch swatch--${kind}`); button.type = 'button'; button.dataset.color = color;
      button.setAttribute('aria-pressed', String(current === color));
      const chip = make('span', 'swatch-chip'); button.append(chip, make('span', 'swatch-name', names[color]));
      button.addEventListener('click', () => onPick(color));
      set.append(button);
    }
    return set;
  }
  function action(iconName, text, run, className = 'bar-action') { const button = labelled(className, iconName, text); button.addEventListener('click', run); return button; }

  const canFollow = (it) => (isLive(it) ? 'stop' : it?.feeds?.some(canBeLive) ? 'start' : null);

  function renderBar(views, it, writing) {
    const pen = ctx.tool === 'pen';
    const items = views.map((view) => ctx.items.item(view.id));
    const colored = items.length && items.every((i) => COLORED.has(i.type)) ? (items.every((i) => i.type === 'note') ? 'note' : 'mark') : null;
    const colors = [...new Set(items.map((i) => i.color || (i.type === 'note' ? 'amber' : 'ink')))];
    const far = camera.cam.z < 0.7;
    const key = pen ? `pen ${ctx.ink.mark}` : !views.length || writing ? '' : JSON.stringify([items.length, items.map((i) => i.type).filter((t, i, all) => all.indexOf(t) === i), colored, colors, it?.size, it?.style, far && it?.type === 'visual', canFollow(it), it?.id]);
    if (key && !pen) bar.setAttribute('aria-label', items.length > 1 ? `${items.length} selected items` : ctx.items.nameOf(it));
    if (key === barKey) return;
    barKey = key;
    const held = bar.contains(document.activeElement) ? document.activeElement.textContent : null;
    if (!key) { bar.hidden = true; bar.replaceChildren(); return; }
    const parts = [];
    if (pen) {
      parts.push(swatches('mark', ctx.ink.mark, (color) => { ctx.ink.mark = color; renderBar([], null, false); }), divider(), action('check', 'Done drawing', () => ctx.setTool('select')));
      bar.setAttribute('aria-label', 'Pen'); bar.dataset.pinned = '';
    } else {
      delete bar.dataset.pinned; delete bar.dataset.head;
      if (colored) parts.push(swatches(colored, colors.length === 1 ? colors[0] : null, (color) => ctx.recolor(color)), divider());
      if (it?.type === 'text') {
        const at = TEXT_SIZES.indexOf(it.size || 'm');
        const smaller = action('minus', 'Smaller', () => ctx.resizeText(TEXT_SIZES[at - 1])); smaller.disabled = at <= 0;
        const bigger = action('plus', 'Bigger', () => ctx.resizeText(TEXT_SIZES[at + 1])); bigger.disabled = at >= TEXT_SIZES.length - 1;
        parts.push(smaller, bigger, divider());
      }
      if (it?.type === 'visual' && far) parts.push(action('pencil', 'Change', () => ctx.onChange?.(ctx.items.saved(it.id))), divider());
      const follow = canFollow(it); // Close by, a live drawing has Stop checking in its own head.
      if (follow === 'start') parts.push(action('play', 'Keep checking', () => ctx.keepChecking(it.id, true)), divider()); else if (follow && far) parts.push(action('pause', 'Stop checking', () => ctx.keepChecking(it.id, false)), divider());
      parts.push(action('copy', 'Copy', () => ctx.duplicate()), action('bring-to-front', 'Bring forward', () => ctx.bringForward()), action('trash-2', 'Remove', () => ctx.removeSelected()));
    }
    bar.replaceChildren(...parts);
    bar.hidden = false;
    barSize = { w: bar.offsetWidth, h: bar.offsetHeight };
    // Keyboard use: the button just pressed keeps the focus after the toolbar redraws.
    if (held) ([...bar.querySelectorAll('button')].find((b) => b.textContent === held && !b.disabled) || bar.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
    placeTools();
  }

  /** An equal gap: a line across it with a tick at each end. */
  function spacing(cam, g) {
    const a = toScreen(cam, g.axis === 'x' ? { x: g.from, y: g.at } : { x: g.at, y: g.from }); const b = toScreen(cam, g.axis === 'x' ? { x: g.to, y: g.at } : { x: g.at, y: g.to });
    const [ax, ay, bx, by] = [a.x, a.y, b.x, b.y].map((v) => Math.round(v) + 0.5);
    return g.axis === 'x' ? `M${ax} ${ay}H${bx}M${ax} ${ay - 5}v10M${bx} ${ay - 5}v10` : `M${ax} ${ay}V${by}M${ax - 5} ${ay}h10M${ax - 5} ${by}h10`;
  }
  function showGuides(list) {
    const { cam } = camera; let d = '';
    for (const g of list) {
      if (g.gap) { d += spacing(cam, g); continue; }
      const a = toScreen(cam, g.axis === 'x' ? { x: g.at, y: g.from } : { x: g.from, y: g.at }); const b = toScreen(cam, g.axis === 'x' ? { x: g.at, y: g.to } : { x: g.to, y: g.at });
      d += `M${Math.round(a.x) + 0.5} ${Math.round(a.y) + 0.5}L${Math.round(b.x) + 0.5} ${Math.round(b.y) + 0.5}`;
    }
    guidePath.setAttribute('d', d);
  }
  function showMarquee(rect) {
    marquee.hidden = !rect; if (!rect) return;
    const s = boxToScreen(camera.cam, rect);
    marquee.style.transform = `translate(${s.x}px, ${s.y}px)`; marquee.style.width = `${s.w}px`; marquee.style.height = `${s.h}px`;
  }
  /** Handles and the toolbar step aside while something is dragged. */
  function setCalm(on) { if (calm === on) return; calm = on; ctx.root.classList.toggle('is-dragging', !on); if (on) update(); else if (!bar.hidden) placeTools(); }

  return { update, sync, showGuides, showMarquee, setCalm, bar };
}
