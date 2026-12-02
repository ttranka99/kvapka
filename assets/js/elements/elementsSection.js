// assets/js/elements/elementsSection.js
//
// The rail's "Customize Elements" section: the look of every visual type and
// of the page, for every page and for the Power BI export.
//
// The section wears Studio's frame (ui/sectionFrame.js): the viewport is the
// page itself (the draft page colour), the visuals stand on it (elements/
// board.js), and Studio's floating card holds the controls. What is selected
// is what the controls edit, as in Power BI's Format pane:
//   - the page (the start, and any click beside the visuals): the company
//     theme (elements/themeBlock.js) and the page background;
//   - one visual (click it): all of its fields;
//   - a few (Shift/Ctrl+click): the fields those share, "Mixed" where their
//     values differ; an edit sets it on every one of them, as one undo step;
//   - every visual (the All visuals tool, Ctrl+A).
// A type whose kinds have settings of their own (the chart) shows its kinds
// at the top of the card (elements/kindPicker.js): all of them, one, or a few.
// Esc goes back to the page. A new visual type joins the board with no code
// here.
//
// Edits go into a draft (elementStyles.js). Save & Apply hands it to the
// project (canvas, export, project file), Discard drops it, and leaving with
// unsaved edits asks which. The draft has its own undo history: while this
// section is open, the head's undo / redo and Ctrl+Z / Ctrl+Y act on it
// (state/history.js setHistoryDelegate).
//
// Motion is Studio's: the card swaps content as Studio's card does
// (ui/cardMorph.js), a discrete change eases the visuals, a drag follows the
// pointer (R5), Save flashes the selected visuals (R7), and the strip's push
// moves the section as it moves Studio's stage.

import { makeCta } from "../ui/cta.js";
import {
  ELEMENT_TYPES,
  PAGE_TYPE,
  HEADER_TYPE,
  typeLabel,
  selectionValues,
  changedKeysFor,
  fieldFor,
  fieldsForTypes,
  defaultElementStyles,
  isKindTarget,
  baseOf,
  INHERIT
} from "./elementStyleModel.js";
import {
  getDraftStyles,
  hasUnsavedDraft,
  unsavedTypes,
  saveDraft,
  discardDraft,
  setFields,
  commitStyles,
  undoStyles,
  redoStyles,
  canUndoStyles,
  canRedoStyles,
  onStylesChange
} from "./elementStyles.js";
import { buildStyleControls } from "./styleControls.js";
import { createBoard } from "./board.js";
import { buildKindPicker, kindsOf, kindTypeOf, pickKind } from "./kindPicker.js";
import { buildThemeBlock } from "./themeBlock.js";
import { buildSectionFrame } from "../ui/sectionFrame.js";
import { initPageStyle, pageBackgroundCss } from "./pageStyle.js";
import { initPbiTheme } from "../theme/pbiThemeStore.js";
import { setHistoryDelegate, syncHistoryButtons } from "../state/history.js";
import { tokenMs, easeToken } from "../ui/cardMorph.js";
import { icon } from "../ui/icon.js";
import { iconButton } from "../ui/iconButton.js";
import { el } from "../visuals/previewDom.js";
import { choiceDialog } from "../ui/dialog.js";
import { setRailDot } from "../ui/rail.js";
import { addWarning } from "../ui/warnings.js";
import { t, onLocaleChange } from "../i18n/i18n.js";

let root = null;
let board = null;
let controls = null;
let parts = null;                     // the frame's parts (ui/sectionFrame.js)
let selection = [PAGE_TYPE];          // targets ("slicer", "chart.pie"), or [PAGE_TYPE]
let comparing = false;
const collapsed = new Set();          // group ids folded by the user, this session

const isOpen = () => document.body.classList.contains("section-prvky");
const isPage = () => selection[0] === PAGE_TYPE;
const visualsOf = () => (isPage() ? [] : selection);

// --- Public API ---------------------------------------------------------------

