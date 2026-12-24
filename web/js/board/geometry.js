// The board's geometry. Pure functions, no DOM: the page draws with them and node:test checks them.

export const MIN_SCALE = 0.1;
export const MAX_SCALE = 4;
export const FAR_SCALE = 0.45;
const STEPS = [0.1, 0.15, 0.25, 0.35, 0.5, 0.65, 0.8, 1, 1.25, 1.5, 2, 3, 4];

export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r1 = (v) => Math.round(v * 10) / 10;

/* ---- Boxes ---- */
export const centreOf = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });
export const inflate = (b, by) => ({ x: b.x - by, y: b.y - by, w: b.w + by * 2, h: b.h + by * 2 });
export const touches = (a, b) => a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
export const contains = (outer, inner) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;
export const holds = (b, p) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;
export const boxFrom = (a, b) => ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) });

export function union(boxes) {
  if (!boxes.length) return null;
  let x1 = Infinity; let y1 = Infinity; let x2 = -Infinity; let y2 = -Infinity;
  for (const b of boxes) { x1 = Math.min(x1, b.x); y1 = Math.min(y1, b.y); x2 = Math.max(x2, b.x + b.w); y2 = Math.max(y2, b.y + b.h); }
  return { x: x1, y: y1, w: x2 - x1, h: y2 - y1 };
}

/* ---- Camera: screen = world * z + (x, y) ---- */
export const toWorld = (cam, p) => ({ x: (p.x - cam.x) / cam.z, y: (p.y - cam.y) / cam.z });
export const toScreen = (cam, p) => ({ x: p.x * cam.z + cam.x, y: p.y * cam.z + cam.y });
export const boxToScreen = (cam, b) => ({ x: b.x * cam.z + cam.x, y: b.y * cam.z + cam.y, w: b.w * cam.z, h: b.h * cam.z });

/** Change the scale and keep the world point under `p` (screen) exactly where it is. */
export function zoomAt(cam, p, scale) {
  const z = clamp(scale, MIN_SCALE, MAX_SCALE);
  const k = z / cam.z;
  return { x: p.x - (p.x - cam.x) * k, y: p.y - (p.y - cam.y) * k, z };
}

export function nextStep(scale, direction) {
  if (direction > 0) return STEPS.find((s) => s > scale * 1.01) || MAX_SCALE;
  return [...STEPS].reverse().find((s) => s < scale * 0.99) || MIN_SCALE;
}

/** The camera that shows `bounds` in the part of the view that nothing covers. */
export function fitCamera(bounds, view, pad, maxScale = 1) {
  const w = Math.max(40, view.w - pad.left - pad.right);
  const h = Math.max(40, view.h - pad.top - pad.bottom);
  const z = clamp(Math.min(w / Math.max(1, bounds.w), h / Math.max(1, bounds.h)), MIN_SCALE, maxScale);
  return { x: Math.round(pad.left + (w - bounds.w * z) / 2 - bounds.x * z), y: Math.round(pad.top + (h - bounds.h * z) / 2 - bounds.y * z), z };
}

/** Was this box saved from the whole view? Then it has the view's own proportions and can come back exactly. */
export const isWholeView = (box, view) => Math.abs((box.w * view.h) / (box.h * view.w) - 1) < 0.01;

/** Between two cameras. Zooms about the one point both share, so the move reads as a straight push in or out. */
export function tweenCamera(a, b, t) {
  if (t <= 0) return a;
  if (t >= 1) return b;
  if (Math.abs(a.z - b.z) < 1e-4) return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: b.z };
  const z = a.z * (b.z / a.z) ** t;
  const p = { x: (b.x - a.x) / (a.z - b.z), y: (b.y - a.y) / (a.z - b.z) };
  return { x: a.x + p.x * (a.z - z), y: a.y + p.y * (a.z - z), z };
}

/* ---- A steady hand: roughness seeded by the item's id ---- */
export function seedOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
export function randomFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const wobble = (rand, by) => (rand() * 2 - 1) * by;

