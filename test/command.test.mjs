// What people say to the board, and what it takes them to mean.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, boundsOf, boxOf, emptyBoard, scenesOf } from '../web/js/shared/ops.js';
import { parse, parseAll, split } from '../web/js/command/parse.js';
import { tidy } from '../web/js/command/layout.js';
import { tableFrom } from '../web/js/shared/rows.js';

const SESSIONS = [
  { id: 's1', title: 'Fix the parser', project: 'manifest', branch: 'main', state: 'working', subagents: { total: 3, running: 1 } },
  { id: 's2', title: 'Billing export', project: 'shop', branch: 'csv', state: 'waiting', subagents: { total: 0, running: 0 } },
  { id: 's3', title: 'Old migration', project: 'shop', branch: 'db', state: 'ended', subagents: { total: 0, running: 0 } },
  { id: 's4', title: 'Release notes', project: 'site', branch: 'main', state: 'idle', subagents: { total: 0, running: 0 } },
];
/** 1 session working, 2 session waiting, 3 note, 4 red note, 5 box, 6 circle, 7 drawing, 8 text, 9 session ended; an arrow 5 to 6; scenes Launch and Planning. */
function board() {
  const b = emptyBoard(); let at = 0;
  const add = (item) => applyOps(b, [{ op: 'add', item: { createdAt: 1000 + (at += 1), ...item } }]);
  add({ id: 'a', type: 'session', sessionId: 's1', x: 0, y: 0 });
  add({ id: 'b', type: 'session', sessionId: 's2', x: 400, y: 0 });
  add({ id: 'c', type: 'note', text: 'Call the bank about billing', x: 0, y: 400 });
  add({ id: 'd', type: 'note', text: 'Ship on Friday', color: 'red', x: 300, y: 400 });
  add({ id: 'e', type: 'shape', shape: 'rect', text: 'API', x: 600, y: 400 });
  add({ id: 'f', type: 'shape', shape: 'ellipse', text: 'Queue', x: 900, y: 400 });
  add({ id: 'g', type: 'visual', visualId: 'v1', title: 'Tool calls by day', x: 0, y: 700 });
  add({ id: 'h', type: 'text', text: 'Roadmap', x: 800, y: 0 });
  add({ id: 'i', type: 'session', sessionId: 's3', x: 1200, y: 0 });
  add({ id: 'ar', type: 'arrow', from: { id: 'e' }, to: { id: 'f' } });
  add({ id: 'sc1', type: 'scene', title: 'Launch', x: 0, y: 0, w: 900, h: 600 });
  add({ id: 'sc2', type: 'scene', title: 'Planning', x: 900, y: 0, w: 900, h: 600 });
  return b;
}
const VIEW = { x: 0, y: 0, w: 1440, h: 900, scale: 1 };
const ctx = (more) => ({ board: board(), selection: [], sessions: SESSIONS, viewport: VIEW, ...more });
const run = (text, more) => { const c = ctx(more); const r = parse(text, c); if (r.kind === 'ops') applyOps(c.board, r.ops); return { ...r, board: c.board }; };
const ops = (text, more) => { const r = run(text, more); assert.equal(r.kind, 'ops', `${text}: ${r.kind} ${r.say || ''}`); return r; };
const view = (text, more) => { const r = parse(text, ctx(more)); assert.equal(r.kind, 'view', `${text}: ${r.kind} ${r.say || ''}`); return r; };
const arrows = (b) => b.order.map((id) => b.items[id]).filter((i) => i.type === 'arrow' && i.id !== 'ar').map((i) => [i.from.id, i.to.id].join(''));
const table = (name, rows, check) => { for (const [text, ...want] of rows) test(`${name}: ${text}`, () => check(text, ...want)); };

table('connect', [
  ['connect 3 to 5', 'ce'], ['Connect three to five.', 'ce'], ['please connect number 3 to number 5', 'ce'], ['okay so, can you connect card 3 with note 5', 'ce'],
  ['connect #3 to #5', 'ce'], ['link 3 and 5', 'ce'], ['connect two to five', 'be'], ['connect to to five', 'be'], ['connect for to six', 'df'], ['connect 3 to too', 'cb'],
  ['draw an arrow from 3 to 5', 'ce'], ['add an arrow between 3 and 5', 'ce'], ['connect 3 and 4 to 5', 'ce de'], ['connect 3 to 4 and 5', 'cd ce'], ['connect 3, 4 and 5', 'cd de'],
  ['connect 3 to 4 to 5', 'cd de'], ['connect 3 to 5 and 4 to 6', 'ce df'], ['um, connect the parser session to the red note', 'ad'],
], (text, want) => assert.equal(arrows(ops(text).board).join(' '), want));
test('connect takes a label, a dash and a colour in any order', () => {
  for (const text of ['connect 3 to 5 labelled depends on with a dashed red line', 'connect 3 to 5 with a dashed red line labelled depends on', 'draw a dashed red arrow from 3 to 5 labelled "depends on"']) {
    const { item } = ops(text).ops[0]; assert.deepEqual([item.label, item.style, item.color], ['depends on', 'dashed', 'red'], text);
  }
  assert.equal(ops('connect 3 to 5').say, 'Connected 3 to 5');
  assert.equal(run('connect 5 to 6').kind, 'problem');
  assert.equal(arrows(ops('connect to 5', { selection: ['c'] }).board).join(), 'ce');
});
test('disconnect', () => {
  for (const text of ['disconnect 5 and 6', 'disconnect 6 from 5', 'remove the arrow between 5 and 6', 'delete the arrows from 5']) assert.equal(ops(text).board.items.ar, undefined, text);
  assert.match(run('disconnect 3 and 4').say, /not connected/);
});

