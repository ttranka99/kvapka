// assets/js/layout/engine/content.js
//
// Content zones: trees of rows and cols holding charts (page-format §5.3),
// at any depth (dirs alternate row → col → row → ...). Generalizes
// v1's chart row-height, chart-width and stack-height solvers and its
// add-chart fit checks.
//
// Sizes without a lock follow softPolicy, today's three behaviours:
//   root: "ignore"       a top-level row's soft height is ignored; unlocked rows
//                        share the chart region (v1 chart row-height rule);
//   row:  "fixed"        a soft width in a row is kept as is, like a lock
//                        (v1 keeps an unlocked chart's stored width so it
//                        doesn't jump, v1 chart-width rule), while some child
//                        has no width to take the rest; when every child has
//                        one, the soft ones scale to fill, as in a col
//                        (decision F6);
//   col:  "proportional" soft heights in a col scale with the cell when every
//                        unlocked child has one, so a row-height change keeps
//                        dragged proportions (v1 stack-height rule). While
//                        some child has none, soft heights are kept and the
//                        unsized children share the rest; if that doesn't fit
//                        the soft ones bend toward their minimums first.
export const softPolicy = Object.freeze({ root: "ignore", row: "fixed", col: "proportional" });

import { sizeOf, typeMin } from "./context.js";
import { isLocked } from "../../model/util.js";

const isContainer = node => node !== null && typeof node === "object";
const dirOf = node => (node.dir === "col" ? "col" : "row");
const kidsOf = node => (Array.isArray(node.children) ? node.children : []);

function typeOf(c, id) {
  const el = c.elements[id];
  return el ? el.type : undefined;
}

// The largest type minimum on `axis` among the elements under `node`: a
// container is never smaller than its largest member (decision 12). For a v1
// row this is today's MIN_CHART_ROW_HEIGHT floor (rowEffectiveMinHeight).
function largestTypeMin(c, node, axis) {
  if (!isContainer(node)) return typeMin(c, typeOf(c, node), "content", axis);
  let m = 0;
  for (const k of kidsOf(node)) m = Math.max(m, largestTypeMin(c, k, axis));
  return m;
}

function nodeOf(c, node) {
  return isContainer(node) ? node : c.elements[node] || {};
}

/**
 * What `child` needs on `axis` inside a parent of direction `parentDir`:
 * along a row a width is fixed by a lock or a soft size (softPolicy.row;
 * `scales`: the row's soft widths scale, so only a lock is fixed); along a
 * col a height by a lock; across, the child's own minimum.
 */
export function need(c, child, axis, parentDir, scales = false) {
  const n = nodeOf(c, child);
  if (parentDir === "row" && axis === "w") return (scales && !isLocked(n, "w") ? null : sizeOf(n, "w")) ?? minOf(c, child, "w");
  if (parentDir === "col" && axis === "h" && isLocked(n, "h")) return sizeOf(n, "h");
  return minOf(c, child, axis);
}

/**
 * Bottom-up minimum of a content node: an element's type minimum; a row sums
 * its children's widths and takes the max of their heights, a col the
 * reverse; never below largestTypeMin.
 */
export function minOf(c, node, axis) {
  if (!isContainer(node)) return typeMin(c, typeOf(c, node), "content", axis);
  const dir = dirOf(node);
  const kids = kidsOf(node);
  if (kids.length === 0) return 0;
  const along = dir === "row" ? "w" : "h";
  const scales = dir === "row" && softScales(c, kids);
  const parts = kids.map(k => need(c, k, axis, dir, scales));
  const v = axis === along
    ? parts.reduce((s, p) => s + p, 0) + (kids.length - 1) * c.gap
    : Math.max(...parts);
  return Math.max(v, largestTypeMin(c, node, axis));
}

// Re-shares `total` over the entries at `idx` when one of them is below its
// minimum but all the minimums fit: those go to their minimum and the rest
// share what is left in the proportions they had (decision F1: a deep group
// needs more room than an even share, and the cards around it can give it).
// Each is snapped to the step; the last free one takes the remainder.
function honourMins(c, sizes, idx, mins, total) {
  const sum = idx.reduce((s, i) => s + sizes[i], 0);
  if (sum <= total + 0.5 && idx.every(i => sizes[i] >= mins[i] - 0.5)) return;
  if (idx.reduce((s, i) => s + mins[i], 0) > total) return;
  const fixed = new Set();
  for (let guard = 0; guard <= idx.length; guard++) {
    const free = idx.filter(i => !fixed.has(i));
    const pool = total - idx.reduce((s, i) => s + (fixed.has(i) ? mins[i] : 0), 0);
    const weight = free.reduce((s, i) => s + Math.max(sizes[i], 1), 0);
    const below = free.filter(i => Math.max(sizes[i], 1) * pool / weight < mins[i]);
    if (below.length === 0) {
      let assigned = 0;
      free.forEach((i, k) => {
        const v = k === free.length - 1 ? pool - assigned : Math.max(mins[i], c.snap(Math.max(sizes[i], 1) * pool / weight));
        assigned += v;
        sizes[i] = v;
      });
      idx.forEach(i => { if (fixed.has(i)) sizes[i] = mins[i]; });
      return;
    }
    below.forEach(i => fixed.add(i));
  }
}

