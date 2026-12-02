// assets/js/ui/camera.js
//
// The smart camera. On top of the fit it keeps a view of the sheet
// ({ scale, x, y }, see ui/cameraMath.js) and moves it:
//   - a selection (kvapka:selection) frames the element and its touching
//     neighbours in the area the panel leaves free, up to ZOOM_MAX of the
//     fit; deselecting (or Esc, which deselects) pulls back to the whole sheet;
//   - the panel opening, closing or morphing (kvapka:occlusion) refits the
//     current shot into the new free area, so the sheet steps aside and back;
//   - a drag shows the whole sheet, so every target is reachable; a drop
//     selects nothing (dnd/controller.js), so the sheet stays there, and a
//     cancelled drag frames the selection again;
//   - the docked panel pushing the stage aside (--lp-dock-w on .main's
//     margin) moves the sheet with the stage and refits it in the same move;
//   - a window resize, a page or a template switch cuts straight to the new
//     shot, with no tween.
// The camera never reads the panel's DOM: the two events are the contract.
//
// The moves are compositor-only (FLIP). A move renders the sheet once, at
// the scale it ends on (EFFECTIVE_SCALE), and then eases a transform on
// #canvas-wrapper: translate(x, y) scale(k), k being the scale on screen
// over the one drawn. k starts away from 1 and ends on it, with no
// per-frame renderLayout. The panel's occlusion stream retargets a running
// move by transform only; if the drawn scale is off at the end, one render
// settles it. DnD maps the pointer with visualScale() (EFFECTIVE_SCALE × k,
// dnd/controller.js), so a drag that starts mid-move lands right.
//
// Text and icons follow the move too. The label font is clamped at rest
// (cameraMath labelSize), so the end render's labels under the transform's
// k would not match the ones on screen when the move starts, and would snap.
// Each frame writes --label-font-size (the glyphs are sized from it) so the
// size on screen eases from the start's to the end's on the camera's curve,
// and --camera-inv (1 / k) for the fixed-size lock badge. Two custom
// properties on #canvas: one style write, no render.
//
// Compact windows (≤900px, ui/layoutMode.js) run the same camera: the shell is
// fixed there too (style.css § RESPONSIVE: shell), the strip is a bottom bar
// the stage already ends above, and the bottom sheet's rect comes in as the
// occlusion (cameraMath freeRect frames the area above it).
//
// Whenever the view comes to rest (a move ends, a cut, or a selection the
// hysteresis holds), window gets one kvapka:camera-settled (no detail), so
// chrome placed in screen px (the action bar) knows the element stays put.
//
// The camera is an instance (createCamera). Studio's is made here, once, and
// the named exports are its verbs; the triggers below (the selection and
// occlusion events, the drag class, the dock push, Ctrl+0) drive only it.
// Custom Layout's board (theme/layoutBoard.js) makes its own, driven directly
// by the editor, with the same framing, tween and rules.

import * as state from "../state/state.js";
import * as M from "./cameraMath.js";
import { reducedMotion, durationMs } from "./motion.js";
import { getActiveTabIndex } from "../state/tabs.js";
import { isTextField } from "./keys.js";
import { isStacked } from "./layoutMode.js";

const root = document.documentElement;
const px = v => parseFloat(v) || 0;
const DUR_FALLBACK = 420;
const REDRAW_DRIFT = Math.log(1.15);   // a retarget whose end is 15 % off the drawn scale draws again
const SAMPLES = 1200;                  // the newest frames kept for the p95s

function cameraDuration() {
  return durationMs("--camera") - 30 || DUR_FALLBACK;
}

function cameraEase() {
  return M.parseEase(getComputedStyle(root).getPropertyValue("--ease-camera"));
}

/**
 * A camera over one sheet. Each option is read when needed:
 *   viewport()  the stage: its content box is where the sheet may go;
 *   wrapper()   gets translate(x, y) scale(k);
 *   sheet()     gets --label-font-size and --camera-inv;
 *   sizeOf()    the sheet in canvas px { w, h };
 *   boxesOf()   the selectable boxes in canvas px, a Map id → { x, y, w, h };
 *   occlusion(r, shift)  what covers the stage, in the viewport's own px
 *               (r: its client rect, as measured for a push), or null;
 *   strip(r, shift)      what always floats over it (Studio's strip), or null;
 *   alone       frame the selected box by itself, filling the free width,
 *               centred vertically (cameraMath frameSelection);
 *   sceneKey()  beyond the stage's and the sheet's size, what makes another
 *               scene (Studio: the page and the template); a change shows the
 *               whole sheet;
 *   settled()   called once per rest.
 */
