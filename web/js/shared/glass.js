// Liquid Glass: bends what is behind a pane along its rim, the way a thick lens does.
// Chromium can run an SVG filter on the backdrop. Elsewhere the plain blur from app.css stays.
const SVG = 'http://www.w3.org/2000/svg';
const RIM = 22; // how far in from the edge the bend reaches, in px
const PULL = 26; // how far the picture is pulled at the very edge, in px
let defs = null;
let count = 0;

const canBend = () => Boolean(navigator.userAgentData?.brands?.some((b) => b.brand === 'Chromium'))
  && !matchMedia('(prefers-reduced-transparency: reduce)').matches;

/** A picture whose red and green say which way, and how far, each pixel of the backdrop moves. */
function lens(w, h, radius) {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const context = canvas.getContext('2d');
  const image = context.createImageData(w, h);
  const r = Math.min(radius, w / 2, h / 2);
  const rim = Math.min(RIM, Math.min(w, h) / 2);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const px = x + 0.5 - w / 2; const py = y + 0.5 - h / 2;
      const qx = Math.abs(px) - (w / 2 - r); const qy = Math.abs(py) - (h / 2 - r);
      const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
      const depth = r - outside - Math.min(Math.max(qx, qy), 0); // distance in from the edge
      let dx = 0; let dy = 0;
      if (depth < rim) {
        const length = outside || 1;
        const nx = qx > 0 || qy > 0 ? (Math.max(qx, 0) / length) * Math.sign(px) : qx > qy ? Math.sign(px) : 0;
        const ny = qx > 0 || qy > 0 ? (Math.max(qy, 0) / length) * Math.sign(py) : qx > qy ? 0 : Math.sign(py);
        const bend = (1 - Math.max(depth, 0) / rim) ** 2.4;
        dx = -nx * bend; dy = -ny * bend;
      }
      const i = (y * w + x) * 4;
      image.data[i] = 128 + dx * 127; image.data[i + 1] = 128 + dy * 127; image.data[i + 2] = 128; image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function make(name, attributes) {
  const el = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
  return el;
}

export function liquify(el) {
  if (!el || !canBend()) return;
  if (!defs) {
    defs = make('svg', { width: 0, height: 0, 'aria-hidden': 'true', style: 'position:absolute' });
    document.body.append(defs);
  }
  const id = `glass-${count += 1}`;
  const filter = make('filter', { id, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB', x: 0, y: 0 });
  const map = make('feImage', { x: 0, y: 0, result: 'lens', preserveAspectRatio: 'none' });
  filter.append(map, make('feDisplacementMap', { in: 'SourceGraphic', in2: 'lens', scale: PULL * 2, xChannelSelector: 'R', yChannelSelector: 'G' }));
  defs.append(filter);
  let size = '';
  let timer = null;
  const fit = () => {
    const w = Math.round(el.offsetWidth); const h = Math.round(el.offsetHeight);
    if (!w || !h || size === `${w}x${h}`) return;
    size = `${w}x${h}`;
    for (const node of [filter, map]) { node.setAttribute('width', w); node.setAttribute('height', h); }
    map.setAttribute('href', lens(w, h, parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0));
    // A thick pane holds paragraphs, so what is behind it has to melt away.
    el.style.backdropFilter = `blur(${el.classList.contains('glass--thick') ? 18 : 6}px) url(#${id}) saturate(1.7)`;
  };
  new ResizeObserver(() => { clearTimeout(timer); timer = setTimeout(fit, size ? 80 : 0); }).observe(el);
}
