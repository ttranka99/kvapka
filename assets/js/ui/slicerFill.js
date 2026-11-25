// assets/js/ui/slicerFill.js
//
// The sidebar's "Fill Column Height" switch (vertical layouts only). It sets
// the page's settings.slicerColumnFill, which the engine's column reads.
// Synced on every render (renderLayout), so page switches, undo and lock
// toggles all keep it and its note current.

import * as state from "../state/state.js";
import { createSwitch } from "./switch.js";
import { t } from "../i18n/i18n.js";

let sw = null;
let field = null;
let note = null;

export function initSlicerFill({ onChange }) {
  field = document.getElementById("slicer-fill-field");
  note = document.getElementById("slicer-fill-note");
  const mount = document.getElementById("slicer-fill-mount");
  if (!field || !mount) return;

  sw = createSwitch({
    label: t("template.slicerFill"),
    id: "slicer-fill",
    onToggle: on => {
      state.editPage(page => {
        page.settings.slicerColumnFill = on === true;
        return page;
      });
      onChange();
    }
  });
  mount.appendChild(sw.node);
  syncSlicerFill();
}

export function syncSlicerFill() {
  if (!sw) return;
  const vertical = state.isVerticalSlicers();
  field.classList.toggle("expanded", vertical);
  // A collapsed .collapsible keeps its contents in the tab order.
  sw.node.disabled = !vertical;
  sw.node.setAttribute("aria-label", t("template.slicerFill"));
  const page = state.getPage();
  const fill = page.settings.slicerColumnFill === true;
  sw.set(fill);

  const slicers = Object.values(page.elements).filter(el => el.type === "slicer");
  const allLocked = slicers.length > 0 && slicers.every(el => (el.lock || []).includes("h"));
  note.textContent = vertical && fill && allLocked
    ? t("template.slicerFillAllLocked")
    : "";
}
