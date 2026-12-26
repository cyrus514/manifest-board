// Which browsers are there, which has the Claude extension, and opening a website in one. With made-up folders and nothing really started.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBrowsers, EXTENSION } from '../server/browsers.mjs';
import { parseAll } from '../web/js/command/parse.js';
import { emptyBoard } from '../web/js/shared/ops.js';

/** `apps`: names of the browsers. `has`: folders of profiles that have the extension, the one used last at the end. */
function mac(t, { apps = [], has = [], plain = [], chosen = () => null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'browsers-')); t.after(() => rmSync(dir, { recursive: true, force: true })); const place = join(dir, 'Applications'); const support = join(dir, 'Support'); mkdirSync(place); mkdirSync(support);
  for (const name of apps) mkdirSync(join(place, `${name}.app`)); for (const folder of plain) mkdirSync(join(support, folder), { recursive: true });
  has.forEach((folder, i) => { mkdirSync(join(support, folder, 'Extensions', EXTENSION), { recursive: true }); const file = join(support, folder, 'Preferences'); writeFileSync(file, '{}'); utimesSync(file, 1000 + i, 1000 + i); });
  const started = []; return { started, place, browsers: createBrowsers({ chosen, places: [place], support, start: async (args) => { started.push(args); } }) };
}
const GMAIL = 'https://mail.google.com/';

test('a website opens in the browser and the profile that have Claude', async (t) => {
  const { browsers, started, place } = mac(t, { apps: ['Safari', 'Google Chrome', 'Helium'], plain: ['Google/Chrome/Default'], has: ['net.imput.helium/Default', 'net.imput.helium/Profile 2'] });
  assert.deepEqual(browsers.state(), { list: [{ name: 'Google Chrome', claude: false }, { name: 'Helium', claude: true }, { name: 'Safari', claude: false }], use: 'Helium', claude: true, profile: 'Profile 2' });
  assert.deepEqual(await browsers.open(GMAIL), { browser: 'Helium', claude: true }); assert.deepEqual(started, [['-na', join(place, 'Helium.app'), '--args', '--profile-directory=Profile 2', GMAIL]]);
});
test('one said by name is used once, and one chosen in Settings always', async (t) => {
  let pick = 'Safari'; const { browsers, started, place } = mac(t, { apps: ['Safari', 'Google Chrome', 'Arc'], has: ['Google/Chrome/Default', 'Arc/User Data/Default'], chosen: () => pick });
  await browsers.open(GMAIL); await browsers.open(GMAIL, 'chrome'); await browsers.open(GMAIL, 'my arc browser'); pick = 'Gone'; await browsers.open(GMAIL);
  assert.deepEqual(started.map((a) => a.slice(0, 2)), [['-a', join(place, 'Safari.app')], ['-na', join(place, 'Google Chrome.app')], ['-a', join(place, 'Arc.app')], ['-na', join(place, 'Google Chrome.app')]]);
  await assert.rejects(browsers.open(GMAIL, 'firefox'), /firefox is not on this Mac/);
});
test('without a browser that has Claude the Mac decides', async (t) => { const { browsers, started } = mac(t, { apps: ['Safari'] }); assert.deepEqual(await browsers.open(GMAIL), { browser: null, claude: false }); assert.deepEqual(started, [[GMAIL]]); });
test('only addresses of websites are opened', async (t) => {
  const { browsers, started } = mac(t, { apps: ['Google Chrome'], has: ['Google/Chrome/Default'] });
  for (const bad of ['', '--load-extension=/tmp/x', 'file:///etc/passwd', 'http://localhost:4848/', 'https://192.168.1.1/', 'javascript:alert(1)', 'https://a:b@mail.google.com/', null]) await assert.rejects(browsers.open(bad), /not the address of a website/, String(bad));
  assert.deepEqual(started, []); await assert.rejects(createBrowsers({ places: [] }).open(GMAIL), /only when the board runs on a Mac/);
});

const read = (said, sites) => { const [s] = parseAll(said, { board: emptyBoard(), sessions: [], selection: [], recent: [], macApps: ['Notes'], sites, viewport: { x: 0, y: 0, w: 1440, h: 900, scale: 1 } }); return s.kind === 'view' ? [s.action, s.args] : [s.kind, s.ops?.find((o) => o.op === 'add')?.item.app?.url]; };
test('where a website opens is what was chosen, unless the sentence says otherwise', () => {
  const sites = [{ title: 'Gmail', url: GMAIL }]; assert.deepEqual(read('open gmail', 'browser'), ['site', { sites }]); assert.deepEqual(read('open gmail', 'board'), ['ops', GMAIL]);
  for (const said of ['open gmail on the board', 'put gmail on my board', 'open gmail here', 'open gmail in a card']) assert.deepEqual(read(said, 'browser'), ['ops', GMAIL], said);
  assert.deepEqual(read('open gmail in chrome', 'board'), ['site', { sites, browser: 'chrome' }]); assert.deepEqual(read('open gmail in my browser', 'board'), ['site', { sites }]); assert.deepEqual(read('open notes', 'browser'), ['macApp', { names: ['Notes'] }]);
  assert.equal(read('draw a chart in chrome colors', 'browser')[0], 'ai');
});
test('where websites open can be chosen by voice', () => {
  for (const said of ['open websites in chrome', 'use chrome for websites', 'my browser is chrome', 'from now on open sites in chrome']) { assert.deepEqual(read(said, 'board'), ['websites', { sites: 'window', browser: 'chrome' }], said); assert.deepEqual(read(said, 'browser'), ['websites', { sites: 'browser', browser: 'chrome' }], said); }
  assert.deepEqual(read('always open websites on the board', 'browser'), ['websites', { sites: 'window' }]); assert.deepEqual(read('open links in my browser', 'board'), ['websites', { sites: 'window', browser: null }]);
  for (const said of ['open websites outside the board', 'always open links outside of the board']) assert.deepEqual(read(said, 'window'), ['websites', { sites: 'browser' }], said); assert.deepEqual(read('open websites in chrome outside the board', 'window'), ['websites', { sites: 'browser', browser: 'chrome' }]);
});