export function createCamera({ viewport, wrapper, sheet, sizeOf, boxesOf, occlusion, strip = () => null, alone = false, sceneKey = () => "", settled: onSettled = () => {} }) {
  let rerender = () => {};     // draws one camera frame (setRenderer)
  let selectedId = null;       // what select() last said
  let wantOverview = true;     // the whole sheet, whatever is selected (deselect, chip, Ctrl+0)
  let dragging = false;
  let view = null;             // the view on screen (viewport px)
  let drawn = null;            // the scale the sheet is rendered at; view.scale / drawn is k
  let framed = null;           // the canvas-px region the current shot frames, for the hysteresis
  let tween = null;            // { from, to, start, dur, e, fromLabel, toLabel }; start is set on the first frame
  let shownLabel = null;       // the label font on screen (screen px), as placeCamera last wrote it
  let raf = 0;
  let scene = null;            // viewport size, sheet size and sceneKey(): a change cuts
  let active = false;          // false while hidden (another section has the work area)
  let push = null;             // { el, to }: el's margin-left easing to `to` (the stage moving with it)
  let deferred = 0;            // the rAF a coalesced retarget waits for (soon())
  let deferredOpts = null;     // its options, merged across the calls of one frame
  let cache = null;            // geometry, read once per task (reads come before writes)
  let rendering = false;       // inside our own render: cameraScale keeps the drawn scale
  let ease = null;

  const stats = { frames: 0, totalMs: 0, maxMs: 0, renders: 0, gapMs: 0, last: 0, work: [], gaps: [] };

  function cameraStats({ reset = false } = {}) {
    const out = {
      frames: stats.frames, avgMs: stats.frames ? stats.totalMs / stats.frames : 0, maxMs: stats.maxMs, renders: stats.renders, gapMs: stats.gapMs,
      p95Ms: M.quantile(stats.work, 0.95), p95GapMs: M.quantile(stats.gaps, 0.95)
    };
    if (reset) Object.assign(stats, { frames: 0, totalMs: 0, maxMs: 0, renders: 0, gapMs: 0, last: 0, work: [], gaps: [] });
    return out;
  }

  // The stage's geometry in the viewport's own px: its content box, the free
  // rect left by what covers it, and the base one (the strip only) the fit uses.
  // Read once per task: the first read is before anything writes, and the
  // writes of a camera render don't move the viewport.
  function geometry() {
    if (cache) return cache;
    const g = measure();
    if (g) {
      cache = g;
      queueMicrotask(() => { cache = null; });
    }
    return g;
  }

  function measure() {
    const vp = viewport();
    if (!vp) return null;
    let r = vp.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    const cs = getComputedStyle(vp);
    // While a push moves the stage, everything is measured where the stage
    // will be at its end: its left edge moves by the margin still to go, its
    // right edge stays.
    const shift = push ? push.to - px(getComputedStyle(push.el).marginLeft) : 0;
    if (shift) r = { left: r.left + shift, top: r.top, right: r.right, bottom: r.bottom, width: r.width - shift, height: r.height };
    // The viewport is the card's body, under the stage head (page pills and actions),
    // and clips the sheet at the head: its own top is where the free area starts.
    const content = {
      left: px(cs.paddingLeft),
      top: px(cs.paddingTop),
      right: r.width - px(cs.paddingRight),
      bottom: r.height - px(cs.paddingBottom)
    };
    const floating = strip(r, shift);
    const local = occlusion(r, shift) || floating;
    return {
      rect: r,
      content,
      base: M.freeRect(content, floating),
      free: M.freeRect(content, local),
      sheet: sizeOf(),
      local
    };
  }

  // The shot the camera wants now, and the region it frames (null for the
  // whole sheet).
  function targetShot(g) {
    const id = !wantOverview && !dragging ? selectedId : null;
    const boxes = id ? boxesOf() : null;
    const box = boxes ? boxes.get(id) : null;
    if (!box) return { view: M.overview(g.sheet, g.free), region: null, box: null };
    const neighbours = [];
    if (!alone) boxes.forEach((b, other) => { if (other !== id) neighbours.push(b); });
    const { view: next, region } = M.frameSelection({ sheet: g.sheet, free: g.free, viewport: g.content, box, neighbours, current: view, alone });
    return { view: next, region, box };
  }

  // Draws the sheet at scale s (once, for a whole move) and puts it where the view says.
  function renderAt(s) {
    drawn = s;
    rendering = true;
    try {
      rerender();
    } finally {
      rendering = false;
    }
    stats.renders++;
  }

  // Moves the camera to the shot it wants. `animate` tweens from where it is
  // (a running tween is retargeted from its current state, by transform only);
  // otherwise it cuts. `hold` lets the hysteresis keep a selection shot that is
  // close enough. `dur` overrides the move's length (the drag's short one).
  function retarget({ animate = true, hold = true, dur = null } = {}) {
    if (!active) return;
    const g = geometry();
    if (!g) return;
    const shot = targetShot(g);
    if (view && hold && shot.box && M.shouldHold({ current: view, framed, box: shot.box, next: shot.view, free: g.free })) {
      // Kept. A tween still running goes on to the shot that holds it.
      settled();
      return;
    }
    framed = shot.region;
    if (view && !tween && Math.abs(view.scale - shot.view.scale) < 1e-4 && Math.abs(view.x - shot.view.x) < 0.5 && Math.abs(view.y - shot.view.y) < 0.5) {
      settled();
      return;
    }
    if (!view || !animate || reducedMotion()) {
      tween = null;
      view = shot.view;
      renderAt(view.scale);
      settled();
      return;
    }
    ease = ease || cameraEase();
    const running = !!tween;
    // A new move starts its clock on its first frame, so the render below
    // doesn't eat into it; a retarget keeps going from now.
    // The labels ease from the size on screen now (mid-move too) to the end's.
    const fromLabel = shownLabel != null ? shownLabel : M.labelSize(view.scale, state.SCALE);
    tween = {
      from: { ...view }, to: shot.view, start: running ? performance.now() : null, dur: dur || cameraDuration(),
      e: 0, fromLabel, toLabel: M.labelSize(shot.view.scale, state.SCALE)
    };
    // FLIP: a new move draws the sheet at its end scale now; the transform
    // starts it where it is on screen. A move retargeted mid-way keeps the
    // drawn scale (the panel's morph retargets every frame) and settles at the
    // end, unless its end has drifted far from it: then a sheet scaled up
    // that much would look soft, so it is drawn again at the new end.
    const drift = Math.abs(Math.log(shot.view.scale / drawn));
    if ((!running && drift > 1e-4) || drift > REDRAW_DRIFT) renderAt(shot.view.scale);
    else placeCamera();
    schedule();
  }

  // One retarget a frame later, for triggers that come in a burst (a click
  // selects, then the card shows its rows, then opens or closes): they all
  // land in one move with one ease, instead of each restarting the last.
  function soon(opts = {}) {
    deferredOpts = { ...deferredOpts, ...opts };
    cancelAnimationFrame(deferred);
    deferred = requestAnimationFrame(() => {
      const o = deferredOpts;
      deferred = 0;
      deferredOpts = null;
      cache = null;
      retarget(o);
    });
  }

  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(tick);
  }

  function tick(now) {
    raf = 0;
    const t0 = performance.now();
    if (tween) {
      if (tween.start === null) tween.start = now;
      else if (stats.last) {
        stats.gapMs = Math.max(stats.gapMs, now - stats.last);
        sample(stats.gaps, now - stats.last);
      }
      stats.last = now;
      const p = Math.min(1, (now - tween.start) / tween.dur);
      tween.e = ease(Math.max(0, p));
      view = M.interpolate(tween.from, tween.to, tween.e);
      if (p >= 1) {
        tween = null;
        stats.last = 0;
        settled();
      }
    }
    // At rest the drawn scale is the one on screen: a move that ended off it
    // (retargeted mid-way) renders once more, crisp.
    if (!tween && view && Math.abs(drawn - view.scale) > 1e-4) renderAt(view.scale);
    else placeCamera();
    const ms = performance.now() - t0;
    stats.frames++;
    stats.totalMs += ms;
    stats.maxMs = Math.max(stats.maxMs, ms);
    sample(stats.work, ms);
    if (tween) schedule();
  }

  // Once per rest: a no-op while a move runs (its last frame says it), and
  // several calls in one task (a cut inside a render, then a hold) say it
  // once. Said after the task, so listeners never run inside a render.
  let settlePending = false;
  function settled() {
    if (tween || settlePending) return;
    settlePending = true;
    queueMicrotask(() => {
      settlePending = false;
      if (!tween) onSettled();
    });
  }

  function sample(list, v) {
    list.push(v);
    if (list.length > SAMPLES) list.shift();
  }

  // Called by the renderer before it draws: the scale to draw at. `fit` is
  // the plain fit (kept while the stage is hidden). A changed scene (stage or
  // sheet size, sceneKey) cuts to the new shot; otherwise the sheet is drawn
  // where the camera put it, so an edit never moves it. Mid-move that is the
  // move's drawn scale, and the transform keeps the motion going.
  function cameraScale(fit) {
    if (rendering && drawn != null) return drawn;
    const g = geometry();
    // Hidden (another section has the work area): keep what was there.
    if (!g) return drawn != null ? drawn : fit;
    active = true;
    // A push in progress measures the stage where it will end: not a new scene.
    const key = sceneOf(g);
    if (key !== scene) {
      // Another sceneKey() (a page or template switch) starts on the whole sheet.
      if (scene && extraOf(scene) !== extraOf(key)) wantOverview = true;
      scene = key;
      tween = null;
      const shot = targetShot(g);
      view = shot.view;
      framed = shot.region;
      drawn = view.scale;
      settled();
    } else if (!view) {
      view = targetShot(g).view;
      drawn = view.scale;
    }
    return drawn;
  }

  const sceneOf = g => [Math.round(g.rect.width), Math.round(g.rect.height), g.sheet.w, g.sheet.h, sceneKey()].join("|");
  const extraOf = key => key.split("|").slice(4).join("|");

  // Called by the renderer once the sheet is sized, and on every frame of a
  // move: puts it where the view says, with the labels at the move's size.
  // Writes only.
  function placeCamera() {
    const wrap = wrapper();
    if (!wrap) return;
    const canvas = sheet();
    if (!active || !view) {
      wrap.style.transform = "";
      if (canvas) canvas.style.removeProperty("--camera-inv");
      shownLabel = null;
      return;
    }
    const f = M.flipTransform(view, drawn || view.scale);
    wrap.style.transform = M.cssTransform(f);
    // At rest (k = 1) this is the size the render just wrote; mid-move the
    // size on screen eases between the two ends' (cameraMath tweenLabel).
    shownLabel = tween ? tween.fromLabel + (tween.toLabel - tween.fromLabel) * tween.e : M.labelSize(drawn || view.scale, state.SCALE);
    if (!canvas) return;
    const label = (tween ? M.tweenLabel(tween.fromLabel, tween.toLabel, tween.e, f.k) : shownLabel) + "px";
    if (canvas.style.getPropertyValue("--label-font-size") !== label) canvas.style.setProperty("--label-font-size", label);
    const inv = String(f.k > 0 ? 1 / f.k : 1);
    if (canvas.style.getPropertyValue("--camera-inv") !== inv) canvas.style.setProperty("--camera-inv", inv);
  }

  return {
    /** How to draw one camera frame (it calls cameraScale, then placeCamera). */
    setRenderer(fn) { rerender = fn; },
    cameraScale,
    placeCamera,
    cameraStats,
    /** The scale on screen over the drawn one: 1 at rest, eased to 1 by a move. */
    cameraK: () => (view && drawn && active ? view.scale / drawn : 1),
    /** Whether a push moves the stage: the caller leaves the refit to the camera then. */
    stageMoving: () => !!push,
    /** The plain fit: the sheet in the stage minus the strip. Null when hidden. */
    baseFit() {
      const g = geometry();
      return g ? M.fitScale(g.sheet, g.base) : null;
    },
    isActive: () => active,
    /** Frames box `id` of boxesOf() (null: the whole sheet), a frame later, so
        the move's render doesn't share a frame with the card morph's measurement. */
    select(id) {
      selectedId = id;
      wantOverview = !id;
      // Mid-drag the drag owns the camera (a drop selects nothing; a cancel reframes).
      if (dragging) return;
      soon();
    },
    /** retarget(opts), a frame later and once for every call in that frame. */
    retargetSoon: soon,
    /** Back to the whole sheet, the selection kept (the fit chip, Ctrl+0, a drop). */
    showWholeSheet() {
      wantOverview = true;
      retarget({ hold: false });
    },
    /** Refits the current shot: what covers the stage changed. */
    retarget(opts) {
      cache = null;
      retarget(opts);
    },
    /**
     * A drag starting pulls back to the whole sheet. The pointer is held, so it
     * doesn't tween the long camera move (rule 14): one render at the overview
     * scale and a short ease. Its end reframes whatever is still selected.
     */
    drag(on) {
      if (on === dragging) return;
      dragging = on;
      cache = null;
      if (on) {
        tween = null;
        retarget({ hold: false, dur: durationMs("--base") || 180 });
      } else {
        retarget({ hold: true });
      }
    },
    /**
     * `el`'s margin-left starts easing to `to` (px) and moves the stage: the
     * camera measures the stage where it will end and refits in one move of
     * the push's own length; push(null) when it ends.
     */
    push(el, to) {
      cache = null;
      if (el) {
        push = { el, to };
        // Renders meanwhile measure the stage where it ends: that is the scene now.
        const g = geometry();
        if (g) scene = sceneOf(g);
        // Exactly the push's own length and ease (style.css), so the sheet rides with the stage.
        retarget({ hold: false, dur: durationMs("--camera") || DUR_FALLBACK });
        return;
      }
      if (!push) return;
      push = null;
      // The scene is the stage where it now is; whatever the prediction missed is a
      // small move. Unless the window itself changed size meanwhile (a maximize or
      // an edge drag across the compact breakpoint): then the old shot is no basis
      // for a hold, and the camera reframes for the window it ended in.
      const g = geometry();
      const resized = !!g && sceneOf(g) !== scene;
      if (g) scene = sceneOf(g);
      retarget({ hold: !resized });
    }
  };
}

