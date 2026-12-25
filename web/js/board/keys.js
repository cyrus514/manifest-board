// Keys the board owns, and the clipboard. Tool letters, undo, zoom keys and "/" belong to app.js.
// Control+Space and Command+D belong to Skydive and are never touched.
import { DEFAULT_SIZE, findSpace, newId } from '../shared/ops.js';
import { tableFrom } from '../shared/rows.js';
import { readingOrder, union } from './geometry.js';

const TYPE = 'application/x-manifest-items';
const ARROWS = { ArrowLeft: [-1, 0, 'left'], ArrowRight: [1, 0, 'right'], ArrowUp: [0, -1, 'up'], ArrowDown: [0, 1, 'down'] };
const PICTURE = /^image\/(png|jpeg|gif|webp)$/;
const SHEET = /\.(csv|tsv)$/i;

export function createKeys(ctx) {
  const { root, stage, items, camera, gestures } = ctx;
  let nudge = null;

  const typing = (el) => Boolean(el?.closest?.('input, textarea, select, [contenteditable]'));
  // A tool button keeps the focus after a click, but the next key is meant for the board. It is meant for the button only
  // when the person got there with Tab. (:focus-visible cannot tell: it turns on with the key press itself.)
  let tabbed = false;
  document.addEventListener('pointerdown', () => { tabbed = false; root.classList.remove('is-keyed'); }, true);
  document.addEventListener('keydown', (event) => { if (event.key === 'Tab') { tabbed = true; root.classList.add('is-keyed'); } }, true);
  const elsewhere = 'aside, dialog, form, [role="dialog"]';
  const mine = (el) => !el || el === document.body || el === document.documentElement || root.contains(el) || (!tabbed && el.matches?.('button') && !el.closest(elsewhere));
  const onControl = (el) => tabbed && Boolean(el?.closest?.('button, a'));

  /* ---- Nudging: one undo step for a run of presses ---- */
  function push(dx, dy) {
    if (!nudge) { const starts = gestures.travellers([...ctx.selection]); if (!starts.size) return; nudge = { ids: [...ctx.selection], starts, arrows: items.arrowsOf(starts.keys()), dx: 0, dy: 0, timer: 0 }; }
    nudge.dx += dx; nudge.dy += dy;
    gestures.preview(nudge.starts, nudge.arrows, nudge.dx, nudge.dy); ctx.overlay.sync();
    clearTimeout(nudge.timer); nudge.timer = setTimeout(flush, 500);
  }
  function flush() {
    if (!nudge) return;
    const { ids, starts } = nudge; clearTimeout(nudge.timer); nudge = null;
    const ops = [];
    for (const id of starts.keys()) { const patch = ctx.previews.get(id); ctx.previews.delete(id); if (patch && ctx.client.board.items[id]) ops.push({ op: 'update', id, patch }); }
    if (ops.length) ctx.commit(ops, ctx.named('Moved', ids));
  }

  function tab(event) {
    const current = event.target.closest?.('.item'); if (!current || !ctx.layer.contains(current)) return;
    // Inside a card the buttons come first, then the next item.
    const inside = [current, ...[...current.querySelectorAll('button, a[href], iframe')].filter((el) => !el.disabled && el.tabIndex >= 0 && el.getClientRects().length)];
    const at = inside.indexOf(event.target); const to = at + (event.shiftKey ? -1 : 1);
    if (at >= 0 && inside[to]) { event.preventDefault(); inside[to].focus({ preventScroll: true }); return; }
    const order = readingOrder([...items.views.values()].map((v) => ({ id: v.id, box: v.box })));
    const next = order[order.indexOf(current.dataset.id) + (event.shiftKey ? -1 : 1)];
    if (next) { event.preventDefault(); ctx.select([next]); ctx.focusItem(next); ctx.reveal([next], { quiet: true }); return; }
    // Past the last item the focus leaves the board the normal way, from the edge of the layer.
    (event.shiftKey ? ctx.before : ctx.after).focus({ preventScroll: true });
  }

  document.addEventListener('keydown', (event) => {
    if (event.defaultPrevented || event.isComposing || typing(event.target)) return;
    const { target, key } = event; const cmd = event.metaKey || event.ctrlKey;
    if (!mine(target)) return;
    if (key === ' ' && !cmd && !event.altKey && !onControl(target)) { event.preventDefault(); gestures.hold(true); return; }
    if (key === 'Escape') { escape(); return; }
    if (key === 'Tab') { tab(event); return; }
    if (onControl(target)) return;
    if ((key === 'Delete' || key === 'Backspace') && ctx.selection.size) { event.preventDefault(); if (!gestures.busy) ctx.removeSelected(); return; }
    if (cmd && !event.shiftKey && !event.altKey && key.toLowerCase() === 'a') { event.preventDefault(); ctx.select(ctx.client.board.order); return; }
    if (key === 'Enter' && !cmd) {
      const id = target.closest?.('.item')?.dataset.id || (ctx.selection.size === 1 ? [...ctx.selection][0] : null);
      if (!id) return;
      event.preventDefault();
      if (ctx.tool === 'arrow') gestures.pick(id); else ctx.activate(id);
      return;
    }
    const arrow = ARROWS[key];
    if (!arrow || event.altKey || gestures.busy) return;
    event.preventDefault();
    if (cmd) { if (ctx.selection.size !== 1 || !ctx.connect.grow([...ctx.selection][0], arrow[2])) ctx.say('Select one item first, then press Command and an arrow key'); }
    else if (ctx.selection.size) push(arrow[0] * (event.shiftKey ? 1 : 10), arrow[1] * (event.shiftKey ? 1 : 10));
    else camera.pan(-arrow[0] * 80, -arrow[1] * 80);
  });
  document.addEventListener('keyup', (event) => {
    if (event.key === ' ' && gestures.holding) { event.preventDefault(); gestures.hold(false); }
    if (ARROWS[event.key] && nudge) { clearTimeout(nudge.timer); nudge.timer = setTimeout(flush, 350); }
  });
  window.addEventListener('blur', () => { gestures.hold(false); flush(); });

  /** One step back: the drag in hand, then the tool, then the selection. */
  function escape() {
    if (gestures.cancel()) return;
    if (ctx.tool !== 'select') { ctx.setTool('select'); return; }
    if (ctx.visuals.using) { ctx.visuals.use(ctx.visuals.using, false); return; }
    if (ctx.selection.size) ctx.select([]);
  }

  /* ---- Clipboard ---- */
  const ours = () => !typing(document.activeElement) && mine(document.activeElement);
  function copy(event) {
    if (!ours() || !ctx.selection.size || String(getSelection())) return false;
    const list = ctx.gather([...ctx.selection]).map((id) => items.saved(id)).filter(Boolean);
    if (!list.length) return false;
    event.preventDefault();
    event.clipboardData.setData(TYPE, JSON.stringify(list));
    event.clipboardData.setData('text/plain', list.map((it) => it.text || it.title || it.label || '').filter(Boolean).join('\n\n'));
    return true;
  }
  document.addEventListener('copy', (event) => { if (copy(event)) ctx.say(`${ctx.named('Copied', [...ctx.selection])}. Paste puts it on the board`); });
  document.addEventListener('cut', (event) => { if (copy(event)) ctx.removeSelected('Cut'); });
  document.addEventListener('paste', (event) => {
    if (!ours()) return;
    const { clipboardData: data } = event; const file = [...data.files].find((f) => PICTURE.test(f.type));
    const saved = data.getData(TYPE); const text = data.getData('text/plain').trim(); const cells = tableFrom(text); const sheet = [...data.files].find((f) => SHEET.test(f.name));
    // Cells copied from a spreadsheet also bring a picture of themselves: the cells are worth more.
    if (saved) { event.preventDefault(); pasteItems(saved); } else if (cells) { event.preventDefault(); addTable(cells); } else if (sheet) { event.preventDefault(); tableFile(sheet); } else if (file) { event.preventDefault(); picture(file); } else if (text) { event.preventDefault(); pasteText(text); }
  });

  /** Where something new goes: under the pointer, or the free place nearest the middle of the view. */
  function spot(w, h, at = gestures.pointer) {
    if (at) return { x: Math.round(at.x - w / 2), y: Math.round(at.y - h / 2) };
    const clear = camera.clear();
    return findSpace(ctx.client.board, w, h, { x: clear.x + clear.w / 2, y: clear.y + clear.h / 2 });
  }
  function pasteItems(json) {
    let list; try { list = JSON.parse(json); } catch { return; }
    if (!Array.isArray(list) || !list.length) return;
    const solid = list.filter((it) => it.type !== 'arrow' && Number.isFinite(it.x)); const box = union(solid.map((it) => ({ x: it.x, y: it.y, w: it.w || 0, h: it.h || 0 }))) || { x: 0, y: 0, w: 0, h: 0 };
    const at = spot(box.w, box.h); const made = ctx.cloneItems(list, at.x - box.x, at.y - box.y);
    const applied = made.length && ctx.commit(made.map((item) => ({ op: 'add', item })), made.length === 1 ? 'Pasted 1 item' : `Pasted ${made.length} items`);
    if (applied) { ctx.select(made.map((it) => it.id)); ctx.reveal(made.map((it) => it.id), { quiet: true }); }
  }
  function pasteText(text, at) {
    const w = text.length > 240 ? 360 : DEFAULT_SIZE.note.w; const { h } = DEFAULT_SIZE.note; const id = newId();
    const item = { id, type: 'note', text: text.slice(0, 8000), color: ctx.ink.note, w, h, ...spot(w, h, at) };
    if (ctx.commit([{ op: 'add', item }], ctx.next('Pasted note'))) { ctx.select([id]); ctx.reveal([id], { quiet: true }); }
  }
  /** A table people can go on typing in. Charts can read it. */
  async function addTable({ table, left }, at = gestures.pointer, title = 'Pasted table') {
    const clear = camera.clear(); const { columns, rows } = table;
    try {
      const { applied } = await ctx.client.addReady('table', at || { x: clear.x + clear.w / 2, y: clear.y + clear.h / 2 }, { title: title.slice(0, 200), saved: table }); const { id, n } = applied[0].item;
      for (let i = 0; i < 40 && !ctx.client.board.items[id]; i += 1) await new Promise((ok) => setTimeout(ok, 50)); // it comes back with the next change
      if (ctx.client.board.items[id]) { ctx.select([id]); ctx.reveal([id], { quiet: true }); }
      ctx.say(`Added table ${n} with ${rows.length} rows and ${columns.length} columns.${left ? ` ${left} more rows did not fit.` : ''} Say "chart ${n}" to draw it`);
    } catch (error) { ctx.say(`Could not add that table: ${error.message}`); }
  }
  async function tableFile(file, at) {
    if (file.size > 5_000_000) { ctx.say(`${file.name} is too big for a table on the board`); return; }
    const found = tableFrom(await file.text(), { file: true });
    if (found) addTable(found, at, file.name.replace(SHEET, '')); else ctx.say(`${file.name} does not hold a table the board can read`);
  }
  async function picture(file, at) {
    const place = at || gestures.pointer;
    ctx.say('Adding the picture');
    try {
      const shot = await createImageBitmap(file); const scale = Math.min(1, 480 / shot.width, 480 / shot.height);
      const w = Math.max(48, Math.round(shot.width * scale)); const h = Math.max(48, Math.round(shot.height * scale)); shot.close();
      const assetId = await ctx.client.upload(file); const id = newId();
      if (ctx.commit([{ op: 'add', item: { id, type: 'image', assetId, title: (file.name || 'Pasted picture').replace(/\.\w+$/, '').slice(0, 200), w, h, ...spot(w, h, place) } }], ctx.next('Added picture'))) { ctx.select([id]); ctx.reveal([id], { quiet: true }); }
    } catch (error) { ctx.say(`Could not add that picture: ${error.message}`); }
  }
  stage.addEventListener('dragover', (event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; });
  stage.addEventListener('drop', (event) => {
    event.preventDefault(); camera.measure();
    const at = camera.world(event); const files = [...event.dataTransfer.files]; const pictures = files.filter((f) => PICTURE.test(f.type)); const sheets = files.filter((f) => SHEET.test(f.name)); const text = event.dataTransfer.getData('text/plain').trim();
    if (pictures.length) pictures.slice(0, 20).forEach((file, i) => picture(file, { x: at.x + i * 40, y: at.y + i * 40 }));
    if (sheets.length) sheets.slice(0, 5).forEach((file, i) => tableFile(file, { x: at.x + i * 40, y: at.y + i * 40 }));
    if (files.length && !pictures.length && !sheets.length) ctx.say('Only pictures (PNG, JPEG, GIF, WebP) and tables (CSV, TSV) can go on the board'); else if (!files.length && text) { const cells = tableFrom(text); if (cells) addTable(cells, at); else pasteText(text, at); }
  });

  return { flush };
}
