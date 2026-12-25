// What the person chose in Settings. Kept beside the board. What is missing, or was changed by hand into something else, is the plain choice.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const MOST_AN_HOUR = 1000;
/** How often the board may ask Claude by itself: null is no limit. */
const PLAIN = { asksPerHour: null };
const FITS = { asksPerHour: (v) => v === null || (Number.isInteger(v) && v >= 1 && v <= MOST_AN_HOUR) };
const WHY = { asksPerHour: `The limit can be from 1 to ${MOST_AN_HOUR} questions an hour, or none` };
const say = (message) => Object.assign(new Error(message), { plain: true });

export function createSettings({ dataDir }) {
  const file = join(dataDir, 'settings.json'); const now = { ...PLAIN };
  try { const kept = JSON.parse(readFileSync(file, 'utf8')); for (const key of Object.keys(PLAIN)) if (FITS[key](kept?.[key])) now[key] = kept[key]; } catch { /* nothing was chosen yet */ }
  return {
    all: () => ({ ...now }),
    /** Changes what is given and keeps it at once, so it is still so after a restart. */
    set(patch) {
      const keys = Object.keys(PLAIN).filter((key) => patch && Object.hasOwn(patch, key)); if (!keys.length) throw say('There is no such setting');
      for (const key of keys) if (!FITS[key](patch[key])) throw say(WHY[key]);
      const next = { ...now, ...Object.fromEntries(keys.map((key) => [key, patch[key]])) };
      writeFileSync(`${file}.tmp`, JSON.stringify(next), { mode: 0o600 }); renameSync(`${file}.tmp`, file); return { ...Object.assign(now, next) };
    },
  };
}
