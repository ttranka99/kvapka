// assets/js/dnd/controller.js
//
// The pointer side of drag-and-drop (.specs/phase-C.md): a card pressed and
// moved 4 px, or a palette tile (beginPaletteDrag), becomes a drag. Modelled
// on themeEditor.js startSectionDrag: pointer capture, moves throttled to one
// per frame, projection without mutation, one commit, Esc / pointercancel
// cancel.
//
// Per frame: the pointer is hit-tested (dnd/targets.js) against the layout
// frozen at drag start. A new target gets its verdict (dnd/project.js, cached
// by target.key for the whole drag) and its indicator; a denied one shakes and
// says why. After a 150 ms dwell (not started while the pointer moves faster
// than 1.2 px/ms) an allowed target is projected: renderLayout({ preview })
// glides the neighbours to the projected layout and the placeholder shows the
// landing box and the line fades out (one light at a time). Leaving the target
// reverts it; while projected, the target holds over its own rect and the
// placeholder, and a calm move to another allowed target glides the
// placeholder there. A target that clears waits 80 ms first, so a pointer
// crossing a seam doesn't flicker.
//
// The drop is one tryEdit with the same op: one undo step (history.js holds
// its commit until the pointer is up). Nothing is stored before it, so a
// cancelled or denied drag records nothing.
//
// What a drag looks like is dnd/feedback.js; this module only decides.

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { buildTargets, hitTest, rejectedZones, outsideCanvas, HOLD_PAD } from "./targets.js";
import { project, run } from "./project.js";
import * as feedback from "./feedback.js";
import { renderLayout } from "../ui/renderLayout.js";
import { setSelected } from "../ui/selection.js";
import { visualScale } from "./scale.js";
import { cameraK } from "../ui/camera.js";
import { elementsUnder } from "../model/util.js";
import { noteLineage, reducedMotion, cardEl } from "../ui/motion.js";
import { bandIds } from "../model/reflow.js";
import { t } from "../i18n/i18n.js";

const START_PX = 4;        // screen px a card press moves before it is a drag
const DWELL_MS = 150;      // hover before the projected reflow
const DWELL_SPEED = 1.2;   // px/ms: faster than this, the dwell doesn't start
const GRACE_MS = 80;       // before a lost target clears
const IDLE_MS = 40;               // no move for this long reads as a stop

// A lineage source key for a palette drop: not an element id (ids start with a letter).
const PROXY_KEY = "__dnd-proxy";

let drag = null;

const canvasEl = () => document.getElementById("canvas");

/** Whether a drag (past its threshold, or from the palette) is running. */
export function isDragging() {
  return !!drag;
}

// --- arming a card press -------------------------------------------------------

/**
 * A pointerdown on card el arms a move of `dragged`: { id } for an element's
 * card, { header: true } for the title bar. Below 4 px it stays a click (the
 * card's own click selects). Controls never arm one (the header's resize
 * handles are canvas children, not the bar's), and neither does anything
 * while a resize drag runs.
 */
export function armCardDrag(event, dragged, el) {
  if (drag || event.button !== 0 || event.isPrimary === false) return;
  if (event.target.closest(".element-controls, button, input, select, textarea")) return;
  if (document.body.classList.contains("is-resizing-chart")) return;
  const x0 = event.clientX, y0 = event.clientY;
  const pointerId = event.pointerId;
  const move = e => {
    if (e.pointerId !== pointerId) return;
    if (Math.hypot(e.clientX - x0, e.clientY - y0) < START_PX) return;
    off();
    if (document.body.classList.contains("is-resizing-chart")) return;
    begin(dragged, el, e, { x: x0, y: y0 }, false);
  };
  const off = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", off);
    window.removeEventListener("pointercancel", off);
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", off);
  window.addEventListener("pointercancel", off);
}

/**
 * A palette tile dragged past its threshold (ui/palette.js): a create drag.
 * `variant` (a slicer's "dropdown" | "list") goes in as the new element's props.
 */
export function beginPaletteDrag(type, pointerEvent, tileEl, variant) {
  if (drag) return;
  const props = ops.variantProps(type, variant);
  begin(props ? { type, props } : { type }, tileEl, pointerEvent, { x: pointerEvent.clientX, y: pointerEvent.clientY }, true);
}

// --- the drag --------------------------------------------------------------------

