// The person's own browsers: which are on this Mac, which of them has the Claude extension, and opening a website in one. There they are signed in
// already. Of a browser's own folder only the names of its profiles and of that one extension are looked at, never what is in them.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { webAddress } from '../web/js/shared/sites.js';

/** "Claude in Chrome", as the Chrome Web Store calls it. */
export const EXTENSION = 'fcoeoabgfenejglbffodgkkbkcdhcgfn';
/** Name of the app, and where one built on Chromium keeps its profiles. */
const KNOWN = [
  ['Google Chrome', 'Google/Chrome'], ['Google Chrome Beta', 'Google/Chrome Beta'], ['Google Chrome Canary', 'Google/Chrome Canary'], ['Helium', 'net.imput.helium'], ['Brave Browser', 'BraveSoftware/Brave-Browser'], ['Microsoft Edge', 'Microsoft Edge'],
  ['Arc', 'Arc/User Data', 'plain'], ['Dia', 'Dia/User Data', 'plain'], ['Comet', 'Comet'], ['Vivaldi', 'Vivaldi'], ['Opera', 'com.operasoftware.Opera', 'plain'], ['Chromium', 'Chromium'], // plain: takes no profile when it is started
  ['Safari'], ['Firefox'], ['Zen'], ['Orion'], ['DuckDuckGo'], ['ChatGPT Atlas'],
];
const PLACES = ['/Applications', '/System/Applications', '/System/Cryptexes/App/System/Applications', join(homedir(), 'Applications')];
const AGAIN_MS = 60_000; const PROFILE = /^(?:Default|Profile \d{1,3})$/;
const no = (message) => Object.assign(new Error(message), { plain: true });
const squeeze = (text) => String(text || '').toLowerCase().replace(/^(?:my|the) /, '').replace(/ (?:browser|app)$/, '').replace(/[^a-z0-9]+/g, '');

/** `chosen`: the name picked in Settings, or null for the one that suits best. */
export function createBrowsers({ chosen = () => null, places = process.platform === 'darwin' ? PLACES : [], support = join(homedir(), 'Library', 'Application Support'), start = (args) => new Promise((ok, bad) => { execFile('/usr/bin/open', args, { timeout: 15_000 }, (error) => (error ? bad(error) : ok())); }), clock = Date.now } = {}) {
  let found = []; let at = null;
  /** The profile that has the extension. Of several the one used last. */
  function withClaude(folder) {
    let names; try { names = readdirSync(join(support, folder)).filter((name) => PROFILE.test(name)); } catch { return null; }
    const own = existsSync(join(support, folder, 'Extensions', EXTENSION)) ? ['Default'] : []; // Opera has only one, and no folder for it
    const used = (name) => { try { return statSync(join(support, folder, name, 'Preferences')).mtimeMs; } catch { return 0; } };
    return [...names.filter((name) => existsSync(join(support, folder, name, 'Extensions', EXTENSION))).sort((a, b) => used(b) - used(a)), ...own][0] || null;
  }
  function look() {
    if (at !== null && clock() - at < AGAIN_MS) return found; at = clock();
    found = KNOWN.flatMap(([name, folder, how]) => { const path = places.map((place) => join(place, `${name}.app`)).find((p) => existsSync(p)); if (!path) return []; const profile = folder ? withClaude(folder) : null; return [{ name, path, claude: Boolean(profile), profile: how ? null : profile, chromium: Boolean(folder) }]; });
    return found;
  }
  const named = (name) => { const said = squeeze(name); if (!said) return null; const all = look(); return all.find((b) => squeeze(b.name) === said) || all.find((b) => squeeze(b.name).includes(said) || (said.length > 3 && said.includes(squeeze(b.name)))) || null; };
  /** The one to open things in: what was picked, else one that has Claude in it. Null leaves it to the Mac, which has a browser set for that. */
  const best = () => look().find((b) => b.name === chosen()) || look().find((b) => b.claude) || null;
  return {
    named, best,
    state() { const now = best(); return { list: look().map(({ name, claude }) => ({ name, claude })), use: now?.name || null, claude: Boolean(now?.claude), ...(now?.profile && { profile: now.profile }) }; },
    async open(address, name = null) {
      const url = webAddress(String(address || '')); if (!url) throw no('That is not the address of a website'); if (!places.length) throw no('Websites open in your browser only when the board runs on a Mac');
      const one = name ? named(name) : best(); if (name && !one) throw no(`${String(name).slice(0, 40)} is not on this Mac`);
      // The profile is given when it is known, so the page opens where Claude is installed and not in the window of another account.
      const args = !one ? [url] : one.profile ? ['-na', one.path, '--args', `--profile-directory=${one.profile}`, url] : ['-a', one.path, url];
      try { await start(args); } catch { throw no(`${one?.name || 'Your browser'} did not open that`); }
      return { browser: one?.name || null, claude: Boolean(one?.claude) };
    },
  };
}
