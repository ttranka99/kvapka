// assets/js/model/page.js
//
// The v2 page format: constants, id helpers, walk helpers, validate() and
// normalize(). Pure: no DOM, no state, no t(), so Node tests and the docs can
// use it as is. The contract is docs/page-format.md; docs/schema/page-2.json
// is the machine-readable part of it.
//
//   validate(page)          strict check, never throws, no theme needed
//   normalize(page, theme)  semantic repair against a theme, never mutates,
//                           and its result always passes validate()

import { isVerticalPlacement } from "../theme/themeModel.js";
import { ID_PATTERN, MAX_PER_ROW, isObj, isNum, clone, own, freshId, elementsUnder } from "./util.js";

export const PAGE_FORMAT = "kvapka/page";
const PAGE_VERSION = 2;


// The three zone kinds, and which element types each zone takes. Data, not
// code. "slicers" says whether the zone is the slicer zone (key "slicers") or
// any other zone of that kind. A type that is not listed here (an unknown
// type) goes anywhere.
//
// `home` marks the zones a type is placed in when it has nowhere else to go
// (an orphan, or a zone the theme dropped). A KPI may sit in the slicer band,
// the slicer column and content too (decision 2), but it is only ever *sent*
// to a KPI band, so a theme without KPI bands still drops its KPIs (v1 parity).
export const ZONE_RULES = Object.freeze({
  slicer: Object.freeze([
    Object.freeze({ kind: "band", slicers: true, home: true }),
    Object.freeze({ kind: "column", slicers: true, home: true })
  ]),
  kpi: Object.freeze([
    Object.freeze({ kind: "band", slicers: false, home: true }),
    Object.freeze({ kind: "band", slicers: true }),
    Object.freeze({ kind: "column", slicers: true }),
    Object.freeze({ kind: "content", slicers: false })
  ]),
  chart: Object.freeze([Object.freeze({ kind: "content", slicers: false, home: true })])
});

/** May an element of this type sit in the zone with this key and kind? */
export function zoneAccepts(type, zoneKey, kind) {
  const rules = own(ZONE_RULES, type);
  if (!rules) return true;
  const isSlicers = zoneKey === "slicers";
  return rules.some(r => r.kind === kind && r.slicers === isSlicers);
}

/** Is this zone one an element of this type is sent to when it has no place (ZONE_RULES home)? */
export function zoneIsHome(type, zoneKey, kind) {
  const rules = own(ZONE_RULES, type);
  if (!rules) return true;
  const isSlicers = zoneKey === "slicers";
  return rules.some(r => r.home && r.kind === kind && r.slicers === isSlicers);
}

const codes = list => Object.freeze(Object.fromEntries(list.map(c => [c.toUpperCase().replace(/-/g, "_"), c])));

export const VALIDATION_CODES = codes([
  "not-object", "unknown-key", "missing-key",
  "bad-format", "bad-version", "bad-theme", "bad-settings", "bad-max-per-row",
  "bad-column-width", "bad-column-fill", "bad-header", "bad-header-text", "bad-groups", "bad-meta",
  "bad-elements", "bad-id", "duplicate-id", "bad-element", "bad-type", "bad-size", "bad-lock",
  "lock-without-size", "bad-props", "bad-title", "bad-sample", "bad-slicer-mode", "bad-chart-type", "bad-style-overrides",
  "bad-zones", "bad-zone-key", "bad-zone", "bad-zone-kind", "bad-row-height", "bad-row-shares", "bad-rows", "bad-items",
  "empty-row", "bad-ref", "unknown-element", "duplicate-placement", "unplaced-element",
  "span-gap", "span-cross", "bad-container", "bad-dir", "dir-not-alternating", "bad-children",
  "small-container", "type-not-allowed"
]);

export const NORMALIZE_CODES = codes([
  "unknown-key-dropped", "header-repaired", "settings-repaired", "meta-repaired",
  "id-replaced", "element-dropped", "element-repaired",
  "size-dropped", "size-snapped", "lock-dropped", "lock-axis-changed",
  "zone-added", "zone-repaired", "zone-kind-changed", "zone-removed",
  "element-moved", "orphan-placed", "placement-dropped", "duplicate-placement-dropped",
  "span-repaired", "empty-row-removed", "container-added", "container-removed",
  "container-unwrapped", "dir-fixed"
]);

