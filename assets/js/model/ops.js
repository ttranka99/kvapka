// assets/js/model/ops.js
//
// Page format v2 (.specs/page-format-v2.md §8): the edits the app makes to a
// page, as pure functions. Each takes a page and returns a new one:
//
//   { page, lineage, ...extras }
//
// `lineage` is { newId: fromId }: a card that did not exist before and should
// glide out of `fromId`'s old box (motion.js noteLineage). Today only a split
// (wrap, or an insert beside a chart that makes a new container) has one.
// Extras: `created` (the id of an inserted/wrapped element) and `absorb`
// ({ removedId: survivorId } when a removal collapses a container into its
// survivor: motion.js noteAbsorb).
//
// Nothing here reads state, DOM, the theme or the engine, and the input is
// never mutated. Ops don't reflow: the app calls reflow() after each one
// (content rows are re-split across the content zones; band rows are explicit
// and only lose empty rows). An op that can't be done (unknown id, a target
// that makes a 4th level under strictDepth) throws an OpError with a stable
// `code` and, where a message needs them, `params`. Whether an edit *fits*
// the canvas is the engine's question, not an op's; the one theme rule an op
// checks is the click-add append (caps and the band row limit).
//
// Results never hold a container with fewer than 2 children (but a top-level
// row may keep one) or an empty row. The cleanup (tidy) also decides what a
// collapsed container hands its survivor: its size and lock on the parent's
// axis, as v1's collapsed cell keeps its width (stackEvents.js).
//
// Size bookkeeping of the v1 add/remove handlers is part of the ops, switched
// by `resetSiblings` (default true, as the handlers always do it):
//   - an unlocked sibling in the same container loses its size on that
//     container's axis (v1: `width: null` in a row, `height: null` in a stack);
//     a locked one keeps it;
//   - a new or removed *top-level row* frees every row's height, locked or not
//     (v1 handleAddChartRow / handleRemoveChart).
// Slicers and KPIs have no soft sizes in v2 (migrate keeps only locked ones),
// so nothing is reset in a band or column.

import { clone, collectIds, makeId, bandLimits } from "./reflow.js";

export class OpError extends Error {
  constructor(code, message, params) {
    super(message);
    this.name = "OpError";
    this.code = code;
    if (params) this.params = params;
  }
}

// Nesting under a content zone: row -> col -> row (page-format §5.3).
const MAX_DEPTH = 3;
const depthError = () => new OpError("depth", "Too deep: containers nest at most 3 levels (row, col, row)");

// The deepest container level in a content zone's rows (1 = a top-level row).
function maxDepth(list, depth = 1) {
  let m = 0;
  list.forEach(n => {
    if (typeof n === "object") m = Math.max(m, depth, maxDepth(n.children, depth + 1));
  });
  return m;
}

const AXES = ["w", "h"];
const isNum = v => typeof v === "number" && Number.isFinite(v) && v > 0;
const isElementId = (v) => typeof v === "string";

// --- locating ------------------------------------------------------------

/**
 * Where `id` sits: { zoneKey, zone, kind, list, index, ... }.
 *   band     row, index (first row of a span)
 *   column   index
 *   content  parent (the container, null for a top-level row), depth (the
 *            level of the node's container: 1 for a top-level row), node
 * or null for an id that isn't placed (elements or containers).
 */
export function locate(page, id) {
  for (const [zoneKey, zone] of Object.entries(page.zones || {})) {
    if (zone.kind === "band") {
      for (let r = 0; r < zone.rows.length; r++) {
        const index = zone.rows[r].indexOf(id);
        if (index >= 0) return { zoneKey, zone, kind: "band", row: r, index, list: zone.rows[r] };
      }
    } else if (zone.kind === "column") {
      const index = zone.items.indexOf(id);
      if (index >= 0) return { zoneKey, zone, kind: "column", index, list: zone.items };
    } else if (zone.kind === "content") {
      const found = findIn(zone.rows, null, 1, id);
      if (found) return { zoneKey, zone, kind: "content", ...found };
    }
  }
  return null;
}

function findIn(list, parent, depth, id) {
  for (let i = 0; i < list.length; i++) {
    const node = list[i];
    if (node === id || (typeof node === "object" && node.id === id)) {
      return { list, index: i, parent, depth, node };
    }
    if (typeof node === "object") {
      const inner = findIn(node.children, node, depth + 1, id);
      if (inner) return inner;
    }
  }
  return null;
}

