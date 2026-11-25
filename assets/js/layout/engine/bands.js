// assets/js/layout/engine/bands.js
//
// Slicer and KPI bands: rows of cards sharing one height. Today's row rules
// (v1's slicer row-width, KPI and slicer-band solvers)
// as pure functions of the solve context, plus row spans (page-format §5.1,
// §7). With no spans a band reduces exactly to today's rules.

import { report, MSG, bandName, kpiBandTag } from "./diagnostics.js";
import { isLocked, sizeOf, typeMin } from "./context.js";

// Share of the row a short, partly locked row stays compact in before its
// unlocked items fill the rest (v1's row-fit helper, COMPACT_ROW_SHARE rule; that module
// reads state, so the value is repeated here until wave 2 deletes it).
export const COMPACT_ROW_SHARE = 0.65;
const COMPACT_SLICER_WIDTH = 350;
const COMPACT_KPI_WIDTH = 250;

// --- row rules ---------------------------------------------------------
// Each takes the row's items ({ id, locked, width }) and the width they
// share, and returns one width per item.

/** v1's slicer row-width rule, with the usable width passed in. */
export function slicerRowWidths(c, row, available, diag) {
  const n = row.length;
  if (n === 0) return [];
  const totalGaps = (n - 1) * c.gap;

  // Up to 3 slicers stay compact; once one is locked, only while the row
  // fits in COMPACT_ROW_SHARE of the width.
  if (n <= 3) {
    const compact = row.map(s => (s.locked ? s.width : COMPACT_SLICER_WIDTH));
    const compactTotal = compact.reduce((sum, w) => sum + w, 0) + totalGaps;
    const anyLocked = row.some(s => s.locked);
    if (!anyLocked || compactTotal <= COMPACT_ROW_SHARE * available) {
      report(diag, false, "slicer.manualWidthSum", "error", MSG.slicer.manualWidthSum);
      report(diag, false, "slicer.tightFit", "warning", MSG.slicer.tightFit);
      return compact;
    }
  }

  const lockedSum = row.filter(s => s.locked).reduce((sum, s) => sum + (s.width ?? 0), 0);
  let remaining = available - totalGaps - lockedSum;
  const exceeded = remaining < 0;
  report(diag, exceeded, "slicer.manualWidthSum", "error", MSG.slicer.manualWidthSum);
  if (exceeded) remaining = 0;

  const m = row.filter(s => !s.locked).length;
  if (m === 0) {
    report(diag, false, "slicer.tightFit", "warning", MSG.slicer.tightFit);
    return row.map(s => s.width);
  }
  report(diag, remaining < m * c.theme.minSlicerWidth, "slicer.tightFit", "warning", MSG.slicer.tightFit);

  // Symmetric when nothing is locked, so rows with the same count line up.
  if (m === n) return c.distribute(remaining, n);
  const shares = c.distribute(remaining, m, false);
  let next = 0;
  return row.map(s => (s.locked ? s.width : shares[next++]));
}

const lockedWidthSum = row => row.filter(k => k.locked).reduce((sum, k) => sum + (k.width ?? 0), 0);

// Locked cards keep their width; the rest split what is left, left to right.
function widthsWithLocked(c, row, remaining) {
  const unlocked = row.filter(k => !k.locked).length;
  if (unlocked === 0) return row.map(k => k.width);
  const shares = c.distribute(Math.max(0, remaining), unlocked, false);
  let next = 0;
  return row.map(k => (k.locked ? k.width : shares[next++]));
}

/**
 * v1's KPI solver, kpiRowWidths rule: a band's first row. Cases in order:
 * three or fewer unlocked stay COMPACT_KPI_WIDTH; two with one locked stay
 * compact within COMPACT_ROW_SHARE; any locked share the rest (a negative
 * remainder is `manualSumExceeded`, fatal for the band); else an even split.
 * Unlike v1 it still returns widths when fatal (locked at theirs, the rest
 * 0), since the engine never returns an empty layout.
 */
