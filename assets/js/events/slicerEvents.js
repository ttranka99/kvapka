// assets/js/events/slicerEvents.js
//
// Slicers: add, remove, lock. In a horizontal band a slicer owns its width;
// in a vertical column, its height. Each change is an op run through
// state.tryEdit (band rows are explicit; the engine decides whether it
// fits). Adds check the band's row cap first (edit.js tryAdd); bands have no
// row limit (decision G4), so a new row is refused only for page height.

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { renderLayout } from "../ui/renderLayout.js";
import { flash } from "../ui/motion.js";
import { t } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { blockersOf, slicerWidthMessage, refuse, sizeNow, slicerZoneKey, tryAdd, afterInRow, newBandRow } from "./edit.js";
import { isLocked } from "../model/util.js";
import { slicerModeOf, variantProps, SLICER_MODES } from "../model/ops.js";

/** How many slicers the page has. */
export function slicerCount(page = state.getPage()) {
  return Object.values(page.elements).filter(el => el.type === "slicer").length;
}

/**
 * Today's message for a slicer add the engine refused. `diagnostics` are the
 * blocking codes: locked widths that leave no room get the width message; the
 * second-row one is for an add in a later row that doesn't fit vertically.
 * (The row cap and a new row's page height are refused before this, by tryAdd.)
 */
function slicerLimitMessage(diagnostics = [], laterRow = false) {
  if (state.isVerticalSlicers()) return t("warnings.slicer.columnFull");
  return slicerWidthMessage(diagnostics, laterRow) ?? t("warnings.slicer.secondRowNoFit");
}

// Adds a slicer at `target` (an ops target), with `props` if given, or
// refuses with the reason.
function add(target, props = null) {
  const r = tryAdd("slicer", target, slicerZoneKey(), props);
  if (!r.ok) {
    const rows = state.getPage().zones[slicerZoneKey()]?.rows || [];
    const laterRow = !state.isVerticalSlicers() && ((target.row ?? 0) > 0 || (target.append === true && rows.length > 1));
    refuse(r.message ?? slicerLimitMessage(r.diagnostics, laterRow), blockersOf(r.diagnostics));
    renderLayout();
    return false;
  }
  renderLayout();
  return true;
}

/**
 * The canvas "+" on slicer `id`: a new slicer right after it, in its own
 * row in a band (D: rows are explicit), below it in a column.
 */
export function handleAddSlicer(id) {
  const at = locate(id);
  if (!at) return false;
  // The new one is a dropdown: it starts in one row, whatever `id` is.
  return add(at.zoneKind === "band" ? afterInRow(at) : { beside: id, side: "bottom" }, variantProps("slicer", "dropdown"));
}

/** The "+" below a band's last row: a new row with one slicer. */
export function handleAddSlicerRow() {
  return add(newBandRow(state.getPage(), slicerZoneKey()));
}

/**
 * The palette click: a new slicer in the last row while it has room, else in
 * a new row, else refused when the page has no height for it (D §4). A column appends.
 * `variant` is the library item's ("dropdown" | "list", decision V-D7);
 * without one the slicer is a dropdown.
 */
export function handleAppendSlicer(variant = "dropdown") {
  return add({ zone: slicerZoneKey(), append: true }, variantProps("slicer", variant));
}

/**
 * The Element card's Dropdown / List switch. A dropdown is one row, so a
 * spanning list shrinks to its first row first; refused (and nothing
 * changes) when the layout can't take that. One undo step.
 */
export function handleSetSlicerMode(id, mode) {
  const page = state.getPage();
  const now = slicerModeOf(page, id);
  if (!SLICER_MODES.includes(mode) || !now || now === mode) return false;
  const r = state.tryEdit(p => {
    const out = ops.setProps(p, id, { slicerMode: mode });
    return mode === "dropdown" && ops.spanOf(out.page, id) > 1 ? ops.setSpan(out.page, id, 1) : out;
  });
  if (!r.ok) {
    refuse(t("library.slicer.noShrink"), [id, ...blockersOf(r.diagnostics)]);
    return false;
  }
  renderLayout();
  return true;
}

export function handleRemoveSlicer(id) {
  const r = state.tryEdit(p => ops.remove(p, id));
  if (!r.ok) return;
  // No warning clear here: the layout conditions follow the page on the next
  // render (syncLayoutDiagnostics), and one-off refusals stay in the bell.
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
