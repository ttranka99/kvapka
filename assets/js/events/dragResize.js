// assets/js/events/dragResize.js
//
// The one drag controller for every resize handle on the canvas. A handle
// describes what it resizes; this module turns the pointer into a size,
// snaps it, projects it on a candidate page and asks the engine whether it
// fits. Handles (placed by renderLayout from the solved layout):
//
//   pair     the boundary between two siblings in a container: widths in a
//            row, heights in a col (any depth), and the seam between two
//            top-level rows. Their total stays fixed. Row widths and row
//            heights lock both sides (v1); col heights don't. A side that is
//            a group scales everything in it on that axis (decision F6).
//   band     a band's bottom edge: the zone's shared rowHeight.
//   column   the vertical slicer column's inner edge: settings.slicerColumnWidth.
//   header   the selected header's bottom edge and free side edges:
//            settings.header height / width (HD-2). Both are settingDrag()s, as is column.
//   item     a column item's bottom edge: that item's height, locked.
//   bandSeam a band row's seam between two neighbouring cards: both get a locked
//            width, the pair's total stays fixed (G3, bandSeamDrag).
//   bandEdge a band row's last card's right edge: that card's locked width, up
//            to the band's right edge (bandEdgeDrag).
//   span     a band card's bottom grip: which rows it spans (attachSpanDrag;
//            whole rows, not px, so it has its own loop below).
//
// Snapping: the 5 px step, or, within 8 screen px, an edge of any element
// that doesn't move with the drag (on the drag axis, from the layout solved
// at drag start), shown by the snap guide.
//
// A tick only stores the page and renders: history.js's gesture guard makes
// the whole drag one undo step, recorded on pointerup. A tick that doesn't
// fit lands on the largest value toward the pointer that does (or stays).

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { minSize, typeMinWidth } from "../layout/engine/solve.js";
import { snapToStep, STEP } from "../layout/sizeStep.js";
import { addWarning } from "../ui/warnings.js";
import { refreshSelection, headerAlignOf } from "../ui/selection.js";
import { t } from "../i18n/i18n.js";
import { locate } from "../state/ids.js";
import { rectOf, withZoneRowHeight, refuse } from "./edit.js";
import { clone, isLocked, elementsUnder, MIN_KPI_WIDTH } from "../model/util.js";
import { bandLimits } from "../model/reflow.js";
import { slicerModeOf } from "../model/ops.js";
import { projectSpan } from "../dnd/project.js";
import * as feedback from "../dnd/feedback.js";
import { visualScale } from "../dnd/scale.js";
import { rowHeightOfCard } from "../layout/engine/bands.js";
import { cardEl } from "../ui/motion.js";
import { FIELD_BY_KEY } from "../theme/themeModel.js";

// The strong-snap catch radius, in screen px: divided by visualScale() at
// drag time so it feels the same at any preview scale.
const STRONG_SNAP_SCREEN_PX = 8;

let active = null;

// --- snap targets and guide -------------------------------------------------

// Every element edge on `axis` ("x" | "y") in the solved layout, as the
// position the dragged edge (a right or bottom edge) would take to line up:
// another right/bottom edge as is, a left/top edge less the gap (so the gap
// after the dragged edge lines up). Elements `skip` says move with the drag
// are left out.
function snapTargets(layout, axis, skip) {
  const targets = new Set();
  const gap = state.GAP_SMALL;
  layout.boxes.forEach((b, id) => {
    if (skip(id, b)) return;
    if (axis === "x") { targets.add(b.x + b.w); targets.add(b.x - gap); }
    else { targets.add(b.y + b.h); targets.add(b.y - gap); }
  });
  return [...targets];
}

function nearest(edge, targets, tolerance) {
  let best = null;
  let bestDist = Infinity;
  for (const tg of targets) {
    const d = Math.abs(edge - tg);
    if (d <= tolerance && d < bestDist) { best = tg; bestDist = d; }
  }
  return best;
}

// Shows or hides the alignment guide at screen px `pos` from the canvas's
// left (axis "x", a vertical line) or top (axis "y", a horizontal one).
// Snapped to whole device pixels and at least one device pixel thick, so it
// can't vanish under browser zoom below 100 %.
// `rect`: the canvas's client rect, read by the caller before it wrote
// anything, so placing the guide never forces a layout.
function updateSnapGuide(pos, axis = "x", rect = null) {
  const canvas = document.getElementById("canvas");
  if (!canvas) return;
  canvas.querySelector(".chart-snap-guide")?.remove();
  if (pos == null) return;

  const dpr = window.devicePixelRatio || 1;
  rect = rect || canvas.getBoundingClientRect();
  const origin = axis === "x" ? rect.left : rect.top;
  const thick = Math.max(1, Math.round(dpr)) / dpr;
  const device = Math.round((origin + pos - thick / 2) * dpr);

  const guide = document.createElement("div");
  guide.className = "chart-snap-guide" + (axis === "y" ? " chart-snap-guide--h" : "");
  if (axis === "x") {
    guide.style.left = (device / dpr - origin) + "px";
    guide.style.width = thick + "px";
  } else {
    guide.style.top = (device / dpr - origin) + "px";
    guide.style.height = thick + "px";
  }
  canvas.appendChild(guide);
}

