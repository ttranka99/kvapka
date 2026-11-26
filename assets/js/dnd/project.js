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
//   an op that can't be done (OpError)    depth (strictDepth), maxRows /
//                                         rowCap {max} (append), else noFit
//   a container deeper than 3             depth
//   a band past a limit it kept before    rowCap {max} (any row: one cap,
//                                         decision F3), maxRows {max}
//   (the engine's band.rowCap / band.maxRows map the same way)
//   the projection doesn't fit:
//     with the dragged element's locks it doesn't, without them it does
//                                         locked {name: the dragged element}
//     slicer.manualWidthSum / tightFit, kpi.row*ManualWidthSum, a locked
//     card in the band                    locked {name: that card}
//     kpi.bandOverflow / row1Overflow, band.tooNarrow / spanNoFit /
//     rowOverflow, slicer.columnOverflow  bandFull {name: the zone}
//     the drop opens a band row and the content no longer fits the height
//                                         bandRowHeight {name: the band}
//     content.tooTall / tooWide           minSize {need, available}
//     anything else (content.squeezed)    noFit
// Blockers: the diagnostics' params.ids (a container stands for its locked
// cards), plus a lock search in the target zone for band refusals, which carry
// no ids (gate B note).

import * as ops from "../model/ops.js";
import { reflow, bandIds, bandLimits } from "../model/reflow.js";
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

// A band's standing against its limits (.specs phase-D §2-3): per drawn row
// how far past its cap it is (a span counts in each row), and what lies past
// the row limit (rows, and the cards in them, which are never drawn).
function bandStats(page, theme, zoneKey) {
  const zone = page.zones[zoneKey];
  if (!zone || zone.kind !== "band") return null;
  const lim = bandLimits(page, theme, zoneKey);
  if (!lim) return null;
  const rows = zone.rows.filter(r => r.length);
  return {
    lim,
    excess: rows.slice(0, lim.maxRows).map((r, i) => Math.max(0, r.length - lim.capOf(i))),
    extra: Math.max(0, rows.length - lim.maxRows),
    hidden: rows.slice(lim.maxRows).reduce((s, r) => s + r.length, 0)
  };
}

/**
 * The reason band zone 'zoneKey' of 'page' breaks a limit that it didn't
 * break on 'baselinePage' (so a legacy page over its limits can still be
 * edited), or null:
 *   a row past its cap    dnd.deny.rowCap {max} (every row has the same cap)
 *   past maxBandRows      dnd.deny.maxRows {max}
 */
export function capProblem(page, theme, zoneKey, baselinePage = null) {
  const now = bandStats(page, theme, zoneKey);
  if (!now) return null;
  const before = baselinePage ? bandStats(baselinePage, theme, zoneKey) : null;
  if (now.extra > (before?.extra ?? 0) || now.hidden > (before?.hidden ?? 0)) {
    return { key: "dnd.deny.maxRows", params: { max: now.lim.maxRows } };
  }
  for (let r = 0; r < now.excess.length; r++) {
    if (now.excess[r] > (before?.excess[r] ?? 0)) {
      return { key: "dnd.deny.rowCap", params: { max: now.lim.capOf(r) } };
    }
  }
  return null;
}

/** The reason for an op's OpError: depth, the click-add limits, else noFit. */
export function opErrorReason(error) {
  const code = error?.code;
  // Beside a container across its parent's axis would wrap it in one more level.
  if (code === "depth" || (code === "bad-target" && /across its parent/.test(error.message))) return { key: "dnd.deny.depth", params: {} };
  if (code === "maxRows") return { key: "dnd.deny.maxRows", params: { max: error.params?.max ?? 0 } };
  if (code === "rowCap") return { key: "dnd.deny.rowCap", params: { max: error.params?.max ?? 0 } };
  return { key: "dnd.deny.noFit", params: {} };
}

// Every DnD and keyboard op refuses a 4th level instead of landing a level up.
const OPTS = theme => ({ strictDepth: true, theme });

function run(page, theme, dragged, op, stripLocks) {
  let src = page;
  if (stripLocks && dragged.id) {
    src = JSON.parse(JSON.stringify(page));
    const el = src.elements[dragged.id];
    delete el.lock;
    delete el.size;
  }
  if (op.fn === "insert") return ops.insert(src, { type: dragged.type }, op.target, OPTS(theme));
  return ops.move(src, dragged.id, op.target, OPTS(theme));
}

