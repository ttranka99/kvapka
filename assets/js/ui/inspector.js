// assets/js/ui/inspector.js
//
// The floating inspector: the card on the stage that holds the selected
// element's details (the rows and their editing live in ui/selection.js; this
// is only the card around them). It shows while something is selected, sits in
// a corner of the stage that doesn't cover the element, and can shrink to a
// one-line chip. It is absolutely positioned inside .main and outside
// .stage-viewport, so showing, moving or hiding it never changes the fit.
//
// Hidden by CSS while the theme editor or Customize Elements is up and while
// a drag runs (body.is-dnd-dragging); the drop's render brings it back.

import * as state from "../state/state.js";
import { t } from "../i18n/i18n.js";
import { cardEl } from "./motion.js";
import { cornerRects, pickCorner } from "./inspectorPlace.js";
import { getPrefs, updatePrefs } from "./uiPrefs.js";

const INSET = 16;            // gap to the stage's right edge and below the tab strip
const CHIP_CLEARANCE = 44;   // bottom corner: clear of the fit chip (12px + its height + a gap)
const ICONS = { slicer: "slicer", kpi: "kpi", chart: "chart" };

let card = null;
let raf = 0;

const $ = id => document.getElementById(id);

/** Wires the compact toggle and applies the saved state. Once, at start. */
export function initInspector() {
  card = $("inspector");
  if (!card) return;
  setCompact(getPrefs().inspectorCompact, { save: false });
  $("inspector-compact").addEventListener("click", () => setCompact(!card.classList.contains("is-compact")));
  // The chip is the whole card when compact: a click anywhere on it expands.
  card.addEventListener("click", e => {
    if (card.classList.contains("is-compact") && !e.target.closest("#inspector-compact")) setCompact(false);
  });
  window.addEventListener("resize", scheduleInspectorPlacement);
}

function setCompact(on, { save = true } = {}) {
  card.classList.toggle("is-compact", on);
  const toggle = $("inspector-compact");
  toggle.setAttribute("aria-expanded", String(!on));
  // The card is a different size now, so its corner may change.
  scheduleInspectorPlacement();
  if (save) updatePrefs({ inspectorCompact: on });
}

/** Shows the card for `info` (the selection record), or hides it for null. */
export function syncInspector(info) {
  if (!card) return;
  card.classList.toggle("is-shown", !!info);
  if (!info) return;
  $("inspector-icon").setAttribute("href", "#i-" + (ICONS[info.type] || "template"));
  syncInspectorChip();
  scheduleInspectorPlacement();
}

/** "Chart 3 · 640 × 360", from what the fields show (so a typed, unapplied size too). */
export function syncInspectorChip() {
  const chip = $("inspector-chip");
  if (!chip) return;
  const label = [$("sel-type").textContent, $("sel-index").textContent].filter(Boolean).join(" ");
  const text = t("selection.chip", { label, w: $("sel-width").textContent, h: $("sel-height").textContent });
  if (chip.textContent !== text) chip.textContent = text;
}

/** Marks the card while there are edits not yet applied (the chip can't show Apply). */
export function markInspectorPending(on) {
  card?.classList.toggle("has-pending", on);
}

/** Re-picks the corner once the render has settled. Cheap to call often. */
export function scheduleInspectorPlacement() {
  if (!card || raf) return;
  raf = requestAnimationFrame(() => {
    raf = 0;
    placeInspector();
  });
}

function placeInspector() {
  const info = state.selectedElement;
  if (!card || !info || !card.classList.contains("is-shown")) return;
  // Stacked layout: CSS puts it under the sheet, no corner to pick.
  if (window.matchMedia("(max-width: 900px)").matches) {
    card.classList.remove("at-bottom");
    card.style.top = "";
    return;
  }
  const stage = card.parentElement.getBoundingClientRect();
  if (!stage.width) return;                      // .main is display:none in another section
  const tabs = card.parentElement.querySelector(".tab-strip")?.getBoundingClientRect();
  const el = info.kind === "title" ? $("title-bar") : cardEl(info.id);
  const target = el?.getBoundingClientRect();
  const size = { w: card.offsetWidth, h: card.offsetHeight };
  const rects = cornerRects({
    stage,
    size,
    inset: INSET,
    topY: (tabs ? tabs.bottom : stage.top) + INSET,
    bottomY: stage.bottom - CHIP_CLEARANCE
  });
  const corner = pickCorner(target, rects);
  card.classList.toggle("at-bottom", corner === "bottom");
  card.style.top = corner === "top" ? rects.top.top - stage.top + "px" : "";
}