table('note', [
  ['add a note saying ship it', 'ship it', 'amber'], ['Add a note saying Call Sam at 5.', 'Call Sam at 5', 'amber'], ['write a red note saying hot', 'hot', 'red'], ['stick a sticky note next to 3 that says check this', 'check this', 'amber'],
  ['add a note saying buy milk next to 3', 'buy milk', 'amber'], ['add a note saying ship it in blue', 'ship it', 'cobalt'], ['put a green note next to 7 saying nice', 'nice', 'green'], ['new note: groceries', 'groceries', 'amber'],
  ['add a note "fix, then ship"', 'fix, then ship', 'amber'], ['add a note saying keep latency below 200', 'keep latency below 200', 'amber'], ['note that the build is red', 'the build is red', 'amber'], ['write down that we ship Monday', 'we ship Monday', 'amber'],
  ['add a note saying we meet at the door next to the lift', 'we meet at the door next to the lift', 'amber'], ['can you add a note saying hello please', 'hello', 'amber'], ['add a note to 3 saying hi', 'hi', 'amber'], ['add note buy milk', 'buy milk', 'amber'],
], (text, words, color) => { const r = ops(text); const it = r.board.items[r.reveal[0]]; assert.deepEqual([it.type, it.text, it.color, it.n], ['note', words, color, 10]); });
test('a note next to 3 lands beside it and overlaps nothing', () => {
  const r = ops('add a note next to 3 saying hello'); const it = r.board.items[r.reveal[0]];
  for (const other of Object.values(r.board.items)) { if (other === it || ['arrow', 'scene'].includes(other.type)) continue; assert.ok(!hit(it, other), other.id); }
  assert.equal(r.say, 'Added note 10 next to 3');
  assert.match(run('add a note saying').say, /what the note should say/);
});
table('shape and text', [
  ['add a box called Database', 'shape', 'rect', 'Database'], ['add a red circle called Hot path', 'shape', 'ellipse', 'Hot path'], ['add a diamond labelled Is it live?', 'shape', 'diamond', 'Is it live?'], ['draw a box called API', 'shape', 'rect', 'API'],
  ['add text Release plan', 'text', undefined, 'Release plan'], ['add a heading saying Q1', 'text', undefined, 'Q1'], ['write "hello there"', 'text', undefined, 'hello there'],
], (text, type, shape, words) => { const r = ops(text); const it = r.board.items[r.reveal[0]]; assert.deepEqual([it.type, it.shape, it.text], [type, shape, words]); });

