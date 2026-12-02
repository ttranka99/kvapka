// assets/js/theme/themeEditor.js
//
// The rail's "Custom Layout" section: edits one layout (a theme: the rules the
// layout engine reads, and the order of the page's sections).
//
// It is built like Customize Elements (elements/elementsSection.js), in
// Studio's frame (ui/sectionFrame.js):
//   - the preview is a sample page solved by the real engine and drawn as
//     Studio draws its sheet (theme/layoutBoard.js);
//   - what is selected is what the card edits (theme/layoutControls.js): the
//     page (the start, Esc, a click beside the parts), the header, the
//     slicers, a KPI band or the charts. A selected part shows its edge
//     handles and its grip (theme/layoutDrag.js);
//   - edits go into a draft with its own undo history (state/draftHistory.js),
//     handed the head's undo / redo and Ctrl+Z / Y while the section is up.
//     Save & Apply saves the layout and applies it to the pages using it,
//     Discard goes back to what was saved, and leaving with unsaved edits
//     asks which. Import, Export, Reset and Delete sit in the head's ⋯ menu.
//
// Motion is Studio's: the card swaps content as Studio's card does, a
// discrete change glides the sheet's boxes, a drag follows the pointer (R5),
// and Save flashes the sheet (R7).

import { makeCta } from "../ui/cta.js";
import { normalizeTheme, resolveDependencies, cloneTheme, baselineFor } from "./themeModel.js";
import { getAllThemes, saveTheme, deleteTheme, makeThemeId, exportThemeJson, parseThemeFile, importThemes, downloadJson } from "./themeStore.js";
import { createLayoutBoard, samplePage, partsOf, partLabel, PAGE } from "./layoutBoard.js";
import { solve } from "../layout/engine/solve.js";
import { startGhost, moveGhost, endGhost, showPlaceholder, hideIndicator, deny } from "../dnd/feedback.js";
import { buildLayoutControls, valuesForPart, patchForPart, changedForPart } from "./layoutControls.js";
import { dragHandle, dragSection, sectionsMovedOneSlot } from "./layoutDrag.js";
import { buildSectionFrame } from "../ui/sectionFrame.js";
import { openPopupMenu } from "../ui/popupMenu.js";
import { createDraftHistory } from "../state/draftHistory.js";
import { durationMs, reducedMotion } from "../ui/motion.js";
import { setHistoryDelegate, syncHistoryButtons } from "../state/history.js";
import { setRailDot } from "../ui/rail.js";
import { icon } from "../ui/icon.js";
import { iconButton } from "../ui/iconButton.js";
import { el } from "../visuals/previewDom.js";
import { confirmDialog, choiceDialog } from "../ui/dialog.js";
import { addWarning } from "../ui/warnings.js";
import { themeIdsInUse } from "../state/tabs.js";
import { MAX_FILE_BYTES } from "../model/util.js";
import { t, onLocaleChange } from "../i18n/i18n.js";

let root = null;              // the section, built once
let parts = null;             // the frame's parts (ui/sectionFrame.js)
let board = null;
let controls = null;
let draft = null;             // the layout being edited
let stored = null;            // what Discard goes back to (JSON)
let baseTheme = null;         // the built-in it is measured against (reset, Compare)
let editingExistingId = null; // a saved custom layout's id, or null for a new one
let onApply = null;
let onClose = null;
let selected = PAGE;
let comparing = false;
const collapsed = new Set();  // group ids folded by the user, this session

const isOpen = () => !!root && document.body.classList.contains("theme-editor-open");
// The name being typed is kept as is (normalizeTheme() would fill an empty one).
const patched = (theme, patch) => resolveDependencies({ ...normalizeTheme({ ...theme, ...patch }), label: theme.label });
const serialize = () => JSON.stringify(draft);
const history = createDraftHistory({
  serialize,
  restore: json => { draft = patched(JSON.parse(json), {}); }
});
// Edits not saved yet. A new layout can be saved untouched (a copy of its
// built-in), but leaving it untouched asks nothing.
const edited = () => serialize() !== stored;

// --- Public API ---------------------------------------------------------------