const holderOf = (page, node) => (typeof node === "string" ? page.elements[node] : node);
const axisIn = parent => (parent && parent.dir === "col" ? "h" : "w"); // the axis a child of `parent` is sized on
const topRows = page => Object.values(page.zones).filter(z => z.kind === "content").flatMap(z => z.rows);

function subtreeIds(node, out = []) {
  if (typeof node === "string") out.push(node);
  else { out.push(node.id); node.children.forEach(c => subtreeIds(c, out)); }
  return out;
}

// --- size helpers --------------------------------------------------------

const isLocked = (holder, axis) => !!holder?.lock?.includes(axis);

function tidySize(holder) {
  if (holder.size) {
    AXES.forEach(a => { if (!isNum(holder.size[a])) delete holder.size[a]; });
    if (Object.keys(holder.size).length === 0) delete holder.size;
  }
  if (holder.lock) {
    holder.lock = AXES.filter(a => holder.lock.includes(a) && holder.size?.[a] !== undefined);
    if (holder.lock.length === 0) delete holder.lock;
  }
}

function dropAxis(holder, axis) {
  if (holder.size) delete holder.size[axis];
  if (holder.lock) holder.lock = holder.lock.filter(a => a !== axis);
  tidySize(holder);
}

// The v1 "unlocked ones go back to auto": a locked axis keeps its size.
function freeAxis(holder, axis) {
  if (!isLocked(holder, axis)) dropAxis(holder, axis);
}

function resetChildren(page, parent) {
  const axis = axisIn(parent);
  parent.children.forEach(c => freeAxis(holderOf(page, c), axis));
}

// Every top-level row loses its height, locked or not.
function freeAllRowHeights(page) {
  topRows(page).forEach(r => dropAxis(r, "h"));
}

// --- cleanup -------------------------------------------------------------

// Drops empty containers and collapses 1-child ones (never a top-level row).
// A lone element child inherits the container's size and lock on the
// parent's axis and nothing else (its old other-axis size described its
// place inside the container). A lone container child has the parent's
// direction, so its children are spliced in and both sizes go.
function tidy(page, list, parent) {
  const out = [];
  list.forEach(node => {
    if (typeof node === "string") { out.push(node); return; }
    node.children = tidy(page, node.children, node);
    if (node.children.length === 0) return;
    if (node.children.length === 1 && parent) {
      const only = node.children[0];
      if (typeof only === "string") {
        const axis = axisIn(parent);
        const el = page.elements[only];
        const size = node.size?.[axis];
        const locked = isLocked(node, axis);
        delete el.size;
        delete el.lock;
        if (size !== undefined) {
          el.size = { [axis]: size };
          if (locked) el.lock = [axis];
        }
        out.push(only);
      } else {
        out.push(...only.children);
      }
      return;
    }
    out.push(node);
  });
  return out;
}

function tidyZone(page, zone) {
  if (zone.kind === "content") zone.rows = tidy(page, zone.rows, null);
  else if (zone.kind === "band") {
    zone.rows = zone.rows.filter(r => r.length > 0);
  }
}

// --- attach / detach -----------------------------------------------------

const nodeIds = node => subtreeIds(node);

function detach(page, id, { reset, drop }) {
  const loc = locate(page, id);
  if (!loc) throw new OpError("unknown-id", "No such id on the page: " + id);
  const absorb = {};

  if (loc.kind === "band") {
    // A spanned id leaves every row it is in.
    loc.zone.rows = loc.zone.rows.map(r => r.filter(x => x !== id));
    tidyZone(page, loc.zone);
  } else if (loc.kind === "column") {
    loc.list.splice(loc.index, 1);
  } else {
    const { list, index, parent, node, depth } = loc;
    const wholeRow = !parent || (depth === 1 && parent.children.length === 1);
    list.splice(index, 1);
    if (reset) {
      if (wholeRow) freeAllRowHeights(page);
      else resetChildren(page, parent);
    }
    // The survivor of a 2-child container takes its place (and its size).
    if (parent && depth > 1 && parent.children.length === 1 && typeof parent.children[0] === "string" && typeof node === "string") {
      absorb[id] = parent.children[0];
    }
    tidyZone(page, loc.zone);
  }

  const node = loc.kind === "content" ? loc.node : id;
  if (drop) nodeIds(node).forEach(x => { if (page.elements[x]) delete page.elements[x]; });
  return { node, absorb, loc };
}