// Shrinks the entries at `idx` until they fit in `remaining`, each by its
// share of the headroom above the theme's hard floor (clampUnlockedRows /
// clampUnlockedStack).
function clampTowardHardMin(c, sizes, idx, remaining) {
  const sum = idx.reduce((s, i) => s + sizes[i], 0);
  const excess = sum - remaining;
  if (excess <= 0) return;
  const floor = c.theme.hardMinChartHeight;
  const headroom = idx.reduce((s, i) => s + Math.max(0, sizes[i] - floor), 0);
  if (headroom <= 0) return;
  const ratio = Math.min(1, excess / headroom);
  idx.forEach(i => {
    sizes[i] = c.snap(sizes[i] - Math.max(0, sizes[i] - floor) * ratio);
  });
}

/**
 * Heights of every top-level row across all content zones at once
 * (v1 chart row-height rule). `chartsHeight` and `gapCount` come from the
 * section walk, which already took the interior KPI bands out as fixed blocks.
 */
export function rootRowHeights(c, rows, chartsHeight, gapCount) {
  const n = rows.length;
  if (n === 0) return [];
  const locked = rows.map(r => isLocked(r, "h"));
  const mins = rows.map(r => minOf(c, r, "h"));
  const totalGaps = (gapCount ?? n - 1) * c.gap;
  const lockedSum = rows.reduce((s, r, i) => s + (locked[i] ? sizeOf(r, "h") : 0), 0);
  let remaining = Math.max(0, chartsHeight - totalGaps - lockedSum);
  const lockedIdx = [], unlockedIdx = [];
  locked.forEach((l, i) => (l ? lockedIdx : unlockedIdx).push(i));
  const result = new Array(n);
  const target = Math.max(0, chartsHeight - totalGaps);

  if (unlockedIdx.length === 0) {
    // Every row locked: scale to fill the region; the stored sizes stay.
    rows.forEach((r, i) => { result[i] = sizeOf(r, "h") ?? mins[i]; });
    const sum = result.reduce((s, h) => s + h, 0);
    if (sum > 0 && sum !== target) {
      let assigned = 0;
      rows.forEach((r, i) => {
        if (i === n - 1) result[i] = Math.max(mins[i], target - assigned);
        else {
          result[i] = Math.max(mins[i], c.snap(result[i] * (target / sum)));
          assigned += result[i];
        }
      });
    }
    return result;
  }

  // Unlocked rows with a soft height keep it (H2); the rest share what is
  // left. If every unlocked row is soft they scale to fill. When it doesn't
  // fit, soft heights bend toward their minimums before anything else gives.
  const softIdx = unlockedIdx.filter(i => sizeOf(rows[i], "h") !== null);
  const freeIdx = unlockedIdx.filter(i => sizeOf(rows[i], "h") === null);
  lockedIdx.forEach(i => { result[i] = sizeOf(rows[i], "h"); });
  if (softIdx.length === 0) {
    const shares = c.distribute(remaining, unlockedIdx.length, false);
    unlockedIdx.forEach((i, k) => { result[i] = Math.max(shares[k], mins[i]); });
  } else if (freeIdx.length === 0) {
    // A row that would fall under its minimum stays at it; the others scale
    // to what is left.
    const pinned = new Set();
    for (let pass = 0; pass <= softIdx.length; pass++) {
      const open = softIdx.filter(i => !pinned.has(i));
      const left = remaining - softIdx.reduce((s, i) => s + (pinned.has(i) ? mins[i] : 0), 0);
      const sum = open.reduce((s, i) => s + sizeOf(rows[i], "h"), 0);
      const low = open.filter(i => sizeOf(rows[i], "h") * (left / sum) < mins[i]);
      if (low.length === 0 || open.length === low.length) {
        let assigned = 0;
        open.forEach((i, k) => {
          result[i] = k === open.length - 1 ? Math.max(mins[i], left - assigned) : Math.max(mins[i], c.snap(sizeOf(rows[i], "h") * (left / sum)));
          assigned += result[i];
        });
        break;
      }
      low.forEach(i => pinned.add(i));
    }
    pinned.forEach(i => { result[i] = mins[i]; });
  } else {
    const freeMin = freeIdx.reduce((s, i) => s + mins[i], 0);
    const room = Math.max(0, remaining - freeMin);
    const want = softIdx.map(i => Math.max(sizeOf(rows[i], "h"), mins[i]));
    const wantSum = want.reduce((s, h) => s + h, 0);
    const minSum = softIdx.reduce((s, i) => s + mins[i], 0);
    const ratio = wantSum <= room ? 1 : wantSum > minSum ? Math.max(0, (room - minSum) / (wantSum - minSum)) : 0;
    softIdx.forEach((i, k) => {
      result[i] = ratio === 1 ? want[k] : Math.max(mins[i], c.snap(mins[i] + (want[k] - mins[i]) * ratio));
    });
    const softSum = softIdx.reduce((s, i) => s + result[i], 0);
    const shares = c.distribute(Math.max(0, remaining - softSum), freeIdx.length, false);
    freeIdx.forEach((i, k) => { result[i] = Math.max(shares[k], mins[i]); });
  }
  clampTowardHardMin(c, result, unlockedIdx, remaining);
  const unlockedSum = unlockedIdx.reduce((s, i) => s + result[i], 0);
  const lockedTarget = Math.max(0, target - unlockedSum);
  if (lockedSum > lockedTarget) clampTowardHardMin(c, result, lockedIdx, lockedTarget);
  return result;
}

