// The panel of apps the board can read, with something to say for each one.
import { icon } from './shared/icons.js';
import { OFTEN } from './shared/sites.js';

const CONNECT = 'https://claude.ai/settings/connectors';
const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const day = new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' });
const upper = (text) => text.replace(/^./, (c) => c.toUpperCase());

function make(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) { if (key.startsWith('on')) el.addEventListener(key.slice(2), value); else if (key in el && key !== 'role') el[key] = value; else el.setAttribute(key, value); }
  if (tag === 'button') el.type = 'button';
  el.append(...children.filter(Boolean));
  return el;
}
const withIcon = (el, glyph, text) => { el.innerHTML = icon(glyph, 16); el.append(make('span', {}, text)); return el; };
const button = (text, glyph, onclick, className = 'btn') => withIcon(make('button', { className, onclick }), glyph, text);
const link = (text, href, label) => withIcon(make('a', { className: 'btn', href, target: '_blank', rel: 'noreferrer', ...(label && { 'aria-label': label }) }), 'external-link', text);

/** Fills the panel. Returns a clean-up function. */
export function renderApps(panel, { client, run, open = () => {} }) {
  const ready = make('ul', { className: 'apps-list' }); const closed = make('ul', { className: 'apps-list' });
  const closedPart = make('section', {}, make('h3', {}, 'Sign in to use these'), make('p', {}, 'Claude knows these apps but is signed out of them.'), closed);
  const checked = make('p', { className: 'apps-checked', role: 'status' });
  const again = button('Check again', 'refresh-cw', () => { client.lookAtSources().catch((error) => { checked.textContent = `Could not check: ${error.message}`; }); });

  /* ---- Other apps' windows: only the person can allow this, so the button is theirs and the words say what macOS will ask ---- */
  const look = make('section', { className: 'apps-look' }); let looked = ''; let trouble = '';
  const tell = (what) => () => { trouble = ''; client.screen(what).catch((error) => { trouble = error.message; look.replaceChildren(); looked = ''; draw(); }); };
  function drawLook() {
    const { list, screen } = client.sources; const open = list.find((s) => s.id === 'screen');
    look.hidden = !screen?.there; if (look.hidden) return;
    const key = JSON.stringify([screen, open, trouble]); if (key === looked) return; looked = key;
    const held = look.contains(document.activeElement); const names = (open?.open || []).map((n) => n.replace(' (their browser)', '')); const browser = (open?.open || []).find((n) => n.endsWith('(their browser)'))?.replace(' (their browser)', '') || 'your browser';
    const say = (...words) => words.map((text) => make('p', {}, text));
    const status = (text) => make('p', { className: 'apps-status', role: 'status' }, text);
    const settings = () => button('Open System Settings', 'external-link', tell('settings'));
    const parts = screen.on && screen.allowed ? [
      status('On. The board can go into your apps, find things and do things.'), ...say('With an app on the board, say what to do in it: “mark these tasks as done”, or “in Gmail, archive the first one”. It asks before it sends, deletes or pays, and “stop” ends it at once.', `Say what you want and where it is: “Go to Usage in T3 Code and show every plan”, or “${upper(open.say)}”.${screen.last ? ` Last read: ${screen.last.app} at ${clock.format(screen.last.at)}.` : ''}`),
      make('div', { className: 'apps-buttons' }, button('Try it', 'eye', () => run(open.say)), button('Turn off', 'x', tell('off')))]
      : screen.asking || (screen.on && screen.allowed === false) ? [
        status(screen.asking ? 'Waiting for you to allow it.' : 'Not allowed yet.'), make('ol', { className: 'apps-how' }, ...['Open System Settings, then Privacy & Security, then Accessibility.', 'Switch on Manifest Reader. Your Mac asks for your password or fingerprint.', 'Come back here. The board notices by itself.'].map((words) => make('li', {}, words))),
        ...say('Is it on there already, and still not working? Then that switch belongs to an older version. Press Ask again: it clears the old switch, and you turn on the new one.'),
        make('div', { className: 'apps-buttons' }, settings(), button('Ask again', 'refresh-cw', tell('on')), button('Not now', 'x', tell('off')))]
        : screen.on ? [status('Checking whether it is allowed')] : [
          ...say(`The board can go into your apps, and into ${browser} with the sites you are signed in to. It opens the right page, reads it and draws what you ask for, in the background.`, 'It can also do things there when you say so, such as “mark these tasks as done”. It asks before it sends, deletes or pays.', 'Your Mac asks you first. When the board only looks something up, it presses nothing but what leads to a page, and types only in search boxes.'),
          make('div', { className: 'apps-buttons' }, button('Turn on', 'eye', tell('on'), 'btn btn--primary'))];
    look.replaceChildren(make('h3', {}, 'All your apps'), ...parts, ...(trouble ? [make('p', { role: 'alert' }, trouble)] : []));
    if (held) look.querySelector('button')?.focus({ preventScroll: true });
  }

  /* ---- Apps that run in a card on the board ---- */
  const address = make('input', { type: 'text', name: 'open', autocomplete: 'off', spellcheck: false, placeholder: 'An app or a website, such as bbc.com', 'aria-label': 'An app or a website to open' });
  const openWords = make('p', {});
  const here = make('section', {}, make('h3', {}, 'Open an app or a website'), openWords,
    make('form', { className: 'apps-go', onsubmit: (event) => { event.preventDefault(); const text = address.value.trim(); if (!text) { address.focus(); return; } address.value = ''; run(`open ${text.replace(/^open /i, '')}`); } }, address, Object.assign(withIcon(make('button', { className: 'btn btn--primary' }), 'globe', 'Open'), { type: 'submit' })),
    make('ul', { className: 'apps-here' }, ...OFTEN.map((name) => make('li', {}, make('button', { className: 'btn', 'aria-label': `Open ${name}`, onclick: () => run(`open ${name}`) }, name)))));

  function drawOpen() {
    const { sites, browsers } = client.settings; const say = sites === 'browser' ? `Websites open in ${browsers?.use || 'your own browser'}, where you are signed in already. Say “open Gmail on the board” to have it here.` : sites === 'board' || !browsers?.use ? 'Websites run in a card on the board. Sign in once and they remember you.' : `Websites open on the board, in a small ${browsers.use} window where you are signed in already. Say “open Gmail outside the board” for a normal tab.`;
    if (openWords.firstChild?.data !== say) openWords.replaceChildren(say, ' ', make('button', { className: 'link', onclick: () => open('settings', { at: 'sites' }) }, 'Change this'));
  }
  function draw() {
    drawLook(); drawOpen();
    const { list: every, checkedAt, checking, claude } = client.sources; const list = every.filter((s) => s.id !== 'screen');
    // Redrawing takes the focus away, so it goes back to the same button.
    const held = panel.contains(document.activeElement) ? document.activeElement.dataset.app : null;
    ready.replaceChildren(...list.filter((s) => s.state === 'ready').map((s) => make('li', { className: 'app-row' },
      make('div', { className: 'app-words' }, make('h4', {}, s.name), make('p', {}, upper(s.about)), make('p', { className: 'app-say' }, `“${upper(s.say)}”`)),
      make('button', { className: 'btn', 'data-app': s.id, 'aria-label': `Try it: ${s.say}`, onclick: () => run(s.say) }, 'Try it'))));
    const out = list.filter((s) => s.state !== 'ready');
    closedPart.hidden = !out.length;
    closed.replaceChildren(...out.map((s) => make('li', { className: 'app-row' }, make('div', { className: 'app-words' }, make('h4', {}, s.name), make('p', {}, upper(s.about))), link('Sign in', CONNECT, `Sign in to ${s.name}`))));
    again.disabled = checking;
    checked.textContent = !claude ? 'Claude is not on this Mac yet, so only this Mac can be read. Open Settings and press Install Claude.' : checking ? 'Asking Claude which apps you have connected' : checkedAt ? `Checked ${new Date(checkedAt).toDateString() === new Date().toDateString() ? `at ${clock.format(checkedAt)}` : `on ${day.format(checkedAt)}`}` : 'Not checked yet';
    if (held) panel.querySelector(`[data-app="${CSS.escape(held)}"]`)?.focus({ preventScroll: true });
  }
  const close = button('Close', 'x', () => close.dispatchEvent(new CustomEvent('panel-close', { bubbles: true })));

  panel.replaceChildren(
    make('div', { className: 'panel-head' }, make('h2', { tabIndex: -1 }, 'Your apps'), close),
    make('div', { className: 'apps' },
      make('p', {}, 'Say what you want to see and name the app, by voice or in the bar. The board gets it and draws it. For that it only looks things up. It changes something in an app only when you tell it to.'),
      here, look,
      make('section', {}, make('h3', {}, 'Ready to use'), ready),
      closedPart,
      make('section', {}, make('h3', {}, 'Add another app'), make('p', {}, 'Connect it to Claude, then press Check again.'), make('div', { className: 'apps-buttons' }, link('Open Claude’s connectors', CONNECT), again), checked),
      make('section', {}, make('h3', {}, 'Good to know'), make('ul', { className: 'skydive-facts' }, ...[
        'What your sessions did comes from their own files on this Mac. Putting it into steps uses a little of your Claude plan, once.',
        'AI plan usage, GitHub and This Mac are read directly. They stay up to date and cost nothing.',
        'The others are read by Claude, which uses a little of your plan each time. They are read once, then again when you press Refresh or say “refresh 7”. To keep one up to date, say how often: “every 30 minutes”.',
        'The board goes into your apps only when you ask, and a small label shows while it does. Your mouse stays free. A closed app is opened, a web page opens as a tab, and both stay open. The words it finds go to Claude, on your plan.',
        'Password boxes, password managers and private windows are never read. Long card numbers and keys are taken out first.',
      ].map((words) => make('li', {}, words))))),
  );
  draw(); if (client.sources.screen?.on) tell('check')();
  const off = [client.on('sources', draw), client.on('settings', drawOpen)]; return () => { for (const stop of off) stop(); };
}