// Every helper below draws the same count of random numbers whatever the size, so a shape keeps its hand while it is resized.
function roughLine(rand, x1, y1, x2, y2, amount) {
  const dx = x2 - x1; const dy = y2 - y1; const length = Math.hypot(dx, dy) || 1;
  const a = Math.min(amount, length / 14);
  const bow = wobble(rand, Math.min(3.2, length / 80));
  const nx = (-dy / length) * bow; const ny = (dx / length) * bow;
  const t = 0.22 + rand() * 0.2;
  const p = [x1 + wobble(rand, a), y1 + wobble(rand, a), x1 + dx * t + nx + wobble(rand, a / 2), y1 + dy * t + ny + wobble(rand, a / 2), x1 + dx * (t + 0.38) + nx + wobble(rand, a / 2), y1 + dy * (t + 0.38) + ny + wobble(rand, a / 2), x2 + wobble(rand, a), y2 + wobble(rand, a)].map(r1);
  return `M${p[0]} ${p[1]}C${p[2]} ${p[3]} ${p[4]} ${p[5]} ${p[6]} ${p[7]}`;
}

function smoothThrough(points) {
  let d = `M${r1(points[0].x)} ${r1(points[0].y)}`;
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i]; const p1 = points[i]; const p2 = points[i + 1]; const p3 = points[i + 2] || p2;
    d += `C${r1(p1.x + (p2.x - p0.x) / 6)} ${r1(p1.y + (p2.y - p0.y) / 6)} ${r1(p2.x - (p3.x - p1.x) / 6)} ${r1(p2.y - (p3.y - p1.y) / 6)} ${r1(p2.x)} ${r1(p2.y)}`;
  }
  return d;
}

function corners(shape, w, h) {
  return shape === 'diamond' ? [[w / 2, 0], [w, h / 2], [w / 2, h], [0, h / 2]] : [[0, 0], [w, 0], [w, h], [0, h]];
}

/** A hand-drawn outline for a shape at 0,0. Two passes of the pen, like a person going over the line. */
export function roughOutline(shape, w, h, seed, { passes = 2, amount = 2 } = {}) {
  const rand = randomFrom(seed);
  let d = '';
  for (let pass = 0; pass < passes; pass += 1) {
    const a = pass ? amount * 0.65 : amount;
    if (shape === 'ellipse') {
      const turns = 12; const start = -Math.PI / 2 + wobble(rand, 0.6); const points = [];
      for (let i = 0; i <= turns + 1; i += 1) {
        const angle = start + (i * Math.PI * 2) / turns; const drift = i > turns ? a * 0.8 : 0;
        points.push({ x: w / 2 + (w / 2 + wobble(rand, a * 0.8) + drift) * Math.cos(angle), y: h / 2 + (h / 2 + wobble(rand, a * 0.8) + drift) * Math.sin(angle) });
      }
      d += smoothThrough(points);
    } else {
      const c = corners(shape, w, h);
      for (let i = 0; i < 4; i += 1) { const [x1, y1] = c[i]; const [x2, y2] = c[(i + 1) % 4]; d += roughLine(rand, x1, y1, x2, y2, a); }
    }
  }
  return d;
}

/** The plain closed shape, for its fill and for pointing at it. */
export function solidOutline(shape, w, h) {
  if (shape === 'ellipse') return `M0 ${r1(h / 2)}a${r1(w / 2)} ${r1(h / 2)} 0 1 0 ${r1(w)} 0a${r1(w / 2)} ${r1(h / 2)} 0 1 0 ${r1(-w)} 0z`;
  return `M${corners(shape, w, h).map(([x, y]) => `${r1(x)} ${r1(y)}`).join('L')}z`;
}

/* ---- Arrows ---- */
export function insideOutline(shape, box, p, grow = 0) {
  const c = centreOf(box); const dx = Math.abs(p.x - c.x); const dy = Math.abs(p.y - c.y);
  const hw = box.w / 2; const hh = box.h / 2;
  if (shape === 'ellipse') return (dx / (hw + grow)) ** 2 + (dy / (hh + grow)) ** 2 <= 1;
  if (shape === 'diamond') return dx / (hw + grow * 1.4) + dy / (hh + grow * 1.4) <= 1;
  return dx <= hw + grow && dy <= hh + grow;
}