table('move', [
  ['move 3 left of 5', (a, b) => a.x + a.w <= b.x], ['put 3 to the right of 5', (a, b) => a.x >= b.x + b.w], ['move 3 above 5', (a, b) => a.y + a.h <= b.y], ['move three below five', (a, b) => a.y >= b.y + b.h], ['move the note about billing next to 5', (a, b) => !hit(a, b)],
], (text, ok) => { const { items } = ops(text).board; assert.ok(ok(items.c, items.e)); });
table('nudge', [
  ['move 3 left', -160, 0], ['move 3 a bit to the right', 40, 0], ['nudge 3 up a little', 0, -40], ['move 3 down a lot', 0, 480], ['move it right', 160, 0], ['shift 3 to the left by 100 pixels', -100, 0],
], (text, dx, dy) => { const { items } = ops(text, { selection: ['c'] }).board; assert.deepEqual([items.c.x, items.c.y], [dx, 400 + dy]); });
test('resize', () => {
  assert.ok(ops('make 3 bigger').board.items.c.w > 220); assert.ok(ops('make 7 a lot smaller').board.items.g.w < 500);
  const wide = ops('make 5 wider').board.items.e; assert.ok(wide.w > 200 && wide.h === 112);
  assert.equal(ops('make 3 twice as big').board.items.c.w, 440); assert.equal(ops('shrink 5').board.items.e.w, 160);
});
table('colour', [
  ['colour 3 red', 'c', 'red'], ['color three blue', 'c', 'cobalt'], ['make 5 green', 'e', 'green'], ['turn this yellow', 'c', 'amber'], ['change the colour of 6 to black', 'f', 'ink'], ['make all notes green', 'd', 'green'], ['paint the red note blue', 'd', 'cobalt'],
], (text, id, color) => assert.equal(ops(text, { selection: ['c'] }).board.items[id].color, color));
test('words change', () => {
  for (const text of ['rename 3 to Pay the bank', 'change the text of 3 to Pay the bank', 'change 3 to say Pay the bank', 'make three say "Pay the bank"', 'call 3 Pay the bank']) assert.equal(ops(text).board.items.c.text, 'Pay the bank', text);
  assert.equal(ops('rename 7 to Calls').board.items.g.title, 'Calls'); assert.match(run('rename 1 to X').say, /takes its name from Claude Code/);
});
test('duplicate', () => {
  const r = ops('duplicate 5 and 6'); assert.equal(r.ops.length, 3); assert.equal(arrows(r.board).length, 1); assert.match(r.say, /The copies are 10 and 11/);
  assert.match(run('copy 1').say, /live session/);
});
table('remove', [
  ['remove 3', 'c'], ['delete three', 'c'], ['get rid of 3 please', 'c'], ['take 3 off the board', 'c'], ['remove this', 'c'], ['delete all notes', 'c d'], ['clear all the notes', 'c d'], ['remove the selection', 'c'], ['remove ended sessions', 'i'],
  ['delete 3, 4 and 5', 'c d e ar'], ['remove 3 to 5', 'c d e ar'], ['remove all arrows', 'ar'], ['delete the red note', 'd'], ['clear the board', 'a b c d e f g h i ar'], ['delete everything', 'a b c d e f g h i ar'], ['clear everything on this board out', 'a b c d e f g h i ar'], ['clear this board', 'a b c d e f g h i ar'], ['clear the drawings', 'c d e f g h ar'],
], (text, gone) => { const b = board(); const { items } = ops(text, { selection: ['c'] }).board; assert.deepEqual(b.order.filter((id) => !items[id]).sort(), gone.split(' ').sort()); });
test('bulk removal says how many and that Undo works, and scenes stay', () => {
  assert.equal(ops('delete all notes').say, 'Removed 2 notes: 3 and 4. The numbers after it closed up. Undo brings them back.');
  const r = ops('clear the drawings'); assert.match(r.say, /Session cards stay\..* Undo brings them back/); assert.equal(scenesOf(r.board).length, 2);
  assert.match(ops('remove 1').say, /session itself is not affected/);
  assert.equal(run('remove for').kind === 'ops', false); assert.equal(run('delete').kind, 'problem'); assert.equal(run('clear').kind, 'ops');
});
test('order and rows', () => {
  assert.equal(ops('bring 3 to the front').board.order.at(-1), 'c'); assert.equal(ops('send 7 to the back').board.order[0], 'g');
  const row = ops('put 3, 4 and 5 in a row').board.items; assert.ok(row.c.y === row.d.y && row.d.y === row.e.y && row.c.x < row.d.x && row.d.x < row.e.x);
  const col = ops('stack 5 and 3').board.items; assert.ok(col.e.x === col.c.x && col.e.y < col.c.y);
  const grid = ops('arrange 3 to 6 in a grid').board.items; assert.equal(new Set(['c', 'd', 'e', 'f'].map((k) => grid[k].x)).size, 2);
});
test('group', () => {
  for (const text of ['group 3 and 4 in a frame called Money', 'put 3 and 4 in a frame called Money', 'draw a box around 3 and 4 called Money', 'group 3 and 4 as Money']) {
    const { board: b, reveal } = ops(text); const frame = b.items[reveal[0]]; assert.equal(frame.type, 'frame'); assert.equal(frame.title, 'Money');
    for (const id of ['c', 'd']) assert.ok(frame.x < b.items[id].x && frame.x + frame.w > b.items[id].x + b.items[id].w, text);
  }
});
test('sessions come back by title', () => {
  for (const text of ['add session release notes back', 'bring back the release session', 'add the release notes session', 'put the release notes session back on the board']) { const r = ops(text); assert.equal(r.board.items[r.reveal[0]].sessionId, 's4', text); }
  assert.match(run('add session unicorn back').say, /No session title matches/); assert.match(view('add the parser session back').say, /already on the board as 1/);
});

