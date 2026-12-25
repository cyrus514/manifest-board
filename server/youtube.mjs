// The newest videos of YouTube channels, from YouTube's own public pages. No account, no key, and nothing off the Claude plan.
// People say a channel the way they call it ("the escape podcast"). YouTube's own search says which one that is.
const HOME = 'https://www.youtube.com'; const MOST = 6; const FRESH = 50_000; const DAY = 86_400_000;
const PICTURE = /^https:\/\/(?:yt3\.(?:googleusercontent|ggpht)\.com|i\.ytimg\.com)\/[\w./=%?&;-]+$/; const ID = /^[\w-]{11}$/; const CHANNEL = /^UC[\w-]{22}$/;
const VIDEOS = 'EgZ2aWRlb3PyBgQKAjoA'; // the "Videos" tab of a channel

/** Channels out of what a person typed: names with commas or "and" between them, @names and links. */
export const channelsNamed = (text) => {
  const seen = new Set();
  return String(text || '').split(/\s*[,;\n]\s*/).map((w) => w.trim().replace(/^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/(?:channel\/|c\/|user\/)?/i, '').replace(/(?<=^@?[\w.-]+)\/.*$/, '').replace(/[?#].*$/, '').replace(/\s+/g, ' ').slice(0, 60)).filter((w) => /[\p{L}\p{N}]/u.test(w) && !seen.has(w.toLowerCase()) && seen.add(w.toLowerCase())).slice(0, MOST);
};

/** Every object under a key, wherever it sits: YouTube moves things around inside its pages. */
function all(data, key, out = [], depth = 0) {
  if (!data || typeof data !== 'object' || depth > 60) return out;
  for (const [k, v] of Object.entries(data)) { if (k === key && v) out.push(v); else all(v, key, out, depth + 1); }
  return out;
}
const textOf = (v) => (typeof v === 'string' ? v : v?.content ?? v?.simpleText ?? (v?.runs || []).map((r) => r.text).join('')) || '';
export function dataIn(html) { const m = html.match(/ytInitialData\s*=\s*(\{[^]*?\});\s*<\/script>/); try { return m ? JSON.parse(m[1]) : null; } catch { return null; } }

/** The channels a search page lists, best match first. */
export const foundIn = (data) => all(data, 'channelRenderer').filter((c) => CHANNEL.test(c.channelId)).map((c) => {
  const words = [textOf(c.subscriberCountText), textOf(c.videoCountText)];
  return { id: c.channelId, name: textOf(c.title).slice(0, 100), handle: words.find((w) => /^@/.test(w)) || (c.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || '').match(/@[^/]+/)?.[0] || null, subscribers: words.find((w) => /subscriber/i.test(w))?.replace(/ subscribers?/i, '') || null };
});
const UNIT = { second: 1000, minute: 60_000, hour: 3_600_000, day: DAY, week: 7 * DAY, month: 30.4 * DAY, year: 365 * DAY, s: 1000, min: 60_000, m: 60_000, h: 3_600_000, d: DAY, w: 7 * DAY, wk: 7 * DAY, mo: 30.4 * DAY, y: 365 * DAY, yr: 365 * DAY };
/** "6 days ago" as a moment. Null for anything else. */
export function ago(text, now) { const m = String(text).match(/(\d+)\s*(second|minute|hour|day|week|month|year|min|mo|wk|yr|s|m|h|d|w|y)s?\.? ago/i); return m ? Math.round(now - Number(m[1]) * UNIT[m[2].toLowerCase()]) : null; }
/** The videos a channel page lists, newest first. What has not started yet is left out. */
export const videosIn = (data, now) => all(data?.contents ?? data, 'lockupViewModel').filter((v) => ID.test(v.contentId || '') && /VIDEO/.test(v.contentType || '')).map((v) => {
  const about = v.metadata?.lockupMetadataViewModel; const parts = all(about?.metadata, 'metadataParts').flat().map((p) => textOf(p?.text)); const badges = all(v.contentImage, 'thumbnailBadgeViewModel').map((b) => textOf(b.text));
  const when = parts.find((p) => / ago\b/.test(p)) || '';
  return { id: v.contentId, title: textOf(about?.title).slice(0, 200), postedAt: ago(when, now), length: badges.find((b) => /^\d+(?::\d\d)+$/.test(b)) || null, views: parts.find((p) => /view/i.test(p))?.replace(/ views?$/i, '') || null, live: badges.some((b) => /^live$/i.test(b)), soon: badges.some((b) => /upcoming|premiere/i.test(b)) || parts.some((p) => /^(?:premieres|scheduled)/i.test(p)) };
}).filter((v) => v.title && !v.soon).map(({ soon, ...v }) => v);

const channels = new Map(); const pages = new Map(); const pictures = new Map(); const dates = new Map(); let version = '2.20261222.00.00';
const plain = (message) => Object.assign(new Error(message), { plain: true });
async function get(url, fetcher, more = {}) {
  const res = await fetcher(url, { signal: AbortSignal.timeout(12_000), ...more, headers: { 'accept-language': 'en', cookie: 'SOCS=CAI', ...more.headers } }); if (!res.ok) throw new Error(`YouTube: ${res.status}`);
  return res;
}
/** One tab of a channel, as YouTube's own page asks for it: a tenth of the size of the page. The page itself when that does not work. */
async function tab(id, params, fetcher) {
  try {
    const data = await (await get(`${HOME}/youtubei/v1/browse?prettyPrint=false`, fetcher, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ context: { client: { clientName: 'WEB', clientVersion: version, hl: 'en' } }, browseId: id, params }) })).json();
    if (data?.contents) return data;
  } catch { /* the page then */ }
  if (params !== VIDEOS) return null;
  const data = dataIn(await (await get(`${HOME}/channel/${id}/videos`, fetcher)).text()); if (!data?.contents) throw new Error('YouTube: an unknown page'); return data;
}
/** A drawing has no network, so it gets the pictures themselves. */
async function picture(url, fetcher) {
  if (!url || !PICTURE.test(url)) return null; if (pictures.has(url)) return pictures.get(url);
  try {
    const res = await get(url, fetcher); const type = res.headers.get('content-type') || ''; const bytes = Buffer.from(await res.arrayBuffer()); if (!/^image\/(?:png|jpeg|webp)$/.test(type) || bytes.length > 60_000) return null;
    const uri = `data:${type};base64,${bytes.toString('base64')}`; pictures.set(url, uri); if (pictures.size > 60) pictures.delete(pictures.keys().next().value); return uri;
  } catch { return null; }
}
/** The minute a video came out, from its own page. The list only says "6 days ago". */
async function posted(id, fetcher) {
  if (dates.has(id)) return dates.get(id);
  try { const at = Date.parse((await (await get(`${HOME}/watch?v=${id}`, fetcher)).text()).match(/"(?:publishDate|uploadDate)":"([^"]{10,40})"/)?.[1]); if (!Number.isFinite(at)) return null; dates.set(id, at); if (dates.size > 200) dates.delete(dates.keys().next().value); return at; } catch { return null; }
}
async function find(name, fetcher, now) {
  const key = name.toLowerCase(); const have = pages.get(key); if (have && now - have.at < DAY) return have.list;
  let list;
  if (CHANNEL.test(name)) list = [{ id: name, name: null, handle: null, subscribers: null }];
  else {
    const html = await (await get(/^@[\w.-]{2,40}$/.test(name) ? `${HOME}/${name}/videos` : `${HOME}/results?search_query=${encodeURIComponent(name)}&sp=EgIQAg%253D%253D`, fetcher).catch((error) => { if (/^@/.test(name) && /404/.test(error.message)) return { text: () => '' }; throw error; })).text();
    version = html.match(/"INNERTUBE_CLIENT_VERSION":"([\d.]{8,30})"/)?.[1] || version; const data = dataIn(html); const own = data?.metadata?.channelMetadataRenderer;
    if (html && !data) throw new Error('YouTube: an unknown page');
    list = own?.externalId ? [{ id: own.externalId, name: own.title, handle: name, subscribers: null }] : foundIn(data);
  }
  pages.set(key, { at: now, list }); return list;
}
async function channel(asked, fetcher, now) {
  const [first, ...rest] = await find(asked, fetcher, now); const nothing = { asked, name: asked, handle: null, subscribers: null, found: false, live: null, logo: null, url: null, videos: [], others: [] };
  if (!first) return nothing;
  const have = channels.get(first.id); if (have && now - have.at < FRESH) return { ...have.data, asked, others: rest.slice(0, 4) };
  const data = await tab(first.id, VIDEOS, fetcher); const about = data.metadata?.channelMetadataRenderer; const videos = videosIn(data, now).slice(0, 5);
  const streams = all(data.contents, 'tabRenderer').find((t) => t.title === 'Live')?.endpoint?.browseEndpoint?.params; const live = videos.find((v) => v.live) || (streams ? videosIn(await tab(first.id, streams, fetcher).catch(() => null), now).find((v) => v.live) : null);
  if (videos[0]) { const at = await posted(videos[0].id, fetcher); if (at) { videos[0].postedAt = Math.min(at, now); videos[0].exact = true; } }
  const [logo, ...shots] = await Promise.all([picture(about?.avatar?.thumbnails?.at(-1)?.url?.replace(/=s\d+/, '=s88'), fetcher), ...videos.slice(0, 1).map((v) => picture(`https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`, fetcher))]);
  const out = { ...nothing, name: about?.title || first.name || asked, handle: first.handle || about?.vanityChannelUrl?.match(/@[^/]+$/)?.[0] || null, subscribers: first.subscribers, found: true, live: live ? { id: live.id, title: live.title } : false, logo, url: `${HOME}/channel/${first.id}`, videos: videos.map(({ live: on, ...v }, i) => ({ ...v, exact: Boolean(v.exact), picture: shots[i] || null })) };
  channels.set(first.id, { at: now, data: out }); return { ...out, others: rest.slice(0, 4) };
}
/** Each channel in the order it was named. One that did not answer says so by itself. */
export async function newestVideos(text, { fetcher = fetch, now = Date.now() } = {}) {
  const names = channelsNamed(text); let failed = 0;
  const list = await Promise.all(names.map((name) => channel(name, fetcher, now).catch((error) => { failed += 1; console.error(`Could not read "${name}" on YouTube:`, error.message); return { asked: name, name, handle: null, subscribers: null, found: null, live: null, logo: null, url: null, videos: [], others: [] }; })));
  if (names.length && failed === names.length) throw plain('YouTube did not answer. Check the internet connection');
  return { channels: list };
}
