// assets/js/ui/fitChip.js
//
// The "42 %" chip in the stage's corner: how much of its real size the sheet
// is drawn at, camera zoom included. A click (or Ctrl+0) pulls the camera
// back to the whole sheet (ui/camera.js). Updated once per render, right
// after the scale is set.
import * as state from "../state/state.js";
import { t } from "../i18n/i18n.js";
import { showWholeSheet } from "./camera.js";

let wired = false;

export function updateFitChip() {
  const chip = document.getElementById("fit-chip");
  if (!chip) return;
  if (!wired) {
    wired = true;
    chip.addEventListener("click", showWholeSheet);
  }
  const text = t("stage.fit", { pct: Math.round(state.EFFECTIVE_SCALE * 100) });
  if (chip.textContent !== text) chip.textContent = text;
  // The name holds the visible text, then what a click does.
  const label = `${text}: ${t("stage.fitAll")}`;
  if (chip.getAttribute("aria-label") !== label) chip.setAttribute("aria-label", label);
}
