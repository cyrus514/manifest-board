// What the person chose in Settings. Kept beside the board. What is missing, or was changed by hand into something else, is the plain choice.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MOST_AN_HOUR = 1000;
/** asksPerHour: how often the board may ask Claude by itself, null is no limit. sites: where a website opens. 'window' is a small window of their own
 * browser that lies on a card of the board, 'browser' that browser away from the board, 'board' a card that keeps sign-ins of its own. browser: which
 * browser, null is the one that suits best (server/browsers.mjs).
 * apps: where an app of this Mac opens, on the board or only in its own window. pause: how long the board waits, when the person stops talking, before it
 * takes the sentence for finished. hands: when Claude does something in an app of theirs, 'ask' asks before it sends or deletes what they did not say in so
 * many words, 'free' only before it pays or runs a command. front: some apps hear a shortcut or a menu only in front of the board. 'ask' asks before one
 * comes there and gets the real mouse, 'on' does it whenever it is needed, 'off' never. */
const PLAIN = { asksPerHour: null, sites: 'window', browser: null, apps: 'board', pause: 'normal', hands: 'ask', front: 'ask' };
/** Files without this number kept 'browser' for everybody who had changed any setting, so there it is no choice of theirs. */
const FORM = 2;
const FITS = { asksPerHour: (v) => v === null || (Number.isInteger(v) && v >= 1 && v <= MOST_AN_HOUR), sites: (v) => ['browser', 'window', 'board'].includes(v), apps: (v) => v === 'board' || v === 'own', pause: (v) => ['short', 'normal', 'long'].includes(v), hands: (v) => v === 'ask' || v === 'free', front: (v) => ['ask', 'on', 'off'].includes(v), browser: (v) => v === null || (typeof v === 'string' && /^[\w .-]{2,40}$/.test(v)) };
const WHY = { asksPerHour: `The limit can be from 1 to ${MOST_AN_HOUR} questions an hour, or none`, sites: 'Websites open in the browser or on the board', browser: 'That is not the name of a browser', apps: 'Apps open on the board or in their own window', pause: 'The pause is short, normal or long', hands: 'It asks before it sends or deletes, or only before it pays or runs a command', front: 'An app comes to the front after a question, whenever it is needed, or never' };
const say = (message) => Object.assign(new Error(message), { plain: true });

export function createSettings({ dataDir }) {
  const file = join(dataDir, 'settings.json'); const now = { ...PLAIN };
  try { const kept = JSON.parse(readFileSync(file, 'utf8')); if (kept?.v !== FORM && kept?.sites === 'browser') delete kept.sites; for (const key of Object.keys(PLAIN)) if (FITS[key](kept?.[key])) now[key] = kept[key]; } catch { /* nothing was chosen yet */ }
  return {
    all: () => ({ ...now }),
    /** Changes what is given and keeps it at once, so it is still so after a restart. */
    set(patch) {
      const keys = Object.keys(PLAIN).filter((key) => patch && Object.hasOwn(patch, key)); if (!keys.length) throw say('There is no such setting');
      for (const key of keys) if (!FITS[key](patch[key])) throw say(WHY[key]);
      const next = { ...now, ...Object.fromEntries(keys.map((key) => [key, patch[key]])) };
      writeFileSync(`${file}.tmp`, JSON.stringify({ ...next, v: FORM }), { mode: 0o600 }); renameSync(`${file}.tmp`, file); return { ...Object.assign(now, next) };
    },
  };
}
