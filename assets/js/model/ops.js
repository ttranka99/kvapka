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
// and only lose empty rows). An op that can't be done (unknown id, a move into
// itself) throws an OpError with a stable `code` and, where a message needs
// them, `params`. Content nests to any depth (decision F1): a split never
// fails for depth, only the engine's fit can refuse it. Whether an edit *fits*
// the canvas is the engine's question, not an op's; the one theme rule an op
// checks is the click-add append (the per-row cap; bands have no row limit).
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
//   - an element added to a band row or a column (an insert, or a move from
//     another row) resets its new mates' unlocked widths (band) or heights
//     (column), as soft sizes hold only until the next addition (decision H2).

import { collectIds, bandLimits } from "./reflow.js";
import { cleanTitle, cleanShares, CHART_TYPE_VALUES, elementIdsInReadingOrder, cleanHeader, cleanHeaderText } from "./page.js";
import { ID_PATTERN, clone, freshId, isPos, own } from "./util.js";

export class OpError extends Error {
  constructor(code, message, params) {
    super(message);
    this.name = "OpError";
    this.code = code;
    if (params) this.params = params;
  }
}

const AXES = ["w", "h"];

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

// The lock flag alone, size or not (unlike model/util.js isLocked(), which
// also wants a size, hence the other name): ops
// read it while they are still rewriting a holder's size.
const hasLockFlag = (holder, axis) => !!holder?.lock?.includes(axis);