const sideAxis = side => (side === "left" || side === "right" ? "h" : "v"); // h: along a row

// Puts `node` (an element id, or a container for a content move) at `target`.
// Returns the id the new card should glide from, if a container was made.
function attach(page, node, target, { reset, strictDepth, theme }) {
  const id = typeof node === "string" ? node : node.id;

  if (target.beside !== undefined) return attachBeside(page, node, id, target, reset, strictDepth);

  const zone = page.zones[target.zone];
  if (!zone) throw new OpError("bad-target", "No such zone: " + target.zone);

  if (target.append === true) return attachAppend(page, node, id, target.zone, zone, theme);

  if (zone.kind === "band") {
    if (typeof node !== "string") throw new OpError("bad-target", "A container can't go in a band");
    if (target.row !== undefined) {
      if (!Number.isInteger(target.row) || target.row < 0 || target.row > zone.rows.length) throw new OpError("bad-target", "No such row");
      const span = target.span ?? 1;
      if (!Number.isInteger(span) || span < 1) throw new OpError("bad-span", "span is a whole number of rows, 1 or more");
      // A span covers rows row..row+span-1 (new rows past the end are opened)
      // at the same index in each, clamped to that row's length.
      const at = Math.max(0, target.index ?? zone.rows[target.row]?.length ?? 0);
      for (let r = target.row; r < target.row + span; r++) {
        if (r === zone.rows.length) zone.rows.push([]);
        const row = zone.rows[r];
        row.splice(Math.min(at, row.length), 0, id);
      }
      if (span > 1 && !spansConsistent(zone.rows)) throw new OpError("span-crossing", "The span would cross another one");
    } else {
      // A reading-order index over the whole band, as the v1 handlers count.
      let left = Math.max(0, target.index ?? 0);
      let r = 0;
      while (r < zone.rows.length && left > zone.rows[r].length) { left -= zone.rows[r].length; r++; }
      if (zone.rows.length === 0) zone.rows.push([id]);
      else {
        if (r >= zone.rows.length) { r = zone.rows.length - 1; left = zone.rows[r].length; }
        zone.rows[r].splice(left, 0, id);
      }
    }
    return null;
  }

  if (zone.kind === "column") {
    if (typeof node !== "string") throw new OpError("bad-target", "A container can't go in a column");
    const at = Math.max(0, Math.min(target.index ?? zone.items.length, zone.items.length));
    zone.items.splice(at, 0, id);
    return null;
  }

  // content: a new top-level row
  if (target.newRowAt === undefined) throw new OpError("bad-target", "A content zone needs { zone, newRowAt } or { beside, side }");
  const at = Math.max(0, Math.min(target.newRowAt, zone.rows.length));
  if (typeof node === "string") {
    zone.rows.splice(at, 0, { id: makeId("ct_", collectIds(page)), dir: "row", children: [id] });
  } else {
    if (node.dir !== "row") throw new OpError("bad-target", "Only a row can start a new row");
    zone.rows.splice(at, 0, node);
  }
  if (reset) {
    freeAllRowHeights(page);
  }
  return null;
}

// A click add (palette click, "+", the KPI band buttons; phase-D §4): a band
// takes it in its last row while that row is under its cap, else in a new row
// while the row limit allows, else refuses (rowCap / maxRows, with { max }).
// A column takes it at the end, content in a new last row.
function attachAppend(page, node, id, zoneKey, zone, theme) {
  if (typeof node !== "string") throw new OpError("bad-target", "Only an element can be appended");
  if (zone.kind === "column") { zone.items.push(id); return null; }
  if (zone.kind === "content") {
    zone.rows.push({ id: makeId("ct_", collectIds(page)), dir: "row", children: [id] });
    return null;
  }
  if (!theme) throw new OpError("bad-target", "An append to a band needs opts.theme");
  const lim = bandLimits(page, theme, zoneKey);
  if (!lim) {
    // A band the theme doesn't know: no caps to honour.
    if (zone.rows.length) zone.rows[zone.rows.length - 1].push(id); else zone.rows.push([id]);
    return null;
  }
  const last = zone.rows.length - 1;
  if (last >= 0 && zone.rows[last].length < lim.capOf(last)) {
    zone.rows[last].push(id);
    return null;
  }
  if (zone.rows.length >= lim.maxRows) {
    throw new OpError("maxRows", "The band has its maximum number of rows", { max: lim.maxRows });
  }
  const cap = lim.capOf(zone.rows.length);
  if (cap < 1) throw new OpError("rowCap", "The band's next row takes no items", { max: lim.capOf(Math.max(0, last)) });
  zone.rows.push([id]);
  return null;
}

