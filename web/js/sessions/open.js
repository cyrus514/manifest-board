// Going on with a session, or starting one, with a button: the board opens the window. The command itself is small print, for who wants it.
import { attr, button, copyText, h, put, show } from './dom.js';

/** `name` is on the button, `sessionId` says which session, none starts a new one. With `spare` the command only shows when the window did not open. */
export function opener({ client, name, sessionId, done, spare = false }) {
  let hint = ''; let command = ''; let busy = false; let back = null;
  const go = button(name, { iconName: 'play', className: 'btn detail-copy', onClick: press });
  const note = h('p', { class: 'quiet', role: 'status' });
  const code = h('code', { class: 'detail-command' }); const copy = button('Copy', { iconName: 'copy', className: 'btn', onClick: take });
  const hand = h('div', { class: 'by-hand' }, h('p', { class: 'quiet', text: 'The same as a command:' }), h('div', {}, code, copy)); show(hand, !spare);
  const tell = (words, stays = false) => { put(note, words); clearTimeout(back); if (!stays) back = setTimeout(() => put(note, hint), 10_000); };

  async function press() {
    if (busy) return; busy = true; attr(go, 'aria-disabled', 'true'); tell('Opening a Terminal window', true);
    try { await client.openTerminal(sessionId); tell(done); } catch (error) { show(hand, true); tell(`It did not open: ${error.message.replace(/\.$/, '')}. You can copy the command instead.`, true); }
    busy = false; attr(go, 'aria-disabled', null);
  }
  async function take() {
    const worked = await copyText(command, code); put(copy.words, worked ? 'Copied' : 'Copy'); setTimeout(() => put(copy.words, 'Copy'), 4000);
    tell(worked ? 'Copied. Paste it into a Terminal window and press Return.' : 'Copying is not allowed here. The command is selected: press Command and C.');
  }
  return {
    node: h('div', { class: 'opener' }, go, note, hand), go,
    set(now) {
      if (now.hint !== hint) { if (note.textContent === hint) put(note, now.hint); hint = now.hint; }
      // Flags keep to one line, so none breaks after its hyphens. The text stays exactly the command.
      if (now.command !== command) { command = now.command; code.replaceChildren(...command.split(/( --?\w+)/).map((part) => (/^ -/.test(part) ? h('span', { text: part }) : part))); }
    },
  };
}
