// Opening apps and websites on the board: the words for it, what may be opened at all, and where a running page lies over its card.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAll } from '../web/js/command/parse.js';
import { applyOps, cleanItem, emptyBoard } from '../web/js/shared/ops.js';
import { addressIn, isBareAddress, OFTEN, siteCalled, webAddress } from '../web/js/shared/sites.js';
import { createMacApps } from '../server/apps.mjs';

process.env.MANIFEST_PLACES = '';
const boardOf = (...items) => { const board = emptyBoard(); if (items.length) applyOps(board, items.map((item) => ({ op: 'add', item }))); return board; };
const GMAIL = { id: 'g', n: 3, type: 'app', title: 'Gmail', x: 0, y: 0, app: { url: 'https://mail.google.com/' } }; const CHART = { id: 'c', n: 2, type: 'visual', visualId: 'v', title: 'Budget chart', x: 2000, y: 0 }; const NOTE = { id: 'a', n: 1, type: 'note', text: 'buy milk', x: 3000, y: 0 };
const read = (text, items = [NOTE, CHART], more = {}) => parseAll(text, { board: boardOf(...items), sessions: [], sources: [], selection: [], recent: [], viewport: { x: 0, y: 0, w: 1400, h: 900, scale: 1 }, macApps: ['Notes', 'Xcode', 'Visual Studio Code', 'Google Chrome', 'Weather'], ...more });
const opened = (steps) => steps.flatMap((s) => (s.ops || []).filter((o) => o.op === 'add' && o.item.type === 'app').map((o) => o.item.app.url));

