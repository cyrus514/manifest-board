// Saved views, as in Freeform: name what you are looking at, then come back to it by button or by voice.
import { icon } from './shared/icons.js';
import { sceneBox, scenesOf } from './shared/ops.js';

/** `button` opens it, and `home` is what the focus goes back to: the button itself lies in a menu that is closed by then. */
export function createScenes({ button, home = button, menu, client, board, onStatus }) {
  let current = null;

  const make = (tag, className, text) => {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined) el.textContent = text;
    if (tag === 'button') el.type = 'button';
    return el;
  };

  function show(scene) {
    current = scene.id;
    board.showBox({ x: scene.x, y: scene.y, w: scene.w, h: scene.h });
    onStatus(`Showing ${scene.title}`);
  }

  function step(by) {
    const scenes = scenesOf(client.board);
    if (!scenes.length) { onStatus('There are no scenes yet. Save this view to make the first one'); return; }
    const at = scenes.findIndex((s) => s.id === current);
    show(scenes[at < 0 ? (by > 0 ? 0 : scenes.length - 1) : (at + by + scenes.length) % scenes.length]);
  }

  function save(name) {
    const box = sceneBox(client.board, board.viewport());
    const same = scenesOf(client.board).find((s) => s.title.toLowerCase() === name.toLowerCase());
    if (same) client.dispatch([{ op: 'update', id: same.id, patch: box }], `Updated the scene ${same.title}`);
    else [{ item: { id: current } }] = client.dispatch([{ op: 'add', item: { type: 'scene', title: name, ...box } }], `Saved the scene ${name}`);
    onStatus(same ? `Updated the scene ${same.title}` : `Saved this view as ${name}`);
  }

  function render() {
    if (menu.hidden) return;
    const typed = menu.querySelector('input')?.value || '';
    const scenes = scenesOf(client.board);
    menu.replaceChildren();
    menu.append(make('h2', '', 'Scenes'));
    if (!scenes.length) menu.append(make('p', 'scenes-empty', 'A scene is a view you can come back to. Move to what you want to see, then save it.'));
    const list = make('ul', 'scenes-list');
    for (const scene of scenes) {
      const row = make('li', 'scenes-row');
      const go = make('button', 'scenes-go', scene.title);
      go.setAttribute('aria-label', `Show ${scene.title}`);
      go.addEventListener('click', () => { show(scene); close(); });
      const remove = make('button', 'scenes-remove');
      remove.innerHTML = icon('x', 16);
      remove.setAttribute('aria-label', `Remove the scene ${scene.title}`);
      remove.title = 'Remove';
      remove.addEventListener('click', () => { client.dispatch([{ op: 'remove', ids: [scene.id] }], `Removed the scene ${scene.title}`); onStatus(`Removed the scene ${scene.title}`); });
      row.append(go, remove);
      list.append(row);
    }
    if (scenes.length) menu.append(list);
    const form = make('form', 'scenes-form');
    const label = make('label', '', 'Name for this view');
    const input = make('input');
    Object.assign(input, { type: 'text', name: 'scene', autocomplete: 'off', maxLength: 60, value: typed, id: 'scene-name' });
    label.htmlFor = 'scene-name';
    const submit = make('button', 'btn', 'Save this view');
    submit.type = 'submit';
    form.append(label, input, submit);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      save(input.value.trim() || `Scene ${scenesOf(client.board).length + 1}`);
      input.value = '';
      close();
    });
    menu.append(form);
  }

  function open() { menu.hidden = false; button.setAttribute('aria-expanded', 'true'); render(); menu.querySelector('.scenes-go, input')?.focus(); }
  function close() { if (menu.hidden) return; menu.hidden = true; button.setAttribute('aria-expanded', 'false'); if (menu.contains(document.activeElement) || document.activeElement === document.body) home.focus({ preventScroll: true }); }

  button.addEventListener('click', () => (menu.hidden ? open() : close()));
  menu.addEventListener('keydown', (event) => { event.stopPropagation(); if (event.key === 'Escape' && !event.target.value) close(); });
  addEventListener('pointerdown', (event) => { if (!menu.contains(event.target) && !button.contains(event.target)) close(); }, true);
  client.on('board', render);
  client.on('reset', render);
  return { next: () => step(1), previous: () => step(-1), show, save, close };
}