// A row whose children all have a width, some of them soft: the soft ones
// scale to fill instead of staying fixed (softPolicy.row, decision F6).
function softScales(c, kids) {
  const nodes = kids.map(k => nodeOf(c, k));
  return nodes.length > 0 && nodes.every(n => sizeOf(n, "w") !== null) && nodes.some(n => !isLocked(n, "w"));
}

/**
 * Widths of a row's children (v1 chart-width rule): nothing fixed splits
 * evenly and mirrored; otherwise fixed children keep theirs (softPolicy.row)
 * and the rest share what is left, left to right, each at least its minimum.
 * When every child has a width, the soft ones scale to what the locked ones
 * leave, as soft heights do in a col.
 */
export function rowWidths(c, row, available) {
  const kids = kidsOf(row);
  const n = kids.length;
  if (n === 0) return [];
  const avail = available - (n - 1) * c.gap;
  const fixed = kids.map(k => sizeOf(nodeOf(c, k), "w"));
  const fixedCount = fixed.filter(w => w !== null).length;
  if (fixedCount === 0) {
    const even = c.distribute(avail, n);
    honourMins(c, even, kids.map((k, i) => i), kids.map(k => minOf(c, k, "w")), avail);
    return even;
  }
  if (softScales(c, kids)) {
    const soft = kids.map((k, i) => (isLocked(nodeOf(c, k), "w") ? -1 : i)).filter(i => i >= 0);
    const lockedSum = fixed.reduce((s, w, i) => s + (soft.includes(i) ? 0 : w), 0);
    const softSum = soft.reduce((s, i) => s + fixed[i], 0);
    const remaining = Math.max(0, avail - lockedSum);
    if (softSum !== remaining) {
      const out = fixed.slice();
      let assigned = 0;
      soft.forEach((i, k) => {
        const w = k === soft.length - 1 ? remaining - assigned : c.snap(fixed[i] * (remaining / softSum));
        out[i] = Math.max(minOf(c, kids[i], "w"), w);
        assigned += out[i];
      });
      honourMins(c, out, soft, kids.map(k => minOf(c, k, "w")), remaining);
      return out;
    }
  }
  const fixedSum = fixed.reduce((s, w) => s + (w || 0), 0);
  const shares = c.distribute(avail - fixedSum, n - fixedCount, false);
  let next = 0;
  const out = kids.map((k, i) => (fixed[i] !== null ? fixed[i] : Math.max(shares[next++], minOf(c, k, "w"))));
  const free = kids.map((k, i) => i).filter(i => fixed[i] === null);
  honourMins(c, out, free, kids.map(k => minOf(c, k, "w")), avail - fixedSum);
  return out;
}

// Scales the heights at `idx` to sum to `target`, each at least the hard
// floor (fitHeightsTo: every entry locked but the cell changed size).
function fitTo(c, heights, idx, target) {
  const sum = idx.reduce((s, i) => s + heights[i], 0);
  if (sum <= 0 || sum === target) return;
  const floor = c.theme.hardMinChartHeight;
  let assigned = 0;
  idx.forEach((i, k) => {
    if (k === idx.length - 1) heights[i] = Math.max(floor, target - assigned);
    else {
      heights[i] = Math.max(floor, c.snap(heights[i] * (target / sum)));
      assigned += heights[i];
    }
  });
}

