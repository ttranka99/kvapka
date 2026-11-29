// assets/js/dnd/keyboard.js
//
// Keyboard moves (Ctrl+Arrow on the selected card). adjacentTarget() picks
// where the element would go one step in a direction, as the same Target a
// pointer drag produces (phase C contract), and moveSelectedBy() runs it
// through the drag's own validation and feedback, without a ghost.
//
// adjacentTarget is pure (no DOM, no store): page, solved layout and theme in,
// a Target or null out. It never returns a slot that leaves the page as it is:
// each candidate is tried on a copy (ops.move, then reflow) and one that
// changes nothing, or that the ops refuse, is skipped for the next one.
//
// The rules, per zone kind:
//   band     (slicers, KPI bands; rows are explicit)
//            left / right  one step within the row; past its end, the start of
//                          the next row (past its start, the previous row's end)
//            up / down     into the row above / below at the nearest x; below
//                          the last row a new row (the page height refuses it);
//                          a span keeps its rows (decision G2): the target
//                          carries its row count, tried down to 1 row;
//                          past the first / last row, the previous / next zone
//                          in reading order that takes the type, else null
//   column   (vertical slicers) up / down reorder, past the ends the next zone
//            that takes the type; left / right null
//   content  left / right  beside the neighbour in the row; with none, out of
//                          the stack or row to the neighbour of the container,
//                          then to the end of the next / previous row
//            up / down     beside the neighbour in the stack; with none, out
//                          to the top-level row and into the row above /
//                          below at the nearest x; with no row there, a new
//                          row of its own (only if that changes something)

import * as state from "../state/state.js";
import * as ops from "../model/ops.js";
import { reflow } from "../model/reflow.js";
import { zoneAccepts } from "../model/page.js";
import { project, run } from "./project.js";
import { buildTargets } from "./targets.js";
import * as feedback from "./feedback.js";
import { cardEl } from "../ui/motion.js";
import { boxOf, topLevelRows } from "../model/util.js";

const DIRS = {
  left: { axis: "x", sign: -1, side: "left" },
  right: { axis: "x", sign: 1, side: "right" },
  up: { axis: "y", sign: -1, side: "top" },
  down: { axis: "y", sign: 1, side: "bottom" }
};

const nodeId = node => (typeof node === "string" ? node : node.id);

// --- geometry (canvas px, from the solved layout) ---------------------------

const centreX = (layout, id) => {
  const b = boxOf(layout, id);
  return b ? b.x + b.w / 2 : 0;
};
const BAR = 6;

// The indicator rect for a slot beside `refId` on `side`, in canvas px.
function rectBeside(layout, refId, side, kind) {
  const b = boxOf(layout, refId) ?? { x: 0, y: 0, w: 0, h: 0 };
  if (kind === "edge") {
    if (side === "left") return { x: b.x, y: b.y, w: b.w / 2, h: b.h };
    if (side === "right") return { x: b.x + b.w / 2, y: b.y, w: b.w / 2, h: b.h };
    if (side === "top") return { x: b.x, y: b.y, w: b.w, h: b.h / 2 };
    return { x: b.x, y: b.y + b.h / 2, w: b.w, h: b.h / 2 };
  }
  if (side === "left") return { x: b.x - BAR / 2, y: b.y, w: BAR, h: b.h };
  if (side === "right") return { x: b.x + b.w - BAR / 2, y: b.y, w: BAR, h: b.h };
  if (side === "top") return { x: b.x, y: b.y - BAR / 2, w: b.w, h: BAR };
  return { x: b.x, y: b.y + b.h - BAR / 2, w: b.w, h: BAR };
}

// --- targets ----------------------------------------------------------------

// A slot beside an element or container: the op is the `beside` form.
function besideTarget(layout, zone, refId, side, kind = "gap") {
  return {
    key: `kb:${kind}:${zone}:${refId}:${side}`,
    kind,
    zone,
    edge: side,
    refId,
    op: { fn: "move", target: { beside: refId, side } },
    rect: rectBeside(layout, refId, side, kind)
  };
}

// A slot at a band or column index (the index counts the page after the
// element left, as ops.move does).
function indexTarget(layout, zone, index, refId, kind = "gap") {
  const b = refId ? boxOf(layout, refId) : null;
  return {
    key: `kb:${kind}:${zone}:${index}`,
    kind,
    zone,
    edge: null,
    refId: refId ?? null,
    op: { fn: "move", target: { zone, index } },
    rect: b ? { x: b.x, y: b.y, w: b.w, h: b.h } : { x: 0, y: 0, w: 0, h: 0 }
  };
}

