// assets/js/layout/engine/content.js
//
// Content zones: trees of rows and cols holding charts (page-format §5.3),
// any depth the format allows (row → col → row). Generalizes
// computeChartRowHeights.js, computeChartsLayout.js, computeStackHeights.js
// and the fit checks of canAddChart.js.
//
// Sizes without a lock follow softPolicy, today's three behaviours:
//   root: "ignore"       a top-level row's soft height is ignored; unlocked rows
//                        share the chart region (computeChartRowHeights);
//   row:  "fixed"        a soft width in a row is kept as is, like a lock
//                        (v1 keeps an unlocked chart's stored width so it
//                        doesn't jump, computeChartsLayout);
//   col:  "proportional" soft heights in a col scale with the cell, so a
//                        row-height change keeps dragged proportions
//                        (computeStackHeights).
export const softPolicy = Object.freeze({ root: "ignore", row: "fixed", col: "proportional" });

import { isLocked, sizeOf, typeMin } from "./context.js";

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
 * along a row a width is fixed by a lock or a soft size (softPolicy.row);
 * along a col a height by a lock; across, the child's own minimum.
 */
export function need(c, child, axis, parentDir) {
  const n = nodeOf(c, child);
  if (parentDir === "row" && axis === "w") return sizeOf(n, "w") ?? minOf(c, child, "w");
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
  const parts = kids.map(k => need(c, k, axis, dir));
  const v = axis === along
    ? parts.reduce((s, p) => s + p, 0) + (kids.length - 1) * c.gap
    : Math.max(...parts);
  return Math.max(v, largestTypeMin(c, node, axis));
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
 * (computeChartRowHeights). `chartsHeight` and `gapCount` come from the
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

  // softPolicy.root: unlocked rows ignore a soft height and share evenly.
  const shares = c.distribute(remaining, unlockedIdx.length, false);
  let next = 0;
  rows.forEach((r, i) => {
    result[i] = locked[i] ? sizeOf(r, "h") : Math.max(shares[next++], mins[i]);
  });
  clampTowardHardMin(c, result, unlockedIdx, remaining);
  const unlockedSum = unlockedIdx.reduce((s, i) => s + result[i], 0);
  const lockedTarget = Math.max(0, target - unlockedSum);
  if (lockedSum > lockedTarget) clampTowardHardMin(c, result, lockedIdx, lockedTarget);
  return result;
}

/**
 * Widths of a row's children (computeChartsLayout): nothing fixed splits
 * evenly and mirrored; otherwise fixed children keep theirs (softPolicy.row)
 * and the rest share what is left, left to right, each at least its minimum.
 */
export function rowWidths(c, row, available) {
  const kids = kidsOf(row);
  const n = kids.length;
  if (n === 0) return [];
  const avail = available - (n - 1) * c.gap;
  const fixed = kids.map(k => sizeOf(nodeOf(c, k), "w"));
  const fixedCount = fixed.filter(w => w !== null).length;
  if (fixedCount === 0) return c.distribute(avail, n);
  const fixedSum = fixed.reduce((s, w) => s + (w || 0), 0);
  const shares = c.distribute(avail - fixedSum, n - fixedCount, false);
  let next = 0;
  return kids.map((k, i) => (fixed[i] !== null ? fixed[i] : Math.max(shares[next++], minOf(c, k, "w"))));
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
 * Heights of a col's children in a cell (computeStackHeights): locked keep
 * theirs; unlocked with soft heights all round scale proportionally
 * (softPolicy.col), else split evenly; each at least its minimum, then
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
  } else {
    const shares = c.distribute(remaining, unlockedIdx.length, false);
    unlockedIdx.forEach((i, k) => { heights[i] = Math.max(mins[i], shares[k]); });
  }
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
