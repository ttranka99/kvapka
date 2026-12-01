// assets/js/ui/rail.js
//
// The section switch: three sections, exactly one lit at a time. They are
// Studio (the strip's parent icon), Custom Layout and Customize Elements in the
// left panel's strip (ui/leftPanel.js), which folds Studio's children away and
// slides its indicator when the section changes.
//
//   studio  — the Template panel, the visual library and the canvas
//   layout  — the theme editor, shown as a section rather than a dialog
//   prvky   — Customize Elements: the styles of slicers, KPI cards and
//             charts (elements/elementsSection.js)
//
// The rail only switches what is on screen; it owns no layout state. The
// editor's own exits (Uložit, Zrušit, Escape, delete, import) report back
// through its onClose hook (see themePicker.js), so the rail stays in sync.

import { closeThemeEditor, confirmLeaveLayout } from "../theme/themeEditor.js";
import { renderLayout } from "./renderLayout.js";
import { openElementsSection, confirmLeaveElements } from "../elements/elementsSection.js";
import { syncHistoryButtons } from "../state/history.js";

let buttons = [];
let openEditor;
let current = "studio";
const listeners = [];

export function initRail(options) {
  openEditor = options.openEditor;
  buttons = [...document.querySelectorAll(".rail-btn[data-section]")];
  buttons.forEach(button => {
    button.addEventListener("click", () => selectSection(button.dataset.section));
  });
  lightSection("studio");        // app.js renders the canvas itself on start
}

/** The section on screen: "studio", "layout" or "prvky". */
export const activeSection = () => current;

/** Calls fn(section) whenever another section comes on screen. */
export function onSectionChange(fn) {
  listeners.push(fn);
}

/** Switches to `section` as its button does (a section with a draft may ask
 *  first about an unsaved draft). */
export async function selectSection(section) {
  // Customize Elements and Custom Layout edit a draft; leaving with one
  // unsaved asks first (Save / Discard / Stay).
  if (current === "prvky" && section !== "prvky" && !(await confirmLeaveElements())) return;
  if (current === "layout" && section !== "layout" && !(await confirmLeaveLayout())) return;
  if (current === "layout" && section === "layout") return;
  if (section === "layout") {
    openEditor();                 // lights the rail itself via openEditorFor
    return;
  }
  // Light the target first: the editor's close then sees it is no longer the
  // section on screen and doesn't route through Studio (no unfold flash).
  setActiveSection(section);
  closeThemeEditor();             // no-op when it isn't open
}

/** Lights one rail item and shows/hides the Customize Elements section. */
export function setActiveSection(section) {
  if (!buttons.length) return;
  lightSection(section);

  // .main is display:none while another section is up, so resizes meanwhile
  // measured nothing and left the canvas scale stale. Fit it now.
  if (section === "studio") renderLayout();
}

function lightSection(section) {
  const changed = section !== current;
  current = section;
  buttons.forEach(button => {
    const active = button.dataset.section === section;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-current", active ? "page" : "false");
  });
  document.body.classList.toggle("section-prvky", section === "prvky");
  // Built (and fitted) once it is visible, so it can measure itself.
  if (section === "prvky") openElementsSection();
  // Undo / redo follow the section: the element styles have their own history.
  syncHistoryButtons();
  if (changed) listeners.forEach(fn => fn(section));
}

/** Marks a rail item with a dot, e.g. Customize Elements with unsaved edits. */
export function setRailDot(section, on) {
  document.querySelectorAll(`.rail-btn[data-section="${section}"]`).forEach(b => b.classList.toggle("has-dot", on));
}
