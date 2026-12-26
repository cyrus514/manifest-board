// Talking to the board: when a sentence is over, what it corrects, and that nothing that was heard runs twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyOps, emptyBoard } from '../web/js/shared/ops.js';
import { parseAll } from '../web/js/command/parse.js';
import { PACE, PAUSES, alike, close, continued, corrected, correctionIn, createSentences, ending, hear, isNoise, isOpen, isOver, isRequest, lesson, likeliest, meant, needsDrawing, othersOf, pauseFor, relearned, restOf, sentenceOf, silence, vocabulary } from '../web/js/voice.js';

/** 1 drawing, 2 drawing, 3 note, 4 box, 5 circle, 6 table. */
function board() {
  const b = emptyBoard(); let at = 0; const add = (item) => applyOps(b, [{ op: 'add', item: { createdAt: 1000 + (at += 1), ...item } }]);
  add({ id: 'a', type: 'visual', visualId: 'v1', title: 'AI plan usage', x: 0, y: 0, w: 480, h: 360 }); add({ id: 'b', type: 'visual', visualId: 'v2', title: 'Live on Twitch', x: 600, y: 0, w: 480, h: 360 });
  add({ id: 'c', type: 'note', text: 'Call the bank', x: 0, y: 500 }); add({ id: 'd', type: 'shape', shape: 'rect', text: 'API', x: 300, y: 500 }); add({ id: 'e', type: 'shape', shape: 'ellipse', text: 'Queue', x: 600, y: 500 });
  add({ id: 'f', type: 'visual', visualId: 'v3', title: 'Groceries', x: 1200, y: 0, w: 480, h: 360 }); add({ id: 'sc', type: 'scene', title: 'Launch plan', x: 0, y: 0, w: 900, h: 600 });
  return b;
}
const read = (text) => parseAll(text, { board: board(), selection: [], recent: ['c'], sessions: [], viewport: { x: 0, y: 0, w: 1440, h: 900, scale: 1 } });
const table = (name, rows, check) => { for (const [text, ...want] of rows) test(`${name}: ${text || 'nothing'}`, () => check(text, ...want)); };

table('stops in the middle', [
  ['connect 3 to', true], ['move the', true], ['connect 3 to 5 and', true], ['add a note saying', true], ['make a table with', true], ['um', true], ['move it to the left, um', true], ['connect 3 to 9 no wait', true], ['make one', true], ['connect 3', true], ['okay move the note 3', true],
  ['connect 3 to 5', false], ['zoom out', false], ['zoom in', false], ['what is this connected to', false], ['who is this from', false], ['undo that', false], ['make 3 bigger', false], ['remove 3', false], ['make a chart', false],
], (text, want) => assert.equal(isOpen(text), want));
table('a number that was written as a small word', [
  ['remove to', 'remove 2'], ['okay delete for', 'okay delete 4'], ['remove won', 'remove 1'], ['connect three to', 'connect three to'], ['move to', 'move to'], ['add a note saying what to remove for', 'add a note saying what to remove for'], ['draw a chart for me', 'draw a chart for me'],
], (text, want) => assert.equal(alike(text, read), want));

table('the pause after', [
  ['zoom out', 'quick'], ['connect 3 to 5', 'quick'], ['undo', 'quick'], ['tidy up', 'quick'], ['stop listening', 'quick'], ['never mind', 'quick'], ['remove 3', 'usual'],
  ['connect 3 to', 'unsure'], ['connect', 'unsure'], ['move the', 'unsure'], ['clear everything', 'careful'], ['add a note', 'careful'], ['add a note saying call Sam', 'careful'], ['draw a chart of my tool calls by day', 'careful'], ['connect 3 to 99', 'careful'],
], (text, want) => assert.equal(pauseFor(text, read), PACE[want]));
test('a pause is over when the words and the room are still, and a noisy room does not hold it up for ever', () => {
  assert.equal(isOver({ wait: 600, still: 599, quiet: 5000 }), false); assert.equal(isOver({ wait: 600, still: 600, quiet: 600 }), true);
  assert.equal(isOver({ wait: 600, still: 700, quiet: 50 }), false, 'somebody is still talking'); assert.equal(isOver({ wait: 600, still: 1200, quiet: 0 }), true);
});

