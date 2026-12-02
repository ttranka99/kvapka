// assets/js/ui/renderLayout.js
//
// Draws the live page: one card per element, placed from the engine's solved
// layout (state.getLayout()), and the chrome between the cards (resize
// handles and the "+" controls of the selected element), placed from the same
// solved rects.

import * as state from "../state/state.js";
import { handleAddSlicer, handleAddSlicerRow, handleRemoveSlicer, handleToggleSlicerLock } from "../events/slicerEvents.js";
import { handleAddKpi, handleAddKpiRow, handleRemoveKpi, handleToggleKpiLock } from "../events/kpiEvents.js";
import { handleAddChartBeside, handleAddChartRow, handleRemoveChart, handleToggleChartLock } from "../events/chartEvents.js";
import { handleAddStackChart, handleRemoveStackChart, handleToggleStackLock } from "../events/stackEvents.js";
import { attachDrag, attachSpanDrag, pairDrag, bandDrag, bandRowSeamDrag, columnDrag, headerHeightDrag, headerWidthDrag, itemDrag, bandSeams, bandRowRect, bandSeamDrag, bandEdgeDrag } from "../events/dragResize.js";
import { bandLimits } from "../model/reflow.js";
import { slicerZoneKey, rectOf } from "../events/edit.js";
import { isLocked } from "../model/util.js";
import { snapshotCanvas, playCanvas, cardEl, flashEl, replayClass, durationMs } from "./motion.js";
import { initThumb, syncThumb } from "./thumb.js";
import { initActionBar, syncActionBar, actionBarMode } from "./actionBar.js";
import { setSelected, syncSelectionLockState, selectElement, selectionFor, headerSelection, headerAlignOf, animateCardRows, selectedKey, SAMPLE_FIELDS } from "../ui/selection.js";
import { hasVisualLayer, buildVisualLayer, syncVisualLayer, showVisualLayer, hideVisualLayer, visualTitleNode } from "./canvasVisual.js";
import { getPrefs, updatePrefs } from "./uiPrefs.js";
import { renderWarnings, syncLayoutDiagnostics } from "../ui/warnings.js";
import { isEngineOnly } from "../layout/engine/diagnostics.js";
import { elementIdsInReadingOrder, cleanTitle, cleanSample, cleanHeaderText, MAX_TITLE_LENGTH, MAX_SAMPLE_SEED, HEADER_TEXT_MAX } from "../model/page.js";
import { setProps, setHeaderText, slicerModeOf, chartKindOf, kindNumbers } from "../model/ops.js";
import { getTabs, getActiveTabIndex } from "../state/tabs.js";
import { isTextField } from "./keys.js";
import { syncSlicerFill } from "./slicerFill.js";
import { icon } from "../ui/icon.js";
import { iconButton, setLabel, syncLockButton } from "./iconButton.js";
import { updateFitChip } from "./fitChip.js";
import { cameraScale, placeCamera, baseFit, setCameraRenderer } from "./camera.js";
import { labelSize } from "./cameraMath.js";
import { t, getLocale } from "../i18n/i18n.js";
import { scheduleSave } from "../state/persist.js";
import { noteChange } from "../state/history.js";
import { ensureIds, locate } from "../state/ids.js";
import { getElementStyles, onStylesChange } from "../elements/elementStyles.js";
import { armCardDrag } from "../dnd/controller.js";
import { resolveColor, shadowCss, resolveStyles, kindTarget, backgroundCss, headerCss } from "../elements/elementStyleModel.js";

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

// The camera (ui/camera.js) redraws once per move, at the scale the move ends
// on, and eases the rest by transform. Mid-drag that redraws the projection
// on screen (the last preview render), not the live page; card motion is
// skipped either way.
let lastPreview = null;
setCameraRenderer(() => renderLayout(lastPreview ? { preview: lastPreview, motion: false, camera: true } : { motion: false, camera: true }));

function setVar(el, name, value) {
  if (value == null) el.style.removeProperty(name);
  else el.style.setProperty(name, value);
}

// The project's element styles (Customize Elements) drawn lightly on the
// card: corner radius, background, border and shadow, at canvas scale.
// style.css reads the variables and falls back to the plain card. Selection
// and hover rings still draw over them. A card is reused across renders, so
// a style that is switched off removes its variable.
// A card's saved styles: its type's, or its chart kind's (resolved from Chart).
const cardStyles = (type, id) => resolveStyles(getElementStyles(), kindTarget(type, chartKindOf(state.getPage(), id))) || null;

