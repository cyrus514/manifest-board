// The command bar: the one place everything can be said, typed or spoken, and the line that says what happened.
import { icon } from '../shared/icons.js';
import { boundsOf } from '../shared/ops.js';
import { nameOf } from './words.js';
import { parseAll, touched } from './parse.js';
import { suggest } from './suggest.js';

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

export function createCommand({ root, client, board, openSession, openPanel, closePanel, onSwarm, setTheme }) {
  let recent = []; let scene = null; let changedAt = 0;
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
  Object.assign(input, { rows: 1, name: 'command', placeholder: 'For example: connect 3 to 5', autocomplete: 'off', spellcheck: false, enterKeyHint: 'go' });
  field.append(make('span', 'cmd-label', 'Tell the board what to do'), input);
  const models = make('div', 'cmd-models'); models.setAttribute('role', 'group'); models.setAttribute('aria-label', 'Which Claude model draws');
  const go = button('btn btn--primary cmd-go', 'Do it'); go.type = 'submit';
  bar.append(about, field, models, go);
  dock.append(sheet, answer, bar);
  root.append(dock);

  /* ---- The answer line ---- */
  const shown = { text: '', tone: 'info', buttons: [], job: null };
  const UNDO = () => ['Undo', 'undo-2', () => say('undo')]; const REDO = () => ['Redo', 'redo-2', () => say('redo')];
  function show(text, { tone = 'info', buttons = [], job = null } = {}) {
    Object.assign(shown, { text: sentence(text), tone, buttons, job }); draw();
  }
  function draw() {
    const jobs = client.jobs.filter(running); const own = jobs.find((j) => j.id === shown.job);
    const text = own ? sentence(own.say) || (own.state === 'drawing' ? 'Claude is drawing' : 'Claude is thinking about it') : shown.text;
    if (line.textContent !== text) line.textContent = text;
    answer.dataset.tone = shown.tone;
    answer.toggleAttribute('data-empty', !text && !jobs.length);
    time.hidden = !jobs.length;
    const rows = [...shown.buttons, ...(jobs.length ? [[jobs.length > 1 ? 'Stop all' : 'Stop', 'x', () => say('stop')]] : [])];
    const key = rows.map((r) => r[0]).join('|');
    if (actions.dataset.key !== key) { actions.dataset.key = key; actions.replaceChildren(); for (const [label, glyph] of rows) actions.append(button('cmd-action', label, glyph)); }
    [...actions.children].forEach((el, i) => { el.onclick = rows[i][2]; });
    tick();
  }
  let clock = null;
  function tick() {
    const jobs = client.jobs.filter(running);
    if (!jobs.length) { clearInterval(clock); clock = null; return; }
    const since = elapsed(Date.now() - Math.min(...jobs.map((j) => j.startedAt)));
    time.textContent = jobs.length > 1 ? `${jobs.length} drawings, ${since}` : jobs[0].id === shown.job ? since : `Drawing, ${since}`;
    if (!clock) clock = setInterval(tick, 1000);
  }
  /** What another part of the page wants said. A change made a moment ago can be taken back from here. */
  function status(text, tone = 'info') {
    const undoable = tone !== 'problem' && (performance.now() - changedAt < 400 || /^Redid/.test(text));
    show(text, { tone, buttons: /^Undid/.test(text) ? [UNDO(), REDO()] : undoable ? [UNDO()] : [] });
  }

  /* ---- Carrying out a command ---- */
  const camera = () => { const { x, y, scale } = board.viewport(); return { x, y, scale }; };
  const still = (a) => { const b = camera(); return Math.abs(a.x - b.x) * b.scale < 3 && Math.abs(a.y - b.y) * b.scale < 3 && Math.abs(a.scale - b.scale) < 0.005; };
  const inView = (ids) => { const v = board.viewport(); const b = boundsOf(client.board, ids); return Boolean(b) && b.x >= v.x && b.y >= v.y && b.x + b.w <= v.x + v.w && b.y + b.h <= v.y + v.h; };
  const context = () => ({ board: client.board, sessions: client.sessions, selection: board.selection, sources: client.sources.list, feeds: client.feeds, recent, scene, viewport: board.viewport() });

  async function step(which, times) {
    let result = null; let n = 0;
    for (; n < times; n += 1) { const next = await client[which](); if (!next.ok) { result ||= next; break; } result = next; }
    recent = [];
    return { say: n > 1 ? `${which === 'undo' ? 'Undid' : 'Redid'} ${n} changes` : result.say, buttons: !n ? [] : which === 'undo' ? [UNDO(), REDO()] : [UNDO()] };
  }
  const VIEW = {
    undo: ({ times }) => step('undo', times), redo: ({ times }) => step('redo', times),
    zoomIn({ times }) { for (let i = 0; i < times; i += 1) board.zoomIn(); }, zoomOut({ times }) { for (let i = 0; i < times; i += 1) board.zoomOut(); },
    zoomScale: ({ scale }) => board.zoomTo(scale), fit: () => board.fit(), zoomTo: ({ ids }) => board.fit(ids),
    scene({ id, box }) { scene = id; board.showBox(box); },
    state({ state, ids }) { if (ids.length) board.fit(ids); else openPanel('sessions', { filter: state }); },
    openSession({ sessionId }) { openSession(sessionId); },
    async swarm({ id }) { await onSwarm(client.board.items[id]); return { say: line.textContent, buttons: shown.buttons }; },
    close: () => closePanel(), panel: ({ name, args }) => openPanel(name, args),
    theme({ theme }) { const night = document.documentElement.dataset.theme ? document.documentElement.dataset.theme === 'night' : matchMedia('(prefers-color-scheme: dark)').matches; setTheme(theme === 'toggle' ? (night ? 'day' : 'night') : theme); },
    model({ model }) { const found = choices().find((m) => m.label.toLowerCase() === model); if (!found?.id) return { say: 'The model cannot be changed until the board has loaded', tone: 'problem' }; choose(found.id); return null; },
    select: ({ ids }) => board.select(ids), edit: ({ id }) => { board.editText(id); return { focus: false }; },
    async stop() {
      const jobs = client.jobs.filter(running);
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
      const { applied } = await client.addReady(name, spot, more); const { id, n } = applied[0].item;
      for (let i = 0; i < 40 && !client.board.items[id]; i += 1) await new Promise((ok) => setTimeout(ok, 50)); // it comes back with the next change
      recent = [id]; if (client.board.items[id]) board.reveal([id]);
      return { say: `${added}. It is number ${n}.`, buttons: [UNDO()] };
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
        const { id, n, names, pinned, app, added } = await client.pins(said, middle);
        for (let i = 0; i < 40 && !client.board.items[id]; i += 1) await new Promise((ok) => setTimeout(ok, 50));
        recent = [id]; if (client.board.items[id]) board.reveal([id]);
        return { say: `${added ? `Added your Twitch list as number ${n}` : `Your Twitch list is number ${n}`}, with ${names.length} ${pinned ? 'pinned' : 'followed'} ${names.length === 1 ? 'channel' : 'channels'} from ${app}.${!pinned && /\bpin/i.test(said) ? ' The page did not say which ones are pinned.' : ''}`, buttons: [UNDO()] };
      } catch (error) { if (/^Manifest may not look/.test(error.message)) openPanel('apps'); return { say: sentence(error.message), tone: 'problem' }; }
    },
    say: () => null,
  };
  let goOn = null; // stops waiting for the person to allow something

  /** Runs what was said. Resolves to { ok, say } once it is done, or once Claude has started. */
  async function run(text, { fromBar = false } = {}) {
    const words = String(text || '').trim();
    suggesting(false);
    if (words && history.at(-1) !== words) { history.push(words); if (history.length > 100) history.shift(); }
    at = history.length; fill('');
    const steps = parseAll(words, context());
    if (steps[0].kind === 'ai') { if (fromBar) refocus(); return ask(steps[0]); }
    const said = []; let tone = 'info'; let buttons = []; let focus = true;
    for (const part of steps) {
      let done = null;
      try {
        if (part.kind === 'problem') { said.push(part.say); if (part.tone !== 'info') { tone = 'problem'; if (words) buttons = [['Edit', 'pencil', () => prefill(words)]]; } continue; }
        if (part.kind === 'ops') {
          client.dispatch(part.ops, part.label); buttons = [UNDO()];
          if (part.scene) scene = part.scene;
          if (part.fit) board.fit(); else if (part.reveal?.length) board.reveal(part.reveal);
        } else { done = await VIEW[part.action](part.args); buttons = done?.buttons || (buttons[0]?.[0] === 'Undo' ? buttons : []); }
        const about = touched(part); if (about.length) recent = about;
        if (done?.tone) tone = done.tone;
        if (done?.focus === false) focus = false;
        said.push(done?.say || part.say);
      } catch (error) { said.push(`That did not work: ${error.message}`); tone = 'problem'; break; }
    }
    const say = said.length > 1 ? said.filter(Boolean).map(ended).join(' ') : said[0] || '';
    show(say, { tone, buttons });
    if (fromBar && focus) refocus();
    return { ok: tone !== 'problem', say };
  }
  const say = (text) => run(text);

  /* ---- Asking Claude ---- */
  const asked = new Map(); // job id to { request, camera } for what this page asked for
  const watching = new Set();
  async function ask(part, again) {
    if (client.ai && client.ai.available === false) { const text = `Drawing is off: ${sentence(client.ai.reason || 'Claude Code was not found')}. Commands such as "connect 3 to 5" still work.`; show(text, { tone: 'problem' }); return { ok: false, say: text }; }
    const { x, y, w, h } = board.viewport();
    const request = again || { prompt: part.prompt, targets: part.targets, selection: board.selection, viewport: { x, y, w, h }, ...(chosen()?.id && { model: chosen().id }) };
    show('Asking Claude');
    try {
      const job = await client.draw(request);
      if (!client.jobs.some((j) => j.id === job.id)) client.jobs.push(job);
      asked.set(job.id, { request, camera: camera() });
      const latest = client.jobs.find((j) => j.id === job.id); watching.add(job.id);
      if (running(latest)) show('', { job: job.id }); else finish(latest);
      return { ok: true, say: line.textContent };
    } catch (error) {
      const text = client.online ? `Claude could not start: ${error.message}` : 'The board is offline, so nothing was drawn.';
      show(text, { tone: 'problem', buttons: [['Try again', 'refresh-cw', () => ask(null, request)]] }); return { ok: false, say: text };
    }
  }
  function finish(job) {
    watching.delete(job.id);
    const mine = asked.get(job.id); asked.delete(job.id);
    const made = (job.items || []).filter((id) => client.board.items[id]); const plates = made.map((id) => client.board.items[id]).filter((i) => i.n);
    if (job.state === 'failed') { show(job.error || 'Claude could not draw that', { tone: 'problem', buttons: mine ? [['Try again', 'refresh-cw', () => ask(null, mine.request)]] : [] }); return; }
    const buttons = job.items?.length ? [UNDO()] : [];
    if (job.state === 'cancelled') { show(job.say || 'Stopped', { buttons }); return; }
    if (made.length) recent = made;
    const where = plates.length === 1 ? `It is number ${plates[0].n}.` : plates.length > 1 && plates.length <= 5 ? `They are ${nameOf(plates.map((i) => i.id), client.board)}.` : plates.length ? `${plates.length} items were drawn or changed.` : '';
    const words = sentence(job.say); 
    // "Drawing the chart" was true while it ran. Once it is done, only what follows is still news.
    const news = made.length ? words.replace(/^[A-Z]\w+ing\b.*?(?:[.!?](?=\s|$)|$)\s*/s, '') : words; const about = /^done$/i.test(news) ? '' : news && ended(news);
    if (mine && made.length) { if (still(mine.camera) || inView(made)) board.reveal(made); else buttons.push([plates.length === 1 ? `Show ${plates[0].n}` : 'Show it', 'eye', () => board.fit(made)]); }
    // An answer with nothing drawn is said as it is: "Done" would be wrong.
    show(made.length || !about ? ['Done.', where, about].filter(Boolean).join(' ') : job.say, { buttons });
  }
  client.on('jobs', (job) => {
    if (job && running(job)) { watching.add(job.id); if (!shown.job && !asked.has(job.id) && !shown.text) show('', { job: job.id }); }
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
  function suggesting(on) {
    const open = on && !input.value.trim();
    if (open) {
      list.replaceChildren(...suggest({ board: client.board, sessions: client.sessions, sources: client.sources.list, selection: board.selection }).map(({ text, claude }) => {
        const row = make('li'); const el = make('button', 'cmd-suggestion'); el.append(make('span', '', text));
        if (claude) el.append(make('span', 'cmd-by', 'Claude draws it'));
        el.addEventListener('click', () => run(text, { fromBar: true })); row.append(el); return row;
      }));
    }
    sheet.hidden = !open;
  }
  sheet.addEventListener('pointerdown', (event) => event.preventDefault()); // The bar keeps the focus, so the list stays until the click lands.
  dock.addEventListener('focusout', (event) => { if (!dock.contains(event.relatedTarget)) suggesting(false); });

  /* ---- The input ---- */
  const history = []; let at = 0; let draft = ''; let quiet = false;
  function size() { input.style.height = 'auto'; const one = parseFloat(getComputedStyle(input).lineHeight) || 20; input.style.height = `${Math.min(input.scrollHeight, one * LINES)}px`; bar.toggleAttribute('data-tall', input.scrollHeight > one * 1.5); }
  function fill(text) { input.value = text; size(); }
  function refocus() { quiet = true; input.focus({ preventScroll: true }); quiet = false; }
  function prefill(text) { fill(text); input.focus({ preventScroll: true }); input.setSelectionRange(text.length, text.length); suggesting(false); }
  function recall(by) {
    if (at === history.length) draft = input.value;
    const next = Math.min(history.length, Math.max(0, at + by)); if (next === at) return;
    at = next; fill(at === history.length ? draft : history[at]); input.setSelectionRange(input.value.length, input.value.length); suggesting(false);
  }
  input.addEventListener('focus', () => { if (!quiet) suggesting(true); });
  field.addEventListener('click', () => { if (document.activeElement === input) suggesting(true); });
  input.addEventListener('input', () => { at = history.length; size(); suggesting(true); });
  input.addEventListener('keydown', (event) => {
    event.stopPropagation(); // Letters typed here are never board shortcuts.
    if (event.isComposing) return;
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); return; }
    if (event.key === 'Escape') { suggesting(false); return; }
    if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey || input.selectionStart !== input.selectionEnd) return;
    const caret = input.selectionStart; const recalled = at < history.length && input.value === history[at];
    if (event.key === 'ArrowUp' && (caret === 0 || (recalled && caret === input.value.length))) { event.preventDefault(); recall(-1); }
    if (event.key === 'ArrowDown' && at < history.length && caret === input.value.length) { event.preventDefault(); recall(1); }
  });
  function submit() { if (input.value.trim()) run(input.value, { fromBar: true }); else { refocus(); suggesting(true); } }
  bar.addEventListener('submit', (event) => { event.preventDefault(); submit(); });

  board.on('selection', () => { drawAbout(); if (!sheet.hidden) suggesting(true); });
  client.on('board', ({ origin }) => { if (origin === client.origin) changedAt = performance.now(); drawAbout(); });
  client.on('reset', () => { drawModels(); drawAbout(); draw(); });
  new ResizeObserver(() => size()).observe(field);
  drawModels(); drawAbout(); draw(); size();

  /** The button in a session's details. A session without a card has no number to say. */
  async function steps(sessionId, card) {
    if (card) { run(`show what ${card.n} did`); return; }
    const title = `What ${client.session(sessionId)?.title || 'this session'} did`;
    try { show((await VIEW.ready({ name: 'session-steps', of: sessionId, title, added: 'Added what it did' })).say, { buttons: [UNDO()] }); } catch (error) { show(`That did not work: ${error.message}`, { tone: 'problem' }); }
  }

  return { focus() { input.focus({ preventScroll: true }); }, run, status, prefill, steps };
}
