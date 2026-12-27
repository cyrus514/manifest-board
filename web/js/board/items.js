// Draws the items. Each item keeps one element for life: it is updated in place, never rebuilt or moved in the DOM,
// because moving an iframe in the DOM reloads it. Stacking is z-index only.
import { isDrawn } from '../shared/ops.js';
import { boxFrom, contains, curveAt, curveBox, curvePoints, holds, inflate, inkBox, inkLine, inkOutline, insideOutline, lineTouches, roughArrow, roughOutline, routeArrow, seedOf, solidOutline, touches } from './geometry.js';

const SVG = 'http://www.w3.org/2000/svg';
export const KIND = { session: 'session', agent: 'agent', note: 'note', text: 'text', arrow: 'arrow', ink: 'pen stroke', visual: 'visual', image: 'picture', video: 'video', app: 'app', frame: 'frame' };
export const kindOf = (item) => (item.type === 'shape' ? { rect: 'box', ellipse: 'ellipse', diamond: 'diamond' }[item.shape] : KIND[item.type]);
export const MIN_SIZE = { session: [300, 200], agent: [220, 120], note: [120, 72], text: [48, 24], shape: [48, 36], visual: [300, 220], image: [48, 48], video: [320, 223], app: [320, 240], frame: [160, 120], ink: [4, 4], arrow: [0, 0] };
export const TEXT_FIELD = { note: 'text', text: 'text', shape: 'text', arrow: 'label', frame: 'title', visual: 'title', video: 'title', app: 'title' };
const Z = { frame: 1, item: 3000, draft: 6000 };
const SHAPE_ROOM = { rect: 1, ellipse: 0.72, diamond: 0.5 };

export function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}
export function draw(tag, className) {
  const el = document.createElementNS(SVG, tag);
  if (className) el.setAttribute('class', className);
  return el;
}
const setText = (el, text) => { if (el.textContent !== text) el.textContent = text; };
const setAttr = (el, name, value) => { if (el.getAttribute(name) !== String(value)) el.setAttribute(name, value); };
const short = (text) => { const line = String(text || '').replace(/\s+/g, ' ').trim(); return line.length > 80 ? `${line.slice(0, 77)}...` : line; };

