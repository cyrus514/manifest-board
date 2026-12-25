// Taking things off the board in the words people use: all of it, all but some, or a few, and what must stay where it is.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, emptyBoard, numbered, scenesOf } from '../web/js/shared/ops.js';
import { parseAll } from '../web/js/command/parse.js';

const SESSIONS = [
  { id: 's1', title: 'Fix the parser', project: 'manifest', branch: 'main', state: 'working', subagents: { total: 0, running: 0 } },
  { id: 's2', title: 'Billing export', project: 'shop', branch: 'csv', state: 'waiting', subagents: { total: 0, running: 0 } },
  { id: 's3', title: 'Old migration', project: 'shop', branch: 'db', state: 'ended', subagents: { total: 0, running: 0 } },
];
const chart = (title, x, y, more) => ({ type: 'visual', visualId: `v${x}-${y}`, title, x, y, ...more });
const note = (text, x, y, more) => ({ type: 'note', text, x, y, ...more });
/** 1 usage, 2 Twitch, 3 what needs me, 4 tool calls, 5 session working, 6 note, 7 red note, 8 tool calls again, 9 frame with nothing in it; an arrow 6 to 7 and a scene. */
const DESK = [
  chart('AI plan usage', 0, 0), chart('Live on Twitch', 800, 0), chart('What needs me', 1600, 0), chart('Tool calls by day', 0, 700), { type: 'session', sessionId: 's1', x: 800, y: 700 },
  { id: 'bank', ...note('Call the bank about billing', 1600, 700) }, { id: 'ship', ...note('Ship on Friday', 2000, 700, { color: 'red' }) }, chart('Tool calls by day', 0, 1400), { type: 'frame', title: 'Ideas', x: 3000, y: 0, w: 600, h: 400 },
  { id: 'arrow', type: 'arrow', from: { id: 'bank' }, to: { id: 'ship' } }, { type: 'scene', title: 'Launch', x: 0, y: 0, w: 900, h: 600 },
];
/** 1 frame with 2 note and 3 chart in it, 4 table, 5 weather that failed, 6 weather, 7 picture, 8 drawing without a name, 9 note without words, 10 session waiting, 11 session ended, 12 box, 13 circle, 14 empty frame. */
const FULL = [
  { type: 'frame', title: 'Plans', x: 0, y: 0, w: 1400, h: 700 }, note('Book flights', 40, 80), chart('Budget by month', 400, 80, { w: 600, h: 400 }), chart('Groceries', 0, 800, { by: 'board', saved: { columns: [{ name: 'Item' }], rows: [['Milk']] } }),
  chart('Weather', 800, 800, { feeds: [{ key: 'bad', name: 'w', from: 'web', ask: 'weather' }] }), chart('Weather', 1600, 800, { feeds: [{ key: 'good', name: 'w', from: 'web', ask: 'weather' }] }), { type: 'image', assetId: 'x.png', x: 2400, y: 0 }, chart('', 2400, 800), note('', 0, 1400),
  { type: 'session', sessionId: 's2', x: 400, y: 1400 }, { type: 'session', sessionId: 's3', x: 900, y: 1400 }, { id: 'box', type: 'shape', shape: 'rect', text: 'API', x: 1400, y: 1400 }, { id: 'circle', type: 'shape', shape: 'ellipse', text: 'Queue', x: 1800, y: 1400 },
  { type: 'frame', title: 'Later', x: 3000, y: 0, w: 500, h: 500 }, { id: 'arrow', type: 'arrow', from: { id: 'box' }, to: { id: 'circle' } },
];
/** Names that read like commands. */
const NAMES = ['Everything I spent', 'The rest of the week', 'Errors by day', 'Empty rooms', 'Clear sky forecast', 'Last week', 'What to keep', 'Copy deck', 'Usage', 'AI plan usage', 'Sales and costs', 'Not working hours'].map((title, i) => chart(title, (i % 4) * 800, Math.floor(i / 4) * 700));
const FEEDS = { bad: { state: 'failed', error: 'x' }, good: { state: 'ready' } };