table('what is left after the words that were used', [
  ['connect 3 to 5', 'connect three to five', ''], ['Connect 3 to 5.', 'connect 3 to 5', ''], ['connect 3 to 5 and zoom out', 'connect three to five', 'and zoom out'], ['connect 3 to 5', 'connect 3 to 9', ''], ['zoom to 23 now', 'zoom to twenty three', 'now'],
  ['undo undo', 'undo', 'undo'], ['zoom out', '', 'zoom out'], ['tidy up', 'connect 3 to 5', null], ['connect 3', 'connect 3 to 5', null],
], (text, used, want) => assert.equal(restOf(text, used), want));

const play = (...events) => events.reduce((ear, e) => (e === 'close' ? close(ear) : hear(ear, { gap: 0, ...e })), silence());
test('words that come again in the last result are not used twice', () => {
  const ear = play({ run: 1, text: 'connect three' }, { run: 1, text: 'connect three to five' }, 'close', { run: 1, text: 'Connect 3 to 5', final: true }); assert.equal(sentenceOf(ear), '');
  assert.equal(sentenceOf(hear(ear, { run: 2, text: 'zoom out' })), 'zoom out');
  assert.equal(sentenceOf(play({ run: 1, text: 'undo' }, 'close', { run: 1, text: 'undue', final: true, gap: 900 })), '', 'heard otherwise at last, and still the same word');
});
test('a sentence that lies in two runs is one sentence, in the order it was said', () => {
  assert.equal(sentenceOf(play({ run: 1, text: 'connect 3' }, { run: 2, text: '5' }, { run: 1, text: 'connect 3 to', final: true })), 'connect 3 to 5');
  assert.equal(sentenceOf(play({ run: 1, text: 'zoom out' }, 'close', { run: 1, text: 'zoom out and connect', final: true }, { run: 2, text: '3 to 5' })), 'and connect 3 to 5', 'the word that was said during the cut is kept');
});
test('macOS starts its text anew after a pause: the words before are kept, and a second guess is not taken for new words', () => {
  assert.equal(sentenceOf(play({ run: 1, text: 'connect 3 to' }, { run: 1, text: '5', gap: 1500 })), 'connect 3 to 5');
  assert.equal(sentenceOf(play({ run: 1, text: 'connect 3 to' }, { run: 1, text: '5', gap: 1500 }, { run: 1, text: 'connect 3 to 5', final: true, gap: 300 })), 'connect 3 to 5');
  assert.equal(sentenceOf(play({ run: 1, text: 'connect 3 to 5' }, { run: 1, text: 'connect 3', gap: 1500 })), 'connect 3');
  assert.equal(sentenceOf(play({ run: 1, text: 'clear' }, { run: 1, text: 'here is everything', gap: 200 })), 'here is everything');
  assert.equal(sentenceOf(play({ run: 1, text: 'zoom out' }, { run: 1, text: '', final: true })), 'zoom out', 'an empty last result takes nothing away');
});
test('results of a run that is long over change nothing', () => {
  const ear = play({ run: 4, text: 'zoom out', final: true }, 'close'); assert.equal(ear.past, 4); assert.equal(hear(ear, { run: 3, text: 'clear everything' }), ear);
});

table('about the talking itself', [
  ['stop listening', 'off', ''], ['Okay, stop listening please.', 'off', ''], ["that's all", 'off', ''], ['turn off the microphone', 'off', ''], ['connect 3 to 5 and then stop listening', 'off', 'connect 3 to 5'],
  ['never mind', 'drop', ''], ['oh never mind', 'drop', ''], ['cancel that', 'drop', ''], ['scratch that', 'drop', ''], ['remove everything, no, never mind', 'drop', 'remove everything'],
  ['add a note saying never mind', null], ['add a note called stop listening', null], ['undo that', null], ['stop', null], ['show what I missed', null],
], (text, what, before) => { const end = ending(text); assert.equal(end?.what ?? null, what); if (what) assert.equal(end.before, before); });
table('only noise', [['okay', true], ['um, thanks', true], ['yeah okay great', true], ['no', true], ['undo', false], ['okay zoom out', false], ['twitch', false]], (text, want) => assert.equal(isNoise(text), want));