// --- no-op and refusal check --------------------------------------------------

const zonesOf = (page, theme) => JSON.stringify(reflow(page, theme).page.zones);

// Every candidate is compared with the same page, so its zones are worked out
// once per (page, theme), not once per trial.
const baseZones = new WeakMap();
function zonesOfBase(page, theme) {
  const hit = baseZones.get(page);
  if (hit && hit.theme === theme) return hit.zones;
  const zones = zonesOf(page, theme);
  baseZones.set(page, { theme, zones });
  return zones;
}

// The page after the move, or null if the ops refuse it or it changes nothing.
function trial(page, theme, id, target) {
  let moved;
  try {
    moved = ops.move(page, id, target.op.target, { theme }).page;
  } catch (error) {
    if (error && error.name === "OpError") return null;
    throw error;
  }
  return zonesOf(moved, theme) === zonesOfBase(page, theme) ? null : moved;
}

// --- zones in reading order ----------------------------------------------------

// The page's zones in reading order (theme section order), as elementIdsInReadingOrder walks them.
const zoneKeys = (page, theme) => (theme.sections || []).map(s => s.id).filter(k => page.zones[k]);

// The zones past 'zoneKey' (sign 1) or before it (sign -1) that take the
// element's type, nearest first. 'skipContent': content zones are left out
// (content rows already lead into each other).
function zonesBeyond(page, theme, id, zoneKey, sign, skipContent) {
  const type = page.elements[id]?.type;
  const keys = zoneKeys(page, theme);
  const i = keys.indexOf(zoneKey);
  const out = [];
  for (let k = i + sign; k >= 0 && k < keys.length; k += sign) {
    const z = page.zones[keys[k]];
    if (!zoneAccepts(type, keys[k], z.kind)) continue;
    if (skipContent && z.kind === "content") continue;
    out.push(keys[k]);
  }
  return out;
}

// Into zone 'key' from above (sign 1) or below (sign -1), at the nearest x:
//   band     its first / last row (an empty band: its first row)
//   column   its top / bottom
//   content  its first / last top-level row, else a new row there
function enterZone(page, layout, key, id, sign) {
  const zone = page.zones[key];
  const x = centreX(layout, id);
  if (zone.kind === "band") {
    const rows = zone.rows.filter(r => r.length);
    if (!rows.length) return [{ ...indexTarget(layout, key, 0, null, "empty"), op: { fn: "move", target: { zone: key, row: 0, index: 0 } } }];
    const r = sign > 0 ? 0 : rows.length - 1;
    return [rowTarget(layout, key, r, nearestIndex(layout, rows[r], 0, x), rows[r][0])];
  }
  if (zone.kind === "column") {
    const at = sign > 0 ? 0 : zone.items.length;
    return [indexTarget(layout, key, at, zone.items[sign > 0 ? 0 : zone.items.length - 1] ?? null, zone.items.length ? "gap" : "empty")];
  }
  const rows = zone.rows || [];
  const out = [];
  const row = sign > 0 ? rows[0] : rows[rows.length - 1];
  if (row) {
    const kids = row.children;
    const after = kids.find(c => centreX(layout, nodeId(c)) > x);
    out.push(after ? besideTarget(layout, key, nodeId(after), "left") : besideTarget(layout, key, nodeId(kids[kids.length - 1]), "right"));
  }
  out.push(newRowTarget(layout, key, sign > 0 ? 0 : rows.length, row ? row.id : null, sign > 0 ? "top" : "bottom"));
  return out;
}

// A new top-level content row at 'at' (a seam).
function newRowTarget(layout, zone, at, refId, side) {
  return {
    key: `kb:seam:${zone}:${at}`, kind: "seam", zone, edge: null, refId,
    op: { fn: "move", target: { zone, newRowAt: at } },
    rect: refId ? rectBeside(layout, refId, side, "gap") : { x: 0, y: 0, w: 0, h: 0 }
  };
}

// The first zone past this one that takes the element, entered at the nearest x.
function hopZone(page, layout, theme, id, zoneKey, sign, skipContent = false) {
  const next = zonesBeyond(page, theme, id, zoneKey, sign, skipContent)[0];
  return next ? enterZone(page, layout, next, id, sign) : [];
}

// --- band / column ----------------------------------------------------------

// A slot in explicit band row 'row' at 'index' (both counted on the page
// after the element left, as ops.move does).
function rowTarget(layout, zone, row, index, refId, kind = "gap") {
  return { ...indexTarget(layout, zone, index, refId, kind), key: `kb:${kind}:${zone}:${row}:${index}`, op: { fn: "move", target: { zone, row, index } } };
}

