// assets/js/ui/fitChip.js
//
// The small "Fit · 42 %" chip in the stage's corner: how much of its real
// size the sheet is drawn at. Display only. Called once per render, right
// after the fit is measured.
import * as state from "../state/state.js";
import { t } from "../i18n/i18n.js";

export function updateFitChip() {
  const chip = document.getElementById("fit-chip");
  if (!chip) return;
  const text = t("stage.fit", { pct: Math.round(state.EFFECTIVE_SCALE * 100) });
  if (chip.textContent !== text) chip.textContent = text;
}
