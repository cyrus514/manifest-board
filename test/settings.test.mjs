import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createFeeds, findTool } from '../server/feeds.mjs';
import { findClaude } from '../server/ai.mjs';
import { createSettings } from '../server/settings.mjs';
import { createStore } from '../server/store.mjs';
import { parse } from '../web/js/command/parse.js';
import { askedWords, stepped, typedNumber } from '../web/js/settings.js';
import { applyOps, emptyBoard } from '../web/js/shared/ops.js';

process.env.MANIFEST_PLACES = ''; // so that no test ever asks the Claude of whoever runs it
test('with no usual places, nothing finds the Claude of whoever runs the tests', () => { for (const find of [findClaude, (env) => findTool('claude', env)]) assert.equal(find({ PATH: '', MANIFEST_PLACES: '' }), null); });
const dirOf = (t) => { const dir = mkdtempSync(join(tmpdir(), 'manifest-settings-')); t.after(() => rmSync(dir, { recursive: true, force: true })); return dir; };
const MINUTE = 60_000; const HOUR = 60 * MINUTE;

test('there is no limit until the person sets one, and what they chose is kept', (t) => {
  const dataDir = dirOf(t); const s = createSettings({ dataDir }); assert.deepEqual(s.all(), { asksPerHour: null, sites: 'window', browser: null, apps: 'board', pause: 'normal', hands: 'ask', front: 'ask' });
  const at = (n) => ({ asksPerHour: n, sites: 'window', browser: null, apps: 'board', pause: 'normal', hands: 'ask', front: 'ask' }); assert.deepEqual(s.set({ asksPerHour: 30 }), at(30)); assert.deepEqual(createSettings({ dataDir }).all(), at(30), 'also after a restart');
  for (const odd of [0, -1, 1001, 2.5, '30', NaN, undefined, {}]) assert.throws(() => s.set({ asksPerHour: odd }), /from 1 to 1000 questions an hour/); assert.throws(() => s.set({ colour: 'red' }), /no such setting/); assert.throws(() => s.set(null), /no such setting/); assert.deepEqual(s.all(), at(30));
  assert.deepEqual(s.set({ asksPerHour: null }), at(null)); assert.equal(JSON.parse(readFileSync(join(dataDir, 'settings.json'), 'utf8')).asksPerHour, null);
});
test('a settings file that is damaged or changed by hand means no limit, never a stop', (t) => {
  for (const text of ['', '{"asksPerHour":', 'null', '[]', '{"asksPerHour":"many"}', '{"asksPerHour":-4}', '{"sites":"moon","browser":"<b>"}']) { const dataDir = dirOf(t); writeFileSync(join(dataDir, 'settings.json'), text); assert.deepEqual(createSettings({ dataDir }).all(), { asksPerHour: null, sites: 'window', browser: null, apps: 'board', pause: 'normal', hands: 'ask', front: 'ask' }, text); }
});
test('"in the browser" from before anybody could mean it is no choice, and one made now is kept', (t) => {
  const dataDir = dirOf(t); const file = join(dataDir, 'settings.json'); writeFileSync(file, '{"asksPerHour":30,"sites":"browser","browser":"Helium","apps":"own"}'); const s = createSettings({ dataDir }); assert.deepEqual(s.all(), { asksPerHour: 30, sites: 'window', browser: 'Helium', apps: 'own', pause: 'normal', hands: 'ask', front: 'ask' });
  s.set({ sites: 'browser' }); assert.equal(createSettings({ dataDir }).all().sites, 'browser'); s.set({ asksPerHour: 5 }); assert.equal(createSettings({ dataDir }).all().sites, 'browser'); assert.equal('v' in s.all(), false);
});
test('where websites open is kept', (t) => {
  const dataDir = dirOf(t); const s = createSettings({ dataDir }); s.set({ sites: 'board' }); s.set({ browser: 'Google Chrome' }); assert.deepEqual(createSettings({ dataDir }).all(), { asksPerHour: null, sites: 'board', browser: 'Google Chrome', apps: 'board', pause: 'normal', hands: 'ask', front: 'ask' });
  for (const odd of [{ sites: 'moon' }, { browser: '../x' }, { browser: 7 }]) assert.throws(() => s.set(odd), /open in the browser or on the board|not the name of a browser/);
});

