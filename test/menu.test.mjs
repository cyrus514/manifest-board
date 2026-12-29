// The three lines at the top right: what they drop down, and how the list is opened, walked through and put away.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createMenu } from '../web/js/menu.js';
import { icon } from '../web/js/shared/icons.js';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** Just enough of a page: things that can be shown, hidden, marked and given the focus. */
function page(t) {
  const body = { id: 'body' }; const doc = { activeElement: body, body }; const win = new EventTarget();
  class Thing extends EventTarget {
    constructor(id, inside = []) { super(); Object.assign(this, { id, inside, hidden: false, marks: {} }); }
    setAttribute(name, value) { this.marks[name] = value; }
    querySelectorAll() { return this.inside; }
    contains(el) { return el === this || this.inside.includes(el); }
    focus() { doc.activeElement = this; }
  }
  const rows = ['scenes', 'settings', 'theme'].map((id) => new Thing(id)); const button = new Thing('lines'); const menu = new Thing('menu', rows); menu.hidden = true;
  const was = [globalThis.document, globalThis.addEventListener]; globalThis.document = doc; globalThis.addEventListener = win.addEventListener.bind(win);
  t.after(() => { [globalThis.document, globalThis.addEventListener] = was; });
  const fire = (on, type, more = {}) => { const event = Object.assign(new Event(type, { cancelable: true }), more); on.dispatchEvent(event); return event; };
  return { ...createMenu({ button, menu }), button, menu, rows, doc, win, fire, at: () => doc.activeElement.id, key: (key, on = menu) => fire(on, 'keydown', { key }), press: (count) => { const event = new Event('click'); Object.defineProperty(event, 'detail', { value: count }); button.dispatchEvent(event); } };
}

test('everything at the top right is behind the three lines, and each row has a picture', () => {
  const html = read('../web/index.html'); const top = html.slice(html.indexOf('<header'), html.indexOf('</header>')); const menu = html.slice(html.indexOf('id="menu"'), html.indexOf('id="zoom"'));
  assert.deepEqual([...top.matchAll(/<button[^>]* id="([^"]+)"/g)].map((m) => m[1]), ['open-menu']);
  assert.deepEqual([...menu.matchAll(/<button[^>]* id="([^"]+)" role="menuitem"/g)].map((m) => m[1]), ['open-scenes', 'open-talk', 'open-sessions', 'open-apps', 'open-skydive', 'open-settings', 'toggle-theme']);
  for (const name of ['menu', 'layout-grid', 'message-square', 'list', 'blocks', 'laptop', 'mic', 'settings', 'sun', 'moon']) assert.match(icon(name), /<(?:path|rect|circle|line)/, name);
});

test('a press opens and closes it. The keyboard starts at the first row, the mouse marks none', (t) => {
  const p = page(t); p.press(1); assert.deepEqual([p.menu.hidden, p.button.marks['aria-expanded'], p.at()], [false, 'true', 'menu']);
  p.press(1); assert.deepEqual([p.menu.hidden, p.button.marks['aria-expanded'], p.at()], [true, 'false', 'lines']);
  p.press(0); assert.deepEqual([p.menu.hidden, p.at()], [false, 'scenes']);
});

test('the arrow keys go round, Escape goes back to the three lines, and a letter picks no drawing tool', (t) => {
  const p = page(t); p.key('ArrowDown', p.button); assert.deepEqual([p.menu.hidden, p.at()], [false, 'scenes']);
  const seen = []; for (const key of ['ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'End', 'Home']) { p.key(key); seen.push(p.at()); } assert.deepEqual(seen, ['settings', 'scenes', 'theme', 'scenes', 'theme', 'scenes']);
  const letter = new Event('keydown', { bubbles: true }); letter.key = 'n'; let kept = false; letter.stopPropagation = () => { kept = true; }; p.menu.dispatchEvent(letter); assert.ok(kept); assert.equal(p.menu.hidden, false);
  p.key('Escape'); assert.deepEqual([p.menu.hidden, p.at()], [true, 'lines']); p.key('ArrowUp', p.button); assert.equal(p.at(), 'theme'); p.key('Tab'); assert.deepEqual([p.menu.hidden, p.at()], [true, 'lines']);
});

test('going elsewhere puts it away and takes nothing back: another window, a pop-up, or a panel that was asked for by voice', (t) => {
  const p = page(t); p.press(1); p.doc.activeElement = p.doc.body; p.fire(p.win, 'blur'); assert.deepEqual([p.menu.hidden, p.at()], [true, 'body']);
  p.press(1); const box = { id: 'box' }; p.doc.activeElement = box; p.fire(p.menu, 'focusout', { relatedTarget: box }); assert.deepEqual([p.menu.hidden, p.at()], [true, 'box']);
  p.press(1); p.fire(p.menu, 'focusout', { relatedTarget: p.rows[1] }); p.fire(p.menu, 'focusout', { relatedTarget: null }); assert.equal(p.menu.hidden, false, 'from row to row'); p.doc.activeElement = box; p.close(); assert.deepEqual([p.menu.hidden, p.at()], [true, 'box']);
});
