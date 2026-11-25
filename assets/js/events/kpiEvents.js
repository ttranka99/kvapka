// assets/js/events/kpiEvents.js
//
// KPI cards: add, remove, lock, in any KPI band (a theme's `kpi` section).
// Bands differ only in allowSecondRow (by convention only the header band
// has it). A KPI owns its width; its height is its band's (zone rowHeight).

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { renderLayout } from "../ui/renderLayout.js";
import { flash } from "../ui/motion.js";
import { t, isFrom } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { bandIds } from "../model/reflow.js";
import { isLocked, blockersOf, kpiWidthMessage, refuse, sizeNow } from "./edit.js";

function sectionFor(bandId) {
  return state.activeTheme.sections.find(s => s.type === "kpi" && s.id === bandId);
}

/** The cards of KPI band `bandId`, in reading order. */
export function kpiCards(bandId, page = state.getPage()) {
  const zone = page.zones[bandId];
  return zone && zone.kind === "band" ? bandIds(zone) : [];
}

export function kpiBandCapacity(bandId) {
  const section = sectionFor(bandId);
  return section && section.allowSecondRow
    ? state.MAX_KPIS + state.SECOND_ROW_MAX_ITEMS
    : state.MAX_KPIS;
}

/** Today's message for a refused KPI add. */
export function kpiLimitMessage(bandId, diagnostics = []) {
  const section = sectionFor(bandId);
  // Locked widths that leave no room say so (the engine's own message).
  // A band without a second row reports it as band.tooNarrow instead.
  const width = kpiWidthMessage(diagnostics)
    ?? (diagnostics || []).find(d => String(d.code).split(":")[0] === "band.tooNarrow")?.message;
  if (width) return width;
  if (section && !section.allowSecondRow) return t("warnings.kpi.bandFull", { band: bandId });
  // Below the count cap, only the second-row fit can refuse.
  return kpiCards(bandId).length < kpiBandCapacity(bandId)
    ? t("warnings.kpi.secondRowNoFit")
    : t("warnings.kpi.limit");
}

// Adds a KPI to band `bandId` at reading-order `index`. The count cap is
// checked here: a band without a second row only warns past its cap in the
// engine, but today refuses the add.
function add(bandId, index) {
  if (!sectionFor(bandId) || kpiCards(bandId).length >= kpiBandCapacity(bandId)) {
    refuse(kpiLimitMessage(bandId));
    return false;
  }
  const r = state.tryEdit(p => ops.insert(p, { type: "kpi" }, { zone: bandId, index }));
  if (!r.ok) {
    refuse(kpiLimitMessage(bandId, r.diagnostics), blockersOf(r.diagnostics));
    return false;
  }
  renderLayout();
  return true;
}

/** The canvas "+" on KPI `id`: a new card right after it. */
export function handleAddKpi(id) {
  const at = locate(id);
  if (!at) return false;
  const index = kpiCards(at.zoneKey).indexOf(id);
  const ok = add(at.zoneKey, index + 1);
  if (!ok) renderLayout();
  return ok;
}

/** The sidebar buttons: a new card at the end of band `bandId`. */
export function handleAppendKpi(bandId) {
  return add(bandId, kpiCards(bandId).length);
}

export function handleRemoveKpi(id) {
  const at = locate(id);
  if (!at) return;
  const r = state.tryEdit(p => ops.remove(p, id));
  if (!r.ok) return;
  if (kpiCards(at.zoneKey).length < state.MAX_KPIS) {
    state.setWarnings(state.warnings.filter(w => !isFrom(w, "warnings.kpi.")));
  }
  renderLayout();
}

/**
 * Freezes (or releases) a KPI's width at the solved value, so adds and
 * removes don't redistribute it. Unlocking drops the width.
 */
export function handleToggleKpiLock(id) {
  const at = locate(id);
  if (!at) return;
  const locking = !isLocked(at.ref, "w");
  const value = locking ? sizeNow(id, "w") : null;
  if (locking && !value) return;
  const r = state.tryEdit(p => ops.setSize(p, id, "w", value, locking ? true : undefined));
  if (!r.ok) {
    refuse(r.diagnostics[0]?.message ?? t("warnings.size.widthNoFit"), blockersOf(r.diagnostics));
    return;
  }
  renderLayout();
  if (locking) flash(id);
}