// The insert index for an element at 'x' among 'ids', which sit at 'from'.
function nearestIndex(layout, ids, from, x) {
  let n = 0;
  ids.forEach(id => { if (centreX(layout, id) < x) n++; });
  return from + n;
}

// Band rows are explicit (phase D): left / right step within the row, and
// past its ends into the next / previous row; up / down go to the row above
// / below at the nearest x. Past the last row, a new row if the band may
// grow; past either end, the next zone in reading order that takes the type.
function bandCandidates(page, layout, theme, id, at, dir) {
  const d = DIRS[dir];
  const rows = at.zone.rows;
  // The rows once the element left: a row that held only it is gone.
  const left = rows.map(r => r.filter(x => x !== id));
  const index = [];
  let count = 0;
  left.forEach((r, i) => { index[i] = r.length ? count++ : -1; });
  const first = at.row;
  let last = first;
  while (last + 1 < rows.length && rows[last + 1].includes(id)) last++;
  const key = at.zoneKey;

  if (d.axis === "x") {
    const row = rows[first];
    const j = at.index + d.sign;
    if (j >= 0 && j < row.length) return [rowTarget(layout, key, index[first], j, row[j])];
    // Past the row's end: the start of the next row / the end of the previous one.
    const r = d.sign > 0 ? last + 1 : first - 1;
    if (r < 0 || r >= rows.length || index[r] < 0) return [];
    return [rowTarget(layout, key, index[r], d.sign > 0 ? 0 : left[r].length, rows[r][0])];
  }

  const r = d.sign > 0 ? last + 1 : first - 1;
  if (r >= 0 && r < rows.length && index[r] >= 0) {
    return [rowTarget(layout, key, index[r], nearestIndex(layout, left[r], 0, centreX(layout, id)), left[r][0] ?? null)];
  }
  const out = [];
  // Below the last row: a row of its own (a band has no row limit, G4).
  if (d.sign > 0) out.push(rowTarget(layout, key, count, 0, rows[last][0], "gap"));
  return out.concat(hopZone(page, layout, theme, id, key, d.sign));
}

function columnCandidates(page, layout, theme, id, at, dir) {
  const d = DIRS[dir];
  if (d.axis === "x") return [];
  const j = at.index + d.sign;
  if (j < 0 || j >= at.list.length) return hopZone(page, layout, theme, id, at.zoneKey, d.sign);
  return [indexTarget(layout, at.zoneKey, j, at.list[j])];
}

// --- content ----------------------------------------------------------------

const zoneOfRow = (page, rowId) => ops.locate(page, rowId)?.zoneKey;

function contentCandidates(page, layout, theme, id, dir) {
  const d = DIRS[dir];
  // Every top-level row of every content zone, in reading order.
  const rows = topLevelRows(page, theme);
  let cur = id;
  for (;;) {
    const at = ops.locate(page, cur);
    if (!at) return [];
    if (at.parent === null) {
      // `cur` is a top-level row: hop to a neighbouring row.
      const k = rows.findIndex(r => r.id === cur) + d.sign;
      const row = rows[k];
      if (d.axis === "x") {
        if (!row) return [];
        const kids = row.children;
        // Right: the start of the next row. Left: the end of the previous one.
        return d.sign > 0
          ? [besideTarget(layout, zoneOfRow(page, row.id), nodeId(kids[0]), "left")]
          : [besideTarget(layout, zoneOfRow(page, row.id), nodeId(kids[kids.length - 1]), "right")];
      }
      const out = [];
      // A row in another content zone, past a zone that takes the type (a KPI
      // band between them): that zone comes first in reading order.
      const between = row && zoneOfRow(page, row.id) !== at.zoneKey
        ? zonesBeyond(page, theme, id, at.zoneKey, d.sign, true).filter(k => zoneKeys(page, theme).indexOf(k) * d.sign < zoneKeys(page, theme).indexOf(zoneOfRow(page, row.id)) * d.sign)
        : [];
      if (between.length) return enterZone(page, layout, between[0], id, d.sign);
      if (row) {
        const x = centreX(layout, id);
        const kids = row.children;
        const after = kids.find(c => centreX(layout, nodeId(c)) > x);
        out.push(after
          ? besideTarget(layout, zoneOfRow(page, row.id), nodeId(after), "left")
          : besideTarget(layout, zoneOfRow(page, row.id), nodeId(kids[kids.length - 1]), "right"));
      }
      // No row there (or it changes nothing): a row of its own.
      out.push(besideTarget(layout, at.zoneKey, cur, d.side, "gap"));
      // Past the first / last row: the next zone that takes the type (a KPI).
      if (!row) out.push(...hopZone(page, layout, theme, id, at.zoneKey, d.sign, true));
      return out;
    }
    const along = at.parent.dir === (d.axis === "x" ? "row" : "col");
    if (along) {
      const sib = at.parent.children[at.index + d.sign];
      if (sib !== undefined) {
        const sibId = nodeId(sib);
        return [besideTarget(layout, at.zoneKey, sibId, d.side, cur === id ? "edge" : "gap")];
      }
    }
    cur = at.parent.id;
  }
}

