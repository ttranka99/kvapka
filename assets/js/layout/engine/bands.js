// assets/js/layout/engine/bands.js
//
// Slicer and KPI bands: rows of cards sharing one height. Today's row rules
// (v1's slicer row-width, KPI and slicer-band solvers)
// as pure functions of the solve context, plus row spans (page-format §5.1,
// §7). With no spans a band reduces to today's rules, except that every row
// has the same cap and a compact width never leaves the band (decisions F2, F3).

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
    // The compact widths never push a card past the band (a narrow segment
    // beside a span): then the slicers share it like a longer row.
    if (compactTotal <= available && (!anyLocked || compactTotal <= COMPACT_ROW_SHARE * available)) {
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

  // Compact only while it fits (a narrow segment beside a span shares instead).
  if (!anyLocked && n <= 3 && n * COMPACT_KPI_WIDTH + totalGaps <= available) return { widths: Array(n).fill(COMPACT_KPI_WIDTH), manualSumExceeded: false };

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

// A row's widths fitted into `available`: as solved while they fit, else the
// locked cards keep theirs and the rest share what is left, so a compact or
// row-1 width never pushes a card past the band. Locked widths that alone
// overflow are left as they are: the row is flagged, never quietly resized.
function fitWidths(c, items, widths, available) {
  const gaps = (items.length - 1) * c.gap;
  if (widths.reduce((s, w) => s + w, 0) + gaps <= available + 0.5) return widths;
  const m = items.filter(it => !it.locked).length;
  const remaining = available - gaps - lockedWidthSum(items);
  if (m === 0 || remaining < 0) return widths;
  const shares = c.distribute(remaining, m, m === items.length);
  let k = 0;
  return items.map((it, j) => (it.locked ? widths[j] : shares[k++]));
}

/**
 * Places a band's rows from `left` in `available` width.
 * `solveRow(items, available, rowIndex, natural)` gives one width per item;
 * `natural` is true for the whole-row pass (the one that reports), false for
 * a segment between spans. `minWidth(item)` is an item's narrowest size.
 *
 * Returns { rows: [[{ id, x, w }]], rights, over, spanOk }: `rights` are the
 * rows' right edges and `over[r]` whether row r didn't fit, both before the
 * final clamp; the placed rows are always inside the band, never overlapping.
 *
 * Spans (an id in consecutive rows, decision F2): each row is solved
 * naturally first. A span's width is its lock or the narrowest candidate,
 * snapped, never more than every row it crosses leaves beside its other items
 * at their minimum. Its x is the largest candidate, clamped so each of those
 * rows still fits them (spanOk false when no x does). The cards between spans
 * then share each segment by the same row rule, a template gap from the span
 * on both sides.
 */
export function layoutRows(c, rows, left, available, solveRow, minWidth) {
  const end = left + available;
  const natural = rows.map((row, i) => fitWidths(c, row, solveRow(row, available, i, true), available));
  const place = (row, widths, x0) => {
    let x = x0;
    return row.map((item, j) => {
      const out = { id: item.id, x, w: widths[j] };
      x += widths[j] + c.gap;
      return out;
    });
  };
  const rightOf = row => (row.length ? row[row.length - 1].x + row[row.length - 1].w : left);

  const occ = new Map();
  rows.forEach((row, i) => row.forEach((item, j) => {
    const list = occ.get(item.id);
    if (list) list.push([i, j]); else occ.set(item.id, [[i, j]]);
  }));
  const spans = [...occ].filter(([, list]) => list.length > 1);

  let placed, spanOk = true;
  if (spans.length === 0) {
    placed = rows.map((row, i) => place(row, natural[i], left));
  } else {
    const placedNat = rows.map((row, i) => place(row, natural[i], left));
    // 1. Each span's width, capped by the room its rows leave it.
    const width = new Map();
    for (const [id, list] of spans) {
      const item = rows[list[0][0]][list[0][1]];
      let w = item.locked ? item.width : c.snap(Math.min(...list.map(([i, j]) => placedNat[i][j].w)));
      if (!item.locked) {
        let room = Infinity;
        for (const [i] of list) {
          const others = rows[i].filter(it => it.id !== id);
          const need = others.reduce((s, it) => s + (it.locked ? it.width : minWidth(it)), 0) + others.length * c.gap;
          room = Math.min(room, available - need);
        }
        w = Math.max(minWidth(item), Math.min(w, Math.floor(room / c.step) * c.step));
      }
      width.set(id, w);
    }
    const sizeOf = it => (width.has(it.id) ? width.get(it.id) : it.locked ? it.width : minWidth(it));

    // 2. Each span's x, in reading order (first row, then column).
    const fixed = new Map();
    for (const [id, list] of spans) {
      const w = width.get(id);
      let lo = left, hi = end - w;
      for (const [i, j] of list) {
        const row = rows[i];
        // Left of the span: the last fixed span's edge, then the rest at min.
        let from = left;
        for (let k = 0; k < j; k++) {
          const f = fixed.get(row[k].id);
          from = f ? f.x + f.w + c.gap : from + sizeOf(row[k]) + c.gap;
        }
        lo = Math.max(lo, from);
        // Right of it: the items up to the next fixed span (or the band's end) at min.
        let acc = 0, limit = end;
        for (let k = j + 1; k < row.length; k++) {
          const f = fixed.get(row[k].id);
          if (f) { limit = f.x - c.gap; break; }
          acc += c.gap + sizeOf(row[k]);
        }
        hi = Math.min(hi, limit - w - acc);
      }
      if (lo > hi + 0.5) spanOk = false;
      const x = Math.max(...list.map(([i, j]) => placedNat[i][j].x));
      fixed.set(id, { x: Math.max(lo, Math.min(x, hi)), w });
    }

    // 3. The segments between the spans, per row.
    placed = rows.map((row, i) => {
      const result = [];
      let segStart = left;
      let buffer = [];
      const flush = segEnd => {
        if (!buffer.length) return;
        const avail = segEnd - segStart;
        const widths = fitWidths(c, buffer, solveRow(buffer, avail, i, false), avail);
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
  }

  // A row doesn't fit when a card starts before its left neighbour's gap or
  // ends past the band. The clamp keeps whatever is drawn inside the band, in
  // order and a gap apart while there is room (the row is flagged anyway).
  const over = placed.map(row => row.some((p, j) => {
    const from = j === 0 ? left : row[j - 1].x + row[j - 1].w + c.gap;
    return p.x < from - 0.5 || p.x + p.w > end + 0.5;
  }));
  const rights = placed.map(rightOf);
  const clamped = placed.map((row, i) => {
    if (!over[i]) return row;
    let from = left;
    return row.map(p => {
      const x = Math.min(Math.max(p.x, from), end);
      const w = Math.max(0, Math.min(p.w, end - x));
      from = x + w + c.gap;
      return { id: p.id, x, w };
    });
  });
  return { rows: clamped, rights, over, spanOk };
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

/** Every row's cap: the per-row setting of the band's kind (decision F3). */
export function rowCapOf(c, rule) {
  return rule === "slicers" ? c.maxSlicers : c.maxKpis;
}

function itemOf(c, id) {
  const el = c.elements[id] || {};
  return { id, type: el.type, locked: isLocked(el, "w"), width: sizeOf(el, "w") };
}

/**
 * The band's row limits (decision F3), counting a span in every row it
 * covers, each under the band's name: a drawn row past the cap
 * (band.rowCap), rows past the row limit, which are never drawn
 * (band.maxRows), and the last row at its cap (band.rowFull, info: the next
 * card starts a new row, or the band is full).
 */
function reportLimits(c, diag, zoneKey, rule, allRows, maxRows, name) {
  const cap = rowCapOf(c, rule);
  const drawn = allRows.slice(0, maxRows);
  const r = drawn.findIndex(row => row.length > cap);
  const hit = { band: zoneKey, row: r + 1 || 1, count: r >= 0 ? drawn[r].length : 0, max: cap };
  report(diag, r >= 0, `band.rowCap:${zoneKey}`, "error", MSG.band.rowCap({ ...hit, name }), hit);
  const extra = allRows.length > maxRows;
  const rowsP = { band: zoneKey, rows: allRows.length, max: maxRows };
  report(diag, extra, `band.maxRows:${zoneKey}`, "error", MSG.band.maxRows({ ...rowsP, name }), rowsP);
  const last = drawn.length - 1;
  const full = r < 0 && !extra && last >= 0 && drawn[last].length === cap;
  const fullP = { band: zoneKey, row: last + 1, rows: drawn.length, max: cap };
  report(diag, full, `band.rowFull:${zoneKey}`, "info",
    drawn.length >= maxRows ? MSG.band.full({ ...fullP, name }) : MSG.band.rowFull({ ...fullP, name }), fullP);
}

// A later row too wide for the band (0-based index, -1 for none): the band
// renders nothing (row 1 never does: it is flagged band.tooNarrow).
function reportRowOverflow(diag, zoneKey, r, name) {
  const p = { band: zoneKey, row: r + 1 || 2 };
  report(diag, r >= 0, `band.rowOverflow:${zoneKey}`, "error", MSG.band.rowOverflow({ ...p, name }), p);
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
  const name = bandName(c.theme, zoneKey);
  reportLimits(c, diag, zoneKey, rule, allRows, maxRowsOf(c, section), name);
  let invalid = false;
  let laid = { rows: [], rights: [], over: [], spanOk: true };
  const laterOver = () => laid.over.findIndex((o, i) => i > 0 && o);

  if (rule === "slicers") {
    report(diag, false, "slicer.columnOverflow", "error", MSG.slicer.columnOverflow);
    laid = layoutRows(c, rows, left, available,
      (items, avail, i, natural) => slicerRowWidths(c, items, avail, natural ? diag : null), minWidth);
    const r = laterOver();
    reportRowOverflow(diag, zoneKey, r, name);
    invalid = r >= 0;
  } else if (rule === "kpi2") {
    const tag = kpiBandTag(c.theme, zoneKey);
    const offRows = () => {
      report(diag, false, `kpi.row2ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row2ManualWidthSum(tag));
      reportRowOverflow(diag, zoneKey, -1, name);
    };
    if (count === 0) {
      report(diag, false, `kpi.row1ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row1ManualWidthSum(tag));
      report(diag, false, `kpi.row1Overflow:${zoneKey}`, "error", MSG.kpi.row1Overflow(tag));
      offRows();
      return { boxes: [], invalid: false };
    }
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
    const row1Overflow = !manual0 && !!laid.over[0];
    report(diag, row1Overflow, `kpi.row1Overflow:${zoneKey}`, "error", MSG.kpi.row1Overflow(tag));
    if (manual0 || row1Overflow) {
      offRows();
      invalid = true;
    } else {
      report(diag, laterManual, `kpi.row2ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row2ManualWidthSum(tag));
      const r = laterOver();
      reportRowOverflow(diag, zoneKey, r, name);
      invalid = r >= 0;
    }
  } else {
    const overflow = MSG.kpi.bandOverflow(name);
    if (count === 0) {
      report(diag, false, `kpi.bandOverflow:${zoneKey}`, "error", overflow);
      return { boxes: [], invalid: false };
    }
    let manual = false;
    laid = layoutRows(c, rows, left, available, (items, avail, i, natural) => {
      const r = kpiRowWidths(c, items, avail);
      if (natural && r.manualSumExceeded) manual = true;
      return r.widths;
    }, minWidth);
    const fits = !manual && !laid.over.some(Boolean);
    report(diag, !fits, `kpi.bandOverflow:${zoneKey}`, "error", overflow);
    invalid = !fits;
  }

  // A KPI in the slicer band is slicer-like, minimum width included: a locked
  // KPI narrower than that blocks, as the inspector refuses it. Only KPIs, so
  // pages from before flexible zones keep their layout.
  if (rule === "slicers") {
    const narrow = rows.flat().find(it => it.type === "kpi" && it.locked && it.width < typeMin(c, it.type, zoneKind, "w"));
    report(diag, !!narrow, `band.itemTooNarrow:${zoneKey}`, "error",
      MSG.band.itemTooNarrow({ min: typeMin(c, "kpi", zoneKind, "w") }), { band: zoneKey, id: narrow ? narrow.id : null });
  }

  // Fit-only checks: a row that can't fit at its items' minimum widths (v1
  // rowFitsMin rule), or whose placement didn't fit (row 1 included, which
  // only squeezes), and the spans' placement.
  if (rows.length) {
    let need = 0, row = -1;
    rows.forEach((items, i) => {
      const n = items.reduce((s, it) => s + minWidth(it), 0) + (items.length - 1) * c.gap;
      if (row < 0 && (n > available || laid.over[i])) row = i;
      need = Math.max(need, n);
    });
    const p = { band: zoneKey, row: row + 1 || 1, need, available };
    report(diag, row >= 0, `band.tooNarrow:${zoneKey}`, "error",
      MSG.band.tooNarrow({ ...p, band: name }), p);
    report(diag, !laid.spanOk, `band.spanNoFit:${zoneKey}`, "error",
      MSG.band.spanNoFit({ band: name }), { band: zoneKey });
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
