// assets/js/ui/cameraMath.js
//
// The smart camera's geometry (ui/camera.js), pure so it can be tested
// headless. A "view" is where the sheet is drawn: { scale, x, y }, the
// rendered scale (screen px per canvas px) and the sheet's top-left corner,
// in the stage viewport's own px. Rects are { left, top, right, bottom } in
// the same px; element boxes are { x, y, w, h } in canvas px, as the engine
// solves them.
//
// The camera model the rest of the app sees is { zoom, panX, panY } on top
// of the fit: zoom = view.scale / fit, and the pan is how far the sheet sits
// from where the plain fit would centre it (toModel below).

export const ZOOM_MAX = 2.5;        // a selection zooms at most this much past the free-rect fit
export const PAD = 0.15;            // the context kept around the framed region, per side, of the free size
export const TOUCH = 24;            // canvas px: a neighbour this close touches the element
export const NEIGHBOUR_COST = 0.85; // a neighbour joins the frame while it keeps this much of the zoom
export const OCCLUSION_GAP = 16;    // screen px kept clear beside the panel
export const MIN_FREE = 160;        // a panel never leaves the sheet less room than this
export const MIN_FREE_H = 160;      // nor a bottom sheet less height than this
export const HOLD_SCALE = 0.08;     // hysteresis: a zoom change under ~8 % ...
export const HOLD_PX = 24;          // ... and a pan under this many px don't move the camera

export const width = r => r.right - r.left;
export const height = r => r.bottom - r.top;

/**
 * The part of `box` (the viewport's content box) the panel leaves free.
 * `occlusion` is the area the panel covers, or null. A bottom sheet (compact
 * windows: `edge: "bottom"`, or without an edge, wider than half the box with
 * its top at or below the middle) pulls the free bottom edge up above it and
 * leaves the sides alone. Otherwise a panel on
 * the left (the usual case) pushes the free left edge past it, one on the right
 * pulls the right edge in. One that doesn't overlap changes nothing. The free
 * rect never shrinks below MIN_FREE wide or MIN_FREE_H tall.
 */
export function freeRect(box, occlusion, gap = OCCLUSION_GAP) {
  const free = { ...box };
  const o = occlusion;
  if (!o || o.right <= box.left || o.left >= box.right || o.bottom <= box.top || o.top >= box.bottom) return free;
  // The panel says when it is the bottom sheet (ui/leftPanel.js): at full
  // height its top is near the box's, so no shape test can tell it from a
  // wide side panel. At half height its top sits exactly on the middle, hence >=.
  const bottomSheet = o.edge ? o.edge === "bottom" : width(o) > width(box) / 2 && o.top >= (box.top + box.bottom) / 2;
  if (bottomSheet) {
    free.bottom = Math.min(box.bottom, Math.max(box.top + MIN_FREE_H, o.top - gap));
    return free;
  }
  const mid = (box.left + box.right) / 2;
  if (o.left <= mid) free.left = Math.max(box.left, Math.min(o.right + gap, box.right - MIN_FREE));
  else free.right = Math.min(box.right, Math.max(o.left - gap, box.left + MIN_FREE));
  return free;
}

/** The scale that fits a sheet of `sheet` { w, h } canvas px into rect. */
export function fitScale(sheet, rect) {
  return Math.max(0.01, Math.min(width(rect) / sheet.w, height(rect) / sheet.h));
}

/** The whole sheet fitted and centred in `free`: the no-selection view. */
export function overview(sheet, free) {
  const scale = fitScale(sheet, free);
  return {
    scale,
    x: free.left + (width(free) - sheet.w * scale) / 2,
    y: free.top + (height(free) - sheet.h * scale) / 2
  };
}

/** The camera model of a view: zoom on top of `fit`, pan from the fitted, centred place. */
export function toModel(view, sheet, base) {
  const fitted = overview(sheet, base);
  return { zoom: view.scale / fitted.scale, panX: view.x - fitted.x, panY: view.y - fitted.y };
}

const union = (a, b) => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Two boxes touch: within TOUCH of each other on one axis and overlapping on the other. */
export function touches(a, b, touch = TOUCH) {
  const gapX = Math.max(a.x - (b.x + b.w), b.x - (a.x + a.w));
  const gapY = Math.max(a.y - (b.y + b.h), b.y - (a.y + a.h));
  return (gapX <= touch && gapY < 0) || (gapY <= touch && gapX < 0);
}

/** The zoom range a selection may use in `free`: from the plain fit up to ZOOM_MAX of it. */
export function scaleRange(sheet, free) {
  const min = fitScale(sheet, free);
  return { min, max: min * ZOOM_MAX };
}

// The scale that shows region (canvas px) in free with PAD of context on
// every side (padX across), clamped to the selection's range. A large region
// gets little zoom on its own: it already fills most of the free rect at the fit.
function regionScale(region, free, range, padX = PAD) {
  const fill = Math.min(width(free) * (1 - 2 * padX) / region.w, height(free) * (1 - 2 * PAD) / region.h);
  return Math.max(range.min, Math.min(range.max, fill));
}

