// assets/js/events/chartEvents.js
//
// Charts in a content row: add beside, add a row, remove, lock. Each is an op
// (model/ops.js) run through state.tryEdit, which reflows and asks the
// engine's fits(). The checks v1 made before acting (every chart in the row
// locked, and so on) stay, with their messages; whether the result fits the
// canvas is the engine's answer.

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { renderLayout } from "../ui/renderLayout.js";
import { flash } from "../ui/motion.js";
import { renderWarnings } from "../ui/warnings.js";
import { t } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { lockedCards, blockersOf, refuse, firstMessage, sizeNow, topLevelRows } from "./edit.js";
import { isLocked } from "../model/util.js";

const idOf = node => (typeof node === "string" ? node : node.id);

// The "row is fully locked" warning. A col's width lock follows its charts
// (see handleToggleStackLock), so it stays locked until every chart in it is
// unlocked, and the warning says so.
function allLockedRowMessage(parent) {
  const base = t("warnings.chart.allLocked");
  const hasLockedCol = parent.children.some(c => typeof c !== "string" && isLocked(c, "w"));
  return hasLockedCol ? t("warnings.chart.allLockedStackNote", { message: base }) : base;
}

// A change went through: the old warnings may no longer apply.
function done() {
  state.setWarnings([]);
  renderLayout();
  renderWarnings();
}

/**
 * Adds a chart beside `id` (a child of a row: a chart or a col), on `side`
 * "left" or "right". Unlocked siblings go back to auto width; locked ones
 * keep theirs (ops resetSiblings).
 */
export function handleAddChartBeside(id, side) {
  const page = state.getPage();
  const at = locate(id, page);
  if (!at || !at.parent) return;
  // Every chart locked: none can shrink. A lock problem, not a space one.
  if (ops.axisLocks(page, id)?.allLocked) {
    refuse(allLockedRowMessage(at.parent), lockedCards(page, at.parent, at.parent.children.map(idOf)));
    return;
  }
  // A "+" next to a KPI in content adds a KPI; next to charts, a chart of the
  // neighbour's kind (a pie beside a pie).
  const type = page.elements[id]?.type === "kpi" ? "kpi" : "chart";
  const props = type === "chart" ? ops.variantProps("chart", ops.chartKindOf(page, id)) : null;
  const r = state.tryEdit(p => ops.insert(p, { type, ...(props ? { props } : {}) }, { beside: id, side }));
  if (!r.ok) {
    if (type === "kpi") { refuse(t("dnd.deny.noFit"), blockersOf(r.diagnostics, page)); return; }
    refuse(t(side === "left" ? "warnings.chart.noSpace" : "warnings.chart.tooSmall"), blockersOf(r.diagnostics, page));
    return;
  }
  done();
}

/**
 * Adds a row with one chart below top-level row `rowId`. Every row height,
 * locked or not, is freed first (ops), as users can't unlock one by hand.
 * reflow then re-splits the rows across the content zones. `kind` is the
 * chart's kind (ops.CHART_KINDS); none is a line chart.
 */
export function handleAddChartRow(rowId, kind) {
  const at = locate(rowId);
  if (!at || at.kind !== "container") return;
  const props = ops.variantProps("chart", kind);
  const r = state.tryEdit(p => ops.insert(p, { type: "chart", ...(props ? { props } : {}) }, { zone: at.zoneKey, newRowAt: at.index + 1 }));
  if (!r.ok) {
    refuse(t("warnings.chart.adjustRowHeights"), blockersOf(r.diagnostics));
    return;
  }
  done();
}

/**
 * Removes a chart from a row. If every chart left would be locked, nothing
 * could take the freed space, so it is refused. The only chart of a row
 * takes the row with it, but the last chart of the only row stays (v1).
 */
export function handleRemoveChart(id) {
  const page = state.getPage();
  const at = locate(id, page);
  if (!at || !at.parent) return;
  if (at.parent.children.length > 1) {
    if (ops.axisLocks(page, id, { without: true })?.allLocked) {
      const others = at.parent.children.map(idOf).filter(x => x !== id);
      refuse(t("warnings.chart.removeUnlockRow"), lockedCards(page, at.parent, others));
      return;
    }
  } else if (topLevelRows(page).length <= 1) {
    return;
  }
  const r = state.tryEdit(p => ops.remove(p, id));
  if (!r.ok) {
    refuse(firstMessage(r, t("warnings.size.heightNoFit")), blockersOf(r.diagnostics, page));
    return;
  }
  done();
}

/**
 * The card's lock button for a chart in a row. Locking freezes its current
 * width. Unlocking keeps the width (it rejoins the flexible pool on the next
 * add or remove in its row) and also releases the row's height lock: the
 * button looks engaged when either is locked.
 */
export function handleToggleChartLock(id) {
  const page = state.getPage();
  const at = locate(id, page);
  if (!at || at.kind !== "element") return;
  const row = at.parentDir === "row" ? at.parent : null;
  const rowLocked = !!row && isLocked(row, "h");

  let locking = false;
  let r;
  if (isLocked(at.ref, "w") || rowLocked) {
    r = state.tryEdit(p => {
      let out = ops.setSize(p, id, "w", undefined, false);
      if (rowLocked) out = ops.setSize(out.page, row.id, "h", null);
      return out;
    });
  } else {
    const w = sizeNow(id, "w");
    if (!w) return;
    locking = true;
    r = state.tryEdit(p => ops.setSize(p, id, "w", w, true));
  }
  if (!r.ok) {
    refuse(firstMessage(r, t("warnings.size.widthNoFit")), blockersOf(r.diagnostics, page));
    return;
  }
  done();
  // Flash on lock only (the dashed ring appears); unlocking stays quiet.
  if (locking) flash(id);
}
