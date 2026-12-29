// Videos: what a web address plays, what people say to get one, and what they say while it plays. No DOM: the server reads addresses with this too.
import { api } from '../shared/client.js';
import { byNumber } from '../shared/ops.js';
import { fold, keywords, NUMBER, Problem, stripTail, wordToNumber } from './words.js';

const rx = (source) => new RegExp(source, 'i');

/* ---------------- Addresses ---------------- */

const NOT_A_CHANNEL = new Set(['directory', 'videos', 'settings', 'subscriptions', 'inventory', 'drops', 'wallet', 'search', 'downloads', 'jobs', 'turbo', 'prime', 'store', 'p', 'friends', 'login', 'signup', 'popout']);
export const FILE = /\.(?:mp4|m4v|webm|mov|ogv|m3u8)$/i;
/** "1m30s", "90" or "1:30" as seconds. */
export function secondsIn(text) {
  const said = String(text || '').trim(); if (/^\d{1,3}(?::\d{1,2}){1,2}$/.test(said)) return said.split(':').reduce((sum, part) => sum * 60 + Number(part), 0);
  const m = said.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/); return m && said ? Number(m[1] || 0) * 3600 + Number(m[2] || 0) * 60 + Number(m[3] || 0) : 0;
}
/** What an address plays: an id at YouTube, Vimeo or Twitch, or a video file. Null for any other page. */
export function videoAt(text) {
  if (/^(?!https?:)[a-z][a-z0-9+.-]*:\/\//i.test(text)) return null; let url; try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`); } catch { return null; }
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase().replace(/^(?:www|m|music)\./, ''); const path = url.pathname.split('/').filter(Boolean); const q = url.searchParams;
  const start = Math.min(359_999, secondsIn(q.get('t') || q.get('start') || url.hash.match(/\bt=([\dhms]+)/)?.[1])); const at = (from, id) => ({ from, id, ...(start && { start }) });
  if (['youtu.be', 'youtube.com', 'youtube-nocookie.com'].includes(host)) {
    const id = host === 'youtu.be' ? path[0] : path[0] === 'watch' ? q.get('v') : ['shorts', 'live', 'embed', 'v'].includes(path[0]) ? path[1] : null; return /^[\w-]{11}$/.test(id || '') ? at('youtube', id) : null;
  }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') {
    const i = path.findLastIndex((p) => /^\d{5,12}$/.test(p)); const key = q.get('h') || path[i + 1]; return i < 0 ? null : at('vimeo', path[i] + (/^[0-9a-f]{6,20}$/.test(key || '') ? `/${key}` : ''));
  }
  if (host === 'twitch.tv' || host === 'player.twitch.tv') {
    const video = (q.get('video') || (path[0] === 'videos' ? path[1] : /^(?:v|video)$/.test(path[1] || '') ? path[2] : '') || '').replace(/^v/, ''); if (/^\d{5,15}$/.test(video)) return at('twitch-video', video);
    const name = (q.get('channel') || (path.length === 1 ? path[0] : '')).toLowerCase(); return /^[a-z0-9_]{2,25}$/.test(name) && !NOT_A_CHANNEL.has(name) ? { from: 'twitch', id: name } : null;
  }
  if (FILE.test(url.pathname)) { url.protocol = 'https:'; return { from: 'file', url: url.href }; }
  return null;
}
/** The page of a video at its own site, to open in a browser. */
export const addressOf = (v) => ({ youtube: `https://www.youtube.com/watch?v=${v.id}`, vimeo: `https://vimeo.com/${v.id}`, twitch: `https://www.twitch.tv/${v.id}`, 'twitch-video': `https://www.twitch.tv/videos/${v.id}` })[v.from] || v.url || null;
export const siteOf = (v) => ({ youtube: 'YouTube', vimeo: 'Vimeo', twitch: 'Twitch', 'twitch-video': 'Twitch' })[v.from] || (v.url ? new URL(v.url).hostname.replace(/^www\./, '') : '');

/* ---------------- Getting one ---------------- */

