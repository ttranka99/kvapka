// assets/js/dnd/targets.js
//
// Where a drag can drop (.specs/phase-C.md, "Targets"). Pure: page, solved
// layout and theme in, a list of Targets out; no DOM, no store. The layout is
// the one frozen at drag start, so targets never chase a projected preview.
//
//   buildTargets(page, layout, theme, dragged)  every target for this drag
//   hitTest(targets, point, prev, opts)         the one under the pointer
//
// A Target is the phase C contract shape:
//   { key, kind, zone, edge, refId, op: { fn, target }, rect }
// plus what hitTest needs (priority, area, line, card, noop). Rects are canvas
// px; the screen tolerances are divided by the scale at hit time, so they feel
// the same at any canvas size.
//
// Kinds, per zone kind:
//   band     gap    between neighbours in a row, and at each row's start / end
//                   (rows are explicit: { zone, row, index })
//            edge   left / right half of a card: beside it
//            end    the free space after a row's last card (at least 40 px)
//            tall   a gap near the seam under its row: the item spans rows
//                   r..k, k picked by the pointer's height ({ ..., span })
//            newRow a 24 px strip below the last row: a row of its own
//                   (not offered by a band limited to one row)
//            self   the dragged card's own slot (a no-op)
//            empty  a band with no cards: a strip where it would sit (the
//                   engine gives an empty band no rect)
//   column   gap    between items, and above the first / below the last
//            edge   top / bottom half of an item
//            end    the free space below the last item (at least 40 px)
//   content  seam   above, between and below top-level rows: a new row
//            gap    between children of a row (vertical bar) or of a col
//                   (horizontal bar), any depth, and the outer ends of a
//                   top-level row
//            edge   4 triangles of a chart card by its diagonals: top /
//                   bottom stack, left / right side by side (across its
//                   container's axis it wraps the card, at any depth)
//            gap    (key "group:") the outer end of a nested group along its
//                   own axis, where its end child is itself a group: the card
//                   goes beside that whole group. Its hit area is a strip just
//                   inside the group's edge, GROUP_IN..GROUP_IN + GROUP_PAD
//                   screen px in; a group nested at the same edge gets the
//                   next strip in. So from an edge inward: the gap or seam
//                   outside it, then each group outermost first, then the
//                   chart's own triangle.
// Zones that don't take the dragged type (ZONE_RULES) offer nothing.

import * as ops from "../model/ops.js";
import { reflow, bandIds, bandLimits } from "../model/reflow.js";
import { zoneAccepts } from "../model/page.js";

// Screen px (phase-C.md).
export const GAP_PAD = 12;        // a sibling gap's hit area, each side
export const SEAM_PAD = 16;       // a content row seam, each side
export const END_MIN = 40;        // the least free space that makes an "end" (canvas px)
export const EMPTY_MIN = 16;      // an empty band strip is at least this tall
export const HOLD_PAD = 6;        // the current target holds this far outside its area
export const RIVAL_WIN = 8;       // a rival must be this much closer to win
export const DEAD_CENTRE = 0.5;   // a chart card's middle half (each axis) keeps the previous target
export const NEW_ROW_PX = 24;     // the new-row strip below a band's last row
export const TALL_SHARE = 0.25;   // a tall slot reaches this share of the row height either side of a seam
export const GROUP_IN = 8;        // a group-end strip starts this far inside the group's edge
export const GROUP_PAD = 14;      // and is this deep; the next nested group's strip follows it

// Tall slots win over gaps, gaps and seams over edges, edges over ends.
// A tall slot sits on the seam part of a band gap, so it beats that gap. An
// empty band's strip ranks with the seams: on a full page it lies right on a
// content seam, and the band is the more specific place.
const PRIORITY = { tall: -1, gap: 0, seam: 0, newRow: 0, empty: 0, edge: 1, self: 1, end: 2 };

const idOf = node => (typeof node === "string" ? node : node.id);
const boxOf = (layout, id) => layout.boxes.get(id) ?? layout.containers.get(id) ?? null;

// --- no-op detection --------------------------------------------------------

