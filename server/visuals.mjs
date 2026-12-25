// Keeps the drawings Claude wrote as HTML, and serves each one in a sealed page of its own.
// The HTML is model-written and may be shown next to private session text, so the response headers are a security boundary:
// no network, no storage, no navigation, an origin of its own.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Script } from 'node:vm';

const WEB = fileURLToPath(new URL('../web/', import.meta.url));
const VALID = /^[\w-]{1,80}$/;
export const MAX_HTML = 400_000;
/** The strip above the drawing on the board, with its number, name and buttons. An item's height includes it and the border; the frame's does not. */
export const VISUAL_HEAD = 44;

const headers = (port) => ({
  'content-type': 'text/html; charset=utf-8',
  'content-security-policy': [
    'sandbox allow-scripts', "default-src 'none'", "script-src 'unsafe-inline'", "style-src 'unsafe-inline'",
    `font-src http://127.0.0.1:${port} http://localhost:${port}`, 'img-src data: blob:', "connect-src 'none'", "form-action 'none'",
    "base-uri 'none'", "frame-ancestors 'self'", "webrtc 'block'",
  ].join('; '),
  // The policy above does not cover prerender and preconnect links or WebRTC. Chrome honours this one for all of them (checked in 159).
  'connection-allowlist': '(response-origin)',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=()',
  'x-content-type-options': 'nosniff',
  'x-dns-prefetch-control': 'off',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
});

/** Categorical colours in one validated order, day and night. Everything else comes from tokens.css. */
const SERIES = {
  day: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
  night: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
};
const seriesVars = (theme) => SERIES[theme].map((hex, i) => `--s${i + 1}: ${hex};`).join(' ');