table('view', [
  ['undo', 'undo', { times: 1 }], ['undo that', 'undo', { times: 1 }], ['undo the last 1', null], ['undo three times', 'undo', { times: 3 }], ['Redo.', 'redo', { times: 1 }], ['zoom in', 'zoomIn', { times: 1 }], ['zoom out a lot', 'zoomOut', { times: 3 }],
  ['zoom to 3', 'zoomTo', { ids: ['c'] }], ['show three', 'zoomTo', { ids: ['c'] }], ['go to number 7', 'zoomTo', { ids: ['g'] }], ['zoom to for', 'zoomTo', { ids: ['d'] }], ['show me 3 and 4', 'zoomTo', { ids: ['c', 'd'] }], ['find billing', 'zoomTo', { ids: ['b', 'c'] }], ['where is the roadmap', 'zoomTo', { ids: ['h'] }],
  ['show everything', 'fit', {}], ['fit', 'fit', {}], ['zoom to 50 percent', 'zoomScale', { scale: 0.5 }], ['show working sessions', 'state', { state: 'working', ids: ['a'] }], ["what's waiting for me", 'state', { state: 'waiting', ids: ['b'] }], ['show idle sessions', 'state', { state: 'idle', ids: [] }],
  ['open 1', 'openSession', { sessionId: 's1', id: 'a' }], ['show me the details of two', 'openSession', { sessionId: 's2', id: 'b' }], ['what is 1 doing', 'openSession', { sessionId: 's1', id: 'a' }], ['show the swarm of 1', 'swarm', { id: 'a', sessionId: 's1' }], ['show the swarm', 'swarm', { id: 'a', sessionId: 's1' }],
  ['close', 'close', {}], ['close the panel', 'close', {}], ['show sessions', 'panel', { name: 'sessions', args: {} }], ['help', 'panel', { name: 'skydive' }], ['show Skydive help', 'panel', { name: 'skydive' }], ['night', 'theme', { theme: 'night' }], ['switch to light mode', 'theme', { theme: 'day' }],
  ['select 3 and 4', 'select', { ids: ['c', 'd'] }], ['clear the selection', 'select', { ids: [] }], ['stop', 'stop', {}], ['cancel the drawing', 'stop', {}], ['use best', 'model', { model: 'best' }], ['switch to the fast model', 'model', { model: 'fast' }], ['edit 3', 'edit', { id: 'c' }],
  ['go to Launch', 'scene', { id: 'sc1', box: { x: 0, y: 0, w: 900, h: 600 } }], ['show scene planning', 'scene', { id: 'sc2', box: { x: 900, y: 0, w: 900, h: 600 } }], ['next scene', 'scene', { id: 'sc2', box: { x: 900, y: 0, w: 900, h: 600 } }], ['previous scene', 'scene', { id: 'sc2', box: { x: 900, y: 0, w: 900, h: 600 } }], ['list the scenes', 'say', {}],
], (text, action, args) => { if (!action) { assert.notEqual(parse(text, ctx()).kind, 'ops'); return; } const r = view(text, { scene: 'sc1' }); assert.deepEqual([r.action, r.args], [action, args]); });

test('scenes are saved, updated, renamed and removed', () => {
  for (const text of ['save this view as Demo', 'save this as Demo', 'save the current view as a scene called Demo', 'add a scene called Demo']) { const s = scenesOf(ops(text).board).at(-1); assert.deepEqual([s.title, s.w, s.h, s.n], ['Demo', 1440, 900, undefined], text); }
  const again = ops('save this view as launch'); assert.equal(scenesOf(again.board).length, 2); assert.equal(again.board.items.sc1.w, 1440); assert.match(again.say, /Updated the scene Launch/);
  assert.equal(ops('rename scene Launch to Go live').board.items.sc1.title, 'Go live'); assert.equal(ops('delete scene planning').board.items.sc2, undefined);
  assert.match(run('show scene Budget').say, /no scene called "Budget"\. The scenes are Launch and Planning/);
  assert.match(run('save this view as Demo', { viewport: null }).say, /needs the board open/);
});

table('for Claude', [
  ['make 7 blue and add a trend line', 'g'], ['turn 7 into a bar chart', 'g'], ['turn seven into a table', 'g'], ['change 7 to a pie chart', 'g'], ['Change 7: make the bars red', 'g'], ['make 7 blue', 'g'], ['chart tool calls per day for the last 14 days', ''], ['draw a timeline of the last 14 hours', ''],
  ['draw how a bug gets fixed', ''], ['draw a circle of friends', ''], ['add a box plot of durations', ''], ['add a note explaining how sessions work', ''], ['add a note for each project', ''], ['write a summary of session 1', 'a'], ['show me tool calls by project', ''], ['show the busiest session', ''],
  ['explain 7', 'g'], ['compare 1 and 2', 'a b'], ['connect the dots between my sessions', ''], ['colour the bars in 7 red', 'g'], ['remove the legend from 7', 'g'], ['add a trend line to 7', 'g'], ['make 3 boxes for the tiers', ''], ['make 12 boxes for the months', ''], ['draw the top 20 tools', ''],
  ['move the legend to the left', ''], ['copy the style of 3 to 5', 'c e'], ['make a timeline', ''], ['find the longest session', ''], ['rate it from 1 to 10', ''], ['create a scene of a forest', ''], ['open a lemonade stand simulation', ''], ['draw a mind map of what 1 did', 'a'], ['rename the x axis of 7 to days', 'g'],
  ['show 3 charts side by side', ''], ['delete 3 rows from 7', 'g'], ['make the arrows in 7 thicker', 'g'], ['put a chart of errors next to 5', 'e'],
], (text, targets) => { const r = parse(text, ctx()); assert.equal(r.kind, 'ai', `${r.kind} ${r.say}`); assert.equal(r.prompt, text); assert.equal(r.targets.map((id) => id).sort().join(' '), targets); });
test('"this" and "it" point at the selection, then at the last thing made', () => {
  assert.deepEqual(parse('turn this into a table', ctx({ selection: ['g'] })).targets, ['g']); assert.deepEqual(parse('make it a pie chart', ctx({ recent: ['g'] })).targets, ['g']);
  assert.equal(ops('make it red', { recent: ['c'] }).board.items.c.color, 'red'); assert.match(run('make it red').say, /Nothing is selected/);
});

