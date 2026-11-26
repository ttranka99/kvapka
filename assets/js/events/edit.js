// assets/js/events/edit.js
//
// What every handler shares: how a refusal is shown, which locked cards are
// pointed at, and the solved size an element or container has right now.
// The handlers themselves are ops (model/ops.js) run through state.tryEdit,
// which reflows the result and asks the engine whether it fits.

import * as state from "../state/state.js";
import { locate } from "../state/ids.js";
import { addWarning, renderWarnings } from "../ui/warnings.js";
import { flashAll } from "../ui/motion.js";
import { t } from "../i18n/i18n.js";
import * as ops from "../model/ops.js";
import { reflow, bandLimits } from "../model/reflow.js";
import { capProblem } from "../dnd/project.js";
import { bandName } from "../layout/engine/diagnostics.js";

/** Whether `holder` (an element or container) is locked on `axis` with a size. */
export function isLocked(holder, axis) {
  return !!(holder && Array.isArray(holder.lock) && holder.lock.includes(axis) && Number.isFinite(holder.size?.[axis]));
}

/** The element ids under a content node (an id or a container). */
export function elementsUnder(node) {
  if (typeof node === "string") return [node];
  if (!node || typeof node !== "object") return [];
  return (node.children || []).flatMap(elementsUnder);
}

const idOf = node => (typeof node === "string" ? node : node.id);

/**
 * The cards that block a change in container `parent` among the children
 * with ids `childIds`: v1 lockedChartCardIds. A row's height lock locks
 * every card in it; an element counts if it is locked on the row's axis; a
 * col child (no card of its own) points at its locked charts.
 */
export function lockedCards(page, parent, childIds) {
  if (!parent) return [];
  const rowLocked = parent.dir === "row" && isLocked(parent, "h");
  const ids = [];
  parent.children.forEach(child => {
    if (!childIds.includes(idOf(child))) return;
    if (typeof child === "string") {
      const axis = parent.dir === "col" ? "h" : "w";
      if (rowLocked || isLocked(page.elements[child], axis)) ids.push(child);
    } else {
      elementsUnder(child).forEach(id => {
        if (rowLocked || isLocked(page.elements[id], "h") || isLocked(page.elements[id], "w")) ids.push(id);
      });
    }
  });
  return ids;
}

/**
 * The cards a refusal from the engine can point at: the ids its diagnostics
 * name, a container standing for its locked cards.
 */
export function blockersOf(diagnostics, page = state.getPage()) {
  const out = new Set();
  (diagnostics || []).forEach(d => (d.params?.ids || []).forEach(id => {
    if (page.elements[id]) out.add(id);
    else {
      const at = locate(id, page);
      if (at && at.kind === "container") {
        elementsUnder(at.ref).forEach(x => {
          const el = page.elements[x];
          if (isLocked(el, "w") || isLocked(el, "h")) out.add(x);
        });
      }
    }
  }));
  return [...out];
}

const baseCode = d => String(d.code).split(":")[0];

/**
 * The message for a slicer add refused on width: locked widths in the row
 * leave no room (null when the cause is something else). An add that opens a
 * second row that doesn't fit vertically keeps the second-row message.
 */
export function slicerWidthMessage(diagnostics, opensSecondRow) {
  const codes = new Set((diagnostics || []).map(baseCode));
  const vertical = codes.has("band.rowOverflow") || [...codes].some(c => c.startsWith("content."));
  if (opensSecondRow && vertical) return null;
  if (codes.has("slicer.manualWidthSum")) return t("warnings.slicer.manualWidthSum");
  if (codes.has("slicer.tightFit")) return t("warnings.slicer.tightFit");
  return null;
}

/** The engine's own message for a KPI add refused on width (locked widths), or null. */
export function kpiWidthMessage(diagnostics) {
  const d = (diagnostics || []).find(x => /^kpi\.row[12](ManualWidthSum|Overflow)$/.test(baseCode(x)));
  return d ? d.message : null;
}

/**
 * The text for a KPI add the engine refused when no width message applies
 * (an add that opens a row the page has no height for is worded by tryAdd):
 * the row limit when the band has all its rows, else the generic no-fit.
 */
export function kpiNoFitText(page, theme, bandId) {
  const rows = page.zones?.[bandId]?.rows?.length ?? 0;
  const lim = bandLimits(page, theme, bandId);
  if (lim && rows >= lim.maxRows) return t("dnd.deny.bandMaxRows", { name: bandName(theme, bandId), max: lim.maxRows });
  return t("dnd.deny.noFit");
}

const rowsDrawn = (page, zoneKey) => (page.zones?.[zoneKey]?.rows || []).filter(r => r.length).length;

// The last refusal toast and when it was raised: the same refusal clicked again
// in a row is one toast, not one per click (addWarning alone brings a toast
// back from the bell's panel once its 5 s are up).
let lastRefusal = { message: null, at: 0 };
const REFUSAL_REPEAT_MS = 8000;

/** Shows a refused action: one error toast, and a pulse on what blocked it. */
export function refuse(message, blockers = []) {
  const now = Date.now();
  const repeat = lastRefusal.message === message && now - lastRefusal.at < REFUSAL_REPEAT_MS;
  if (!repeat) {
    addWarning(message, "error");
    renderWarnings();
    lastRefusal = { message, at: now };
  }
  flashAll(blockers);
}

