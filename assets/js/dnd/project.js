// assets/js/dnd/project.js
//
// What a drop on a target would do, before it happens (.specs/phase-C.md,
// "Validation per target"). project() runs the target's op on the page from
// the drag's start, reflows it, solves it and checks it against that start,
// and returns a Verdict:
//
//   { ok, page, layout, landing, reason: null | { key, params }, blockers, noop? }
//
// Pure apart from solve() (and t() for an element's name). The controller
// caches verdicts by target.key for the whole drag; dnd/keyboard.js calls it
// for each Ctrl+Arrow move.
//
// Reasons (dnd.deny.*), from the first rule that fails:
//   an op that can't be done (OpError)    depth, or noFit
//   a container deeper than 3             depth
//   a band past its per-row caps          rowCap {max}
//   the projection doesn't fit:
//     with the dragged element's locks it doesn't, without them it does
//                                         locked {name: the dragged element}
//     slicer.manualWidthSum / tightFit, kpi.row*ManualWidthSum, a locked
//     card in the band                    locked {name: that card}
//     kpi.hardLimit / slicer.limit        rowCap {max}
//     kpi.bandOverflow / row*Overflow, band.tooNarrow / spanNoFit,
//     slicer.secondRowOverflow / columnOverflow
//                                         bandFull {name: the zone}
//     content.tooTall / tooWide           minSize {need, available}
//     anything else (content.squeezed)    noFit
// Blockers: the diagnostics' params.ids (a container stands for its locked
// cards), plus a lock search in the target zone for band refusals, which carry
// no ids (gate B note).

import * as ops from "../model/ops.js";
import { reflow, bandIds, bandCaps } from "../model/reflow.js";
import { containersOf, elementIdsInReadingOrder } from "../model/page.js";
import { solve } from "../layout/engine/solve.js";
import { bandName } from "../layout/engine/diagnostics.js";
import { t } from "../i18n/i18n.js";

const MAX_DEPTH = 3;

// One solve per baseline page, shared across a drag's projections.
const baselines = new WeakMap();
function solved(page, theme) {
  let m = baselines.get(page);
  if (!m || m.theme !== theme) {
    m = { theme, layout: solve(page, theme) };
    baselines.set(page, m);
  }
  return m.layout;
}

const isLocked = (holder, axis) => !!(holder && Array.isArray(holder.lock) && holder.lock.includes(axis) && Number.isFinite(holder.size?.[axis]));
const anyLock = holder => isLocked(holder, "w") || isLocked(holder, "h");
const baseCode = code => String(code).split(":")[0];
const deny = (key, params = {}, blockers = [], extra = {}) => ({ ok: false, page: null, layout: null, landing: null, reason: { key, params }, blockers, ...extra });

/** An element's canvas name ("Chart 3"), numbered in reading order on page. */
export function elementName(page, theme, id) {
  const type = page.elements[id]?.type;
  let n = 0;
  for (const x of elementIdsInReadingOrder(page, theme)) {
    if (page.elements[x]?.type === type) n++;
    if (x === id) break;
  }
  if (type === "slicer" || type === "kpi" || type === "chart") return t("canvas." + type, { n });
  return t("canvas.unknown", { type, n });
}

function elementsUnder(node) {
  if (typeof node === "string") return [node];
  return (node?.children || []).flatMap(elementsUnder);
}

// The cards a diagnostic names: elements as is, a container for its locked cards.
function idsOf(page, diagnostics) {
  const out = new Set();
  const containers = new Map(containersOf(page).map(c => [c.node.id, c.node]));
  diagnostics.forEach(d => (d.params?.ids || []).forEach(id => {
    if (page.elements[id]) out.add(id);
    else if (containers.has(id)) elementsUnder(containers.get(id)).forEach(x => { if (anyLock(page.elements[x])) out.add(x); });
  }));
  return [...out];
}

// The locked cards of a band or column zone, on its sizing axis.
function lockedIn(page, zoneKey) {
  const zone = page.zones[zoneKey];
  if (!zone) return [];
  const ids = zone.kind === "band" ? bandIds(zone) : zone.kind === "column" ? zone.items : [];
  const axis = zone.kind === "column" ? "h" : "w";
  return ids.filter(id => isLocked(page.elements[id], axis));
}

// Band rows past the caps: a 3rd (hidden) row, or a one-row KPI band past its cap.
function capProblem(page, theme, zoneKey) {
  const zone = page.zones[zoneKey];
  if (!zone || zone.kind !== "band") return null;
  const caps = bandCaps(page, theme, zoneKey);
  if (!caps) return null;
  const count = bandIds(zone).length;
  if (caps.cap2 == null) return count > caps.cap1 ? { count, max: caps.cap1 } : null;
  const max = Math.max(1, caps.cap1) + Math.max(0, caps.cap2);
  return count > max ? { count, max: zone.rows.length > 2 ? caps.cap2 : caps.cap1 } : null;
}

function run(page, dragged, op, stripLocks) {
  let src = page;
  if (stripLocks && dragged.id) {
    src = JSON.parse(JSON.stringify(page));
    const el = src.elements[dragged.id];
    delete el.lock;
    delete el.size;
  }
  if (op.fn === "insert") return ops.insert(src, { type: dragged.type }, op.target);
  return ops.move(src, dragged.id, op.target);
}