/* ---- What the board does with it. Live questions of the web stand in for everything the board asks Claude by itself. ---- */
/** A board with `many` live cards that each ask as often as they may, and a clock of its own. `ask` hands out `held` and `spend` the way a follower meets them. */
function board(t, many, limit) {
  const dataDir = mkdtempSync(join(tmpdir(), 'manifest-settings-')); const store = createStore({ dataDir }); const boards = []; t.after(() => { for (const one of boards) one.stop(); store.saveNow(); rmSync(dataDir, { recursive: true, force: true }); }); let at = 1_800_000_000_000; const asked = []; const followers = new Map(); const told = []; let most = limit;
  const live = Object.fromEntries(Array.from({ length: many }, (_, i) => [`k${i}`, { at: null, home: null, page: `https://site${i}.example/`, kept: { data: i } }]));
  const open = () => { const one = createFeeds({ store, dataDir, clock: () => at, beat: 0, local: {}, asksPerHour: () => most, onAsking: () => told.push(at),
    page: async (url) => ({ url, title: '', text: `now ${at}`, at }), follow: ({ feed, held, askAnswer, onChange }) => { const f = { held, ask: feed.ask, askAnswer }; followers.set(feed.ask, f); const value = () => ({ data: 1, at, changedAt: at, live: { state: 'slow', every: 60, note: held() } }); return { see: () => { onChange(value()); return value(); }, trouble: value, away: value, stop: value, state: value, kept: () => null }; } }); boards.push(one); return one; };
  const feeds = open(); const list = Array.from({ length: many }, (_, i) => feeds.clean({ name: 'w', from: 'web', ask: `question ${i}`, shape: '{"x":0}', live: true })); feeds.stop();
  // What was read on this Mac before is followed without asking Claude first.
  writeFileSync(join(dataDir, 'feeds.json'), JSON.stringify({ values: Object.fromEntries(list.map((f) => [f.key, { state: 'ready', data: { x: 1 }, at }])), lives: Object.fromEntries(list.map((f, i) => [f.key, live[`k${i}`]])) }));
  list.forEach((feed, i) => store.commit([{ op: 'add', item: { id: `d${i}`, type: 'visual', visualId: 'v', title: 'T', x: 0, y: 0, feeds: [feed] } }], { label: 'Added' })); const now = open(); now.tend();
  return { feeds: now, asked, told, followers, choose(n) { most = n; now.limitChanged(); }, reopen() { now.stop(); followers.clear(); const again = open(); again.tend(); return again; }, clock: () => at,
    /** Every card asks once a minute at most, as they do, for so many minutes. Claude is not there, so what counts is that it was asked. */
    async run(minutes, step = MINUTE) { for (let m = 0; m < minutes; m += step / MINUTE) { at += step; for (const f of followers.values()) if (!f.held()) { asked.push([f.ask, at]); await f.askAnswer('x').catch(() => {}); } } } };
}
const most = (asked) => Math.max(0, ...asked.map(([, at]) => asked.filter(([, b]) => b >= at && b - at < HOUR).length));
const longest = (asked, from, to) => { const all = [from, ...asked.map(([, at]) => at), to]; return Math.max(...all.slice(1).map((at, i) => at - all[i])) / MINUTE; };

test('without a limit every card asks as often as it needs', async (t) => {
  const path = process.env.PATH; process.env.PATH = ''; t.after(() => { process.env.PATH = path; });
  const b = board(t, 3, null); await b.run(60); assert.equal(b.followers.size, 3); assert.equal(b.asked.length, 180); assert.equal(b.feeds.asking().asked, 180, 'counted all the same'); await b.run(30); assert.equal(b.feeds.asking().asked, 180, 'those of the last hour only'); assert.ok(b.told.length > 0, 'and the panel hears of it');
});
test('a limit is never passed in any hour, is spread over it, and shared fairly', async (t) => {
  const path = process.env.PATH; process.env.PATH = ''; t.after(() => { process.env.PATH = path; });
  for (const limit of [1, 2, 3, 10, 30]) {
    const b = board(t, 3, limit); const from = b.clock(); await b.run(5 * 60);
    assert.ok(most(b.asked) <= limit, `${most(b.asked)} in an hour, with a limit of ${limit}`); assert.ok(b.asked.length >= limit * 5 * 0.7, `${b.asked.length} in five hours: what is allowed is used`); assert.ok(longest(b.asked, from, b.clock()) <= Math.max(3, 130 / limit), `${longest(b.asked, from, b.clock())} minutes without an answer, with a limit of ${limit}`);
    const each = [...b.followers.keys()].map((k) => b.asked.filter(([ask]) => ask === k).length); assert.ok(Math.max(...each) - Math.min(...each) <= Math.max(2, b.asked.length * 0.12), `${each} with a limit of ${limit}`);
  }
});
test('a new limit counts at once, says why a card waits, and holds over a restart', async (t) => {
  const path = process.env.PATH; process.env.PATH = ''; t.after(() => { process.env.PATH = path; });
  const b = board(t, 1, null); const [f] = b.followers.values(); await b.run(20); assert.equal(b.asked.length, 20); b.choose(10); assert.match(f.held(), /under your limit of 10 questions an hour\. Refresh reads it now/); await b.run(10); assert.equal(b.asked.length, 20);
  b.reopen(); const [again] = b.followers.values(); assert.match(again.held(), /limit of 10/, 'a restart does not start the hour anew'); b.choose(1); assert.match(again.held(), /limit of 1 question an hour/); b.choose(null); assert.equal(again.held(), null);
});