// --- the drag loop ------------------------------------------------------------

function finish(event) {
  const d = active;
  if (!d) return;
  // Catch up with a move the last frame didn't see.
  if (event?.type === "pointerup") d.latest = d.axis === "x" ? event.clientX : event.clientY;
  if (d.raf !== null) cancelAnimationFrame(d.raf);
  d.raf = null;
  if (d.latest !== d.seen) tick();
  window.removeEventListener("pointermove", onMove);
  window.removeEventListener("pointerup", finish);
  window.removeEventListener("pointercancel", finish);
  document.body.style.cursor = "";
  document.body.classList.remove("is-resizing-chart");
  updateSnapGuide(null);
  // One warning per drag, not one per tick.
  if (active.blocked && active.blockedMessage) addWarning(t(active.blockedMessage), "warning");
  // No setWarnings([]) here: layout conditions are raised and cleared by
  // syncLayoutDiagnostics() on each render.
  active = null;
}

// The candidate page for `value`, if it fits (against the layout from the
// drag's start, so a page that was already over its limits can still be
// dragged), else null.
function fitting(value) {
  const candidate = active.project(value);
  return state.checkFit(candidate, active.baseline).ok ? candidate : null;
}

/**
 * The value a drag `d` lands on when the pointer is `delta` page px from where
 * it started: always from the drag-start value (so many ticks don't drift),
 * on the step or snapped to a target edge, then clamped to d.min / d.max.
 * Pure: no page, no DOM. { value, snapped }.
 */
export function dragValue(d, delta) {
  const raw = d.startValue + (d.sign ?? 1) * delta / (d.divisor ?? 1);
  let value = snapToStep(raw);
  let snapped = false;
  if (d.targets?.length) {
    const hit = nearest(d.edgeOf(raw), d.targets, STRONG_SNAP_SCREEN_PX / visualScale());
    if (hit !== null) {
      // Rounded so a fractional solved edge can't end up in the page.
      value = Math.round(d.valueAt(hit));
      snapped = true;
    }
  }
  if (value < d.min) { value = d.min; snapped = false; }
  if (value > (d.max ?? Infinity)) { value = d.max; snapped = false; }
  return { value, snapped };
}

// Pointer moves are coalesced to one tick per frame, as in dnd/controller.js:
// the move keeps the latest pointer, the frame works from it.
function onMove(event) {
  const d = active;
  if (!d) return;
  d.latest = d.axis === "x" ? event.clientX : event.clientY;
  if (d.raf === null) d.raf = requestAnimationFrame(tick);
}

function tick() {
  const d = active;
  if (!d) return;
  d.raf = null;
  const pointer = d.latest;
  d.seen = pointer;
  // Read before anything below writes to the DOM.
  const rect = document.getElementById("canvas")?.getBoundingClientRect() ?? null;
  const delta = Math.round((pointer - d.startPointer) / visualScale());
  let { value, snapped } = dragValue(d, delta);

  // The guide sits inside #canvas, under the camera's transform: drawn px.
  const guide = () => updateSnapGuide(snapped ? d.guideAt(value) * state.EFFECTIVE_SCALE : null, d.axis, rect);
  if (value === d.value) { guide(); return; }

  // Toward the pointer until something fits; the value it had is the floor.
  let page = fitting(value);
  let landed = value;
  if (!page) {
    const back = value > d.value ? -STEP : STEP;
    for (let v = value + back; back < 0 ? v > d.value : v < d.value; v += back) {
      page = fitting(v);
      if (page) { landed = v; break; }
    }
    snapped = false;
  }
  d.blocked = landed !== value;
  if (!page) { guide(); return; }

  d.value = landed;
  state.setPage(page);
  d.render();
  // The render rebuilt the chrome, so the guide goes back in only now.
  guide();
  refreshSelection();
}

