// assets/js/events/resizeEvents.js
//
// The inspector's Apply button (a typed width or height for the selected
// element) and Reset layout. Every value is projected on a candidate page
// (ops.setSize, or a band's rowHeight) and the engine's fits() decides; the
// live page changes only if it fits. What a field acts on comes from the
// element's type and container (edit.js sizeTarget).

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { minSize, typeMinWidth } from "../layout/engine/solve.js";
import { renderLayout } from "../ui/renderLayout.js";
import { flash } from "../ui/motion.js";
import { renderWarnings, addWarning } from "../ui/warnings.js";
import { snapToStep } from "../layout/sizeStep.js";
import { setSelected, getPendingWidth, getPendingHeight, refreshSelection, isAxisEditable, headerAlignOf } from "../ui/selection.js";
import { initState } from "../state/initState.js";
import { t } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import {
  lockedCards, blockersOf, refuse, sizeTarget, withZoneRowHeight, topLevelRows, slicerZoneKey
} from "./edit.js";
import { isLocked, MIN_KPI_WIDTH } from "../model/util.js";
import { rowHeightOfCard } from "../layout/engine/bands.js";
import { FIELD_BY_KEY, TITLE_ALIGNS } from "../theme/themeModel.js";
import { MIN_HEADER_WIDTH } from "./dragResize.js";
import { toggle } from "../ui/toggle.js";

const resetBtn = document.getElementById("reset-layout");
const applySelectionBtn = document.getElementById("apply-selection");

const idOf = node => (typeof node === "string" ? node : node.id);

// `id`'s unlocked siblings in `parent` lose their size on `axis` (v1: the
// other unlocked charts go back to auto when one gets a typed size).
function freeSiblings(page, parent, id, axis) {
  let out = { page, lineage: {} };
  parent.children.map(idOf).filter(x => x !== id).forEach(x => {
    const at = locate(x, out.page);
    if (at && !isLocked(at.ref, axis)) out = ops.setSize(out.page, x, axis, null);
  });
  return out;
}

// Sets `id` (a child of `parent`) to `val` on `axis`, locked, and frees its
// unlocked siblings. Refuses if every sibling is locked (nothing could give).
function applyInContainer(id, axis, val, { unlockKey, noFitKey }) {
  const page = state.getPage();
  const at = locate(id, page);
  const parent = at.parent;
  const others = parent.children.map(idOf).filter(x => x !== id);
  if (others.length > 0 && ops.axisLocks(page, id, { without: true })?.allLocked) {
    refuse(t(unlockKey), lockedCards(page, parent, others));
    return false;
  }
  const r = state.tryEdit(p => {
    const sized = ops.setSize(p, id, axis, val, true);
    return freeSiblings(sized.page, locate(parent.id, sized.page).ref, id, axis);
  });
  if (!r.ok) {
    refuse(t(noFitKey), blockersOf(r.diagnostics, page));
    return false;
  }
  state.setWarnings([]);
  return true;
}

// Validates and applies a new width for the selected element `info`.
function applyWidthValue(info, val) {
  const at = locate(info.id);
  const target = sizeTarget(at, "w");
  if (!target) return;
  // Typed values land on the same 5px grid the engine uses.
  if (!isNaN(val)) val = snapToStep(val);

  if (at.zoneKind === "content") {
    const min = Math.max(state.MIN_CHART_WIDTH, minSize(state.getPage(), state.activeTheme, info.id, "w") ?? 0);
    if (isNaN(val) || val < min) {
      addWarning(t("warnings.chart.minWidth", { min }), "error");
      renderWarnings();
      return;
    }
    if (applyInContainer(info.id, "w", val, { unlockKey: "warnings.chart.widthUnlockRow", noFitKey: "warnings.size.widthNoFit" })) renderLayout();
    return;
  }

  // A slicer or KPI in a band.
  // By zone kind, so a KPI in the slicer band needs a slicer's width.
  const minWidth = typeMinWidth(state.getPage(), state.activeTheme, info.id)
    ?? (info.type === "kpi" ? MIN_KPI_WIDTH : state.MIN_SLICER_WIDTH);
  if (isNaN(val) || val < minWidth) {
    warn2("warnings.size.minWidth", { min: minWidth });
    return;
  }
  const r = state.tryEdit(p => ops.setSize(p, info.id, "w", val, true));
  if (!r.ok) {
    refuse(t("warnings.size.widthNoFit"), blockersOf(r.diagnostics));
    return;
  }
  renderLayout();
}

