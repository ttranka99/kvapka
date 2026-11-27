// assets/js/state/ids.js
//
// Stable ids on the live v2 page (.specs/page-format-v2.md §3). Elements and
// content containers share one namespace per page. Ids survive reorders,
// saves, undo and reloads, so the canvas patches cards by id and motion.js
// can tell a moved card from a new one.
//
//   locate(id)        where an element or container sits on the page
//   readingNumbers()  "Chart 3": every element's number among its type,
//                     in reading order (decision 11)
//   newId()           a fresh "el_" id, unique on the live page
//   ensureIds()       repairs the live page if its ids are broken
//   ensureSnapshotIds(snap)  the A2 repair on a v1 snapshot (migration input)
//
// No DOM here, so the Node tests can load it.

import * as state from "./state.js";
import { locate as locateNode } from "../model/ops.js";
import { elementIdsInReadingOrder, validate, normalize } from "../model/page.js";
import { collectIds, makeId } from "../model/reflow.js";

export const ID_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;

// --- v1 snapshots (migration input) ---------------------------------------
//
// Where ids live in a v1 snapshot:
//   slicers[n].id                     each slicer
//   kpiBands[bandId][n].id            each KPI card
//   chartRows[r].items[i].id          an unstacked chart
//   chartRows[r].items[i].stack[s].id each chart in a stacked cell; the cell
//                                     itself is a container and has none

const isStacked = item => Array.isArray(item?.stack) && item.stack.length >= 2;

// A v1 snapshot's elements in reading order: slicers, then KPI bands in
// theme order, then chart rows. Each entry is the object that holds the id.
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

/** The A2 id repair on a stored v1 snapshot; band order comes from its own theme. */
export function ensureSnapshotIds(snap) {
  const bandIds = (snap?.theme?.sections || []).filter(s => s.type === "kpi").map(s => s.id);
  repair(snap, bandIds);
  return snap;
}

// --- the live v2 page --------------------------------------------------------

/** A new element id ("el_" + 6 base36 chars), unique on the live page. */
export function newId() {
  return makeId("el_", collectIds(state.getPage()));
}

/**
 * Repairs the live page if an id is broken (renderLayout calls it before
 * keying anything by id). Pages are normalized on load, so this normally
 * finds nothing to do.
 */
export function ensureIds() {
  const page = state.getPage();
  if (checkedPages.has(page)) return;
  if (validate(page).ok) {
    checkedPages.add(page);
    return;
  }
  // normalize()'s result always passes validate().
  const fixed = normalize(page, state.activeTheme).page;
  checkedPages.add(fixed);
  state.setPage(fixed);
}

// Pages are never edited in place (state.js builds a new object per edit), so
// a page that passed once passes for good: validate() runs once per page,
// not on every render.
const checkedPages = new WeakSet();

/**
 * Where `id` sits on `page` (the live page by default), or null:
 *   { id, kind, type, ref, zoneKey, zoneKind, index, row?, depth?, parent, parentId, parentDir }
 *   kind      "element" or "container"
 *   type      the element's type ("slicer", "kpi", "chart" or an unknown
 *             one), or a container's dir ("row" / "col")
 *   ref       the element object, or the container
 *   zoneKind  "band" | "column" | "content"
 *   index     the place in its row, column or container
 *   row       band only: the row (the first one of a span)
 *   depth     content only: the node's level; a top-level row is 1, its
 *             children 2, a col's children 3, a nested row's children 4
 *   parent    content only: the container holding it (null for a top-level row)
 */
export function locate(id, page = state.getPage()) {
  if (typeof id !== "string" || !page) return null;
  const at = locateNode(page, id);
  if (!at) return null;
  const node = at.kind === "content" ? at.node : id;
  const isElement = typeof node === "string";
  const ref = isElement ? page.elements?.[id] : node;
  if (!ref) return null;
  const parent = at.kind === "content" ? at.parent ?? null : null;
  return {
    id,
    kind: isElement ? "element" : "container",
    type: isElement ? ref.type : ref.dir,
    ref,
    zoneKey: at.zoneKey,
    zoneKind: at.kind,
    index: at.index,
    ...(at.kind === "band" ? { row: at.row } : {}),
    ...(at.kind === "content" ? { depth: at.depth } : {}),
    parent,
    parentId: parent ? parent.id : null,
    parentDir: parent ? parent.dir : null
  };
}

/**
 * Every element's reading-order number among its type ("Chart 3", "KPI 4"),
 * across the whole page: zones in theme order, each in reading order
 * (model/page.js). Never stored; recomputed on every render.
 */
export function readingNumbers(page = state.getPage(), theme = state.activeTheme) {
  const counts = new Map();
  const out = new Map();
  elementIdsInReadingOrder(page, theme).forEach(id => {
    const type = page.elements[id]?.type;
    const n = (counts.get(type) || 0) + 1;
    counts.set(type, n);
    out.set(id, n);
  });
  return out;
}
