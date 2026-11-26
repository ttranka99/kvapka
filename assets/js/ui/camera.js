// assets/js/ui/camera.js
//
// The smart camera. On top of the fit it keeps a view of the sheet
// ({ scale, x, y }, see ui/cameraMath.js) and moves it:
//   - a selection (kvapka:selection) frames the element and its touching
//     neighbours in the area the panel leaves free, up to ZOOM_MAX of the
//     fit; deselecting (or Esc, which deselects) pulls back to the whole sheet;
//   - the panel opening, closing or morphing (kvapka:occlusion) refits the
//     current shot into the new free area, so the sheet steps aside and back;
//   - a drag shows the whole sheet, so every target is reachable, and the
//     drop frames the selection again;
//   - a window resize, a page or a template switch cuts straight to the new
//     shot, with no tween.
// The camera never reads the panel's DOM: the two events are the contract.
//
// The DnD code maps the pointer with the canvas's client rect and
// EFFECTIVE_SCALE (dnd/controller.js toCanvas). A translate on
// #canvas-wrapper is safe for that, a CSS scale() is not, so the tween
// drives the real EFFECTIVE_SCALE and re-renders once per frame, as the
// panel refit did. Those frames skip card motion (motion: false).
//
// The stacked layout (≤900px) has no camera: the sheet fits the width and
// the page scrolls, as before.

import * as state from "../state/state.js";
import * as M from "./cameraMath.js";
import { reducedMotion, durationMs } from "./motion.js";
import { getActiveTabIndex } from "../state/tabs.js";
import { isTextField } from "./keys.js";

const root = document.documentElement;

let rerender = () => {};     // renderLayout's camera frame (set by ui/renderLayout.js)
let occlusion;               // the panel's last rect (client px); undefined until it says
let selectedId = null;       // what kvapka:selection last said
let wantOverview = true;     // the whole sheet, whatever is selected (deselect, chip, Ctrl+0)
let dragging = false;
let view = null;             // the view on screen (viewport px)
let framed = null;           // the canvas-px region the current shot frames, for the hysteresis
let tween = null;            // { from, to, start, dur }
let raf = 0;
let sceneKey = null;         // viewport size, sheet size, page and template: a change cuts
let active = false;          // false while stacked or hidden

const stats = { frames: 0, totalMs: 0, maxMs: 0 };

/** renderLayout registers how to draw one camera frame. */
export function setCameraRenderer(fn) {
  rerender = fn;
}

/** The cost of the camera frames so far (ms per render), for a console check at 30+ elements. */
export function cameraStats() {
  return { frames: stats.frames, avgMs: stats.frames ? stats.totalMs / stats.frames : 0, maxMs: stats.maxMs };
}

const viewportEl = () => document.querySelector(".stage-viewport");
const px = v => parseFloat(v) || 0;

// The stage's geometry in the viewport's own px: its content box, the free
// rect the panel leaves, and the base one (the strip only) the fit uses.
function geometry() {
  const vp = viewportEl();
  if (!vp) return null;
  const r = vp.getBoundingClientRect();
  if (r.width <= 0 || r.height <= 0) return null;
  const cs = getComputedStyle(vp);
  // The viewport runs under the page tabs, which float over the sheet, so
  // the free area starts the stage padding below their bottom edge.
  const tabs = document.querySelector(".main > .tab-strip");
  const tabsBottom = tabs ? Math.max(0, tabs.getBoundingClientRect().bottom - r.top) : 0;
  const content = {
    left: px(cs.paddingLeft),
    top: tabsBottom + px(cs.paddingTop),
    right: r.width - px(cs.paddingRight),
    bottom: r.height - px(cs.paddingBottom)
  };
  // The strip is always there on the desktop. Its width is the token; it
  // floats at the stage's left edge (the shell block in style.css).
  const main = vp.closest(".main");
  const mainLeft = main ? main.getBoundingClientRect().left - r.left : 0;
  const strip = { left: mainLeft, top: -Infinity, right: mainLeft + px(getComputedStyle(root).getPropertyValue("--strip")), bottom: Infinity };
  const local = occlusion
    ? { left: occlusion.left - r.left, top: occlusion.top - r.top, right: occlusion.right - r.left, bottom: occlusion.bottom - r.top }
    : strip;
  return {
    rect: r,
    content,
    base: M.freeRect(content, strip),
    free: M.freeRect(content, local),
    sheet: { w: state.CANVAS_WIDTH, h: state.CANVAS_HEIGHT },
    local
  };
}

// The shot the camera wants now, and the region it frames (null for the
// whole sheet).
function targetShot(g) {
  const id = !wantOverview && !dragging ? selectedId : null;
  const box = id ? state.getLayout().boxes.get(id) : null;
  if (!box) return { view: M.overview(g.sheet, g.free), region: null, box: null };
  const neighbours = [];
  state.getLayout().boxes.forEach((b, other) => { if (other !== id) neighbours.push(b); });
  const { view: next, region } = M.frameSelection({ sheet: g.sheet, free: g.free, viewport: g.content, box, neighbours, current: view });
  return { view: next, region, box };
}

const DUR_FALLBACK = 420;

function cameraDuration() {
  return durationMs("--camera") - 30 || DUR_FALLBACK;
}

function cameraEase() {
  return M.parseEase(getComputedStyle(root).getPropertyValue("--ease-camera"));
}

let ease = null;

