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
  const vertical = codes.has("slicer.secondRowOverflow") || [...codes].some(c => c.startsWith("content."));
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

/** Shows a refused action: one error toast, and a pulse on what blocked it. */
export function refuse(message, blockers = []) {
  addWarning(message, "error");
  renderWarnings();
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