export function kpiRowWidths(c, row, available) {
  const n = row.length;
  const totalGaps = (n - 1) * c.gap;
  const usable = available - totalGaps;
  const anyLocked = row.some(k => k.locked);

  if (!anyLocked && n <= 3) return { widths: Array(n).fill(COMPACT_KPI_WIDTH), manualSumExceeded: false };

  if (anyLocked && n === 2) {
    const compact = row.map(k => (k.locked ? k.width : COMPACT_KPI_WIDTH));
    const total = compact.reduce((s, w) => s + w, 0) + totalGaps;
    if (total <= COMPACT_ROW_SHARE * available) return { widths: compact, manualSumExceeded: false };
  }

  if (anyLocked) {
    const remaining = usable - lockedWidthSum(row);
    return { widths: widthsWithLocked(c, row, remaining), manualSumExceeded: remaining < 0 };
  }
  return { widths: c.distribute(usable, n), manualSumExceeded: false };
}

/**
 * A later row of a two-row KPI band (computeTwoRowLayout's row 2). Any
 * locked: the shared rule, a too-wide locked sum flagged but not fatal. Four
 * or more: an even split. One to three: row 1's first width, so a short later
 * row continues row 1 ("a short later row follows row 1").
 */
export function laterKpiRowWidths(c, row, available, firstWidth, firstItem) {
  const n = row.length;
  const gaps = (n - 1) * c.gap;
  const usable = available - gaps;
  if (row.some(k => k.locked)) {
    const remaining = usable - lockedWidthSum(row);
    return { widths: widthsWithLocked(c, row, remaining), manualSumExceeded: remaining < 0 };
  }
  if (n >= 4) return { widths: c.distribute(usable, n), manualSumExceeded: false };
  const base = firstWidth ?? 0;
  const firstPart = base * (n - 1) + gaps;
  const isCustomWidth = !!firstItem && (!!firstItem.locked || !!firstItem.width);
  const widths = (n > 1 && isCustomWidth && firstPart > usable / 2)
    ? [...Array(n - 1).fill(base), Math.max(usable - firstPart, 0)]
    : Array(n).fill(base);
  return { widths, manualSumExceeded: false };
}

// --- rows with spans ----------------------------------------------------

/**
 * Places a band's rows from `left` in `available` width.
 * `solveRow(items, available, rowIndex, natural)` gives one width per item;
 * `natural` is true for the whole-row pass (the one that reports), false for
 * a segment between spans. `minWidth(item)` is an item's narrowest size.
 *
 * Returns { rows: [[{ id, x, w }]], rights: [rightEdge per row], spanOk }.
 *
 * Spans (an id in consecutive rows): each row is solved naturally first; a
 * span's width is its lock or the narrowest candidate, snapped, and its x the
 * largest candidate, clamped so every row it crosses still fits its other
 * items at their minimum (spanOk false when no x does). The items between
 * spans are then laid out per segment by the same row rule.
 */
export function layoutRows(c, rows, left, available, solveRow, minWidth) {
  const natural = rows.map((row, i) => solveRow(row, available, i, true));
  const place = (row, widths, x0) => {
    let x = x0;
    return row.map((item, j) => {
      const out = { id: item.id, x, w: widths[j] };
      x += widths[j] + c.gap;
      return out;
    });
  };
  const placed = rows.map((row, i) => place(row, natural[i], left));

  const occ = new Map();
  rows.forEach((row, i) => row.forEach((item, j) => {
    const list = occ.get(item.id);
    if (list) list.push([i, j]); else occ.set(item.id, [[i, j]]);
  }));
  const spans = [...occ].filter(([, list]) => list.length > 1);
  const rightOf = row => (row.length ? row[row.length - 1].x + row[row.length - 1].w : left);
  if (spans.length === 0) return { rows: placed, rights: placed.map(rightOf), spanOk: true };

  // 1-2. Width and x per span, in reading order (first row, then column).
  const fixed = new Map();
  const end = left + available;
  let spanOk = true;
  for (const [id, list] of spans) {
    const item = rows[list[0][0]][list[0][1]];
    const cands = list.map(([i, j]) => placed[i][j]);
    const w = item.locked ? item.width : c.snap(Math.min(...cands.map(p => p.w)));
    let x = Math.max(...cands.map(p => p.x));
    let lo = left, hi = Infinity;
    for (const [i, j] of list) {
      const row = rows[i];
      // Left of the span: the last fixed span's edge, then free items at min.
      let from = left;
      for (let k = 0; k < j; k++) {
        const f = fixed.get(row[k].id);
        from = f ? f.x + f.w + c.gap : from + minWidth(row[k]) + c.gap;
      }
      lo = Math.max(lo, from);
      // Right of it: every later item at min (a later span at its width).
      let need = 0;
      for (let k = j + 1; k < row.length; k++) {
        const later = row[k];
        need += c.gap + (later.locked ? later.width : minWidth(later));
      }
      hi = Math.min(hi, end - w - need);
    }
    if (lo > hi) spanOk = false;
    x = Math.max(lo, Math.min(x, hi));
    fixed.set(id, { x, w });
  }

  // 3. Segments between the spans, per row.
  const out = rows.map((row, i) => {
    const result = [];
    let segStart = left;
    let buffer = [];
    const flush = segEnd => {
      if (!buffer.length) return;
      const widths = solveRow(buffer, segEnd - segStart, i, false);
      result.push(...place(buffer, widths, segStart));
      buffer = [];
    };
    row.forEach(item => {
      const f = fixed.get(item.id);
      if (!f) { buffer.push(item); return; }
      flush(f.x - c.gap);
      result.push({ id: item.id, x: f.x, w: f.w });
      segStart = f.x + f.w + c.gap;
    });
    flush(end);
    return result;
  });
  return { rows: out, rights: out.map(rightOf), spanOk };
}