function styleCard(el, type) {
  const v = cardStyles(type, el.dataset.id);
  // A type with no styles (an unknown one) draws as the plain card.
  if (!v) {
    ["--el-radius", "--el-bg", "--el-ring", "--el-shadow"].forEach(name => setVar(el, name, null));
    return;
  }
  const s = state.EFFECTIVE_SCALE;
  setVar(el, "--el-radius", `${Math.max(2, v["border.radius"] * s)}px`);
  setVar(el, "--el-bg", backgroundCss(v));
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
// CSS keeps visible on a locked card (clickable once it is selected) and slides
// aside when the card is selected.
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

// --- Actions by element id -------------------------------------------------
// A card's listeners are bound once, with its element id, and resolve where
// it sits at event time, so a card that moved still acts on itself. Which
// handler runs follows its container: the slicer zone, a KPI band, a row or a
// col in content. An unknown type follows the same rules.

const KNOWN_TYPES = ["slicer", "kpi", "chart"];
const cardType = type => (KNOWN_TYPES.includes(type) ? type : "unknown");

// "slicer" | "kpi" | "row" | "col": which handlers act on the element at `at`.
// It follows the zone, not the type (decision 2): a KPI in the slicer zone
// acts like a slicer, a KPI in content like a chart (its row or col).
function roleOf(at) {
  if (at.zoneKind === "content") return at.parentDir === "col" ? "col" : "row";
  return at.zoneKey === slicerZoneKey() ? "slicer" : "kpi";
}

/** Removes element `id` through the handler its × button calls. */
export function removeElement(id) {
  const at = locate(id);
  if (!at || at.kind !== "element") return;
  const role = roleOf(at);
  if (role === "slicer") handleRemoveSlicer(id);
  else if (role === "kpi") handleRemoveKpi(id);
  else if (role === "row") handleRemoveChart(id);
  else handleRemoveStackChart(id);
}

function toggleElementLock(id) {
  const at = locate(id);
  if (!at || at.kind !== "element") return;
  const role = roleOf(at);
  if (role === "slicer") handleToggleSlicerLock(id);
  else if (role === "kpi") handleToggleKpiLock(id);
  else if (role === "row") handleToggleChartLock(id);
  else handleToggleStackLock(id);
}

// What the card's lock marks and button show, from where it sits:
//   band     its width;   column  its height;   col  its height;
//   row      its width, plus the row's height lock (the button releases both).
function lockState(page, at) {
  const el = at.ref;
  const role = roleOf(at);
  if (role === "slicer" || role === "kpi") {
    const vertical = at.zoneKind === "column";
    const locked = isLocked(el, vertical ? "h" : "w");
    // A KPI in the slicer band still says "KPI" (its width is what locks).
    const title = role === "kpi" || (at.type === "kpi" && !vertical)
      ? (locked ? t("canvas.unlockKpiWidth") : t("canvas.lockKpiWidth"))
      : vertical
        ? (locked ? t("canvas.unlockSlicerHeight") : t("canvas.lockSlicerHeight"))
        : (locked ? t("canvas.unlockSlicerWidth") : t("canvas.lockSlicerWidth"));
    return { width: !vertical && locked, height: vertical && locked, button: locked, title };
  }
  if (role === "col") {
    const locked = isLocked(el, "h");
    return { width: false, height: locked, button: locked, title: locked ? t("canvas.unlockChartHeight") : t("canvas.lockChartHeight") };
  }
  const widthLocked = isLocked(el, "w");
  const rowLocked = isLocked(at.parent, "h");
  const any = widthLocked || rowLocked;
  return {
    width: widthLocked,
    height: rowLocked,
    button: any,
    title: any
      ? (rowLocked ? (widthLocked ? t("canvas.unlockChartWidthAndRow") : t("canvas.unlockRowHeight")) : t("canvas.unlockChartWidth"))
      : t("canvas.lockChartWidth")
  };
}

// A chart card's glyph is its kind's sprite icon (#i-chart-<kind> in
// index.html), handed to style.css as the mask --glyph. The data URL is built
// once per kind from the sprite, so each icon is drawn in one place only.
// currentColor in the copy resolves to black: a mask reads only alpha.
const glyphUrls = new Map();
function glyphUrl(name) {
  if (!glyphUrls.has(name)) {
    const sym = document.getElementById("i-" + name);
    const svg = sym && `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${sym.getAttribute("viewBox")}" color="black">${sym.innerHTML}</svg>`;
    glyphUrls.set(name, svg ? `url("data:image/svg+xml,${encodeURIComponent(svg)}")` : null);
  }
  return glyphUrls.get(name);
}
// A card that isn't a chart keeps its type's glyph from style.css.
const setKindGlyph = (el, kind) => setVar(el, "--glyph", kind ? glyphUrl("chart-" + kind) : null);

// The card's name: its type and reading-order number ("Chart 3").
// `kind`: a chart's kind (chartKindOf), which names it ("Pie chart 2").
function labelOf(type, n, kind) {
  if (type === "slicer") return t("canvas.slicer", { n });
  if (type === "kpi") return t("canvas.kpi", { n });
  if (type === "chart") return t("canvas.chart." + (kind || "line"), { n });
  return t("canvas.unknown", { type, n });
}

const removeTitle = type => ({
  slicer: t("canvas.removeSlicer"),
  kpi: t("canvas.removeKpi"),
  chart: t("canvas.removeChart")
})[type] ?? t("canvas.removeUnknown");

// Makes a canvas box reachable by keyboard: it takes Tab focus and Enter or
// Space selects it, as a click does. Only when the key lands on the box itself,
// so the lock and × buttons keep their own Enter and Space.
function makeSelectable(node, select) {
  node.tabIndex = 0;
  node.setAttribute("role", "group");
  node.addEventListener("keydown", (e) => {
    if (e.target !== node || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    select();
  });
}

// A new card for element `id`: the label, then the top-right cluster with
// only lock and remove (adding uses the "+" on the relevant edge). With a
// mouse beside the strip the cluster shows on hover, as it always has; a
// hidden button takes no clicks either way. On a coarse pointer or in compact
// mode the bar in ui/actionBar.js takes lock and × over, for the selected
// element only (R-D30).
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
  lockBtn.className = "icon-btn glass squash";
  lockBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    toggleElementLock(id);
  });
  controls.appendChild(lockBtn);

  // Remove is always the last (rightmost) control.
  const removeBtn = document.createElement("button");
  removeBtn.className = "icon-btn glass squash";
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
  makeSelectable(el, () => selectElement(id));
  // A press on the body arms a move (dnd/controller.js); under 4 px it stays
  // the click above. The lock and × buttons never arm one.
  el.addEventListener("pointerdown", (e) => armCardDrag(e, { id }, el));
  // A double-click on the label (the pointer-events of the label are off, so
  // the point is tested against its box) renames the visual. In visual mode the
  // title is the one drawn inside the visual, so its box is the target.
  el.addEventListener("dblclick", (e) => {
    if (e.target.closest(".element-controls, button, input")) return;
    const r = titleHost(el).getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    e.stopPropagation();
    startTitleEdit(id, el);
  });

  el._parts = { label, lockBtn, removeBtn, fresh: true };
  return el;
}

/** Sets (or clears, with "") the title of element `id`. True if the page changed. */
export function commitTitle(id, value) {
  const page = state.getPage();
  const now = page.elements[id]?.props?.title || "";
  if (!page.elements[id] || cleanTitle(value) === now) return false;
  // No layout effect, so no reflow; undo, autosave and the dirty check come from tryEdit + renderLayout.
  const r = state.tryEdit(p => setProps(p, id, { title: value }), { reflow: false });
  if (!r.ok) return false;
  renderLayout();
  const field = document.getElementById("input-title");
  if (field && state.selectedElement?.id === id && document.activeElement !== field) field.value = cleanTitle(value);
  return true;
}

// The page header's text (W-HDR-2): its own, else the active page's name,
// live, so a rename shows at once. The export reads the same fallback.
const pageName = () => getTabs()[getActiveTabIndex()]?.name ?? "";
const headerTextOf = page => page.settings?.headerText ?? pageName();

/** Sets (or clears back to the page's name, with "") the header's text. True if the page changed. */
function commitHeaderText(value) {
  if (cleanHeaderText(value) === (state.getPage().settings?.headerText ?? null)) return false;
  // One undo step; no layout effect, so no reflow.
  if (!state.tryEdit(p => setHeaderText(p, value), { reflow: false }).ok) return false;
  renderLayout();
  flashEl(document.getElementById("title-bar"));
  return true;
}

/** A page rename shows on a header that has no text of its own. */
export function refreshHeaderText() {
  const title = document.getElementById("title-bar");
  if (!title || title.classList.contains("is-title-editing")) return;
  const text = headerTextOf(state.getPage());
  if (title.firstChild.textContent === text) return;
  title.firstChild.textContent = text;
  flashEl(title);
}

// What the inline editor edits: the header's text ("title"), or a card's title.
function titleEditOf(key, el) {
  if (key === "title") {
    return { label: el.firstChild, value: state.getPage().settings?.headerText || "", auto: pageName(), max: HEADER_TEXT_MAX, commit: commitHeaderText };
  }
  const label = titleHost(el);
  return { label, value: state.getPage().elements[key]?.props?.title || "", auto: el._parts.auto || label?.textContent, max: MAX_TITLE_LENGTH, commit: v => commitTitle(key, v) };
}

