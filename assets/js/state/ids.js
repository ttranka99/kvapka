// assets/js/state/ids.js
//
// Stable element ids. Every slicer, KPI card and chart carries an `id` that
// survives reorders, saves, undo and reloads, so the canvas can patch cards
// by id and motion.js can tell a moved card from a new one.
//
// Where ids live in today's (v1) page model:
//   slicers[n].id                     each slicer
//   kpiBands[bandId][n].id            each KPI card
//   chartRows[r].items[i].id          an unstacked chart
//   chartRows[r].items[i].stack[s].id each chart in a stacked cell; the cell
//                                     itself is a container and has none
//
// Ids are unique per page, not per project: a copied page may keep them.
// No DOM here, so the Node tests can load it.

import * as state from "./state.js";

export const ID_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;

const isStacked = item => Array.isArray(item?.stack) && item.stack.length >= 2;

// The page's elements in reading order: slicers, then KPI bands in theme
// order, then chart rows. Each entry is the object that holds the id.
// Bands the theme doesn't list come last, so nothing is skipped.
function walk(page, bandIds, visit) {
  (page.slicers || []).forEach((ref, n) => visit(ref, { type: "slicer", kind: "slicer", globalIndex: n + 1 }));
  const bands = page.kpiBands || {};
  const order = [...bandIds.filter(id => Array.isArray(bands[id])),
    ...Object.keys(bands).filter(id => !bandIds.includes(id) && Array.isArray(bands[id]))];
  order.forEach(bandId => {
    bands[bandId].forEach((ref, index) => visit(ref, { type: "kpi", kind: "kpi", bandId, index }));
  });
  (page.chartRows || []).forEach((row, rowIndex) => {
    (row?.items || []).forEach((item, itemIndex) => {
      if (isStacked(item)) {
        item.stack.forEach((ref, stackIndex) =>
          visit(ref, { type: "chart", kind: "stackChart", rowIndex, itemIndex, stackIndex }));
      } else {
        visit(item, { type: "chart", kind: "chartRow", rowIndex, itemIndex });
      }
    });
  });
}

function idsOf(page, bandIds) {
  const taken = new Set();
  walk(page, bandIds, ref => { if (ref && typeof ref.id === "string") taken.add(ref.id); });
  return taken;
}

function rollId() {
  let s = "";
  for (let i = 0; i < 6; i++) s += Math.floor(Math.random() * 36).toString(36);
  return "el_" + s;
}

function freshId(taken) {
  let id = rollId();
  while (taken.has(id)) id = rollId();
  taken.add(id);
  return id;
}

/** A new id, unique on the live page. */
export function newId() {
  return freshId(idsOf(livePage(), state.kpiBandIds()));
}

// Gives every element a valid, unique id. The first occurrence in reading
// order keeps a duplicated id; later ones get new ids. A stacked cell's own
// id is dropped (its first chart takes it if that has none), and a cell that
// is no longer stacked keeps or gets one. Idempotent.
function repair(page, bandIds) {
  // Every valid id already in use, so a new one never collides with an id
  // further down the page that keeps its own.
  const taken = new Set();
  walk(page, bandIds, ref => { if (ref && typeof ref.id === "string" && ID_PATTERN.test(ref.id)) taken.add(ref.id); });
  (page.chartRows || []).forEach(row => (row?.items || []).forEach(item => {
    if (!isStacked(item) || !("id" in item)) return;
    const first = item.stack[0];
    if (first && !(typeof first.id === "string" && ID_PATTERN.test(first.id)) && ID_PATTERN.test(item.id)) first.id = item.id;
    delete item.id;
  }));

  const seen = new Set();
  walk(page, bandIds, ref => {
    if (!ref || typeof ref !== "object") return;
    if (typeof ref.id === "string" && ID_PATTERN.test(ref.id) && !seen.has(ref.id)) {
      seen.add(ref.id);
      return;
    }
    ref.id = freshId(taken);
    seen.add(ref.id);
  });
  return page;
}

function livePage() {
  return { slicers: state.slicers, kpiBands: state.kpiBands, chartRows: state.chartRows };
}

/** Repairs the ids of the live page (renderLayout calls it on every render). */
export function ensureIds() {
  repair(livePage(), state.kpiBandIds());
}

/** The same on a stored snapshot; band order comes from its own theme. */
export function ensureSnapshotIds(snap) {
  const bandIds = (snap?.theme?.sections || []).filter(s => s.type === "kpi").map(s => s.id);
  repair(snap, bandIds);
  return snap;
}

/**
 * Where an element sits on `page` (the live page by default):
 * { type, kind, ref, globalIndex?, bandId?, index?, rowIndex?, itemIndex?, stackIndex? },
 * or null. `kind` is the selection kind (slicer / kpi / chartRow /
 * stackChart); `globalIndex` is the 1-based slicer number.
 */
export function locate(id, page = livePage(), bandIds = state.kpiBandIds()) {
  if (typeof id !== "string") return null;
  let found = null;
  walk(page, bandIds, (ref, where) => {
    if (!found && ref && ref.id === id) found = { ...where, ref };
  });
  return found;
}

// For code that still thinks in positions.
export function slicerIdAt(globalIndex) {
  return state.slicers[globalIndex - 1]?.id ?? null;
}

export function kpiIdAt(bandId, index) {
  return state.getKpiBand(bandId)[index]?.id ?? null;
}

/** An unstacked chart's id, or a stacked cell's chart `stackIndex`. */
export function chartIdAt(rowIndex, itemIndex, stackIndex) {
  const item = state.chartRows[rowIndex]?.items?.[itemIndex];
  if (!item) return null;
  if (stackIndex === undefined || stackIndex === null) return isStacked(item) ? null : item.id ?? null;
  return item.stack?.[stackIndex]?.id ?? null;
}