export function createItems(ctx) {
  const views = new Map();
  const arrowsAt = new Map();
  const { layer } = ctx;

  /* ---- Reading an item: the saved one, or a draft not saved yet, with the live preview of a drag on top ---- */
  function saved(id) { return ctx.drafts.get(id) || ctx.client.board.items[id] || null; }
  function item(id) { const base = saved(id); const preview = ctx.previews.get(id); return base && preview ? { ...base, ...preview } : base; }

  function titleOf(it) {
    if (it.type === 'session') { const s = ctx.client.session(it.sessionId); return short(s ? s.title || s.lastPrompt || s.project : 'Session'); }
    if (it.type === 'arrow') {
      const name = (end) => { const t = end.id && saved(end.id); return t ? (t.n ? String(t.n) : kindOf(t)) : 'a point'; };
      return `from ${name(it.from)} to ${name(it.to)}${it.label ? `, ${short(it.label)}` : ''}`;
    }
    return short(it.text || it.title || it.label || '');
  }
  function nameOf(it) { const title = titleOf(it); return `${it.n ? `${it.n}, ` : ''}${kindOf(it)}${title ? `${it.type === 'arrow' ? ' ' : ', '}${title}` : ''}`; }

  /* ---- One painter per type: build once, paint on every change ---- */
  const hand = (view, className) => { const el = make('div', `hand ${className}`); el.dataset.words = ''; view.words = el; return el; };
  const words = (view, text) => { if (!view.editing) setText(view.words, text || ''); };
  const art = (view, ...parts) => {
    const svg = draw('svg', 'item-art'); svg.setAttribute('aria-hidden', 'true');
    for (const part of parts) { view[part] = draw('path', `art-${part}`); svg.append(view[part]); }
    return svg;
  };

  const PAINT = {
    note: {
      build(view) { view.body.append(hand(view, 'note-words')); view.words.dataset.empty = 'Type a note'; },
      paint(view, it) { view.el.dataset.color = it.color || 'amber'; words(view, it.text); },
      needs: (view) => view.words.offsetHeight,
    },
    text: {
      build(view) { view.body.append(hand(view, 'text-words')); view.words.dataset.empty = 'Type here'; },
      paint(view, it) { view.el.dataset.color = it.color || 'ink'; view.el.dataset.size = it.size || 'm'; words(view, it.text); },
      needs: (view) => view.words.offsetHeight,
    },
    shape: {
      build(view) { view.body.append(art(view, 'fill', 'line'), hand(view, 'shape-words')); },
      paint(view, it) { view.el.dataset.color = it.color || 'ink'; view.el.dataset.shape = it.shape; words(view, it.text); },
      size(view, w, h, it) { view.fill.setAttribute('d', solidOutline(it.shape, w, h)); view.line.setAttribute('d', roughOutline(it.shape, w, h, view.seed)); },
      needs: (view, it) => Math.ceil(view.words.offsetHeight / SHAPE_ROOM[it.shape]) + 16,
    },
    frame: {
      build(view) {
        view.body.append(art(view, 'hit', 'line'));
        view.tab = make('div', 'frame-tab');
        view.tab.append(view.plate, hand(view, 'frame-title')); view.words.dataset.empty = 'Name this frame';
        view.body.append(view.tab);
      },
      paint(view, it) { view.el.dataset.color = it.color || 'ink'; words(view, it.title || (view.editing ? '' : 'Frame')); },
      size(view, w, h) { view.hit.setAttribute('d', solidOutline('rect', w, h)); view.line.setAttribute('d', roughOutline('rect', w, h, view.seed, { passes: 1 })); },
    },
    image: {
      build(view) {
        view.picture = make('img', 'image-picture'); view.picture.draggable = false; view.picture.alt = '';
        view.missing = make('p', 'image-missing', 'This picture is no longer on disk. You can remove it.'); view.missing.hidden = true;
        view.picture.onerror = () => { view.missing.hidden = false; view.picture.hidden = true; };
        view.body.append(view.picture, view.missing);
      },
      paint(view, it) { const src = `/assets/${it.assetId}`; if (view.src !== src) { view.src = src; view.picture.hidden = false; view.missing.hidden = true; view.picture.src = src; } },
    },
    ink: {
      build(view) { view.body.append(art(view, 'hit', 'halo', 'mark')); },
      paint(view, it) {
        view.el.dataset.color = it.color || 'ink';
        if (view.points === it.points && view.width === it.width) return;
        view.points = it.points; view.width = it.width; view.drawn = null;
      },
      size(view, w, h, it) {
        const x = view.box.x - it.x; const y = view.box.y - it.y;
        const points = it.points.map((p) => [p[0] - x, p[1] - y]);
        const line = inkLine(points);
        view.mark.setAttribute('d', inkOutline(points, it.width || 4)); view.hit.setAttribute('d', line); view.halo.setAttribute('d', line);
        view.halo.style.strokeWidth = `${(it.width || 4) + 8}px`;
      },
    },
    arrow: {
      build(view) {
        view.body.append(art(view, 'hit', 'halo', 'line', 'head'));
        view.tag = make('div', 'arrow-tag'); view.tag.append(hand(view, 'arrow-words')); view.words.dataset.empty = 'Label';
        view.body.append(view.tag);
      },
      paint(view, it) { view.el.dataset.color = it.color || 'ink'; view.el.dataset.line = it.style || 'solid'; words(view, it.label); view.tag.hidden = !it.label && !view.editing; },
    },
    visual: { size: (view, w, h) => view.el.style.setProperty('--h', h), build: (view) => ctx.visuals.build(view), paint: (view, it) => { words(view, it.title || 'Visual'); ctx.visuals.paint(view, it); } },
    video: { size: (view, w, h) => view.el.style.setProperty('--h', h), build: (view) => ctx.videos.build(view), paint: (view, it) => ctx.videos.paint(view, it), drop: (view) => ctx.videos.drop(view) },
    app: { size: (view, w, h) => { view.el.style.setProperty('--h', h); ctx.apps.lay(); }, build: (view) => ctx.apps.build(view), paint: (view, it) => ctx.apps.paint(view, it), drop: (view) => ctx.apps.drop(view) },
  };
  for (const type of ['session', 'agent']) {
    PAINT[type] = {
      build(view, it) {
        const renderer = ctx.renderers?.[type];
        if (!renderer) { view.body.append(make('p', 'image-missing', 'This card cannot be shown.')); return; }
        renderer.mount(view.body, it);
        // The card draws its own plate; the board only steps in when it does not.
        if (view.body.querySelector('.num-plate')) view.plate.remove();
      },
      paint(view, it) { if (view.painted) ctx.renderers?.[type]?.update(view.body, it); },
      drop(view) { ctx.renderers?.[type]?.unmount?.(view.body); },
    };
  }

  /* ---- Elements ---- */
  function build(it) {
    const el = make('div', `item item--${it.type}`);
    el.dataset.id = it.id; el.tabIndex = -1;
    el.setAttribute('role', ['ink', 'image', 'arrow'].includes(it.type) ? 'img' : 'group');
    const view = { id: it.id, type: it.type, el, body: make('div', 'item-body'), plate: make('span', 'num-plate item-plate'), seed: seedOf(it.id), box: { x: 0, y: 0, w: 0, h: 0 }, needs: 0, near: null, z: 0 };
    if (!['session', 'agent', 'visual', 'video', 'app'].includes(it.type)) view.plate.classList.add('num-plate--small');
    view.plate.setAttribute('aria-hidden', 'true');
    el.append(view.body);
    if (it.n || !['arrow', 'ink'].includes(it.type)) el.append(view.plate);
    PAINT[it.type].build(view, it);
    views.set(it.id, view);
    layer.append(el);
    return view;
  }

  /** Bring one item's element up to date with its data. Heights that depend on text are read later, all at once. */
  function paint(id) {
    const it = item(id);
    if (!it) { drop(id); return null; }
    if (!isDrawn(it.type)) return null; // a saved view has a box and a name but nothing to see
    let view = views.get(id);
    if (view && view.type !== it.type) { drop(id); view = null; }
    if (!view) view = build(it);
    PAINT[it.type].paint(view, it);
    view.painted = true;
    if (view.type === 'arrow') link(view, it);
    setText(view.plate, it.n ? String(it.n) : '');
    setAttr(view.el, 'aria-label', nameOf(it));
    place(view, it);
    if (PAINT[it.type].needs) unmeasured.add(view);
    return view;
  }

  const unmeasured = new Set();
  /** Notes, text and labels grow to fit their words. Reads every height first, then writes. Returns the ids that changed. */
  function measure() {
    const list = [...unmeasured].filter((view) => views.get(view.id) === view); unmeasured.clear();
    const needs = list.map((view) => { const it = item(view.id); return it && !(view.type === 'shape' && !view.words.textContent) ? PAINT[view.type].needs(view, it) : 0; });
    const changed = [];
    list.forEach((view, i) => { if (view.needs === needs[i]) return; view.needs = needs[i]; place(view); changed.push(view.id); });
    return changed;
  }
  function measureAll() { for (const view of views.values()) if (PAINT[view.type].needs) unmeasured.add(view); reroute(measure()); }

  function place(view, it = item(view.id)) {
    if (!it) return;
    if (view.type === 'arrow') { route(view, it); return; }
    const fit = view.fit?.(it); // the card of another app's window has that window's size
    const box = view.type === 'ink' ? inkBox(it) : { x: it.x, y: it.y, w: fit?.w || it.w, h: fit?.h || (view.type === 'text' ? view.needs || it.h : Math.max(it.h, view.needs)) };
    const old = view.box; view.box = box;
    if (old.x !== box.x || old.y !== box.y || !view.placed) view.el.style.transform = `translate(${box.x}px, ${box.y}px)`;
    if (old.w !== box.w || old.h !== box.h || !view.placed) { view.el.style.width = `${box.w}px`; view.el.style.height = `${box.h}px`; view.drawn = null; }
    view.placed = true;
    const drawn = `${box.w} ${box.h} ${it.shape || ''}`;
    if (view.drawn !== drawn) { view.drawn = drawn; PAINT[view.type].size?.(view, box.w, box.h, it); }
  }

  function drop(id) {
    const view = views.get(id);
    if (!view) return;
    PAINT[view.type].drop?.(view);
    if (view.type === 'visual') ctx.visuals.drop(view);
    if (view.type === 'arrow') unlink(view);
    view.el.remove();
    views.delete(id);
  }

  /* ---- Arrows follow their items ---- */
  function unlink(view) { for (const end of view.ends || []) arrowsAt.get(end)?.delete(view.id); view.ends = []; }
  function link(view, it) {
    const ends = [it.from.id, it.to.id].filter(Boolean);
    if (view.ends && ends.join() === view.ends.join()) return;
    unlink(view); view.ends = ends;
    for (const end of ends) { if (!arrowsAt.has(end)) arrowsAt.set(end, new Set()); arrowsAt.get(end).add(view.id); }
  }
  function endOf(end) {
    const target = end.id && item(end.id);
    if (!target) return { x: end.x || 0, y: end.y || 0 };
    const view = views.get(end.id);
    return { box: view && view.placed ? view.box : { x: target.x, y: target.y, w: target.w, h: target.h }, shape: target.type === 'shape' ? target.shape : 'rect' };
  }
  function laneOf(view, it) {
    if (!it.from.id || !it.to.id) return 0;
    let lane = 0;
    for (const id of arrowsAt.get(it.from.id) || []) { if (id === view.id) return lane; const other = item(id); if (other && other.from.id === it.from.id && other.to.id === it.to.id) lane += 1; }
    return lane;
  }
  function route(view, it) {
    const from = endOf(it.from); const to = endOf(it.to);
    const lane = laneOf(view, it);
    const key = JSON.stringify([from, to, lane, it.style]);
    if (view.key === key) return;
    view.key = key;
    view.curve = routeArrow(from, to, { lane });
    const box = curveBox(view.curve); view.box = box; view.placed = true;
    const { style } = view.el;
    style.transform = `translate(${box.x}px, ${box.y}px)`; style.width = `${box.w}px`; style.height = `${box.h}px`;
    const marks = roughArrow(view.curve, view.seed, { dashed: it.style === 'dashed', origin: box });
    view.line.setAttribute('d', marks.shaft); view.head.setAttribute('d', marks.head); view.hit.setAttribute('d', marks.hit); view.halo.setAttribute('d', marks.hit);
    const middle = curveAt(view.curve, 0.5);
    view.tag.style.transform = `translate(${middle.x - box.x}px, ${middle.y - box.y}px) translate(-50%, -50%)`;
  }
  function arrowsOf(ids) { const out = new Set(); for (const id of ids) for (const arrow of arrowsAt.get(id) || []) out.add(arrow); return out; }
  function reroute(ids) { for (const id of arrowsOf(ids)) { const view = views.get(id); if (view) place(view); } }

  /* ---- Order ---- */
  function stack() {
    ctx.client.board.order.forEach((id, i) => {
      const view = views.get(id); if (!view) return;
      const z = (view.type === 'frame' ? Z.frame : Z.item) + i;
      if (view.z !== z) { view.z = z; view.el.style.zIndex = z; }
    });
    let i = 0;
    for (const id of ctx.drafts.keys()) { const view = views.get(id); if (view) { view.z = (view.type === 'frame' ? Z.frame : Z.draft) + i; view.el.style.zIndex = view.z; i += 1; } }
  }

  /* ---- What is far from the view is not drawn. Its element, and any iframe in it, stays alive. ---- */
  function cull(viewport) {
    const reach = inflate(viewport, Math.max(viewport.w, viewport.h) * 0.6);
    for (const view of views.values()) {
      const near = view.editing || touches(reach, view.box);
      if (near === view.near) continue;
      view.near = near; view.el.classList.toggle('is-off', !near);
      if (view.type === 'visual') ctx.visuals.near(view, near);
    }
  }

  /* ---- Finding things without asking the page to lay out ---- */
  const shapeOf = (it) => (it.type === 'shape' ? it.shape : 'rect');
  /** The topmost item under a world point that an arrow can hold on to. */
  function targetAt(p, skip) {
    let best = null;
    for (const view of views.values()) {
      if (view.type === 'arrow' || view.type === 'ink' || view.id === skip || !holds(inflate(view.box, 10), p)) continue;
      const it = item(view.id); if (!it || !insideOutline(shapeOf(it), view.box, p, 10)) continue;
      if (view.type === 'frame' && holds(inflate(view.box, -24), p)) continue;
      if (!best || view.z > best.z) best = view;
    }
    return best ? best.id : null;
  }
  /** Ids a marquee touches. A frame counts only when the marquee holds all of it, so its inside can still be swept. */
  function within(box) {
    const out = [];
    for (const view of views.values()) {
      if (ctx.drafts.has(view.id) || !touches(box, inflate(view.box, 1))) continue;
      if (view.type === 'frame' && !contains(box, view.box)) continue;
      if (view.type === 'arrow' && !lineTouches(curvePoints(view.curve), box)) continue;
      if (view.type === 'ink') { const it = item(view.id); if (!lineTouches(it.points.map(([x, y]) => ({ x: x + it.x, y: y + it.y })), box)) continue; }
      out.push(view.id);
    }
    return out;
  }
  /** What sits inside a frame: anything whose middle is in it and that is not itself bigger. */
  function inFrame(frameId) {
    const frame = views.get(frameId); if (!frame) return [];
    const out = [];
    for (const view of views.values()) {
      if (view.id === frameId || view.type === 'arrow') continue;
      const c = { x: view.box.x + view.box.w / 2, y: view.box.y + view.box.h / 2 };
      if (!holds(frame.box, c)) continue;
      if (view.type === 'frame' && !contains(inflate(frame.box, 4), view.box)) continue;
      out.push(view.id);
    }
    return out;
  }
  const boxOf = (id) => views.get(id)?.box || null;

  return { views, item, saved, nameOf, titleOf, paint, drop, place, measure, measureAll, unmeasured, reroute, arrowsOf, stack, cull, targetAt, within, inFrame, boxOf, boxFrom };
}
