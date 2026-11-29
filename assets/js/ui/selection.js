import * as state from "../state/state.js";
import { addWarning, renderWarnings } from "./warnings.js";
import { icon } from "./icon.js";
import { t, onLocaleChange } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { chartKindOf, kindNumbers } from "../model/ops.js";
import { cardEl } from "./motion.js";
import { sizeTarget } from "../events/edit.js";
import { seededSample } from "../visuals/sampleData.js";
import { bandName } from "../layout/engine/diagnostics.js";
import { setToggleValue } from "./toggle.js";

// The Element card's "Sample data" fields (visual mode): which sample key each
// edits, and for which element type. The Shuffle button shows for every type.
export const SAMPLE_FIELDS = [
  { id: "input-sample-xtitle", key: "xTitle", type: "chart" },
  { id: "input-sample-ytitle", key: "yTitle", type: "chart" },
  { id: "input-sample-label", key: "label", type: "kpi" }
];

// Wraps a change to the card's rows so the card eases to its new height
// (leftPanel.js animateCardChange; app.js injects it, this module can't import the panel).
let animateChange = mutate => mutate();
export const animateCardRows = mutate => animateChange(mutate);
export function setCardAnimator(fn) { animateChange = typeof fn === "function" ? fn : (mutate => mutate()); }

// Fills the group for the selected element: what the user typed, and the
// default as the placeholder. A field being typed in is left alone.
function fillSampleFields(info) {
  const group = document.getElementById("sel-sample");
  if (!group) return;
  const user = info?.id ? state.getPage().elements[info.id]?.props?.sample : null;
  const seeded = info?.id ? seededSample(info.type, info.id, null) : null;
  const rowsHidden = () => SAMPLE_FIELDS.map(({ id }) => document.getElementById(id)?.closest(".sel-row")?.classList.contains("hidden"));
  const apply = () => {
    group.classList.toggle("hidden", !seeded);
    if (!seeded) return;
    SAMPLE_FIELDS.forEach(({ id, type }) => {
      document.getElementById(id)?.closest(".sel-row")?.classList.toggle("hidden", type !== info.type);
    });
  };
  const wanted = SAMPLE_FIELDS.map(({ type }) => !!seeded && type !== info?.type);
  const changed = group.classList.contains("hidden") !== !seeded || (seeded && wanted.some((h, i) => h !== rowsHidden()[i]));
  if (changed) animateChange(apply); else apply();
  if (!seeded) return;
  SAMPLE_FIELDS.forEach(({ id, key }) => {
    const input = document.getElementById(id);
    if (!input) return;
    if (document.activeElement === input) return;
    input.value = user?.[key] ?? "";
    input.placeholder = seeded[key] ?? "";
  });
}

// Unsaved width/height edits typed into the panel, not yet applied to app
// state. Seeded from the selected element's values on each fresh selection
// (see setSelected); only inline editing changes it after that. The spans
// always render from `pending`, so what you typed and what is shown agree.
let pending = { width: null, height: null };

// Which sizes the inspector edits comes from the element's type and its
// container (events/edit.js sizeTarget), worked out when it is selected:
// in a band a width of its own and the band's shared height; in the vertical
// column only its height; in content its size along its container, plus the
// row's height when that container is a row.
export function isAxisEditable(info, axis) {
  return !!info?.editable?.[axis];
}
const isWidthEditable = info => isAxisEditable(info, "w");
const isHeightEditable = info => isAxisEditable(info, "h");

// The Element card's type name for an element type; a chart's is its kind's
// ("Pie chart", as on its canvas card). An unknown type (from a newer file)
// is named by its type string.
function typeLabel(type, kind) {
  if (type === "slicer") return t("selection.kind.slicer");
  if (type === "kpi") return t("selection.kind.kpi");
  if (type === "chart") return kind ? t("library.chart." + kind) : t("selection.kind.chart");
  return t("selection.kind.unknown", { type });
}

/**
 * The selection record of element `id` from the solved layout as it is now:
 * { kind, type, id, zoneKey, zoneKind, labelType, labelIndex, x, y, width,
 * height, editable: { w, h } }, or null if it isn't on the page. `kind` is
 * the element type ("title" is the header, which isn't an element).
 */
