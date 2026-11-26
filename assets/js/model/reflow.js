// assets/js/model/reflow.js
//
// Page format v2. Band rows are explicit (phase D, decision 8): they are what
// the user made, and reflow() only drops empty ones. Content rows are still
// derived from reading order: reflow() re-splits them across the theme's
// charts sections. Pure: no state, DOM or timers; it never mutates its input.
//
// The band wrap rule below fills each row up to the band's one per-row cap
// (decision F3). It runs only through rewrapBand(): at migration, and when a
// per-row cap select changes.

import { computeChartGroups } from "../layout/chartGroups.js";

export const clone = v => JSON.parse(JSON.stringify(v));

const num = (v, fallback) => (Number.isFinite(v) ? v : fallback);

// --- ids ---------------------------------------------------------------

/** Every id on the page: elements and content containers (one namespace). */
export function collectIds(page) {
  const ids = new Set(Object.keys(page.elements || {}));
  const visit = node => {
    if (node && typeof node === "object") {
      ids.add(node.id);
      (node.children || []).forEach(visit);
    }
  };
  Object.values(page.zones || {}).forEach(z => {
    if (z.kind === "content") (z.rows || []).forEach(visit);
  });
  return ids;
}

/** A fresh "el_" / "ct_" id (six base36 chars) that is not in `taken`; it is added to it. */
export function makeId(prefix, taken) {
  let id;
  do {
    let s = "";
    for (let i = 0; i < 6; i++) s += Math.floor(Math.random() * 36).toString(36);
    id = prefix + s;
  } while (taken.has(id));
  taken.add(id);
  return id;
}

// --- band wrap rule ----------------------------------------------------

/**
 * Wraps `ids` (reading order) into band rows of at most `cap` each.
 * `oneRow`: a KPI band without allowSecondRow keeps one row, however many
 * (past the cap it is flagged). Rows past the band's row limit are kept, so
 * every element is still placed; the engine doesn't draw them and flags it.
 */
export function wrapBand(ids, cap, oneRow = false) {
  if (ids.length === 0) return [];
  if (oneRow) return [ids.slice()];
  const per = Math.max(1, cap);
  const rows = [];
  for (let i = 0; i < ids.length; i += per) rows.push(ids.slice(i, i + per));
  return rows;
}

/**
 * The per-row cap of band zone `zoneKey` (settings.maxPerRow of its kind,
 * clamped to the theme's bounds as the engine reads it) and whether it keeps
 * one row, or null if the theme has no such band section. Every row of a band
 * has the same cap (decision F3).
 */
export function bandCaps(page, theme, zoneKey) {
  const section = (theme.sections || []).find(s => s.id === zoneKey);
  if (!section || (section.type !== "slicers" && section.type !== "kpi")) return null;
  const per = page.settings?.maxPerRow || {};
  const raw = num(section.type === "slicers" ? per.slicers : per.kpis, num(theme.maxPerRow, 12));
  const lo = num(theme.minPerRow, 1), hi = num(theme.maxPerRow, 12);
  const cap = Math.max(1, Math.min(hi, Math.max(lo, raw)));
  return { cap, oneRow: section.type === "kpi" && section.allowSecondRow !== true };
}

/** The ids of a band's rows in reading order, a spanned id once. */
export function bandIds(zone) {
  const seen = new Set();
  const out = [];
  (zone.rows || []).forEach(row => row.forEach(id => { if (!seen.has(id)) { seen.add(id); out.push(id); } }));
  return out;
}

/**
 * The row limits of band zone `zoneKey` (decision F3), or null if the theme
 * has no such band section:
 *   cap       every row's cap: the zone kind's per-row setting (slicers or
 *             kpis). A span counts in every row it covers.
 *   maxRows   theme.maxBandRows (default 2); 1 for a KPI section without
 *             allowSecondRow.
 * `capOf(r)` reads the cap for a row index (the same for every row).
 */
export function bandLimits(page, theme, zoneKey) {
  const caps = bandCaps(page, theme, zoneKey);
  if (!caps) return null;
  const limit = Number.isInteger(theme.maxBandRows) && theme.maxBandRows >= 1 ? theme.maxBandRows : DEFAULT_MAX_BAND_ROWS;
  const maxRows = caps.oneRow ? 1 : limit;
  return { cap: caps.cap, maxRows, capOf: () => caps.cap };
}

/** The band row limit when a theme doesn't set maxBandRows (v1's two rows). */
export const DEFAULT_MAX_BAND_ROWS = 2;

/**
 * Re-wraps band zone `zoneKey` from its reading order by the cap rule
 * (wrapBand with bandCaps). Spans are lost: each id lands once. Runs at
 * migration and when a per-row cap select changes; nothing else re-wraps a
 * band. A zone that is not a band, or a band the theme has no section for,
 * comes back unchanged. Returns { page }.
 */
export function rewrapBand(page, theme, zoneKey) {
  const out = clone(page);
  const zone = out.zones?.[zoneKey];
  if (!zone || zone.kind !== "band") return { page: out };
  const caps = bandCaps(out, theme, zoneKey);
  if (!caps) return { page: out };
  zone.rows = wrapBand(bandIds(zone), caps.cap, caps.oneRow);
  return { page: out };
}

// --- reflow ------------------------------------------------------------

/**
 * Keeps every band's rows as they are, dropping only empty ones, and
 * re-splits the content rows across the theme's charts sections by
 * computeChartGroups(). Idempotent.
 */
export function reflow(page, theme) {
  const out = clone(page);
  const zones = out.zones || {};

  Object.values(zones).forEach(zone => {
    if (zone.kind === "band" && Array.isArray(zone.rows)) zone.rows = zone.rows.filter(row => row.length > 0);
  });

  // Content rows, in section order, as one list, then back out by group.
  const chartSections = (theme.sections || []).filter(s => s.type === "charts");
  const contentKeys = chartSections.map(s => s.id).filter(id => zones[id]?.kind === "content");
  if (contentKeys.length > 0) {
    const allRows = contentKeys.flatMap(k => zones[k].rows || []);
    // Sections without a zone yet get an empty one, so a group can land there.
    chartSections.forEach(s => {
      if (!zones[s.id]) zones[s.id] = { kind: "content", rows: [] };
    });
    const groups = computeChartGroups(theme.sections, allRows.length);
    groups.forEach(g => {
      zones[g.sectionId].rows = allRows.slice(g.startRow, g.startRow + g.count);
    });
  }

  return { page: out };
}
