// The command bar: the one place everything can be said, typed or spoken, and the line that says what happened.
import { icon } from '../shared/icons.js';
import { boundsOf, numbered, sayMoved } from '../shared/ops.js';
import { listed, nameOf } from './words.js';
import { boxesOf, parseAll, remember, touched } from './parse.js';
import { plainly } from './sure.js';
import { put } from './open.js';
import { yesOrNo } from './hands.js';
import { suggest } from './suggest.js';
import { showVideos } from './video.js';

const MODEL_KEY = 'manifest.model';
const LABELS = ['Fast', 'Balanced', 'Best'];
const LINES = 5;

function make(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  if (tag === 'button') el.type = 'button';
  return el;
}
function button(className, text, glyph, onClick) {
  const el = make('button', className);
  if (glyph) el.innerHTML = icon(glyph, 16);
  el.append(make('span', '', text));
  if (onClick) el.addEventListener('click', onClick);
  return el;
}
const running = (job) => job.state === 'thinking' || job.state === 'drawing';
const sentence = (text) => { const t = String(text || '').trim(); return /[.!?]\s/.test(t) ? t : t.replace(/\.$/, ''); };
const ended = (text) => (/[.!?"]$/.test(text) ? text : `${text}.`);
const upper = (text) => text.replace(/^./, (c) => c.toUpperCase());
const elapsed = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} ${s === 1 ? 'second' : 'seconds'}` : `${Math.floor(s / 60)} min ${s % 60} s`; };

const atWork = (w) => ['waiting', 'working', 'asking'].includes(w.state);

export function createCommand({ root, client, board, openSession, openPanel, closePanel, onSwarm, setTheme }) {
  let recent = []; let scene = null; let changedAt = 0;
  let last = null; const places = {}; // the last command, for "a bit further" and "no, the other side", and where things were before they were moved
  let wanted = null; try { wanted = localStorage.getItem(MODEL_KEY); } catch { /* the choice lasts for this visit */ }

  /* ---- Parts ---- */
  const dock = make('div', 'cmd');
  const sheet = make('div', 'cmd-suggest glass glass--thick'); sheet.hidden = true;
  const sheetTitle = make('p', 'cmd-suggest-title', 'Try one of these'); const list = make('ul', 'cmd-suggest-list'); sheet.append(sheetTitle, list);
  const answer = make('div', 'cmd-answer glass glass--thick'); answer.dataset.empty = '';
  const line = make('p', 'cmd-line'); line.setAttribute('role', 'status'); line.setAttribute('aria-live', 'polite');
  const time = make('span', 'cmd-time'); const actions = make('span', 'cmd-actions');
  answer.append(line, time, actions);
  const bar = make('form', 'cmd-bar glass glass--thick'); bar.noValidate = true;
  const about = button('cmd-about', '', 'x', () => { board.select([]); input.focus(); }); about.hidden = true; about.append(about.firstElementChild);
  const field = make('label', 'cmd-field');
  const input = make('textarea', 'cmd-input');
  Object.assign(input, { rows: 1, name: 'command', autocomplete: 'off', spellcheck: false, enterKeyHint: 'go' });
  field.append(make('span', 'cmd-label', 'Tell the board what to do'), input);
  const models = make('div', 'cmd-models'); models.setAttribute('role', 'group'); models.setAttribute('aria-label', 'Which Claude model draws');
  const go = button('btn btn--primary cmd-go', 'Do it'); go.type = 'submit';
  bar.append(about, field, models, go);
  dock.append(sheet, answer, bar);
  root.append(dock);

  /* ---- The answer line ---- */
  const shown = { text: '', tone: 'info', buttons: [], job: null, last: null, of: [], moved: new Map(), gone: new Set(), work: null };
  /** With `changes`, it takes back those. Without, the newest one on the board, whoever made it. */
  const UNDO = (...changes) => ['Undo', 'undo-2', () => (changes.length ? takeBack(changes) : press('undo')), changes]; const REDO = () => ['Redo', 'redo-2', () => press('redo')];
  function show(text, { tone = 'info', buttons = [], job = null, of = [], work = null } = {}) {
    // `of`: the changes these words are about, those behind the buttons included.
    Object.assign(shown, { text: sentence(text), tone, buttons, job, work, last: null, of: [...of, ...buttons.flatMap((b) => b[3] || [])], moved: new Map(), gone: new Set() }); draw(); if (work) follow();
  }
  /** Somebody else's change moved numbers that are in the line, or in what is being typed. The words stay, and what became of those numbers is said after them. */
  function since() {
    const said = new Set(`${shown.text} ${input.value}`.match(/\d+/g)?.map(Number)); const moved = [...shown.moved.values()].filter(([from, to]) => from !== to && said.has(from)); const gone = [...shown.gone].filter((n) => said.has(n));
    return [gone.length && `${gone.join(' and ')} ${gone.length > 1 ? 'were' : 'was'} removed.`, sayMoved(moved)].filter(Boolean).join(' ');
  }
  // "Cleared everything. Undo brings them back." is no longer true once another page did that.
  client.on('step', ({ verb, of, say }) => { if (shown.of.some((c) => c.rev === of)) show(say, { of: [{ rev: of }], buttons: verb === 'undo' ? [UNDO(), REDO()] : [UNDO()] }); });
  function draw() {
    // What the board does in another app is said while it does it. A question of its own comes before everything else.
    const jobs = client.jobs.filter(running); const works = client.working.filter(atWork); const asks = works.find((w) => w.state === 'asking'); const hand = works.find((w) => w.id === shown.work); const own = !hand && jobs.find((j) => j.id === shown.job);
    const news = own || hand ? '' : since(); const plain = hand ? (hand === asks ? '' : sentence(hand.say)) : own ? sentence(own.say) || (own.state === 'drawing' ? 'Claude is drawing' : 'Claude is thinking about it') : news && shown.text ? `${ended(shown.text)} ${news}` : news || shown.text;
    const text = asks ? [plain && ended(plain), asks.question].filter(Boolean).join(' ') : plain;
    if (line.textContent !== text) line.textContent = text;
    answer.dataset.tone = hand ? 'info' : shown.tone; const going = jobs.length + works.length;
    answer.toggleAttribute('data-empty', !text && !going);
    time.hidden = !going;
    const rows = asks ? [['Yes, do it', 'check', () => reply(true)], ...(asks.always ? [['Always', 'refresh-cw', () => reply('always')]] : []), ['No', 'x', () => reply(false)]] : [...(hand ? [] : shown.buttons), ...(going ? [[going > 1 ? 'Stop all' : 'Stop', 'x', () => press('stop')]] : [])];
    const key = rows.map((r) => r[0]).join('|');
    if (actions.dataset.key !== key) {
      const held = actions.contains(document.activeElement) && document.activeElement.textContent; // the button just pressed keeps the keyboard
      actions.dataset.key = key; actions.replaceChildren(...rows.map(([label, glyph]) => button('cmd-action', label, glyph)));
      if (held) { const next = [...actions.children].find((b) => b.textContent === held) || actions.firstElementChild; if (next) next.focus({ preventScroll: true }); else refocus(); }
    }
    [...actions.children].forEach((el, i) => { el.onclick = rows[i][2]; });
    tick();
  }
  let clock = null;
  function tick() {
    const jobs = client.jobs.filter(running); const works = client.working.filter(atWork);
    if (!jobs.length && !works.length) { clearInterval(clock); clock = null; return; }
    const since = elapsed(Date.now() - Math.min(...[...jobs, ...works].map((j) => j.startedAt)));
    time.textContent = works.length ? since : jobs.length > 1 ? `${jobs.length} drawings, ${since}` : jobs[0].id === shown.job ? since : `Drawing, ${since}`;
    if (!clock) clock = setInterval(tick, 1000);
  }
  /* ---- Working in another app ---- */
  const followed = new Set(); // what is being done there and has not been said to be over
  /** Says how it ended, once. Also in a page that was loaded while it ran. */
  let alone = []; // what this page did by itself and the board has not heard of: { said, did, ids }
  const goesOn = new Set(); // work of this page that is one part of what was asked
  function follow() {
    for (const w of client.working) {
      if (w.endedAt && goesOn.delete(w.id) && w.state === 'done') { followed.delete(w.id); ask({ kind: 'ai', prompt: w.then, targets: [], found: { app: w.app, text: w.say } }); continue; }
      // A page that was not there when it began follows it too, and so does one whose words are only that Claude began it.
      if (atWork(w)) { followed.add(w.id); if (!shown.job && !shown.work && !shown.text) shown.work = w.id; continue; }
      if (!followed.delete(w.id) && shown.work !== w.id) continue;
      show(w.say, { tone: w.state === 'failed' && !w.needs ? 'problem' : 'info', buttons: w.needs === 'screen' ? [['Turn on', 'eye', () => allow(w)]] : [], job: shown.job }); if (w.item && client.board.items[w.item]) recent = [w.item]; if (w.needs === 'screen') allow(w, true);
    }
  }
  client.on('hands', () => { follow(); draw(); });
  /** The person's answer to what the board asked before it sends, deletes or pays, or brings an app to the front. */
  async function reply(yes) {
    const asks = client.working.find((w) => w.state === 'asking'); if (!asks) return false; shown.work = asks.id;
    try { await client.hands({ do: yes === 'always' && asks.always ? 'always' : yes ? 'yes' : 'no', id: asks.id }); } catch (error) { show(error.message, { tone: 'problem' }); } return true;
  }
  /** The Mac has to allow it once. The panel says how, and the work goes on by itself once they did. */
  function allow(w, quiet = false) {
    const able = () => client.sources.screen?.on && client.sources.screen.allowed; openPanel('apps'); if (!quiet) client.screen('on').catch((error) => show(error.message, { tone: 'problem' })); goOn?.();
    const off = client.on('sources', () => { if (!able()) return; goOn(); VIEW.hands({ app: w.app, task: w.task, id: w.item, said: w.said, then: w.then }).then((done) => show(done.say, done)); }); const late = setTimeout(() => goOn?.(), 600000);
    goOn = () => { off(); clearTimeout(late); goOn = null; };
  }
  /** What another part of the page wants said. The change it names, or one made a moment ago, can be taken back from here. */
  function status(text, tone = 'info', change = null) {
    const mine = change || (tone !== 'problem' && performance.now() - changedAt < 400 && client.last);
    show(text, { tone, buttons: mine ? [UNDO(mine)] : [] });
  }

  /* ---- Carrying out a command ---- */
  const camera = () => { const { x, y, scale } = board.viewport(); return { x, y, scale }; };
  const still = (a) => { const b = camera(); return Math.abs(a.x - b.x) * b.scale < 3 && Math.abs(a.y - b.y) * b.scale < 3 && Math.abs(a.scale - b.scale) < 0.005; };
  const inView = (ids) => { const v = board.viewport(); const b = boundsOf(client.board, ids); return Boolean(b) && b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h; };
  const context = () => ({ board: client.board, sessions: client.sessions, selection: board.selection, sources: client.sources.list, feeds: client.feeds, recent, using: board.apps.latest, worked: client.working.findLast((w) => w.item && w.endedAt && w.state === 'done') || null, scene, last, places, viewport: board.viewport(), video: board.video, macApps: client.macApps, sites: client.settings.sites, macIn: client.settings.apps, holds: board.apps.holds, browser: client.settings.browsers?.use ? { name: client.settings.browsers.use } : null, browsers: (client.settings.browsers?.list || []).map((b) => b.name), busy: client.jobs.some(running) });

  async function step(which, times) {
    let result = null; let n = 0; const of = [];
    for (; n < times; n += 1) { const next = await client[which](); if (!next.ok) { result ||= next; break; } result = next; of.push({ rev: next.of }); }
    recent = [];
    return { of, say: n > 1 ? `${which === 'undo' ? 'Undid' : 'Redid'} ${n} changes` : result.say, buttons: !n ? [] : which === 'undo' ? [UNDO(), REDO()] : [UNDO()] };
  }
  async function takeBack(changes) {
    const taken = [];
    try { for (const change of [...changes].reverse()) taken.push(await client.undo(change)); } catch (error) { show(`That did not work: ${error.message}`, { tone: 'problem' }); return; }
    recent = []; last = null; const good = taken.filter((r) => r.ok);
    show(good.length > 1 ? `Undid ${good.length} changes` : (good[0] || taken[0]).say, { of: good.map((r) => ({ rev: r.of })), buttons: good.length ? [UNDO(), REDO()] : [] });
    return good.map((r) => r.rev);
  }
  /** What was said turned out to mean something else: takes back what it did, and does this in its place. "It" goes on meaning the same. */
  async function instead(changes, text, options) {
    const about = recent; const seen = new Set(); const off = client.on('board', ({ rev }) => seen.add(rev)); const back = changes.length ? await takeBack(changes) || [] : [];
    for (let i = 0; i < 40 && back.some((rev) => !seen.has(rev)); i += 1) await new Promise((ok) => setTimeout(ok, 25)); // the numbers are right again once the news of it is there
    off(); recent = about.filter((id) => client.board.items[id]); return run(text, options);
  }
  let stoodAt = null; // what was in view before that changed the last time
  const LOOKS = ['zoomIn', 'zoomOut', 'zoomScale', 'fit', 'pan', 'zoomTo', 'scene']; // after these, "back" is the view from before
  const VIEW = {
    /** `more`: they asked for everything back. How much that is only they know, so it goes one at a time. */
    async undo({ times, more }) { const done = await step('undo', times); return more && done.buttons.length ? { ...done, say: `${ended(done.say)} Undo takes back the one before it` } : done; }, redo: ({ times }) => step('redo', times),
    zoomIn({ times }) { for (let i = 0; i < times; i += 1) board.zoomIn(); }, zoomOut({ times }) { for (let i = 0; i < times; i += 1) board.zoomOut(); },
    zoomScale: ({ scale }) => board.zoomTo(scale), fit: () => board.fit(), pan({ x, y }) { const v = board.viewport(); board.showBox({ x: v.x + v.w * x, y: v.y + v.h * y, w: v.w, h: v.h }); }, zoomTo: ({ ids }) => board.fit(ids), lookAt: ({ box }) => board.showBox(box),
    scene({ id, box }) { scene = id; board.showBox(box); }, lookBack() { if (!stoodAt) return { say: 'The view has not changed yet' }; const was = stoodAt; stoodAt = board.viewport(); board.showBox(was); return null; },
    state({ state, ids }) { if (ids.length) board.fit(ids); else openPanel('sessions', { filter: state }); },
    openSession({ sessionId }) { openSession(sessionId); },
    async swarm({ id }) { await onSwarm(client.board.items[id]); return { say: line.textContent, buttons: shown.buttons }; },
    app({ do: what, ids }) { if (what === 'use' && ids.length > 1) { reach(ids); for (const id of ids) board.apps.use(id); return { say: `Bringing ${ids.length} windows here` }; } const done = ids.map((id) => board.apps.work(what, id)); return done.length > 1 && what === 'reload' ? { say: `Reloading ${done.length} apps` } : done[0]; },
    /** A website in their own browser, where they are signed in and where Claude's extension is. What Claude opened comes on the board here, when it can. */
    async site({ sites, browser, unasked }) {
      const here = unasked && board.apps.holds && put(sites, context()); if (here?.kind === 'ops') { const made = client.dispatch(here.ops, here.label).length; if (made) { bring(here.ops); recent = here.ops.filter((o) => o.op === 'add').map((o) => o.item.id); } return { say: here.say, buttons: made ? [UNDO(client.last)] : [] }; }
      let into = null; for (const { url, title } of sites) { try { into = await client.openSite({ url, title, browser, ...(!unasked && { said: history.at(-1) }) }); } catch (error) { return { say: sentence(error.message), tone: 'problem', buttons: [['Settings', 'settings', () => openPanel('settings', { at: 'sites' })]] }; } }
      return { say: `Opened ${listed(sites.map((s) => s.title))} in ${into?.browser || 'your browser'}` };
    },
    /** Where websites open from now on. */
    async websites({ sites, browser = null }) {
      const { list = [] } = client.settings.browsers || {}; const bare = (text) => text.toLowerCase().replace(/[^a-z]+/g, ''); const one = browser && (list.find((b) => bare(b.name) === bare(browser)) || list.find((b) => bare(b.name).includes(bare(browser)))); if (browser && !one) return { say: `${upper(browser)} is not on this Mac`, tone: 'problem' };
      await client.choose({ sites, ...(one && { browser: one.name }) }); const use = client.settings.browsers?.use; return { say: sites === 'browser' ? `Websites now open in ${use || 'your browser'}, outside the board` : `Websites now open on the board${use ? `, through ${use}` : ''}` };
    },
    async macApp({ names, unasked }) {
      const open = []; for (const name of names) { try { open.push((await client.openMacApp(name, unasked ? undefined : history.at(-1))).name); } catch (error) { return { say: sentence(error.message), tone: 'problem' }; } }
      return { say: `Opened ${listed(open)} in ${open.length > 1 ? 'their own windows' : 'its own window'}` };
    },
    close: () => closePanel(), panel: ({ name, args }) => openPanel(name, args),
    theme({ theme }) { const night = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'night' : matchMedia('(prefers-color-scheme: dark)').matches; setTheme(theme === 'toggle' ? (night ? 'day' : 'night') : theme); },
    model({ model }) { const found = choices().find((m) => m.label.toLowerCase() === model); if (!found?.id) return { say: 'The model cannot be changed until the board has loaded', tone: 'problem' }; choose(found.id); return null; },
    select: ({ ids }) => board.select(ids), edit: ({ id }) => { board.editText(id); return { focus: false }; },
    /** Does something in an app or a website that is on the board, or in any other app of this Mac. */
    async hands({ app, task, id = null, said = '', then = '' }) {
      if (id && !client.board.items[id]) id = null;
      try { const w = await client.hands({ do: 'start', app, task, item: id, said, then }); if (then) goesOn.add(w.id); if (!client.working.some((one) => one.id === w.id)) client.working.push(w); return { say: w.say, work: w.id }; } catch (error) { return { say: sentence(error.message), tone: 'problem' }; }
    },
    async stop() {
      const jobs = client.jobs.filter(running); const works = client.working.filter(atWork);
      if (works.length) { await client.hands({ do: 'stop' }); if (!jobs.length) return { say: `Stopped working in ${listed([...new Set(works.map((w) => w.app))])}` }; }
      if (!jobs.length) return { say: 'Nothing is being drawn right now. To take back the last change, say "undo".' };
      const results = await Promise.all(jobs.map((j) => client.cancel(j.id)));
      return { say: jobs.length > 1 ? `Stopped ${jobs.length} drawings` : results[0].say === 'Stopping.' ? 'Stopped' : results[0].say };
    },
    /** Reads the data behind drawings again, and says so once it is there: whoever asked by voice waits for this line. */
    async refresh({ ids, show: reveal }) {
      if (reveal) board.fit(ids);
      const started = Date.now(); await client.refresh(ids);
      const feeds = [...new Map(ids.flatMap((id) => client.board.items[id]?.feeds || []).map((f) => [f.key, f])).values()]; const name = ids.length > 4 ? `${ids.length} drawings` : nameOf(ids, client.board);
      let words = '';
      const off = client.on('feed', check);
      function check() {
        const values = feeds.map((f) => client.feeds[f.key]); if (Date.now() - started < 180000 && values.some((v) => !v || v.state === 'loading')) return;
        off(); if (!words || shown.text !== sentence(words)) return; // Something newer is being said.
        const failed = values.find((v) => v?.state === 'failed');
        show(failed ? `${failed.name} was not read: ${failed.error}` : reveal ? words : `${upper(name)} ${ids.length > 1 ? 'are' : 'is'} up to date`, { tone: failed ? 'problem' : 'info' });
      }
      setTimeout(check, 50); // once the words below are on screen
      words = reveal ? '' : `Refreshing ${name}`;
      return null;
    },
    async ready({ name, added, near, ...more }) {
      // Beside the card it is about, or in the middle of the view.
      const v = board.viewport(); const card = near && boundsOf(client.board, [near]); const spot = card ? { x: card.x + card.w + 360, y: card.y + 360 } : { x: v.x + v.w / 2, y: v.y + v.h / 2 };
      const { applied, rev } = await client.addReady(name, spot, { ...more, said: history.at(-1) }); const { id, n } = applied[0].item;
      for (let i = 0; i < 40 && !client.board.items[id]; i += 1) await new Promise((ok) => setTimeout(ok, 50)); // it comes back with the next change
      recent = [id]; if (client.board.items[id]) board.reveal([id]);
      return { say: `${added}. It is number ${n}.`, buttons: [UNDO({ rev })] };
    },
    /** Reads the pinned streamers in their browser. Not allowed yet: the button to allow it opens, and it goes on by itself once they did. */
    async pins({ said }) {
      const v = board.viewport(); const middle = { x: v.x + v.w / 2, y: v.y + v.h / 2 }; const able = () => client.sources.list.some((s) => s.id === 'screen' && s.state === 'ready');
      if (!able()) {
        openPanel('apps'); goOn?.();
        const off = client.on('sources', () => { if (able() && client.sources.screen?.allowed) { goOn(); run(said); } }); const late = setTimeout(() => goOn(), 600000);
        goOn = () => { off(); clearTimeout(late); goOn = null; };
        return { say: 'To see who you have pinned, the board has to read your browser. Press Turn on under Your apps. Then it goes on by itself.' };
      }
      show('Reading who you follow on Twitch, in your browser. This can take a minute');
      try {
        const { id, n, rev, names, pinned, app, added } = await client.pins(said, middle);
        for (let i = 0; i < 40 && !client.board.items[id]; i += 1) await new Promise((ok) => setTimeout(ok, 50));
        recent = [id]; if (client.board.items[id]) board.reveal([id]);
        return { say: `${added ? `Added your Twitch list as number ${n}` : `Your Twitch list is number ${n}`}, with ${names.length} ${pinned ? 'pinned' : 'followed'} ${names.length === 1 ? 'channel' : 'channels'} from ${app}.${!pinned && /\bpin/i.test(said) ? ' The page did not say which ones are pinned.' : ''}`, buttons: [UNDO({ rev })] };
      } catch (error) { if (/^Manifest may not look/.test(error.message)) openPanel('apps'); return { say: sentence(error.message), tone: 'problem' }; }
    },
    /** An answer in words. What it is about is shown, without changing how close they are. */
    say({ ids } = {}) { if (ids?.length && ids.length < 9) board.reveal(ids); return null; },
    /** "No, the other side": the last command is taken back and this is done in its place. */
    async instead({ text }) { const done = await instead(last?.changes || [], text, { keep: true }); return { say: done.say, tone: done.ok ? 'info' : 'problem', buttons: shown.buttons }; },
    /** How often the board may ask Claude by itself: a number an hour, or null for no limit. */
    async memory({ do: what, text, about }) {
      if (what === 'talk') { openPanel('talk'); return null; }
      if (what === 'show') {
        const words = (about || '').toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) || []; const all = client.memory.facts.filter((f) => !words.length || words.some((w) => f.text.toLowerCase().includes(w))); openPanel('settings', { at: 'memory' });
        return { say: !client.memory.on ? 'The memory is off. You can turn it on in Settings' : all.length ? `The board remembers: ${all.slice(-3).map((f) => f.text).join('. ')}${all.length > 3 ? `, and ${all.length - 3} more, in Settings` : ''}` : about ? `The board remembers nothing about ${about} yet` : 'The board remembers nothing about you yet. Say “remember that” and what it should know' };
      }
      const done = await client.remember({ do: what, text: text || about }); if (done.several) openPanel('settings', { at: 'memory' });
      return { say: done.say || undefined, buttons: done.id ? [['Forget it', 'x', async () => show((await client.remember({ do: 'remove', id: done.id })).say)]] : [] };
    },
    /** How long it waits when they stop talking. */
    async pause({ by }) {
      const all = ['short', 'normal', 'long']; const now = Math.max(0, all.indexOf(client.settings.pause || 'normal')); const next = Math.min(2, Math.max(0, now + by)); if (next !== now) await client.choose({ pause: all[next] });
      return { say: next === now ? `The board waits as ${by > 0 ? 'long' : 'short'} as it can already` : by > 0 ? 'The board now waits longer until you are done talking' : 'The board now answers sooner when you stop talking', buttons: [['Settings', 'settings', () => openPanel('settings', { at: 'talking' })]] };
    },
    async limit({ most }) { await client.choose({ asksPerHour: most }); return null; },
    async update({ now }) { openPanel('settings'); const ready = now && client.update.state === 'ready'; await client.updating(ready ? 'start' : 'check'); return ready ? { say: 'Updating Manifest. It closes and opens again by itself.' } : null; },
    async getReady({ id, what }) { await client.getReady(id, 'offer'); await client.getReady(id, what); return null; },
    video: showVideos({ client, board, show, UNDO, panel: openPanel, about: (id) => { recent = [id]; } }),
  };
  let goOn = null; // stops waiting for the person to allow something

  /** Several come into view together only when each is still large enough then. Otherwise the first does, and the others open once somebody goes there. */
  function reach(windows) {
    const v = board.viewport(); const room = v.clear || v; const all = boundsOf(client.board, windows); const together = windows.length > 1 && all && Math.min(room.w / all.w, room.h / all.h) * v.scale >= 0.65;
    if (together) board.fit(windows); else if (windows.length > 1 || v.scale < 0.7) board.fit([windows[0]]); else board.reveal([windows[0]]);
  }
  /** What was just opened, or turned from the website into the app, takes the keys and the pointer at once, as a window does. A window is shown only while its card is large enough. */
  function bring(ops) {
    const apps = ops.filter((o) => (o.op === 'add' && o.item.type === 'app') || (o.op === 'update' && o.patch.app)).map((o) => client.board.items[o.id || o.item.id]).filter(Boolean); const windows = apps.filter((i) => i.app.mac).map((i) => i.id); if (!board.apps.runs || (!windows.length && apps.length !== 1)) return false;
    if (windows.length) reach(windows); for (const id of windows.length ? windows : [apps[0].id]) board.apps.use(id); return true;
  }
  /**
   * Runs what was said. Resolves to { ok, say } once it is done, or once Claude has started. `keep` leaves what is being typed alone. `heard`: it was spoken, and
   * this is what else it could have been. `sure`: the board's own words, from a button, or what Claude could not be asked about: the quick grammar does it.
   */
  async function run(text, { fromBar = false, keep = false, heard = null, sure = false } = {}) {
    const words = String(text || '').trim();
    suggesting(false);
    if (!keep) {
      if (words && history.at(-1) !== words) { history.push(words); if (history.length > 100) history.shift(); }
      at = history.length; fill('');
    }
    // "Yes" and "no" are for what the board has just asked.
    const answered = client.working.some((w) => w.state === 'asking') ? yesOrNo(words) : null; if (answered !== null && await reply(answered)) { if (fromBar) refocus(); return { ok: true, say: line.textContent }; }
    const steps = parseAll(words, context());
    if (steps[0].kind === 'ai') { if (fromBar) refocus(); return ask(steps[0], null, undefined, heard); }
    if (words && !sure && !away() && client.online && !plainly(words, steps, context())) { if (fromBar) refocus(); return ask({ kind: 'ai', prompt: words, targets: [], plain: true }, null, undefined, heard); }
    const said = []; const changes = []; const of = []; let tone = 'info'; let buttons = []; let focus = true; let work = null;
    for (const part of steps) {
      let done = null;
      if (part.kind === 'ai') { if (fromBar) refocus(); const job = await ask(part, null, { changes, said: said.filter(Boolean).map(ended).join(' ') }, heard && []); return { ...job, changes: [...changes] }; }
      try {
        if (part.kind === 'problem') { said.push(part.say); if (part.tone !== 'info') { tone = 'problem'; if (words) buttons = [['Edit', 'pencil', () => prefill(words)]]; } continue; }
        const was = boxesOf(touched(part), client.board); const count = changes.length; const view = board.viewport();
        if (part.kind === 'ops') {
          const moved = boxesOf(part.ops.filter((o) => o.op === 'update' && (o.patch.x !== undefined || o.patch.y !== undefined)).map((o) => o.id), client.board);
          if (client.dispatch(part.ops, part.label, words).length) { changes.push(client.last); Object.assign(places, moved); }
          buttons = changes.length ? [UNDO(...changes)] : [];
          if (part.scene) scene = part.scene;
          if (part.fit) board.fit(); else if (part.reveal?.length) board.reveal(part.reveal);
          if (bring(part.ops)) focus = false;
        } else { if (LOOKS.includes(part.action)) stoodAt = view; done = await VIEW[part.action](part.args); buttons = done?.buttons || (buttons[0]?.[0] === 'Undo' ? buttons : []); }
        const about = touched(part); if (about.length) recent = about;
        if (part.kind === 'view' && !['hands', 'instead', 'undo', 'redo'].includes(part.action)) alone = [...alone, { said: words, did: done?.say || part.say || 'Done', ids: about.slice(0, 20) }].slice(-4);
        if (!['say', 'instead'].includes(part.action)) last = { ...remember(part, words, was, client.board), changes: changes.slice(count), ...(LOOKS.includes(part.action) && { view }) };
        if (done?.work) work = done.work; if (done?.tone) tone = done.tone; if (done?.of) of.push(...done.of);
        if (done?.focus === false) focus = false;
        said.push(done?.say || part.say);
      } catch (error) { said.push(`That did not work: ${error.message}`); tone = 'problem'; break; }
    }
    const say = said.length > 1 ? said.filter(Boolean).map(ended).join(' ') : said[0] || '';
    show(say, { tone, buttons, of, work });
    if (fromBar && focus) refocus();
    return { ok: tone !== 'problem', say, changes: buttons.flatMap((b) => b[3] || []) };
  }
  const press = (text) => run(text, { keep: true, sure: true });

  /* ---- Asking Claude ---- */
  const asked = new Map(); // job id to { request, camera } for what this page asked for
  const watching = new Set();
  /** Why Claude cannot be asked at all, or nothing. */
  function away() {
    if (client.ai?.available === false) return client.ai.reason || 'Claude Code was not found'; const claude = client.setup.list.find((s) => s.id === 'claude'); if (claude && ['missing', 'signed-out'].includes(claude.state)) return claude.say;
    return client.settings.usedUpUntil > Date.now() ? `Your Claude plan is used up until ${new Date(client.settings.usedUpUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : '';
  }
  /** `first`: what was done already for the same sentence. It is said along with the rest, and one Undo takes all of it back. */
  async function ask(part, again, first = { changes: [], said: '' }, heard = null) {
    // Only not understood: then what would be, and why Claude did not work it out, in that order.
    const off = part?.otherwise && away(); if (off) { const text = `${first.said ? `${first.said} ` : ''}${ended(part.otherwise)} Claude could not be asked: ${ended(off)}`; if (!(client.settings.usedUpUntil > Date.now())) client.getReady('claude', 'offer').catch(() => {}); show(text, { tone: 'problem', buttons: [...(first.changes.length ? [UNDO(...first.changes)] : []), ['Edit', 'pencil', () => prefill(part.prompt)]] }); return { ok: false, say: text }; }
    if (client.ai && client.ai.available === false) { const text = `Drawing is off: ${ended(client.ai.reason || 'Claude Code was not found')} Commands such as "tidy up" still work.`; client.getReady('claude', 'offer').catch(() => {}); show(text, { tone: 'problem' }); return { ok: false, say: text }; }
    const { x, y, w, h, scale, clear } = board.viewport();
    // Trying again later: what was 4 then may be 3 now.
    if (again) for (const [id, n] of again.plates) { const now = client.board.items[id]?.n; if (now && now !== n) again = { ...again, prompt: again.prompt.replace(new RegExp(`(?<![\\w.])${n}(?![\\w%])`), `\u0000${now}`) }; }
    const { plates, ...request } = again ? { ...again, prompt: again.prompt.replaceAll('\u0000', ''), ...(again.heard && { heard: [] }) } : { plates: part.targets.map((id) => [id, client.board.items[id].n]).filter(([, n]) => n), prompt: part.prompt, targets: part.targets, selection: board.selection, viewport: { x, y, w, h, scale, clear }, ...(board.apps.holds && { holds: true }), ...(part.found && { found: part.found }), ...(alone.length && { since: alone }), ...(heard && { heard }), ...(chosen()?.id && { model: chosen().id }) };
    show('Asking Claude'); alone = [];
    try {
      const job = await client.draw(request);
      if (!client.jobs.some((j) => j.id === job.id)) client.jobs.push(job);
      asked.set(job.id, { request: { ...request, plates: plates.map(([id, n]) => [id, client.board.items[id]?.n || n]) }, camera: camera(), first, otherwise: part?.otherwise, plain: part?.plain }); last = { kind: 'ai', job: job.id, at: Date.now(), text: request.prompt, ids: [], changes: [] };
      const latest = client.jobs.find((j) => j.id === job.id); watching.add(job.id);
      if (running(latest)) show('', { job: job.id }); else finish(latest);
      return { ok: true, say: line.textContent, job: job.id };
    } catch (error) {
      const text = client.online ? `Claude could not start: ${error.message}` : 'The board is offline, so nothing was drawn.';
      show(text, { tone: 'problem', buttons: [['Try again', 'refresh-cw', () => ask(null, { ...request, plates }, first)]] }); return { ok: false, say: text };
    }
  }
  function finish(job) { tellEnd(job); shown.last = job.id; }
  function tellEnd(job) {
    watching.delete(job.id);
    const mine = asked.get(job.id); asked.delete(job.id);
    const made = (job.items || []).filter((id) => client.board.items[id]); const plates = made.map((id) => client.board.items[id]).filter((i) => i.n);
    // Also when it only took things off, or stopped half way: whatever it changed can be taken back.
    const own = job.items?.length || job.changed; const { changes: before = [], said = '' } = mine?.first || {}; const own_ = own && job.rev ? [{ rev: job.rev }] : []; const buttons = own || before.length ? [UNDO(...before, ...own_)] : [];
    if (last?.job === job.id) last = { ...last, ids: made, changes: own_ };
    const helps = mine?.otherwise && /usage limit|used up|sign(?:ed)? in/i.test(job.error || '') ? `${ended(mine.otherwise)} ` : '';
    // Claude did not answer, and the quick grammar knows something to do with it.
    if (job.state === 'failed' && mine?.plain && !own) { run(mine.request.prompt, { keep: true, sure: true }); return; }
    if (job.state === 'failed') { show(`${helps}${job.error || 'Claude could not draw that'}`, { tone: 'problem', buttons: [...buttons, ...(mine ? [['Try again', 'refresh-cw', () => ask(null, mine.request, mine.first)]] : [])] }); return; }
    if (job.state === 'cancelled') { show(job.say || 'Stopped', { buttons }); return; }
    // What it only showed or opened is what "delete it" means next, as after any other command.
    const went = (job.acts || []).flatMap((a) => a.args?.ids || []).filter((id) => client.board.items[id]); if (made.length || went.length) recent = made.length ? made : went;
    const film = made.map((id) => client.board.items[id]).filter((i) => i.type === 'video'); if (mine && film.length === 1 && film[0].video.ask?.play) board.video.play(film[0].id);
    const where = plates.length === 1 ? `It is number ${plates[0].n}.` : plates.length > 1 && plates.length <= 5 ? `They are ${nameOf(plates.map((i) => i.id), client.board)}.` : plates.length ? `${plates.length} items were drawn or changed.` : '';
    const words = sentence(job.say); 
    // "Drawing the chart" was true while it ran. Once it is done, only what follows is still news.
    const news = made.length ? words.replace(/^[A-Z]\w+ing\b.*?(?:[.!?](?=\s|$)|$)\s*/s, '') : words; const about = /^done$/i.test(news) ? '' : news && ended(news);
    if (mine && made.length) { if (still(mine.camera) || inView(made)) board.reveal(made); else buttons.push(['Show it', 'eye', () => board.fit(made)]); }
    // An answer with nothing drawn is said as it is: "Done" would be wrong.
    // What Claude did to the view and not to the board: "zoom to 3", "open Gmail". Only the page that asked does it.
    if (mine && job.acts?.some((a) => LOOKS.includes(a.action))) stoodAt = board.viewport();
    // One after the other, as they were meant: an app is on the board before something is done in it.
    if (mine) (async () => { for (const { action, args } of job.acts || []) try { const done = await VIEW[action]?.({ ...args, unasked: true }); if (done?.tone === 'problem' || done?.work) show(done.say, { ...done, buttons: done.buttons || buttons }); } catch (error) { console.error(error); } })();
    show([said, ...(made.length || !about ? [said ? '' : 'Done.', where, about] : [job.say])].filter(Boolean).join(' ') || 'Done.', { buttons });
  }
  client.on('jobs', (job) => {
    if (job && running(job)) { watching.add(job.id); if (!shown.job && (shown.last === job.id || (!asked.has(job.id) && !shown.text))) show('', { job: job.id }); } // the board repairs what it had called done
    // The last items of a drawing can arrive just after the word that it is done.
    if (job && !running(job) && watching.has(job.id)) { setTimeout(() => { if (watching.has(job.id)) finish(job); }, 60); return; }
    if (!job) for (const j of client.jobs) if (running(j)) { watching.add(j.id); if (!shown.text) show('', { job: j.id }); }
    draw();
  });

  /* ---- Model ---- */
  const choices = () => (client.ai?.models?.length ? client.ai.models : LABELS.map((label) => ({ id: null, label })));
  const chosen = () => { const all = choices(); return all.find((m) => m.id && m.id === wanted) || all.find((m) => m.id && m.id === client.ai?.defaultModel) || all[1] || all[0]; };
  function choose(id) { wanted = id; try { localStorage.setItem(MODEL_KEY, id); } catch { /* the choice lasts for this visit */ } drawModels(); }
  function drawModels() {
    const all = choices(); const on = chosen();
    if (models.children.length !== all.length) models.replaceChildren(...all.map(() => button('cmd-model', '')));
    all.forEach((m, i) => { const el = models.children[i]; el.firstElementChild.textContent = m.label; el.setAttribute('aria-pressed', String(m === on)); el.disabled = !m.id; el.onclick = () => { choose(m.id); show(`Drawing with ${m.label}`); }; });
  }

  /* ---- What "this" means ---- */
  function drawAbout() {
    const ids = board.selection.filter((id) => client.board.items[id]);
    about.hidden = !ids.length;
    if (!ids.length) return;
    const text = `About ${ids.length > 3 ? `${ids.length} items` : nameOf(ids, client.board)}`;
    about.firstElementChild.textContent = text; about.setAttribute('aria-label', `${text}. Press to clear the selection`); about.title = 'Clear the selection';
  }

  /* ---- Suggestions ---- */
  let offered = '';
  function suggesting(on) {
    const open = on && !input.value.trim(); const all = open ? suggest({ board: client.board, sessions: client.sessions, sources: client.sources.list, selection: board.selection }) : []; const key = JSON.stringify(all);
    if (open && key !== offered) {
      const held = [...list.children].findIndex((row) => row.contains(document.activeElement)); offered = key;
      list.replaceChildren(...all.map(({ text, claude }) => {
        const row = make('li'); const el = make('button', 'cmd-suggestion'); el.append(make('span', '', text));
        if (claude) el.append(make('span', 'cmd-by', 'Claude draws it'));
        el.addEventListener('click', () => run(text, { fromBar: true })); row.append(el); return row;
      }));
      if (held >= 0) (list.children[held] || list.lastElementChild)?.firstElementChild.focus({ preventScroll: true });
    }
    sheet.hidden = !open;
  }
  sheet.addEventListener('pointerdown', (event) => event.preventDefault()); // The bar keeps the focus, so the list stays until the click lands.
  dock.addEventListener('focusout', (event) => { if (!dock.contains(event.relatedTarget)) suggesting(false); });

  /* ---- The input ---- */
  const history = []; let at = 0; let draft = ''; let quiet = false; let typed = false;
  let ahead = null; // "Change 3: ", put there by the board itself, and the item it means
  /** An example with numbers that are there. */
  const example = () => { const n = numbered(client.board).length; return n > 4 ? 'connect 3 to 5' : n > 1 ? 'connect 1 to 2' : n ? 'zoom to 1' : 'add a note saying ship on Friday'; };
  const hint = () => { input.placeholder = `For example: ${example()}`; };
  function size() { input.style.height = 'auto'; const one = parseFloat(getComputedStyle(input).lineHeight) || 20; input.style.height = `${Math.min(input.scrollHeight, one * LINES)}px`; bar.toggleAttribute('data-tall', input.scrollHeight > one * 1.5); }
  function fill(text) { input.value = text; typed = false; size(); }
  function refocus() { quiet = true; input.focus({ preventScroll: true }); quiet = false; }
  /** `about` is the item the words start with, so that its number can be kept right while the rest is typed. */
  function prefill(text, about = null) { ahead = about && { id: about, text }; fill(text); input.focus({ preventScroll: true }); input.setSelectionRange(text.length, text.length); suggesting(false); }
  function recall(by) {
    if (at === history.length) draft = input.value;
    const next = Math.min(history.length, Math.max(0, at + by)); if (next === at) return;
    at = next; fill(at === history.length ? draft : history[at]); input.setSelectionRange(input.value.length, input.value.length); suggesting(false);
  }
  input.addEventListener('focus', () => { if (!quiet) suggesting(true); });
  field.addEventListener('click', () => { if (document.activeElement === input) suggesting(true); });
  input.addEventListener('input', () => { at = history.length; typed = true; size(); suggesting(true); });
  input.addEventListener('keydown', (event) => {
    event.stopPropagation(); // Letters typed here are never board shortcuts.
    if (event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); return; }
    if (event.key === 'Escape') { suggesting(false); return; }
    // Right after a command the caret is still here, and Command+Z means the board: there is no typing to take back.
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z' && !typed && !input.value) { event.preventDefault(); press(event.shiftKey ? 'redo' : 'undo'); return; }
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || input.selectionStart !== input.selectionEnd) return;
    const caret = input.selectionStart; const recalled = at < history.length && input.value === history[at];
    if (event.key === 'ArrowUp' && (caret === 0 || (recalled && caret === input.value.length))) { event.preventDefault(); recall(-1); }
    if (event.key === 'ArrowDown' && at < history.length && caret === input.value.length) { event.preventDefault(); recall(1); }
  });
  function submit() { if (input.value.trim()) run(input.value, { fromBar: true }); else { refocus(); suggesting(true); } }
  bar.addEventListener('submit', (event) => { event.preventDefault(); submit(); });

  const refresh = () => { drawAbout(); hint(); if (!sheet.hidden) suggesting(true); };
  board.on('selection', refresh);
  client.on('board', ({ origin, rev }) => { const own = origin === client.origin; if (own) changedAt = performance.now(); keepAhead(own ? client.last : rev && { rev }); refresh(); });
  client.on('numbers', ({ moved, gone, own }) => {
    keepAhead(); refresh(); if (own) return;
    for (const { id, from, to } of moved) shown.moved.set(id, [shown.moved.get(id)?.[0] ?? from, to]);
    for (const n of gone) shown.gone.add(n);
    draw();
  });
  client.on('reset', () => { drawModels(); keepAhead(); refresh(); draw(); });
  /** "Change 3: make it blue" goes on meaning the same drawing when 3 becomes 2. Without that drawing the words stay, but no longer point at another one until it is back. */
  function keepAhead(change) {
    if (!ahead || !(ahead.rest ? input.value === ahead.rest : input.value.startsWith(ahead.text))) { ahead = null; return; }
    const { n } = client.board.items[ahead.id] || {}; const was = ahead.rest ? '' : ahead.text; const text = n ? ahead.text.replace(/\d+/, n) : ''; if (text === was) return;
    const rest = input.value.slice(was.length); const [from, to] = [input.selectionStart, input.selectionEnd].map((i) => Math.max(0, i + text.length - was.length));
    fill(text + rest); if (document.activeElement === input) input.setSelectionRange(from, to);
    if (n) { ahead = { id: ahead.id, text }; return; }
    if (rest) ahead.rest = rest; else ahead = null;
    show(`The drawing you were changing was removed.${change ? ' Undo brings it back' : ''}`, { buttons: change ? [UNDO(change)] : [] });
  }
  new ResizeObserver(() => size()).observe(field);
  drawModels(); drawAbout(); hint(); draw(); size();

  /** The button in a session's details. A session without a card has no number to say. */
  async function steps(sessionId, card) {
    if (card) { run(`show what ${card.n} did`); return; }
    const title = `What ${client.session(sessionId)?.title || 'this session'} did`;
    try { const { say, buttons } = await VIEW.ready({ name: 'session-steps', of: sessionId, title, added: 'Added what it did' }); show(say, { buttons }); } catch (error) { show(`That did not work: ${error.message}`, { tone: 'problem' }); }
  }

  // `read`: what the board makes of some words, without doing it.
  return { focus() { input.focus({ preventScroll: true }); }, run, reply, status, prefill, steps, show, takeBack, instead, read: (text) => parseAll(text, context()), clear() { fill(''); } };
}