export function curveAt(c, t) {
  const u = 1 - t; const a = u * u * u; const b = 3 * u * u * t; const d = 3 * u * t * t; const e = t * t * t;
  return { x: a * c[0].x + b * c[1].x + d * c[2].x + e * c[3].x, y: a * c[0].y + b * c[1].y + d * c[2].y + e * c[3].y };
}
const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
function cutCurve(c, t0, t1) {
  const after = (k, t) => { const ab = mix(k[0], k[1], t); const bc = mix(k[1], k[2], t); const cd = mix(k[2], k[3], t); const abc = mix(ab, bc, t); const bcd = mix(bc, cd, t); const m = mix(abc, bcd, t); return { left: [k[0], ab, abc, m], right: [m, bcd, cd, k[3]] }; };
  const right = after(c, t0).right;
  return after(right, t1 >= 1 ? 1 : (t1 - t0) / (1 - t0)).left;
}
export function curveLength(c, steps = 16) {
  let length = 0; let last = c[0];
  for (let i = 1; i <= steps; i += 1) { const p = curveAt(c, i / steps); length += Math.hypot(p.x - last.x, p.y - last.y); last = p; }
  return length;
}
export function curveBox(c, steps = 16) {
  const points = Array.from({ length: steps + 1 }, (_, i) => curveAt(c, i / steps));
  return union(points.map((p) => ({ x: p.x, y: p.y, w: 0, h: 0 })));
}

const SIDES = [{ x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }];

/**
 * The curve an arrow follows, as four cubic points. Each end is `{ box, shape }` or a free `{ x, y }`.
 * It aims from centre to centre, bends a little to the left of travel (so there and back never overlap),
 * and is cut where it leaves the first item and meets the second. `lane` spreads arrows that share both ends.
 */
export function routeArrow(from, to, { gap = 9, lane = 0 } = {}) {
  const a = from.box ? centreOf(from.box) : { x: from.x, y: from.y };
  const b = to.box ? centreOf(to.box) : { x: to.x, y: to.y };
  const dx = b.x - a.x; const dy = b.y - a.y; const distance = Math.hypot(dx, dy);
  const inA = (p, grow = gap) => Boolean(from.box) && insideOutline(from.shape, from.box, p, grow);
  const inB = (p, grow = gap) => Boolean(to.box) && insideOutline(to.shape, to.box, p, grow);
  if (distance > 1) {
    const bend = Math.min(34, distance * 0.075) + lane * 26;
    const nx = dy / distance; const ny = -dx / distance;
    const push = (bend * 4) / 3;
    const whole = [a, { x: a.x + dx * 0.32 + nx * push, y: a.y + dy * 0.32 + ny * push }, { x: a.x + dx * 0.68 + nx * push, y: a.y + dy * 0.68 + ny * push }, b];
    const N = 48; let t0 = 0; let t1 = 1;
    const refine = (inside, lo, hi) => { let l = lo; let h = hi; const first = inside(curveAt(whole, l)); for (let i = 0; i < 12; i += 1) { const m = (l + h) / 2; if (inside(curveAt(whole, m)) === first) l = m; else h = m; } return (l + h) / 2; };
    if (from.box) { let last = 0; for (let i = 0; i <= N; i += 1) if (inA(curveAt(whole, i / N))) last = i; t0 = last >= N ? 1 : refine(inA, last / N, (last + 1) / N); }
    if (to.box) { let first = N; for (let i = N; i >= 0 && i / N > t0; i -= 1) if (inB(curveAt(whole, i / N))) first = i; t1 = first >= N && !inB(curveAt(whole, 1)) ? 1 : refine(inB, Math.max(t0, (first - 1) / N), first / N); }
    if (t1 - t0 > 0.02) { const cut = cutCurve(whole, t0, t1); if (curveLength(cut) >= 26 || !(from.box && to.box)) return cut; }
  }
  if (!from.box || !to.box) return [a, mix(a, b, 0.33), mix(a, b, 0.67), b];
  // The items touch, overlap or hold one another: go round the outside, by the shortest way that crosses neither.
  let best = null;
  const nested = contains(to.box, from.box) ? 'to' : contains(from.box, to.box) ? 'from' : null;
  for (const sa of SIDES) for (const sb of SIDES) {
    const start = { x: a.x + sa.x * (from.box.w / 2 + (nested === 'from' ? -gap : gap)), y: a.y + sa.y * (from.box.h / 2 + (nested === 'from' ? -gap : gap)) };
    const end = { x: b.x + sb.x * (to.box.w / 2 + (nested === 'to' ? -gap : gap)), y: b.y + sb.y * (to.box.h / 2 + (nested === 'to' ? -gap : gap)) };
    const reach = Math.max(44, Math.hypot(end.x - start.x, end.y - start.y) * 0.55) + lane * 26;
    const wa = nested === 'from' ? -1 : 1; const wb = nested === 'to' ? -1 : 1;
    const curve = [start, { x: start.x + sa.x * reach * wa, y: start.y + sa.y * reach * wa }, { x: end.x + sb.x * reach * wb, y: end.y + sb.y * reach * wb }, end];
    let crossed = 0;
    for (let i = 1; i < 24; i += 1) { const p = curveAt(curve, i / 24); if (nested !== 'from' && inA(p, 0)) crossed += 1; if (nested !== 'to' && inB(p, 0)) crossed += 1; }
    const score = crossed * 1000 + curveLength(curve) + (curveLength(curve) < 30 ? 400 : 0);
    if (!best || score < best.score) best = { curve, score };
  }
  return best.curve;
}