function attachBeside(page, node, id, target, reset, strictDepth) {
  const { beside, side } = target;
  if (!["left", "right", "top", "bottom"].includes(side)) throw new OpError("bad-target", "Bad side: " + side);
  const loc = locate(page, beside);
  if (!loc) throw new OpError("unknown-id", "No such id on the page: " + beside);
  const after = side === "right" || side === "bottom";

  if (loc.kind === "band" || loc.kind === "column") {
    if (typeof node !== "string") throw new OpError("bad-target", "A container can't go in a band or column");
    if (loc.kind === "column") {
      loc.list.splice(loc.index + (after ? 1 : 0), 0, id);
    } else if (sideAxis(side) === "h") {
      loc.list.splice(loc.index + (after ? 1 : 0), 0, id);
    } else {
      loc.zone.rows.splice(loc.row + (after ? 1 : 0), 0, [id]);
    }
    return null;
  }

  const { list, index, parent, depth } = loc;
  const bNode = loc.node;
  const insertAt = i => list.splice(i, 0, node);
  const parentAxisIsRow = parent === null ? false : parent.dir === "row";

  // Beside a top-level row: only above or below, as a row of its own.
  if (parent === null) {
    if (sideAxis(side) === "h" || typeof node !== "string" && node.dir !== "row") throw new OpError("bad-target", "A top-level row has rows above and below only");
    const row = typeof node === "string" ? { id: makeId("ct_", collectIds(page)), dir: "row", children: [id] } : node;
    list.splice(index + (after ? 1 : 0), 0, row);
    if (reset) freeAllRowHeights(page);
    return null;
  }

  const along = parentAxisIsRow ? sideAxis(side) === "h" : sideAxis(side) === "v";
  if (along) {
    insertAt(index + (after ? 1 : 0));
    if (reset) resetChildren(page, parent);
    return null;
  }

  // Across the parent's axis: the target needs a container around it.
  if (typeof bNode !== "string") throw new OpError("bad-target", "Can't put a container beside another across its parent's axis");
  if (typeof node !== "string") throw new OpError("bad-target", "Can't wrap with a container");

  if (parentAxisIsRow && depth >= MAX_DEPTH) {
    // A row at the deepest level can't hold another col. Under strictDepth
    // that is a refusal; otherwise the new card goes beside the whole row, in
    // the col above it.
    if (strictDepth) throw depthError();
    const pLoc = locate(page, parent.id);
    pLoc.list.splice(pLoc.index + (after ? 1 : 0), 0, id);
    if (reset) resetChildren(page, pLoc.parent);
    return null;
  }

  // Wrap: a col (in a row) or a row (in a col). It takes the target's size and
  // lock on the parent's axis; the target starts clean inside it.
  const axis = axisIn(parent);
  const el = page.elements[bNode];
  const wrapper = { id: makeId("ct_", collectIds(page)), dir: parentAxisIsRow ? "col" : "row" };
  if (el.size?.[axis] !== undefined) {
    wrapper.size = { [axis]: el.size[axis] };
    if (isLocked(el, axis)) wrapper.lock = [axis];
  }
  delete el.size;
  delete el.lock;
  wrapper.children = after ? [bNode, id] : [id, bNode];
  list[index] = wrapper;
  return beside;
}

// --- public ops ----------------------------------------------------------

const withOpts = o => ({ resetSiblings: true, strictDepth: false, theme: null, ...(o || {}) });

// Under strictDepth a result nested deeper than MAX_DEPTH is refused, whatever
// made it (a container moved into a deep spot, say).
function checkDepth(page, strictDepth) {
  if (!strictDepth) return;
  for (const zone of Object.values(page.zones)) {
    if (zone.kind === "content" && maxDepth(zone.rows) > MAX_DEPTH) throw depthError();
  }
}

