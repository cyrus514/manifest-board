// Runs inside every visual, before the drawing's own code. Gives it live data, number formats and a small chart kit
// that already follows the board's chart rules, so a drawing is short to write and right by construction.
// Inlined by server/visuals.mjs into a sandboxed frame: no network, no storage, no access to the page.
(() => {
  'use strict';
  const page = window.parent === window ? null : window.parent;
  const post = (message) => { if (page) page.postMessage(message, '*'); };
  const NONE = 'not recorded';
  const known = (v) => typeof v === 'number' && Number.isFinite(v);

  /* ---- Number formats. An unknown value is said out loud, never shown as zero. ---- */
  const trim = (v, digits) => v.toFixed(digits).replace(/\.0+$|(\.\d*?)0+$/, '$1');
  const compact = (v) => {
    const a = Math.abs(v);
    for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']]) if (a >= size * 0.9995) return trim(v / size, a / size < 99.95 ? 1 : 0) + unit;
    return trim(v, a < 10 ? 1 : 0);
  };
  const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
  const dayName = new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' });
  const shortDate = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
  /** Other apps give times as text, the board gives them in ms. Both are fine everywhere. */
  const stamp = (v) => (typeof v === 'string' ? localDay(v).getTime() : v);
  const localDay = (v) => (typeof v === 'string' && /^\d{4}-\d\d-\d\d$/.test(v) ? new Date(`${v}T12:00:00`) : new Date(v));
  const spanText = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return `${s} s`;
    const m = Math.round(s / 60);
    if (m < 60) return `${m} min`;
    const h = Math.floor(m / 60);
    if (h < 48) return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
    return `${Math.round(h / 24)} days`;
  };
  const fmt = {
    number: (v) => (!known(v) ? NONE : Math.abs(v) >= 10000 ? compact(v) : v.toLocaleString('en', { maximumFractionDigits: Math.abs(v) < 10 ? 2 : 1 })),
    tokens: (v) => (known(v) ? compact(v) : NONE),
    money: (v) => (!known(v) ? NONE : Math.abs(v) >= 1000 ? `$${Math.round(v).toLocaleString('en')}` : `$${v.toFixed(v !== 0 && Math.abs(v) < 0.01 ? 4 : 2)}`),
    percent: (v) => (known(v) ? `${trim(v * 100, Math.abs(v) < 0.1 ? 1 : 0)}%` : NONE),
    ago: (v) => { const at = stamp(v); if (!known(at)) return NONE; const ms = Math.abs(at) < 1e11 ? at : now() - at; /* an age instead of a time: say that age */ return ms < 60000 ? 'just now' : `${spanText(ms)} ago`; },
    duration: (ms) => (known(ms) ? spanText(ms) : NONE),
    time: (v) => { const at = stamp(v); return known(at) ? clock.format(at) : NONE; },
    date: (v) => { const d = localDay(v); return Number.isNaN(d.getTime()) ? NONE : shortDate.format(d); },
    day: (v) => { const d = localDay(v); return Number.isNaN(d.getTime()) ? NONE : dayName.format(d); },
  };

  /* ---- Live data ---- */
  const EMPTY = { today: { sessions: 0, prompts: 0, toolCalls: 0, outputTokens: 0 }, days: [], projects: [], models: [], tools: [] };
  let data = null;
  let offset = 0;
  const now = () => Date.now() + offset;
  const readers = new Set();
  const guarded = (fn) => (...args) => { try { return fn(...args); } catch (error) { problem(error); return undefined; } };
  const tell = (fn) => guarded(fn)({ sessions: data.sessions, stats: data.stats, now: now() });
  function receive(message) {
    data = { sessions: Array.isArray(message.sessions) ? message.sessions : [], stats: { ...EMPTY, ...(message.stats || {}) } };
    if (known(message.now)) offset = message.now - Date.now();
    for (const fn of readers) tell(fn);
  }

  /* ---- Data from other apps. A reader runs when its feed arrives and again on every update. ---- */
  const feeds = {}; // name -> { state, data, at, error, app }
  const feedReaders = new Map(); // name -> Map of reader to the time of the data it last saw
  const seen = (name) => { const f = feeds[name]; return Boolean(f && f.data !== undefined && f.data !== null); };
  /** Most drawings write their list anew for every update, and a live one can get one every second. Whoever scrolls, tabs or types in it stays where they were. */
  function inPlace(write) {
    const body = document.body; if (!body) { write(); return; }
    const pathOf = (el) => { const path = []; for (; el && el !== body && el.parentElement; el = el.parentElement) path.unshift([...el.parentElement.children].indexOf(el)); return path; };
    const at = (path) => path.reduce((el, i) => el && el.children[i], body);
    const typing = (el) => /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    const sign = (el) => [el.tagName, el.id, el.getAttribute('aria-label'), el.placeholder, typing(el) ? '' : el.textContent].join('|');
    const moved = [...body.querySelectorAll('*')].filter((el) => el.scrollTop || el.scrollLeft).map((el) => [el, pathOf(el), el.scrollTop, el.scrollLeft]);
    const had = document.activeElement; const held = had && had !== body && body.contains(had) ? { path: pathOf(had), sign: sign(had), value: had.value, from: had.selectionStart, to: had.selectionEnd } : null;
    write();
    for (const [old, path, top, left] of moved) { const el = old.isConnected ? old : at(path); if (el) { el.scrollTop = top; el.scrollLeft = left; } }
    if (!held || had.isConnected) return;
    // It may be on another line now, and what is on its old line may be something else.
    const el = [at(held.path), ...body.querySelectorAll(had.tagName)].find((other) => other && sign(other) === held.sign); if (!el) return;
    if (typing(el) && el.type !== 'file') el.value = held.value;
    el.focus({ preventScroll: true }); if (typeof held.from === 'number') el.setSelectionRange(held.from, held.to);
  }
  function tellFeed(name) {
    if (!seen(name)) return;
    const { data: value, at } = feeds[name];
    for (const [fn, last] of feedReaders.get(name) || []) if (last !== at) { feedReaders.get(name).set(fn, at); inPlace(() => guarded(fn)(value, { at })); }
    setTimeout(measure, 200); // how much there is to show is only known now
  }
  function receiveFeeds(next) {
    for (const [name, feed] of Object.entries(next || {})) { feeds[name] = feed; tellFeed(name); }
    waiting(); lookups();
  }
  /* ---- What a mini-app keeps. The board saves it with the item, so it is there after a restart and on a copy. ---- */
  let kept; // undefined until the page has said
  const keepers = new Set();
  const copy = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)));
  let handing = false;
  function receiveSaved(value) { kept = copy(value); handing = true; for (const fn of keepers) guarded(fn)(copy(kept)); handing = false; }
  function save(value) {
    if (value === null || typeof value !== 'object') throw new Error('save() takes a list or an object');
    // Saving again what was just handed over would go back and forth between two open windows.
    const same = JSON.stringify(value) === JSON.stringify(kept ?? null); const echo = handing && kept; kept = copy(value);
    if (!same && !echo) post({ type: 'manifest:save', value: kept });
  }

  /* ---- Looking something up from inside a drawing: fills in the gaps of a feed it was made with ---- */
  const looking = new Map(); // feed waiting for an answer -> the key of the question, once the page has said it
  function ask(name, values) {
    const given = Object.fromEntries(Object.entries(values || {}).map(([k, v]) => [k, String(v ?? '').trim()]));
    if (!Object.values(given).some(Boolean)) { note('Type something to look up first', true); return; }
    looking.set(String(name), null); note('Looking it up'); post({ type: 'manifest:ask', name: String(name), values: given });
  }
  let noteBox = null; let noteTimer = null;
  /** One line at the foot of the drawing, for what is going on right now. */
  function note(text, passes = false) {
    clearTimeout(noteTimer);
    if (!noteBox) { noteBox = document.createElement('p'); noteBox.className = 'manifest-note'; noteBox.setAttribute('role', 'status'); document.body.append(noteBox); }
    noteBox.textContent = text; noteBox.hidden = !text;
    if (passes) noteTimer = setTimeout(() => { noteBox.hidden = true; }, 5000);
  }
  function lookups() {
    for (const [name, key] of looking) {
      const feed = feeds[name]; if (!key || !feed || feed.key !== key || feed.state === 'loading') continue;
      looking.delete(name); if (feed.state === 'failed') note(`${feed.error}${/[.!?]$/.test(feed.error) ? '' : '.'}`, true); else if (!looking.size) note('');
    }
  }

  /* ---- The first click on a control works at once, before anybody has pressed Use ---- */
  const CONTROL = 'button, input, select, textarea, label, summary, a, [role="button"], [role="checkbox"], [role="switch"], [role="tab"], [contenteditable=""], [contenteditable="true"], [data-press]';
  // The board gives this frame the keyboard a moment after the click. Until then some browsers ignore focus(), so it is asked for again.
  let held = null;
  const hold = () => { if (held && held.isConnected && (!document.activeElement || document.activeElement === document.body)) held.focus({ preventScroll: true }); };
  window.addEventListener('focus', hold);
  window.addEventListener('pointerdown', (event) => { if (event.isTrusted) held = null; }, true);
  function press({ x, y }) {
    const at = document.elementFromPoint(x, y); const control = at && at.closest(CONTROL);
    if (!control || control.disabled) return;
    post({ type: 'manifest:pressed' });
    const target = control.matches('label') && control.control ? control.control : control;
    if (target.focus) target.focus({ preventScroll: true });
    held = target; setTimeout(() => { held = null; }, 1000);
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName) && !/^(checkbox|radio|button|submit|reset|color|file)$/.test(target.type)) return;
    const point = { bubbles: true, cancelable: true, clientX: x, clientY: y, view: window };
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) at.dispatchEvent(new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, point));
    if (at.closest('svg') || at === target || !target.click) at.dispatchEvent(new MouseEvent('click', point)); else target.click();
  }

  /* ---- A sealed frame may not send a form, and then says nothing at all. The drawing only wants to hear about it. ---- */
  const submit = (form, event) => { event.preventDefault(); form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); };
  window.addEventListener('click', (event) => { const b = event.target.closest && event.target.closest('button, input'); if (b && b.form && b.type === 'submit' && !b.disabled && !event.defaultPrevented) submit(b.form, event); });
  window.addEventListener('keydown', (event) => { const i = event.target; if (event.key === 'Enter' && !event.isComposing && !event.defaultPrevented && i.tagName === 'INPUT' && i.form && !/^(checkbox|radio|button|submit|reset|file|color|range)$/.test(i.type)) submit(i.form, event); });

  let cover = null; let grumble = false;
  /** Covers the drawing until something it asked for is there, and says what is being read or why it cannot be. */
  function waiting() {
    const names = [...feedReaders.keys()];
    const show = () => {
      if (!names.length || names.some(seen) || names.some((n) => feeds[n] && (feeds[n].state === 'blank' || feeds[n].asked))) { if (cover) { cover.remove(); cover = null; } if (grumble) { grumble = false; note(''); } return; }
      const failed = names.map((n) => feeds[n]).find((f) => f && f.state === 'failed'); const loading = names.map((n) => feeds[n]).find((f) => f && f.state === 'loading'); const sourceless = page && names.some((n) => !feeds[n]);
      const why = failed ? `${failed.error}${/[.!?]$/.test(failed.error) ? '' : '.'} Press Refresh to try again.` : 'Nothing brings this drawing its data yet. Choose Change and say which app or site has it.';
      // A drawing people use stays usable when one thing in it could not be read. It says so at the foot.
      if (!loading && (failed || sourceless) && (keepers.size || document.querySelector('input, textarea, select, button'))) { if (cover) { cover.remove(); cover = null; } grumble = true; note(why); return; }
      if (!cover) { cover = document.createElement('p'); cover.className = 'manifest-wait'; cover.setAttribute('role', 'status'); document.body.append(cover); }
      cover.textContent = loading ? `Reading ${loading.app}` : failed || sourceless ? why : !page ? 'Open this drawing on the board to see its data' : 'Reading';
    };
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', waiting, { once: true });
  }
  window.addEventListener('message', (event) => {
    if (!page || event.source !== page || !event.data) return;
    if (event.data.type === 'manifest:data') { if ('saved' in event.data) receiveSaved(event.data.saved); if (event.data.sessions) receive(event.data); receiveFeeds(event.data.feeds); }
    if (event.data.type === 'manifest:press') press(event.data);
    if (event.data.type === 'manifest:asked') { looking.set(event.data.name, event.data.key); lookups(); }
    if (event.data.type === 'manifest:refused') { looking.delete(event.data.name); note(event.data.message, true); }
    if (event.data.type === 'manifest:theme' && /^(day|night)$/.test(event.data.theme)) document.documentElement.dataset.theme = event.data.theme;
  });

  /* ---- Errors are shown in the drawing in plain words, and told to the page ---- */
  let shown = null;
  function problem(error) {
    const message = String((error && error.message) || error || 'unknown error').replace(/^(?:Uncaught )?(?:\w*Error: )?/, '').slice(0, 300);
    if (/ResizeObserver loop/.test(message)) return;
    post({ type: 'manifest:error', message });
    const show = () => {
      if (!shown) { shown = document.createElement('p'); shown.className = 'manifest-problem'; shown.setAttribute('role', 'alert'); document.body.append(shown); }
      shown.textContent = `This drawing hit a problem: ${message}`;
    };
    if (document.body) show(); else document.addEventListener('DOMContentLoaded', show, { once: true });
  }
  window.addEventListener('error', (event) => { if (event.message) problem(event.message); });
  window.addEventListener('unhandledrejection', (event) => problem(event.reason));

  /* ---- Building elements. Strings always become text, never markup. ---- */
  const SVG = new Set('svg g path rect circle ellipse line polyline polygon text tspan textPath defs marker clipPath mask foreignObject use symbol pattern'.split(' '));
  function h(tag, attrs, ...children) {
    const node = SVG.has(tag) ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
    if (tag === 'button') node.type = 'button';
    for (const [key, value] of Object.entries(attrs || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), guarded(value));
      else if (key === 'text') node.textContent = value;
      else if (key === 'style' && typeof value === 'object') { for (const [k, v] of Object.entries(value)) if (k.startsWith('--')) node.style.setProperty(k, v); else node.style[k] = v; }
      else node.setAttribute(key === 'className' ? 'class' : key, value === true ? '' : value);
    }
    for (const child of children.flat(Infinity)) if (child !== null && child !== undefined && child !== false) node.append(child instanceof Node ? child : String(child));
    return node;
  }
  const find = (node) => { const el = typeof node === 'string' ? document.querySelector(node) : node; if (!el) throw new Error(`there is no ${node} to draw in`); return el; };

  /* ---- Tooltip: same words on hover and on keyboard focus ---- */
  let tipBox = null;
  function showTip(title, rows, x, y) {
    if (!tipBox) { tipBox = h('div', { class: 'manifest-tip', 'aria-hidden': 'true' }); document.body.append(tipBox); }
    tipBox.replaceChildren(title ? h('b', { class: 'manifest-tip-title', text: title }) : '', ...rows.map(([label, value, color]) => h('div', null, color ? h('i', { style: { background: color } }) : null, h('strong', { text: value ?? NONE }), h('span', { text: label ?? '' }))));
    tipBox.hidden = false;
    const box = tipBox.getBoundingClientRect();
    const left = x + 14 + box.width > innerWidth - 8 ? x - 14 - box.width : x + 14;
    tipBox.style.transform = `translate(${Math.max(8, Math.min(left, innerWidth - box.width - 8))}px, ${Math.max(8, Math.min(y - box.height - 10 < 8 ? y + 16 : y - box.height - 10, innerHeight - box.height - 8))}px)`;
  }
  const hideTip = () => { if (tipBox) tipBox.hidden = true; };
  const said = (title, rows) => [title, ...rows.map(([label, value]) => `${label || ''} ${value ?? NONE}`.trim())].filter(Boolean).join(', ');
  /** tip(node, title, rows) with rows [[label, value, color?]]; title and rows may be functions, read when shown. */
  function tip(node, title, rows = []) {
    const read = () => [typeof title === 'function' ? title() : title, (typeof rows === 'function' ? rows() : rows) || []];
    const at = (x, y) => { const [t, r] = read(); showTip(t, r, x, y); };
    node.addEventListener('pointermove', guarded((e) => at(e.clientX, e.clientY)));
    node.addEventListener('pointerleave', hideTip);
    node.addEventListener('focus', guarded(() => { if (!node.matches(':focus-visible')) return; const b = node.getBoundingClientRect(); at(b.x + b.width / 2, b.y); }));
    node.addEventListener('blur', hideTip);
    if (!node.hasAttribute('tabindex') && !/^(A|BUTTON|INPUT|SELECT|TEXTAREA)$/.test(node.tagName)) node.setAttribute('tabindex', '0');
    if (!node.hasAttribute('aria-label')) node.setAttribute('aria-label', said(...read()));
    return node;
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape') hideTip(); });

  /* ---- Charts ---- */
  const series = (i) => `var(--s${(i % 8) + 1})`;
  function ticks(max, count = 4) {
    if (!(max > 0)) return [0, 1];
    const rough = max / count; const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * power).find((s) => s >= rough * 0.999) || rough;
    const out = [];
    for (let i = 0; i * step < max + step * 0.999; i += 1) out.push(Number((i * step).toPrecision(12)));
    return out;
  }
  const pen = document.createElement('canvas').getContext('2d');
  const wide = (text, size = 12, weight = 400) => { pen.font = `${weight} ${size}px -apple-system, BlinkMacSystemFont, system-ui, sans-serif`; return pen.measureText(text).width; };
  const quiet = matchMedia('(prefers-reduced-motion: reduce)');

  /** Draws now, again when the box changes size, and again only when the figures really changed. */
  const charts = new WeakMap();
  function chart(target, options, draw) {
    const node = find(target);
    const seen = JSON.stringify(options) || '';
    let state = charts.get(node);
    if (state && state.seen === seen && state.draw === draw) { state.options = options; return node; }
    if (!state) {
      state = { table: false, first: true, w: 0, h: 0 };
      charts.set(node, state);
      new ResizeObserver(() => { if (Math.abs(node.clientWidth - state.w) > 1 || Math.abs(node.clientHeight - state.h) > 1) state.paint(); }).observe(node);
    }
    Object.assign(state, { options, seen, draw });
    state.paint = guarded(() => {
      const focus = node.contains(document.activeElement) ? document.activeElement.dataset.key : null;
      hideTip();
      state.w = node.clientWidth; state.h = node.clientHeight;
      node.classList.add('manifest-chart');
      draw(node, state.options, state);
      state.w = node.clientWidth; state.h = node.clientHeight;
      if (focus) { const again = [...node.querySelectorAll('[data-key]')].find((el) => el.dataset.key === focus); if (again) again.focus({ preventScroll: true }); }
      if (state.first && state.w) state.first = false;
    });
    state.paint();
    return node;
  }

  const nothing = (node, text) => node.replaceChildren(h('p', { class: 'manifest-empty', text: text || (feedReaders.size ? 'Nothing here right now' : 'Nothing recorded yet. This fills in by itself as you work.') }));
  const legend = (items, shape) => h('ul', { class: `manifest-legend is-${shape}` }, items.map((s) => h('li', null, h('i', { style: { background: s.color } }), s.name)));
  const colored = (list) => list.map((s, i) => ({ ...s, color: s.color || series(i) }));
  /** Past eight series the rest fold into Other, so a ninth colour is never made up. */
  function folded(list) {
    if (list.length <= 8) return colored(list);
    const rest = list.slice(7);
    return colored([...list.slice(0, 7), { name: `${rest.length} others`, color: 'var(--s-other)', values: rest[0].values.map((_, i) => rest.reduce((sum, s) => (known(s.values[i]) ? (sum || 0) + s.values[i] : sum), null)) }]);
  }
  /** Legend on the left, a switch to the plain figures on the right. */
  function head(state, list, shape) {
    return h('div', { class: 'manifest-head' }, list.length > 1 ? legend(list, shape) : h('span'), h('button', { class: 'manifest-switch', 'data-key': 'switch', onclick: () => { state.table = !state.table; state.paint(); } }, state.table ? 'Show chart' : 'Show table'));
  }

  /** Ranked horizontal bars. rows: [{label, value, note?, color?, onOpen?}] */
  function bars(target, options) {
    return chart(target, options, drawBars);
  }
  function drawBars(node, { rows = [], format = fmt.number, sort = true, color, empty, limit }, state) {
    let list = [...rows];
    if (!list.length) return nothing(node, empty);
    if (sort) list.sort((a, b) => (known(b.value) ? b.value : -Infinity) - (known(a.value) ? a.value : -Infinity));
    const fits = Math.max(3, Math.floor((state.h > 120 ? state.h : 600) / 28));
    const cap = Math.min(limit || Infinity, fits);
    if (list.length > cap) {
      const rest = list.slice(cap - 1); const sum = rest.filter((r) => known(r.value));
      list = [...list.slice(0, cap - 1), { label: `${rest.length} more`, value: sum.length ? sum.reduce((t, r) => t + r.value, 0) : null, rest: true }];
    }
    const max = Math.max(...list.map((r) => (known(r.value) ? r.value : 0)), 0) || 1;
    const names = Math.min(node.clientWidth * 0.36, Math.max(...list.map((r) => wide(String(r.label ?? ''), 14))) + 4);
    const values = Math.max(...list.map((r) => wide(format(r.value), 14, 500))) + 4;
    const items = list.map((r, i) => {
      const row = h(r.onOpen ? 'button' : 'div', { class: 'manifest-bar', 'data-key': `bar${i}`, onclick: r.onOpen }, h('span', { class: 'manifest-bar-name', text: r.label ?? '' }),
        h('span', { class: 'manifest-bar-track' }, known(r.value) ? h('i', { style: { width: `max(2px, calc((100% - ${values + 8}px) * ${Math.max(0, r.value) / max}))`, background: r.rest ? 'var(--s-other)' : r.color || color || series(0) } }) : null, h('span', { class: known(r.value) ? 'manifest-bar-value' : 'manifest-bar-value is-unknown', text: format(r.value) })));
      return tip(row, String(r.label ?? ''), [['', format(r.value)], ...(r.note ? [].concat(r.note).map((n) => (Array.isArray(n) ? n : ['', n])) : [])]);
    });
    node.replaceChildren(h('div', { class: state.first && !quiet.matches ? 'manifest-bars is-new' : 'manifest-bars', role: 'group', style: { '--names': `${Math.ceil(names)}px` } }, items));
    return undefined;
  }

  /** The shared frame for columns and lines: clean ticks, hairline grid, selective x labels, one reading per x. */
  function plot(node, options, state, kind) {
    const { x = [], format = fmt.number, titles, target, empty } = options;
    const list = folded((options.series || []).map((s) => ({ ...s, values: x.map((_, i) => (known(s.values && s.values[i]) ? s.values[i] : null)) })));
    if (!x.length || !list.some((s) => s.values.some((v) => v))) return nothing(node, empty);
    const stacked = kind === 'columns' && options.stacked !== false;
    const title = (i) => String((titles && titles[i]) ?? x[i]);
    const sum = (i) => list.reduce((t, s) => (known(s.values[i]) ? (t || 0) + s.values[i] : t), null);
    const reading = (i) => [...(stacked ? [...list].reverse() : list).map((s) => [list.length > 1 || s.name ? s.name : '', format(s.values[i]), list.length > 1 ? s.color : null]), ...(stacked && list.length > 1 ? [['in total', format(sum(i))]] : []), ...(target ? [[target.label, format(target.value)]] : [])];
    const top = head(state, list, kind);
    if (state.table) {
      const box = h('div', { class: 'manifest-plot' });
      node.replaceChildren(top, box);
      fillTable(box, { columns: [{ label: '', value: (i) => title(i) }, ...list.map((s) => ({ label: s.name || 'Value', value: (i) => s.values[i], format }))], rows: x.map((_, i) => i) });
      return undefined;
    }
    const box = h('div', { class: 'manifest-plot' });
    node.replaceChildren(top, box);
    if (box.clientHeight < 100) box.style.minHeight = '220px';
    const W = box.clientWidth; const H = box.clientHeight;
    const peak = Math.max(target ? target.value : 0, ...x.map((_, i) => (stacked ? sum(i) || 0 : Math.max(0, ...list.map((s) => s.values[i] || 0)))));
    const marks = ticks(peak, H > 260 ? 5 : 3); const high = marks[marks.length - 1];
    const left = Math.ceil(Math.max(...marks.map((t) => wide(format(t))))) + 10;
    const last = list.map((s) => { let i = x.length - 1; while (i >= 0 && !known(s.values[i])) i -= 1; return { s, i }; }).filter((e) => e.i >= 0);
    const ends = kind === 'lines' ? last.map((e) => ({ ...e, text: format(e.s.values[e.i]) })) : [];
    const right = kind === 'lines' ? Math.ceil(Math.max(0, ...ends.map((e) => wide(e.text, 12, 500)))) + 14 : 4;
    const roof = 18; const floor = H - 26;
    const inner = Math.max(10, W - left - right);
    const band = kind === 'lines' ? inner / Math.max(1, x.length - 1) : inner / x.length;
    const px = (i) => (kind === 'lines' ? (x.length === 1 ? left + inner / 2 : left + i * band) : left + (i + 0.5) * band);
    const py = (v) => floor - (v / high) * (floor - roof);
    const svg = h('svg', { width: W, height: H, viewBox: `0 0 ${W} ${H}`, tabindex: 0, 'data-key': 'plot', role: 'img', 'aria-label': `Chart with ${x.length} points. Use the left and right arrow keys to read them.` });
    for (const t of marks) svg.append(h('line', { x1: left, x2: W - right, y1: py(t), y2: py(t), class: t === 0 ? 'manifest-base' : 'manifest-grid' }), h('text', { x: left - 8, y: py(t) + 4, 'text-anchor': 'end', class: 'manifest-axis' }, format(t)));
    const every = Math.max(1, Math.ceil((Math.max(...x.map((l) => wide(String(l)))) + 14) / band));
    x.forEach((label, i) => {
      if ((x.length - 1 - i) % every) return;
      const half = wide(String(label)) / 2; const at = Math.max(half, Math.min(W - half, px(i)));
      svg.append(h('text', { x: at, y: H - 6, 'text-anchor': 'middle', class: 'manifest-axis' }, String(label)));
    });
    const cursor = h(kind === 'lines' ? 'line' : 'rect', kind === 'lines' ? { y1: roof, y2: floor, class: 'manifest-cross', visibility: 'hidden' } : { y: roof, height: floor - roof, width: band, class: 'manifest-band', visibility: 'hidden' });
    svg.append(cursor);
    const dots = [];
    if (kind === 'lines') {
      for (const s of list) {
        const runs = []; let run = null;
        s.values.forEach((v, i) => { if (!known(v)) { run = null; return; } if (!run) runs.push(run = []); run.push([px(i), py(v)]); });
        for (const points of runs) {
          const path = points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join('');
          if (list.length === 1 && options.area !== false && points.length > 1) svg.append(h('path', { d: `${path}L${points.at(-1)[0]} ${floor}L${points[0][0]} ${floor}Z`, class: 'manifest-area', style: { fill: s.color } }));
          svg.append(points.length > 1 ? h('path', { d: path, class: 'manifest-line', style: { stroke: s.color } }) : h('circle', { cx: points[0][0], cy: points[0][1], r: 4, class: 'manifest-dot', style: { fill: s.color } }));
        }
      }
      const placed = [];
      for (const e of [...ends].sort((a, b) => py(a.s.values[a.i]) - py(b.s.values[b.i]))) {
        const at = { x: px(e.i), y: py(e.s.values[e.i]) };
        svg.append(h('circle', { cx: at.x, cy: at.y, r: 4, class: 'manifest-dot', style: { fill: e.s.color } }));
        if (e.i !== x.length - 1 || placed.some((y) => Math.abs(y - at.y) < 15)) continue;
        placed.push(at.y);
        svg.append(h('text', { x: at.x + 9, y: at.y + 4, class: 'manifest-end' }, e.text));
      }
      for (const s of list) dots.push(svg.appendChild(h('circle', { r: 5, class: 'manifest-dot', visibility: 'hidden', style: { fill: s.color } })));
    } else {
      const each = stacked ? 1 : list.length;
      const thick = Math.max(2, Math.min(24, (band * 0.72 - (each - 1) * 2) / each));
      const block = (cx, y0, y1, color, capped) => { const y = Math.min(y0, y1); const tall = Math.abs(y1 - y0); const r = capped ? Math.min(4, tall, thick / 2) : 0; return h('path', { d: `M${cx} ${y + tall}V${y + r}Q${cx} ${y} ${cx + r} ${y}H${cx + thick - r}Q${cx + thick} ${y} ${cx + thick} ${y + r}V${y + tall}Z`, style: { fill: color } }); };
      const best = x.reduce((b, _, i) => ((sum(i) || 0) > (sum(b) || 0) ? i : b), 0);
      x.forEach((_, i) => {
        const start = px(i) - (thick * each + (each - 1) * 2) / 2;
        if (stacked) {
          let total = 0; const filled = list.filter((s) => s.values[i] > 0);
          filled.forEach((s, k) => { const from = py(total); total += s.values[i]; const to = py(total); const gap = k ? 2 : 0; if (from - to - gap > 0.5 || k === 0) svg.append(block(start, from - gap, to, s.color, k === filled.length - 1)); });
        } else list.forEach((s, k) => { if (s.values[i] > 0) svg.append(block(start + k * (thick + 2), floor, py(s.values[i]), s.color, true)); });
      });
      if (stacked && !target) svg.append(h('text', { x: Math.max(left + wide(format(sum(best)), 12, 500) / 2, Math.min(W - wide(format(sum(best)), 12, 500) / 2, px(best))), y: py(sum(best)) - 6, 'text-anchor': 'middle', class: 'manifest-end' }, format(sum(best))));
    }
    if (target && known(target.value)) svg.append(h('line', { x1: left, x2: W - right, y1: py(target.value), y2: py(target.value), class: 'manifest-target' }), h('text', { x: left + 4, y: py(target.value) - 6, class: 'manifest-end' }, `${target.label} ${format(target.value)}`));
    let active = -1;
    const read = (i, cx, cy) => {
      active = i; cursor.setAttribute('visibility', 'visible');
      if (kind === 'lines') { cursor.setAttribute('x1', px(i)); cursor.setAttribute('x2', px(i)); list.forEach((s, k) => { const on = known(s.values[i]); dots[k].setAttribute('visibility', on ? 'visible' : 'hidden'); if (on) { dots[k].setAttribute('cx', px(i)); dots[k].setAttribute('cy', py(s.values[i])); } }); } else cursor.setAttribute('x', px(i) - band / 2);
      showTip(title(i), reading(i), cx, cy);
    };
    const leave = () => { active = -1; cursor.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); hideTip(); };
    const nearest = (offsetX) => Math.max(0, Math.min(x.length - 1, kind === 'lines' ? Math.round((offsetX - left) / band) : Math.floor((offsetX - left) / band)));
    svg.addEventListener('pointermove', guarded((e) => { const b = svg.getBoundingClientRect(); read(nearest((e.clientX - b.x) * (W / b.width)), e.clientX, e.clientY); }));
    svg.addEventListener('pointerleave', leave);
    svg.addEventListener('blur', leave);
    const speak = svg.appendChild(h('desc'));
    const step = (i) => { const b = svg.getBoundingClientRect(); read(i, b.x + px(i), b.y + roof + 30); speak.textContent = said(title(i), reading(i)); svg.setAttribute('aria-label', speak.textContent); };
    svg.addEventListener('focus', guarded(() => { if (svg.matches(':focus-visible')) step(x.length - 1); }));
    svg.addEventListener('keydown', guarded((e) => {
      const to = { ArrowLeft: active - 1, ArrowRight: active + 1, Home: 0, End: x.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault(); step(Math.max(0, Math.min(x.length - 1, to)));
    }));
    if (list.length === 1 && options.onOpen) { svg.style.cursor = 'pointer'; svg.addEventListener('click', guarded(() => { if (active >= 0) options.onOpen(active); })); }
    box.replaceChildren(svg);
    return undefined;
  }
  const drawColumns = (node, options, state) => plot(node, options, state, 'columns');
  const drawLines = (node, options, state) => plot(node, options, state, 'lines');

  /** Lengths of time on one clock. rows: [{label, spans:[{from, to, title?, color?}], onOpen?}] or [{label, from, to}] */
  function drawSpans(node, options, state) {
    const at = now();
    const rows = (options.rows || []).map((r) => ({ ...r, spans: (r.spans || [r]).filter((s) => known(s.from)).map((s) => ({ ...s, to: known(s.to) ? s.to : at })) })).filter((r) => r.spans.length);
    if (!rows.length) return nothing(node, options.empty);
    const all = rows.flatMap((r) => r.spans);
    let from = known(options.from) ? options.from : Math.min(...all.map((s) => s.from));
    let to = known(options.to) ? options.to : Math.max(...all.map((s) => s.to));
    if (to - from < 60000) { from -= 30000; to += 30000; }
    const kinds = (options.legend || []).map((s, i) => ({ ...s, color: s.color || series(i) }));
    const H = 3600000;
    const names = Math.min(node.clientWidth * 0.36, Math.max(...rows.map((r) => wide(String(r.label ?? ''), 14))) + 4);
    const track = Math.max(80, node.clientWidth - names - 12 - 12);
    const fits = Math.max(2, Math.floor(track / 72));
    const step = [H / 12, H / 6, H / 4, H / 2, H, 2 * H, 3 * H, 6 * H, 12 * H, 24 * H, 48 * H, 168 * H, 720 * H].find((s) => (to - from) / s <= fits) || 2160 * H;
    const midnight = new Date(from); midnight.setHours(0, 0, 0, 0);
    const marks = [];
    for (let t = midnight.getTime(); t <= to; t += step) if (t >= from) marks.push(t);
    const place = (t) => `${(Math.max(0, Math.min(1, (t - from) / (to - from))) * 100).toFixed(3)}%`;
    const label = (t) => (step >= 24 * H ? fmt.date(t) : fmt.time(t));
    const inToday = at >= from && at <= to + 60000;
    const lines = rows.map((r, i) => {
      const row = h(r.onOpen ? 'button' : 'div', { class: 'manifest-span-row', 'data-key': `span${i}`, onclick: r.onOpen }, h('span', { class: 'manifest-bar-name', text: r.label ?? '' }), h('span', { class: 'manifest-span-track' }, r.spans.filter((s) => s.to >= from && s.from <= to).map((s) => h('i', { style: { left: place(s.from), width: `max(4px, calc(${place(s.to)} - ${place(s.from)}))`, background: s.color || r.color || series(0) } }))));
      return tip(row, String(r.label ?? ''), () => [...r.spans.slice(0, 6).map((s) => [`${fmt.time(s.from)} to ${s.to >= at - 60000 ? 'now' : fmt.time(s.to)}${s.title ? `, ${s.title}` : ''}`, fmt.duration(s.to - s.from), kinds.length ? s.color || r.color : null]), ...(r.spans.length > 6 ? [['more', String(r.spans.length - 6)]] : []), ...(r.note ? [].concat(r.note).map((n) => (Array.isArray(n) ? n : ['', n])) : [])]);
    });
    const grid = h('div', { class: 'manifest-span-grid' }, marks.map((t) => h('i', { style: { left: place(t) } })), inToday ? h('i', { class: 'is-now', style: { left: place(at) } }) : null);
    const taken = inToday ? (at - from) / (to - from) : -9;
    const axis = h('div', { class: 'manifest-span-axis' }, marks.filter((t) => Math.abs((t - from) / (to - from) - taken) * track > 58).map((t) => h('span', { style: { left: place(t) }, text: label(t) })), inToday ? h('span', { class: 'is-now', style: { left: place(at) }, text: 'now' }) : null);
    node.replaceChildren(...(kinds.length > 1 ? [legend(kinds, 'columns')] : []), h('div', { class: 'manifest-spans', style: { '--names': `${Math.ceil(names)}px` } }, axis, h('div', { class: 'manifest-span-body' }, grid, lines)));
    return undefined;
  }

  /** columns: [{label, value: key or fn(row), format?, align?}], rows, onOpen?(row) */
  function fillTable(node, { columns = [], rows = [], empty, onOpen }) {
    if (!rows.length) return nothing(node, empty);
    const get = (c, row) => (typeof c.value === 'function' ? c.value(row) : row[c.value ?? c.label]);
    const numeric = columns.map((c) => (c.align ? c.align === 'right' : Boolean(c.format) || rows.some((r) => typeof get(c, r) === 'number')));
    const cell = (c, row) => { const v = get(c, row); return v === null || v === undefined || v === '' ? NONE : c.format ? c.format(v) : typeof v === 'number' ? fmt.number(v) : String(v); };
    const box = h('div', { class: 'manifest-scroll', tabindex: 0, role: 'group', 'aria-label': `Table with ${rows.length} rows` }, h('table', null, h('thead', null, h('tr', null, columns.map((c, i) => h('th', { scope: 'col', class: numeric[i] ? 'num' : null, text: c.label })))),
      h('tbody', null, rows.map((row) => h('tr', null, columns.map((c, i) => { const text = cell(c, row); return h('td', { class: [numeric[i] ? 'num' : '', text === NONE ? 'muted' : ''].join(' ').trim() || null }, i === 0 && onOpen ? h('button', { class: 'manifest-open', onclick: () => onOpen(row), text }) : text); }))))));
    node.replaceChildren(box);
    if (box.scrollHeight > box.clientHeight + 8) node.append(h('p', { class: 'manifest-more', text: `${rows.length} rows. Scroll to see the rest.` }));
    else box.removeAttribute('tabindex');
    return undefined;
  }

  /* ---- Steps: what happened, in order. Pressing one shows what it rests on. ---- */
  const OUTCOME = { done: 'Done', part: 'Partly done', planned: 'Planned', failed: 'Did not work', stopped: 'Stopped', working: 'Working on it', unclear: 'Not clear from the record', joined: 'Went on with your next message' };
  const MARK = { done: 'M5.5 10.2l3 3 6-6.4', failed: 'M7 7l6 6M13 7l-6 6', part: 'M6.5 10h7', stopped: 'M7.5 7.5h5v5h-5z', unclear: 'M8 8.2a2 2 0 1 1 2.6 1.9c-.5.2-.6.5-.6 1.1M10 13.4v.1' };
  const markOf = (outcome) => h('svg', { width: 20, height: 20, viewBox: '0 0 20 20', class: 'manifest-step-mark', 'data-outcome': outcome, 'aria-hidden': 'true' }, h('circle', { cx: 10, cy: 10, r: 9 }), MARK[outcome] ? h('path', { d: MARK[outcome] }) : null);
  /** rows: [{title, detail?, note?, outcome?, from?, to?, proof?: [{at?, kind, text}]}], in order. `outcome` is one of OUTCOME. */
  function drawSteps(node, { rows = [], empty }, state) {
    if (!rows.length) return nothing(node, empty || 'No steps to show yet');
    state.open ||= new Set();
    const days = new Set(rows.map((r) => (known(stamp(r.from)) ? new Date(stamp(r.from)).toDateString() : null)).filter(Boolean)); let day = null;
    const items = rows.flatMap((r, i) => {
      const from = stamp(r.from); const to = stamp(r.to); const key = `${r.title}|${r.from ?? i}`; const proof = r.proof || []; const isOpen = state.open.has(key); const outcome = OUTCOME[r.outcome] ? r.outcome : 'plain';
      const when = !known(from) ? '' : known(to) && fmt.time(to) !== fmt.time(from) ? `${fmt.time(from)} to ${fmt.time(to)}` : fmt.time(from);
      const say = [OUTCOME[outcome], when, r.note].filter(Boolean).join(', ');
      const title = h('span', { class: 'manifest-step-title', text: r.title ?? '' });
      const body = h('div', { class: 'manifest-step-body' },
        proof.length ? h('button', { class: 'manifest-step-open', 'data-key': `step${i}`, 'aria-expanded': String(isOpen), onclick: () => { if (isOpen) state.open.delete(key); else state.open.add(key); state.paint(); } }, title, h('span', { class: 'manifest-step-more', text: isOpen ? 'Hide' : 'Why' })) : title,
        r.detail ? h('p', { text: r.detail }) : null, say ? h('small', { 'data-outcome': outcome, text: say }) : null,
        isOpen ? h('dl', { class: 'manifest-step-proof' }, proof.map((p) => h('div', null, h('dt', { text: [p.kind, known(stamp(p.at)) ? fmt.time(p.at) : null].filter(Boolean).join(', ') }), h('dd', { text: p.times > 1 ? `${p.text} (${p.times} times)` : p.text ?? '' })))) : null);
      const out = [];
      const today = known(from) ? new Date(from).toDateString() : day;
      if (days.size > 1 && today !== day) { day = today; out.push(h('li', { class: 'manifest-step-day', text: fmt.day(from) })); }
      out.push(h('li', { class: 'manifest-step', 'data-outcome': outcome }, outcome === 'plain' ? h('span', { class: 'manifest-step-number', 'aria-hidden': 'true', text: String(i + 1) }) : markOf(outcome), body));
      return out;
    });
    const top = node.querySelector('.manifest-steps')?.scrollTop || 0;
    const list = h('ol', { class: 'manifest-steps' }, items); node.replaceChildren(list); list.scrollTop = top;
    return undefined;
  }

  /* ---- A table people can type in. It keeps itself, and other drawings can read it. ---- */
  const NUMERIC = new Set(['number', 'money', 'percent']);
  const toNumber = (text) => { const t = String(text ?? '').replace(/[\s,$%]/g, ''); return t !== '' && Number.isFinite(Number(t)) ? Number(t) : null; };
  function cleanSheet(value) {
    const columns = (Array.isArray(value && value.columns) ? value.columns : []).slice(0, 30).map((c) => (typeof c === 'string' ? { name: c } : { ...c, name: String((c && c.name) ?? '') }));
    if (!columns.length) columns.push({ name: 'Name' }, { name: 'Value' });
    const rows = (Array.isArray(value && value.rows) ? value.rows : []).slice(0, 2000).map((r) => columns.map((c, i) => { const v = Array.isArray(r) ? r[i] : r && r[c.name]; return v === undefined ? null : v; }));
    // A column nobody named a kind for is a number column when that is all it holds.
    columns.forEach((c, i) => { if (!c.kind) { const filled = rows.map((r) => r[i]).filter((v) => v !== null && v !== ''); if (filled.length && filled.every((v) => typeof v === 'number')) c.kind = 'number'; } });
    return { columns, rows };
  }
  /** sheet(el, {start: {columns: [{name, kind}], rows: [[...]]}, onChange(table)}). kind: text, number, money, percent, date or check. */
  function sheet(target, { start, onChange } = {}) {
    const node = find(target); node.classList.add('manifest-sheet'); let table = cleanSheet(start); let drawn = '';
    const tell = () => { if (onChange) guarded(onChange)(copy(table)); };
    const keep = () => { drawn = JSON.stringify(table); save(table); tell(); };
    const show = (c, v) => (v === null || v === undefined || v === '' ? '' : typeof v === 'number' && c.kind === 'money' ? `${v < 0 ? '-' : ''}$${Math.abs(v).toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : typeof v === 'number' && c.kind === 'percent' ? fmt.percent(v / 100) : typeof v === 'number' ? v.toLocaleString() : String(v));
    const read = (c, text) => { const t = text.trim(); if (t === '') return null; if (NUMERIC.has(c.kind)) { const n = toNumber(t); return n === null ? t : n; } return t; };
    const focusOn = (key) => { const el = node.querySelector(`[data-key="${key}"]`); if (el) el.focus(); };
    /** A column takes its kind from what is typed into it first, as in any spreadsheet. */
    const settle = (i) => { const c = table.columns[i]; const filled = table.rows.map((r) => r[i]).filter((v) => v !== null && v !== ''); if (!c.kind && filled.length && filled.every((v) => typeof v === 'number' || toNumber(v) !== null)) { c.kind = filled.some((v) => /\$/.test(v)) ? 'money' : 'number'; for (const r of table.rows) if (r[i] !== null && r[i] !== '') r[i] = toNumber(r[i]); return true; } return false; };
    // Days, years, ranks and rates are numbers too, but nobody wants them added up.
    const adds = (c) => (typeof c.total === 'boolean' ? c.total : c.kind === 'money' || (c.kind === 'number' && !/\b(?:day|date|year|month|week|no|nr|number|rank|rating|score|age|id|rate|temp\w*|version|level|priority|order|position|grade|average|avg|per)\b|^#/i.test(c.name)));
    const sum = (i) => { const all = table.rows.map((r) => r[i]).filter((v) => typeof v === 'number'); return all.length ? Math.round(all.reduce((a, b) => a + b, 0) * 1e6) / 1e6 : null; };
    const filled = () => table.rows.filter((r) => r.some((v) => v !== null && v !== '' && v !== false)).length; // the empty line at the end is not a row yet
    function foot() { const rows = filled(); const cells = node.querySelectorAll('tfoot td'); table.columns.forEach((c, i) => { if (cells[i]) cells[i].textContent = adds(c) ? show(c, sum(i)) : i === 0 ? `${rows} ${rows === 1 ? 'row' : 'rows'}` : ''; }); }
    function draw() {
      const held = node.contains(document.activeElement) ? document.activeElement.dataset.key : null; const top = node.querySelector('.manifest-scroll')?.scrollTop || 0;
      const cell = (row, r, c, i) => {
        const label = `${c.name || `Column ${i + 1}`}, row ${r + 1}`;
        if (c.kind === 'check') return h('input', { type: 'checkbox', checked: row[i] === true, 'data-key': `c${r}-${i}`, 'aria-label': label, onchange: (e) => { row[i] = e.target.checked; keep(); } });
        const input = h('input', { type: c.kind === 'date' ? 'date' : 'text', 'data-key': `c${r}-${i}`, 'aria-label': label, inputmode: NUMERIC.has(c.kind) ? 'decimal' : null,
          onfocus: (e) => { if (typeof row[i] === 'number') e.target.value = String(row[i]); },
          onblur: (e) => { if (c.kind !== 'date') e.target.value = show(c, row[i]); },
          onchange: (e) => { const before = row[i]; row[i] = read(c, e.target.value); if (row[i] === before) return; if (settle(i)) { keep(); draw(); } else { keep(); foot(); } },
          onkeydown: (e) => { if (e.key !== 'Enter' || e.isComposing) return; e.preventDefault(); e.target.blur(); if (r + 1 === table.rows.length) add(i); else focusOn(`c${r + 1}-${i}`); } });
        input.value = c.kind === 'date' ? String(row[i] ?? '').slice(0, 10) : show(c, row[i]); return input;
      };
      const body = table.rows.map((row, r) => h('tr', null, table.columns.map((c, i) => h('td', { class: NUMERIC.has(c.kind) ? 'num' : null }, cell(row, r, c, i))), h('td', { class: 'manifest-sheet-end' }, h('button', { 'aria-label': `Remove row ${r + 1}`, title: 'Remove this row', onclick: () => { table.rows.splice(r, 1); keep(); draw(); } }, h('svg', { width: 14, height: 14, viewBox: '0 0 14 14', 'aria-hidden': 'true' }, h('path', { d: 'M3 3l8 8M11 3l-8 8', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round' }))))));
      const box = h('div', { class: 'manifest-scroll' }, h('table', null,
        h('thead', null, h('tr', null, table.columns.map((c, i) => { const input = h('input', { type: 'text', 'data-key': `h${i}`, 'aria-label': `Name of column ${i + 1}`, placeholder: `Column ${i + 1}`, onchange: (e) => { c.name = e.target.value.trim(); keep(); } }); input.value = c.name; return h('th', { scope: 'col', class: NUMERIC.has(c.kind) ? 'num' : null }, input); }), h('th', { class: 'manifest-sheet-end' }))),
        h('tbody', null, body), h('tfoot', null, h('tr', null, table.columns.map((c) => h('td', { class: NUMERIC.has(c.kind) ? 'num' : null })), h('td')))));
      node.replaceChildren(box, h('div', { class: 'row manifest-sheet-tools' }, h('button', { 'data-key': 'add-row', onclick: () => add(0) }, 'Add row'), h('button', { 'data-key': 'add-column', onclick: () => { table.columns.push({ name: '' }); for (const r of table.rows) r.push(null); keep(); draw(); focusOn(`h${table.columns.length - 1}`); } }, 'Add column')));
      foot(); box.scrollTop = top; if (held) focusOn(held);
    }
    function add(i) { table.rows.push(table.columns.map((c) => (c.kind === 'check' ? false : null))); keep(); draw(); focusOn(`c${table.rows.length - 1}-${i}`); }
    draw(); tell();
    const take = (value) => { const next = cleanSheet(value || table); const text = JSON.stringify(next); if (text === drawn) return; const first = !value; table = next; drawn = text; draw(); tell(); if (first && page) save(table); };
    keepers.add(take); if (kept !== undefined) take(kept);
    return node;
  }

  /** Big figures in a row. items: [{value, label, note?}] with value already formatted. */
  function figures(target, items) {
    const node = find(target);
    node.classList.add('figures');
    node.replaceChildren(...items.map((f) => h('div', null, h('b', { class: `figure${f.value === NONE ? ' is-unknown' : ''}`, text: f.value ?? NONE }), h('span', { text: f.label }), f.note ? h('small', { text: f.note }) : null)));
    return node;
  }

  window.manifest = Object.freeze({
    get sessions() { return data ? data.sessions : []; },
    get stats() { return data ? data.stats : EMPTY; },
    get now() { return now(); },
    get theme() { return document.documentElement.dataset.theme || 'day'; },
    onData(fn) { readers.add(fn); if (data) tell(fn); return () => readers.delete(fn); },
    onFeed(name, fn) {
      const key = String(name); if (!feedReaders.has(key)) feedReaders.set(key, new Map());
      feedReaders.get(key).set(fn, null); tellFeed(key); if (data) waiting();
      return () => feedReaders.get(key).delete(fn);
    },
    /** onSaved(fn) hands over what this drawing saved last time, or null, now and when somebody else changes it. */
    onSaved(fn) { keepers.add(fn); if (kept !== undefined) guarded(fn)(copy(kept)); return () => keepers.delete(fn); },
    save, ask,
    get saved() { return copy(kept); },
    openSession(id) { post({ type: 'manifest:open-session', id: String(id) }); },
    fmt, h, tip, ticks, series, figures, bars,
    columns: (target, options) => chart(target, options, drawColumns),
    lines: (target, options) => chart(target, options, drawLines),
    spans: (target, options) => chart(target, options, drawSpans),
    table: (target, options) => chart(target, options, fillTable),
    steps: (target, options) => chart(target, options, drawSteps),
    sheet,
  });

  /* ---- A drawing taller than its frame asks the page for more room, and gives back what it does not need; the page may ignore it ---- */
  let asked = 0; let told = false;
  const bare = () => !cover && !shown && !document.body.innerText.trim() && !document.querySelector('svg *, canvas, img, input, button, select, textarea');
  const measure = () => {
    const hidden = Math.max(0, ...[...document.querySelectorAll('.manifest-scroll, .manifest-span-body, .manifest-steps')].map((el) => el.scrollHeight - el.clientHeight));
    const list = document.querySelector('.manifest-steps'); const spare = list && !hidden ? Math.max(0, list.parentElement.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom) : 0;
    const tall = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight); const need = Math.min(2200, Math.ceil(tall > innerHeight ? tall : innerHeight + hidden - spare));
    if (Math.abs(need - innerHeight) > 8 && Math.abs(need - asked) > 8) { asked = need; post({ type: 'manifest:size', h: need }); }
  };
  addEventListener('load', () => { setTimeout(measure, 300); setTimeout(measure, 1500); setTimeout(() => { if (page && data && !told && bare()) { told = true; post({ type: 'manifest:error', message: 'it shows nothing', blank: true }); } }, 2500); });
  addEventListener('message', (event) => { if (event.source === parent && event.data?.type === 'manifest:data' && event.data.feeds) setTimeout(measure, 400); });

  post({ type: 'manifest:ready' });
  // Opened on its own, outside the board: draw the empty state instead of waiting for data that will not come.
  if (!page) addEventListener('load', () => { if (kept === undefined) receiveSaved(null); if (!data) { receive({}); waiting(); } });
})();