function tidySize(holder) {
  if (holder.size) {
    AXES.forEach(a => { if (!isPos(holder.size[a])) delete holder.size[a]; });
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
  if (!hasLockFlag(holder, axis)) dropAxis(holder, axis);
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
        const locked = hasLockFlag(node, axis);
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
function attach(page, node, target, { reset, theme }) {
  const id = typeof node === "string" ? node : node.id;

  if (target.beside !== undefined) return attachBeside(page, node, id, target, reset);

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
    zone.rows.splice(at, 0, { id: freshId(collectIds(page), "ct_"), dir: "row", children: [id] });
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
// (a band has no row limit, decision G4; the page height is checked by the
// caller through the engine). Refuses with rowCap when the cap itself is 0.
// A column takes it at the end, content in a new last row.
function attachAppend(page, node, id, zoneKey, zone, theme) {
  if (typeof node !== "string") throw new OpError("bad-target", "Only an element can be appended");
  if (zone.kind === "column") { zone.items.push(id); return null; }
  if (zone.kind === "content") {
    zone.rows.push({ id: freshId(collectIds(page), "ct_"), dir: "row", children: [id] });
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
  const cap = lim.capOf(zone.rows.length);
  if (cap < 1) throw new OpError("rowCap", "The band's next row takes no items", { max: lim.capOf(Math.max(0, last)) });
  zone.rows.push([id]);
  return null;
}

function attachBeside(page, node, id, target, reset) {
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

  const { list, index, parent } = loc;
  const bNode = loc.node;

  // Beside a top-level row: only above or below, as a row of its own.
  if (parent === null) {
    if (sideAxis(side) === "h" || typeof node !== "string" && node.dir !== "row") throw new OpError("bad-target", "A top-level row has rows above and below only");
    const row = typeof node === "string" ? { id: freshId(collectIds(page), "ct_"), dir: "row", children: [id] } : node;
    list.splice(index + (after ? 1 : 0), 0, row);
    if (reset) freeAllRowHeights(page);
    return null;
  }

  const along = parent.dir === "row" ? sideAxis(side) === "h" : sideAxis(side) === "v";
  if (along) {
    list.splice(index + (after ? 1 : 0), 0, ...fitDir(node, parent.dir));
    if (reset) resetChildren(page, parent);
    return null;
  }

  // Across the parent's axis. A container there already runs that way (dirs
  // alternate), so the card joins it at that end: beside the whole group.
  if (typeof bNode !== "string") {
    const kids = fitDir(node, bNode.dir);
    bNode.children.splice(after ? bNode.children.length : 0, 0, ...kids);
    if (reset) resetChildren(page, bNode);
    return null;
  }

  // A chart: wrap it and the card in a container of the other direction, at
  // any depth (decision F1). It takes the target's size and lock on the
  // parent's axis; the target starts clean inside it.
  const axis = axisIn(parent);
  const el = page.elements[bNode];
  const wrapper = { id: freshId(collectIds(page), "ct_"), dir: parent.dir === "row" ? "col" : "row" };
  if (el.size?.[axis] !== undefined) {
    wrapper.size = { [axis]: el.size[axis] };
    if (hasLockFlag(el, axis)) wrapper.lock = [axis];
  }
  delete el.size;
  delete el.lock;
  const kids = fitDir(node, wrapper.dir);
  wrapper.children = after ? [bNode, ...kids] : [...kids, bNode];
  list[index] = wrapper;
  return beside;
}

// What `node` becomes as children of a container of direction `dir`: itself,
// or, for a container running the same way, its children (dirs alternate).
function fitDir(node, dir) {
  return typeof node !== "string" && node.dir === dir ? node.children : [node];
}

// --- public ops ----------------------------------------------------------

// strictDepth is retired (decision F1: no depth cap); callers may still pass it.
const withOpts = o => ({ resetSiblings: true, theme: null, ...(o || {}) });

/**
 * Adds `element` ({ type, size?, lock?, props?, ... }; an optional valid
 * unused `id` is kept, else one is made) at `target`.
 *   { zone, row, index }        band: that row, that place (row === rows.length: a new row)
 *   { zone, row, index, span }  band: rows row..row+span-1, at `index` in each
 *                               (clamped to the row); rows past the end are opened.
 *                               Throws "span-crossing" if it would cross a span.
 *   { zone, index }             band: reading-order index; column: place
 *   { zone, append: true }      a click add: a band's last row if under its cap,
 *                               else a new row (no row limit; the page height
 *                               decides, in the caller's solve); throws "rowCap"
 *                               (params { max }) if a row takes nothing;
 *                               a column's end; content: a new last row.
 *                               Needs opts.theme for a band.
 *   { zone, newRowAt }          content: a new top-level row (also frees all row heights)
 *   { beside, side }            next to `beside`; makes or reuses the containers.
 *                               Across its parent's axis a chart is wrapped in
 *                               a new container with the card; a container
 *                               takes the card at that end (beside the group).
 * Returns { page, lineage, created }; `lineage` has { created: beside } when
 * the insert wrapped it in a new container (the v1 split).
 * opts:
 *   resetSiblings (default true)  see the header;
 *   theme                         the theme by value, for append.
 */
export function insert(page, element, target, opts) {
  const { resetSiblings, theme } = withOpts(opts);
  let out = clone(page);
  const taken = collectIds(out);
  const { id: wanted, ...rest } = element || {};
  const id = typeof wanted === "string" && ID_PATTERN.test(wanted) && !taken.has(wanted) ? wanted : freshId(taken, "el_");
  out.elements[id] = clone(rest);
  const from = attach(out, id, target, { reset: resetSiblings, theme });
  if (target.span === undefined && rest.type === "slicer" && rest.props?.slicerMode === "list") out = spanNewList(out, id, theme);
  if (resetSiblings) resetReceivers(out, id, null);
  tidyAll(out);
  settleShares(page, out);
  return { page: out, lineage: from ? { [id]: from } : {}, created: id };
}

// A new list slicer starts two rows tall (V-D8), in the same edit as the add.
// It covers the row it landed in and the one below; the last row has none, so
// then it takes the row above when that has room, else the band grows a row.
// A span that would cross another one is skipped: the list stays one row.
function spanNewList(page, id, theme) {
  const loc = locate(page, id);
  if (!loc || loc.kind !== "band") return page;
  const rows = loc.zone.rows;
  const r = loc.row;
  const lim = theme ? bandLimits(page, theme, loc.zoneKey) : null;
  const room = k => !lim || rows[k].length < lim.capOf(k);
  const below = r + 1 < rows.length ? (room(r + 1) ? [[r, r + 1]] : []) : [[r, r + 1]];
  const above = r > 0 && room(r - 1) ? [[r - 1, r]] : [];
  const spans = r + 1 < rows.length ? [...below, ...above] : [...above, ...below];
  for (const range of spans) {
    try {
      return setSpan(page, id, range).page;
    } catch (error) {
      if (!error || error.name !== "OpError") throw error;
    }
  }
  return page;
}

// An addition to a band row or a column resets the receiving siblings' soft
// sizes (decision H2); locks stay (freeAxis). `from` holds a move's source
// row-mates or column-mates: a reorder inside them is no addition. Content
// containers already reset in attach.
function resetReceivers(page, id, from) {
  const loc = locate(page, id);
  if (!loc || (loc.kind !== "band" && loc.kind !== "column")) return;
  const axis = loc.kind === "band" ? "w" : "h";
  const lists = loc.kind === "band" ? loc.zone.rows.filter(r => r.includes(id)) : [loc.list];
  lists.forEach(list => {
    const mates = list.filter(x => x !== id);
    if (from && from.some(src => src.length === mates.length && mates.every(x => src.includes(x)))) return;
    mates.forEach(x => freeAxis(page.elements[x], axis));
  });
}

// A band or column card's mates before a move, per row it sits in.
function matesOf(page, id) {
  const loc = locate(page, id);
  if (!loc || (loc.kind !== "band" && loc.kind !== "column")) return null;
  const lists = loc.kind === "band" ? loc.zone.rows.filter(r => r.includes(id)) : [loc.list];
  return lists.map(l => l.filter(x => x !== id));
}

// Row shares (V-D8) belong to rows, not cards: an op that adds or removes a
// band row, or empties a row and fills another, takes them back to uniform.
// A card moving between rows that both stay keeps them.
function settleShares(from, out) {
  Object.entries(out.zones).forEach(([key, zone]) => {
    if (zone.kind !== "band" || zone.rowShares === undefined) return;
    const before = from.zones[key]?.rows;
    const same = Array.isArray(before) && before.length === zone.rows.length
      && zone.rows.every((row, i) => row.length > 0 && before[i].some(id => row.includes(id)));
    if (!same) delete zone.rowShares;
  });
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
  settleShares(page, out);
  return { page: out, lineage: {}, absorb };
}

/**
 * Moves an element (or a content container) to `target`. Its unlocked sizes go
 * back to auto; locked ones travel with it (decision 7). Target indexes count
 * on the page *after* it left. Takes every target and option insert() does
 * (a band target with `span` puts it in that many rows from the drop row).
 * Returns { page, lineage: {} }.
 */
export function move(page, id, target, opts) {
  const { resetSiblings, theme } = withOpts(opts);
  const out = clone(page);
  const at = locate(out, id);
  if (!at) throw new OpError("unknown-id", "No such id on the page: " + id);
  if (at.kind === "content" && typeof at.node === "object") {
    const inside = new Set(subtreeIds(at.node));
    if (target.beside !== undefined && inside.has(target.beside)) throw new OpError("bad-target", "Can't move into itself");
  }
  if (target.beside === id) throw new OpError("bad-target", "Can't move beside itself");
  const mates = matesOf(out, id);
  const { node } = detach(out, id, { reset: resetSiblings, drop: false });
  const holder = holderOf(out, node);
  AXES.forEach(a => freeAxis(holder, a));
  attach(out, node, target, { reset: resetSiblings, theme });
  if (resetSiblings && typeof node === "string") resetReceivers(out, id, mates);
  tidyAll(out);
  settleShares(page, out);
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
 * How many band rows `id` covers (1 for a plain card; 1 too for an id that is
 * not in a band). A moved span keeps this count (decision G2).
 */
export function spanOf(page, id) {
  const loc = locate(page, id);
  if (!loc || loc.kind !== "band") return 1;
  return loc.zone.rows.filter(r => r.includes(id)).length || 1;
}

/** The two slicer kinds (decision V-D7): one type, a mode in props.slicerMode. */
export const SLICER_MODES = ["dropdown", "list"];

/**
 * A slicer's mode: props.slicerMode when it holds one, else from its shape,
 * so old projects need no migration: a slicer spanning rows is a list, any
 * other a dropdown. null for an element that isn't a slicer.
 */
export function slicerModeOf(page, id) {
  const el = page?.elements?.[id];
  if (!el || el.type !== "slicer") return null;
  const mode = el.props?.slicerMode;
  if (SLICER_MODES.includes(mode)) return mode;
  return spanOf(page, id) > 1 ? "list" : "dropdown";
}

/**
 * The chart kinds (v10): one chart type, its Power BI kind in props.chartType,
 * in the library's order (Power BI's). Their visualType is in
 * export/visualTemplates.js CHART_KIND_PBIR.
 */
export const CHART_KINDS = CHART_TYPE_VALUES;

/**
 * A chart's kind: props.chartType when it holds one, else "line", which is
 * what every chart exported as before v10 (no migration). null for an
 * element that isn't a chart.
 */
export function chartKindOf(page, id) {
  const el = page?.elements?.[id];
  if (!el || el.type !== "chart") return null;
  const kind = el.props?.chartType;
  return CHART_KINDS.includes(kind) ? kind : "line";
}

/**
 * Every element's canvas number ("Pie chart 2"), in reading order: among its
 * type, and a chart among the charts of its kind. Never stored.
 */
export function kindNumbers(page, theme) {
  const counts = new Map();
  const out = new Map();
  elementIdsInReadingOrder(page, theme).forEach(id => {
    const type = page.elements[id]?.type;
    const key = type === "chart" ? "chart:" + chartKindOf(page, id) : type;
    const n = (counts.get(key) || 0) + 1;
    counts.set(key, n);
    out.set(id, n);
  });
  return out;
}

/** The props a library variant stores on a new element ({ slicerMode } for a slicer, { chartType } for a chart), or null. */
export function variantProps(type, variant) {
  if (type === "slicer" && SLICER_MODES.includes(variant)) return { slicerMode: variant };
  if (type === "chart" && CHART_KINDS.includes(variant)) return { chartType: variant };
  return null;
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
  settleShares(page, out);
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
  const ids = [...where.keys()];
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
    if (!isPos(value)) throw new OpError("bad-size", "A size is a number above 0");
    holder.size = { ...(holder.size || {}), [axis]: value };
  }
  if (lock === true) {
    if (holder.size?.[axis] === undefined) throw new OpError("lock-needs-size", "A locked axis needs a size");
    holder.lock = AXES.filter(a => a === axis || hasLockFlag(holder, a));
  } else if (lock === false) {
    holder.lock = (holder.lock || []).filter(a => a !== axis);
  }
  tidySize(holder);
  return { page: out, lineage: {} };
}

/**
 * Sets how a band's rows share its height (V-D8): `shares` has one number
 * above 0 per row. It is rescaled to add up to the row count; all equal (or
 * null) clears it back to uniform. Returns { page, lineage: {} }.
 */
export function setRowShares(page, zoneKey, shares) {
  const out = clone(page);
  const zone = own(out.zones, zoneKey);
  if (!zone || zone.kind !== "band") throw new OpError("bad-target", "No such band: " + zoneKey);
  if (shares === null || shares === undefined) {
    delete zone.rowShares;
    return { page: out, lineage: {} };
  }
  const clean = cleanShares(shares, zone.rows.length);
  if (!clean) throw new OpError("bad-size", "rowShares needs one number above 0 per row");
  if (clean.value.every(v => Math.abs(v - 1) < 1e-9)) delete zone.rowShares;
  else zone.rowShares = clean.value;
  return { page: out, lineage: {} };
}

/**
 * Merges `patch` into an element's props. A key set to "" or null is deleted;
 * a title is cleaned like normalize() does (trimmed, capped), and one that
 * cleans to nothing is deleted. Returns { page, lineage: {} }.
 */
export function setProps(page, id, patch) {
  const out = clone(page);
  if (!locate(out, id) || !out.elements[id]) throw new OpError("unknown-id", "No such id on the page: " + id);
  const props = { ...(out.elements[id].props || {}) };
  for (const [key, value] of Object.entries(patch || {})) {
    const v = key === "title" ? cleanTitle(value) : value;
    if (v === "" || v === null || v === undefined) delete props[key]; else props[key] = v;
  }
  out.elements[id].props = props;
  return { page: out, lineage: {} };
}

/**
 * Merges `patch` into the page's header overrides, `settings.header`
 * (decision HD5). A key set to null or undefined is deleted (back to the
 * theme's value), a header left empty is removed, and `patch === null`
 * clears it all. Invalid values are dropped as normalize() drops them. The
 * one writer for every header edit. Returns { page, lineage: {} }.
 */
export function setHeader(page, patch) {
  const out = clone(page);
  const settings = out.settings || (out.settings = {});
  const merged = patch === null ? {} : { ...(settings.header || {}) };
  for (const [key, value] of Object.entries(patch || {})) {
    if (value === null || value === undefined) delete merged[key]; else merged[key] = value;
  }
  const header = cleanHeader(merged);
  if (header) settings.header = header; else delete settings.header;
  return { page: out, lineage: {} };
}

/**
 * Sets the page header's own text, `settings.headerText`. Cleaned like
 * normalize() does (trimmed, 1 to 120 chars); null, empty or invalid text
 * removes it, so the header shows the page's name again. Returns
 * { page, lineage: {} }.
 */
export function setHeaderText(page, text) {
  const out = clone(page);
  const settings = out.settings || (out.settings = {});
  const clean = cleanHeaderText(text);
  if (clean === null) delete settings.headerText; else settings.headerText = clean;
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
  const lockedIds = ids.filter(x => hasLockFlag(holderOf(page, loc.parent.children.find(c => (typeof c === "string" ? c : c.id) === x)), axis));
  return { axis, ids, lockedIds, allLocked: ids.length > 0 && lockedIds.length === ids.length };
}
