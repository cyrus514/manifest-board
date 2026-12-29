// Videos on the board: what counts as a wish to play one, how it is found, what may be opened, and what may never happen. No network: the internet here is made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { createDrawing } from '../server/ai.mjs';
import { buildMessage } from '../server/prompt.mjs';
import { createStore } from '../server/store.mjs';
import { checked, createVideos, foundVideos, isPublic, mediaType, openPublic, ownSite, playerAt, playerPage, publicAddress, throughBoard, videoIn, windowTitle } from '../server/video.mjs';
import { createVisuals } from '../server/visuals.mjs';
import { quiet } from '../web/js/board/video.js';
import { parseAll } from '../web/js/command/parse.js';
import { addressOf, spanOf, videoAt } from '../web/js/command/video.js';
import { applyOps, emptyBoard, videoSize } from '../web/js/shared/ops.js';

const ID = 'aqz-KE-bpKQ'; const wait = async (ready, ms = 5000) => { const end = Date.now() + ms; while (!ready()) { if (Date.now() > end) throw new Error('it never happened'); await new Promise((ok) => setTimeout(ok, 5)); } };
const ready = (title, by, more) => ({ type: 'video', title, video: { state: 'ready', from: 'youtube', id: ID, by, others: [1, 2, 3].map((i) => ({ from: 'youtube', id: `aqz-KE-bpK${i}`, title: `Other ${i}` })), ...more } });

/* ---- What people say ---- */
/** 1 a note, 2 a session, 3 and 4 videos, 5 a live drawing. */
function boardOf(films = true) {
  const b = emptyBoard(); const put = (item) => applyOps(b, [{ op: 'add', item: { createdAt: 1000 + b.order.length, ...item } }]);
  put({ id: 'note', type: 'note', text: 'milk', x: 0, y: 0 }); put({ id: 'ses', type: 'session', sessionId: 's1', x: 400, y: 0 });
  if (films) { put({ id: 'bike', x: 0, y: 900, ...ready('How to fix a bike chain', 'Park Tool') }); put({ id: 'dune', x: 800, y: 900, ...ready('Dune official trailer', 'Warner') }); }
  put({ id: 'orders', type: 'visual', visualId: 'x', title: 'Orders', x: 800, y: 0, w: 640, h: 400, feeds: [{ name: 'o', from: 'screen', key: 'k', ask: 'x', every: 0, live: true }] }); return b;
}
const hear = (text, { films = true, on = true } = {}) => parseAll(text, { board: boardOf(films), sessions: [{ id: 's1', title: 'Fix the parser', state: 'working' }], selection: [], recent: [films && on ? 'bike' : 'note'], sources: [], viewport: { x: 0, y: 0, w: 1440, h: 900, scale: 1 }, video: { playing: films && on ? ['bike'] : [], last: films ? 'bike' : null }, busy: false });
const film = (text, more) => { const [step, ...rest] = hear(text, more); assert.equal(rest.length, 0, `${text}: one step`); assert.equal(step.action, 'video', `${text}: ${step.kind} ${step.action || step.say || ''}`); return step.args; };

for (const [text, want] of Object.entries({
  'play the video I have open in my browser': { screen: true, play: true }, 'this video in Chrome': { screen: true, play: true }, "put what I'm watching on the board": { screen: true, play: false }, 'can you get a video from my browser and play it': { screen: true, play: true },
  'get me a video about fixing a bike chain': { find: 'fixing a bike chain', play: true }, 'show me a video on how to tie a tie': { find: 'how to tie a tie', play: true }, 'play the dune trailer': { find: 'dune trailer', play: true }, 'play some lofi music': { find: 'lofi music', play: true }, 'add a video about gardening': { find: 'gardening', play: false },
  'play the newest video from the escape podcast': { newest: 'the escape podcast', play: true }, "play mkbhd's latest video": { newest: 'mkbhd', play: true },
  [`put this on the board https://www.youtube.com/watch?v=${ID}`]: { url: `https://www.youtube.com/watch?v=${ID}`, play: false }, [`play youtu.be/${ID}?t=30`]: { url: `https://youtu.be/${ID}?t=30`, play: true }, 'play https://example.com/a.mp4': { url: 'https://example.com/a.mp4', play: true }, 'put on bob ross on twitch': { url: 'https://www.twitch.tv/bobross', play: true },
})) test(`a wish for a video: ${text}`, () => { const args = film(text, { films: false }); assert.equal(args.do, 'add'); assert.equal(args.play, want.play); for (const k of ['find', 'newest', 'url']) assert.equal(args[k], want[k]); assert.equal(Boolean(args.screen), Boolean(want.screen)); });