function start(event, drag, render) {
  if (event.button !== 0 || !drag) return;
  event.preventDefault();
  event.stopPropagation();
  active = {
    sign: 1,
    divisor: 1,
    max: Infinity,
    targets: [],
    blocked: false,
    ...drag,
    value: drag.startValue,
    startPointer: drag.axis === "x" ? event.clientX : event.clientY,
    render,
    raf: null,
    latest: null,   // the newest pointer coordinate on the drag axis
    seen: null      // the one the last tick worked from
  };
  active.latest = active.seen = active.startPointer;
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", finish);
  window.addEventListener("pointercancel", finish);
  document.body.style.cursor = drag.cursor || (drag.axis === "x" ? "ew-resize" : "ns-resize");
  // The chrome is rebuilt on every tick; this hides the hover controls for
  // the whole drag so they don't flicker (.is-resizing-chart in style.css).
  document.body.classList.add("is-resizing-chart");
}

/**
 * Wires `handle` to a drag described by `describe()`, called on
 * pointerdown with the layout as it is then. `render` redraws the canvas.
 */
export function attachDrag(handle, describe, render) {
  handle.addEventListener("pointerdown", event => {
    // A card move (dnd/controller.js) owns the pointer until it ends. The
    // other way round, start() stops propagation, so a handle press never
    // reaches a card and never arms a move.
    if (document.body.classList.contains("is-dnd-dragging")) return;
    start(event, event.button === 0 ? describe() : null, render);
  });
}

// --- the handle kinds -----------------------------------------------------------

/**
 * The boundary between siblings `aId` and `bId` of container `parentId`
 * (or two consecutive top-level rows: parentId null, axis "h").
 *
 * A side that is a group resizes as a whole (decision F6): every size stored
 * under it on the drag axis scales with it, locks included (rescaled and
 * snapped to the step), always from the sizes at drag start so many ticks
 * don't drift. The drag stops where a card under either side would go below
 * its minimum.
 */
export function pairDrag(aId, bId) {
  const page = state.getPage();
  const theme = state.activeTheme;
  const layout = state.getLayout();
  const a = locate(aId, page);
  const b = locate(bId, page);
  if (!a || !b) return null;
  const axis = a.parentDir === "row" ? "w" : "h";
  const ra = rectOf(aId, layout);
  const rb = rectOf(bId, layout);
  if (!ra || !rb) return null;

  const size = r => Math.round(axis === "w" ? r.w : r.h);
  const startA = size(ra);
  const total = startA + size(rb);
  const gap = theme.gapSmall ?? state.GAP_SMALL;
  const scaleA = groupScaler(page, theme, layout, a.ref.children ? a.ref : aId, axis, gap);
  const scaleB = groupScaler(page, theme, layout, b.ref.children ? b.ref : bId, axis, gap);
  let minA = Math.max(scaleA.least(startA), 1);
  let minB = Math.max(scaleB.least(size(rb)), 1);
  const moving = new Set([...elementsUnder(a.ref.children ? a.ref : aId), ...elementsUnder(b.ref.children ? b.ref : bId)]);
  const origin = axis === "w" ? ra.x : ra.y;

  const project = v => {
    let out = ops.setSize(page, aId, axis, v, keepLock(page, aId, axis));
    out = ops.setSize(out.page, bId, axis, total - v, keepLock(page, bId, axis));
    out = scaleA.apply(out, v);
    out = scaleB.apply(out, total - v);
    return out.page;
  };
  // The card minimums are a lower bound: the engine splits a soft row evenly,
  // so a snapped share can still be a few px short. Walk in until the page
  // really fits, so the drag stops on the last value that does.
  const fitsAt = v => state.checkFit(project(v), layout).ok;
  const startB = total - startA;
  for (let n = 0; n < 40 && minA < startA && !fitsAt(minA); n++) minA++;
  for (let n = 0; n < 40 && minB < startB && !fitsAt(total - minB); n++) minB++;

  return {
    axis: axis === "w" ? "x" : "y",
    startValue: startA,
    min: minA,
    max: total - minB,
    baseline: layout,
    targets: snapTargets(layout, axis === "w" ? "x" : "y", id => moving.has(id)),
    edgeOf: v => origin + v,
    valueAt: edge => edge - origin,
    guideAt: v => origin + v + state.GAP_SMALL / 2,
    project
  };
}

/**
 * How the inside of content node `root` follows its size on `axis` ("w" |
 * "h"), from the layout at drag start:
 *   sizes(s)        Map id -> size on axis of every node under root when root is s
 *   apply(out, s)   the ops result `out` with every stored size under root on
 *                   axis (a child's size along its container) set from sizes(s)
 *   least(start)    the smallest s at which no card under root is below its
 *                   minimum (start, if it already is)
 * Along a container the children share s less the gaps in their start
 * proportions, each snapped to the step; when they all have a size, the last
 * takes what is left, so they still fill it exactly. Across, each child gets s.
 */