table('a correction', [
  ['no, I meant 4', '4', ''], ['No I meant four.', 'four', ''], ['sorry, 4', '4', ''], ['oh wait, the red one', 'the red one', ''], ['I said 4, not 5', '4', '5'], ['not 5 but 4', '4', '5', false], ['no connect 3 to 4', 'connect 3 to 4', ''], ["no, that's wrong", '', ''], ["that's not what I meant", '', ''],
  ['okay so draw a chart', null], ['actually draw a chart of my week', null], ['zoom out', null], ['well done', null],
], (text, words, not, sure) => { const found = correctionIn(text); if (sure === false) return; assert.equal(found?.words ?? null, words); if (found) assert.equal(found.not, not); });
table('meant', [
  ['connect 3 to 5', '4', '', 'connect 3 to 4'], ['connect 3 to 5', 'four', '', 'connect 3 to 4'], ['connect 3 to 5', 'for', '', 'connect 3 to 4'], ['connect 3 to 5', '4 to 6', '', 'connect 4 to 6'], ['connect 3 to 5', '4', '3', 'connect 4 to 5'],
  ['make 3 red', 'blue', '', 'make 3 blue'], ['move 3 to the left', 'right', '', 'move 3 to the right'], ['move 3 to the left', 'to the right', '', 'move 3 to the right'], ['make 3 bigger', 'smaller', '', 'make 3 smaller'], ['remove 3', 'number 4', '', 'remove 4'],
  ['zoom to twitch', 'the usage', '', 'zoom to the usage'], ['make 3 bigger', 'twitch', '', 'make twitch bigger'], ['add a note saying call Sam', 'call Tom', '', 'add a note saying call Tom'], ['add a note saying call Sam', 'Tom', '', 'add a note saying call Tom'], ['add a note saying buy 5 apples', '6 apples', '', 'add a note saying buy 6 apples'],
  ['zoom out', 'purple elephants', '', null],
], (before, words, not, want) => assert.equal(corrected(before, { words, not }, read), want));
table('put right in the same breath', [
  ['make 3 red no blue', 'make 3 blue'], ['make 3 red, no wait, blue', 'make 3 blue'], ['connect 3 to 5 scratch that zoom out', 'zoom out'], ['add a note saying call Sam no wait call Tom', 'add a note saying call Tom'], ['move 3 left no wait right', 'move 3 right'],
  ['add a note saying no sugar', 'add a note saying no sugar'], ['connect 3 to 5', 'connect 3 to 5'], ['on zoom out', 'zoom out'], ['draw a chart with no labels', 'draw a chart with no labels'],
], (text, want) => assert.equal(meant(text, read), want));
table('goes on after a pause that was too long', [
  ['clear everything', 'except my usage', 'clear everything except my usage'], ['add a note', 'saying call Sam', 'add a note saying call Sam'], ['remove 3', 'and 4', 'remove 3 and 4'], ['connect 3 to 5', 'in red', 'connect 3 to 5 in red'], ['clear everything', 'but keep my usage', 'clear everything but keep my usage'],
  ['connect 3 to 5', 'and zoom out', null], ['connect 3 to 5', 'zoom out', null], ['remove 3', 'and draw a chart of my week', null], ['zoom out', 'and what is the weather in Paris', null],
], (before, text, want) => assert.equal(continued(before, text, read), want));
test('a drawing that has just begun takes what still belongs to it', () => { assert.equal(continued('draw a chart of my sessions', 'by project', read, true), 'draw a chart of my sessions by project'); assert.equal(continued('draw a chart of my sessions', 'by project', read), null); });
table('waits for the drawing', [['make it bigger', true], ['turn that into a table', true], ['put the new one next to 3', true], ['connect 3 to 5', false], ['zoom out', false], ['undo that', false], ['tidy up', false]], (text, want) => assert.equal(needsDrawing(text), want));
table('a request', [['draw a chart of my week', true], ['and what is the weather in Paris', true], ['the red one', false], ['4', false]], (text, want) => assert.equal(isRequest(text), want));

