import * as state from "../state/state.js";
import { computeVerticalLayout } from "./computeVerticalLayout.js";
import { computeChartRowHeights } from "./computeChartRowHeights.js";
import { rowEffectiveMinHeight } from "./computeStackHeights.js";

// Whether `simulatedChartRows` would fit the canvas. `chartsHeight` depends on
// the row count (chart groups split the vertical budget differently per
// count), so it can't be reused from the real rows: `v` is computed for the
// simulated rows. Pure: it reads state but never writes it, so a drag can
// call it to project a layout.
export function canAddChart(simulatedChartRows) {
  const vLayout = computeVerticalLayout({ chartRows: simulatedChartRows });
  if (!chartRowsFit(vLayout, simulatedChartRows)) return false;

  // Each row must fit the content box (narrower than USABLE_WIDTH when the
  // slicer column is on the left).
  for (const row of simulatedChartRows) {
    const itemCount = row.items.length;
    const gapsInRow = (itemCount - 1) * state.GAP_SMALL;

    // Mirrors computeChartsLayout.js: any chart with a stored width is fixed,
    // locked or not. An unlocked chart keeps its width (see
    // handleToggleChartLock in chartEvents.js), so it can't shrink to
    // MIN_CHART_WIDTH.
    const lockedSum = row.items
      .filter(item => Number.isFinite(item.width))
      .reduce((sum, item) => sum + item.width, 0);
    const unlockedCount = itemCount - row.items.filter(item => Number.isFinite(item.width)).length;

    const minWidthNeeded = lockedSum + unlockedCount * state.MIN_CHART_WIDTH + gapsInRow;
    if (minWidthNeeded > vLayout.contentWidth) {
      return false;
    }
  }

  return true;
}

// Whether `rows` (the live chart rows by default) still fit their vertical
// budget at their minimum heights. Pure, so a drag can call it on every
// pointermove. Used by anything that takes height from the chart region,
// like the horizontal slicer band.
export function chartRowsFit(vLayout = computeVerticalLayout(), rows = state.chartRows) {
  const heights = computeChartRowHeights(vLayout, rows);

  const n = rows.length;
  const totalGaps = (vLayout.chartRowGapCount ?? n - 1) * state.GAP_SMALL;
  const totalHeight = heights.reduce((s, h) => s + h, 0) + totalGaps;

  if (heights.some((h, i) => h < rowEffectiveMinHeight(rows[i]))) return false;
  return totalHeight <= vLayout.chartsHeight;
}

// chartRowsFit for a "what if" page: `overrides` as for computeVerticalLayout
// ({ slicers, kpiBands, chartRows }), so nothing is swapped into state.
export function chartRowsFitWith(overrides) {
  return chartRowsFit(computeVerticalLayout(overrides), overrides.chartRows ?? state.chartRows);
}