export function selectionFor(id) {
  const at = locate(id);
  if (!at || at.kind !== "element") return null;
  const box = state.getLayout().boxes.get(id);
  if (!box) return null;
  return {
    kind: at.type,
    type: at.type,
    id,
    zoneKey: at.zoneKey,
    zoneKind: at.zoneKind,
    labelType: typeLabel(at.type, chartKindOf(state.getPage(), id)),
    // Reading order across the page, as on the card (decision 11).
    labelIndex: kindNumbers(state.getPage(), state.activeTheme).get(id),
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.w),
    height: Math.round(box.h),
    editable: { w: !!sizeTarget(at, "w"), h: !!sizeTarget(at, "h") }
  };
}

/**
 * The header's selection record (kind "title", no id) from the solved layout
 * as it is now: its rect, both sizes typed (HD-2), and no lock.
 */
export function headerSelection() {
  const h = state.getLayout().layout.header;
  return {
    kind: "title",
    labelType: t("selection.kind.header"),
    x: Math.round(h.x),
    y: Math.round(h.y),
    width: Math.round(h.w),
    height: Math.round(h.h),
    id: null,
    editable: { w: !!sizeTarget({ kind: "title" }, "w"), h: !!sizeTarget({ kind: "title" }, "h") }
  };
}

/** The header's align on `page`: its override, else the theme's. */
export function headerAlignOf(page = state.getPage()) {
  return page?.settings?.header?.align ?? state.activeTheme.titleAlign ?? "left";
}

// The bands a header may sit above (HD2), in the walked order.
const PLACEABLE = new Set(["slicers", "kpi", "charts"]);

/**
 * The header's Position choices from `sectionOrder` (the walked order, with
 * the page's header move applied): Top, "Above <band>" for each band after
 * the first, Bottom. Each value is what settings.header.before takes: Top is
 * the first band's id, Bottom is "end". [{ value, label }].
 */
export function headerPositions(sectionOrder, theme = state.activeTheme) {
  const bands = (sectionOrder || []).filter(s => PLACEABLE.has(s.type) && s.id);
  if (!bands.length) return [];
  return [
    { value: bands[0].id, label: t("header.position.top") },
    ...bands.slice(1).map(s => ({ value: s.id, label: t("header.position.before", { name: bandName(theme, s.id) }) })),
    { value: "end", label: t("header.position.bottom") }
  ];
}

/** Where the header sits in `sectionOrder`, as a headerPositions() value. */
export function headerPositionOf(sectionOrder) {
  const order = sectionOrder || [];
  const ti = order.findIndex(s => s.type === "title");
  const next = order.slice(ti + 1).find(s => PLACEABLE.has(s.type) && s.id);
  return next ? next.id : "end";
}

// The header's group (align, position, Follow layout) shows for the header
// only, easing the card's height like the Title row. A select being used is
// left alone.
function fillHeaderFields(info) {
  const group = document.getElementById("sel-header");
  if (!group) return;
  const isHeader = info?.kind === "title";
  if (group.classList.contains("hidden") === isHeader) animateChange(() => group.classList.toggle("hidden", !isHeader));
  if (!isHeader) return;
  const page = state.getPage();
  const order = state.getLayout().layout.sectionOrder;
  const align = group.querySelector(".header-align");
  if (align) setToggleValue(align, headerAlignOf(page));
  const select = document.getElementById("input-header-position");
  if (select && document.activeElement !== select) {
    const options = headerPositions(order);
    const key = options.map(o => o.value + "=" + o.label).join("|");
    if (select.dataset.options !== key) {
      select.replaceChildren(...options.map(o => {
        const opt = document.createElement("option");
        opt.value = o.value;
        opt.textContent = o.label;
        return opt;
      }));
      select.dataset.options = key;
    }
    select.value = headerPositionOf(order);
  }
  const reset = document.getElementById("btn-header-reset");
  if (reset) reset.disabled = !page.settings?.header;
}

/** Selects element `id` as a click on its card does. */
export function selectElement(id, opts) {
  const info = selectionFor(id);
  if (info) setSelected(info, opts);
}

