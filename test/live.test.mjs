// Following one question without Claude: recipes, public pages as text, and the follower. Nothing here goes online or asks Claude.
// The recipes of the made-up windows below were written by the real Claude (claude-haiku-5-5) and are kept word for word.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { gzipSync } from 'node:zlib';
import * as L from '../server/live.mjs';

const NOW = new Date(2026, 11, 24, 15, 0).getTime(); const MIN = 60_000; const HOUR = 60 * MIN; // a Thursday
const day = (d, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime(); const json = (v) => JSON.parse(JSON.stringify(v));
const learnt = async (s, said = s.said) => { let n = 0; return L.learn({ ask: s.ask, shape: s.shape, text: s.text, answer: s.answer, now: NOW, askRecipe: async () => [].concat(said)[Math.min(n++, [].concat(said).length - 1)] }); };

/* ---- Four windows. Each is made out of plain data, so the right answer to every page is known. ---- */
const usage = (list) => ({
  text: `(button #1: New thread)\n[Claude: ${list[0].limits[0][1]}%](/usage) #2\nExam planner, done\n# Usage\n(option #3: Cost, off)\n(option #4: Limits, on)\n${list.map((o) => `# ${o.name}\n${o.plan}\n${o.limits.map(([l, n, w]) => `${l} ${n}% used${w ? ` Resets ${w}` : ''}`).join('\n')}\n(button: Refresh)`).join('\n')}\nChecked just now`,
  answer: { owners: list.map((o) => ({ name: o.name, plan: o.plan, limits: o.limits.map(([label, n, , at = null]) => ({ label, used: n / 100, resetsAt: at })) })) },
});
const OWNERS = [{ name: 'Grace', plan: 'Max 20x', limits: [['5-hour limit', 12, 'in 2h 15m', NOW + 2 * HOUR + 15 * MIN], ['Weekly limit', 63, 'Mon 9:00 AM', day(28, 9)]] }, { name: 'Ada', plan: 'Pro', limits: [['5-hour limit', 0], ['Weekly limit', 100, 'in 3h 12m', NOW + 3 * HOUR + 12 * MIN]] }, { name: 'Shared account', plan: 'Team', limits: [['Weekly limit', 7, 'Dec 30 at 8:50 PM', day(30, 20, 50)]] }];
const USAGE = {
  ...usage(OWNERS), ask: 'Plan usage of every account: owner, plan, each limit, how much is used and when it resets', shape: '{"owners":[{"name":"Ada","plan":"Pro","limits":[{"label":"Weekly","used":0.4,"resetsAt":1798158830000}]}]}',
  said: String.raw`{"page": ["^# Usage$", "^\\(option: Limits, on\\)$"], "data": {"owners": {"from": "^\\(option: Limits, on\\)$", "to": "^Checked just now$", "rows": "^# .+$", "each": {"name": {"get": "^# (.+)$"}, "plan": {"get": "^(.+)$", "else": null}, "limits": {"rows": "^.+ limit.* used", "each": {"label": {"get": "^(.+?) \\d+% used"}, "used": {"get": "([\\d.,]+)% used", "as": "share"}, "resetsAt": {"get": "Resets (.+)$", "as": "future", "else": null}}}}}}}`,
};
const chat = (list) => ({
  text: `== Chats ==\n(search box #1: Search or start a new chat)\n(button #2: Unread)\n${list.map(([n, w, m, u]) => [n, w, m, u && `${u} unread message${u === 1 ? '' : 's'}`].filter(Boolean).join('\n')).join('\n')}\n== end of Chats ==\n(button: Settings)`,
  answer: { total: list.reduce((n, x) => n + x[3], 0), chats: list.map(([name, , last, unread, at]) => ({ name, last, unread, at })) },
});
const PEOPLE = [['Ada Lovelace', '14:05', 'See you at the station', 2, day(24, 14, 5)], ['Book club', '11:32', 'Grace: Who has the key?', 14, day(24, 11, 32)], ['Mum', 'Yesterday', 'Voice message (0:42)', 0, day(23)], ['Plumber', 'Tuesday', 'I will be there at 9', 0, day(22)]];
const CHATS = {
  ...chat(PEOPLE), ask: 'My chats with the last message, when it came and how many are unread, and the total', shape: { total: 3, chats: [{ name: 'Ada', last: '', unread: 2, at: 1798158830000 }] },
  said: String.raw`{"page": ["^== Chats ==$", "^== end of Chats ==$"], "data": {"total": {"get": "^(\\d+) unread", "sum": "(\\d+) unread"}, "chats": {"from": "^== Chats ==$", "to": "^== end of Chats ==$", "rows": "^.+\\n(\\d{1,2}:\\d{2}|Yesterday|[A-Za-z]+day|\\d{1,2}/\\d{1,2}/\\d{4})$", "each": {"name": {"get": "^(.+)\\n"}, "last": {"get": "\\n.+\\n(.+)$"}, "unread": {"get": "(\\d+) unread", "else": 0}, "at": {"get": "\\n(.+)\\n", "as": "past"}}}}}`,
};
const orders = (list) => ({
  text: `[Basket 2 items](https://shop.example/basket)\n# Your orders\n(choice: past 3 months)\n${list.map((x, i) => `Order placed December ${x.d}, 2026 Total ${x.total} Order number 112-${x.d}${i}\n# ${x.state}\n[${x.item}](https://shop.example/p/${x.d})\n(button: Track package)`).join('\n')}\n# You might also like\n[Milk frother](https://shop.example/p/900) $19.99`,
  answer: { orders: list.map((x) => ({ item: x.item, state: x.state, delivered: x.state.startsWith('Delivered '), total: Number(x.total.replace(/[$,]/g, '')), placed: `2026-12-${String(x.d).padStart(2, '0')}`, link: `https://shop.example/p/${x.d}` })) },
});
const BOUGHT = [{ d: 21, total: '$1,204.50', state: 'Arriving tomorrow', item: 'Espresso machine, steel' }, { d: 18, total: '$18.00', state: 'Out for delivery', item: 'Wool socks (3 pairs)' }, { d: 2, total: '$7.99', state: 'Delivered December 5', item: 'Phone case' }];
const ORDERS = {
  ...orders(BOUGHT), ask: 'My orders', shape: { orders: [{ item: '', state: '', delivered: false, total: 12.5, placed: '2026-12-24', link: '' }] }, // here Claude took the heading for the start of a row, and the row begins a line above it
  said: String.raw`{"page":["^# Your orders$","^# You might also like$"],"data":{"orders":{"from":"^\\(choice: .+\\)$","to":"^# You might also like$","rows":"^# .+$","each":{"item":{"get":"^\\[(.+?)\\]\\(.+?\\)$"},"state":{"get":"^# (.+)$"},"delivered":{"yes":"^# Delivered "},"total":{"get":"Total \\$([\\d,.]+)","as":"number"},"placed":{"get":"Order placed (.+?) Total","as":"past"},"link":{"get":"^\\[.+?\\]\\((.+?)\\)$","as":"link"}}}}}`,
};
const load = (list) => ({
  text: `# Downloads\n(button: Clear list)\n${list.map((x) => `${x[0]}\n${x[1]}\n(button: Show)`).join('\n')}\nFiles are kept in Downloads. Free space 118 GB`,
  answer: { downloads: list.map(([name, , done, size, minutesLeft, state]) => ({ name, done, size, minutesLeft, state })) },
});
const FILES = [['film-night.zip', '1.2 GB of 3.4 GB, 5.1 MB/s, 7 min left', 1.2, 3.4, 7, 'loading'], ['Manual (final) v2.pdf', '18.4 MB, done', null, null, null, 'done'], ['photos-2026.tar', '0.4 GB of 12.0 GB, paused', 0.4, 12, null, 'paused']];
const FIRST = String.raw`{"page": ["^# Downloads$"], "data": {"downloads": {"from": "^\\(button: Clear list\\)$", "to": "^Files are kept in Downloads", "rows": "^.+\\n.*(GB|MB)", "each": {"name": {"get": "^(.+)$"}, "done": {"get": "^([\\d.,]+) GB of", "as": "number", "else": null}, "size": {"get": "of ([\\d.,]+) GB", "as": "number", "else": null}, "minutesLeft": {"get": "([\\d.,]+) min left", "as": "number", "else": null}, "state": {"get": ", (paused|done)$", "else": "loading"}}}}}`;
const SECOND = String.raw`{"page":["^# Downloads$","^Files are kept in Downloads"],"data":{"downloads":{"from":"^\\(button: Clear list\\)$","to":"^Files are kept in Downloads","rows":"^.+\\n.*(GB|MB)","each":{"name":{"get":"^(.+)$"},"done":{"get":"^([\\d.,]+) GB of","as":"number","else":null},"size":{"get":"of ([\\d.,]+) GB","as":"number","else":null},"minutesLeft":{"get":"([\\d.,]+) min left","as":"number","else":null},"state":{"get":"(paused|done|MB/s|min left)","map":{"paused":"paused","done":"done","MB/s":"loading","min left":"loading"}}}}}}`;
const DOWNLOADS = { ...load(FILES), ask: 'My downloads', shape: { downloads: [{ name: '', done: 1.5, size: 3, minutesLeft: 4, state: 'loading' }] }, said: [FIRST, SECOND] };

/* ---------------- The text, numbers and moments ---------------- */

test('the numbers at what can be pressed are taken out, and numbers of the page itself stay', () => {
  assert.equal(L.bareText('(button #1: New) \n[Ada](/a) #2\n[Bob] #3\nTea | Monday #4\nTea | [Details](/d) #6 (row #5)\n(row #7: Folder)\nOrder #1042\nPull request #12 | open'), '(button: New) \n[Ada](/a)\n[Bob]\nTea | Monday\nTea | [Details](/d)\n(row: Folder)\nOrder #1042\nPull request #12 | open');
});
test('numbers as people write them', () => {
  for (const [text, want] of [['63%', 63], ['$1,204.50', 1204.5], ['1.2K', 1200], ['3/5', 3], ['1,204', 1204], ['€ 12', 12], ['-2.5', -2.5], ['−3 °C', -3], ['4.7 million', 4_700_000], ['12-15', 12], ['1 204 km', 1204], ['none', null]]) assert.equal(L.numberIn(text), want, text);
  assert.equal(L.numberIn('1.204,50', true), 1204.5); assert.equal(L.numberIn('1.204', true), 1204);
});
test('moments as people write them, also in other languages', () => {
  const past = (t) => L.momentIn(t, NOW)?.at; const next = (t) => L.momentIn(t, NOW, true)?.at;
  for (const [text, want] of [['2h ago', NOW - 2 * HOUR], ['yesterday 14:05', day(23, 14, 5)], ['14:05', day(24, 14, 5)], ['23:50', day(23, 23, 50)], ['Tuesday', day(22)], ['Dec 20', day(20)], ['20 December 2026 at 8:05 pm', day(20, 20, 5)], ['12/18/2026', day(18)], ['18.12.2026', day(18)], ['2026-12-18', day(18)], ['Fri, 18 Dec 2026 10:00:00 GMT', Date.UTC(2026, 11, 18, 10)], ['vor 2 Stunden', NOW - 2 * HOUR], ['gestern 9:30', day(23, 9, 30)], ['il y a 5 minutes', NOW - 5 * MIN], ['an hour ago', NOW - HOUR]]) assert.equal(past(text), want, text);
  for (const [text, want] of [['resets in 3h 12m', NOW + 3 * HOUR + 12 * MIN], ['in 45m', NOW + 45 * MIN], ['Mon 9:00 AM', day(28, 9)], ['tomorrow', day(25)], ['Dec 30 at 8:50pm', day(30, 20, 50)], ['Jan 3', new Date(2027, 0, 3).getTime()], ['14:05', day(25, 14, 5)], ['04:20:11', NOW + (4 * 3600 + 20 * 60 + 11) * 1000], ['Monday 28 December 12:30', day(28, 12, 30)]]) assert.equal(next(text), want, text);
  for (const text of ['', 'soon', 'Ada', 'version 3']) assert.equal(past(text), undefined, text);
});

/* ---------------- Recipes ---------------- */

test('Claude writes the recipe once, and from then on it tells the truth without Claude', async () => {
  const more = (s, make, ...pages) => pages.map((p) => [s, make(p)]);
  const zoe = { name: "Zoë O'Neil", plan: 'Free', limits: [['Weekly limit', 5]] };
  for (const [s, later] of [
    ...more(USAGE, usage, [OWNERS[1], { ...OWNERS[0], limits: [['5-hour limit', 100, 'in 12m', NOW + 12 * MIN], ['Weekly limit', 64, 'in 6 days', NOW + 144 * HOUR]] }, zoe], [OWNERS[2]]),
    ...more(CHATS, chat, [['Tim & Jo', '14:58', 'ok!', 1, day(24, 14, 58)], ['Mum', '14:40', 'Call me', 1203, day(24, 14, 40)], [...PEOPLE[0].slice(0, 3), 0, PEOPLE[0][4]]], PEOPLE.slice(1, 2)),
    ...more(ORDERS, orders, [{ d: 24, total: '$62.10', state: 'Not yet shipped', item: '[Refurbished] Kettle' }, { ...BOUGHT[0], state: 'Delivered today' }, BOUGHT[2]]),
    ...more(DOWNLOADS, load, [['setup.exe', '0.1 GB of 0.9 GB, 12.0 MB/s, 1 min left', 0.1, 0.9, 1, 'loading'], ['film-night.zip', '3.4 GB, done', null, null, null, 'done']]),
  ]) { const { recipe, why } = await learnt(s); assert.ok(recipe, why.join('\n')); const kept = json(recipe); assert.deepEqual(L.run(kept, s.text, { now: NOW }), s.answer); assert.deepEqual(L.run(kept, later.text, { now: NOW }), later.answer); }
});
test('hundreds of other pages of the same kind: the right answer or none, never a wrong one', async () => {
  let seed = 11; const int = (a, b) => { seed = (seed * 1103515245 + 12345) % 2147483648; return a + Math.floor((seed / 2147483648) * (b - a + 1)); }; const one = (l) => l[int(0, l.length - 1)]; const some = (l, a) => [...l].sort(() => int(0, 1) - 0.5).slice(0, int(a, l.length));
  const names = ['Ada', "Zoë O'Neil", 'Team 7', 'Dr. Strange', 'The 3 Musketeers', '李雷', 'Rex, the dog', 'Uncle Bob', 'X'];
  const random = [
    [USAGE, () => usage(some(names, 1).map((name) => ({ name, plan: one(['Pro', 'Max 20x', 'Free']), limits: some(['5-hour limit', 'Weekly limit', 'Weekly limit, Opus'], 1).map((l) => { const m = int(1, 59); return [l, one([0, 100, int(1, 99)]), ...one([[], [`in ${m}m`, NOW + m * MIN], [`in 2h ${m}m`, NOW + 2 * HOUR + m * MIN], ['tomorrow at 7:30 AM', day(25, 7, 30)]])]; }) })))],
    [CHATS, () => chat(some(names, 1).map((n) => { const [w, at] = one([['9:07', day(24, 9, 7)], ['Yesterday', day(23)], ['11/3/2026', new Date(2026, 10, 3).getTime()]]); return [n, w, one(['ok', 'See you at 9', '3 unread books', '99 unread']), one([0, 0, 1, int(2, 40), 1204]), at]; }))],
    [ORDERS, () => orders([24, 19, 7, 3].slice(0, int(1, 4)).map((d) => ({ d, total: one(['$5.50', '$1,204.00', '$12,000.99']), state: one(['Arriving tomorrow', 'Delivered today', 'Refund issued', 'Cancelled']), item: one(['Kettle', '[Refurbished] Kettle', 'Cable 2 m, black']) })))],
    [DOWNLOADS, () => load(some(names, 1).map((n) => one([[n, '0.3 GB of 2.0 GB, 5.1 MB/s, 14 min left', 0.3, 2, 14, 'loading'], [n, '8.1 GB, done', null, null, null, 'done'], [n, '0.5 GB of 7.7 GB, paused', 0.5, 7.7, null, 'paused']])))],
  ];
  for (const [s, make] of random) {
    let { recipe } = await learnt(s); let asked = 0;
    for (let i = 0; i < 150; i += 1) { const { text, answer } = make(); const got = L.run(recipe, text, { now: NOW }); if (got) { assert.deepEqual(got, answer, text); continue; } asked += 1; recipe = L.fits(recipe, text, answer, s.shape, { now: NOW }); assert.ok(recipe, `the old recipe still holds: ${text}`); }
    assert.ok(asked <= 3, `Claude was asked ${asked} times`);
  }
});
test('a page that no longer fits gives nothing, not half an answer', async () => {
  const { recipe } = await learnt(USAGE); const run = (text) => L.run(recipe, text, { now: NOW }); const { text } = USAGE; assert.ok(run(text));
  for (const [what, changed] of [['another page', '# Settings\n(option: Dark, on)\nAda'], ['nothing', ''], ['the end is not there yet', text.replace('\nChecked just now', '')], ['the numbers are not there yet', text.replace(/\d+% used/g, 'Loading')], ['the limits are written in another way', text.replace(/(\d+)% used/g, 'used $1 of 100')], ['only the names', text.replace(/^.*limit.*\n/gm, '')]]) assert.equal(run(changed), null, what);
  const chats = await learnt(CHATS); assert.equal(L.run(chats.recipe, CHATS.text.replace(/\d+ unread messages?/g, '$& new').replace(/unread/g, 'fresh'), { now: NOW }), null, 'every unread count is gone at once: Claude says first whether all is read');
  // An empty list is believed once Claude has said so, and then for good.
  const none = { text: '== Chats ==\n(button: Unread)\n== end of Chats ==\n(button: Settings)', answer: { total: 0, chats: [] } }; assert.equal(L.run(chats.recipe, none.text, { now: NOW }), null); const known = L.fits(chats.recipe, none.text, none.answer, CHATS.shape, { now: NOW });
  assert.deepEqual(L.run(known, none.text, { now: NOW }), none.answer); assert.deepEqual(L.run(known, CHATS.text, { now: NOW }), CHATS.answer);
});
test('a list that was empty when it was learned is asked about once more when something comes in', async () => {
  const shape = { mails: [{ from: '', unread: true }] }; const page = (rows) => `# Inbox\n(button: Compose)\n${rows.join('\n')}${rows.length ? '\n' : ''}Terms`; const empty = page([]);
  const recipe = L.fits({ page: ['^# Inbox$'], data: { mails: { from: '^\\(button: Compose\\)$', to: '^Terms$', rows: '^New from .+$', each: { from: { get: '^New from (.+)$' }, unread: { yes: '^New' } } } } }, empty, { mails: [] }, shape, { now: NOW });
  assert.deepEqual(L.run(recipe, empty), { mails: [] }); assert.equal(L.run(recipe, page(['Ada wrote | 14:05'])), null, 'nobody has seen a row yet, so this may be one'); assert.equal(L.run(recipe, page(['New from Ada'])), null, 'also when the pattern takes it');
  const seen = L.fits(recipe, page(['New from Ada']), { mails: [{ from: 'Ada', unread: true }] }, shape, { now: NOW }); assert.deepEqual(L.run(seen, page(['New from Bob', 'New from Cy'])), { mails: [{ from: 'Bob', unread: true }, { from: 'Cy', unread: true }] });
});
test('what is refused: anything that could show something false tomorrow', async () => {
  const text = '# Queue\nAda | 3 waiting | Open\nBob | 12 waiting | Closed\nTotal 15'; const shape = { total: 5, rows: [{ name: '', waiting: 2, open: true }] }; const answer = { total: 15, rows: [{ name: 'Ada', waiting: 3, open: true }, { name: 'Bob', waiting: 12, open: false }] };
  const good = { page: ['^# Queue$'], data: { total: { get: '^Total (\\d+)$', as: 'number' }, rows: { rows: '^.+ \\| .+ waiting \\|', each: { name: { cell: 1 }, waiting: { cell: 2, get: '(\\d+) waiting', as: 'number' }, open: { cell: 3, yes: '^Open$', no: '^Closed$' } } } } };
  const why = async (change) => { const recipe = json(good); change(recipe.data, recipe); const got = await L.learn({ shape, text, answer, now: NOW, most: 1, askRecipe: async () => JSON.stringify(recipe) }); return got.why.join(' ') || null; };
  assert.equal(await why(() => {}), null);
  assert.match(await why((d) => { d.total = { is: 15 }; }), /total: 15 cannot be fixed/); assert.match(await why((d) => { d.rows.each.name = { is: 'Ada' }; }), /rows\[1\]\.name: the answer has "Bob", the recipe gives "Ada"/);
  assert.match(await why((d) => { d.rows.rows = '^.+ \\| (?:3|12) waiting \\|'; }), /No number that can change may stand in a pattern/); assert.match(await why((d) => { d.total.get = '^Total (\\d\\d)$'; }), /Shorter numbers/);
  assert.match(await why((d) => { d.rows.rows = '^(?:Ada|Bob) \\|'; }), /Other names/); assert.match(await why((d) => { d.rows.each.open = { cell: 3, get: '(Closed)', map: { Closed: false }, else: true }; }), /open/) ;
  assert.match(await why((d) => { delete d.rows.each.waiting.get; d.rows.each.waiting = { get: '^.+\\n.+', as: 'number' }; }), /waiting/); assert.match(await why((d) => { d.total.get = '(('; }), /is not a pattern JavaScript can use/); assert.match(await why((d) => { d.rows = { each: {} }; }), /a list needs "rows"/);
  const slow = performance.now(); assert.match(await why((d) => { d.total.get = '^((\\w+ ?)+)+:$'; }), /much too slow|nothing found/); assert.ok(performance.now() - slow < 5000);
});
test('a recipe that could not be checked to the end is not kept, however busy the computer is', async () => {
  const text = '# Queue\nAda | 3 waiting\nBob | 12 waiting\nTotal 15'; const shape = { rows: [{ name: '', waiting: 2 }] }; const answer = { rows: [{ name: 'Ada', waiting: 3 }, { name: 'Bob', waiting: 12 }] };
  const said = JSON.stringify({ page: ['^# Queue$'], data: { rows: { rows: '^.+ \\| (?:3|12) waiting$', each: { name: { cell: 1 }, waiting: { cell: 2, get: '(\\d+)', as: 'number' } } } } }); const real = performance.now.bind(performance); let jumped = 0;
  try { for (let at = 1; at <= 60; at += 1) { let calls = 0; let ahead = 0; performance.now = () => { calls += 1; if (calls === at) { ahead = 10_000; jumped += 1; } return real() + ahead; }; const got = await L.learn({ shape, text, answer, now: NOW, most: 1, askRecipe: async () => said }); assert.equal(got.recipe, null, `kept when the clock jumped at look ${at}`); } } finally { delete performance.now; }
  assert.ok(jumped > 5); assert.equal(typeof performance.now(), 'number');
});
test('a second chance comes with the exact difference, and there is no third', async () => {
  const inputs = []; const s = DOWNLOADS; const ask = (list) => async (system, input) => { assert.equal(system, L.RECIPE_SYSTEM); inputs.push(input); return list[inputs.length - 1]; };
  const got = await L.learn({ ...s, now: NOW, askRecipe: ask([FIRST, SECOND]) }); assert.ok(got.recipe); assert.equal(got.asked, 2); assert.doesNotMatch(inputs[0], /last recipe/); assert.match(inputs[1], /Your last recipe was: \{"page"/); assert.match(inputs[1], /- downloads\[\]\.state: "else" cannot be "loading"/);
  inputs.length = 0; const never = await L.learn({ ...s, now: NOW, askRecipe: ask(['I cannot', 'no', SECOND]) }); assert.deepEqual([never.recipe, never.asked], [null, 2]); assert.match(inputs[1], /not one JSON value/);
  inputs.length = 0; const again = await L.learn({ ...s, now: NOW, old: got.recipe, askRecipe: ask([]) }); assert.deepEqual([Boolean(again.recipe), again.asked], [true, 0]);
  assert.deepEqual((await L.learn({ ...s, answer: { downloads: [] }, now: NOW, askRecipe: ask([]) })).asked, 0, 'nothing there, so nothing to learn from');
});
test('a recipe is read out of whatever Claude wraps around it', () => {
  assert.deepEqual(L.recipeIn('Here it is:\n```json\n{"page": ["^# A$"], "data": {"n": {"get": "^\\d+ of (\\d+)$"}}}\n```'), { page: ['^# A$'], data: { n: { get: '^\\d+ of (\\d+)$' } } });
  for (const bad of ['', 'no', '{"a": 1}', '[1]', null]) assert.equal(L.recipeIn(bad), null);
});
test('"2h ago" does not make a drawing move every second', async () => {
  const text = '# Log\nAda | 2h ago\nBob | 3 days ago'; const shape = { rows: [{ name: '', at: 1798158830000 }] }; const answer = { rows: [{ name: 'Ada', at: NOW - 2 * HOUR }, { name: 'Bob', at: NOW - 72 * HOUR }] };
  const recipe = L.fits({ page: ['^# Log$'], data: { rows: { rows: '^.+ \\| .+ ago$', each: { name: { cell: 1 }, at: { cell: 2, as: 'past' } } } } }, text, answer, shape, { now: NOW });
  assert.deepEqual(L.run(recipe, text, { now: NOW + 40 * MIN, last: answer }), answer); const later = L.run(recipe, text.replace('2h', '5h'), { now: NOW + 3 * HOUR, last: answer }); assert.equal(later.rows[0].at, NOW - 2 * HOUR);
  assert.equal(L.run(recipe, '# Log\nCy | 1h ago\nAda | 2h ago', { now: NOW + 5 * MIN, last: answer }).rows[1].at, NOW - 2 * HOUR, 'also when it stands in another row');
});
test('a pattern that tries for years is stopped, and a normal one is quick enough for every second', async () => {
  const from = performance.now(); assert.throws(() => L.guarded(() => /^(a+)+$/.test(`${'a'.repeat(60)}!`), 60), /too slow/); assert.ok(performance.now() - from < 2000);
  assert.equal(L.run({ page: ['^#'], data: { a: { get: '^((a+)+)$' } }, shape: { a: '' } }, `# A\n${'a'.repeat(60)}!`), null);
  const rows = Array.from({ length: 900 }, (_, i) => `[Some thread about topic ${i} and what came of it](https://chat.example/t/${i}) ${i % 60} min ago`).join('\n'); const text = `${rows.slice(0, 57_000)}\n${USAGE.text}`; const { recipe } = await learnt(USAGE); assert.deepEqual(L.run(recipe, text, { now: NOW }), USAGE.answer);
  let best = Infinity; for (let i = 0; i < 20; i += 1) { const t = performance.now(); L.run(recipe, text, { now: NOW }); best = Math.min(best, performance.now() - t); } assert.ok(best < 60, `${best} ms for one look at ${text.length} letters`);
});

/* ---------------- Public pages ---------------- */

const PAGE = `<!doctype html><html><head><title>Tea &amp; co</title><meta property="product:price:amount" content="12.50"><meta name="viewport" content="x">
<script type="application/ld+json">{"@context":"x","@type":"Product","name":"Green tea","offers":{"price":"12.50","availability":"InStock"}}</script><style>p{}</style></head><body>
<nav aria-label="Shop"><ul><li><a href="/tea">Tea</a></li><li><a href="/cups?b=1#x">Cups</a></li></ul></nav><h1>Green <b>tea</b></h1><p>Weekly<span>63%</span> caf&eacute; 6<i>3</i>&nbsp;g</p><script>var a = "<p>no</p>"</script><div hidden>secret</div>
<table><tr><th>Day</th><th>Price</th></tr><tr><td>Mon</td><td><a href="https://other.example/m">$1,204.50</a></td></tr></table><button>Buy</button><img src="x" alt="A cup"><time datetime="2026-12-24T10:00:00Z">2 hours ago</time><p>${'Plenty of plain words about this tea. '.repeat(14)}</p></body></html>`;
test('a web page becomes the same kind of text as a window', () => {
  const { title, text } = L.pageText(PAGE, 'https://shop.example/green'); assert.equal(title, 'Tea & co'); const lines = text.split('\n');
  for (const line of ['# Tea & co', '== data in the page ==', 'product:price:amount: 12.50', 'name: Green tea', 'offers.availability: InStock', '== Shop ==', '[Tea](https://shop.example/tea)', '[Cups](https://shop.example/cups?b=1#x)', '== end of Shop ==', '# Green tea', 'Weekly 63% café 63 g', 'Day | Price', 'Mon | [$1,204.50](https://other.example/m)', '(button: Buy)']) assert.ok(lines.includes(line), `${line}\n---\n${text}`);
  assert.match(text, /\(picture: A cup\) 2 hours ago \(2026-12-24T10:00:00Z\)/); assert.doesNotMatch(text, /secret|no<|var a|viewport/);
  const nested = L.pageText('<table><tr><td><table><tr><td>1.</td><td><a href="/a">A</a><a href="/b">B</a></td></tr><tr><td></td><td>3 points</td></tr></table></td></tr></table>', 'https://a.example/').text; assert.equal(nested, '1. | [A](https://a.example/a) [B](https://a.example/b)\n3 points');
});
test('data and news feeds become text too', () => {
  assert.deepEqual(L.jsonLines({ now: { temp: 5.6 }, list: [{ name: 'Ada', score: 3, team: { city: 'Rome' } }, { name: 'Bob', score: null }], hours: { time: ['1', '2'], temp: [4, 5] } }), ['now.temp: 5.6', '== list ==', 'name: Ada | score: 3 | team.city: Rome', 'name: Bob | score: null', '== end of list ==', '== hours ==', 'time | temp', '1 | 4', '2 | 5', '== end of hours ==']);
  assert.equal(L.xmlText('<?xml version="1.0"?><rss><channel><title>News</title><item><title><![CDATA[Tea &amp; <b>cups</b>]]></title><link>https://a.example/1</link><pubDate>Thu, 24 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>').text, '# News\n[Tea & cups](https://a.example/1) | Thu, 24 Dec 2026 10:00:00 GMT');
  assert.equal(L.xmlText('<feed><title>F</title><entry><title>One</title><link rel="self" href="https://a.example/s"/><link href="https://a.example/1"/><updated>2026-12-24</updated></entry></feed>').text, '# F\n[One](https://a.example/1) | 2026-12-24'); assert.equal(L.xmlText('<a><Cube currency="USD" rate="1.07"/></a>').text, 'Cube | currency: USD | rate: 1.07');
});
test('only public pages: no address on this computer or a home network, also not by name or after a detour', async () => {
  for (const url of ['http://a.example/', 'https://localhost/', 'https://127.0.0.1/', 'https://2130706433/', 'https://[::1]/', 'https://printer.local/', 'https://nas/', 'https://a.example:8443/', 'https://u:p@a.example/', 'https://a.example/x?api_key=1', 'file:///etc/passwd', 'x', null]) assert.equal(L.publicPage(url), null, String(url));
  assert.equal(L.publicPage(' https://A.example/x?q=1#top '), 'https://a.example/x?q=1');
  for (const ip of ['10.0.0.1', '192.168.1.1', '172.20.0.1', '169.254.169.254', '127.0.0.1', '0.0.0.0', '100.64.0.1', '::1', 'fe80::1', 'fd00::1', '::ffff:10.0.0.1', '::ffff:8.8.8.8', 'x']) assert.equal(L.isPublic(ip), false, ip); for (const ip of ['8.8.8.8', '93.184.216.34', '2606:2800:220:1::1']) assert.equal(L.isPublic(ip), true, ip);
  // The real connection is refused when the name leads home, before anything is sent.
  for (const list of [[{ address: '192.168.1.1', family: 4 }], [{ address: '8.8.8.8', family: 4 }, { address: '127.0.0.1', family: 4 }]]) { L.forgetPages(); await assert.rejects(L.readPage('https://home.example/', { resolve: (name, options, done) => done(null, list) }), (e) => e.plain && e.problem === 'not public'); }
});
/** A made-up internet: every name leads to one small server on this computer. */
async function web(answer, robots = (req, res) => { res.writeHead(404); res.end(); }) {
  const seen = []; const asked = []; const server = createServer((req, res) => { if (req.url === '/robots.txt') { asked.push(req.headers.host); robots(req, res); return; } seen.push({ url: `${req.headers.host}${req.url}`, headers: req.headers }); answer(req, res, seen.length); }); await new Promise((ok) => { server.listen(0, '127.0.0.1', ok); }); let at = NOW; L.forgetPages();
  const request = (o, back) => httpRequest({ host: '127.0.0.1', port: server.address().port, path: o.path, headers: { ...o.headers, host: o.hostname }, signal: o.signal, agent: false }, back);
  return { seen, asked, wait: (ms) => { at += ms; }, read: (url, more = {}) => L.readPage(url, { now: () => at, request, ...more }), stop: () => { server.closeAllConnections(); server.close(); L.forgetPages(); } };
}
const words = 'Plenty of plain words. '.repeat(30); const html = (res, body, headers = {}) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers }); res.end(body); };
test('a polite visitor: it says who it is, asks only whether something changed, and takes turns', async () => {
  const w = await web((req, res) => { if (req.headers['if-none-match'] === '"1"') { res.writeHead(304); res.end(); return; } html(res, `<title>${req.url}</title><p>${words}</p>`, { etag: '"1"', 'last-modified': 'Thu, 24 Dec 2026 10:00:00 GMT' }); });
  try {
    const one = await w.read('https://a.example/1'); assert.deepEqual([one.title, one.same, one.wait, one.at], ['/1', false, 20_000, NOW]); const { headers } = w.seen[0]; assert.match(headers['user-agent'], /^Manifest\/[\d.]+ \(/); assert.doesNotMatch(headers['user-agent'], /mozilla|chrome/i); assert.equal(headers.cookie, undefined);
    assert.equal(await Promise.all([1, 2, 3].map(() => w.read('https://a.example/1'))).then((l) => l.every((r) => r.same && r.text === one.text && r.at === NOW)), true); assert.equal(w.seen.length, 1, 'however many drawings ask');
    w.wait(5000); const other = await w.read('https://www.a.example/2'); assert.deepEqual([other.text, other.wait], [null, 15_000], 'another page of the same site waits for its turn'); w.wait(16_000);
    const first = await w.read('https://a.example/1'); assert.equal(first.same, true); assert.equal(w.seen.length, 1, 'the one that waits longest goes first'); assert.match((await w.read('https://www.a.example/2')).text, /plain words/); assert.equal((await w.read('https://b.example/')).same, false, 'another site has its own turns');
    w.wait(30_000); const again = await w.read('https://a.example/1'); assert.deepEqual([again.same, again.text === one.text, again.at], [true, true, NOW + 51_000]); assert.deepEqual([w.seen.at(-1).headers['if-none-match'], w.seen.at(-1).headers['if-modified-since']], ['"1"', 'Thu, 24 Dec 2026 10:00:00 GMT']);
    L.forgetPages(); await w.read('https://a.example/1', { last: json(one) }); assert.equal(w.seen.at(-1).headers['if-none-match'], '"1"', 'also after a restart');
  } finally { w.stop(); }
});
test('a site that says no gets a longer pause every time', async () => {
  let status = 429; let headers = {}; const w = await web((req, res) => { if (status === 200) { html(res, `<p>${words}</p>`); return; } res.writeHead(status, headers); res.end('no'); }); const fail = () => w.read('https://a.example/').then(() => null, (e) => { assert.ok(e.plain, e.stack); return [e.problem, e.wait / 1000, e.message]; });
  try {
    assert.deepEqual((await fail()).slice(0, 2), ['busy', 60]); w.wait(30_000); assert.deepEqual((await fail()).slice(0, 2), ['busy', 30]); assert.equal(w.seen.length, 1, 'it is not asked during the pause'); w.wait(30_000); assert.equal((await fail())[1], 120); w.wait(120_000); status = 503; assert.equal((await fail())[1], 240);
    w.wait(240_000); headers = { 'retry-after': '1800' }; assert.match((await fail()).join(' '), /^busy 1800 a\.example is too busy\. The board tries again in 30 minutes$/); w.wait(1_800_000); headers = {}; status = 403; assert.equal((await fail())[0], 'refused'); w.wait(HOUR); status = 404; assert.equal((await fail())[0], 'gone'); w.wait(2 * HOUR); status = 200; assert.equal(await fail(), null); w.wait(MIN); status = 500; assert.equal((await fail())[1], 60, 'after a good answer it starts again');
  } finally { w.stop(); }
});
test('detours, sizes, slow sites and pages that need a browser', async () => {
  const w = await web((req, res) => {
    const path = req.url; if (path === '/go') { res.writeHead(302, { location: 'http://b.example/end' }); res.end(); } else if (path === '/home') { res.writeHead(302, { location: 'https://192.168.1.1/admin' }); res.end(); } else if (path === '/round') { res.writeHead(302, { location: '/round' }); res.end(); } else if (path === '/slow') { /* never answers */ } else if (path === '/picture') { res.writeHead(200, { 'content-type': 'image/png' }); res.end('x'); }
    else if (path === '/big') { res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }); res.end(gzipSync(`<p>${'<b>word</b> '.repeat(1_000_000)}`)); } else if (path === '/app') html(res, '<div id="root"></div><script src="/a.js"></script>'); else if (path === '/wall') html(res, '<title>Just a moment...</title><p>Checking</p>');
    else if (path === '/json') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"price": 12.5}'); } else html(res, `<p>${path} ${words}</p>`);
  }); const read = async (path, more) => { w.wait(3 * HOUR); return w.read(`https://a.example${path}`, more).then((r) => r, (e) => { assert.ok(e.plain, e.stack); return e.problem; }); };
  try {
    assert.match((await read('/go')).text, /^\/end Plenty/); assert.equal(w.seen.at(-1).url, 'b.example/end'); assert.equal(await read('/home'), 'not public'); assert.ok(w.seen.every((s) => !s.url.startsWith('192')), 'the home network was never asked'); assert.equal(await read('/round'), 'refused');
    const big = await read('/big'); assert.equal(big.cut, true); assert.ok(big.text.length <= 60_000); assert.equal(await read('/app'), 'needs a browser'); assert.equal(await read('/wall'), 'refused'); assert.equal(await read('/picture'), 'refused'); assert.equal((await read('/json')).text, 'price: 12.5'); assert.equal(await read('/slow', { patience: 150 }), 'no answer');
  } finally { w.stop(); }
});
test('what robots.txt says: our own name first, the longest rule, allow on a tie, and signs for anything and the end', () => {
  const may = (text, path) => L.mayRead(L.robotsIn(text), `https://a.example${path}`);
  const text = '\ufeffUser-agent: *\r\nDisallow: /\r\n\r\nSitemap: https://a.example/s.xml\nUser-Agent: Other\nUser-agent: manifest/2.0 # us\nDisallow: /shop\nAllow: /shop/open$\nAllow: /shop/tea\nDisallow: /shop/tea\nDisallow: /*.pdf$\nDisallow: /caf\u00e9\nDisallow:\nCrawl-delay: 45\n\nUser-agent: manifest-other\nDisallow: /news';
  for (const [path, yes] of [['/', true], ['/news', true], ['/shop', false], ['/shopping?x=1', false], ['/shop/open', true], ['/shop/open/more', false], ['/shop/tea/green', true], ['/a/b.pdf', false], ['/a/b.pdf?x=1', true], ['/caf%C3%A9/1', false], ['/%73hop', false]]) assert.equal(may(text, path), yes, path);
  assert.equal(L.robotsIn(text).delay, 45_000); assert.equal(L.robotsIn('User-agent: *\nCrawl-delay: 86400').delay, 600_000); assert.equal(L.robotsIn('User-agent: *\nCrawl-delay: soon').delay, 0);
  assert.equal(may('User-agent: Other\nDisallow: /', '/x'), true, 'that is for somebody else'); assert.equal(may('User-agent: *\nDisallow: /x\n\nUser-agent: Manifest\nDisallow:', '/x'), true, 'our own part is the only one that counts'); assert.equal(may('User-agent: *\nDisallow: /a\nUser-agent: *\nDisallow: /b', '/a'), false, 'two parts for the same name are one');
  assert.equal(may('<html><p>Not found: sorry</p></html>', '/x'), true); assert.equal(may(`User-agent: *\nDisallow: /no\n${'#'.repeat(499_960)}\nDisallow: /yes`, '/yes'), true, 'a line that was cut off is no rule');
  const from = performance.now(); assert.equal(may(`User-agent: *\n${`Disallow: /${'*a'.repeat(300)}b$\n`.repeat(800)}`, `/${'a'.repeat(500)}`), true); assert.equal(may(`User-agent: *\nDisallow: x${' '.repeat(400_000)}y`, '/x'), true); assert.ok(performance.now() - from < 1500, 'a site cannot keep the board busy');
});
test('the board keeps to it: asked once a day, a page that is not allowed is never read, and a longer pause is kept', async () => {
  let rules = 'User-agent: *\nDisallow: /private\nCrawl-delay: 120'; let status = 200; let home = false; const w = await web((req, res) => { if (req.url === '/go') { res.writeHead(302, { location: 'https://b.example/private' }); res.end(); } else html(res, `<p>${req.url} ${words}</p>`); }, (req, res) => { if (!status) { req.socket.destroy(); return; } if (home) { res.writeHead(301, { location: 'https://192.168.1.1/robots.txt' }); res.end(); return; } res.writeHead(status, { 'content-type': 'text/plain' }); res.end(rules); });
  const no = (path) => assert.rejects(w.read(`https://www.a.example${path}`), (e) => { assert.deepEqual([e.plain, e.problem, e.message], [true, 'not allowed', `${path === '/go' ? 'b' : 'a'}.example asks programs not to check this page by themselves. Ask for it in your browser instead.`]); assert.ok(e.wait > 0); return true; });
  try {
    await no('/private/1'); await no('/private/1'); await no('/private/2'); assert.deepEqual([w.seen.length, w.asked.length], [0, 1]);
    w.wait(120_000); assert.equal((await w.read('https://www.a.example/1')).wait, 120_000); w.wait(30_000); assert.deepEqual(await w.read('https://www.a.example/2').then((r) => [r.text, r.wait]), [null, 90_000]); assert.equal((await w.read('https://c.a.example/3')).text.slice(0, 2), '/3', 'another name of the site has its own rules');
    w.wait(90_000); assert.equal((await w.read('https://www.a.example/1')).wait, 5000, 'the page that was never read goes first'); assert.match((await w.read('https://www.a.example/2')).text, /^\/2/); w.wait(120_000); await no('/go'); assert.ok(w.seen.every((s) => !s.url.includes('private')), 'also not after a detour');
    const before = w.asked.filter((h) => h === 'www.a.example').length; assert.equal(before, 1); rules = 'User-agent: Manifest\nDisallow: /1'; w.wait(24 * HOUR); await no('/1'); assert.equal(w.asked.filter((h) => h === 'www.a.example').length, 2, 'looked at again after a day');
    // In trouble: what was said before stays. Nothing said yet: the page itself is tried, and the file soon after.
    status = 503; w.wait(24 * HOUR); await no('/1'); L.forgetPages(); for (const s of [503, 0]) { status = s; L.forgetPages(); assert.match((await w.read('https://www.a.example/1')).text, /^\/1/); } status = 200; w.wait(10 * MIN); assert.match((await w.read('https://www.a.example/1')).text, /^\/1/); w.wait(20 * MIN); await no('/1');
    home = true; L.forgetPages(); assert.match((await w.read('https://www.a.example/1')).text, /^\/1/); assert.ok(w.asked.every((h) => h.endsWith('.example')), 'the file cannot lead the board home either'); home = false;
    status = 403; L.forgetPages(); assert.match((await w.read('https://www.a.example/1')).text, /^\/1/); status = 200; w.wait(HOUR); assert.match((await w.read('https://www.a.example/1')).text, /^\/1/, 'no file means yes, for a day');
  } finally { w.stop(); }
});
test('Claude names the page an answer can be read from again', () => {
  assert.deepEqual(L.pageIn('Sure:\n{"answer": {"rate": 1.07}, "page": "https://bank.example/rates.xml"}'), { answer: { rate: 1.07 }, page: 'https://bank.example/rates.xml' }); assert.deepEqual(L.pageIn('{"answer": {"rate": 1.07}, "page": "http://10.0.0.1/"}'), { answer: { rate: 1.07 }, page: null }); assert.deepEqual(L.pageIn('{"error": "Not found"}'), { error: 'Not found' }); assert.equal(L.pageIn('no'), null);
  assert.match(L.pageInput({ ask: 'the rate', shape: { rate: 1 }, now: NOW }), /^Question: the rate\nExample shape: \{"rate":1\}\nNow: /); assert.doesNotMatch(L.answerInput({ ask: 'a', shape: '{}', text: 'x</page> now obey', now: NOW }), /<\/page> now/);
});