// The placement shape of a page, without container ids or sizes: two pages
// with the same shape show every element in the same slot.
function shapeOf(page, theme) {
  const zones = reflow(page, theme).page.zones;
  const tree = n => (typeof n === "string" ? n : { d: n.dir, c: n.children.map(tree) });
  const out = {};
  Object.keys(zones).sort().forEach(k => {
    const z = zones[k];
    out[k] = z.kind === "band" ? z.rows : z.kind === "column" ? z.items : (z.rows || []).map(tree);
  });
  return JSON.stringify(out);
}

// --- builders -----------------------------------------------------------------

function make(list, t) {
  list.push({ edge: null, refId: null, noop: false, ...t, priority: PRIORITY[t.kind] });
}

// A move's beside-reference for the gap between siblings a and b: one that
// still exists once the dragged element has left (the dragged element itself
// doesn't, nor a 2-child container that holds it directly and collapses).
function gapRef(a, b, draggedId, axis) {
  const survives = node => {
    if (node === undefined || node === null) return false;
    if (typeof node === "string") return node !== draggedId;
    if (!draggedId) return true;
    const direct = node.children.some(c => c === draggedId);
    return !(direct && node.children.length <= 2);
  };
  const after = axis === "x" ? "right" : "bottom";
  const before = axis === "x" ? "left" : "top";
  if (survives(a)) return { beside: idOf(a), side: after, refId: idOf(a) };
  if (survives(b)) return { beside: idOf(b), side: before, refId: idOf(b) };
  return null;
}

// A band's rows once the dragged element has left: which rows survive (a
// row that held only it is dropped by the op) and their new indexes. Op
// targets count on that page, as ops.move does.
function afterLeave(rows, draggedId) {
  const left = rows.map(r => r.filter(x => x !== draggedId));
  const index = [];
  let k = 0;
  left.forEach((r, i) => { index[i] = r.length ? k++ : -1; });
  return { left, index, count: k };
}

// Row geometry of a drawn band: every row is rowH tall, gap apart.
function bandGeometry(zr, drawn, gap) {
  const rowH = (zr.h - (drawn - 1) * gap) / drawn;
  return { rowH, top: r => zr.y + r * (rowH + gap), seam: r => zr.y + r * (rowH + gap) + rowH + gap / 2, bottom: zr.y + zr.h };
}

