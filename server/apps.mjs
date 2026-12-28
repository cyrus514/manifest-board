// The apps on this Mac, by name, and opening one of them. Only what is in the list can be opened, and only as if it was pressed in the Dock.
import { execFile } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

const AGAIN_MS = 60_000;
const PLACES = ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities', join(homedir(), 'Applications')];
// The Finder lies among parts of macOS that nobody opens by name, so it is named by itself.
const ALONE = ['/System/Library/CoreServices/Finder.app'];

export function createMacApps({ places = process.platform === 'darwin' ? PLACES : [], alone = process.platform === 'darwin' ? ALONE : [], start = (path) => new Promise((ok, no) => { execFile('/usr/bin/open', [path], { timeout: 15_000 }, (error) => (error ? no(error) : ok())); }) } = {}) {
  let found = new Map(); let at = 0;
  const inside = (folder) => { try { return readdirSync(folder, { withFileTypes: true }); } catch { return []; } };
  function look() {
    if (at && Date.now() - at < AGAIN_MS) return found; at = Date.now(); found = new Map();
    const add = (folder, name) => { const title = name.replace(/\.app$/, ''); if (!/^Manifest(?: Reader)?$/.test(title) && !found.has(title.toLowerCase())) found.set(title.toLowerCase(), { title, path: join(folder, name) }); };
    // Some makers put their apps into a folder of their own.
    for (const place of places) for (const entry of inside(place)) if (entry.name.endsWith('.app')) add(place, entry.name); else if (entry.isDirectory() && !entry.name.startsWith('.')) for (const inner of inside(join(place, entry.name))) if (inner.name.endsWith('.app')) add(join(place, entry.name), inner.name);
    for (const path of alone) if (existsSync(path)) add(dirname(path), basename(path));
    return found;
  }
  return {
    list: () => [...look().values()].map((a) => a.title).sort((a, b) => a.localeCompare(b)).slice(0, 500),
    async open(name) {
      const app = look().get(String(name || '').toLowerCase()); if (!app) throw Object.assign(new Error(`There is no app called “${String(name || '').slice(0, 60)}” on this Mac`), { plain: true });
      try { await start(app.path); } catch { throw Object.assign(new Error(`${app.title} did not open`), { plain: true }); } return { name: app.title };
    },
  };
}