function begin(dragged, sourceEl, event, startPointer, fromPalette) {
  const page = state.getPage();
  const layout = state.getLayout();
  const theme = state.activeTheme;
  if (dragged.id && !page.elements[dragged.id]) return;

  drag = {
    dragged, sourceEl, fromPalette, page, layout, theme,
    targets: buildTargets(page, layout, theme, dragged, { scale: visualScale() }),
    verdicts: new Map(),
    pointerId: event.pointerId,
    start: startPointer,
    sourceRect: sourceEl.getBoundingClientRect(),
    last: { x: event.clientX, y: event.clientY, t: event.timeStamp || performance.now() },
    speed: 0,
    hit: null,            // the hitTest winner (noop ones too): the hysteresis anchor
    target: null,         // the live target (never a noop)
    projected: false,
    landing: null,        // the placeholder's box (canvas px) while projected
    dwell: null, grace: null, idle: null, raf: null, latest: null
  };

  try { sourceEl.setPointerCapture(event.pointerId); } catch { /* not every node can capture */ }
  document.body.classList.add("is-dnd-dragging");
  const card = cardOf(keyOf(dragged));
  if (card) card.dataset.dragSource = "";
  feedback.startGhost(sourceEl, { x: event.clientX, y: event.clientY }, { fromPalette, realSize: lockedSize(dragged, layout) });
  // The drag's zoom-out has drawn the sheet at its end scale by the next frame,
  // where its move starts: the ghost shrinks (or grows) with it, 1 / k.
  requestAnimationFrame(() => { if (drag) feedback.zoomGhost(1 / cameraK()); });
  feedback.dimZones(dimList(page, layout, theme, dragged));

  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
  window.addEventListener("pointercancel", onCancel);
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("blur", onCancel);
  onMove(event);
}

// The zones that can't take the type: their cards, or the zone box if empty.
function dimList(page, layout, theme, dragged) {
  const out = [];
  // The header goes between sections, not into a zone: nothing is refused.
  if (dragged.header) return out;
  rejectedZones(page, theme, dragged).forEach(key => {
    const zone = page.zones[key];
    const ids = zone.kind === "band" ? bandIds(zone) : zone.kind === "column" ? zone.items : zone.rows.flatMap(elementsUnder);
    if (ids.length) out.push(...ids);
    else if (layout.zones.get(key)) out.push(layout.zones.get(key));
  });
  return out;
}

// A locked element is carried at its real size (decision H4); null otherwise.
function lockedSize(dragged, layout) {
  const el = dragged.id && state.getPage().elements[dragged.id];
  const box = el && el.lock && el.lock.length ? layout.boxes.get(dragged.id) : null;
  if (!box) return null;
  const s = visualScale();
  return { w: box.w * s, h: box.h * s };
}

// A drag's card: the element's, or the title bar (motion.js owns the lookup).
const cardOf = cardEl;
// The canvas key of what is dragged: an element id, "title" for the header,
// undefined for a palette create.
const keyOf = dragged => (dragged.header ? "title" : dragged.id);

function onMove(e) {
  if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
  const t = e.timeStamp || performance.now();
  const dt = Math.max(1, t - drag.last.t);
  drag.speed = Math.hypot(e.clientX - drag.last.x, e.clientY - drag.last.y) / dt;
  drag.last = { x: e.clientX, y: e.clientY, t };
  drag.latest = { x: e.clientX, y: e.clientY };
  if (drag.raf === null) drag.raf = requestAnimationFrame(frame);
}

// dnd/scale.js owns it; kept on the controller's API as before.
export { visualScale };

// Screen px -> canvas px.
function toCanvas(p) {
  const c = canvasEl();
  const r = c.getBoundingClientRect();
  const s = visualScale();
  return { x: (p.x - r.left - c.clientLeft) / s, y: (p.y - r.top - c.clientTop) / s };
}

// The canvas size in canvas px (the box the pointer must stay in).
function canvasBounds() {
  const r = canvasEl().getBoundingClientRect();
  const s = visualScale();
  return { w: r.width / s, h: r.height / s };
}

