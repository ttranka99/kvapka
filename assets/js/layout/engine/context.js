// assets/js/layout/engine/context.js
//
// Everything the engine reads from a theme and a page's settings, gathered
// once per solve. This replaces the constants state.applyTheme() and
// loadSnapshot() project onto state.js, so the engine never reads `state`.

import { normalizeTheme, isVerticalPlacement, sideOfPlacement, FIELD_BY_KEY } from "../../theme/themeModel.js";
import { snapToStepOf, distributeInStepsOf } from "../sizeStep.js";
import { MIN_KPI_WIDTH, clampCount } from "../../model/util.js";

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

// A page's header overrides (decision HD5): `settings.header` { height, width,
// align, before }, each null or missing for "the theme's". The result is the
// theme the whole solve reads, so nothing downstream knows about overrides.
// No override returns `t` itself (identity, and so the goldens, unchanged);
// otherwise one derived theme per normalized theme and override set, kept
// like `normalized` above, since a drag solves every frame.
const HEADER_KEYS = ["height", "width", "align", "before"];
const withHeaderMemo = new WeakMap();
export function withHeader(t, header) {
  const given = v => v !== null && v !== undefined;
  if (!header || typeof header !== "object" || !HEADER_KEYS.some(k => given(header[k]))) return t;
  const key = JSON.stringify(HEADER_KEYS.map(k => (given(header[k]) ? header[k] : null)));
  let byKey = withHeaderMemo.get(t);
  if (!byKey) withHeaderMemo.set(t, (byKey = new Map()));
  let out = byKey.get(key);
  if (!out) byKey.set(key, (out = deriveHeader(t, header, given)));
  return out;
}

// A size from an override: on the theme's grid, within the field's bounds.
function headerSize(t, fieldKey, v) {
  const f = FIELD_BY_KEY[fieldKey];
  return Math.min(f.max, Math.max(f.min, snapToStepOf(t.step, v)));
}

function deriveHeader(t, header, given) {
  const sections = t.sections.slice();
  const { before } = header;
  if (given(before)) {
    const ti = sections.findIndex(s => s.type === "title");
    const target = before === "end" ? sections.length : sections.findIndex(s => s.id === before);
    // An unknown id leaves the title where the theme has it.
    if (ti >= 0 && target >= 0) {
      const [title] = sections.splice(ti, 1);
      sections.splice(target > ti ? target - 1 : target, 0, title);
    }
  }
  return normalizeTheme({
    ...t,
    titleHeight: Number.isFinite(header.height) ? headerSize(t, "titleHeight", header.height) : t.titleHeight,
    titleWidth: Number.isFinite(header.width) ? headerSize(t, "titleWidth", header.width) : t.titleWidth,
    titleAlign: given(header.align) ? header.align : t.titleAlign,
    sections
  });
}

// The theme's per-row cap (model/util.js clampCount, as state.js uses it).
const perRow = (t, v) => clampCount(v, t.minPerRow, t.maxPerRow);

/** The solve context for `page` under `theme`. */
export function makeContext(page, theme) {
  const settings = page.settings || {};
  const t = withHeader(normalizedTheme(theme), settings.header);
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
    elements: page.elements || {}
  };
}

// --- element helpers --------------------------------------------------

/** A size on `axis` if the node holds one, else null. */
export function sizeOf(node, axis) {
  const v = node && node.size ? node.size[axis] : undefined;
  return Number.isFinite(v) ? v : null;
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