export function initElementsSection() {
  // The canvas paints the saved page background whether or not this
  // section is ever opened.
  initPageStyle();
  // The Power BI theme in use last time, applied before anything is drawn.
  initPbiTheme();

  root = document.getElementById("section-prvky");
  if (!root) return;

  // A Power BI theme was applied, from here or from a project: the swatches,
  // font lists and every visual follow the new palette.
  document.addEventListener("kvapka:theme-palette", () => {
    if (root.firstChild) select(selection);
  });

  onStylesChange(info => {
    if (!root.firstChild) return;
    // A drag's frames are instant; any other change eases.
    if (info.all && !info.transient) board.tween();
    sync();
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

  // Ctrl+A selects every visual; Esc goes back to the page. Not while a
  // field is being typed in.
  document.addEventListener("keydown", e => {
    if (!isOpen() || !root.firstChild || e.defaultPrevented || e.target.closest?.("input, select, textarea, dialog")) return;
    const all = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "a";
    if (!(all || e.key === "Escape") || e.altKey) return;
    e.preventDefault();
    select(all ? [...ELEMENT_TYPES] : [PAGE_TYPE]);
  });

  // The strip's push (style.css: .elements eases margin-left as .main does):
  // the visuals glide to where it ends, on its own length and curve, as the
  // camera moves Studio's sheet (ui/camera.js watchPush).
  const isPush = e => e.target === root && e.propertyName === "margin-left";
  root.addEventListener("transitionrun", e => {
    if (!isPush(e) || !board) return;
    const from = parseFloat(getComputedStyle(root).marginLeft) || 0;
    const to = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--lp-dock-w")) || from;
    // Exactly the push's own length and curve (style.css), as the camera rides it.
    board.push(board.node.clientWidth - (to - from), { duration: tokenMs("--camera"), easing: easeToken("--ease-camera", "ease") });
  });
  const pushEnd = e => { if (isPush(e) && board) board.push(null); };
  root.addEventListener("transitionend", pushEnd);
  root.addEventListener("transitioncancel", pushEnd);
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

/** Called by the rail when the section comes on screen. */
export function openElementsSection() {
  if (!root) return;
  // The board fits itself whenever its size changes, on screen or not.
  if (!root.firstChild) build();
  syncHistoryButtons();
}

function save() {
  if (!saveDraft()) return;
  addWarning(t("elements.saved"), "info");
  board.flash(visualsOf());
}

// --- Building -----------------------------------------------------------------

function build() {
  root.innerHTML = "";
  const frame = buildSectionFrame({
    title: t("elements.title"),
    tools: buildTools(),
    actions: buildActions()
  });
  frame.root.setAttribute("aria-label", t("elements.title"));
  frame.cardSub.textContent = t("elements.boardHint");
  frame.card.setAttribute("aria-label", t("elements.controls"));

  board = createBoard({ onPick: pick });
  frame.preview.appendChild(board.node);
  frame.preview.appendChild(el("span", "elements__badge", t("elements.compareBadge")));
  // The viewport is the page: a click anywhere but a visual selects it.
  frame.preview.addEventListener("click", e => {
    if (!e.target.closest(".el-board__item")) select([PAGE_TYPE]);
  });
  root.appendChild(frame.root);
  parts = frame;
  select(selection);
}

// An icon-only tool, as Studio's visual-mode and undo / redo buttons are.
function toolButton(name, label, className) {
  const button = iconButton({ html: icon(name), label, className: `btn btn-ghost history-btn ${className}` });
  button.title = label;
  return button;
}

function buildTools() {
  const all = toolButton("fit", t("elements.selectAll"), "elements__all");
  all.addEventListener("click", () => select([...ELEMENT_TYPES]));

  // Held, not clicked: the defaults show while it is down.
  const compare = toolButton("compare", t("elements.compareTitle"), "elements__compare");
  compare.addEventListener("pointerdown", e => { e.preventDefault(); setComparing(true); });
  ["pointerup", "pointerleave", "pointercancel", "blur"].forEach(ev => compare.addEventListener(ev, () => setComparing(false)));
  compare.addEventListener("keydown", e => {
    if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); setComparing(true); }
  });
  compare.addEventListener("keyup", e => { if (e.key === " " || e.key === "Enter") setComparing(false); });

  const reset = toolButton("reset", t("elements.resetSelection"), "elements__reset");
  reset.addEventListener("click", () => resetKeys(fieldsForTypes(selection).map(f => f.key)));
  return [all, compare, reset];
}

// Discard and Save & Apply sit where Project and Export do in Studio. Unsaved
// edits show as a dot on the save button (and on the rail and the board).
function buildActions() {
  const discard = el("button", "btn btn-secondary elements__discard");
  discard.type = "button";
  discard.appendChild(el("span", null, t("elements.discard")));
  discard.addEventListener("click", () => discardDraft());

  const saveBtn = el("button", "btn btn-primary elements__save");
  saveBtn.type = "button";
  saveBtn.appendChild(el("span", null, t("elements.save")));
  saveBtn.appendChild(el("span", "elements__save-dot"));
  makeCta(saveBtn, "check");
  saveBtn.addEventListener("click", save);
  return [discard, saveBtn];
}

// --- Selection ------------------------------------------------------------------

// A click on the board picks one visual (a chart keeps its picked kinds);
// Shift/Ctrl+click adds or removes one (one stays). The header is styled alone.
function pick(type, additive) {
  if (!additive || isPage() || type === HEADER_TYPE || selection[0] === HEADER_TYPE) {
    // The same visual again: nothing changes (a chart keeps its picked kinds).
    if (selection.every(x => baseOf(x) === type)) return;
    select([type]);
    return;
  }
  const types = new Set(selection.map(baseOf));
  if (types.has(type)) types.delete(type); else types.add(type);
  if (types.size) select(ELEMENT_TYPES.filter(x => types.has(x)));
}

// Picks in the kind picker: the type (every kind), one kind, or a few.
function pickInPicker(target, additive) {
  select(pickKind(selection, target, additive));
}

function select(targets) {
  commitStyles();
  selection = targets;
  board.select(isPage() ? [] : selection);
  // A chart being styled shows the kind it is styled as (one kind, or its default).
  const kinded = kindTypeOf(selection);
  if (kinded) board.showKind(kinded, selection.length === 1 ? selection[0] : kinded);
  const ctx = {
    edit: (entries, transient = false) =>
      setFields(selection.flatMap(target => entries.map(([key, value]) => [target, key, value])), { transient }),
    commit: commitStyles,
    reset: resetKeys,
    hover: part => board.hover(part, visualsOf()),
    collapsed
  };
  parts.swap(pane => {
    parts.cardTitle.textContent = scopeText();
    pane.setAttribute("aria-label", t("elements.controls"));
    if (isPage()) pane.appendChild(buildThemeBlock(() => select(selection)));
    if (kinded) pane.appendChild(buildKindPicker(kinded, selection, pickInPicker));
    controls = buildStyleControls(pane, selection, ctx);
  });
  sync();
}

// "Page", "All visuals (3)", "Chart: every kind (11)", "Slicer + Card", "Pie chart".
function scopeText() {
  if (isPage()) return t("elements.page.label");
  if (selection.length > 1 && ELEMENT_TYPES.every(x => selection.includes(x))) return t("elements.scope.all", { n: ELEMENT_TYPES.length });
  const kinded = kindTypeOf(selection);
  if (kinded && selection.length === 1 && selection[0] === kinded) return t("elements.scope.kinds", { type: typeLabel(kinded), n: kindsOf(kinded).length });
  return selection.map(typeLabel).join(" + ");
}

// Each selected target back for `keys`, as one step: a type to its own
// defaults, a kind to its type's values.
function resetKeys(keys) {
  setFields(selection.flatMap(target => keys.map(key =>
    [target, key, isKindTarget(target) ? INHERIT : fieldFor(target, key)?.default])));
}

// --- Syncing --------------------------------------------------------------------

function sync() {
  if (!controls) return;
  const draft = getDraftStyles();
  const changed = changedKeysFor(draft, selection);
  controls.sync(selectionValues(draft, selection), new Set(changed));
  board.draw(comparing ? defaultElementStyles() : draft);
  // The viewport is the draft page.
  parts.preview.style.setProperty("--board-page", pageBackgroundCss((comparing ? defaultElementStyles() : draft)[PAGE_TYPE]));
  board.dots(unsavedTypes());

  const reset = root.querySelector(".elements__reset");
  if (reset) reset.disabled = changed.length === 0;
  const unsaved = hasUnsavedDraft();
  const saveBtn = root.querySelector(".elements__save");
  saveBtn.disabled = !unsaved;
  saveBtn.classList.toggle("is-dirty", unsaved);
  saveBtn.title = unsaved ? t("elements.saveDirty") : "";
  root.querySelector(".elements__discard").disabled = !unsaved;
  setRailDot("prvky", unsaved);
  syncHistoryButtons();
}

function setComparing(on) {
  if (comparing === on || !board) return;
  comparing = on;
  board.tween();
  parts.preview.classList.toggle("is-comparing", on);
  sync();
}
