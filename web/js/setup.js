// Getting things ready with buttons: the row for one thing this Mac needs, and the pop-ups that come by themselves. Nobody types a command.
// The first half decides which pop-up is due and what it says. It is pure and tested without a page.
import { icon } from './shared/icons.js';
import { typedIn } from './popup.js';
import { attr, button, copyText, h, keyed, put, show } from './sessions/dom.js';
import { safeUrl } from './sessions/format.js';

/* ==== What is due, and the words ==== */
const WELCOME = 1; // one more when there is something new to switch on
const LINES = 3;
const upper = (text) => String(text || '').replace(/^./, (c) => c.toUpperCase());
const day = (now) => new Date(now).toDateString();
const going = (item) => item.state === 'working' || item.state === 'waiting';

/** Which pop-up belongs in the middle now. What was just asked for comes first, then what the board cannot do without, then what is under way and shown nowhere else, then what can be switched on.
 * `kept` is what this browser remembers, `visit` what was put away since the page opened: { pop, looked, left }. */
export function dueInMiddle({ ready, setup, update, offers = [], kept = {}, visit = {}, inSettings = false, now = Date.now() }) {
  const list = setup?.list || []; const needed = list.filter((i) => i.needed); if (!ready) return null;
  const asked = setup?.pop && setup.pop.at !== visit.pop && list.find((i) => i.id === setup.pop.id);
  if (asked && !['ready', 'checking'].includes(asked.state)) return { what: 'need', id: asked.id, asked: true };
  if (!visit.looked) { if (needed.some((i) => i.state === 'checking')) return null; if (kept.setup !== day(now) && needed.some((i) => i.state !== 'ready')) return { what: 'start' }; }
  const busy = !inSettings && list.find((i) => going(i) && !visit.left?.includes(i.id)); if (busy) return { what: 'need', id: busy.id, asked: false };
  if (needed.some((i) => i.state !== 'ready') || update?.state === 'working' || kept.welcome >= WELCOME) return null;
  return offers.some((o) => o.state === 'off' || o.state === 'waiting') ? { what: 'welcome' } : null;
}
/** What the note in the corner is about, or null. "Later" holds for that version and that day, and what is new is told once. */
export function dueInCorner({ ready, update, kept = {}, visit = {}, inSettings = false, now = Date.now() }) {
  if (!ready || inSettings || !update) return null;
  const { state } = update; const version = update.version || ''; const told = kept[state]; const today = told?.version === version && told.day === day(now);
  if (state === 'ready' || state === 'failed') return today ? null : state;
  if (state === 'working') return visit.hidden ? null : state;
  return state === 'done' && told?.version !== version ? state : null;
}

/** What has to be done before the board can draw, in order, and what each step is for. `before` is how far a thing was: while it works nobody can see which of its steps that is. */
export function stepsOf(list, before = {}) {
  const steps = list.filter((i) => i.needed).flatMap((item) => {
    if (item.id !== 'claude') return [{ of: item.id, title: `Get ${item.name} ready`, why: `${upper(item.about)}.`, done: item.state === 'ready' }];
    const next = item.state === 'failed' && item.actions?.find((a) => a.main)?.do; // what helps says which step went wrong
    const at = item.state === 'ready' ? 2 : next ? Number(next !== 'install') : item.state === 'missing' ? 0 : item.state === 'signed-out' || item.state === 'waiting' ? 1 : before.claude ?? 0;
    return [{ title: 'Put Claude on this Mac', why: 'Claude draws what you ask for, and reads your apps when you want that.' }, { title: 'Sign in to Claude', why: 'With your own Claude account. The board then uses your plan.' }].map((s, i) => ({ ...s, of: 'claude', done: i < at }));
  });
  const first = steps.findIndex((s) => !s.done);
  return steps.map(({ done, ...s }, i) => ({ ...s, state: done ? 'done' : i === first ? 'now' : 'next' }));
}
export function startWords(steps) {
  const left = steps.filter((s) => s.state !== 'done').length;
  if (!left) return { title: 'Manifest is ready', words: ['Say or type what you want to see, and the board draws it.'] };
  return { title: 'Get Manifest ready', words: [`${left === 1 ? (steps.length > 1 ? 'One step is left.' : 'One step, and you only do it once.') : `${{ 2: 'Two', 3: 'Three' }[left] || left} steps, and you only do them once.`} If you leave it for later, you find it in Settings.`] };
}
export function needWords(item, asked) {
  if (item.state === 'ready') return { title: `${item.name} is ready`, words: [asked ? 'Now ask again for what you wanted.' : 'The board can use it now.'] };
  return { title: `Get ${item.name} ready`, words: [asked ? `The board needs ${item.name} for that${{ missing: ', and it is not on this Mac yet', 'signed-out': ', and it is signed out' }[item.state] || ''}.` : `${upper(item.about)}.`] };
}

