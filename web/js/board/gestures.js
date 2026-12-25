// The pointer: selecting, moving, resizing, drawing. One gesture previews live and saves once, so it is one undo step.
import { DEFAULT_SIZE, newId, videoSize } from '../shared/ops.js';
import { boxFrom, guidesAt, inflate, resizeBox, scaleInto, simplify, snapMove, snapPoint, touches, union } from './geometry.js';
import { MIN_SIZE } from './items.js';

const SLOP = 4;
const SNAP = 6;
const CONTROL = 'button, a, input, select, textarea, [data-control]';
const SHAPE = { box: 'rect', ellipse: 'ellipse', diamond: 'diamond' };
const HINT = {
  note: 'Click where the note should go', text: 'Click where the text should go', box: 'Click or drag to place a box', ellipse: 'Click or drag to place an ellipse', diamond: 'Click or drag to place a diamond',
  arrow: 'Click the first item, then the second', pen: 'Draw on the board. Press Done drawing when you finish', frame: 'Click or drag to place a frame',
};

export function createGestures(ctx) {
  const { stage, camera, items, root } = ctx;
  let gesture = null; let pointer = null; let pending = null; let space = false; let target = null;

  /* ---- One drag at a time. Nothing moves until the pointer has really moved. ---- */
  function track(event, handlers, now = false) {
    gesture = { ...handlers, id: event.pointerId, x: event.clientX, y: event.clientY, last: event, live: false };
    window.addEventListener('pointermove', onMove); window.addEventListener('pointerup', onUp); window.addEventListener('pointercancel', onCancel);
    if (now) wake(event);
  }
  function wake(event) { gesture.live = true; try { stage.setPointerCapture(gesture.id); } catch { /* the pointer is already gone */ } if (!gesture.keepsTools) ctx.overlay.setCalm(false); gesture.start?.(event); }
  function onMove(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (event.buttons === 0) { onUp(event); return; }
    gesture.last = event;
    if (!gesture.live) { if (Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < SLOP) return; wake(event); }
    gesture?.move?.(camera.world(event), event);
  }
  function release() {
    const done = gesture; gesture = null;
    window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('pointercancel', onCancel);
    try { stage.releasePointerCapture(done.id); } catch { /* already released */ }
    delete root.dataset.drag;
    return done;
  }
  function onUp(event) {
    if (!gesture || event.pointerId !== gesture.id) return;
    if (gesture.live) gesture.move?.(camera.world(event), event);
    const done = release();
    if (done.live) { ctx.overlay.showGuides([]); done.end?.(camera.world(event), event); ctx.overlay.setCalm(true); } else done.click?.(event);
  }
  function onCancel(event) { if (gesture && (!event || event.pointerId === gesture.id)) { const done = release(); ctx.overlay.showGuides([]); done.cancel?.(); ctx.overlay.setCalm(true); } }
  /** The camera moved under a held pointer: the thing in hand stays with the pointer. */
  function follow() { if (gesture?.live && !gesture.panning) gesture.move?.(camera.world(gesture.last), gesture.last); else if (pending && pointer) stretch(pointer); }

  /* ---- Pan ---- */
  function pan(event) {
    const from = { ...camera.aim }; root.dataset.drag = 'pan';
    track(event, { panning: true, keepsTools: true, move: (_, e) => camera.jump({ x: from.x + e.clientX - event.clientX, y: from.y + e.clientY - event.clientY, z: from.z }) }, true);
  }

  /* ---- Move ---- */
  const step = (v) => (camera.cam.z > 1.5 ? Math.round(v * 4) / 4 : Math.round(v));
  function neighbours(skip) {
    const reach = inflate(camera.viewport(), 40); const out = [];
    for (const view of items.views.values()) if (view.type !== 'arrow' && view.type !== 'ink' && !skip.has(view.id) && touches(reach, view.box)) out.push(view.box);
    return out;
  }
  /** Everything that travels with the given items: what a frame holds, and the free ends of arrows. */
  function travellers(ids) {
    const all = new Set(ids);
    for (const id of ids) if (items.views.get(id)?.type === 'frame') for (const inside of items.inFrame(id)) all.add(inside);
    const out = new Map();
    for (const id of all) {
      const it = items.item(id); if (!it) continue;
      if (it.type !== 'arrow') out.set(id, { x: it.x, y: it.y });
      else if (!it.from.id || !it.to.id) out.set(id, { from: it.from, to: it.to });
    }
    return out;
  }
  const shift = (start, dx, dy) => (start.from ? { from: start.from.id ? start.from : { x: start.from.x + dx, y: start.from.y + dy }, to: start.to.id ? start.to : { x: start.to.x + dx, y: start.to.y + dy } } : { x: start.x + dx, y: start.y + dy });
  function preview(starts, arrows, dx, dy) {
    for (const [id, start] of starts) { ctx.previews.set(id, shift(start, dx, dy)); const view = items.views.get(id); if (view) items.place(view); }
    for (const id of arrows) { const view = items.views.get(id); if (view) items.place(view); }
  }

  function move(event) {
    const from = camera.world(event);
    let starts; let arrows; let others; let box; let moved = null; let copied = false; let ids;
    track(event, {
      start(e) {
        ids = [...ctx.selection];
        if (e.altKey) { const made = ctx.cloneItems(ctx.gather(ids), 0, 0); if (made.length) { copied = true; ctx.addDrafts(made, () => ctx.named('Copied', ids)); ids = made.map((i) => i.id); ctx.select(ids, true); } }
        starts = travellers(ids); arrows = items.arrowsOf(starts.keys());
        const solid = [...starts.keys()].filter((id) => items.views.get(id)?.type !== 'arrow');
        box = union(solid.map((id) => items.boxOf(id)));
        others = neighbours(new Set(starts.keys()));
        root.dataset.drag = 'move';
        if (starts.size <= 24) for (const id of starts.keys()) items.views.get(id)?.el.classList.add('is-lifted');
      },
      move(p, e) {
        let dx = p.x - from.x; let dy = p.y - from.y;
        if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
        dx = step(dx); dy = step(dy);
        let guides = [];
        if (box && !e.metaKey && !e.ctrlKey) {
          const snap = snapMove({ ...box, x: box.x + dx, y: box.y + dy }, others, SNAP / camera.cam.z);
          if (!e.shiftKey || dx) dx += snap.dx; if (!e.shiftKey || dy) dy += snap.dy; guides = snap.guides;
        }
        if (moved && moved.dx === dx && moved.dy === dy) return;
        moved = { dx, dy };
        preview(starts, arrows, dx, dy);
        ctx.overlay.showGuides(guides); ctx.overlay.sync();
      },
      end() {
        land();
        const patches = Object.fromEntries([...starts].map(([id, start]) => [id, shift(start, moved?.dx || 0, moved?.dy || 0)]));
        for (const id of starts.keys()) ctx.previews.delete(id);
        if (copied) { ctx.saveDrafts(patches); return; }
        if (!starts.size) { ctx.say('This arrow follows the items it joins. Move one of them, or drag an end of the arrow.'); return; }
        if (moved && (moved.dx || moved.dy)) ctx.commit(Object.entries(patches).map(([id, patch]) => ({ op: 'update', id, patch })), ctx.named('Moved', ids));
        else ctx.repaint([...starts.keys()]);
      },
      cancel() { land(); for (const id of starts?.keys() || []) ctx.previews.delete(id); if (copied) ctx.dropDrafts(); else ctx.repaint([...(starts?.keys() || [])]); },
      click: event.clickThrough,
    });
    function land() { for (const id of starts?.keys() || []) items.views.get(id)?.el.classList.remove('is-lifted'); }
  }

  /* ---- Resize ---- */
  function resize(event, handle) {
    const ids = [...ctx.selection].filter((id) => { const v = items.views.get(id); return v && v.type !== 'arrow'; });
    const start = new Map(ids.map((id) => [id, { box: { ...items.boxOf(id) }, it: items.item(id) }]));
    const whole = union([...start.values()].map((s) => s.box));
    const from = camera.world(event); const arrows = items.arrowsOf(ids); const one = ids.length === 1 ? start.get(ids[0]) : null;
    const others = neighbours(new Set(ids));
    const [minW, minH] = one ? MIN_SIZE[one.it.type] : [40, 40];
    const across = /[ew]/.test(handle); const down = /[ns]/.test(handle);
    track(event, {
      start() { root.dataset.drag = `size-${handle}`; },
      move(p, e) {
        let q = { x: p.x - from.x, y: p.y - from.y };
        const edge = { x: handle.includes('e') ? whole.x + whole.w : whole.x, y: handle.includes('s') ? whole.y + whole.h : whole.y };
        const picture = !one || ['image', 'ink', 'video'].includes(one.it.type);
        const ratio = across && down && (picture ? !e.shiftKey : e.shiftKey);
        if (!e.metaKey && !e.ctrlKey && !ratio) { const at = snapPoint({ x: edge.x + q.x, y: edge.y + q.y }, others, SNAP / camera.cam.z, { x: across, y: down }); q = { x: at.x - edge.x, y: at.y - edge.y }; }
        const raw = resizeBox(whole, handle, q.x, q.y, { minW, minH, ratio, centre: e.altKey });
        const to = { x: step(raw.x), y: step(raw.y), w: Math.max(minW, step(raw.x + raw.w) - step(raw.x)), h: Math.max(minH, step(raw.y + raw.h) - step(raw.y)) };
        for (const [id, s] of start) {
          const b = one ? to : scaleInto(s.box, whole, to); const [mw, mh] = MIN_SIZE[s.it.type];
          const box = one ? b : { x: step(b.x), y: step(b.y), w: Math.max(mw, step(b.w)), h: Math.max(mh, step(b.h)) };
          const view = items.views.get(id); if (!view) continue;
          if (s.it.type === 'ink') {
            const kx = s.box.w ? box.w / s.box.w : 1; const ky = s.box.h ? box.h / s.box.h : 1; const ox = s.box.x - s.it.x; const oy = s.box.y - s.it.y;
            ctx.previews.set(id, { x: box.x, y: box.y, points: s.it.points.map(([x, y]) => [Math.round((x - ox) * kx * 10) / 10, Math.round((y - oy) * ky * 10) / 10]) });
            view.drawn = null;
          } else if (s.it.type === 'text') ctx.previews.set(id, { x: box.x, w: box.w, y: s.it.y + (one ? 0 : box.y - s.box.y) });
          else ctx.previews.set(id, { x: box.x, y: box.y, w: box.w, h: box.h, ...(s.it.type === 'video' && videoSize(box, s.box)) });
          if (['note', 'text', 'shape'].includes(view.type)) items.unmeasured.add(view);
          items.place(view);
        }
        items.measure();
        if (one && handle.includes('n')) { const view = items.views.get(ids[0]); const held = whole.y + whole.h; if (view && view.type !== 'ink' && view.type !== 'text' && !e.altKey && view.box.y + view.box.h > held + 1) { ctx.previews.set(ids[0], { ...ctx.previews.get(ids[0]), y: held - view.box.h }); items.place(view); } }
        for (const id of arrows) { const view = items.views.get(id); if (view) items.place(view); }
        ctx.overlay.showGuides(e.metaKey || e.ctrlKey || ratio ? [] : edgeGuides(to, others, handle)); ctx.overlay.sync();
      },
      end() {
        const ops = [];
        for (const id of ids) {
          const patch = ctx.previews.get(id); const view = items.views.get(id); ctx.previews.delete(id);
          if (!patch || !view) continue;
          ops.push({ op: 'update', id, patch: view.type === 'ink' ? patch : { ...patch, h: view.box.h } });
        }
        if (ops.length) ctx.commit(ops, ctx.named('Resized', ids));
      },
      cancel() { for (const id of ids) ctx.previews.delete(id); ctx.repaint(ids); },
    });
  }
  const edgeGuides = (box, others, handle) => guidesAt(box, others).filter((g) => (g.axis === 'x' ? (handle.includes('e') && Math.abs(g.at - box.x - box.w) < 0.6) || (handle.includes('w') && Math.abs(g.at - box.x) < 0.6) : (handle.includes('s') && Math.abs(g.at - box.y - box.h) < 0.6) || (handle.includes('n') && Math.abs(g.at - box.y) < 0.6)));

  /* ---- Marquee ---- */
  function sweep(event) {
    const from = camera.world(event); const before = event.shiftKey ? [...ctx.selection] : [];
    track(event, {
      move(p) { const box = boxFrom(from, p); ctx.overlay.showMarquee(box); ctx.select([...new Set([...before, ...items.within(box)])], true); },
      end() { ctx.overlay.showMarquee(null); ctx.announce(); },
      cancel() { ctx.overlay.showMarquee(null); ctx.select(before); },
      click() { if (!event.shiftKey) ctx.select([]); },
    });
    if (!event.shiftKey && ctx.selection.size) ctx.select([]);
  }

  /* ---- Drawing something new ---- */
  const finishNew = (id, write) => { ctx.setTool('select'); if (write) { ctx.select([id], true); ctx.editor.start(id, { whole: write === 'whole' }); } else { ctx.saveDrafts(); ctx.select([id]); ctx.focusItem(id); } };
  function fresh(tool, box) {
    const base = { id: newId(), by: 'you', createdAt: Date.now(), ...box };
    if (tool === 'note') return { ...base, type: 'note', text: '', color: ctx.ink.note };
    if (tool === 'frame') return { ...base, type: 'frame', title: 'Frame' };
    return { ...base, type: 'shape', shape: SHAPE[tool], text: '', color: ctx.ink.mark };
  }
  function place(event, tool) {
    const from = camera.world(event); let draft = null;
    const kind = tool === 'note' ? 'note' : tool === 'frame' ? 'frame' : 'shape'; const write = tool === 'note' ? true : tool === 'frame' ? 'whole' : false;
    const others = neighbours(new Set());
    track(event, {
      start() { draft = fresh(tool, { x: Math.round(from.x), y: Math.round(from.y), w: 1, h: 1 }); ctx.addDrafts([draft], () => ctx.named('Added', draft.id, true)); },
      move(p, e) {
        const at = e.metaKey || e.ctrlKey ? p : snapPoint(p, others, SNAP / camera.cam.z);
        let dx = at.x - from.x; let dy = at.y - from.y;
        if (e.shiftKey) { const side = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * side; dy = Math.sign(dy || 1) * side; }
        const a = { x: from.x - (e.altKey ? dx : 0), y: from.y - (e.altKey ? dy : 0) }; const b = boxFrom(a, { x: from.x + dx, y: from.y + dy });
        Object.assign(draft, { x: step(b.x), y: step(b.y), w: Math.max(1, step(b.w)), h: Math.max(1, step(b.h)) });
        ctx.repaint([draft.id]);
      },
      end() { const [w, h] = MIN_SIZE[kind]; Object.assign(draft, { w: Math.max(w, draft.w), h: Math.max(h, draft.h) }); ctx.repaint([draft.id]); finishNew(draft.id, write); },
      cancel() { ctx.dropDrafts(); },
      click() {
        const { w, h } = DEFAULT_SIZE[kind];
        draft = fresh(tool, { x: Math.round(from.x - w / 2), y: Math.round(from.y - h / 2), w, h });
        ctx.addDrafts([draft], () => ctx.named('Added', draft.id, true)); finishNew(draft.id, write);
      },
    });
  }
  /** Start writing on the bare board at a world point: the line sits where the pointer is. */
  function writeAt(p) {
    const draft = { id: newId(), type: 'text', by: 'you', createdAt: Date.now(), x: Math.round(p.x), y: Math.round(p.y - 18), w: 24, h: 36, text: '', size: 'm', color: ctx.ink.mark };
    ctx.addDrafts([draft], () => ctx.named('Added', draft.id, true)); finishNew(draft.id, true);
  }

  function pen(event) {
    let draft; let trail; const from = camera.world(event);
    const add = (e) => { const p = camera.world(e); const last = trail[trail.length - 1]; const q = [last[0] + (p.x - from.x - last[0]) * 0.62, last[1] + (p.y - from.y - last[1]) * 0.62]; if (Math.hypot(q[0] - last[0], q[1] - last[1]) * camera.cam.z > 0.5) trail.push(q); };
    const save = (points) => {
      draft = { ...draft, points: points.map((p) => [Math.round(p[0] * 10) / 10, Math.round(p[1] * 10) / 10]) };
      ctx.dropDrafts(); ctx.addDrafts([draft], () => 'Added a pen stroke'); ctx.saveDrafts();
    };
    const begin = () => { trail = [[0, 0]]; draft = { id: newId(), type: 'ink', by: 'you', createdAt: Date.now(), x: from.x, y: from.y, points: trail, color: ctx.ink.mark, width: 4 }; };
    track(event, {
      keepsTools: true,
      start() { begin(); ctx.addDrafts([draft], () => 'Added a pen stroke'); },
      move(_, e) { for (const one of e.getCoalescedEvents?.() || []) add(one); add(e); draft = { ...draft, points: trail.slice() }; ctx.drafts.set(draft.id, draft); items.paint(draft.id); },
      end(p) { trail.push([p.x - from.x, p.y - from.y]); let points = simplify(trail, 0.45 / camera.cam.z); while (points.length > 3900) points = points.filter((_, i) => i % 2 === 0); save(points); },
      cancel() { ctx.dropDrafts(); },
      click() { begin(); save([[0, 0]]); },
    }, false);
  }

  /* ---- Arrows: drag from one item to another, or click one and then the other ---- */
  function aim(id) { if (target === id) return; if (target) items.views.get(target)?.el.classList.remove('is-target'); target = id; if (id) items.views.get(id)?.el.classList.add('is-target'); }
  function startArrow(p, id) {
    const draft = { id: newId(), type: 'arrow', by: 'you', createdAt: Date.now(), from: id ? { id } : { x: Math.round(p.x), y: Math.round(p.y) }, to: { x: p.x, y: p.y }, color: ctx.ink.mark };
    pending = { id: draft.id, from: id };
    ctx.addDrafts([draft], (list) => { const a = list[0]; const n = (end) => end.id && items.saved(end.id)?.n; return n(a.from) && n(a.to) ? `Connected ${n(a.from)} to ${n(a.to)}` : 'Added an arrow'; });
  }
  function stretch(p) {
    if (!pending) return;
    const id = items.targetAt(p, pending.from); aim(id);
    const draft = { ...ctx.drafts.get(pending.id), to: id ? { id } : { x: p.x, y: p.y } }; ctx.drafts.set(draft.id, draft); items.paint(draft.id);
  }
  function endArrow(p, id) {
    if (!pending) return;
    if (id && id === pending.from) { ctx.say('Pick a different item for the arrow to point to'); return; }
    const draft = { ...ctx.drafts.get(pending.id), to: id ? { id } : { x: Math.round(p.x), y: Math.round(p.y) } };
    ctx.drafts.set(draft.id, draft); pending = null; aim(null);
    ctx.setTool('select'); ctx.saveDrafts(); ctx.select([draft.id], true);
  }
  function dropArrow() { if (!pending) return false; pending = null; aim(null); ctx.dropDrafts(); return true; }
  /** Another page removed the item an arrow was being drawn from: there is nothing left to hold it. */
  function checkArrow() { if (pending?.from && !items.saved(pending.from)) { dropArrow(); ctx.say('What the arrow started from was removed. Click another item to start again'); } }
  function arrow(event) {
    const p = camera.world(event); const id = items.targetAt(p);
    if (pending) { track(event, { click: (e) => { const q = camera.world(e); endArrow(q, items.targetAt(q)); }, end: (q) => endArrow(q, items.targetAt(q)), move: stretch, cancel: dropArrow }); return; }
    track(event, {
      start() { startArrow(p, id); }, move: stretch, cancel: dropArrow,
      end(q) { endArrow(q, items.targetAt(q, id)); },
      click() { startArrow(p, id); const n = id && items.item(id)?.n; ctx.say(id ? `Arrow from ${n || 'this item'}. Now click what it should point to` : 'Now click where the arrow should point'); },
    });
  }
  /** Pull an arrow out of a handle beside an item: onto another item to join them, or onto the bare board to add a neighbour there. */
  function pull(event, direction) {
    const id = [...ctx.selection][0];
    track(event, {
      start(e) { startArrow(camera.world(e), id); }, move: stretch, cancel: dropArrow,
      end(p) {
        const hit = items.targetAt(p, id); const own = items.targetAt(p) === id;
        if (hit) { endArrow(p, hit); return; }
        dropArrow(); if (own) return;
        const box = items.boxOf(id); const dx = p.x - (box.x + box.w / 2); const dy = p.y - (box.y + box.h / 2);
        const out = { left: p.x < box.x, right: p.x > box.x + box.w, up: p.y < box.y, down: p.y > box.y + box.h };
        ctx.connect.grow(id, out[direction] ? direction : Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up', p);
      },
    });
  }
  /** The arrow tool by keyboard: Enter on the first item, Enter on the second. */
  function pick(id) { const view = items.views.get(id); if (!view || view.type === 'arrow' || view.type === 'ink') return; const c = { x: view.box.x + view.box.w / 2, y: view.box.y + view.box.h / 2 }; if (pending) endArrow(c, id); else { startArrow(c, id); ctx.say(`Arrow from ${items.item(id).n}. Now pick what it should point to`); } }

  /** Drag one end of a selected arrow to another item, or to a free point. */
  function reattach(event, end) {
    const id = [...ctx.selection][0]; const other = end === 'from' ? 'to' : 'from'; const it = items.saved(id);
    track(event, {
      move(p) { const hit = items.targetAt(p, it[other].id); aim(hit); ctx.previews.set(id, { [end]: hit ? { id: hit } : { x: Math.round(p.x), y: Math.round(p.y) } }); items.place(items.views.get(id)); ctx.overlay.sync(); },
      end() { aim(null); const patch = ctx.previews.get(id); ctx.previews.delete(id); if (patch) ctx.commit([{ op: 'update', id, patch }], 'Moved the end of an arrow'); },
      cancel() { aim(null); ctx.previews.delete(id); ctx.repaint([id]); },
    });
  }

  /* ---- Pointer down: decide which of these it is ---- */
  stage.addEventListener('pointerdown', (event) => {
    if (gesture) return;
    camera.measure();
    if (event.button === 1 || (event.button === 0 && (space || ctx.tool === 'hand') && !ctx.editor.owns(event.target))) { event.preventDefault(); pan(event); return; }
    if (event.button !== 0 || ctx.editor.owns(event.target)) return;
    const id = event.target.closest?.('.item')?.dataset.id || null;
    const handle = event.target.dataset?.handle; const side = event.target.closest?.('[data-connect]')?.dataset.connect;
    ctx.editor.finish();
    if (side) { pull(event, side); return; } // a plain click is left to the button itself
    if (handle) { if (handle === 'from' || handle === 'to') reattach(event, handle); else resize(event, handle); return; }
    if (id && event.target.closest(CONTROL)) { if (!ctx.selection.has(id)) ctx.select([id]); return; }
    const { tool } = ctx;
    if (tool !== 'select') stage.focus({ preventScroll: true });
    if (tool === 'arrow') { arrow(event); return; }
    if (tool === 'pen') { pen(event); return; }
    if (tool === 'text') { const at = camera.world(event); track(event, { click: () => write(at, id), end: () => write(at, id) }); return; }
    if (tool !== 'select') { place(event, tool); return; }
    if (!id || !items.views.has(id)) { stage.focus({ preventScroll: true }); sweep(event); return; }
    const had = ctx.selection.has(id);
    if (event.shiftKey) { if (!had) ctx.select([...ctx.selection, id]); } else if (!had) ctx.select([id]);
    items.views.get(id).el.focus({ preventScroll: true });
    event.clickThrough = () => { if (event.shiftKey && had) ctx.select([...ctx.selection].filter((other) => other !== id)); else if (!event.shiftKey && had && ctx.selection.size > 1) ctx.select([id]); else if (!event.shiftKey && !event.altKey && event.target.classList?.contains('visual-shield')) ctx.visuals.press(id, event); };
    move(event);
  });
  function write(at, id) { const type = id && items.views.get(id)?.type; if (['note', 'text', 'shape'].includes(type)) { ctx.setTool('select'); ctx.select([id], true); ctx.editor.start(id); } else writeAt(at); }

  // Without this the browser moves the focus, starts a text selection, or scrolls on the middle button.
  stage.addEventListener('mousedown', (event) => { if (!ctx.editor.owns(event.target) && !event.target.closest?.(CONTROL)) event.preventDefault(); });
  stage.addEventListener('dblclick', (event) => {
    if (ctx.tool !== 'select' || ctx.editor.owns(event.target) || event.target.closest?.(CONTROL) || event.target.dataset?.handle) return;
    const id = event.target.closest?.('.item')?.dataset.id;
    if (id) ctx.activate(id); else writeAt(camera.world(event));
  });
  stage.addEventListener('pointermove', (event) => { pointer = camera.world(event); if (pending && !gesture) stretch(pointer); });
  stage.addEventListener('pointerleave', () => { if (!gesture) pointer = null; });

  /* ---- Wheel and pinch ---- */
  root.addEventListener('wheel', (event) => {
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? camera.size.h : 1;
    let dx = event.deltaX * unit; let dy = event.deltaY * unit;
    if (event.ctrlKey || event.metaKey) {
      // A pinch sends small steps and a mouse wheel large ones; the cap keeps both even.
      const push = Math.max(-26, Math.min(26, dy)); camera.zoom(camera.point(event), camera.aim.z * Math.exp(-push * 0.0105)); return;
    }
    if (event.shiftKey && !dx) { dx = dy; dy = 0; }
    camera.pan(-dx, -dy);
  }, { passive: false });
  // Safari reports a pinch as its own event.
  let pinchFrom = 1;
  root.addEventListener('gesturestart', (event) => { event.preventDefault(); pinchFrom = camera.cam.z; });
  root.addEventListener('gesturechange', (event) => { event.preventDefault(); camera.zoom(camera.point(event), pinchFrom * event.scale); });

  return {
    follow, writeAt, dropArrow, checkArrow, pick, travellers, preview, hint: (tool) => HINT[tool],
    cancel() { if (gesture?.live) { onCancel(); return true; } return dropArrow(); },
    get busy() { return Boolean(gesture?.live); },
    get pointer() { return pointer; },
    get drawingArrow() { return Boolean(pending); },
    hold(on) { if (space === on) return; space = on; root.classList.toggle('is-panning', on); },
    get holding() { return space; },
  };
}
