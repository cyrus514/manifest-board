// The camera: one transform on one layer. It never reads layout while it moves.
import { FAR_SCALE, MAX_SCALE, MIN_SCALE, clamp, fitCamera, nextStep, tweenCamera, zoomAt } from './geometry.js';

const KEY = 'manifest.camera';
const MOVE_MS = 220;
const DOT = 24;
// Room for the glass that floats over the board: the tools along the top, undo and zoom at the left, the command bar
// with its answer along the bottom, and the side panel while it is open.
const EDGE = { top: 96, left: 88, right: 24, bottom: 140 };

export function createCamera({ root, layer, grid, pattern, onFrame, onSettle, isBusy }) {
  const cam = { x: 0, y: 0, z: 1 };
  const size = { left: 0, top: 0, w: 1, h: 1 };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let queued = 0; let settle = 0; let flight = null; let shownScale = 0; let moved = false; let placed = false;

  function measure() {
    const box = root.getBoundingClientRect();
    size.left = box.left; size.top = box.top; size.w = box.width; size.h = box.height;
  }
  const pad = { ...EDGE };
  const host = root.closest('.stage'); const panel = document.getElementById('panel'); const bars = host?.querySelector('.top');
  function clearance() {
    // In a narrow window the tools take a second row.
    pad.top = Math.max(EDGE.top, bars ? bars.offsetTop + bars.offsetHeight + 24 : 0);
    const covered = host?.classList.contains('has-panel') && panel ? panel.offsetWidth : 0;
    // A panel as wide as the window hides the board anyway, so it does not count.
    pad.right = EDGE.right + (covered && covered < size.w * 0.6 ? covered + 16 : 0);
  }
  new ResizeObserver(() => { measure(); clearance(); queue(); }).observe(root);
  if (host) new MutationObserver(() => { clearance(); queue(); }).observe(host, { attributes: true, attributeFilter: ['class'] });
  measure(); clearance();

  function queue() { if (!queued) queued = requestAnimationFrame(frame); }

  function frame(time) {
    queued = 0;
    if (flight) {
      if (flight.start === null) flight.start = time;
      const t = clamp((time - flight.start) / MOVE_MS, 0, 1);
      Object.assign(cam, tweenCamera(flight.from, flight.to, 1 - (1 - t) ** 3));
      if (t >= 1) flight = null; else queue();
    }
    layer.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
    drawGrid();
    if (cam.z !== shownScale) {
      shownScale = cam.z;
      root.style.setProperty('--scale', cam.z.toFixed(4));
      const far = cam.z < FAR_SCALE;
      if (root.hasAttribute('data-far') !== far) root.toggleAttribute('data-far', far);
    }
    if (!moved) { moved = true; layer.classList.add('is-moving'); }
    clearTimeout(settle); settle = setTimeout(rest, 140);
    onFrame();
  }

  function rest() {
    if (flight) return;
    moved = false; layer.classList.remove('is-moving');
    if (placed) try { localStorage.setItem(KEY, JSON.stringify({ x: Math.round(cam.x), y: Math.round(cam.y), z: Number(cam.z.toFixed(4)) })); } catch { /* private window: the camera is just not remembered */ }
    onSettle();
  }

  // The dots are one sheet, a cell larger than the view, slid by less than a cell. Far out they would turn to noise, so they fade.
  let gridScale = 0;
  function drawGrid() {
    const step = cam.z < 0.75 ? DOT * 2 : DOT; const cell = step * cam.z;
    if (gridScale !== cam.z) {
      gridScale = cam.z;
      pattern.setAttribute('width', cell); pattern.setAttribute('height', cell);
      const dot = pattern.firstElementChild; const r = clamp(cam.z, 0.9, 1.8);
      dot.setAttribute('cx', cell / 2); dot.setAttribute('cy', cell / 2); dot.setAttribute('r', r);
      grid.style.opacity = clamp((cam.z - 0.22) / 0.3, 0, 1).toFixed(2);
    }
    const slide = (v) => ((v % cell) + cell) % cell;
    grid.style.transform = `translate(${slide(cam.x) - cell}px, ${slide(cam.y) - cell}px)`;
  }

  function jump(next) { flight = null; placed = true; Object.assign(cam, { x: next.x, y: next.y, z: clamp(next.z, MIN_SCALE, MAX_SCALE) }); queue(); }
  function fly(next) {
    if (isBusy()) return false;
    placed = true;
    if (reduced.matches || document.hidden) { jump(next); return true; }
    flight = { from: { ...cam }, to: next, start: null }; queue(); return true;
  }

  const middle = () => ({ x: (size.w - pad.right + pad.left) / 2, y: (size.h - pad.bottom + pad.top) / 2 });
  return {
    cam, size, pad, middle, measure, jump, fly, queue,
    get flying() { return Boolean(flight); },
    /** The camera as it will be once a running move ends, so quick presses add up. */
    get aim() { return flight ? flight.to : { ...cam }; },
    pan(dx, dy) { jump({ x: cam.x + dx, y: cam.y + dy, z: cam.z }); },
    zoom(point, scale) { jump(zoomAt(cam, point, scale)); },
    step(direction) { const from = flight ? flight.to : { ...cam }; fly(zoomAt(from, middle(), nextStep(from.z, direction))); },
    zoomTo(scale) { const from = flight ? flight.to : { ...cam }; const to = zoomAt(from, middle(), scale); fly({ x: Math.round(to.x), y: Math.round(to.y), z: to.z }); },
    fit(bounds, maxScale, instant, room = pad) { const to = fitCamera(bounds, size, room, maxScale); if (instant) jump(to); else fly(to); },
    point: (event) => ({ x: event.clientX - size.left, y: event.clientY - size.top }),
    world: (event) => ({ x: (event.clientX - size.left - cam.x) / cam.z, y: (event.clientY - size.top - cam.y) / cam.z }),
    viewport: () => ({ x: -cam.x / cam.z, y: -cam.y / cam.z, w: size.w / cam.z, h: size.h / cam.z, scale: cam.z }),
    /** The part of the world nothing covers. */
    clear: () => ({ x: (pad.left - cam.x) / cam.z, y: (pad.top - cam.y) / cam.z, w: (size.w - pad.left - pad.right) / cam.z, h: (size.h - pad.top - pad.bottom) / cam.z }),
    remembered() { try { const c = JSON.parse(localStorage.getItem(KEY)); return c && [c.x, c.y, c.z].every(Number.isFinite) ? { ...c, z: clamp(c.z, MIN_SCALE, MAX_SCALE) } : null; } catch { return null; } },
  };
}