/** What can be switched on, in the shape of client.setup.list. `talk`: there is a Talk button. `talked`: it was used before, so the Mac was asked already. */
export function offersOf({ screen, talk = false, talked = false }) {
  const list = [];
  if (screen?.there) {
    const waits = screen.asking || (screen.on && screen.allowed === false); const state = !screen.on && !screen.asking ? 'off' : waits ? 'waiting' : screen.allowed ? 'ready' : 'checking';
    list.push({ id: 'screen', name: 'Read your apps', about: 'Say what you want to see and name the app. The board opens it, reads it and draws it. It never sends, buys or deletes anything', state,
      say: { off: 'Your Mac asks you first, in System Settings. Until then the board cannot look into your apps.', waiting: 'Waiting for you to allow it.', checking: 'Checking whether it is allowed', ready: 'On. The board can go into your apps.' }[state],
      how: waits ? ['Open System Settings, then Privacy & Security, then Accessibility.', 'Switch on Manifest Reader. Your Mac asks for your password or fingerprint.', 'Come back here. The board notices by itself.'] : [],
      actions: state === 'off' ? [{ do: 'on', name: 'Turn on', main: true }] : waits ? [{ do: 'settings', name: 'Open System Settings', main: true }, { do: 'on', name: 'Ask again' }] : [] });
  }
  if (talk) list.push({ id: 'talk', name: 'Talk to the board', about: 'Press Talk beside the bar and say what the board should do', state: talked ? 'ready' : 'off',
    say: talked ? 'On. Press Talk, or hold the right Option key while you talk.' : 'Your Mac asks about two things: speech recognition and the microphone. Allow both. Your voice becomes words on this Mac and is not sent away.', actions: talked ? [] : [{ do: 'talk', name: 'Try it' }] });
  return list;
}
export const welcomeWords = (offers) => ({ title: offers.length === 1 ? 'One thing you can switch on' : 'Two things you can switch on', words: [`The board works without ${offers.length === 1 ? 'it' : 'them'}, and you find this again in Settings.`] });

/** At most three lines: the first ones, and how many more there are. */
export function newsLines(news) {
  const all = (news || []).map((line) => String(line).trim()).filter(Boolean); const rest = all.length - LINES + 1;
  return all.length <= LINES ? all : [...all.slice(0, LINES - 1), `And ${rest} more changes`];
}
const AWAY = 'Manifest closes and opens again by itself. Your board stays as it is.';
export function updateWords(update) {
  const { state, say = '', step = 0, steps = 0 } = update; const words = (...list) => list.filter(Boolean);
  if (state === 'ready') return { title: 'A new version of Manifest is ready', words: [], news: newsLines(update.news), after: AWAY, actions: [{ do: 'later', name: 'Later' }, { do: 'start', name: 'Update now', main: true }] };
  if (state === 'working') return { title: 'Updating Manifest', words: words(steps ? `Step ${Math.min(step || 1, steps)} of ${steps}${say ? `: ${say}` : ''}` : say), news: [], after: AWAY, actions: [{ do: 'hide', name: 'Hide' }] };
  if (state === 'failed') return { title: 'The update did not work', words: words(say || 'Something went wrong, and it did not say what.'), news: [], actions: [{ do: 'later', name: 'Close' }, update.details && { do: 'copy', name: 'Copy what went wrong' }, { do: 'start', name: 'Try again', main: true }].filter(Boolean) };
  return { title: 'Manifest is up to date', words: words(update.news?.length ? 'This is new:' : say), news: newsLines(update.news), actions: [{ do: 'seen', name: 'Close' }] };
}

