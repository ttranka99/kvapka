// assets/js/layout/engine/bands.js
//
// Slicer and KPI bands: rows of cards sharing one height, as pure functions
// of the solve context. One row rule for both kinds (decision G1): each row is
// compact or fills, a span counts as a card in every row it covers and keeps
// one width across them (page-format §5.1, §7). Rows are unlimited (G4): the
// per-row cap and the page height are the only limits.

import { report, MSG, bandName, kpiBandTag } from "./diagnostics.js";
import { sizeOf, typeMin } from "./context.js";
import { isLocked } from "../../model/util.js";

// A row with locks stays compact only while its cards fit in this share of
// the band (decision G1; it was 0.65 before).
export const COMPACT_ROW_SHARE = 0.5;
// The compact card width per band kind: a KPI in the slicer band is
// slicer-like (decision 2).
const COMPACT_WIDTH = { slicers: 350, band: 250 };
const compactWidthOf = rule => (rule === "slicers" ? COMPACT_WIDTH.slicers : COMPACT_WIDTH.band);

const sumOf = list => list.reduce((s, v) => s + v, 0);

// Each span's rows, as [[row, index]], in an order where every span left of
// another in some row comes first. Spans never cross (validator), so that
// order exists; a malformed page falls back to reading order.
function spansInOrder(rows) {
  const occ = new Map();
  rows.forEach((row, i) => row.forEach((item, j) => {
    const list = occ.get(item.id);
    if (list) list.push([i, j]); else occ.set(item.id, [[i, j]]);
  }));
  const spans = new Map([...occ].filter(([, list]) => list.length > 1));
  const before = new Map([...spans.keys()].map(id => [id, new Set()]));
  for (const [id, list] of spans) {
    for (const [i, j] of list) {
      for (let k = 0; k < j; k++) if (spans.has(rows[i][k].id)) before.get(id).add(rows[i][k].id);
    }
  }
  const out = [], done = new Set();
  while (out.length < spans.size) {
    const next = [...spans.keys()].find(id => !done.has(id) && [...before.get(id)].every(b => done.has(b)))
      ?? [...spans.keys()].find(id => !done.has(id));
    done.add(next);
    out.push([next, spans.get(next)]);
  }
  return out;
}

// A card's width kind (decision H2): "fixed" (locked), "soft" (a dragged
// size, no lock) or "free" (no size).
const widthKind = it => (it.locked ? "fixed" : it.width > 0 ? "soft" : "free");

/**
 * Settles the soft widths per row (decision H2) and hands layoutRows rows
 * where a sized card (fixed or soft) is `locked` at its width for this
 * layout. A soft card that doesn't span:
 *   - bends: if the row's fixed, soft and free minimum widths overflow, the
 *     soft ones shrink proportionally, never below their minimums;
 *   - in a fill row with no free card, scales up so the row fills.
 * A soft span keeps its width (it answers to several rows). Fixed widths
 * never change.
 */
function softWidths(c, rows, available, compact, minWidth) {
  const gapsOf = n => Math.max(0, n - 1) * c.gap;
  const count = new Map();
  rows.flat().forEach(it => count.set(it.id, (count.get(it.id) || 0) + 1));
  return rows.map(row => {
    const kinds = row.map(widthKind);
    const out = row.map((it, k) => ({ ...it, locked: kinds[k] !== "free" }));
    const soft = out.map((it, k) => (kinds[k] === "soft" && count.get(it.id) === 1 ? k : -1)).filter(k => k >= 0);
    if (!soft.length) return out;
    const room = available - gapsOf(row.length);
    // Everything but the bending cards, the free ones at their minimums.
    const fixedSum = sumOf(row.map((it, k) => (soft.includes(k) ? 0 : kinds[k] === "free" ? minWidth(it) : it.width)));
    const softSum = sumOf(soft.map(k => out[k].width));
    const mins = soft.map(k => minWidth({ ...row[k], locked: false }));
    if (fixedSum + softSum > room + 0.5) {
      // Bend: shrink proportionally, cards that hit their minimum stay there.
      let rest = Math.max(0, room - fixedSum);
      let open = soft.map((k, n) => n);
      const w = soft.map(k => out[k].width);
      for (;;) {
        const atMin = open.filter(n => (w[n] * rest) / sumOf(open.map(m => w[m])) < mins[n]);
        if (!atMin.length) break;
        atMin.forEach(n => { w[n] = mins[n]; rest -= mins[n]; });
        open = open.filter(n => !atMin.includes(n));
        if (!open.length) break;
      }
      const openSum = sumOf(open.map(n => w[n]));
      open.forEach(n => { w[n] = Math.max(mins[n], Math.floor((w[n] * rest) / openSum / c.step) * c.step); });
      soft.forEach((k, n) => { out[k].width = w[n]; });
      return out;
    }
    // A fill row (by G1's test on these widths) with nothing free scales up.
    const total = sumOf(out.map(it => (it.locked ? it.width : compact))) + gapsOf(row.length);
    const compactRow = row.length <= 3 && total <= COMPACT_ROW_SHARE * available + 0.5;
    if (compactRow || kinds.some(k => k === "free")) return out;
    const extra = room - fixedSum - softSum;
    if (extra <= 0.5) return out;
    let given_ = 0;
    soft.forEach((k, n) => {
      const add = n === soft.length - 1 ? extra - given_ : Math.floor((extra * out[k].width) / softSum / c.step) * c.step;
      given_ += add;
      out[k].width += add;
    });
    return out;
  });
}