function frame() {
  const d = drag;
  if (!d) return;
  d.raf = null;
  const p = d.latest;
  if (!p) return;
  feedback.moveGhost(p);

  const cp = toCanvas(p);
  // While a projection is up the neighbours have moved but the targets are
  // still the drag-start rects: the target holds while the pointer is on its
  // own rect or on the placeholder, so a stale rect can't steal it.
  if (d.projected && d.target && holdsPointer(cp, [d.target.rect, d.landing], HOLD_PAD / visualScale())) {
    clearTimeout(d.grace);
    d.grace = null;
    pace();
    return;
  }
  const { hit, target } = hitTest(d.targets, cp, d.hit, { scale: visualScale(), bounds: canvasBounds() });
  if (hit) {
    clearTimeout(d.grace);
    d.grace = null;
    d.hit = hit;
    setTarget(target);
  } else if (d.hit && d.grace === null) {
    // Lost: hold it a moment.
    d.grace = setTimeout(() => {
      if (!drag) return;
      drag.grace = null;
      drag.hit = null;
      setTarget(null);
    }, GRACE_MS);
  }
  pace();
}

/** Whether canvas point p is inside any of the boxes (null ones skipped), each grown by pad. */
export function holdsPointer(p, boxes, pad = 0) {
  return boxes.some(b => b && p.x >= b.x - pad && p.x <= b.x + b.w + pad && p.y >= b.y - pad && p.y <= b.y + b.h + pad);
}

function verdictFor(target) {
  const d = drag;
  let v = d.verdicts.get(target.key);
  if (!v) {
    v = project(d.page, d.theme, d.dragged, target, d.page);
    d.verdicts.set(target.key, v);
  }
  return v;
}

function setTarget(target) {
  const d = drag;
  if ((target && target.key) === (d.target && d.target.key)) return;
  clearTimeout(d.dwell);
  d.dwell = null;
  const wasProjected = d.projected;
  d.target = target;
  const v = target ? verdictFor(target) : null;
  // Already previewing and calm: glide straight to the new landing (no revert,
  // no second dwell). A fast sweep or a refused target goes back first.
  if (wasProjected && v && v.ok && d.speed <= DWELL_SPEED) {
    showProjection(d, v);
    return;
  }
  if (wasProjected) revert();
  if (!target) { feedback.hideIndicator(); return; }
  if (v.ok) feedback.showIndicator(target, { denied: false });
  else feedback.deny(target, { reason: v.reason, blockers: v.blockers || [], pointer: d.latest });
}

// The dwell: only an allowed, unprojected target, and only at a calm speed.
function pace() {
  const d = drag;
  if (!d || !d.target || d.projected || !verdictFor(d.target).ok) return;
  clearTimeout(d.idle);
  if (d.speed > DWELL_SPEED) {
    clearTimeout(d.dwell);
    d.dwell = null;
    // A pointer that stops sends no more moves: read silence as calm.
    d.idle = setTimeout(() => { if (drag) { drag.speed = 0; pace(); } }, IDLE_MS);
    return;
  }
  if (d.dwell === null) d.dwell = setTimeout(projectNow, DWELL_MS);
}

function projectNow() {
  const d = drag;
  if (!d) return;
  d.dwell = null;
  if (!d.target) return;
  const v = verdictFor(d.target);
  if (!v.ok) return;
  showProjection(d, v);
}

// The neighbours glide to the projected layout and the placeholder takes the
// landing: one light at a time, so the line fades out.
function showProjection(d, v) {
  d.projected = true;
  d.landing = v.landing || null;
  renderLayout({ preview: { page: v.page, layout: v.layout, hideId: keyOf(d.dragged) || v.created } });
  if (v.landing) {
    feedback.hideIndicator();
    feedback.showPlaceholder(v.landing, placeholderLabel(d.target, v.landing));
  }
}

// "420 × 260", led by what is special about the slot: a new band row.
function placeholderLabel(target, box) {
  if (target.op?.fn === "header") return t("canvas.header", { width: Math.round(box.w), height: Math.round(box.h) });
  const size = Math.round(box.w) + " × " + Math.round(box.h);
  if (target.kind === "newRow") return t("dnd.label.newRow") + " · " + size;
  return size;
}

// Back to the drag-start page, still as a preview (no chrome, no history).
// The placeholder fades; the caller brings the line back on whatever target it holds.
function revert() {
  const d = drag;
  d.projected = false;
  d.landing = null;
  feedback.hidePlaceholder({ fade: true });
  renderLayout({ preview: { page: d.page, layout: d.layout, hideId: null } });
}

function onKeydown(e) {
  if (e.key !== "Escape") return;
  e.preventDefault();
  e.stopPropagation();
  onCancel();
}

function onCancel() {
  if (!drag) return;
  const d = finish();
  feedback.endGhost({ to: null, fromPalette: d.fromPalette });
  renderLayout();
}

