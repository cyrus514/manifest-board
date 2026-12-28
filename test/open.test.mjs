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
  for (const said of ['open https://evil-site.com/?q=their+secret', 'open their-secret.evil-site.com', 'open evil-site.com/secret', 'google their secret']) { const steps = read(said, [], by); assert.deepEqual([opened(steps), steps.some((s) => s.action === 'macApp')], [[], false], said); }
  assert.ok(isBareAddress('https://en.wikipedia.org/')); assert.ok(!isBareAddress('https://a.b.wikipedia.org/'));
});
test('only plain https addresses out on the internet', () => {
  for (const bad of ['http://localhost:4848/', 'localhost', 'https://127.0.0.1/', 'https://192.168.1.1/', 'https://printer.local/', 'https://[::1]/', 'file:///etc/passwd', 'javascript:alert(1)', 'https://me:pw@site.com/', 'https://site.com:8080/', 'https://2130706433/', 'notes', '']) { assert.equal(webAddress(bad), null, bad); assert.throws(() => cleanItem({ type: 'app', app: { url: bad } }), /plain https address/, bad); }
  assert.equal(webAddress('http://site.com/a?b=1'), 'https://site.com/a?b=1'); assert.deepEqual(cleanItem({ type: 'app', app: { url: 'https://site.com/', script: 'x' } }).app, { url: 'https://site.com/' });
  assert.equal(addressIn('report.pdf'), null); assert.equal(addressIn('hello there'), null); assert.equal(siteCalled('my chat gpt').title, 'ChatGPT');
});
test('the list of this Mac’s apps, and only those open', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-apps-')); t.after(() => rmSync(dir, { recursive: true, force: true })); for (const name of ['Paint.app', 'Maker/Tool 2026.app', 'Manifest.app', 'notes.txt']) mkdirSync(join(dir, name), { recursive: true });
  const started = []; const apps = createMacApps({ places: [dir, join(dir, 'gone')], alone: [], start: async (path) => { started.push(path); } }); assert.deepEqual(apps.list(), ['Paint', 'Tool 2026']);
  assert.deepEqual(await apps.open('paint'), { name: 'Paint' }); assert.deepEqual(started, [join(dir, 'Paint.app')]); for (const bad of ['../Paint', 'Manifest', '', undefined, '/bin/sh']) await assert.rejects(apps.open(bad), /There is no app called/); assert.equal(started.length, 1);
});
test('the Finder is in the list, and nothing else that lies beside it', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'manifest-apps-')); t.after(() => rmSync(dir, { recursive: true, force: true })); for (const name of ['Finder.app', 'Dock.app']) mkdirSync(join(dir, name)); const started = [];
  const apps = createMacApps({ places: [], alone: [join(dir, 'Finder.app'), join(dir, 'Gone.app')], start: async (path) => { started.push(path); } }); assert.deepEqual(apps.list(), ['Finder']); assert.deepEqual(await apps.open('finder'), { name: 'Finder' }); assert.deepEqual(started, [join(dir, 'Finder.app')]);
  if (process.platform === 'darwin') { const own = createMacApps().list(); assert.ok(own.includes('Finder')); assert.ok(!own.includes('Dock')); }
});
test('where a page lies, and what is cut out of it', async () => {
  globalThis.window ??= {}; const { holesIn, pageBox } = await import('../web/js/board/apps.js'); const size = { left: 0, top: 0, w: 1400, h: 900 };
  assert.deepEqual(pageBox({ x: 100, y: 50, w: 962, h: 680 }, { x: 10, y: 20, z: 1 }, size), { x: 111, y: 112, w: 960, h: 637 }); const half = pageBox({ x: 100, y: 50, w: 962, h: 680 }, { x: 0, y: 0, z: 0.5 }, size); assert.deepEqual([half.w, half.y], [480, 67], 'the head keeps its size when far away');
  assert.deepEqual(holesIn({ x: 100, y: 100, w: 400, h: 300 }, [{ x: 0, y: 0, w: 150, h: 150, r: 999 }, { x: 600, y: 0, w: 10, h: 10 }, { x: 200, y: 200, w: 0, h: 0 }]), [[-100, -100, 150, 150, 75]]);
  assert.deepEqual(holesIn({ x: 100, y: 100, w: 400, h: 300 }, [{ x: 600, y: 200, w: 10, h: 10 }, { x: 600, y: 700, w: 10, h: 10 }], [{ n: 7, x: 0.5, y: 0, w: 1, h: 0.5 }]), [[500, 100, 10, 10, 0]], 'what covers a question that reaches over the edge of its card counts as well');
  // The head is drawn by the styles, so both have to say the same.
  const css = readFileSync(new URL('../web/apps.css', import.meta.url), 'utf8'); assert.match(css, /\.is-window \{ --grow: 1; \}/, 'a window has the whole rest of its card'); assert.match(css, /--far: max\(1, min\(1 \/ var\(--scale\), var\(--h, 680\) \* 0\.33 \/ 42\)\)/); assert.match(css, /inset: calc\(42px \* var\(--grow\)\) 0 0/);
});

