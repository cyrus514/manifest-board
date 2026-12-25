// Videos: a card with a picture, and a player in it only once somebody says or presses play. What plays is a matter of this page alone,
// so nothing starts by itself after a restart, an undo or in a second window. The player is on a page of its own (server/video.mjs).
import { icon } from '../shared/icons.js';
import { addressOf, siteOf } from '../command/video.js';
import { make } from './items.js';
import { labelled } from './visuals.js';

const SLOW_MS = 20_000; // a player that has not begun by then says so
const WANTED_MS = 60_000; // how long "play it" waits for a video that is still being looked for
const boards = new Set();
/** While the board listens nothing else may be heard: `true` makes every player silent, `false` gives them their sound back. Says whether there was one. */
export const quiet = (on) => [...boards].map((hush) => hush(on)).some(Boolean);

const clock = (s) => `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ''}${s >= 3600 ? String(Math.floor((s % 3600) / 60)).padStart(2, '0') : Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const NOT_HERE = { 2: 'This video cannot be played here', 5: 'This video cannot be played here', 100: 'This video was removed, or it is private', 101: 'Its owner lets it play only on YouTube', 150: 'Its owner lets it play only on YouTube', 153: 'YouTube did not let it play here' };

/* What each player is told and says, in its own words. `hear` gives back what changed: phase, at, long, muted, volume, problem. */
const youtube = {
  hello: () => [JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }), ...['onError', 'onStateChange'].map((name) => JSON.stringify({ event: 'command', func: 'addEventListener', args: [name] }))],
  tell: { play: ['playVideo'], pause: ['pauseVideo'], to: (s) => ['seekTo', s, true], muted: (on) => [on ? 'mute' : 'unMute'], volume: (v) => ['setVolume', Math.round(v * 100)] }, wrap: ([func, ...args]) => JSON.stringify({ event: 'command', func, args }),
  hear(data) {
    let d; try { d = JSON.parse(data); } catch { return null; } if (d.event === 'onError') return { problem: NOT_HERE[Number(d.info)] || NOT_HERE[5] };
    const i = d.event === 'onStateChange' ? { playerState: d.info } : d.info; if (!i || typeof i !== 'object') return { heard: true };
    return { heard: true, phase: { 0: 'ended', 1: 'playing', 2: 'paused' }[i.playerState], at: i.currentTime, long: i.duration, muted: i.muted, volume: i.volume === undefined ? undefined : i.volume / 100 };
  },
};
const vimeo = {
  hello: () => ['play', 'pause', 'ended', 'timeupdate', 'volumechange', 'error'].map((value) => JSON.stringify({ method: 'addEventListener', value })),
  tell: { play: ['play'], pause: ['pause'], to: (s) => ['setCurrentTime', s], muted: (on) => ['setMuted', on], volume: (v) => ['setVolume', v] }, wrap: ([method, value]) => JSON.stringify({ method, ...(value !== undefined && { value }) }),
  hear(data) {
    let d = data; if (typeof d === 'string') try { d = JSON.parse(d); } catch { return null; } const i = d?.data || {};
    // Most errors are about one call that came too early or was overtaken by the next. Only these are about the video.
    if (d?.event === 'error') return /Privacy|Password/i.test(i.name) ? { problem: 'Its owner lets it play only on Vimeo' } : /NotFound|Unsupported/i.test(i.name) ? { problem: NOT_HERE[5] } : { heard: true };
    return { heard: true, phase: { play: 'playing', playProgress: 'playing', timeupdate: 'playing', pause: 'paused', ended: 'ended' }[d?.event], at: i.seconds, long: i.duration, volume: i.volume, muted: i.muted };
  },
};
const twitch = {
  hello: () => [], tell: { play: [3, null], pause: [2, null], to: (s) => [4, s], muted: (on) => [10, on], volume: (v) => [11, v] }, wrap: ([eventName, params]) => ({ eventName, params, namespace: 'twitch-embed-player-proxy' }),
  hear(data) {
    if (data?.namespace === 'twitch-embed' && data.eventName === 'offline') return { problem: 'This channel is not live right now' }; if (data?.namespace === 'twitch-embed' && data.eventName === 'playbackBlocked') return { heard: true, blocked: true }; if (data?.eventName !== 'UPDATE_STATE') return data?.namespace ? { heard: true } : null; const i = data.params || {};
    return { heard: true, phase: { Playing: 'playing', Idle: 'paused', Ended: 'ended' }[i.playback], at: i.currentTime, long: i.duration, muted: i.muted, volume: i.volume };
  },
};
const PLAYER = { youtube, vimeo, twitch, 'twitch-video': twitch };

export function createVideos(ctx) {
  const views = new Map(); const wanted = new Map(); const { client } = ctx; let using = null; let last = null; let silent = false; let touchedAt = 0;
  const saved = (id) => ctx.items.saved(id); const numberOf = (id) => saved(id)?.n || 'The video'; const sourceOf = (v) => `${v?.from || ''} ${v?.id || v?.url || ''}`;

  /* ---- The card ---- */
  function build(view) {
    const head = make('div', 'visual-head'); view.words = make('span', 'visual-title'); view.by = make('span', 'video-by');
    view.toggle = labelled('visual-button video-toggle', 'play', 'Play'); view.sound = labelled('visual-button video-sound', null, 'Mute'); view.more = labelled('visual-button video-more', null, 'Others'); view.use = labelled('visual-button visual-use', 'mouse-pointer-2', 'Use');
    head.append(view.plate, view.words, view.by, view.toggle, view.sound, view.more, view.use);
    const stage = make('div', 'visual-stage video-stage'); view.picture = make('img', 'video-picture'); view.picture.alt = ''; view.picture.draggable = false; view.picture.hidden = true; view.holder = make('div', 'video-holder'); view.shield = make('div', 'visual-shield video-shield');
    view.cover = make('div', 'video-cover'); view.start = labelled('video-start', 'play', 'Play'); view.note = make('p', 'video-note'); view.note.setAttribute('role', 'status'); view.doors = make('div', 'video-doors');
    view.away = make('a', 'btn'); view.away.target = '_blank'; view.away.rel = 'noopener noreferrer'; view.away.innerHTML = icon('external-link', 16); view.away.append(make('span', '', 'Open in your browser'));
    view.retry = labelled('btn', 'refresh-cw', 'Try again'); view.doors.append(view.away, view.retry); view.cover.append(view.start, view.note, view.doors); view.long = make('span', 'video-long'); view.list = make('div', 'video-others'); view.list.hidden = true;
    // What takes the presses lies behind the player, which lets them through: Twitch does not begin while anything covers it, not even what nobody can see.
    stage.append(view.picture, view.shield, view.holder, view.long, view.cover, view.list); view.body.append(head, stage);
    view.toggle.addEventListener('click', () => toggle(view.id)); view.start.addEventListener('click', () => play(view.id)); view.sound.addEventListener('click', () => mute(view.id, !view.now?.muted)); view.more.addEventListener('click', () => offer(view.id, view.list.hidden)); view.use.addEventListener('click', () => use(view.id, using !== view.id));
    view.retry.addEventListener('click', () => { if (view.failed) { view.failed = null; play(view.id); } else again(view.id, true); });
    // A press on the picture plays and pauses. A drag that ends there moved the card, and is none.
    let from = null; view.shield.addEventListener('pointerdown', (event) => { from = [event.clientX, event.clientY]; });
    view.shield.addEventListener('click', (event) => { const still = from && Math.hypot(event.clientX - from[0], event.clientY - from[1]) < 4; from = null; if (still && event.detail < 2 && ctx.tool === 'select' && !event.shiftKey && !event.altKey && view.now) { touchedAt = Date.now(); toggle(view.id); } });
    view.picture.addEventListener('load', () => { view.picture.hidden = false; }); view.picture.addEventListener('error', () => { view.picture.hidden = true; if ((view.tries += 1) < 3) setTimeout(() => { if (views.get(view.id) === view) view.picture.src = `${view.shot}&again=${view.tries}`; }, 900 * view.tries); });
    views.set(view.id, view);
  }
  const relabel = (button, name, glyph) => { const words = button.lastChild; if (words.textContent === name) return; words.textContent = name; if (glyph) button.firstChild.replaceWith(new DOMParser().parseFromString(icon(glyph, 16), 'text/html').body.firstChild); };
  const show = (el, on) => { if (el.hidden === on) el.hidden = !on; }; const say = (el, text) => { if (el.textContent !== text) el.textContent = text; };

  function paint(view, it) {
    const v = it.video || { state: 'missing' }; const source = sourceOf(v);
    if (view.source !== source) {
      if (view.source !== undefined) unload(view); view.source = source; view.failed = null; view.tries = 0; view.shot = ''; view.picture.hidden = true; view.picture.removeAttribute('src');
      if (v.from === 'youtube' || v.picture) { view.shot = `/video/${view.id}/picture?of=${encodeURIComponent(source)}`; view.picture.src = view.shot; }
    }
    if (v.state !== 'looking' && wanted.has(view.id)) { const since = wanted.get(view.id); wanted.delete(view.id); if (v.state === 'ready' && Date.now() - since < WANTED_MS && !view.now) load(view, it); }
    if (v.state !== 'ready' && view.now) unload(view);
    face(view, it);
  }
  /** Everything on the card that depends on how the video is doing. */
  function face(view, it = saved(view.id)) {
    if (!it) return; const v = it.video || { state: 'missing' }; const phase = view.now?.phase; const on = phase === 'playing' || phase === 'starting'; const name = `${it.n || ''} ${it.title || 'Video'}`.trim(); const site = v.from ? siteOf(v) : '';
    if (!view.editing) say(view.words, it.title || 'Video'); if (view.words.title !== (it.title || '')) view.words.title = it.title || ''; say(view.by, v.by || site);
    view.el.dataset.video = view.failed ? 'closed' : phase || v.state; view.el.classList.toggle('is-playing', on); const twitching = /^twitch/.test(view.now?.from || ''); view.el.classList.toggle('needs-view', twitching && on && !view.now.pressed);
    show(view.toggle, v.state === 'ready' && !view.failed); relabel(view.toggle, on ? 'Pause' : 'Play', on ? 'pause' : 'play'); view.toggle.setAttribute('aria-label', `${on ? 'Pause' : 'Play'} ${name}`);
    show(view.sound, Boolean(view.now)); relabel(view.sound, silent && view.now ? 'Silent' : view.now?.muted ? 'Unmute' : 'Mute'); view.sound.setAttribute('aria-label', silent ? `${name} is silent while the board listens` : `${view.now?.muted ? 'Unmute' : 'Mute'} ${name}`);
    show(view.more, Boolean(v.others?.length)); view.more.setAttribute('aria-expanded', String(!view.list.hidden)); view.more.setAttribute('aria-label', `Other videos for ${name}`); show(view.use, Boolean(view.now)); view.use.setAttribute('aria-label', `${using === view.id ? 'Done with' : 'Use'} the player of ${name}`);
    const live = v.live ? 'Live' : v.length || ''; say(view.long, live); show(view.long, v.state === 'ready' && !view.now && !view.failed && Boolean(live));
    const words = view.failed || (v.state === 'looking' ? (v.ask?.url ? 'Getting the video' : 'Looking for the video') : v.state !== 'ready' ? v.note || 'This video was not found' : phase === 'starting' ? 'Starting' : phase === 'waiting' ? (twitching ? 'Press play in the picture to start it' : 'Press Play to start it') : '');
    const address = v.from ? addressOf(v) : v.ask?.url; const stuck = Boolean(view.failed) || !['ready', 'looking'].includes(v.state);
    say(view.note, words); show(view.note, Boolean(words)); show(view.start, v.state === 'ready' && !view.failed && (!view.now || (phase === 'waiting' && !twitching))); view.start.setAttribute('aria-label', `Play ${name}`);
    if (address && view.away.getAttribute('href') !== address) view.away.href = address; show(view.away, stuck && Boolean(address)); show(view.retry, Boolean(view.failed && view.canRetry) || (stuck && !view.failed && ['offline', 'missing'].includes(v.state) && Boolean(v.ask))); show(view.doors, !view.away.hidden || !view.retry.hidden);
    show(view.cover, !view.note.hidden || !view.start.hidden || !view.doors.hidden); view.cover.toggleAttribute('data-plain', view.start.hidden && ['starting', 'waiting'].includes(phase));
    if (!view.list.hidden && !v.others?.length) view.list.hidden = true; if (!view.list.hidden) fillList(view, v);
  }
  function fillList(view, v) {
    const key = JSON.stringify(v.others); if (view.listed === key) return; view.listed = key; view.list.replaceChildren(make('p', 'video-others-title', 'These fit too'), ...v.others.map((o, i) => {
      const button = make('button', 'video-other'); button.type = 'button'; button.append(make('span', 'video-other-title', o.title), make('span', 'video-other-about', [o.by, o.live ? 'live' : o.length].filter(Boolean).join(', '))); button.addEventListener('click', () => next(view.id, i)); return button;
    }));
  }
  function offer(id, on = true) { const view = views.get(id); if (!view || !saved(id)?.video?.others?.length) return false; view.list.hidden = !on; view.listed = null; face(view); return true; }

  /* ---- The player ---- */
  const tell = (view, what, value) => {
    if (!view.now) return; if (view.film) { const f = view.film; if (what === 'play') f.play().catch((error) => { if (error.name === 'NotAllowedError') update(view, { phase: 'waiting' }); }); else if (what === 'pause') f.pause(); else if (what === 'to') f.currentTime = value; else if (what === 'muted') f.muted = value; else f.volume = value; return; }
    const player = PLAYER[view.now.from]; const words = player.tell[what]; send(view, player.wrap(typeof words === 'function' ? words(value) : words));
  };
  const send = (view, words) => { try { view.frame?.contentWindow?.postMessage(words, location.origin); } catch { /* it is just loading */ } };
  function load(view, it = saved(view.id), start = 0) {
    unload(view); const v = it.video; view.failed = null; view.list.hidden = true; last = view.id; clearTimeout(view.late);
    view.now = { from: v.from, phase: 'starting', at: start || v.start || 0, long: 0, muted: silent, volume: 1, wanted: true, start, sound: true, tries: 0 };
    if (v.from === 'file') {
      const film = make('video', 'video-player'); view.film = film; film.playsInline = true; film.controls = true; film.muted = silent; film.tabIndex = -1; film.disableRemotePlayback = true;
      const tick = () => update(view, { at: film.currentTime, long: film.duration, muted: film.muted, volume: film.volume });
      for (const [name, phase] of [['playing', 'playing'], ['pause', 'paused'], ['ended', 'ended']]) film.addEventListener(name, () => { if (view.film === film && !(name === 'pause' && film.ended)) update(view, { phase }); }); for (const name of ['timeupdate', 'durationchange', 'volumechange']) film.addEventListener(name, () => { if (view.film === film) tick(); });
      film.addEventListener('error', () => { if (view.film === film) fail(view, navigator.onLine === false ? 'There is no internet connection' : 'This browser cannot play this video', true); });
      if (view.now.at) film.addEventListener('loadedmetadata', () => { film.currentTime = view.now?.at || 0; }, { once: true }); film.src = `/video/${view.id}/file?of=${encodeURIComponent(view.source)}`; view.holder.append(film); tell(view, 'play');
    } else {
      const frame = make('iframe', 'video-player'); view.frame = frame; frame.title = `Player of ${it.title || 'the video'}`; frame.tabIndex = -1; frame.allow = 'autoplay; encrypted-media; fullscreen; picture-in-picture'; frame.allowFullscreen = true; open(view); view.holder.append(frame);
    }
    view.late = setTimeout(() => { if (view.now?.phase === 'starting') { if (view.now.heard) wait(view); else fail(view, 'The player did not answer. Check the internet connection', true); } }, SLOW_MS); face(view, it); others(view);
  }
  /** The player will not begin by itself. Twitch wants a press on its own button then, so presses go to the player. */
  function wait(view) { if (view.now?.phase !== 'starting') return; const mine = /^twitch/.test(view.now.from); update(view, { phase: 'waiting', wanted: false }); if (mine) use(view.id, true); }
  function open(view) { const { start, muted } = view.now; view.frame.src = `/video/${view.id}/player?${new URLSearchParams({ of: view.source, ...(start && { start: Math.round(start) }), ...(muted && { muted: 1 }) })}`; clearTimeout(view.opening); view.opening = setTimeout(() => { if (view.now && !view.now.open && (view.now.tries += 1) < 5) open(view); }, 2500); }
  function unload(view) { clearTimeout(view.late); clearTimeout(view.opening); clearInterval(view.greeting); if (using === view.id) use(view.id, false); if (view.film) { view.film.pause(); view.film.removeAttribute('src'); view.film.load(); } view.film = null; view.frame = null; view.now = null; view.holder.replaceChildren(); }
  function fail(view, why, retry = false) { unload(view); view.failed = why; view.canRetry = retry; face(view); ctx.say(`${numberOf(view.id)} did not play: ${why.replace(/^./, (c) => c.toLowerCase())}`); }

  addEventListener('message', (event) => {
    if (event.origin !== location.origin || !event.data || typeof event.data !== 'object') return; const view = [...views.values()].find((v) => v.frame && v.frame.contentWindow === event.source); if (!view?.now) return;
    if (event.data.ready) { view.now.open = true; const hello = () => { if (!view.now || view.now.heard || !view.frame) { clearInterval(view.greeting); return; } for (const words of PLAYER[view.now.from].hello()) send(view, words); }; clearInterval(view.greeting); view.greeting = setInterval(hello, 300); hello(); return; }
    if (!('player' in event.data)) return; const news = PLAYER[view.now.from].hear(event.data.player); if (!news) return; if (news.problem) { fail(view, news.problem); return; }
    if (news.heard && !view.now.heard) for (const words of PLAYER[view.now.from].hello().slice(1)) send(view, words); update(view, news);
  });
  function update(view, news) {
    const { now } = view; if (!now) return; const was = now.phase; const before = `${was} ${now.muted}`; for (const [k, v] of Object.entries(news)) if (v !== undefined && !(typeof v === 'number' && !Number.isFinite(v))) now[k] = v;
    // Twitch looks whether it can be seen, also while it plays, and stops when it is covered or made small. One press on its own button ends that.
    if (/^twitch/.test(now.from) && !now.pressed) { if (was === 'waiting' && now.phase === 'playing') { now.pressed = true; use(view.id, false); } else if (was === 'playing' && news.phase === 'paused' && !(Date.now() - now.told < 3000)) { now.phase = 'starting'; wait(view); return; } }
    if (was === 'waiting' && now.phase === 'paused') now.phase = 'waiting';
    if (now.blocked) { now.blocked = false; if (now.wanted) wait(view); return; }
    // A pause that a player reports while it is still loading is not one that somebody asked for.
    if (was === 'starting' && now.phase === 'paused' && now.wanted) { now.phase = 'starting'; if (/^twitch/.test(now.from) && !now.idle) { now.idle = true; clearTimeout(view.late); view.late = setTimeout(() => wait(view), 6000); } }
    if (now.held && now.phase === 'playing') { now.held = false; now.phase = 'paused'; tell(view, 'pause'); } // paused before it had begun
    if (now.phase === 'playing' && was !== 'playing') { now.wanted = false; last = view.id; clearTimeout(view.late); others(view); }
    if (silent && now.phase === 'playing' && !now.muted && !(Date.now() - now.hushedAt < 500)) { now.hushedAt = Date.now(); tell(view, 'muted', true); }
    if (before !== `${now.phase} ${now.muted}`) face(view);
  }
  /** One plays at a time: the sound of two is of no use to anybody. */
  function others(view) { for (const o of views.values()) if (o !== view && ['playing', 'starting'].includes(o.now?.phase)) { pause(o.id); } }

  /* ---- What people do with it ---- */
  function play(id) {
    const view = views.get(id); const it = saved(id); if (!it) return false; if (!view || it.video.state === 'looking') { wanted.set(id, Date.now()); last = id; return true; }
    if (it.video.state !== 'ready') return false; if (!view.now) { load(view, it); return true; }
    last = id; view.now.wanted = true; view.now.held = false; if (view.now.phase === 'ended') tell(view, 'to', 0); if (view.now.phase !== 'playing') { view.now.phase = 'starting'; clearTimeout(view.late); view.late = setTimeout(() => wait(view), 8000); } face(view); others(view); tell(view, 'play');
    if (view.el.classList.contains('needs-view')) for (const ms of [700, 2500]) setTimeout(() => { if (view.now?.phase === 'starting' && view.now.wanted) tell(view, 'play'); }, ms); return true; // it has to be uncovered first
  }
  function pause(id) { const view = views.get(id); wanted.delete(id); if (!view?.now) return false; const was = ['playing', 'starting'].includes(view.now.phase); view.now.wanted = false; view.now.told = Date.now(); if (view.now.phase === 'starting') { view.now.phase = 'paused'; view.now.held = true; } tell(view, 'pause'); face(view); return was; }
  function toggle(id) { const phase = views.get(id)?.now?.phase; if (phase === 'playing' || phase === 'starting') pause(id); else play(id); }
  function mute(id, on) { const view = views.get(id); if (!view?.now) return false; if (silent) { view.now.sound = !on; return true; } view.now.muted = on; tell(view, 'muted', on); face(view); return true; }
  function to(id, seconds) { const view = views.get(id); const it = saved(id); if (!view?.now) { if (it?.video?.state === 'ready') load(view, it, Number(seconds) || 0); return Number(seconds) || 0; } const { long } = view.now; const at = Math.max(0, seconds === 'middle' ? long / 2 : seconds === 'end' ? long - 5 : long ? Math.min(seconds, long - 1) : seconds); tell(view, 'to', at); view.now.at = at; play(id); return at; }
  /** Swaps in one of the others, and keeps the one that was there among them. One undo step. */
  function next(id, pick = 0) {
    const it = saved(id); const { others: list = [], ask, state, note, from, id: videoId, title, start, picture, ...about } = it?.video || {}; const i = pick < 0 ? list.length - 1 : pick; if (!list[i]) return Promise.resolve(false); const { title: name, ...video } = list[i];
    const old = from && !['page', 'file'].includes(from) ? [{ from, id: videoId, title: it.title, by: about.by, length: about.length, live: about.live }] : []; const change = { title: name, video: { state: 'ready', ...video, ask, others: [...list.slice(i + 1), ...list.slice(0, i), ...old] } };
    if (!ctx.commit([{ op: 'update', id, patch: change }], `Changed the video in ${it.n}`, { quiet: true })) return Promise.resolve(false); const mark = client.last; views.get(id).list.hidden = true; last = id; ctx.say(`${it.n} is now ${name}`, mark);
    // The player's page is made from what the server knows, so this waits until it knows the new one.
    return new Promise((ok) => { const since = Date.now(); const look = () => { if (mark.rev !== null || Date.now() - since > 4000) { play(id); ok(true); } else setTimeout(look, 30); }; look(); });
  }
  async function again(id, start) { const it = saved(id); if (!it?.video?.ask) return; if (start) wanted.set(id, Date.now()); try { const res = await fetch('/api/video/again', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id }) }); if (!res.ok) throw new Error((await res.json()).error); } catch (error) { wanted.delete(id); ctx.say(`Could not look again: ${error.message}`); } }
  /** With Use, presses reach the player itself: its captions, its quality, the button past an advertisement. */
  function use(id, on = true) {
    if (using && (!on || using !== id)) { const view = views.get(using); using = null; if (view) { view.el.classList.remove('is-using'); relabel(view.use, 'Use'); face(view); } } const view = views.get(id); if (!on || !view || using === id) return Boolean(view);
    if (!view.now) play(id); using = id; view.el.classList.add('is-using'); relabel(view.use, 'Done'); face(view); return true;
  }
  document.addEventListener('pointerdown', (event) => { if (using && !views.get(using)?.el.contains(event.target)) use(using, false); }, true);
  addEventListener('keydown', (event) => { if (event.key === 'Escape' && using) { event.stopPropagation(); use(using, false); } }, true);
  function outside(id) { const v = saved(id)?.video; const address = v && ((v.from && addressOf(v)) || v.ask?.url); if (!address) return false; pause(id); const link = make('a'); link.href = address; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.click(); return true; }
  boards.add((on) => {
    if (silent === on) return false; silent = on; let any = false;
    for (const view of views.values()) if (view.now) { if (['playing', 'starting'].includes(view.now.phase) && !view.now.muted) any = true; if (on) { view.now.sound = !view.now.muted; view.now.muted = true; tell(view, 'muted', true); } else if (view.now.sound) { view.now.muted = false; tell(view, 'muted', false); } face(view); } return any;
  });

  /** A command about one video, done and put into words. */
  async function work(what, id, { on, by, to: at, pick, at: spot } = {}) {
    const it = saved(id); const view = views.get(id); if (!it || !view) return { say: 'That video is no longer on the board', tone: 'problem' }; const { n } = it; const v = it.video; const problem = (say) => ({ say, tone: 'problem' }); const hushed = silent ? '. It is silent while the board listens' : '';
    if (['play', 'to', 'use'].includes(what) && v.state !== 'ready' && v.state !== 'looking') return problem(`${n} cannot play: ${v.note || 'the video was not found'}`); const idle = (say) => ({ say: `${n} is not playing. ${say}` });
    if (what === 'play') { if (view.now?.phase === 'playing') return { say: `${n} is playing already` }; view.failed = null; play(id); return { say: v.state === 'looking' ? `${n} plays once it is found` : `Playing ${n}${hushed}` }; }
    if (what === 'pause') return pause(id) ? { say: `Paused ${n}. Say "play" to go on` } : { say: `${n} is not playing` };
    if (what === 'mute') { if (!mute(id, on)) return idle(`Say "play ${n}" first`); return { say: silent ? `${n} ${on ? 'stays silent' : 'has its sound back once the board stops listening'}` : `${on ? 'Muted' : 'Unmuted'} ${n}` }; }
    if (what === 'volume') { if (!view.now) return idle(`Say "play ${n}" first`); const volume = Math.min(1, Math.max(0, at ?? (view.now.volume ?? 1) + by)); view.now.volume = volume; tell(view, 'volume', volume); if (volume && view.now.muted) mute(id, false); return { say: `${n} is at ${Math.round(volume * 100)} percent of its volume` }; }
    if (what === 'skip') { if (!view.now) return idle(`Say "play ${n}" first`); if (v.from === 'twitch') return { say: `${n} is live, so there is nothing to skip` }; const from = view.now.at || 0; const now = to(id, from + by); return { say: `${n} is now at ${clock(now)}${view.now.long ? ` of ${clock(view.now.long)}` : ''}` }; }
    if (what === 'to') { if (v.from === 'twitch') return { say: `${n} is live, so there is nothing to skip` }; const now = to(id, spot); return { say: `${n} plays from ${clock(now)}${hushed}` }; }
    if (what === 'next') { if (!v.others?.length) return problem(`There are no others for ${n}. Say what to look for, such as "play a video about baking bread"`); if (!v.others[pick < 0 ? v.others.length - 1 : pick ? pick - 1 : 0]) return problem(`There are only ${v.others.length} others`); if (pick === 0) return { say: `${n} is the first one` }; const title = v.others[pick < 0 ? v.others.length - 1 : pick ? pick - 1 : 0].title; await next(id, pick > 0 ? pick - 1 : pick || 0); return { say: `Playing ${n}: ${title}`, undo: true }; }
    if (what === 'others') return offer(id) ? { say: 'These fit too. Press one, or say "next one"' } : { say: `There are no others for ${n}` };
    if (what === 'open') return outside(id) ? { say: `Opened ${n} in your browser` } : problem(`${n} has no page to open`);
    if (what === 'use') { use(id); return { say: `You can press the buttons in ${n} now. Press Done when you finish` }; }
    if (what === 'again') { again(id, true); return { say: `Looking again for ${n}` }; } return problem('A video cannot do that');
  }
  function drop(view) { unload(view); wanted.delete(view.id); views.delete(view.id); if (last === view.id) last = null; }
  /** Enter or a double click on the card. A double click has pressed the picture already. */
  function activate(id) { if (Date.now() - touchedAt > 600) toggle(id); }

  return { build, paint, drop, activate, play, pause, toggle, mute, to, next, use, quiet, work, get silent() { return silent; }, get last() { return last; }, get playing() { return [...views.values()].filter((v) => ['playing', 'starting'].includes(v.now?.phase)).map((v) => v.id); }, state: (id) => ({ ...views.get(id)?.now }) };
}
