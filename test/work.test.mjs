// What a session did, as a record and as steps. Every request here is made up. Never paste lines from a real session into this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { actionOf, checkSteps, digest, gist, helperNotice, hide, outcomeOf, plainStep, requestsOf, work } from '../server/work.mjs';

const T = 1_800_000_000_000; const SECOND = 1000;
const session = (id = 's1', title = 'Garden site') => ({ id, title });
/** Three requests: one finished, one that failed on the way, one still going. */
function record() {
  const s = { turns: [] };
  work.request(s, { at: T, who: 'you', ask: 'Put the opening hours on the site' });
  work.said(s, T + SECOND, 'I will look at the page first.', false);
  work.did(s, T + 2 * SECOND, 'Read', { file_path: '/site/index.html' });
  work.did(s, T + 3 * SECOND, 'Edit', { file_path: '/site/index.html' }); work.edited(s, '/site/index.html');
  work.said(s, T + 4 * SECOND, 'The opening hours are on the **front page**.', true);
  work.request(s, { at: T + 60 * SECOND, who: 'you', ask: 'Publish it' });
  work.did(s, T + 61 * SECOND, 'Bash', { command: 'publish', description: 'Publish the site' });
  work.failed(s, T + 62 * SECOND, 'Bash: the server refused the login');
  work.said(s, T + 63 * SECOND, 'It is not published: the server refused the login.', true);
  work.request(s, { at: T + 120 * SECOND, who: 'you', ask: 'Try again' });
  work.said(s, T + 121 * SECOND, 'Trying once more.', false);
  return s;
}
const rowsOf = (s, live = true, of = session()) => s.turns.map((turn, i) => ({ turn, n: i + 1, session: of, live: live && i === s.turns.length - 1 }));

test('keys and passwords never leave the session', () => {
  const key = `sk-${'a1'.repeat(14)}`; const git = `gh${'p'}_${'b2'.repeat(14)}`;
  for (const text of [`use ${key} here`, `token: ${git}`, 'password: correct-horse', 'my pin is 4821', 'https://ada:hunter22@example.com/x']) { const out = hide(text); assert.match(out, /\[hidden\]/); assert.doesNotMatch(out, /a1a1|b2b2|horse|4821|hunter22/); }
  for (const text of ['The password is not needed', 'Token use was high today', 'It opens at 9:30']) assert.equal(hide(text), text);
});

test('a request keeps what was asked, what was done, and how it ended', () => {
  const [one, two, three] = requestsOf(rowsOf(record()));
  assert.deepEqual([one.asked, one.outcome, one.reply, one.from], ['Put the opening hours on the site', 'done', 'The opening hours are on the front page.', 'you']);
  assert.deepEqual(one.files, [{ name: 'index.html', edits: 1 }]); assert.equal(one.calls, 2);
  assert.deepEqual(one.moments.map((m) => m.kind), ['Claude said', 'Changed', 'Claude said'], 'only looking at a file is no moment');
  assert.deepEqual([two.failed, two.moments.find((m) => m.kind === 'Did not work').text], [1, 'the server refused the login']);
  assert.equal(three.outcome, 'working'); assert.equal(requestsOf(rowsOf(record(), false))[2].outcome, 'unclear', 'a session that is gone left this open');
});

test('stopped, cut off and written over are told apart', () => {
  const s = { turns: [] };
  work.request(s, { at: T, who: 'you', ask: 'a' }); work.stopped(s, T + SECOND);
  work.request(s, { at: T + 2 * SECOND, who: 'you', ask: 'b' }); work.did(s, T + 3 * SECOND, 'Bash', { command: 'x' });
  work.request(s, { at: T + 4 * SECOND, who: 'you', ask: 'c' }); work.broke(s, T + 5 * SECOND, 'You have reached your usage limit');
  assert.deepEqual(s.turns.map((t) => outcomeOf(t, false)), ['stopped', 'joined', 'failed']);
  work.said(s, T + 90 * SECOND, 'Back again. It is ready.', true); assert.equal(outcomeOf(s.turns[2], false), 'done', 'it went on after the limit');
  assert.ok(s.turns[2].log.some((m) => m.k === 'failed'), 'and the break is still on record');
});

