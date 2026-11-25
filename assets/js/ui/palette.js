// assets/js/ui/palette.js
//
// The "Add" group in the left panel: one tile per visual type, from the
// registry. A click adds the way the old buttons did; a press that moves
// DRAG_PX hands over to the drag (dnd/controller.js), which creates the
// element where it is dropped. The tiles are buttons, so Enter and Space
// click them.

import { visualTypes } from "../visuals/registry.js";
import { icon } from "./icon.js";

const DRAG_PX = 4;   // screen px of travel that turns a press into a drag

// Ids the pre-palette buttons had, kept for anything that looks them up.
const LEGACY_ID = { slicer: "add-slicer", kpi: "add-kpi" };

let controller = null;
// The controller is loaded on first use, so the sidebar works (clicks, KPI
// band buttons) even where the drag layer isn't present.
const loadController = () => (controller ||= import("../dnd/controller.js"));

/**
 * Builds the tiles into `container`. `onAdd` maps a type to its click handler:
 * { slicer: fn, kpi: fn, chart: fn }. A type without a handler still renders
 * and can be dragged.
 */
export function initPalette(container, onAdd = {}) {
  container.textContent = "";
  visualTypes().forEach(type => {
    const tile = document.createElement("button");
    tile.type = "button";
    tile.className = "btn btn-secondary palette-tile";
    tile.dataset.type = type;
    if (LEGACY_ID[type]) tile.id = LEGACY_ID[type];
    tile.setAttribute("data-i18n-title", "palette.dragHint");
    tile.innerHTML = icon(type) + `<span data-i18n="add.${type}"></span>`;
    container.appendChild(tile);
    bind(tile, type, onAdd[type]);
  });
}

function bind(tile, type, onClick) {
  let press = null;
  let dragged = false;

  tile.addEventListener("pointerdown", e => {
    if (e.button !== 0 || !e.isPrimary) return;
    press = { x: e.clientX, y: e.clientY, id: e.pointerId };
    // Captured, so a fast flick out of the tile still reaches us and starts the drag.
    try { tile.setPointerCapture(e.pointerId); } catch { /* no capture: moves over the tile still count */ }
    dragged = false;
    loadController();   // warm, so the drag starts without a wait
  });

  tile.addEventListener("pointermove", e => {
    if (!press || e.pointerId !== press.id) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX) return;
    press = null;
    dragged = true;
    try { tile.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    loadController().then(c => c.beginPaletteDrag(type, e, tile));
  });

  const release = () => { press = null; };
  tile.addEventListener("pointerup", release);
  tile.addEventListener("pointercancel", release);

  tile.addEventListener("click", e => {
    // The click that ends a drag isn't an add.
    if (dragged) { dragged = false; return; }
    if (onClick) onClick();
    // A mouse click lets go of the tile so the arrow keys work on the new card at
    // once. Enter / Space (detail 0) keep the focus: that is the keyboard rule.
    if (e.detail > 0) tile.blur();
  });
}