for (const text of ['make a chart of my videos', 'summarize this video', `summarize this video https://youtu.be/${ID}`, 'did ada post a new video', 'what is the newest video from mkbhd', 'add a note saying play it on friday', 'add a note saying watch the video about bikes', 'tell me when the escape podcast posts a new video', 'who is live on twitch', 'play chess', 'play a game of tetris', 'make a video about my project', 'play my calendar', 'remind me to play the video', 'https://example.com/page', 'watch my orders', 'stop listening'])
  for (const films of [true, false]) test(`not about playing${films ? ', also with one on the board' : ''}: ${text}`, () => assert.ok(hear(text, { films }).every((s) => s.action !== 'video')));

// "The last clip" is in a video editor or on the board already. A film trailer came for it once.
for (const text of ['move the last clip to the front', 'put the second clip at the end', 'show the first clip', 'play the last clip', 'open the next clip', 'move the video to the left', 'copy the first clip to the end', 'add the beach clip to the timeline', 'move the beach clip to the front', 'find a clip to put at the start'])
  for (const films of [true, false]) test(`a clip that is there already${films ? ', with a video on the board' : ''}: ${text}`, () => assert.ok(hear(text, { films, on: false }).every((s) => s.args?.do !== 'add')));
for (const [text, find] of [['show me a video to fall asleep', 'to fall asleep'], ['play the first dune trailer', 'first dune trailer'], ['put the dune trailer on the board', 'dune trailer']]) test(`still a wish: ${text}`, () => assert.equal(film(text, { films: false }).find, find));

for (const [text, want] of Object.entries({
  pause: { do: 'pause', ids: ['bike'] }, stop: { do: 'pause' }, play: { do: 'play' }, 'pause 4': { do: 'pause', ids: ['dune'] }, 'play the dune trailer': { do: 'play', ids: ['dune'] }, mute: { do: 'mute', on: true }, 'turn the sound on': { do: 'mute', on: false }, 'set the volume to 50 percent': { do: 'volume', to: 0.5 },
  'skip 30 seconds': { do: 'skip', by: 30 }, 'go back 10 seconds': { do: 'skip', by: -10 }, 'fast forward 2 minutes': { do: 'skip', by: 120 }, 'go to 2:30': { do: 'to', at: 150 }, 'start over': { do: 'to', at: 0 }, 'play the next one': { do: 'next' }, 'play the second one': { do: 'next', pick: 1 }, 'show me the others': { do: 'others' }, 'open it in my browser': { do: 'open' }, 'use 3': { do: 'use' },
})) test(`while it plays: ${text}`, () => { const args = film(text); for (const [k, v] of Object.entries(want)) assert.deepEqual(args[k], v, k); });

test('without a video that plays, the same words mean what they always meant', () => {
  for (const text of ['stop', 'continue', 'next one', 'make it bigger', 'go to 3', 'undo', 'start a timer']) assert.ok(hear(text, { on: false }).every((s) => s.action !== 'video'), text);
  for (const text of ['pause 5', 'stop 2', 'stop checking 5', 'go to 3', 'go back']) assert.ok(hear(text).every((s) => s.action !== 'video'), text);
});
test('the board never offers to get past an advertisement', () => { const [step] = hear('skip the ad'); assert.equal(step.kind, 'problem'); assert.match(step.say, /does not skip advertisements/); });
test('a video can be made bigger, renamed and removed like everything else', () => {
  const run = (text) => { const b = boardOf(); for (const step of hear(text)) { assert.equal(step.kind, 'ops', text); applyOps(b, step.ops); } return b.items; };
  const { bike } = run('make it bigger'); assert.ok(bike.w > 640); assert.deepEqual(videoSize(bike), { w: bike.w, h: bike.h }); assert.equal(run('rename 3 to Bikes').bike.title, 'Bikes'); assert.equal(run('remove the bike video').bike, undefined);
});
test('spans of time in words', () => { for (const [text, s] of [['30 seconds', 30], ['a minute', 60], ['half a minute', 30], ['2 minutes 30', 150], ['an hour', 3600], ['a minute and a half', 90]]) assert.equal(spanOf(text), s, text); });

