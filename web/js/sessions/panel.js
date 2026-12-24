// What the panel's views share: one view at a time per panel, a heading with a Close button, and long lists that open in place.
import { button, h, keyed, put, show } from './dom.js';

const current = new WeakMap();

/** Put a view in the panel. The one that was there is told to stop. */
export function occupy(panel, view) {
  const before = current.get(panel);
  if (before && before !== view) before.stop();
  current.set(panel, view);
  panel.replaceChildren(view.root);
  panel.scrollTop = 0;
}
export const occupant = (panel) => { const view = current.get(panel); return view && view.root.isConnected && panel.contains(view.root) ? view : null; };

export function panelHead(text) {
  const heading = h('h2', { text, tabindex: '-1' });
  const close = button('Close', { iconName: 'x', className: 'btn panel-close', onClick: () => close.dispatchEvent(new CustomEvent('panel-close', { bubbles: true })) });
  return { node: h('div', { class: 'panel-head' }, heading, close), heading };
}

/** A joined row of square cells where one is chosen. */
export function cells(label, options, chosen, onChoose) {
  const nodes = options.map(([key, text]) => button(text, { className: 'cell', onClick: () => { set(key); onChoose(key); } }));
  function set(key) { chosen = key; options.forEach(([k], i) => nodes[i].setAttribute('aria-pressed', String(k === chosen))); }
  set(chosen);
  return { node: h('div', { class: 'cells', role: 'group', 'aria-label': label }, nodes), set };
}

/** The first few rows of a list, and a button that shows the rest. */
export function longList({ first, tag = 'ul', className, keyOf, create, update, empty }) {
  const list = h(tag, { class: className });
  const none = h('p', { class: 'quiet', text: empty });
  const more = button('', { className: 'btn', onClick: () => { open = !open; draw(); } });
  let open = false; let rows = [];
  function draw() {
    keyed(list, open ? rows : rows.slice(0, first), keyOf, create, update);
    show(list, rows.length > 0); show(none, !rows.length);
    show(more, rows.length > first); put(more.words, open ? 'Show fewer' : `Show ${rows.length - first} more`);
  }
  return { nodes: [list, none, more], set(next) { rows = next; draw(); } };
}

export const skeleton = (rows) => h('div', { class: 'skeleton', 'aria-hidden': 'true' }, Array.from({ length: rows }, () => h('span')));
