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

// The stage corner (this chip and the view switch) sits at the stage's bottom
// right. On a compact window the bottom sheet rises over that spot: the corner
// glides up to sit just above the sheet (style.css .stage-corner), and fades
// away when the sheet leaves it no room under the stage head.
const CORNER_GAP = 8;   // px between the corner and the sheet's top

// The left panel's sheet (its rect or null) lifts the corner; a panel on the
// right ({ source, rect }: the JSON panel) slides it left, clear of its edge.
let sheet = null;
let side = null;

document.addEventListener("kvapka:occlusion", e => {
  if (e.detail?.source) side = e.detail.rect || null;
  else sheet = e.detail && e.detail.edge === "bottom" ? e.detail : null;
  // In compact the right panel fills the stage: the corner just goes.
  const covered = side?.edge === "bottom";
  const corner = document.querySelector(".stage-corner");
  const main = corner?.offsetParent;
  if (!corner || !main) return;
  const stage = main.getBoundingClientRect();
  const cs = getComputedStyle(corner);
  // Where the corner's bottom sits unlifted: its CSS bottom inset above the stage's.
  const rest = stage.bottom - parseFloat(cs.bottom);
  const lift = sheet ? Math.max(0, rest - (sheet.top - CORNER_GAP)) : 0;
  const right = stage.right - parseFloat(cs.right);
  const push = side && !covered ? Math.max(0, right - (side.left - CORNER_GAP)) : 0;
  const head = document.getElementById("stage-head")?.getBoundingClientRect().bottom ?? stage.top;
  corner.style.setProperty("--corner-lift", `${lift}px`);
  corner.style.setProperty("--corner-push", `${push}px`);
  corner.classList.toggle("is-covered", covered
    || rest - lift - corner.offsetHeight < head + CORNER_GAP
    || right - push - corner.offsetWidth < stage.left + CORNER_GAP);
});