/* ---- Windows of apps on this Mac ---- */
test('an app that is opened below something shoves nothing aside when there is room further down', () => {
  const board = boardOf(...[[0, 0, 700, 500], [0, 600, 560, 400], [640, 600, 220, 120], [900, 640, 220, 160]].map(([x, y, w, h], i) => ({ id: `b${i}`, type: 'shape', shape: 'rect', text: `Box ${i}`, x, y, w, h })), { id: 'fr', type: 'frame', title: 'Ideas', x: 0, y: 1100, w: 600, h: 300 });
  const [step] = parseAll('open Weather below 1', { board, sessions: [], sources: [], selection: [], recent: [], viewport: { x: 0, y: 0, w: 1400, h: 900, scale: 1 }, macApps: ['Weather'], holds: true, macIn: 'board', by: 'claude' }); assert.equal(step.ops.length, 1, 'nothing else moves'); const { x, y } = step.ops[0].item; assert.ok(x < 700 && y >= 1400, `${x},${y}`);
});
const held = (said, more = {}) => { const s = parseAll(said, { board: emptyBoard(), sessions: [], selection: [], recent: [], macApps: ['Notes', 'Spotify', 'Google Chrome', 'Visual Studio Code'], sites: 'browser', holds: true, macIn: 'board', browser: { name: 'Google Chrome' }, browsers: ['Google Chrome', 'Helium'], viewport: { x: 0, y: 0, w: 1440, h: 900, scale: 1 }, ...more })[0]; return s.kind === 'ops' ? s.ops.filter((o) => o.op === 'add').map((o) => o.item.app) : s.kind === 'view' ? s.action : s.kind; };
test('an app of the Mac opens in its window on the board, where the board can hold one', () => {
  assert.deepEqual(held('open notes'), [{ mac: 'Notes' }]); assert.deepEqual(held('open notes on the board'), [{ mac: 'Notes' }]); assert.deepEqual(held('open notes and vs code'), [{ mac: 'Notes' }, { mac: 'Visual Studio Code' }]); assert.deepEqual(held('open the spotify app'), [{ mac: 'Spotify' }]);
  const own = { macApps: ['Calculator'] }; assert.deepEqual(held('open calculator', own), [{ mac: 'Calculator' }]); assert.deepEqual(held('open the calculator', own), [{ mac: 'Calculator' }]); assert.equal(held('open calculator in its own window', own), 'macApp');
  for (const [said, more] of [['open a calculator', {}], ['open calculator', { holds: false }], ['open calculator', { macIn: 'own' }], ['open calculator', { macApps: [] }]]) assert.ok(!['macApp'].includes(held(said, { ...own, ...more })) && !Array.isArray(held(said, { ...own, ...more })), `${said} is drawn`);
  for (const [said, more] of [['open notes on my mac'], ['open notes in its own window'], ['open notes', { macIn: 'own' }], ['open notes', { holds: false }]]) assert.equal(held(said, more), 'macApp', said); assert.deepEqual(held('open spotify'), [{ mac: 'Spotify' }]); assert.notDeepEqual(held('put notes on the board'), [{ mac: 'Notes' }]); assert.deepEqual(held('open notes', { by: 'claude' }), [{ mac: 'Notes' }]); assert.equal(held('open notes', { by: 'claude', holds: false }), 'macApp');
});
test('a website can open in a window of their own browser on the board', () => {
  const url = 'https://mail.google.com/'; const gmail = [{ mac: 'Google Chrome', url }]; const sites = 'window';
  for (const said of ['open gmail', 'open gmail on the board', 'open gmail in my browser', 'open gmail in chrome', 'put gmail on the board', 'open gmail in a new tab', 'open gmail in a window on the board']) assert.deepEqual(held(said, { sites }), gmail, said);
  assert.deepEqual(held('open gmail in helium', { sites }), [{ mac: 'Helium', url }]); assert.deepEqual(held('open gmail and google calendar', { sites }).map((a) => a.mac), ['Google Chrome', 'Google Chrome']); assert.deepEqual(held('google red pandas', { sites })[0].mac, 'Google Chrome');
  for (const said of ['open gmail outside the board', 'open gmail in its own window', 'open gmail in chrome outside the board', 'open gmail in vivaldi']) assert.equal(held(said, { sites }), 'site', said); assert.equal(held('open notes outside the board', { sites }), 'macApp');
  // Chosen to open away from the board: still here when they say so. With sign-ins of the board's own: their browser only when they name it.
  assert.equal(held('open gmail'), 'site'); assert.equal(held('open gmail in chrome'), 'site'); for (const said of ['open gmail in a window on the board', 'open gmail on the board']) assert.deepEqual(held(said), gmail, said);
  assert.deepEqual(held('open gmail', { sites: 'board' }), [{ url }]); assert.deepEqual(held('open gmail in my browser', { sites: 'board' }), gmail);
  // Without the Mac app, or without a browser that is known, there is no such window.
  assert.equal(held('open gmail', { sites, holds: false }), 'site'); assert.deepEqual(held('open gmail', { sites, browser: null }), [{ url }]); assert.deepEqual(held('open gmail', { sites, by: 'claude' }), gmail); assert.equal(held('open gmail', { sites, holds: false, by: 'claude' }), 'site', 'the page works it out');
});
test('first an app, then a website', () => {
  const macApps = ['Notion', 'Notion Calendar', 'Notes', 'Spotify', 'zoom.us', 'T3 Code', 'Microsoft Word', 'Calendar', 'Figma']; const say = (said, more = {}) => held(said, { macApps, sites: 'window', ...more }); const site = [{ mac: 'Google Chrome', url: 'https://www.notion.so/' }];
  for (const said of ['open notion', 'can you open notion', 'open up notion for me please', 'go on notion', 'hey, go on notion window', 'go to notion', 'go into notion', 'get on notion', 'hop on notion', 'pull up notion', 'show me notion', 'let me see notion', 'i need notion', 'i want notion open', 'notion', 'the notion app', 'run notion inside the board', 'put notion on the board', 'open notions']) assert.deepEqual(say(said), [{ mac: 'Notion' }], said);
  for (const said of ['open the notion website', 'open notion on the web', 'open notion in my browser', 'open notion online', 'open notion in chrome']) assert.deepEqual(say(said), site, said); assert.deepEqual(say('open notion', { macApps: ['Notes'] }), site, 'no such app, so the website');
  for (const [said, mac] of [['open zoom', 'zoom.us'], ['open t three code', 'T3 Code'], ['open word', 'Microsoft Word'], ['open my calendar', 'Calendar'], ['open the notes app', 'Notes'], ['open notion calendar', 'Notion Calendar']]) assert.deepEqual(say(said), [{ mac }], said);
  assert.deepEqual(say('open notion and gmail'), [{ mac: 'Notion' }, { mac: 'Google Chrome', url: 'https://mail.google.com/' }]);
  // Everyday words are not taken for apps unless they say open, and what they have in an app is a drawing of it.
  for (const said of ['notes', 'show me notes', 'i need music', 'show my notion', 'word']) assert.ok(!Array.isArray(say(said, { macApps: [...macApps, 'Music'] })), said);
});
test('"No, the app" and "I meant the website" turn the card into the other one', () => {
  const card = (app) => ({ id: 'a', type: 'app', title: 'Notion', app, x: 0, y: 0, w: 860, h: 620 }); const web = { mac: 'Google Chrome', url: 'https://www.notion.so/' };
  const say = (said, app, more = {}) => { const board = emptyBoard(); applyOps(board, [{ op: 'add', item: card(app) }]); return parseAll(said, { board, sessions: [], selection: [], recent: ['a'], macApps: ['Notion'], sites: 'window', holds: true, macIn: 'board', browser: { name: 'Google Chrome' }, browsers: ['Google Chrome'], viewport: { x: 0, y: 0, w: 1440, h: 900, scale: 1 }, ...more }); };
  for (const said of ['no, the app', 'no i meant the app', 'not the website, the app', 'I want the app instead', 'use the desktop app', 'not the website']) assert.deepEqual(say(said, web)[0].ops?.[0].patch.app, { mac: 'Notion' }, said);
  for (const said of ['no, the website', 'i meant the website', 'the web version', 'not the app']) assert.deepEqual(say(said, { mac: 'Notion' })[0].ops?.[0].patch.app, web, said);
  // The card was moved by hand since, so "it" is not known any more. A correction still means the app that came last.
  for (const said of ['no, the website', 'no i meant the website', 'sorry, the web version']) assert.deepEqual(say(said, { mac: 'Notion' }, { recent: [] })[0].ops?.[0].patch.app, web, said);
  assert.equal(say('the website', { mac: 'Notion' }, { recent: [] })[0].ops, undefined, 'no correction');
  const last = { kind: 'ops', ids: ['a'], both: ['a'], moved: [40, 0], grew: [1, 1], text: 'move notion right' };
  assert.deepEqual(say('no, the website', { mac: 'Notion' }, { last })[0].ops?.[0].patch.app, web, 'also right after it was moved');
  assert.equal(say('no, the app', web, { macApps: [] })[0].kind, 'problem'); assert.equal(say('the app', { mac: 'Notion' })[0].tone, 'info');
  // The website is there, and they ask for the app: that is another card.
  assert.deepEqual(say('open notion', web)[0].ops?.[0].item.app, { mac: 'Notion' }); assert.equal(say('open notion', { mac: 'Notion' })[0].args.do, 'use'); assert.equal(say('go to notion', web)[0].args.do, 'use');
  for (const said of ['delete it', 'delete that window', 'close the window', 'get rid of the notion window']) assert.deepEqual(say(said, { mac: 'Notion' })[0].ops, [{ op: 'remove', ids: ['a'] }], said);
});
test('a card names an app of the Mac, never a path', () => {
  const card = (app) => { const b = emptyBoard(); applyOps(b, [{ op: 'add', item: { id: 'a', type: 'app', title: 'x', app, x: 0, y: 0, w: 960, h: 680 } }]); return b; };
  for (const mac of ['../../bin/sh', '/bin/sh', '.hidden', 'a:b', '<b>', 7, 'x'.repeat(81)]) assert.throws(() => card({ mac }), /not the name of an app/, String(mac)); assert.throws(() => card({ mac: 'Safari', url: 'file:///etc' }), /plain https/); assert.throws(() => card({}), /plain https/); card({ mac: 'Notes' });
});
test('a window has the size of its card at 100 %, and its picture lies on the card whatever the board looks like', async () => {
  const { cardOf, insideOf, pictureBox } = await import('../web/js/board/live.js'); const it = { x: 40, y: 20, w: 960, h: 680 }; assert.deepEqual(insideOf(it), { w: 958, h: 636 });
  assert.deepEqual(cardOf(it, { w: 958, h: 636 }), { w: 960, h: 680, scale: 1 }); assert.deepEqual(cardOf(it, { w: 1916, h: 900 }), { w: 960, h: 494, scale: 0.5 }, 'an app that does not get as small is shown smaller, all of it'); assert.deepEqual(cardOf(it, { w: 232, h: 408 }), { w: 234, h: 452, scale: 1 }, 'a small one is not blown up');
  for (const z of [0.2, 0.5, 0.83, 1, 2.4]) { const box = pictureBox({ ...it, ...cardOf(it, { w: 1100, h: 700 }) }, { x: 13, y: -7, z }, { left: 0, top: 0 }); assert.ok(Math.abs(box.w / box.h - 1100 / 700) < 1e-3, 'no zoom changes its proportions'); assert.ok(Math.abs(box.x - (13 + 41 * z)) < 1e-9 && Math.abs(box.y - (-7 + 63 * z)) < 1e-9); }
});
test('what hangs on a window lies where it does there, and may reach over its edge', async () => {
  const { hangingOn } = await import('../web/js/board/live.js'); const real = { w: 1000, h: 500 }; assert.deepEqual(hangingOn(real, [{ n: 7, x: 100, y: 50, w: 600, h: 500 }, { n: 9, x: -20, y: 0, w: 100, h: 25 }]), [{ n: 7, x: 0.1, y: 0.1, w: 0.6, h: 1 }, { n: 9, x: -0.02, y: 0, w: 0.1, h: 0.05 }]);
  assert.deepEqual(hangingOn(real, [{ n: 7, x: 0, y: 0, w: 0, h: 5 }, { n: 'x', x: 0, y: 0, w: 5, h: 5 }, { n: 3, x: NaN, y: 0, w: 5, h: 5 }, null]), []); assert.deepEqual([hangingOn(null, []), hangingOn(real, 'x')], [[], []]);
});
test('the live picture asks for one after the other, and stops when its card is gone', async () => {
  const { createLive } = await import('../web/js/board/live.js'); globalThis.createImageBitmap ??= async (blob) => ({ width: blob.size, height: 1, close() {} }); const asked = []; const drawn = []; let n = 0; const wait = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
  const get = async (url, { signal }) => { asked.push(url); await wait(2); if (signal.aborted) throw new Error('aborted'); if (n >= 3) return new Promise(() => {}); n += 1; return { status: 200, blob: async () => new Blob(['x'.repeat(n)]), headers: new Headers({ 'x-picture': String(n * 10) }) }; };
  const canvas = { width: 0, height: 0, getContext: () => ({ transferFromImageBitmap: (b) => drawn.push(b.width) }) }; const live = createLive({ busy: () => false, get }); live.start('a', canvas); assert.equal(live.runs('a'), false, 'not before it is known where they come from');
  live.from('manifest-live://board/k'); live.start('a', canvas); live.start('a', canvas); for (let i = 0; i < 100 && asked.length < 4; i += 1) await wait(20); assert.deepEqual(asked, [0, 10, 20, 30].map((after) => `manifest-live://board/k/a?after=${after}`)); assert.deepEqual(drawn, [1, 2, 3]); assert.equal(canvas.width, 3); live.stop('a'); assert.equal(live.runs('a'), false);
});
