// assets/js/layout/engine/column.js
//
// The vertical slicer column (v1's slicer solver, column branch, and its
// column-heights rule), pure. Heights are recomputed every solve
// and never written back; a locked item keeps its height, an unlocked item
// with a soft height keeps it too but bends (see columnHeights).

import { report, MSG, bandName } from "./diagnostics.js";
import { sizeOf, typeMin } from "./context.js";
import { isLocked } from "../../model/util.js";

/** A column zone's items. A band zone read on a vertical theme keeps reading order. */
export function columnIds(zone) {
  if (!zone) return [];
  if (Array.isArray(zone.items)) return zone.items.slice();
  if (Array.isArray(zone.rows)) return [...new Set(zone.rows.flat())];
  return [];
}

function itemsOf(c, ids) {
  return ids.map(id => {
    const el = c.elements[id] || {};
    const locked = isLocked(el, "h");
    const h = sizeOf(el, "h");
    const soft = !locked && h !== null && h > 0 ? h : null;
    return { id, locked, soft, height: locked ? h : null, min: typeMin(c, el.type, "column", "h") };
  });
}

// A locked item counts its height, an unlocked one its minimum.
export function columnRequiredHeight(c, items) {
  if (items.length === 0) return 0;
  return items.reduce((s, it) => s + (it.locked ? it.height : it.min), 0) + (items.length - 1) * c.gap;
}

/** v1's column-heights rule: fill past the theme's threshold or with the page's Fill switch. */
export function columnHeights(c, items, columnHeight) {
  const n = items.length;
  if (n === 0) return [];
  const gaps = (n - 1) * c.gap;
  const lockedSum = items.reduce((s, it) => s + (it.locked ? it.height : 0), 0);
  const unlocked = items.filter(it => !it.locked);
  let heights;
  if (unlocked.length === 0) {
    heights = items.map(it => it.height);
  } else {
    const remaining = Math.max(0, columnHeight - gaps - lockedSum);
    // A soft item counts its height here, as a locked one does.
    const natural = unlocked.reduce((s, it) => s + (it.soft ?? it.min), 0);
    const shouldFill =
      c.columnFill ||
      natural > remaining ||
      lockedSum + natural + gaps >= c.theme.slicerFillThreshold * columnHeight;
    // Symmetric only when nothing is locked, as the width solvers.
    const soft = unlocked.filter(it => it.soft !== null);
    let shares;
    if (soft.length === 0) {
      shares = shouldFill
        ? c.distribute(remaining, unlocked.length, unlocked.length === n)
        : unlocked.map(it => it.min);
    } else {
      // Soft heights are kept; the rest share what's left (or stay minimal
      // without fill). When short, soft ones bend toward their minimums first.
      const free = unlocked.filter(it => it.soft === null);
      const freeMin = free.reduce((s, it) => s + it.min, 0);
      const softSum = soft.reduce((s, it) => s + it.soft, 0);
      let scale = softSum + freeMin > remaining ? Math.max(0, remaining - freeMin) / softSum : 1;
      if (free.length === 0 && shouldFill) scale = remaining / softSum;
      const softH = unlocked.map(it => (it.soft === null ? 0 : Math.max(it.min, scale === 1 ? it.soft : c.snap(it.soft * scale))));
      const left = Math.max(0, remaining - softH.reduce((s, h) => s + h, 0));
      const fs = shouldFill && free.length ? c.distribute(left, free.length, false) : free.map(it => it.min);
      let f = 0;
      shares = unlocked.map((it, k) => (it.soft === null ? Math.max(it.min, fs[f++]) : softH[k]));
    }
    let next = 0;
    heights = items.map(it => (it.locked ? it.height : shares[next++]));
  }
  // Last-resort guard: locked items taller than the column are clamped.
  let used = 0;
  return heights.map(h => {
    const clamped = Math.max(0, Math.min(h, columnHeight - used));
    used += clamped + c.gap;
    return clamped;
  });
}

/** Lays out the column; the row conditions are reported inactive, as today. */
export function solveColumn(c, zone, v, diag) {
  // The band's row conditions (a layout switched from horizontal), cleared.
  const key = (c.theme.sections || []).find(s => s.type === "slicers")?.id ?? "slicers";
  const name = bandName(c.theme, key);
  const p = { band: key, name, row: 1, rows: 0, count: 0, max: 0 };
  report(diag, false, `band.rowCap:${key}`, "error", MSG.band.rowCap(p));
  report(diag, false, `band.rowFull:${key}`, "info", MSG.band.rowFull(p));
  report(diag, false, `band.rowOverflow:${key}`, "error", MSG.band.rowOverflow(p));

  const items = itemsOf(c, columnIds(zone));
  if (items.length === 0) {
    report(diag, false, "slicer.columnOverflow", "error", MSG.slicer.columnOverflow);
    return { boxes: [] };
  }
  report(diag, columnRequiredHeight(c, items) > v.slicerColumnHeight, "slicer.columnOverflow", "error", MSG.slicer.columnOverflow);

  const heights = columnHeights(c, items, v.slicerColumnHeight);
  let y = v.slicerColumnTop;
  const boxes = items.map((it, i) => {
    const box = { id: it.id, x: v.slicerColumnLeft, y, w: v.slicerColumnWidth, h: heights[i] };
    y += heights[i] + c.gap;
    return box;
  });
  return { boxes };
}