test('the names on the board are passed on, and stay here when the sound goes to Apple', () => {
  const b = board(); const words = vocabulary({ board: b, sources: [{ name: 'Notion' }] });
  for (const name of ['Live on Twitch', 'Groceries', 'Launch plan', 'Notion', 'undo that', 'Call the bank']) assert.ok(words.includes(name), name); assert.ok(words.length <= 100);
  assert.ok(!vocabulary({ board: b, sources: [{ name: 'Notion' }], away: true }).some((w) => /Groceries|Notion|bank/.test(w)));
});

/* ---- Whole conversations, on a clock of their own ---- */
/** Somebody talks: [when, words] is a new look at the current run, 'final' its last one. Follows `cut` as the Mac does: a new run starts, and the old one hands in its last result 250 ms later. */
function converse(script, { lead = '', until = 20000, ends = {} } = {}) {
  const talking = createSentences({ read, lead: () => lead }); const out = []; const queue = script.map(([at, text, more]) => ({ at, text, ...more })); let run = 1; const texts = {}; talking.begin(0);
  const cut = (at) => { const old = run; run += 1; if (texts[old]) queue.push({ at: at + 250, run: old, text: ends[texts[old]] || texts[old], final: true }); };
  for (let at = 0; at <= until; at += 50) {
    for (const e of queue.filter((q) => !q.done && q.at <= at)) { e.done = true; const id = e.run || run; if (e.level !== undefined) { talking.level(e.level, at); continue; } texts[id] = e.text; talking.heard({ run: id, text: e.text, final: Boolean(e.final) }, at); }
    const what = talking.look(at); if (!what) continue; if ('cut' in what) cut(at); else if (what.over || what.aside) { out.push([what.over || `(${what.aside})`, at]); if (talking.take()) cut(at); }
  }
  return out;
}
test('several commands in a row, each once and soon after its last word', () => {
  const out = converse([[300, 'connect'], [500, 'connect three'], [700, 'connect three to'], [900, 'connect three to five'], [2300, 'zoom'], [2500, 'zoom out'], [4200, 'tidy'], [4350, 'tidy up']], { ends: { 'connect three to five': 'Connect 3 to 5' } });
  assert.deepEqual(out.map(([t]) => t), ['Connect 3 to 5', 'zoom out', 'tidy up']); assert.ok(out[0][1] - 900 <= PACE.quick + PACE.grace, `${out[0][1] - 900} ms after the last word`);
});
test('the last word of the Mac is waited for, but not for long', () => {
  const slow = [[200, 'connect three to nine']]; assert.deepEqual(converse(slow, { ends: { 'connect three to nine': 'connect 3 to 5' } }).map(([t]) => t), ['connect 3 to 5']);
  const talking = createSentences({ read }); talking.begin(0); talking.heard({ run: 1, text: 'zoom out' }, 100); assert.deepEqual(talking.look(100 + PACE.quick - PACE.ahead), { cut: 1 });
  assert.equal(talking.look(100 + PACE.quick), null); assert.deepEqual(talking.look(100 + PACE.quick + PACE.grace), { over: 'zoom out' }); assert.equal(talking.take(), false, 'it was asked already');
  talking.heard({ run: 1, text: 'Zoom out.', final: true }, 1500); assert.equal(talking.said, '', 'too late, and not run again');
});
test('a pause to think does not cut a sentence in two', () => {
  assert.deepEqual(converse([[200, 'connect 3 to'], [2300, 'connect 3 to 5']]).map(([t]) => t), ['connect 3 to 5']);
  assert.deepEqual(converse([[200, 'connect 3 to'], [2300, '5']]).map(([t]) => t), ['connect 3 to 5'], 'also when macOS starts its text anew');
  assert.deepEqual(converse([[200, 'add a note saying'], [2000, 'add a note saying call'], [2200, 'add a note saying call Sam']]).map(([t]) => t), ['add a note saying call Sam']);
});
test('a sentence that never ends is put aside, not run', () => { const out = converse([[200, 'move the']]); assert.equal(out.length, 1); assert.equal(out[0][0], '(move the)'); assert.ok(out[0][1] > PACE.give); });
test('while somebody is still talking the sentence is not over, although no new word has come yet', () => {
  const loud = Array.from({ length: 8 }, (_, i) => [300 + i * 100, '', { level: 0.7 }]); const out = converse([[0, '', { level: 0.2 }], [300, 'zoom'], [350, 'zoom out'], ...loud, [1150, 'zoom out and tidy up']]);
  assert.deepEqual(out.map(([t]) => t), ['zoom out and tidy up']);
});
test('"Change 3:" in the bar is the beginning of what is said', () => assert.deepEqual(converse([[200, 'make it blue']], { lead: 'Change 3:' }).map(([t]) => t), ['Change 3: make it blue']));