function bandTargets(out, page, layout, theme, key, zone, fn, draggedId, gap) {
  const zr = layout.zones.get(key);
  const ids = bandIds(zone);
  if (ids.length === 0 || !zr) {
    // An empty band has no rect: a strip between the sections around it.
    const r = emptyBandRect(layout, theme, key);
    if (r) make(out, { key: "empty:" + key, kind: "empty", zone: key, op: { fn, target: { zone: key, index: 0 } }, rect: r, area: r });
    return;
  }
  const lim = bandLimits(page, theme, key);
  const maxRows = lim ? lim.maxRows : zone.rows.length;
  const drawn = Math.min(zone.rows.length, maxRows);   // rows past the limit get no boxes
  const geo = bandGeometry(zr, drawn, gap);
  const right = zr.x + zr.w;
  const after = afterLeave(zone.rows, draggedId);
  // Insert index i of original row r, on the page after the dragged one left.
  const at = (r, i) => i - (zone.rows[r].slice(0, i).includes(draggedId) ? 1 : 0);
  const op = (r, i, extra) => ({ fn, target: { zone: key, row: after.index[r], index: at(r, i), ...extra } });
  const seenEdge = new Set();
  // Gap rects per row, for the tall slots below.
  const gapsOf = [];

  for (let r = 0; r < drawn; r++) {
    const row = zone.rows[r];
    const boxes = row.map(id => layout.boxes.get(id));
    gapsOf[r] = [];
    if (boxes.some(b => !b)) continue;
    const y = geo.top(r), h = geo.rowH;
    // A row that held only the dragged element: its own slot, a no-op.
    const own = after.index[r] === -1;
    for (let i = 0; i <= row.length; i++) {
      const prev = boxes[i - 1], next = boxes[i];
      const x0 = prev ? prev.x + prev.w : next.x - gap;
      const x1 = next ? next.x : prev.x + prev.w + gap;
      gapsOf[r][i] = { x: x0, w: x1 - x0 };
      if (own) continue;
      if (i === row.length && right - (prev.x + prev.w) >= END_MIN + gap) {
        const x = prev.x + prev.w + gap;
        const rect = { x, y, w: right - x, h };
        make(out, { key: "end:" + key + ":" + r, kind: "end", zone: key, refId: row[i - 1], op: op(r, i), rect, area: rect });
        continue;
      }
      const rect = { x: x0, y, w: x1 - x0, h };
      make(out, { key: "gap:" + key + ":" + r + ":" + i, kind: "gap", zone: key, refId: row[i - 1] ?? row[i], op: op(r, i), rect, line: { axis: "x", pad: GAP_PAD } });
    }
    row.forEach((id, i) => {
      if (seenEdge.has(id)) return;   // a span: once, at its first row, with its whole box
      seenEdge.add(id);
      const b = boxes[i];
      if (id === draggedId) {
        make(out, { key: "self:" + id, kind: "self", zone: key, refId: id, op: null, rect: b, area: b, noop: true });
        return;
      }
      [["left", { x: b.x, y: b.y, w: b.w / 2, h: b.h }], ["right", { x: b.x + b.w / 2, y: b.y, w: b.w / 2, h: b.h }]].forEach(([side, rect]) => {
        make(out, { key: "edge:" + key + ":" + id + ":" + side, kind: "edge", zone: key, edge: side, refId: id, op: { fn, target: { beside: id, side } }, rect, area: rect });
      });
    });
  }

  // Tall slots: a gap of row r near the seam below it starts a span over
  // rows r..k; moving down picks k (hitTest extends it). One target per k.
  for (let r = 0; r < drawn - 1; r++) {
    if (after.index[r] === -1) continue;
    gapsOf[r].forEach((g, i) => {
      if (!g) return;
      const group = "tall:" + key + ":" + r + ":" + i;
      for (let k = r + 1; k < drawn; k++) {
        // Rows of r..k that survive the dragged one leaving.
        let n = 0;
        for (let q = r; q <= k; q++) if (after.index[q] !== -1) n++;
        if (n < 2) continue;
        const rect = { x: g.x, y: geo.top(r), w: g.w, h: geo.top(k) + geo.rowH - geo.top(r) };
        make(out, {
          key: group + ":" + k, kind: "tall", zone: key, refId: zone.rows[r][i - 1] ?? zone.rows[r][i] ?? null,
          op: op(r, i, { span: n }), rect, span: n,
          tall: { group, r, k, x0: g.x, x1: g.x + g.w, quarter: geo.rowH / 4, seam: geo.seam, last: drawn - 1, bottom: geo.bottom }
        });
      }
    });
  }

  // A new row below the last one, while the band may have more than one.
  if (maxRows > 1 && drawn === zone.rows.length) {
    const rect = { x: zr.x, y: geo.bottom, w: zr.w, h: gap };
    // The strip stops at the next section below (its cards or band): it never
    // covers another zone's targets. Where the gap is smaller than the strip,
    // the gap is the strip.
    const limit = nextTop(layout, theme, key, geo.bottom);
    make(out, { key: "row:" + key, kind: "newRow", zone: key, refId: null, op: { fn, target: { zone: key, row: after.count, index: 0 } }, rect, strip: { y: geo.bottom, x: zr.x, w: zr.w, limit } });
  }
}

// The top of the nearest placed section that starts at or below y, or null.
function nextTop(layout, theme, key, y) {
  const placed = layout.layout.sectionById || {};
  let top = null;
  (theme.sections || []).forEach(s => {
    const p = placed[s.id];
    if (s.id === key || !p || !(p.height > 0) || p.top < y - 0.5) return;
    if (top === null || p.top < top) top = p.top;
  });
  return top;
}

// A strip under a band and the content seam in the same gap share it: the strip
// takes the upper half, the seam the lower half (and its reach into the content).
function splitStripSeams(out) {
  out.forEach(n => {
    if (n.kind !== "newRow" || n.strip.limit === null) return;
    const st = n.strip;
    const seam = out.find(t => t.kind === "seam" && Math.abs(t.rect.y + t.rect.h - st.limit) < 1);
    if (!seam) return;
    st.cap = (st.limit - st.y) / 2;
    seam.minY = st.y + st.cap;
  });
}

