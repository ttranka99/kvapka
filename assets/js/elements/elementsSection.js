// assets/js/elements/elementsSection.js
//
// The rail's "Customize Elements" section: styles of slicers, KPI cards and
// charts, for every page and for the Power BI export.
//
// Controls on the left, a live mock on the right, like the layout editor
// (theme/themeEditor.js). They are linked: hovering a control outlines its
// part of the mock, and hovering a part lights its controls. A slider writes
// CSS variables on the mock each frame (elementPreview.js applyStyles) and
// draws a guide for the value (radius arcs, padding bands, text rulers...).
// "Highlight changes" marks everything that differs from the defaults, and
// holding "Compare" shows the defaults.
//
// Edits go into a draft (elementStyles.js). Save & Apply hands it to the
// project (canvas, export, project file), Discard drops it, and leaving with
// unsaved edits asks which. The draft has its own undo history: while this
// section is open, the top bar's undo / redo and Ctrl+Z / Ctrl+Y act on it
// (state/history.js setHistoryDelegate).
//
// Motion follows ui/motion.js. A discrete change (switch, choice, reset, undo)
// eases the mock to its new look. A drag never eases; it follows the pointer
// frame by frame (R5).

import {
  ELEMENT_TYPES,
  STYLE_TARGETS,
  PAGE_TYPE,
  FONTS,
  THEME_COLORS,
  SHADOW_PRESETS,
  fieldsFor,
  fieldFor,
  groupsFor,
  groupLabel,
  fieldLabel,
  typeLabel,
  changedKeys,
  defaultElementStyles,
  resolveColor
} from "./elementStyleModel.js";
import {
  getDraftStyles,
  hasUnsavedDraft,
  unsavedTypes,
  saveDraft,
  discardDraft,
  setField,
  setFields,
  commitStyles,
  resetStyles,
  undoStyles,
  redoStyles,
  canUndoStyles,
  canRedoStyles,
  onStylesChange
} from "./elementStyles.js";
import { buildFrame, applyStyles, frameSize, showGuide, hideGuides, pulse } from "./elementPreview.js";
import { initPageStyle, pageBackgroundCss } from "./pageStyle.js";
import {
  getPbiThemes,
  getActivePbiTheme,
  setActivePbiTheme,
  addPbiTheme,
  deletePbiTheme,
  findPbiTheme,
  parsePbiTheme,
  initPbiTheme,
  KVAPKA_THEME
} from "../theme/pbiThemeStore.js";
import { MAX_FILE_BYTES } from "../model/util.js";
import { setHistoryDelegate, syncHistoryButtons } from "../state/history.js";
import { icon } from "../ui/icon.js";
import { iconButton } from "../ui/iconButton.js";
import { el } from "../visuals/previewDom.js";
import { createSwitch } from "../ui/switch.js";
import { initThumb, syncThumb } from "../ui/thumb.js";
import { bindRoving, syncRoving } from "../ui/roving.js";
import { durationMs, leave } from "../ui/motion.js";
import { choiceDialog, confirmDialog } from "../ui/dialog.js";
import { setRailDot } from "../ui/rail.js";
import { addWarning } from "../ui/warnings.js";
import { t, onLocaleChange } from "../i18n/i18n.js";

let root = null;
let activeType = STYLE_TARGETS[0];   // the page, the first tab
let zoomMode = "fit";              // "fit" | one of ZOOM_STEPS
let showChanges = false;
let comparing = false;
let highlightedPart = null;
const collapsed = new Set();       // group ids folded by the user, this session
const paddingLinked = {};          // type → whether padding is edited as one value

// Rebuilt per type: the field rows, keyed by field key.
let rows = new Map();
let stageFrame = null;
let stripFrames = {};

const PADDING_SIDES = ["top", "right", "bottom", "left"];

const values = () => getDraftStyles()[activeType];
const isOpen = () => document.body.classList.contains("section-prvky");

// --- Public API ---------------------------------------------------------------

export function initElementsSection() {
  // The canvas paints the saved page background whether or not this
  // section is ever opened.
  initPageStyle();
  // The company theme in use last time, applied before anything is drawn.
  initPbiTheme();

  root = document.getElementById("section-prvky");
  if (!root) return;

  // A company theme was applied, from here or from a project: the swatches,
  // font lists and every mock are rebuilt from the new palette.
  document.addEventListener("kvapka:theme-palette", () => {
    if (root.firstChild) build();
  });

  onStylesChange(info => {
    if (!root.firstChild) return;
    if (info.all) {
      // Undo, redo, reset, discard, project opened: anything may have
      // changed, so re-read the values and ease the mock to them.
      tween();
      syncAll();
    } else if (info.type) {
      // A drag's frames are instant; a click's change eases.
      if (!info.transient) tween();
      syncField(info.type, info.key);
    }
    syncHead();
    syncHistoryButtons();
  });

  setHistoryDelegate({
    active: isOpen,
    undo: undoStyles,
    redo: redoStyles,
    canUndo: canUndoStyles,
    canRedo: canRedoStyles
  });

  onLocaleChange(() => {
    if (root.firstChild) build();
  });

  window.addEventListener("resize", () => { if (isOpen()) fitZoom(); });
}

/**
 * Before the rail leaves this section: with an unsaved draft, asks to save,
 * discard or stay. Resolves whether to go ahead.
 */
export async function confirmLeaveElements() {
  commitStyles();
  if (!hasUnsavedDraft()) return true;
  const answer = await choiceDialog({
    title: t("elements.leave.title"),
    message: t("elements.leave.text"),
    cancelLabel: t("elements.leave.stay"),
    choices: [
      { label: t("elements.leave.discard"), value: "discard", danger: true },
      { label: t("elements.leave.save"), value: "save", primary: true }
    ]
  });
  if (answer === "save") save();
  else if (answer === "discard") discardDraft();
  return answer !== null;
}

