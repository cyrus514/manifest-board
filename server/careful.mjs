// Apps where a step can change the Mac itself. The board works in them like in any other app, but it asks more often there, and a few places stay the person's own.
// Password managers, and apps that show another device, are left out before anything is read: see `neverApps` in app/Reader.swift.

const setOf = (ids) => new RegExp(`^(?:${ids.replace(/\./g, '\\.')})(?:[.-]|$)`, 'i');
/** What is typed there runs. */
const COMMANDS = setOf('com.apple.terminal|com.googlecode.iterm2|dev.warp|com.mitchellh.ghostty|net.kovidgoyal.kitty|org.alacritty|io.alacritty|com.github.wez.wezterm|co.zeit.hyper|org.tabby');
/** Editors that draw their terminal themselves: nothing tells whether the keyboard is in it. So there it counts whether the work has to do with one. Others are
    known by the box of their terminal, see `isTerminal` in app/Reader.swift. */
const EDITORS = setOf('com.jetbrains|com.google.android.studio|dev.zed|com.panic.nova|org.gnu.emacs|org.vim.macvim');
const TERMINAL = /\b(?:terminal|console|shell|zsh|bash|command line|prompt|commands?)\b|ctrl\+`/i;
/** A switch or a button there changes the Mac, runs something or calls somebody. */
const MACHINE = setOf('com.apple.systempreferences|com.apple.activitymonitor|com.apple.diskutility|com.apple.scripteditor2|com.apple.automator|com.apple.shortcuts|com.apple.appstore|com.apple.mobilephone|com.apple.facetime|com.apple.home|com.parallels|com.vmware|com.utmapp');
/** Pages of System Settings that decide who gets into this Mac, and what an app may do on it. */
const OWN_PAGES = /^(?:privacy & security|touch id & (?:password|passcode)|login password|users & groups|passwords|wallet & apple pay|apple (?:id|account)|icloud|lock screen|full disk access|accessibility \(privacy\)|screen (?:& system audio )?recording|filevault|sharing)$/i;
const SETTINGS = setOf('com.apple.systempreferences');

const SWITCHES = new Set(['AXCheckBox', 'AXSwitch', 'AXRadioButton', 'AXPopUpButton', 'AXSlider', 'AXIncrementor', 'AXComboBox', 'AXTextField', 'AXTextArea']);
const PRESSES = new Set([...SWITCHES, 'AXButton', 'AXMenuButton', 'AXMenuItem', 'AXImage']);
/** Buttons that only lead somewhere or put something away. */
const LEADS = /^(?:back|forward|go back|next|cancel|close|done|ok|search|show (?:all|more|details)|details|more|info|learn more|about|help)\b/i;
const squash = (text) => String(text || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
/** Whether the person said the very thing that stands on a button: "turn on dark mode" for "Dark", "wifi off" for "Wi-Fi". */
export function saidIt(name, said) {
  const words = String(name || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2); const all = squash(said); const whole = squash(name);
  return whole.length > 2 && (all.includes(whole) || (words.length > 0 && words.every((w) => all.includes(w))));
}

/** `work` is what was asked for and done so far, in words. */
export const runsWhatIsTyped = (app, work = '') => COMMANDS.test(app || '') || (EDITORS.test(app || '') && TERMINAL.test(work));
/** What a step does in such an app: 'run', 'setting' or null. `typed` is what was written there since the last Return. */
export function machineDeed(step, app, { typed = '', work = '' } = {}) {
  if (!app) return null;
  if (runsWhatIsTyped(app, work)) return step.do === 'key' && step.key === 'return' && typed.trim() ? 'run' : null;
  if (!MACHINE.test(app)) return null; const thing = step.thing;
  if (step.do === 'type' && thing) return /search/i.test(thing.name) ? null : 'setting';
  return step.do === 'press' && thing && PRESSES.has(thing.role) && !LEADS.test(thing.says || thing.name) ? 'setting' : null;
}
/** Why a step is not the board's to do at all, or null. `title` is the page that is open. */
export function keepsOut(step, app, title, work = '') {
  if (runsWhatIsTyped(app, work) && ['write', 'type'].includes(step.do) && /[\r\n]/.test(step.text || '')) return 'several commands at once. Write one command without a new line, then key return';
  if (!SETTINGS.test(app || '') || !OWN_PAGES.test(String(title || '').trim())) return null;
  const free = ['scroll', 'hover', 'wait', 'picture', 'pick'].includes(step.do) || (step.do === 'press' && !SWITCHES.has(step.thing?.role)) || (step.do === 'key' && !['space', 'return', 'delete'].includes(step.key));
  return free ? null : `changing something on the page ${JSON.stringify(title)}. It decides who gets into this Mac, so only the person changes it. Say so with error`;
}