function groupScaler(page, theme, layout, root, axis, gap) {
  const start = node => {
    const r = rectOf(typeof node === "string" ? node : node.id, layout);
    return r ? (axis === "w" ? r.w : r.h) : 0;
  };
  const holder = node => (typeof node === "string" ? page.elements[node] : node);
  const hasSize = node => Number.isFinite(holder(node)?.size?.[axis]);
  const sizes = s => {
    const out = new Map();
    const walk = (node, to) => {
      out.set(typeof node === "string" ? node : node.id, to);
      if (typeof node === "string") return;
      const kids = node.children;
      if ((node.dir === "row" ? "w" : "h") !== axis) { kids.forEach(k => walk(k, to)); return; }
      // From the children's own start sizes, not the container's: they may
      // not have filled it (fixed widths that overflowed or left a gap).
      const gaps = (kids.length - 1) * gap;
      const sum = kids.reduce((s, k) => s + start(k), 0);
      const ratio = sum > 0 ? (to - gaps) / sum : 1;
      const allSized = kids.every(hasSize);
      let assigned = 0;
      kids.forEach((k, i) => {
        const v = allSized && i === kids.length - 1 ? to - gaps - assigned : snapToStep(start(k) * ratio);
        assigned += v;
        walk(k, v);
      });
    };
    walk(root, s);
    return out;
  };
  const along = new Set();   // nodes whose stored size on axis the engine reads
  const leaves = [];
  const collect = node => {
    if (typeof node === "string") { leaves.push(node); return; }
    const isAlong = (node.dir === "row" ? "w" : "h") === axis;
    node.children.forEach(k => { if (isAlong && hasSize(k)) along.add(typeof k === "string" ? k : k.id); collect(k); });
  };
  collect(root);
  const mins = new Map(leaves.map(id => [id, minSize(page, theme, id, axis) ?? 1]));
  const fits = s => { const m = sizes(s); return leaves.every(id => m.get(id) >= mins.get(id)); };
  return {
    sizes,
    apply(out, s) {
      if (along.size === 0) return out;
      const m = sizes(s);
      along.forEach(id => {
        const v = Math.round(m.get(id));
        if (v > 0) out = ops.setSize(out.page, id, axis, v);
      });
      return out;
    },
    least(from) {
      if (typeof root === "string") return mins.get(root) ?? 1;
      // Down from the start, px by px: the snapped shares don't shrink
      // evenly, so the first value that fails is the stop, not a bisection's.
      let v = Math.round(from);
      while (v > 1 && fits(v - 1)) v--;
      return v;
    }
  };
}

// A drag never changes lock state (H1): a locked element keeps its lock with
// the new value, a soft one stays soft. `true` keeps the lock, `undefined` leaves it.
function keepLock(page, id, axis) {
  const at = locate(id, page);
  const holder = at && at.ref?.children ? at.ref : page.elements[id];
  return isLocked(holder, axis) ? true : undefined;
}

// --- band edges (G3) -----------------------------------------------------------
//
// A horizontal band's cards (slicers, KPIs) resize by their vertical edges, like
// chart columns: a seam trades width between its two cards, the last card's
// right edge moves alone. A drag sets a soft width (or updates an
// existing lock); how the row then fills is the engine's call. A span is one element: its width changes in every row it
// covers, and a tick that breaks any covered row doesn't fit and falls back.

/** The rows [first, last] a band element covers. */
function rowsOfId(zone, id) {
  let first = -1;
  let last = -1;
  zone.rows.forEach((row, r) => { if (row.includes(id)) { if (first < 0) first = r; last = r; } });
  return [first, last];
}

/**
 * Every handle a band's rows need, from the rows alone: a "seam" for each pair
 * of neighbours { kind, a, b, rows: [first, last] } and an "end" for each row's
 * last card { kind, id, rows }. The same pair or card in consecutive rows (spans)
 * is one handle running through those rows; a pair that meets again after a gap
 * of rows is two.
 */
export function bandSeams(rows) {
  const runs = new Map();
  const add = (key, item, r) => {
    if (!runs.has(key)) runs.set(key, { item, rows: [] });
    runs.get(key).rows.push(r);
  };
  rows.forEach((row, r) => {
    row.forEach((id, i) => {
      if (i < row.length - 1) add("s|" + id + "|" + row[i + 1], { kind: "seam", a: id, b: row[i + 1] }, r);
      else add("e|" + id, { kind: "end", id }, r);
    });
  });
  const out = [];
  runs.forEach(({ item, rows: rs }) => {
    let from = rs[0];
    rs.forEach((r, k) => {
      if (k === rs.length - 1 || rs[k + 1] !== r + 1) { out.push({ ...item, rows: [from, r] }); from = rs[k + 1]; }
    });
  });
  return out;
}

