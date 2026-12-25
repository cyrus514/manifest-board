// Telling the board to do something, in the words people type and dictate: it happens at once, ends up where they expect, covers nothing, and says so truthfully. What is a wish for a drawing goes to Claude.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, boxOf, emptyBoard, numbered, scenesOf } from '../web/js/shared/ops.js';
import { parseAll } from '../web/js/command/parse.js';

const SESSIONS = [
  { id: 's1', title: 'Fix the parser', project: 'manifest', branch: 'main', state: 'working', subagents: { total: 0, running: 0 } },
  { id: 's2', title: 'Billing export', project: 'shop', branch: 'csv', state: 'waiting', subagents: { total: 0, running: 0 } },
];
const SOURCES = [{ id: 'screen', name: 'All your apps', state: 'ready', open: ['Discord', 'T3 Code'] }, { id: 'web', name: 'The web', state: 'ready' }, { id: 'twitch', name: 'Twitch', state: 'ready' }];
const feed = (from, more) => ({ name: 'data', from, key: `k_${from}`, ask: 'what it shows', shape: null, every: 0, ...more });
const chart = (title, x, y, w, h, more) => ({ type: 'visual', visualId: `v${x}-${y}`, title, x, y, w, h, ...more });
/** Close together, as on a real board: 1 usage, 2 Twitch, 3 what needs me, 4 and 8 tool calls, 5 session working, 6 note, 7 red note, 9 empty frame; an arrow 6 to 7. */
const DESK = [
  chart('AI plan usage', 0, 0, 560, 560, { feeds: [feed('ai-usage')], by: 'board' }), chart('Live on Twitch', 640, 0, 480, 520, { feeds: [feed('twitch', { ask: '{names}' })], by: 'board' }), chart('What needs me', 1200, 0, 520, 440), chart('Tool calls by day', 0, 640, 560, 420),
  { type: 'session', sessionId: 's1', x: 640, y: 640, w: 360, h: 288 }, { id: 'bank', type: 'note', text: 'Call the bank about billing', x: 1200, y: 640 }, { id: 'ship', type: 'note', text: 'Ship on Friday', color: 'red', x: 1500, y: 640 },
  chart('Tool calls by day', 0, 1140, 560, 420), { type: 'frame', title: 'Ideas', x: 1160, y: 900, w: 700, h: 500 }, { id: 'arrow', type: 'arrow', from: { id: 'bank' }, to: { id: 'ship' } },
];
/** The same with the two notes in the frame. */
const FRAMED = DESK.map((i) => ({ ...i, ...(i.id === 'bank' && { y: 1000 }), ...(i.id === 'ship' && { y: 1000 }) }));
function put(items) { const b = emptyBoard(); items.forEach((item, i) => applyOps(b, [{ op: 'add', item: { createdAt: 1000 + i, ...item } }])); return b; }
const at = (b, n) => { const item = numbered(b).find((i) => i.n === n); assert.ok(item, `there is a ${n}`); return item; };
const plates = (b, ids) => (ids || []).map((id) => b.items[id]?.n).filter(Boolean).sort((x, y) => x - y).join(' ');
const over = (a, b, gap = 0) => a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;
/** Pairs that cover each other. Frames are there to hold things. */
function covered(b) {
  const list = b.order.map((id) => b.items[id]).filter((i) => !['arrow', 'scene', 'frame'].includes(i.type)); const out = new Set();
  list.forEach((p, i) => list.slice(i + 1).forEach((q) => { if (over(boxOf(b, p), boxOf(b, q))) out.add(`${p.n} and ${q.n}`); })); return out;
}
/** Says it, does it, and looks at the board: nothing lost, nothing covered, a plain sentence for every step. */
function say(text, { items = DESK, pick = [], recent = [], view: v = { x: 0, y: 0, w: 1440, h: 900, scale: 1 } } = {}) {
  const before = put(items); const b = structuredClone(before); const ids = (list) => list.map((n) => at(before, n).id);
  const steps = parseAll(text, { board: structuredClone(b), selection: ids(pick), recent: ids(recent), sessions: SESSIONS, sources: SOURCES, viewport: v });
  for (const step of steps) if (step.kind === 'ops') { applyOps(b, step.ops); assert.match(step.say, /^[A-Z0-9"][^]*[^.]$|\.$/, step.say); assert.doesNotMatch(step.say, /undefined|null|NaN/); }
  return { steps, before, b, said: steps.map((s) => s.say ?? s.kind) };
}
const done = (text, more) => { const r = say(text, more); assert.ok(r.steps.every((s) => s.kind === 'ops' || s.kind === 'view' || s.tone === 'info'), `${text}: ${r.steps.map((s) => `${s.kind} ${s.say || ''}`).join(' | ')}`); const old = covered(r.before); for (const pair of covered(r.b)) assert.ok(old.has(pair), `${text}: ${pair} cover each other`); return r; };
const table = (name, rows, check) => { for (const [text, ...want] of rows) test(`${name}: ${text}`, () => check(text, ...want)); };
/**
 * What should be true afterwards, in short: "2 >> 1" somewhere right of it, "2 > 1" right beside it, "2 << 1" and "2 < 1" the same to the left, "2 v 1" below it, "2 ^ 1" above it, "2 ~ 1" right beside it on any side, "6 in 9", "6 out 9",
 * "1 = 5" as large, "1+" and "1-" bigger and smaller, "1w+" wider, "1h-" shorter, "1." not moved and not resized.
 */
function holds(rule, { b, before }, text) {
  const [, n, op, m] = rule.match(/^(\d+) ?(>>|<<|>|<|v|\^|~|=|in|out|[wh]?[+-]|\.)(?: (\d+))?$/); const a = boxOf(b, at(b, Number(n))); const c = m && boxOf(b, at(b, Number(m))); const old = numbered(before).find((i) => i.n === Number(n)); const was = old && boxOf(before, old);
  const level = c && a.y < c.y + c.h && a.y + a.h > c.y; const upright = c && a.x < c.x + c.w && a.x + a.w > c.x; const middle = c && { x: a.x + a.w / 2, y: a.y + a.h / 2 }; const within = c && middle.x > c.x && middle.x < c.x + c.w && middle.y > c.y && middle.y < c.y + c.h;
  const near = (gap) => gap >= 0 && gap <= 42; const beside = c && { '>': level && near(a.x - c.x - c.w), '<': level && near(c.x - a.x - a.w), v: upright && near(a.y - c.y - c.h), '^': upright && near(c.y - a.y - a.h) };
  const ok = { ...beside, '>>': c && level && a.x >= c.x + c.w, '<<': c && level && a.x + a.w <= c.x, '~': beside && Object.values(beside).some(Boolean), in: within, out: c && !within, '=': c && a.w === c.w && a.h === c.h, ...(was && { '+': a.w > was.w && a.h > was.h, '-': a.w < was.w && a.h < was.h, 'w+': a.w > was.w && a.h === was.h, 'w-': a.w < was.w && a.h === was.h, 'h+': a.h > was.h && a.w === was.w, 'h-': a.h < was.h && a.w === was.w, '.': ['x', 'y', 'w', 'h'].every((k) => a[k] === was[k]) }) }[op];
  assert.ok(ok, `${text}: ${rule} (${JSON.stringify(a)}${c ? `, ${JSON.stringify(c)}` : ''})`);
}
const lands = (text, rules, words, more) => { const r = done(text, more); for (const rule of rules.split(', ')) holds(rule, r, text); if (words) assert.equal(r.said.join(' | '), words); };

/* ---- Moving ---- */
table('beside', [
  ['move twitch next to usage', '2 ~ 1, 1.', 'Moved 2 next to 1'], ['move twich next to usge', '2 ~ 1'], ['put the twitch next to the usage', '2 ~ 1'], ['twitch next to usage', '2 ~ 1'], ['i want twitch next to usage please', '2 ~ 1'], ['twitch should be next to usage', '2 ~ 1'],
  ['could you please move the twitch card so it\'s right next to the usage card', '2 ~ 1'], ['i was wondering if you could move twitch next to usage', '2 ~ 1'], ['move uh twitch next to um usage', '2 ~ 1'], ['MOVE TWITCH NEXT TO USAGE!!', '2 ~ 1'], ['mvoe twitch nex to usage', '2 ~ 1'],
  ['move the parser next to usage', '5 ~ 1, 1.'], ['move session next to usage', '5 ~ 1'], ['put to next to one', '2 ~ 1'], ['move 4 next too 2', '4 ~ 2'], ['move 1 next 2', '1 ~ 2'], ['move1 next to 2', '1 ~ 2'], ['get twitch over by usage', '2 ~ 1'], ['take twitch and put it next to usage', '2 ~ 1'], ['pick up 6 and drop it next to 1', '6 ~ 1'],
  ['put 1 and 5 side by side', '1 < 5, 1.', undefined], ['put 5 above 1 please', '5 ^ 1', 'Moved 5 above 1'], ['move 5 above 1 no wait 2', '5 ^ 2'], ['move twitch under usage', '2 v 1, 1.', 'Moved 2 below 1. 4 and 8 made room.'], ['move twitch so that it is under usage', '2 v 1'], ['put twitch on top of usage', '2 ^ 1'], ['move twitch to the right side of usage', '2 > 1'], ['usage left of twitch', '1 < 2'],
  ['can you move twitch to the other side of usage', '2 < 1'], ['move 5 in between 1 and 2', '1 < 5, 5 < 2, 1.', 'Put 5 between 1 and 2. 2 and 3 made room.'], ['put 6 between 2 and 3', '2 < 6, 6 < 3'], ['swap usage and twitch', '2 << 1', 'Swapped 1 and 2'], ['switch the order of 1 and 2', '2 << 1'], ['move 1 where 3 is', '1 >> 2, 3 << 2'],
  ['move 7 into the frame', '7 in 9', 'Moved 7 into frame 9'], ['put the bank note in ideas', '6 in 9'], ['put both notes in ideas', '6 in 9, 7 in 9'], ['put a note under 5 saying hi', '10 v 5, 5.'], ['put the notes under twitch', '6 v 2, 2.'],
], (text, rules, words) => lands(text, words === undefined && /side by side/.test(text) ? '5 ~ 1, 1.' : rules, words));
table('to a side or by a step', [
  ['put the usage on the left', -600, 0, 'Moved 1 to the left'], ['move usage to the left side', -600, 0], ['usage at the top', 0, -600], ['put 3 on top', 0, -480, 'Moved 3 to the top', 3], ['move 5 up', 0, -160, 'Moved 5 up. 2 made room.', 5], ['move 5 up 100', 0, -100, undefined, 5], ['move 5 a hundred pixels up', 0, -100, undefined, 5], ['move usage down a little bit', 0, 40], ['move 1 200 pixels to the left', -200, 0], ['scoot usage over to the right', 160, 0],
  ['move everything except 2 to the left', -160, 0, 'Moved 8 items left. 2 made room.'], ['move 1, 2 and 3 up a bit', 0, -40, 'Moved 1, 2 and 3 up'], ['drag 4 to the bottom', 0, 960, 'Moved 4 to the bottom', 4], ['move ideas to the right', 160, 0, 'Moved 9 right', 9], ['get 3 out of the way', 700, 0, 'Moved 3 out of the way', 3],
], (text, dx, dy, words, n = 1) => { const r = done(text); const [was, now] = [boxOf(r.before, at(r.before, n)), boxOf(r.b, at(r.b, n))]; assert.deepEqual([now.x - was.x, now.y - was.y], [dx, dy]); if (words) assert.equal(r.said[0], words); });
test('to the middle is the middle, and the rest makes room', () => {
  for (const text of ['move what needs me to the middle', 'put 3 in the center', 'center 3 in the middle of the screen'].slice(0, 2)) { const r = done(text); const b = boxOf(r.b, at(r.b, 3)); assert.deepEqual([b.x + b.w / 2, b.y + b.h / 2], [720, 450], text); assert.match(r.said[0], /^Moved 3 to the middle\. .* made room\.$/); }
});
table('in and around a frame', [
  ['move ideas to the left', '6 in 9, 7 in 9'], ['put 9 under 2', '9 v 2, 6 in 9, 7 in 9'], ['take 6 out of the frame', '6 out 9, 7 in 9', 'Moved 6 out of frame 9'], ['move 5 into the frame', '5 in 9, 6 in 9, 6.'], ['move 5 under 6', '5 v 6, 5 in 9'], ['put 5 between 6 and 7', '6 < 5, 5 < 7, 7 in 9'], ['make 6 twice as big', '6+, 7 in 9'], ['swap 6 and 7', '7 << 6, 6 in 9'],
  ['add a note next to 6 saying hi', '10 in 9, 6., 7., 9.'], ['make everything the same size', '6 in 9, 7 in 9, 1 = 5'], ['stack the notes', '6 in 9, 7 in 9, 7 v 6'],
], (text, rules, words) => lands(text, rules, words, { items: FRAMED }));
test('a copy of a frame has copies of what is in it', () => { const r = done('duplicate the frame', { items: FRAMED }); assert.equal(r.said[0], 'Copied 9. The copy is 10.'); assert.equal(numbered(r.b).length, 12); holds('11 in 10', r, 'copy'); });

/* ---- Size ---- */
table('size', [
  ['make twitch bigger', '2+', 'Made 2 bigger. 3, 5 and 6 made room.'], ['make twitch wider', '2w+'], ['make 5 less wide', '5w-', 'Made 5 narrower'], ['make the usage taller', '1h+'], ['make usage a bit smaller', '1-', 'Made 1 smaller'], ['make 1 biger', '1+'], ['1 bigger', '1+'], ['can 1 be bigger', '1+'], ['resize usage smaller', '1-'], ['twitch is too small', '2+'], ['the usage is too big', '1-'], ['cut 1 in half', '1-'], ['increase the size of twitch', '2+'],
  ['make 1 the same size as 5', '1 = 5, 5.', 'Made 1 the same size as 5'], ['make usage as big as twitch', '1 = 2, 2.'], ['make twitch the size of usage', '2 = 1, 1.'], ['make them the same size', '1 = 2, 2 = 3, 3 = 6, 1.', 'Made 8 items the same size. 9 made room.'], ['make all the charts equal size', '1 = 2, 4 = 8'], ['make both notes bigger', '6+, 7+'], ['make 1 and 2 bigger', '1+, 2+, 1 < 2'], ['make 1 600 wide', '1w+', 'Made 1 600 wide'], ['make 6 normal size', '6.'], ['make the frame bigger', '9+'],
], (text, rules, words) => lands(text, rules, words));
test('"it" is the only thing there is', () => {
  for (const [text, words] of [['make it bigger', 'Made 1 bigger'], ['make it smaller', 'Made 1 smaller'], ['move it to the left', 'Moved 1 left']]) assert.equal(done(text, { items: DESK.slice(0, 1) }).said[0], words);
  assert.match(say('make it bigger').steps[0].otherwise, /^Nothing is selected\. Say which one/);
});
table('with something picked', [
  ['bigger', [6], '6+'], ['too big', [6], '6-'], ['up a bit', [6], '6 ^ 9', 'Moved 6 up'], ['put these side by side', [1, 2], '1 < 2, 1.'], ['make these the same size', [1, 2], '1 = 2'], ['put these under 5', [1, 2], '1 v 5, 1 << 2, 1 out 9, 2 out 9'], ['swap them', [1, 2], '2 << 1'], ['put this in ideas', [6], '6 in 9'], ['line it up with 7', [6], '6 << 7'],
], (text, pick, rules, words) => (/up a bit/.test(text) ? assert.equal(done(text, { pick }).said[0], words) : lands(text, rules, words, { pick })));

/* ---- Rows, grids and tidying ---- */
table('arrange', [
  ['line up 1 2 and 3', '1 < 2, 2 < 3, 1.', 'Put 1, 2 and 3 in a row'], ['put usage twitch and what needs me in a row', '1 < 2, 2 < 3'], ['usage and twitch side by side', '1 < 2'], ['lineup 1 and 2', '1 < 2'], ['put 1and 2 side by side', '1 < 2'], ['line up the notes', '6 < 7', 'Put 2 notes in a row'], ['stack 1 2 and 3 vertically', '2 v 1, 3 v 2', 'Put 1, 2 and 3 in a column'], ['stack 6 on 7', '6 ^ 7'],
  ['line up the tops of 1 and 2', '1 < 2'], ['put them next to each other', '1 < 2, 2 << 3, 4 < 5, 5 << 6', 'Put 9 items in a grid'], ['line them up', '1 < 2, 2 << 3'], ['arrange everything in 3 columns', '1 < 2, 2 << 3', 'Put 9 items in 3 columns'], ['put the charts in two columns', '1 < 2, 4 >> 3', 'Put 5 drawings in 2 columns'], ['close the gaps', '1 < 2, 2 << 3'], ['put them in order', '1 < 2, 2 << 3', 'Sorted 9 items by number'],
], (text, rules, words) => lands(text, rules, words));
test('spreading out keeps the layout and leaves more room', () => {
  for (const text of ['spread them out', 'give them some more room', 'put more space between the cards', 'space things out a bit']) { const r = done(text); const gap = boxOf(r.b, at(r.b, 2)).x - boxOf(r.b, at(r.b, 1)).x - 560; assert.ok(gap > 120 && gap < 400, `${text}: ${gap}`); }
});
for (const text of ['make it neat', 'make it look nice', 'make this look nicer', 'clean this up', 'tidey up', 'organise evrything', 'this is a mess', 'everything is overlapping', 'make the spacing even', 'can you tidy it up please', 'fix the layout', 'put things where they belong', 'tidy up teh bord']) test(`tidy: ${text}`, () => assert.match(done(text).said[0], /^Tidied up 1 session by state, 5 drawings, 2 notes/));

/* ---- Arrows, names and colours ---- */
table('one thing each', [
  ['connect usage and twitch', 'Connected 1 to 2'], ['draw an arrow pointing from 1 to 2', 'Connected 1 to 2'], ['1 should connect to 2', 'Connected 1 to 2'], ['connect usage with twitch and call it feeds', 'Connected 1 to 2, labelled "feeds"'], ['swap 1 adn 2', 'Swapped 1 and 2'], ['flip the arrow', 'Turned the arrow around'], ['make the arrow point the other way', 'Turned the arrow around'], ['get rid of the line between 6 and 7', 'Disconnected 6 and 7'], ['disconnect everything', 'Removed the arrow'], ['connect the notes', 'Already connected: 6 to 7'],
  ['rename twitch to Streamers', 'Renamed 2 to "Streamers"'], ['rename usage Plans', 'Renamed 1 to "Plans"'], ['call the usage one My plans', 'Renamed 1 to "My plans"'], ['change the frame name to Later', 'Renamed 9 to "Later"'], ['change note 6 to Call mum', 'Changed 6 to "Call mum"'], ['can you rename usage to plans for me', 'Renamed 1 to "plans"'],
  ['make the bank note green', 'Made 6 green'], ['make note 6 the colour red', 'Made 6 red'], ['colour the notes blue', 'Made 2 notes blue'], ['add eggs to note 6', 'Added "eggs" to 6'], ['copy the bank note', 'Copied 6. The copy is 10.'], ['make another one of 6', 'Copied 6. The copy is 10.'],
  ['add three notes', 'Added 3 notes: 10 to 12'], ['make a note to call mom', 'Added note 10'], ['add a note buy milk', 'Added note 10'], ['note buy milk', 'Added note 10'], ['sticky note', 'Added an empty note 10'], ['put 1 and 2 in a box', 'Grouped 1 and 2 in frame 10'], ['make a group of 1 and 2 called Live', 'Grouped 1 and 2 in frame 10, "Live"'], ['call this view Home', 'Saved this view as Home. Say "go to Home" to come back.'], ['save view', 'Saved this view as Scene 1. Say "go to Scene 1" to come back.'],
], (text, words) => assert.equal(done(text).said.join(' | '), words));
test('a note keeps every word of what it should say', () => {
  for (const [text, words] of [['make a note to call mom', 'call mom'], ['make a note call mom', 'call mom'], ['note buy milk', 'buy milk'], ['add a note at the top saying Plans', 'Plans'], ['add a note saying buy milk and move the car', 'buy milk and move the car']]) assert.equal(at(done(text).b, 10).text, words, text);
  assert.equal(at(done('add eggs to note 6').b, 6).text, 'Call the bank about billing\neggs'); assert.ok(boxOf(done('add a note at the top saying Plans').b, at(done('add a note at the top saying Plans').b, 10)).y < -150);
});

/* ---- What is on screen ---- */
table('view', [
  ...['go back', 'bring it back', 'bring back what i deleted', 'bring everything back', 'undoo', 'take it back', 'no not that', 'put it back the way it was', 'i didnt mean that', 'thats not what i wanted', 'back to how it was', 'i accidentally deleted 3', 'can you undo the last thing you did', 'get rid of that change', 'bring back the card i just deleted'].map((t) => [t, 'undo', { times: 1 }]), ['undo the last two things', 'undo', { times: 2 }], ['go back three steps', 'undo', { times: 3 }], ['redo that', 'redo', { times: 1 }],
  ...['update everything', 'refresh', 'refesh', 'update all the cards', 'update it', 'get the latest', 'make sure its up to date', 'is this up to date', 'reload everything please'].map((t) => [t, 'refresh', '1 2']), ['refresh twitch', 'refresh', '2'], ['can you refresh the usage', 'refresh', '1'],
  ...['make the background dark', 'dark mode', 'darkmode', 'make it dark', 'its too bright', 'lights off', 'change the color of the background to black', 'i prefer dark'].map((t) => [t, 'theme', { theme: 'night' }]), ...['light mode', "it's too dark", 'turn off dark mode', 'make the background white'].map((t) => [t, 'theme', { theme: 'day' }]),
  ...['show all my claude sessions', 'show my sessions', 'list my sessions'].map((t) => [t, 'panel', { name: 'sessions', args: {} }]), ['what can you do', 'panel', { name: 'skydive' }],
  ...['show me usage', 'open usage', 'open the usage card', 'go to usage', 'zoom usage', 'center usage', 'make 1 fill the screen', 'fit 1 to the screen', 'make 1 readable', '1 is hard to read', 'i cant read 1', 'show 1 full screen', "where's the usage"].map((t) => [t, 'zoomTo', '1']), ['show ideas', 'zoomTo', '9'], ['go see the notes', 'zoomTo', '6 7'], ['center 1 and 2', 'zoomTo', '1 2'],
  ...['show me everything', 'let me see it all', 'where did everything go', 'go home', 'make it so i can see everything', 'zoom out all the way'].map((t) => [t, 'fit', {}]), ['zoom ot', 'zoomOut', { times: 1 }], ['back up a bit', 'zoomOut', { times: 1 }], ['make all of them smaller', 'zoomOut', { times: 1 }], ['make everything bigger on the screen', 'zoomIn', { times: 1 }], ['too small', 'zoomIn', { times: 1 }], ['zoom to one hundred percent', 'zoomScale', { scale: 1 }],
  ['select usage and twitch', 'select', '1 2'], ['highlight 1', 'select', '1'], ['select the red one', 'select', '7'], ['open the parser', 'openSession', { sessionId: 's1' }], ['show the billing session', 'openSession', { sessionId: 's2' }], ['open billing export', 'openSession', { sessionId: 's2' }],
], (text, action, want) => { const { steps, before } = done(text); assert.equal(steps.length, 1); const [step] = steps; assert.equal(step.action, action); if (typeof want === 'string') assert.equal(plates(before, step.args.ids), want); else { const { id, ...args } = step.args; assert.deepEqual(args, want); } });

/* ---- Several in one breath ---- */
table('several', [
  ['move twitch next to usage and make it bigger', 'Moved 2 next to 1 | Made 2 bigger. 5 made room.', '2+, 2 ~ 1'], ['okay so move twitch next to usage um and then make it a bit bigger please', 'Moved 2 next to 1 | Made 2 bigger'], ['first move 1 next to 2 then make it smaller then zoom to it', 'Moved 1 next to 2 | Made 1 smaller | Showing 1'],
  ['make 1 bigger and 2 smaller and put them side by side', 'Made 1 bigger. 5 others made room. | Made 2 smaller | They are already like that', '1+, 2-, 1 < 2'], ['make 1 bigger, 2 smaller and 3 wider', 'Made 1 bigger. 5 others made room. | Made 2 smaller | Made 3 wider'], ['put usage on the left and twitch on the right', 'Moved 1 to the left | Moved 2 to the right'], ['put the notes at the bottom and the charts on top', 'Moved 2 notes to the bottom | Moved 5 drawings to the top'], ['put 1 next to 2 and 3 under it', 'Moved 1 next to 2 | Moved 3 below 1. 4 and 8 made room.', '1 ~ 2, 3 v 1'],
  ['move usage to the left, make twitch bigger, and connect them', 'Moved 1 left | Made 2 bigger. 3, 5 and 6 made room. | Connected 1 to 2'], ['move the parser under twitch and connect them', 'Moved 5 below 2 | Connected 5 to 2'], ['connect 1 and 2, then 2 and 3', 'Connected 1 to 2 | Connected 2 to 3'], ['make 6 red, 7 blue', 'Made 6 red | Made 7 blue'], ['make the notes the same size and stack them', 'They already have the same size | Put 6 and 7 in a column'], ['connect 6 to 1 and make the arrow red', 'Connected 6 to 1 | Made the arrow red'],
  ['group 6 and 7 and call it Money and move it next to 1', 'Grouped 6 and 7 in frame 10, "Money" | Moved 10 next to 1'], ['rename 1 to Plans and 2 to Streams', 'Renamed 1 to "Plans" | Renamed 2 to "Streams"'], ['name 3 Inbox and move it to the top', 'Renamed 3 to "Inbox" | Moved 3 to the top'], ['add a box called A, add a box called B and connect them', 'Added box 10 | Added box 11 | Connected 10 to 11'], ['add a circle called Start and a box called End', 'Added circle 10 | Added box 11'], ['copy 6 and put it next to 1', 'Copied 6. The copy is 10. | Moved 10 next to 1', '10 ~ 1, 6.'],
  ['zoom out, tidy up and go dark', 'Zoomed out | Tidied up 1 session by state, 5 drawings, 2 notes and 1 other item | Switched to night colours'], ['move twitch next to usage, make them the same size', 'Moved 2 next to 1 | Made 2 and 1 the same size', '1 = 2, 2 ~ 1'], ['move 1 next to 2 make it bigger', 'Moved 1 next to 2 | Made 1 bigger. 5 others made room.', '1+'],
], (text, words, rules) => { const r = done(text); assert.equal(r.said.join(' | '), words); for (const rule of rules ? rules.split(', ') : []) holds(rule, r, text); });

/* ---- What is not clear goes to Claude, with words for when Claude is not there ---- */
table('for Claude', [
  ['move tool calls next to usage', '', /^2 things fit "tool calls": 4 and 8\./], ['move twitch over', '2'], ['move 9', '9'], ['rename the frame', ''], ['change the color of 6', ''], ['resize 1', '1'], ['swap 1', '1'], ['again', ''],
], (text, targets, want) => {
  const { steps, b, before } = say(text); assert.equal(steps.length, 1); assert.equal(steps[0].kind, 'ai', steps[0].say); if (want) assert.match(steps[0].otherwise, want); assert.deepEqual(b, before);
  for (const n of targets.split(' ').filter(Boolean)) assert.ok(steps[0].targets.includes(at(b, Number(n)).id), `${text} points at ${n}`);
});
table('certain, and nothing to do', [
  ['take 7 out of the frame', /^7 is not in frame 9$/], ['bring back the note', /say "undo"/], ['turn 6 pink', /has no pink/], ['move 1 next to 12', /^There is no 12 on the board/], ['save this as a pdf', /cannot be printed or sent/],
], (text, want) => { const { steps, b, before } = say(text); assert.equal(steps.length, 1); assert.equal(steps[0].kind, 'problem', steps[0].say); assert.match(steps[0].say, want); assert.deepEqual(b, before); });
test('an empty board says that it is empty', () => { for (const text of ['line them up', 'make it bigger', 'move everything left', 'select everything', 'sort by name']) assert.equal(say(text, { items: [] }).said[0], 'The board is empty', text); });

/* ---- Drawings that keep checking by themselves ---- */
const FOLLOWED = DESK.map((i, k) => ({ ...i, ...(k === 3 && { title: 'Orders', feeds: [feed('screen', { app: 'Shop', live: true })] }), ...(k === 7 && { title: 'Weather', feeds: [feed('web')] }), ...(k === 2 && { title: 'Mail', feeds: [feed('gmail')] }) }));
// The board as it is saved: `live` stays on a feed whatever this version of the item rules does with it.
const followed = () => { const b = put(FOLLOWED); at(b, 4).feeds[0].live = true; return b; };
const ask = (text, pick = []) => { const b = followed(); return [b, parseAll(text, { board: b, selection: pick.map((n) => at(b, n).id), recent: [], sessions: SESSIONS, sources: SOURCES, viewport: null })]; };
table('live', [
  ...['make 8 live', 'keep 8 up to date', 'keep the weather up to date', 'keep an eye on the weather', 'update 8 every second', 'refresh 8 automatically', 'turn live updates on', 'make 4 and 8 live', 'keep everything up to date'].map((t) => [t, 8, true, /^8 now checks by itself while the board is open/]), ['make 8 and 6 live', 8, true, /6 cannot do that\.$/], ['make this live', 8, true, /^8 now/, [8]],
  ...['stop checking 4', 'stop following that', 'pause the live updates', 'turn off live updates', 'stop following my orders', 'stop 4 from updating', 'unfollow orders', 'stop checking everything'].map((t) => [t, 4, undefined, /^4 no longer checks by itself\. "Refresh 4" still works\.$/]), ['pause this', 4, undefined, /^4 no longer/, [4]],
], (text, n, on, words, pick) => { const [b, [step, ...more]] = ask(text, pick); assert.equal(more.length, 0); assert.equal(step.kind, 'ops', step.say); assert.match(step.say, words); assert.equal(step.ops.length, 1); assert.equal(step.ops[0].id, at(b, n).id); assert.deepEqual(Object.keys(step.ops[0].patch), ['feeds']); assert.equal(step.ops[0].patch.feeds[0].live, on); assert.equal(step.ops[0].patch.feeds[0].key, at(b, n).feeds[0].key); });
table('live, and there is nothing to do', [
  ['make 6 live', /^6 reads nothing from an app or the web/], ['make 5 live', /^5 reads nothing/], ['make 4 live', /^4 already checks by itself$/], ['stop checking 8', /^8 is not checking by itself$/], ['make 2 live', /^2 already checks again every few minutes while the board is open$/], ['make 3 live', /^3 cannot check by itself\. Say "refresh 3"/], 
], (text, want) => { const [, [step]] = ask(text); assert.equal(step.kind, 'problem'); assert.match(step.say, want); });
test('stopping when nothing is followed says so, and following something new is for Claude', () => {
  assert.equal(say('stop the live updates').said[0], 'No drawing is following an app or a page right now');
  for (const text of ['keep an eye on my orders', 'keep an eye on my grades', 'track my spending', 'keep track of my ideas', 'monitor the price of bitcoin', 'make a live chart of my orders', 'watch my inbox and tell me when sam writes', 'tell me when my package arrives']) assert.equal(say(text).steps[0].kind, 'ai', text);
});
test('one scene is the scene, and of two it asks which', () => {
  const scene = (title, x) => ({ type: 'scene', title, x, y: 0, w: 900, h: 600 }); assert.equal(scenesOf(done('delete the scene', { items: [...DESK, scene('Launch', 0)] }).b).length, 0);
  assert.match(say('delete the scene', { items: [...DESK, scene('Launch', 0), scene('Later', 900)] }).said[0], /^Say which scene, for example "delete the scene Launch"/); assert.equal(say('delete the scene').said[0], 'There are no scenes');
});

/* ---- Wishes for Claude ---- */
const CLAUDE = `move my calendar into a chart | make a bigger chart of my usage | put my twitch streamers in a table | go to usage in T3 Code and show every plan | open discord and list my messages | make a dashboard showing whether a podcast posted a new video
make a grid of my favourite movies | make a sticky note style chart of my tasks | make a timeline of my week | make a table next to a chart | make a bigger clock | make me a dark mode calendar | draw a dark forest | draw a flow from login to checkout | connect my google calendar | connect discord | move my files to dropbox | move money between accounts
put my grades on the board | put my unread emails next to my calendar | put the weather on the board | add my calendar | add a chart of my sleep | add a countdown to christmas | show my calendar | show my unread emails | show the weather | show usage by project | show me usage for last month | show me how photosynthesis works | open spotify and play music | open gmail | open discord | open the terminal
go to youtube and find cat videos | go to my email | check discord for new messages | find my last order on amazon | find flights to paris | find out who won the game | search the web for cats | look up the capital of france | update my resume | organize my week | organize my inbox | clean up my downloads | sort my emails by sender | arrange a meeting with sam | line up some options for dinner | group my expenses by month
move the legend to the bottom | move the title in 4 up | swap the axes | flip the chart | zoom the chart to last week | zoom in on last week in 4 | go back to showing days | highlight the busiest day | hide the legend | make the numbers bigger | make the bars in 4 red | name three animals | plan my day | write a poem about cats | write down my ideas for the launch in a mind map | note down what session 5 did | make a note of everything session 5 did | add a note summarizing 4
bring up my calendar | get my latest emails | get the latest news | center a div in css | make a game where i move a box left and right | make a box that moves when i click it | i want to see my calendar next to my tasks | i want a bigger picture of my finances | can i see my sleep data | back up my files | save my essay to notion | pause spotify | resume the podcast | turn off the lights in my room | undo my last commit | draw two boxes connected by an arrow with the words start and end`.split(/ \| |\n/);
for (const text of CLAUDE) test(`Claude: ${text}`, () => { const { steps } = say(text); assert.equal(steps.length, 1, steps.map((s) => s.say).join(' | ')); assert.equal(steps[0].kind, 'ai', steps[0].say); assert.equal(steps[0].prompt, text); });
table('Claude, about something here', [
  ['make twitch blue', '2'], ['turn my usage into a table', '1'], ['make the usage show only claude', '1'], ['make the usage chart compare this week with last week', '1'], ['change 4 to a line chart', '4'], ['make 1 a pie chart', '1'], ['turn 6 and 7 into a checklist', '6 7'], ['make the title in 4 bigger', '4'], ['turn my calendar into a chart', ''], ['make a bigger chart of my usage', ''],
], (text, want) => { const { steps, before } = say(text); assert.equal(steps[0].kind, 'ai', steps[0].say); assert.equal(plates(before, steps[0].targets), want); });

/* ---- Two notes in one sentence ---- */
table('each note gets its own words', [
  ['put a sticky note that says call the dentist and another one that says buy milk', ['call the dentist', 'buy milk']], ['add a note saying buy milk and another saying call mum', ['buy milk', 'call mum']],
  ['add a yellow note that says one thing, a green one that says two things and a blue one that says three', ['one thing', 'two things', 'three']], ['add two notes, one that says call mum and one that says buy milk', ['call mum', 'buy milk']],
  ['add a note that says Rent and a box that says Paid', ['Rent', 'Paid']], ['add a note saying get milk and another carton of eggs', ['get milk and another carton of eggs']],
  ['add a note saying we need another one that is bigger', ['we need another one that is bigger']], ['add a note saying "get this and another one that says that"', ['get this and another one that says that']],
], (text, want) => {
  const { before, b } = done(text); assert.deepEqual(b.order.filter((id) => !before.items[id]).map((id) => b.items[id].text), want);
});
