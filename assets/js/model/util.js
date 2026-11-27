// assets/js/model/util.js
//
// Small helpers shared by the model, state, layout, dnd, events and export
// modules. Pure: no DOM, no state, no t(), so it imports nothing and anything
// may import it.

// --- values ------------------------------------------------------------

/** A plain object (not null, not an array). */
export const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

/** A finite number. */
export const isNum = v => typeof v === "number" && Number.isFinite(v);

/** A finite number above 0. */
export const isPos = v => isNum(v) && v > 0;

/** A deep copy of JSON data. */
export const clone = v => JSON.parse(JSON.stringify(v));

/**
 * obj[key] if obj has its own `key`, else undefined. Keys from a file or a
 * theme ("constructor", "__proto__") never reach Object.prototype.
 */
export const own = (obj, key) => (obj != null && Object.hasOwn(obj, key) ? obj[key] : undefined);

// --- limits ------------------------------------------------------------

/**
 * The largest file or stored session the app reads: 1 MiB, 1024 * 1024. A
 * real one is a few tens of KB. Compared with File.size (bytes) before a file
 * is read, and with String.length (UTF-16 code units) on text: UTF-8 never
 * decodes to more code units than it has bytes, so text under the byte cap
 * stays under it.
 */
export const MAX_FILE_BYTES = 1024 * 1024;

/** The highest per-row cap a page or theme may set (slicers or KPIs per band row). */
export const MAX_PER_ROW = 12;

/** The canvas preview's scale, screen px per canvas px, before the viewport shrinks it. */
export const DEFAULT_SCALE = 0.4;

/** A KPI card's minimum width, canvas px. KPIs have no theme minimum. */
export const MIN_KPI_WIDTH = 50;

// --- ids ---------------------------------------------------------------

/** The shape of every element, container and section id the app writes. */
export const ID_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;

/**
 * A fresh id, `prefix` ("el_" or "ct_") plus six base36 chars, that is not in
 * `taken`; it is added to it.
 */
export function freshId(taken, prefix) {
  let id;
  do {
    let s = "";
    for (let i = 0; i < 6; i++) s += Math.floor(Math.random() * 36).toString(36);
    id = prefix + s;
  } while (taken.has(id));
  taken.add(id);
  return id;
}

// --- page and layout lookups -------------------------------------------

/** Whether `holder` (an element or container) is locked on `axis`, with a size to lock it to. */
/** A per-row count from any input: parseInt, a non-number becomes `max`,
 *  then clamped to [min, max]. The one rule behind every per-row cap (the
 *  engine's context, the sidebar selects in state.js, migration). */
export function clampCount(value, min, max) {
  const n = Number.parseInt(value, 10);
  if (Number.isNaN(n)) return max;
  return Math.min(max, Math.max(min, n));
}

export function isLocked(holder, axis) {
  return !!(holder && Array.isArray(holder.lock) && holder.lock.includes(axis) && Number.isFinite(holder.size?.[axis]));
}

/** The element ids under a content node (an id or a container), in order. */
export function elementsUnder(node) {
  if (typeof node === "string") return [node];
  return isObj(node) && Array.isArray(node.children) ? node.children.flatMap(elementsUnder) : [];
}

/** Every top-level content row on the page, in theme section order. */
export function topLevelRows(page, theme) {
  return (theme?.sections || []).flatMap(s => {
    const zone = s.type === "charts" ? own(page.zones, s.id) : null;
    return zone?.kind === "content" ? zone.rows : [];
  });
}

/** The solved box of an element or container: { x, y, w, h }, or null. */
export const boxOf = (layout, id) => layout?.boxes?.get(id) ?? layout?.containers?.get(id) ?? null;

// --- files -------------------------------------------------------------

/** "2026-11-27-14-05-09": the UTC time of `date` for a file name. */
export const fileTimestamp = (date = new Date()) => date.toISOString().slice(0, 19).replace(/[T:]/g, "-");