/** The y and height of row `r` of band element `id`, from its solved box (a span's box covers its rows and the gaps). */
export function bandRowRect(zone, layout, id, r, gap = state.GAP_SMALL, zoneKey = null) {
  const box = layout.boxes.get(id);
  const [first, last] = rowsOfId(zone, id);
  if (!box || first < 0 || r < first || r > last) return null;
  // Rows can differ in height (V-D8): the solver says where each one is.
  const rows = zoneKey && layout.bandRows?.get(zoneKey);
  if (rows && rows.tops[r] !== undefined) return { y: rows.tops[r], h: rows.heights[r] };
  const k = last - first + 1;
  const h = (box.h - (k - 1) * gap) / k;
  return { y: box.y + (r - first) * (h + gap), h };
}

// The width a band card may not go below: the engine's own minimum by zone.
function bandMinWidth(page, theme, id) {
  return Math.max(typeMinWidth(page, theme, id)
    ?? (page.elements[id]?.type === "kpi" ? MIN_KPI_WIDTH : state.MIN_SLICER_WIDTH), 1);
}

// Ids in any row `ids` cover: they move with the drag, so they're not snap
// targets (the other rows' edges are).
function bandRowMates(zone, ids) {
  const own = new Set();
  ids.forEach(id => {
    const [first, last] = rowsOfId(zone, id);
    for (let r = first; r >= 0 && r <= last; r++) zone.rows[r].forEach(x => own.add(x));
  });
  return own;
}

/**
 * The seam between neighbours `aId` and `bId` of a band row: a's width is the
 * drag value, b gets what is left of their total, a lock kept as it was. The values come
 * from the sizes at drag start, so many ticks don't drift. Snaps to the card
 * edges of the band's other rows (and charts below).
 */
export function bandSeamDrag(aId, bId) {
  const page = state.getPage();
  const theme = state.activeTheme;
  const layout = state.getLayout();
  const at = ops.locate(page, aId);
  const bt = ops.locate(page, bId);
  if (!at || !bt || at.kind !== "band" || bt.kind !== "band" || at.zoneKey !== bt.zoneKey) return null;
  const ba = layout.boxes.get(aId);
  const bb = layout.boxes.get(bId);
  if (!ba || !bb) return null;

  const startA = Math.round(ba.w);
  const total = startA + Math.round(bb.w);
  // Already under the minimum (a page that was over its limits): the drag can still go up.
  const minA = Math.min(bandMinWidth(page, theme, aId), startA);
  const minB = Math.min(bandMinWidth(page, theme, bId), total - startA);
  const mates = bandRowMates(at.zone, [aId, bId]);
  const origin = ba.x;
  return {
    axis: "x",
    cursor: "col-resize",
    startValue: startA,
    min: minA,
    max: total - minB,
    baseline: layout,
    targets: snapTargets(layout, "x", id => mates.has(id)),
    edgeOf: v => origin + v,
    valueAt: edge => edge - origin,
    guideAt: v => origin + v + state.GAP_SMALL / 2,
    blockedMessage: "warnings.size.widthNoFit",
    project: v => {
      const out = ops.setSize(page, aId, "w", v, keepLock(page, aId, "w"));
      return ops.setSize(out.page, bId, "w", total - v, keepLock(page, bId, "w")).page;
    }
  };
}

/** A band row's last card's right edge: its own width, up to the band's right edge. */
export function bandEdgeDrag(id) {
  const page = state.getPage();
  const theme = state.activeTheme;
  const layout = state.getLayout();
  const at = ops.locate(page, id);
  const box = layout.boxes.get(id);
  const zr = at && layout.zones.get(at.zoneKey);
  if (!at || at.kind !== "band" || !box || !zr) return null;

  const startValue = Math.round(box.w);
  const bandRight = zr.x + zr.w;
  const mates = bandRowMates(at.zone, [id]);
  const origin = box.x;
  return {
    axis: "x",
    cursor: "col-resize",
    startValue,
    min: Math.min(bandMinWidth(page, theme, id), startValue),
    max: Math.max(Math.floor(bandRight - origin), startValue),
    baseline: layout,
    targets: [...snapTargets(layout, "x", other => mates.has(other)), bandRight],
    edgeOf: v => origin + v,
    valueAt: edge => edge - origin,
    guideAt: v => origin + v,
    blockedMessage: "warnings.size.widthNoFit",
    project: v => ops.setSize(page, id, "w", v, keepLock(page, id, "w")).page
  };
}