// Moves the camera to the shot it wants. `animate` tweens from where it is
// (a running tween is retargeted from its current state); otherwise it cuts.
// `hold` lets the hysteresis keep a selection shot that is close enough.
function retarget({ animate = true, hold = true } = {}) {
  if (!active) return;
  const g = geometry();
  if (!g) return;
  const shot = targetShot(g);
  if (view && hold && shot.box && M.shouldHold({ current: view, framed, box: shot.box, next: shot.view, free: g.free })) {
    // Kept. A tween still running goes on to the shot that holds it.
    return;
  }
  framed = shot.region;
  if (view && !tween && Math.abs(view.scale - shot.view.scale) < 1e-4 && Math.abs(view.x - shot.view.x) < 0.5 && Math.abs(view.y - shot.view.y) < 0.5) return;
  if (!view || !animate || reducedMotion()) {
    tween = null;
    view = shot.view;
  } else {
    ease = ease || cameraEase();
    tween = { from: { ...view }, to: shot.view, start: performance.now(), dur: cameraDuration() };
  }
  schedule();
}

function schedule() {
  if (raf) return;
  raf = requestAnimationFrame(tick);
}

function tick(now) {
  raf = 0;
  if (tween) {
    const p = Math.min(1, (now - tween.start) / tween.dur);
    view = M.interpolate(tween.from, tween.to, ease(Math.max(0, p)));
    if (p >= 1) tween = null;
  }
  const t0 = performance.now();
  rerender();
  const ms = performance.now() - t0;
  stats.frames++;
  stats.totalMs += ms;
  stats.maxMs = Math.max(stats.maxMs, ms);
  if (tween) schedule();
}

/**
 * Called by renderLayout before it draws: the scale to draw at. `fit` is
 * the plain fit (used as is while stacked). A changed scene (window or
 * sheet size, another page or template) cuts to the new shot; otherwise the
 * view stays where the camera put it, so an edit never moves the sheet.
 */
export function cameraScale(fit, { stacked }) {
  if (stacked) {
    active = false;
    view = null;
    tween = null;
    return fit;
  }
  const g = geometry();
  // Hidden (another section has the work area): keep what was there.
  if (!g) return view ? view.scale : fit;
  active = true;
  const key = [Math.round(g.rect.width), Math.round(g.rect.height), g.sheet.w, g.sheet.h, getActiveTabIndex(), state.activeTemplate].join("|");
  if (key !== sceneKey) {
    // A page or template switch starts on the whole sheet.
    const [, , , , tab, template] = (sceneKey || "").split("|");
    if (sceneKey && (tab !== String(getActiveTabIndex()) || template !== String(state.activeTemplate))) wantOverview = true;
    sceneKey = key;
    tween = null;
    const shot = targetShot(g);
    view = shot.view;
    framed = shot.region;
  } else if (!view) {
    view = targetShot(g).view;
  }
  return view.scale;
}

/** The plain fit on the desktop: the sheet in the stage minus the strip. Null when hidden. */
export function baseFit() {
  const g = geometry();
  return g ? M.fitScale(g.sheet, g.base) : null;
}

/** Called by renderLayout once the sheet is sized: puts it where the view says. */
export function placeCamera() {
  const wrapper = document.getElementById("canvas-wrapper");
  if (!wrapper) return;
  if (!active || !view) {
    wrapper.style.transform = "";
    return;
  }
  wrapper.style.transform = `translate(${view.x}px, ${view.y}px)`;
  syncTabInset();
}

// The page tabs start clear of the panel, wherever it reaches: how far the
// covered area reaches into .main, as --stage-occluded (style.css).
function syncTabInset() {
  const main = document.querySelector(".main");
  const g = active ? geometry() : null;
  if (!main || !g) return;
  const reach = Math.max(0, g.local.right - (main.getBoundingClientRect().left - g.rect.left));
  main.style.setProperty("--stage-occluded", reach + "px");
}

/** The camera model (zoom and pan on top of the fit), for checks in the console. */
export function cameraModel() {
  const g = geometry();
  return g && view ? M.toModel(view, g.sheet, g.base) : null;
}

/** Back to the whole sheet, the selection kept (the fit chip and Ctrl+0). */
export function showWholeSheet() {
  wantOverview = true;
  retarget({ hold: false });
}

// --- triggers ---------------------------------------------------------------------

document.addEventListener("kvapka:selection", e => {
  const id = e.detail && e.detail.id ? e.detail.id : null;
  selectedId = id;
  wantOverview = !id;
  // A drop selects mid-drag; the drag's end frames it.
  if (dragging) return;
  retarget();
});

document.addEventListener("kvapka:occlusion", e => {
  occlusion = e.detail || undefined;
  syncTabInset();
  retarget({ hold: true });
});

// A drag starting (dnd/controller.js marks the body) pulls back to the whole
// sheet; its end frames the selection again.
if (typeof MutationObserver === "function" && document.body) new MutationObserver(() => {
  const now = document.body.classList.contains("is-dnd-dragging");
  if (now === dragging) return;
  dragging = now;
  retarget({ hold: !now });
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

// Ctrl+0 / Cmd+0: the whole sheet. Listed in ui/shortcuts.js SHORTCUTS.
document.addEventListener("keydown", e => {
  if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
  if (e.key !== "0" && e.code !== "Digit0" && e.code !== "Numpad0") return;
  if (isTextField(e.target) || isTextField(document.activeElement)) return;
  if (!active) return;
  e.preventDefault();
  showWholeSheet();
});
