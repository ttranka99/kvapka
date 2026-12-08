// assets/js/state/draftHistory.js
//
// The undo history of a section's draft (Custom Layout's theme, Customize
// Elements' styles): drafts that live beside the page, so page history
// (state/history.js) can't hold them. A section hands undo / redo to it
// through setHistoryDelegate() while it is on screen.
//
// A change starts with begin() (the draft as it was) and becomes a step on
// commit(). A slider drag calls begin() on every frame and commit() once at
// its end, so the whole drag is one step.

const MAX_ENTRIES = 100;

/**
 * { serialize: () => string, restore: string => void } → { begin, commit,
 * undo, redo, canUndo, canRedo, clear }. undo / redo return whether the
 * draft changed.
 */
export function createDraftHistory({ serialize, restore }) {
  const undoStack = [];
  const redoStack = [];
  let pending = null;          // the draft before an uncommitted change

  const begin = () => { if (pending === null) pending = serialize(); };

  function commit() {
    if (pending === null) return false;
    const base = pending;
    pending = null;
    if (base === serialize()) return false;
    undoStack.push(base);
    if (undoStack.length > MAX_ENTRIES) undoStack.shift();
    redoStack.length = 0;
    return true;
  }

  function step(from, to) {
    commit();
    if (from.length === 0) return false;
    to.push(serialize());
    restore(from.pop());
    return true;
  }

  return {
    begin,
    commit,
    undo: () => step(undoStack, redoStack),
    redo: () => step(redoStack, undoStack),
    canUndo: () => undoStack.length > 0 || pending !== null,
    canRedo: () => redoStack.length > 0,
    clear() { undoStack.length = 0; redoStack.length = 0; pending = null; }
  };
}
