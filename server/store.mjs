// Holds the one board: applies changes, keeps undo history, and saves to disk.
import { EventEmitter } from 'node:events';
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { applyOps, closedUp, emptyBoard } from '../web/js/shared/ops.js';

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
    if (undoable) record(label, applied, inverse);
    saveSoon();
    events.emit('board', { rev: board.rev, ops: applied, label, origin });
    return { rev: board.rev, applied, inverse };
  }

  /** One undo entry for changes already made, so a drawing that arrived in pieces comes off in one step. */
  function record(label, forward, inverse) {
    if (!forward.length) return;
    undoStack.push({ label, forward, inverse });
    if (undoStack.length > HISTORY) undoStack.shift();
    redoStack = [];
  }

  function step(from, to, key, verb) {
    const entry = from.pop();
    if (!entry) return { ok: false, say: `Nothing to ${verb}` };
    try {
      const { applied } = applyOps(board, entry[key]);
      to.push(entry);
      saveSoon();
      events.emit('board', { rev: board.rev, ops: applied, label: `${verb}: ${entry.label}`, origin: 'server' });
      return { ok: true, label: entry.label, rev: board.rev, say: verb === 'undo' ? `Undid: ${entry.label}` : `Redid: ${entry.label}` };
    } catch {
      return { ok: false, say: `Could not ${verb} "${entry.label}", because the board changed since` };
    }
  }

  return {
    get board() { return board; },
    isNew,
    commit,
    record,
    undo: () => step(undoStack, redoStack, 'inverse', 'undo'),
    redo: () => step(redoStack, undoStack, 'forward', 'redo'),
    /** Session cards the person removed, so the board does not put them back. */
    dismiss(sessionIds) {
      board.dismissed = [...new Set([...board.dismissed, ...sessionIds])].slice(-1000);
      saveSoon();
    },
    undismiss(sessionIds) {
      board.dismissed = board.dismissed.filter((id) => !sessionIds.includes(id));
      saveSoon();
    },
    saveNow,
    on: (name, fn) => events.on(name, fn),
  };
}
