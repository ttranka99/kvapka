// The exported boxes of one page, computed from its snapshot (the shape
// captureSnapshot() returns, state/tabs.js).
//
// The solvers still read live state (phase B makes them take a page), so
// this loads the snapshot into state, solves it, and then puts back
// *everything* it found: the same slicer, KPI and chart arrays (by reference,
// so a selection's stateRef stays valid), the per-page sizes and limits,
// state.warnings, and the theme (re-applied by value; activeTheme becomes an
// equal copy). Nothing is raised as a warning: conditions come back as
// diagnostics.

import * as state from "../state/state.js";
import { loadSnapshot } from "../state/tabs.js";
import { computeVerticalLayout } from "./computeVerticalLayout.js";
import { computeSlicersLayout } from "./computeSlicersLayout.js";
import { computeKpiLayoutForBand } from "./computeKpiLayout.js";
import { computeChartsLayout } from "./computeChartsLayout.js";
import { activeDiagnostics } from "./diagnostics.js";
import { allVisuals } from "../visuals/registry.js";

// z-index bands mirroring the demo export: charts at the bottom (0+),
// slicers above them (1000+), KPI cards on top (8000+).
export const Z_BASE = Object.fromEntries(allVisuals().map(v => [v.id, v.pbir.zBase]));

/**
 * Pure with respect to app state: it leaves state.* (including
 * state.warnings) exactly as it found it.
 *
 * Returns { boxes, diagnostics, canvas }:
 *   boxes: [{ kind: "chart"|"slicer"|"kpi", x, y, width, height, z, tabOrder }]
 *     in export order (charts with stacks flattened, then slicers, then KPIs
 *     band by band), or null when the page is invalid (a slicer row or KPI
 *     band overflows, so the layout renders nothing for it);
 *   diagnostics: the conditions that hold, [{ code, severity, message }];
 *   canvas: the page's { width, height }.
 */
export function collectPageBoxes(snapshot) {
  const live = saveLive();
  try {
    // applyTheme() carries the current KPI cards over to the new theme and
    // warns if it has to drop them. Start from none, so loading a page can't
    // raise that; loadSnapshot() then sets the page's own cards.
    state.setKpiBands({});
    loadSnapshot(snapshot);
    return solveLoadedPage();
  } finally {
    restoreLive(live);
  }
}

function solveLoadedPage() {
  const diag = [];
  const v = computeVerticalLayout();

  const charts = computeChartsLayout(v).flat().flatMap(item => item.subCharts ?? [item]);
  const slicers = computeSlicersLayout(v, diag).flat();

  const kpiBandIds = state.kpiBandIds();
  const kpiLayouts = kpiBandIds.map(id => computeKpiLayoutForBand(v, id, diag).flat());
  const kpis = kpiLayouts.flat();

  const canvas = { width: state.CANVAS_WIDTH, height: state.CANVAS_HEIGHT };
  const diagnostics = activeDiagnostics(diag);

  // The slicer/KPI layouts return [] when a row overflows the usable width.
  // The on-screen layout is then invalid, and so would be the export.
  const anyKpiBandInvalid = kpiBandIds.some(
    (id, i) => state.getKpiBand(id).length > 0 && kpiLayouts[i].length === 0
  );
  if ((state.slicers.length > 0 && slicers.length === 0) || anyKpiBandInvalid) {
    return { boxes: null, diagnostics, canvas };
  }

  const entries = [
    ...charts.map(item => ({ kind: "chart", item })),
    ...slicers.map(item => ({ kind: "slicer", item })),
    ...kpis.map(item => ({ kind: "kpi", item }))
  ];
  const boxes = entries.map(({ kind, item }, n) => ({
    kind,
    x: Math.round(item.x),
    y: Math.round(item.y),
    width: Math.round(item.width),
    height: Math.round(item.height),
    z: Z_BASE[kind] + n,
    tabOrder: n * 1000
  }));

  return { boxes, diagnostics, canvas };
}

function saveLive() {
  return {
    theme: state.activeTheme,
    slicerColumnWidth: state.SLICER_COLUMN_WIDTH,
    slicerRowHeight: state.SLICER_ROW_HEIGHT,
    slicerColumnFill: state.slicerColumnFill,
    maxSlicers: state.MAX_SLICERS,
    maxKpis: state.MAX_KPIS,
    slicers: state.slicers,
    kpiBands: state.kpiBands,
    kpiBandHeights: state.kpiBandHeights,
    chartRows: state.chartRows,
    warnings: state.warnings
  };
}

// Same order as loadSnapshot(): applyTheme() resets the sizes and limits, so
// they go back after it. Every value was valid under this theme, so the
// setters' clamping leaves them as they were.
function restoreLive(live) {
  state.setKpiBands({});
  state.applyTheme(live.theme);
  state.setSlicerColumnWidth(live.slicerColumnWidth);
  state.setSlicerRowHeight(live.slicerRowHeight);
  state.setSlicerColumnFill(live.slicerColumnFill);
  state.setMaxSlicers(live.maxSlicers);
  state.setMaxKpis(live.maxKpis);
  state.setSlicers(live.slicers);
  state.setKpiBands(live.kpiBands);
  state.setKpiBandHeights(live.kpiBandHeights);
  state.setChartRows(live.chartRows);
  state.setWarnings(live.warnings);
}