// --- Studio's camera ----------------------------------------------------------------

let panel;                   // the panel's last rect (client px); undefined until it says

const mainEl = () => document.querySelector(".main");

// The strip floats at the stage's left edge (the shell block in style.css),
// unless the panel is docked beside the stage: then nothing floats over it.
// In compact mode it is the bottom bar, below the stage.
function studioStrip(r, shift) {
  if (document.body.classList.contains("lp-docked") || isStacked()) return null;
  const main = mainEl();
  const mainLeft = (main ? main.getBoundingClientRect().left : r.left - shift) + shift - r.left;
  return { left: mainLeft, top: -Infinity, right: mainLeft + px(getComputedStyle(root).getPropertyValue("--strip")), bottom: Infinity };
}

const studio = createCamera({
  viewport: () => document.querySelector(".stage-viewport"),
  wrapper: () => document.getElementById("canvas-wrapper"),
  sheet: () => document.getElementById("canvas"),
  sizeOf: () => ({ w: state.CANVAS_WIDTH, h: state.CANVAS_HEIGHT }),
  boxesOf: () => state.getLayout().boxes,
  occlusion: r => (panel ? { left: panel.left - r.left, top: panel.top - r.top, right: panel.right - r.left, bottom: panel.bottom - r.top, edge: panel.edge } : null),
  strip: studioStrip,
  sceneKey: () => getActiveTabIndex() + "|" + state.activeTemplate,
  settled: () => window.dispatchEvent(new Event("kvapka:camera-settled"))
});

