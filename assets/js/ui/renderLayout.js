import * as state from "../state/state.js";
import { computeVerticalLayout } from "../layout/computeVerticalLayout.js";
import { computeSlicersLayout } from "../layout/computeSlicersLayout.js";
import { computeKpiLayoutForBand } from "../layout/computeKpiLayout.js";
import { computeChartsLayout } from "../layout/computeChartsLayout.js";
import {
  handleAddSlicer,
  handleRemoveSlicer,
  selectSlicerById,
  handleToggleSlicerLock
} from "../events/slicerEvents.js";
import { handleAddKpi, handleRemoveKpi, selectKpiById, handleToggleKpiLock } from "../events/kpiEvents.js";
import {
  handleAddChartLeft,
  handleAddChartRight,
  handleAddChartRow,
  handleRemoveChart,
  selectChartById,
  handleToggleChartLock
} from "../events/chartEvents.js";
import {
  handleAddStackChart,
  handleRemoveStackChart,
  handleToggleStackLock,
  selectStackChartById
} from "../events/stackEvents.js";
import { attachChartResizeHandle } from "../events/chartResizeEvents.js";
import { attachRowResizeHandle } from "../events/rowResizeEvents.js";
import { attachStackResizeHandle } from "../events/stackResizeEvents.js";
import { snapshotCanvas, playCanvas } from "./motion.js";
import { attachSlicerColumnResizeHandle } from "../events/slicerColumnResizeEvents.js";
import {
  attachSlicerBandResizeHandle,
  attachSlicerHeightResizeHandle,
  attachKpiBandResizeHandle
} from "../events/bandHeightResizeEvents.js";
import { setSelected, syncSelectionLockState } from "../ui/selection.js";
import { renderWarnings, syncLayoutDiagnostics } from "../ui/warnings.js";
import { syncSlicerFill } from "./slicerFill.js";
import { icon } from "../ui/icon.js";
import { t } from "../i18n/i18n.js";
import { scheduleSave } from "../state/persist.js";
import { noteChange } from "../state/history.js";
import { ensureIds, locate } from "../state/ids.js";
import { getElementStyles } from "../elements/elementStyles.js";
import { resolveColor, rgba, shadowCss } from "../elements/elementStyleModel.js";

const canvas = document.getElementById("canvas");

// A card is patched in place, so a clicked lock button usually stays under
// the resting cursor while its icon flips. Tracking the last pointer
// position lets a new (or just flipped) button see that the cursor is
// already on it and suppress its hover state until the mouse leaves and
// returns, instead of flashing straight to the hover-preview icon.
let lastPointer = { x: -Infinity, y: -Infinity };
window.addEventListener("pointermove", (e) => {
  lastPointer = { x: e.clientX, y: e.clientY };
});

// Clicking the empty canvas background deselects. Registered once here, not
// in renderLayout, because #canvas persists across renders.
canvas.addEventListener("click", () => setSelected(null));

function setVar(el, name, value) {
  if (value == null) el.style.removeProperty(name);
  else el.style.setProperty(name, value);
}

// The project's element styles (Customize Elements) drawn lightly on the
// card: corner radius, background, border and shadow, at canvas scale.
// style.css reads the variables and falls back to the plain card. Selection
// and hover rings still draw over them. A card is reused across renders, so
// a style that is switched off removes its variable.
function styleCard(el, type) {
  const v = getElementStyles()[type];
  const s = state.EFFECTIVE_SCALE;
  setVar(el, "--el-radius", `${Math.max(2, v["border.radius"] * s)}px`);
  setVar(el, "--el-bg", v["background.show"]
    ? rgba(resolveColor(v["background.color"]), 1 - v["background.transparency"] / 100)
    : null);
  let ring = null;
  if (v["border.show"]) {
    // A border matching the sheet (the default white) would vanish, so the
    // plain card's line stays.
    const color = resolveColor(v["border.color"]);
    if (color !== "#FFFFFF") ring = `inset 0 0 0 ${Math.max(1, v["border.width"] * s)}px ${color}`;
  }
  setVar(el, "--el-ring", ring);
  setVar(el, "--el-shadow", v["dropShadow.show"] && v["dropShadow.position"] !== "Inner" ? shadowCss(v, s) + "," : null);
}

function scale(v) {
  return v * state.EFFECTIVE_SCALE;
}

// The one place a lock becomes visible. Every kind of lock (chart width, row
// height, a slicer or KPI value set by Apply) goes through here, so the card,
// its lock button and the inspector show the same state:
//   .is-locked + data-lock="width" | "height" | "both"  — for CSS/inspector
//   .width-locked / .height-locked                      — the dashed outline
// The always-on mark is the card's lock button (.icon-btn.is-on), which the
// CSS keeps visible on a locked card and slides aside on hover.
function markLocked(el, width, height) {
  el.classList.toggle("is-locked", !!(width || height));
  el.classList.toggle("width-locked", !!width);
  el.classList.toggle("height-locked", !!height);
  if (width || height) el.dataset.lock = width && height ? "both" : width ? "width" : "height";
  else delete el.dataset.lock;
}