/**
 * Places a band's rows from `left` in `available` width (decision G1).
 * Items are { id, locked, width }; `compact` is the kind's compact width and
 * `minWidth(item)` an item's narrowest size.
 *
 *   - Soft widths are settled first (softWidths) and count as locked here.
 *   - A row is compact when it has at most 3 cards (spans included) and, if
 *     any is locked, its compact and locked widths with the gaps stay within
 *     half the band. Its cards keep those widths, left-aligned.
 *   - Otherwise it fills: its unlocked cards that don't span share what is
 *     left after the locked ones and the spans.
 *   - A span keeps one width: its lock, else the compact width. It stretches
 *     only when a covered fill row has no other unlocked card, to that row's
 *     leftover. It never leaves its rows less than their other cards'
 *     minimums.
 *   - A span's x is the furthest right its rows' left neighbours end, plus a
 *     gap; cards right of it start a gap after it. A fill row's extra goes
 *     right of its spans first, so its left cards count compact there; they
 *     never push a span so far that its other rows' free cards drop below
 *     compact while another x avoids it (F-G1). So a row has a hole only
 *     before a span (when its left cards end sooner) or at its right end when
 *     it is compact or has nothing unlocked to fill with.
 *   - What doesn't fit at those widths shrinks as a fill row does, down to
 *     the minimums; past them the row is flagged, never quietly overlapped.
 *
 * Returns { rows: [[{ id, x, w }]], rights, over, spanOk, manual, tight }:
 * `rights` are the rows' right edges and `over[r]` whether row r didn't fit,
 * both before the final clamp; `manual[r]` whether row r's locked widths alone
 * overflow; `tight[r]` whether its unlocked cards got less than their
 * minimums. The placed rows are always inside the band, never overlapping.
 */
