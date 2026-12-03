// assets/js/ui/actionBar.js
//
// The action bar: lock and × for the selected element, as one floating pill
// outside the element. It replaces the in-element cluster on a coarse pointer
// (a finger can't hit a 22px corner button) and in compact mode (the sheet is
// too small for the cluster to sit on it). On a fine pointer at desktop sizes
// the cluster stays in the card and this module stays idle.
//
// The bar is one node in the stage, created on first use and reused. It is
// placed in screen px from the card's own box, so the camera's zoom never
// scales it, and it appears only once the selection has settled (the camera
// tween has ended), so it never chases a moving element.

import { isStacked } from "./layoutMode.js";
import { icon } from "./icon.js";
import { setLabel, syncLockButton } from "./iconButton.js";
import { t } from "../i18n/i18n.js";

export const BAR_TARGET = 36;          // each button, px
export const BAR_GAP = 8;              // between the buttons, and between the bar and the element
export const BAR_PAD = 6;              // inside the pill, round the buttons
export const SETTLE_FALLBACK_MS = 400; // no "kvapka:camera-settled" by then: show anyway

/** The pill's size in px: two targets, the gap between, the padding round. */
export const BAR_SIZE = {
  w: BAR_TARGET * 2 + BAR_GAP + BAR_PAD * 2,
  h: BAR_TARGET + BAR_PAD * 2
};

/** Whether the bar replaces the in-element cluster: a coarse pointer or compact mode. */
export function wantsActionBar(coarse, stacked) {
  return !!coarse || !!stacked;
}

/**
 * Where the bar goes for an element box, in the one coordinate space of its
 * arguments (client px). `box` is the element's on-screen rect and `free` the
 * stage's free rect, both { left, top, right, bottom }; `size` is { w, h }.
 * Below the box with `gap` between; above it if the free area has no room
 * under it; `inside` (against the free bottom) when it fits neither, as with
 * an element that fills the stage. Centred on the box, clamped to `free`.
 * Returns { x, y, side }, the bar's top-left corner and the side it hangs on.
 */
export function placeActionBar(box, free, size, gap = BAR_GAP) {
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(v, Math.max(lo, hi)));
  const x = clamp((box.left + box.right) / 2 - size.w / 2, free.left, free.right - size.w);
  const below = box.bottom + gap;
  if (below + size.h <= free.bottom) return { x, y: below, side: "below" };
  const above = box.top - gap - size.h;
  if (above >= free.top) return { x, y: above, side: "above" };
  return { x, y: clamp(free.bottom - gap - size.h, free.top, free.bottom - size.h), side: "inside" };
}

let barEl = null;
let lockBtn = null;
let removeBtn = null;
let deps = null;
let settled = false;      // the selection's camera move is over
let timer = 0;
let occlusion = null;     // the sheet's last rect (client px), from kvapka:occlusion
let shownId = null;

const mq = q => (typeof window !== "undefined" && window.matchMedia ? window.matchMedia(q) : { matches: false, addEventListener() {} });
const coarseQuery = () => mq("(pointer: coarse)");

/** True when lock and × live in the bar instead of the card. */
export const actionBarMode = () => wantsActionBar(coarseQuery().matches, isStacked());

function build() {
  barEl = document.createElement("div");
  barEl.className = "action-bar glass glass--ink";
  barEl.setAttribute("role", "toolbar");
  barEl.dataset.side = "below";
  lockBtn = document.createElement("button");
  lockBtn.type = "button";
  lockBtn.className = "action-bar-btn icon-btn glass squash";
  removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "action-bar-btn glass squash";
  removeBtn.innerHTML = icon("close");
  barEl.append(lockBtn, removeBtn);
  // A press here must not reach the stage (it would start a pan or deselect).
  barEl.addEventListener("pointerdown", e => e.stopPropagation());
  barEl.addEventListener("click", e => e.stopPropagation());
  lockBtn.addEventListener("click", () => shownId && deps.lock(shownId));
  removeBtn.addEventListener("click", () => shownId && deps.remove(shownId));
  const host = document.querySelector(".main") || document.body;
  host.appendChild(barEl);
  // One frame at the rest state, so the first enter transitions.
  void barEl.offsetWidth;
}

function hide() {
  shownId = null;
  if (!barEl) return;
  // The CSS exit fades it, then takes it out of the tab order (visibility).
  barEl.classList.remove("is-shown");
}

// The stage's free area in client px: the viewport, less a sheet covering its
// bottom (the compact sheet floats over the canvas).
function freeArea(host) {
  const vp = host.querySelector(".stage-viewport")?.getBoundingClientRect() ?? host.getBoundingClientRect();
  const free = { left: vp.left, top: vp.top, right: vp.right, bottom: vp.bottom };
  const o = occlusion;
  if (o && o.edge === "bottom" && o.right > vp.left && o.left < vp.right && o.top < vp.bottom) free.bottom = o.top;
  return free;
}

/**
 * Brings the bar in line with the selection: shown beside the selected card
 * once it has settled, hidden otherwise. Cheap, so renderLayout calls it on
 * every render and the events below on their own.
 */
export function syncActionBar() {
  if (!deps) return;
  document.documentElement.classList.toggle("has-action-bar", actionBarMode());
  const id = deps.selectedId();
  const info = id && actionBarMode() && settled ? deps.describe(id) : null;
  const card = info ? deps.card(id) : null;
  if (!info || !card) { hide(); return; }
  if (!barEl) build();
  const host = barEl.parentElement;
  const hostRect = host.getBoundingClientRect();
  const spot = placeActionBar(card.getBoundingClientRect(), freeArea(host), BAR_SIZE);
  barEl.style.left = spot.x - hostRect.left + "px";
  barEl.style.top = spot.y - hostRect.top + "px";
  barEl.dataset.side = spot.side;
  setLabel(removeBtn, info.removeLabel);
  barEl.setAttribute("aria-label", t("canvas.actionBar"));
  // Flipped by a click: the cursor is still on it, so no preview of the next one.
  if (syncLockButton(lockBtn, info.locked, info.lockLabel) && lockBtn.matches(":hover")) {
    lockBtn.classList.add("suppress-hover");
    lockBtn.addEventListener("mouseleave", () => lockBtn.classList.remove("suppress-hover"), { once: true });
  }
  shownId = id;
  barEl.classList.add("is-shown");
}

function settle() {
  clearTimeout(timer);
  settled = true;
  syncActionBar();
}

/**
 * Wires the bar. `d`: selectedId() → the selected element id or null;
 * card(id) → its node; describe(id) → { locked, lockLabel, removeLabel } or
 * null; lock(id) and remove(id) act on it.
 */
export function initActionBar(d) {
  deps = d;
  // A new selection hides the bar at once and shows it again when the camera
  // is done moving (M-1's event), or after a fixed wait if it never says.
  document.addEventListener("kvapka:selection", e => {
    settled = false;
    clearTimeout(timer);
    hide();
    if (e.detail && e.detail.id) timer = setTimeout(settle, SETTLE_FALLBACK_MS);
  });
  window.addEventListener("kvapka:camera-settled", () => { if (deps.selectedId()) settle(); });
  // Only the left panel's sheet: another source ({ source, rect }) floats elsewhere.
  document.addEventListener("kvapka:occlusion", e => { if (e.detail?.source) return; occlusion = e.detail || null; syncActionBar(); });
  window.addEventListener("resize", () => syncActionBar());
  coarseQuery().addEventListener?.("change", () => syncActionBar());
  syncActionBar();
}