const BASE = `
@font-face { font-family: "Shantell Sans"; src: url("/fonts/shantell-sans.woff2") format("woff2"); font-weight: 400 700; font-display: swap; }
:root { ${seriesVars('day')} --s-other: color-mix(in oklab, var(--color-muted) 50%, var(--color-paper-3)); }
:root[data-theme="night"] { ${seriesVars('night')} }
*, *::before, *::after { box-sizing: border-box; }
html { height: 100%; background: var(--color-paper-3); scrollbar-color: var(--color-muted) transparent; scrollbar-width: thin; }
body { margin: 0; min-height: 100%; height: 100vh; padding: var(--space-md); display: flex; flex-direction: column; gap: var(--space-sm); background: var(--color-paper-3); color: var(--color-ink); font: 400 var(--text-sm)/1.45 var(--font-body); -webkit-font-smoothing: antialiased; font-variant-numeric: tabular-nums; overflow-wrap: break-word; }
body > * { flex: none; }
body > .fill, .fill { flex: 1 1 0; min-height: 0; min-width: 0; }
h1, h2, h3, p, ul, ol, dl, dd, figure { margin: 0; }
h1, h2, h3 { font-weight: 600; line-height: 1.2; letter-spacing: 0; text-wrap: balance; }
h1 { font-size: var(--text-lg); } h2 { font-size: var(--text-md); } h3 { font-size: var(--text-sm); }
p { text-wrap: pretty; max-width: 72ch; }
strong, b { font-weight: 600; }
em, i { font-style: normal; }
a { color: inherit; }
svg { display: block; max-width: 100%; overflow: visible; }
svg text { font-family: var(--font-body); font-size: 12px; fill: var(--color-ink); }
small, .small { font-size: var(--text-xs); }
.muted { color: var(--color-muted); }
.row { display: flex; align-items: center; gap: var(--space-sm); flex-wrap: wrap; }
.lead { font-size: var(--text-md); font-weight: 500; line-height: 1.4; max-width: 60ch; }
.figures { display: flex; flex-wrap: wrap; gap: var(--space-xs) var(--space-xl); }
.figures > div { display: grid; min-width: 0; align-content: start; }
.figures span, .figures small { color: var(--color-muted); }
.figure { font-size: var(--text-3xl); font-weight: 600; line-height: 1.1; letter-spacing: var(--tracking-display); font-variant-numeric: proportional-nums; }
.figure.is-unknown { font-size: var(--text-md); font-weight: 500; line-height: 2.2; letter-spacing: 0; color: var(--color-muted); }
.plate { background: var(--plate); color: var(--plate-ink); border-radius: var(--radius-control); padding: var(--space-sm) var(--space-md); }
.plate .figure, .plate strong, .plate b { color: var(--plate-figure); } .plate .muted, .plate small { color: var(--plate-muted); }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-weight: 500; white-space: nowrap; color: var(--color-muted); vertical-align: bottom; }
th, td { padding: var(--space-xs) var(--space-md) var(--space-xs) 0; border-bottom: var(--rule-hair) solid var(--color-rule); vertical-align: top; }
thead th { border-bottom: 1px solid var(--edge-strong); }
th:last-child, td:last-child { padding-right: 0; }
th.num, td.num { text-align: right; white-space: nowrap; }
button, input, select, textarea { font: inherit; color: inherit; }
button { display: inline-flex; align-items: center; justify-content: center; gap: var(--space-xs); min-height: 40px; padding: 0 var(--space-md); border: 0; border-radius: var(--radius-pill); background: var(--glass-hover); font-weight: 500; line-height: 1.2; cursor: pointer; }
button:hover { background: var(--glass-press); }
button:active { transform: scale(0.98); }
button:disabled { opacity: 0.5; cursor: not-allowed; transform: none; }
button.primary { background: var(--color-accent); color: var(--color-accent-ink); font-weight: 600; }
button.primary:hover { background: color-mix(in oklab, var(--color-accent) 88%, black); }
button[aria-pressed="true"], button[aria-current="step"] { background: var(--color-accent); color: var(--color-accent-ink); }
input, select, textarea { min-height: 40px; padding: 0 var(--space-sm); border: 1px solid var(--edge-strong); border-radius: var(--radius-control); background: var(--color-paper-3); }
textarea { padding-block: var(--space-xs); }
input[type="range"], input[type="checkbox"], input[type="radio"] { accent-color: var(--color-accent); padding: 0; border: 0; }
input[type="checkbox"], input[type="radio"] { min-height: 0; width: 20px; height: 20px; margin: 0; }
label { display: inline-flex; align-items: center; gap: var(--space-xs); min-height: 40px; }
:focus-visible { outline: 2px solid var(--color-focus); outline-offset: 2px; }
::selection { background: var(--color-accent-2); color: var(--note-text); }
[hidden] { display: none !important; }
.state { display: inline-flex; align-items: center; gap: var(--space-xs); }
.state::before { content: ""; width: 10px; height: 10px; border-radius: 5px; flex: none; background: var(--color-muted); }
.state[data-state="working"]::before { background: var(--color-accent); } .state[data-state="waiting"]::before { background: var(--color-accent-2); box-shadow: inset 0 0 0 2px var(--color-ink); } .state[data-state="ended"]::before { background: transparent; box-shadow: inset 0 0 0 2px var(--color-muted); }

.manifest-chart { position: relative; min-width: 0; display: flex; flex-direction: column; }
.manifest-head { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--space-md); min-height: 40px; }
.manifest-legend { list-style: none; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2xs) var(--space-md); min-width: 0; }
.manifest-legend li { display: inline-flex; align-items: center; gap: var(--space-xs); }
.manifest-legend i { width: 12px; height: 12px; border-radius: 2px; flex: none; } .manifest-legend.is-lines i { height: 3px; width: 16px; border-radius: 0; }
.manifest-switch { flex: none; padding-inline: var(--space-sm); color: var(--color-ink-2); }
.manifest-plot { flex: 1 1 0; min-height: 0; min-width: 0; } .manifest-plot > svg:focus-visible { outline-offset: 0; }
.manifest-scroll { overflow: auto; flex: 0 1 auto; min-height: 0; } .manifest-plot:has(> .manifest-scroll) { display: flex; flex-direction: column; }
.manifest-more { flex: none; padding-top: var(--space-xs); color: var(--color-muted); font-size: var(--text-xs); max-width: none; }
.manifest-scroll thead th { position: sticky; top: 0; background: var(--color-paper-3); }
.manifest-open { min-height: 0; padding: 0; border: 0; background: transparent; text-align: left; justify-content: flex-start; text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 0.2em; }
.manifest-empty { margin: auto 0; color: var(--color-muted); font-size: var(--text-md); max-width: 44ch; }
.manifest-wait { position: fixed; inset: 0; z-index: 9998; display: grid; place-content: center; max-width: none; padding: var(--space-xl); text-align: center; text-wrap: balance; background: var(--color-paper-3); color: var(--color-muted); font-size: var(--text-md); }
.manifest-grid { stroke: var(--color-rule); stroke-width: 1; } .manifest-base { stroke: var(--color-ink-rule); stroke-width: 1; }
svg .manifest-axis { fill: var(--color-muted); } svg .manifest-end { fill: var(--color-ink); font-weight: 500; }
.manifest-line { fill: none; stroke-width: 2; stroke-linejoin: round; stroke-linecap: round; } .manifest-area { opacity: 0.1; }
.manifest-dot { stroke: var(--color-paper-3); stroke-width: 2; } .manifest-cross { stroke: var(--color-ink); stroke-width: 1; } .manifest-band { fill: var(--color-paper-2); }
.manifest-target { stroke: var(--color-muted); stroke-width: 1.5; stroke-dasharray: 6 4; }
.manifest-bars { display: grid; grid-auto-rows: minmax(28px, 44px); flex: 1 1 auto; min-height: 0; align-content: start; }
.manifest-bar, .manifest-span-row { display: grid; grid-template-columns: var(--names) minmax(0, 1fr); align-items: center; gap: var(--space-sm); min-height: 26px; padding: 0; border: 0; text-align: left; font-weight: 400; background: transparent; }
.manifest-bar, .manifest-span-row { border-radius: var(--radius-small); } .manifest-bar:hover, .manifest-span-row:hover { background: var(--color-paper-2); } button.manifest-bar .manifest-bar-name, button.manifest-span-row .manifest-bar-name { text-decoration: underline; text-decoration-color: var(--color-rule); text-underline-offset: 0.2em; }
.manifest-bar-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.manifest-bar-track { display: flex; align-items: center; gap: var(--space-xs); min-width: 0; border-left: 1px solid var(--edge-strong); align-self: stretch; }
.manifest-bar-track i { height: min(20px, 72%); border-radius: 0 4px 4px 0; transform-origin: left; flex: none; } .is-new .manifest-bar-track i { animation: manifest-grow var(--dur-long) var(--ease-out) backwards; }
.manifest-bar-value { white-space: nowrap; font-weight: 500; } .manifest-bar-value.is-unknown { color: var(--color-muted); font-weight: 400; padding-left: var(--space-xs); }
.manifest-spans { display: flex; flex-direction: column; min-height: 0; flex: 1 1 auto; }
.manifest-span-axis { position: relative; flex: none; height: 24px; margin-left: calc(var(--names) + var(--space-sm)); margin-right: var(--space-sm); color: var(--color-muted); font-size: var(--text-xs); }
.manifest-span-axis span { position: absolute; transform: translateX(-50%); white-space: nowrap; } .manifest-span-axis span[style*="left: 0.000%"] { transform: none; } .manifest-span-axis .is-now { color: var(--color-ink); font-weight: 600; }
.manifest-span-body { position: relative; overflow-y: auto; overflow-x: clip; min-height: 0; display: grid; grid-auto-rows: minmax(26px, 40px); align-content: start; padding-right: var(--space-sm); border-top: 1px solid var(--color-ink); }
.manifest-span-grid { position: absolute; inset: 0 var(--space-sm) 0 calc(var(--names) + var(--space-sm)); pointer-events: none; } .manifest-span-grid i { position: absolute; inset-block: 0; width: 1px; background: var(--color-rule); } .manifest-span-grid .is-now { background: var(--color-ink); }
.manifest-span-track { position: relative; align-self: stretch; } .manifest-span-track i { position: absolute; top: calc(50% - 7px); height: 14px; border-radius: 4px; box-shadow: 0 0 0 1px var(--color-paper-3); }
.manifest-steps { list-style: none; padding: 0; margin: 0; overflow-y: auto; flex: 0 1 auto; min-height: 0; }
.manifest-step { position: relative; display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 0 var(--space-sm); padding-bottom: var(--space-md); }
.manifest-step::before { content: ""; position: absolute; left: 9px; top: 24px; bottom: -2px; width: 2px; border-radius: 1px; background: var(--color-rule); } .manifest-step:last-child::before { display: none; } .manifest-step:last-child { padding-bottom: 0; }
.manifest-step-mark { margin-top: 1px; } .manifest-step-mark circle { fill: var(--color-paper-3); stroke: var(--color-muted); stroke-width: 1.8; } .manifest-step-mark path { fill: none; stroke: var(--color-muted); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.manifest-step-mark[data-outcome="done"] circle { fill: var(--color-success); stroke: var(--color-success); } .manifest-step-mark[data-outcome="failed"] circle { fill: var(--color-error); stroke: var(--color-error); } .manifest-step-mark:is([data-outcome="done"], [data-outcome="failed"]) path { stroke: var(--color-paper-3); stroke-width: 2; }
.manifest-step-mark[data-outcome="planned"] circle { stroke-dasharray: 3.2 2.5; } .manifest-step-mark[data-outcome="working"] circle { stroke: var(--color-accent); stroke-width: 5; r: 7; }
.manifest-step-number { display: grid; place-content: center; width: 20px; height: 20px; margin-top: 1px; border-radius: 10px; background: var(--color-paper-2); font-size: var(--text-xs); font-weight: 600; }
.manifest-step-body { display: grid; gap: 2px; min-width: 0; } .manifest-step-title { font-size: var(--text-md); font-weight: 600; line-height: 1.35; min-width: 0; } .manifest-step-body p { color: var(--color-ink-2); max-width: 68ch; } .manifest-step-body small { color: var(--color-muted); } .manifest-step-body small[data-outcome="failed"] { color: var(--color-error); }
.manifest-step-open { min-height: 0; padding: 0; border-radius: var(--radius-small); background: transparent; justify-content: space-between; align-items: baseline; gap: var(--space-md); width: 100%; text-align: left; } .manifest-step-open:hover { background: transparent; } .manifest-step-open:hover .manifest-step-more, .manifest-step-open[aria-expanded="true"] .manifest-step-more { color: var(--color-accent); } .manifest-step-open:active { transform: none; }
.manifest-step-more { flex: none; font-size: var(--text-xs); font-weight: 500; color: var(--color-muted); text-decoration: underline; text-decoration-color: var(--color-rule); text-underline-offset: 0.25em; }
.manifest-step-proof { display: grid; gap: var(--space-sm); margin: var(--space-xs) 0 var(--space-2xs); padding: var(--space-sm) var(--space-md); border-radius: var(--radius-control); background: var(--color-paper-2); } .manifest-step-proof dt { color: var(--color-muted); font-size: var(--text-xs); } .manifest-step-proof dd { margin: 0; max-width: 72ch; }
.manifest-step-day { padding: 0 0 var(--space-sm) calc(20px + var(--space-sm)); color: var(--color-muted); font-weight: 500; } .manifest-step + .manifest-step-day { padding-top: var(--space-2xs); }
.manifest-sheet { display: flex; flex-direction: column; gap: var(--space-xs); min-width: 0; } .manifest-sheet .manifest-scroll { flex: 0 1 auto; } .manifest-sheet table { width: 100%; } .manifest-sheet :is(th, td) { padding: 0; } .manifest-sheet tfoot td { padding: var(--space-xs) var(--space-xs); border-bottom: 0; font-weight: 600; } .manifest-sheet tfoot td:first-child { font-weight: 400; color: var(--color-muted); } .manifest-sheet tfoot td.num { font-weight: 600; color: var(--color-ink); }
.manifest-sheet input:not([type="checkbox"]) { width: 100%; min-width: 72px; min-height: 36px; padding: 0 var(--space-xs); border: 0; border-radius: 6px; background: transparent; text-overflow: ellipsis; } .manifest-sheet input:not([type="checkbox"]):hover { background: var(--color-paper-2); } .manifest-sheet input:not([type="checkbox"]):focus { outline: 2px solid var(--color-focus); outline-offset: -2px; background: var(--color-paper-3); } .manifest-sheet input[type="checkbox"] { margin: 8px; display: block; } .manifest-sheet .num input { text-align: right; } .manifest-sheet th input { font-weight: 500; color: var(--color-muted); }
.manifest-sheet-end { width: 36px; } .manifest-sheet-end button { width: 36px; min-height: 36px; padding: 0; background: transparent; color: var(--color-muted); } .manifest-sheet-end button:hover { background: var(--glass-hover); color: var(--color-ink); } .manifest-sheet-tools { flex: none; }
.manifest-note { position: fixed; left: 50%; bottom: var(--space-sm); z-index: 9997; transform: translateX(-50%); max-width: calc(100% - 24px); padding: var(--space-xs) var(--space-md); border-radius: var(--radius-pill); background: var(--tip); color: var(--tip-ink); font-size: var(--text-xs); }
.manifest-tip { position: fixed; left: 0; top: 0; z-index: 9999; pointer-events: none; max-width: min(360px, 90vw); padding: var(--space-xs) var(--space-sm); background: var(--tip); color: var(--tip-ink); border-radius: 10px; box-shadow: var(--shadow-float); font-size: var(--text-xs); line-height: 1.5; }
.manifest-tip b { display: block; font-weight: 500; margin-bottom: var(--space-3xs); } .manifest-tip div { display: flex; align-items: baseline; gap: var(--space-xs); } .manifest-tip strong { color: var(--tip-ink); white-space: nowrap; } .manifest-tip span { color: var(--tip-muted); }
.manifest-tip i { width: 12px; height: 3px; flex: none; align-self: center; }
.manifest-problem { position: fixed; inset: auto 0 0 0; z-index: 9999; max-width: none; padding: var(--space-sm) var(--space-md); background: var(--color-paper-3); border-top: var(--rule-bar) solid var(--color-error); color: var(--color-ink); }
@keyframes manifest-grow { from { transform: scaleX(0); } }
@media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation-duration: 0.01ms !important; animation-iteration-count: 1 !important; transition-duration: 0.01ms !important; } }
`;

