// assets/js/ui/shortcuts.js
//
// The keyboard shortcuts beyond undo / redo (those stay in state/history.js):
//
//   Ctrl+S            save the project (.kvapka.json)
//   Ctrl+E            export for Power BI
//   Delete/Backspace  remove the selected element
//   Escape            clear the selection
//   Arrow keys        select the nearest element in that direction
//   [                 collapse / expand the left panel (ui/leftPanel.js)
//   /                 search the visual library
//   V                 visual mode: draw the visuals with sample data
//   ?                 open Help
//   Ctrl+0            show the whole sheet (handled in ui/camera.js)
//
// Every action calls the same function as its button (for Delete, the card's
// own ×), so locks, warnings, autosave and undo behave the same either way.
// SHORTCUTS below is what the Help modal lists. It sits next to the handler
// so the two can't drift apart.
//
// Modals handle their own keys (ui/dialog.js stops propagation), so nothing
// here fires while one is open.

import * as state from "../state/state.js";
import { isGestureActive } from "../state/history.js";
import { setSelected } from "./selection.js";
import { saveProject } from "./projectMenu.js";
import { exportPowerBILayout } from "../export/exportPowerBI.js";
import { removeElement, setVisualMode, isVisualMode } from "./renderLayout.js";
import { cardEl } from "./motion.js";
import { locate } from "../state/ids.js";
import { moveSelectedBy } from "../dnd/keyboard.js";
import { isTextField, letterOf, MOD_LABEL } from "./keys.js";
import { togglePanel, searchVisuals } from "./leftPanel.js";

/** Rows of the Help modal's shortcut table: key combos and what they do. */
export const SHORTCUTS = [
  { keys: [[MOD_LABEL, "S"]], text: "help.keys.save" },
  { keys: [[MOD_LABEL, "E"]], text: "help.keys.export" },
  { keys: [[MOD_LABEL, "Z"]], text: "help.keys.undo" },
  { keys: [[MOD_LABEL, "Y"], [MOD_LABEL, "Shift", "Z"]], text: "help.keys.redo" },
  { keys: [["Delete"], ["Backspace"]], text: "help.keys.delete" },
  { keys: [["Esc"]], text: "help.keys.deselect" },
  { keys: [["←"], ["↑"], ["→"], ["↓"]], text: "help.keys.arrows" },
  { keys: [[MOD_LABEL, "←"], [MOD_LABEL, "↑"], [MOD_LABEL, "→"], [MOD_LABEL, "↓"]], text: "shortcuts.move" },
  { keys: [["F2"]], text: "help.keys.rename" },
  { keys: [["["]], text: "help.keys.panel" },
  { keys: [["/"]], text: "help.keys.search" },
  { keys: [["V"]], text: "help.keys.visualMode" },
  { keys: [[MOD_LABEL, "0"]], text: "stage.fitAll" },
  { keys: [["?"]], text: "help.keys.help" },
];

// The cards on the canvas, minus the fading ghosts motion.js leaves.
const CARDS = "#canvas .canvas-element:not(.is-ghost)";

const ARROWS = {
  ArrowLeft: { axis: "x", sign: -1 },
  ArrowRight: { axis: "x", sign: 1 },
  ArrowUp: { axis: "y", sign: -1 },
  ArrowDown: { axis: "y", sign: 1 },
};

const DIRECTIONS = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

let openHelp = () => {};

export function initShortcuts(options) {
  openHelp = options.openHelp;
  document.addEventListener("keydown", onKeydown);
}

// The canvas is visible: not covered by the template editor or the rail's
// Customize Elements section.
const canvasShown = () =>
  !document.body.classList.contains("theme-editor-open") && !document.body.classList.contains("section-prvky");