function save() {
  if (!saveDraft()) return;
  addWarning(t("elements.saved"), "info");
  // A ring breathes out of the mock: the look it shows is now the project's
  // (motion.js R7).
  if (stageFrame) pulse(stageFrame, "container");
}

/** Called by the rail when the section comes on screen. */
export function openElementsSection() {
  if (!root) return;
  if (!root.firstChild) build();
  // The template may have changed since, and the page mock follows its shape.
  else syncAll();
  syncHistoryButtons();
}

// --- Building -----------------------------------------------------------------

function build() {
  root.innerHTML = "";
  const card = el("div", "elements__card");
  card.appendChild(buildHead());

  const body = el("div", "elements__body");
  const controls = el("div", "elements__controls");
  controls.setAttribute("aria-label", t("elements.controls"));
  controls.setAttribute("role", "region");
  body.appendChild(controls);
  body.appendChild(buildStage());
  card.appendChild(body);
  root.appendChild(card);

  selectType(activeType, { force: true });
}

function buildHead() {
  // Like the layout editor's head: what is edited on the left, commit buttons
  // on the right, Save & Apply last (theme/themeEditor.js).
  const head = el("div", "elements__head");

  const heading = el("div", "elements__heading");
  heading.appendChild(el("h2", "elements__title", t("elements.title")));
  heading.appendChild(el("p", "elements__lead", t("elements.lead")));
  head.appendChild(heading);

  const types = el("div", `segmented segmented--${STYLE_TARGETS.length} elements__types`);
  types.setAttribute("role", "tablist");
  types.setAttribute("aria-label", t("elements.typesLabel"));
  STYLE_TARGETS.forEach(type => {
    const button = el("button", "template-option elements__type");
    button.type = "button";
    button.dataset.type = type;
    button.setAttribute("role", "tab");
    button.appendChild(el("span", "elements__type-label", typeLabel(type)));
    // Lit while this type has edits that aren't saved yet.
    button.appendChild(el("span", "elements__type-dot"));
    button.addEventListener("click", () => selectType(type));
    types.appendChild(button);
  });
  bindRoving(types, ".elements__type");
  head.appendChild(types);
  // One slate pill slides to the chosen type (ui/thumb.js).
  initThumb(types);

  const actions = el("div", "elements__head-actions");
  const discard = el("button", "btn btn-secondary elements__discard");
  discard.type = "button";
  discard.appendChild(el("span", null, t("elements.discard")));
  discard.addEventListener("click", () => discardDraft());
  actions.appendChild(discard);

  // Unsaved edits show as a dot on the save button (and on the rail and the
  // type tabs), not as text.
  const saveBtn = el("button", "btn btn-primary elements__save");
  saveBtn.type = "button";
  saveBtn.appendChild(el("span", null, t("elements.save")));
  saveBtn.appendChild(el("span", "elements__save-dot"));
  saveBtn.addEventListener("click", save);
  actions.appendChild(saveBtn);

  head.appendChild(actions);
  return head;
}

const TOOL_ICONS = {
  highlight: icon("highlight"),
  compare: icon("compare"),
  minus: icon("minus"),
  plus: icon("zoom-in"),
  fit: icon("fit")
};

// An icon-only button in the voice of the top bar's undo / redo.
function toolButton(iconHtml, label, className) {
  return iconButton({ html: iconHtml, label, className: `btn btn-ghost elements__tool ${className}` });
}

// The zoom levels − and + step through. "Fit" fills the viewport.
const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2];

function buildStage() {
  const stage = el("div", "elements__stage");

  // Like the layout editor's stage toolbar: a label, tools on the right.
  const toolbar = el("div", "elements__toolbar");
  toolbar.appendChild(el("span", "elements__toolbar-label", t("elements.preview")));
  const tools = el("div", "elements__tools");

  const highlight = toolButton(TOOL_ICONS.highlight, t("elements.highlightTitle"), "elements__highlight");
  highlight.setAttribute("aria-pressed", String(showChanges));
  highlight.addEventListener("click", () => {
    showChanges = !showChanges;
    highlight.setAttribute("aria-pressed", String(showChanges));
    syncChangeMarks();
  });
  tools.appendChild(highlight);

  const compare = toolButton(TOOL_ICONS.compare, t("elements.compareTitle"), "elements__compare");
  compare.addEventListener("pointerdown", e => { e.preventDefault(); startCompare(); });
  ["pointerup", "pointerleave", "pointercancel", "blur"].forEach(ev => compare.addEventListener(ev, endCompare));
  compare.addEventListener("keydown", e => {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); startCompare(); }
  });
  compare.addEventListener("keyup", e => { if (e.key === " " || e.key === "Enter") endCompare(); });
  tools.appendChild(compare);

  const reset = toolButton(icon("reset"), t("elements.resetType"), "elements__reset");
  reset.addEventListener("click", () => resetStyles(activeType));
  tools.appendChild(reset);

  toolbar.appendChild(tools);
  stage.appendChild(toolbar);

  const viewport = el("div", "elements__viewport");
  viewport.appendChild(el("div", "elements__zoom-box"));
  viewport.appendChild(el("span", "elements__badge", t("elements.compareBadge")));
  viewport.appendChild(buildZoomControl());
  stage.appendChild(viewport);

  // The visuals together, as they will sit next to each other in the report,
  // on the page's (draft) background.
  const strip = el("div", "elements__strip");
  strip.appendChild(el("span", "elements__strip-label", t("elements.strip")));
  const row = el("div", "elements__strip-row");
  stripFrames = {};
  ELEMENT_TYPES.forEach(type => {
    const button = el("button", "elements__strip-item");
    button.type = "button";
    button.dataset.type = type;
    button.title = typeLabel(type);
    button.setAttribute("aria-label", typeLabel(type));
    const frame = buildFrame(type, { inline: true });   // a button holds spans, not divs
    frame.setAttribute("aria-hidden", "true");
    button.appendChild(frame);
    button.addEventListener("click", () => selectType(type));
    row.appendChild(button);
    stripFrames[type] = frame;
  });
  strip.appendChild(row);
  strip.appendChild(el("p", "elements__note", `${t("elements.hint")} ${t("elements.themeNote")}`));
  stage.appendChild(strip);

  return stage;
}