/**
 * The region to frame for element box `box`: the element, grown to take in
 * touching neighbours while each costs little zoom (the cheapest first). At
 * the readable cap a neighbour costs nothing, so a small KPI comes with its
 * band. Returns { region, scale }.
 */
export function frameRegion(box, neighbours, sheet, free) {
  const range = scaleRange(sheet, free);
  let region = { ...box };
  let scale = regionScale(region, free, range);
  let pool = (neighbours || []).filter(n => n && n.w > 0 && n.h > 0);
  for (;;) {
    let best = null;
    pool.forEach(n => {
      if (!touches(region, n)) return;
      const grown = union(region, n);
      const s = regionScale(grown, free, range);
      if (s < scale * NEIGHBOUR_COST) return;
      if (!best || s > best.s) best = { n, grown, s };
    });
    if (!best) break;
    region = best.grown;
    scale = Math.min(scale, best.s);
    pool = pool.filter(n => n !== best.n);
  }
  return { region, scale: regionScale(region, free, range) };
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// One axis of the content-aware pan. `still` is the position that keeps the
// region where it is on screen; `must` the positions that put the region in
// the free span with its context; `nice` those that keep the sheet's edges
// in the viewport (or, for a sheet wider than it, leave no empty band).
function panAxis({ still, regionLo, regionHi, freeLo, freeHi, vpLo, vpHi, sheetSize, scale, current, noForward }) {
  const room = (freeHi - freeLo) - (regionHi - regionLo) * scale;
  const margin = Math.max(0, Math.min((freeHi - freeLo) * PAD, room / 2));
  // The positions that keep the region in the free span, `m` px in from its edges.
  const span = m => [freeLo + m - regionLo * scale, freeHi - m - regionHi * scale];
  const a = vpLo, b = vpHi - sheetSize * scale;
  const niceLo = Math.min(a, b), niceHi = Math.max(a, b);
  const meets = ([lo, hi]) => lo <= hi && Math.max(lo, niceLo) <= Math.min(hi, niceHi);
  let [lo, hi] = span(margin);
  // The context margin gives way before the sheet's edges do: an element at
  // the sheet's edge may sit at the free rect's edge rather than drag the
  // sheet off its place (at the plain fit, a slide that shows nothing new).
  if (!meets([lo, hi]) && meets(span(0))) [lo, hi] = span(0);
  // Still no room (a region larger than the free span): centre it.
  if (lo > hi) lo = hi = (lo + hi) / 2;
  let x = clamp(still, lo, hi);
  const both = [Math.max(lo, niceLo), Math.min(hi, niceHi)];
  if (both[0] <= both[1]) x = clamp(x, both[0], both[1]);
  // An element on the far side may pull the sheet back, never push it on.
  if (noForward && current != null && x > current) x = Math.min(hi, Math.max(current, lo));
  return x;
}

/**
 * The view that frames element `box` (canvas px). `current` is the view
 * on screen now, so the sheet moves as little as it can: it zooms about the
 * region's current place, then moves only as much as the region needs to sit
 * in `free` with its context, preferring to keep the sheet's edges in
 * `viewport`. An element on the right half of the sheet never moves it
 * right. The free rect's top (below the page tabs) bounds the region, not
 * the sheet: a zoomed sheet may slide under the tabs, which float over it.
 * `alone` (Custom Layout's parts, bands as wide as the sheet) frames the box
 * with no neighbours and no context across, so it fills the free width, and
 * centres it vertically. Returns { view, region }.
 */
export function frameSelection({ sheet, free, viewport, box, neighbours, current, alone = false }) {
  const { region, scale } = alone
    ? { region: box, scale: regionScale(box, free, scaleRange(sheet, free), 0) }
    : frameRegion(box, neighbours, sheet, free);
  const cur = current || overview(sheet, free);
  const cx = region.x + region.w / 2, cy = region.y + region.h / 2;
  // The region's centre stays where it is on screen while the zoom changes.
  const stillX = cur.x + cx * cur.scale - cx * scale;
  const stillY = cur.y + cy * cur.scale - cy * scale;
  const x = panAxis({
    still: stillX, regionLo: region.x, regionHi: region.x + region.w,
    freeLo: free.left, freeHi: free.right, vpLo: viewport.left, vpHi: viewport.right,
    sheetSize: sheet.w, scale, current: cur.x, noForward: cx > sheet.w / 2
  });
  const y = alone ? (free.top + free.bottom) / 2 - cy * scale : panAxis({
    still: stillY, regionLo: region.y, regionHi: region.y + region.h,
    freeLo: free.top, freeHi: free.bottom, vpLo: viewport.top, vpHi: viewport.bottom,
    sheetSize: sheet.h, scale, current: cur.y, noForward: false
  });
  return { view: { scale, x, y }, region };
}

// The element labels' font (and the kind glyphs, sized from it in style.css):
// LABEL_PX at the base SCALE, clamped to stay legible.
export const LABEL_PX = 10;
export const LABEL_MIN = 6;
export const LABEL_MAX = 16;

/** The label font at rest for the sheet drawn at `scale` (`base` is state.SCALE), in px. */
export function labelSize(scale, base) {
  return clamp(LABEL_PX * (scale / base), LABEL_MIN, LABEL_MAX);
}

/**
 * The --label-font-size to write mid-move. The label's size on screen eases
 * from `from` to `to` (screen px: the clamped sizes at the move's two ends)
 * with the camera's own eased progress `e`, and the transform's k scales
 * whatever is written, so it is divided back out. At e = 0 it is what was on
 * screen before the move, at e = 1 (k = 1) what the end render draws: no jump.
 */
export function tweenLabel(from, to, e, k = 1) {
  const onScreen = from + (to - from) * clamp(e, 0, 1);
  return k > 0 ? onScreen / k : onScreen;
}

/** The p-quantile (0..1) of a list of numbers; 0 for none. */
export function quantile(list, p) {
  if (!list.length) return 0;
  const s = [...list].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))];
}

