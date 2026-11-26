// assets/js/ui/rail.js
//
// The section switch: three sections, exactly one lit at a time. It lives in
// the left panel twice, as the segmented pill of the expanded panel and as
// the icons of the collapsed strip (ui/leftPanel.js); both are lit together.
//
//   studio  — the Template panel, the visual library and the canvas
//   layout  — the theme editor, shown as a section rather than a dialog
//   prvky   — Customize Elements: the styles of slicers, KPI cards and
//             charts (elements/elementsSection.js)
//
// The rail only switches what is on screen; it owns no layout state. The
// editor's own exits (Uložit, Zrušit, Escape, delete, import) report back
// through its onClose hook (see themePicker.js), so the rail stays in sync.

import { closeThemeEditor } from "../theme/themeEditor.js";
import { renderLayout } from "./renderLayout.js";
import { openElementsSection, confirmLeaveElements } from "../elements/elementsSection.js";
import { syncHistoryButtons } from "../state/history.js";
import { syncThumb } from "./thumb.js";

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

/** Switches to `section` as its button does (Customize Elements may ask
 *  first about an unsaved draft). */
export async function selectSection(section) {
  // Customize Elements edits a draft; leaving with one unsaved asks first
  // (Save / Discard / Stay).
  const inElements = document.body.classList.contains("section-prvky");
  if (inElements && section !== "prvky" && !(await confirmLeaveElements())) return;
  if (section === "layout") {
    openEditor();                 // lights the rail itself via openEditorFor
    return;
  }
  closeThemeEditor();             // no-op when it isn't open
  setActiveSection(section);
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
  // The segmented switch slides its thumb to the lit option.
  document.querySelectorAll(".lp-sections.has-thumb").forEach(syncThumb);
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