// Edits the title on the card itself, as a page pill is renamed (ui/tabs.js
// startRename): the label stays as the sizer, the input sits over it, and
// Enter or blur commits, Esc cancels. `key` is an element id, or "title".
function startTitleEdit(key, el) {
  const { label, value, auto, max, commit } = titleEditOf(key, el);
  if (!label || el.classList.contains("is-title-editing")) return;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "canvas-title-input";
  input.value = value;
  input.maxLength = max;
  input.placeholder = auto || "";
  input.setAttribute("aria-label", t("canvas.editTitle"));
  const shown = label.textContent;
  el.classList.add("is-title-editing");
  label.appendChild(input);
  input.focus();
  input.select();

  input.addEventListener("input", () => { label.firstChild.textContent = input.value || auto; });

  let finished = false;   // blur fires again while the input is torn down
  const finish = save => {
    if (finished) return;
    finished = true;
    const value = input.value;
    input.remove();
    el.classList.remove("is-title-editing");
    label.textContent = shown;
    if (save) commit(value);
  };
  input.addEventListener("blur", () => finish(true));
  input.addEventListener("keydown", e => {
    e.stopPropagation();          // not a shortcut: Delete, arrows, Esc are for typing
    if (e.key === "Enter") { e.preventDefault(); finish(true); el.focus?.(); }
    else if (e.key === "Escape") { e.preventDefault(); finish(false); el.focus?.(); }
  });
  for (const type of ["pointerdown", "pointerup", "click", "dblclick"]) input.addEventListener(type, e => e.stopPropagation());
}

// F2 on the selected card (or the header) renames it, as F2 renames a page pill.
document.addEventListener("keydown", e => {
  if (e.key !== "F2" || e.defaultPrevented || isTextField(e.target) || isTextField(document.activeElement)) return;
  if (e.target.closest?.('[role="tablist"]')) return;
  const key = selectedKey(state.selectedElement);
  const card = key && cardEl(key);
  if (!card || !canvas.contains(card)) return;
  e.preventDefault();
  startTitleEdit(key, card);
});

// The Element card's Title field commits at once (it has no layout effect, so
// it does not go through Apply).
{
  const field = document.getElementById("input-title");
  if (field) {
    field.maxLength = MAX_TITLE_LENGTH;
    field.addEventListener("change", () => {
      const id = state.selectedElement?.id;
      if (!id) return;
      commitTitle(id, field.value);
      field.value = state.getPage().elements[id]?.props?.title || "";
    });
    field.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); field.blur(); }
      else if (e.key === "Escape") {
        e.preventDefault();
        field.value = state.getPage().elements[state.selectedElement?.id]?.props?.title || "";
        field.blur();
      }
    });
  }
  // The header's Text field (in #sel-header), the same way.
  const headerField = document.getElementById("input-header-text");
  if (headerField) {
    headerField.maxLength = HEADER_TEXT_MAX;
    const shown = () => state.getPage().settings?.headerText || "";
    headerField.addEventListener("change", () => {
      commitHeaderText(headerField.value);
      headerField.value = shown();
    });
    headerField.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Enter") { e.preventDefault(); headerField.blur(); }
      else if (e.key === "Escape") { e.preventDefault(); headerField.value = shown(); headerField.blur(); }
    });
  }
}

// ===== V2 visual mode =====
// With body.visual-mode on, every card of a type that has a sample hook carries
// one .canvas-visual layer (ui/canvasVisual.js): the visual drawn with dummy
// data under the card's label and controls. The layer is built once, never
// mid-drag, refilled only when its key changes and removed when the mode ends.

const FADE_MS = 160;                       // the layers' fade; keep in step with style.css
let visualEpoch = 0;                       // bumped when styles or theme colors change

/** True while visual mode is on (body.visual-mode). */
export const isVisualMode = () => document.body.classList.contains("visual-mode");

const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

// The node the card's title is edited in: the visual's own title in visual
// mode, the card's label otherwise.
function titleHost(el) {
  const layer = el._parts?.visual;
  return (isVisualMode() && layer && visualTitleNode(layer)) || el._parts?.label;
}

// A render that changes only what the layers show (no page change, no history).
const redrawLayers = () => renderLayout(lastPreview ? { preview: lastPreview, motion: false, camera: true } : { motion: false, camera: true });

// The stage corner's Layout | Visuals switch shows the view: its thumb sits
// under the chosen option.
function syncViewSwitch(group, on) {
  group.dataset.view = on ? "visual" : "layout";
  for (const option of group.querySelectorAll("button[data-view]")) {
    const active = (option.dataset.view === "visual") === on;
    option.classList.toggle("active", active);
    option.setAttribute("aria-pressed", String(active));
  }
  syncThumb(group);
}

/** Turns visual mode on or off, remembers it and redraws the cards. */
export function setVisualMode(on) {
  on = !!on;
  const group = document.getElementById("view-switch");
  if (on !== isVisualMode()) {
    // The Element card's Sample data group shows with it: the card eases to its new height.
    animateCardRows(() => document.body.classList.toggle("visual-mode", on));
    // A flip ripples the switch, as a lock flip does (style.css .is-swapped).
    if (group && !reducedMotion()) replayClass(group, "is-swapped", durationMs("--slower"));
  }
  if (group) syncViewSwitch(group, on);
  updatePrefs({ visualMode: on });
  redrawLayers();
}

// Restored on boot; the switch's options choose it.
if (getPrefs().visualMode) document.body.classList.add("visual-mode");
{
  const group = document.getElementById("view-switch");
  if (group) {
    syncViewSwitch(group, isVisualMode());
    initThumb(group);
    group.addEventListener("click", e => {
      const option = e.target.closest("button[data-view]");
      if (option) setVisualMode(option.dataset.view === "visual");
    });
  }
}

// Styles saved or replaced, or the theme's colors or fonts changed (v3 fires
// kvapka:theme-palette): the cards restyle and every layer refills. Deferred
// to the end of the current task, so a project load has finished replacing
// the styles and the page before this reads them.
let refreshQueued = false;
function refreshVisuals() {
  visualEpoch++;
  if (refreshQueued) return;
  refreshQueued = true;
  queueMicrotask(() => { refreshQueued = false; redrawLayers(); });
}
onStylesChange(info => { if (info?.saved || info?.replaced) refreshVisuals(); });
document.addEventListener("kvapka:theme-palette", refreshVisuals);

