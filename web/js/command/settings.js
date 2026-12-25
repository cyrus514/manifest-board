// The words for what is chosen in Settings: the panel itself, how often the board may ask Claude, a newer version, and signing in. Pure, no DOM.
import { NUMBER, Problem, seen, wordToNumber } from './words.js';

const view = (action, args, say) => ({ kind: 'view', action, args, say });
const rx = (source) => new RegExp(source, 'i');
const MOST = 1000;

const OPEN = /^(?:(?:show|open|see|view|go to|change|bring up|pull up|take me to)(?: me)?(?: (?:the|my|your|our))? )?(?:(?:app|board|manifest|claude)(?:'s)? )?(?:settings?|preferences|setup)(?: (?:panel|page|menu|screen))?$/i;
const UPDATE = /^(?:(?:check|look)(?: for)?|get|install|download|is there|are there|do (?:i|you) have)(?: (?:an?|the|any|my|some))?(?: (?:new|newer|newest|latest|manifest|app|software))* (?:updates?|versions?)(?: (?:of|to|for) (?:manifest|the (?:app|board)))?$|^(?:update|upgrade) (?:manifest|the app|this app|the board app|yourself)$/i;
const NOW = /^(?:update|upgrade)(?: (?:manifest|the app|this app|the board app|yourself))?(?: (?:now|to the (?:new|newest|latest)(?: version| one)?))?$|^(?:install|get|download|do|run|start) (?:the|that|this) (?:(?:new|newer|newest|latest) )?(?:update|version)(?: now)?$/i;
const SIGN = [[/^(?:sign|log)(?: me)? ?in(?: to| into| with)? (?:my )?(claude|git ?hub)(?: again)?$/i, 'sign-in'], [/^connect(?: me)?(?: to)?(?: my)? (git ?hub)(?: account)?$/i, 'sign-in'], [/^install (claude)(?: code)?$/i, 'install']];

/* "Limit Claude to 30 questions an hour", "no more than thirty an hour", "take the limit off". Without a word that says it is about the
   questions, "the limit" may be something on their board, so then it only counts when nothing there is called that. */
const ASKS = '(?:questions?|asks?|requests?|times?|calls?|queries)'; const HOUR = '(?:(?:an|per|a|every|each) hour|hourly|/ ?h(?:our)?)';
const ABOUT = `(?:claude(?:'s)?(?: (?:questions|usage|asks|requests))?|(?:the )?${ASKS}(?: (?:to|for) claude)?|the board(?:'s questions)?|manifest|the app|yourself|it)`;
const CAP = '(?:(?:hourly|claude|question|the|my|a|an) )*(?:limit|cap|maximum|max)';
const SET = [
  rx(`^(?:limit|cap|restrict)(?: ${ABOUT})?(?: to| at)?(?: (?:only|just|at most|a maximum of|no more than))? (?<n>${NUMBER})(?: ${ASKS})?(?: (?:to|for) claude)?(?<hour> ${HOUR})?$`),
  rx(`^(?:set|change|put|make|raise|lower|increase|decrease|bring|turn|move)(?: up| down)? (?<cap>${CAP})(?: (?:of|for|on) ${ABOUT})?(?: ${HOUR})? (?:to|at|of|be) (?<n>${NUMBER})(?: ${ASKS})?(?: (?:to|for) claude)?(?<hour> ${HOUR})?$`),
  rx(`^(?:set|give|put)(?: (?:it|the board|claude|manifest))? (?:to )?an? (?<cap>${CAP}) of (?<n>${NUMBER})(?: ${ASKS})?(?: (?:to|for) claude)?(?<hour> ${HOUR})?$`),
  rx(`^(?:(?:let (?:it|the board|manifest) |you can |the board (?:can|may) )?ask claude )?(?:at most|up to|no more than|not more than|only|max(?:imum)?(?: of)?)? ?(?<n>${NUMBER})(?: claude)? ?${ASKS}?(?: (?:to|for) claude)?(?<hour> ${HOUR})$`),
];
const NONE = [
  rx(`^(?:(?:set|make|use|put|turn on|have|give me|give it|allow|switch to|change|i want|let it have)(?: it| ${CAP}| the board| claude)?(?: to)? )?(?:no|without (?:a|any)) (?:claude |hourly |question )*limits?(?: (?:on|for|to) ${ABOUT})?(?: ${HOUR})?$`),
  rx(`^(?:(?:set|make|use|have|give me|give it|allow|switch to|change|i want|let it have)(?: it| ${CAP}| the board| claude)?(?: to)? )?(?:unlimited|limitless|infinite)(?: (?:claude|hourly))*(?: ${ASKS}| usage)?(?: (?:to|for|on) (?:claude|the board))?(?: ${HOUR})?$`),
  rx(`^(?:remove|turn off|switch off|take off|take away|drop|delete|disable|lift|get rid of|stop) (?<cap>${CAP})(?: (?:on|for|of|to) ${ABOUT})?$|^(?:take|turn|switch) (?<cap2>${CAP})(?: (?:on|for|of) ${ABOUT})? off$`),
  /^(?:let (?:it|the board|manifest)|you can) ask claude (?:as (?:often|much) as (?:you|it) (?:want|need|like)s?|whenever (?:you|it) (?:want|need)s?(?: to)?|without (?:a|any) limit)$/i,
];
/** Something on their board has that name, so the sentence may be about it. */
const isThere = (ctx) => seen(ctx.board).some((i) => /\b(?:limit|cap|max(?:imum)?)\b/i.test(`${i.title || ''} ${i.text || ''}`));

function limit(cmd, ctx) {
  const about = /\bclaude\b|\bquestions?\b|\bhour(?:ly)?\b|\/ ?h/i.test(cmd);
  for (const form of SET) {
    const m = cmd.match(form); if (!m) continue; if (!about && (!m.groups.cap || isThere(ctx))) return null;
    const n = wordToNumber(m.groups.n); if (n === null) return null;
    if (n < 1 || n > MOST) throw new Problem(`The limit can be from 1 to ${MOST} questions an hour. Say "no limit" for none.`, 'info');
    return view('limit', { most: n }, `The board now asks Claude by itself at most ${n === 1 ? 'once' : `${n} times`} an hour. What you ask for yourself always works.`);
  }
  for (const form of NONE) { const m = cmd.match(form); if (!m) continue; if (!about && (m.groups?.cap || m.groups?.cap2) && isThere(ctx)) return null; return view('limit', { most: null }, 'There is no limit now. The board asks Claude whenever a card needs it.'); }
  return null;
}
function panel(cmd) {
  if (OPEN.test(cmd)) return view('panel', { name: 'settings' }, 'Opened Settings');
  if (NOW.test(cmd) && !/^(?:update|upgrade)(?: now)?$/i.test(cmd)) return view('update', { now: true }, 'Looking for a newer version of Manifest');
  if (UPDATE.test(cmd)) return view('update', {}, 'Looking for a newer version of Manifest');
  for (const [form, what] of SIGN) { const m = cmd.match(form); if (m) { const id = /claude/i.test(m[1]) ? 'claude' : 'github'; return view('getReady', { id, what }, what === 'install' ? 'Getting Claude' : `Opening the sign-in for ${id === 'claude' ? 'Claude' : 'GitHub'}`); } }
  return null;
}

export const choosing = [panel, limit];