// Blocking diagnostics the candidate has and the baseline didn't (checkFit).
function fresh(layout, baseLayout) {
  const before = new Set(baseLayout.diagnostics.filter(d => d.active && d.blocking).map(d => d.code));
  return layout.diagnostics.filter(d => d.active && d.blocking && !before.has(d.code));
}

/**
 * The Verdict of dropping 'dragged' ({ id } or { type }) on 'target'.
 * 'page' is the page the op runs on and 'baselinePage' the one the fit is
 * measured against (both the drag-start page in a drag).
 */
export function project(page, theme, dragged, target, baselinePage = page) {
  if (!target || target.noop || !target.op) return { ...deny("dnd.deny.noFit"), reason: null, noop: true };
  const op = target.op;
  const baseLayout = solved(baselinePage, theme);

  let result;
  try {
    result = run(page, dragged, op, false);
  } catch (error) {
    if (!error || error.name !== "OpError") throw error;
    return deny(/deep|level|container/i.test(error.message) ? "dnd.deny.depth" : "dnd.deny.noFit");
  }
  const next = reflow(result.page, theme).page;
  const id = dragged.id || result.created;

  if (containersOf(next).some(c => c.depth > MAX_DEPTH)) return deny("dnd.deny.depth");

  const zoneKey = Object.keys(next.zones).find(k => {
    const z = next.zones[k];
    return z.kind === "band" ? bandIds(z).includes(id) : z.kind === "column" ? z.items.includes(id) : false;
  });
  if (zoneKey) {
    const cap = capProblem(next, theme, zoneKey);
    const before = capProblem(baselinePage, theme, zoneKey);
    if (cap && (!before || cap.count > before.count)) return deny("dnd.deny.rowCap", { max: cap.max });
  }

  const layout = solve(next, theme);
  const problems = fresh(layout, baseLayout);
  if (problems.length === 0) {
    return { ok: true, page: next, layout, landing: layout.boxes.get(id) ?? null, reason: null, blockers: [], created: dragged.id ? undefined : id, lineage: result.lineage };
  }

  // Lock travel (decision 7): the dragged element's locks don't fit here,
  // but it would without them.
  const own = dragged.id && page.elements[dragged.id];
  if (own && anyLock(own)) {
    try {
      const bare = reflow(run(page, dragged, op, true).page, theme).page;
      if (fresh(solve(bare, theme), baseLayout).length === 0) {
        return deny("dnd.deny.locked", { name: elementName(page, theme, dragged.id) }, [dragged.id], { page: next, layout });
      }
    } catch (error) {
      if (!error || error.name !== "OpError") throw error;
    }
  }
  return explain(next, theme, problems, zoneKey, { page: next, layout }, id => !!baselinePage.elements[id]);
}

function explain(page, theme, problems, zoneKey, extra, onScreen) {
  const codes = problems.map(d => baseCode(d.code));
  const has = (...cs) => cs.find(c => codes.includes(c));
  // Only cards that are on the canvas now can pulse.
  const blockers = idsOf(page, problems).filter(onScreen);
  const zoneLocks = zoneKey ? lockedIn(page, zoneKey) : [];

  if (has("slicer.manualWidthSum", "slicer.tightFit", "kpi.row1ManualWidthSum", "kpi.row2ManualWidthSum") && zoneLocks.length) {
    return deny("dnd.deny.locked", { name: elementName(page, theme, zoneLocks[0]) }, [...new Set([...blockers, ...zoneLocks])], extra);
  }
  if (has("slicer.limit", "kpi.hardLimit")) {
    const caps = zoneKey ? bandCaps(page, theme, zoneKey) : null;
    return deny("dnd.deny.rowCap", { max: caps ? caps.cap1 : 0 }, blockers, extra);
  }
  const band = problems.find(d => /^(kpi\.bandOverflow|kpi\.row[12]Overflow|band\.|slicer\.(secondRowOverflow|columnOverflow|manualWidthSum|tightFit)|kpi\.row[12]ManualWidthSum)/.test(d.code));
  if (band) {
    const name = band.params?.band || String(band.code).split(":")[1] || zoneKey || "";
    return deny("dnd.deny.bandFull", { name: bandName(theme, name) }, [...new Set([...blockers, ...zoneLocks])], extra);
  }
  const size = problems.find(d => /^content\.(tooTall|tooWide)$/.test(baseCode(d.code)));
  if (size) {
    return deny("dnd.deny.minSize", { need: Math.round(size.params?.need ?? 0), available: Math.round(size.params?.available ?? 0) }, blockers.length ? blockers : lockedContent(page).filter(onScreen), extra);
  }
  return deny("dnd.deny.noFit", {}, blockers.length ? blockers : lockedContent(page).filter(onScreen), extra);
}

// The cards with a locked height or width in content, or in a height-locked row.
function lockedContent(page) {
  const out = new Set();
  containersOf(page).forEach(c => {
    if (isLocked(c.node, "h") || isLocked(c.node, "w")) elementsUnder(c.node).forEach(x => out.add(x));
    c.node.children.forEach(k => { if (typeof k === "string" && anyLock(page.elements[k])) out.add(k); });
  });
  return [...out];
}