/* ---- What an address plays ---- */
test('an address becomes a player and an id, or nothing', () => {
  for (const [at, want] of [[`https://www.youtube.com/watch?v=${ID}&t=1m30s`, { from: 'youtube', id: ID, start: 90 }], [`https://m.youtube.com/shorts/${ID}`, { from: 'youtube', id: ID }], ['vimeo.com/76979871', { from: 'vimeo', id: '76979871' }], ['https://player.vimeo.com/video/76979871?h=abc123def0', { from: 'vimeo', id: '76979871/abc123def0' }], ['https://www.twitch.tv/BobRoss', { from: 'twitch', id: 'bobross' }], ['https://www.twitch.tv/videos/123456789', { from: 'twitch-video', id: '123456789' }], ['http://example.com/a.mp4', { from: 'file', url: 'https://example.com/a.mp4' }]]) assert.deepEqual(videoAt(at), want, at);
  for (const at of ['https://www.youtube.com/@mkbhd', 'https://www.youtube.com/watch?v=short', 'https://youtube.com.evil.example/watch?v=aqz-KE-bpKQ', 'https://www.twitch.tv/directory', 'https://example.com/page', 'javascript:alert(1)', 'file:///C:/a.mp4', 'https://me:secret@example.com/a.mp4', 'https://example.com:8443/a.mp4', '']) assert.equal(videoAt(at), null, at);
  assert.equal(addressOf({ from: 'youtube', id: ID }), `https://www.youtube.com/watch?v=${ID}`);
});

/* ---- The card ---- */
test('a video holds only a clean address or a known id, keeps the shape of its picture, and can be taken back', () => {
  const b = emptyBoard(); const { inverse } = applyOps(b, [{ op: 'add', item: { id: 'v', x: 0, y: 0, html: '<script>', ...ready('A', 'B', { html: '<iframe src=x>', autoplay: true }) } }]); const it = b.items.v; assert.equal(it.n, 1); assert.deepEqual([it.w, it.h], [640, 403]); assert.equal(it.html, undefined); assert.equal(it.video.html, undefined); assert.equal(it.video.autoplay, undefined);
  applyOps(b, [{ op: 'update', id: 'v', patch: { w: 1280 } }]); assert.equal(Math.round(((it.w - 2) * 9) / 16) + 44, b.items.v.h); applyOps(b, inverse); assert.equal(b.items.v, undefined);
  for (const video of [undefined, { state: 'ready' }, { state: 'ready', from: 'youtube', id: '"><script>' }, { state: 'ready', from: 'file', url: 'javascript:alert(1)' }, { state: 'ready', from: 'file', url: 'http://example.com/a.mp4' }, { state: 'ready', from: 'file', url: 'https://example.com/"onload="x' }, { state: 'ready', from: 'elsewhere', id: 'x' }]) assert.throws(() => applyOps(emptyBoard(), [{ op: 'add', item: { type: 'video', title: 'x', x: 0, y: 0, video } }]), JSON.stringify(video));
});
test('nothing on the board says that a video plays, so none starts by itself after a restart, an undo or in a second window', () => {
  const page = readFileSync(new URL('../web/js/board/video.js', import.meta.url), 'utf8'); assert.doesNotMatch(page.match(/function paint\([^]*?\n {2}}/)[0], /ask/); assert.doesNotMatch(page.match(/function build\([^]*?\n {2}}/)[0], /autoplay/); assert.equal(quiet(true), false); assert.equal(quiet(false), false);
});

