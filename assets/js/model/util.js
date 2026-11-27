// assets/js/model/util.js
//
// Small helpers shared by the model, state, layout and export modules. Pure:
// no DOM, no state, no t(), so it imports nothing and anything may import it.

/** The shape of every element, container and section id the app writes. */
export const ID_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;

/** A plain object (not null, not an array). */
export const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * The largest file or stored session the app reads: 1 MiB, 1024 * 1024. A
 * real one is a few tens of KB. Compared with File.size (bytes) before a file
 * is read, and with String.length (UTF-16 code units) on text: UTF-8 never
 * decodes to more code units than it has bytes, so text under the byte cap
 * stays under it.
 */
export const MAX_FILE_BYTES = 1024 * 1024;

/** A deep copy of JSON data. */
export const clone = v => JSON.parse(JSON.stringify(v));

/**
 * obj[key] if obj has its own `key`, else undefined. Keys from a file or a
 * theme ("constructor", "__proto__") never reach Object.prototype.
 */
export const own = (obj, key) => (obj != null && Object.hasOwn(obj, key) ? obj[key] : undefined);