// Every card's lock/× cluster sits in the top-right corner. A card too short
// for that (a slicer bar on a small window) centres the cluster instead:
// below this rendered height a corner placement leaves less than a button's
// height beneath it. Decided here from the real rendered height, not a
// container query, because size containment would make every card a stacking
// context and put the × under the resize handles.
const COMPACT_HEIGHT = 48;

function placeControls(el, renderedHeight) {
  el.classList.toggle("is-compact", renderedHeight < COMPACT_HEIGHT);
}

// Suppresses a button's hover-preview swap if the cursor already rests on
// it. Must run once the button is in the document: getBoundingClientRect()
// on a detached button returns a zero rect.
function suppressHoverIfCursorOver(btn) {
  const rect = btn.getBoundingClientRect();
  const cursorIsOver =
    lastPointer.x >= rect.left && lastPointer.x <= rect.right &&
    lastPointer.y >= rect.top && lastPointer.y <= rect.bottom;
  if (cursorIsOver && !btn.classList.contains("suppress-hover")) {
    btn.classList.add("suppress-hover");
    btn.addEventListener("mouseleave", () => {
      btn.classList.remove("suppress-hover");
    }, { once: true });
  }
}

// The lock button shows the current state and swaps to a preview of the
// click on hover (unlocked shows the lock icon, locked the unlock icon).
// Both icons are always in the DOM and toggled by CSS (.icon-btn:hover).
// Returns whether the state flipped, which is when the cursor, still on the
// button after the click, needs suppressHoverIfCursorOver.
function syncLockButton(btn, locked, title) {
  btn.title = title;
  if (btn._locked === locked) return false;
  btn._locked = locked;
  btn.classList.toggle("is-on", locked);
  btn.innerHTML = locked
    ? `<span class="icon-default">${icon("lock")}</span><span class="icon-hover">${icon("unlock")}</span>`
    : `<span class="icon-default">${icon("unlock")}</span><span class="icon-hover">${icon("lock")}</span>`;
  return true;
}

// --- Actions by element id -------------------------------------------------
// A card's listeners are bound once, with its element id. They resolve the
// id at event time (state/ids.js locate) and call today's handlers with the
// current indices, so a card that moved still acts on itself.

/** Selects element `id` as a click on its card does. */
export function selectElement(id, opts) {
  const at = locate(id);
  if (!at) return;
  if (at.kind === "slicer") selectSlicerById(id, opts);
  else if (at.kind === "kpi") selectKpiById(id, opts);
  else if (at.kind === "chartRow") selectChartById(id, opts);
  else selectStackChartById(id, opts);
}

// An inspector width/height field is open for typing. Re-reading the
// selection would close it and drop the caret, so the render leaves it be.
function inspectorFieldOpen() {
  return ["input-width", "input-height"].some(id => {
    const input = document.getElementById(id);
    return input && !input.classList.contains("hidden");
  });
}

/** Removes element `id` through the handler its × button calls. */
export function removeElement(id) {
  const at = locate(id);
  if (!at) return;
  if (at.kind === "slicer") handleRemoveSlicer(at.globalIndex);
  else if (at.kind === "kpi") handleRemoveKpi(at.index, at.bandId);
  else if (at.kind === "chartRow") handleRemoveChart(at.rowIndex, at.itemIndex);
  else handleRemoveStackChart(at.rowIndex, at.itemIndex, at.stackIndex);
}

function toggleElementLock(id) {
  const at = locate(id);
  if (!at) return;
  if (at.kind === "slicer") handleToggleSlicerLock(at.globalIndex);
  else if (at.kind === "kpi") handleToggleKpiLock(at.index, at.bandId);
  else if (at.kind === "chartRow") handleToggleChartLock(at.rowIndex, at.itemIndex);
  else handleToggleStackLock(at.rowIndex, at.itemIndex, at.stackIndex);
}

const REMOVE_TITLE = { slicer: "canvas.removeSlicer", kpi: "canvas.removeKpi", chart: "canvas.removeChart" };

// A new card for element `id`: the label, then the top-right cluster with
// only lock and remove (adding uses the hover "+" on the relevant edge).
// renderLayout patches everything that can change; this builds the parts
// that can't.
function buildCard(id, type) {
  const el = document.createElement("div");
  el.className = `canvas-element ${type}`;
  el.dataset.id = id;

  const label = document.createElement("div");
  label.className = "canvas-element-label";
  el.appendChild(label);

  const controls = document.createElement("div");
  controls.className = "element-controls";

  const lockBtn = document.createElement("button");
  lockBtn.className = "icon-btn";
  lockBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleElementLock(id);
  });
  controls.appendChild(lockBtn);

  // Remove is always the last (rightmost) control.
  const removeBtn = document.createElement("button");
  removeBtn.className = "icon-btn";
  removeBtn.innerHTML = icon("close");
  removeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    removeElement(id);
  });
  controls.appendChild(removeBtn);
  el.appendChild(controls);

  el.addEventListener("click", (e) => {
    e.stopPropagation();
    selectElement(id);
  });

  el._parts = { label, lockBtn, removeBtn, fresh: true };
  return el;
}