table('problem', [
  ['zoom to 14', 'There is no 14 on the board. The highest number is 9.'], ['connect 3 to fourteen', 'There is no 14 on the board. The highest number is 9.'], ['turn 14 into a bar chart', 'There is no 14 on the board. The highest number is 9.'], ['remove 3 and 12', 'There is no 12 on the board. The highest number is 9.'],
  ['colour 3 purple', 'The board has no purple. It has red, green, blue, amber, black and white.'], ['', /what the board should do/], ['stop session 1', /only watches sessions/], ['tell 1 to run the tests', /only watches sessions/], ['scroll down', /show everything/], ['find unicorns', /Nothing on the board mentions "unicorns"/], ['colour 1 red', /keeps its colours/],
], (text, say) => { const r = parse(text, ctx()); assert.equal(r.kind, 'problem', JSON.stringify(r)); if (typeof say === 'string') assert.equal(r.say, say); else assert.match(r.say, say); });
test('an empty board says so', () => assert.equal(parse('zoom to 2', { board: emptyBoard() }).say, 'There is no 2 on the board. The board is empty.'));

test('the way people say it out loud', () => {
  const by = ops('put a note by seven, call Sam'); assert.equal(by.ops[0].item.text, 'call Sam'); assert.match(by.say, /next to 7/);
  assert.equal(ops('add a note, buy milk').ops[0].item.text, 'buy milk'); assert.equal(run('add a note to 3, please').kind, 'ai');
  for (const text of ['show me the ones that are working', 'the sessions that are still working', 'show the working ones']) assert.equal(run(text).action, 'state', text);
  assert.equal(run('show me the ones that cost the most').kind, 'ai'); assert.equal(run('write a note about dogs, cats and birds').kind, 'ai');
});

test('several commands in one breath', () => {
  const all = (text, more) => parseAll(text, ctx(more));
  assert.deepEqual(all('connect 3 to 5 then colour 3 red').map((r) => r.kind), ['ops', 'ops']); assert.deepEqual(all('Zoom to 3, and then open 1.').map((r) => r.action), ['zoomTo', 'openSession']);
  assert.equal(all('colour 3 red and move it left of 5').length, 2); assert.equal(all('Connect 3 to 5. Colour 7 red.').length, 1);
  const made = all('add a note saying hi then connect it to 3'); assert.equal(made[1].ops[0].item.from.id, made[0].reveal[0]);
  const note = all('add a note saying first build then test'); assert.equal(note.length, 1); assert.equal(note[0].ops[0].item.text, 'first build then test');
  assert.equal(all('add a note saying buy milk and remove 3').length, 1); assert.equal(all('add a note saying "tidy up then undo"').length, 1); assert.equal(all('connect 3 to 5\ntidy up').length, 2);
  assert.equal(all('draw a chart then explain it')[0].kind, 'ai'); assert.match(all('connect 3 to 5 then remove 44')[0].say, /no 44.*Nothing was changed\./);
  assert.deepEqual(split('make 7 blue and add a trend line').length, 2); assert.equal(all('make 7 blue and add a trend line')[0].kind, 'ai');
});

const hit = (a, b) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
test('tidy up leaves no overlaps, keeps notes near, and does nothing the second time', () => {
  let seed = 7; const rand = (n) => { seed = (seed * 16807) % 2147483647; return seed % n; };
  for (let round = 0; round < 25; round += 1) {
    const b = emptyBoard(); const states = ['working', 'waiting', 'idle', 'ended']; const sessions = [];
    const at = () => ({ x: rand(1800) - 400, y: rand(1400) - 300 });
    for (let i = 0; i < 1 + rand(9); i += 1) { sessions.push({ id: `s${i}`, title: `S${i}`, project: `p${rand(3)}`, state: states[rand(4)] }); applyOps(b, [{ op: 'add', item: { id: `card${i}`, type: 'session', sessionId: `s${i}`, ...at() } }]); }
    for (let i = 0; i < rand(4); i += 1) applyOps(b, [{ op: 'add', item: { id: `v${i}`, type: 'visual', visualId: 'v', ...at() } }]);
    for (let i = 0; i < rand(8); i += 1) { applyOps(b, [{ op: 'add', item: { id: `n${i}`, type: 'note', text: 'n', ...at() } }]); if (rand(2)) applyOps(b, [{ op: 'add', item: { type: 'arrow', from: { id: `n${i}` }, to: { id: 'card0' } } }]); }
    for (let i = 0; i < rand(5); i += 1) applyOps(b, [{ op: 'add', item: { id: `a${i}`, type: 'agent', sessionId: 's0', agentId: `a${i}`, title: 'A', ...at() } }]);
    for (let i = 0; i < rand(4); i += 1) applyOps(b, [{ op: 'add', item: { id: `q${i}`, type: 'shape', shape: 'rect', ...at() } }]);
    applyOps(b, [{ op: 'add', item: { type: 'scene', title: 'S', x: 0, y: 0 } }]);
    const first = tidy(b, sessions); if (first.ops.length) applyOps(b, first.ops);
    const things = b.order.map((id) => b.items[id]).filter((i) => !['arrow', 'scene'].includes(i.type));
    things.forEach((p, i) => things.slice(i + 1).forEach((q) => assert.ok(!hit(boxOf(b, p), boxOf(b, q)), `round ${round}: ${p.id} over ${q.id}`)));
    assert.equal(tidy(b, sessions).ops.length, 0, `round ${round} moved again`);
  }
  assert.match(ops('tidy up').say, /^Tidied up 3 sessions by state/); assert.equal(ops('okay tidy the board please').fit, true); assert.equal(ops('group sessions by project').kind, 'ops');
});