/** A band's bottom edge: the zone's shared row height. */
export function bandDrag(zoneKey) {
  const page = state.getPage();
  const layout = state.getLayout();
  const zone = page.zones[zoneKey];
  const zoneRect = layout.zones.get(zoneKey);
  if (!zone || zone.kind !== "band" || !zoneRect) return null;
  const rows = Math.max(1, zone.rows.length);
  // The row height, not the first card's: that card may be a span, as tall
  // as several rows, and starting from it made every upward drag ask for
  // taller rows (the bar couldn't move up).
  const first = zone.rows[0]?.[0];
  const box = layout.boxes.get(first);
  const startValue = Math.round(box ? rowHeightOfCard(zone, first, box.h, state.GAP_SMALL) : zone.rowHeight ?? 0);
  const isSlicers = state.activeTheme.sections.find(s => s.id === zoneKey)?.type === "slicers";
  const own = new Set(zone.rows.flat());
  const top = zoneRect.y;
  const gapsInside = (rows - 1) * state.GAP_SMALL;
  return {
    axis: "y",
    startValue,
    // With two rows the band's bottom edge moves twice as far as each row
    // grows, so this keeps the edge under the pointer.
    divisor: rows,
    min: isSlicers ? state.SLICER_HEIGHT : state.KPI_MIN_HEIGHT,
    baseline: layout,
    // Everything below the band moves with it.
    targets: snapTargets(layout, "y", (id, b) => own.has(id) || b.y >= top),
    edgeOf: v => top + rows * v + gapsInside,
    valueAt: edge => (edge - top - gapsInside) / rows,
    guideAt: v => top + rows * v + gapsInside + state.GAP_SMALL / 2,
    blockedMessage: isSlicers ? "warnings.slicer.rowHeightNoFit" : "warnings.kpi.bandHeightNoFit",
    project: v => withZoneRowHeight(page, zoneKey, v).page
  };
}

/**
 * The seam between band rows `i` and `i + 1` (V-D8): height moves from one row
 * to the other and the band's total stays, so nothing below it moves. It
 * works on the rows' relative shares (ops.setRowShares); the uniform
 * rowHeight, the bottom bar and the goldens are untouched. startValue is row
 * i's height; the pair can't go under the band's minimum on either side.
 */
export function bandRowSeamDrag(zoneKey, i) {
  const page = state.getPage();
  const layout = state.getLayout();
  const zone = page.zones[zoneKey];
  const rows = layout.bandRows?.get(zoneKey);
  const zoneRect = layout.zones.get(zoneKey);
  const n = zone?.kind === "band" ? zone.rows.length : 0;
  if (!rows || !zoneRect || i < 0 || i + 1 >= n || rows.heights.length !== n) return null;
  const gap = state.GAP_SMALL;
  const h = rows.heights;
  // The band's base row height: its total is always n × base plus the gaps.
  const base = (zoneRect.h - (n - 1) * gap) / n;
  const startValue = h[i];
  const pairTotal = h[i] + h[i + 1];
  const isSlicers = state.activeTheme.sections.find(s => s.id === zoneKey)?.type === "slicers";
  const min = isSlicers ? state.SLICER_HEIGHT : state.KPI_MIN_HEIGHT;
  const rowTop = rows.tops[i];
  const own = new Set(zone.rows.flat());
  // The band's other row edges stay put, so they are snap targets too.
  const edges = [];
  for (let j = 0; j < n; j++) {
    if (j !== i) edges.push(rows.tops[j] + h[j]);
    if (j !== i + 1) edges.push(rows.tops[j] - gap);
  }
  return {
    axis: "y",
    startValue,
    min,
    max: Math.max(pairTotal - min, startValue),
    baseline: layout,
    targets: [...snapTargets(layout, "y", id => own.has(id)), ...edges],
    edgeOf: v => rowTop + v,
    valueAt: edge => edge - rowTop,
    guideAt: v => rowTop + v + gap / 2,
    blockedMessage: isSlicers ? "warnings.slicer.rowHeightNoFit" : "warnings.kpi.bandHeightNoFit",
    project: v => {
      const shares = h.map(x => x / base);
      shares[i] = v / base;
      shares[i + 1] = (pairTotal - v) / base;
      return ops.setRowShares(page, zoneKey, shares).page;
    }
  };
}

/**
 * A drag on one edge of something a page setting sizes (the slicer column's
 * width, the header's height or width). The edge sits at
 * `anchor + dir * value / factor`: `dir` -1 when a drag toward lower
 * coordinates grows the value (an edge on the far side of its anchor), and
 * `factor` 2 for a centred box, whose edge moves half as far as its size
 * changes. `project(value)` builds the candidate page. No snap targets:
 * everything beside the edge moves with it.
 */
export function settingDrag({ axis, startValue, anchor, dir, factor = 1, min, max, baseline, blockedMessage, project }) {
  const edgeOf = value => anchor + dir * value / factor;
  return {
    axis,
    startValue,
    // dragValue(): a pointer delta of 1 changes the value by dir * factor.
    sign: dir,
    divisor: 1 / factor,
    min,
    max,
    baseline,
    targets: [],
    edgeOf,
    valueAt: edge => (edge - anchor) * dir * factor,
    guideAt: edgeOf,
    blockedMessage,
    project
  };
}