/* ---- Addresses ---- */
test('only the public internet: not this computer, not a home network, nothing reserved', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.16.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fd00::1', '::ffff:127.0.0.1', '::ffff:8.8.8.8', '64:ff9b::7f00:1', '2001:db8::1', '2002:7f00:1::', 'x']) assert.equal(isPublic(ip), false, ip);
  for (const ip of ['8.8.8.8', '142.250.1.1', '2607:f8b0:4005::1']) assert.equal(isPublic(ip), true, ip);
  for (const at of ['https://localhost/a.mp4', 'https://127.0.0.1/a.mp4', 'https://2130706433/a.mp4', 'https://[::1]/a.mp4', 'https://printer.local/a.mp4', 'https://router.lan/', 'https://intranet/', 'https://a.example:8443/', 'ftp://a.example/', 'file:///etc/passwd', 'https://me:x@a.example/', 'not an address']) assert.equal(publicAddress(at), null, at);
  assert.equal(publicAddress('http://a.example/x').href, 'https://a.example/x');
});
/** A made-up internet: { address: { status, headers, body } }. Names resolve like this too: { name: ip }. */
function internet(pages, names = {}) {
  const asked = []; const lookup = (name, options, done) => done(null, [{ address: names[name] || '93.184.216.34', family: 4 }]);
  const request = (url, options, ok) => { const on = {}; const req = { on: (name, fn) => { on[name] = fn; return req; }, destroy() {}, end() { options.lookup(url.hostname, { all: true }, (error) => { if (error) { on.error(error); return; } asked.push({ url: url.href, headers: options.headers }); const page = pages[url.href]; const { status = 404, headers = {}, body = '' } = typeof page === 'function' ? page(options.headers) : page || {}; ok(Object.assign(Readable.from(body.length ? [Buffer.from(body)] : []), { statusCode: status, headers })); }); } }; return req; };
  return { asked, lookup, request };
}
test('a name that leads home is refused, also when only one of its addresses does, and the connection goes to what was checked', async () => {
  const say = (list) => new Promise((ok) => checked((name, options, done) => done(null, list.map((address) => ({ address, family: 4 }))))('a.example', {}, (error, address) => ok(error ? error.code : address)));
  assert.equal(await say(['8.8.8.8']), '8.8.8.8'); assert.equal(await say(['127.0.0.1']), 'EPRIVATE'); assert.equal(await say(['8.8.8.8', '192.168.1.1']), 'EPRIVATE'); assert.equal(await say([]), 'EPRIVATE');
  await assert.rejects(openPublic('https://home.example/a.mp4', internet({}, { 'home.example': '192.168.1.1' })), /not on the public internet/);
});
test('every redirect is checked like the first address', async () => {
  const to = (location) => ({ status: 302, headers: { location } }); const web = internet({ 'https://a.example/1': to('/2'), 'https://a.example/2': { status: 200, body: 'ok' }, 'https://a.example/in': to('https://127.0.0.1/x'), 'https://a.example/lan': to('https://nas.example/x'), 'https://a.example/file': to('file:///etc/passwd'), 'https://a.example/round': to('/round') }, { 'nas.example': '10.0.0.5' });
  assert.equal((await openPublic('https://a.example/1', web)).url.href, 'https://a.example/2'); for (const [at, why] of [['in', /not a public/], ['lan', /not on the public/], ['file', /not a public/], ['round', /circles/]]) await assert.rejects(openPublic(`https://a.example/${at}`, web), why); assert.ok(web.asked.every((a) => a.url.startsWith('https://a.example/')));
});

/* ---- Finding one ---- */
test('the videos of a search page, best first, without what has not begun', () => {
  const v = (videoId, title, more) => ({ videoRenderer: { videoId, title: { runs: [{ text: title }] }, ownerText: { runs: [{ text: 'Ada' }] }, lengthText: { simpleText: '4:05' }, ...more } });
  const list = foundVideos({ contents: [v(ID, 'Bike chain'), v('aqz-KE-bpK1', 'Later', { upcomingEventData: {} }), v(ID, 'Again'), v('aqz-KE-bpK2', 'Now', { lengthText: undefined, badges: [{ metadataBadgeRenderer: { style: 'BADGE_STYLE_TYPE_LIVE_NOW' } }] }), v('bad', 'No')] });
  assert.deepEqual(list, [{ from: 'youtube', id: ID, title: 'Bike chain', by: 'Ada', length: '4:05' }, { from: 'youtube', id: 'aqz-KE-bpK2', title: 'Now', by: 'Ada', live: true }]);
});
test('the video a page shows to anybody, and none of what it hides', () => {
  assert.deepEqual(videoIn(`<title>Lesson &amp; more</title><iframe width="5" src="//www.youtube.com/embed/${ID}"></iframe>`, 'https://a.example/x'), { video: { from: 'youtube', id: ID }, title: 'Lesson & more', picture: null });
  assert.deepEqual(videoIn('<video controls><source src="/v/a.mp4"></video>', 'https://a.example/x').video, { from: 'file', url: 'https://a.example/v/a.mp4' }); assert.equal(videoIn('<iframe src="https://ads.example/x"></iframe><video src="blob:https://a.example/1"></video>', 'https://a.example/x').video, null);
});
test('names of sites with their own protection, and of a video in the title of a window', () => {
  assert.equal(ownSite('https://www.netflix.com/watch/1'), 'Netflix'); assert.equal(ownSite('https://school.instructure.com/x'), 'Canvas'); assert.equal(ownSite('https://notnetflix.com/'), null);
  assert.equal(windowTitle('(3) How to fix a chain - YouTube - Helium'), 'How to fix a chain'); assert.equal(windowTitle('YouTube'), null); assert.equal(windowTitle('Home - YouTube'), null);
});