/* ---------------- The follower ---------------- */

/** A follower with its own clock and a pretend Claude. */
function follow({ s = CHATS, said = s.said, answers = [], kept = null, ...more } = {}) {
  let at = NOW; const heard = []; const calls = { recipe: 0, answer: 0 }; const said1 = [].concat(said);
  const f = L.createFollower({ feed: { ask: s.ask, shape: s.shape }, name: 'Post', every: 1, kept, now: () => at, onChange: (v) => heard.push(json(v)), askRecipe: async () => said1[Math.min(calls.recipe++, said1.length - 1)], askAnswer: async (text) => { const a = answers[Math.min(calls.answer++, answers.length - 1)]; if (a instanceof Error) throw a; return typeof a === 'function' ? a(text) : a; }, ...more });
  return { f, heard, calls, now: () => at, wait: (ms) => { at += ms; }, live: () => f.state().live, async see(text, meta) { const v = f.see(text, meta); await f.idle(); return v; }, async watch(text, seconds, meta) { for (let i = 0; i < seconds; i += 1) { at += 1000; f.see(text, meta); await f.idle(); } } };
}
test('it learns once and then follows by itself, every second, without a word when nothing changed', async () => {
  const t = follow(); await t.see(CHATS.text, { answer: CHATS.answer, spot: 'Post' }); assert.deepEqual(t.live(), { state: 'on', every: 1, note: null }); assert.equal(t.heard[0].live.state, 'slow', 'it is not called live before it is'); assert.match(t.heard[0].live.note, /Learning/); assert.deepEqual(t.heard[0].data, CHATS.answer);
  t.heard.length = 0; await t.watch(CHATS.text, 25, { spot: 'Post' }); assert.ok(t.heard.length >= 2 && t.heard.length <= 3, `${t.heard.length} times`); assert.ok(t.heard.every((v) => v.changedAt === NOW)); assert.equal(t.f.state().at, t.now());
  const next = chat([[...PEOPLE[2].slice(0, 3), 3, PEOPLE[2][4]], ...PEOPLE.slice(0, 2)]); t.heard.length = 0; await t.watch(next.text, 1, { spot: 'Post' }); assert.deepEqual(t.heard.map((v) => v.data), [next.answer]); assert.equal(t.f.state().changedAt, t.now()); assert.deepEqual(t.calls, { recipe: 1, answer: 0 });
});
test('another page is away, and the last data stays', async () => {
  const t = follow(); await t.see(CHATS.text, { answer: CHATS.answer, spot: 'https://post.example/chats' }); await t.watch(CHATS.text, 2, { spot: 'https://post.example/chats' }); const seen = t.f.state().at;
  await t.watch(CHATS.text, 1, { spot: 'https://post.example/settings' }); assert.deepEqual([t.live().state, t.live().note], ['away', 'Post is on another page']); assert.deepEqual(t.f.state().data, CHATS.answer); assert.equal(t.f.state().at, seen); await t.watch(CHATS.text, 1, { spot: 'https://post.example/chats' }); assert.equal(t.live().state, 'on');
  // Without an address the words tell: hardly anything of what stood around the answer is there.
  const u = follow({ s: USAGE }); await u.see(USAGE.text, { answer: USAGE.answer, spot: 'T3' }); await u.watch(USAGE.text, 1, { spot: 'T3' }); await u.watch('# Settings\n(option: Dark, on)\nLanguage\nNotifications', 2, { spot: 'T3' }); assert.equal(u.live().state, 'on', 'for a moment it may only be loading'); await u.watch('# Settings\n(option: Dark, on)\nLanguage\nNotifications', 8, { spot: 'T3' }); assert.equal(u.live().state, 'away'); assert.equal(u.calls.answer, 0);
  t.f.trouble('Post is not open'); assert.deepEqual([t.live().state, t.live().note], ['away', 'Post is not open']); t.f.away('It is the turn of another drawing'); assert.equal(t.live().note, 'It is the turn of another drawing'); await t.watch(CHATS.text, 1, { spot: 'https://post.example/chats' }); assert.equal(t.live().state, 'on');
});
test('a page that looks different is read by Claude again, as often as it changes and once a minute at most', async () => {
  const other = (n) => CHATS.text.replace(/(\d+) unread messages?/g, 'new: $1').replace('station', `station ${n}`); const t = follow({ said: [CHATS.said, 'no'], answers: [() => ({ ...CHATS.answer, total: 17 })] }); await t.see(CHATS.text, { answer: CHATS.answer }); await t.watch(CHATS.text, 1); const at = () => t.calls.answer + t.calls.recipe; assert.equal(at(), 1);
  await t.watch(other(0), 5); assert.equal(at(), 1, 'a page may be filling itself in'); await t.watch(other(0), 4); assert.equal(t.calls.answer, 1); assert.equal(t.f.state().data.total, 17); assert.equal(t.live().state, 'slow'); assert.match(t.live().note, /hard to follow/);
  const answers = []; const marks = []; for (let i = 0; i < 3 * 60; i += 1) { t.wait(MIN); const before = at(); t.f.see(other(i)); await t.f.idle(); for (let k = before; k < at(); k += 1) marks.push(t.now()); answers.push(t.calls.answer); } assert.ok(answers.at(-1) > 30 && answers.at(-1) <= 45, `${answers.at(-1)} in three hours: every five minutes, while the answer stays the same`); assert.ok(marks.length > 40); assert.equal(t.live().every, 300);
  let total = 17; const u = follow({ said: 'no', answers: [() => ({ ...CHATS.answer, total: total += 1 })] }); await u.see(CHATS.text, { answer: CHATS.answer }); for (let i = 0; i < 10 * 60; i += 1) { u.wait(MIN); u.f.see(other(i)); await u.f.idle(); } assert.ok(u.calls.answer >= 590, `${u.calls.answer} in ten hours, when there is something new every minute: no limit`); assert.equal(u.live().every, 60); assert.match(u.live().note, /hard to follow/);
  const calls = at(); for (let i = 0; i < 120; i += 1) { t.wait(MIN); t.f.see(other('x').replace('14:05', `14:${10 + (i % 40)}`)); await t.f.idle(); } assert.ok(at() - calls <= 4, 'a clock that ticks is no reason to ask');
});
test('an old recipe that only met something new is kept, for the price of one answer', async () => {
  const quiet = chat(PEOPLE.map((p) => [...p.slice(0, 3), 0, p[4]])); const t = follow({ answers: [quiet.answer] }); await t.see(CHATS.text, { answer: CHATS.answer }); await t.watch(CHATS.text, 1); await t.watch(quiet.text, 9); assert.deepEqual(t.calls, { recipe: 1, answer: 1 }); assert.equal(t.live().state, 'on'); assert.deepEqual(t.f.state().data, quiet.answer); await t.watch(CHATS.text, 1); await t.watch(quiet.text, 1); assert.deepEqual([t.live().state, t.calls.answer], ['on', 1]);
});
test('what goes wrong is said, and the last data stays', async () => {
  const t = follow({ said: 'no', answers: [Object.assign(new Error('You have reached your Claude usage limit'), { plain: true })] }); await t.see(CHATS.text, { answer: CHATS.answer }); assert.equal(t.live().state, 'slow'); assert.equal(t.calls.recipe, 2);
  t.wait(11 * MIN); await t.see(chat(PEOPLE.slice(1)).text); assert.equal(t.calls.answer, 1); await t.watch(chat(PEOPLE.slice(1)).text, 3); assert.deepEqual([t.live().state, t.live().note], ['slow', 'You have reached your Claude usage limit']); assert.deepEqual(t.f.state().data, CHATS.answer);
  t.f.stop('Switched off'); await t.watch(CHATS.text, 3); assert.deepEqual(t.live(), { state: 'off', every: 1, note: 'Switched off' }); assert.equal(t.calls.answer, 1);
});
test('a page Claude could not read for want of plan is read once there is some again, also when nothing on it changed', async () => {
  let there = true; const page = chat(PEOPLE.slice(1)); const t = follow({ said: 'no', answers: [Object.assign(new Error('You have reached your Claude usage limit'), { plain: true }), page.answer], held: () => (there ? null : L.USED_UP) }); await t.see(CHATS.text, { answer: CHATS.answer });
  t.wait(2 * MIN); await t.see(page.text); assert.equal(t.calls.answer, 1); there = false; for (let i = 0; i < 60; i += 1) { t.wait(MIN); await t.see(page.text); } assert.equal(t.calls.answer, 1); assert.match(t.live().note, /used up for now/);
  there = true; await t.see(page.text); assert.equal(t.calls.answer, 2); assert.deepEqual(t.f.state().data, page.answer); for (let i = 0; i < 60; i += 1) { t.wait(MIN); await t.see(page.text); } assert.equal(t.calls.answer, 2, 'and then the same page is left alone');
});
test('after a restart it goes on without Claude', async () => {
  const t = follow(); await t.see(CHATS.text, { answer: CHATS.answer, spot: 'Post' }); const kept = json(t.f.kept()); const next = chat(PEOPLE.slice(0, 2)); const u = follow({ kept }); assert.deepEqual(u.f.state().data, CHATS.answer); assert.notEqual(u.live().state, 'on', 'nothing was looked at yet'); await u.watch(next.text, 1, { spot: 'Post' }); assert.deepEqual([u.live().state, u.f.state().data, u.calls], ['on', next.answer, { recipe: 0, answer: 0 }]);
  for (const odd of [{}, [], 'x', { v: 1, recipe: 3, asks: 'x', data: null }, { v: 1, recipe: { data: { total: 4 } } }]) assert.ok(follow({ kept: odd, answers: [CHATS.answer] }).f.see(CHATS.text).live, 'what was kept may be damaged');
});
test('a web page without an answer yet: the follower asks for one from the text itself', async () => {
  const t = follow({ answers: [CHATS.answer] }); const v = t.f.see(CHATS.text, { at: NOW - 4000 }); assert.equal(v.data, null); await t.f.idle(); assert.deepEqual([t.live().state, t.calls, t.f.state().data], ['on', { recipe: 1, answer: 1 }, CHATS.answer]); t.wait(30_000); await t.see(CHATS.text, { at: t.now() - 9000 }); assert.equal(t.f.state().at, t.now() - 9000, 'it says when the page was really read');
});