/**
 * Opens the section on `options.theme`: a built-in (or `mode: "new"`) is
 * copied to a new layout, a custom one is edited in place. onApply(theme) runs
 * after a save (null after a delete); onClose when the section closes.
 */
export function openThemeEditor(options) {
  const source = normalizeTheme(options.theme);
  if (source.builtin || options.mode === "new") {
    editingExistingId = null;
    draft = { ...cloneTheme(source), builtin: false, derivedFrom: source.builtin ? source.id : source.derivedFrom };
    draft.label = t("editor.copyName", { label: source.label });
    draft.id = makeThemeId(draft.label, themeIdsInUse());
  } else {
    editingExistingId = source.id;
    draft = cloneTheme(source);
  }
  draft = patched(draft, {});
  stored = serialize();
  baseTheme = cloneTheme(baselineFor(draft));
  onApply = options.onApply || null;
  onClose = options.onClose || null;
  history.clear();
  selected = PAGE;

  if (!root) build();
  document.body.classList.add("theme-editor-open");
  board.draw(draft, { motion: "swap" });
  select(PAGE);
}

export function closeThemeEditor() {
  if (!isOpen()) return;
  history.commit();
  document.body.classList.remove("theme-editor-open");
  setRailDot("layout", false);
  syncHistoryButtons();
  onClose?.();
}

/**
 * Before the rail leaves this section: with unsaved edits, asks to save,
 * discard or stay. Resolves whether to go ahead.
 */
export async function confirmLeaveLayout() {
  if (!isOpen()) return true;
  history.commit();
  if (!edited()) return true;
  const answer = await choiceDialog({
    title: t("editor.leave.title"),
    message: t("editor.leave.text"),
    cancelLabel: t("elements.leave.stay"),
    choices: [
      { label: t("elements.leave.discard"), value: "discard", danger: true },
      { label: t("elements.leave.save"), value: "save", primary: true }
    ]
  });
  if (answer === "save") return save();
  return answer !== null;
}

setHistoryDelegate({
  active: isOpen,
  undo: () => { if (history.undo()) replaced(); },
  redo: () => { if (history.redo()) replaced(); },
  canUndo: () => history.canUndo(),
  canRedo: () => history.canRedo()
});

// Esc goes back to the page, as in Customize Elements; Delete / Backspace
// remove the selected KPI band, as its Remove button does. Not while typing,
// nor when something else took the key (a menu, a dialog, a drag).
document.addEventListener("keydown", e => {
  if (e.defaultPrevented || !isOpen() || e.target.closest?.("input, select, textarea, dialog")) return;
  if (e.key === "Escape") select(PAGE);
  else if (!((e.key === "Delete" || e.key === "Backspace") && removeSelectedBand())) return;
  e.preventDefault();
});

onLocaleChange(() => {
  if (!root) return;
  root.replaceChildren();
  buildFrame();
  if (isOpen()) { board.draw(draft, { motion: null }); select(selected); }
});

// --- Building -----------------------------------------------------------------