function columnTargets(out, layout, key, zone, fn, draggedId, gap) {
  const zr = layout.zones.get(key);
  const items = zone.items;
  const boxes = items.map(id => layout.boxes.get(id));
  if (boxes.some(b => !b)) return;
  if (items.length === 0) {
    if (zr) make(out, { key: "empty:" + key, kind: "empty", zone: key, op: { fn, target: { zone: key, index: 0 } }, rect: zr, area: zr });
    return;
  }
  const x = zr ? zr.x : boxes[0].x, w = zr ? zr.w : boxes[0].w;
  const bottom = zr ? zr.y + zr.h : 0;
  const from = draggedId ? items.indexOf(draggedId) : -1;
  const index = i => (from >= 0 && from < i ? i - 1 : i);
  for (let i = 0; i <= items.length; i++) {
    const prev = boxes[i - 1], next = boxes[i];
    if (i === items.length && bottom - (prev.y + prev.h) >= END_MIN + gap) {
      const y = prev.y + prev.h + gap;
      const rect = { x, y, w, h: bottom - y };
      make(out, { key: "end:" + key, kind: "end", zone: key, refId: items[i - 1], op: { fn, target: { zone: key, index: index(i) } }, rect, area: rect });
      continue;
    }
    const y0 = prev ? prev.y + prev.h : next.y - gap;
    const y1 = next ? next.y : prev.y + prev.h + gap;
    const rect = { x, y: y0, w, h: y1 - y0 };
    make(out, { key: "gap:" + key + ":" + i, kind: "gap", zone: key, refId: items[i - 1] ?? items[i], op: { fn, target: { zone: key, index: index(i) } }, rect, line: { axis: "y", pad: GAP_PAD } });
  }
  items.forEach((id, i) => {
    if (id === draggedId) return;
    const b = boxes[i];
    [["top", { x: b.x, y: b.y, w: b.w, h: b.h / 2 }], ["bottom", { x: b.x, y: b.y + b.h / 2, w: b.w, h: b.h / 2 }]].forEach(([side, rect]) => {
      make(out, { key: "edge:" + key + ":" + id + ":" + side, kind: "edge", zone: key, edge: side, refId: id, op: { fn, target: { beside: id, side } }, rect, area: rect });
    });
  });
}