/** renderLayout registers how to draw one camera frame. */
export function setCameraRenderer(fn) {
  studio.setRenderer(fn);
}

/**
 * The cost of the camera so far, for a console check: frames and their work
 * (avgMs, maxMs: the camera's own work in one frame, a render included when
 * there is one), renders (how many renderLayouts the moves took) and gapMs,
 * the longest time between two frames of a move. p95Ms is the 95th percentile
 * of the camera's work per frame, p95GapMs that of the time between two frames
 * of a move (the whole frame: style, layout and paint included). reset: true
 * starts over.
 */
export function cameraStats(opts) {
  return studio.cameraStats(opts);
}

/** The scale on screen over the drawn one: 1 at rest, eased to 1 by a move. */
export function cameraK() {
  return studio.cameraK();
}

/** Whether the docked panel is pushing the stage: app.js leaves the refit to the camera then. */
export function stageMoving() {
  return studio.stageMoving();
}

/**
 * Called by renderLayout before it draws: the scale to draw at. `fit` is
 * the plain fit (kept while the stage is hidden). A changed scene (window or
 * sheet size, another page or template) cuts to the new shot; otherwise the
 * sheet is drawn where the camera put it, so an edit never moves it. Mid-move
 * that is the move's drawn scale, and the transform keeps the motion going.
 */