/**
 * Re-reads the selected element after a change (a drag tick, an Apply).
 * preservePending keeps what is typed in the fields.
 */
export function refreshSelection(preservePending = false) {
  if (state.selectedElement?.kind === "title") {
    setSelected(headerSelection(), { preservePending });
    return;
  }
  const id = state.selectedElement?.id;
  if (!id) return;
  const info = selectionFor(id);
  if (info) setSelected(info, { preservePending });
  else setSelected(null);
}

export function getPendingWidth() {
  return pending.width;
}

export function getPendingHeight() {
  return pending.height;
}

// Enables/disables the single Apply button. Dirty (enabled, red; see
// button:disabled in style.css) means at least one editable field of the
// current kind differs from its last-applied value.
function updateApplyButtonState() {
  syncApplyButton();
  syncElementSub();
}

// The Element card's subtitle: the size the fields show, so a typed size that
// isn't applied yet reads as typed.
function syncElementSub() {
  const sub = document.getElementById("lp-sub");
  const info = state.selectedElement;
  // Only while the Element card is the one showing (ui/leftPanel.js marks it).
  if (!sub || !info || document.getElementById("lp-card")?.dataset.kind !== "element") return;
  const text = t("card.sub.element", {
    w: document.getElementById("sel-width").textContent,
    h: document.getElementById("sel-height").textContent
  });
  if (sub.textContent !== text) sub.textContent = text;
}

// The panel and the camera follow the selection through this event, not an
// import. Only a change of the selected element counts; a refresh of the same
// one (a drag tick, an Apply) doesn't. `kind` tells the header, which has no
// id, from nothing.
let announcedId = null;
let announcedKind = null;
function announceSelection(info) {
  const id = info?.id ?? null;
  const kind = info?.kind ?? null;
  if (id === announcedId && kind === announcedKind) return;
  announcedId = id;
  announcedKind = kind;
  if (typeof CustomEvent === "undefined" || typeof document?.dispatchEvent !== "function") return;
  document.dispatchEvent(new CustomEvent("kvapka:selection", { detail: { id, kind } }));
}

function syncApplyButton() {
  const applyBtn = document.getElementById("apply-selection");
  const info = state.selectedElement;

  const setHidden = hide => {
    if (applyBtn.classList.contains("hidden") !== hide) animateChange(() => applyBtn.classList.toggle("hidden", hide));
  };

  if (!info) {
    setHidden(true);
    applyBtn.disabled = true;
    return;
  }

  const widthEditable = isWidthEditable(info);
  const heightEditable = isHeightEditable(info);

  if (!widthEditable && !heightEditable) {
    setHidden(true);
    applyBtn.disabled = true;
    return;
  }

  setHidden(false);

  const dirty =
    (widthEditable && pending.width !== info.width) ||
    (heightEditable && pending.height !== info.height);

  applyBtn.disabled = !dirty;
}

// A successful copy swaps a check mark (icon("check")) into the button. That
// is the only confirmation, so no notification is raised.
const COPY_SUCCESS_MS = 1200;

// Wires the copy buttons next to the X/Y/width/height rows. The panel is
// never rebuilt (unlike #canvas), so this runs once at startup.
export function initSelectionCopyButtons() {
  document.querySelectorAll(".copy-btn[data-copy-target]").forEach(btn => {
    const originalHTML = btn.innerHTML;
    let revertTimer = null;

    btn.addEventListener("click", async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target) return;

      // The value spans only ever hold the bare number (the "px" suffix is
      // separate literal text in the markup), so textContent is already
      // exactly what should land on the clipboard.
      const value = target.textContent.trim();
      try {
        await navigator.clipboard.writeText(value);
        clearTimeout(revertTimer);
        btn.innerHTML = icon("check");
        btn.classList.add("copy-btn-success");
        revertTimer = setTimeout(() => {
          btn.innerHTML = originalHTML;
          btn.classList.remove("copy-btn-success");
        }, COPY_SUCCESS_MS);
      } catch {
        addWarning(t("warnings.copyFailed"), "error");
        renderWarnings();
      }
    });
  });
}