function contentTargets(out, layout, key, zone, fn, draggedId, gap) {
  const v = layout.layout;
  const zr = layout.zones.get(key);
  const left = v.contentLeft, width = v.contentWidth;
  const rows = zone.rows;
  const rects = rows.map(r => layout.containers.get(r.id));
  if (rects.some(r => !r)) return;

  // Seams: above the first row, between rows, below the last.
  if (rows.length === 0) {
    if (zr) make(out, { key: "seam:" + key + ":0", kind: "seam", zone: key, op: { fn, target: { zone: key, newRowAt: 0 } }, rect: { x: left, y: zr.y, w: width, h: gap }, line: { axis: "y", pad: SEAM_PAD } });
    return;
  }
  for (let i = 0; i <= rows.length; i++) {
    const y0 = i === 0 ? rects[0].y - gap : rects[i - 1].y + rects[i - 1].h;
    const y1 = i === rows.length ? y0 + gap : rects[i].y;
    make(out, { key: "seam:" + key + ":" + i, kind: "seam", zone: key, refId: rows[i]?.id ?? rows[i - 1].id, op: { fn, target: { zone: key, newRowAt: i } }, rect: { x: left, y: y0, w: width, h: y1 - y0 }, line: { axis: "y", pad: SEAM_PAD } });
  }

  // Gaps between the children of every container, at any depth.
  const groups = [];
  const visit = (node, top, depth) => {
    const r = layout.containers.get(node.id);
    if (!r) return;
    const kids = node.children;
    const axis = node.dir === "row" ? "x" : "y";
    const kb = kids.map(k => boxOf(layout, idOf(k)));
    if (kb.some(b => !b)) return;
    const first = top ? 0 : 1, last = top ? kids.length : kids.length - 1;
    for (let i = first; i <= last; i++) {
      const ref = gapRef(kids[i - 1], kids[i], draggedId, axis);
      if (!ref) continue;
      const pa = kb[i - 1], pb = kb[i];
      let rect;
      if (axis === "x") {
        const x0 = pa ? pa.x + pa.w : pb.x - gap;
        const x1 = pb ? pb.x : pa.x + pa.w + gap;
        rect = { x: x0, y: r.y, w: x1 - x0, h: r.h };
      } else {
        const y0 = pa ? pa.y + pa.h : pb.y - gap;
        const y1 = pb ? pb.y : pa.y + pa.h + gap;
        rect = { x: r.x, y: y0, w: r.w, h: y1 - y0 };
      }
      make(out, { key: "gap:" + key + ":" + node.id + ":" + i, kind: "gap", zone: key, refId: ref.refId, op: { fn, target: { beside: ref.beside, side: ref.side } }, rect, line: { axis, pad: GAP_PAD } });
    }
    // A nested group's outer ends, where the end child is a group too (a
    // chart there already has a triangle that does the same), while the group
    // outlives the dragged card leaving it.
    if (!top && gapRef(node, undefined, draggedId, axis)) {
      [[0, axis === "x" ? "left" : "top"], [kids.length - 1, axis === "x" ? "right" : "bottom"]].forEach(([i, side]) => {
        if (typeof kids[i] === "string") return;
        const start = side === "left" || side === "top";
        const border = axis === "x" ? (start ? r.x : r.x + r.w) : (start ? r.y : r.y + r.h);
        const [lo, hi] = axis === "x" ? [r.y, r.y + r.h] : [r.x, r.x + r.w];
        groups.push({ node, side, axis, border, inward: start ? 1 : -1, lo, hi, depth });
      });
    }
    kids.forEach(k => { if (typeof k !== "string") visit(k, false, depth + 1); });
  };
  rows.forEach(r => visit(r, true, 1));

  // Each group end is the k-th strip in from its edge, k counting the outer
  // groups that end on the same edge around it.
  groups.forEach(g => {
    const k = groups.filter(o => o !== g && o.side === g.side && o.depth < g.depth && Math.abs(o.border - g.border) < 0.5 && o.lo <= g.lo + 0.5 && o.hi >= g.hi - 0.5).length;
    // The bar sits k gaps in from the edge, so nested ends don't draw on top of each other.
    const near = g.border + g.inward * k * gap;
    const c0 = Math.min(near, near + g.inward * gap);
    const rect = g.axis === "x" ? { x: c0, y: g.lo, w: gap, h: g.hi - g.lo } : { x: g.lo, y: c0, w: g.hi - g.lo, h: gap };
    make(out, {
      key: "group:" + key + ":" + g.node.id + ":" + g.side, kind: "gap", zone: key, edge: g.side, refId: g.node.id,
      op: { fn, target: { beside: g.node.id, side: g.side } }, rect,
      groupEdge: { axis: g.axis, border: g.border, inward: g.inward, lo: g.lo, hi: g.hi, k }
    });
  });

  // Chart cards: four triangles each; the dragged card is its own (noop) slot.
  const cards = [];
  const collect = n => (typeof n === "string" ? cards.push(n) : n.children.forEach(collect));
  rows.forEach(collect);
  cards.forEach(id => {
    const b = layout.boxes.get(id);
    if (!b) return;
    if (id === draggedId) {
      make(out, { key: "self:" + id, kind: "self", zone: key, refId: id, op: null, rect: b, area: b, noop: true });
      return;
    }
    const halves = {
      top: { x: b.x, y: b.y, w: b.w, h: b.h / 2 },
      bottom: { x: b.x, y: b.y + b.h / 2, w: b.w, h: b.h / 2 },
      left: { x: b.x, y: b.y, w: b.w / 2, h: b.h },
      right: { x: b.x + b.w / 2, y: b.y, w: b.w / 2, h: b.h }
    };
    Object.entries(halves).forEach(([side, rect]) => {
      make(out, { key: "edge:" + key + ":" + id + ":" + side, kind: "edge", zone: key, edge: side, refId: id, op: { fn, target: { beside: id, side } }, rect, card: b });
    });
  });
}