/** The first blocking message of a refused edit (when there is no message of today's to use). */
export function firstMessage(result, fallback) {
  return result?.diagnostics?.[0]?.message ?? fallback;
}

/** The solved rect of an element or container: { x, y, w, h }, or null. */
export function rectOf(id, layout = state.getLayout()) {
  return layout.boxes.get(id) ?? layout.containers.get(id) ?? null;
}

/** The solved size of `id` on `axis`, rounded to whole px as v1 stored it. */
export function sizeNow(id, axis, layout = state.getLayout()) {
  const r = rectOf(id, layout);
  if (!r) return null;
  return Math.round(axis === "w" ? r.w : r.h);
}

/** The key of the theme's slicers section (the slicer zone). */
export function slicerZoneKey() {
  return state.activeTheme.sections.find(s => s.type === "slicers")?.id ?? "slicers";
}

/** Every top-level content row on the page, in zone order. */
export function topLevelRows(page = state.getPage()) {
  return state.activeTheme.sections
    .filter(s => s.type === "charts")
    .flatMap(s => (page.zones[s.id]?.kind === "content" ? page.zones[s.id].rows : []));
}

/** A zone's rowHeight set to `h` (null: the theme default). Pure; ops has no zone op. */
export function withZoneRowHeight(page, zoneKey, h) {
  const out = JSON.parse(JSON.stringify(page));
  if (out.zones[zoneKey]) out.zones[zoneKey].rowHeight = h;
  return { page: out, lineage: {} };
}

/**
 * The size an inspector field (and the card's own lock) acts on, from the
 * element's type and container (selection kind):
 *   band     w: the element;            h: the zone's shared rowHeight
 *   column   w: none (the column's);    h: the element
 *   content  along the parent: the element; across a row: the row
 *            container; across a col: none (the col's width)
 * Returns { scope: "element" | "zone" | "container", id, axis } or null.
 */
export function sizeTarget(at, axis) {
  if (!at || at.kind !== "element") return null;
  if (at.zoneKind === "band") return axis === "w" ? { scope: "element", id: at.id, axis } : { scope: "zone", id: at.zoneKey, axis };
  if (at.zoneKind === "column") return axis === "h" ? { scope: "element", id: at.id, axis } : null;
  const along = at.parentDir === "col" ? "h" : "w";
  if (axis === along) return { scope: "element", id: at.id, axis };
  if (at.parentDir === "row") return { scope: "container", id: at.parentId, axis };
  return null;
}

// --- click adds (phase D §4) ---------------------------------------------------

/** The ops options every click add uses: the theme (append needs it) and strict depth. */
export function addOpts() {
  return { theme: state.activeTheme, strictDepth: true };
}

/**
 * The refusal text for an add's OpError, or null when it isn't a limit:
 *   maxRows  the band has all its rows (a band limited to one row: it is full)
 *   rowCap   the band's next row takes nothing
 */
export function appendRefusal(error, zoneKey = null) {
  if (!error || error.name !== "OpError") return null;
  const max = error.params?.max ?? 0;
  if (error.code === "maxRows") {
    return max <= 1 && zoneKey ? t("dnd.deny.bandFull", { name: bandName(state.activeTheme, zoneKey) }) : (zoneKey ? t("dnd.deny.bandMaxRows", { name: bandName(state.activeTheme, zoneKey), max }) : t("dnd.deny.maxRows", { max }));
  }
  if (error.code === "rowCap") return t("dnd.deny.rowCap", { max });
  return null;
}

/**
 * A click add of a 'type' element at ops 'target' (an append, a slot in a
 * band row, a new band row) in zone 'zoneKey'. The band's limits are checked
 * before the engine: a row past its cap or a band past its row limit is
 * refused with that reason. Returns tryEdit's result plus 'message' (the
 * refusal text when the limits refused it, or when a new band row leaves the
 * charts no height, as a drop says it; else null: an engine refusal is left
 * to the caller, which knows today's messages).
 */
export function tryAdd(type, target, zoneKey) {
  const page = state.getPage();
  let result;
  try {
    result = ops.insert(page, { type }, target, addOpts());
  } catch (error) {
    if (!error || error.name !== "OpError") throw error;
    return { ok: false, diagnostics: [], error, message: appendRefusal(error, zoneKey) ?? t("dnd.deny.noFit") };
  }
  let grows = false;
  if (zoneKey) {
    const next = reflow(result.page, state.activeTheme).page;
    const cap = capProblem(next, state.activeTheme, zoneKey, page);
    if (cap) return { ok: false, diagnostics: [], message: t(cap.key, cap.params) };
    grows = rowsDrawn(next, zoneKey) > rowsDrawn(page, zoneKey);
  }
  const r = state.tryEdit(() => result);
  const height = !r.ok && grows && (r.diagnostics || []).some(d => /^content\.(squeezed|tooTall)$/.test(baseCode(d)));
  return { ...r, message: height ? t("dnd.deny.bandRowHeight", { name: bandName(state.activeTheme, zoneKey) }) : null };
}

/** The ops target that puts a new card right after band element 'id', in its own row. */
export function afterInRow(at) {
  return { zone: at.zoneKey, row: at.row, index: at.index + 1 };
}

/** The ops target of a new row below band zone 'zoneKey''s last row. */
export function newBandRow(page, zoneKey) {
  const rows = (page.zones[zoneKey]?.rows || []).filter(r => r.length);
  return { zone: zoneKey, row: rows.length, index: 0 };
}