/* ---- What it could have been as well ---- */
test('other hearings are kept with their run, whole and without what was used', () => {
  assert.deepEqual(othersOf(play({ run: 1, text: 'connect tree to fire', others: ['connect 3 to 5', 'Connect tree to fire.', 'connect the tree to fire'] })), ['connect 3 to 5', 'connect the tree to fire'], 'the same words again are not another hearing');
  assert.deepEqual(othersOf(play({ run: 1, text: 'connect tree' }, { run: 2, text: 'to 5' }, { run: 1, text: 'connect tree', others: ['connect 3'], final: true })), ['connect 3 to 5'], 'with the rest of the sentence behind it');
  assert.deepEqual(othersOf(play({ run: 1, text: 'zoom out' }, 'close', { run: 1, text: 'zoom out', others: ['zoom about'], final: true })), [], 'nothing of a sentence that is over');
});
test('the hearing that makes sense here is taken', () => {
  const pick = (text, ...others) => likeliest(text, others, read);
  assert.equal(pick('connect the tree wo fire', 'connect the tree to a fire', 'connect 3 to 5', 'connect 3 to 9'), 'connect 3 to 5');
  assert.equal(pick('connect 3 to 5', 'connect 3 to 9'), 'connect 3 to 5', 'what is clear stays');
  assert.equal(pick('add a note saying zoom oud', 'zoom out'), 'add a note saying zoom oud', 'the words of a note are theirs');
  assert.equal(pick('draw the life of a star', 'draw the life of a stair'), 'draw the life of a star', 'nothing fits, so the first one goes to Claude');
  assert.equal(pick('stop listening', 'zoom out'), 'stop listening');
  assert.equal(pick('connect 3 to', 'zoom out'), 'connect 3 to', 'it is not over yet');
});
test('nothing is taken off because of a second hearing alone', () => {
  const pick = (text, ...others) => likeliest(text, others, read);
  assert.equal(pick('the moo free now', 'remove 3'), 'the moo free now'); assert.equal(pick('the moo free now', 'remove 3', 'zoom out'), 'zoom out');
  assert.equal(pick('remove the tee', 'remove 3'), 'remove 3', 'they did want something gone, and only one thing fits'); assert.equal(pick('remove the tee', 'remove 3', 'remove 5'), 'remove the tee', 'two different things fit');
});
test('with a second look the sentence waits for it, and is over at once when it is there', () => {
  const talk = () => { const t = createSentences({ read, twice: () => true }); t.begin(0); t.heard({ run: 1, text: 'connect tree to fire' }, 100); let at = 100; while (!t.look(at)?.cut) at += 50; return { t, at }; };
  const one = talk(); assert.equal(one.t.look(one.at + 1000), null, 'still waiting'); one.t.heard({ run: 1, text: 'Connect three to five please', final: true, others: ['connect 3 to 9'] }, one.at + 1000);
  assert.deepEqual(one.t.look(one.at + 1050), { over: 'Connect three to five please', others: ['connect 3 to 9'] }, 'a longer hearing starts no new pause');
  const two = talk(); let late = two.at; while (!two.t.look(late)?.over && late < 9000) late += 50; assert.ok(late - two.at > 1000 && late - two.at < 2400, `${late - two.at} ms, and then without it`);
});
test('how long it waits is their choice, and it knows when a sentence began', () => {
  const over = (stretch, text = 'zoom out') => { const t = createSentences({ read, stretch: () => stretch }); t.begin(0); t.heard({ run: 1, text }, 100); t.heard({ run: 1, text, final: true }, 200); let at = 200; while (!t.look(at)?.over && at < 20000) at += 50; assert.equal(t.began, 100); return at - 100; };
  assert.ok(PAUSES.short < PAUSES.normal && PAUSES.normal < PAUSES.long); assert.ok(over(PAUSES.normal) >= PACE.quick * 1.5, 'time for a breath'); assert.ok(over(PAUSES.long) > over(PAUSES.normal) + 400); assert.ok(over(PAUSES.long, 'draw a chart of my tool calls by day') < 5000);
});
test('the names of their apps are known beforehand', () => { assert.ok(vocabulary({ board: board(), macApps: ['Notion', 'zoom.us'] }).includes('Notion')); assert.ok(!vocabulary({ board: board(), macApps: ['Notion'], away: true }).includes('Notion'), 'nothing of theirs goes to Apple'); });
test('"you keep cutting me off" makes the pause longer', () => {
  for (const said of ['you keep cutting me off', 'stop cutting me off', "don't cut me off", 'you cut me off', 'let me finish', 'wait longer', 'wait a bit longer before you answer', 'stop interrupting me', "wait until I'm done talking"]) assert.deepEqual(read(said)[0].args, { by: 1 }, said);
  for (const said of ['answer faster', "don't wait so long", 'you take too long to answer']) assert.deepEqual(read(said)[0].args, { by: -1 }, said); assert.notEqual(read('make 3 longer')[0].action, 'pause');
});
test('what a person puts right by hand is learned, and only that', () => {
  assert.deepEqual(lesson('move the budge it note next to 7', 'move the budget note next to 7'), { from: 'budge it', to: 'budget' }); assert.deepEqual(lesson('Moof eight to the left', 'move eight to the left'), { from: 'moof', to: 'move' });
  for (const [was, now] of [['connect 3 to 5', 'connect 3 to 7'], ['make 4 red', 'make 4 blue'], ['zoom out', 'draw a chart of my week'], ['zoom out', 'zoom out'], ['zoom out', 'zoom out and tidy up']]) assert.equal(lesson(was, now), null, `${was} / ${now}`);
  const all = [{ from: 'budge it', to: 'budget' }]; assert.equal(relearned('Put the budge it note next to seven', all), 'put the budget note next to 7'); assert.equal(relearned('budge items', all), null, 'whole words only');
  assert.ok(vocabulary({ board: { items: {}, order: [] }, learned: all }).includes('budget'));
});

