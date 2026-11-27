// assets/js/events/stackEvents.js
//
// Charts in a col (a "stack": charts on top of each other in one cell of a
// row). A chart in a row splits into a col of two; a col's charts are added
// below, removed, and height-locked one by one. The col's width lock follows
// its charts: locked while any of them is (v1's derived item.locked).

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { renderLayout } from "../ui/renderLayout.js";
import { flash } from "../ui/motion.js";
import { renderWarnings } from "../ui/warnings.js";
import { t } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { selectElement } from "../ui/selection.js";
import { blockersOf, refuse, firstMessage, sizeNow } from "./edit.js";
import { isLocked } from "../model/util.js";

const idOf = node => (typeof node === "string" ? node : node.id);

function done() {
  state.setWarnings([]);
  renderLayout();
  renderWarnings();
}

// The charts directly in a col.
const colCharts = col => col.children.filter(c => typeof c === "string");

/**
 * Whether the sidebar split button is offered: a chart in a row whose width
 * isn't locked, since a split is a structural change that should start from
 * a flexible cell.
 */
export function canSplitChart(id) {
  const at = locate(id);
  return !!at && at.kind === "element" && at.zoneKind === "content" && at.parentDir === "row" && !isLocked(at.ref, "w");
}

/**
 * Splits a chart into a col of two. The chart keeps its id and becomes the
 * top half; the new bottom half glides out of its old box (ops lineage).
 */
export function handleSplitChart(id) {
  if (!canSplitChart(id)) return;
  const r = state.tryEdit(p => ops.wrap(p, id, "col"));
  if (!r.ok) {
    refuse(t("warnings.chart.splitTooLow", { min: 2 * state.MIN_CHART_ROW_HEIGHT + state.GAP_SMALL }), blockersOf(r.diagnostics));
    renderWarnings();
    return;
  }
  done();
  selectElement(id);
}

/** Adds a chart below `id`, a chart in a col. Unlocked charts in it go back to auto height. */
export function handleAddStackChart(id) {
  const page = state.getPage();
  const at = locate(id, page);
  if (!at || at.parentDir !== "col") return;
  const existing = colCharts(at.parent);
  const allLocked = existing.length > 0 && existing.every(x => isLocked(page.elements[x], "h"));
  // Below a KPI in content, the new card is a KPI too.
  const type = page.elements[id]?.type === "kpi" ? "kpi" : "chart";
  const r = state.tryEdit(p => ops.insert(p, { type }, { beside: id, side: "bottom" }));
  if (!r.ok) {
    if (type === "kpi") { refuse(t("dnd.deny.noFit"), blockersOf(r.diagnostics, page)); return; }
    // All of them locked: the locks are the blocker, so say that.
    refuse(t(allLocked ? "warnings.chart.stackAllLocked" : "warnings.chart.stackTooSmall"), allLocked ? existing : blockersOf(r.diagnostics, page));
    return;
  }
  done();
}

/**
 * Removes a chart from a col. A locked one, or one whose removal leaves only
 * locked charts, is refused. A col left with one chart becomes a plain cell:
 * the survivor keeps its id and grows into it while the removed one glides
 * into it (ops absorb, through tryEdit), unlocked as in v1.
 */
export function handleRemoveStackChart(id) {
  const page = state.getPage();
  const at = locate(id, page);
  if (!at || at.parentDir !== "col") return;
  if (isLocked(at.ref, "h")) {
    refuse(t("warnings.chart.removeLocked"), [id]);
    return;
  }
  if (ops.axisLocks(page, id, { without: true })?.allLocked) {
    refuse(t("warnings.chart.removeUnlockStack"), at.parent.children.map(idOf).filter(x => x !== id));
    return;
  }
  const colId = at.parent.id;
  const r = state.tryEdit(p => {
    const out = ops.remove(p, id);
    const survivor = out.absorb[id];
    if (survivor) {
      // The cell is a plain chart again, and none of its charts is locked.
      return { ...ops.setSize(out.page, survivor, "w", undefined, false), absorb: out.absorb };
    }
    const col = locate(colId, out.page);
    if (col && !colCharts(col.ref).some(x => isLocked(out.page.elements[x], "h")) && isLocked(col.ref, "w")) {
      return { ...ops.setSize(out.page, colId, "w", undefined, false), absorb: out.absorb };
    }
    return out;
  });
  if (!r.ok) {
    refuse(firstMessage(r, t("warnings.chart.stackTooSmall")), blockersOf(r.diagnostics, page));
    return;
  }
  done();
}

/**
 * The lock button of a chart in a col: freezes (or releases) its height.
 * Unlocking keeps the height until an add, remove or row change shares it
 * out again. The col's width is locked while any chart in it is.
 */
export function handleToggleStackLock(id) {
  const page = state.getPage();
  const at = locate(id, page);
  if (!at || at.parentDir !== "col") return;
  const col = at.parent;
  const locking = !isLocked(at.ref, "h");
  const h = sizeNow(id, "h");
  const colW = sizeNow(col.id, "w");
  if (locking && !h) return;

  const r = state.tryEdit(p => {
    let out = locking ? ops.setSize(p, id, "h", h, true) : ops.setSize(p, id, "h", undefined, false);
    const now = locate(col.id, out.page).ref;
    const anyLocked = colCharts(now).some(x => isLocked(out.page.elements[x], "h"));
    if (anyLocked && !isLocked(now, "w") && colW) out = ops.setSize(out.page, col.id, "w", colW, true);
    else if (!anyLocked && isLocked(now, "w")) out = ops.setSize(out.page, col.id, "w", undefined, false);
    return out;
  });
  if (!r.ok) {
    refuse(firstMessage(r, t("warnings.size.heightNoFit")), blockersOf(r.diagnostics, page));
    return;
  }
  done();
  if (locking) flash(id);   // locking only; unlocking is quiet
}