// --- bands ----------------------------------------------------------------

/** A band zone's rows as ids. A column zone read as a band is one row per cap. */
export function bandRowIds(zone) {
  if (!zone) return [];
  if (Array.isArray(zone.rows)) return zone.rows.filter(r => Array.isArray(r) && r.length);
  if (Array.isArray(zone.items)) return zone.items.length ? [zone.items] : [];
  return [];
}

export const distinctCount = rows => new Set(rows.flat()).size;

/**
 * How many of a band's rows are laid out: theme.maxBandRows (default 2, v1's
 * two), one for a KPI band without allowSecondRow. Rows past it are not drawn
 * (v1 never drew items past its hard limit) and raise band.maxRows.
 */
export function maxRowsOf(c, section) {
  if (section && section.type === "kpi" && section.allowSecondRow !== true) return 1;
  return c.maxBandRows;
}

/** The shared card height of a band (setSlicerRowHeight / setKpiBandHeight). */
export function bandRowHeight(c, section, zone) {
  const min = section && section.type === "kpi" ? c.theme.kpiMinHeight : c.theme.slicerHeight;
  const v = zone ? zone.rowHeight : null;
  return Number.isFinite(v) ? Math.max(min, c.snap(v)) : min;
}

/** The rendered rows (ids) of a band and its height on the page (0 when empty). */
export function measureBand(c, section, zone) {
  const rows = bandRowIds(zone).slice(0, maxRowsOf(c, section));
  const h = bandRowHeight(c, section, zone);
  return { rows, rowHeight: h, height: rows.length ? rows.length * h + (rows.length - 1) * c.gap : 0 };
}

/** Row r's cap: row 1 the per-row setting of the band's kind, rows 2+ secondRowMaxItems. */
export function rowCapOf(c, rule, r) {
  if (r > 0) return c.secondRowMaxItems;
  return rule === "slicers" ? c.maxSlicers : c.maxKpis;
}

function itemOf(c, id) {
  const el = c.elements[id] || {};
  return { id, type: el.type, locked: isLocked(el, "w"), width: sizeOf(el, "w") };
}

/**
 * Lays out one band. `rule`: "slicers" (the horizontal slicer band),
 * "kpi2" (a KPI band with allowSecondRow) or "kpi1" (a single-row band). The
 * rule follows the zone, not the element type, so a KPI dropped in the slicer
 * band is slicer-like (decision 2).
 *
 * Returns { boxes: [{ id, x, y, w, h }] in reading order (a span at its first
 * row), invalid } where `invalid` is today's "render nothing" (the export
 * refuses the page). Rows past the band's row limit get no boxes: v1 never
 * drew items past the hard limit.
 */