const LINK = /https?:\/\/[^\s"'<>]+|(?<![\w@.])(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be|vimeo\.com|twitch\.tv)\/[^\s"'<>]+/gi;
const PLAY = '(?:play|watch|start|stream|put on|listen to|turn on)';
const FETCH = '(?:show|get|find|give|fetch|grab|take|pull(?: up| over| in)?|bring(?: up| over| in)?|open|load|look up|look for|search for|see|use|send|share)';
const PLACE = '(?:put|add|pin|save|place|drop|stick|paste|embed|move|copy)';
const WANT = "(?:(?:i (?:want|need|would like|wanna)|i'd (?:like|love)|let's|let me|can i|could i)(?: to)?(?: (?:have|see|watch|play|get))? )";
const VERB = `(?:${PLAY}|${FETCH}|${PLACE})`;
const CLIP = '(?:video clip|music video|video|vid|clip|trailer|livestream|live stream)';
const SHOWN = '(?:movie|film|stream|show|episode)';
const TO_BOARD = '(?:,? (?:and (?:play|put|show) it )?(?:here|(?:on|onto|to|in) (?:the |my |this )?(?:board|whiteboard|canvas)))';
const BROWSER = '(?:(?:web |internet )?browser|google chrome|chrome|safari|firefox|microsoft edge|edge|brave|arc|helium|opera|vivaldi|chromium|dia|zen|orion)';
const THERE = `(?:in|on|from|at|inside|of) (?:(?:my|the|a|your|this|another|other|that|open) )*(?:${BROWSER}(?: (?:window|tab|app|browser))?|(?:browser )?(?:tab|window)|screen)`;
const OPEN_NOW = "(?:(?:that |which )?(?:(?:i|we)(?:'ve| have)? (?:got )?(?:currently |just |already )?(?:open|opened|on|up)|(?:i'm|i am|we're|we are) (?:currently |just )?(?:watching|playing|on|looking at)|(?:is|that's|thats|it's) (?:currently |already |now )?(?:open|playing|on|showing|up)|open|playing))";
const PLAYS_NOW = "(?:(?:i'm|i am|we're|we are) (?:currently |just )?(?:watching|playing)|(?:is|'s) (?:currently |already |now )?playing)";
const NEWEST = '(?:newest|latest|most recent|last|new)';
/** Their own things, and things of the board: no search on YouTube has them. */
const OWN = /\b(?:my|mine|our|ours|session|sessions|board|card)\b/i;
/** "Add a note saying watch the video about bikes" is a note, whatever it says. */
const OTHER_THING = /\b(?:notes?|stick(?:y|ies)|text|box|circle|frame|arrow|labels?|cards?|charts?|graphs?|tables?|lists?|checklist|timer|reminder|saying|says?|reading|called|named|titled|that|which|:)\b/i;
/** "The last clip", "the next one": that is one of several which are there already, such as in a video editor, and no search finds it. */
const WHICH = /^(?:(?:very |whole |other |same |current |long(?:est)? |short(?:est)? )*(?:first|second|third|fourth|fifth|sixth|\d+(?:st|nd|rd|th)|last|next|previous|prev|other|same|current|whole|left|right|top|bottom|middle|longest|shortest|selected|marked)(?: (?:one|two|three|few|\d+))?)$/i;
const VAGUE = /^(?:(?:some|any)(?:thing|one)?|something|anything|(?:a )?(?:good|nice|random|new|short|funny|cool)|else)?$/i;

const add = (wish, play, say) => ({ kind: 'view', action: 'video', args: { do: 'add', ...wish, play }, say });
const clean = (text) => text.replace(/^["'\s,]+|["'\s,.!?]+$/g, '').replace(/\s+/g, ' ').trim();
const looking = (text, play) => add({ find: clean(text).slice(0, 160) }, play, `Looking for a video: ${clean(text).slice(0, 80)}`);
const ask = () => { throw new Problem('Say what the video should be about, or paste its link. For example "play a video about baking bread"', 'info'); };

/** "Play https://...", "put this on the board https://...". Words that ask for something else, such as a summary, are for Claude. */
function linked(cmd) {
  const links = cmd.match(LINK) || []; if (links.length !== 1) return null;
  const url = links[0].replace(/[),.;!]+$/, ''); const video = videoAt(url); const rest = clean(cmd.replace(links[0], ' ').replace(/[":,]/g, ' ')).toLowerCase();
  const verb = rest.match(rx(`^${WANT}?(${VERB})?\\b`))?.[1] || ''; const plain = rx(`^${WANT}?(?:${VERB}\\b)?(?:\\s*\\b(?:me|us|this|the|that|a|an|my|new|youtube|vimeo|twitch|${CLIP}|${SHOWN}|channel|one|link|page|site|website|from|at|on|onto|in|to|here|board|whiteboard|for|it|and|play|start|watch|up|please)\\b)*$`);
  if (!plain.test(rest)) return null;
  const isClip = rx(`\\b(?:${CLIP}|${SHOWN})\\b`).test(rest); if (!video && !/^(?:play|stream|put on|listen to)$/.test(verb) && !isClip) return null;
  if (video?.from === 'twitch' && /^(?:watch|add)$/.test(verb) && !isClip && !/\bboard\b/.test(rest)) return null; // that keeps an eye on the channel, in the Twitch list
  const play = !verb ? isClip : !rx(`^${PLACE}$`).test(verb) || /\b(?:play|start|watch)\b/.test(rest);
  return add({ url: /^https?:/i.test(url) ? url : `https://${url}` }, play, 'Getting the video');
}
/** "The video I have open in my browser", "this video in Chrome", "put what I'm watching on the board". */
function browsed(cmd) {
  const board = TO_BOARD; const lead = `^${WANT}?(?:(${VERB}) (?:me )?(?:over )?)?`;
  const m = cmd.match(rx(`${lead}(?:the|this|that|my|a|whatever) (?:[\\w-]+ ){0,3}?(?:${CLIP}|${SHOWN})(${board})?(?: (${OPEN_NOW}))?(?: (?:right )?now)?(${board})?(?: (${THERE}))?(${board})?(?:,? and (?:play|start) it)?$`));
  const found = m ? m[3] || m[5] || (/\b(?:this|that) /i.test(cmd) && (m[2] || m[4] || m[6])) : (cmd.match(rx(`${lead}(?:what|whatever|the thing|the one|it|this|that)(?: that)?(?: ?(${PLAYS_NOW}))(?: (?:right )?now)?(${board})?(?: (${THERE}))?(${board})?$`)) || [])[2];
  const [, verb = ''] = cmd.match(rx(lead)) || []; if (!found || (!m && /^(?:show|see|find)$/i.test(verb) && !rx(THERE).test(cmd))) return null;
  return add({ screen: cmd.slice(0, 300) }, !verb || !rx(`^${PLACE}$`).test(verb) || /\b(?:play|start) it\b/i.test(cmd), 'Looking in your browser');
}
/** "Play the newest video from the escape podcast", "put on mkbhd's latest video". */
function newest(cmd) {
  const lead = `^${WANT}?(${VERB}) (?:me )?`; const kind = '(?:youtube )?(?:video|vid|upload|episode|clip|stream|podcast)'; const tail = '(?: (?:on|from) (?:youtube|you tube))?';
  const m = cmd.match(rx(`${lead}(?:the |a )?(?:very )?${NEWEST} ${kind}(?: (?:posted|uploaded|made|out|released))? (?:from|by|of|on|off) (.+?)${tail}(${TO_BOARD})?$`)) || cmd.match(rx(`${lead}(.+?)(?:'s|s'|') (?:very )?${NEWEST} ${kind}${tail}(${TO_BOARD})?$`)); if (!m) return null;
  const name = clean(m[2]).replace(/^(?:the )?(?:youtube )?channel (?:called |named )?/i, '').replace(/(?:'s)? (?:youtube )?channel$/i, ''); if (!name || name.length > 60 || OWN.test(name) || OTHER_THING.test(name) || /^(?:youtube|it|them|that|this)$/i.test(name)) return null;
  return add({ newest: name }, !rx(`^${PLACE}$`).test(m[1]), `Looking for the newest video from ${name}`);
}
/** "Get me a video about fixing a bike chain", "play the dune trailer", "play some lofi music", "put on bob ross on twitch". */
function searched(cmd) {
  const lead = `^${WANT}?(?:(${VERB}) (?:me )?(?:up )?)`; const m = cmd.match(rx(`${lead}(.+)$`)) || cmd.match(rx(`^${WANT}()(.+)$`)); if (!m) return null;
  const verb = (m[1] || 'get').toLowerCase(); const plays = rx(`^${PLAY}$`).test(verb); const play = !rx(`^${PLACE}$`).test(verb); let what = clean(m[2].replace(rx(`${TO_BOARD}$`), ''));
  const site = what.match(/^(.+?) (?:on|from|off) (youtube|you tube|vimeo|twitch)$/i); if (site) what = clean(site[1]);
  if (site && /^twitch$/i.test(site[2])) {
    const name = what.replace(/(?:'s)? (?:live ?stream|stream|channel)$/i, ''); const channel = name.toLowerCase().replace(/^the /, '').replace(/[^a-z0-9_]/g, '');
    if (!play || (/^watch$/.test(verb) && name === what) || VAGUE.test(name) || /\b(?:who|what|streamers?|channels|list)\b/i.test(name) || !/^[a-z0-9_]{2,25}$/.test(channel)) return null; return add({ url: `https://www.twitch.tv/${channel}` }, true, `Looking for ${name} on Twitch`);
  }
  const REL = "(?:(?:that |which )?(?:about|of|on|for|showing|shows|explaining|explains|with|called|titled|named|teaching(?: me)?|teaches(?: me)?)|by|from|where|on how|about how|how|to)";
  const c = what.match(rx(`^(?:(a|an|the|some|another|any|one|that|this|your|my|our)\\s+)?(?:(.+?)\\s+)?(${CLIP}${plays ? '|videos|clips|vids' : ''})(?:\\s+(${REL})\\s+(.+))?$`));
  if (c) {
    const [, article = '', before = '', kind, join = '', after = ''] = c; const about = rx('^(?:by|from|where|how|to)$').test(join) ? (/^(?:by|from)$/i.test(join) ? after : `${join} ${after}`) : after;
    // "Move the beach clip to the front" says where something goes that is there already. Only "a video to fall asleep" says what it is about.
    if (/^(?:move|copy)$/.test(verb) || (/^to$/i.test(join) && (!play || /^(?:put|add|use|place|drop|insert)\b/i.test(after))) || (!about && WHICH.test(before))) return null;
    if (OWN.test(`${article} ${before}`) || OTHER_THING.test(before) || (/^(?:of|from|with|by|that shows|showing)$/i.test(join) && OWN.test(after)) || /\bsession #?\d/i.test(after)) return null;
    if (VAGUE.test(before) && !about) { if (/^(?:the|this|that)$/i.test(article)) return null; return ask(); }
    const keep = /trailer|music video|live ?stream/i.test(kind) ? kind : ''; return looking([VAGUE.test(before) ? '' : before, keep && !about ? keep : '', about, keep && about ? keep : ''].filter(Boolean).join(' '), play);
  }
  if (!plays) return null;
  const heard = what.replace(/^(?:a|an|the|some|any|another)\s+/i, '');
  if (site) return VAGUE.test(heard) ? ask() : looking(heard, true);
  if (!/^(?:play|put on|listen to|watch)$/.test(verb) || OWN.test(what) || OTHER_THING.test(what)) return null;
  const media = verb === 'watch' ? /\b(?:movie|film|documentary|tutorial|livestream)\b/i : /\b(?:songs?|music|tracks?|tunes?|album|playlist|podcast|soundtrack|lo-?fi|beats|movie|film|documentary|tutorial|episode|livestream|concert|sounds? of)\b/i; if (!media.test(what)) return null;
  if (/^(?:songs?|tracks?|tunes?|album|playlist|podcast|soundtrack|movie|film|documentary|tutorial|episode|livestream|concert)$/i.test(heard) || VAGUE.test(heard)) { if (/^(?:the|that|this) /i.test(what)) return null; return ask(); }
  return looking(heard, true);
}
/** "Search youtube for how to tie a tie": the best match and three others, and nothing starts by itself. */
function looked(cmd) { const m = cmd.match(/^(?:search|look on|check) (?:on )?youtube for (.+)$/i); return m && !/\bvideos\b/i.test(m[1]) ? looking(m[1], false) : null; }

/* ---------------- While it plays ---------------- */

const IT = '(?:it|this|that|(?:the|this|that|my) (?:video|vid|clip|music|song|sound|audio|movie|film|stream|trailer|player|playback|volume)|video|playback)';
const UNIT = '(?:s|sec|secs|seconds?|m|min|mins|minutes?|h|hrs?|hours?)';
const AMOUNT = `(?:(?:a|an|half a|a half|${NUMBER}|a few|a couple(?: of)?) ${UNIT}|\\d+ ?${UNIT})(?:(?: and)? (?:a half|${NUMBER}(?: ${UNIT})?))?`;
const PIECE = new RegExp(`(half an?|a half|a few|a couple(?: of)?|an?|${NUMBER}) ?(${UNIT})\\b`, 'gi');
/** "Half a minute", "2 minutes 30", "a few seconds", as seconds. */
export function spanOf(text) {
  const low = String(text).toLowerCase().trim(); let sum = 0; let unit = 1;
  for (const [, much, u] of low.matchAll(PIECE)) { unit = /^h/.test(u) ? 3600 : /^m/.test(u) ? 60 : 1; sum += unit * (/half/.test(much) ? 0.5 : /few/.test(much) ? 5 : /couple/.test(much) ? 2 : /^an?$/.test(much) ? 1 : wordToNumber(much)); }
  if (/ and a half$/.test(low)) sum += unit / 2; const loose = unit === 60 && low.match(rx(`${UNIT}(?: and)? (${NUMBER})$`)); return Math.round(sum + (loose ? wordToNumber(loose[1]) : 0));
}
const clockWords = (s) => (s % 60 || s < 60 ? (s > 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} ${s === 1 ? 'second' : 'seconds'}`) : `${s / 60} ${s === 60 ? 'minute' : 'minutes'}`);
const ORDINAL = { first: 0, '1st': 0, second: 1, '2nd': 1, third: 2, '3rd': 2, fourth: 3, '4th': 3, last: -1 };

/** Which video on the board the words are about: a number, words of its title, or the one that plays or was used last. */
function filmIn(phrase, ctx) {
  const films = ctx.board.order.map((id) => ctx.board.items[id]).filter((i) => i.type === 'video'); const said = clean(phrase || '').replace(/^(?:with|on|for|of|in) /i, '');
  const n = said.match(rx(`^(?:(?:the )?(?:video|number|card|clip) )?#?(${NUMBER})$`)); if (n) { const it = byNumber(ctx.board, wordToNumber(n[1])); return it?.type === 'video' ? it : null; }
  if (!said || rx(`^${IT}$`).test(said)) {
    const of = (ids) => (ids || []).map((id) => ctx.board.items[id]).find((i) => i?.type === 'video'); const about = ctx.selection.length ? ctx.selection : ctx.recent || [];
    // "It" is what they picked or did last. Only when that is no video, and none plays, is it something else.
    if (/^(?:it|this|that)$/i.test(said)) { const picked = of(ctx.selection); if (picked) return picked; if (ctx.selection.length || (about.length && !of(about) && !ctx.video?.playing?.length)) return null; }
    return of(ctx.video?.playing) || of(ctx.selection) || of([ctx.video?.last]) || of(ctx.recent) || [...films].sort((a, b) => b.createdAt - a.createdAt)[0] || null;
  }
  const words = keywords(said.replace(rx(`\\b(?:${CLIP}|${SHOWN}|song|one)\\b`), ' ')); if (!words.length) return null;
  const fits = films.filter((f) => { const title = ` ${fold(`${f.title || ''} ${f.video?.by || ''}`)} `; return words.every((w) => title.includes(` ${w}`)); }); return fits.length === 1 ? fits[0] : null;
}
const work = (what, film, say, more = {}) => ({ kind: 'view', action: 'video', args: { do: what, ids: [film.id], ...more }, say });

/** What people say to a player. Only when there is a video on the board, and only what is clearly for it. */
function controlled(cmd, ctx) {
  const films = ctx.board.order.some((id) => ctx.board.items[id].type === 'video');
  if (!films) { if (/^(?:play|pause|mute|unmute)(?: (?:the |this |that )?(?:video|clip))?$/i.test(cmd)) throw new Problem('There is no video on the board. Say "play a video about baking bread", or give a link', 'info'); return null; }
  const on = Boolean(ctx.video?.playing?.length); const of = (phrase) => filmIn(phrase, ctx); const last = of(''); const lately = on || [...ctx.selection, ...(ctx.recent || [])].some((id) => ctx.board.items[id]?.type === 'video'); let m; let film;

  // A drawing that is being made is stopped first: "stop" has always meant that.
  if ((m = cmd.match(/^(pause|stop|halt)(?: playing)?(?: (.+))?$/i)) && !(/^(?:stop|halt)$/i.test(m[1]) && !/ playing$/i.test(cmd) && (m[2] ? /^(?:it|this|that)$/i.test(m[2]) && (!on || ctx.busy) : !on || ctx.busy)) && (film = of(m[2]))) return work('pause', film, `Paused ${film.n}`);
  if (/^(?:skip|close|remove|get rid of|block)(?: past)?(?: the| this| that| these| those)? (?:ads?|adverts?|advertisements?|commercials?)$/i.test(cmd)) throw new Problem(`The board does not skip advertisements. Press Use on ${last.n}, then the player's own button for it`, 'info');

  if (/^(?:start (?:it |the video |this )?over|start again|(?:play |start )?(?:it |the video |this )?(?:again )?from the (?:start|beginning|top)|play it again|play that again|replay(?: it| the video)?)$/i.test(cmd) && lately) return work('to', last, `Playing ${last.n} from the start`, { at: 0 });
  if ((m = cmd.match(/^(?:restart|replay|start over|rewatch) (.+)$/i) || cmd.match(/^(?:play|start) (.+?)(?: again)? from the (?:start|beginning|top)$/i)) && (film = of(m[1]))) return work('to', film, `Playing ${film.n} from the start`, { at: 0 });

  // The one that was found is not it: the next of the others.
  if (lately && (/^(?:(?:play|show|try|go to|use|take|give|skip to|put on|watch)(?: me)? )?(?:the |a |an )?(?:next|other|another|different)(?: (?:one|video|clip|result|match))(?: instead)?$/i.test(cmd) || /^(?:play next|next video|skip (?:it|this|that)(?: one| video)?|(?:not|wrong) (?:this|that|the right)?\s?(?:one|video)|(?:this|that|it)(?:'s| is)(?: not|n't) (?:it|the (?:right )?(?:one|video))|(?:this|that|it)(?:'s| is) the wrong (?:one|video))$/i.test(cmd))) return work('next', last, `Playing another one in ${last.n}`);
  if (lately && (m = cmd.match(/^(?:play|try|use|take|put on|watch) the (\w+)(?: (?:one|video|result|match))?$/i)) && m[1].toLowerCase() in ORDINAL) return work('next', last, `Playing another one in ${last.n}`, { pick: ORDINAL[m[1].toLowerCase()] });
  if (lately && /^(?:show|see|list|give)(?: me)?(?: the)? (?:others|other (?:ones|videos|results|matches|options|choices))$/i.test(cmd)) return work('others', last, `These fit too. Press one, or say "next one"`);

  if ((m = cmd.match(rx(`^(?:open|watch|show|see|play)(?: me)? (${IT}|(?:video |number |#)?${NUMBER})? ?(?:in|on|with) (?:(?:my|the|a) )*(?:${BROWSER}|youtube|vimeo|twitch)$`))) && !(/^play/i.test(cmd) && /video/i.test(m[1] || '')) && (film = of(m[1]))) return work('open', film, `Opened ${film.n} in your browser`);
  if ((m = cmd.match(/^use (.+)$/i)) && (film = of(m[1]))) return work('use', film, `Now you can press the buttons in ${film.n}. Press Done when you finish`);
  if ((m = cmd.match(/^(?:try|look|load)(?: (it|this|that))? again$/i)) && lately && last.video.state !== 'ready') return work('again', last, `Looking again for ${last.n}`);

  if ((m = cmd.match(rx(`^(mute|silence|unmute|un-mute)(?: (.+))?$`))) && (film = of(m[2]))) return work('mute', film, '', { on: !/^un/i.test(m[1]) });
  if ((m = cmd.match(/^(?:(?:turn|switch) )?(?:the )?(?:sound|audio|volume) (off|on)(?: (?:on|for|of|in) (.+))?$/i) || cmd.match(/^(?:turn|switch) (off|on) the (?:sound|audio|volume)(?: (?:on|for|of|in) (.+))?$/i)) && (film = of(m[2]))) return work('mute', film, '', { on: /off/i.test(m[1]) });
  if ((m = cmd.match(rx(`^(?:(?:set|turn|put|change) )?(?:the )?(?:volume|sound)(?: (?:to|at))? (${NUMBER})(?: ?%| percent)?$`)))) return work('volume', last, '', { to: Math.min(100, wordToNumber(m[1])) / 100 });
  if ((m = cmd.match(rx(`^(?:turn|make|put) (${IT}|(?:video )?#?${NUMBER}) (?:(?:a (?:little )?bit|a little|a lot|much|way) )?(up|down|louder|quieter|softer)(?: (?:a (?:little )?bit|a little|a lot))?$`)) || cmd.match(/^()(?:(?:turn the )?(?:volume|sound) |(?:a (?:little )?bit |a little |a lot |much )?)(up|down|louder|quieter|softer)$/i)) && (m[1] || !/^(?:up|down|softer)$/i.test(cmd)) && (lately || /volume|sound|loud|quiet/i.test(cmd)) && (film = of(m[1]))) return work('volume', film, '', { by: /up|loud/i.test(m[2]) ? 0.2 : -0.2 });

  const back = /\b(?:back|backwards?|rewind)\b/i.test(cmd); const span = cmd.match(rx(`(?<![\\w:])(${AMOUNT})(?![\\w:])`))?.[1]; const HOW = '(?:ahead|forwards?|on|back|backwards?|further|in|by)';
  if (span && rx(`^(?:skip|jump|go|move|fast[- ]?forward|forward|seek|advance|rewind|back)(?: (?:${IT}))?(?: ${HOW})*(?: the (?:first|next|last))? ${span.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?: ${HOW})*(?: (?:on|in) .+)?$`).test(cmd)) { const s = spanOf(span); if (s) return work('skip', last, `Skipped ${clockWords(s)} ${back ? 'back' : 'ahead'} in ${last.n}`, { by: back ? -s : s }); }
  if ((m = cmd.match(rx(`^(?:skip|fast[- ]?forward|rewind)(?: (?:${IT}))?(?: (?:ahead|forwards?|back|backwards?|on|a (?:little )?bit|by))*(?: (${NUMBER}))?$`))) && (on || !/^skip$/i.test(cmd))) { const s = m[1] ? wordToNumber(m[1]) : 10; return work('skip', last, `Skipped ${clockWords(s)} ${back ? 'back' : 'ahead'} in ${last.n}`, { by: back ? -s : s }); }
  if ((m = cmd.match(rx(`^(?:go|skip|jump|seek|start|play|take (?:it|me))(?: ${IT})? (?:to|at|from)(?: the)? (?:(\\d{1,3}(?::\\d{1,2}){1,2})|(${AMOUNT})|minute (${NUMBER})|(beginning|start|middle|halfway|end))(?: (?:in|mark|point))?$`))) && (m[1] || m[2] || m[3] || lately)) {
    const to = m[1] ? secondsIn(m[1]) : m[2] ? spanOf(m[2]) : m[3] ? wordToNumber(m[3]) * 60 : { beginning: 0, start: 0, middle: 'middle', halfway: 'middle', end: 'end' }[m[4].toLowerCase()]; return work('to', last, `${last.n} goes on from ${m[1] || (m[4] ? `the ${m[4].toLowerCase() === 'halfway' ? 'middle' : m[4].toLowerCase()}` : clockWords(to))}`, { at: to });
  }

  if (/^(?:(?:press |hit )?play|resume|unpause|keep playing|continue playing|start playing)$/i.test(cmd) || (/^(?:continue|go on|keep going|carry on)$/i.test(cmd) && lately && !ctx.busy)) return work('play', last, `Playing ${last.n}`);
  if ((m = cmd.match(rx(`^(?:play|resume|unpause|continue|start|watch|keep playing|start playing)(?: playing)? (.+?)(?: again)?$`)))) {
    if (/^(?:start|watch|continue)/i.test(cmd) && !rx(`^(?:${IT}|(?:video |#)${NUMBER})$`).test(m[1])) return null;
    if (!/^(?:a|an|some|another|any)\b/i.test(m[1]) && (film = of(m[1])) && (!/^(?:it|this|that)$/i.test(m[1]) || lately)) return work('play', film, `Playing ${film.n}`);
  }
  return null;
}
const inWords = (rule) => (words, ctx) => { const cmd = stripTail(words); return cmd ? rule(cmd, ctx) : null; };
/** The rules in the order they are tried. All of them read the words as they came, because an address and a title have capitals. */
export const videos = [controlled, linked, browsed, newest, searched, looked].map(inWords);

/* ---------------- Doing it, for the command bar ---------------- */

/** `about(id)` makes "it" mean the video from then on. */
export const showVideos = ({ client, board, show, UNDO, panel, about }) => async function run({ do: what, ids, play, ...more }) {
  if (what !== 'add') return board.video.work(what, ids[0], more);
  show(more.screen ? 'Looking at the video in your browser' : more.newest ? `Looking for the newest video from ${more.newest}` : more.find ? 'Looking for the video' : 'Getting the video');
  const v = board.viewport(); let made;
  try { made = await api('POST', '/api/video', { ...more, at: { x: v.x + v.w / 2, y: v.y + v.h / 2 } }); } catch (error) { if (/^Manifest may not look/.test(error.message)) panel('apps'); return { say: error.message, tone: 'problem' }; }
  const { id, rev } = made; const buttons = [UNDO({ rev })]; const here = () => client.board.items[id];
  for (let i = 0; i < 40 && !here(); i += 1) await new Promise((ok) => setTimeout(ok, 50)); // it comes back with the next change
  if (!here()) return { say: 'The video was removed again', buttons: [] };
  about(id); board.reveal([id]); if (play) board.video.play(id);
  for (let i = 0; i < 300 && here()?.video.state === 'looking'; i += 1) await new Promise((ok) => setTimeout(ok, 100));
  const it = here(); if (!it) return { say: 'The video was removed meanwhile', buttons: [] };
  if (it.video.state !== 'ready') return { say: it.video.state === 'looking' ? `Still looking. It will show in ${it.n}` : `${it.n}: ${it.video.note || 'That video was not found'}`, tone: it.video.state === 'looking' ? 'info' : 'problem', buttons };
  const name = `${it.title}${it.video.by ? `, from ${it.video.by}` : ''}`; const wrong = it.video.others?.length ? ' If it is the wrong one, say "next one".' : '';
  return { say: play ? `Playing ${it.n}: ${name}.${board.video.silent ? ' It is silent while the board listens.' : ''}${wrong}` : `${it.n} is ${name}. Say "play ${it.n}" to start it.${wrong}`, buttons };
};