/** What a sentence does to a board: the numbers that go, as they were, and what is said at each step. `picked` are numbers. */
function say(text, { items = DESK, picked = [], recent = [] } = {}) {
  const b = emptyBoard(); items.forEach((item, i) => applyOps(b, [{ op: 'add', item: { createdAt: 1000 + i, ...item } }]));
  const was = numbered(b); const ids = (list) => list.map((n) => was.find((i) => i.n === n).id); const plate = new Map(was.map((i) => [i.id, i.n]));
  const steps = parseAll(text, { board: b, selection: ids(picked), recent: ids(recent), sessions: SESSIONS, feeds: FEEDS, viewport: { x: 0, y: 0, w: 1440, h: 900, scale: 1 } });
  for (const r of steps) if (r.kind === 'ops') applyOps(b, r.ops);
  const list = (there) => [...plate].filter(([id]) => Boolean(b.items[id]) === there).map(([, n]) => n).sort((x, y) => x - y).join(' '); const left = list(true);
  return { steps, board: b, plate, gone: left || !plate.size ? list(false) : 'all', left, kind: steps[0].kind, otherwise: steps[0].otherwise, said: steps.map((r) => r.say).join(' ') };
}
const table = (name, rows, check) => { for (const row of rows) test(`${name}: ${row[0]}`, () => check(...row)); };
const goes = (more) => (text, gone) => { const r = say(text, more); assert.equal(r.gone, gone, r.said); };
const stays = (more) => (text, left) => { const r = say(text, more); assert.equal(r.kind, 'ops', r.said); assert.equal(r.left, left, r.said); };
/** Not clear enough to take anything off: Claude is asked, and `otherwise` is for when Claude is not there. */
const asks = (more) => (text, said) => { const r = say(text, more); assert.equal(r.gone, ''); assert.equal(r.kind, 'ai', r.said); assert.match(r.otherwise, said); };
/** Nothing to do, and that is certain. */
const refuses = (more) => (text, said) => { const r = say(text, more); assert.equal(r.gone, ''); assert.equal(r.kind, 'problem', r.said); assert.match(r.said, said); };

const all = (...texts) => texts.map((t) => [t, 'all']);
table('the whole board, however it is said', all(
  'clear everything', 'clear evrything', 'clera everything', 'Clear everything!', 'clear it all', 'clear all', 'wipe the board', 'wipe it clean', 'delete everything on here', 'get rid of it all', 'get everything off my board', 'can you please just clear everything', 'i want you to clear everything', 'i want everything gone', 'everything must go',
  'ugh this is a mess clear everything', 'too much stuff, clear the board', "i don't need any of this anymore", 'delete every single thing', 'throw everything in the trash', 'start over', 'make the board empty', 'clear everything and start over', 'clear everything, i mean everything', 'clear the board its a mess', 'clear', 'empty the board',
), goes());
test('scenes and sessions are not cleared, and the answer says so', () => {
  const r = say('clear everything'); assert.equal(scenesOf(r.board).length, 1); assert.equal(r.said, 'Cleared everything. The session itself is not affected. Undo brings them back.');
});

table('all but some', [
  // The sentence that cleared nothing and drew a card.
  ['clear evrything except my usage and what needs me', '1 3'],
  ['clear everything but the usage', '1'], ['clear everything expect usage', '1'], ['clear everything exept usge', '1'], ['clear all except for 1 and 3', '1 3'], ['delete all but one', '1'], ['remove everything apart from 1, 2 and 3', '1 2 3'], ['clear everything except 1 to 3', '1 2 3'], ['remove everything besides twitch', '2'], ["remove everything that isn't twitch", '2'],
  ['clear everything without touching usage', '1'], ['clear everything but not the usage', '1'], ["clear everything but don't delete the notes", '6 7'], ['clear everything, keep 1', '1'], ['clear everything. keep 1.', '1'], ['clear everything keep usage and twitch', '1 2'], ['clear it except usage', '1'], ['except for usage clear everything', '1'],
  ['keep only usage', '1'], ['keep usage, clear the rest', '1'], ['leave usage and clear everything else', '1'], ['usage can stay, delete everything else', '1'], ['only usage should stay', '1'], ['i just want 1 and 3 left', '1 3'], ['everything gone except usage', '1'], ["i don't need anything but usage", '1'], ['take everything off the board except 1', '1'], ['everything except 1 and 3 has to go', '1 3'],
  ['clear everything except usage and except twitch', '1 2'], ['clear everything except usage because i need it', '1'], ['clear everything except usage and start over', '1'], ['clear everything except usage and give me a clean board', '1'], ['clear everything except usage and make the board clean', '1'],
  ['clear everything except the notes', '6 7'], ['clear everything except the red note', '7'], ['clear everything except the session', '5'], ['clear everything except tool calls', '4 8'], ['clear everything except the newest tool calls', '8'], ['clear everything except the frame', '9'], ['clear all cards except usage', '1'], ['remove all the drawings except 1 and 2', '1 2 5'],
], stays());
table('what stays is said, and what was not found', [
  ['clear everything except my usage and what needs me', 'Cleared 8 items and kept 1 and 3. The session itself is not affected. 3 is now 2. Undo brings them back.'],
  ['clear everything except usage', 'Cleared 9 items and kept drawing 1. The session itself is not affected. Undo brings them back.'],
  ['clear everything except my homework and usage', 'Cleared 9 items and kept drawing 1. Nothing here is called "homework". The session itself is not affected. Undo brings them back.'],
  ['clear everything except 1 and 44', 'Cleared 9 items and kept drawing 1. There is no 44 on the board. The session itself is not affected. Undo brings them back.'],
], (text, said) => assert.equal(say(text).said, said));
table('nothing is cleared when it is not clear what stays', [
  ['clear everything except my homework', /Nothing here is called "homework"\. So nothing was cleared\. Say the numbers to keep/], ['keep only my homework', /"homework".*nothing was cleared/], ['clear everything except homework and maths', /"homework" or "maths"/],
  ['clear everything except', /^Say what stays, for example "clear everything except 1"\.$/], ['remove everything else', /Say what stays/], ['clear everything except this', /Nothing is selected.*Nothing was cleared/], ['clear everything except the ones i need', /cannot tell which.*Nothing was cleared/], ['clear everything except the good ones', /nothing was cleared/i],
], asks());
table('nothing is cleared, and that is what was meant', [
  ['clear everything except 44', /There is no 44 on the board.*Nothing was cleared/],
  ['keep 1', /To clear everything else, say "keep only 1"/], ['only usage', /say "keep only 1"/], ["i don't want usage gone", /Nothing was removed/], ['clear everything, no wait', /Nothing was removed/], ["don't clear anything", /Nothing was removed/], ["i don't want to clear everything", /Nothing was removed/], ['clear nothing', /Nothing was removed/],
], refuses());

