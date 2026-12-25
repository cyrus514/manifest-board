// Holds the one board: applies changes, keeps undo history, and saves to disk.
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyOps, closedUp, emptyBoard, isDrawn, numbered, sayMoved } from '../web/js/shared/ops.js';

const HISTORY = 200;

export function createStore({ dataDir }) {
  const file = join(dataDir, 'board.json');
  mkdirSync(dataDir, { recursive: true });
  const events = new EventEmitter();
  let board = load();
  let undoStack = [];
  let redoStack = [];
  let saveTimer = null;

  function load() {
    if (!existsSync(file)) return null;
    try {
      const saved = JSON.parse(readFileSync(file, 'utf8'));
      if (saved.schema !== 1 || !saved.items || !Array.isArray(saved.order)) throw new Error('unexpected shape');
      return { ...emptyBoard(), ...saved };
    } catch (error) {
      // Never overwrite a board we could not read: set it aside and say so.
      const aside = join(dataDir, `board.unreadable-${Date.now()}.json`);
      copyFileSync(file, aside);
      console.error(`Could not read the saved board (${error.message}). Kept it at ${aside} and started a new one.`);
      return null;
    }
  }

  function saveNow() {
    clearTimeout(saveTimer);
    saveTimer = null;
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify(board));
    renameSync(temp, file);
  }
  const saveSoon = () => { if (!saveTimer) saveTimer = setTimeout(saveNow, 400); };

  const isNew = !board;
  if (!board) board = emptyBoard();
  for (const [id, n] of Object.entries(closedUp(board))) board.items[id].n = n; // a board from before the numbers closed up by themselves

  function commit(ops, { label = 'Change', origin = 'server', undoable = true } = {}) {
    const { applied, inverse } = applyOps(board, ops);
    if (!applied.length) return { rev: board.rev, applied, inverse };
    if (undoable) remember({ label, forward: applied, inverse, rev: board.rev });
    saveSoon();
    return { ...tell(applied, label, origin), applied, inverse };
  }

  /** Every page hears of a change. Two pages can add and remove at the same moment, so a change that touches the numbers or the stacking brings all of both. */
  function tell(ops, label, origin) {
    const more = { rev: board.rev, back: back(), ...(ops.some((o) => o.op !== 'update') && { plates: numbered(board).map((i) => i.id), order: board.order }) };
    events.emit('board', { ...more, ops, label, origin });
    return more;
  }
  /** How many things the next undo puts back. An empty board needs it, to say that nothing is lost. */
  const back = () => (undoStack.at(-1)?.inverse || []).filter((o) => o.op === 'add' && isDrawn(o.item.type)).length;

  /** One undo entry for changes already made, so a drawing that arrived in pieces comes off in one step. */
  function record(label, forward, inverse) { if (!forward.length) return; remember({ label, forward, inverse }); tell([], label, 'server'); }
  function remember(entry) {
    undoStack.push(entry);
    if (undoStack.length > HISTORY) undoStack.shift();
    redoStack = [];
  }

  /** The newest change, or the one that made `rev`: the Undo beside "Removed 3" means that one, also when another page did something since. */
  function step(from, to, key, other, verb, rev) {
    const at = rev === undefined ? from.length - 1 : from.findIndex((e) => e.rev === rev);
    if (at < 0) return { ok: false, say: rev === undefined ? `Nothing to ${verb}` : 'That was taken back already' };
    const [entry] = from.splice(at, 1);
    try {
      const before = new Map(numbered(board).map((i) => [i.id, i.n]));
      const { applied, inverse } = applyOps(board, entry[key]);
      // A later change took all of it along, such as the arrow to a note that is gone. Undo that seems to do nothing is no use.
      if (!applied.length) return rev === undefined ? step(from, to, key, other, verb) : { ok: false, say: 'That was taken back already' };
      // The way back starts from the board as it is now, not as it was when the change was made.
      to.push({ ...entry, [key]: applied, [other]: inverse });
      dismiss(cardsIn(inverse)); undismiss(cardsIn(applied));
      saveSoon(); tell(applied, `${verb}: ${entry.label}`, 'server');
      const numbers = sayMoved(numbered(board).filter((i) => before.has(i.id) && before.get(i.id) !== i.n).map((i) => [before.get(i.id), i.n]));
      return { ok: true, label: entry.label, rev: board.rev, say: `${verb === 'undo' ? 'Undid' : 'Redid'}: ${entry.label}`, numbers };
    } catch {
      if (rev !== undefined) from.splice(at, 0, entry);
      return { ok: false, say: `Could not ${verb} "${entry.label}", because the board changed since` };
    }
  }

  /** Session cards the person removed, so the board does not put them back. */
  function dismiss(sessionIds) { board.dismissed = [...new Set([...board.dismissed, ...sessionIds])].slice(-1000); saveSoon(); }
  function undismiss(sessionIds) { board.dismissed = board.dismissed.filter((id) => !sessionIds.includes(id)); saveSoon(); }
  const cardsIn = (ops) => ops.filter((o) => o.op === 'add' && o.item.type === 'session').map((o) => o.item.sessionId);

  return {
    get board() { return board; },
    isNew,
    commit,
    record,
    get back() { return back(); },
    undo: (rev) => step(undoStack, redoStack, 'inverse', 'forward', 'undo', rev),
    redo: () => step(redoStack, undoStack, 'forward', 'inverse', 'redo'),
    dismiss, undismiss,
    saveNow,
    on: (name, fn) => events.on(name, fn),
  };
}