/* ---- The page of a player ---- */
test('a player is on a page of its own that may show that one site and nothing else', () => {
  for (const [v, host] of [[{ from: 'youtube', id: ID }, 'https://www.youtube-nocookie.com'], [{ from: 'vimeo', id: '76979871/abc123def0' }, 'https://player.vimeo.com'], [{ from: 'twitch', id: 'ada' }, 'https://player.twitch.tv']]) {
    const { headers, html } = playerPage(v, { origin: 'http://localhost:4848' }); const csp = headers['content-security-policy']; assert.match(csp, /^default-src 'none'; frame-src (\S+);/); assert.equal(csp.match(/frame-src ([^;]+)/)[1], host); assert.match(csp, /frame-ancestors 'self'/); assert.doesNotMatch(csp, /unsafe|connect-src|\*/);
    assert.equal(headers['referrer-policy'], 'strict-origin-when-cross-origin'); assert.equal(html.match(/<iframe/g).length, 1); assert.doesNotMatch(html, /<script[^>]*src=|allow-top-navigation|allow-downloads/); assert.ok(html.includes(`src="${host}`)); }
  assert.match(playerAt({ from: 'twitch', id: 'ada' }, { origin: 'http://127.0.0.1:4848' }), /parent=127\.0\.0\.1/); assert.match(playerAt({ from: 'youtube', id: ID, start: 5 }, { origin: 'http://localhost:1', start: 40 }), /start=40/); assert.match(playerAt({ from: 'vimeo', id: '76979871/abc123def0' }, { origin: 'http://localhost:1' }), /video\/76979871\?h=abc123def0/);
});
test("the board's page still shows only its own pages, and a drawing none at all", (t) => {
  assert.match(readFileSync(new URL('../server/main.mjs', import.meta.url), 'utf8'), /const PAGE_CSP = "[^"]*connect-src 'self' manifest-live:; frame-src 'self';[^"]*"/); const dataDir = mkdtempSync(join(tmpdir(), 'manifest-video-')); t.after(() => rmSync(dataDir, { recursive: true, force: true }));
  const visuals = createVisuals({ dataDir, port: 4852 }); const res = { writeHead(status, headers) { this.csp = Object.entries(headers).find(([k]) => /security-policy/i.test(k))[1]; }, end() {} }; visuals.serve(visuals.save(`<iframe src="https://www.youtube.com/embed/${ID}"></iframe>`), new URLSearchParams(), res);
  assert.match(res.csp, /default-src 'none'/); assert.match(res.csp, /connect-src 'none'/); assert.doesNotMatch(res.csp, /frame-src (?!'none')|child-src (?!'none')|allow-same-origin/);
});

/* ---- Files ---- */
test('what is a video for the browser, whatever its name says', () => {
  assert.equal(mediaType('video/mp4; x=1', 'https://a.example/x'), 'video/mp4'); assert.equal(mediaType('application/octet-stream', 'https://a.example/x.webm'), 'video/webm'); assert.equal(mediaType('application/x-mpegURL', 'https://a.example/x'), 'application/vnd.apple.mpegurl');
  for (const type of ['text/html', 'image/svg+xml', 'application/json', 'text/javascript']) assert.equal(mediaType(type, 'https://a.example/x.mp4'), null, type); assert.equal(mediaType('text/html', 'https://a.example/x.m3u8'), null);
});
test('a stream goes through the board piece by piece, never to a home network, and a locked one stays locked', () => {
  const sign = (at) => `/p?${at}`; assert.equal(throughBoard('#EXTM3U\n#EXT-X-MAP:URI="init.mp4"\n#EXTINF:4,\nseg/1.ts\nhttps://b.example/2.ts', new URL('https://a.example/v/list.m3u8'), sign), '#EXTM3U\n#EXT-X-MAP:URI="/p?https://a.example/v/init.mp4"\n#EXTINF:4,\n/p?https://a.example/v/seg/1.ts\n/p?https://b.example/2.ts');
  assert.throws(() => throughBoard('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="skd://x"\n1.ts', new URL('https://a.example/l.m3u8'), sign), /locked by its site/); assert.throws(() => throughBoard('#EXTM3U\nhttps://192.168.1.1/1.ts', new URL('https://a.example/l.m3u8'), sign), /not a public/);
});