function onKeydown(e) {
  if (e.defaultPrevented || e.isComposing || isGestureActive()) return;
  // AltGr is Ctrl+Alt on Windows and types characters on European layouts,
  // so it must never trigger a shortcut.
  if (e.altKey) return;

  if (e.ctrlKey || e.metaKey) {
    onModifiedKey(e);
    return;
  }

  const active = document.activeElement;
  const typing = isTextField(e.target) || isTextField(active);

  if (e.key === "?" && !typing) {
    e.preventDefault();
    openHelp();
    return;
  }

  // Before the Shift check: on Czech and other layouts / is a shifted key.
  if (e.key === "/" && !typing && canvasShown()) {
    if (searchVisuals()) e.preventDefault();
    return;
  }

  // [ is AltGr+F on a Czech keyboard, which the rule above ignores, so the
  // physical key (right of P, "ú" there) counts too.
  if ((e.key === "[" || e.code === "BracketLeft") && !typing && !e.shiftKey && canvasShown()) {
    if (active && active.closest?.('[role="tablist"]')) return;
    if (togglePanel()) e.preventDefault();
    return;
  }

  // V: visual mode. Plain key only (a layout with V on a modifier layer is left alone).
  if (String(e.key).toLowerCase() === "v" && !typing && !e.shiftKey && canvasShown()) {
    if (active && active.closest?.('[role="tablist"]')) return;
    e.preventDefault();
    setVisualMode(!isVisualMode());
    return;
  }

  if (typing || e.shiftKey || !canvasShown()) return;
  // A focused page tab owns its keys (arrows switch pages, F2 renames).
  if (active && active.closest?.('[role="tablist"]')) return;

  if (e.key === "Delete" || e.key === "Backspace") {
    if (!state.selectedElement) return;
    e.preventDefault();
    removeSelected();
  } else if (e.key === "Escape") {
    if (!state.selectedElement) return;
    e.preventDefault();
    setSelected(null);
  } else if (ARROWS[e.key]) {
    // Only if nothing else has focus: a focused button group or menu may
    // use the arrows itself.
    const canvas = document.getElementById("canvas");
    if (active && active !== document.body && active !== document.documentElement && !canvas?.contains(active)) return;
    if (selectNeighbour(ARROWS[e.key])) e.preventDefault();
  }
}

function onModifiedKey(e) {
  if (e.shiftKey) return;
  if (DIRECTIONS[e.key]) { moveByKey(e); return; }
  const letter = letterOf(e);
  if (letter !== "s" && letter !== "e") return;
  e.preventDefault();
  // A field being edited (page rename, inspector size) commits on blur, so
  // what is saved is what is on screen.
  const active = document.activeElement;
  if (isTextField(active)) active.blur();
  if (letter === "s") saveProject();
  else exportPowerBILayout();
}

// Ctrl/Cmd+Arrow: moves the selected card one step. Ignored while typing, on
// a hidden canvas, in a page tab, or with another control focused (as the
// plain arrows are); with no selection the keys keep their browser meaning.
function moveByKey(e) {
  const active = document.activeElement;
  if (isTextField(e.target) || isTextField(active) || !canvasShown() || !state.selectedElement?.id) return;
  if (active && active.closest?.('[role="tablist"]')) return;
  const canvas = document.getElementById("canvas");
  if (active && active !== document.body && active !== document.documentElement && !canvas?.contains(active)) return;
  if (!locate(state.selectedElement.id)) return;
  e.preventDefault();
  const id = state.selectedElement.id;
  moveSelectedBy(DIRECTIONS[e.key]).then(async moved => {
    // Nowhere to go (the page edge): a shake of the card, no tooltip.
    if (moved) return;
    const card = cardEl(id);
    if (card) (await import("../dnd/feedback.js")).nudge(card);
  }).catch(() => {});   // a failed nudge import must not surface as an unhandled rejection
}

// Removes the selected element through the handler its × button calls. The
// selection is cleared only if something was removed. A refusal (rest of the
// row locked) keeps it.
function removeSelected() {
  const id = state.selectedElement?.id;
  if (!locate(id)) return;        // the header (no element id) can't be removed
  removeElement(id);
  // Gone means removed; a refusal leaves the element and its selection.
  if (!locate(id)) setSelected(null);
}

// Selects the nearest card in the pressed direction. Only cards wholly past
// the current card's edge count (so the full-width header is never "to the
// right" of a slicer). Cards in the same row or column come first, then the
// smallest gap, then the best alignment. With nothing selected the arrows go
// to the page and scroll it. Selecting uses the card's own click handler.
function selectNeighbour({ axis, sign }) {
  const cards = [...document.querySelectorAll(CARDS)];
  const info = state.selectedElement;
  const current = info?.kind === "title" ? document.getElementById("title-bar") : cardEl(info?.id);
  if (!current || !cards.includes(current)) return false;

  const TOLERANCE = 2;
  const from = current.getBoundingClientRect();
  const [start, end] = axis === "x" ? ["left", "right"] : ["top", "bottom"];
  const [crossStart, crossEnd] = axis === "x" ? ["top", "bottom"] : ["left", "right"];
  const mid = (r, a, b) => (r[a] + r[b]) / 2;

  let best = null;
  let bestScore = Infinity;
  for (const card of cards) {
    if (card === current) continue;
    const to = card.getBoundingClientRect();
    const gap = sign > 0 ? to[start] - from[end] : from[start] - to[end];
    if (gap < -TOLERANCE) continue;
    const inLine = to[crossStart] < from[crossEnd] && to[crossEnd] > from[crossStart];
    const offset = Math.abs(mid(to, crossStart, crossEnd) - mid(from, crossStart, crossEnd));
    const score = (inLine ? 0 : 1e6) + Math.max(0, gap) * 4 + offset;
    if (score < bestScore) {
      bestScore = score;
      best = card;
    }
  }
  if (!best) return false;
  best.click();
  return true;
}