function layoutRows(c, given, left, available, compact, minWidth) {
  const end = left + available;
  const gapsOf = n => Math.max(0, n - 1) * c.gap;
  // Locked widths alone overflowing (soft ones bend, so they don't count).
  const manual = given.map(row => sumOf(row.filter(it => it.locked).map(it => it.width)) + gapsOf(row.length) > available + 0.5);
  const rows = softWidths(c, given, available, compact, minWidth);
  const spanList = spansInOrder(rows);
  const spanIds = new Set(spanList.map(([id]) => id));
  const isSpan = it => spanIds.has(it.id);
  const spanRows = new Map(spanList.map(([id, list]) => [id, list.map(([i]) => i)]));
  const occOf = id => spanRows.get(id) || [];
  const base = it => (it.locked ? it.width : compact);

  // 1. Each row compact or filling, on compact and locked widths.
  const compactRow = rows.map(row => {
    const total = sumOf(row.map(base)) + gapsOf(row.length);
    const anyLocked = row.some(it => it.locked);
    return row.length <= 3 && total <= available + 0.5 && (!anyLocked || total <= COMPACT_ROW_SHARE * available + 0.5);
  });

  // 2. Span widths: the lock, else compact. A fill row with no unlocked card
  // of its own gives its leftover to its unlocked spans, never so much that
  // another of a span's rows' free cards drop below the compact width (its
  // cap). Spans held by their cap leave the rest to the others; a span takes
  // the least it gets in any such row.
  const capOf = id => Math.min(...occOf(id).map(i => {
    const others = rows[i].filter(it => it.id !== id);
    return available - gapsOf(rows[i].length) - sumOf(others.map(it => (it.locked ? it.width : compact)));
  }));
  const stretchTo = new Map();
  rows.forEach((row, i) => {
    if (compactRow[i] || row.some(it => !it.locked && !isSpan(it))) return;
    const loose = row.filter(it => !it.locked).map(it => ({ id: it.id, cap: Math.max(compact, capOf(it.id)) }));
    if (!loose.length) return;
    let rest = available - gapsOf(row.length) - sumOf(row.filter(it => it.locked).map(it => it.width));
    loose.sort((a, b) => a.cap - b.cap).forEach((s, k) => {
      const left_ = loose.length - k;
      const share = left_ === 1 ? rest : Math.floor(rest / left_ / c.step) * c.step;
      const w = Math.min(s.cap, share);
      rest -= w;
      stretchTo.set(s.id, Math.min(stretchTo.get(s.id) ?? Infinity, w));
    });
  });
  const width = new Map();
  for (const [id, list] of spanList) {
    const item = rows[list[0][0]][list[0][1]];
    if (item.locked) { width.set(id, item.width); continue; }
    let w = stretchTo.has(id) ? Math.max(compact, stretchTo.get(id)) : compact;
    // Never more than its rows leave beside their other cards at minimum.
    for (const [i] of list) {
      const others = rows[i].filter(it => it.id !== id);
      const need = sumOf(others.map(it => (it.locked ? it.width : minWidth(it)))) + others.length * c.gap;
      w = Math.min(w, Math.floor((available - need) / c.step) * c.step);
    }
    width.set(id, Math.max(minWidth(item), w));
  }
  const spanW = it => width.get(it.id);
  const minOf = it => (isSpan(it) ? spanW(it) : it.locked ? it.width : minWidth(it));

  // 3. Each row's natural widths: compact, or the fill share.
  const natural = rows.map((row, i) => {
    if (compactRow[i]) return row.map(it => (isSpan(it) ? spanW(it) : base(it)));
    const free = row.filter(it => !it.locked && !isSpan(it));
    const taken = sumOf(row.filter(it => it.locked || isSpan(it)).map(it => (isSpan(it) ? spanW(it) : it.width)));
    const shares = c.distribute(available - gapsOf(row.length) - taken, free.length, free.length === row.length);
    let k = 0;
    return row.map(it => (isSpan(it) ? spanW(it) : it.locked ? it.width : shares[k++]));
  });

  // 4. Each span's x, left spans first. It starts where its rows' left
  // neighbours end, at their compact or locked widths in a row that has a
  // free card right of the span (a fill row's extra goes right first), else
  // at their natural widths. If that leaves a covered row's free cards below
  // compact while another x doesn't, or the shortfall could be shared more
  // evenly, the x with the best smallest free card wins (on the step). The x
  // is clamped so every row still fits its cards at their minimums (spanOk
  // false when no x does).
  const fixed = new Map();
  let spanOk = true;
  const freeOf = it => !it.locked && !isSpan(it);
  for (const [id, list] of spanList) {
    const w = width.get(id);
    let want = left, lo = left, hi = end - w;
    // Per covered row: the cards left of the span back to the last placed
    // span, and right of it up to the next placed one.
    const sides = [];
    for (const [i, j] of list) {
      const row = rows[i];
      let nat = left, min = left, from = left, k0 = 0;
      for (let k = 0; k < j; k++) {
        const f = fixed.get(row[k].id);
        if (f) { nat = min = from = f.x + f.w + c.gap; k0 = k + 1; continue; }
        min += minOf(row[k]) + c.gap;
      }
      const rightFree = !compactRow[i] && row.slice(j + 1).some(freeOf);
      for (let k = k0; k < j; k++) nat += (rightFree && freeOf(row[k]) ? compact : natural[i][k]) + c.gap;
      want = Math.max(want, nat);
      lo = Math.max(lo, min);
      let acc = 0, limit = end, k1 = row.length;
      for (let k = j + 1; k < row.length; k++) {
        const f = fixed.get(row[k].id);
        if (f) { limit = f.x - c.gap; k1 = k; break; }
        acc += c.gap + minOf(row[k]);
      }
      hi = Math.min(hi, limit - w - acc);
      sides.push({ from, cards: row.slice(k0, j), to: limit, after: row.slice(j + 1, k1) });
    }
    if (lo > hi + 0.5) { spanOk = false; fixed.set(id, { x: Math.max(lo, Math.min(want, hi)), w }); continue; }
    // The free cards' widths at this x, each capped at compact, smallest
    // first: what a side's free cards share once its locks and spans are in.
    const shareOf = (room, cards) => {
      const n = cards.filter(freeOf).length;
      if (!n) return null;
      const taken = sumOf(cards.filter(it => !freeOf(it)).map(it => (isSpan(it) ? spanW(it) : it.width)));
      return Math.min(compact, (room - taken - gapsOf(cards.length)) / n);
    };
    const score = x => sides.flatMap(s => [shareOf(x - c.gap - s.from, s.cards), shareOf(s.to - x - w - c.gap, s.after)])
      .filter(v => v !== null).sort((a, b) => a - b);
    const better = (a, b) => {
      for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > 0.5) return a[k] > b[k];
      return false;
    };
    let x = Math.max(lo, Math.min(want, hi)), best = score(x);
    for (let t = left + Math.ceil((lo - left) / c.step) * c.step; t <= hi + 0.5; t += c.step) {
      const s = score(t);
      if (better(s, best)) { x = t; best = s; }
    }
    fixed.set(id, { x, w });
  }

  // 5. Each row, segment by segment between its spans. A segment keeps its
  // natural widths, shrinking only if they don't fit before the next span;
  // a fill row's last segment fills to the band's end.
  const tight = rows.map(() => false);
  const placed = rows.map((row, i) => {
    const out = [];
    let segStart = left, buffer = [];
    const flush = (segEnd, last) => {
      if (!buffer.length) return;
      const avail = segEnd - segStart;
      const items = buffer.map(([it]) => it);
      let widths = buffer.map(([, w]) => w);
      const free = items.filter(it => !it.locked).length;
      const lockedSum = sumOf(items.filter(it => it.locked).map(it => it.width));
      const over = sumOf(widths) + gapsOf(items.length) > avail + 0.5;
      if (free && (over || (last && !compactRow[i]))) {
        const shares = c.distribute(avail - gapsOf(items.length) - lockedSum, free, free === items.length);
        let k = 0;
        widths = items.map(it => (it.locked ? it.width : shares[k++]));
      }
      let x = segStart;
      items.forEach((it, k) => {
        if (!it.locked && widths[k] < minWidth(it) - 0.5) tight[i] = true;
        out.push({ id: it.id, x, w: widths[k] });
        x += widths[k] + c.gap;
      });
      buffer = [];
    };
    row.forEach((it, j) => {
      const f = fixed.get(it.id);
      if (!f) { buffer.push([it, natural[i][j]]); return; }
      flush(f.x - c.gap, false);
      out.push({ id: it.id, x: f.x, w: f.w });
      segStart = f.x + f.w + c.gap;
    });
    flush(end, true);
    return out;
  });

  // A row doesn't fit when a card starts before its left neighbour's gap or
  // ends past the band. The clamp keeps whatever is drawn inside the band, in
  // order and a gap apart while there is room (the row is flagged anyway).
  const over = placed.map(row => row.some((p, j) => {
    const from = j === 0 ? left : row[j - 1].x + row[j - 1].w + c.gap;
    return p.x < from - 0.5 || p.x + p.w > end + 0.5;
  }));
  const rights = placed.map(row => (row.length ? row[row.length - 1].x + row[row.length - 1].w : left));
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
  return { rows: clamped, rights, over, spanOk, manual, tight };
}

