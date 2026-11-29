// assets/js/layout/engine/diagnostics.js
//
// The engine's diagnostic codes and messages. A1's codes keep today's
// messages and their active/inactive semantics (layout/diagnostics.js: every
// check reports, the last report per code wins). The engine adds a few
// fit-only codes (content.*, band.*) for what today's add/resize handlers
// check before they act (v1 chartRowsFit, rowFitsMin, slicerColumnFits). Those
// never reached the warning list, so pageBoxes() leaves them out.

import { t } from "../../i18n/i18n.js";

export const MSG = {
  slicer: {
    columnOverflow: () => t("warnings.slicer.columnOverflow"),
    manualWidthSum: () => t("warnings.slicer.manualWidthSum"),
    tightFit: () => t("warnings.slicer.tightFit")
  },
  kpi: {
    // A KPI band's messages take the band's tag (see kpiBandTag),
    // so each band has its own text and its own code.
    row1ManualWidthSum: tag => () => t("warnings.kpi.row1ManualWidthSum") + tag,
    row1Overflow: tag => () => t("warnings.kpi.row1Overflow") + tag,
    row2ManualWidthSum: tag => () => t("warnings.kpi.row2ManualWidthSum") + tag
  },
  // Fit-only texts, each with its own key and params.
  content: {
    squeezed: p => () => t("diagnostics.content.squeezed", p),
    tooTall: p => () => t(p.bands ? "diagnostics.content.tooTallBands" : "diagnostics.content.tooTall", p),
    tooWide: p => () => t("diagnostics.content.tooWide", p)
  },
  band: {
    tooNarrow: p => () => t("diagnostics.band.tooNarrow", p),
    itemTooNarrow: p => () => t("diagnostics.band.itemTooNarrow", p),
    spanNoFit: p => () => t("diagnostics.band.spanNoFit", p),
    // Decision F3: one cap for every row. These name the band and the row, and
    // reach the warning list (they replace the slicer and KPI count warnings
    // and the second-row ones); a drop maps them to its own reasons
    // (dnd.deny.rowCap) from params. Rows are unlimited (decision G4).
    rowCap: p => () => t("diagnostics.band.rowCap", { band: p.name, row: p.row, count: p.count, max: p.max }),
    rowFull: p => () => t("diagnostics.band.rowFull", { band: p.name, row: p.row, max: p.max }),
    rowOverflow: p => () => t("diagnostics.band.rowOverflow", { band: p.name, row: p.row })
  }
};

/**
 * Pushes one checked condition ({ code, severity, message, active }), plus
 * `params` (sizes, ids) so a drag can explain a denial without re-deriving
 * them. An inactive condition carries its message too: the warning list clears a
 * condition by its message (ui/warnings.js syncLayoutDiagnostics).
 */
export function report(diag, active, code, severity, message, params) {
  if (!diag) return;
  diag.push({ code, severity, message: message(), active: !!active, ...(params ? { params } : {}) });
}

// Conditions that make a page not fit: what today refuses an add or a resize
// for, or renders nothing for. fits() is false while any of them is active.
const BLOCKING = new Set([
  "slicer.columnOverflow", "slicer.manualWidthSum", "slicer.tightFit",
  "kpi.row1ManualWidthSum", "kpi.row1Overflow", "kpi.row2ManualWidthSum",
  "content.squeezed", "content.tooTall", "content.tooWide",
  "band.tooNarrow", "band.itemTooNarrow", "band.spanNoFit", "band.rowCap", "band.rowOverflow"
]);

// The band codes that reach the warning list: the per-row limits and a later
// row too wide (decision F3). The other band.* codes are fit-only.
const SHOWN = new Set(["band.rowCap", "band.rowFull", "band.rowOverflow"]);

/**
 * " Affects: KPI band 2." for a KPI band when the theme has more than one, so
 * two bands never share a message (the warning list clears a condition by its
 * text). A theme with one KPI band gets "", which keeps its text as it was.
 */
export function kpiBandTag(theme, zoneKey) {
  const kpis = ((theme && theme.sections) || []).filter(s => s.type === "kpi");
  return kpis.length > 1 ? " " + t("warnings.affects", { band: bandName(theme, zoneKey) }) : "";
}

/**
 * A band's name for people: "Slicer band", "KPI band" or "KPI band 2" (the
 * ordinal counts KPI bands in theme order). A charts section reads "charts"
 * or "charts 2" the same way (the header's Position list names it). Zone ids
 * like kpi-2 are internal and must not reach a message.
 */
export function bandName(theme, zoneKey) {
  const sections = (theme && theme.sections) || [];
  const section = sections.find(s => s.id === zoneKey);
  if (!section) return String(zoneKey ?? "");
  if (section.type === "slicers") return t("band.name.slicers");
  if (section.type === "charts") {
    const charts = sections.filter(s => s.type === "charts");
    return charts.length > 1 ? t("band.name.chartsN", { n: charts.indexOf(section) + 1 }) : t("band.name.charts");
  }
  if (section.type !== "kpi") return String(zoneKey);
  const kpis = sections.filter(s => s.type === "kpi");
  return kpis.length > 1 ? t("band.name.kpiN", { n: kpis.indexOf(section) + 1 }) : t("band.name.kpi");
}

const baseCode = code => code.split(":")[0];

export const isBlocking = code => BLOCKING.has(baseCode(code));

/** A code only the engine reports (not one of the warning list's). */
export const isEngineOnly = code => /^(content|band)\./.test(code) && !SHOWN.has(baseCode(code));