/* ---- The panel ---- */
test('minus and plus go in round steps, there and back, and stay inside what is allowed', () => {
  assert.deepEqual([1, 9, 10, 12, 30, 48, 50, 195, 200, 980, 1000].map((n) => stepped(n, true)), [2, 10, 15, 15, 35, 50, 60, 200, 250, 1000, 1000]);
  assert.deepEqual([1000, 250, 200, 60, 50, 15, 12, 10, 2, 1].map((n) => stepped(n, false)), [950, 200, 190, 50, 45, 10, 10, 9, 1, 1]);
  let n = 1; const up = [n]; while (n < 1000) up.push(n = stepped(n, true)); const down = [n]; while (n > 1) down.push(n = stepped(n, false)); assert.deepEqual(down.reverse(), up); assert.ok(up.length < 60, 'nobody has to press a hundred times');
});
test('a typed number is read, and what is no number is left alone', () => {
  assert.deepEqual(['30', ' 7 ', '0', '5000'].map(typedNumber), [30, 7, 1, 1000]); for (const text of ['', 'ten', '-4', '2.5', '1e3']) assert.equal(typedNumber(text), null, text);
});
test('the panel says how much was asked, against the limit, and when the plan is used up', () => {
  assert.equal(askedWords({ asksPerHour: null, asked: 12 }), 'The board asked Claude 12 times by itself in the last hour.'); assert.match(askedWords({ asksPerHour: 30, asked: 1 }), /once by itself.*The limit is 30\.$/); assert.match(askedWords({ asksPerHour: 5, asked: 5 }), /That is the limit, so your drawings wait/); assert.match(askedWords({ asksPerHour: 5, asked: 0, usedUpUntil: Date.now() + HOUR }), /used up for now\. The board goes on at \d/);
});

/* ---- Saying it ---- */
const DESK = (() => { const b = emptyBoard(); applyOps(b, [{ op: 'add', item: { type: 'note', text: 'Trip', x: 0, y: 0 } }, { op: 'add', item: { type: 'note', text: 'Bank', x: 400, y: 0 } }]); return b; })();
const CARD = (() => { const b = emptyBoard(); applyOps(b, [{ op: 'add', item: { type: 'note', text: 'Credit limit 500', x: 0, y: 0 } }]); return b; })();
const about = (text, board = DESK) => parse(text, { board });
test('the limit is set, changed and taken off by saying so', () => {
  for (const [text, most] of [['limit claude to 30 an hour', 30], ['limit it to thirty questions an hour', 30], ['Limit Claude to 30 questions per hour.', 30], ['set the limit to 50', 50], ['set the claude limit to 5', 5], ['change the hourly limit to 100', 100], ['set a limit of 40 an hour', 40], ['no more than 12 questions an hour', 12], ['ask claude at most 10 times an hour', 10], ['raise the limit to 200', 200], ['cap claude at 25 an hour', 25], ['please limit the questions to twenty five an hour', 25]]) { const found = about(text); assert.deepEqual([found.action, found.args?.most], ['limit', most], `${text}: ${JSON.stringify(found)}`); }
  for (const text of ['no limit', 'no limit on claude', 'unlimited', 'unlimited questions to claude', 'unlimited questions', 'remove the limit', 'take the limit off', 'turn off the limit', 'set it to no limit', 'make it unlimited', 'let it ask claude as often as it needs', 'get rid of the question limit']) { const found = about(text); assert.deepEqual([found.action, found.args?.most], ['limit', null], `${text}: ${JSON.stringify(found)}`); }
  assert.match(about('limit claude to 0 an hour').say, /1 to 1000 questions an hour\. Say "no limit"/); assert.match(about('limit claude to 5000 an hour').say, /1 to 1000/); assert.match(about('limit claude to 1 an hour').say, /at most once an hour/);
});
test('a limit that stands on their board is theirs, and other sentences with these words go where they went', () => {
  for (const text of ['remove the limit', 'set the limit to 600']) assert.notEqual(about(text, CARD).action, 'limit', text);
  for (const text of ['draw the speed limits in Europe', 'chart my usage per hour', 'show the settings of my router as a table', 'make a chart of 30 questions', 'add a note saying limit claude to 30 an hour', 'move 1 to 30']) assert.ok(!['limit', 'panel'].includes(about(text).action), `${text}: ${JSON.stringify(about(text)).slice(0, 200)}`);
});
test('settings, a newer version and signing in are asked for in plain words', () => {
  for (const text of ['settings', 'open settings', 'open the settings', 'show me the settings', 'go to settings', 'preferences', 'open the app settings']) assert.deepEqual([about(text).action, about(text).args?.name], ['panel', 'settings'], text);
  for (const text of ['check for updates', 'update manifest', 'update the app', 'is there a new version', 'get the latest version', 'install the update']) assert.equal(about(text).action, 'update', text);
  for (const text of ['update manifest', 'update the app now', 'install the update', 'install the new version', 'upgrade to the latest version']) assert.deepEqual([about(text).action, about(text).args?.now], ['update', true], text);
  for (const text of ['check for updates', 'is there a new version']) assert.equal(about(text).args.now, undefined, 'only looking'); for (const text of ['update', 'update now']) assert.notEqual(about(text).action, 'update', 'that is about the drawings');
  assert.deepEqual(about('sign in to claude').args, { id: 'claude', what: 'sign-in' }); assert.deepEqual(about('connect github').args, { id: 'github', what: 'sign-in' }); assert.deepEqual(about('install claude').args, { id: 'claude', what: 'install' });
});
