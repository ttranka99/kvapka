// assets/js/layout/engine/context.js
//
// Everything the engine reads from a theme and a page's settings, gathered
// once per solve. This replaces the constants state.applyTheme() and
// loadSnapshot() project onto state.js, so the engine never reads `state`.

import { normalizeTheme, isVerticalPlacement, sideOfPlacement } from "../../theme/themeModel.js";
import { snapToStepOf, distributeInStepsOf } from "../sizeStep.js";

// KPIs have no theme minimum width (state.MIN_KPI_WIDTH).
export const MIN_KPI_WIDTH = 50;

// The band row count a theme allows when it doesn't say (v1's two-row bands).
export const DEFAULT_MAX_BAND_ROWS = 2;

// normalizeTheme() is not free and a drag solves every frame with the same
// theme object, so its result is kept per object. Themes are treated as
// immutable values, as snapshots already do.
const normalized = new WeakMap();
export function normalizedTheme(theme) {
  if (theme && typeof theme === "object") {
    let t = normalized.get(theme);
    if (!t) normalized.set(theme, (t = normalizeTheme(theme)));
    return t;
  }
  return normalizeTheme(theme ?? {});
}

// state.js clampComponentsPerRow.
function perRow(t, v) {
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) return t.maxPerRow;
  return Math.min(t.maxPerRow, Math.max(t.minPerRow, n));
}

/** The solve context for `page` under `theme`. */
export function makeContext(page, theme) {
  const t = normalizedTheme(theme);
  const settings = page.settings || {};
  const maxPerRow = settings.maxPerRow || {};
  const step = t.step;
  const colWidth = Number.isFinite(settings.slicerColumnWidth) ? settings.slicerColumnWidth : t.slicerColumnWidth;
  return {
    theme: t,
    step,
    snap: v => snapToStepOf(step, v),
    distribute: (total, count, symmetric = true) => distributeInStepsOf(step, total, count, symmetric),
    gap: t.gapSmall,
    margin: t.margin,
    canvasWidth: t.canvasWidth,
    canvasHeight: t.canvasHeight,
    usableWidth: t.canvasWidth - 2 * t.margin,
    vertical: isVerticalPlacement(t.placement),
    side: sideOfPlacement(t.placement),
    // state.setSlicerColumnWidth clamps to the theme's bounds.
    columnWidth: Math.min(t.maxSlicerColumnWidth, Math.max(t.minSlicerColumnWidth, colWidth)),
    columnFill: settings.slicerColumnFill === true,
    maxSlicers: perRow(t, maxPerRow.slicers),
    maxKpis: perRow(t, maxPerRow.kpis),
    secondRowMaxItems: t.secondRowMaxItems,
    // normalizeTheme() fills theme.maxBandRows (1-4, default 2).
    maxBandRows: Number.isFinite(t.maxBandRows) ? t.maxBandRows : DEFAULT_MAX_BAND_ROWS,
    elements: page.elements || {}
  };
}

// --- element helpers --------------------------------------------------

/** A size on `axis` if the node holds one, else null. */
export function sizeOf(node, axis) {
  const v = node && node.size ? node.size[axis] : undefined;
  return Number.isFinite(v) ? v : null;
}

/** Whether `axis` is locked with a size to lock it to. */
export function isLocked(node, axis) {
  return !!(node && Array.isArray(node.lock) && node.lock.includes(axis) && sizeOf(node, axis) !== null);
}

/**
 * A type's minimum size in a zone kind. A KPI takes the rules of where it
 * lands (decision 2, phase-D §6).
 *   slicers: the slicer band: everything is slicer-like, minSlicerWidth wide,
 *            slicerHeight tall (the band's row height rules anyway).
 *   band:    a KPI band: a KPI 50 wide, kpiMinHeight tall; anything else
 *            minSlicerWidth wide.
 *   column:  the slicer column: columnWidth wide, slicerHeight tall for every
 *            type (a KPI there is slicer-like).
 *   content: a chart minChartWidth × minChartRowHeight, a KPI 50 × kpiMinHeight
 *            (decision 12); an unknown type is treated as a chart.
 */
export function typeMin(c, type, zoneKind, axis) {
  const t = c.theme;
  if (axis === "w") {
    if (zoneKind === "column") return c.columnWidth;
    if (zoneKind === "slicers") return t.minSlicerWidth;
    if (type === "kpi") return MIN_KPI_WIDTH;
    if (type === "slicer") return t.minSlicerWidth;
    return zoneKind === "content" ? t.minChartWidth : t.minSlicerWidth;
  }
  if (zoneKind === "column" || zoneKind === "slicers") return t.slicerHeight;
  if (zoneKind === "content") return type === "kpi" ? t.kpiMinHeight : t.minChartRowHeight;
  return type === "kpi" ? t.kpiMinHeight : t.slicerHeight;
}