/** Hand-drawn strokes for a routed arrow, relative to `origin`: the shaft, an open head and a plain line to point at. */
export function roughArrow(curve, seed, { dashed = false, origin = { x: 0, y: 0 } } = {}) {
  const rand = randomFrom(seed);
  const c = curve.map((p) => ({ x: p.x - origin.x, y: p.y - origin.y }));
  const length = curveLength(c);
  const a = Math.min(1.6, length / 40);
  const at = (p, by) => `${r1(p.x + wobble(rand, by))} ${r1(p.y + wobble(rand, by))}`;
  const stroke = (by, ends) => `M${at(c[0], ends)}C${at(c[1], by)} ${at(c[2], by)} ${at(c[3], ends * 0.4)}`;
  const shaft = stroke(a * 2.2, a) + (dashed ? '' : stroke(a * 2.2, a * 0.8));
  const near = curveAt(c, Math.max(0, 1 - 16 / Math.max(17, length)));
  const angle = Math.atan2(c[3].y - near.y, c[3].x - near.x);
  const size = clamp(length * 0.32, 8, 17);
  const barb = (turn, by) => ({ x: c[3].x - Math.cos(angle + turn) * by, y: c[3].y - Math.sin(angle + turn) * by });
  const left = barb(0.44 + wobble(rand, 0.06), size * (1 + wobble(rand, 0.1))); const right = barb(-0.44 + wobble(rand, 0.06), size * (1 + wobble(rand, 0.1)));
  const tip = `${r1(c[3].x)} ${r1(c[3].y)}`;
  const line = (p) => { const m = mix(p, c[3], 0.5); return `M${r1(p.x)} ${r1(p.y)}Q${at(m, 1.2)} ${tip}`; };
  return { shaft, head: line(left) + line(right), hit: `M${r1(c[0].x)} ${r1(c[0].y)}C${r1(c[1].x)} ${r1(c[1].y)} ${r1(c[2].x)} ${r1(c[2].y)} ${tip}` };
}

/* ---- Pen strokes ---- */
/** Drops points that add nothing, so a long stroke stays small. */
export function simplify(points, tolerance = 0.6) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length); keep[0] = 1; keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [from, to] = stack.pop();
    const [ax, ay] = points[from]; const [bx, by] = points[to]; const dx = bx - ax; const dy = by - ay; const len = Math.hypot(dx, dy);
    let far = 0; let at = -1;
    for (let i = from + 1; i < to; i += 1) {
      const [px, py] = points[i];
      const d = len < 1e-6 ? Math.hypot(px - ax, py - ay) : Math.abs(dy * px - dx * py + bx * ay - by * ax) / len;
      if (d > far) { far = d; at = i; }
    }
    if (far > tolerance) { keep[at] = 1; stack.push([from, at], [at, to]); }
  }
  return points.filter((_, i) => keep[i]);
}

/** The line down the middle of a stroke, for pointing at it. */
export function inkLine(points) {
  if (points.length < 2) return `M${r1(points[0][0])} ${r1(points[0][1])}h0.1`;
  return smoothThrough(points.map(([x, y]) => ({ x, y })));
}

