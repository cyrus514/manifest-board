// Videos on the board: finds the one somebody means, makes the page its player is on, and passes a public video file along.
// Nothing is kept or copied. What a site plays only on its own pages stays there: the card says so and opens it in their browser.
import { createHmac, randomBytes } from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import { BlockList, isIP } from 'node:net';
import { pipeline } from 'node:stream';
import { addressOf, FILE, siteOf, videoAt } from '../web/js/command/video.js';
import { fold } from '../web/js/command/words.js';
import { publicPage } from './live.mjs';
import { dataIn, newestVideos, videosIn } from './youtube.mjs';
import { whoIsLive } from './twitch.mjs';

const no = (message, more = {}) => Object.assign(new Error(message), { plain: true, ...more });
const OFFLINE = 'There is no answer from the internet. Check the connection';

/* ---------------- Addresses: only what anybody on the internet can open ---------------- */

const closed4 = new BlockList(); const open6 = new BlockList(); const closed6 = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) closed4.addSubnet(net, bits, 'ipv4');
open6.addSubnet('2000::', 3, 'ipv6'); for (const [net, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) closed6.addSubnet(net, bits, 'ipv6');
/** Whether an IP address is on the public internet: not this computer, not a home or office network, nothing reserved. */
export function isPublic(ip) { const kind = isIP(ip); return kind === 4 ? !closed4.check(ip, 'ipv4') : kind === 6 && open6.check(ip, 'ipv6') && !closed6.check(ip, 'ipv6'); }
/** A plain https address with a real name, or null. An address made of numbers is never needed for a public video. */
export function publicAddress(text) {
  let url; try { url = new URL(text); } catch { return null; }
  if (url.protocol === 'http:' && !url.port) url.protocol = 'https:';
  const name = url.hostname; if (url.protocol !== 'https:' || url.username || url.password || url.port || url.href.length > 2000) return null;
  return /^(?:[a-z0-9_-]+\.)+[a-z][a-z0-9-]*$/i.test(name) && !/\.(?:local|localhost|internal|intranet|lan|home|corp|private|arpa|test|invalid|onion)$/i.test(name) ? url : null;
}
/** Looks a name up and hands on only public addresses. The connection goes to exactly those, so the name cannot mean another machine a moment later. */
export const checked = (lookup) => (name, options, done) => lookup(name, { all: true, verbatim: true }, (error, list) => {
  if (error) { done(error); return; }
  if (!list.length || !list.every((a) => isPublic(a.address))) { done(no('That address is not on the public internet', { code: 'EPRIVATE' })); return; }
  if (options.all) done(null, list); else done(null, list[0].address, list[0].family);
});
const agent = new https.Agent({ keepAlive: true, maxSockets: 12, timeout: 30_000 });
/** Opens a public address, wherever it leads: every step on the way is checked like the first. Resolves to { url, res }. */
export async function openPublic(address, { headers = {}, signal, lookup = dns.lookup, request = https.request, most = 5 } = {}) {
  let url = publicAddress(address);
  for (let step = 0; ; step += 1) {
    if (!url) throw no('That is not a public web address', { code: 'EPRIVATE' });
    const res = await new Promise((ok, fail) => {
      const req = request(url, { agent, signal, lookup: checked(lookup), headers: { 'user-agent': 'Mozilla/5.0 (compatible; Manifest)', 'accept-language': 'en', ...headers } }, ok);
      req.setTimeout?.(20_000, () => req.destroy(no(OFFLINE, { code: 'ETIMEDOUT' }))); req.on('error', fail); req.end();
    });
    const to = [301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location; if (!to) return { url, res };
    res.destroy(); if (step >= most) throw no('That address leads in circles'); let next = null; try { next = new URL(to, url).href; } catch { /* not an address */ } url = next && publicAddress(next);
  }
}
async function textAt(address, most, options) {
  const { url, res } = await openPublic(address, { ...options, headers: { 'accept-encoding': 'identity', ...options?.headers } }); if (res.statusCode !== 200) { res.destroy(); throw no(`It answered ${res.statusCode}`, { status: res.statusCode }); }
  const parts = []; let size = 0; for await (const part of res) { size += part.length; parts.push(part); if (size > most) break; } res.destroy();
  return { url, type: String(res.headers['content-type'] || ''), text: Buffer.concat(parts).toString('utf8') };
}

/* ---------------- Finding one ---------------- */

const all = (data, key, out = [], depth = 0) => { if (data && typeof data === 'object' && depth < 60) for (const [k, v] of Object.entries(data)) if (k === key && v) out.push(v); else all(v, key, out, depth + 1); return out; };
const words = (v) => (typeof v === 'string' ? v : v?.content ?? v?.simpleText ?? (v?.runs || []).map((r) => r.text).join('')) || '';
/** The videos a YouTube search page lists, best match first. What has not started yet is left out. */
export function foundVideos(data) {
  const old = all(data, 'videoRenderer').filter((v) => /^[\w-]{11}$/.test(v.videoId || '') && !v.upcomingEventData).map((v) => ({ id: v.videoId, title: words(v.title), by: words(v.ownerText) || words(v.longBylineText), length: words(v.lengthText) || null, live: all(v.badges, 'style').some((s) => /LIVE_NOW/.test(s)) }));
  const list = old.length ? old : videosIn(data, Date.now()).map(({ id, title, length, live }) => ({ id, title, by: '', length, live })); const seen = new Set();
  return list.filter((v) => v.title && !seen.has(v.id) && seen.add(v.id)).map((v) => ({ from: 'youtube', id: v.id, title: v.title.slice(0, 200), ...(v.by && { by: v.by.slice(0, 100) }), ...(v.live ? { live: true } : /^\d+(?::\d\d)+$/.test(v.length || '') && { length: v.length }) }));
}
const entity = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (text) => String(text || '').replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (whole, dec, hex, name) => (name ? entity[name.toLowerCase()] ?? whole : String.fromCodePoint(Math.min(0x10ffff, dec ? Number(dec) : parseInt(hex, 16)) || 32)));
/** What a page says about itself, and the video it shows to anybody: one that other pages may show too, or a plain file. */
export function videoIn(html, base) {
  const meta = {}; for (const [tag] of html.matchAll(/<meta\s[^>]{1,2000}>/gi)) { const name = tag.match(/(?:property|name)\s*=\s*["']?([\w:]+)/i)?.[1]?.toLowerCase(); const value = tag.match(/content\s*=\s*(?:"([^"]*)"|'([^']*)')/i); if (name && value) meta[name] ??= decode(value[1] ?? value[2]).trim(); }
  const full = (at) => { try { return new URL(decode(at).trim(), base).href; } catch { return ''; } };
  const places = [meta['og:video:secure_url'], meta['og:video:url'], meta['og:video'], meta['twitter:player'], ...[...html.matchAll(/<iframe\s[^>]{0,2000}?\bsrc\s*=\s*["']([^"']+)/gi)].map((m) => m[1]), ...[...html.matchAll(/<(?:video|source)\s[^>]{0,2000}?\bsrc\s*=\s*["']([^"']+)/gi)].map((m) => m[1])].filter(Boolean);
  const video = places.map(full).filter((at) => /^https?:/.test(at)).map(videoAt).find((v) => v && v.from !== 'twitch') || null;
  return { video, title: (meta['og:title'] || decode(html.match(/<title[^>]*>([^<]{1,300})/i)?.[1] || '')).replace(/\s+/g, ' ').trim().slice(0, 200), picture: (meta['og:image'] && publicAddress(full(meta['og:image']))?.href) || null };
}
/** Sites that play only for somebody who is signed in, with a copy protection of their own. */
const OWN_SITE = { 'netflix.com': 'Netflix', 'disneyplus.com': 'Disney+', 'hulu.com': 'Hulu', 'max.com': 'Max', 'hbomax.com': 'Max', 'primevideo.com': 'Prime Video', 'tv.apple.com': 'Apple TV', 'peacocktv.com': 'Peacock', 'paramountplus.com': 'Paramount+', 'crunchyroll.com': 'Crunchyroll', 'spotify.com': 'Spotify', 'instructure.com': 'Canvas' };
export const ownSite = (address) => { const name = new URL(address).hostname; const site = Object.keys(OWN_SITE).find((s) => name === s || name.endsWith(`.${s}`)); return site ? OWN_SITE[site] : null; };
/** The title of a video out of the title of its window: "(3) How to fix a chain - YouTube - Google Chrome". */
export const windowTitle = (title) => { const m = String(title || '').match(/^(?:\(\d+\+?\)\s*)?(.+?)\s+[-–—|]\s+YouTube\b/i); return m && !/^(?:home|subscriptions|history|library|shorts)$/i.test(m[1]) ? m[1].trim() : null; };
const nameOfFile = (address) => decodeURIComponent(new URL(address).pathname.split('/').pop() || '').replace(/\.\w+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 200) || 'Video';
const lengthOf = (s) => (s > 0 ? [s >= 3600 && Math.floor(s / 3600), Math.floor((s % 3600) / 60), Math.floor(s % 60)].filter((p) => p !== false).map((p, i) => (i ? String(p).padStart(2, '0') : p)).join(':') : null);

/* ---------------- The page a player is on ---------------- */

const HOST = { youtube: 'https://www.youtube-nocookie.com', vimeo: 'https://player.vimeo.com', twitch: 'https://player.twitch.tv', 'twitch-video': 'https://player.twitch.tv' };
/** The address of the player itself, with what it wants to know about the page around it. */
export function playerAt(v, { origin, start = 0, muted = false }) {
  const from = Math.max(0, Math.round(start || v.start || 0)); const q = new URLSearchParams();
  if (v.from === 'youtube') { for (const [k, x] of Object.entries({ enablejsapi: 1, autoplay: 1, playsinline: 1, rel: 0, origin, ...(from && { start: from }), ...(muted && { mute: 1 }) })) q.set(k, x); return `${HOST.youtube}/embed/${v.id}?${q}`; }
  if (v.from === 'vimeo') { const [id, key] = v.id.split('/'); for (const [k, x] of Object.entries({ ...(key && { h: key }), autoplay: 1, dnt: 1, ...(muted && { muted: 1 }) })) q.set(k, x); return `${HOST.vimeo}/video/${id}?${q}${from ? `#t=${from}s` : ''}`; }
  for (const [k, x] of Object.entries({ [v.from === 'twitch' ? 'channel' : 'video']: v.id, parent: new URL(origin).hostname, autoplay: true, muted: Boolean(muted), ...(from && v.from === 'twitch-video' && { time: `${from}s` }) })) q.set(k, x); return `${HOST.twitch}/?${q}`;
}
const safe = (text) => String(text).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// The player is on a small page of the board's own, and only that page may show an outside one. The board's page may not, so a drawing on it cannot
// turn itself into an outside page and take along what it knows. The script passes words between the board and the player and does nothing else.
const RELAY = "const p=document.getElementById('player'),to=new URL(p.src).origin;addEventListener('message',(e)=>{if(e.source===p.contentWindow&&e.origin===to)parent.postMessage({player:e.data},location.origin);else if(e.source===parent&&e.origin===location.origin)p.contentWindow.postMessage(e.data,to)});parent.postMessage({ready:true},location.origin)";
export function playerPage(v, options) {
  const src = playerAt(v, options); const nonce = randomBytes(12).toString('base64');
  return {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin', 'content-security-policy': `default-src 'none'; frame-src ${HOST[v.from]}; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'` },
    // YouTube wants to know which page it is on (error 153 without), so this one page says where it is: this computer, and no more.
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Video</title><style nonce="${nonce}">html,body{margin:0;height:100%;background:#000;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style></head><body><iframe id="player" title="Video player" src="${safe(src)}" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups allow-popups-to-escape-sandbox" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin"></iframe><script nonce="${nonce}">${RELAY}</script></body></html>`,
  };
}

/* ---------------- Files ---------------- */

const LIST = /mpegurl/i; const MEDIA = /^(?:video\/[\w.+-]+|audio\/[\w.+-]+|application\/(?:octet-stream|mp4|ogg)|binary\/octet-stream|text\/vtt)/i;
const BY_NAME = { mp4: 'video/mp4', m4v: 'video/mp4', m4s: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', ogv: 'video/ogg', ts: 'video/mp2t', aac: 'audio/aac', m4a: 'audio/mp4', vtt: 'text/vtt' };
/** What a file is, for the browser. Null for anything that is no video, whatever its name says. */
export function mediaType(type, url) {
  const name = new URL(url).pathname.match(/\.(\w+)$/)?.[1]?.toLowerCase(); if (LIST.test(type) || (name === 'm3u8' && !/html/i.test(type))) return 'application/vnd.apple.mpegurl';
  if (!type || /octet-stream/i.test(type)) return BY_NAME[name] || (type ? 'application/octet-stream' : null); return MEDIA.test(type) ? type.split(';')[0].toLowerCase() : null;
}
/** A list of pieces, with every address in it going through the board. One with a lock on its pieces is not played. */
export function throughBoard(text, base, sign) {
  if (/#EXT-X-(?:SESSION-)?KEY:(?![^\n]*METHOD=NONE)/i.test(text)) throw no('This stream is locked by its site, so it plays only there', { code: 'ELOCKED' });
  const to = (at) => { const url = publicAddress(new URL(at, base).href); if (!url) throw no('That is not a public web address', { code: 'EPRIVATE' }); return sign(url.href); };
  return text.split(/\r?\n/).map((line) => (!line.trim() ? line : line.startsWith('#') ? line.replace(/URI="([^"]+)"/g, (_, at) => `URI="${to(at)}"`) : to(line.trim()))).join('\n');
}

/* ---------------- The board's videos ---------------- */

const MOST_AT_ONCE = 3;
export function createVideos({ store, feeds = null, fetcher = fetch, web = {} }) {
  const key = randomBytes(32); const signed = (id, url) => createHmac('sha256', key).update(`${id} ${url}`).digest('base64url').slice(0, 32);
  const item = (id) => { const it = Object.hasOwn(store.board.items, id) ? store.board.items[id] : null; return it?.type === 'video' ? it : null; };
  const page = async (address) => { let res; try { res = await fetcher(address, { signal: AbortSignal.timeout(12_000), headers: { 'accept-language': 'en', cookie: 'SOCS=CAI' } }); } catch { throw no(OFFLINE, { offline: true }); } return res; };

  /** Whether YouTube lets other pages show a video, and what it is called. One that nobody can tell about counts as playable: the player will say. */
  async function youtubeSays(id) {
    const res = await page(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`).catch(() => null); if (!res) return { ok: true };
    if ([401, 403].includes(res.status)) return { ok: false, closed: true }; if ([400, 404].includes(res.status)) return { ok: false }; const about = res.ok ? await res.json().catch(() => ({})) : {}; return { ok: true, title: about.title, by: about.author_name };
  }
  async function search(find) {
    const res = await page(`https://www.youtube.com/results?search_query=${encodeURIComponent(find)}&sp=EgIQAQ%253D%253D`); const data = res.ok ? dataIn(await res.text()) : null; if (!data) throw no('YouTube did not answer the search. Try again in a moment', { offline: true }); return foundVideos(data);
  }
  /** The first that may be shown here, and the next three in case it is the wrong one. */
  async function best(list, wish) {
    for (const [i, v] of list.slice(0, 5).entries()) { const says = await youtubeSays(v.id); if (says.ok) return { ...v, title: says.title || v.title, by: says.by || v.by, others: list.slice(i + 1, i + 4) }; }
    throw no(list.length ? 'Those videos play only on YouTube itself' : `YouTube has nothing for “${wish}”. Say it in other words`);
  }
  async function direct(v) {
    if (v.from === 'youtube') { const says = await youtubeSays(v.id); if (says.closed) throw no('Its owner lets it play only on YouTube', { state: 'closed', at: v, title: 'YouTube video' }); if (!says.ok) throw no('YouTube has no such video, or it is private'); return { ...v, title: says.title, by: says.by }; }
    if (v.from === 'vimeo') {
      const res = await page(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${v.id}`)}`); if (res.status === 404) throw no('Vimeo has no such video, or it is private'); const about = res.ok ? await res.json().catch(() => ({})) : {}; if (res.status === 403 || about.domain_status_code === 403) throw no('Its owner lets it play only on Vimeo', { state: 'closed', at: v, title: about.title });
      return { ...v, title: about.title, by: about.author_name, length: lengthOf(about.duration), picture: publicAddress(about.thumbnail_url || '')?.href };
    }
    if (v.from === 'twitch') {
      const [c] = (await whoIsLive(v.id, { fetcher }).catch(() => { throw no(OFFLINE, { offline: true }); })).channels; if (!c?.found) throw no(`Twitch has no channel called ${v.id}`);
      if (!c.live) throw no(`${c.shown} is not live right now`, { at: v, title: `${c.shown} on Twitch` }); return { ...v, title: c.title || `${c.shown} on Twitch`, by: c.shown, live: true, picture: `https://static-cdn.jtvnw.net/previews-ttv/live_user_${v.id}-640x360.jpg` };
    }
    if (v.from === 'twitch-video') { const res = await page(addressOf(v)); const about = res.ok ? videoIn(await res.text(), addressOf(v)) : null; return { ...v, title: (about?.title || '').replace(/ (?:on|-) Twitch$/i, '') || 'Twitch video', picture: about?.picture }; }
    const { url, res } = await openPublic(v.url, { ...web, headers: { range: 'bytes=0-1', 'accept-encoding': 'identity' } }); res.destroy();
    if (res.statusCode >= 400) throw no(res.statusCode === 404 ? 'There is no video at that address' : 'That site keeps this video to itself', { state: res.statusCode === 404 ? 'missing' : 'closed', at: { from: 'page', url: v.url } });
    if (!mediaType(String(res.headers['content-type'] || ''), url)) return onPage(v.url); return { ...v, title: nameOfFile(v.url), by: siteOf(v) };
  }
  async function onPage(address, deep = 0) {
    const at = publicAddress(address); if (!at) throw no('That is not a public web address'); const here = { from: 'page', url: at.href }; const site = ownSite(at.href);
    const stay = (say, title) => no(say, { state: 'closed', at: here, title: title || site || siteOf(here) }); if (site) throw stay(`${site} plays only on its own site`);
    let got; try { got = await textAt(at.href, 3_000_000, web); } catch (error) { if (error.status || error.code === 'EPRIVATE') throw error.status ? stay('That page is not open to everybody, so its video plays only there') : error; throw no(OFFLINE, { offline: true }); }
    const { video, title, picture } = videoIn(got.text, got.url); if (!video || deep) throw stay('This page has no video that other pages may show', title);
    const found = await direct(video); return { ...found, title: video.from === 'file' ? title || found.title : found.title || title, picture: found.picture || (video.from === 'file' ? picture : null) };
  }
  /** What a wish comes to: the fields of a video, or an error in words for a person. */
  async function resolve(wish) {
    if (wish.url) { const v = videoAt(wish.url); return v ? direct(v) : onPage(wish.url); }
    if (wish.newest) {
      const { channels: [c] } = await newestVideos(wish.newest, { fetcher }).catch(() => { throw no('YouTube did not answer. Check the internet connection', { offline: true }); }); if (!c?.found) throw no(`YouTube has no channel called ${wish.newest}. Try its @name`);
      if (!c.videos.length) throw no(`${c.name} has no videos yet`); return best(c.videos.map(({ id, title, length }) => ({ from: 'youtube', id, title, by: c.name, ...(length && { length }) })), wish.newest);
    }
    const list = await search(wish.find); const same = wish.exact && list.findIndex((v) => fold(v.title) === fold(wish.find)); if (same > 0) list.unshift(...list.splice(same, 1)); return best(list, wish.find);
  }

  /** What their browser shows, looked at once. The address says it, or the title of the window does. */
  async function onScreen(said) {
    if (!feeds?.screen) throw no('Looking at your browser works in the Manifest app on a Mac'); const { appIn, DOES } = await import('./screen.mjs'); const app = appIn(said, (await feeds.screen.openApps?.(true)) || []);
    const look = await feeds.screen.read({ app: app?.browser ? app.name : 'browser' }); const pages = look.windows.filter((w) => w.page); let title;
    for (const w of pages) { const v = videoAt(w.page); if (v) return { url: w.page }; if (/^https:\/\/(?:www\.|m\.)?youtube\.com\/watch\b/.test(w.page) && (title = windowTitle(w.title))) return { find: title.slice(0, 160), exact: true }; }
    const other = pages.find((w) => publicPage(w.page) && !DOES.test(w.page.replace(/^https:\/\/[^/]*/, '')) && !/^https:\/\/(?:www\.)?youtube\.com\/?$/.test(w.page)); if (other) return { url: publicAddress(other.page).href }; throw no(`There is no video open in ${look.app}. Open it there first`);
  }

  /* ---- A card is on the board at once and fills in when the video is found. That also works after a restart or a redo. ---- */
  const busy = new Set(); const line = [];
  function begin(id) { if (busy.has(id) || line.includes(id) || item(id)?.video.state !== 'looking') return; line.push(id); next(); }
  function next() { while (busy.size < MOST_AT_ONCE && line.length) { const id = line.shift(); busy.add(id); fill(id).catch((error) => console.error('Could not look for a video:', error)).then((changed) => { busy.delete(id); if (changed) begin(id); next(); }); } }
  async function fill(id) {
    const { ask } = item(id)?.video || {}; if (!ask) return false; let patch;
    try { const { title, others, ...v } = await resolve(ask); patch = { title: String(title || 'Video').slice(0, 200), video: { ...tidy(v), state: 'ready', ask, ...(others?.length && { others }) } }; } catch (error) {
      if (!error.plain && !['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH'].includes(error.code)) console.error('Could not get a video:', error.message);
      const state = error.state || (error.offline || !error.plain ? 'offline' : 'missing'); patch = { ...(error.title && { title: String(error.title).slice(0, 200) }), video: { ...tidy(error.at || {}), state, note: error.plain ? error.message : OFFLINE, ask } };
    }
    const now = item(id); if (now?.video.state !== 'looking' || JSON.stringify(now.video.ask) !== JSON.stringify(ask)) return true; // removed, or changed to another wish meanwhile
    const save = (what) => store.commit([{ op: 'update', id, patch: what }], { label: 'Found the video', undoable: false });
    try { save(patch); } catch (error) { console.error('Could not keep a video:', error.message); save({ video: { state: 'missing', note: 'That video cannot be shown', ask } }); } return false;
  }
  const tidy = ({ from, id, url, by, length, live, start, picture }) => Object.fromEntries(Object.entries({ from, id, url, by: by && String(by).slice(0, 100), length, live, start, picture }).filter(([, v]) => v));
  store.on('board', ({ ops }) => { for (const op of ops) if (op.op === 'add' ? op.item.type === 'video' : op.op === 'update' && op.patch.video) begin(op.item?.id || op.id); });
  setTimeout(() => { for (const id of store.board.order) begin(id); }, 0).unref?.();

  /** Puts a card on the board for a wish: one of url, find, newest or screen. */
  async function add({ find, newest, url, screen, at }, place) {
    let ask = screen ? await onScreen(String(screen)) : url ? { url: String(url) } : newest ? { newest: String(newest) } : { find: String(find || '').trim() }; if (ask.find === '') throw no('Say what the video should be about');
    if (ask.url) { const plain = publicAddress(ask.url); if (!plain) throw no('That is not a public web address'); ask = { url: plain.href }; }
    const title = ask.url ? 'Video' : ask.newest ? `Newest video from ${ask.newest}` : ask.find; return store.commit([{ op: 'add', item: { type: 'video', title: title.slice(0, 200), video: { state: 'looking', ask }, by: 'board', ...place(at) } }], { label: 'Added a video' });
  }
  function again(id) { const it = item(id); if (!it) throw no('That video is no longer on the board'); if (it.video.state !== 'looking' && it.video.ask) store.commit([{ op: 'update', id, patch: { video: { state: 'looking', ask: it.video.ask } } }], { label: 'Looked again', undoable: false }); return {}; }

  /* ---- What the page asks for ---- */
  async function sendFile(id, url, req, res) {
    const stop = new AbortController(); res.on('close', () => stop.abort()); const { range } = req.headers; const wanted = /^bytes=\d*-\d*$/.test(range || '') ? { range } : {};
    const got = await openPublic(url, { ...web, signal: stop.signal, headers: { 'accept-encoding': 'identity', ...wanted } }); const up = got.res; const type = mediaType(String(up.headers['content-type'] || ''), got.url);
    if (![200, 206, 416].includes(up.statusCode) || !type) { up.destroy(); throw no(type ? 'The site did not hand over this video' : 'That is not a video', { status: 502 }); }
    const headers = { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" };
    if (LIST.test(type)) { const parts = []; let size = 0; for await (const part of up) { size += part.length; if (size > 4_000_000) throw no('That list is too long', { status: 502 }); parts.push(part); } const text = throughBoard(Buffer.concat(parts).toString('utf8'), got.url, (to) => `/video/${id}/part?u=${encodeURIComponent(to)}&s=${signed(id, to)}`); res.writeHead(200, headers); res.end(text); return; }
    for (const name of ['content-length', 'content-range', 'accept-ranges']) if (up.headers[name]) headers[name] = up.headers[name]; res.writeHead(up.statusCode, headers); pipeline(up, res, () => {});
  }
  async function sendPicture(v, res) {
    const at = v.from === 'youtube' ? [`https://i.ytimg.com/vi/${v.id}/hq720.jpg`, `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`] : [v.picture]; let got = null;
    for (const address of at.filter(Boolean)) { got = await openPublic(address, web).catch(() => null); if (got?.res.statusCode === 200 && /^image\/(?:jpeg|png|webp|gif)/.test(got.res.headers['content-type'] || '')) break; got?.res.destroy(); got = null; }
    if (!got) throw no('There is no picture of it', { status: 404 }); res.writeHead(200, { 'content-type': got.res.headers['content-type'], 'cache-control': 'private, max-age=3600', 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; sandbox" }); pipeline(got.res, res, () => {});
  }
  /** Answers everything under /video/ and /api/video. False when it is none of these. `place` gives the free spot near a point, `body` reads what was sent. */
  async function handle(req, res, url, { body, place, json }) {
    const path = url.pathname; const post = req.method === 'POST' && path.match(/^\/api\/video(\/again)?$/); const get = req.method === 'GET' && path.match(/^\/video\/([\w-]{1,80})\/(player|file|part|picture)$/); if (!post && !get) return false;
    try {
      if (post) { const sent = await body(); if (post[1]) { json(res, 200, again(String(sent.id))); return true; } const { rev, applied } = await add(sent, place); json(res, 200, { id: applied[0].item.id, n: applied[0].item.n, rev }); return true; }
      const [, id, what] = get; const it = item(id); if (!it) throw no('That video is no longer on the board', { status: 404 }); const v = it.video;
      // A drawing has no address of its own, so whatever it asks for here comes from elsewhere.
      if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') throw no('Only the board plays its videos', { status: 403 });
      if (what === 'picture') { await sendPicture(v, res); return true; } if (v.state !== 'ready') throw no('There is nothing to play yet', { status: 409 });
      if (what === 'player') { if (!HOST[v.from]) throw no('This video has no player of its own', { status: 409 }); const { headers, html } = playerPage(v, { origin: `http://${req.headers.host}`, start: Number(url.searchParams.get('start')) || 0, muted: url.searchParams.get('muted') === '1' }); res.writeHead(200, headers); res.end(html); return true; }
      if (v.from !== 'file') throw no('This video is not a file', { status: 409 }); const part = what === 'part' && url.searchParams.get('u'); if (what === 'part' && (!part || url.searchParams.get('s') !== signed(id, part))) throw no('That piece is not part of this video', { status: 403 });
      await sendFile(id, part || v.url, req, res); return true;
    } catch (error) { if (res.headersSent || res.destroyed) { res.destroy(); return true; } json(res, error.plain ? error.status || 409 : 502, { error: error.plain ? error.message : 'The site did not answer' }); return true; }
  }
  return { add, again, handle, resolve, onScreen };
}
export { FILE };