// The zoom: a small floating pill in the preview's bottom-right corner.
// − / + step it; the percentage (or the fit icon) fits.
function buildZoomControl() {
  const pill = el("div", "elements__zoom");
  pill.setAttribute("role", "group");
  pill.setAttribute("aria-label", t("elements.zoom"));

  const out = toolButton(TOOL_ICONS.minus, t("elements.zoomOut"), "elements__zoom-out");
  out.addEventListener("click", () => stepZoom(-1));
  pill.appendChild(out);

  const value = el("button", "elements__zoom-value");
  value.type = "button";
  value.title = t("elements.zoomFit");
  value.addEventListener("click", () => { zoomMode = "fit"; fitZoom(); });
  pill.appendChild(value);

  const zoomIn = toolButton(TOOL_ICONS.plus, t("elements.zoomIn"), "elements__zoom-in");
  zoomIn.addEventListener("click", () => stepZoom(1));
  pill.appendChild(zoomIn);

  const fit = toolButton(TOOL_ICONS.fit, t("elements.zoomFit"), "elements__zoom-fit");
  fit.addEventListener("click", () => { zoomMode = "fit"; fitZoom(); });
  pill.appendChild(fit);

  return pill;
}

function stepZoom(direction) {
  const zoom = currentZoom();
  const next = direction > 0
    ? ZOOM_STEPS.find(z => z > zoom + 0.001)
    : [...ZOOM_STEPS].reverse().find(z => z < zoom - 0.001);
  if (next === undefined) return;
  zoomMode = next;
  fitZoom();
}

function selectType(type, { force = false } = {}) {
  if (type === activeType && !force) return;
  commitStyles();
  activeType = type;
  highlightedPart = null;

  root.querySelectorAll(".elements__type").forEach(button => {
    const active = button.dataset.type === type;
    button.classList.toggle("active", active);
    button.setAttribute("aria-selected", String(active));
  });
  syncRoving(root.querySelector(".elements__types"), ".elements__type");
  syncThumb(root.querySelector(".elements__types"));
  root.querySelectorAll(".elements__strip-item").forEach(button => {
    button.classList.toggle("is-active", button.dataset.type === type);
  });

  // Another type is new content, not a changed one (motion.js R3): the old
  // mock fades out as the new one comes in, and the controls cascade in.
  buildControls({ animate: !force });
  buildMock({ animate: !force });
  syncAll();
}

// --- The mock -----------------------------------------------------------------

function buildMock({ animate = false } = {}) {
  const box = root.querySelector(".elements__zoom-box");
  const old = stageFrame;
  if (old && animate) {
    old.classList.add("is-leaving");
    leave(old, () => old.remove());
  } else {
    box.innerHTML = "";
  }
  stageFrame = buildFrame(activeType);
  if (animate) stageFrame.classList.add("m-enter");
  box.appendChild(stageFrame);

  // Hovering a part of the mock lights the controls that change it.
  stageFrame.querySelectorAll("[data-part]").forEach(node => {
    node.addEventListener("mouseover", e => {
      if (e.target.closest("[data-part]") === node) setHighlight(node.dataset.part, "mock");
    });
  });
  stageFrame.addEventListener("mouseleave", () => setHighlight(null));

  // The page has no corners or padding to drag.
  if (activeType === PAGE_TYPE) return;
  stageFrame.appendChild(radiusHandle());
  stageFrame.appendChild(contentOutline());
}

// Zoom is a transform on the box holding the mock, so the mock keeps Power
// BI's px. "Fit" fills the viewport, between 50 and 200 %.
function fitZoom() {
  if (!stageFrame) return;
  const viewport = root.querySelector(".elements__viewport");
  const box = root.querySelector(".elements__zoom-box");
  const [w, h] = frameSize(activeType, values()) || [0, 0];
  let zoom = zoomMode;
  if (zoomMode === "fit") {
    // Room for the guides' tags, the shadow and the zoom pill.
    const available = Math.min((viewport.clientWidth - 96) / w, (viewport.clientHeight - 136) / h);
    zoom = Math.max(0.5, Math.min(2, Math.floor(available * 20) / 20 || 1));
  }
  box.style.setProperty("--zoom", String(zoom));
  box.style.width = `${w * zoom}px`;
  box.style.height = `${h * zoom}px`;

  const value = root.querySelector(".elements__zoom-value");
  if (value) value.textContent = `${Math.round(zoom * 100)} %`;
  root.querySelector(".elements__zoom-fit")?.setAttribute("aria-pressed", String(zoomMode === "fit"));
  const outBtn = root.querySelector(".elements__zoom-out");
  if (outBtn) outBtn.disabled = zoom <= ZOOM_STEPS[0] + 0.001;
  const inBtn = root.querySelector(".elements__zoom-in");
  if (inBtn) inBtn.disabled = zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 0.001;
}

function currentZoom() {
  const box = root.querySelector(".elements__zoom-box");
  return Number(box.style.getPropertyValue("--zoom")) || 1;
}