function build() {
  root = el("section", "theme-editor");
  document.querySelector(".app").appendChild(root);
  buildFrame();

  // The strip's push (style.css R5-b): the board's camera refits the sheet
  // in one move of the push's length and curve, as Studio's does.
  const isPush = e => e.target === root && e.propertyName === "margin-left";
  root.addEventListener("transitionrun", e => {
    if (!isPush(e)) return;
    const from = parseFloat(getComputedStyle(root).marginLeft) || 0;
    board.camera.push(root, parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--lp-dock-w")) || from);
  });
  const pushEnd = e => { if (isPush(e)) board.camera.push(null); };
  root.addEventListener("transitionend", pushEnd);
  root.addEventListener("transitioncancel", pushEnd);
}

function buildFrame() {
  const frame = buildSectionFrame({ title: t("rail.layout"), tools: buildTools(), actions: buildActions() });
  frame.root.setAttribute("aria-label", t("rail.layout"));
  frame.card.setAttribute("aria-label", t("editor.controls"));
  frame.cardSub.textContent = t("editor.boardHint");
  frame.titles.appendChild(buildName());
  board = createLayoutBoard({ onPick: select, onHandle: startHandle, onGrip: startGrip, onGripKey: moveOneSlot, occlusion: () => cardRect(frame.card) });
  frame.preview.appendChild(board.node);
  frame.preview.appendChild(el("span", "elements__badge", t("editor.compareBadge")));
  root.appendChild(frame.root);
  parts = frame;
}

// The card in the board's own px. On the desktop it floats over the board's
// left, so the camera frames beside it; stacked (≤900px) it is under the
// board and covers nothing. Both live, so the push moves them together.
function cardRect(card) {
  const c = card.getBoundingClientRect();
  const b = board.node.getBoundingClientRect();
  return { left: c.left - b.left, top: c.top - b.top, right: c.right - b.left, bottom: c.bottom - b.top };
}

// The layout's name, edited in place beside the section's title.
function buildName() {
  const box = el("label", "theme-editor__name-box");
  const name = document.createElement("input");
  name.type = "text";
  name.className = "theme-editor__name";
  name.maxLength = 40;
  name.setAttribute("aria-label", t("editor.name"));
  name.addEventListener("input", () => {
    history.begin();
    draft = { ...draft, label: name.value };
    box.classList.toggle("is-invalid", !name.value.trim());
    syncHead();
  });
  name.addEventListener("change", () => { history.commit(); syncHead(); });
  box.append(name, el("span", "theme-editor__name-icon"));
  box.lastChild.innerHTML = icon("pencil");
  return box;
}

// An icon-only tool, as Customize Elements' are.
function toolButton(name, label, className) {
  const button = iconButton({ html: icon(name), label, className: `btn btn-ghost history-btn ${className}` });
  button.title = label;
  return button;
}

function buildTools() {
  const page = toolButton("template", t("editor.selectPage"), "theme-editor__page");
  page.addEventListener("click", () => select(PAGE));

  // Held, not clicked: the built-in it started from shows while it is down.
  const compare = toolButton("compare", t("editor.compareTitle"), "theme-editor__compare");
  compare.addEventListener("pointerdown", e => { e.preventDefault(); setComparing(true); });
  ["pointerup", "pointerleave", "pointercancel", "blur"].forEach(ev => compare.addEventListener(ev, () => setComparing(false)));
  compare.addEventListener("keydown", e => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); setComparing(true); } });
  compare.addEventListener("keyup", e => { if (e.key === " " || e.key === "Enter") setComparing(false); });

  const reset = toolButton("reset", t("editor.resetPart"), "theme-editor__reset");
  reset.addEventListener("click", () => resetKeys(controls.fields.map(f => f.key)));
  return [page, compare, reset];
}

function buildActions() {
  const file = document.createElement("input");
  file.type = "file";
  file.accept = "application/json,.json";
  file.className = "theme-editor__file";
  file.hidden = true;
  file.addEventListener("change", handleImportFile);

  const more = toolButton("more", t("editor.more"), "theme-editor__more");
  more.setAttribute("aria-haspopup", "menu");
  more.addEventListener("click", e => openPopupMenu(more, [
    { icon: "upload", label: t("editor.import"), run: () => file.click() },
    { icon: "download", label: t("editor.export"), run: handleExport },
    { icon: "reset", label: t("editor.resetAll", { label: baseTheme.label }), run: () => setDraft({ ...cloneTheme(baseTheme), id: draft.id, label: draft.label, builtin: false }, { motion: "move" }) },
    { icon: "close", label: t("editor.delete"), danger: true, disabled: editingExistingId === null, run: handleDelete }
  ], { label: t("editor.more"), viaKeyboard: e.detail === 0 }));

  const discard = el("button", "btn btn-secondary theme-editor__discard");
  discard.type = "button";
  discard.appendChild(el("span", null, t("elements.discard")));
  discard.addEventListener("click", () => {
    draft = JSON.parse(stored);
    history.clear();
    replaced();
  });

  const saveBtn = el("button", "btn btn-primary elements__save theme-editor__save");
  saveBtn.type = "button";
  saveBtn.appendChild(el("span", null, t("elements.save")));
  saveBtn.appendChild(el("span", "elements__save-dot"));
  makeCta(saveBtn, "check");
  saveBtn.addEventListener("click", save);
  return [file, more, discard, saveBtn];
}