/** Sets `key` of element `id`'s sample data from the typed text. True if the page changed. */
export function commitSample(id, key, raw) {
  const page = state.getPage();
  if (!page.elements[id]) return false;
  const before = cleanSample(page.elements[id].props?.sample);
  const after = cleanSample({ ...before, [key]: raw });
  if (JSON.stringify(after) === JSON.stringify(before)) return false;
  // Like the title: no layout effect, an empty sample removes the key.
  const r = state.tryEdit(p => setProps(p, id, { sample: Object.keys(after).length ? after : "" }), { reflow: false });
  if (!r.ok) return false;
  renderLayout();
  return true;
}

/** Shuffle data: the next seed, undoable through setProps. True if the page changed. */
export function shuffleSample(id) {
  const page = state.getPage();
  if (!page.elements[id]) return false;
  const before = cleanSample(page.elements[id].props?.sample);
  const after = cleanSample({ ...before, seed: ((before.seed || 0) + 1) % (MAX_SAMPLE_SEED + 1) });
  const r = state.tryEdit(p => setProps(p, id, { sample: Object.keys(after).length ? after : "" }), { reflow: false });
  if (!r.ok) return false;
  renderLayout();
  return true;
}
document.getElementById("btn-sample-shuffle")?.addEventListener("click", e => {
  const turn = e.currentTarget.querySelector("svg");
  if (turn) {
    turn.dataset.turn = String((Number(turn.dataset.turn) || 0) + 180);
    turn.style.transform = `rotate(${turn.dataset.turn}deg)`;
  }
  const id = state.selectedElement?.id;
  if (id) shuffleSample(id);
});

// The Element card's sample fields commit at once, like the Title field.
SAMPLE_FIELDS.forEach(({ id: fieldId, key }) => {
  const field = document.getElementById(fieldId);
  if (!field) return;
  const stored = () => {
    const value = state.getPage().elements[state.selectedElement?.id]?.props?.sample?.[key];
    return value || "";
  };
  field.addEventListener("change", () => {
    const id = state.selectedElement?.id;
    if (!id) return;
    commitSample(id, key, field.value);
    field.value = stored();
  });
  field.addEventListener("keydown", e => {
    e.stopPropagation();          // typing, not a shortcut
    if (e.key === "Enter") { e.preventDefault(); field.blur(); }
    else if (e.key === "Escape") { e.preventDefault(); field.value = stored(); field.blur(); }
  });
});

// An inspector width/height field is open for typing. Re-reading the
// selection would close it and drop the caret, so the render leaves it be.
// The size inputs are open while they are not hidden; the text fields (title,
// sample data) while one of them has the focus.
function inspectorFieldOpen() {
  const byId = id => document.getElementById(id);
  const sizeOpen = ["input-width", "input-height"].some(id => {
    const input = byId(id);
    return input && !input.classList.contains("hidden");
  });
  return sizeOpen || ["input-title", ...SAMPLE_FIELDS.map(f => f.id)].some(id => byId(id) && document.activeElement === byId(id));
}

// The plain fit, before the camera (ui/camera.js) zooms on top of it: the
// sheet in the content box of .stage-viewport less the strip that floats over
// its left edge on the desktop (camera.js baseFit), so a closed card leaves the
// sheet as large as it can be. Compact windows fit the same way (the stage
// ends above the bottom bar). Floors at 0.12 so tiny windows still render
// something usable.

function computeEffectiveScale() {
  const fit = baseFit();
  // Nothing to measure (another section has the work area): keep the last scale.
  return fit == null ? state.EFFECTIVE_SCALE || state.SCALE : Math.max(0.12, fit);
}

// The "+" add controls. Two workflows (R-D30, revised 2026-11-27):
//
// - With a mouse beside the strip (no action bar), the R6 hover workflow
//   stays for the users who know it: every "+" is on the canvas, revealed by
//   hovering its trigger (a resize handle right before it, or its own
//   invisible `zone` strip). A hidden "+" takes no clicks (style.css).
// - In action-bar mode (the bottom bar at ≤900px, or a coarse pointer):
//   select first, then act. A "+" exists only while one of its `owners` (the
//   element whose edge it sits on, or the two either side of a gap) is
//   selected, so a first tap can never land on one.
//
// Hover mode appends each control in its render order, right after its
// trigger, so the CSS sibling selectors (trigger:hover + canvas-add-btn,
// canvas-add-btn:hover + canvas-add-scope) work. Action-bar mode records the
// controls and placeAddControls() puts the selection's ones on the canvas, at
// the end of every render and again on a selection change (no render needed).
//
// The pieces, in this order:
//   1. `zone` (hover mode, optional): an invisible hover trigger. Omitted when
//      a resize handle in the DOM right before it is the trigger.
//   2. the circular "+" button.
//   3. the scope preview: an invisible rect matching the element the new one
//      goes next to, drawn only as a solid bar along `scope.edge` (the side it
//      will appear on).
//
// The button (input layer) and the scope preview (visual layer) are
// independent. A caller may nudge its button off a boundary to avoid another
// control while the preview still draws on the real insertion edge. So never
// fold positional nudges into `scope`.
//
// Coordinates are final canvas-relative px (already scaled by the caller),
// like every other #canvas child. The pieces hold no state: every render
// removes them with the rest of the chrome and builds them again.
let addControls = [];

function appendEdgeAddControl(control) {
  if (actionBarMode()) addControls.push(control);
  else drawAddControl(control, true);
}

// The ids of the elements under `node` (a row or col of the layout tree, or a
// leaf id): what a "+" on a container's edge belongs to.
const leafIds = node => (typeof node === "string" ? [node] : node.children.flatMap(leafIds));