// Wires editing for the width/height rows: a double-click on the number, or
// a click on its pencil, swaps it for a focused number input. Blur or Enter
// commits into `pending` (nothing is written to app state here), Escape
// cancels. Invalid input raises a toast.
export function initSelectionInlineEditing() {
  const fields = [
    { key: "width", wrapperId: "edit-width-wrapper", pencilId: "edit-width-pencil", spanId: "sel-width", inputId: "input-width", isEditable: isWidthEditable },
    { key: "height", wrapperId: "edit-height-wrapper", pencilId: "edit-height-pencil", spanId: "sel-height", inputId: "input-height", isEditable: isHeightEditable }
  ];

  fields.forEach(({ key, wrapperId, pencilId, spanId, inputId, isEditable }) => {
    const wrapper = document.getElementById(wrapperId);
    const pencil = document.getElementById(pencilId);
    const span = document.getElementById(spanId);
    const input = document.getElementById(inputId);

    function beginEdit() {
      const info = state.selectedElement;
      if (!info || !isEditable(info)) return;

      input.value = pending[key];
      // The header's width: an empty field is the full width (HD-2).
      input.placeholder = info.kind === "title" && key === "width" ? t("header.fullWidth") : "";
      // .editable-value sets `display` with a specificity/order that beats
      // .hidden, so hide it with an inline style. The pencil uses visibility,
      // not display, to keep its box and .push-right margin, or the copy
      // button would jump left (see .edit-pencil-btn in style.css).
      wrapper.style.display = "none";
      pencil.style.visibility = "hidden";
      input.classList.remove("hidden");
      input.focus();
      input.select();
    }

    wrapper.addEventListener("dblclick", beginEdit);
    pencil.addEventListener("click", beginEdit);

    function commit() {
      if (input.classList.contains("hidden")) return;

      const raw = input.value.trim();
      const val = parseInt(raw, 10);

      if (raw === "" && key === "width" && state.selectedElement?.kind === "title") {
        // No width: the header takes the full usable width again.
        pending[key] = state.USABLE_WIDTH;
      } else if (raw === "" || isNaN(val)) {
        addWarning(t("warnings.size.invalidNumber"), "error");
        renderWarnings();
        // Revert only this field to the last-applied size, not the other
        // field's pending edit.
        const info = state.selectedElement;
        if (info) pending[key] = info[key];
      } else {
        pending[key] = val;
      }

      span.textContent = pending[key];
      input.classList.add("hidden");
      wrapper.style.display = "";
      // The field may have become non-editable mid-edit (a click on a
      // read-only element), so don't just un-hide the pencil.
      pencil.style.visibility = isEditable(state.selectedElement) ? "" : "hidden";
      updateApplyButtonState();
    }

    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        input.blur();
      } else if (e.key === "Escape") {
        input.value = pending[key];
        input.blur();
      }
    });
  });
}

// The inspector's nodes are static markup, so they are kept between calls
// (setSelected runs on every click and arrow key) and looked up again only if
// the markup was replaced.
let inspector = null;
function inspectorEls() {
  const byId = id => document.getElementById(id);
  const first = byId("sel-type");
  if (inspector && inspector.selTypeEl === first) return inspector;
  inspector = {
    selTypeEl: first,
    selIndexEl: byId("sel-index"),
    selXEl: byId("sel-x"),
    selYEl: byId("sel-y"),
    selWidthEl: byId("sel-width"),
    selHeightEl: byId("sel-height"),
    editWidthWrapperEl: byId("edit-width-wrapper"),
    editHeightWrapperEl: byId("edit-height-wrapper"),
    editWidthPencilEl: byId("edit-width-pencil"),
    editHeightPencilEl: byId("edit-height-pencil"),
    inputWidthEl: byId("input-width"),
    inputHeightEl: byId("input-height"),
    titleRowEl: byId("sel-row-title"),
    inputTitleEl: byId("input-title")
  };
  return inspector;
}