// --- Selection ----------------------------------------------------------------

function select(key) {
  history.commit();
  selected = key === PAGE || partsOf(draft, board.solved()).some(p => p.key === key) ? key : PAGE;
  board.select(selected);
  parts.swap(pane => {
    parts.cardTitle.textContent = partLabel(draft, selected);
    controls = buildLayoutControls(pane, draft, selected, {
      edit: (entries, transient = false) => setDraft(patchOf(entries), { transient, motion: transient ? null : "move" }),
      commit: () => { history.commit(); syncHead(); },
      reset: resetKeys,
      collapsed
    }, { placementEditable: editingExistingId === null });
    if (selected.startsWith("kpi:")) pane.appendChild(bandActions());
  });
  refresh(null);
}

// A KPI band's own actions: another band below it, or this one gone (its
// cards move to the nearest band on the pages, state.js reconcileKpiBands).
function bandActions() {
  const row = el("div", "theme-editor__band-actions");
  const add = el("button", "btn btn-secondary");
  add.type = "button";
  add.innerHTML = icon("plus");
  add.appendChild(el("span", null, t("editor.band.add")));
  add.addEventListener("click", () => {
    const at = draft.sections.findIndex(s => `${s.type}:${s.id}` === selected);
    const sections = draft.sections.slice();
    sections.splice(at + 1, 0, { type: "kpi", id: "kpi-new", defaultCount: 4, gapBefore: "auto" });
    setDraft({ ...draft, sections }, { motion: "move" });
    const added = draft.sections[at + 1];
    select(`kpi:${added.id}`);
  });
  const remove = el("button", "btn btn-ghost");
  remove.type = "button";
  remove.innerHTML = icon("close");
  remove.appendChild(el("span", null, t("editor.band.remove")));
  remove.disabled = !canRemoveBand();
  remove.addEventListener("click", removeSelectedBand);
  row.append(add, remove);
  return row;
}

// A KPI band can go while another one stays; the slicers and the header are
// the page's structure.
const canRemoveBand = () => selected.startsWith("kpi:") && draft.sections.filter(s => s.type === "kpi").length > 1;

/** Removes the selected KPI band (one undo step); false when it can't. */
function removeSelectedBand() {
  if (!canRemoveBand()) return false;
  setDraft({ ...draft, sections: draft.sections.filter(s => `${s.type}:${s.id}` !== selected) }, { motion: "move" });
  select(PAGE);
  return true;
}

// --- Editing ------------------------------------------------------------------

// The theme an edit [[key, value], …] of the selected part makes.
const patchOf = entries => ({ ...draft, ...patchForPart(draft, selected, entries) });

/**
 * Sets the draft: one undo step unless `transient` (a slider or handle mid-
 * drag; its end commits). `motion` is the board's ("move" glides, null
 * redraws in place).
 */
function setDraft(next, { transient = false, motion = null } = {}) {
  history.begin();
  const placementChanged = next.placement !== draft.placement;
  draft = patched(next, {});
  if (placementChanged) baseTheme = cloneTheme(baselineFor(draft));
  if (!transient) history.commit();
  refresh(motion);
}

// Each key of the selection back to the built-in's value, as one step.
function resetKeys(keys) {
  const was = valuesForPart(baseTheme, selected, controls.fields);
  const defaults = { "section.gapBefore": "auto", "section.defaultCount": 0 };
  setDraft(patchOf(keys.filter(k => k !== "placement").map(k => [k, was[k] ?? defaults[k]])), { motion: "move" });
}

function setComparing(on) {
  if (comparing === on) return;
  comparing = on;
  parts.preview.classList.toggle("is-comparing", on);
  refresh("move");
}

// --- Direct manipulation ------------------------------------------------------

function startHandle(handle, event) {
  const before = serialize();
  dragHandle(handle, event, {
    scale: board.scale(),
    set: value => setDraft(patchOf([[handle.field, value]]), { transient: true }),
    commit: () => { history.commit(); refresh(null); },
    revert: () => { draft = JSON.parse(before); history.commit(); refresh("move"); }
  });
}