/** A filled marker stroke: a little thinner where the hand moved fast, round at both ends. */
export function inkOutline(points, width = 4) {
  // Even spacing first: the kept points sit far apart on straights, and the speed must come from the shape and not from that.
  const step = Math.max(2, width * 0.8);
  const line = [];
  const dense = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const p0 = points[i - 1] || points[i]; const p1 = points[i]; const p2 = points[i + 1]; const p3 = points[i + 2] || p2;
    const n = Math.max(1, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k += 1) {
      const t = k / n; const t2 = t * t; const t3 = t2 * t;
      const at = (j) => 0.5 * (2 * p1[j] + (p2[j] - p0[j]) * t + (2 * p0[j] - 5 * p1[j] + 4 * p2[j] - p3[j]) * t2 + (3 * p1[j] - p0[j] - 3 * p2[j] + p3[j]) * t3);
      dense.push([at(0), at(1)]);
    }
  }
  dense.push(points[points.length - 1]);
  for (const p of dense) { const last = line[line.length - 1]; if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) > 0.4) line.push(p); }
  const dot = (x, y, r) => `M${r1(x - r)} ${r1(y)}a${r1(r)} ${r1(r)} 0 1 0 ${r1(r * 2)} 0a${r1(r)} ${r1(r)} 0 1 0 ${r1(-r * 2)} 0z`;
  if (line.length < 2) return dot(line[0][0], line[0][1], width * 0.7);
  const left = []; const right = []; const total = line.length;
  let turn = 0;
  for (let i = 0; i < total; i += 1) {
    const [px, py] = line[Math.max(0, i - 1)]; const [nx, ny] = line[Math.min(total - 1, i + 1)];
    const len = Math.hypot(nx - px, ny - py) || 1; const ux = (nx - px) / len; const uy = (ny - py) / len;
    if (i > 0 && i < total - 1) {
      const [x, y] = line[i];
      const bend = Math.abs(Math.atan2((x - px) * (ny - y) - (y - py) * (nx - x), (x - px) * (nx - x) + (y - py) * (ny - y)));
      turn += (Math.min(1, bend * 2) - turn) * 0.2;
    }
    const ends = Math.min(1, 0.55 + (Math.min(i, total - 1 - i) * step) / (width * 6));
    const r = (width / 2) * (0.84 + turn * 0.4) * ends;
    left.push({ x: line[i][0] + uy * r, y: line[i][1] - ux * r }); right.push({ x: line[i][0] - uy * r, y: line[i][1] + ux * r });
  }
  const side = (list) => { let d = ''; for (let i = 1; i < list.length - 1; i += 1) { const m = mix(list[i], list[i + 1], 0.5); d += `Q${r1(list[i].x)} ${r1(list[i].y)} ${r1(m.x)} ${r1(m.y)}`; } const e = list[list.length - 1]; return `${d}L${r1(e.x)} ${r1(e.y)}`; };
  const cap = (p, q) => { const r = r1(Math.hypot(p.x - q.x, p.y - q.y) / 2); return `A${r} ${r} 0 0 1 ${r1(q.x)} ${r1(q.y)}`; };
  const back = right.slice().reverse();
  return `M${r1(left[0].x)} ${r1(left[0].y)}${side(left)}${cap(left[total - 1], right[total - 1])}${side(back)}${cap(right[0], left[0])}z`;
}

export function inkBox(item) {
  const b = union(item.points.map(([x, y]) => ({ x, y, w: 0, h: 0 })));
  return { x: item.x + b.x, y: item.y + b.y, w: b.w, h: b.h };
}

function segmentTouches(a, b, box) {
  let t0 = 0; let t1 = 1; const dx = b.x - a.x; const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - box.x], [dx, box.x + box.w - a.x], [-dy, a.y - box.y], [dy, box.y + box.h - a.y]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p;
    if (p < 0) { if (r > t1) return false; t0 = Math.max(t0, r); } else { if (r < t0) return false; t1 = Math.min(t1, r); }
  }
  return true;
}
/** Does a line of points touch a box? Marquee selection of arrows and pen strokes. */
export function lineTouches(points, box) {
  if (points.length === 1) return holds(box, points[0]);
  for (let i = 1; i < points.length; i += 1) if (segmentTouches(points[i - 1], points[i], box)) return true;
  return false;
}
export const curvePoints = (c, steps = 16) => Array.from({ length: steps + 1 }, (_, i) => curveAt(c, i / steps));

/* ---- Snapping ---- */
const marksX = (b) => [b.x, b.x + b.w / 2, b.x + b.w];
const marksY = (b) => [b.y, b.y + b.h / 2, b.y + b.h];

