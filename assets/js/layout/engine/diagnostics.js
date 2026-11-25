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
    secondRowLimit: () => t("warnings.slicer.secondRowLimit"),
    maxPerRow: () => t("warnings.slicer.maxPerRow"),
    limit: () => t("warnings.slicer.limit"),
    secondRowOverflow: () => t("warnings.slicer.secondRowOverflow"),
    columnOverflow: () => t("warnings.slicer.columnOverflow"),
    manualWidthSum: () => t("warnings.slicer.manualWidthSum"),
    tightFit: () => t("warnings.slicer.tightFit")
  },
  kpi: {
    // The two-row KPI band's messages take the band's tag (see kpiBandTag),
    // so each band has its own text and its own code.
    maxPerRow: tag => () => t("warnings.kpi.maxPerRow") + tag,
    hardLimit: tag => () => t("warnings.kpi.hardLimit") + tag,
    secondRowLimit: tag => () => t("warnings.kpi.secondRowLimit") + tag,
    row1ManualWidthSum: tag => () => t("warnings.kpi.row1ManualWidthSum") + tag,
    row1Overflow: tag => () => t("warnings.kpi.row1Overflow") + tag,
    row2ManualWidthSum: tag => () => t("warnings.kpi.row2ManualWidthSum") + tag,
    row2Overflow: tag => () => t("warnings.kpi.row2Overflow") + tag,
    bandOverflow: band => () => t("warnings.kpi.bandOverflow", { band }),
    bandLimit: band => () => t("warnings.kpi.bandLimit", { band })
  },
  // Fit-only texts, each with its own key and params.
  content: {
    squeezed: p => () => t("diagnostics.content.squeezed", p),
    tooTall: p => () => t("diagnostics.content.tooTall", p),
    tooWide: p => () => t("diagnostics.content.tooWide", p)
  },
  band: {
    tooNarrow: p => () => t("diagnostics.band.tooNarrow", p),
    itemTooNarrow: p => () => t("diagnostics.band.itemTooNarrow", p),
    spanNoFit: p => () => t("diagnostics.band.spanNoFit", p),
    // Phase-D §2-3: a row past its cap, a band past its row limit. Engine-only
    // texts in the words a refused drop uses; a drop maps the codes to its own
    // reasons (dnd.deny.rowCap / extraRowCap / maxRows) from params.
    rowCap: p => () => t("dnd.deny.rowCap", { max: p.max }),
    maxRows: p => () => t("dnd.deny.bandFull", { name: p.name })
  }
};

/**
 * Pushes one checked condition, as layout/diagnostics.js report() does, plus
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
  "slicer.secondRowOverflow", "slicer.columnOverflow", "slicer.manualWidthSum",
  "slicer.limit", "slicer.tightFit",
  "kpi.hardLimit", "kpi.row1ManualWidthSum", "kpi.row1Overflow",
  "kpi.row2ManualWidthSum", "kpi.row2Overflow", "kpi.bandOverflow",
  "content.squeezed", "content.tooTall", "content.tooWide",
  "band.tooNarrow", "band.itemTooNarrow", "band.spanNoFit", "band.rowCap", "band.maxRows"
]);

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
 * ordinal counts KPI bands in theme order). Zone ids like kpi-2 are internal
 * and must not reach a message.
 */
export function bandName(theme, zoneKey) {
  const sections = (theme && theme.sections) || [];
  const section = sections.find(s => s.id === zoneKey);
  if (!section) return String(zoneKey ?? "");
  if (section.type === "slicers") return t("band.name.slicers");
  if (section.type !== "kpi") return String(zoneKey);
  const kpis = sections.filter(s => s.type === "kpi");
  return kpis.length > 1 ? t("band.name.kpiN", { n: kpis.indexOf(section) + 1 }) : t("band.name.kpi");
}

const baseCode = code => code.split(":")[0];

export const isBlocking = code => BLOCKING.has(baseCode(code));

/** A code only the engine reports (not one of today's warnings). */
export const isEngineOnly = code => /^(content|band)\./.test(code);