/** Browsers without connection-allowlist: a drawing has no use for a direct line to another computer. */
const NO_CALLS = "for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) Object.defineProperty(window, name, { value: undefined });";

const escapeText = (text) => String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Makes a fragment from whatever came back: fences, a whole document, and tags that would load something from elsewhere are taken off. */
export function cleanFragment(raw) {
  let html = String(raw).trim().replace(/^```[\w-]*\s*\n/, '').replace(/\n?```\s*$/, '');
  html = html.replace(/^\s*(?:<\?xml[^>]*>|<!doctype[^>]*>)/i, '');
  if (/^\s*(?:<!--[\s\S]*?-->\s*)*<html[\s>]/i.test(html)) html = html.replace(/<\/?(?:html|head|body)(?:\s[^>]*)?>/gi, '').replace(/<title>[\s\S]*?<\/title>/i, '');
  html = html.replace(/<(?:link|base|meta)\b[^>]*>/gi, '').replace(/<script\b[^>]*\bsrc\s*=[^>]*>\s*(?:<\/script>)?/gi, '');
  return html.trim().slice(0, MAX_HTML);
}

const INLINE = /(<script\b(?![^>]*\btype\s*=\s*["']?(?!text\/javascript|application\/javascript))[^>]*>)([\s\S]*?)(<\/script\s*>|$)/gi;
/** A page already owns the names top, location, document and window, so `const top = 70` would stop the whole script. A block gives it a scope of its own. */
const scoped = (html) => html.replace(INLINE, (all, open, code, close) => (/\b(?:const|let|class)\s+(?:[^;\n]*,\s*)?(?:top|location|document|window)\s*[=,;{]/.test(code) ? `${open}{${code}\n}${close}` : all));

/** The first mistake that would keep a drawing's script from running at all, or null. Only read, never run. */
export function scriptProblem(html) {
  for (const [, , code] of scoped(String(html)).matchAll(INLINE)) {
    try { new Script(code); } catch (error) { return `${error.name}: ${error.message}`; }
  }
  return null;
}

export function createVisuals({ dataDir, port }) {
  const dir = join(dataDir, 'visuals');
  mkdirSync(dir, { recursive: true });
  const file = (id) => join(dir, `${id}.html`);

  function save(raw) {
    const id = `v_${randomBytes(12).toString('hex')}`;
    writeFileSync(`${file(id)}.tmp`, cleanFragment(raw));
    renameSync(`${file(id)}.tmp`, file(id));
    return id;
  }
  const read = (id) => (VALID.test(id || '') && existsSync(file(id)) ? readFileSync(file(id), 'utf8') : null);

  function wrap(fragment, { theme = 'day', title = 'Drawing' } = {}) {
    // Read on every request: small local files, and a changed runtime reaches old drawings at once.
    const tokens = readFileSync(join(WEB, 'tokens.css'), 'utf8').replace(/<\/style/gi, '<\\/style');
    const runtime = readFileSync(join(WEB, 'js', 'visual-runtime.js'), 'utf8').replace(/<\/script/gi, '<\\/script').replace(/<!--/g, '<\\!--');
    return `<!doctype html>\n<html lang="en" data-theme="${theme === 'night' ? 'night' : 'day'}">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeText(title)}</title>\n<style>\n${tokens}\n${BASE}</style>\n<script>\n${NO_CALLS}\n${runtime}</script>\n</head>\n<body>\n${scoped(fragment)}\n</body>\n</html>\n`;
  }

  function serve(id, params, res) {
    const fragment = read(id);
    const theme = params && params.get('theme') === 'night' ? 'night' : 'day';
    res.writeHead(fragment === null ? 404 : 200, headers(port));
    res.end(wrap(fragment === null ? '<p class="manifest-empty">The file for this drawing is missing. Ask Claude to draw it again.</p>' : fragment, { theme }));
  }

  return { save, read, serve, wrap };
}