test('tidy up fills a wide screen and leaves room for frame titles', () => {
  for (const cards of [0, 6]) {
    const b = emptyBoard(); const sessions = Array.from({ length: cards }, (_, i) => ({ id: `s${i}`, title: `S${i}`, project: 'p', state: i < 2 ? 'working' : 'ended' })); const add = (item) => applyOps(b, [{ op: 'add', item }]);
    sessions.forEach((s, i) => add({ type: 'session', sessionId: s.id, x: i * 50, y: i * 50 }));
    for (let i = 0; i < 4; i += 1) add({ type: 'visual', visualId: 'v', x: 0, y: i * 900, w: 800, h: 700 });
    for (let i = 0; i < 2; i += 1) { add({ id: `fr${i}`, type: 'frame', title: 'F', x: 3000, y: i * 900 }); add({ id: `in${i}`, type: 'note', text: 'in', x: 3100, y: i * 900 + 100 }); }
    for (let i = 0; i < 5; i += 1) add({ type: 'note', text: 'n', x: 5000, y: i * 300 });
    applyOps(b, tidy(b, sessions).ops); const all = boundsOf(b);
    assert.ok(all.w / all.h > 1.2 && all.w / all.h < 3, `${cards} cards: ${Math.round(all.w)} by ${Math.round(all.h)}`);
    for (const f of ['fr0', 'fr1']) { const box = b.items[f]; const note = b.items[f.replace('fr', 'in')]; assert.ok(note.x > box.x && note.y > box.y && note.x < box.x + box.w && note.y < box.y + box.h); }
    assert.equal(tidy(b, sessions).ops.length, 0, 'moved again');
  }
});

/* ---- Data from other apps ---- */
const FED = () => {
  const b = board(); const add = (item) => applyOps(b, [{ op: 'add', item }]);
  add({ id: 'mail', type: 'visual', visualId: 'v2', title: 'Unread email', by: 'claude', x: 0, y: 1400, feeds: [{ name: 'inbox', from: 'gmail', key: 'k1', ask: 'unread', shape: '{}', every: 0 }] });
  add({ id: 'plan', type: 'visual', visualId: 'v3', title: 'AI plan usage', by: 'board', x: 900, y: 1400, feeds: [{ name: 'usage', from: 'ai-usage', key: 'k2', ask: '', shape: null, every: 5 }] });
  return b;
};
const about = (text, b = board(), more = {}) => parse(text, { board: b, sessions: SESSIONS, ...more });

test('AI plan usage is made at once, and shown again when it is already there', () => {
  for (const text of ['show my AI usage', 'Show me my AI plan usage.', 'ai usage', 'show my AI plans', 'my AI limits', 'show my Claude limits', 'show my Claude plan', 'ChatGPT plan usage', 'show the usage on my AI plans', 'usage on ai plans', 'how much Claude do I have left', 'how much of my Claude plan is used', 'how much of my ChatGPT plan is left', 'what is my AI usage right now', 'put up my AI usage please', 'track my AI usage', "what's my Claude usage limit"]) {
    const found = about(text); assert.deepEqual([found.kind, found.action, found.args?.name], ['view', 'ready', 'ai-usage'], text);
  }
  const again = about('show my AI usage', FED()); assert.equal(again.action, 'refresh'); assert.deepEqual(again.args, { ids: ['plan'], show: true });
});

test('usage over time is about sessions, and goes to Claude', () => {
  for (const text of ['chart my Claude usage this week', 'show Claude usage by project', 'show my Claude usage per day', 'draw my AI usage as a pie chart', 'show my AI usage and my calendar', 'show how much I used Claude in December']) assert.equal(about(text).kind, 'ai', text);
});

test('the apps panel opens by name', () => {
  for (const text of ['show my apps', 'apps', 'open the apps panel', 'what apps can you read', 'which apps are connected', 'what can you read', 'list my connected apps', 'connect an app', 'show the data sources']) {
    const found = about(text); assert.deepEqual([found.kind, found.action, found.args?.name], ['view', 'panel', 'apps'], text);
  }
  assert.match(about('show my apps', board(), { sources: [{ name: 'Gmail', state: 'ready' }, { name: 'Notion', state: 'signed-out' }] }).say, /can read Gmail$/);
});