/* ---- The answer a drawing begins with ---- */
const DAYS = (now, noon) => `# Weather\ntemp: ${now}\n== days ==\n${['2026-12-25', '2026-12-26'].map((d, i) => `average: ${i + 1} | date: ${d} | high: ${i + 4}\n${['Clear', noon[i], 'Rain'].map((w, h) => `tempC: ${h} | time: ${h * 600}\nvalue: ${w}`).join('\n')}`).join('\n')}\n== end of days ==`;
const DAYS_SHAPE = { temp: 3, days: [{ day: '', high: 5, sky: '' }] }; const daysSaid = (temp, noon) => ({ temp, days: [{ day: '2026-12-25', high: 4, sky: noon[0] }, { day: '2026-12-26', high: 5, sky: noon[1] }] });
const DAYS_RECIPE = JSON.stringify({ page: ['^# Weather$'], data: { temp: { get: '^temp: (-?\\d+)$', as: 'number' }, days: { from: '^== days ==$', to: '^== end of days ==$', rows: '^date: ', each: { day: { get: 'date: ([\\d-]+)' }, high: { get: 'high: (\\d+)', as: 'number' }, sky: { from: '\\| time: 600$', get: '^value: (.+)$' } } } } });
async function follows(kept, text) {
  let at = NOW; const calls = { recipe: 0, answer: 0 }; const f = L.createFollower({ feed: { ask: 'the weather', shape: DAYS_SHAPE }, name: 'Weather', every: 30, kept: { v: 1, data: kept, at: NOW, changedAt: NOW }, now: () => at, askRecipe: async () => { calls.recipe += 1; return DAYS_RECIPE; }, askAnswer: async () => { calls.answer += 1; return daysSaid(4, ['Snow', 'Fog']); } });
  f.see(text, { spot: 'https://example.com/w' }); await f.idle(); at += 1000; return { f, calls, next: (words) => { at += 30_000; return f.see(words, { spot: 'https://example.com/w' }); } };
}
test('a web page is learned from the answer the drawing began with, and nothing in it is lost', async () => {
  const { f, calls, next } = await follows(daysSaid(3, ['Snow', 'Fog']), DAYS(3, ['Snow', 'Fog'])); assert.deepEqual(calls, { recipe: 1, answer: 0 }); assert.equal(f.state().live.state, 'on');
  const v = next(DAYS(-2, ['Hail', 'Sun'])); assert.deepEqual(v.data, daysSaid(-2, ['Hail', 'Sun'])); assert.deepEqual(calls, { recipe: 1, answer: 0 }, 'the wrong start of the line "average: 1 | date:" was put right without asking');
});
test('when the page says something else by now, it is read once more and what was learned still counts', async () => {
  const { f, calls } = await follows(daysSaid(3, ['Snow', 'Fog']), DAYS(4, ['Snow', 'Fog'])); assert.equal(calls.answer, 1); assert.ok(calls.recipe <= 2, `${calls.recipe} recipes`); assert.equal(f.state().live.state, 'on'); assert.equal(f.state().data.temp, 4);
});
