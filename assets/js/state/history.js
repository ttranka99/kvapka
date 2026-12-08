// assets/js/state/history.js
//
// Undo / redo for the page being edited. Each page keeps its own snapshots
// (state/tabs.js captureSnapshot: the v2 page and its theme), recorded after every render that changed
// something: renderLayout() calls noteChange() where it asks for an autosave.
//
// Memory only: never stored, sent or read from a file, so everything it
// restores was captured by this session.
//
// Keyed by the page's tab object. Closing a page drops its history. A
// restored session or opened project builds new tab objects, so every page
// starts clean.

import { loadSnapshot, getTabs, getActiveTabIndex } from "./tabs.js";
import { getPage, activeTheme } from "./state.js";
import { isTextField, letterOf } from "../ui/keys.js";

// Per page. A snapshot is a few KB, and there are at most MAX_TABS pages.
const MAX_ENTRIES = 100;

const histories = new WeakMap();   // tab → { undo: string[], redo: string[], current: string }

let commitQueued = false;
let gestureActive = false;         // a pointer is down: a drag is one step, not one per frame
let refreshUI = () => {};

const activeTab = () => getTabs()[getActiveTabIndex()];

// While a section with its own history is on screen (Customize Elements'
// styles, Custom Layout's theme: drafts, not page state), undo / redo act on
// that instead. See setHistoryDelegate(). One per section; the active one wins.
const delegates = [];
let delegate = null;
const delegated = () => (delegate = delegates.find(d => d.active()) || null) !== null;

// A step is the v2 snapshot: { page, theme }. Warnings belong to the moment
// they were raised, not the page. They never make a step and undo doesn't
// bring them back.
// The same string as stringifying captureSnapshot() without its warnings,
// without cloning the page and theme first. The page and theme are replaced,
// never edited in place (state.js; getLayout() memoizes on the same
// identities), so an unchanged pair reuses its string: a render that changed
// nothing (a selection, a hover) costs no stringify.
let last = { page: null, theme: null, json: "" };
const serialize = () => {
  const page = getPage();
  if (last.page !== page || last.theme !== activeTheme) {
    last = { page, theme: activeTheme, json: JSON.stringify({ page, theme: activeTheme }) };
  }
  return last.json;
};

function historyFor(tab, snapshot) {
  let h = histories.get(tab);
  if (!h) {
    h = { undo: [], redo: [], current: snapshot };
    histories.set(tab, h);
  }
  return h;
}

// Records the live page if it differs from the last recorded state. A new
// page only sets its baseline. A page changed in the background (a theme
// applied to all pages) records that as one step when it comes back.
function commit() {
  commitQueued = false;
  if (gestureActive) return;   // the gesture's end commits
  const tab = activeTab();
  if (!tab) return;
  const snapshot = serialize();
  const h = historyFor(tab, snapshot);
  if (snapshot !== h.current) {
    h.undo.push(h.current);
    if (h.undo.length > MAX_ENTRIES) h.undo.shift();
    h.redo = [];
    h.current = snapshot;
  }
  syncButtons();
}

/** Called after every render. Renders from one action become one step. */
export function noteChange() {
  if (commitQueued) return;
  commitQueued = true;
  queueMicrotask(commit);
}

// The template editor's draft belongs to the live page (same rule as the
// project menu's "Open"), and a drag owns the page until it ends.
const blocked = () => gestureActive || document.body.classList.contains("theme-editor-open");

function step(from, to) {
  const tab = activeTab();
  const h = tab && histories.get(tab);
  if (!h || h[from].length === 0 || blocked()) return;

  h[to].push(h.current);
  const snap = JSON.parse(h[from].pop());
  snap.warnings = [];
  loadSnapshot(snap);
  refreshUI();
  // Taken after the render, so its own commit finds nothing new and keeps the
  // redo stack.
  h.current = serialize();
  syncButtons();
}

export function undo() {
  if (delegated()) {
    if (!gestureActive) delegate.undo();
    syncButtons();
    return;
  }
  step("undo", "redo");
}

export function redo() {
  if (delegated()) {
    if (!gestureActive) delegate.redo();
    syncButtons();
    return;
  }
  step("redo", "undo");
}

// Every undo / redo button carries data-history="undo" | "redo": Studio's
// stage head and a section's head (ui/sectionFrame.js) alike.
function syncButtons() {
  const h = delegated() ? null : histories.get(activeTab());
  const can = {
    undo: delegated() ? delegate.canUndo() : !!h && h.undo.length > 0,
    redo: delegated() ? delegate.canRedo() : !!h && h.redo.length > 0
  };
  document.querySelectorAll("[data-history]").forEach(button => {
    button.disabled = !can[button.dataset.history];
  });
}

/**
 * Hands the undo / redo buttons and keys to another history while
 * `active()` says so: { active, undo, redo, canUndo, canRedo }.
 */
export function setHistoryDelegate(d) {
  delegates.push(d);
  syncButtons();
}

/** Re-reads which history the buttons stand for (after a section switch). */
export function syncHistoryButtons() {
  syncButtons();
}

/** A pointer is down (a drag in progress): shortcuts leave the page alone. */
export function isGestureActive() {
  return gestureActive;
}

function onKeydown(e) {
  if (e.defaultPrevented || e.isComposing) return;
  if (!(e.ctrlKey || e.metaKey)) return;
  // AltGr is Ctrl+Alt on Windows and types characters on Czech and other
  // European layouts. It must never undo.
  if (e.altKey) return;
  // Text fields keep their own native undo.
  if (isTextField(e.target) || isTextField(document.activeElement)) return;

  const letter = letterOf(e);
  let action = null;
  if (letter === "z") action = e.shiftKey ? redo : undo;
  else if (letter === "y" && !e.shiftKey) action = redo;
  if (!action) return;

  e.preventDefault();
  action();
}

export function initHistory(options) {
  refreshUI = options.refreshUI;
  document.addEventListener("click", e => {
    const button = e.target.closest?.("[data-history]");
    if (button && !button.disabled) (button.dataset.history === "undo" ? undo : redo)();
  });

  // Capture phase, so a drag handler stopping propagation can't hide the
  // gesture's start or end from here.
  window.addEventListener("pointerdown", () => { gestureActive = true; }, true);
  const endGesture = () => {
    if (!gestureActive) return;
    gestureActive = false;
    noteChange();
  };
  window.addEventListener("pointerup", endGesture, true);
  window.addEventListener("pointercancel", endGesture, true);
  // A pointerup lost to another window must not leave history paused.
  window.addEventListener("blur", endGesture);

  document.addEventListener("keydown", onKeydown);

  // The page as it is now is the baseline of its history.
  commit();
}