/**
 * Heights of a col's children in a cell (v1 stack-height rule): locked keep
 * theirs; unlocked with soft heights all round scale proportionally
 * (softPolicy.col); with only some soft, those keep their height (bending
 * down first when short) and the unsized split the rest; each at least its minimum, then
 * squeezed toward the hard floor if the cell is short.
 */
export function colHeights(c, col, cellHeight) {
  const kids = kidsOf(col);
  const n = kids.length;
  const available = Math.max(0, cellHeight - (n - 1) * c.gap);
  const heights = new Array(n).fill(0);
  const lockedIdx = [], unlockedIdx = [];
  const nodes = kids.map(k => nodeOf(c, k));
  nodes.forEach((nd, i) => (isLocked(nd, "h") ? lockedIdx : unlockedIdx).push(i));

  let lockedSum = 0;
  lockedIdx.forEach(i => { heights[i] = sizeOf(nodes[i], "h"); lockedSum += heights[i]; });
  const remaining = Math.max(0, available - lockedSum);

  if (unlockedIdx.length === 0) {
    fitTo(c, heights, lockedIdx, available);
    return heights;
  }
  const mins = kids.map(k => minOf(c, k, "h"));
  const soft = unlockedIdx.map(i => sizeOf(nodes[i], "h"));
  const softSum = soft.reduce((s, h) => s + (h ?? 0), 0);
  if (soft.every(h => h !== null) && softSum > 0) {
    let assigned = 0;
    unlockedIdx.forEach((i, k) => {
      let h;
      if (k === unlockedIdx.length - 1) h = remaining - assigned;
      else { h = c.snap(soft[k] * (remaining / softSum)); assigned += h; }
      heights[i] = Math.max(mins[i], h);
    });
  } else if (soft.some(h => h !== null && h > 0)) {
    const isSized = k => soft[k] !== null && soft[k] > 0;
    const sizedK = unlockedIdx.map((_, k) => k).filter(isSized);
    const freeK = unlockedIdx.map((_, k) => k).filter(k => !isSized(k));
    const sizedSum = sizedK.reduce((s, k) => s + soft[k], 0);
    const freeMin = freeK.reduce((s, k) => s + mins[unlockedIdx[k]], 0);
    // Bend before squeeze: soft heights shrink first when the rest won't fit.
    const scale = sizedSum + freeMin > remaining ? Math.max(0, remaining - freeMin) / sizedSum : 1;
    let used = 0;
    sizedK.forEach(k => {
      const i = unlockedIdx[k];
      heights[i] = Math.max(mins[i], scale < 1 ? c.snap(soft[k] * scale) : soft[k]);
      used += heights[i];
    });
    const shares = c.distribute(Math.max(0, remaining - used), freeK.length, false);
    freeK.forEach((k, j) => { const i = unlockedIdx[k]; heights[i] = Math.max(mins[i], shares[j]); });
  } else {
    const shares = c.distribute(remaining, unlockedIdx.length, false);
    unlockedIdx.forEach((i, k) => { heights[i] = Math.max(mins[i], shares[k]); });
  }
  honourMins(c, heights, unlockedIdx, mins, remaining);
  clampTowardHardMin(c, heights, unlockedIdx, remaining);
  const unlockedSum = unlockedIdx.reduce((s, i) => s + heights[i], 0);
  const lockedRemaining = available - unlockedSum;
  if (lockedSum > lockedRemaining) clampTowardHardMin(c, heights, lockedIdx, lockedRemaining);
  return heights;
}

/**
 * Places `node` in its rect, writing element boxes (reading order) and
 * container rects to `out`, and noting fit problems: a row narrower than
 * its children's minimum (`out.tooWide`), a col child below its minimum
 * (`out.squeezed`).
 */
export function layoutNode(c, node, x, y, w, h, out) {
  if (!isContainer(node)) {
    out.boxes.push({ id: node, x, y, w, h });
    return;
  }
  out.containers.set(node.id, { x, y, w, h });
  const kids = kidsOf(node);
  if (dirOf(node) === "row") {
    const minW = minOf(c, node, "w");
    if (minW > w) out.tooWide.push({ id: node.id, need: minW, available: w });
    const widths = rowWidths(c, node, w);
    let cx = x;
    kids.forEach((k, i) => {
      layoutNode(c, k, cx, y, widths[i], h, out);
      cx += widths[i] + c.gap;
    });
  } else {
    const heights = colHeights(c, node, h);
    let cy = y;
    kids.forEach((k, i) => {
      if (heights[i] < need(c, k, "h", "col")) out.squeezed.push({ id: isContainer(k) ? k.id : k, height: heights[i] });
      layoutNode(c, k, x, cy, w, heights[i], out);
      cy += heights[i] + c.gap;
    });
  }
}