export function cameraScale(fit) {
  return studio.cameraScale(fit);
}

/** The plain fit: the sheet in the stage minus the strip (none in compact mode). Null when hidden. */
export function baseFit() {
  return studio.baseFit();
}

/**
 * Called by renderLayout once the sheet is sized and its label font set, and
 * on every frame of a move: puts it where the view says, with the labels at
 * the move's size. Writes only.
 */
export function placeCamera() {
  studio.placeCamera();
}

/** Back to the whole sheet, the selection kept (the fit chip and Ctrl+0). */
export function showWholeSheet() {
  studio.showWholeSheet();
}

// --- triggers ---------------------------------------------------------------------

document.addEventListener("kvapka:selection", e => {
  studio.select(e.detail && e.detail.id ? e.detail.id : null);
});

// Until the user first touches the page, the panel's occlusion cuts: a card that was
// open on load (ui/leftPanel.js restores it) has the sheet placed beside it on the very
// first paint, not tweened over from full width.
let touched = false;
for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) {
  document.addEventListener(type, () => { touched = true; }, { capture: true, passive: true, once: true });
}

document.addEventListener("kvapka:occlusion", e => {
  panel = e.detail || undefined;
  // In the frame of the click that caused it, with the selection's own move.
  if (touched) studio.retargetSoon({ hold: true });
  else studio.retarget({ hold: true, animate: false });
});

