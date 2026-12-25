// Pop-ups: which one is due, in what order, what "Later" means, and that the words are ones a beginner knows.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { foremost } from '../web/js/popup.js';
import { dueInCorner, dueInMiddle, needWords, newsLines, offersOf, startWords, stepsOf, updateWords, welcomeWords } from '../web/js/setup.js';

const NOON = new Date(2026, 11, 25, 12).getTime(); const TODAY = new Date(NOON).toDateString(); const TOMORROW = NOON + 86_400_000;
const claude = (state) => ({ id: 'claude', name: 'Claude', about: 'draws, and reads your apps', needed: true, state, say: '' });
const github = (state) => ({ id: 'github', name: 'GitHub', about: 'shows your pull requests', needed: false, state, say: '' });
const OFF = offersOf({ screen: { there: true, on: false, asking: false, allowed: null }, talk: true });
const middle = (list, more = {}) => dueInMiddle({ ready: true, setup: { list, pop: more.pop || null }, update: { state: 'current' }, offers: OFF, now: NOON, kept: { welcome: 1 }, ...more });

test('one at a time: a question first, then the middle, then the corner, and each in the order it came', () => {
  const note = { name: 'note' }; const first = { name: 'first', modal: true }; const second = { name: 'second', modal: true }; const ask = { name: 'ask', modal: true, front: true }; const again = { name: 'again', modal: true, front: true };
  assert.equal(foremost([]), null); assert.equal(foremost([note]).name, 'note'); assert.equal(foremost([note, first, second]).name, 'first');
  assert.equal(foremost([note, first, second, ask]).name, 'ask'); assert.equal(foremost([first, ask, again]).name, 'again'); assert.equal(foremost([note, second]).name, 'second');
});

test('getting ready opens by itself when something needed is missing', () => {
  for (const state of ['missing', 'signed-out', 'failed', 'working', 'waiting']) assert.deepEqual(middle([claude(state), github('ready')]), { what: 'start' }, state);
  assert.equal(middle([claude('ready'), github('missing')]), null, 'GitHub is not needed');
  assert.equal(middle([claude('checking')]), null, 'nobody knows yet'); assert.equal(middle([claude('missing')], { ready: false }), null, 'the board has not loaded'); assert.equal(middle([]), null);
});
test('getting ready: later means not again today, and not again since the page opened', () => {
  assert.equal(middle([claude('missing')], { kept: { setup: TODAY } }), null);
  assert.deepEqual(middle([claude('missing')], { kept: { setup: TODAY }, now: TOMORROW }), { what: 'start' });
  assert.equal(middle([claude('signed-out')], { visit: { looked: true } }), null, 'signing out in Settings opens nothing');
});
test('what was just asked for goes before everything, once', () => {
  const pop = { id: 'github', at: 7 };
  assert.deepEqual(middle([claude('missing'), github('missing')], { pop }), { what: 'need', id: 'github', asked: true });
  assert.deepEqual(middle([claude('ready'), github('missing')], { pop, kept: { setup: TODAY } }), { what: 'need', id: 'github', asked: true }, 'also after Later');
  assert.equal(middle([claude('ready'), github('missing')], { pop, visit: { pop: 7 } }), null, 'put away'); assert.equal(middle([claude('ready'), github('missing')], { pop: { id: 'github', at: 8 }, visit: { pop: 7 } })?.what, 'need', 'asked once more');
  assert.equal(middle([claude('ready'), github('ready')], { pop }), null); assert.equal(middle([claude('ready')], { pop: { id: 'other', at: 1 } }), null);
});
test('what is under way is shown somewhere, but only once', () => {
  const list = [claude('ready'), github('waiting')];
  assert.deepEqual(middle(list), { what: 'need', id: 'github', asked: false }); assert.equal(middle(list, { inSettings: true }), null, 'the Settings panel shows it'); assert.equal(middle(list, { visit: { left: ['github'] } }), null, 'put away');
});
test('what can be switched on is offered once, after everything needed is there', () => {
  assert.deepEqual(middle([claude('ready')], { kept: {} }), { what: 'welcome' }); assert.equal(middle([claude('ready')]), null, 'once');
  assert.equal(middle([claude('missing')], { kept: { setup: TODAY } }), null, 'first things first'); assert.equal(middle([claude('ready')], { kept: {}, update: { state: 'working' } }), null, 'not while the app is about to close');
  const on = offersOf({ screen: { there: true, on: true, allowed: true }, talk: true, talked: true }); assert.deepEqual(on.map((o) => o.state), ['ready', 'ready']); assert.equal(middle([claude('ready')], { kept: {}, offers: on }), null);
  assert.equal(middle([claude('ready')], { kept: {}, offers: [] }), null, 'in a browser there is nothing to switch on');
});
test('reading apps: what the row says follows what macOS said', () => {
  const state = (screen) => offersOf({ screen: { there: true, ...screen } })[0].state;
  assert.equal(state({ on: false }), 'off'); assert.equal(state({ on: true, asking: true }), 'waiting'); assert.equal(state({ on: true, allowed: false }), 'waiting'); assert.equal(state({ on: true, allowed: null }), 'checking'); assert.equal(state({ on: true, allowed: true }), 'ready');
  assert.deepEqual(offersOf({ screen: { there: false }, talk: false }), []); assert.deepEqual(offersOf({}), []);
});