/* ---- The whole way ---- */
async function setup(t, { pages = {}, names, answers = {}, feeds } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'manifest-video-')); const store = createStore({ dataDir }); const web = internet(pages, names); const sites = [];
  const fetcher = async (address) => { sites.push(String(address)); const key = Object.keys(answers).find((k) => String(address).includes(k)); const a = key && answers[key]; if (!a) throw new TypeError('fetch failed'); const { status = 200, body = '' } = a; const text = typeof body === 'string' ? body : JSON.stringify(body); return new Response(text, { status }); };
  const videos = createVideos({ store, feeds, fetcher, web: { lookup: web.lookup, request: web.request } }); const json = (res, status, data) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(data)); };
  const server = createServer(async (req, res) => { const body = async () => { let s = ''; for await (const c of req) s += c; return JSON.parse(s || '{}'); }; if (!await videos.handle(req, res, new URL(req.url, 'http://x'), { body, json, place: (at) => ({ x: at?.x || 0, y: at?.y || 0 }) })) { res.writeHead(404); res.end(); } });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok)); const base = `http://127.0.0.1:${server.address().port}`; t.after(() => { server.closeAllConnections(); server.close(); store.saveNow(); rmSync(dataDir, { recursive: true, force: true }); });
  const post = async (path, data) => { const res = await fetch(base + path, { method: 'POST', body: JSON.stringify(data) }); return { status: res.status, ...(await res.json()) }; };
  const get = (path, headers) => fetch(base + path, { headers }); const found = async (wish) => { const made = await post('/api/video', wish); assert.equal(made.status, 200, made.error); await wait(() => store.board.items[made.id]?.video.state !== 'looking'); return store.board.items[made.id]; };
  return { store, videos, web, sites, base, post, get, found, dataDir };
}
const searchPage = (...list) => `<script>var ytInitialData = ${JSON.stringify({ contents: list.map(([videoId, title]) => ({ videoRenderer: { videoId, title: { simpleText: title }, ownerText: { simpleText: 'Ada' }, lengthText: { simpleText: '3:00' } } })) })};</script>`;