/** Box (canvas px) on screen at view, as a rect. */
export function screenRect(box, view) {
  return {
    left: view.x + box.x * view.scale,
    top: view.y + box.y * view.scale,
    right: view.x + (box.x + box.w) * view.scale,
    bottom: view.y + (box.y + box.h) * view.scale
  };
}

const inside = (r, outer) => r.left >= outer.left - 0.5 && r.top >= outer.top - 0.5 && r.right <= outer.right + 0.5 && r.bottom <= outer.bottom + 0.5;
const within = (a, b) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/** Whether two views are close enough to count as the same shot. */
export function nearView(a, b) {
  return !!a && !!b && Math.abs(Math.log(a.scale / b.scale)) < HOLD_SCALE
    && Math.abs(a.x - b.x) < HOLD_PX && Math.abs(a.y - b.y) < HOLD_PX;
}

/**
 * Hysteresis. The camera holds still when the new element lies inside the
 * region already framed and fully in the free rect as it stands, or when the
 * new shot is only a small change from the current one.
 */
export function shouldHold({ current, framed, box, next, free }) {
  if (!current) return false;
  if (framed && box && within(box, framed) && inside(screenRect(box, current), free)) return true;
  return nearView(current, next);
}

/**
 * The view at progress `p` (0..1, already eased) between two views. The
 * scale moves geometrically and the one canvas point both views draw at the
 * same screen place stays put, so a zoom reads as a push into (or a pull
 * back from) a point, not a slide plus a zoom. With no zoom change it is a
 * plain slide.
 */
export function interpolate(from, to, p) {
  if (p <= 0) return { ...from };
  if (p >= 1) return { ...to };
  const scale = from.scale * Math.pow(to.scale / from.scale, p);
  const ds = to.scale - from.scale;
  if (Math.abs(ds) / from.scale < 1e-3) {
    return { scale, x: from.x + (to.x - from.x) * p, y: from.y + (to.y - from.y) * p };
  }
  // The fixed point: canvas c with from.x + from.scale·c = to.x + to.scale·c.
  const cX = (from.x - to.x) / ds, cY = (from.y - to.y) / ds;
  const X = from.x + from.scale * cX, Y = from.y + from.scale * cY;
  return { scale, x: X - scale * cX, y: Y - scale * cY };
}

/**
 * The FLIP transform for #canvas-wrapper: the sheet is drawn at drawnScale
 * (EFFECTIVE_SCALE) and shown at view. k is the scale on screen over the
 * drawn one (1 at rest); the translate is the view's corner, as before,
 * with the scale about the wrapper's top-left corner.
 */
export function flipTransform(view, drawnScale) {
  return { x: view.x, y: view.y, k: drawnScale > 0 ? view.scale / drawnScale : 1 };
}

/** The transform as CSS; a plain translate at rest. */
export function cssTransform({ x, y, k }) {
  const t = "translate(" + x + "px, " + y + "px)";
  return Math.abs(k - 1) < 1e-6 ? t : t + " scale(" + k + ")";
}

/** Screen px per canvas px while a move runs: the drawn scale times k. */
export function visualScale(effective, k = 1) {
  return effective * k;
}

/**
 * A CSS cubic-bezier(x1, y1, x2, y2) as a function of time (0..1), so the
 * camera's JS tween runs on the same motion token as the CSS.
 */
export function cubicBezier(x1, y1, x2, y2) {
  const bx = t => 3 * x1 * t * (1 - t) ** 2 + 3 * x2 * t * t * (1 - t) + t ** 3;
  const by = t => 3 * y1 * t * (1 - t) ** 2 + 3 * y2 * t * t * (1 - t) + t ** 3;
  return x => {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 30; i++) {
      t = (lo + hi) / 2;
      if (bx(t) < x) lo = t; else hi = t;
    }
    return by(t);
  };
}

/** Parses "cubic-bezier(a, b, c, d)" into an easing function; `fallback` otherwise. */
export function parseEase(css, fallback = cubicBezier(0.65, 0, 0.25, 1)) {
  const m = /cubic-bezier\(([^)]+)\)/.exec(css || "");
  if (!m) return fallback;
  const n = m[1].split(",").map(Number);
  return n.length === 4 && n.every(Number.isFinite) ? cubicBezier(...n) : fallback;
}