/** The vertical slicer column's inner edge: the column width. */
export function columnDrag() {
  const page = state.getPage();
  const layout = state.getLayout();
  const v = layout.layout;
  const right = state.SLICER_SIDE === "right";
  // The handle is on the column's inner edge, so on the right side a
  // rightward drag narrows it.
  return settingDrag({
    axis: "x",
    startValue: v.slicerColumnWidth,
    anchor: right ? v.slicerColumnLeft + v.slicerColumnWidth : v.slicerColumnLeft,
    dir: right ? -1 : 1,
    min: state.MIN_SLICER_COLUMN_WIDTH,
    max: state.MAX_SLICER_COLUMN_WIDTH,
    baseline: layout,
    blockedMessage: "warnings.slicer.columnWidthMax",
    project: w => {
      const out = clone(page);
      out.settings.slicerColumnWidth = w;
      return out;
    }
  });
}

// The narrowest header the canvas lets you drag or type (decision HD1).
export const MIN_HEADER_WIDTH = 100;

/** The header's bottom edge: its height (page.settings.header.height). */
export function headerHeightDrag() {
  const page = state.getPage();
  const layout = state.getLayout();
  const header = layout.layout.header;
  const field = FIELD_BY_KEY.titleHeight;
  return settingDrag({
    axis: "y",
    startValue: Math.round(header.h),
    anchor: header.y,
    dir: 1,
    min: field.min,
    max: field.max,
    baseline: layout,
    blockedMessage: "warnings.header.sizeNoFit",
    project: h => ops.setHeader(page, { height: h }).page
  });
}

/**
 * The header's free edge `edge` ("left" | "right"): its width. A left-aligned
 * header grows from its right edge, a right-aligned one from its left edge, a
 * centred one from both (each edge moves half the width change). The full
 * usable width is stored as no width (null: full).
 */
export function headerWidthDrag(edge) {
  const page = state.getPage();
  const layout = state.getLayout();
  const header = layout.layout.header;
  const align = headerAlignOf(page);
  const full = state.USABLE_WIDTH;
  const centred = align === "center";
  const fromLeft = centred ? edge === "left" : align === "right";
  return settingDrag({
    axis: "x",
    startValue: Math.round(header.w),
    anchor: centred ? header.x + header.w / 2 : fromLeft ? header.x + header.w : header.x,
    dir: fromLeft ? -1 : 1,
    factor: centred ? 2 : 1,
    min: MIN_HEADER_WIDTH,
    max: full,
    baseline: layout,
    blockedMessage: "warnings.header.sizeNoFit",
    project: w => ops.setHeader(page, { width: w >= full ? null : w }).page
  });
}

/** A column item's bottom edge: its own height; the others share the rest. */
export function itemDrag(id) {
  const page = state.getPage();
  const layout = state.getLayout();
  const at = locate(id, page);
  const box = layout.boxes.get(id);
  if (!at || !box) return null;
  const own = new Set(page.zones[at.zoneKey]?.items || []);
  return {
    axis: "y",
    startValue: Math.round(box.h),
    min: minSize(page, state.activeTheme, id, "h") ?? state.SLICER_HEIGHT,
    baseline: layout,
    targets: snapTargets(layout, "y", other => own.has(other)),
    edgeOf: h => box.y + h,
    valueAt: edge => edge - box.y,
    guideAt: h => box.y + h + state.GAP_SMALL / 2,
    blockedMessage: "warnings.slicer.heightNoFit",
    project: h => ops.setSize(page, id, "h", h, keepLock(page, id, "h")).page
  };
}

// --- the span grip (phase D) ------------------------------------------------------
//
// A band card's bottom grip sets which rows it spans: from its first row down
// to the row the pointer reaches. It moves by whole rows with a hysteresis
// around mid-row: one more row once the pointer is 25 % of a row height past
// that row's middle, one less once it is back 25 % before it. Below the last
// row it can open a new row while the band may grow. Each step is projected
// like a drop (ops.setSpan, the band's caps and limit, then fit, against the
// page at drag start); a refusal keeps the span, shakes the card and says why,
// once per row it is tried at. The gesture guard makes the drag one undo step.

const SPAN_HYSTERESIS = 0.25;

let spanActive = null;