/* ==== One row ==== */
const seconds = (ms) => { const s = Math.round(ms / 1000); return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`; };

/**
 * One thing this Mac needs. Returns { el, update(item) }; an update changes it in place, so the keyboard and what is being typed stay.
 * `act(id, action, text)` gets the whole action, or a word such as 'paste', and returns a promise. When that fails the row says why. `bare` leaves out the name and what it is for.
 */
export function renderNeed(item, { act, bare = false }) {
  let now = item; let since = 0; let clock = null; let copied = null; let asking = ''; const pending = new Set();
  const name = h('h4', { class: 'need-name' }); const about = h('p', { class: 'need-about' });
  const mark = h('span', { class: 'need-mark', 'aria-hidden': 'true' }); mark.innerHTML = icon('check', 14);
  const say = h('span', { role: 'status' }); const time = h('span', { class: 'need-time', 'aria-hidden': 'true' }); const how = h('ol', { class: 'need-how' });
  const code = h('strong', { class: 'need-code-text' });
  const copy = button('Copy', { iconName: 'copy', onClick: async () => {
    const done = await copyText(now.code?.text || '', code); put(copy.words, done ? 'Copied' : 'Press Command and C'); clearTimeout(copied); copied = setTimeout(() => put(copy.words, 'Copy'), 4000);
  } });
  const page = h('a', { class: 'btn', target: '_blank', rel: 'noopener noreferrer' }); page.innerHTML = icon('external-link', 16); page.append(h('span', { text: 'Open page' }));
  const codes = h('div', { class: 'need-code' }, code, h('div', { class: 'need-buttons' }, copy, page));
  const label = h('span'); const field = h('input', { type: 'text', class: 'input', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', name: 'need-code' });
  const send = button('Go on'); send.type = 'submit'; field.addEventListener('input', () => attr(send, 'class', `btn${field.value.trim() ? ' btn--primary' : ''}`)); // often there is no code, so an empty box asks for nothing
  const paste = h('form', { class: 'need-paste' }, h('label', { class: 'field' }, label, field), send);
  const wrong = h('p', { class: 'need-wrong', role: 'alert' }); const buttons = h('div', { class: 'need-buttons' });
  const el = h('div', { class: 'need', tabindex: '-1' }, bare ? null : name, bare ? null : about, h('p', { class: 'need-say' }, mark, h('span', {}, say, time)), how, codes, paste, wrong, buttons);

  async function press(action, text) {
    const key = action.do || action; if (pending.has(key)) return;
    pending.add(key); put(wrong, ''); draw();
    try { await act(now.id, action, text); } catch (error) { put(wrong, error.message); }
    pending.delete(key); draw();
  }
  paste.addEventListener('submit', async (event) => {
    event.preventDefault(); const text = field.value.trim();
    if (!text) { put(wrong, 'Paste the code into the box first.'); draw(); field.focus(); return; }
    await press('paste', text); if (now.paste && el.contains(document.activeElement)) field.select();
  });

  function tick() { if (!el.isConnected) { clearInterval(clock); clock = null; return; } const ran = Date.now() - since; put(time, ran > 3000 ? seconds(ran) : ''); }
  function draw() {
    const active = document.activeElement; const held = el.contains(active); const was = held && active.textContent; const busy = now.state === 'working' || now.state === 'checking';
    attr(el, 'data-state', now.state); put(name, now.name); put(about, now.about ? `${upper(now.about)}.` : ''); put(say, now.say || '');
    if (busy && !clock) { since = Date.now(); clock = setInterval(tick, 1000); } else if (!busy) { clearInterval(clock); clock = null; put(time, ''); }
    keyed(how, now.how || [], (step) => step, (step) => h('li', { text: step })); show(how, Boolean(now.how?.length));
    put(code, now.code?.text || ''); show(codes, Boolean(now.code)); const url = safeUrl(now.code?.url || ''); if (url) attr(page, 'href', url); show(page, Boolean(url));
    put(label, now.paste || ''); show(paste, Boolean(now.paste)); attr(send, 'aria-disabled', pending.has('paste') && 'true');
    show(wrong, wrong.textContent !== '');
    keyed(buttons, now.actions || [], (a) => a.do, () => { const node = button('', { onClick: () => press(node.action) }); return node; }, (node, a) => {
      node.action = a; put(node.words, a.name); attr(node, 'class', `btn${a.main && !now.paste ? ' btn--primary' : ''}`); attr(node, 'aria-disabled', pending.has(a.do) && 'true');
    });
    show(buttons, Boolean(now.actions?.length));
    // The keyboard goes to what is asked for, when that has just come or when the button it was on is gone or means something else. Never to Cancel by itself.
    const ask = now.paste ? 'paste' : now.code ? 'code' : ''; const came = ask && ask !== asking; asking = ask;
    if ((came && (held || active === document.body || active?.contains(el))) || (held && (active === el || !active.getClientRects().length || (buttons.contains(active) && active.textContent !== was))))
      (busy ? el : now.paste ? field : now.code ? copy : buttons.querySelector('.btn--primary') || buttons.querySelector('button') || el).focus({ preventScroll: true });
    if (!now.paste && field.value) { field.value = ''; attr(send, 'class', 'btn'); } // a code is of use only once
  }
  draw();
  return { el, update(next) { now = next; draw(); } };
}

/* ==== The pop-ups that come by themselves ==== */
const KEPT = 'manifest.popups';
const PAUSE = { asked: 5000, itself: 30_000 }; // how long a person who types is left alone
const CLOSES = 6; // seconds that "is ready" stays, counted while somebody is looking

/** Opens what is due, and keeps what is open up to date. Returns a function that stops it. */
export function startSetup({ client, popup }) {
  let kept = {}; try { kept = JSON.parse(localStorage.getItem(KEPT)) || {}; } catch { /* nothing was put away yet */ }
  const keep = (patch) => { kept = { ...kept, ...patch }; try { localStorage.setItem(KEPT, JSON.stringify(kept)); } catch { /* lasts for this visit */ } };
  const visit = { pop: null, looked: false, left: [], hidden: false }; const before = {};
  let middle = null; let corner = null; let queued = false; let again = null; let worked = false; let stopped = false;

  const talkButton = () => document.querySelector('.voice-talk'); // it is there in the Mac app only
  const talked = () => { try { return Number(localStorage.getItem('manifest.talked')) > 0; } catch { return false; } };
  const offers = () => offersOf({ screen: client.sources.screen, talk: Boolean(talkButton()), talked: talked() });
  const inSettings = () => Boolean(document.querySelector('.settings')?.getClientRects().length);
  const find = (id) => client.setup.list.find((i) => i.id === id);
  const act = async (id, action, text) => {
    if (action.ask && !(await popup.ask({ title: `${action.name}?`, words: action.ask, yes: action.name }))) return null;
    return client.getReady(id, action.do || action, text);
  };

  /** What was asked for has had its pop-up, here and in every other window of the board. */
  const putAway = () => { const { id, at } = client.setup.pop; visit.pop = at; client.getReady(id, 'later').catch(() => {}); };

  function look() {
    queued = false; if (stopped || !client.ready) return;
    for (const { id, state } of client.setup.list) { const at = { missing: 0, 'signed-out': 1, waiting: 1 }[state]; if (at !== undefined) before[id] = at; }
    visit.left = visit.left.filter((id) => find(id) && going(find(id)));
    if (middle) middle.draw();
    if (!middle) {
      const due = dueInMiddle({ ready: true, setup: client.setup, update: client.update, offers: offers(), kept, visit, inSettings: inSettings() });
      // The first look is over, unless something the board can do without came in between.
      const needed = client.setup.list.filter((i) => i.needed); if (needed.length && !needed.some((i) => i.state === 'checking') && !(due?.what === 'need' && !find(due.id).needed)) visit.looked = true;
      if (due) middle = { need, start, welcome }[due.what](due);
    }
    note();
    // The Settings panel shows the same things. Once it is closed they come here.
    if (inSettings()) soon();
  }
  const soon = () => { clearTimeout(again); again = setTimeout(look, 1000); };
  const later = () => { if (!queued) { queued = true; queueMicrotask(look); } };
  /** Says that all is well and goes by itself, once somebody has had the time to read it. */
  function finish(handle, words) {
    handle.set({ ...words, icon: 'check', body: null, actions: [{ name: 'Close', main: true }] });
    let left = CLOSES; const clock = setInterval(() => { if (!handle.box.isConnected) clearInterval(clock); else if (document.hasFocus() && handle.box.getClientRects().length && (left -= 1) <= 0) { clearInterval(clock); handle.close(); } }, 1000);
  }

  function need({ id, asked }) {
    let done = false; let begun = !asked; const row = renderNeed(find(id), { act: (...it) => { begun = true; return act(...it); }, bare: true });
    const handle = popup.open({ ...needWords(find(id), asked), body: row.el, actions: [{ name: 'Later' }], polite: asked ? PAUSE.asked : PAUSE.itself, onClose() {
      middle = null; if (client.setup.pop?.id === id) putAway();
      const item = !done && find(id); if (item && going(item)) visit.left.push(id);
      if (item && item.needed) keep({ setup: day(Date.now()) });
      later();
    } });
    return { draw() {
      const item = find(id); if (done) return; if (!item) { handle.close(); return; }
      if (going(item)) begun = true;
      if (item.state === 'ready') { done = true; finish(handle, needWords(item, asked)); return; }
      // Put away in another window of the board, before anything was begun.
      if (!client.setup.pop && !begun && item.state !== 'checking') { handle.close(); return; }
      handle.set(needWords(item, asked)); row.update(item);
    } };
  }

  function start() {
    const rows = new Map(); const list = h('ol', { class: 'setup-steps' }); let done = false;
    const steps = () => stepsOf(client.setup.list, before);
    function draw() {
      if (done) return; const now = steps(); if (now.every((s) => s.state === 'done')) { done = true; finish(handle, startWords(now)); return; }
      keyed(list, now.map((s, i) => ({ ...s, n: i + 1 })), (s) => `${s.of} ${s.title}`, (s) => h('li', {}, h('span', { class: 'setup-mark' }), h('div', {}, h('h3', { text: s.title }), h('p', { text: s.why }))), (li, s) => {
        if (li.dataset.state !== s.state) { li.dataset.state = s.state; li.firstChild.innerHTML = s.state === 'done' ? `${icon('check', 16)}<span class="visually-hidden">Done</span>` : s.n; }
        attr(li, 'aria-current', s.state === 'now' && 'step');
      });
      // After that, because `keyed` gives the keyboard back to what had it, and a row may pass it on.
      const at = now.findIndex((s) => s.state === 'now'); const { of } = now[at]; const room = list.children[at].lastChild; const item = find(of);
      if (!rows.has(of)) rows.set(of, renderNeed(item, { act, bare: true }));
      const { el } = rows.get(of); const on = document.activeElement; if (el.parentNode !== room) { room.append(el); if (el.contains(on)) on.focus({ preventScroll: true }); } // moving it takes the keyboard away
      rows.get(of).update(item);
      for (const [id, row] of rows) if (id !== of) row.el.remove();
      handle?.set(startWords(now));
    }
    let handle = null; draw();
    handle = popup.open({ ...startWords(steps()), body: list, actions: [{ name: 'Later' }], polite: PAUSE.itself, onClose() { middle = null; const { pop } = client.setup; if (pop && find(pop.id)?.needed) putAway(); if (!done) { keep({ setup: day(Date.now()) }); visit.left.push(...client.setup.list.filter((i) => i.needed && going(i)).map((i) => i.id)); } later(); } });
    return { draw };
  }

  function welcome() {
    const rows = new Map(); const list = h('div', { class: 'needs' }); let talk = false; const first = offers();
    const doing = (id, action) => { if (id === 'screen') return client.screen(action.do); talk = true; handle.close(); return Promise.resolve(); };
    // What was on from the start is not offered. What is switched on here stays and says so.
    for (const o of first) if (o.state === 'off' || o.state === 'waiting') { const row = renderNeed(o, { act: doing }); rows.set(o.id, row); list.append(row.el); }
    const words = (now) => ({ ...welcomeWords([...rows]), actions: [{ id: 'later', name: now.some((o) => rows.has(o.id) && o.state === 'ready') ? 'Close' : 'Later' }] });
    const handle = popup.open({ ...words(first), body: list, polite: PAUSE.itself, onClose() { middle = null; keep({ welcome: WELCOME }); later(); if (talk) talkButton()?.click(); } });
    return { draw() { const now = offers(); for (const o of now) rows.get(o.id)?.update(o); handle.set(words(now)); } };
  }

  /* ---- A newer version, in the corner ---- */
  function note() {
    const { update } = client;
    if (update.state === 'working') { worked = true; if (kept.failed) keep({ failed: null }); } else visit.hidden = false;
    if (update.state === 'failed') worked = false;
    // This page still is the old version, so it opens itself again. What is typed is worth waiting for.
    if (worked && (update.state === 'done' || update.state === 'current')) { if (![document.activeElement, document.querySelector('.cmd-input')].some(typedIn)) { worked = false; location.reload(); return; } soon(); }
    const due = dueInCorner({ ready: true, update, kept, visit, inSettings: inSettings() });
    if (!due) { corner?.close(); return; }
    corner ||= createNote(); corner.draw(due);
  }
  function createNote() {
    const news = h('ul', { class: 'popup-news' }); const fill = h('span'); const bar = h('div', { class: 'popup-progress', role: 'progressbar', 'aria-label': 'How far the update is', 'aria-valuemin': '0' }, fill);
    const details = h('pre', { class: 'popup-details', tabindex: '0', 'aria-label': 'What went wrong' }); const after = h('p', { class: 'popup-after' }); const wrong = h('p', { class: 'need-wrong', role: 'alert' }); const body = h('div', { class: 'popup-note' }, news, bar, after, details, wrong);
    let due = null; let busy = false; let copied = ''; let handle = null;
    const DO = {
      async start() {
        if (busy) return; busy = true; put(wrong, ''); draw(due);
        try { await client.updating('start'); } catch (error) { put(wrong, error.message); } busy = false; if (handle.box.isConnected) draw(due);
      },
      async copy() { put(details, client.update.details); const seen = !details.hidden; show(details, true); const done = await copyText(details.textContent, details); show(details, !done || seen); copied = done ? 'Copied' : 'Press Command and C'; draw(due); setTimeout(() => { copied = ''; if (handle.box.isConnected) draw(due); }, 4000); },
    };
    function draw(state) {
      if (state !== due) { due = state; copied = ''; show(details, false); put(wrong, ''); }
      const { update } = client; if (update.state !== due) return; const { actions, news: lines, after: last = '', ...words } = updateWords(update);
      keyed(news, lines, (line) => line, (line) => h('li', { text: line })); show(news, lines.length > 0); put(after, last); show(after, Boolean(last));
      show(bar, due === 'working' && Boolean(update.steps)); if (update.steps) { attr(bar, 'aria-valuemax', update.steps); attr(bar, 'aria-valuenow', update.step || 0); fill.style.transform = `scaleX(${Math.min(1, (update.step || 0) / update.steps)})`; }
      show(wrong, wrong.textContent !== ''); show(body, [...body.children].some((el) => !el.hidden));
      const now = { ...words, icon: due === 'done' ? 'check' : due === 'failed' ? null : 'download', body, actions: actions.map((a) => ({ ...a, id: a.do, stay: a.do in DO, run: DO[a.do], name: a.do === 'start' && busy ? 'Starting' : a.do === 'copy' && copied ? copied : a.name })) };
      if (handle) handle.set(now); else handle = popup.open({ ...now, modal: false, onClose });
    }
    function onClose(by) {
      corner = null; if (!by) return; const { state, version = '' } = client.update;
      if (due === 'working') visit.hidden = true; else if (state === due) keep({ [due]: { version, day: day(Date.now()) } });
      if (due === 'done') client.updating('seen').catch(() => {});
    }
    return { draw, close: () => handle.close() };
  }

  const off = ['reset', 'setup', 'update', 'sources'].map((event) => client.on(event, later)); later();
  return () => { stopped = true; clearTimeout(again); for (const stop of off) stop(); };
}