// opts.preservePending: refresh the panel's geometry (after a drag tick or an
// Apply attempt) without resetting `pending`, so a field that failed
// validation keeps the attempted value. A new selection (the default) resets
// `pending` to the element's confirmed values.
export function setSelected(info, opts = {}) {
  const { preservePending = false } = opts;

  state.setSelectedElement(info);

  if (!info) {
    pending = { width: null, height: null };
    fillHeaderFields(null);
    document.querySelectorAll(".canvas-element").forEach(el => el.classList.remove("selected"));
    updateApplyButtonState();
    announceSelection(null);
    return;
  }

  const {
    selTypeEl, selIndexEl, selXEl, selYEl, selWidthEl, selHeightEl,
    editWidthWrapperEl, editHeightWrapperEl, editWidthPencilEl, editHeightPencilEl,
    inputWidthEl, inputHeightEl, titleRowEl, inputTitleEl
  } = inspectorEls();
  // The Title field is for elements only (the report header has no id). Not
  // while it is being typed in: a re-read must not drop the caret.
  if (titleRowEl.classList.contains("hidden") === !!info.id) animateChange(() => titleRowEl.classList.toggle("hidden", !info.id));
  if (info.id && document.activeElement !== inputTitleEl) {
    inputTitleEl.value = state.getPage().elements[info.id]?.props?.title || "";
    inputTitleEl.placeholder = selectedCard(info)?._parts?.auto || t("selection.titlePlaceholder");
  }
  fillSampleFields(info);
  fillHeaderFields(info);
  selTypeEl.textContent = info.labelType;
  // The header has no reading number, so it shows none (not a "-").
  selIndexEl.textContent = info.labelIndex ?? (info.kind === "title" ? "" : "-");
  selXEl.textContent = info.x;
  selYEl.textContent = info.y;

  if (!preservePending) {
    pending.width = info.width;
    pending.height = info.height;
  }

  const widthEditable = isWidthEditable(info);
  const heightEditable = isHeightEditable(info);

  editWidthWrapperEl.classList.toggle("is-editable", widthEditable);
  editHeightWrapperEl.classList.toggle("is-editable", heightEditable);
  editWidthPencilEl.classList.toggle("is-editable", widthEditable);
  editHeightPencilEl.classList.toggle("is-editable", heightEditable);
  // Clear inline overrides left by a mid-edit hide, so the class toggle
  // above alone drives the pencil.
  editWidthPencilEl.style.visibility = "";
  editHeightPencilEl.style.visibility = "";
  editWidthWrapperEl.style.display = "";
  editHeightWrapperEl.style.display = "";
  inputWidthEl.classList.add("hidden");
  inputHeightEl.classList.add("hidden");

  selWidthEl.textContent = pending.width;
  selHeightEl.textContent = pending.height;

  document.querySelectorAll(".canvas-element").forEach(el => el.classList.remove("selected"));
  selectedCard(info)?.classList.add("selected");

  // The card shows before its subtitle is read (the event switches it).
  announceSelection(info);
  updateApplyButtonState();
  syncSelectionLockState();
}

/** A selection's canvas key: the element id, or "title" for the header
 *  (which isn't an element and has no id). cardEl() takes either. */
export const selectedKey = info => (info?.kind === "title" ? "title" : info?.id);

// The canvas node of a selection: the element's card, or the title bar.
export function selectedCard(info = state.selectedElement) {
  return info ? cardEl(selectedKey(info)) : null;
}

// A language switch keeps the selection. Only its type label (stored as
// finished text) needs converting.
onLocaleChange(convert => {
  const info = state.selectedElement;
  if (!info) return;
  info.labelType = convert(info.labelType);
  document.getElementById("sel-type").textContent = info.labelType;
  fillSampleFields(info);
  fillHeaderFields(info);
});

/* Marks the inspector's width/height rows with the selected card's lock. The
   card is the source of truth (renderLayout's markLocked writes data-lock),
   so this also runs after every render: a lock toggled from the card's own
   button doesn't re-select. The header has no lock (its bar carries no
   data-lock), so its rows never show one. */
export function syncSelectionLockState() {
  const info = state.selectedElement;
  const lock = selectedCard(info)?.dataset.lock;
  document.getElementById("sel-row-width")?.classList.toggle("is-locked", lock === "width" || lock === "both");
  document.getElementById("sel-row-height")?.classList.toggle("is-locked", lock === "height" || lock === "both");
}