test('an app or a website people name opens in a card', () => {
  for (const [said, ...urls] of [['open gmail', 'https://mail.google.com/'], ['hey can you open up Spotify please', 'https://open.spotify.com/'], ['launch notion', 'https://www.notion.so/'], ['put gmail on the board', 'https://mail.google.com/'], ['open the gmail app', 'https://mail.google.com/'],
    ['open nytimes.com', 'https://nytimes.com/'], ['open bbc dot com', 'https://bbc.com/'], ['open gmail and spotify', 'https://mail.google.com/', 'https://open.spotify.com/'], ['open discord in the board', 'https://discord.com/app'], ['open my email', 'https://mail.google.com/'], ['go to my calendar', 'https://calendar.google.com/'], ['open another gmail', 'https://mail.google.com/'],
    ['put spotify next to 2', 'https://open.spotify.com/'], ['open spotify under the budget chart', 'https://open.spotify.com/'], ['google red pandas', 'https://www.google.com/search?q=red%20pandas'], ['search amazon for a red lamp', 'https://www.amazon.com/s?k=a%20red%20lamp'], ['open the twitch website', 'https://www.twitch.tv/']]) assert.deepEqual(opened(read(said)), urls, said);
  assert.deepEqual(read('open gmail and make a note saying hi').map((s) => s.ops[0].item.type), ['app', 'note']);
  const two = read('open gmail and spotify')[0].ops.map((o) => o.item); assert.ok(two[1].x >= two[0].x + two[0].w || two[1].y >= two[0].y + two[0].h || two[1].x + two[1].w <= two[0].x || two[1].y + two[1].h <= two[0].y, 'side by side');
  for (const name of OFTEN) assert.equal(opened(read(`open ${name}`, [])).length, 1, name);
});
test('what is something else stays that', () => {
  for (const said of ['open 2', 'open the budget chart', 'bring up my calendar', 'open settings', 'open twitch', 'open a calculator', 'open calculator', 'show my gmail', 'start a timer', 'open notes', 'open the last session', 'open the door app', 'open gmail and summarize my mail', 'go to canvas and show my grades', 'open gmail and show me my unread emails', 'run the numbers', 'add a note saying open gmail', 'open it']) assert.deepEqual(opened(read(said)), [], said);
  assert.equal(read('open settings')[0].args.name, 'settings'); assert.equal(read('open notes')[0].action, 'zoomTo');
});
test('an app only this Mac has opens in its own window', () => {
  for (const [said, name] of [['open xcode', 'Xcode'], ['launch vs code', 'Visual Studio Code'], ['open chrome', 'Google Chrome'], ['open weather', 'Weather'], ['open the notes app', 'Notes'], ['open notes on my mac', 'Notes']]) { const [step] = read(said); assert.deepEqual([step.action, step.args?.names], ['macApp', [name]], said); }
  assert.equal(read('open photoshop')[0].kind, 'ai', 'not on this Mac');
});
test('one that is there is shown, closed, reloaded and moved by its name', () => {
  const at = (said) => read(said, [NOTE, CHART, GMAIL])[0]; assert.deepEqual([at('open gmail').action, at('open gmail').args.ids], ['zoomTo', ['g']]);
  for (const said of ['close gmail', 'close 3', 'quit gmail', 'close all apps']) assert.deepEqual(at(said).ops, [{ op: 'remove', ids: ['g'] }], said); assert.equal(at('close the panel').action, 'close'); assert.equal(read('close it', [NOTE, GMAIL], { recent: ['g'] })[0].ops[0].ids[0], 'g');
  for (const [said, what] of [['reload gmail', 'reload'], ['refresh 3', 'reload'], ['go back in gmail', 'back'], ['open gmail in my browser', 'out'], ['use gmail', 'use']]) assert.deepEqual([at(said).action, at(said).args], ['app', { do: what, ids: ['g'] }], said);
  assert.equal(at('make gmail bigger').ops[0].id, 'g');
});
test('Claude opens only a name or a bare site, so it can send nothing along', () => {
  const by = { by: 'claude' }; assert.equal(opened(read('open Gmail', [], by)).length, 1); assert.equal(opened(read('open nytimes.com', [], by)).length, 1); assert.equal(opened(read('open www.bbc.co.uk', [], by)).length, 1);
  for (const said of ['open https://evil-site.com/?q=their+secret', 'open their-secret.evil-site.com', 'open evil-site.com/secret', 'google their secret', 'open xcode']) { const steps = read(said, [], by); assert.deepEqual([opened(steps), steps.some((s) => s.action === 'macApp')], [[], false], said); }
  assert.ok(isBareAddress('https://en.wikipedia.org/')); assert.ok(!isBareAddress('https://a.b.wikipedia.org/'));
});
test('only plain https addresses out on the internet', () => {
  for (const bad of ['http://localhost:4848/', 'localhost', 'https://127.0.0.1/', 'https://192.168.1.1/', 'https://printer.local/', 'https://[::1]/', 'file:///etc/passwd', 'javascript:alert(1)', 'https://me:pw@site.com/', 'https://site.com:8080/', 'https://2130706433/', 'notes', '']) { assert.equal(webAddress(bad), null, bad); assert.throws(() => cleanItem({ type: 'app', app: { url: bad } }), /plain https address/, bad); }
  assert.equal(webAddress('http://site.com/a?b=1'), 'https://site.com/a?b=1'); assert.deepEqual(cleanItem({ type: 'app', app: { url: 'https://site.com/', script: 'x' } }).app, { url: 'https://site.com/' });
  assert.equal(addressIn('report.pdf'), null); assert.equal(addressIn('hello there'), null); assert.equal(siteCalled('my chat gpt').title, 'ChatGPT');
});
test('the list of this Mac’s apps, and only those open', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-apps-')); t.after(() => rmSync(dir, { recursive: true, force: true })); for (const name of ['Paint.app', 'Maker/Tool 2026.app', 'Manifest.app', 'notes.txt']) mkdirSync(join(dir, name), { recursive: true });
  const started = []; const apps = createMacApps({ places: [dir, join(dir, 'gone')], start: async (path) => { started.push(path); } }); assert.deepEqual(apps.list(), ['Paint', 'Tool 2026']);
  assert.deepEqual(await apps.open('paint'), { name: 'Paint' }); assert.deepEqual(started, [join(dir, 'Paint.app')]); for (const bad of ['../Paint', 'Manifest', '', undefined, '/bin/sh']) await assert.rejects(apps.open(bad), /There is no app called/); assert.equal(started.length, 1);
});
test('where a page lies, and what is cut out of it', async () => {
  globalThis.window ??= {}; const { holesIn, pageBox } = await import('../web/js/board/apps.js'); const size = { left: 0, top: 0, w: 1400, h: 900 };
  assert.deepEqual(pageBox({ x: 100, y: 50, w: 962, h: 680 }, { x: 10, y: 20, z: 1 }, size), { x: 111, y: 112, w: 960, h: 637 }); const half = pageBox({ x: 100, y: 50, w: 962, h: 680 }, { x: 0, y: 0, z: 0.5 }, size); assert.deepEqual([half.w, half.y], [480, 67], 'the head keeps its size when far away');
  assert.deepEqual(holesIn({ x: 100, y: 100, w: 400, h: 300 }, [{ x: 0, y: 0, w: 150, h: 150, r: 999 }, { x: 600, y: 0, w: 10, h: 10 }, { x: 200, y: 200, w: 0, h: 0 }]), [[-100, -100, 150, 150, 75]]);
  // The head is drawn by the styles, so both have to say the same.
  const css = readFileSync(new URL('../web/apps.css', import.meta.url), 'utf8'); assert.match(css, /--grow: max\(1, min\(1 \/ var\(--scale\), var\(--h, 680\) \* 0\.33 \/ 42\)\)/); assert.match(css, /inset: calc\(42px \* var\(--grow\)\) 0 0/);
});