const opp = dir => (dir === "row" ? "col" : "row");
const esc = s => String(s).replace(/~/g, "~0").replace(/\//g, "~1");
const ptr = (...parts) => parts.map(p => "/" + esc(p)).join("");

// A page's header overrides (settings.header, decision HD5): each key null or
// missing for "the theme's". One check serves validate() and repairSettings().
export const HEADER_KEYS = ["height", "width", "align", "before"];
const HEADER_ALIGNS = ["left", "center", "right"];
export function headerValueOk(key, v) {
  if (v === null) return true;
  if (key === "height" || key === "width") return isNum(v) && v >= 0;
  if (key === "align") return HEADER_ALIGNS.includes(v);
  if (key === "before") return v === "end" || (typeof v === "string" && ID_PATTERN.test(v));
  return false;
}

/** settings.header with only its valid non-null keys, or null when none is left. */
export function cleanHeader(h) {
  if (!isObj(h)) return null;
  const out = {};
  HEADER_KEYS.forEach(k => {
    const v = own(h, k);
    if (v !== undefined && v !== null && headerValueOk(k, v)) out[k] = v;
  });
  return Object.keys(out).length ? out : null;
}

// The header's own text (settings.headerText). Missing means the page's
// name, so renaming the page renames an unset header. Content, not a
// layout input: it is not one of HEADER_KEYS and survives a theme switch.
export const HEADER_TEXT_MAX = 120;

/** settings.headerText trimmed, or null when it isn't a text of 1 to HEADER_TEXT_MAX chars. */
export function cleanHeaderText(v) {
  if (typeof v !== "string") return null;
  const s = v.trim();
  return s.length >= 1 && s.length <= HEADER_TEXT_MAX ? s : null;
}

const TOP_KEYS = ["format", "version", "theme", "settings", "elements", "zones", "groups", "meta"];
// A slicer's kind (props.slicerMode, decision V-D7). Missing means "from its
// rows" (model/ops.js slicerModeOf), so it is optional.
const SLICER_MODE_VALUES = ["dropdown", "list"];
// A chart's kind (props.chartType, v10). Missing means a line chart (model/ops.js
// chartKindOf), so it is optional. ops.js re-exports it as CHART_KINDS, in the
// library's order (Power BI's).
export const CHART_TYPE_VALUES = [
  "barStacked", "columnStacked", "barClustered", "columnClustered",
  "line", "area", "areaStacked", "pie", "donut", "table", "treemap"
];

/** The longest visual title, in characters. */
export const MAX_TITLE_LENGTH = 120;

/**
 * A title as stored: control characters out, trimmed, cut to the cap. Returns
 * "" for nothing (the caller then drops the key). Not a string gives "".
 */
export function cleanTitle(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim().slice(0, MAX_TITLE_LENGTH).trim();
}

// The dummy data a visual is drawn with in visual mode (props.sample). Only
// the axis titles (chart), the label (KPI) and the shuffle seed are kept: the
// categories, values and items are always generated, so they can't break.
// Nothing here is exported to Power BI.
export const SAMPLE_TEXT_LIMITS = { xTitle: 40, yTitle: 40, label: 40 };
export const MAX_SAMPLE_SEED = 9999;
export const SAMPLE_KEYS = [...Object.keys(SAMPLE_TEXT_LIMITS), "seed"];
const validSeed = v => Number.isInteger(v) && v >= 0 && v <= MAX_SAMPLE_SEED;

const cleanText = (value, max) => (typeof value === "string"
  ? value.replace(/[\x00-\x1f\x7f-\x9f]/g, " ").trim().slice(0, max).trim()
  : "");

/**
 * props.sample as stored: only the known keys, strings cleaned and cut, the
 * seed an integer 0..9999 (0 is the default, so it is dropped), empty values
 * dropped. Old keys (series, categories, items, header, value) are dropped.
 * Not an object gives {}.
 */
export function cleanSample(raw) {
  const out = {};
  if (!isObj(raw)) return out;
  for (const [key, max] of Object.entries(SAMPLE_TEXT_LIMITS)) {
    const text = cleanText(raw[key], max);
    if (text) out[key] = text;
  }
  if (validSeed(raw.seed) && raw.seed > 0) out.seed = raw.seed;
  return out;
}

// What validate() says about one props.sample, as [pointer suffix, message]
// pairs: a non-object, an unknown key, a wrong type or a value over its cap.
function sampleProblems(sample) {
  if (!isObj(sample)) return [["", "props.sample must be an object."]];
  const out = [];
  for (const [key, value] of Object.entries(sample)) {
    if (key in SAMPLE_TEXT_LIMITS) {
      if (typeof value !== "string" || value.length > SAMPLE_TEXT_LIMITS[key]) out.push(["/" + key, "props.sample." + key + " must be a string of at most " + SAMPLE_TEXT_LIMITS[key] + " characters."]);
    } else if (key === "seed") {
      if (!validSeed(value)) out.push(["/seed", "props.sample.seed must be an integer from 0 to " + MAX_SAMPLE_SEED + "."]);
    } else out.push(["/" + esc(key), 'props.sample has the unknown key "' + key + '".']);
  }
  return out;
}

const ELEMENT_KEYS = ["type", "size", "lock", "props", "styleOverrides"];
const CONTAINER_KEYS = ["id", "dir", "size", "lock", "children"];
const AXES = ["w", "h"];

// ---------------------------------------------------------------- ids

function* eachContainer(page) {
  for (const [zoneKey, zone] of Object.entries(isObj(page?.zones) ? page.zones : {})) {
    if (!isObj(zone) || zone.kind !== "content" || !Array.isArray(zone.rows)) continue;
    const queue = zone.rows.map((node, i) => ({ node, parent: zone.rows, index: i, depth: 1, path: ptr("zones", zoneKey, "rows", i) }));
    while (queue.length) {
      const cur = queue.shift();
      if (!isObj(cur.node)) continue;
      yield { zoneKey, ...cur };
      if (Array.isArray(cur.node.children)) {
        cur.node.children.forEach((c, i) => queue.push({
          node: c, parent: cur.node.children, index: i, depth: cur.depth + 1, path: cur.path + "/children/" + i
        }));
      }
    }
  }
}

/** Every container on the page: { zoneKey, node, parent, index, depth, path }. */
export function containersOf(page) {
  return [...eachContainer(page)];
}

function usedIds(page) {
  const used = new Set(Object.keys(isObj(page?.elements) ? page.elements : {}));
  for (const c of eachContainer(page)) if (typeof c.node.id === "string") used.add(c.node.id);
  return used;
}

/** A new id ("el_xxxxxx", or "ct_xxxxxx" with prefix "ct"), unique on the page. */
export function makeId(page, prefix = "el") {
  return freshId(usedIds(page), prefix + "_");
}

// ---------------------------------------------------------------- walking

function bandIds(rows) {
  const seen = new Set();
  const out = [];
  for (const row of rows) for (const id of Array.isArray(row) ? row : []) {
    if (typeof id === "string" && !seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

function zoneIds(zone) {
  if (!isObj(zone)) return [];
  if (zone.kind === "band") return bandIds(Array.isArray(zone.rows) ? zone.rows : []);
  if (zone.kind === "column") return Array.isArray(zone.items) ? zone.items.filter(x => typeof x === "string") : [];
  if (zone.kind === "content") return Array.isArray(zone.rows) ? zone.rows.flatMap(elementsUnder) : [];
  return [];
}

function zoneOrder(page, theme) {
  const zones = isObj(page?.zones) ? page.zones : {};
  const fromTheme = (theme?.sections || []).map(s => s?.id).filter(id => typeof id === "string" && Object.hasOwn(zones, id));
  const rest = Object.keys(zones).filter(k => !fromTheme.includes(k));
  return [...new Set([...fromTheme, ...rest])];
}

/**
 * Element ids in reading order: zones in theme section order; band rows left
 * to right, top to bottom, a span counted at its first row; a column top to
 * bottom; content depth-first, left to right / top to bottom.
 */
export function elementIdsInReadingOrder(page, theme) {
  const out = [];
  const seen = new Set();
  for (const key of zoneOrder(page, theme)) {
    for (const id of zoneIds(page.zones[key])) if (!seen.has(id)) { seen.add(id); out.push(id); }
  }
  return out;
}

/**
 * Where an id sits: { zoneKey, node, parent, index, path, kind }, or null.
 * kind "element": node is the id string and parent the row, column list or
 * container children array that holds it (the first occurrence of a span).
 * kind "container": node is the container object.
 */
export function findNode(page, id) {
  const zones = isObj(page?.zones) ? page.zones : {};
  for (const [zoneKey, zone] of Object.entries(zones)) {
    if (!isObj(zone)) continue;
    if (zone.kind === "band" && Array.isArray(zone.rows)) {
      for (let r = 0; r < zone.rows.length; r++) {
        const row = zone.rows[r];
        const i = Array.isArray(row) ? row.indexOf(id) : -1;
        if (i >= 0) return { zoneKey, node: id, parent: row, index: i, path: ptr("zones", zoneKey, "rows", r, i), kind: "element" };
      }
    } else if (zone.kind === "column" && Array.isArray(zone.items)) {
      const i = zone.items.indexOf(id);
      if (i >= 0) return { zoneKey, node: id, parent: zone.items, index: i, path: ptr("zones", zoneKey, "items", i), kind: "element" };
    } else if (zone.kind === "content" && Array.isArray(zone.rows)) {
      const walk = (list, base) => {
        for (let i = 0; i < list.length; i++) {
          const n = list[i];
          if (n === id) return { zoneKey, node: id, parent: list, index: i, path: base + "/" + i, kind: "element" };
          if (isObj(n)) {
            if (n.id === id) return { zoneKey, node: n, parent: list, index: i, path: base + "/" + i, kind: "container" };
            if (Array.isArray(n.children)) {
              const hit = walk(n.children, base + "/" + i + "/children");
              if (hit) return hit;
            }
          }
        }
        return null;
      };
      const hit = walk(zone.rows, ptr("zones", zoneKey, "rows"));
      if (hit) return hit;
    }
  }
  return null;
}

// ---------------------------------------------------------------- validate

/** @returns {{ ok: boolean, errors: { path: string, code: string, message: string }[] }} */
export function validate(page) {
  const errors = [];
  const err = (path, code, message) => errors.push({ path, code, message });
  try {
    run(page, err);
  } catch (e) {
    err("", "not-object", "The page could not be read: " + (e?.message || e));
  }
  return { ok: errors.length === 0, errors };
}

function checkSizeLock(obj, path, err) {
  if (obj.size !== undefined) {
    if (!isObj(obj.size)) err(path + "/size", "bad-size", "size must be an object with w and/or h.");
    else {
      for (const [k, v] of Object.entries(obj.size)) {
        if (!AXES.includes(k)) err(path + "/size/" + esc(k), "unknown-key", 'Unknown key "' + k + '" in size.');
        else if (!isNum(v) || v <= 0) err(path + "/size/" + k, "bad-size", "size." + k + " must be a number greater than 0.");
      }
    }
  }
  if (obj.lock !== undefined) {
    const lock = obj.lock;
    const okShape = Array.isArray(lock) && lock.every(a => AXES.includes(a)) && new Set(lock).size === lock.length
      && lock.join() === AXES.filter(a => lock.includes(a)).join();
    if (!okShape) err(path + "/lock", "bad-lock", 'lock must be a list drawn from ["w","h"], without duplicates, in that order.');
    else {
      for (const a of lock) {
        if (!(isObj(obj.size) && isNum(obj.size[a]) && obj.size[a] > 0)) {
          err(path + "/lock", "lock-without-size", 'A locked axis needs a size on that axis ("' + a + '").');
        }
      }
    }
  }
}

function run(page, err) {
  if (!isObj(page)) return err("", "not-object", "A page must be a JSON object.");
  for (const k of Object.keys(page)) if (!TOP_KEYS.includes(k)) err("/" + esc(k), "unknown-key", 'Unknown key "' + k + '".');
  for (const k of TOP_KEYS) if (!(k in page)) err("/" + k, "missing-key", 'Missing key "' + k + '".');
  if ("format" in page && page.format !== PAGE_FORMAT) err("/format", "bad-format", 'format must be "' + PAGE_FORMAT + '".');
  if ("version" in page && page.version !== PAGE_VERSION) err("/version", "bad-version", "version must be " + PAGE_VERSION + ".");
  if ("theme" in page && (typeof page.theme !== "string" || !page.theme)) err("/theme", "bad-theme", "theme must be a non-empty theme id.");

  if ("settings" in page) {
    const s = page.settings;
    if (!isObj(s)) err("/settings", "bad-settings", "settings must be an object.");
    else {
      for (const k of Object.keys(s)) if (!["maxPerRow", "slicerColumnWidth", "slicerColumnFill", "header", "headerText"].includes(k)) err("/settings/" + esc(k), "unknown-key", 'Unknown key "' + k + '".');
      for (const k of ["maxPerRow", "slicerColumnWidth", "slicerColumnFill"]) if (!(k in s)) err("/settings/" + k, "missing-key", 'Missing key "' + k + '".');
      if ("maxPerRow" in s) {
        const m = s.maxPerRow;
        if (!isObj(m)) err("/settings/maxPerRow", "bad-max-per-row", "maxPerRow must be an object with slicers and kpis.");
        else {
          for (const k of Object.keys(m)) if (!["slicers", "kpis"].includes(k)) err("/settings/maxPerRow/" + esc(k), "unknown-key", 'Unknown key "' + k + '".');
          for (const k of ["slicers", "kpis"]) {
            if (!(k in m)) err("/settings/maxPerRow/" + k, "missing-key", 'Missing key "' + k + '".');
            else if (!Number.isInteger(m[k]) || m[k] < 1 || m[k] > MAX_PER_ROW) err("/settings/maxPerRow/" + k, "bad-max-per-row", "maxPerRow." + k + " must be an integer from 1 to " + MAX_PER_ROW + ".");
          }
        }
      }
      if ("slicerColumnWidth" in s && s.slicerColumnWidth !== null && !(isNum(s.slicerColumnWidth) && s.slicerColumnWidth >= 0)) {
        err("/settings/slicerColumnWidth", "bad-column-width", "slicerColumnWidth must be a number of 0 or more, or null.");
      }
      if ("headerText" in s && cleanHeaderText(s.headerText) === null) err("/settings/headerText", "bad-header-text", "headerText must be a text of 1 to 120 characters.");
      if ("slicerColumnFill" in s && typeof s.slicerColumnFill !== "boolean") err("/settings/slicerColumnFill", "bad-column-fill", "slicerColumnFill must be true or false.");
      if ("header" in s) {
        const h = s.header;
        if (!isObj(h)) err("/settings/header", "bad-header", "header must be an object.");
        else {
          for (const k of Object.keys(h)) {
            if (!HEADER_KEYS.includes(k)) err("/settings/header/" + esc(k), "unknown-key", 'Unknown key "' + k + '".');
            else if (!headerValueOk(k, h[k])) err("/settings/header/" + k, "bad-header", k === "align"
              ? 'header.align must be "left", "center", "right" or null.'
              : k === "before" ? 'header.before must be a section id, "end" or null.' : "header." + k + " must be a number of 0 or more, or null.");
          }
        }
      }
    }
  }
  if ("groups" in page && !(Array.isArray(page.groups) && page.groups.length === 0)) err("/groups", "bad-groups", "groups must be [] in version 2.");
  if ("meta" in page && !isObj(page.meta)) err("/meta", "bad-meta", "meta must be an object.");

  // ids: elements and containers share one namespace
  const ids = new Map();
  const elements = isObj(page.elements) ? page.elements : {};
  if ("elements" in page && !isObj(page.elements)) err("/elements", "bad-elements", "elements must be an object keyed by id.");
  for (const [id, el] of Object.entries(elements)) {
    const p = ptr("elements", id);
    if (!ID_PATTERN.test(id)) err(p, "bad-id", 'Id "' + id + '" must match ' + ID_PATTERN.source + ".");
    ids.set(id, p);
    if (!isObj(el)) { err(p, "bad-element", "An element must be an object."); continue; }
    for (const k of Object.keys(el)) if (!ELEMENT_KEYS.includes(k)) err(p + "/" + esc(k), "unknown-key", 'Unknown key "' + k + '".');
    if (!("type" in el)) err(p + "/type", "missing-key", 'Missing key "type".');
    else if (typeof el.type !== "string" || !el.type) err(p + "/type", "bad-type", "type must be a non-empty string.");
    checkSizeLock(el, p, err);
    if ("props" in el && !isObj(el.props)) err(p + "/props", "bad-props", "props must be an object.");
    else if (isObj(el.props) && "title" in el.props && typeof el.props.title !== "string") err(p + "/props/title", "bad-title", "props.title must be a string.");
    if (isObj(el.props) && "sample" in el.props) {
      for (const [suffix, message] of sampleProblems(el.props.sample)) err(p + "/props/sample" + suffix, "bad-sample", message);
    }
    if (isObj(el.props) && "slicerMode" in el.props && !SLICER_MODE_VALUES.includes(el.props.slicerMode)) {
      err(p + "/props/slicerMode", "bad-slicer-mode", 'props.slicerMode must be "dropdown" or "list".');
    }
    if (isObj(el.props) && "chartType" in el.props && !CHART_TYPE_VALUES.includes(el.props.chartType)) {
      err(p + "/props/chartType", "bad-chart-type", "props.chartType must be one of: " + CHART_TYPE_VALUES.join(", ") + ".");
    }
    if ("styleOverrides" in el && !(isObj(el.styleOverrides) && Object.keys(el.styleOverrides).length === 0)) {
      err(p + "/styleOverrides", "bad-style-overrides", "styleOverrides must be {} in version 2.");
    }
  }

  const placed = new Map(); // id -> path
  const placeOnce = (id, path, zoneKey, kind) => {
    if (typeof id !== "string") return err(path, "bad-ref", "A placement must be an element id (a string).");
    if (!Object.prototype.hasOwnProperty.call(elements, id)) return err(path, "unknown-element", 'No element has the id "' + id + '".');
    if (placed.has(id)) return err(path, "duplicate-placement", 'Element "' + id + '" is already placed at ' + placed.get(id) + ".");
    placed.set(id, path);
    const el = elements[id];
    if (isObj(el) && typeof el.type === "string" && !zoneAccepts(el.type, zoneKey, kind)) {
      err(path, "type-not-allowed", 'A "' + el.type + '" element cannot sit in the ' + kind + ' zone "' + zoneKey + '".');
    }
  };

  const zones = isObj(page.zones) ? page.zones : {};
  if ("zones" in page && !isObj(page.zones)) err("/zones", "bad-zones", "zones must be an object keyed by section id.");
  for (const [key, zone] of Object.entries(zones)) {
    const zp = ptr("zones", key);
    if (!key) err(zp, "bad-zone-key", "A zone key must not be empty.");
    if (!isObj(zone)) { err(zp, "bad-zone", "A zone must be an object."); continue; }
    const kind = zone.kind;
    if (!["band", "column", "content"].includes(kind)) { err(zp + "/kind", "bad-zone-kind", 'kind must be "band", "column" or "content".'); continue; }
    const isSlicers = key === "slicers";
    if ((kind === "column" && !isSlicers) || (kind === "content" && isSlicers)) {
      err(zp + "/kind", "bad-zone-kind", 'A "' + kind + '" zone cannot have the key "' + key + '".');
    }
    const allowed = kind === "column" ? ["kind", "rowHeight", "items"] : kind === "band" ? ["kind", "rowHeight", "rowShares", "rows"] : ["kind", "rows"];
    for (const k of Object.keys(zone)) if (!allowed.includes(k)) err(zp + "/" + esc(k), "unknown-key", 'Unknown key "' + k + '".');
    if (kind !== "content" && "rowHeight" in zone && zone.rowHeight !== null && !(isNum(zone.rowHeight) && zone.rowHeight > 0)) {
      err(zp + "/rowHeight", "bad-row-height", "rowHeight must be a number greater than 0, or null.");
    }

    if (kind === "column") {
      if (!Array.isArray(zone.items)) { err(zp + "/items", "bad-items", "items must be a list of element ids."); continue; }
      zone.items.forEach((id, i) => placeOnce(id, zp + "/items/" + i, key, kind));
    } else if (kind === "band") {
      if (!Array.isArray(zone.rows)) { err(zp + "/rows", "bad-rows", "rows must be a list of rows."); continue; }
      validateBand(zone.rows, zp, key, err, placeOnce);
      if (zone.rowShares !== undefined && zone.rowShares !== null && !sharesFit(zone.rowShares, zone.rows.length)) {
        err(zp + "/rowShares", "bad-row-shares", "rowShares must hold one number above 0 per row, adding up to the row count.");
      }
    } else {
      if (!Array.isArray(zone.rows)) { err(zp + "/rows", "bad-rows", "rows must be a list of rows."); continue; }
      zone.rows.forEach((node, i) => validateNode(node, zp + "/rows/" + i, key, null, ids, err, placeOnce));
    }
  }

  for (const id of Object.keys(elements)) {
    if (!placed.has(id)) err(ptr("elements", id), "unplaced-element", 'Element "' + id + '" is not placed in any zone.');
  }
}

const SHARES_EPS = 0.001;

/** Is `shares` one number above 0 per row, adding up to the row count (±0.001)? */
export function sharesFit(shares, rowCount) {
  return Array.isArray(shares) && shares.length === rowCount
    && shares.every(v => isNum(v) && v > 0)
    && Math.abs(shares.reduce((s, v) => s + v, 0) - rowCount) <= SHARES_EPS;
}

/**
 * A band's rowShares made valid for `rowCount` rows: { value, rescaled }, or
 * null when there is nothing to keep (absent, not a list, wrong length, a
 * value not above 0). A wrong sum is rescaled to the row count.
 */
export function cleanShares(shares, rowCount) {
  if (!Array.isArray(shares) || shares.length !== rowCount || !shares.every(v => isNum(v) && v > 0)) return null;
  const sum = shares.reduce((s, v) => s + v, 0);
  if (Math.abs(sum - rowCount) <= SHARES_EPS) return { value: shares.slice(), rescaled: false };
  return { value: shares.map(v => (v * rowCount) / sum), rescaled: true };
}

function validateBand(rows, zp, key, err, placeOnce) {
  const occ = new Map(); // id -> [{ r, i }]
  rows.forEach((row, r) => {
    const rp = zp + "/rows/" + r;
    if (!Array.isArray(row)) return err(rp, "bad-rows", "A row must be a list of element ids.");
    if (row.length === 0) return err(rp, "empty-row", "A row must not be empty.");
    const inRow = new Set();
    row.forEach((id, i) => {
      if (typeof id !== "string") return err(rp + "/" + i, "bad-ref", "A placement must be an element id (a string).");
      if (inRow.has(id)) return err(rp + "/" + i, "duplicate-placement", 'Element "' + id + '" appears twice in one row.');
      inRow.add(id);
      if (!occ.has(id)) occ.set(id, []);
      occ.get(id).push({ r, i });
    });
  });
  for (const [id, list] of occ) {
    placeOnce(id, zp + "/rows/" + list[0].r + "/" + list[0].i, key, "band");
    for (let n = 1; n < list.length; n++) {
      if (list[n].r !== list[n - 1].r + 1) {
        err(zp + "/rows/" + list[n].r + "/" + list[n].i, "span-gap", 'A span of "' + id + '" must cover consecutive rows.');
        break;
      }
    }
  }
  // crossing: A before B in one shared row and B before A in another
  const spanning = [...occ.entries()].filter(([, l]) => l.length > 1);
  for (let a = 0; a < spanning.length; a++) {
    for (let b = a + 1; b < spanning.length; b++) {
      const [idA, la] = spanning[a];
      const [idB, lb] = spanning[b];
      let first = null;
      for (const oa of la) {
        const ob = lb.find(o => o.r === oa.r);
        if (!ob) continue;
        const sign = Math.sign(oa.i - ob.i);
        if (first === null) first = sign;
        else if (sign !== first) {
          err(zp + "/rows/" + oa.r + "/" + oa.i, "span-cross", 'The spans of "' + idA + '" and "' + idB + '" cross.');
          break;
        }
      }
    }
  }
}

function validateNode(node, path, zoneKey, parentDir, ids, err, placeOnce) {
  if (typeof node === "string") {
    if (parentDir === null) return err(path, "bad-container", "A top-level row must be a container object, not an element id.");
    return placeOnce(node, path, zoneKey, "content");
  }
  if (!isObj(node)) return err(path, "bad-container", "A container must be an object.");
  for (const k of Object.keys(node)) if (!CONTAINER_KEYS.includes(k)) err(path + "/" + esc(k), "unknown-key", 'Unknown key "' + k + '".');
  if (typeof node.id !== "string" || !ID_PATTERN.test(node.id)) err(path + "/id", "bad-id", "A container needs an id matching " + ID_PATTERN.source + ".");
  else if (ids.has(node.id)) err(path + "/id", "duplicate-id", 'The id "' + node.id + '" is already used at ' + ids.get(node.id) + ".");
  else ids.set(node.id, path);
  const top = parentDir === null;
  if (node.dir !== "row" && node.dir !== "col") err(path + "/dir", "bad-dir", 'dir must be "row" or "col".');
  else if (node.dir !== (top ? "row" : opp(parentDir))) {
    err(path + "/dir", "dir-not-alternating", top ? 'A top-level row must have dir "row".' : "Directions must alternate: a " + parentDir + " holds " + opp(parentDir) + "s.");
  }
  checkSizeLock(node, path, err);
  if (!Array.isArray(node.children)) return err(path + "/children", "bad-children", "children must be a list.");
  if (top && node.children.length === 0) err(path, "empty-row", "A row must not be empty.");
  else if (!top && node.children.length < 2) err(path, "small-container", "A nested container needs at least 2 children.");
  const dir = node.dir === "row" || node.dir === "col" ? node.dir : (top ? "row" : opp(parentDir));
  node.children.forEach((c, i) => validateNode(c, path + "/children/" + i, zoneKey, dir, ids, err, placeOnce));
}

// ---------------------------------------------------------------- normalize

/**
 * Repairs a page against a theme. Returns { page, fixes } and never mutates
 * its input. The result passes validate(). It does not reflow: rows keep the
 * shape they have (reflow() is a separate step).
 */
export function normalize(input, theme) {
  const fixes = [];
  const fix = (path, code, message) => fixes.push({ path, code, message });
  const src = isObj(input) ? input : {};
  const step = isNum(theme?.step) && theme.step > 0 ? theme.step : 1;
  const snap = v => Math.max(step, Math.round(v / step) * step);
  const vertical = isVerticalPlacement(theme?.placement);

  // header, settings, meta
  for (const k of Object.keys(src)) if (!TOP_KEYS.includes(k)) fix("/" + esc(k), "unknown-key-dropped", 'Dropped the unknown key "' + k + '".');
  if (src.format !== PAGE_FORMAT || src.version !== PAGE_VERSION) fix("/format", "header-repaired", "Set format and version to " + PAGE_FORMAT + " v" + PAGE_VERSION + ".");
  let themeId = src.theme;
  if (typeof themeId !== "string" || !themeId) {
    themeId = typeof theme?.id === "string" && theme.id ? theme.id : "custom";
    fix("/theme", "header-repaired", 'Set theme to "' + themeId + '".');
  }
  const settings = repairSettings(src.settings, theme, fix);
  let meta = {};
  if (isObj(src.meta)) meta = clone(src.meta);
  else if ("meta" in src) fix("/meta", "meta-repaired", "meta must be an object; reset to {}.");
  if ("groups" in src && !(Array.isArray(src.groups) && src.groups.length === 0)) fix("/groups", "header-repaired", "groups must be []; reset.");

  // elements
  const taken = new Set();
  const srcEls = isObj(src.elements) ? src.elements : {};
  for (const k of Object.keys(srcEls)) if (ID_PATTERN.test(k)) taken.add(k);
  const idMap = new Map();
  const elements = {};
  const cleanSizeLock = (obj, path) => repairSizeLock(obj, path, snap, fix);
  for (const [oldId, el] of Object.entries(srcEls)) {
    const p = ptr("elements", oldId);
    if (!isObj(el) || typeof el.type !== "string" || !el.type) {
      fix(p, "element-dropped", "Dropped an element with no valid type.");
      continue;
    }
    let id = oldId;
    if (!ID_PATTERN.test(oldId)) {
      id = freshId(taken, "el_");
      fix(p, "id-replaced", 'Replaced the invalid id "' + oldId + '" with "' + id + '".');
    }
    idMap.set(oldId, id);
    const out = { type: el.type };
    for (const k of Object.keys(el)) if (!ELEMENT_KEYS.includes(k)) fix(p + "/" + esc(k), "unknown-key-dropped", 'Dropped the unknown key "' + k + '".');
    Object.assign(out, cleanSizeLock(el, p));
    if ("props" in el) {
      if (isObj(el.props)) {
        out.props = clone(el.props);
        if ("title" in el.props) {
          const title = cleanTitle(el.props.title);
          if (typeof el.props.title !== "string") fix(p + "/props/title", "element-repaired", "props.title must be a string; dropped.");
          else if (title !== el.props.title && title) fix(p + "/props/title", "element-repaired", "props.title was cleaned and cut to " + MAX_TITLE_LENGTH + " characters.");
          if (title) out.props.title = title; else delete out.props.title;
        }
        if ("sample" in el.props) {
          const sample = cleanSample(el.props.sample);
          if (sampleProblems(el.props.sample).length) fix(p + "/props/sample", "element-repaired", isObj(el.props.sample) ? "props.sample was cleaned: unknown keys dropped, text and lists cut to their caps." : "props.sample must be an object; dropped.");
          if (Object.keys(sample).length) out.props.sample = sample; else delete out.props.sample;
        }
        if ("slicerMode" in el.props && !SLICER_MODE_VALUES.includes(el.props.slicerMode)) {
          delete out.props.slicerMode;
          fix(p + "/props/slicerMode", "element-repaired", 'props.slicerMode must be "dropdown" or "list"; dropped (the slicer\'s rows decide).');
        }
        if ("chartType" in el.props && !CHART_TYPE_VALUES.includes(el.props.chartType)) {
          delete out.props.chartType;
          fix(p + "/props/chartType", "element-repaired", "props.chartType is not a known chart kind; dropped (a line chart).");
        }
      } else { out.props = {}; fix(p + "/props", "element-repaired", "props must be an object; reset to {}."); }
    }
    if ("styleOverrides" in el) {
      out.styleOverrides = {};
      if (!(isObj(el.styleOverrides) && Object.keys(el.styleOverrides).length === 0)) fix(p + "/styleOverrides", "element-repaired", "styleOverrides must be {}; reset.");
    }
    elements[id] = out;
  }

  // the zone set follows the theme
  const sections = (Array.isArray(theme?.sections) ? theme.sections : [])
    .filter(s => isObj(s) && typeof s.id === "string" && ID_PATTERN.test(s.id) && ["slicers", "kpi", "charts"].includes(s.type));
  const wanted = [];
  const seenKeys = new Set();
  for (const s of sections) {
    if (seenKeys.has(s.id)) continue;
    seenKeys.add(s.id);
    wanted.push({ key: s.id, kind: s.type === "charts" ? "content" : s.type === "slicers" && vertical ? "column" : "band" });
  }
  const srcZones = isObj(src.zones) ? src.zones : {};
  const capFor = key => (key === "slicers" ? settings.maxPerRow.slicers : settings.maxPerRow.kpis);
  const placed = new Map(); // id -> zone key
  const displaced = []; // { id, path }
  const zones = {};

  const tryPlace = (rawId, zoneKey, kind, path) => {
    const id = idMap.has(rawId) ? idMap.get(rawId) : rawId;
    if (typeof rawId !== "string" || !Object.hasOwn(elements, id)) {
      fix(path, "placement-dropped", "Dropped a placement that points at no element.");
      return null;
    }
    if (placed.has(id) && placed.get(id) !== zoneKey) {
      fix(path, "duplicate-placement-dropped", 'Element "' + id + '" is already placed in "' + placed.get(id) + '"; kept the first.');
      return null;
    }
    if (!zoneAccepts(elements[id].type, zoneKey, kind)) {
      if (!displaced.some(d => d.id === id)) displaced.push({ id, path });
      fix(path, "element-moved", 'A "' + elements[id].type + '" element does not belong in "' + zoneKey + '"; it will be moved.');
      return null;
    }
    placed.set(id, zoneKey);
    return id;
  };

  function cleanBand(rows, key, zp) {
    const out = rows.map((row, r) => {
      const seen = new Set();
      const list = [];
      row.forEach((raw, i) => {
        const id = tryPlace(raw, key, "band", zp + "/rows/" + r + "/" + i);
        if (!id) return;
        if (seen.has(id)) return fix(zp + "/rows/" + r + "/" + i, "duplicate-placement-dropped", 'Element "' + id + '" appeared twice in one row.');
        seen.add(id);
        list.push(id);
      });
      return list;
    });
    // spans: keep the first contiguous run
    const runs = new Map();
    out.forEach((row, r) => row.forEach((id, i) => {
      const s = runs.get(id);
      if (!s) runs.set(id, { last: r, closed: false });
      else if (s.closed || s.last !== r - 1) {
        s.closed = true;
        row[i] = null;
        fix(zp + "/rows/" + r, "span-repaired", 'Dropped a gap in the span of "' + id + '".');
      } else s.last = r;
    }));
    out.forEach((row, r) => { out[r] = row.filter(Boolean); });
    // crossings: shorten the later span to its first row, until none cross
    for (let guard = 0; guard < 500; guard++) {
      const hit = findCross(out);
      if (!hit) break;
      const keep = firstRowOf(out, hit);
      out.forEach((row, r) => {
        const i = row.indexOf(hit);
        if (r !== keep && i >= 0) row.splice(i, 1);
      });
      fix(zp, "span-repaired", 'Shortened the span of "' + hit + '" because it crossed another.');
    }
    return out.filter((row, r) => {
      if (row.length) return true;
      fix(zp + "/rows/" + r, "empty-row-removed", "Removed an empty row.");
      return false;
    });
  }

  function cleanNode(node, expectedDir, path, zoneKey, top) {
    if (typeof node === "string") {
      const id = tryPlace(node, zoneKey, "content", path);
      return id ? [id] : [];
    }
    if (!isObj(node) || !Array.isArray(node.children)) {
      fix(path, "container-removed", "Removed a container with no children list.");
      return [];
    }
    let id = node.id;
    if (typeof id !== "string" || !ID_PATTERN.test(id) || taken.has(id)) {
      id = freshId(taken, "ct_");
      fix(path + "/id", "id-replaced", 'Gave the container the id "' + id + '".');
    } else taken.add(id);
    if (node.dir !== expectedDir) fix(path + "/dir", "dir-fixed", 'Set dir to "' + expectedDir + '".');
    for (const k of Object.keys(node)) if (!CONTAINER_KEYS.includes(k)) fix(path + "/" + esc(k), "unknown-key-dropped", 'Dropped the unknown key "' + k + '".');
    const sl = cleanSizeLock(node, path);
    const kids = node.children.flatMap((c, i) => cleanNode(c, opp(expectedDir), path + "/children/" + i, zoneKey, false));
    if (kids.length === 0) {
      fix(path, top ? "empty-row-removed" : "container-removed", top ? "Removed an empty row." : "Removed an empty container.");
      return [];
    }
    if (kids.length === 1 && !top) {
      fix(path, "container-unwrapped", "Unwrapped a container with a single child.");
      return isObj(kids[0]) ? kids[0].children : kids;
    }
    return [{ id, dir: expectedDir, ...sl, children: kids }];
  }

  for (const { key, kind } of wanted) {
    const zp = ptr("zones", key);
    const z = own(srcZones, key);
    if (!isObj(z)) {
      fix(zp, "zone-added", 'Added the empty zone "' + key + '".');
      zones[key] = emptyZone(kind);
      continue;
    }
    const srcKind = ["band", "column", "content"].includes(z.kind) ? z.kind : Array.isArray(z.items) ? "column" : Array.isArray(z.rows) && z.rows.some(r => !Array.isArray(r)) ? "content" : "band";
    if (srcKind !== z.kind) fix(zp + "/kind", "zone-repaired", 'Guessed the kind "' + srcKind + '".');
    const zone = { kind };
    if (kind !== "content" && "rowHeight" in z) {
      if (z.rowHeight === null || (isNum(z.rowHeight) && z.rowHeight > 0)) zone.rowHeight = z.rowHeight;
      else { zone.rowHeight = null; fix(zp + "/rowHeight", "zone-repaired", "rowHeight must be a number above 0 or null; reset to null."); }
    }
    if (srcKind !== kind) fix(zp + "/kind", "zone-kind-changed", 'Changed "' + key + '" from ' + srcKind + " to " + kind + " to match the theme.");

    if (kind === "band") {
      const rows = srcKind === "band" && Array.isArray(z.rows) ? z.rows.map(r => (Array.isArray(r) ? r : []))
        : chunk(zoneIds({ ...z, kind: srcKind }), capFor(key));
      zone.rows = cleanBand(rows, key, zp);
      const shares = cleanShares(z.rowShares, zone.rows.length);
      if (shares) {
        zone.rowShares = shares.value;
        if (shares.rescaled) fix(zp + "/rowShares", "zone-repaired", "rowShares did not add up to the row count; rescaled.");
      } else if (Array.isArray(z.rowShares)) fix(zp + "/rowShares", "zone-repaired", "rowShares did not fit the rows; dropped (all rows equal).");
    } else if (kind === "column") {
      const list = [];
      zoneIds({ ...z, kind: srcKind }).forEach((raw, i) => {
        const id = tryPlace(raw, key, kind, zp + "/items/" + i);
        if (id && !list.includes(id)) list.push(id);
      });
      zone.items = list;
    } else {
      let rows;
      if (srcKind === "content" && Array.isArray(z.rows)) rows = z.rows;
      else { const ids = zoneIds({ ...z, kind: srcKind }); rows = ids.length ? [{ children: ids }] : []; }
      const out = [];
      rows.forEach((node, i) => {
        const np = zp + "/rows/" + i;
        let n = node;
        if (typeof node === "string") { fix(np, "container-added", "Wrapped a bare element in a row."); n = { children: [node] }; }
        out.push(...cleanNode(n, "row", np, key, true));
      });
      zone.rows = out;
    }
    zones[key] = zone;
  }

  // elements in zones the theme no longer has
  for (const [key, z] of Object.entries(srcZones)) {
    if (seenKeys.has(key)) continue;
    const zp = ptr("zones", key);
    fix(zp, "zone-removed", 'The theme has no section "' + key + '"; its elements are moved.');
    for (const raw of zoneIds(isObj(z) ? z : {})) {
      const id = idMap.has(raw) ? idMap.get(raw) : raw;
      if (Object.hasOwn(elements, id) && !placed.has(id) && !displaced.some(d => d.id === id)) displaced.push({ id, path: zp });
    }
  }

  // orphans: displaced elements first, then anything placed nowhere
  const orphans = [...displaced];
  for (const id of Object.keys(elements)) {
    if (!placed.has(id) && !orphans.some(d => d.id === id)) orphans.push({ id, path: ptr("elements", id), fresh: true });
  }
  for (const o of orphans) {
    if (placed.has(o.id)) continue;
    const type = elements[o.id].type;
    let target = wanted.find(z => zoneIsHome(type, z.key, z.kind));
    if (!own(ZONE_RULES, type)) target = [...wanted].reverse().find(z => z.kind === "content") || wanted[0];
    if (!target) {
      fix(o.path, "element-dropped", 'Dropped "' + o.id + '": the theme has no zone for it.');
      delete elements[o.id];
      continue;
    }
    const z = zones[target.key];
    if (target.kind === "band") {
      const last = z.rows[z.rows.length - 1];
      if (last && last.length < capFor(target.key)) last.push(o.id);
      else z.rows.push([o.id]);
    } else if (target.kind === "column") z.items.push(o.id);
    else z.rows.push({ id: freshId(taken, "ct_"), dir: "row", children: [o.id] });
    placed.set(o.id, target.key);
    fix(o.path, o.fresh ? "orphan-placed" : "element-moved", 'Placed "' + o.id + '" in "' + target.key + '".');
  }

  // a slicer's lock axis follows the placement, and so does a KPI's in the
  // slicer zone (it is slicer-like there)
  const slicerZone = zones.slicers;
  if (slicerZone) {
    const right = slicerZone.kind === "column" ? "h" : "w";
    const wrong = right === "w" ? "h" : "w";
    for (const id of zoneIds(slicerZone)) {
      const el = elements[id];
      if (!el || (el.type !== "slicer" && el.type !== "kpi") || !el.lock || !el.lock.includes(wrong)) continue;
      const size = { ...(el.size || {}) };
      if (size[wrong] !== undefined && size[right] === undefined) size[right] = size[wrong];
      delete size[wrong];
      el.size = size;
      el.lock = [right];
      fix(ptr("elements", id, "lock"), "lock-axis-changed", 'The lock of "' + id + '" now holds the ' + (right === "w" ? "width" : "height") + " to match the slicer placement.");
    }
  }

  const page = { format: PAGE_FORMAT, version: PAGE_VERSION, theme: themeId, settings, elements, zones, groups: [], meta };
  return { page, fixes };
}

function emptyZone(kind) {
  return kind === "column" ? { kind, items: [] } : { kind, rows: [] };
}

function chunk(list, n) {
  const out = [];
  for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n));
  return out;
}

function repairSettings(s, theme, fix) {
  const src = isObj(s) ? s : {};
  const m = isObj(src.maxPerRow) ? src.maxPerRow : {};
  const good = v => Number.isInteger(v) && v >= 1 && v <= MAX_PER_ROW;
  const pick = (v, alt) => (good(v) ? v : good(alt) ? alt : 7);
  const out = {
    maxPerRow: { slicers: pick(m.slicers, theme?.defaultSlicersPerRow), kpis: pick(m.kpis, theme?.defaultKpisPerRow) },
    slicerColumnWidth: src.slicerColumnWidth === null || (isNum(src.slicerColumnWidth) && src.slicerColumnWidth >= 0) ? src.slicerColumnWidth : null,
    slicerColumnFill: typeof src.slicerColumnFill === "boolean" ? src.slicerColumnFill : false
  };
  const header = cleanHeader(src.header);
  if (header) out.header = header;
  const headerText = cleanHeaderText(src.headerText);
  if (headerText !== null) out.headerText = headerText;
  const sameHeader = !header || (isObj(s.header) && Object.keys(s.header).length === Object.keys(header).length
    && Object.keys(header).every(k => s.header[k] === header[k]));
  const same = isObj(s) && isObj(s.maxPerRow) && Object.keys(s).length === Object.keys(out).length && s.headerText === out.headerText && Object.keys(s.maxPerRow).length === 2
    && s.maxPerRow.slicers === out.maxPerRow.slicers && s.maxPerRow.kpis === out.maxPerRow.kpis
    && s.slicerColumnWidth === out.slicerColumnWidth && s.slicerColumnFill === out.slicerColumnFill && sameHeader;
  if (!same) fix("/settings", "settings-repaired", "Repaired settings to valid values.");
  return out;
}

function repairSizeLock(obj, path, snap, fix) {
  const out = {};
  if (obj.size !== undefined) {
    if (isObj(obj.size)) {
      const size = {};
      for (const [k, v] of Object.entries(obj.size)) {
        if (!AXES.includes(k)) fix(path + "/size/" + esc(k), "unknown-key-dropped", 'Dropped the unknown key "' + k + '".');
        else if (!isNum(v) || v <= 0) fix(path + "/size/" + k, "size-dropped", "Dropped an invalid size on axis " + k + ".");
        else {
          const s = snap(v);
          if (s !== v) fix(path + "/size/" + k, "size-snapped", "Snapped " + k + " from " + v + " to " + s + ".");
          size[k] = s;
        }
      }
      out.size = AXES.reduce((o, a) => (a in size ? { ...o, [a]: size[a] } : o), {});
    } else fix(path + "/size", "size-dropped", "Dropped a size that is not an object.");
  }
  if (obj.lock !== undefined) {
    const want = Array.isArray(obj.lock) ? obj.lock : [];
    const lock = AXES.filter(a => want.includes(a) && out.size && out.size[a] !== undefined);
    const exact = Array.isArray(obj.lock) && obj.lock.length === lock.length && obj.lock.every((a, i) => a === lock[i]);
    // a lock that only needed reordering or de-duplicating is not worth a fix
    const loose = Array.isArray(obj.lock) && obj.lock.every(a => AXES.includes(a)) && lock.every(a => obj.lock.includes(a)) && obj.lock.every(a => lock.includes(a));
    if (!exact && !loose) fix(path + "/lock", "lock-dropped", "Dropped a lock that is invalid or has no size to hold.");
    if (lock.length || (Array.isArray(obj.lock) && obj.lock.length === 0)) out.lock = lock;
  }
  return out;
}

function firstRowOf(rows, id) {
  return rows.findIndex(r => r.includes(id));
}

// The later-placed span of the first crossing pair, or null.
function findCross(rows) {
  const occ = new Map();
  rows.forEach((row, r) => row.forEach((id, i) => {
    if (!occ.has(id)) occ.set(id, []);
    occ.get(id).push({ r, i });
  }));
  const spanning = [...occ.entries()].filter(([, l]) => l.length > 1);
  for (let a = 0; a < spanning.length; a++) {
    for (let b = a + 1; b < spanning.length; b++) {
      let first = null;
      for (const oa of spanning[a][1]) {
        const ob = spanning[b][1].find(o => o.r === oa.r);
        if (!ob) continue;
        const sign = Math.sign(oa.i - ob.i);
        if (first === null) first = sign;
        else if (sign !== first) {
          const fa = spanning[a][1][0], fb = spanning[b][1][0];
          return fa.r > fb.r || (fa.r === fb.r && fa.i > fb.i) ? spanning[a][0] : spanning[b][0];
        }
      }
    }
  }
  return null;
}