test('refresh reads a drawing\'s data again', () => {
  const b = FED(); const n = (id) => b.items[id].n; const ids = (text, more) => { const found = about(text, b, more); assert.equal(found.action, 'refresh', `${text}: ${JSON.stringify(found)}`); return found.args.ids; };
  assert.deepEqual(ids(`refresh ${n('mail')}`), ['mail']); assert.deepEqual(ids(`refresh number ${n('mail')} please`), ['mail']);
  assert.deepEqual(ids('refresh everything'), ['mail', 'plan']); assert.deepEqual(ids('refresh'), ['mail', 'plan']); assert.deepEqual(ids('update the data'), ['mail', 'plan']); assert.deepEqual(ids('get the latest numbers'), ['mail', 'plan']);
  assert.deepEqual(ids('refresh my email'), ['mail']); assert.deepEqual(ids('refresh gmail'), ['mail']); assert.deepEqual(ids('refresh this', { selection: ['plan'] }), ['plan']); assert.deepEqual(ids('refresh', { selection: ['plan'] }), ['plan']);
  assert.deepEqual(ids('refresh the AI usage'), ['plan']);
  assert.match(about('refresh 7', b).say, /does not read from another app/); assert.equal(about('refresh', board()).tone, 'info');
  assert.equal(about('refresh spotify', b).kind, 'problem'); assert.equal(about('refresh 99', b).kind, 'problem');
});

test('asking for app data goes to Claude in the words that were said', () => {
  for (const text of ['show my unread email from today', 'show my calendar for this week', 'draw what I am listening to on Spotify', 'get the weather for the weekend', 'pull my open tasks from Notion', 'show my GitHub activity', 'update 7 with my latest tasks', 'show how my Mac is doing', 'show the weather this week', 'show what is new in Google Drive']) {
    const found = about(text, FED()); assert.equal(found.kind, 'ai', `${text}: ${JSON.stringify(found)}`); assert.equal(found.prompt, text);
  }
});

/* ---- What sessions did, and tables ---- */
table('what it did', [['show what 1 did', 's1'], ['what did session 2 do?', 's2'], ['Show me what 1 has done so far', 's1'], ['show the steps of 2', 's2'], ["read session 1's actual work", 's1'], ['what did 1 and 2 do', 's1,s2'], ['what did I do today', 'today'], ['what did my sessions do this week', 'week'], ['show what happened yesterday', 'yesterday'], ['show what sesion 1 did', 's1']],
  (text, of) => { const [step] = parseAll(text, ctx()); assert.deepEqual([step.kind, step.action, step.args?.name, step.args?.of], ['view', 'ready', 'session-steps', of], step.say); });
test('the steps of a session are shown again, not made twice', () => {
  const c = ctx(); applyOps(c.board, [{ op: 'add', item: { id: 'st', type: 'visual', visualId: 'v2', title: 'What session 1 did', by: 'board', x: 0, y: 2000, feeds: [{ name: 'work', from: 'session', key: 'k', of: 's1' }] } }]);
  const [step] = parseAll('show what 1 did', c); assert.deepEqual([step.action, step.args.ids], ['refresh', ['st']]); assert.match(step.say, new RegExp(`^Number ${c.board.items.st.n} `));
});
table('left to Claude', [['show what 3 did'], ['what did 1 do today'], ['draw what session 1 did as a comic'], ['show the history of the internet'], ['make a table of my sessions with cost and prompts'], ['make a table with columns name and price and fill it with my subscriptions']], (text) => assert.equal(parseAll(text, ctx())[0].kind, 'ai'));
test('a table is made at once, and columns take a kind from their name', () => {
  const [step] = parseAll('make a table called groceries with columns item, cost, due date and bought', ctx()); const { name, title, saved } = step.args;
  assert.deepEqual([name, title, saved.columns], ['table', 'Groceries', [{ name: 'Item' }, { name: 'Cost', kind: 'money' }, { name: 'Due date', kind: 'date' }, { name: 'Bought', kind: 'check' }]]); assert.deepEqual(saved.rows[0], [null, null, null, false]);
  assert.equal(parseAll('new spreadsheet with 4 columns and 6 rows', ctx())[0].args.saved.rows.length, 6);
});
test('commands still work when dictation drops a doubled letter, and a note keeps its own words', () => {
  assert.equal(parseAll('conect sesion 1 to 3', ctx())[0].label, parseAll('connect session 1 to 3', ctx())[0].label);
  assert.equal(parseAll('ad a note saying cal al my friends', ctx())[0].ops[0].item.text, parseAll('add a note saying cal al my friends', ctx())[0].ops[0].item.text);
  const [ask] = parseAll('turn sesion 1 into a comic about al of it', ctx()); assert.deepEqual([ask.kind, ask.prompt, ask.targets], ['ai', 'turn sesion 1 into a comic about al of it', ['a']], 'Claude gets the words as they came');
});