// Where an empty band would sit: between the placed sections around it.
function emptyBandRect(layout, theme, key) {
  const v = layout.layout;
  const placed = v.sectionById || {};
  const sections = theme.sections || [];
  const i = sections.findIndex(s => s.id === key);
  let top = v.TITLE_Y + (theme.titleHeight || 0);
  for (let k = i - 1; k >= 0; k--) {
    const p = placed[sections[k].id];
    if (p && p.height > 0) { top = p.top + p.height; break; }
  }
  let bottom = null;
  for (let k = i + 1; k < sections.length; k++) {
    const p = placed[sections[k].id];
    if (p && p.height > 0) { bottom = p.top; break; }
  }
  if (bottom === null) bottom = top + (theme.gapKpiToCharts || theme.gapSmall || 10);
  // On a full page the strip has no height (or lies at the canvas edge): keep a
  // thin strip on the boundary, inside the canvas, so it can always be hit.
  const min = EMPTY_MIN / 0.4;
  let h = Math.max(0, bottom - top), y = top;
  if (h < min) { y = top + h / 2 - min / 2; h = min; }
  y = Math.max(0, Math.min(y, (theme.canvasHeight || Infinity) - h));
  return { x: v.contentLeft, y, w: v.contentWidth, h };
}

// --- public ---------------------------------------------------------------------

/** The type a drag carries: { id } (a move) or { type } (a palette create). */
export function draggedType(page, dragged) {
  return dragged.id ? page.elements[dragged.id]?.type : dragged.type;
}

/** The zone keys that can't take the dragged type (dimmed during the drag). */
export function rejectedZones(page, theme, dragged) {
  const type = draggedType(page, dragged);
  return (theme.sections || []).map(s => s.id).filter(k => page.zones[k] && !zoneAccepts(type, k, page.zones[k].kind));
}

/**
 * Every target for this drag on the frozen (page, layout). A move onto the
 * dragged element's own slot is kept but marked noop: it holds the pointer,
 * and hitTest reports no target there.
 */
export function buildTargets(page, layout, theme, dragged) {
  const draggedId = dragged.id || null;
  const type = draggedType(page, dragged);
  const fn = draggedId ? "move" : "insert";
  const gap = theme.gapSmall ?? 10;
  const out = [];
  (theme.sections || []).forEach(s => {
    const zone = page.zones[s.id];
    if (!zone || !zoneAccepts(type, s.id, zone.kind)) return;
    if (zone.kind === "band") bandTargets(out, page, layout, theme, s.id, zone, fn, draggedId, gap);
    else if (zone.kind === "column") columnTargets(out, layout, s.id, zone, fn, draggedId, gap);
    else if (zone.kind === "content") contentTargets(out, layout, s.id, zone, fn, draggedId, gap);
  });

  splitStripSeams(out);

  if (draggedId) {
    const here = shapeOf(page, theme);
    out.forEach(t => {
      if (t.noop || !t.op) return;
      try {
        t.noop = shapeOf(ops.move(page, draggedId, t.op.target, { strictDepth: true, theme }).page, theme) === here;
      } catch (error) {
        if (!error || error.name !== "OpError") throw error;   // project() denies it
      }
    });
  }
  return out;
}

// --- hit-testing --------------------------------------------------------------

const inside = (p, r, pad = 0) =>
  p.x >= r.x - pad && p.x <= r.x + r.w + pad && p.y >= r.y - pad && p.y <= r.y + r.h + pad;

// Distance from p to rect r (0 inside).
function rectDist(p, r) {
  const dx = Math.max(r.x - p.x, 0, p.x - (r.x + r.w));
  const dy = Math.max(r.y - p.y, 0, p.y - (r.y + r.h));
  return Math.hypot(dx, dy);
}

// Which triangle of card b holds p, by its diagonals; null in the dead centre.
function triangleOf(p, b, deadCentre) {
  const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
  if (deadCentre && Math.abs(p.x - cx) <= b.w * DEAD_CENTRE / 2 && Math.abs(p.y - cy) <= b.h * DEAD_CENTRE / 2) return null;
  const u = (p.x - cx) / (b.w || 1), v = (p.y - cy) / (b.h || 1);
  if (Math.abs(u) >= Math.abs(v)) return u < 0 ? "left" : "right";
  return v < 0 ? "top" : "bottom";
}