// A drag (dnd/controller.js marks the body) shows the whole sheet; a drop
// selects nothing, so the sheet stays there.
if (typeof MutationObserver === "function" && document.body) new MutationObserver(() => {
  studio.drag(document.body.classList.contains("is-dnd-dragging"));
}).observe(document.body, { attributes: true, attributeFilter: ["class"] });

// The docked panel pushes the stage: .main's margin-left eases to
// --lp-dock-w (style.css). The camera refits into where the stage will be,
// in the same move, by transform; app.js skips its per-frame refit meanwhile.
function watchPush() {
  const main = mainEl();
  if (!main) return;
  const isPush = e => e.target === main && e.propertyName === "margin-left";
  main.addEventListener("transitionrun", e => {
    if (!isPush(e)) return;
    // --lp-dock-w is .main's whole margin while docked (from the window's
    // left edge, R5-a); unset, the margin is the gutter.
    const rs = getComputedStyle(root);
    studio.push(main, px(rs.getPropertyValue("--lp-dock-w")) || px(rs.getPropertyValue("--gutter")));
  });
  const end = e => { if (isPush(e)) studio.push(null); };
  main.addEventListener("transitionend", end);
  main.addEventListener("transitioncancel", end);
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", watchPush);
else watchPush();

// Ctrl+0 / Cmd+0: the whole sheet. Listed in ui/shortcuts.js SHORTCUTS.
document.addEventListener("keydown", e => {
  if (e.defaultPrevented || e.altKey || e.shiftKey || !(e.ctrlKey || e.metaKey)) return;
  if (e.key !== "0" && e.code !== "Digit0" && e.code !== "Numpad0") return;
  if (isTextField(e.target) || isTextField(document.activeElement)) return;
  if (!studio.isActive()) return;
  e.preventDefault();
  studio.showWholeSheet();
});