/** The span drag of band element 'id', from the layout as it is now, or null. */
export function spanDrag(id) {
  const page = state.getPage();
  const theme = state.activeTheme;
  const layout = state.getLayout();
  const at = ops.locate(page, id);
  if (!at || at.kind !== "band") return null;
  const zone = at.zone;
  const zr = layout.zones.get(at.zoneKey);
  if (!zr) return null;
  const lim = bandLimits(page, theme, at.zoneKey);
  const drawn = zone.rows.length;
  const gap = state.GAP_SMALL;
  const rowH = (zr.h - (drawn - 1) * gap) / drawn;
  // Rows can differ in height (V-D8): the solver's row geometry, else even rows.
  const rows = layout.bandRows?.get(at.zoneKey);
  const heightOf = r => rows?.heights[r] ?? rowH;
  const first = at.row;
  let last = first;
  while (last + 1 < zone.rows.length && zone.rows[last + 1].includes(id)) last++;
  return {
    id, page, theme, first, last,
    // Rows are unlimited (G4): one new row below is always tried; the page
    // height refuses it through the projection.
    maxLast: lim ? drawn : drawn - 1,
    top: r => rows?.tops[r] ?? zr.y + r * (rowH + gap),
    rowH,
    heightOf,
    deniedAt: null
  };
}

/** The last row a span reaches at canvas y, from 'last' with the hysteresis. */
export function spanRowAt(d, y, last = d.last) {
  let k = last;
  const height = r => (d.heightOf ? d.heightOf(r) : d.rowH);
  while (k < d.maxLast && y > d.top(k + 1) + height(k + 1) * (0.5 + SPAN_HYSTERESIS)) k++;
  while (k > d.first && y < d.top(k) + height(k) * (0.5 - SPAN_HYSTERESIS)) k--;
  return k;
}

// Coalesced to one tick per frame, like the resize drags.
function onSpanMove(event) {
  const d = spanActive;
  if (!d) return;
  d.latest = { x: event.clientX, y: event.clientY };
  if (d.raf === null) d.raf = requestAnimationFrame(spanTick);
}

function spanTick() {
  const d = spanActive;
  if (!d) return;
  d.raf = null;
  const p = d.latest;
  d.seen = p;
  const canvas = document.getElementById("canvas");
  const r = canvas.getBoundingClientRect();
  const y = (p.y - r.top - canvas.clientTop) / visualScale();
  const k = spanRowAt(d, y);
  if (k === d.last || k === d.deniedAt) return;
  // A dropdown slicer is one row (decision V-D7): growing it is refused with
  // the reason, once per row tried; shrinking an old span back is fine.
  if (k > d.first && slicerModeOf(d.page, d.id) === "dropdown") {
    d.deniedAt = k;
    refuse(t("library.slicer.noSpan"), [d.id]);
    return;
  }
  const v = projectSpan(d.page, d.theme, d.id, d.first, k, d.page);
  if (!v.ok) {
    d.deniedAt = k;
    feedback.deny(null, { reason: v.reason, blockers: v.blockers || [], pointer: p, el: cardEl(d.id) });
    return;
  }
  d.deniedAt = null;
  d.last = k;
  state.setPage(v.page);
  d.render();
  refreshSelection();
}

function endSpan(event) {
  const d = spanActive;
  if (!d) return;
  // Catch up with a move the last frame didn't see.
  if (event?.type === "pointerup" && d.latest) d.latest = { x: event.clientX, y: event.clientY };
  if (d.raf !== null) cancelAnimationFrame(d.raf);
  d.raf = null;
  if (d.latest && (d.latest.x !== d.seen?.x || d.latest.y !== d.seen?.y)) spanTick();
  window.removeEventListener("pointermove", onSpanMove);
  window.removeEventListener("pointerup", endSpan);
  window.removeEventListener("pointercancel", endSpan);
  document.body.style.cursor = "";
  document.body.classList.remove("is-resizing-chart", "is-span-dragging");
  spanActive = null;
}

/** Wires a band card's span grip ('handle') to element 'id'. 'render' redraws the canvas. */
export function attachSpanDrag(handle, id, render) {
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0 || active || spanActive) return;
    if (document.body.classList.contains("is-dnd-dragging")) return;
    const d = spanDrag(id);
    if (!d) return;
    // Never a card move, never a click on the card under it.
    event.preventDefault();
    event.stopPropagation();
    spanActive = { ...d, render, raf: null, latest: null, seen: null };
    window.addEventListener("pointermove", onSpanMove);
    window.addEventListener("pointerup", endSpan);
    window.addEventListener("pointercancel", endSpan);
    // The grip's own cursor (style.css), so the drag reads as a span, not a height.
    document.body.style.cursor = "row-resize";
    // is-span-dragging lets motion.js glide each row snap (playCanvas, R5).
    document.body.classList.add("is-resizing-chart", "is-span-dragging");
  });
  handle.addEventListener("click", e => e.stopPropagation());
}
