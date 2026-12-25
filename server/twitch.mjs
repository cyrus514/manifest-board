// Who is live on Twitch, from each channel's own public page. No account, no key, and nothing off the Claude plan.
const NAME = /^[a-z0-9_]{2,25}$/i;
const LOGO = /^https:\/\/static-cdn\.jtvnw\.net\/[\w./%-]+$/;
const FRESH = 60_000; const MOST = 20;

/** Channel names out of what a person typed or pasted: commas, spaces, @names and links all work. */
export const channelsIn = (text) => [...new Set(String(text || '').split(/[\s,;]+|\band\b/i).map((w) => w.replace(/^(?:https?:\/\/)?(?:www\.|m\.)?twitch\.tv\//i, '').replace(/^@/, '').replace(/[/?#].*$/, '').toLowerCase()).filter((w) => NAME.test(w)))].slice(0, MOST);

const decode = (text) => text.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"' })[e] || "'");
/** What one channel page says. `live` is null when the page does not say. */
export function readChannel(name, html) {
  const nothing = { name, shown: name, found: false, live: null, title: null, since: null, logo: null, url: `https://www.twitch.tv/${name}` };
  const called = decode(html.match(/<title>([^<]*)/)?.[1] || '').trim(); if (!called) return nothing;
  if (called === 'Twitch') return { ...nothing, live: false };
  const graph = [...html.matchAll(/<script type="application\/ld\+json">([^]*?)<\/script>/g)].flatMap(([, text]) => { try { const d = JSON.parse(text); return d['@graph'] || [d]; } catch { return []; } });
  const on = graph.find((x) => x['@type'] === 'VideoObject' && x.publication?.isLiveBroadcast === true); const about = graph.find((x) => x['@type'] === 'ProfilePage')?.mainEntity;
  const picture = about?.image || html.match(/<meta property="og:image" content="([^"]+)/)?.[1] || ''; const since = Date.parse(on?.publication?.startDate);
  return { ...nothing, found: true, shown: about?.name || called.replace(/ - (?:Live on )?Twitch$/, ''), live: Boolean(on), title: on?.description ? String(on.description).slice(0, 200) : null, since: Number.isFinite(since) ? since : null, logo: LOGO.test(picture) ? picture.replace(/300x300(?=\.\w+$)/, '70x70') : null };
}

const channels = new Map(); const logos = new Map();
async function get(url, fetcher) { const res = await fetcher(url, { signal: AbortSignal.timeout(10_000), headers: { 'accept-language': 'en' } }); if (!res.ok) throw new Error(`${res.status}`); return res; }
/** A drawing has no network, so it gets the logo itself. */
async function picture(url, fetcher) {
  if (!url) return null; if (logos.has(url)) return logos.get(url);
  try {
    const res = await get(url, fetcher); const type = res.headers.get('content-type') || ''; const data = Buffer.from(await res.arrayBuffer());
    if (!/^image\/(?:png|jpeg|webp|gif)$/.test(type) || data.length > 60_000) return null;
    const uri = `data:${type};base64,${data.toString('base64')}`; logos.set(url, uri); return uri;
  } catch { return null; }
}
async function channel(name, fetcher, now) {
  const have = channels.get(name); if (have && now - have.at < FRESH) return have.data;
  const page = readChannel(name, await (await get(`https://www.twitch.tv/${name}`, fetcher)).text());
  const data = { ...page, logo: await picture(page.logo, fetcher) }; channels.set(name, { at: now, data }); return data;
}
/** Live ones first, then in the order they were named. One that did not answer says so by itself. */
export async function whoIsLive(text, { fetcher = fetch, now = Date.now() } = {}) {
  const names = channelsIn(text); const out = []; let failed = 0;
  for (let i = 0; i < names.length; i += 4) out.push(...await Promise.all(names.slice(i, i + 4).map((name) => channel(name, fetcher, now).catch(() => { failed += 1; return { ...readChannel(name, ''), found: null }; }))));
  if (names.length && failed === names.length) throw Object.assign(new Error('Twitch did not answer. Check the internet connection'), { plain: true });
  return { channels: [...out.filter((c) => c.live), ...out.filter((c) => !c.live)] };
}
