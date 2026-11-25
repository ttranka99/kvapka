// assets/js/events/slicerEvents.js
//
// Slicers: add, remove, lock. In a horizontal band a slicer owns its width;
// in a vertical column, its height. Each change is an op run through
// state.tryEdit (reflow re-wraps the band by today's rule, the engine
// decides whether it fits).

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { renderLayout } from "../ui/renderLayout.js";
import { flash } from "../ui/motion.js";
import { t, isFrom } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { isLocked, blockersOf, slicerWidthMessage, refuse, sizeNow, slicerZoneKey } from "./edit.js";

/** How many slicers the page has. */
export function slicerCount(page = state.getPage()) {
  return Object.values(page.elements).filter(el => el.type === "slicer").length;
}

// The band takes row 1 at the per-row cap plus row 2 at secondRowMaxItems.
// The column has no count cap: only its height limits it.
function atCountLimit() {
  return !state.isVerticalSlicers() && slicerCount() >= state.MAX_SLICERS + state.SECOND_ROW_MAX_ITEMS;
}

/**
 * Today's message for a refused slicer add. `diagnostics` are the blocking
 * codes from the engine: locked widths that leave no room get the width
 * message; the second-row one is for an add that opens a second row that
 * doesn't fit vertically.
 */
export function slicerLimitMessage(diagnostics = [], countBefore = slicerCount()) {
  if (state.isVerticalSlicers()) return t("warnings.slicer.columnFull");
  if (atCountLimit()) return t("warnings.slicer.limit");
  return slicerWidthMessage(diagnostics, countBefore >= state.MAX_SLICERS) ?? t("warnings.slicer.secondRowNoFit");
}

// Adds a slicer at `target` (an ops target) or refuses with today's message.
function add(target) {
  if (atCountLimit()) {
    refuse(slicerLimitMessage());
    renderLayout();
    return false;
  }
  const r = state.tryEdit(p => ops.insert(p, { type: "slicer" }, target));
  if (!r.ok) {
    refuse(slicerLimitMessage(r.diagnostics, slicerCount()), blockersOf(r.diagnostics));
    renderLayout();
    return false;
  }
  renderLayout();
  return true;
}

/** The canvas "+" on slicer `id`: a new slicer right after it (right in a band, below in a column). */
export function handleAddSlicer(id) {
  return add({ beside: id, side: state.isVerticalSlicers() ? "bottom" : "right" });
}

/** The sidebar button: a new slicer at the end. */
export function handleAppendSlicer() {
  return add({ zone: slicerZoneKey(), index: slicerCount() });
}

export function handleRemoveSlicer(id) {
  const r = state.tryEdit(p => ops.remove(p, id));
  if (!r.ok) return;
  // Below the per-row cap, the slicer count warnings no longer apply.
  if (slicerCount() < state.MAX_SLICERS) {
    state.setWarnings(state.warnings.filter(w => !isFrom(w, "warnings.slicer.")));
  }
  renderLayout();
}

/**
 * Freezes (or releases) the one size a slicer owns: its height in a vertical
 * column, its width in a band, at the solved value so it doesn't jump.
 * Unlocking drops the size (v1 nulls it).
 */
export function handleToggleSlicerLock(id) {
  const at = locate(id);
  if (!at) return;
  const axis = at.zoneKind === "column" ? "h" : "w";
  const locking = !isLocked(at.ref, axis);
  const value = locking ? sizeNow(id, axis) : null;
  if (locking && !value) return;
  const r = state.tryEdit(p => ops.setSize(p, id, axis, value, locking ? true : undefined));
  if (!r.ok) {
    refuse(r.diagnostics[0]?.message ?? t("warnings.size.widthNoFit"), blockersOf(r.diagnostics));
    return;
  }
  renderLayout();
  if (locking) flash(id);   // locking only; unlocking is quiet
}