function onUp(e) {
  if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
  const d = drag;
  // Catch up with a move the last frame didn't see.
  if (d.raf !== null || !d.latest || d.latest.x !== e.clientX || d.latest.y !== e.clientY) {
    d.latest = { x: e.clientX, y: e.clientY };
    if (d.raf !== null) cancelAnimationFrame(d.raf);
    d.raf = null;
    frame();
  }
  // Released off the canvas: cancel, even if the target is still in its grace.
  const off = outsideCanvas(toCanvas({ x: e.clientX, y: e.clientY }), canvasBounds(), visualScale());
  const target = off ? null : d.target;
  const v = target ? verdictFor(target) : null;
  finish();
  if (!v || !v.ok) {
    feedback.endGhost({ to: null, fromPalette: d.fromPalette });
    renderLayout();
    return;
  }
  commit(d, target, v, e);
}

// Ends the drag's listeners and timers; returns it.
function finish() {
  const d = drag;
  drag = null;
  clearTimeout(d.dwell);
  clearTimeout(d.grace);
  clearTimeout(d.idle);
  if (d.raf !== null) cancelAnimationFrame(d.raf);
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", onUp);
  window.removeEventListener("pointercancel", onCancel);
  window.removeEventListener("keydown", onKeydown, true);
  window.removeEventListener("blur", onCancel);
  try { d.sourceEl.releasePointerCapture(d.pointerId); } catch { /* already released */ }
  document.body.classList.remove("is-dnd-dragging");
  document.querySelectorAll("#canvas > .canvas-element[data-drag-source]").forEach(el => el.removeAttribute("data-drag-source"));
  feedback.undimZones();
  feedback.hidePlaceholder();
  swallowClick();
  return d;
}

// The click that follows a drag's pointerup must not select or add anything.
function swallowClick() {
  const stop = e => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stop, { capture: true }), 0);
}

// The ghost's box now, relative to the canvas (screen px). A big card's ghost
// is shrunk (feedback.js GHOST_MAX), so its own box is read; the source box
// moved with the pointer would start the card's glide somewhere the ghost
// never was.
function ghostBox(d, p) {
  const c = canvasEl().getBoundingClientRect();
  const g = feedback.ghostRect();
  if (g) return { left: g.left - c.left, top: g.top - c.top, width: g.width, height: g.height };
  const r = d.sourceRect;
  return { left: r.left + (p.x - d.start.x) - c.left, top: r.top + (p.y - d.start.y) - c.top, width: r.width, height: r.height };
}

function commit(d, target, v, e) {
  const op = target.op;
  // Strict depth, as project() judged it: a 4th level is refused, not redirected.
  const result = state.tryEdit(page => run(page, d.dragged, op, state.activeTheme));
  if (!result.ok) {
    // The live page is the drag-start page, so this shouldn't happen.
    feedback.endGhost({ to: null, fromPalette: d.fromPalette });
    renderLayout();
    return;
  }
  const id = d.dragged.id || result.result.created;
  // The header's landing is the verdict's (its solved rect); it has no box.
  const landing = (id && state.getLayout().boxes.get(id)) || v.landing;

  // The dropped card glides out of the ghost's box: the source card (a move)
  // or a hidden stand-in (a create) is put there before the render's snapshot.
  if (!reducedMotion()) {
    const box = ghostBox(d, { x: e.clientX, y: e.clientY });
    let from = cardOf(keyOf(d.dragged));
    if (!from) {
      from = document.createElement("div");
      from.className = "canvas-element dnd-proxy";
      from.dataset.id = PROXY_KEY;
      from.style.visibility = "hidden";
      canvasEl().appendChild(from);
      noteLineage({ [id]: PROXY_KEY });
    }
    // A projection glide may still be running on it: land it first, or its
    // transform would shift the box the snapshot reads.
    from.classList.remove("is-moving");
    from._motionFinal = null;
    from._motionToken = null;
    from.style.transition = "";
    from.style.transform = "";
    from.style.left = box.left + "px";
    from.style.top = box.top + "px";
    from.style.width = box.width + "px";
    from.style.height = box.height + "px";
  }
  feedback.endGhost({ to: landing, fromPalette: d.fromPalette });
  renderLayout();
  // A drop is a layout change, not a pick (R-D15): nothing is selected
  // afterwards, the dropped element nor the one selected before, so the
  // camera stays on the whole sheet. A click still selects and frames.
  setSelected(null);
}