function warn2(key, params) {
  addWarning(t(key, params), "error");
  renderWarnings();
}

// Validates and applies a new height for the selected element `info`.
function applyHeightValue(info, val) {
  const page = state.getPage();
  const at = locate(info.id, page);
  const target = sizeTarget(at, "h");
  if (!target) return;
  if (!isNaN(val)) val = snapToStep(val);

  // A band's shared height (every card in it, both rows). A taller band
  // takes room from the charts, so they must still fit.
  if (target.scope === "zone") {
    const isSlicer = target.id === slicerZoneKey();
    const min = isSlicer ? state.SLICER_HEIGHT : state.KPI_MIN_HEIGHT;
    // The card shows its own height; a span's covers several rows, so the
    // row height is its share (typed as-is it grew the band instead).
    if (!isNaN(val)) val = snapToStep(rowHeightOfCard(page.zones[target.id], info.id, val, state.GAP_SMALL));
    if (isNaN(val) || val < min) {
      warn2(isSlicer ? "warnings.slicer.minHeight" : "warnings.kpi.minHeight", { min });
      return;
    }
    const r = state.tryEdit(p => withZoneRowHeight(p, target.id, val), { reflow: false });
    if (!r.ok) {
      refuse(t(isSlicer ? "warnings.slicer.rowHeightNoFit" : "warnings.kpi.bandHeightNoFit"), blockersOf(r.diagnostics, page));
      return;
    }
    renderLayout();
    return;
  }

  // A slicer in the vertical column: the others share the rest.
  if (at.zoneKind === "column") {
    if (isNaN(val) || val < state.SLICER_HEIGHT) {
      warn2("warnings.slicer.minHeight", { min: state.SLICER_HEIGHT });
      return;
    }
    const r = state.tryEdit(p => ops.setSize(p, info.id, "h", val, true));
    if (!r.ok) {
      refuse(t("warnings.slicer.heightNoFit"), blockersOf(r.diagnostics, page));
      return;
    }
    renderLayout();
    return;
  }

  // A chart in a col: its own height, shared with the col's other charts.
  if (target.scope === "element") {
    const min = Math.max(state.MIN_CHART_ROW_HEIGHT, minSize(page, state.activeTheme, info.id, "h") ?? 0);
    if (isNaN(val) || val < min) {
      warn2("warnings.chart.stackMinHeight", { min });
      return;
    }
    if (applyInContainer(info.id, "h", val, { unlockKey: "warnings.chart.heightUnlockStack", noFitKey: "warnings.chart.heightNoFitRow" })) renderLayout();
    return;
  }

  // The row a chart is in.
  const row = locate(target.id, page);
  const rowMin = minSize(page, state.activeTheme, target.id, "h") ?? state.MIN_CHART_ROW_HEIGHT;
  if (isNaN(val) || val < rowMin) {
    warn2(rowMin > state.MIN_CHART_ROW_HEIGHT ? "warnings.chart.rowMinHeightStack" : "warnings.chart.rowMinHeight", { min: rowMin });
    return;
  }

  // A row nested in a col shares the col's height like a chart in a col.
  if (row.parent) {
    if (applyInContainer(target.id, "h", val, { unlockKey: "warnings.chart.heightUnlockStack", noFitKey: "warnings.chart.heightNoFitRow" })) renderLayout();
    return;
  }

  const rows = topLevelRows(page);
  const otherRows = rows.filter(r => r.id !== target.id);
  if (otherRows.length === 0) {
    warn2("warnings.chart.singleRow");
    return;
  }
  if (!otherRows.some(r => !isLocked(r, "h"))) {
    refuse(t("warnings.chart.rowUnlockOther"), otherRows.flatMap(r => lockedCards(page, r, r.children.map(idOf))));
    return;
  }
  const r = state.tryEdit(p => ops.setSize(p, target.id, "h", val, true));
  if (!r.ok) {
    refuse(t("warnings.size.heightNoFit"), blockersOf(r.diagnostics, page));
    return;
  }
  state.setWarnings([]);
  renderLayout();
}

