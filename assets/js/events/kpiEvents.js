// assets/js/events/kpiEvents.js
//
// KPI cards: add, remove, lock, in any KPI band (a theme's `kpi` section).
// Bands differ only in allowSecondRow (by convention only the header band
// has it). A KPI owns its width; its height is its band's (zone rowHeight).
// A KPI dragged into the slicer zone or content is handled there by the
// slicer and chart handlers (renderLayout roleOf).

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { renderLayout } from "../ui/renderLayout.js";
import { flash } from "../ui/motion.js";
import { t, isFrom } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { bandIds } from "../model/reflow.js";
import { bandName } from "../layout/engine/diagnostics.js";
import { isLocked, blockersOf, kpiWidthMessage, refuse, kpiNoFitText, sizeNow, tryAdd, afterInRow, newBandRow } from "./edit.js";

function sectionFor(bandId) {
  return state.activeTheme.sections.find(s => s.type === "kpi" && s.id === bandId);
}

/** The cards of KPI band `bandId`, in reading order. */
export function kpiCards(bandId, page = state.getPage()) {
  const zone = page.zones[bandId];
  return zone && zone.kind === "band" ? bandIds(zone) : [];
}

/**
 * Today's message for a KPI add the engine refused (row caps and the row
 * limit are refused before it, by edit.js tryAdd).
 */
export function kpiLimitMessage(bandId, diagnostics = []) {
  const section = sectionFor(bandId);
  // Locked widths that leave no room say so (the engine's own message).
  // A band without a second row reports it as band.tooNarrow instead.
  const width = kpiWidthMessage(diagnostics)
    ?? (diagnostics || []).find(d => String(d.code).split(":")[0] === "band.tooNarrow")?.message;
  if (width) return width;
  if (section && !section.allowSecondRow) return t("warnings.kpi.bandFull", { band: bandName(state.activeTheme, bandId) });
  return kpiNoFitText(state.getPage(), state.activeTheme, bandId);
}

// Adds a KPI to band `bandId` at ops `target`, or refuses with the reason.
function add(bandId, target) {
  if (!sectionFor(bandId)) return false;
  const r = tryAdd("kpi", target, bandId);
  if (!r.ok) {
    refuse(r.message ?? kpiLimitMessage(bandId, r.diagnostics), blockersOf(r.diagnostics));
    return false;
  }
  renderLayout();
  return true;
}

/**
 * The canvas "+" on KPI `id` in a KPI band: a new card right after it, in
 * its own row (D: rows are explicit).
 */
export function handleAddKpi(id) {
  const at = locate(id);
  if (!at || at.zoneKind !== "band") return false;
  const ok = add(at.zoneKey, afterInRow(at));
  if (!ok) renderLayout();
  return ok;
}

/** The "+" below a KPI band's last row: a new row with one card. */
export function handleAddKpiRow(bandId) {
  const ok = add(bandId, newBandRow(state.getPage(), bandId));
  if (!ok) renderLayout();
  return ok;
}

/**
 * The palette click and the band buttons: a new card in the band's last row
 * while it has room, else in a new row while the band may grow, else refused.
 */
export function handleAppendKpi(bandId) {
  return add(bandId, { zone: bandId, append: true });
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
