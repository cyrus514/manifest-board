// Small DOM helpers. Session text only ever goes in through textContent; the only markup set here is our own icons.
import { icon } from '../shared/icons.js';

export function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

/** A labelled button. `span` holds the words so they can change while the button keeps its focus. */
export function button(label, { iconName, className = 'btn', onClick, ...attrs } = {}) {
  const words = h('span', { text: label });
  const node = h('button', { type: 'button', class: className, ...attrs }, words);
  if (iconName) node.insertAdjacentHTML('afterbegin', icon(iconName, 16));
  if (onClick) node.addEventListener('click', onClick);
  node.words = words;
  return node;
}

export function put(node, text) { const next = String(text ?? ''); if (node.textContent !== next) node.textContent = next; return node; }
export function attr(node, name, value) {
  if (value === null || value === undefined || value === false) { if (node.hasAttribute(name)) node.removeAttribute(name); return; }
  const next = value === true ? '' : String(value);
  if (node.getAttribute(name) !== next) node.setAttribute(name, next);
}
export function show(node, visible) { if (node.hidden === visible) node.hidden = !visible; }

/** Make `parent` hold one node per entry, in order, reusing nodes by key so focus, scroll and selection survive. */
export function keyed(parent, entries, keyOf, create, update) {
  const have = parent.keyed || new Map();
  const next = new Map();
  const focused = document.activeElement;
  const rows = entries.map((entry) => { let key = keyOf(entry); while (next.has(key)) key += '+'; next.set(key, null); return [key, entry]; });
  for (const [key, node] of have) if (!next.has(key)) node.remove();
  let cursor = parent.firstChild;
  for (const [key, entry] of rows) {
    const node = have.get(key) || create(entry);
    update?.(node, entry);
    next.set(key, node);
    if (node === cursor) cursor = cursor.nextSibling; else parent.insertBefore(node, cursor);
  }
  parent.keyed = next;
  if (focused && focused !== document.activeElement && parent.contains(focused)) focused.focus({ preventScroll: true });
}

/** Controls inside a card must not start a drag, open the card, or reach the board's own keys. */
export function shield(node) {
  for (const type of ['pointerdown', 'mousedown', 'dblclick']) node.addEventListener(type, (event) => event.stopPropagation());
  node.addEventListener('keydown', (event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); });
  return node;
}

/** Puts text on the clipboard. Where the browser does not allow that, what stands in `shown` is selected and copied the older way. False when neither worked: it is still selected then, for Command and C. */
export async function copyText(text, shown) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* the older way */ }
  if (!shown) return false;
  const range = document.createRange(); range.selectNodeContents(shown); const picked = getSelection(); picked.removeAllRanges(); picked.addRange(range);
  return document.execCommand('copy');
}