table('by name, number and kind', [
  ['remove 3', '3'], ['remove number three', '3'], ['remove#3', '3'], ['rm 3', '3'], ['delete 3, 4 and 5', '3 4 5'], ['delete 3-5', '3 4 5'], ['delete everything from 3 to 5', '3 4 5'], ['delete everything after 7', '8 9'], ['delete 8 onwards', '8 9'], ['remove 3 because its old', '3'], ['remove 3, i dont need it anymore', '3'],
  ['i dont need 3', '3'], ['3 is not needed', '3'], ['twitch can go', '2'], ['i dont want twitch anymore', '2'], ['make 3 disappear', '3'], ['move 3 to the trash', '3'], ['take twitch off the board', '2'], ['remove my usage card', '1'], ['remove twitch and usage', '1 2'], ['remove twitch, usage and the notes', '1 2 6 7'], ['remove what needs me', '3'],
  ['delete all my notes', '6 7'], ['delete the two notes', '6 7'], ['delete the red one', '7'], ['delete the note about the bank', '6'], ['delete the friday note', '7'], ['delete all notes except the red one', '6'], ['delete all notes but 6', '7'], ['remove the session', '5'], ['remove the ideas frame', '9'], ['remove all charts except 4', '1 2 3 8'],
  ['delete the tool calls', '4 8'], ['delete the last tool calls', '8'], ['delete the older tool calls chart', '4'], ['delete tool calls 4', '4'], ['delete the last one', '9'], ['delete the first two', '1 2'],
  ['remove 3 i mean 4', '4'], ['remove 3 no 4', '4'], ['remove 3, no, 4', '4'], ['remove 3 but no 4', '3'], ['remove twitch, sorry, usage', '1'], ['clear everything i mean the notes', '6 7'], ["don't clear everything, just the notes", '6 7'], ["don't remove anything but 3", '3'], ['remove usage and keep the rest', '1'], ['remove 3, not 4', '3'],
], goes());
table('one of several is asked, not guessed', [
  ['delete tool calls by day', /4 and 8.*Say the number/], ['delete one of the tool calls', /4 and 8.*"remove 4"/], ['remove the note', /6 and 7/], ['delete the three notes', /6 and 7/], ['remove calls', /4, 6 and 8/], ['remove 3 or 4', /^Say which one: 3 or 4\.$/], ['delete everything between 3 and 5', /"remove 4"/], ['remove note 3', /3 is a drawing, not a note/], ['remove 3 charts', /Say which by number/],
  ['remove twitch and unicorns', /"unicorns"\. Nothing was removed/], ['remove the weather chart', /Nothing on the board is called "weather"/], ['remove what i dont need', /cannot tell which/], ['clear half of it', /Say which by number/],
], asks());
table('what is not there cannot be removed', [['remove 3 and 33', /There is no 33/], ['delete all pictures', /There are no pictures/], ['remove', /Say what to remove/], ['remove everything between 3 and 4', /There is nothing between 3 and 4/], ['remove the one connected to 1', /Nothing is connected to 1/]], refuses());