// The band zone whose drawn rows 'next' has more of than 'before' (a drop or
// a span that opens a band row), or null.
function grownBand(before, next, theme) {
  const drawn = (page, key) => {
    const z = page.zones[key];
    if (!z || z.kind !== "band") return 0;
    const lim = bandLimits(page, theme, key);
    const n = z.rows.filter(r => r.length).length;
    return lim ? Math.min(n, lim.maxRows) : n;
  };
  return Object.keys(next.zones).find(k => drawn(next, k) > drawn(before, k)) ?? null;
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
    result = run(page, theme, dragged, op, false);
  } catch (error) {
    if (!error || error.name !== "OpError") throw error;
    const why = opErrorReason(error);
    return deny(why.key, why.params);
  }
  const next = reflow(result.page, theme).page;
  const id = dragged.id || result.created;

  if (containersOf(next).some(c => c.depth > MAX_DEPTH)) return deny("dnd.deny.depth");

  const zoneKey = Object.keys(next.zones).find(k => {
    const z = next.zones[k];
    return z.kind === "band" ? bandIds(z).includes(id) : z.kind === "column" ? z.items.includes(id) : false;
  });
  if (zoneKey) {
    const cap = capProblem(next, theme, zoneKey, baselinePage);
    if (cap) return deny(cap.key, cap.params, lockedIn(next, zoneKey).filter(x => !!baselinePage.elements[x]));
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
      const bare = reflow(run(page, theme, dragged, op, true).page, theme).page;
      if (fresh(solve(bare, theme), baseLayout).length === 0) {
        return deny("dnd.deny.locked", { name: elementName(page, theme, dragged.id) }, [dragged.id], { page: next, layout });
      }
    } catch (error) {
      if (!error || error.name !== "OpError") throw error;
    }
  }
  return explain(next, theme, problems, zoneKey, { page: next, layout }, id => !!baselinePage.elements[id], grownBand(baselinePage, next, theme));
}

function explain(page, theme, problems, zoneKey, extra, onScreen, grown = null) {
  const codes = problems.map(d => baseCode(d.code));
  const has = (...cs) => cs.find(c => codes.includes(c));
  // Only cards that are on the canvas now can pulse.
  const blockers = idsOf(page, problems).filter(onScreen);
  const zoneLocks = zoneKey ? lockedIn(page, zoneKey) : [];

  if (has("slicer.manualWidthSum", "slicer.tightFit", "kpi.row1ManualWidthSum", "kpi.row2ManualWidthSum") && zoneLocks.length) {
    return deny("dnd.deny.locked", { name: elementName(page, theme, zoneLocks[0]) }, [...new Set([...blockers, ...zoneLocks])], extra);
  }
  // The engine's own band limits (one cap for every row, decision F3).
  const rowCap = problems.find(d => baseCode(d.code) === "band.rowCap");
  if (rowCap) return deny("dnd.deny.rowCap", { max: rowCap.params?.max ?? 0 }, blockers, extra);
  const maxRows = problems.find(d => baseCode(d.code) === "band.maxRows");
  if (maxRows) return deny("dnd.deny.maxRows", { max: maxRows.params?.max ?? 0 }, blockers, extra);
  const band = problems.find(d => /^(kpi\.bandOverflow|kpi\.row1Overflow|band\.|slicer\.(columnOverflow|manualWidthSum|tightFit)|kpi\.row[12]ManualWidthSum)/.test(d.code));
  if (band) {
    const name = band.params?.band || String(band.code).split(":")[1] || zoneKey || "";
    return deny("dnd.deny.bandFull", { name: bandName(theme, name) }, [...new Set([...blockers, ...zoneLocks])], extra);
  }
  // A new band row costs a row height and a gap of page height: when that is
  // what squeezes the content, say so (not the generic no-room).
  if (grown && problems.some(d => /^content\.(squeezed|tooTall)$/.test(baseCode(d.code)))) {
    return deny("dnd.deny.bandRowHeight", { name: bandName(theme, grown) }, blockers.length ? blockers : lockedContent(page).filter(onScreen), extra);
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

/**
 * The Verdict of making band element 'id' span rows [first, last] (the span
 * handle): ops.setSpan, then the same caps, fit and reasons as a drop.
 * 'landing' is its box on the projected page.
 */
export function projectSpan(page, theme, id, first, last, baselinePage = page) {
  const baseLayout = solved(baselinePage, theme);
  let result;
  try {
    result = ops.setSpan(page, id, [first, last]);
  } catch (error) {
    if (!error || error.name !== "OpError") throw error;
    const why = opErrorReason(error);
    return deny(why.key, why.params);
  }
  const next = reflow(result.page, theme).page;
  const zoneKey = ops.locate(next, id)?.zoneKey;
  if (zoneKey) {
    const cap = capProblem(next, theme, zoneKey, baselinePage);
    if (cap) return deny(cap.key, cap.params, lockedIn(next, zoneKey).filter(x => !!baselinePage.elements[x]));
  }
  const layout = solve(next, theme);
  const problems = fresh(layout, baseLayout);
  if (problems.length === 0) return { ok: true, page: next, layout, landing: layout.boxes.get(id) ?? null, reason: null, blockers: [] };
  return explain(next, theme, problems, zoneKey, { page: next, layout }, x => !!baselinePage.elements[x], grownBand(baselinePage, next, theme));
}