function bestShift(mine, others, reach) {
  let best = null;
  for (const m of mine) for (const o of others) { const d = o - m; if (Math.abs(d) <= reach && (best === null || Math.abs(d) < Math.abs(best))) best = d; }
  return best;
}
function guidesFor(box, others) {
  const guides = [];
  for (const [marks, axis] of [[marksX, 'x'], [marksY, 'y']]) {
    const cross = axis === 'x' ? 'y' : 'x'; const size = axis === 'x' ? 'h' : 'w';
    for (const at of marks(box)) {
      let lo = Infinity; let hi = -Infinity;
      for (const o of others) if (marks(o).some((m) => Math.abs(m - at) < 0.51)) { lo = Math.min(lo, o[cross]); hi = Math.max(hi, o[cross] + o[size]); }
      if (lo < Infinity) guides.push({ axis, at, from: Math.min(lo, box[cross]), to: Math.max(hi, box[cross] + box[size]) });
    }
  }
  return guides;
}
/** The nearest neighbour on each side of a box along one axis, if there is one on both. */
function gapsAround(box, others, axis, slack) {
  const [cross, size, tall] = axis === 'x' ? ['y', 'w', 'h'] : ['x', 'h', 'w'];
  let low = null; let high = null;
  for (const o of others) {
    if (o[cross] >= box[cross] + box[tall] || o[cross] + o[tall] <= box[cross]) continue;
    if (o[axis] + o[size] <= box[axis] + slack) { if (!low || o[axis] + o[size] > low[axis] + low[size]) low = o; } else if (o[axis] >= box[axis] + box[size] - slack) { if (!high || o[axis] < high[axis]) high = o; }
  }
  return low && high ? { from: low[axis] + low[size], to: high[axis], low, high } : null;
}
const evenShift = (box, around, axis, reach) => { if (!around) return null; const size = axis === 'x' ? box.w : box.h; if (around.to - around.from < size) return null; const d = (around.from + around.to - size) / 2 - box[axis]; return Math.abs(d) <= reach ? d : null; };
const nearer = (a, b) => (a === null ? b : b === null ? a : Math.abs(b) < Math.abs(a) ? b : a);

/** The two equal gaps to show when a box sits evenly between two neighbours. */
export function spacingFor(box, others) {
  const out = [];
  for (const axis of ['x', 'y']) {
    const around = gapsAround(box, others, axis, 1); if (!around) continue;
    const [cross, size, tall] = axis === 'x' ? ['y', 'w', 'h'] : ['x', 'h', 'w'];
    const a = box[axis] - around.from; const b = around.to - box[axis] - box[size];
    if (a < 4 || Math.abs(a - b) > 1.01) continue;
    const level = (o) => (Math.max(o[cross], box[cross]) + Math.min(o[cross] + o[tall], box[cross] + box[tall])) / 2;
    out.push({ gap: true, axis, at: level(around.low), from: around.from, to: box[axis] }, { gap: true, axis, at: level(around.high), from: box[axis] + box[size], to: around.to });
  }
  return out;
}

/** Shift a moved box onto its neighbours' edges and centres, or evenly between two of them. Returns the shift and the lines to show. */
export function snapMove(box, others, reach) {
  const dx = nearer(bestShift(marksX(box), others.flatMap(marksX), reach), evenShift(box, gapsAround(box, others, 'x', reach), 'x', reach)) ?? 0;
  const dy = nearer(bestShift(marksY(box), others.flatMap(marksY), reach), evenShift(box, gapsAround(box, others, 'y', reach), 'y', reach)) ?? 0;
  const at = { ...box, x: box.x + dx, y: box.y + dy };
  return { dx, dy, guides: [...guidesFor(at, others), ...spacingFor(at, others)] };
}
/** Pull a dragged edge onto a neighbour's edge or centre. */
export function snapPoint(p, others, reach, { x = true, y = true } = {}) {
  const dx = x ? bestShift([p.x], others.flatMap(marksX), reach) ?? 0 : 0;
  const dy = y ? bestShift([p.y], others.flatMap(marksY), reach) ?? 0 : 0;
  return { x: p.x + dx, y: p.y + dy };
}
export const guidesAt = guidesFor;