table('two of the same: one stays, and which one is said', [
  ['delete the duplicates', '4', /Kept drawing 8, with the same name/], ['remove anything thats there twice', '4', /Kept drawing 8/], ['get rid of the extra tool calls', '4', /Kept drawing 8/], ['delete all duplicates except 4', '8', /Kept drawing 4/], ['delete the duplicates but keep the oldest', '8', /Kept drawing 4/],
], (text, gone, said) => { const r = say(text); assert.equal(r.gone, gone, r.said); assert.match(r.said, said); });
test('of two with one name the one that works stays, then the one with the most typed into it', () => {
  assert.equal(say('remove duplicates', { items: FULL }).gone, '5');
  const list = (rows, x) => chart('Groceries', x, 0, { by: 'board', saved: { columns: [{ name: 'Item' }], rows } }); assert.equal(say('remove duplicates', { items: [list([['Milk'], ['Eggs']], 0), list([], 900)] }).gone, '2');
});

table('broken, empty and without a name', [
  ['remove the broken ones', '5'], ['remove everything that isnt working', '5'], ['delete the ones that did not load', '5'], ['remove the broken weather card', '5'], ['remove the empty note', '9'], ['delete the ones without a title', '7 8'], ['delete everything without a name', '7 8'], ['clear everything except things that work', '5'], ['remove the old stuff', '11'], ['remove ended sessions', '11'],
  ['remove the table', '4'], ['remove the picture', '7'], ['remove the box and the circle', '12 13'], ['remove both weathers', '5 6'], ['remove all sessions except the billing one', '11'],
  ['remove the plans frame', '1'], ['remove the plans frame and everything in it', '1 2 3'], ['clear everything in the plans frame', '2 3'], ['empty the plans frame', '2 3'], ['remove the notes in the plans frame', '2'], ['clear everything outside the plans frame', '4 5 6 7 8 9 10 11 12 13 14'],
], goes({ items: FULL }));
table('none of those: the answer says so', [
  ['delete the ones without a title', /has a name/], ['delete untitled cards', /has a name/], ['delete the broken ones', /Nothing on the board has failed to load/], ['delete the ones without data', /Nothing on the board is empty/], ['remove everything in the ideas frame', /nothing in that frame/],
], refuses());
table('a list or a frame is not taken off when it may have to be emptied', [['clear the groceries table', /say "remove 4"/], ['clear the plans frame', /"remove 1" for the frame, or "remove everything in 1"/], ['remove the untitled one', /7 and 8/]], asks({ items: FULL }));
table('names that read like commands', [
  ['remove everything i spent', '1'], ['delete the rest of the week', '2'], ['remove errors by day', '3'], ['remove empty rooms', '4'], ['clear clear sky forecast', '5'], ['remove last week', '6'], ['remove what to keep', '7'], ['remove the copy deck', '8'], ['remove usage', '9'], ['remove ai plan usage', '10'], ['remove sales and costs', '11'], ['remove not working hours', '12'], ['clear sky forecast', ''],
  ['clear everything except the rest of the week', '1 3 4 5 6 7 8 9 10 11 12'], ['clear everything except sales and costs', '1 2 3 4 5 6 7 8 9 10 12'], ['clear everything except my usage', '1 2 3 4 5 6 7 8 11 12'],
], goes({ items: NAMES }));

test('what is not about taking things off leaves everything where it is', () => {
  for (const text of [
    'make a chart that clears everything up', 'draw a chart of everything except weekends', 'make a diagram of how to delete everything', 'draw a picture of a clean slate', 'remind me to clear everything', 'what happens if i clear everything', 'how do i clear everything', 'why did you clear everything',
    'add a note saying clear everything', 'add a note saying clear everything except my usage', 'write a note: delete everything', 'note that we should clear everything', 'add a note saying bye and clear everything',
    'clear the filter', 'clear the search', 'clear selection', 'clear my inbox', 'clear the cache', 'clear the text', 'clear the timer', 'keep going', 'keep it up', 'keep it simple', 'keep an eye on 5', 'keep them together', 'keep everything', 'leave it alone', 'leave me alone', 'keep usage on the left', 'make it clear', 'clean up', 'clean the board',
    'delete the last row of the table', 'delete the first column', 'delete the title', 'delete the title of 4', 'remove the legend', 'remove the numbers', 'remove weekends', 'remove everything from the chart except the title', 'remove everything but the title from 4', 'remove everything except the title from the tool calls chart', 'remove everything in 4', 'remove duplicate rows', 'remove everything after friday', 'delete all emails', 'delete my account', 'delete the last week',
    'keep only the last 7 days', 'remove ada from my twitch list', 'drop 3 next to 4', 'take a look at 3', 'hide the grid', 'kill session 5', 'reset the timer', 'reset 4', 'empty 2', 'delete the scene', 'undo the clear', 'bring everything back',
  ]) { const r = say(text); assert.equal(r.gone, '', `"${text}" took off ${r.gone}: ${r.said}`); assert.ok(r.board.items.arrow, text); }
});

