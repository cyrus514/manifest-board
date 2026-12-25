// A copy of the app to give to somebody else: one file, shown in the Finder. It holds the app only, never the board or anything that is on it.
import { execFile } from 'node:child_process';
import { mkdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const say = (message) => Object.assign(new Error(message), { plain: true });

/** `root` is the folder the board runs from. Inside the app that is Manifest.app/Contents/Resources/board. */
export function createShare({ root, tools, platform = process.platform, run = promisify(execFile) }) {
  const app = platform === 'darwin' ? root.replaceAll('\\', '/').match(/^(.+\.app)\/Contents\/Resources\/board\/?$/)?.[1] || null : null; let making = null;
  async function make() {
    // Not in Downloads or on the desktop: macOS would ask for permission first, and the person takes it from here anyway.
    const dir = join(tools, 'To share'); const file = join(dir, 'Manifest.zip'); const half = join(dir, `half-${process.pid}.zip`);
    try {
      mkdirSync(dir, { recursive: true }); await run('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', app, half], { timeout: 180_000 }); renameSync(half, file);
    } catch (error) { rmSync(half, { force: true }); throw say(error.code === 'ENOSPC' || /no space/i.test(error.stderr || '') ? 'There is no room on this Mac for the copy' : 'The copy could not be made. Try again.'); }
    // The file is there now, so a Finder that does not open is no reason to say it failed.
    const shown = await run('/usr/bin/open', ['-R', file], { timeout: 20_000 }).then(() => true, () => false);
    return { file, say: shown ? 'Manifest.zip is ready. A Finder window shows it: drag it into a message or an email.' : `Manifest.zip is ready, in ${dir}.` };
  }
  return {
    there: Boolean(app),
    /** Two presses at once make one copy. */
    make() { if (!app) return Promise.reject(say('A copy can be made in the Manifest app only')); making ||= make().finally(() => { making = null; }); return making; },
  };
}
