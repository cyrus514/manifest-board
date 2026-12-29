// The Settings panel: how often the board may ask Claude, what this Mac still needs, and a newer version. Everything here is a button, so nobody types a command.
import { icon } from './shared/icons.js';
import { renderNeed } from './setup.js';

export const MOST_AN_HOUR = 1000;
const START = 30; const KEPT = 'manifest-limit';
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });

function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) { if (key.startsWith('on')) el.addEventListener(key.slice(2), value); else if (key in el && key !== 'role') el[key] = value; else el.setAttribute(key, value); }
  if (tag === 'button') el.type = 'button';
  el.append(...children.filter(Boolean));
  return el;
}
const button = (text, glyph, onclick, className = 'btn') => { const el = make('button', { className, onclick }); el.innerHTML = icon(glyph, 16); el.append(make('span', {}, text)); return el; };

/** The next number for − and +: small steps for small numbers, and always a round one. */
export function stepped(n, up) {
  const size = (v) => (v < 10 ? 1 : v < 50 ? 5 : v < 200 ? 10 : 50);
  const by = up ? size(n) : size(n - 1); const next = up ? (Math.floor(n / by) + 1) * by : (Math.ceil(n / by) - 1) * by;
  return Math.min(MOST_AN_HOUR, Math.max(1, next));
}
/** What was typed as a number that is allowed, or null when it is none. */
export function typedNumber(text) { const n = /^\s*\d{1,9}\s*$/.test(text) ? Number(text) : NaN; return Number.isFinite(n) ? Math.min(MOST_AN_HOUR, Math.max(1, n)) : null; }
/** How much was asked in the last hour, in words. */
export function askedWords({ asksPerHour: most, asked = 0, usedUpUntil = null }) {
  if (usedUpUntil) return `Your Claude plan is used up for now. The board goes on at ${clock.format(usedUpUntil)}.`;
  const so = asked ? `The board asked Claude ${asked === 1 ? 'once' : `${asked} times`} by itself in the last hour.` : 'The board did not ask Claude anything by itself in the last hour.';
  if (most === null) return so;
  return asked >= most ? `${so} That is the limit, so your drawings wait for their turn.` : `${so} The limit is ${most}.`;
}