// The newest grip drag that lifted: a reframe waiting for its revert checks it.
let lastLift = null;

// Studio's landing preview (dnd/feedback.js) on the board's sheet: the part
// lifts as a ghost, a placeholder marks where it lands in the re-solved stack,
// and a stack that doesn't fit is refused with the engine's reason.
function startGrip(part, event) {
  const theme = draft;
  const lift = {};
  const on = () => ({ layer: board.sheet, scale: board.scale() });
  let lifted = false;
  let landing = null;        // where the part lands in the previewed stack (canvas px)
  let refused = false;
  // The placeholder's label, as Studio's: the header's own, else the size.
  const landingLabel = ({ w, h }) => (part.type === "title"
    ? t("canvas.header", { width: Math.round(w), height: Math.round(h) })
    : `${Math.round(w)} × ${Math.round(h)}`);
  dragSection(part, event, {
    theme,
    g: board.solved().layout,
    sheetRect: () => board.sheet.getBoundingClientRect(),
    scale: board.scale,
    // The first move lifts the part, and the board shows the whole sheet, as
    // Studio's drag does (R-D15).
    follow: (box, point) => {
      if (!lifted) {
        lifted = true;
        lastLift = lift;
        const source = board.part(part.key);
        const r = source.getBoundingClientRect();
        startGhost(source, point, { realSize: { w: r.width, h: r.height } });
        board.camera.drag(true);
      }
      moveGhost(point);
      // Each frame: the camera may be moving the sheet under it.
      if (landing) showPlaceholder(landing, landingLabel(landing), on());
    },
    // The stack shows where it would land as the pointer moves (decision 6).
    // The slot it came from is neutral; a stack that doesn't fit is refused.
    preview: patch => {
      const next = patch && patched(theme, patch);
      const blocking = next && solve(samplePage(next), next).diagnostics.find(d => d.active && d.blocking);
      refused = !!blocking;
      board.draw(next && !blocking ? next : theme, { motion: "move" });
      landing = next && !blocking ? partsOf(next, board.solved()).find(p => p.key === part.key)?.rect ?? null : null;
      if (landing) {
        hideIndicator();
        showPlaceholder(landing, landingLabel(landing), on());
      } else {
        showPlaceholder(null);
        if (blocking) deny(null, { reason: blocking.message });
        else hideIndicator();
      }
    },
    // A drop never zooms: the sheet stays whole, and the ghost lands. A cancel
    // (or a drop home or refused) fades it, the stack glides back, and then
    // the camera frames the part again (a render mid-glide would land it).
    drop: patch => {
      const kept = patch && !refused;
      if (kept) setDraft(patched(theme, patch), { motion: "move" });
      else board.draw(theme, { motion: "move" });
      if (!lifted) return;
      const to = kept ? partsOf(draft, board.solved()).find(p => p.key === part.key)?.rect : null;
      endGhost({ to, ...on() });
      if (kept) {
        board.camera.showWholeSheet();
        board.camera.drag(false);
        return;
      }
      // Unless another drag has lifted meanwhile: its own end reframes.
      setTimeout(() => { if (lastLift === lift) board.camera.drag(false); }, reducedMotion() ? 0 : durationMs("--base"));
    }
  });
}

function moveOneSlot(part, direction, axis) {
  const next = sectionsMovedOneSlot(draft, board.solved().layout, part.type, part.id, direction, axis);
  if (!next) return;
  setDraft(patched(draft, axis === "x" ? { titleAlign: next } : { sections: next }), { motion: "move" });
  board.part(part.key)?.querySelector(".lb-grip")?.focus();
}

// --- Syncing ------------------------------------------------------------------

// The draft was replaced as a whole (undo, redo, Discard): its built-in may
// differ, and the selected part may be gone.
function replaced() {
  baseTheme = cloneTheme(baselineFor(draft));
  if (selected !== PAGE && !partsOf(draft, board.solved()).some(p => p.key === selected)) {
    board.draw(draft, { motion: "move" });
    select(PAGE);
    return;
  }
  refresh("move");
}