// --- bands ----------------------------------------------------------------

/** A band zone's rows as ids. A column zone read as a band is one row per cap. */
export function bandRowIds(zone) {
  if (!zone) return [];
  if (Array.isArray(zone.rows)) return zone.rows.filter(r => Array.isArray(r) && r.length);
  if (Array.isArray(zone.items)) return zone.items.length ? [zone.items] : [];
  return [];
}

/** The shared card height of a band (setSlicerRowHeight / setKpiBandHeight). */
export function bandRowHeight(c, section, zone) {
  const min = section && section.type === "kpi" ? c.theme.kpiMinHeight : c.theme.slicerHeight;
  const v = zone ? zone.rowHeight : null;
  return Number.isFinite(v) ? Math.max(min, c.snap(v)) : min;
}

/**
 * The band row height a card height `h` on band element `id` means: a span
 * is as tall as its rows plus the gaps between them, so its height is shared
 * out over them; any other card is one row. Not snapped: the caller does.
 */
export function rowHeightOfCard(zone, id, h, gap) {
  const rows = zone?.rows || [];
  const own = rows.map((r, i) => (r.includes(id) ? i : -1)).filter(i => i >= 0);
  const n = Math.max(1, own.length);
  // Rows carry shares of the base height (V-D8): a card over rows worth 1.2
  // and 0.8 is 2 base rows tall, so divide by the shares, not the row count.
  const shares = sharesOf(zone, rows.length);
  const worth = shares ? own.reduce((s, i) => s + shares[i], 0) : n;
  return (h - (n - 1) * gap) / (worth || n);
}