/**
 * Adds `element` ({ type, size?, lock?, props?, ... }; an optional valid
 * unused `id` is kept, else one is made) at `target`.
 *   { zone, row, index }        band: that row, that place (row === rows.length: a new row)
 *   { zone, row, index, span }  band: rows row..row+span-1, at `index` in each
 *                               (clamped to the row); rows past the end are opened.
 *                               Throws "span-crossing" if it would cross a span.
 *   { zone, index }             band: reading-order index; column: place
 *   { zone, append: true }      a click add: a band's last row if under its cap,
 *                               else a new row if the row limit allows, else
 *                               throws "rowCap" / "maxRows" (params { max });
 *                               a column's end; content: a new last row.
 *                               Needs opts.theme for a band.
 *   { zone, newRowAt }          content: a new top-level row (also frees all row heights)
 *   { beside, side }            next to `beside`; makes or reuses the containers
 * Returns { page, lineage, created }; `lineage` has { created: beside } when
 * the insert wrapped it in a new container (the v1 split).
 * opts:
 *   resetSiblings (default true)  see the header;
 *   strictDepth (default false)   a target past 3 levels throws "depth" instead
 *                                 of landing one level up;
 *   theme                         the theme by value, for append.
 */
export function insert(page, element, target, opts) {
  const { resetSiblings, strictDepth, theme } = withOpts(opts);
  const out = clone(page);
  const taken = collectIds(out);
  const { id: wanted, ...rest } = element || {};
  const id = typeof wanted === "string" && /^[a-z][a-z0-9_-]{0,39}$/.test(wanted) && !taken.has(wanted) ? wanted : makeId("el_", taken);
  out.elements[id] = clone(rest);
  const from = attach(out, id, target, { reset: resetSiblings, strictDepth, theme });
  tidyAll(out);
  checkDepth(out, strictDepth);
  return { page: out, lineage: from ? { [id]: from } : {}, created: id };
}

function tidyAll(page) {
  Object.values(page.zones).forEach(z => tidyZone(page, z));
}

/**
 * Removes an element, or a whole container with everything in it. A top-level
 * row or a container left with one child collapses (see tidy). Returns
 * { page, lineage: {}, absorb } where `absorb` is { removedId: survivorId }
 * when a 2-child container shrank to its survivor.
 * opts.resetSiblings (default true): the unlocked rest of the container goes
 * back to auto; removing a whole row frees all row heights.
 */
export function remove(page, id, opts) {
  const { resetSiblings } = withOpts(opts);
  const out = clone(page);
  const { absorb } = detach(out, id, { reset: resetSiblings, drop: true });
  tidyAll(out);
  return { page: out, lineage: {}, absorb };
}

/**
 * Moves an element (or a content container) to `target`. Its unlocked sizes go
 * back to auto; locked ones travel with it (decision 7). Target indexes count
 * on the page *after* it left. Takes every target and option insert() does.
 * Returns { page, lineage: {} }.
 */
export function move(page, id, target, opts) {
  const { resetSiblings, strictDepth, theme } = withOpts(opts);
  const out = clone(page);
  const at = locate(out, id);
  if (!at) throw new OpError("unknown-id", "No such id on the page: " + id);
  if (at.kind === "content" && typeof at.node === "object") {
    const inside = new Set(subtreeIds(at.node));
    if (target.beside !== undefined && inside.has(target.beside)) throw new OpError("bad-target", "Can't move into itself");
  }
  if (target.beside === id) throw new OpError("bad-target", "Can't move beside itself");
  const { node } = detach(out, id, { reset: resetSiblings, drop: false });
  const holder = holderOf(out, node);
  AXES.forEach(a => freeAxis(holder, a));
  attach(out, node, target, { reset: resetSiblings, strictDepth, theme });
  tidyAll(out);
  checkDepth(out, strictDepth);
  return { page: out, lineage: {} };
}

/**
 * Splits `id` into a container of two: dir "col" puts a new element of the
 * same type below it, "row" to its right. The container takes the element's
 * size on the parent's axis. Returns { page, lineage: { newId: id }, created }.
 * If the parent is already such a container, it is just an add next to it.
 */
export function wrap(page, id, dir) {
  if (dir !== "col" && dir !== "row") throw new OpError("bad-target", "dir is 'col' or 'row'");
  const src = page.elements[id];
  if (!src) throw new OpError("unknown-id", "No such element: " + id);
  const r = insert(page, { type: src.type }, { beside: id, side: dir === "col" ? "bottom" : "right" });
  return { page: r.page, lineage: { [r.created]: id }, created: r.created };
}

/**
 * Makes a slicer or KPI span a run of consecutive rows of its band.
 * `rows` is a count (from its first row down) or [first, last] inclusive;
 * row indexes may be one past the end to start a new row. Throws if the
 * result would cross another span. Returns { page, lineage: {} }.
 */