// How target t relates to point p: { inArea, inHold, dist }. dist (canvas
// px) compares rivals: to a gap's or seam's centre line, to an edge's side of
// its card, or to a rect.
function measure(t, p, s) {
  const hold = HOLD_PAD / s;
  if (t.tall) return measureTall(t, p, s, hold);
  if (t.strip) {
    // The new-row strip: NEW_ROW_PX screen px below the band; nearest by its centre line.
    const st = t.strip;
    let h = NEW_ROW_PX / s;
    if (st.limit !== null) h = Math.min(h, st.limit - st.y);
    if (st.cap !== undefined) h = Math.min(h, st.cap);
    // The band's content box plus the tolerance sideways, as well as down.
    const inX = pad => p.x >= st.x - pad && p.x <= st.x + st.w + pad;
    const inY = pad => p.y >= st.y - pad && p.y <= st.y + h + pad;
    return { inArea: inX(0) && inY(0), inHold: inX(hold) && inY(hold), dist: Math.abs(p.y - (st.y + h / 2)) };
  }
  if (t.groupEdge) return measureGroupEdge(t.groupEdge, p, s, hold);
  if (t.line) {
    const pad = t.line.pad / s;
    const r = t.rect;
    const x = t.line.axis === "x";
    const c = x ? r.x + r.w / 2 : r.y + r.h / 2;
    const half = (x ? r.w : r.h) / 2 + pad;
    const a = x ? p.y : p.x, lo = x ? r.y : r.x, hi = lo + (x ? r.h : r.w);
    const d = Math.abs((x ? p.x : p.y) - c);
    // A seam that shares its gap with a new-row strip starts below the strip.
    if (t.minY !== undefined && p.y < t.minY) return { inArea: false, inHold: p.y >= t.minY - hold && a >= lo - hold && a <= hi + hold && d <= half + hold, dist: d };
    return { inArea: a >= lo && a <= hi && d <= half, inHold: a >= lo - hold && a <= hi + hold && d <= half + hold, dist: d };
  }
  if (t.card) {
    const b = t.card;
    const side = { left: p.x - b.x, right: b.x + b.w - p.x, top: p.y - b.y, bottom: b.y + b.h - p.y }[t.edge];
    return {
      inArea: inside(p, b) && triangleOf(p, b, false) === t.edge,
      inHold: inside(p, b, hold) && triangleOf(p, b, false) === t.edge,
      dist: Math.abs(side)
    };
  }
  let r = t.area;
  if (t.kind === "empty") {
    if (r.h < EMPTY_MIN / s) {
      const min = EMPTY_MIN / s;
      r = { x: r.x, y: r.y + r.h / 2 - min / 2, w: r.w, h: min };
    }
    // Ranked by its centre line, as the seam it may lie on; it wins a tie.
    return { inArea: inside(p, r), inHold: inside(p, r, hold), dist: Math.max(0, Math.abs(p.y - (r.y + r.h / 2)) - 0.5) };
  }
  return { inArea: inside(p, r), inHold: inside(p, r, hold), dist: rectDist(p, r) };
}

// A group end: its strip, GROUP_IN + k * GROUP_PAD screen px inside the
// group's edge, GROUP_PAD deep, along the whole edge; nearest by the strip's
// centre line, as a gap is by its own.
function measureGroupEdge(g, p, s, hold) {
  const depth = ((g.axis === "x" ? p.x : p.y) - g.border) * g.inward;
  const along = g.axis === "x" ? p.y : p.x;
  const from = (GROUP_IN + g.k * GROUP_PAD) / s, to = from + GROUP_PAD / s;
  const inX = pad => along >= g.lo - pad && along <= g.hi + pad;
  const inD = pad => depth >= from - pad && depth <= to + pad;
  return { inArea: inX(0) && inD(0), inHold: inX(hold) && inD(hold), dist: Math.abs(depth - (from + to) / 2) };
}