// --- public -------------------------------------------------------------------

/**
 * The Target one step from `id` in `dir` ("left" | "right" | "up" | "down"),
 * or null when there is none (the edge of the page, or every candidate would
 * change nothing). Shape: the Target of dnd/targets.js, op.fn always "move".
 */
export function adjacentTarget(page, layout, theme, id, dir) {
  const d = DIRS[dir];
  const at = d && page.elements[id] ? ops.locate(page, id) : null;
  if (!at) return null;
  const list = at.kind === "band" ? bandCandidates(page, layout, theme, id, at, dir)
    : at.kind === "column" ? columnCandidates(page, layout, theme, id, at, dir)
    : contentCandidates(page, layout, theme, id, dir);
  // A moved span keeps its rows (decision G2): each band slot is tried with
  // the full count, then one fewer, down to 1.
  const span = at.kind === "band" ? ops.spanOf(page, id) : 1;
  for (const target of list) {
    for (let n = target.op.target.row !== undefined ? span : 1; n >= 1; n--) {
      const t = withSpan(target, n);
      if (trial(page, theme, id, t)) return t;
    }
  }
  return null;
}

/**
 * The header's slot one step in `dir` from where it is, from the drag's own
 * slots (targets.js headerTargets(), its noop one is where it is now):
 * up / down the same side above the previous / next placed section, left /
 * right the same boundary, the next side. Null past an edge.
 */
export function adjacentHeaderTarget(page, layout, theme, dir) {
  const d = DIRS[dir];
  if (!d) return null;
  const slots = buildTargets(page, layout, theme, { header: true });
  const here = slots.find(t => t.noop);
  if (!here) return null;
  const { before, align } = here.op.target;
  const line = d.axis === "y"
    ? slots.filter(t => t.op.target.align === align && (t === here || !t.noop))
    : slots.filter(t => t.op.target.before === before);
  return line[line.indexOf(here) + d.sign] ?? null;
}

// `target` with its op asking for `n` rows (a copy; n 1 asks for no span).
function withSpan(target, n) {
  const { span, ...rest } = target.op.target;
  if (n === 1 && span === undefined) return target;
  return { ...target, op: { ...target.op, target: n > 1 ? { ...rest, span: n } : rest } };
}

/**
 * Ctrl+Arrow on the selected card (or the header): moves it one step. One tryEdit (one undo
 * step); the selection stays on the element and keyed motion glides it. A
 * refusal is shown through dnd/feedback.js on the card itself (no ghost).
 * Resolves true if something moved or was refused, false if there was nowhere to go.
 */
export async function moveSelectedBy(dir) {
  const header = state.selectedElement?.kind === "title";
  const id = state.selectedElement?.id;
  const page = state.getPage();
  if (!header && (!id || !page.elements[id])) return false;
  const dragged = header ? { header: true } : { id };
  const target = header
    ? adjacentHeaderTarget(page, state.getLayout(), state.activeTheme, dir)
    : adjacentTarget(page, state.getLayout(), state.activeTheme, id, dir);
  if (!target) return false;
  // renderLayout.js wires the canvas when it loads, so it is loaded on first
  // use: adjacentTarget (and this module) stay importable without a DOM.
  const { renderLayout } = await import("../ui/renderLayout.js");
  const verdict = project(page, state.activeTheme, dragged, target, page);
  const card = cardEl(header ? "title" : id);
  const box = card?.getBoundingClientRect();
  const pointer = box ? { x: box.left + box.width / 2, y: box.top + box.height / 2 } : { x: 0, y: 0 };
  const refuse = v => {
    feedback.deny(null, { reason: v.reason, blockers: v.blockers || [], pointer, el: card });
    return true;
  };
  if (!verdict.ok) return refuse(verdict);

  // project() fits the span (writes it into the target's op).
  const result = state.tryEdit(p => run(p, dragged, target.op, state.activeTheme));
  if (!result.ok) return refuse({ reason: { key: "dnd.deny.noFit", params: {} }, blockers: [] });
  renderLayout();
  return true;
}