// Drag the pink dot on the bottom-right corner to set the radius. The dot
// sits on the arc; the radius follows it along the diagonal.
function radiusHandle() {
  const handle = el("span", "el-handle el-handle--radius");
  handle.title = t("elements.handleRadius");
  handle.addEventListener("pointerdown", e => {
    e.preventDefault();
    e.stopPropagation();
    handle.setPointerCapture(e.pointerId);
    const field = fieldFor(activeType, "border.radius");
    const rect = stageFrame.getBoundingClientRect();
    const zoom = currentZoom();
    stageFrame.classList.add("is-dragging");
    const move = ev => {
      const fromCorner = ((rect.right - ev.clientX) + (rect.bottom - ev.clientY)) / 2 / zoom;
      const r = Math.round(fromCorner / (1 - Math.SQRT1_2));
      setField(activeType, field.key, Math.max(field.min, Math.min(field.max, r)), { transient: true });
      showGuide(stageFrame, field, values(), field.part);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      handle.removeEventListener("pointercancel", up);
      stageFrame.classList.remove("is-dragging");
      commitStyles();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
    handle.addEventListener("pointercancel", up);
  });
  return handle;
}

// The content box, outlined on hover, with a grip mid-edge. Drag a grip to
// set that side's padding (all sides while linked). Striped padding bands and
// the value show while dragging.
function contentOutline() {
  const outline = el("div", "el-content");
  PADDING_SIDES.forEach(side => outline.appendChild(paddingGrip(side)));
  return outline;
}

function paddingGrip(side) {
  const grip = el("span", `el-grip el-grip--${side}`);
  grip.title = t("elements.handlePadding");
  grip.addEventListener("pointerdown", e => {
    e.preventDefault();
    e.stopPropagation();
    grip.setPointerCapture(e.pointerId);
    const field = fieldFor(activeType, `padding.${side}`);
    const rect = stageFrame.getBoundingClientRect();
    const zoom = currentZoom();
    stageFrame.classList.add("is-dragging");
    grip.classList.add("is-active");
    const move = ev => {
      const fromEdge = {
        top: ev.clientY - rect.top,
        bottom: rect.bottom - ev.clientY,
        left: ev.clientX - rect.left,
        right: rect.right - ev.clientX
      }[side] / zoom;
      const border = values()["border.show"] ? values()["border.width"] : 0;
      const p = Math.max(field.min, Math.min(field.max, Math.round(fromEdge - border)));
      setPadding(p, isPaddingLinked() ? PADDING_SIDES : [side], true);
      showGuide(stageFrame, field, values(), field.part);
    };
    const up = () => {
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      stageFrame.classList.remove("is-dragging");
      grip.classList.remove("is-active");
      commitStyles();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  return grip;
}

// --- Controls -----------------------------------------------------------------

// A fold that eases open and shut, using the .collapsible grid-rows pattern
// (style.css). Holds `content`.
function collapsible(content, expanded) {
  const outer = el("div", "collapsible" + (expanded ? " expanded" : ""));
  const inner = el("div", "collapsible-inner");
  inner.appendChild(content);
  outer.appendChild(inner);
  return outer;
}

function buildControls({ animate = false } = {}) {
  const pane = root.querySelector(".elements__controls");
  pane.innerHTML = "";
  rows = new Map();
  pane.appendChild(buildThemeBlock());

  groupsFor(activeType).forEach((group, index) => {
    const section = el("section", "el-group");
    section.dataset.group = group.id;
    section.classList.toggle("is-collapsed", collapsed.has(group.id));
    if (animate) {
      section.classList.add("m-enter");
      section.style.animationDelay = `${Math.min(index, 6) * 20}ms`;
    }

    const head = el("div", "el-group__head");
    const toggleBtn = el("button", "el-group__toggle");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", String(!collapsed.has(group.id)));
    toggleBtn.appendChild(el("span", "el-group__title", groupLabel(group.id)));
    toggleBtn.appendChild(el("span", "el-group__dot"));
    toggleBtn.insertAdjacentHTML("beforeend", icon("chevron", "el-group__chevron"));
    toggleBtn.addEventListener("click", () => {
      const fold = !section.classList.contains("is-collapsed");
      section.classList.toggle("is-collapsed", fold);
      groupFold.classList.toggle("expanded", !fold);
      toggleBtn.setAttribute("aria-expanded", String(!fold));
      if (fold) collapsed.add(group.id); else collapsed.delete(group.id);
    });
    head.appendChild(toggleBtn);

    if (group.showKey) {
      const field = fieldFor(activeType, group.showKey);
      const sw = switchControl(field, groupLabel(group.id));
      head.appendChild(sw.node);
      rows.set(field.key, { row: section, field, update: sw.update, isShow: true });
      linkHover(head, field.part);
    }
    section.appendChild(head);

    const body = el("div", "el-group__body");
    const fields = fieldsFor(activeType).filter(f => f.group === group.id && f.key !== group.showKey);

    if (group.id === "padding") {
      body.appendChild(buildPadding(fields));
    } else {
      fields.forEach(field => body.appendChild(buildField(field)));
    }
    const groupFold = collapsible(body, !collapsed.has(group.id));
    section.appendChild(groupFold);
    pane.appendChild(section);
  });
}

// --- Company theme ------------------------------------------------------------
//
// A Power BI theme file (the company's colors and fonts). It is project state,
// not part of the draft: choosing one applies at once, and Save & Apply is not
// needed (theme/pbiThemeStore.js).

function buildThemeBlock() {
  const block = el("section", "el-theme");
  block.setAttribute("aria-label", t("elements.theme.title"));
  block.appendChild(el("h3", "el-theme__title", t("elements.theme.title")));
  block.appendChild(el("p", "el-theme__lead", t("elements.theme.lead")));

  const upload = el("button", "btn btn-secondary el-theme__upload");
  upload.type = "button";
  upload.appendChild(el("span", null, t("elements.theme.upload")));
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.className = "el-theme__file";
  input.hidden = true;
  input.addEventListener("change", () => readThemeFile(input));
  upload.addEventListener("click", () => input.click());
  block.appendChild(upload);
  block.appendChild(input);

  const active = getActivePbiTheme();
  const chips = el("div", "el-theme__chips");
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", t("elements.theme.library"));

  const none = el("button", "el-theme__chip el-theme__chip--none");
  none.title = t("elements.theme.kvapkaDefault");
  none.type = "button";
  none.setAttribute("aria-pressed", String(active === null));
  none.appendChild(el("span", "el-theme__chip-name", t("elements.theme.kvapkaDefault")));
  const noneDots = el("span", "el-theme__dots");
  KVAPKA_THEME.dataColors.slice(0, 5).forEach(hexValue => {
    const dot = el("span", "el-theme__dot");
    dot.style.background = hexValue;
    noneDots.appendChild(dot);
  });
  none.appendChild(noneDots);
  none.addEventListener("click", () => setActivePbiTheme(null));
  chips.appendChild(el("div", "el-theme__item")).appendChild(none);

  getPbiThemes().forEach(theme => {
    const item = el("div", "el-theme__item");
    const chip = el("button", "el-theme__chip");
    chip.type = "button";
    chip.setAttribute("aria-pressed", String(active !== null && active.id === theme.id));
    chip.appendChild(el("span", "el-theme__chip-name", theme.name));
    const dots = el("span", "el-theme__dots");
    theme.dataColors.slice(0, 5).forEach(hexValue => {
      const dot = el("span", "el-theme__dot");
      dot.style.background = hexValue;
      dots.appendChild(dot);
    });
    chip.appendChild(dots);
    chip.addEventListener("click", () => setActivePbiTheme(theme.id));
    item.appendChild(chip);

    const remove = el("button", "el-theme__remove");
    remove.type = "button";
    remove.innerHTML = icon("close");
    remove.title = t("elements.theme.delete");
    remove.setAttribute("aria-label", t("elements.theme.deleteNamed", { name: theme.name }));
    remove.addEventListener("click", () => removeTheme(theme));
    item.appendChild(remove);
    chips.appendChild(item);
  });
  block.appendChild(chips);

  const slots = el("div", "el-theme__slots");
  slots.setAttribute("role", "img");
  slots.setAttribute("aria-label", t("elements.theme.slots"));
  THEME_COLORS.forEach((hexValue, id) => {
    const slot = el("span", "el-theme__slot");
    slot.style.background = hexValue;
    slot.title = `${id}: ${hexValue}`;
    slots.appendChild(slot);
  });
  block.appendChild(slots);
  return block;
}

// Rebuilds the block in place (the library changed, not the palette).
function refreshThemeBlock() {
  const old = root.querySelector(".el-theme");
  if (old) old.replaceWith(buildThemeBlock());
}

async function removeTheme(theme) {
  const ok = await confirmDialog({
    title: t("elements.theme.deleteTitle"),
    message: t("elements.theme.deleteText", { name: theme.name }),
    confirmLabel: t("elements.theme.delete"),
    danger: true
  });
  if (!ok) return;
  const result = deletePbiTheme(theme.id);
  if (!result.ok) addWarning(t(result.error), "error");
  refreshThemeBlock();
}

function readThemeFile(input) {
  const file = input.files && input.files[0];
  input.value = "";              // so re-picking the same file still fires
  if (!file) return;
  // Checked before reading, so an oversized file is never loaded.
  if (file.size > MAX_FILE_BYTES) {
    addWarning(t("elements.theme.fail", { reason: t("elements.theme.err.tooLarge") }), "error");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parsePbiTheme(String(reader.result), file.name);
    if (!parsed.ok) {
      addWarning(t("elements.theme.fail", { reason: t(parsed.error) }), "error");
      return;
    }
    const known = findPbiTheme(parsed.theme) || (() => {
      const added = addPbiTheme(parsed.theme);
      if (!added.ok) addWarning(t("elements.theme.fail", { reason: t(added.error) }), "error");
      return added.theme;
    })();
    if (!known) return;
    setActivePbiTheme(known.id);
    addWarning(t("elements.theme.applied", { name: known.name }), "info");
  };
  reader.onerror = () => addWarning(t("elements.theme.fail", { reason: t("elements.theme.err.read") }), "error");
  reader.readAsText(file);
}

function fieldRow(field, labelText, inputId = `el-input-${field.key}`) {
  const row = el("div", "theme-field el-field");
  row.dataset.field = field.key;
  row.dataset.part = field.part;

  const top = el("div", "el-field__top");
  const label = el("label", "theme-field__label el-field__label", labelText ?? fieldLabel(field.key));
  label.htmlFor = inputId;
  top.appendChild(label);

  const reset = el("button", "el-field__reset");
  reset.type = "button";
  reset.innerHTML = icon("reset");
  reset.title = t("elements.resetField");
  reset.setAttribute("aria-label", t("elements.resetFieldNamed", { name: labelText ?? fieldLabel(field.key) }));
  reset.addEventListener("click", () => {
    setField(activeType, field.key, field.default);
    showGuide(stageFrame, field, values(), field.part);
  });
  top.appendChild(reset);
  row.appendChild(top);

  linkHover(row, field.part);
  return row;
}

function linkHover(node, part) {
  node.addEventListener("mouseenter", () => setHighlight(part, "controls"));
  node.addEventListener("mouseleave", () => setHighlight(null));
  node.addEventListener("focusin", () => setHighlight(part, "controls"));
  node.addEventListener("focusout", () => setHighlight(null));
}

function buildField(field) {
  switch (field.kind) {
    case "number": return numberField(field);
    case "bool": return boolField(field);
    case "enum": return field.key === "dropShadow.preset" ? presetField(field) : enumField(field);
    case "font": return fontField(field);
    case "color": return colorField(field);
    default: return el("div");
  }
}

// A value changed from a control. The mock follows (via onStylesChange) and
// the guide explains it.
function edit(field, value, transient = false) {
  setField(activeType, field.key, value, { transient });
  showGuide(stageFrame, field, values(), field.part);
}

function numberField(field, { labelText, onValue } = {}) {
  // The "All" row of the padding group shows the top field a second time, so
  // its input needs an id of its own.
  const inputId = labelText === undefined ? `el-input-${field.key}` : `el-input-${field.key}-all`;
  const row = fieldRow(field, labelText, inputId);
  const controls = el("div", "theme-field__controls");

  const range = document.createElement("input");
  range.type = "range";
  range.className = "theme-field__range";
  range.min = String(field.min);
  range.max = String(field.max);
  range.step = String(field.step);
  range.tabIndex = -1;               // the number input is the keyboard path
  range.setAttribute("aria-hidden", "true");
  controls.appendChild(range);

  const number = document.createElement("input");
  number.type = "number";
  number.id = inputId;
  number.className = "theme-field__number";
  number.min = String(field.min);
  number.max = String(field.max);
  number.step = String(field.step);
  controls.appendChild(number);
  controls.appendChild(el("span", "theme-field__unit", field.unit));

  const apply = onValue ?? ((value, transient) => edit(field, value, transient));
  range.addEventListener("input", () => {
    row.classList.add("is-live");
    apply(range.value, true);
  });
  range.addEventListener("change", () => {
    row.classList.remove("is-live");
    commitStyles();
    // The slider is pointer-only. If it kept focus it would count as a text
    // field and Ctrl+Z couldn't undo the drag.
    range.blur();
  });
  number.addEventListener("input", () => {
    if (number.value === "") return;
    apply(number.value, true);
  });
  number.addEventListener("change", () => commitStyles());
  number.addEventListener("blur", () => {
    commitStyles();
    number.value = String(values()[field.key]);
  });

  row.appendChild(controls);
  rows.set(labelText === undefined ? field.key : `${field.key}#all`, {
    row, field,
    update: value => {
      range.value = String(value);
      if (document.activeElement !== number) number.value = String(value);
      // The filled part of the track.
      const pct = ((value - field.min) / (field.max - field.min)) * 100;
      range.style.setProperty("--fill", `${pct}%`);
    }
  });
  return row;
}

function switchControl(field, name) {
  const sw = createSwitch({
    label: name,
    id: `el-input-${field.key}`,
    onToggle: on => edit(field, on)
  });
  return { node: sw.node, update: value => sw.set(value) };
}

function boolField(field) {
  const row = fieldRow(field);
  row.classList.add("el-field--inline");
  const sw = switchControl(field, fieldLabel(field.key));
  row.querySelector(".el-field__top").appendChild(sw.node);
  rows.set(field.key, { row, field, update: sw.update });
  return row;
}

function enumField(field) {
  const row = fieldRow(field);
  const group = el("div", "theme-toggle el-toggle");
  group.setAttribute("role", "radiogroup");
  group.setAttribute("aria-label", fieldLabel(field.key));
  field.options.forEach(option => {
    const button = el("button", "theme-toggle__option", t(`elements.option.${option}`));
    button.type = "button";
    button.dataset.value = option;
    button.setAttribute("role", "radio");
    button.addEventListener("click", () => {
      edit(field, option);
    });
    group.appendChild(button);
  });
  bindRoving(group, "[data-value]");
  row.appendChild(group);
  rows.set(field.key, {
    row, field,
    update: value => {
      group.querySelectorAll("[data-value]").forEach(b => {
        const on = b.dataset.value === value;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-checked", String(on));
      });
      syncRoving(group, "[data-value]");
    }
  });
  return row;
}

// The nine shadow directions of a Power BI preset, as a 3×3 pad. The square
// is the visual; each dot is where its shadow falls.
function presetField(field) {
  const row = fieldRow(field);
  const pad = el("div", "el-preset");
  pad.setAttribute("role", "radiogroup");
  pad.setAttribute("aria-label", fieldLabel(field.key));
  SHADOW_PRESETS.forEach(preset => {
    const button = el("button", "el-preset__cell");
    button.type = "button";
    button.dataset.value = preset;
    button.setAttribute("role", "radio");
    button.title = t(`elements.option.${preset}`);
    button.setAttribute("aria-label", button.title);
    button.appendChild(el("span", "el-preset__mark"));
    button.addEventListener("click", () => edit(field, preset));
    pad.appendChild(button);
  });
  bindRoving(pad, "[data-value]", { columns: 3 });
  row.appendChild(pad);
  rows.set(field.key, {
    row, field,
    update: value => {
      pad.querySelectorAll("[data-value]").forEach(b => {
        const on = b.dataset.value === value;
        b.classList.toggle("is-active", on);
        b.setAttribute("aria-checked", String(on));
      });
      syncRoving(pad, "[data-value]");
    }
  });
  return row;
}

function fontField(field) {
  const row = fieldRow(field);
  const select = document.createElement("select");
  select.className = "el-select";
  select.id = `el-input-${field.key}`;
  Object.entries(FONTS).forEach(([name, stack]) => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    option.style.fontFamily = stack;
    select.appendChild(option);
  });
  select.addEventListener("change", () => edit(field, select.value));
  row.appendChild(select);
  rows.set(field.key, {
    row, field,
    update: value => {
      select.value = value;
      select.style.fontFamily = FONTS[value];
    }
  });
  return row;
}

// A swatch that opens, in place, the theme colors (with a shade) and a custom
// color. Theme colors follow the report theme in Power BI.
function colorField(field) {
  const row = fieldRow(field);
  row.classList.add("el-field--color");

  const trigger = el("button", "el-color");
  trigger.type = "button";
  trigger.id = `el-input-${field.key}`;
  trigger.setAttribute("aria-expanded", "false");
  const chip = el("span", "el-color__chip");
  const text = el("span", "el-color__text");
  trigger.appendChild(chip);
  trigger.appendChild(text);
  trigger.insertAdjacentHTML("beforeend", icon("chevron", "el-color__chevron"));
  row.appendChild(trigger);

  const panel = el("div", "el-color-panel");

  panel.appendChild(el("span", "el-color-panel__label", t("elements.color.theme")));
  const slots = el("div", "el-color-panel__slots");
  THEME_COLORS.forEach((hexValue, id) => {
    const slot = el("button", "el-color-panel__slot");
    slot.type = "button";
    slot.dataset.id = String(id);
    slot.style.background = hexValue;
    slot.title = slotName(id);
    slot.setAttribute("aria-label", slot.title);
    slot.addEventListener("click", () => {
      const current = values()[field.key];
      edit(field, { mode: "theme", id, percent: current.mode === "theme" ? current.percent : 0 });
    });
    slots.appendChild(slot);
  });
  panel.appendChild(slots);

  const shadeRow = el("label", "el-color-panel__shade");
  shadeRow.appendChild(el("span", null, t("elements.color.shade")));
  const shade = document.createElement("input");
  shade.type = "range";
  shade.className = "theme-field__range";
  shade.min = "-60";
  shade.max = "60";
  shade.step = "5";
  const shadeValue = el("span", "el-color-panel__shade-value");
  shade.addEventListener("input", () => {
    const current = values()[field.key];
    const id = current.mode === "theme" ? current.id : 0;
    edit(field, { mode: "theme", id, percent: Number(shade.value) / 100 }, true);
  });
  shade.addEventListener("change", () => commitStyles());
  shadeRow.appendChild(shade);
  shadeRow.appendChild(shadeValue);
  panel.appendChild(shadeRow);

  panel.appendChild(el("span", "el-color-panel__label", t("elements.color.custom")));
  const customRow = el("div", "el-color-panel__custom");
  const picker = document.createElement("input");
  picker.type = "color";
  picker.className = "el-color-panel__picker";
  picker.setAttribute("aria-label", t("elements.color.custom"));
  const hexInput = document.createElement("input");
  hexInput.type = "text";
  hexInput.className = "el-color-panel__hex";
  hexInput.maxLength = 7;
  hexInput.spellcheck = false;
  hexInput.setAttribute("aria-label", t("elements.color.hex"));
  picker.addEventListener("input", () => edit(field, { mode: "hex", hex: picker.value.toUpperCase() }, true));
  picker.addEventListener("change", () => commitStyles());
  hexInput.addEventListener("input", () => {
    const v = hexInput.value.trim();
    const hexValue = v.startsWith("#") ? v : `#${v}`;
    if (/^#[0-9a-f]{6}$/i.test(hexValue)) edit(field, { mode: "hex", hex: hexValue.toUpperCase() }, true);
  });
  hexInput.addEventListener("change", () => commitStyles());
  customRow.appendChild(picker);
  customRow.appendChild(hexInput);
  panel.appendChild(customRow);
  const fold = collapsible(panel, false);
  // Folded controls stay out of the tab order.
  panel.inert = true;
  row.appendChild(fold);

  trigger.addEventListener("click", () => {
    const open = !fold.classList.contains("expanded");
    fold.classList.toggle("expanded", open);
    panel.inert = !open;
    trigger.setAttribute("aria-expanded", String(open));
    row.classList.toggle("is-open", open);
  });

  rows.set(field.key, {
    row, field,
    update: value => {
      const hexValue = resolveColor(value);
      chip.style.background = hexValue;
      text.textContent = colorText(value);
      slots.querySelectorAll("[data-id]").forEach(slot => {
        slot.classList.toggle("is-active", value.mode === "theme" && Number(slot.dataset.id) === value.id);
      });
      shade.disabled = value.mode !== "theme";
      const percent = value.mode === "theme" ? Math.round(value.percent * 100) : 0;
      shade.value = String(percent);
      shadeValue.textContent = `${percent > 0 ? "+" : ""}${percent} %`;
      picker.value = hexValue.toLowerCase();
      if (document.activeElement !== hexInput) hexInput.value = value.mode === "hex" ? value.hex : "";
      hexInput.placeholder = hexValue;
    }
  });
  return row;
}

// Slots 0 and 1 are the background and text colors, the rest data colors,
// named as in Power BI's color picker.
function slotName(id) {
  if (id === 0) return t("elements.color.background");
  if (id === 1) return t("elements.color.foreground");
  return t("elements.color.slot", { n: id - 1 });
}

function colorText(value) {
  if (value.mode === "hex") return value.hex;
  const percent = Math.round(value.percent * 100);
  const name = slotName(value.id);
  if (percent === 0) return name;
  return t(percent > 0 ? "elements.color.lighter" : "elements.color.darker", { name, value: Math.abs(percent) });
}

// Padding: one value for all sides while linked, four when unlinked. Starts
// linked if the four sides are equal.
function isPaddingLinked() {
  if (!(activeType in paddingLinked)) {
    const v = values();
    paddingLinked[activeType] = PADDING_SIDES.every(side => v[`padding.${side}`] === v["padding.top"]);
  }
  return paddingLinked[activeType];
}

function setPadding(value, sides, transient) {
  setFields(activeType, sides.map(side => [`padding.${side}`, value]), { transient });
}

function buildPadding(fields) {
  const wrap = el("div", "el-padding");

  const link = el("button", "el-link");
  link.type = "button";
  link.innerHTML = icon("link");
  link.appendChild(el("span", null, t("elements.paddingLinked")));
  wrap.appendChild(link);

  const top = fields.find(f => f.key === "padding.top");
  const all = numberField(top, {
    labelText: t("elements.paddingAll"),
    onValue: (value, transient) => {
      setPadding(value, PADDING_SIDES, transient);
      showGuide(stageFrame, top, values(), top.part);
    }
  });
  all.classList.add("el-padding__all");
  const allFold = collapsible(all, true);
  wrap.appendChild(allFold);

  const sides = el("div", "el-padding__sides");
  fields.forEach(field => sides.appendChild(numberField(field)));
  const sidesFold = collapsible(sides, false);
  wrap.appendChild(sidesFold);

  const sync = () => {
    const linked = isPaddingLinked();
    link.setAttribute("aria-pressed", String(linked));
    link.title = t(linked ? "elements.paddingUnlink" : "elements.paddingLink");
    allFold.classList.toggle("expanded", linked);
    sidesFold.classList.toggle("expanded", !linked);
    all.inert = !linked;
    sides.inert = linked;
  };
  link.addEventListener("click", () => {
    paddingLinked[activeType] = !isPaddingLinked();
    // Linking sets every side to the top value, as one step.
    if (paddingLinked[activeType]) setPadding(values()["padding.top"], PADDING_SIDES, false);
    sync();
  });
  sync();
  return wrap;
}

// --- Syncing --------------------------------------------------------------------

function syncAll() {
  if (!stageFrame) return;
  rows.forEach((entry, key) => entry.update(values()[key.replace("#all", "")]));
  applyStyles(stageFrame, activeType, comparing ? defaultElementStyles()[activeType] : values());
  ELEMENT_TYPES.forEach(type => applyStyles(stripFrames[type], type, getDraftStyles()[type]));
  syncStripPage();
  fitZoom();
  syncHead();
  syncChangeMarks();
  syncGroups();
}

function syncField(type, key) {
  if (type === activeType) {
    rows.get(key)?.update(values()[key]);
    if (key === "padding.top") rows.get("padding.top#all")?.update(values()[key]);
    if (!comparing) applyStyles(stageFrame, activeType, values());
    if (key === "data.mode") fitZoom();
  }
  if (type === PAGE_TYPE) syncStripPage();
  else applyStyles(stripFrames[type], type, getDraftStyles()[type]);
  syncChangeMarks();
  syncGroups();
}

// The strip's visuals sit on the draft page background.
function syncStripPage() {
  root.querySelector(".elements__strip-row")?.style.setProperty("--strip-page", pageBackgroundCss(getDraftStyles()[PAGE_TYPE]));
}

// A group whose show switch is off dims its fields. They apply again as soon
// as it is switched on.
function syncGroups() {
  groupsFor(activeType).forEach(group => {
    if (!group.showKey) return;
    const section = root.querySelector(`.el-group[data-group="${group.id}"]`);
    section?.classList.toggle("is-off", values()[group.showKey] === false);
  });
}

function syncHead() {
  const reset = root.querySelector(".elements__reset");
  if (reset) reset.disabled = changedKeys(getDraftStyles(), activeType).length === 0;

  const unsaved = hasUnsavedDraft();
  const saveBtn = root.querySelector(".elements__save");
  if (saveBtn) {
    saveBtn.disabled = !unsaved;
    saveBtn.classList.toggle("is-dirty", unsaved);
    saveBtn.title = unsaved ? t("elements.saveDirty") : "";
  }
  const discard = root.querySelector(".elements__discard");
  if (discard) discard.disabled = !unsaved;
  setRailDot("prvky", unsaved);

  const dirtyTypes = unsavedTypes();
  root.querySelectorAll(".elements__type").forEach(button => {
    button.classList.toggle("has-changes", dirtyTypes.includes(button.dataset.type));
  });
}

// Marks changes: a pink dot and reset button on each changed control, a dot
// on each group holding one, and, with "Highlight changes" on, a glow on every
// mock part that differs from the default.
function syncChangeMarks() {
  if (!stageFrame) return;
  const changed = new Set(changedKeys(getDraftStyles(), activeType));

  rows.forEach((entry, key) => {
    if (entry.isShow) return;
    const isChanged = key.endsWith("#all")
      ? PADDING_SIDES.some(side => changed.has(`padding.${side}`))
      : changed.has(key);
    entry.row.classList.toggle("is-changed", isChanged);
  });

  root.querySelectorAll(".el-group").forEach(section => {
    const groupChanged = fieldsFor(activeType).some(f => f.group === section.dataset.group && changed.has(f.key));
    section.classList.toggle("has-changes", groupChanged);
  });

  const changedParts = new Set(fieldsFor(activeType).filter(f => changed.has(f.key)).map(f => f.part));
  stageFrame.classList.toggle("show-changes", showChanges);
  stageFrame.querySelectorAll("[data-part]").forEach(node => {
    node.classList.toggle("is-changed", changedParts.has(node.dataset.part));
  });
  // Border, shadow and padding have no node, so they mark the box.
  ["border", "shadow", "padding"].forEach(p => stageFrame.classList.toggle(`changed-${p}`, changedParts.has(p)));
}

// --- Highlight, compare, motion ---------------------------------------------------

function setHighlight(part, from) {
  // A handle drag passes over parts of the mock, but they aren't the edit.
  if (stageFrame?.classList.contains("is-dragging") && part !== null) return;
  if (part === highlightedPart) return;
  highlightedPart = part;
  if (!stageFrame) return;
  stageFrame.querySelectorAll("[data-part]").forEach(node => {
    node.classList.toggle("is-linked", !!part && node.dataset.part === part);
  });
  ["border", "shadow", "padding"].forEach(p => stageFrame.classList.toggle(`lit-${p}`, part === p));
  // Only a hover over the mock lights controls; a hovered control already
  // has its own :hover.
  root.querySelectorAll(".el-field[data-part]").forEach(row => {
    row.classList.toggle("is-linked", from === "mock" && !!part && row.dataset.part === part);
  });
  if (part === null) hideGuides(stageFrame);
}

function startCompare() {
  if (comparing || !stageFrame) return;
  comparing = true;
  tween();
  root.querySelector(".elements__viewport").classList.add("is-comparing");
  applyStyles(stageFrame, activeType, defaultElementStyles()[activeType]);
}

function endCompare() {
  if (!comparing) return;
  comparing = false;
  tween();
  root.querySelector(".elements__viewport").classList.remove("is-comparing");
  applyStyles(stageFrame, activeType, values());
}

// Discrete jumps (compare, undo, reset) ease. A slider drag never does; it
// must follow the thumb frame by frame (motion.js R5).
let tweenTimer = null;
function tween() {
  if (!stageFrame) return;
  stageFrame.classList.add("is-tweening");
  clearTimeout(tweenTimer);
  tweenTimer = setTimeout(() => stageFrame?.classList.remove("is-tweening"), durationMs("--slow") + 60);
}