// A tall slot of rows r..k. Only the first one (k = r + 1) can be entered:
// a gap's x (± GAP_PAD) within TALL_SHARE of the row height around the seam
// under row r. Once held, each one holds the stretch of the gap's column
// where the pointer picks its k (see tallRowAt).
function measureTall(t, p, s, hold) {
  const g = t.tall;
  const pad = GAP_PAD / s;
  const inX = extra => p.x >= g.x0 - pad - extra && p.x <= g.x1 + pad + extra;
  const seam = g.seam(g.r);
  const entry = t.tall.k === g.r + 1 && inX(0) && p.y >= seam - g.quarter && p.y <= seam + g.quarter;
  const lo = g.seam(g.k - 1) - g.quarter;
  const hi = g.k === g.last ? g.bottom : g.seam(g.k) - g.quarter;
  return { inArea: entry, inHold: inX(hold) && p.y >= lo - hold && p.y <= hi + hold, dist: Math.abs(p.x - (g.x0 + g.x1) / 2) };
}

// The last row a held tall slot reaches at y: rows count from TALL_SHARE
// above their top seam, so the span grows as the pointer goes down.
function tallRowAt(g, y) {
  let k = g.r + 1;
  while (k < g.last && y >= g.seam(k) - g.quarter) k++;
  return k;
}

export const CANVAS_MARGIN = 16;   // screen px the pointer may stray off the canvas

/** True when p (canvas px) is more than CANVAS_MARGIN screen px off a w x h canvas. */
export function outsideCanvas(p, bounds, scale) {
  const m = CANVAS_MARGIN / (scale > 0 ? scale : 0.4);
  return p.x < -m || p.y < -m || p.x > bounds.w + m || p.y > bounds.h + m;
}

const result = hit => ({ hit: hit || null, target: hit && !hit.noop ? hit : null });

/**
 * The target under point (canvas px), with the calm rules:
 *   - priority: gaps/seams, then edges, then ends, then empty strips; then
 *     the nearest;
 *   - hysteresis: prev holds until the pointer leaves its area by more than
 *     6 screen px, or a rival is at least 8 screen px closer;
 *   - a chart card's dead centre (the middle half on each axis) keeps prev
 *     when prev is about that card, else its triangle decides.
 * opts.scale: screen px per canvas px (EFFECTIVE_SCALE; default 0.4).
 * Returns { hit, target }: hit is the winner, noop targets included (pass it
 * back as prev); target is hit unless that is a noop, else null.
 */
export function hitTest(targets, point, prev, opts = {}) {
  const s = opts.scale > 0 ? opts.scale : 0.4;
  const p = point;
  // Off the canvas (opts.bounds { w, h }, canvas px) nothing is a target, whatever
  // the kind: a release out there must cancel.
  if (opts.bounds && outsideCanvas(p, opts.bounds, s)) return result(null);
  const still = prev ? targets.find(t => t.key === prev.key) || prev : null;

  // A held tall slot follows the pointer down its gap's column: the row
  // under the pointer sets the span. Up past its seam, or out sideways, it lets go.
  if (still && still.tall) {
    const g = still.tall, hold = HOLD_PAD / s, pad = GAP_PAD / s;
    const inColumn = p.x >= g.x0 - pad - hold && p.x <= g.x1 + pad + hold;
    if (inColumn && p.y >= g.seam(g.r) - g.quarter - hold && p.y <= g.bottom + hold) {
      const k = tallRowAt(g, p.y);
      const t = targets.find(x => x.tall && x.tall.group === g.group && x.tall.k === k) || still;
      return result(t);
    }
  }

  const centreCard = targets.find(t => t.card && inside(p, t.card) && triangleOf(p, t.card, true) === null);
  if (centreCard && still && still.refId === centreCard.refId) return result(still);

  let best = null, bestM = null;
  for (const t of targets) {
    const m = measure(t, p, s);
    if (!m.inArea) continue;
    if (!best || t.priority < best.priority || (t.priority === best.priority && m.dist < bestM.dist)) { best = t; bestM = m; }
  }

  // A no-op slot holds only while the pointer is inside it: it never keeps a
  // real target (or a nearby gap) from showing.
  if (still && !still.noop) {
    const pm = measure(still, p, s);
    if (pm.inHold) {
      if (!best || best.key === still.key) return result(still);
      // A gap, seam or tall slot under the pointer wins at once over a lower-priority prev.
      if (best.priority <= 0 && best.priority < still.priority) return result(best);
      if (pm.dist - bestM.dist >= RIVAL_WIN / s) return result(best);
      return result(still);
    }
  }
  return result(best);
}