/* ---- Resizing ---- */
/** Drag one of the eight handles by dx, dy. The opposite edge stays put (or the centre does). */
export function resizeBox(box, handle, dx, dy, { minW = 24, minH = 24, ratio = false, centre = false } = {}) {
  const k = centre ? 2 : 1;
  const sx = handle.includes('e') ? 1 : handle.includes('w') ? -1 : 0; const sy = handle.includes('s') ? 1 : handle.includes('n') ? -1 : 0;
  let w = Math.max(minW, box.w + sx * dx * k); let h = Math.max(minH, box.h + sy * dy * k);
  if (ratio && box.w > 0 && box.h > 0) {
    const scale = Math.max(sx ? w / box.w : 0, sy ? h / box.h : 0, minW / box.w, minH / box.h);
    w = box.w * scale; h = box.h * scale;
  }
  const x = centre ? box.x + (box.w - w) / 2 : sx < 0 ? box.x + box.w - w : sx > 0 ? box.x : ratio ? box.x + (box.w - w) / 2 : box.x;
  const y = centre ? box.y + (box.h - h) / 2 : sy < 0 ? box.y + box.h - h : sy > 0 ? box.y : ratio ? box.y + (box.h - h) / 2 : box.y;
  return { x, y, w, h };
}
/** Where a box lands when the group around it is resized from `from` to `to`. */
export function scaleInto(box, from, to) {
  const kx = from.w ? to.w / from.w : 1; const ky = from.h ? to.h / from.h : 1;
  return { x: to.x + (box.x - from.x) * kx, y: to.y + (box.y - from.y) * ky, w: box.w * kx, h: box.h * ky };
}

/* ---- Order, places ---- */
/** Ids in the order a person reads them: rows from the top, each row from the left. */
export function readingOrder(entries) {
  const left = entries.slice().sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x);
  const out = [];
  while (left.length) {
    const top = left[0].box; const line = top.y + Math.max(12, Math.min(top.h, 200) * 0.5);
    let end = 0; while (end < left.length && left[end].box.y < line) end += 1;
    out.push(...left.splice(0, Math.max(1, end)).sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y).map((e) => e.id));
  }
  return out;
}

/** Where the next box of a flowchart goes: straight on from `box`, middle to middle, or beside that if the place is taken. */
export function connectedPlace(box, direction, others, { w = box.w, h = box.h, gap = 90, spread = 40 } = {}) {
  const across = direction === 'left' || direction === 'right';
  const first = {
    x: direction === 'right' ? box.x + box.w + gap : direction === 'left' ? box.x - w - gap : box.x + (box.w - w) / 2,
    y: direction === 'down' ? box.y + box.h + gap : direction === 'up' ? box.y - h - gap : box.y + (box.h - h) / 2, w, h,
  };
  for (let i = 0; i < 40; i += 1) {
    const slide = Math.ceil(i / 2) * (i % 2 ? 1 : -1) * ((across ? h : w) + spread);
    const place = across ? { ...first, y: first.y + slide } : { ...first, x: first.x + slide };
    if (!others.some((o) => touches(inflate(o, 8), place))) return place;
  }
  return first;
}

/**
 * Where the selection's toolbar goes, on screen: above, else below, else beside the selection, never over it.
 * Only when the selection fills the view does it sit along the bottom. Null when the selection is out of view.
 */
export function placeBar(selection, bar, view, { above = 26, beside = 18 } = {}) {
  const area = { x: view.left, y: view.top, w: view.w - view.left - view.right, h: view.h - view.top - view.bottom };
  if (!touches(area, selection)) return null;
  const x1 = Math.max(selection.x, area.x); const x2 = Math.min(selection.x + selection.w, area.x + area.w);
  const x = Math.round(clamp((x1 + x2) / 2 - bar.w / 2, area.x, Math.max(area.x, area.x + area.w - bar.w)));
  const fitsY = (y) => y >= area.y && y + bar.h <= area.y + area.h;
  const up = selection.y - above - bar.h; if (fitsY(up)) return { x, y: Math.round(up), side: 'above' };
  const down = selection.y + selection.h + beside; if (fitsY(down)) return { x, y: Math.round(down), side: 'below' };
  const y = Math.round(clamp(selection.y, area.y, area.y + area.h - bar.h));
  const right = selection.x + selection.w + beside; if (right + bar.w <= area.x + area.w) return { x: Math.round(right), y, side: 'right' };
  const leftX = selection.x - above - bar.w; if (leftX >= area.x) return { x: Math.round(leftX), y, side: 'left' };
  return { x, y: Math.round(area.y + area.h - bar.h), side: 'inside' };
}
