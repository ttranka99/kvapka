// assets/js/model/reflow.js
//
// Page format v2, phase B: band rows and content rows are still *derived from
// reading order*, as in v1. reflow() re-derives them, so the app can call it
// after any op or any change to the per-row caps. Pure: no state, DOM or
// timers; it never mutates its input.
//
// The wrap rule below is today's: what computeSlicersLayout.js and
// computeKpiLayout.js render, written once so migrate() and ops share it.
// Phase D replaces auto-reflow with explicit rows (decision 8).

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
 * Wraps `ids` (reading order) into band rows, as today's solvers do.
 *   cap2 == null  one row, however many (a KPI band without allowSecondRow;
 *                 past the per-row cap it only warns)
 *   otherwise     row 1 takes `cap1`, row 2 the next `cap2`. Anything past
 *                 both (the hard limit: today's solvers draw none of it and
 *                 raise an error) goes in a third row, so every element is
 *                 still placed.
 */
export function wrapBand(ids, cap1, cap2) {
  if (ids.length === 0) return [];
  if (cap2 == null) return [ids.slice()];
  const first = Math.max(1, cap1);
  const rows = [ids.slice(0, first)];
  const second = ids.slice(first, first + Math.max(0, cap2));
  if (second.length) rows.push(second);
  const rest = ids.slice(first + Math.max(0, cap2));
  if (rest.length) rows.push(rest);
  return rows;
}

/** The caps that wrap band zone `zoneKey`, or null if the theme has no such band section. */
export function bandCaps(page, theme, zoneKey) {
  const section = (theme.sections || []).find(s => s.id === zoneKey);
  const per = page.settings?.maxPerRow || {};
  const second = num(theme.secondRowMaxItems, 0);
  if (!section) return null;
  if (section.type === "slicers") return { cap1: num(per.slicers, 1), cap2: second };
  if (section.type === "kpi") return { cap1: num(per.kpis, 1), cap2: section.allowSecondRow === true ? second : null };
  return null;
}

/** The ids of a band's rows in reading order, a spanned id once. */
export function bandIds(zone) {
  const seen = new Set();
  const out = [];
  (zone.rows || []).forEach(row => row.forEach(id => { if (!seen.has(id)) { seen.add(id); out.push(id); } }));
  return out;
}

const hasSpan = zone => {
  const seen = new Set();
  for (const row of zone.rows || []) {
    for (const id of row) {
      if (seen.has(id)) return true;
    }
    row.forEach(id => seen.add(id));
  }
  return false;
};

// --- reflow ------------------------------------------------------------

/**
 * Re-wraps every band from reading order and re-splits the content rows
 * across the theme's charts sections by computeChartGroups(). Idempotent.
 *
 * A band that holds a row span is left alone: wrapping would undo the span,
 * and phase B has no UI that makes one.
 */
export function reflow(page, theme) {
  const out = clone(page);
  const zones = out.zones || {};

  Object.entries(zones).forEach(([key, zone]) => {
    if (zone.kind !== "band" || hasSpan(zone)) return;
    const caps = bandCaps(out, theme, key);
    if (!caps) return;
    zone.rows = wrapBand(bandIds(zone), caps.cap1, caps.cap2);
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