function refresh(motion) {
  board.draw(comparing ? baseTheme : draft, { motion });
  controls?.sync(draft, baseTheme);
  syncHead();
}

function syncHead() {
  const name = root.querySelector(".theme-editor__name");
  if (document.activeElement !== name) name.value = draft.label;
  const blocking = board.solved()?.diagnostics.find(d => d.active && d.blocking);
  const dirty = edited();
  const saveBtn = root.querySelector(".theme-editor__save");
  saveBtn.disabled = !(dirty || editingExistingId === null) || !draft.label.trim() || !!blocking;
  saveBtn.classList.toggle("is-dirty", dirty);
  saveBtn.title = blocking ? blocking.message : dirty ? t("elements.saveDirty") : "";
  root.querySelector(".theme-editor__discard").disabled = !dirty;
  root.querySelector(".theme-editor__reset").disabled = !controls || changedForPart(draft, baseTheme, selected, controls.fields).size === 0;
  setRailDot("layout", dirty);
  syncHistoryButtons();
}

// --- Actions ------------------------------------------------------------------

function save() {
  history.commit();
  const label = String(draft.label || "").trim();
  if (!label) {
    addWarning(t("editor.nameRequired"), "error");
    root.querySelector(".theme-editor__name").focus();
    return false;
  }
  const theme = { ...normalizeTheme({ ...draft, label }), builtin: false };
  // A new layout's id comes from its final name, not the "… copy" it opened with.
  theme.id = editingExistingId ?? makeThemeId(label, themeIdsInUse());
  const result = saveTheme(theme);
  if (!result.ok) { addWarning(result.error, "error"); return false; }
  editingExistingId = result.theme.id;
  draft = cloneTheme(result.theme);
  stored = serialize();
  board.flash();
  refresh(null);
  onApply?.(result.theme);
  return true;
}

/**
 * Asks first (a danger dialog), then deletes the custom layout `id`. True when
 * it is gone. The editor's ⋯ Delete and the template picker's × both use it.
 */
export async function confirmDeleteTheme(id, label) {
  const confirmed = await confirmDialog({
    title: t("editor.confirmDeleteTitle", { label }),
    message: t("editor.confirmDelete"),
    confirmLabel: t("editor.delete"),
    danger: true
  });
  if (!confirmed) return false;
  const result = deleteTheme(id);
  if (!result.ok) addWarning(result.error, "error");
  return result.ok;
}

async function handleDelete() {
  const id = editingExistingId;
  if (id === null || !getAllThemes().some(theme => theme.id === id)) return;
  // The dialog is modal, so the editor still shows this layout after it.
  if (!(await confirmDeleteTheme(id, draft.label))) return;
  closeThemeEditor();
  onApply?.(null);
}

function handleExport() {
  const label = String(draft.label || "").trim();
  const safe = label.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").toLowerCase() || t("editor.exportFallbackName");
  downloadJson(t("editor.exportFileName", { name: safe }), exportThemeJson(draft));
}

function handleImportFile(event) {
  const file = event.target.files && event.target.files[0];
  event.target.value = "";           // so picking the same file again still fires
  if (!file) return;
  if (file.size > MAX_FILE_BYTES) { addWarning(t("themeStore.tooLarge"), "error"); return; }
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parseThemeFile(String(reader.result));
    if (!parsed.ok) { addWarning(parsed.error, "error"); return; }
    // One layout loads into the draft for review; a collection is saved as is.
    if (parsed.themes.length === 1) {
      setDraft({ ...parsed.themes[0], builtin: false, id: draft.id, label: parsed.themes[0].label }, { motion: "swap" });
      editingExistingId = null;
      select(PAGE);
      addWarning(t("editor.imported", { label: draft.label }), "info");
      return;
    }
    const result = importThemes(parsed.themes, themeIdsInUse());
    if (!result.ok) { addWarning(result.error, "error"); return; }
    closeThemeEditor();
    onApply?.(result.imported[result.imported.length - 1]);
  };
  reader.onerror = () => addWarning(t("editor.readFailed"), "error");
  reader.readAsText(file);
}