// Fits the canvas to the .main content area (width and height) instead of
// capping at the base SCALE, so it grows on large windows and shrinks on
// small ones with no scrollbars. Floors at 0.12 so tiny windows still render
// something usable.
function computeEffectiveScale() {
  const main = document.querySelector(".main");
  const wrapper = document.getElementById("canvas-wrapper");
  if (!main || !wrapper) return state.SCALE;

  const mainStyles = getComputedStyle(main);
  const wrapperStyles = getComputedStyle(wrapper);
  const paddingX = parseFloat(mainStyles.paddingLeft || 0) + parseFloat(mainStyles.paddingRight || 0);
  const wrapperPaddingX = parseFloat(wrapperStyles.paddingLeft || 0) + parseFloat(wrapperStyles.paddingRight || 0);

  // Below the responsive breakpoint (.app media query in style.css) the
  // sidebar panels stack above the canvas.
  const stacked = getComputedStyle(document.querySelector(".app")).flexDirection === "column";

  // main.clientWidth is unreliable once stacked: with flex-direction:column,
  // .main's width can be driven by its content, which is the canvas we are
  // about to size. That is circular: a stale wide canvas keeps measuring a
  // stale wide "available" width. The document root's clientWidth is the true
  // viewport (minus scrollbar), so use it while stacked.
  const availableWidth = stacked
    ? document.documentElement.clientWidth - paddingX - wrapperPaddingX
    : main.clientWidth - paddingX - wrapperPaddingX;

  // Nothing to measure (e.g. .main is display:none while another rail
  // section is up): keep the last fitted scale, don't snap to the base one.
  if (availableWidth <= 0) return state.EFFECTIVE_SCALE || state.SCALE;
  const fitScaleW = availableWidth / state.CANVAS_WIDTH;

  // Fitting by height when stacked would shrink the canvas to almost nothing
  // (the stacked panels push the wrapper far down the page). Fit by width
  // only and let the page scroll.
  if (stacked) return Math.max(0.12, fitScaleW);

  const wrapperPaddingY = parseFloat(wrapperStyles.paddingTop || 0) + parseFloat(wrapperStyles.paddingBottom || 0);
  const wrapperBorderY = parseFloat(wrapperStyles.borderTopWidth || 0) + parseFloat(wrapperStyles.borderBottomWidth || 0);
  // .main is the scroll container here (the shell is locked to the
  // viewport), so the room for the canvas is .main's height minus everything
  // above the wrapper inside it. Comparing the wrapper's rect to .main's rect
  // alone depends on scroll: once an overflowing render made .main
  // scrollable, a re-render while scrolled would see a small or negative
  // availableHeight and the scale would collapse toward the 0.12 floor.
  // Adding scrollTop gives the room the wrapper would have at scrollTop 0,
  // wherever .main is scrolled.
  const wrapperTopInMain = wrapper.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
  const mainPaddingBottom = parseFloat(mainStyles.paddingBottom || 0);
  const availableHeight = main.clientHeight - wrapperTopInMain - wrapperPaddingY - wrapperBorderY - mainPaddingBottom;

  if (availableHeight <= 0) return state.SCALE;
  const fitScaleH = availableHeight / state.CANVAS_HEIGHT;
  return Math.max(0.12, Math.min(fitScaleW, fitScaleH));
}

// Appends a hover-activated "+" control at an element edge or gap. Three
// pieces, always in this order so the CSS adjacent-sibling selectors
// (canvas-add-zone:hover + canvas-add-btn, canvas-add-btn:hover +
// canvas-add-scope) can reveal the button on hovering its trigger and the
// scope preview on hovering the button:
//   1. `zone` (optional): an invisible hover-trigger strip. Omitted when a
//      resize handle already occupies that spot (it is in the DOM right
//      before this call and acts as the trigger).
//   2. the circular "+" button.
//   3. the scope preview: an invisible rect matching the element the new one
//      goes next to, drawn only as a solid bar along `scope.edge` (the side
//      it will appear on).
//
// The zone/button (input layer) and the scope preview (visual layer) are
// independent. A caller may nudge its hover zone off a boundary to avoid
// another control's zone while the preview still draws on the real insertion
// edge. So never fold positional nudges into `scope`.
//
// Coordinates are final canvas-relative px (already scaled by the caller),
// like every other #canvas child. The trio holds no state, so it is rebuilt
// on every render.
function appendEdgeAddControl({ zone, btnPos, scope, onClick, title }) {
  if (zone) {
    const zoneEl = document.createElement("div");
    zoneEl.className = "canvas-add-zone";
    zoneEl.style.left = zone.left + "px";
    zoneEl.style.top = zone.top + "px";
    zoneEl.style.width = zone.width + "px";
    zoneEl.style.height = zone.height + "px";
    canvas.appendChild(zoneEl);
  }

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "icon-circle canvas-add-btn";
  btn.innerHTML = icon("plus");
  btn.title = title;
  btn.style.left = btnPos.x + "px";
  btn.style.top = btnPos.y + "px";
  // A "+" click must not start a drag on the resize strip beneath it.
  btn.addEventListener("pointerdown", (e) => e.stopPropagation());
  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  canvas.appendChild(btn);

  const preview = document.createElement("div");
  preview.className = `canvas-add-scope canvas-add-scope--${scope.edge}`;
  preview.style.left = scope.left + "px";
  preview.style.top = scope.top + "px";
  preview.style.width = scope.width + "px";
  preview.style.height = scope.height + "px";
  canvas.appendChild(preview);
}