/* ---- The Mac side, which cannot run here ---- */
const swift = (name) => readFileSync(new URL(`../app/${name}`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '');
test('only the board\'s own page can use the microphone', () => {
  const voice = swift('Voice.swift'); const handler = voice.match(/func userContentController\([^]*?\n {4}}/)[0];
  assert.match(handler.split('\n')[1], /^\s*guard fromBoard\(message\)/, 'nothing happens before the sender is known');
  const from = voice.match(/func fromBoard\([^]*?\n {4}}/)[0]; for (const part of [/frame\.isMainFrame/, /message\.webView === web/, /origin\.port == port/, /"localhost"/]) assert.match(from, part);
  assert.equal(voice.match(/WKUserScript|addScriptMessageHandler|\.add\(self, name:/g).length, 1);
  assert.match(swift('Manifest.swift'), /requestMediaCapturePermissionFor[^]*?decisionHandler\(\.deny\)/, 'and no page gets it from WebKit');
});
test('only the players of videos and their own places load from outside, and only the board\'s page for a video or a player can ask for them', () => {
  const app = swift('Manifest.swift'); const list = (name) => [...app.match(new RegExp(`let ${name} = \\[([^\\]]*)\\]`))[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]); const [players, places] = [list('players'), list('playerFiles')];
  assert.ok(app.includes(String.raw`\"^https://([^:/@]+[.])?" + host.replacingOccurrences(of: ".", with: "[.]") + "/\"`), 'the rule tested below is the one the app uses');
  const loads = (url) => places.some((host) => new RegExp(`^https://([^:/@]+[.])?${host.replaceAll('.', '[.]')}/`, 'i').test(url));
  for (const host of players) assert.ok(loads(`https://${host}/embed/x`), host); assert.ok(loads('https://rr4---sn-abc.googlevideo.com/videoplayback?x'));
  for (const url of ['http://www.youtube-nocookie.com/', 'https://evil.example/www.youtube-nocookie.com/', 'https://youtube.com.evil.example/', 'https://notyoutube.com/', 'https://a@youtube.com:1/', 'https://mail.google.com/']) assert.ok(!loads(url), url);
  assert.match(app, /let frame = action\.targetFrame, !frame\.isMainFrame, action\.navigationType != \.linkActivated, mayPlay\(url, from: action\.sourceFrame\)/); const may = app.match(/func mayPlay\([^]*?\n {4}}/)[0];
  for (const part of [/guard isPlayer\(url\) else { return false }/, /guard isBoard\(frame\),/, /isBoard\(page\) && page\.path\.hasPrefix\("\/video\/"\) && page\.path\.hasSuffix\("\/player"\)/]) assert.match(may, part);
  assert.match(app, /func isBoard\(_ frame: WKFrameInfo\)[^\n]*== "http"[^\n]*"localhost"[^\n]*from\.port == port/, 'a drawing has no address, so it is never the board');
  const video = readFileSync(new URL('../server/video.mjs', import.meta.url), 'utf8'); for (const [, host] of video.match(/const HOST = {[^}]*}/)[0].matchAll(/https:\/\/([^']+)'/g)) assert.ok(players.includes(host), `the app knows the player at ${host}`);
});
test('the sound stays on the Mac unless the person chose otherwise', () => {
  const voice = swift('Voice.swift'); assert.match(voice, /requiresOnDeviceRecognition = !away/); assert.equal(voice.match(/requiresOnDeviceRecognition/g).length, 1);
  assert.match(voice, /away = \(own == nil\)/); assert.match(voice, /let other = away \? /); assert.doesNotMatch(voice, /URLSession|FileManager|AVAudioFile|\.write\(/);
  const page = readFileSync(new URL('../web/js/voice.js', import.meta.url), 'utf8'); assert.doesNotMatch(page, /SpeechRecognition\(|getUserMedia|MediaRecorder/);
});
test('the app says why it wants to listen, and is built from both files', () => {
  const make = readFileSync(new URL('../scripts/make-app.sh', import.meta.url), 'utf8');
  for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription']) assert.match(make, new RegExp(`<key>${key}</key><string>[^<]{40,}</string>`));
  assert.match(make, /cp app\/Manifest\.swift "\$BUILD\/main\.swift"/); assert.match(make, /swiftc [^\n]*"\$BUILD\/main\.swift" app\/Voice\.swift/);
  // Loose lines may only stand in main.swift.
  for (const line of swift('Voice.swift').split('\n')) if (/^\S/.test(line)) assert.match(line, /^(?:import |@MainActor|(?:private )?(?:final )?(?:class|func|let) |}|\/\/\/)/, line);
});
