// assets/js/elements/elementStyles.js
//
// The project's element styles: one set per element type, shared by every
// page. Two copies are kept:
//
//   saved — the project's styles. state/tabs.js writes them to the autosave
//           and project files; the exporter and canvas read them. Changed
//           only by opening / starting / restoring a project, or by Save.
//   draft — what the section edits and previews. Save & Apply copies it to
//           `saved`; Discard copies `saved` back over it.
//
// The draft has its own undo history. Page history (state/history.js) is per
// page, but these styles are project-wide, so undo must not depend on the
// open page. A slider drag is one step: each frame is a "transient" change
// that only updates the preview, and the drag's end commits it.

import {
  ALL_TARGETS,
  KIND_TARGETS,
  INHERIT,
  isKindTarget,
  baseOf,
  defaultElementStyles,
  normalizeElementStyles,
  fieldFor,
  normalizeValue
} from "./elementStyleModel.js";

const MAX_ENTRIES = 100;

const clone = v => JSON.parse(JSON.stringify(v));

let saved = defaultElementStyles();
let draft = defaultElementStyles();
const undoStack = [];
const redoStack = [];
let pendingBase = null;      // the draft before an uncommitted change
const listeners = [];

const serialize = () => JSON.stringify(draft);

function notify(info) {
  listeners.forEach(fn => fn(info));
}

/**
 * Called after every change with what happened:
 * { all, transient } draft fields (transient: a drag frame, not a step yet);
 * { committed } a draft step recorded; { saved } the draft applied;
 * { replaced } a project's styles loaded.
 */
export function onStylesChange(fn) {
  listeners.push(fn);
}

/** The project's (saved) styles. Read-only for callers. */
export function getElementStyles() {
  return saved;
}

/** The styles being edited in the Customize Elements section. Read-only. */
export function getDraftStyles() {
  return draft;
}

/** Whether the draft holds edits the project doesn't have yet. */
export function hasUnsavedDraft() {
  return JSON.stringify(draft) !== JSON.stringify(saved);
}

/** The types whose draft differs from the project's styles. */
export function unsavedTypes() {
  return ALL_TARGETS.filter(type => JSON.stringify(draft[type]) !== JSON.stringify(saved[type]));
}

/**
 * Sets one draft field. A transient change (a slider mid-drag) shows at once
 * but waits for commitStyles() to become an undo step.
 */
export function setField(type, key, value, options) {
  setFields([[type, key, value]], options);
}

/**
 * Several draft fields, of one target or of many, as one change: `writes` is
 * [[target, key, value], …] (Customize Elements editing a selection, padding
 * on every side). A kind ("chart.pie") stores the field as its own, or with
 * INHERIT drops it back to its type's. A type's write is for all its kinds:
 * it also drops that field from each of them. Notifies once with
 * { all, transient }.
 */
export function setFields(writes, { transient = false } = {}) {
  let changed = false;
  const touch = () => { if (pendingBase === null) pendingBase = serialize(); changed = true; };
  writes.forEach(([type, key, value]) => {
    const field = fieldFor(type, key);
    if (!field) return;
    if (value === INHERIT) {
      if (isKindTarget(type) && key in draft[type]) { touch(); delete draft[type][key]; }
      return;
    }
    const next = normalizeValue(field, value);
    KIND_TARGETS.filter(target => !isKindTarget(type) && baseOf(target) === type && key in draft[target])
      .forEach(target => { touch(); delete draft[target][key]; });
    if (JSON.stringify(next) === JSON.stringify(draft[type][key])) return;
    touch();
    draft[type][key] = next;
  });
  if (changed) notify({ all: true, transient });
  if (!transient) commitStyles();
}

/** Turns the draft changes made since the last step into one undo step. */
export function commitStyles() {
  if (pendingBase === null) return;
  const base = pendingBase;
  pendingBase = null;
  if (base === serialize()) return;
  undoStack.push(base);
  if (undoStack.length > MAX_ENTRIES) undoStack.shift();
  redoStack.length = 0;     // in place: step() may hold this array
  notify({ committed: true });
}

/** Puts a type (or every type) of the draft back to the defaults, as one step. */
export function resetStyles(type) {
  commitStyles();
  const defaults = defaultElementStyles();
  pendingBase = serialize();
  (type ? [type] : ALL_TARGETS).forEach(ty => { draft[ty] = defaults[ty]; });
  notify({ all: true });
  commitStyles();
}

/** Applies the draft to the project. */
export function saveDraft() {
  commitStyles();
  if (!hasUnsavedDraft()) return false;
  saved = clone(draft);
  notify({ saved: true });
  return true;
}

/** Drops the draft: back to the project's styles, with a fresh history. */
export function discardDraft() {
  pendingBase = null;
  draft = clone(saved);
  undoStack.length = 0;
  redoStack.length = 0;
  notify({ all: true, discarded: true });
}

/**
 * Replaces both sets, with a fresh history — a project opened, a session
 * restored, a new project started.
 */
export function replaceElementStyles(raw) {
  saved = normalizeElementStyles(raw);
  draft = clone(saved);
  undoStack.length = 0;
  redoStack.length = 0;
  pendingBase = null;
  notify({ all: true, replaced: true });
}

/**
 * Writes fields straight into the project's styles, and into the draft so the
 * section shows them, leaving the draft's other edits alone. For values that
 * come from outside the section (a future Power BI theme upload, through
 * pageStyle.js setPageBackground). Notifies { all, saved }, so the canvas and
 * the autosave follow.
 */
export function setProjectFields(type, entries) {
  commitStyles();
  let changed = false;
  entries.forEach(([key, value]) => {
    const field = fieldFor(type, key);
    if (!field) return;
    const next = normalizeValue(field, value);
    if (JSON.stringify(next) === JSON.stringify(saved[type][key]) && JSON.stringify(next) === JSON.stringify(draft[type][key])) return;
    saved[type][key] = next;
    draft[type][key] = clone(next);
    changed = true;
  });
  if (changed) notify({ all: true, saved: true });
  return changed;
}

export const canUndoStyles = () => undoStack.length > 0 || pendingBase !== null;
export const canRedoStyles = () => redoStack.length > 0;

function step(from, to) {
  commitStyles();
  if (from.length === 0) return;
  to.push(serialize());
  draft = normalizeElementStyles(JSON.parse(from.pop()));
  notify({ all: true, history: true });
}

export function undoStyles() { step(undoStack, redoStack); }
export function redoStyles() { step(redoStack, undoStack); }
