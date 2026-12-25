// How old the data in a drawing is, in a few words for its head. "Live" is only said while it is true.
import { canBeLive, isBlank } from '../shared/ops.js';

const AT_ONCE = 5; // seconds between two looks, up to which it feels live
const LATE = 20; // seconds without a look after which it does not, whatever was promised. The news of a look comes every 10 seconds

/** In steps, so that the words stand still most of the time. */
export function agoWords(ms) {
  const s = Math.max(0, ms) / 1000; if (s < 10) return 'just now';
  if (s < 60) return `${Math.floor(s / 10) * 10} s ago`;
  return s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : `${Math.floor(s / 86400)} ${s < 172800 ? 'day' : 'days'} ago`;
}

/**
 * valueOf(feed) is what the server said about it, appOf(feed) the name of its app, when(at) a time in words.
 * Returns { text, title, mark: null | 'on' | 'held', failed, reading, blank }. The mark is there while the board keeps looking by itself.
 */
export function freshness(feeds, { valueOf, appOf, when, now = Date.now() }) {
  const plain = { text: '', title: '', mark: null, failed: false, reading: false, blank: false };
  const list = feeds.filter((f) => !isBlank(f)); if (!list.length) return { ...plain, text: 'Nothing looked up yet', blank: true };
  // A live one is read over and over. What it had stays on screen meanwhile, so that is no news.
  const states = list.map((feed) => { const v = valueOf(feed); return { feed, v, live: feed.live && v?.live, state: !v ? 'loading' : v.state === 'loading' && feed.live && v.data != null ? 'ready' : v.state }; });
  const reading = states.find((s) => s.state === 'loading'); if (reading) return { ...plain, text: `Reading ${appOf(reading.feed)}`, reading: true };
  const ages = states.map((s) => s.v.at).filter(Boolean); const old = ages.length ? when(Math.min(...ages)) : '';
  const failed = states.find((s) => s.state === 'failed');
  if (failed) return { ...plain, text: states.some((s) => s.state === 'ready') ? `${appOf(failed.feed)} was not read` : old ? `Not updated since ${old}` : 'Could not be read', title: failed.v.error || '', failed: true };
  const live = states.filter((s) => s.live); if (!live.length) return { ...plain, text: `Updated ${old}` };

  const is = (state) => live.find((s) => s.live.state === state); const note = (s) => String(s.live.note || '').trim().replace(/\.$/, '');
  const looked = Math.min(...live.map((s) => s.v.at || 0)); const every = Math.max(...live.map((s) => s.live.every || 0)); const changed = Math.max(...live.map((s) => s.v.changedAt || 0));
  const title = [every > 0 && `Looks every ${every < 1.5 ? 'second' : every < 120 ? `${Math.round(every)} seconds` : `${Math.round(every / 60)} minutes`}`, changed && `Last change ${when(changed)}`].filter(Boolean).join('. ');
  const held = (text, s) => ({ ...plain, text, title: [note(s), `Last looked ${when(looked)}`].filter(Boolean).join('. '), mark: 'held' });
  const off = is('off'); if (off) return { ...held(note(off) || 'Not checking right now', off), mark: null };
  const away = is('away'); if (away) return held(note(away) || `${appOf(away.feed)} is on another page`, away);
  const checked = `hecked ${agoWords(now - looked)}`;
  const slow = is('slow'); if (slow) return held(`Slow, c${checked}`, slow);
  if (now - looked > Math.max(LATE, every * 2 + 10) * 1000) return held(`C${checked}`, live[0]);
  // Something beside it that nobody keeps looking at would make "Live" half a truth.
  const beside = states.some((s) => !s.live && canBeLive(s.feed));
  return { ...plain, text: every > AT_ONCE ? `C${checked}` : beside ? 'Partly live' : 'Live', title, mark: 'on' };
}
