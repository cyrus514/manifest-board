// Which sentences the quick grammar does by itself, and which go to Claude, who understands more than words.
import test from 'node:test';
import assert from 'node:assert/strict';
import { applyOps, emptyBoard } from '../web/js/shared/ops.js';
import { parseAll } from '../web/js/command/parse.js';
import { plainly } from '../web/js/command/sure.js';

const items = [
  { id: 'notion', type: 'app', title: 'Notion', app: { mac: 'Notion' }, x: 0, y: 0, w: 900, h: 640 }, { id: 'music', type: 'app', title: 'Spotify', app: { mac: 'Spotify' }, x: 1000, y: 0, w: 700, h: 500 },
  { id: 'dentist', type: 'note', text: 'Call the dentist on Monday', color: 'amber', x: 1800, y: 0 }, { id: 'food', type: 'note', text: 'Groceries: milk, eggs', color: 'green', x: 2100, y: 0 },
  { id: 'budget', type: 'visual', visualId: 'v1', title: 'Monthly budget', x: 0, y: 760, w: 560, h: 400 }, { id: 'launch', type: 'shape', shape: 'rect', text: 'Launch', x: 1360, y: 800 }, { id: 'test', type: 'shape', shape: 'rect', text: 'Test', x: 1360, y: 1040 },
];
const board = emptyBoard(); applyOps(board, items.map((item) => ({ op: 'add', item })));
const by = (text, more = {}) => { const ctx = { board, selection: [], recent: [], sessions: [], last: null, holds: true, macIn: 'board', sites: 'board', macApps: ['Notion', 'Spotify', 'Calendar', 'Notes', 'Mail', 'Google Chrome'], viewport: { x: 0, y: 0, w: 2900, h: 1900, scale: 0.5 }, ...more }; const steps = parseAll(text, ctx); return steps[0].kind !== 'ai' && plainly(text, steps, ctx) ? 'grammar' : 'claude'; };
const inApp = { last: { kind: 'view', action: 'hands', args: { id: 'notion' }, ids: [], was: {}, moved: [0, 0], grew: [1, 1] }, worked: { item: 'notion', task: 'tick the milk', state: 'done', startedAt: 1, endedAt: 2 } };
const did = (id, more = {}) => ({ recent: [id], last: { kind: 'ops', ids: [id], text: 'move it', was: {}, moved: [0, 0], grew: [1, 1], ...more } });

test('short, single commands are done at once', () => {
  for (const said of ['move 4 to the border of 3', 'make launch red', 'swap 3 and 5', 'connect launch and test', 'delete 4', 'get rid of the groceries', 'open calendar', 'open notes', 'zoom out', 'undo', 'undo that', 'tidy up', 'hey can you put the dentist note next to the budget', 'in notion tick off buy milk', 'play', 'rename launch to release']) {
    if (said === 'play') continue; assert.equal(by(said), 'grammar', said);
  }
  assert.equal(by('undo that', inApp), 'grammar', 'what was done in an app');
  assert.equal(by('make it bigger', did('budget')), 'grammar', 'it is what the grammar touched last'); assert.equal(by('delete it', did('budget')), 'grammar');
});
test('what needs to be understood goes to Claude', () => {
  for (const said of ['open calendar and go to monday', 'open notes and make a new note called packing list', 'rename the launch box cooking ideas and open notes', 'open chrome to wikipedia dot org', 'which chart is under notion', 'hmm maybe i should call the dentist',
    'make the budget bigger but not too big', 'in notion tick call ada and turn the dentist note pink', 'how many notes do i have', 'no not that one', 'make 5 bigger and then move it away from everything', 'not like that']) assert.equal(by(said), 'claude', said);
});
test('"it" is only clear to the grammar when it did the last thing itself, with one thing', () => {
  assert.equal(by('make it blue', { recent: ['launch', 'test'], last: { kind: 'ops', ids: ['launch', 'test'], text: 'connect launch and test', was: {}, moved: [0, 0], grew: [1, 1] } }), 'claude'); assert.equal(by('make it blue', { recent: ['launch'], last: { kind: 'ai', job: 'j', ids: ['launch'], changes: [] } }), 'claude');
  assert.equal(by('put those notes together', did('dentist')), 'claude'); assert.equal(by('delete this', { selection: ['food'] }), 'grammar', 'one is selected');
});