/** Fills the panel. `ask` shows a question with two answers and gives back whether it was yes. Returns a clean-up function. */
export function renderSettings(panel, { client, ask = async () => true, open = () => {}, talks = false, holds = false, at = '' }) {
  let gone = false;

  /* ---- Questions to Claude ---- */
  const kept = () => { try { return typedNumber(localStorage.getItem(KEPT) || '') || START; } catch { return START; } };
  let most = client.settings.asksPerHour ?? kept(); let sending = null; let mine = null; // what was chosen here and is not confirmed yet
  const choice = (value, title, words, ...more) => {
    const radio = make('input', { type: 'radio', name: 'claude-limit', value, onchange: () => choose(value === 'none' ? null : most) });
    return { radio, el: make('div', { className: 'choice' }, make('label', {}, radio, make('span', {}, make('b', {}, title), make('span', {}, words))), ...more) };
  };
  const number = make('input', { type: 'text', inputMode: 'numeric', className: 'stepper-number', maxLength: 4, autocomplete: 'off', 'aria-label': 'Questions an hour',
    onchange: () => { const n = typedNumber(number.value); if (n === null) number.value = most; else choose(n); }, onfocus: () => number.select(),
    onkeydown: (event) => { const up = { ArrowUp: true, ArrowDown: false }[event.key]; if (up !== undefined) { event.preventDefault(); choose(stepped(typedNumber(number.value) ?? most, up)); } if (event.key === 'Enter') number.blur(); } });
  const less = make('button', { className: 'btn stepper-step', 'aria-label': 'Fewer', onclick: () => choose(stepped(most, false)) }); less.innerHTML = icon('minus', 16);
  const plus = make('button', { className: 'btn stepper-step', 'aria-label': 'More', onclick: () => choose(stepped(most, true)) }); plus.innerHTML = icon('plus', 16);
  const none = choice('none', 'No limit', 'It asks whenever a drawing needs it.');
  const some = choice('some', 'A limit for every hour', 'When it is reached, drawings wait for their turn.', make('div', { className: 'stepper' }, less, number, plus, make('span', {}, 'an hour')));
  const asked = make('p', { className: 'apps-checked', role: 'status' }); const trouble = make('p', { role: 'alert' }); trouble.hidden = true;

  function choose(next) {
    if (next !== null) { most = next; try { localStorage.setItem(KEPT, String(next)); } catch { /* lasts for this visit */ } }
    mine = { asksPerHour: next }; trouble.hidden = true; drawLimit(); clearTimeout(sending);
    // Pressing + five times is one choice.
    sending = setTimeout(send, 350);
  }
  async function send() {
    sending = null; const wish = mine; if (!wish) return;
    try { await client.choose(wish); } catch (error) { if (mine === wish) { trouble.textContent = `That was not saved: ${error.message}`; trouble.hidden = false; } }
    if (mine === wish) { mine = null; if (!gone) drawLimit(); }
  }
  function drawLimit() {
    const now = { ...client.settings, ...mine }; if (now.asksPerHour !== null) most = now.asksPerHour;
    none.radio.checked = now.asksPerHour === null; some.radio.checked = !none.radio.checked;
    if (document.activeElement !== number || mine) number.value = most;
    less.disabled = most <= 1; plus.disabled = most >= MOST_AN_HOUR; some.el.classList.toggle('is-off', none.radio.checked);
    const words = askedWords(now); if (asked.textContent !== words) asked.textContent = words;
  }

  /* ---- Where websites open ---- */
  const place = (value, title, ...more) => { const radio = make('input', { type: 'radio', name: 'sites', value, onchange: () => tellSites({ sites: value }) }); const words = make('span', {}); return { radio, words, el: make('div', { className: 'choice' }, make('label', {}, radio, make('span', {}, make('b', {}, title), words)), ...more) }; };
  const which = make('select', { className: 'choice-select', 'aria-label': 'Which browser', onchange: () => tellSites({ browser: which.value || null }) }); const whichRow = make('label', { className: 'stepper' }, make('span', {}, 'Browser'), which);
  const lying = place('window', 'On the board, through my own browser'); const theirs = place('browser', 'In my own browser, outside the board'); const ours = place('board', 'On the board, with sign-ins of its own'); const sitesTrouble = make('p', { role: 'alert' }); sitesTrouble.hidden = true;
  const tellSites = async (patch) => { sitesTrouble.hidden = true; try { await client.choose(patch); } catch (error) { sitesTrouble.textContent = `That was not saved: ${error.message}`; sitesTrouble.hidden = false; } drawSites(); };
  const onBoard = make('input', { type: 'checkbox', onchange: () => tellSites({ apps: onBoard.checked ? 'board' : 'own' }) });
  let sitesAs = '';
  function drawSites() {
    const { sites = 'window', browser = null, browsers = {} } = client.settings; const key = JSON.stringify([sites, browser, browsers]); onBoard.checked = client.settings.apps !== 'own'; theirs.radio.checked = sites === 'browser'; lying.radio.checked = sites === 'window' && Boolean(browsers.use); lying.el.hidden = !browsers.use; ours.radio.checked = sites === 'board' || (sites === 'window' && !browsers.use); if (key === sitesAs) return; sitesAs = key; const { list = [], use, claude } = browsers;
    lying.words.textContent = `A small ${use} window lies on a card and moves with it. You are signed in there already.${holds ? '' : ' This works in the Manifest app on your Mac.'}`; theirs.words.textContent = `In a normal tab.${claude ? ` Claude is installed in ${use}, so it can help you there.` : ''}`; ours.words.textContent = 'You sign in once more for the board. Some sites do not let you sign in there.';
    const name = (b) => `${b.name}${b.claude ? ' (has Claude)' : ''}`; const auto = list.find((b) => b.claude);
    which.replaceChildren(make('option', { value: '' }, auto ? `Choose for me: ${auto.name}` : 'The one my Mac uses'), ...list.map((b) => make('option', { value: b.name }, name(b)))); which.value = list.some((b) => b.name === browser) ? browser : ''; whichRow.hidden = list.length < 2 || sites === 'board';
  }
  const opensIn = make('section', { id: 'settings-sites' }, make('h3', { id: 'sites-name' }, 'Opening websites'), make('p', {}, 'Say “open Gmail”, and it opens where you choose here. “Open Gmail outside the board” or “open Gmail in Chrome” does it differently once.'),
    make('div', { className: 'choices', role: 'radiogroup', 'aria-labelledby': 'sites-name' }, lying.el, theirs.el, ours.el), whichRow, sitesTrouble, holds && make('label', { className: 'memory-on' }, onBoard, make('span', {}, 'Open my Mac apps on the board. When you name something, it looks for an app first and then for a website')));

  /* ---- How long it waits when they stop talking ---- */
  const waits = Object.entries({ short: ['Short', 'It starts right after you stop. Good for quick commands.'], normal: ['Normal', 'You can take a breath in the middle of a sentence.'], long: ['Long', 'You can stop and think. It takes a few seconds before it starts.'] }).map(([value, [title, words]]) => { const radio = make('input', { type: 'radio', name: 'pause', value, onchange: () => tellPause(value) }); return { value, radio, el: make('div', { className: 'choice' }, make('label', {}, radio, make('span', {}, make('b', {}, title), make('span', {}, words)))) }; });
  const pauseTrouble = make('p', { role: 'alert' }); pauseTrouble.hidden = true; const tellPause = async (pause) => { pauseTrouble.hidden = true; try { await client.choose({ pause }); } catch (error) { pauseTrouble.textContent = `That was not saved: ${error.message}`; pauseTrouble.hidden = false; } drawPause(); };
  const drawPause = () => { for (const { value, radio } of waits) radio.checked = value === (client.settings.pause || 'normal'); };
  /* ---- Doing things in their apps ---- */
  const asksFirst = Object.entries({ ask: ['Ask me first', 'It asks before it sends, posts, deletes or signs in, unless you said just that.'], free: ['Just do it', 'It asks only before it pays for something or runs a command.'] }).map(([value, [title, words]]) => { const radio = make('input', { type: 'radio', name: 'hands', value, onchange: () => tellHands(value) }); return { value, radio, el: make('div', { className: 'choice' }, make('label', {}, radio, make('span', {}, make('b', {}, title), make('span', {}, words)))) }; });
  const handsTrouble = make('p', { role: 'alert' }); handsTrouble.hidden = true; const tellHands = async (hands) => { handsTrouble.hidden = true; try { await client.choose({ hands }); } catch (error) { handsTrouble.textContent = `That was not saved: ${error.message}`; handsTrouble.hidden = false; } drawHands(); };
  const comes = Object.entries({ ask: ['Ask me first', 'It asks once for each task. “Always” in that question switches to the next one.'], on: ['Do it when it is needed', 'The app comes to the front for a moment and gets your mouse and keyboard. Touch the mouse, and it stops.'], off: ['Never', 'It uses only what works behind the board.'] }).map(([value, [title, words]]) => { const radio = make('input', { type: 'radio', name: 'front', value, onchange: () => tellFront(value) }); return { value, radio, el: make('div', { className: 'choice' }, make('label', {}, radio, make('span', {}, make('b', {}, title), make('span', {}, words)))) }; });
  const tellFront = async (front) => { handsTrouble.hidden = true; try { await client.choose({ front }); } catch (error) { handsTrouble.textContent = `That was not saved: ${error.message}`; handsTrouble.hidden = false; } drawHands(); };
  const working = make('section', { id: 'settings-hands' }, make('h3', { id: 'hands-name' }, 'Doing things in your apps'), make('p', {}, 'Say “mark these tasks as done” or “in Gmail, archive the first one”, and the board does it in that app, with a pointer of its own. Claude gets the words of that window for it, and sometimes a picture of it. Say “stop” at any time.'), make('div', { className: 'choices', role: 'radiogroup', 'aria-labelledby': 'hands-name' }, ...asksFirst.map((w) => w.el)),
    make('h4', { id: 'front-name' }, 'When an app has to come to the front'), make('p', {}, 'The board works in your apps behind it, and your mouse stays yours. Some apps, such as CapCut, hear shortcuts and menus only in front.'), make('div', { className: 'choices', role: 'radiogroup', 'aria-labelledby': 'front-name' }, ...comes.map((w) => w.el)), handsTrouble);
  const drawHands = () => { working.hidden = !client.sources.screen?.there; for (const { value, radio } of asksFirst) radio.checked = value === (client.settings.hands || 'ask'); for (const { value, radio } of comes) radio.checked = value === (client.settings.front || 'ask'); };
  const talking = make('section', { id: 'settings-talking' }, make('h3', { id: 'pause-name' }, 'When you stop talking'), make('p', {}, 'How long the board waits before it takes your sentence for finished. If it cuts you off, choose a longer one, or say “you keep cutting me off”.'), make('div', { className: 'choices', role: 'radiogroup', 'aria-labelledby': 'pause-name' }, ...waits.map((w) => w.el)), pauseTrouble); talking.hidden = !talks;

  /* ---- What it remembers ---- */
  const facts = make('ul', { className: 'apps-list memory-list' }); const knows = make('p', { className: 'apps-checked', role: 'status' }); const keeps = make('input', { type: 'checkbox', onchange: () => tellMemory({ do: keeps.checked ? 'on' : 'off' }) });
  const fresh = make('input', { type: 'text', className: 'memory-new', maxLength: 300, placeholder: 'Something it should know', 'aria-label': 'Something the board should know', onkeydown: (event) => { if (event.key === 'Enter') addFact(); } });
  const wipe = button('Forget everything', 'trash-2', async () => { if (await ask({ title: 'Forget everything?', words: 'What the board knows about you and what you asked before is gone for good. Your board stays as it is.', yes: 'Forget everything', no: 'Cancel' })) tellMemory({ do: 'clear' }); });
  const tellMemory = async (what) => { try { const { say } = await client.remember(what); knows.textContent = say || ''; } catch (error) { knows.textContent = error.message; drawMemory(); } };
  const addFact = async () => { const text = fresh.value.trim(); if (!text) return; fresh.value = ''; await tellMemory({ do: 'add', text }); };
  function drawMemory() {
    const { on, facts: all, asked: before } = client.memory; keeps.checked = on; const held = facts.contains(document.activeElement);
    facts.replaceChildren(...[...all].reverse().map((f) => { const off = make('button', { className: 'btn', 'aria-label': `Forget: ${f.text}`, onclick: () => tellMemory({ do: 'remove', id: f.id }) }, 'Forget'); return make('li', { className: 'app-row' }, make('div', { className: 'app-words' }, make('p', {}, f.text)), off); }));
    facts.hidden = !all.length; wipe.hidden = !all.length && !before; fresh.disabled = !on; if (held) (facts.querySelector('button') || fresh).focus({ preventScroll: true });
  }
  const remembers = make('section', { id: 'settings-memory' }, make('h3', {}, 'Memory'),
    make('p', {}, 'The board remembers what you asked and what it should know about you, also after a restart. It is kept on this Mac, and goes to Claude together with what you ask. Say “remember that” and what it should know.'),
    make('label', { className: 'memory-on' }, keeps, make('span', {}, 'Remember things')), make('div', { className: 'memory-add' }, fresh, button('Remember it', 'plus', addFact)), knows, facts, make('div', { className: 'apps-buttons' }, wipe));

  /* ---- What it uses ---- */
  const needs = make('div', { className: 'needs' }); const rows = new Map();
  const act = async (id, action, text) => {
    const [what, sure] = typeof action === 'string' ? [action, null] : [action.do, action.ask && { title: `${action.name}?`, words: action.ask, yes: action.name, no: 'Cancel' }];
    if (sure && !(await ask(sure))) return null; return client.getReady(id, what, text);
  };
  function drawNeeds() {
    const { list } = client.setup; const ids = new Set(list.map((item) => item.id));
    for (const [id, row] of rows) if (!ids.has(id)) { row.el.remove(); rows.delete(id); }
    for (const item of list) { const row = rows.get(item.id); if (row) row.update(item); else { const fresh = renderNeed(item, { act }); rows.set(item.id, fresh); needs.append(fresh.el); } }
    needs.hidden = !list.length;
  }
  const more = make('ul', { className: 'apps-list' });
  function drawMore() {
    const { screen } = client.sources; const on = screen?.on && screen.allowed;
    const line = (name, words, text, label, go) => make('li', { className: 'app-row' }, make('div', { className: 'app-words' }, make('h4', {}, name), make('p', {}, words)), make('button', { className: 'btn', 'aria-label': label, onclick: go }, text));
    const held = more.contains(document.activeElement) ? [...more.querySelectorAll('button')].indexOf(document.activeElement) : -1;
    more.replaceChildren(
      line('Your apps', !screen?.there ? 'Connected to Claude. Reading other windows works in the Manifest app.' : on ? 'On. The board can go into your apps and find things.' : screen.on ? 'Waiting for you to allow it on this Mac.' : 'Off. The board cannot go into your apps yet.', on || !screen?.there ? 'Look' : 'Turn on', on ? 'Look at your apps' : 'Turn on reading your apps', () => open('apps')),
      line('Talking', talks ? 'Press Talk next to the bar, or hold the right Option key.' : 'Works in the Manifest app. In a browser, use Skydive.', 'Look', 'What you can say', () => open('skydive')));
    if (held >= 0) more.querySelectorAll('button')[held]?.focus({ preventScroll: true });
  }

  /* ---- Better listening ---- */
  const hears = make('section', { id: 'settings-ear' }); let heardAs = '';
  const HEARS = {
    none: ({ mb }) => `For when it often hears you wrong, for example because of an accent. A larger speech model then listens to every sentence a second time, on this Mac. It is a download of ${mb} MB, and uses about 800 MB of memory while the board listens.`,
    getting: ({ done }) => `Getting it, ${Math.round(done * 100)}%. You can go on using the board.`,
    on: () => 'On, from the next time you press Talk. Every sentence is listened to twice, on this Mac. It uses about 800 MB of memory while the board listens, and gives it back a few minutes later.',
    off: () => 'Off. The download is still on this Mac.',
  };
  const listening = (what) => () => client.listening(what).catch((error) => { heardAs = ''; drawEar(error.message); });
  function drawEar(problem = '') {
    const { ear } = client; hears.hidden = !talks || !ear?.there; if (hears.hidden) return;
    const key = JSON.stringify([ear, problem]); if (key === heardAs) return; const again = heardAs && hears.dataset.state === ear.state && !problem && ear.state === 'getting'; heardAs = key;
    if (again) { hears.querySelector('p').textContent = HEARS.getting(ear); hears.querySelector('progress').value = ear.done; return; } // the button under the pointer stays the same one
    const held = hears.contains(document.activeElement); const wrong = problem || ear.say; hears.dataset.state = ear.state;
    const off = async () => { if (await ask({ title: 'Delete the download?', words: 'The board then hears you as before. You can get it again at any time.', yes: 'Delete it', no: 'Cancel' })) listening('delete')(); };
    const buttons = { none: () => [button(ear.say ? 'Try again' : 'Get better listening', 'mic', listening('get'))], getting: () => [button('Cancel', 'x', listening('cancel'))], on: () => [button('Turn off', 'x', listening('off'))], off: () => [button('Turn on', 'mic', listening('on')), button('Delete the download', 'trash-2', off)] }[ear.state]();
    hears.replaceChildren(...[make('h3', {}, 'Better listening'), make('p', {}, HEARS[ear.state](ear)), ear.state === 'getting' && make('progress', { max: 1, value: ear.done, 'aria-label': 'How far the download is' }),
      wrong && make('p', { role: 'alert' }, wrong), make('div', { className: 'apps-buttons' }, ...buttons)].filter(Boolean));
    if (held) hears.querySelector('button').focus({ preventScroll: true });
  }

  /* ---- A newer version ---- */
  const news = make('section', { className: 'settings-update' }); let told = '';
  const version = (what) => () => client.updating(what).catch((error) => { told = ''; drawUpdate(error.message); });
  function drawUpdate(problem = '') {
    const { update } = client; news.hidden = !update || (update.state === 'off' && !update.say); if (news.hidden) return;
    const key = JSON.stringify([update, problem]); if (key === told) return; told = key; const held = news.contains(document.activeElement);
    const working = update.state === 'working'; const busy = working || update.state === 'checking';
    const buttons = working ? [] : [
      ['ready', 'failed'].includes(update.state) && button(update.state === 'failed' ? 'Try again' : 'Update now', 'refresh-cw', version('start'), 'btn btn--primary'),
      update.state !== 'off' && button('Check for updates', 'refresh-cw', version('check'), 'btn'),
      update.state === 'failed' && update.details && button('Copy what went wrong', 'copy', async (event) => { const el = event.currentTarget.lastChild; try { await navigator.clipboard.writeText(update.details); el.textContent = 'Copied'; } catch { el.textContent = 'Copying did not work'; } })].filter(Boolean);
    if (update.state === 'checking') buttons[0].disabled = true;
    news.replaceChildren(...[make('h3', {}, 'Updates'), make('p', { role: 'status', className: busy ? 'is-busy' : '' }, update.say || 'Manifest looks for a newer version by itself.'),
      working && update.steps && make('progress', { max: update.steps, value: update.step || 0, 'aria-label': 'How far the update is' }),
      update.state === 'ready' && update.news?.length && make('ul', { className: 'skydive-facts' }, ...update.news.map((line) => make('li', {}, line))),
      update.version && make('p', { className: 'apps-checked' }, `This version is from ${update.version}.`),
      problem && make('p', { role: 'alert' }, problem), buttons.length && make('div', { className: 'apps-buttons' }, ...buttons)].filter(Boolean));
    if (held) news.querySelector('button')?.focus({ preventScroll: true });
  }

  /* ---- For somebody else ---- */
  const copied = make('p', { role: 'status' }); copied.hidden = true;
  const give = button('Make a copy to send', 'send', async () => {
    give.disabled = true; copied.hidden = false; copied.textContent = 'Making the copy';
    try { copied.textContent = (await client.share()).say; } catch (error) { copied.textContent = error.message; } give.disabled = false;
  });
  const giving = make('section', {}, make('h3', {}, 'Give Manifest to somebody'),
    make('p', {}, 'You get one file to send. It holds the app only, nothing from your board. It works on Macs like yours, with macOS 14 or newer.'), make('div', { className: 'apps-buttons' }, give), copied,
    make('p', { className: 'apps-checked' }, 'What they do: open the file, drag Manifest into their Applications folder, and open it there. The first time, their Mac says that it does not know Manifest. In System Settings, under Privacy & Security, they press Open Anyway. Manifest gets everything else by itself.'));
  giving.hidden = !client.settings.canShare;

  const close = button('Close', 'x', () => close.dispatchEvent(new CustomEvent('panel-close', { bubbles: true })));
  panel.replaceChildren(
    make('div', { className: 'panel-head' }, make('h2', { tabIndex: -1 }, 'Settings'), close),
    make('div', { className: 'apps settings' },
      make('section', {}, make('h3', { id: 'limit-name' }, 'Questions to Claude'),
        make('p', {}, 'Live and timed drawings ask Claude by themselves, which uses your Claude plan. Choose how often they may. What you ask for yourself always works and does not count.'),
        make('div', { className: 'choices', role: 'radiogroup', 'aria-labelledby': 'limit-name' }, none.el, some.el), asked, trouble),
      opensIn, working, talking, hears, remembers,
      make('section', {}, make('h3', {}, 'What the board uses'), needs, more),
      news, giving),
  );
  drawLimit(); drawSites(); drawPause(); drawHands(); drawMemory(); drawNeeds(); drawMore(); drawEar(); drawUpdate(); const goTo = { memory: remembers, sites: opensIn, talking, hands: working }[at]; if (goTo) requestAnimationFrame(() => goTo.scrollIntoView({ block: 'start' }));
  // What was asked an hour ago drops out of the count without any news from the server.
  const tick = setInterval(() => { if (!document.hidden) client.lookAtSettings().catch(() => {}); }, 60_000);
  const off = [client.on('settings', () => { drawLimit(); drawSites(); drawPause(); drawHands(); giving.hidden = !client.settings.canShare; }), client.on('memory', drawMemory), client.on('setup', drawNeeds), client.on('sources', drawMore), client.on('update', () => drawUpdate()), client.on('ear', () => drawEar())];
  return () => { gone = true; clearInterval(tick); for (const stop of off) stop(); if (sending) { clearTimeout(sending); send(); } };
}