// --- the header (HD-2) -------------------------------------------------------
// Every header edit is one ops.setHeader() through tryEdit, so a header that
// would break the page is refused (D1) and each edit is one undo step.

// Applies `patch` to the page's header; a refusal says `key` and flashes
// the locked cards in the way. True if the page changed.
function editHeader(patch, key = "warnings.header.noFit") {
  const page = state.getPage();
  const r = state.tryEdit(p => ops.setHeader(p, patch));
  if (!r.ok) {
    refuse(t(key), blockersOf(r.diagnostics, page));
    refreshSelection(true);
    return false;
  }
  // The render re-reads the header selection (renderLayout's selection follow).
  renderLayout();
  return true;
}

// The typed header sizes: width snapped, at least MIN_HEADER_WIDTH, the full
// usable width (or more) stored as none; height snapped, in the theme field's
// bounds. Both go in one edit.
function applyHeaderSize(info, widthDirty, heightDirty) {
  const patch = {};
  if (widthDirty) {
    const w = snapToStep(getPendingWidth());
    if (isNaN(w) || w < MIN_HEADER_WIDTH) {
      warn2("warnings.size.minWidth", { min: MIN_HEADER_WIDTH });
      return;
    }
    patch.width = w >= state.USABLE_WIDTH ? null : w;
  }
  if (heightDirty) {
    const { min, max } = FIELD_BY_KEY.titleHeight;
    const h = snapToStep(getPendingHeight());
    if (isNaN(h) || h < min || h > max) {
      warn2("warnings.header.heightRange", { min, max });
      return;
    }
    patch.height = h;
  }
  editHeader(patch, heightDirty ? "warnings.size.heightNoFit" : "warnings.size.widthNoFit");
}

// The Element card's header rows (index.html #sel-header): the align toggle
// is built here, the position select and Follow layout are static markup.
// ui/selection.js fills them on every selection refresh.
function initHeaderControls() {
  const row = document.getElementById("sel-row-header-align");
  if (row) {
    const group = toggle("header-align", TITLE_ALIGNS.map(v => [v, t("header.align." + v)]), v => { if (v !== headerAlignOf()) editHeader({ align: v }); });
    // Labels follow a language switch (i18n.js fills data-i18n).
    group.querySelectorAll(".theme-toggle__option").forEach(b => { b.dataset.i18n = "header.align." + b.dataset.value; });
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", t("header.align"));
    group.dataset.i18nAriaLabel = "header.align";
    row.appendChild(group);
  }
  document.getElementById("input-header-position")?.addEventListener("change", e => {
    editHeader({ before: e.target.value });
  });
  document.getElementById("btn-header-reset")?.addEventListener("click", () => editHeader(null));
}

// Apply: one button that applies whichever of width/height changed.
function handleApplySelection() {
  const info = state.selectedElement;
  if (info?.kind === "title") {
    const widthDirty = getPendingWidth() !== info.width;
    const heightDirty = getPendingHeight() !== info.height;
    if (widthDirty || heightDirty) applyHeaderSize(info, widthDirty, heightDirty);
    return;
  }
  if (!info || !info.id) return;

  const widthDirty = isAxisEditable(info, "w") && getPendingWidth() !== info.width;
  const heightDirty = isAxisEditable(info, "h") && getPendingHeight() !== info.height;
  if (!widthDirty && !heightDirty) return;

  if (widthDirty) applyWidthValue(info, getPendingWidth());
  if (heightDirty) applyHeightValue(state.selectedElement ?? info, getPendingHeight());

  // Fields still pending (one that was refused) keep the typed value.
  refreshSelection(true);
  // Only if a value landed (a refused one warns instead): the card is now
  // locked to it.
  const now = state.selectedElement;
  if (now && (now.width !== info.width || now.height !== info.height)) flash(info.id);
}

// Reset layout: the page a new one starts with, for the same theme.
function handleResetLayout() {
  state.setWarnings([]);
  renderWarnings();
  initState({ keepKpis: true });
  renderLayout();
  setSelected(null);
}

export function initResizeEvents() {
  applySelectionBtn.addEventListener("click", handleApplySelection);
  resetBtn.addEventListener("click", handleResetLayout);
  initHeaderControls();
}