test('a helper that reports back is part of the request it was sent for', () => {
  assert.equal(helperNotice('Put a button here'), null);
  assert.match(helperNotice('Delegated task node:12 (Check the colours) in child thread t9 [completed]: They all pass.'), /^Check the colours: completed\. They all pass\.$/);
  const s = record(); const before = s.turns.length; work.helper(s, T + 125 * SECOND, 'Check the colours: completed'); assert.equal(s.turns.length, before);
});

test('an action is said in plain words, and looking at things is left out', () => {
  assert.equal(actionOf('Read', { file_path: '/a' }), null); assert.equal(actionOf('mcp__notes__list_pages', {}), null);
  assert.deepEqual(actionOf('Write', { file_path: '/site/a b.css' }), { k: 'edit', t: 'a b.css' }); assert.deepEqual(actionOf('Bash', { command: 'make' }), { k: 'run', t: 'make' });
  assert.deepEqual(actionOf('mcp__notes__create_page', { title: 'Plan' }), { k: 'app', t: 'Create page: Plan' }); assert.deepEqual(actionOf('WebFetch', { url: 'https://example.com/a?token=1' }), { k: 'web', t: 'example.com/a' });
});

test('a step rests on the record, and its times come from there', () => {
  const rows = rowsOf(record());
  const { steps, needs } = checkSteps({ needs: 'Give the login for the server.', steps: [
    { title: 'Tried to publish the site', outcome: 'failed', detail: 'The server refused the login.', proof: ['2.2'], from: '1999' },
    { title: 'Added the opening hours', outcome: 'done', detail: 'They are on the front page.', proof: ['1'] },
    { title: 'Won an award', outcome: 'done', proof: ['9', '1.99', 'x'] }, { title: 'Moved house', outcome: 'done' }, { title: 'Did a thing', outcome: 'brilliant', proof: ['1'] },
  ] }, rows);
  assert.deepEqual(steps.map((s) => [s.title, s.outcome]), [['Added the opening hours', 'done'], ['Did a thing', 'unclear'], ['Tried to publish the site', 'failed']], 'in order of time, without what nothing proves');
  assert.equal(steps[2].from, T + 62 * SECOND); assert.equal(steps[2].proof.at(-1).kind, 'Did not work'); assert.equal(needs, 'Give the login for the server.');
  assert.deepEqual(checkSteps('nonsense', rows), { steps: [], needs: null });
});

test('without Claude the steps are the person\'s own words, and say so', () => {
  const step = plainStep(requestsOf(rowsOf(record()))[0]);
  assert.deepEqual([step.title, step.outcome, step.worded, step.requests], ['Put the opening hours on the site', 'done', false, [1]]);
  assert.equal(gist('# Done\n- a list\nIt is live now. ' + 'And more. '.repeat(60), 60), 'It is live now. And more. And more. And more. And more.');
});

test('the record given to Claude fits, and drops the oldest first', () => {
  const s = { turns: [] }; for (let i = 0; i < 300; i += 1) { work.request(s, { at: T + i * SECOND, who: 'you', ask: `Request ${i} ${'word '.repeat(60)}` }); work.said(s, T + i * SECOND + 1, `Answer ${i} ${'word '.repeat(100)}`, true); }
  const text = digest(rowsOf(s), { limit: 20_000 }); assert.ok(text.length < 21_000, String(text.length)); assert.match(text, /earlier requests are left out/); assert.match(text, /\[300\]/); assert.doesNotMatch(text, /\[1\] /);
  assert.match(digest(rowsOf(record())), /\[2\.2\] DID NOT WORK: the server refused the login/);
});
