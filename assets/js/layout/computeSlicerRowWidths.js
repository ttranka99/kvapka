import * as state from "../state/state.js";
import { report } from "./diagnostics.js";
import { distributeInSteps } from "./sizeStep.js";
import { COMPACT_ROW_SHARE } from "./rowFit.js";
import { t } from "../i18n/i18n.js";

const MANUAL_WIDTH_SUM_ERROR = () => t("warnings.slicer.manualWidthSum");
const TIGHT_FIT_WARNING = () => t("warnings.slicer.tightFit");

const COMPACT_SLICER_WIDTH = 350;

// `diag`: optional diagnostics collector (see diagnostics.js).
export function computeSlicerRowWidths(rowSlicers, diag) {
  const n = rowSlicers.length;
  if (n === 0) return [];

  const totalGaps = (n - 1) * state.GAP_SMALL;

  // Up to 3 slicers stay compact. Once one has a hand-set width, only while
  // the row fits in COMPACT_ROW_SHARE of the width; past that, the unlocked
  // ones fill the row like longer rows do.
  if (n <= 3) {
    const compact = rowSlicers.map(s => s.locked ? s.width : COMPACT_SLICER_WIDTH);
    const compactTotal = compact.reduce((sum, w) => sum + w, 0) + totalGaps;
    const anyLocked = rowSlicers.some(s => s.locked);
    if (!anyLocked || compactTotal <= COMPACT_ROW_SHARE * state.USABLE_WIDTH) {
      report(diag, false, "slicer.manualWidthSum", "error", MANUAL_WIDTH_SUM_ERROR);
      report(diag, false, "slicer.tightFit", "warning", TIGHT_FIT_WARNING);
      return compact;
    }
  }

  const lockedSum = rowSlicers
    .filter(s => s.locked)
    .reduce((sum, s) => sum + (s.width ?? 0), 0);

  let remaining = state.USABLE_WIDTH - totalGaps - lockedSum;

  const manualWidthSumExceeded = remaining < 0;
  report(diag, manualWidthSumExceeded, "slicer.manualWidthSum", "error", MANUAL_WIDTH_SUM_ERROR);
  if (manualWidthSumExceeded) {
    remaining = 0;
  }

  const unlocked = rowSlicers.filter(s => !s.locked);
  const m = unlocked.length;

  if (m === 0) {
    report(diag, false, "slicer.tightFit", "warning", TIGHT_FIT_WARNING);
    return rowSlicers.map(s => s.width);
  }

  report(diag, remaining < m * state.MIN_SLICER_WIDTH, "slicer.tightFit", "warning", TIGHT_FIT_WARNING);

  // Symmetric when nothing is locked, as in KPI rows (computeKpiLayout.js)
  // and chart rows, so rows with the same count line up column for column.
  if (m === n) {
    return distributeInSteps(remaining, n);
  }

  // Some locked: share the rest left to right.
  const shares = distributeInSteps(remaining, m, false);
  let next = 0;
  return rowSlicers.map(s => (s.locked ? s.width : shares[next++]));
}