function drawAddControl({ zone, btnPos, scope, onClick, title }, withZone) {
  if (withZone && zone) {
    const zoneEl = document.createElement("div");
    zoneEl.className = "canvas-add-zone";
    zoneEl.style.left = zone.left + "px";
    zoneEl.style.top = zone.top + "px";
    zoneEl.style.width = zone.width + "px";
    zoneEl.style.height = zone.height + "px";
    canvas.appendChild(zoneEl);
  }
  const btn = iconButton({ icon: "plus", label: title, className: "icon-circle canvas-add-btn glass squash" });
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

/** Action-bar mode: the selection's "+" controls, and no others. */
function placeAddControls() {
  if (!actionBarMode()) return;
  canvas.querySelectorAll(".canvas-add-btn, .canvas-add-scope").forEach(n => n.remove());
  const selected = state.selectedElement?.id;
  if (!selected) return;
  addControls.forEach(control => {
    if (control.owners.includes(selected)) drawAddControl(control, false);
  });
}

// A selection changed: in action-bar mode the "+" controls follow it without a render.
document.addEventListener("kvapka:selection", placeAddControls);

// The header's handles from the last render (renderLayout's chrome), shown
// only while the header is selected. Rebuilt like the rest of the chrome.
let headerHandles = [];
function placeHeaderHandles() {
  canvas.querySelectorAll(".header-handle").forEach(n => n.remove());
  if (state.selectedElement?.kind !== "title") return;
  headerHandles.forEach(draw => draw());
}
document.addEventListener("kvapka:selection", placeHeaderHandles);

// `opts.preview`: { page, layout, hideId } draws a candidate page (a drag's
// projection) instead of the live one: the same keyed patch and motion, but
// no chrome, no store, history, save, warnings or selection, and the card of
// `hideId` (the dragged element at its landing spot, shown by the drag's
// placeholder instead) is hidden. A plain renderLayout() returns the canvas
// to the live page.
//
// `opts.motion`: undefined (or "move") replays the change as movement (motion.js R1/R2),
// "swap" fades the new content in (R3, page/theme switch), false patches
// silently. app.js passes a resize Event, which reads as undefined; the size
// gate in playCanvas() skips it anyway.
//
// The cards are reconciled by element id: a survivor keeps its node and is
// patched in place (box, styles, classes, lock, label), a new id gets a new
// node, and a gone id's node is removed (motion.js keeps it as a fading
// ghost). A drag tick therefore creates no card nodes. The chrome between
// the cards holds no state and is rebuilt on every render, placed from the
// solved layout × EFFECTIVE_SCALE, never from a card's rendered box, which
// may be mid-glide.
export function renderLayout(opts) {
  const preview = opts && opts.preview ? opts.preview : null;
  // Every element gets its id before anything is keyed by it.
  if (!preview) ensureIds();
  const before = snapshotCanvas(canvas);
  // A drag's projection is remembered, so a camera frame mid-drag redraws it
  // instead of the live page.
  if (!opts || !opts.camera) lastPreview = preview;
  state.setEffectiveScale(cameraScale(computeEffectiveScale()));
  updateFitChip();

  const page = preview ? preview.page : state.getPage();
  const layout = preview ? preview.layout : state.getLayout();
  const hideId = preview ? preview.hideId : null;
  // The drag's style hook: a projection hides the dragged card (an element
  // id, or "title" for the title bar) where it would land.
  const hiddenAs = key => (key === hideId ? "hidden" : "");
  const v = layout.layout;
  const numbers = kindNumbers(page, state.activeTheme);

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
    // An id reused by another type (only possible across pages) gets a new
    // card; the old one goes without a ghost.
    if (el && !el.classList.contains(type)) {
      el.remove();
      el = null;
    }
    if (!el) el = buildCard(id, type);
    placed.push(el);
    return el;
  }

  // The parts every card patches the same way. `box` is in canvas px.
  function patch(el, type, box, labelText, lock, removeTitle, placeholder, auto) {
    styleCard(el, type);
    el.style.left = scale(box.x) + "px";
    el.style.top = scale(box.y) + "px";
    el.style.width = scale(box.w) + "px";
    el.style.height = scale(box.h) + "px";
    placeControls(el, scale(box.h));
    markLocked(el, lock.width, lock.height);
    const parts = el._parts;
    // An open title input lives inside the label: leave its text be.
    if (!el.classList.contains("is-title-editing")) parts.label.textContent = labelText;
    parts.label.classList.toggle("is-placeholder", placeholder);
    parts.auto = auto;
    el.setAttribute("aria-label", labelText);
    setLabel(parts.removeBtn, removeTitle);
    const flipped = syncLockButton(parts.lockBtn, lock.button, lock.title);
    if (flipped || parts.fresh) lockButtons.push(parts.lockBtn);
    parts.fresh = false;
    syncVisual(el, type, box, labelText, placeholder);
  }

  // Visual mode: the card's layer. New layers fade in together once the cards
  // are placed (`fresh`); a mid-drag projection only redraws layers that exist.
  const fresh = [];
  function syncVisual(el, type, box, labelText, placeholder) {
    const parts = el._parts;
    let layer = parts.visual;
    if (!(isVisualMode() && hasVisualLayer(type))) {
      if (layer && !layer._vz.leaving) dropLayer(el, layer);
      return;
    }
    if (!layer) {
      if (preview) return;
      layer = buildVisualLayer(type);
      el.insertBefore(layer, el.firstChild);      // under the label and the controls
      parts.visual = layer;
      el.classList.add("has-visual");
      fresh.push(layer);
    } else if (layer._vz.leaving) {
      showVisualLayer(layer);
    }
    // An open title input lives in the layer: leave it be until it closes.
    if (el.classList.contains("is-title-editing")) return;
    const theme = state.activeTheme;
    syncVisualLayer(layer, {
      id: el.dataset.id,
      userSample: page.elements[el.dataset.id]?.props?.sample,
      title: labelText,
      placeholder,
      styles: cardStyles(type, el.dataset.id),
      w: box.w,
      h: box.h,
      scale: state.EFFECTIVE_SCALE,
      minHeight: type === "slicer" ? theme.slicerHeight : type === "kpi" ? theme.kpiMinHeight : theme.minChartRowHeight,
      epoch: visualEpoch,
      locale: getLocale()
    });
  }

  // The mode is off: the layer fades, then goes (at once under reduced motion).
  function dropLayer(el, layer) {
    hideVisualLayer(layer);
    const remove = () => {
      if (el._parts.visual !== layer || !layer._vz.leaving) return;    // shown again meanwhile
      layer.remove();
      el._parts.visual = null;
      el.classList.remove("has-visual");
    };
    if (reducedMotion()) remove();
    else setTimeout(remove, FADE_MS + 20);
  }

  // Floored so fractional scale math can't round the box up past the space
  // computeEffectiveScale() measured.
  canvas.style.width = Math.floor(scale(state.CANVAS_WIDTH)) + "px";
  canvas.style.height = Math.floor(scale(state.CANVAS_HEIGHT)) + "px";
  // Drives the font-size of every generic element label (.canvas-element-label
  // in assets/style.css), so names scale with the canvas. It is 10px at the
  // base SCALE, clamped to stay legible (cameraMath labelSize). A camera move
  // draws at its end scale, so this is the end's size, and the labels ride the
  // move's transform (ui/camera.js never writes it mid-move).
  canvas.style.setProperty("--label-font-size", labelSize(state.EFFECTIVE_SCALE, state.SCALE) + "px");
  placeCamera();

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
    // Its rect, both sizes typed, no lock (selection.js headerSelection).
    const selectTitle = () => setSelected(headerSelection());
    title.addEventListener("click", (e) => {
      e.stopPropagation();
      selectTitle();
    });
    makeSelectable(title, selectTitle);
    // A press on it arms a header drag, as on a card (dnd/controller.js).
    title.addEventListener("pointerdown", (e) => armCardDrag(e, { header: true }, title));
    title.addEventListener("dblclick", (e) => {
      e.stopPropagation();
      startTitleEdit("title", title);
    });
    canvas.prepend(title);
  }
  // Placed from the solved header rect (HD-1: the page's height, width, align
  // and position applied). playCanvas() glides it like a card (motion.js CARD).
  const hd = v.header;
  title.style.left = scale(hd.x) + "px";
  title.style.top = scale(hd.y) + "px";
  title.style.width = scale(hd.w) + "px";
  title.style.height = scale(hd.h) + "px";
  // Its text, as the export writes it; the size shows in the Element card's
  // subtitle, as a card's does. An open editor owns the label.
  const titleLabel = title.firstChild;
  if (!title.classList.contains("is-title-editing")) titleLabel.textContent = headerTextOf(page);
  title.setAttribute("aria-label", t("canvas.header", { width: Math.round(hd.w), height: Math.round(hd.h) }));
  // Its look from Customize Elements (Header): font, size, bold and colour at
  // canvas scale, as the visuals are drawn; the background is Studio's only
  // (style.css drops it in visual mode, as the export does).
  const look = headerCss(getElementStyles(), state.EFFECTIVE_SCALE);
  Object.assign(titleLabel.style, look.text);
  setVar(title, "--el-bg", look.background);
  title.style.visibility = hiddenAs("title");

  // --- cards, in reading order ---------------------------------------------
  elementIdsInReadingOrder(page, state.activeTheme).forEach(id => {
    const box = layout.boxes.get(id);
    const at = locate(id, page);
    if (!box || !at) return;
    const type = cardType(at.type);
    const el = card(id, type);
    const kind = chartKindOf(page, id);
    const auto = labelOf(at.type, numbers.get(id), kind);
    setKindGlyph(el, kind);
    const custom = page.elements[id]?.props?.title;
    patch(el, type, box, custom || auto, lockState(page, at), removeTitle(type), !custom, auto);
    // [data-drag-source] marks the card being moved (set by the controller).
    el.style.visibility = hiddenAs(id);
  });

  if (fresh.length) {
    void canvas.offsetWidth;                    // the start state lands, then the fade runs
    fresh.forEach(showVisualLayer);
  }

  // A projection: the cards only. The gone ids leave as ghosts, as below.
  if (preview) {
    existing.forEach(el => el.remove());
    let prevCard = title;
    placed.forEach(el => {
      let next = prevCard.nextElementSibling;
      while (next && next.classList.contains("is-ghost")) next = next.nextElementSibling;
      if (next !== el) prevCard.after(el);
      prevCard = el;
    });
    playCanvas(canvas, before, opts);
    return;
  }

  // --- chrome ------------------------------------------------------------------
  // In the order it is appended after the cards. Each entry is a function, so
  // it runs once every card is in place.
  const chrome = [];
  addControls = [];
  const render = () => renderLayout();

  function handle(className, rect, describe) {
    const el = document.createElement("div");
    el.className = className;
    Object.entries(rect).forEach(([k, val]) => { el.style[k] = val + "px"; });
    attachDrag(el, describe, render);
    canvas.appendChild(el);
    return el;
  }

  const zones = page.zones;
  const slicerKey = slicerZoneKey();
  const boxesOf = ids => ids.map(id => layout.boxes.get(id)).filter(Boolean);
  const bottomOf = boxes => Math.max(...boxes.map(b => b.y + b.h));

  // The header's handles (HD-2), drawn only while it is selected (in both
  // control modes: select first, then drag): its bottom edge sets the height,
  // its free edge (both edges when centred) the width. Kept for
  // placeHeaderHandles(), which a selection change calls without a render.
  {
    const hd = v.header;
    const align = headerAlignOf(page);
    const edges = align === "center" ? ["left", "right"] : [align === "right" ? "left" : "right"];
    headerHandles = [
      () => handle("row-resize-handle header-handle", { left: scale(hd.x), width: scale(hd.w), top: scale(hd.y + hd.h) }, () => headerHeightDrag()),
      ...edges.map(edge => () => handle("chart-resize-handle header-handle",
        { left: scale(edge === "left" ? hd.x : hd.x + hd.w), top: scale(hd.y), height: scale(hd.h) }, () => headerWidthDrag(edge)))
    ];
  }

  // Slicers and KPI bands: a "+" on each card's growing edge, and one handle
  // along the band's bottom edge (every card in a band shares its height).
  state.activeTheme.sections.forEach(section => {
    const zone = zones[section.id];
    if (!zone || (section.type !== "slicers" && section.type !== "kpi")) return;

    if (zone.kind === "column") {
      const ids = zone.items;
      ids.forEach((id, i) => {
        const b = layout.boxes.get(id);
        if (!b) return;
        // Each item's bottom edge drags its own height. Its "+" below shows
        // with the item or the one under it (the gap between them).
        chrome.push(() => {
          handle("row-resize-handle", { left: scale(b.x), width: scale(b.w), top: scale(b.y + b.h) }, () => itemDrag(id));
          appendEdgeAddControl({
            owners: [id, ids[i + 1]],
            btnPos: { x: scale(b.x + b.w / 2), y: scale(b.y + b.h) },
            scope: { left: scale(b.x), top: scale(b.y), width: scale(b.w), height: scale(b.h), edge: "bottom" },
            onClick: () => handleAddSlicer(id),
            title: t("canvas.addSlicer")
          });
        });
      });
      // The column's inner edge: one handle for its shared width.
      const boxes = boxesOf(ids);
      if (boxes.length) {
        chrome.push(() => {
          const x = state.SLICER_SIDE === "right" ? boxes[0].x : boxes[0].x + boxes[0].w;
          const top = Math.min(...boxes.map(b => b.y));
          handle("chart-resize-handle", { left: scale(x), top: scale(top), height: scale(bottomOf(boxes)) - scale(top) }, () => columnDrag());
        });
      }
      return;
    }

    const ids = [...new Set(zone.rows.flat())];
    const isSlicers = section.id === slicerKey;
    // Each card's right edge: a width handle (G3) with the "+" beside it.
    // A seam between two neighbours is one handle trading their widths; the
    // last card of a row has its own, up to the band's edge. A span's handle
    // runs the height of the rows it covers. Kept 8 px short of the bottom so
    // the band-height handle and the span grips stay reachable.
    bandSeams(zone.rows).forEach(s => {
      const own = s.kind === "seam" ? s.a : s.id;
      const b = layout.boxes.get(own);
      const first = b && bandRowRect(zone, layout, own, s.rows[0], state.GAP_SMALL, section.id);
      const last = b && bandRowRect(zone, layout, own, s.rows[1], state.GAP_SMALL, section.id);
      const next = s.kind === "seam" ? layout.boxes.get(s.b) : null;
      if (!first || !last || (s.kind === "seam" && !next)) return;
      const x = s.kind === "seam" ? (scale(b.x + b.w) + scale(next.x)) / 2 : scale(b.x + b.w);
      const top = scale(first.y);
      const height = Math.max(scale(last.y + last.h) - top - 8, 12);
      chrome.push(() => {
        handle("chart-resize-handle band-seam-handle", { left: x, top, height },
          () => (s.kind === "seam" ? bandSeamDrag(s.a, s.b) : bandEdgeDrag(s.id)));
        appendEdgeAddControl({
          owners: s.kind === "seam" ? [s.a, s.b] : [s.id],
          btnPos: { x, y: top + height / 2 },
          scope: { left: scale(b.x), top: scale(b.y), width: scale(b.w), height: scale(b.h), edge: "right" },
          onClick: () => (isSlicers ? handleAddSlicer(own) : handleAddKpi(own)),
          title: t(isSlicers ? "canvas.addSlicer" : "canvas.addKpi")
        });
      });
    });
    const boxes = boxesOf(ids);
    const rect = layout.zones.get(section.id);
    const lim = bandLimits(page, state.activeTheme, section.id);
    const rowCount = zone.rows.filter(r => r.length).length;
    // Rows are unlimited (G4); the page-height check refuses one that won't fit.
    const canGrow = !!lim && rowCount > 0;
    if (boxes.length && rect) {
      chrome.push(() => {
        const bottom = scale(bottomOf(boxes));
        handle("row-resize-handle", { left: scale(rect.x), width: scale(rect.w), top: bottom }, () => bandDrag(section.id));
        // Between two rows: trades their heights, the band's total stays (V-D8).
        const rowGeo = layout.bandRows?.get(section.id);
        for (let i = 0; rowGeo && i < rowGeo.heights.length - 1; i++) {
          const y = scale(rowGeo.tops[i] + rowGeo.heights[i] + state.GAP_SMALL / 2);
          handle("row-resize-handle band-row-seam", { left: scale(rect.x), width: scale(rect.w), top: y }, () => bandRowSeamDrag(section.id, i));
        }
        // A new row below the last one, while the band may grow. Its "+" sits
        // at the band's left end, clear of the span grips centred on the cards.
        if (canGrow) {
          appendEdgeAddControl({
            owners: zone.rows.filter(row => row.length).at(-1),
            btnPos: { x: scale(rect.x) + 16, y: bottom },
            scope: { left: scale(rect.x), top: scale(rect.y), width: scale(rect.w), height: bottom - scale(rect.y), edge: "bottom" },
            onClick: () => (isSlicers ? handleAddSlicerRow() : handleAddKpiRow(section.id)),
            title: t("dnd.label.newRow")
          });
        }
      });
    }
    // The span grips (phase D): a short grip centred on each card's bottom
    // edge, in a band that has two rows or may grow. The band-height handle
    // runs along the band's whole bottom edge; the grips sit above it
    // (z-index), so a press on a grip sets the span and anywhere else on that
    // edge the band height. Kept short so both stay easy to reach.
    if (rowCount >= 2 || canGrow) {
      ids.forEach(id => {
        const b = layout.boxes.get(id);
        if (!b) return;
        // A dropdown slicer is one row (V-D7): it gets no grip to span with.
        if (page.elements[id]?.type === "slicer" && slicerModeOf(page, id) === "dropdown") return;
        chrome.push(() => {
          const grip = document.createElement("div");
          grip.className = "span-handle";
          grip.title = t("canvas.spanHandle");
          grip.style.left = scale(b.x + b.w / 2) + "px";
          grip.style.top = scale(b.y + b.h) + "px";
          attachSpanDrag(grip, id, render);
          canvas.appendChild(grip);
        });
      });
    }
  });

  // Content: every container gets a handle on each boundary between its
  // children (widths in a row, heights in a col, at any depth) with a "+"
  // beside it; a top-level row also gets a "+" on its outer edges, and the
  // seams between top-level rows a handle and a "+ row below".
  const idOf = node => (typeof node === "string" ? node : node.id);
  // The "+" title: a KPI in content gets "Add KPI …", a chart "Add Chart …".
  const addTitle = (id, side) => t(page.elements[id]?.type === "kpi" ? `canvas.addKpi${side}` : `canvas.addChart${side}`);

  function rowChrome(row, topLevel) {
    const kids = row.children;
    kids.forEach((child, i) => {
      const cid = idOf(child);
      const r = rectOf(cid, layout);
      if (!r) return;
      const left = scale(r.x), top = scale(r.y), width = scale(r.w), height = scale(r.h);
      // The outer edges of a top-level row: a "+" on each.
      if (topLevel && i === 0) {
        chrome.push(() => appendEdgeAddControl({
          owners: leafIds(child),
          zone: { left: left - 8, top, width: 16, height },
          btnPos: { x: left, y: top + height / 2 },
          scope: { left, top, width, height, edge: "left" },
          onClick: () => handleAddChartBeside(cid, "left"),
          title: addTitle(cid, "Left")
        }));
      }
      if (topLevel && i === kids.length - 1) {
        const right = scale(r.x + r.w);
        chrome.push(() => appendEdgeAddControl({
          owners: leafIds(child),
          zone: { left: right - 8, top, width: 16, height },
          btnPos: { x: right, y: top + height / 2 },
          scope: { left, top, width, height, edge: "right" },
          onClick: () => handleAddChartBeside(cid, "right"),
          title: addTitle(cid, "Right")
        }));
      }
      if (typeof child !== "string") colChrome(child);
      if (i >= kids.length - 1) return;

      const nextId = idOf(kids[i + 1]);
      const n = rectOf(nextId, layout);
      if (!n) return;
      const mid = (scale(r.x + r.w) + scale(n.x)) / 2;
      chrome.push(() => {
        handle("chart-resize-handle", { left: mid, top, height }, () => pairDrag(cid, nextId));
        // One shared "+" for the gap, for either child beside it. Scoped to
        // the child left of the gap: the new chart lands to its right and
        // pushes the rest of the row along.
        appendEdgeAddControl({
          owners: [...leafIds(child), ...leafIds(kids[i + 1])],
          btnPos: { x: mid, y: top + height / 2 },
          scope: { left, top, width, height, edge: "right" },
          onClick: () => handleAddChartBeside(cid, "right"),
          title: addTitle(cid, "Right")
        });
      });
    });
  }

  // How many nested cols end on col's bottom edge below it: the cols in its
  // last child row, and theirs, counted down the deepest chain.
  const EDGE_ADD_STEP = 16;
  function colsBelow(col) {
    const lastKid = col.children[col.children.length - 1];
    if (typeof lastKid === "string") return 0;
    return lastKid.children.reduce((m, k) => (typeof k === "string" ? m : Math.max(m, 1 + colsBelow(k))), 0);
  }

  function colChrome(col) {
    const kids = col.children;
    const cr = rectOf(col.id, layout);
    kids.forEach((child, s) => {
      const cid = idOf(child);
      if (typeof child !== "string") rowChrome(child, false);
      if (s >= kids.length - 1) return;
      const cur = rectOf(cid, layout);
      const nextId = idOf(kids[s + 1]);
      const next = rectOf(nextId, layout);
      if (!cur || !next) return;
      const left = scale(cur.x);
      const top = (scale(cur.y + cur.h) + scale(next.y)) / 2;
      const width = scale(cur.w);
      // No handle when either side's height is locked: nothing to give.
      const holder = id => page.elements[id] ?? locate(id, page)?.ref;
      const draggable = !isLocked(holder(cid), "h") && !isLocked(holder(nextId), "h");
      chrome.push(() => {
        if (draggable) handle("stack-resize-handle", { left, width, top }, () => pairDrag(cid, nextId));
        appendEdgeAddControl({
          owners: [...leafIds(child), ...leafIds(kids[s + 1])],
          zone: draggable ? null : { left, top: top - 7, width, height: 14 },
          btnPos: { x: left + width / 2, y: top },
          // Scoped to the chart above the gap: the new one lands below it.
          scope: { left, top: scale(cur.y), width, height: scale(cur.h), edge: "bottom" },
          onClick: () => handleAddStackChart(cid),
          title: addTitle(cid, "Below")
        });
      });
    });
    // The col's bottom edge: a "+" that adds below its last chart. It sits a
    // few px above the row boundary, so it doesn't overlap the row's own "+"
    // and handle there; the scope still draws on the last chart's real edge.
    // Nested cols ending on the same edge each sit one step higher than the
    // ones inside them (the outer cols are the taller ones), so no "+" covers
    // another and each stays in its own col.
    const lastId = idOf(kids[kids.length - 1]);
    const last = rectOf(lastId, layout);
    if (!cr || !last) return;
    const btnY = Math.max(scale(cr.y) + 10, scale(cr.y + cr.h) - 10 - EDGE_ADD_STEP * colsBelow(col));
    chrome.push(() => appendEdgeAddControl({
      owners: leafIds(kids[kids.length - 1]),
      zone: { left: scale(cr.x), top: btnY - 7, width: scale(cr.w), height: 14 },
      btnPos: { x: scale(cr.x + cr.w / 2), y: btnY },
      scope: { left: scale(last.x), top: scale(last.y), width: scale(last.w), height: scale(last.h), edge: "bottom" },
      onClick: () => handleAddStackChart(lastId),
      title: addTitle(lastId, "Below")
    }));
  }

  state.activeTheme.sections.filter(s => s.type === "charts").forEach(section => {
    const zone = zones[section.id];
    if (!zone || zone.kind !== "content") return;
    const rows = zone.rows;
    rows.forEach((row, i) => {
      rowChrome(row, true);
      const a = rectOf(row.id, layout);
      if (!a) return;
      const fullRow = { left: scale(v.contentLeft), top: scale(a.y), width: scale(v.contentWidth), height: scale(a.h), edge: "bottom" };
      const next = rows[i + 1] ? rectOf(rows[i + 1].id, layout) : null;
      if (!next) {
        // The zone's last row: a "+" on its bottom edge adds a row after it.
        const top = scale(a.y + a.h);
        chrome.push(() => appendEdgeAddControl({
          owners: leafIds(row),
          zone: { left: scale(v.contentLeft), top: top - 7, width: scale(v.contentWidth), height: 14 },
          btnPos: { x: scale(v.contentLeft + v.contentWidth / 2), y: top },
          scope: fullRow,
          onClick: () => handleAddChartRow(row.id),
          title: t("canvas.addChartRowBelow")
        }));
        return;
      }
      const midY = (scale(a.y + a.h) + scale(next.y)) / 2;
      // A col roughly centred in the row above has its own bottom "+" almost
      // on this one. Nudge this one aside so both stay clickable.
      const rowCenterX = v.contentLeft + v.contentWidth / 2;
      const centredCol = row.children.some(c => {
        if (typeof c === "string") return false;
        const r = rectOf(c.id, layout);
        return r && Math.abs((r.x + r.w / 2) - rowCenterX) * state.EFFECTIVE_SCALE < 32;
      });
      const btnX = scale(rowCenterX) + (centredCol ? -40 : 0);
      chrome.push(() => {
        // The content box, not the whole canvas: in a vertical layout it
        // stops beside the slicer column.
        handle("row-resize-handle", { left: scale(v.contentLeft), width: scale(v.contentWidth), top: midY }, () => pairDrag(row.id, rows[i + 1].id));
        appendEdgeAddControl({
          owners: [...leafIds(row), ...leafIds(rows[i + 1])],
          btnPos: { x: btnX, y: midY },
          // The whole row above: unlike a col's bottom "+" (one column wide).
          scope: fullRow,
          onClick: () => handleAddChartRow(row.id),
          title: t("canvas.addChartRowBelow")
        });
      });
    });
  });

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

  chrome.forEach(add => add());
  placeAddControls();
  placeHeaderHandles();

  // A lock button that is new or just flipped may be under the cursor that
  // clicked it. Without this its icon would flip to the opposite state at
  // once and the click would look like it did nothing (see
  // .icon-btn.suppress-hover in style.css).
  lockButtons.forEach(suppressHoverIfCursorOver);

  // The selection follows its element across inserts and removals. If the
  // element is gone, nothing is selected; if what it can edit changed (a col
  // that collapsed to this chart, a chart that was split), it is read afresh.
  const selected = state.selectedElement;
  if (selected?.kind === "title") {
    if (!inspectorFieldOpen()) setSelected(headerSelection(), { preservePending: true });
  } else if (selected?.id) {
    const now = selectionFor(selected.id);
    if (!now) setSelected(null);
    else if (JSON.stringify(now.editable) !== JSON.stringify(selected.editable) || now.zoneKey !== selected.zoneKey) selectElement(selected.id);
    else if (!inspectorFieldOpen()) setSelected(now, { preservePending: true });
  }

  // The action bar follows the selected card (compact mode, coarse pointer).
  syncActionBar();

  // A camera frame changed only the scale: the page, its warnings, the
  // session and the undo history are as they were.
  if (opts && opts.camera) {
    syncSelectionLockState();
    syncSlicerFill();
    playCanvas(canvas, before, opts);
    return;
  }
  // Layout conditions become warnings here, once per render. The engine's
  // fit-only codes are for refusals, not the bell.
  syncLayoutDiagnostics(layout.diagnostics.filter(d => !isEngineOnly(d.code)));
  renderWarnings();
  syncSelectionLockState();
  syncSlicerFill();
  playCanvas(canvas, before, opts);
  // Every page change ends in a render, so this is the one place that saves
  // the session (state/persist.js) and records undo (state/history.js).
  scheduleSave();
  noteChange();
}

// The action bar (ui/actionBar.js) acts through the same handlers as the card's
// own buttons, and reads their labels from the same place.
initActionBar({
  selectedId: () => state.selectedElement?.id ?? null,
  card: id => cardEl(id),
  describe: id => {
    const at = locate(id);
    if (!at || at.kind !== "element") return null;
    const lock = lockState(state.getPage(), at);
    return { locked: lock.button, lockLabel: lock.title, removeLabel: removeTitle(at.type) };
  },
  lock: toggleElementLock,
  remove: removeElement
});