/* ---- Tables from elsewhere ---- */
test('cells from a spreadsheet, a file or Markdown become a table', () => {
  assert.deepEqual(tableFrom('Item\tCost\tPaid\nRent\t$1,200.00\tTRUE\nFood\t$310.5\t').table, { columns: [{ name: 'Item' }, { name: 'Cost', kind: 'money' }, { name: 'Paid', kind: 'check' }], rows: [['Rent', 1200, true], ['Food', 310.5, false]] });
  assert.deepEqual(tableFrom('name,phone\n"Lee, ""Ann""",0791234567\nBo,0801234567', { file: true }).table.rows, [['Lee, "Ann"', '0791234567'], ['Bo', '0801234567']], 'a phone number is no amount');
  assert.deepEqual(tableFrom('| a | b |\n|---|:-:|\n| **x** | 2 |').table, { columns: [{ name: 'a' }, { name: 'b', kind: 'number' }], rows: [['x', 2]] });
  for (const text of ['', 'Hello\tthere', 'buy milk, eggs\nand bread, butter', 'one line']) assert.equal(tableFrom(text), null, text);
  const long = tableFrom(Array.from({ length: 5000 }, (_, i) => `${i}\tx`).join('\n')); assert.ok(long.left > 0 && JSON.stringify(long.table).length < 200_000);
});

/* ---- The Skydive panel ---- */
test('the Skydive panel draws its instructions and examples from what the page holds', async () => {
  // Just enough of a page to build the panel in: elements with children, text and listeners.
  class El {
    constructor(tag) { Object.assign(this, { tag, kids: [], className: '', innerHTML: '', hidden: false, disabled: false, tabIndex: 0, type: '', ariaLabel: '', href: '', target: '', rel: '', id: '' }); }
    append(...kids) { this.kids.push(...kids); } replaceChildren(...kids) { this.kids = kids; } setAttribute() {} addEventListener() {} contains() { return false; }
    set textContent(text) { this.kids = [text]; } get textContent() { return this.kids.map((k) => (typeof k === 'string' ? k : k.textContent)).join(' '); }
  }
  const before = [globalThis.document, globalThis.fetch]; globalThis.document = { createElement: (tag) => new El(tag), activeElement: null };
  globalThis.fetch = async () => new Response(JSON.stringify({ instructions: 'Manifest is my whiteboard' }), { headers: { 'content-type': 'application/json' } });
  try {
    const { renderSkydive } = await import('../web/js/command/skydive.js');
    // The page keeps its sources with the time they were looked at, not as a bare list.
    const client = { board: { items: {}, order: [] }, sessions: [], sources: { list: [{ id: 'gmail', name: 'Gmail', state: 'ready', say: 'show my unread email from today' }], checkedAt: 1 }, on: () => () => {} };
    for (const held of [client, { ...client, sources: { list: [] } }, undefined]) {
      const panel = new El('aside'); const stop = renderSkydive(panel, { client: held, run() {} }); await new Promise((ok) => setTimeout(ok, 5));
      assert.match(panel.textContent, /Copy the instructions[^]*Manifest is my whiteboard[^]*Things to say[^]*Tidy up/); assert.equal(/Show my unread email/.test(panel.textContent), held === client); stop();
    }
  } finally { [globalThis.document, globalThis.fetch] = before; }
});

/* ---- Said out loud to the real board on 24 December 2026 ---- */
test('a zoom said the way people say it zooms, and never goes to Claude', () => {
  const does = (text) => { const [s, ...more] = parseAll(text, { board: board(), sessions: SESSIONS }); assert.equal(more.length, 0, text); return s.action || s.kind; };
  for (const text of ['Zoom me out.', 'zoom it out', 'zoom the board out', 'zoom way out', 'zoom out. This is too close']) assert.equal(does(text), 'zoomOut', text);
  for (const text of ['zoom out so I can see everything', 'zoom me out all the way', 'zoom right out', 'zoom out until I see it all']) assert.equal(does(text), 'fit', text);
  for (const text of ['zoom me in', 'zoom in a lot']) assert.equal(does(text), 'zoomIn', text);
  for (const text of ['zoom me in to 3', 'zoom in on 3', 'zoom to 3']) assert.equal(does(text), 'zoomTo', text);
});
test('saying why does not send a simple command to Claude, but asking for more does', () => {
  const read = (text) => parseAll(text, { board: board(), sessions: SESSIONS });
  const [clear] = read("Clear everything on this board out. I don't understand a single thing of it."); assert.equal(clear.kind, 'ops'); assert.match(clear.say, /^Cleared everything\. The sessions themselves are not affected\. Undo brings them back\.$/);
  assert.equal(read("Tidy up. I can't read this.")[0].kind, 'ops'); assert.equal(read("Undo. I didn't want that.")[0].action, 'undo');
  assert.equal(read('Show my sessions. I want a chart of them.')[0].kind, 'ai'); assert.equal(read('Draw a cat. It should be blue.')[0].kind, 'ai');
});