// `opts.motion`: undefined (or "move") replays the change as movement (motion.js R1/R2),
// "swap" fades the new content in (R3, page/theme switch), false patches
// silently. app.js passes a resize Event, which reads as undefined; the size
// gate in playCanvas() skips it anyway.
//
// The cards are reconciled by element id (state/ids.js), not rebuilt: a
// survivor keeps its node and is patched in place (box, styles, classes,
// lock, label), a new id gets a new node, and a gone id's node is removed
// (motion.js keeps it as a fading ghost). A drag tick therefore creates no
// card nodes. The chrome between the cards (resize handles, hover "+"
// controls) holds no state and is rebuilt on every render. It is placed from
// the solved layout × EFFECTIVE_SCALE, never from a card's rendered box,
// which may be mid-glide.
export function renderLayout(opts) {
  // Every element gets its id before anything is keyed by it.
  ensureIds();
  const before = snapshotCanvas(canvas);
  state.setEffectiveScale(computeEffectiveScale());

  // The cards there now, by id, and everything else except fading ghosts and
  // the title bar: the chrome, rebuilt below.
  const existing = new Map();
  Array.from(canvas.children).forEach(child => {
    if (child.classList.contains("canvas-element")) {
      if (child.dataset.id) existing.set(child.dataset.id, child);
    } else {
      child.remove();
    }
  });
  const placed = [];          // cards in reading order
  const lockButtons = [];     // lock buttons to check for hover suppression

  // Reuses the card of element `id` (or builds one) and records its place.
  function card(id, type) {
    let el = existing.get(id);
    existing.delete(id);
    // An id reused by another kind (only possible across pages) gets a new
    // card; the old one goes without a ghost.
    if (el && !el.classList.contains(type)) {
      el.remove();
      el = null;
    }
    if (!el) el = buildCard(id, type);
    placed.push(el);
    return el;
  }

  // The parts every card kind patches the same way. `box` is in canvas px.
  function patch(el, type, box, labelText, lock, removeTitle) {
    styleCard(el, type);
    el.style.left = scale(box.x) + "px";
    el.style.top = scale(box.y) + "px";
    el.style.width = scale(box.width) + "px";
    el.style.height = scale(box.height) + "px";
    placeControls(el, scale(box.height));
    markLocked(el, lock.width, lock.height);
    const parts = el._parts;
    parts.label.textContent = labelText;
    parts.removeBtn.title = removeTitle;
    const flipped = syncLockButton(parts.lockBtn, lock.button, lock.title);
    if (flipped || parts.fresh) lockButtons.push(parts.lockBtn);
    parts.fresh = false;
  }

  // Floored so fractional scale math can't round the box up past the space
  // computeEffectiveScale() measured.
  canvas.style.width = Math.floor(scale(state.CANVAS_WIDTH)) + "px";
  canvas.style.height = Math.floor(scale(state.CANVAS_HEIGHT)) + "px";
  // Drives the font-size of every generic element label (.canvas-element-label
  // in assets/style.css), so names scale with the canvas. It is 10px at the
  // base SCALE, clamped to stay legible.
  const labelFontSize = Math.max(6, Math.min(16, 10 * (state.EFFECTIVE_SCALE / state.SCALE)));
  canvas.style.setProperty("--label-font-size", labelFontSize + "px");

  const v = computeVerticalLayout();

  // The title bar isn't an element (it has no element id), so it keeps its
  // own DOM id. Built once, patched on every render.
  let title = document.getElementById("title-bar");
  if (!title) {
    title = document.createElement("div");
    title.className = "canvas-element title";
    title.id = "title-bar";
    const titleLabel = document.createElement("div");
    titleLabel.className = "canvas-element-label";
    title.appendChild(titleLabel);
    title.addEventListener("click", (e) => {
      e.stopPropagation();
      const lv = computeVerticalLayout();
      setSelected({
        kind: "title",
        labelType: t("selection.kind.header"),
        x: state.MARGIN,
        y: lv.TITLE_Y,
        width: state.USABLE_WIDTH,
        height: state.TITLE_HEIGHT,
        id: null
      });
    });
    canvas.prepend(title);
  }
  title.style.left = scale(state.MARGIN) + "px";
  title.style.top = scale(v.TITLE_Y) + "px";
  title.style.width = scale(state.USABLE_WIDTH) + "px";
  title.style.height = scale(state.TITLE_HEIGHT) + "px";
  const titleLabel = title.firstChild;
  titleLabel.textContent = t("canvas.header", { width: state.USABLE_WIDTH, height: state.TITLE_HEIGHT });
  // Scales like other labels, but is also capped by the title box's height
  // (which shrinks with the template, e.g. HD), so at extreme zoom-out the
  // text can't outgrow the box.
  titleLabel.style.fontSize = Math.min(labelFontSize, Math.max(6, scale(state.TITLE_HEIGHT) * 0.45)) + "px";

  const verticalSlicers = state.isVerticalSlicers();
  // Conditions the solvers check this pass, raised or cleared once at the end
  // (see syncLayoutDiagnostics).
  const diag = [];
  const slicerRowsLayout = computeSlicersLayout(v, diag);
  // The chrome, in the order it is appended after the cards. Each entry is a
  // function, so it runs once every card is in place.
  const chrome = [];

  slicerRowsLayout.forEach(row => {
    row.forEach(item => {
      const el = card(item.stateRef.id, "slicer");
      // A horizontal slicer locks its width, a vertical one its height: the
      // one dimension it owns (the other comes from the row or column).
      const locked = item.stateRef.locked;
      patch(el, "slicer", item, t("canvas.slicer", { n: item.globalIndex }), {
        width: !verticalSlicers && locked,
        height: verticalSlicers && locked,
        button: locked,
        title: locked
          ? (verticalSlicers ? t("canvas.unlockSlicerHeight") : t("canvas.unlockSlicerWidth"))
          : (verticalSlicers ? t("canvas.lockSlicerHeight") : t("canvas.lockSlicerWidth"))
      }, t("canvas.removeSlicer"));

      chrome.push(() => {
        // In a vertical column, each slicer's bottom edge drags its own height.
        // The handle also triggers the "+" below (it must come right before it).
        if (verticalSlicers) {
          const heightHandle = document.createElement("div");
          heightHandle.className = "row-resize-handle";
          heightHandle.style.left = scale(item.x) + "px";
          heightHandle.style.width = scale(item.width) + "px";
          heightHandle.style.top = scale(item.y + item.height) + "px";
          attachSlicerHeightResizeHandle(heightHandle, item.globalIndex, renderLayout);
          canvas.appendChild(heightHandle);
        }

        // Hover "+" is the only way to add another slicer. It sits on the edge
        // the slicers grow toward: right in a row, bottom in a vertical column.
        appendEdgeAddControl({
          zone: verticalSlicers
            ? null
            : {
                left: scale(item.x + item.width) - 8,
                top: scale(item.y),
                width: 16,
                height: scale(item.height)
              },
          btnPos: verticalSlicers
            ? { x: scale(item.x + item.width / 2), y: scale(item.y + item.height) }
            : { x: scale(item.x + item.width), y: scale(item.y + item.height / 2) },
          scope: {
            left: scale(item.x),
            top: scale(item.y),
            width: scale(item.width),
            height: scale(item.height),
            edge: verticalSlicers ? "bottom" : "right"
          },
          onClick: () => handleAddSlicer(item.globalIndex),
          title: t("canvas.addSlicer")
        });
      });
    });
  });

  // Horizontal band: one handle along its bottom edge. Every slicer shares
  // the height, so the handle spans the band, not a single slicer.
  const lastSlicerRow = slicerRowsLayout[slicerRowsLayout.length - 1];
  if (!verticalSlicers && lastSlicerRow && lastSlicerRow.length) {
    chrome.push(() => {
      const bottom = lastSlicerRow[0].y + lastSlicerRow[0].height;
      const bandHandle = document.createElement("div");
      bandHandle.className = "row-resize-handle";
      bandHandle.style.left = scale(state.MARGIN) + "px";
      bandHandle.style.width = scale(state.USABLE_WIDTH) + "px";
      bandHandle.style.top = scale(bottom) + "px";
      attachSlicerBandResizeHandle(bandHandle, renderLayout);
      canvas.appendChild(bandHandle);
    });
  }

  // Every KPI band renders in the same pass. Bands past the first differ only
  // in position (typically inside the chart area) and in their item list,
  // which computeKpiLayoutForBand has already resolved.
  const kpiRows = state.kpiBandIds().flatMap(id => computeKpiLayoutForBand(v, id, diag));

  kpiRows.forEach(row => {
    row.forEach(item => {
      const el = card(item.stateRef.id, "kpi");
      // Numbering restarts at 1 in each band. A KPI locks only its width; the
      // height is its band's (kpiBandHeights).
      const locked = item.stateRef.locked;
      patch(el, "kpi", item, t("canvas.kpi", { n: item.index + 1 }), {
        width: locked,
        height: false,
        button: locked,
        title: locked ? t("canvas.unlockKpiWidth") : t("canvas.lockKpiWidth")
      }, t("canvas.removeKpi"));

      // Right-edge hover "+" is the only way to add another KPI.
      chrome.push(() => appendEdgeAddControl({
        zone: {
          left: scale(item.x + item.width) - 8,
          top: scale(item.y),
          width: 16,
          height: scale(item.height)
        },
        btnPos: { x: scale(item.x + item.width), y: scale(item.y + item.height / 2) },
        scope: {
          left: scale(item.x),
          top: scale(item.y),
          width: scale(item.width),
          height: scale(item.height),
          edge: "right"
        },
        onClick: () => handleAddKpi(item.index, item.bandId),
        title: t("canvas.addKpi")
      }));
    });
  });

  // One handle along each KPI band's bottom edge, like the slicer band's:
  // every card in a band shares its height. It spans the content box, so it
  // stops beside a vertical slicer column.
  const kpiRowsByBand = new Map();
  kpiRows.forEach(row => {
    if (!row.length) return;
    const id = row[0].bandId;
    kpiRowsByBand.set(id, [...(kpiRowsByBand.get(id) || []), row]);
  });
  kpiRowsByBand.forEach((rows, bandId) => {
    chrome.push(() => {
      const last = rows[rows.length - 1][0];
      const bandHandle = document.createElement("div");
      bandHandle.className = "row-resize-handle";
      bandHandle.style.left = scale(v.contentLeft) + "px";
      bandHandle.style.width = scale(v.contentWidth) + "px";
      bandHandle.style.top = scale(last.y + last.height) + "px";
      attachKpiBandResizeHandle(bandHandle, bandId, rows.length, renderLayout);
      canvas.appendChild(bandHandle);
    });
  });

  const chartsLayout = computeChartsLayout(v);

  chartsLayout.forEach((row, rowIndex) => {
    row.forEach((item, i) => {
      const chartStateItem = state.chartRows[rowIndex].items[i];

      if (chartStateItem.stack && chartStateItem.stack.length >= 2) {
        item.subCharts.forEach((sub, s) => {
          const stackEntry = chartStateItem.stack[s];
          const el = card(stackEntry.id, "chart");
          // Use only the sub-chart's own lock. The cell's item.locked is
          // derived from the sub-charts (see handleToggleStackLock in
          // stackEvents.js), so mirroring it would double-apply the lock.
          patch(el, "chart", sub, t("canvas.stackChart", { row: rowIndex + 1, col: i + 1, stack: s + 1 }), {
            width: false,
            height: stackEntry.locked,
            button: stackEntry.locked,
            title: stackEntry.locked ? t("canvas.unlockChartHeight") : t("canvas.lockChartHeight")
          }, t("canvas.removeChart"));
        });

        // Bottom-edge hover "+" that adds another stacked chart to this
        // column. The zone/button sit a few px above the row boundary, not on
        // it, so they don't overlap the full-width row-add "+" / row-resize
        // handle on that boundary. The nudge is input-layer only: the scope
        // preview covers the last sub-chart and draws its bar on that
        // sub-chart's real bottom edge, so it doesn't cross the label or show
        // the wrong insertion point. It is also clearly different from the
        // row-add preview at the same Y (a one-column bar, not full width).
        const lastSub = item.subCharts[item.subCharts.length - 1];
        const stackBtnY = scale(item.y + item.height) - 10;
        chrome.push(() => appendEdgeAddControl({
          zone: {
            left: scale(item.x),
            top: stackBtnY - 7,
            width: scale(item.width),
            height: 14
          },
          btnPos: { x: scale(item.x + item.width / 2), y: stackBtnY },
          scope: {
            left: scale(lastSub.x),
            top: scale(lastSub.y),
            width: scale(lastSub.width),
            height: scale(lastSub.height),
            edge: "bottom"
          },
          onClick: () => handleAddStackChart(rowIndex, i, item.subCharts.length - 1),
          title: t("canvas.addChartBelow")
        }));
        return;
      }

      const el = card(chartStateItem.id, "chart");
      // Width is the chart's own lock. Height is the row's (set by Apply).
      // Locking freezes the current width so sibling add/remove doesn't
      // redistribute it. The button looks engaged if either is locked, and
      // clicking it releases both.
      const rowLocked = state.chartRows[rowIndex].locked;
      const anyLock = chartStateItem.locked || rowLocked;
      patch(el, "chart", item, t("canvas.chart", { row: rowIndex + 1, col: i + 1 }), {
        width: chartStateItem.locked,
        height: rowLocked,
        button: !!anyLock,
        title: anyLock
          ? (rowLocked ? (chartStateItem.locked ? t("canvas.unlockChartWidthAndRow") : t("canvas.unlockRowHeight")) : t("canvas.unlockChartWidth"))
          : t("canvas.lockChartWidth")
      }, t("canvas.removeChart"));
    });
  });

  // Horizontal drag handles (and hover "+" add-controls) between adjacent
  // charts in a vertical stack. The stack counterpart of the chart-width and
  // row-height passes below. The drag handle is skipped for a pair when
  // either neighbor is height-locked (nothing to redistribute into). The
  // add-control appears regardless of locks, with its own hover zone when no
  // handle exists to serve as one.
  chartsLayout.forEach((row, rowIndex) => {
    row.forEach((item, i) => {
      if (!item.subCharts) return;
      const chartStateItem = state.chartRows[rowIndex].items[i];

      for (let s = 0; s < item.subCharts.length - 1; s++) {
        const current = item.subCharts[s];
        const next = item.subCharts[s + 1];
        const left = scale(current.x);
        const top = (scale(current.y + current.height) + scale(next.y)) / 2;
        const width = scale(current.width);

        const draggable = !chartStateItem.stack[s].locked && !chartStateItem.stack[s + 1].locked;
        chrome.push(() => {
          let handle = null;
          if (draggable) {
            handle = document.createElement("div");
            handle.className = "stack-resize-handle";
            handle.style.left = left + "px";
            handle.style.width = width + "px";
            handle.style.top = top + "px";

            attachStackResizeHandle(handle, rowIndex, i, s, renderLayout);
            canvas.appendChild(handle);
          }

          appendEdgeAddControl({
            zone: handle ? null : { left, top: top - 7, width, height: 14 },
            btnPos: { x: left + width / 2, y: top },
            // Scoped to the sub-chart above the gap: the new chart lands
            // directly below it.
            scope: {
              left,
              top: scale(current.y),
              width,
              height: scale(current.height),
              edge: "bottom"
            },
            onClick: () => handleAddStackChart(rowIndex, i, s),
            title: t("canvas.addChartBelow")
          });
        });
      }
    });
  });

  // The vertical column's right-edge drag handle: one for the whole column
  // (its slicers share a width), spanning top to bottom.
  if (v.hasColumn) {
    const columnSlicers = slicerRowsLayout.flat();
    const first = columnSlicers[0];
    const last = columnSlicers[columnSlicers.length - 1];
    if (first && last) {
      chrome.push(() => {
        const handleX = state.SLICER_SIDE === "right" ? first.x : first.x + first.width;

        const columnHandle = document.createElement("div");
        columnHandle.className = "chart-resize-handle";
        columnHandle.style.left = scale(handleX) + "px";
        columnHandle.style.top = scale(first.y) + "px";
        columnHandle.style.height = (scale(last.y + last.height) - scale(first.y)) + "px";

        attachSlicerColumnResizeHandle(columnHandle, renderLayout);
        canvas.appendChild(columnHandle);
      });
    }
  }

  // Chart-width handles and the "+" on each row's outer edges and gaps. A
  // stacked cell counts by its outer box, like any other cell.
  chartsLayout.forEach((row, rowIndex) => {
    row.forEach((item, i) => {
      const left = scale(item.x);
      const top = scale(item.y);
      const width = scale(item.width);
      const height = scale(item.height);

      // Left edge of the first chart: a "+" here adds a chart to its left.
      // There is nothing to drag against, so it always gets its own hover
      // zone, not a resize handle.
      if (i === 0) {
        chrome.push(() => appendEdgeAddControl({
          zone: { left: left - 8, top, width: 16, height },
          btnPos: { x: left, y: top + height / 2 },
          scope: { left, top, width, height, edge: "left" },
          onClick: () => handleAddChartLeft(rowIndex, 0),
          title: t("canvas.addChartLeft")
        }));
      }

      // Right edge of the last chart: the same, mirrored. A single-chart row
      // hits both branches for the same chart and correctly gets a "+" on each
      // edge.
      if (i === row.length - 1) {
        const right = scale(item.x + item.width);
        chrome.push(() => appendEdgeAddControl({
          zone: { left: right - 8, top, width: 16, height },
          btnPos: { x: right, y: top + height / 2 },
          scope: { left, top, width, height, edge: "right" },
          onClick: () => handleAddChartRight(rowIndex, i),
          title: t("canvas.addChartRight")
        }));
      }

      if (i >= row.length - 1) return;

      const next = row[i + 1];
      const mid = (scale(item.x + item.width) + scale(next.x)) / 2;

      chrome.push(() => {
        const handle = document.createElement("div");
        handle.className = "chart-resize-handle";
        handle.style.left = mid + "px";
        handle.style.top = top + "px";
        handle.style.height = height + "px";

        attachChartResizeHandle(handle, rowIndex, i, renderLayout);
        canvas.appendChild(handle);

        // One shared "+" for the gap between the two charts, using the resize
        // handle above as its hover trigger (see appendEdgeAddControl).
        appendEdgeAddControl({
          zone: null,
          btnPos: { x: mid, y: top + height / 2 },
          // Scoped to the chart left of the gap: the new chart lands to its
          // right and pushes the rest of the row along.
          scope: { left, top, width, height, edge: "right" },
          onClick: () => handleAddChartRight(rowIndex, i),
          title: t("canvas.addChartRight")
        });
      });
    });
  });

  // Row-height resize handles: one per adjacent pair of chart rows
  // (chartsLayout.length - 1, so none for a single row), on the boundary
  // between each row's first cells. The handle spans the content width, and
  // its CSS centres the grip dots horizontally, like the chart-width handle's.
  for (let rowIndex = 0; rowIndex < chartsLayout.length - 1; rowIndex++) {
    const rowA = chartsLayout[rowIndex];
    const rowB = chartsLayout[rowIndex + 1];
    if (!rowA.length || !rowB.length) continue;

    const a = rowA[0];
    const b = rowB[0];
    const midY = (scale(a.y + a.height) + scale(b.y)) / 2;

    // If a stacked cell in the row above is roughly centred on the row's
    // midpoint, its bottom-edge "+" (added above) would sit almost on top of
    // this row-add "+". Nudge this one aside so both stay clickable.
    const rowCenterX = v.contentLeft + v.contentWidth / 2;
    const hasCenteredStack = rowA.some(cell =>
      cell.subCharts && Math.abs((cell.x + cell.width / 2) - rowCenterX) * state.EFFECTIVE_SCALE < 32
    );
    const btnX = scale(rowCenterX) + (hasCenteredStack ? -40 : 0);

    chrome.push(() => {
      const rowHandle = document.createElement("div");
      rowHandle.className = "row-resize-handle";
      // The content box, not the whole canvas: a row boundary lies between
      // charts, so in a vertical layout it must stop where the charts do, not
      // run through the slicer column. In the default layout contentLeft /
      // contentWidth equal MARGIN / USABLE_WIDTH.
      rowHandle.style.left = scale(v.contentLeft) + "px";
      rowHandle.style.width = scale(v.contentWidth) + "px";
      rowHandle.style.top = midY + "px";

      attachRowResizeHandle(rowHandle, rowIndex, renderLayout);
      canvas.appendChild(rowHandle);

      appendEdgeAddControl({
        zone: null,
        btnPos: { x: btnX, y: midY },
        // Scoped to the whole row above the boundary. That distinguishes it
        // from a stacked cell's bottom-edge "+" on the same boundary, whose bar
        // spans one column.
        scope: {
          left: scale(v.contentLeft),
          top: scale(a.y),
          width: scale(v.contentWidth),
          height: scale(a.height),
          edge: "bottom"
        },
        onClick: () => handleAddChartRow(rowIndex),
        title: t("canvas.addChartRowBelow")
      });
    });
  }

  // Bottom edge of the last row: the same "+" / full-width line as the row
  // boundaries above, adding a row after the last one. There is nothing below
  // to drag against, so it gets its own hover zone.
  const lastRowIndex = chartsLayout.length - 1;
  if (lastRowIndex >= 0 && chartsLayout[lastRowIndex].length) {
    const a = chartsLayout[lastRowIndex][0];
    const top = scale(a.y + a.height);
    chrome.push(() => appendEdgeAddControl({
      zone: { left: scale(v.contentLeft), top: top - 7, width: scale(v.contentWidth), height: 14 },
      btnPos: { x: scale(v.contentLeft + v.contentWidth / 2), y: top },
      scope: {
        left: scale(v.contentLeft),
        top: scale(a.y),
        width: scale(v.contentWidth),
        height: scale(a.height),
        edge: "bottom"
      },
      onClick: () => handleAddChartRow(lastRowIndex),
      title: t("canvas.addChartRowBelow")
    }));
  }

  // Gone ids: their nodes leave now. motion.js reuses each as a fading ghost.
  existing.forEach(el => el.remove());

  // Cards in reading order right after the title (ghosts don't count), so
  // the tab order through their buttons follows the page. A card already in
  // place isn't touched.
  let prev = title;
  placed.forEach(el => {
    let next = prev.nextElementSibling;
    while (next && next.classList.contains("is-ghost")) next = next.nextElementSibling;
    if (next !== el) prev.after(el);
    prev = el;
  });

  // The chrome goes after every card, in the order the passes above queued
  // it (a handle right before the "+" it triggers).
  chrome.forEach(add => add());

  // A lock button that is new or just flipped may be under the cursor that
  // clicked it. Without this its icon would flip to the opposite state at
  // once and the click would look like it did nothing (see
  // .icon-btn.suppress-hover in style.css).
  lockButtons.forEach(suppressHoverIfCursorOver);

  // The selection follows its element across inserts and removals. If the
  // element is gone, nothing is selected; if it changed kind (a stack that
  // collapsed to this chart, a chart that was split), it is read again.
  const selected = state.selectedElement;
  if (selected?.id) {
    const at = locate(selected.id);
    if (!at) setSelected(null);
    else if (at.kind !== selected.kind) selectElement(selected.id);
    else if (!inspectorFieldOpen()) selectElement(selected.id, { preservePending: true });
  }

  syncLayoutDiagnostics(diag);
  renderWarnings();
  syncSelectionLockState();
  syncSlicerFill();
  playCanvas(canvas, before, opts);
  // Every page change ends in a render, so this is the one place that saves
  // the session (state/persist.js) and records undo (state/history.js).
  scheduleSave();
  noteChange();
}