table('what is picked, or was last talked about', [
  ['delete it', '6 7'], ['delete these', '6 7'], ['delete all of them', '6 7'], ['clear all this', '6 7'], ['delete selected', '6 7'], ['delete everything selected', '6 7'], ['delete everything', 'all'], ['keep only these', '1 2 3 4 5 8 9'], ['delete the rest', '1 2 3 4 5 8 9'], ['delete everything except these two', '1 2 3 4 5 8 9'], ['keep these', ''],
], goes({ picked: [6, 7] }));
table('with one drawing picked, its parts are its own', [['clear the chart', '4'], ['remove the title', ''], ['remove the lines', ''], ['remove the last bar', ''], ['remove everything but the title', ''], ['keep only the last 7 days', ''], ['remove notes', '6 7']], goes({ picked: [4] }));
table('after a command about 4', [['remove it', '4'], ['delete everything but that', '1 2 3 5 6 7 8 9'], ['remove everything else', '1 2 3 5 6 7 8 9']], goes({ recent: [4] }));

test('numbers people see stay right within one sentence, and the answer says which changed', () => {
  assert.equal(say('remove 3 and remove 4').gone, '3 4'); assert.equal(say('remove 3, remove 4, remove 5').gone, '3 4 5'); assert.equal(say('remove twitch and remove 4').gone, '2 4'); assert.equal(say('delete the notes and remove 8').gone, '6 7 8');
  const at = (r, n) => r.board.items[[...r.plate].find(([, x]) => x === n)[0]]; const moved = say('remove 3 and move 4 left'); assert.equal(moved.gone, '3'); assert.ok(at(moved, 4).x < 0); assert.equal(at(moved, 5).x, 800);
  assert.equal(at(say('remove everything except 3 and rename 3 to Focus'), 3).title, 'Focus');
  assert.equal(say('remove 3').said, 'Removed drawing 3. 4 to 9 are now 3 to 8.'); assert.equal(say('delete 3 and 4').said, 'Removed 2 items: 3 and 4. 5 to 9 are now 3 to 7. Undo brings them back.'); assert.equal(say('remove 9').said, 'Removed frame 9');
  assert.equal(say('delete the tool calls').said, 'Removed 2 items: 4 and 8. 5 to 7 are now 4 to 6, and 9 is now 7. Undo brings them back.');
  // The numbers in the answer are the ones on the board afterwards.
  const r = say('clear everything except 2 and 6'); assert.match(r.said, /kept 2 and 6\..* 2 is now 1, and 6 is now 2\./); assert.deepEqual(numbered(r.board).map((i) => r.plate.get(i.id)), [2, 6]);
});
test('clear and then something else', () => {
  const notes = (r) => Object.values(r.board.items).filter((i) => i.type === 'note').map((i) => i.text);
  assert.deepEqual(notes(say('clear everything and add a note saying hi')), ['hi']); assert.deepEqual(notes(say('clear everything. add a note saying hello.')), ['hello']);
  const r = say('clear everything except usage and add a note saying hi'); assert.equal(r.left, '1'); assert.deepEqual(notes(r), ['hi']);
  assert.equal(say('clear everything except 1, then give me a clean board').left, '1'); // one wish, not two
  const no = say('clear everything and remove 3'); assert.equal(no.gone, ''); assert.match(no.said, /There is no 3.*Nothing was changed/);
});
test('an empty board, and one with a single thing', () => {
  for (const text of ['clear everything', 'clear everything except usage', 'remove the rest', 'start over', 'keep only 1']) assert.equal(say(text, { items: [] }).said, 'The board is already empty', text);
  assert.match(say('remove 1', { items: [] }).said, /There is no 1 on the board/); const one = { items: [chart('Weather in Paris', 0, 0)] };
  assert.equal(say('clear everything', one).said, 'Cleared everything. Undo brings it back.'); assert.equal(say('remove the card', one).gone, 'all'); assert.equal(say('clear everything except weather', one).said, 'There is nothing else on the board: drawing 1 is all there is.'); assert.equal(say('clear everything except my homework', one).gone, '');
});
