// Writing on the board. The words are edited where they stand, so nothing jumps between writing and reading.
// Leaving always keeps the text: Escape, a click elsewhere, another window.
import { TEXT_FIELD, kindOf } from './items.js';

const ONE_LINE = new Set(['arrow', 'frame', 'visual']);
const WIDEST = 560;

export function createEditor(ctx) {
  let active = null;

  const read = (el) => el.innerText.replace(/ /g, ' ').replace(/[ \t]+$/gm, '').replace(/^\n+|\s+$/g, '');

  const label = (it) => `${{ arrow: 'Label', frame: 'Name', visual: 'Title' }[it.type] || 'Text'} of ${kindOf(it)} ${it.n || ''}`.trim();
  /** The item can get another number while someone writes on it. */
  function relabel() { const it = active && ctx.items.item(active.id); if (it) active.el.setAttribute('aria-label', label(it)); }

  /** `whole` selects all the words first; otherwise the caret goes to the end. `hold` keeps the right edge or the middle still while the words grow. */
  function start(id, { whole = false, hold = 'left' } = {}) {
    if (active?.id === id) return true;
    finish();
    const view = ctx.items.views.get(id); const it = ctx.items.item(id); const field = it && TEXT_FIELD[it.type];
    if (!view || !field) return false;
    const el = view.words;
    active = { id, view, el, field, hold, before: it[field] || '', type: it.type, item: ctx.items.saved(id) };
    view.editing = true; view.el.classList.add('is-editing');
    if (view.tag) view.tag.hidden = false;
    if (it.type === 'text') { active.flow = !it.text || !wraps(view, it); if (active.flow) flow(true); }
    el.textContent = active.before;
    el.contentEditable = 'plaintext-only';
    if (el.contentEditable !== 'plaintext-only') el.contentEditable = 'true';
    el.setAttribute('role', 'textbox'); el.setAttribute('aria-multiline', String(!ONE_LINE.has(it.type)));
    el.setAttribute('aria-label', label(it));
    el.focus({ preventScroll: true });
    const range = document.createRange(); range.selectNodeContents(el); if (!whole) range.collapse(false);
    const selection = getSelection(); selection.removeAllRanges(); selection.addRange(range);
    resize();
    ctx.changed();
    return true;
  }

  /* Text made by a click has no set width: it grows with the words, until they reach the widest line. */
  function wraps(view, it) { const { style } = view.words; const old = style.width; style.width = 'max-content'; const natural = view.words.offsetWidth; style.width = old; return natural > it.w + 4; }
  function flow(on) { const { style } = active.el; style.width = on ? 'max-content' : ''; style.maxWidth = on ? `${WIDEST}px` : ''; }

  /** Fit the item to its words while they are typed. */
  function resize() {
    const { id, view, type } = active; const it = ctx.items.item(id);
    if (!it) { active = null; return; }
    if (!active.el.textContent && active.el.firstChild) active.el.replaceChildren();
    if (active.flow) {
      const { x, w: old } = ctx.items.saved(id); const w = Math.max(24, Math.ceil(active.el.offsetWidth) + 2);
      ctx.previews.set(id, { ...(ctx.previews.get(id) || {}), w, x: active.hold === 'right' ? x + old - w : active.hold === 'middle' ? Math.round(x + (old - w) / 2) : x });
    }
    if (type !== 'frame' && type !== 'visual' && type !== 'arrow') { ctx.items.unmeasured.add(view); ctx.items.measure(); }
    ctx.items.place(view); ctx.items.reroute([id]); ctx.overlay.sync();
  }

  /** Save the words. `keep` stays in the text, for when only the window lost the focus. When the item itself is gone it returns { item, text }: what it was, and the words that found no home. */
  function finish({ keep = false, refocus = false } = {}) {
    if (!active) return null;
    const { id, view, el, field, before, type, item: gone } = active;
    const text = read(el); const it = ctx.items.saved(id);
    const preview = ctx.previews.get(id) || {};
    const patch = {};
    if (it) {
      if (text !== (it[field] || '')) patch[field] = text;
      if (type === 'text' && active.flow && preview.w && Math.abs(preview.w - it.w) > 1) { patch.w = preview.w; if (preview.x !== it.x) patch.x = preview.x; }
      if (['note', 'text', 'shape'].includes(type)) { const h = type === 'text' ? view.needs : Math.max(it.h, view.needs); if (h && Math.abs(h - it.h) > 1 && (text !== before || ctx.drafts.has(id))) patch.h = h; }
    }
    if (keep) { if (it && text && !ctx.drafts.has(id) && field in patch) { ctx.commit([{ op: 'update', id, patch }], ctx.named('Edited', id), { quiet: true }); active.before = text; } return null; }

    active = null;
    if (type === 'text') { el.style.width = ''; el.style.maxWidth = ''; }
    view.editing = false; view.el.classList.remove('is-editing');
    for (const name of ['contenteditable', 'role', 'aria-multiline', 'aria-label']) el.removeAttribute(name);
    ctx.previews.delete(id);
    if (!it) { ctx.changed(); return { item: gone, text: ['note', 'text', 'shape'].includes(type) && text !== before ? text : '' }; }
    if (ctx.drafts.has(id)) {
      if (type === 'text' && !text) { ctx.dropDrafts(); ctx.changed(); return null; }
      ctx.saveDrafts({ [id]: patch });
    } else if (type === 'text' && !text) {
      ctx.remove([id]);
    } else if (Object.keys(patch).length) {
      ctx.commit([{ op: 'update', id, patch }], ctx.named(field === 'text' ? 'Wrote on' : 'Named', id));
    }
    ctx.repaint([id]);
    if (refocus && ctx.items.views.has(id)) view.el.focus({ preventScroll: true });
    ctx.changed(); return null;
  }

  const { layer } = ctx;
  const mine = (event) => active && active.el.contains(event.target);
  layer.addEventListener('input', (event) => { if (mine(event)) resize(); });
  layer.addEventListener('keydown', (event) => {
    if (!mine(event)) return;
    // The board's own keys must not fire while someone writes.
    event.stopPropagation();
    if (event.isComposing) return;
    const done = event.key === 'Escape' || event.key === 'Tab' || (event.key === 'Enter' && (event.metaKey || event.ctrlKey || (ONE_LINE.has(active.type) && !event.shiftKey)));
    if (done) { event.preventDefault(); finish({ refocus: true }); }
  });
  layer.addEventListener('focusout', (event) => { if (mine(event)) { if (document.hasFocus()) finish(); else finish({ keep: true }); } });

  return { start, finish, relabel, get id() { return active?.id || null; }, owns: (target) => Boolean(active && active.el.contains(target)) };
}