test('a wish becomes a card at once, then the best match that may be shown here, with three others', async (t) => {
  const list = [['aaaaaaaaaaa', 'Closed one'], ['bbbbbbbbbbb', 'Best'], ['ccccccccccc', 'Two'], ['ddddddddddd', 'Three'], ['eeeeeeeeeee', 'Four'], ['fffffffffff', 'Five']];
  const s = await setup(t, { answers: { 'results?search_query': { body: searchPage(...list) }, 'v%3Daaaaaaaaaaa': { status: 401 }, 'v%3Dbbbbbbbbbbb': { body: { title: 'Best', author_name: 'Ada' } } } }); const it = await s.found({ find: 'fix a bike chain' });
  assert.equal(it.title, 'Best'); assert.equal(it.video.id, 'bbbbbbbbbbb'); assert.deepEqual(it.video.others.map((o) => o.title), ['Two', 'Three', 'Four']); assert.deepEqual(it.video.ask, { find: 'fix a bike chain' }); assert.equal(it.n, 1);
  s.store.undo(); assert.equal(s.store.board.items[it.id], undefined, 'one undo takes the whole card away');
});
test('what cannot play here is said plainly, with a way to its own site', async (t) => {
  const s = await setup(t, { pages: { 'https://a.example/lesson': { status: 200, headers: { 'content-type': 'text/html' }, body: '<title>Lesson 3</title><p>Sign in' }, 'https://a.example/private': { status: 403 }, 'https://a.example/fake.mp4': { status: 200, headers: { 'content-type': 'text/html' }, body: '<title>No video</title>' } }, answers: { 'v%3Daaaaaaaaaaa': { status: 401 }, 'v%3Dbbbbbbbbbbb': { status: 404 } } });
  for (const [url, state, note] of [['https://www.netflix.com/watch/1', 'closed', /Netflix plays only on its own site/], ['https://a.example/lesson', 'closed', /no video that other pages may show/], ['https://a.example/private', 'closed', /not open to everybody/], ['https://a.example/fake.mp4', 'closed', /no video/], ['https://youtu.be/aaaaaaaaaaa', 'closed', /only on YouTube/], ['https://youtu.be/bbbbbbbbbbb', 'missing', /no such video/]]) { const { video } = await s.found({ url }); assert.equal(video.state, state, url); assert.match(video.note, note); assert.ok(video.url || video.id || video.ask.url, 'there is something to open'); }
  assert.ok(!s.web.asked.some((a) => /netflix/.test(a.url)), 'and it is not even asked');
});
test('without the internet the card says so, and looks again when asked', async (t) => {
  const answers = {}; const s = await setup(t, { answers }); const it = await s.found({ find: 'bikes' }); assert.equal(it.video.state, 'offline'); assert.match(it.video.note, /Check the connection/);
  answers['results?search_query'] = { body: searchPage([ID, 'Bikes']) }; answers.oembed = { body: { title: 'Bikes' } }; assert.equal((await s.post('/api/video/again', { id: it.id })).status, 200); await wait(() => s.store.board.items[it.id].video.state === 'ready'); assert.equal(s.store.board.items[it.id].title, 'Bikes');
});
test('a card that was still being looked for goes on after a restart of the board', async (t) => {
  const s = await setup(t, { answers: { oembed: { body: { title: 'Bikes' } } } }); const store = createStore({ dataDir: mkdtempSync(join(s.dataDir, 'two-')) }); const [{ item }] = store.commit([{ op: 'add', item: { type: 'video', title: 'x', x: 0, y: 0, video: { state: 'looking', ask: { url: `https://youtu.be/${ID}` } } } }], { label: 'x' }).applied;
  createVideos({ store, fetcher: async () => new Response(JSON.stringify({ title: 'Bikes' })) }); await wait(() => store.board.items[item.id].video.state === 'ready'); assert.equal(store.board.items[item.id].title, 'Bikes'); store.saveNow();
});
test('addresses at home are refused before anything is asked', async (t) => { const s = await setup(t); for (const url of ['https://192.168.1.1/a.mp4', 'http://localhost:4848/api/state', 'file:///etc/passwd']) assert.match((await s.post('/api/video', { url })).error, /not a public/, url); assert.equal(s.store.board.order.length, 0); assert.equal(s.web.asked.length + s.sites.length, 0); });
test('a file comes through the board piece by piece as the player asks, and never as a page', async (t) => {
  const film = Buffer.from('0123456789'); const at = 'https://a.example/v/my_clip.mp4'; const s = await setup(t, { pages: { [at]: ({ range }) => { const [from, to] = range.match(/\d+/g).map(Number); const body = film.subarray(from, (to || 9) + 1); return { status: 206, headers: { 'content-type': 'video/mp4', 'content-range': `bytes ${from}-${from + body.length - 1}/10`, 'content-length': String(body.length), 'accept-ranges': 'bytes', 'set-cookie': 'a=b' }, body }; } } });
  const it = await s.found({ url: at }); assert.equal(it.title, 'my clip'); const res = await s.get(`/video/${it.id}/file`, { range: 'bytes=4-6' }); assert.equal(res.status, 206); assert.equal(await res.text(), '456'); assert.equal(res.headers.get('content-range'), 'bytes 4-6/10'); assert.equal(res.headers.get('set-cookie'), null); assert.equal(res.headers.get('x-content-type-options'), 'nosniff'); assert.match(res.headers.get('content-security-policy'), /default-src 'none'; sandbox/);
  assert.equal((await s.get(`/video/${it.id}/part?u=${encodeURIComponent('https://b.example/x')}&s=made-up`)).status, 403); assert.ok(!s.web.asked.some((a) => a.headers.cookie || a.headers.referer));
});
test('a drawing or another site cannot reach the players', async (t) => {
  const s = await setup(t, { answers: { oembed: { body: { title: 'Bikes' } } } }); const it = await s.found({ url: `https://youtu.be/${ID}` });
  for (const site of ['cross-site', 'same-site', 'none']) assert.equal((await s.get(`/video/${it.id}/player`, { 'sec-fetch-site': site })).status, 403, site); const res = await s.get(`/video/${it.id}/player?start=30`, { 'sec-fetch-site': 'same-origin' }); assert.equal(res.status, 200); assert.match(await res.text(), /youtube-nocookie\.com\/embed\/aqz-KE-bpKQ\?[^"]*start&#61;30|start=30/); assert.equal((await s.get('/video/none/player')).status, 404);
});
test('the video in their browser: by its address, or by the title of the window when the reader leaves the id out', async (t) => {
  let shown; const feeds = { screen: { openApps: async () => [{ name: 'Helium', id: 'h', browser: true }], read: async ({ app }) => { assert.equal(app, 'Helium'); return { app, windows: [shown] }; } } }; const s = await setup(t, { feeds }); const look = async (page, title) => { shown = { page, title }; return s.videos.onScreen('play the video in helium'); };
  assert.deepEqual(await look(`https://www.youtube.com/watch?v=${ID}`, 'x'), { url: `https://www.youtube.com/watch?v=${ID}` }); assert.deepEqual(await look('https://www.youtube.com/watch', '(2) How to fix a chain - YouTube'), { find: 'How to fix a chain', exact: true }); await assert.rejects(look('https://www.youtube.com/', 'YouTube'), /no video open in Helium/);
  for (const page of ['https://bank.example/reset?token=abc', 'https://a.example/unsubscribe/42', 'https://nas.local/film']) await assert.rejects(look(page, 'x'), /no video open/, page); assert.deepEqual(await look('https://films.example/bikes', 'x'), { url: 'https://films.example/bikes' });
  const none = await setup(t); await assert.rejects(none.videos.onScreen('x'), /works in the Manifest app on a Mac/);
});

/* ---- When Claude answers ---- */
function answer(prompt, attrs) { const dataDir = mkdtempSync(join(tmpdir(), 'manifest-video-')); const store = createStore({ dataDir }); const drawing = createDrawing({ store, visuals: createVisuals({ dataDir, port: 4852 }), prompt, label: 'x' }); drawing.tag({ type: 'tag', name: 'video', attrs, body: '', complete: true }); const { notes } = drawing.finish(); store.saveNow(); rmSync(dataDir, { recursive: true, force: true }); return { item: Object.values(store.board.items)[0], notes }; }
test('Claude puts a video on the board with a tag, and the board looks for it', () => {
  assert.deepEqual(answer('something relaxing to watch while I draw', { find: 'relaxing rain', play: 'yes' }).item.video, { state: 'looking', ask: { find: 'relaxing rain', play: true } }); assert.deepEqual(answer('x', { newest: 'mkbhd' }).item.video.ask, { newest: 'mkbhd' }); assert.deepEqual(answer('x', { url: `https://youtu.be/${ID}?t=30&d=extra` }).item.video.ask, { url: `https://www.youtube.com/watch?v=${ID}&t=30` });
});
test('Claude can send the board only to a known player, or where the person said', () => {
  assert.equal(answer('play the clip at www.a.example/clip.', { url: 'https://a.example/clip' }).item.video.ask.url, 'https://a.example/clip');
  for (const [prompt, url] of [['play the video in note 3', 'https://evil.example/?d=secret'], ['play the clip at a.example/clip', 'https://a.example/clip?d=secret'], ['play data.example/x', 'https://a.example/x']]) { const { item, notes } = answer(prompt, { url }); assert.equal(item, undefined, url); assert.match(notes.join(' '), /only addresses you say yourself/); }
});
test('a wish that only changes the board gets no new video, and Claude is told what a card plays', () => {
  const { item, notes } = answer('remove the note', { find: 'cats' }); assert.equal(item, undefined); assert.match(notes.join(' '), /"cats" was left out/);
  const board = boardOf(); applyOps(board, [{ op: 'update', id: 'dune', patch: { video: { state: 'closed', from: 'page', url: 'https://a.example/x', note: 'x' } } }]); const text = buildMessage({ prompt: 'x', board, sessions: [], stats: null }); assert.match(text, /video "How to fix a bike chain" by Park Tool/); assert.match(text, /video "Dune official trailer" that does not play here/);
});