/**
 * A band's row shares (zone.rowShares, V-D8): one number per row, summing to
 * the row count, so the band's total stays rows × rowHeight. null when the
 * zone has none or they don't fit its rows (then every row is 1).
 */
function sharesOf(zone, rowCount) {
  const s = zone?.rowShares;
  if (!Array.isArray(s) || s.length !== rowCount || rowCount < 2) return null;
  return s.every(v => Number.isFinite(v) && v > 0) ? s : null;
}

/**
 * The height of each drawn row. With R = bandRowHeight() and no shares it is
 * R for every row. With shares, row i is R × share (snapped, never under the
 * band's minimum) and the last row takes what is left, so the band's total
 * is always rows × R exactly.
 */
export function rowHeightsOf(c, section, zone) {
  const R = bandRowHeight(c, section, zone);
  const n = bandRowIds(zone).length;
  const shares = zone && Array.isArray(zone.rows) && n === zone.rows.length ? sharesOf(zone, n) : null;
  if (!shares) return Array.from({ length: n }, () => R);
  const min = section && section.type === "kpi" ? c.theme.kpiMinHeight : c.theme.slicerHeight;
  const h = shares.slice(0, n - 1).map(v => Math.max(min, c.snap(R * v)));
  h.push(n * R - h.reduce((s, v) => s + v, 0));
  return h;
}

/** Top y of each row of heights `h` from `top`, `gap` apart. */
export function rowTopsOf(h, top, gap) {
  let y = top;
  return h.map(v => { const at = y; y += v + gap; return at; });
}

/**
 * The rows (ids) of a band and its height on the page (0 when empty). Every
 * row is drawn (decision G4): too many rows squeeze the page instead.
 */
export function measureBand(c, section, zone) {
  const rows = bandRowIds(zone);
  const h = bandRowHeight(c, section, zone);
  const rowHeights = rowHeightsOf(c, section, zone);
  const height = rows.length ? rowHeights.reduce((s, v) => s + v, 0) + (rows.length - 1) * c.gap : 0;
  return { rows, rowHeight: h, rowHeights, height };
}

/** Every row's cap: the per-row setting of the band's kind (decision F3). */
function rowCapOf(c, rule) {
  return rule === "slicers" ? c.maxSlicers : c.maxKpis;
}

function itemOf(c, id) {
  const el = c.elements[id] || {};
  // A soft width (a drag, no lock) counts like a lock in the row rule (H2).
  return { id, type: el.type, locked: isLocked(el, "w"), width: sizeOf(el, "w") };
}

/**
 * The band's row limits (decision F3), counting a span in every row it
 * covers, each under the band's name: a row past the cap (band.rowCap), and
 * the last row at its cap (band.rowFull, info: the next card starts a new
 * row). Rows themselves are unlimited (decision G4).
 */