export function setSpan(page, id, rows) {
  const out = clone(page);
  const loc = locate(out, id);
  if (!loc || loc.kind !== "band") throw new OpError("bad-target", "Only an element of a band can span rows");
  const zone = loc.zone;
  const [first, last] = Array.isArray(rows) ? rows : [loc.row, loc.row + rows - 1];
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 0 || last < first || last > zone.rows.length) {
    throw new OpError("bad-span", "Bad row range");
  }
  const at = loc.index;
  zone.rows = zone.rows.map(r => r.filter(x => x !== id));
  for (let r = first; r <= last; r++) {
    if (!zone.rows[r]) zone.rows[r] = [];
    zone.rows[r].splice(Math.min(at, zone.rows[r].length), 0, id);
  }
  zone.rows = zone.rows.filter(r => r.length > 0);
  if (!spansConsistent(zone.rows)) throw new OpError("span-crossing", "The span would cross another one");
  return { page: out, lineage: {} };
}

// Spans must be contiguous and must not cross.
function spansConsistent(rows) {
  const where = new Map();
  rows.forEach((row, r) => row.forEach((id, i) => {
    if (!where.has(id)) where.set(id, []);
    where.get(id).push([r, i]);
  }));
  for (const spots of where.values()) {
    for (let k = 1; k < spots.length; k++) if (spots[k][0] !== spots[k - 1][0] + 1) return false;
  }
  const ids = [...where.keys()].filter(id => where.get(id).length > 1 || true);
  for (let a = 0; a < ids.length; a++) {
    for (let b = a + 1; b < ids.length; b++) {
      const A = new Map(where.get(ids[a]));
      let dir = 0;
      for (const [r, ib] of where.get(ids[b])) {
        if (!A.has(r)) continue;
        const d = Math.sign(A.get(r) - ib);
        if (dir !== 0 && d !== dir) return false;
        dir = d;
      }
    }
  }
  return true;
}

/**
 * Sets one axis ("w" or "h") of an element's or container's size.
 *   value   a number > 0 sets it; null clears it (and its lock); undefined keeps it
 *   lock    true locks it (needs a size), false unlocks (the size stays, now
 *           soft, as v1 keeps a width on unlock); undefined keeps the lock
 * Returns { page, lineage: {} }.
 */
export function setSize(page, id, axis, value, lock) {
  if (!AXES.includes(axis)) throw new OpError("bad-axis", "axis is 'w' or 'h'");
  const out = clone(page);
  const loc = locate(out, id);
  if (!loc) throw new OpError("unknown-id", "No such id on the page: " + id);
  const holder = loc.kind === "content" ? holderOf(out, loc.node) : out.elements[id];
  if (value === null) {
    dropAxis(holder, axis);
  } else if (value !== undefined) {
    if (!isNum(value)) throw new OpError("bad-size", "A size is a number above 0");
    holder.size = { ...(holder.size || {}), [axis]: value };
  }
  if (lock === true) {
    if (holder.size?.[axis] === undefined) throw new OpError("lock-needs-size", "A locked axis needs a size");
    holder.lock = AXES.filter(a => a === axis || isLocked(holder, a));
  } else if (lock === false) {
    holder.lock = (holder.lock || []).filter(a => a !== axis);
  }
  tidySize(holder);
  return { page: out, lineage: {} };
}

// --- helpers for the handlers' refusals ------------------------------------

/**
 * What the v1 handlers check before an add or remove, read off the page:
 * the siblings of `id` in its container (and the axis they share) and which of
 * them are locked on that axis. A v1 chart row's "all locked" refusal is
 * { allLocked } of the siblings; the "removeUnlockRow" / "removeUnlockStack"
 * refusals are { allLocked } of the siblings *without* `id` (pass { without: true }).
 * Returns { axis, ids, lockedIds, allLocked }; null if `id` isn't in a content container.
 */
export function axisLocks(page, id, { without = false } = {}) {
  const loc = locate(page, id);
  if (!loc || loc.kind !== "content" || !loc.parent) return null;
  const axis = axisIn(loc.parent);
  const ids = loc.parent.children
    .map(c => (typeof c === "string" ? c : c.id))
    .filter(x => !(without && x === id));
  const lockedIds = ids.filter(x => isLocked(holderOf(page, loc.parent.children.find(c => (typeof c === "string" ? c : c.id) === x)), axis));
  return { axis, ids, lockedIds, allLocked: ids.length > 0 && lockedIds.length === ids.length };
}
