// Which sentences the quick grammar may carry out by itself. It is instant, but it knows words and not what somebody means, so it gets only short, single
// commands that it read to the last word: "move 8 to the border of 3", "delete it", "open Notion", "zoom out". Everything else goes to Claude, who sees the
// board, the apps and the conversation, and needs a second for it. Where Claude cannot be asked the grammar does all it can, as before. Pure, no DOM.
import { straighten, stripLead, stripTail } from './words.js';

const WORDS = 10;
/** Said after something went wrong, while thinking aloud, or with a condition: the words alone do not tell what is wanted. */
const TURNS = /\b(?:no|not|don'?t|didn'?t|doesn'?t|isn'?t|won'?t|can'?t|never|but|because|cause|since|so that|except|instead|unless|if|maybe|perhaps|might|should|could|would|wish|hmm+|actually|wait|sorry|mean|meant|again|back|other|another|same|too|also|as well|both|original|copy|rest|else|first|last|next one|thing|stuff|kind of|sort of|like that|like this)\b/i;
/** Two wishes in one sentence. "3 and 5" and "launch and test" after "swap" are one. */
const JOINS = /[,;]|[.!?]\s+\S|\b(?:then|plus|while|after|before)\b|\band\b/i;
/** What only the conversation can tell. The grammar knows no more than what it touched last, so it may take these only when it did that itself, with one thing. */
const POINTS = /\b(?:it|its|that|this)\b/i; const SEVERAL = /\b(?:those|these|them|they|both|ones?)\b/i;
const UNDOES = /^(?:undo|redo|revert|take (?:it|that) back)\b/i; const BACK = /^(?:go back|back|put (?:it|that|them) back)$/i;
const PAIRED = /^(?:swap|switch|connect|link|join|disconnect|unlink|select) [^,;.]+$/i; const NUMBERS = /\b\d+(?:, ?\d+)*,? and \d+\b/gi;
const OF_BOARD = /\b(?:board|here|arrows?|frames?|sticky|stickies|notes?|charts?|drawings?|shapes?|box(?:es)?|circles?|cards?|windows?)\b/i;
/** What Claude can do as well, and understands better when it is said at length. Settings, panels and the like stay with the grammar. */
const BOTH = new Set(['undo', 'redo', 'zoomIn', 'zoomOut', 'zoomScale', 'fit', 'pan', 'zoomTo', 'lookAt', 'scene', 'select', 'edit', 'app', 'site', 'websites', 'macApp']);
const bare = (text) => String(text || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];

/** Whether words of the sentence are in the name or the text of something on the board that is no app. */
const names = (said, board) => { const words = new Set(bare(said).filter((w) => w.length > 3)); return board.order.map((id) => board.items[id]).some((i) => i.type !== 'app' && bare(i.title || i.text).some((w) => words.has(w))); };

export function plainly(text, steps, { board, last = null, selection = [] }) {
  if (steps.length !== 1) return false; const [step] = steps; const said = stripTail(stripLead(straighten(text))).trim(); const many = bare(said).length;
  if (step.kind === 'ai') return true; // it is asked anyway
  if (step.action === 'hands') {
    // All of it is about the app: that part of the board sees the window, and understands whole sentences.
    const parts = said.split(/,|;|\b(?:and|then|also|but)\b/i); return (step.takesBack || !/^(?:no|not|actually|wait|undo)\b/i.test(said)) && !(parts.length > 1 && (OF_BOARD.test(said) || names(parts.slice(1).join(' '), board)));
  }
  if (step.action === 'say' || step.action === 'instead') return false; // questions and corrections
  if (step.action === 'lookAt') return many <= 6; // back to the view from before
  if (['undo', 'redo'].includes(step.action)) return many <= 5 && !/\b(?:in|on|at) \w/i.test(said) && (UNDOES.test(said) || (BACK.test(said) && last?.kind === 'ops'));
  if (SEVERAL.test(said) && selection.length < 2) return false;
  if (POINTS.test(said) && !(last?.kind === 'ops' && last.ids?.length === 1 && !last.several) && selection.length !== 1) return false;
  if (step.kind === 'view') return !BOTH.has(step.action) || (many <= WORDS && !JOINS.test(said) && !TURNS.test(said));
  if (step.kind !== 'ops' || many > WORDS || TURNS.test(said) || /\?$/.test(text.trim())) return false;
  if (JOINS.test(PAIRED.test(said) ? said.replace(/\band\b/i, '') : said.replace(NUMBERS, '0'))) return false;
  const words = bare(said);
  return step.ops.every((op) => {
    if (op.op !== 'add' || op.item.by === 'board' || ['arrow', 'frame'].includes(op.item.type)) return true;
    // An app or a site by a name that was said just so. What was heard as "chrome to wikipedia" is neither.
    if (op.item.type === 'app') return bare(String(op.item.title || op.item.app.mac).replace(/\.\w+$/, '')).some((w) => words.includes(w));
    return !['note', 'text'].includes(op.item.type) || /\b(?:notes?|sticky|stickies|text|heading|title|copy|duplicate)\b/i.test(said);
  });
}
