// Who is live on Twitch: reading a channel page, and asking for it from a drawing. Nothing here goes online.
import test from 'node:test';
import assert from 'node:assert/strict';
import { channelsIn, readChannel, whoIsLive } from '../server/twitch.mjs';
import { cleanFeed } from '../server/feeds.mjs';
import { applyOps, asksOut, emptyBoard, isBlank } from '../web/js/shared/ops.js';
import { parse } from '../web/js/command/parse.js';

const page = ({ title, live, image = 'https://static-cdn.jtvnw.net/jtv_user_pictures/ab-profile_image-300x300.png' }) => `<html><head><title>${title}</title><script type="application/ld+json">${JSON.stringify({ '@graph': [{ '@type': 'ProfilePage', mainEntity: { name: 'Ada', image } }, ...(live ? [{ '@type': 'VideoObject', description: 'Building a robot', publication: { isLiveBroadcast: true, startDate: '2026-12-24T12:00:00Z' } }] : [])] })}</script></head></html>`;

test('names come out of whatever was typed or pasted', () => {
  assert.deepEqual(channelsIn('Ada, @bob_2 and https://www.twitch.tv/Cleo?x=1  ada, <script>, a'), ['ada', 'bob_2', 'cleo']);
  assert.equal(channelsIn(Array.from({ length: 40 }, (_, i) => `name${i}`).join(' ')).length, 20);
});
test('a channel page says live, offline or not there, and a page that says nothing stays unknown', () => {
  const live = readChannel('ada', page({ title: 'Ada - Live on Twitch', live: true })); assert.deepEqual([live.shown, live.live, live.title, live.since, live.found], ['Ada', true, 'Building a robot', Date.parse('2026-12-24T12:00:00Z'), true]); assert.match(live.logo, /70x70\.png$/);
  assert.deepEqual([false, true], [readChannel('ada', page({ title: 'Ada - Twitch' })).live, readChannel('ada', page({ title: 'Ada - Twitch' })).found]);
  assert.equal(readChannel('nobody', '<title>Twitch</title>').found, false); assert.equal(readChannel('ada', '').live, null);
  assert.equal(readChannel('ada', page({ title: 'Ada - Twitch', image: 'https://evil.example/a.png' })).logo, null);
});
test('live ones come first with their logos, and one that fails does not spoil the rest', async () => {
  const seen = []; const fetcher = async (url) => { seen.push(url); if (url.includes('jtvnw')) return new Response(new Uint8Array(20), { headers: { 'content-type': 'image/png' } }); if (url.endsWith('/broken1')) throw new Error('offline'); return new Response(page(url.endsWith('/on1') ? { title: 'On - Live on Twitch', live: true } : { title: 'Off - Twitch' })); };
  const { channels } = await whoIsLive('off1, broken1, on1', { fetcher, now: 1 }); assert.deepEqual(channels.map((c) => [c.name, c.live, c.found]), [['on1', true, true], ['off1', false, true], ['broken1', null, null]]); assert.match(channels[0].logo, /^data:image\/png;base64,/);
  const before = seen.length; await whoIsLive('on1', { fetcher, now: 30_000 }); assert.equal(seen.length, before, 'read again within a minute');
  await assert.rejects(whoIsLive('broken1', { fetcher, now: 1 }), /did not answer/);
});
test('a drawing asks for names, waits while there are none, and gets nothing private', () => {
  const blank = cleanFeed({ name: 'live', from: 'twitch' }, [], emptyBoard()); assert.ok(isBlank(blank)); assert.ok(asksOut([blank]));
  const two = cleanFeed({ name: 'live', from: 'twitch', values: { names: 'ada, bob' } }, [], emptyBoard()); assert.deepEqual([two.ask, two.values, two.every, isBlank(two)], ['{names}', { names: 'ada, bob' }, 5, false]); assert.notEqual(two.key, blank.key);
  assert.deepEqual(cleanFeed({ name: 'live', from: 'twitch', ask: 'ada, bob' }, [], emptyBoard()).key, two.key);
  assert.equal(cleanFeed({ name: 'm', from: 'mac' }, [], emptyBoard()).key, cleanFeed({ name: 'n', from: 'mac', ask: 'x' }, [], emptyBoard()).key);
});
test('people ask for it in their own words, and longer wishes go to Claude', () => {
  const read = (text) => parse(text, { board: emptyBoard() });
  for (const text of ['tell me whos live on twitch', "Show who's live on Twitch.", 'who is live on twitch right now', 'which streamers are live on twitch', 'show me my pinned streamers live on twitch', 'twitch']) { const r = read(text); assert.deepEqual([r.action, r.args?.name, r.args?.saved], ['ready', 'twitch-live', undefined], text); }
  assert.deepEqual(read('are Ada and bob_2 live on twitch').args.saved, { names: ['ada', 'bob_2'] }); assert.deepEqual(read('track ada, bob and cleo on twitch').args.saved.names, ['ada', 'bob', 'cleo']);
  assert.deepEqual(read('track kai cenat and ada on twitch').args.saved.names, ['kaicenat', 'ada']);
  for (const text of ['draw the history of twitch', 'add a note on twitch', 'write about what makes twitch work']) assert.notEqual(read(text).args?.name, 'twitch-live', text);
  // Said to the real board on 24 December 2026.
  for (const text of ['for live on twitch only make a table with their logo. the streamers i want are the ones i have pinned', 'Make it so you take all the ones that are pinned on my browser called Helium. Go on Twitch and you will be able to see all the ones that are pinned and check whether they are live.']) { const r = read(text); assert.equal(r.args?.name, 'twitch-live', text); assert.match(r.say, /cannot see inside your browser/); }
});
test('more names go into the list that is there, in one step that can be undone', () => {
  const board = emptyBoard(); applyOps(board, [{ op: 'add', item: { id: 'tw', type: 'visual', visualId: 'v1', title: 'Live on Twitch', by: 'board', x: 0, y: 0, createdAt: 1, saved: { names: ['ada'] }, feeds: [{ name: 'live', from: 'twitch', key: 'k', ask: '{names}', values: { names: 'ada' } }] } }]);
  const r = parse('track ada, bob and cleo on twitch', { board }); assert.equal(r.kind, 'ops'); assert.deepEqual(r.ops[0].patch.saved.names, ['ada', 'bob', 'cleo']); assert.match(r.say, /Added bob and cleo to your Twitch list, number 1/);
  assert.match(parse('track ada on twitch', { board }).say, /already has ada/);
  for (const text of ['remove live on twitch', 'keep live on twitch']) { const said = parse(text, { board }); assert.ok(said.kind !== 'ops' || !said.ops.some((o) => o.patch?.saved), text); }
});