function reportLimits(c, diag, zoneKey, rule, rows, name) {
  const cap = rowCapOf(c, rule);
  const r = rows.findIndex(row => row.length > cap);
  const hit = { band: zoneKey, row: r + 1 || 1, count: r >= 0 ? rows[r].length : 0, max: cap };
  report(diag, r >= 0, `band.rowCap:${zoneKey}`, "error", MSG.band.rowCap({ ...hit, name }), hit);
  const last = rows.length - 1;
  const full = r < 0 && last >= 0 && rows[last].length === cap;
  const fullP = { band: zoneKey, row: last + 1, rows: rows.length, max: cap };
  report(diag, full, `band.rowFull:${zoneKey}`, "info", MSG.band.rowFull({ ...fullP, name }), fullP);
}

// A later row too wide for the band (0-based index, -1 for none): the band
// renders nothing (row 1 never does: it is flagged band.tooNarrow).
function reportRowOverflow(diag, zoneKey, r, name) {
  const p = { band: zoneKey, row: r + 1 || 2 };
  report(diag, r >= 0, `band.rowOverflow:${zoneKey}`, "error", MSG.band.rowOverflow({ ...p, name }), p);
}

/**
 * Lays out one band. `rule`: "slicers" (the horizontal slicer band) or "kpi"
 * (a KPI band). The rule follows the zone, not the element type, so a KPI
 * dropped in the slicer band is slicer-like (decision 2). Both share one row
 * rule (layoutRows); they differ in the compact width and the diagnostics.
 *
 * Returns { boxes: [{ id, x, y, w, h }] in reading order (a span at its first
 * row), rowTops, rowHeights (per drawn row, V-D8), invalid } where `invalid` is today's "render nothing" (the export
 * refuses the page).
 */
export function solveBand(c, { zoneKey, zone, rule, left, available, top }, diag) {
  const section = { type: rule === "slicers" ? "slicers" : "kpi" };
  const { rows: idRows, rowHeights } = measureBand(c, section, zone);
  const rowTops = rowTopsOf(rowHeights, top, c.gap);
  const rows = idRows.map(r => r.map(id => itemOf(c, id)));
  // The slicer band makes every card slicer-like, a KPI too (decision 2).
  const zoneKind = rule === "slicers" ? "slicers" : "band";
  const minWidth = item => (item.locked ? item.width : typeMin(c, item.type, zoneKind, "w"));
  const name = bandName(c.theme, zoneKey);
  reportLimits(c, diag, zoneKey, rule, idRows, name);
  let invalid = false;
  const laid = rows.length
    ? layoutRows(c, rows, left, available, compactWidthOf(rule), minWidth)
    : { rows: [], rights: [], over: [], spanOk: true, manual: [], tight: [] };
  const laterOver = () => laid.over.findIndex((o, i) => i > 0 && o);

  if (rule === "slicers") {
    report(diag, false, "slicer.columnOverflow", "error", MSG.slicer.columnOverflow);
    report(diag, laid.manual.some(Boolean), "slicer.manualWidthSum", "error", MSG.slicer.manualWidthSum);
    report(diag, laid.tight.some(Boolean), "slicer.tightFit", "warning", MSG.slicer.tightFit);
    const r = laterOver();
    reportRowOverflow(diag, zoneKey, r, name);
    invalid = r >= 0;
  } else {
    // Row 1 too wide (its locks, or its cards) renders nothing; a later row's
    // locks are flagged, and a later row too wide renders nothing too.
    const tag = kpiBandTag(c.theme, zoneKey);
    const manual0 = !!laid.manual[0];
    const row1Overflow = !manual0 && !!laid.over[0];
    report(diag, manual0, `kpi.row1ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row1ManualWidthSum(tag));
    report(diag, row1Overflow, `kpi.row1Overflow:${zoneKey}`, "error", MSG.kpi.row1Overflow(tag));
    const blocked = manual0 || row1Overflow;
    report(diag, !blocked && laid.manual.some((m, i) => i > 0 && m), `kpi.row2ManualWidthSum:${zoneKey}`, "error", MSG.kpi.row2ManualWidthSum(tag));
    const r = blocked ? -1 : laterOver();
    reportRowOverflow(diag, zoneKey, r, name);
    invalid = blocked || r >= 0;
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
    if (prev) { prev.h = rowTops[i] + rowHeights[i] - prev.y; return; }
    const box = { id: p.id, x: p.x, y: rowTops[i], w: p.w, h: rowHeights[i], row: i };
    seen.set(p.id, box);
    boxes.push(box);
  }));
  boxes.forEach(b => { delete b.row; });
  return { boxes, invalid, rowTops, rowHeights };
}