export function solveBand(c, { zoneKey, section, zone, rule, left, available, top }, diag) {
  const allRows = bandRowIds(zone);
  const count = distinctCount(allRows);
  const { rows: idRows, rowHeight } = measureBand(c, section, zone);
  const rows = idRows.map(r => r.map(id => itemOf(c, id)));
  // The slicer band makes every card slicer-like, a KPI too (decision 2).
  const zoneKind = rule === "slicers" ? "slicers" : "band";
  const minWidth = item => (item.locked ? item.width : typeMin(c, item.type, zoneKind, "w"));
  let invalid = false;
  let laid = { rows: [], rights: [], spanOk: true };

  if (rule === "slicers") {
    report(diag, false, "slicer.columnOverflow", "error", MSG.slicer.columnOverflow);
    report(diag, count === c.maxSlicers, "slicer.maxPerRow", "info", MSG.slicer.maxPerRow);
    report(diag, count > c.maxSlicers + c.secondRowMaxItems, "slicer.limit", "error", MSG.slicer.limit);
    report(diag, (idRows[1]?.length ?? 0) > c.maxSlicers, "slicer.secondRowLimit", "warning", MSG.slicer.secondRowLimit);
    laid = layoutRows(c, rows, left, available,
      (items, avail, i, natural) => slicerRowWidths(c, items, avail, natural ? diag : null), minWidth);
    // A later row too wide renders nothing; row 1 never does (it squeezes).
    const laterOverflow = laid.rights.some((r, i) => i > 0 && r - left > available);
    report(diag, laterOverflow, "slicer.secondRowOverflow", "error", MSG.slicer.secondRowOverflow);
    invalid = laterOverflow;
  } else if (rule === "kpi2") {
    const tag = kpiBandTag(c.theme, zoneKey);
    // Only KPIs of this band count; a KPI in the slicer band belongs to its rules.
    const kpiCount = new Set(rows.flat().filter(it => it.type === "kpi").map(it => it.id)).size;
    report(diag, kpiCount === c.maxKpis, `kpi.maxPerRow:${zoneKey}`, "info", MSG.kpi.maxPerRow(tag));
    report(diag, count > c.maxKpis + c.secondRowMaxItems, `kpi.hardLimit:${zoneKey}`, "error", MSG.kpi.hardLimit(tag));
    if (count === 0) {
      report(diag, false, `kpi.secondRowLimit:${zoneKey}`, "warning", MSG.kpi.secondRowLimit(tag));
      report(diag, false, `kpi.row1ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row1ManualWidthSum(tag));
      report(diag, false, `kpi.row1Overflow:${zoneKey}`, "error", MSG.kpi.row1Overflow(tag));
      report(diag, false, `kpi.row2ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row2ManualWidthSum(tag));
      report(diag, false, `kpi.row2Overflow:${zoneKey}`, "error", MSG.kpi.row2Overflow(tag));
      return { boxes: [], invalid: false };
    }
    report(diag, (idRows[1]?.length ?? 0) > c.maxKpis, `kpi.secondRowLimit:${zoneKey}`, "warning", MSG.kpi.secondRowLimit(tag));
    let manual0 = false, laterManual = false, first = null;
    laid = layoutRows(c, rows, left, available, (items, avail, i, natural) => {
      if (i === 0) {
        const r = kpiRowWidths(c, items, avail);
        if (natural) { manual0 = r.manualSumExceeded; first = { width: r.widths[0], item: items[0] }; }
        return r.widths;
      }
      const r = laterKpiRowWidths(c, items, avail, first?.width, first?.item);
      if (natural && r.manualSumExceeded) laterManual = true;
      return r.widths;
    }, minWidth);
    report(diag, manual0, `kpi.row1ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row1ManualWidthSum(tag));
    const row1Overflow = !manual0 && laid.rights[0] - left > available;
    if (!manual0) report(diag, row1Overflow, `kpi.row1Overflow:${zoneKey}`, "error", MSG.kpi.row1Overflow(tag));
    else report(diag, false, `kpi.row1Overflow:${zoneKey}`, "error", MSG.kpi.row1Overflow(tag));
    if (manual0 || row1Overflow) {
      report(diag, false, `kpi.row2ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row2ManualWidthSum(tag));
      report(diag, false, `kpi.row2Overflow:${zoneKey}`, "error", MSG.kpi.row2Overflow(tag));
      invalid = true;
    } else {
      report(diag, laterManual, "kpi.row2ManualWidthSum", "error", MSG.kpi.row2ManualWidthSum);
      const laterOverflow = laid.rights.some((r, i) => i > 0 && r - left > available);
      report(diag, laterOverflow, "kpi.row2Overflow", "error", MSG.kpi.row2Overflow);
      invalid = laterOverflow;
    }
  } else {
    const overflow = MSG.kpi.bandOverflow(bandName(c.theme, zoneKey));
    const limit = MSG.kpi.bandLimit(bandName(c.theme, zoneKey));
    if (count === 0) {
      report(diag, false, `kpi.bandOverflow:${zoneKey}`, "error", overflow);
      report(diag, false, `kpi.bandLimit:${zoneKey}`, "warning", limit);
      return { boxes: [], invalid: false };
    }
    report(diag, count > c.maxKpis, `kpi.bandLimit:${zoneKey}`, "warning", limit);
    let manual = false;
    laid = layoutRows(c, rows, left, available, (items, avail, i, natural) => {
      const r = kpiRowWidths(c, items, avail);
      if (natural && r.manualSumExceeded) manual = true;
      return r.widths;
    }, minWidth);
    const fits = !manual && laid.rights.every(r => r - left <= available);
    report(diag, !fits, `kpi.bandOverflow:${zoneKey}`, "error", overflow);
    invalid = !fits;
  }

  // Row caps and the row limit (phase-D §2-3), counting a span in every row
  // it covers. A legacy page past them keeps v1's drawing (the extra rows are
  // not drawn) and only gains these engine-only conditions.
  const maxRows = maxRowsOf(c, section);
  let capHit = null;
  allRows.slice(0, maxRows).forEach((row, r) => {
    const max = rowCapOf(c, rule, r);
    if (!capHit && row.length > max) capHit = { band: zoneKey, row: r + 1, count: row.length, max };
  });
  report(diag, !!capHit, `band.rowCap:${zoneKey}`, "error",
    MSG.band.rowCap(capHit || { row: 1, max: rowCapOf(c, rule, 0) }), capHit || { band: zoneKey, row: 1, count: 0, max: rowCapOf(c, rule, 0) });
  report(diag, allRows.length > maxRows, `band.maxRows:${zoneKey}`, "error",
    MSG.band.maxRows({ name: bandName(c.theme, zoneKey) }), { band: zoneKey, rows: allRows.length, max: maxRows });

  // A KPI in the slicer band is slicer-like, minimum width included: a locked
  // KPI narrower than that blocks, as the inspector refuses it. Only KPIs, so
  // pages from before flexible zones keep their layout.
  if (rule === "slicers") {
    const narrow = rows.flat().find(it => it.type === "kpi" && it.locked && it.width < typeMin(c, it.type, zoneKind, "w"));
    report(diag, !!narrow, `band.itemTooNarrow:${zoneKey}`, "error",
      MSG.band.itemTooNarrow({ min: typeMin(c, "kpi", zoneKind, "w") }), { band: zoneKey, id: narrow ? narrow.id : null });
  }

  // Fit-only checks: each row at its items' minimum widths (v1 rowFitsMin rule), and
  // the spans' placement.
  if (rows.length) {
    let need = 0;
    rows.forEach(row => {
      const n = row.reduce((s, it) => s + minWidth(it), 0) + (row.length - 1) * c.gap;
      need = Math.max(need, n);
    });
    report(diag, need > available, `band.tooNarrow:${zoneKey}`, "error",
      MSG.band.tooNarrow({ band: bandName(c.theme, zoneKey), need, available }), { band: zoneKey, need, available });
    report(diag, !laid.spanOk, `band.spanNoFit:${zoneKey}`, "error",
      MSG.band.spanNoFit({ band: bandName(c.theme, zoneKey) }), { band: zoneKey });
  }

  // Boxes, a span once at its first row, as tall as the rows it crosses.
  const boxes = [];
  const seen = new Map();
  laid.rows.forEach((row, i) => row.forEach(p => {
    const prev = seen.get(p.id);
    if (prev) { prev.h = (i - prev.row + 1) * rowHeight + (i - prev.row) * c.gap; return; }
    const box = { id: p.id, x: p.x, y: top + i * (rowHeight + c.gap), w: p.w, h: rowHeight, row: i };
    seen.set(p.id, box);
    boxes.push(box);
  }));
  boxes.forEach(b => { delete b.row; });
  return { boxes, invalid };
}