const update = (state, more = {}) => ({ state, say: '', version: 'v2', news: [], ...more });
const corner = (now, more = {}) => dueInCorner({ ready: true, update: now, now: NOON, ...more });
test('a newer version: later means not again for that version that day', () => {
  assert.equal(corner(update('ready')), 'ready'); const kept = { ready: { version: 'v2', day: TODAY } };
  assert.equal(corner(update('ready'), { kept }), null); assert.equal(corner(update('ready'), { kept, now: TOMORROW }), 'ready'); assert.equal(corner(update('ready', { version: 'v3' }), { kept }), 'ready');
});
test('an update: how far it is, that it failed, and what is new once', () => {
  assert.equal(corner(update('working')), 'working'); assert.equal(corner(update('working'), { visit: { hidden: true } }), null);
  assert.equal(corner(update('failed')), 'failed'); assert.equal(corner(update('failed'), { kept: { ready: { version: 'v2', day: TODAY } } }), 'failed', 'Later on the offer hides no failure'); assert.equal(corner(update('failed'), { kept: { failed: { version: 'v2', day: TODAY } } }), null);
  assert.equal(corner(update('done')), 'done'); assert.equal(corner(update('done'), { kept: { done: { version: 'v2', day: TODAY } }, now: TOMORROW }), null, 'once, not once a day');
  for (const state of ['off', 'current', 'checking']) assert.equal(corner(update(state)), null, state);
  assert.equal(corner(update('ready'), { inSettings: true }), null); assert.equal(corner(update('ready'), { ready: false }), null); assert.equal(corner(undefined), null);
});

test('the steps, in order', () => {
  const states = (item, before) => stepsOf([github('missing'), item], before).map((s) => s.state);
  assert.deepEqual(states(claude('missing')), ['now', 'next']); assert.deepEqual(states(claude('signed-out')), ['done', 'now']); assert.deepEqual(states(claude('waiting')), ['done', 'now']); assert.deepEqual(states(claude('ready')), ['done', 'done']);
  assert.deepEqual(states(claude('working'), { claude: 0 }), ['now', 'next'], 'installing'); assert.deepEqual(states(claude('working'), { claude: 1 }), ['done', 'now'], 'signing in'); assert.deepEqual(states(claude('failed'), { claude: 1 }), ['done', 'now']);
  const failed = (what) => ({ ...claude('failed'), actions: [{ do: what, name: 'Try again', main: true }] }); assert.deepEqual(states(failed('install'), { claude: 1 }), ['now', 'next']); for (const what of ['sign-in', 'check']) assert.deepEqual(states(failed(what)), ['done', 'now'], what);
  const more = stepsOf([claude('ready'), { ...github('missing'), needed: true }]); assert.deepEqual(more.map((s) => s.state), ['done', 'done', 'now']); assert.equal(more[2].title, 'Get GitHub ready');
  assert.match(startWords(stepsOf([claude('missing')])).words[0], /^Two steps/); assert.match(startWords(stepsOf([claude('signed-out')])).words[0], /^One step is left/); assert.equal(startWords(stepsOf([claude('ready')])).title, 'Manifest is ready');
});
test('what is new takes three lines at most, and none is lost without a word', () => {
  assert.deepEqual(newsLines(undefined), []); assert.deepEqual(newsLines([' a ', '', 'b', 'c']), ['a', 'b', 'c']); assert.deepEqual(newsLines(['a', 'b', 'c', 'd']), ['a', 'b', 'And 2 more changes']); assert.equal(newsLines(Array(40).fill('x')).length, 3);
});
test('an update says what the buttons do', () => {
  const names = (u) => updateWords(u).actions.map((a) => a.name);
  assert.deepEqual(names(update('ready')), ['Later', 'Update now']); assert.deepEqual(names(update('working')), ['Hide']); assert.deepEqual(names(update('done')), ['Close']);
  assert.deepEqual(names(update('failed', { details: 'x' })), ['Close', 'Copy what went wrong', 'Try again']); assert.deepEqual(names(update('failed')), ['Close', 'Try again'], 'nothing to copy');
  assert.deepEqual(updateWords(update('working', { step: 2, steps: 5, say: 'Trying it out' })).words, ['Step 2 of 5: Trying it out']); assert.match(updateWords(update('working')).after, /opens again by itself/); assert.deepEqual(updateWords(update('working', { say: 'Starting' })).words, ['Starting']);
});

test('the words are plain', () => {
  const said = [...['missing', 'signed-out', 'failed', 'ready'].flatMap((s) => [needWords(claude(s), true), needWords(github(s), false), startWords(stepsOf([claude(s)]))]), stepsOf([claude('missing')]), welcomeWords(OFF), welcomeWords(OFF.slice(1)),
    OFF, offersOf({ screen: { there: true, on: true, asking: true }, talk: true, talked: true }), ...['ready', 'working', 'failed', 'done'].map((s) => updateWords(update(s, { say: 'It works', step: 1, steps: 5, details: 'x' })))];
  const strings = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(strings) : []); const all = said.flatMap(strings);
  assert.ok(all.length > 60); for (const text of all) { assert.doesNotMatch(text, /\b(?:terminal|CLI|token|repository|command line|npm|install\.sh)\b|undefined|null|!|\.\./i, text); assert.ok(text.length < 170, text); }
});
test('nothing in the session panels tells people to type a command', () => {
  for (const file of ['detail', 'list']) assert.doesNotMatch(readFileSync(new URL(`../web/js/sessions/${file}.js`, import.meta.url), 'utf8'), /in a terminal|resume command/i, file);
  for (const file of ['popup.js', 'setup.js', 'sessions/open.js']) assert.doesNotMatch(readFileSync(new URL(`../web/js/${file}`, import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, ''), /(?<![\w.])(?:alert|confirm|prompt)\(/, file);
});
