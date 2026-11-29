// assets/js/layout/sectionWalker.js
//
// The single authority on where a theme's sections land. The canvas solver
// and the theme editor's preview share it so they can't drift apart.
// Pure, never reads `state`. Everything comes in through `theme` (a
// normalized theme, live or draft) and `content` (what is being placed:
// slicer count, KPI cards, chart rows).

import { snapToStepOf } from "./sizeStep.js";

/**
 * What is left of the span [baseLeft, baseLeft + baseWidth] beside a taken
 * span, on the side away from it, minus `gap`. The free side is the one with
 * more room (right on a tie). A taken span that doesn't overlap the base
 * leaves it whole. The content box beside the slicer column and the band
 * beside a narrow header are both this. Returns { left, width }.
 */
export function freeSpan(baseLeft, baseWidth, takenLeft, takenWidth, gap) {
  const baseEnd = baseLeft + baseWidth;
  const takenEnd = takenLeft + takenWidth;
  if (takenEnd <= baseLeft || takenLeft >= baseEnd) return { left: baseLeft, width: baseWidth };
  if (takenLeft - baseLeft <= baseEnd - takenEnd) {
    const left = takenEnd + gap;
    return { left, width: baseEnd - left };
  }
  return { left: baseLeft, width: takenLeft - gap - baseLeft };
}

// The KPI/chart content box left beside a vertical slicer column of the given
// width and side. Used by the walk below (the live width).
export function contentBoxFor(theme, columnWidth, side) {
  const usable = theme.canvasWidth - 2 * theme.margin;
  const columnLeft = side === "right" ? theme.canvasWidth - theme.margin - columnWidth : theme.margin;
  const { left, width } = freeSpan(theme.margin, usable, columnLeft, columnWidth, theme.gapKpiToCharts);
  return { contentLeft: left, contentWidth: width };
}

/**
 * The header's horizontal span (decision HD1) and whether it shares its slot
 * (HD3): `titleWidth` 0 is the full usable width, anything else at least
 * 100 px and at most the usable width; aligned left, right or centred
 * (snapped). Only a narrower header aligned to a side leaves room for a
 * partner band. Returns { x, w, shares }.
 */
export function headerSpan(theme) {
  const usable = theme.canvasWidth - 2 * theme.margin;
  const w = theme.titleWidth > 0 ? Math.min(Math.max(theme.titleWidth, 100), usable) : usable;
  const align = theme.titleAlign === "right" || theme.titleAlign === "center" ? theme.titleAlign : "left";
  const x = align === "right" ? theme.margin + usable - w
    : align === "center" ? theme.margin + snapToStepOf(theme.step, (usable - w) / 2)
      : theme.margin;
  return { x, w, shares: w < usable && align !== "center" };
}

/**
 * The band a shared header sits beside (HD3), as an index into `stack`, or
 * -1. `stack` is one slice of an effective stack (zero-space sections
 * dropped); `titleIndex` is the title's index in it. The next entry if it is
 * a slicers or KPI band, else the previous one if it is, else none. Charts
 * never share, and a vertical theme's slicers are never in the stack.
 */
export function headerPartner(stack, titleIndex) {
  const band = i => i >= 0 && i < stack.length && (stack[i].type === "slicers" || stack[i].type === "kpi");
  if (titleIndex < 0) return -1;
  if (band(titleIndex + 1)) return titleIndex + 1;
  if (band(titleIndex - 1)) return titleIndex - 1;
  return -1;
}

// Folds a shared header's partner band into the title entry as
// `entry.partner`, so the stack walks the slot once (as tall as the taller of
// the two). Returns a new stack; unchanged when the header doesn't share.
function foldPartner(theme, stack, shares) {
  if (!shares) return stack;
  const ti = stack.findIndex(s => s.type === "title");
  const p = headerPartner(stack, ti);
  if (p < 0) return stack;
  const title = stack[ti];
  const partner = stack[p];
  const composite = { ...title, height: Math.max(title.height, partner.height), partner, partnerAfter: p > ti };
  return stack.map((s, i) => (i === ti ? composite : s)).filter((s, i) => i !== p);
}

// The entry boundaryGap() reads its rules from: a shared header slot takes
// its partner band's type and gapBefore, so the gaps around it follow the
// band's rules.
const gapEntry = s => s.partner || s;

// The gap above stack index `i` (i >= 1) of an *effective* stack, i.e. one
// with all zero-space sections already dropped.
//
//   1. a charts section above the boundary: the wide block gap;
//   2. vertical slicer column: only the boundary right after the title gets
//      the block gap, the rest stay tight. A slice without the title (the
//      chart region below a title in the prefix) keeps the rule it always
//      had: its second entry;
//   3. otherwise tight, unless the section here IS a charts group (the
//      KPI-to-charts gap).
//
// An explicit gapBefore ("small"/"block") on the section overrides all this.
function boundaryGap(theme, stack, i, vertical) {
  const entry = gapEntry(stack[i]);
  if (entry.gapBefore === "small") return theme.gapSmall;
  if (entry.gapBefore === "block") return theme.gapKpiToCharts;

  const chartsAbove = stack.slice(0, i).some(s => s.type === "charts");
  if (chartsAbove) return theme.gapKpiToCharts;
  if (vertical) {
    const ti = stack.findIndex(s => s.type === "title");
    return i === (ti < 0 ? 1 : ti + 1) ? theme.gapKpiToCharts : theme.gapSmall;
  }
  return entry.type === "charts" ? theme.gapKpiToCharts : theme.gapSmall;
}

// A band's height from its card count: as many rows as the per-row cap
// needs, each `rowHeight` tall, a small gap apart. Rows are unlimited
// (decision G4); the engine passes its measured heights instead.
function measureBandHeight(theme, perRow, count, rowHeight) {
  if (count <= 0) return 0;
  const rows = Math.ceil(count / Math.max(1, perRow));
  return rows * rowHeight + (rows - 1) * theme.gapSmall;
}

// Walks a slice of `sections`, dropping those that take no space and adding
// each one's height (or, for charts, its row group). `chartGroupBySectionId`
// is built once in walkSections() so row assignment is consistent across the
// two slices this is called on (prefix and chart region).
function buildEffectiveStack(theme, sectionsSlice, ctx) {
  const { vertical, slicerCount, slicersPerRow, slicerRowHeight, kpisPerRow, kpiCardsBySectionId, kpiBandHeights, chartGroupBySectionId, sectionHeights } = ctx;
  // A band the caller already measured (the engine's bands can have any row
  // count) takes that height instead of the count-based one below.
  const measured = id => (sectionHeights ? sectionHeights.get(id) : undefined);
  const out = [];
  sectionsSlice.forEach(s => {
    if (s.type === "title") {
      out.push({ ...s, height: theme.titleHeight });
      return;
    }
    if (s.type === "slicers") {
      if (vertical || slicerCount === 0) return;
      const height = measured(s.id) ?? measureBandHeight(theme, slicersPerRow, slicerCount, slicerRowHeight);
      out.push({ ...s, height });
      return;
    }
    if (s.type === "kpi") {
      const cards = kpiCardsBySectionId.get(s.id) || [];
      if (cards.length === 0) return;
      const rowHeight = kpiBandHeights[s.id] ?? theme.kpiMinHeight;
      const height = measured(s.id) ?? measureBandHeight(theme, kpisPerRow, cards.length, rowHeight);
      out.push({ ...s, height, cards });
      return;
    }
    if (s.type === "charts") {
      const group = chartGroupBySectionId.get(s.id);
      if (!group || group.count === 0) return;
      out.push({ ...s, group });
    }
  });
  return out;
}

// Places an effective stack from `startY`, with boundaryGap() between
// entries. Charts entries expand into rows (from the solved `rowHeights`) and
// write `rowTops`; other entries take their measured height.
//
// Each placed box records its applied gap as `gapAbove`, so consumers (the
// theme editor's gap rulers) don't re-derive it. `startGap` is the gap above
// the first entry: already included in `startY`, so recorded but not added
// again. null when nothing is above it.
//
// A shared header slot (foldPartner()) places two boxes at one top: the
// title at the header's span and its partner band in the room left beside
// it (freeSpan() of the band's own span, `header.bases`), each with
// `left`/`width`. The stack moves on by the taller of the two.
function placeStack(theme, effectiveStack, startY, vertical, rowHeights, rowTops, startGap = null, header = null) {
  let y = startY;
  const placed = [];
  effectiveStack.forEach((entry, i) => {
    const gapAbove = i > 0 ? boundaryGap(theme, effectiveStack, i, vertical) : startGap;
    if (i > 0) y += gapAbove;
    const top = y;
    let height;
    if (entry.type === "charts") {
      const { startRow, count } = entry.group;
      let rowY = top;
      for (let r = 0; r < count; r++) {
        const rowIndex = startRow + r;
        rowTops[rowIndex] = rowY;
        rowY += rowHeights[rowIndex] + (r < count - 1 ? theme.gapSmall : 0);
      }
      height = rowY - top;
    } else {
      height = entry.height;
    }
    y = top + height;
    if (entry.partner) {
      const { partner, partnerAfter, ...title } = entry;
      const base = header.bases[partner.type];
      const span = freeSpan(base.left, base.width, header.x, header.w, theme.gapSmall);
      const h = theme.titleHeight;
      const pair = [
        { ...title, top, bottom: top + h, height: h, gapAbove, left: header.x, width: header.w },
        { ...partner, top, bottom: top + partner.height, height: partner.height, gapAbove, left: span.left, width: span.width }
      ];
      placed.push(...(partnerAfter ? pair : pair.reverse()));
      return;
    }
    placed.push({ ...entry, top, bottom: y, height, gapAbove });
  });
  return { placed, endY: y };
}

/**
 * Walks `theme.sections` and places every one, given the content being
 * laid out.
 *
 * @param {object} theme - a normalized theme (live or draft).
 * @param {object} content
 * @param {number} content.slicerCount - how many slicers exist.
 * @param {number} content.slicersPerRow - per-row cap; more slicers than this
 *   need more rows in the horizontal band.
 * @param {number} content.kpisPerRow - per-row cap for a KPI band.
 * @param {Map<string, Array>} content.kpiCardsBySectionId - a `kpi`
 *   section's id -> its cards (each needs at most a `.height`).
 * @param {number} content.chartRowCount - how many chart rows exist.
 * @param {Array<{sectionId:string, startRow:number, count:number}>} content.chartGroups -
 *   computeChartGroups(chartsSections, chartRowCount). Required: the caller
 *   computes it anyway, so it is passed in, not recomputed.
 * @param {"horizontal"|"vertical"} content.orientation
 * @param {"left"|"right"} content.slicerSide
 * @param {number} content.columnWidth - the vertical slicer column's width.
 * @param {number} [content.slicerRowHeight] - the horizontal band's shared
 *   slicer height. Defaults to the theme's slicerHeight (the editor preview).
 * @param {Object<string, number>} [content.kpiBandHeights] - a `kpi`
 *   section's id -> its cards' shared height. A missing id gets kpiMinHeight.
 * @param {Map<string, number>} [content.sectionHeights] - a slicers or `kpi`
 *   section's id -> its measured band height, overriding the count-based
 *   one (the pure engine, whose bands can have any number of rows).
 * @param {(v: {chartsHeight:number, chartRowGapCount:number}) => number[]} content.rowHeightSolver
 */
export function walkSections(theme, content) {
  const {
    slicerCount,
    slicersPerRow,
    kpisPerRow,
    kpiCardsBySectionId,
    chartRowCount,
    orientation,
    slicerSide,
    columnWidth,
    rowHeightSolver
  } = content;

  const vertical = orientation === "vertical";
  const sections = theme.sections;

  // HEADER
  //
  // Its span is known up front (headerSpan()); its top comes from where the
  // walk places the title, since it may sit anywhere in the stack (HD2).
  const usable = theme.canvasWidth - 2 * theme.margin;
  const span = headerSpan(theme);

  const slicerRowHeight = content.slicerRowHeight ?? theme.slicerHeight;

  // The column reserves width only while slicers exist, so an empty page
  // doesn't lose ~320px to nothing.
  const hasColumn = vertical && slicerCount > 0;

  // The box KPIs and charts lay out in: the full usable width, or, in
  // vertical mode, the space beside the slicer column.
  const { contentLeft, contentWidth } = hasColumn
    ? contentBoxFor(theme, columnWidth, slicerSide)
    : { contentLeft: theme.margin, contentWidth: usable };

  // Where the column starts, whether or not it's showing. The renderer and
  // the resize handle read it instead of deriving it from slicerSide.
  const slicerColumnLeft = slicerSide === "right"
    ? theme.canvasWidth - theme.margin - columnWidth
    : theme.margin;

  // A shared header's partner takes the rest of its own band's span: the
  // slicer band spans the usable width, a KPI band the content box.
  const header = {
    x: span.x,
    w: span.w,
    bases: { slicers: { left: theme.margin, width: usable }, kpi: { left: contentLeft, width: contentWidth } }
  };

  // --- shared bookkeeping ---------------------------------------------
  //
  // computeChartGroups is not imported here on purpose. The caller
  // (the engine or the preview) already has it.
  const chartGroupBySectionId = new Map(content.chartGroups.map(g => [g.sectionId, g]));

  const kpiBandHeights = content.kpiBandHeights ?? {};
  const ctx = { vertical, slicerCount, slicersPerRow, slicerRowHeight, kpisPerRow, kpiCardsBySectionId, kpiBandHeights, chartGroupBySectionId, sectionHeights: content.sectionHeights };

  // The stack splits at the first charts section (normalizeSections()
  // guarantees one). Above it is the prefix (title, slicers, header KPI),
  // unaffected by the chart region. From it on is the chart region, shared by
  // the row solver and any KPI bands inside it (the "second" band). The title
  // may sit in either.
  const firstChartsIndex = sections.findIndex(s => s.type === "charts");
  const prefixSections = sections.slice(0, firstChartsIndex);
  const interiorSections = sections.slice(firstChartsIndex);

  const prefixEffective = foldPartner(theme, buildEffectiveStack(theme, prefixSections, ctx), span.shares);
  const { placed: placedPrefix, endY: prefixEnd } = placeStack(
    theme, prefixEffective, theme.margin, vertical, [], [], null, header
  );

  // The prefix-to-charts gap uses the usual rule, as if the first charts
  // section (even one with zero rows) sat right after the prefix. So chartsTop
  // stays meaningful when nothing renders (chartRowCount === 0): it is where
  // a chart row would start. An empty prefix (the title moved below) starts
  // the chart region at the margin.
  const firstInteriorSection = interiorSections[0];
  const gapToInterior = prefixEffective.length
    ? boundaryGap(theme, [...prefixEffective, { ...firstInteriorSection, type: "charts" }], prefixEffective.length, vertical)
    : null;
  const chartsTop = prefixEnd + (gapToInterior ?? 0);
  const chartsBottom = theme.canvasHeight - theme.margin;

  const interiorEffective = foldPartner(theme, buildEffectiveStack(theme, interiorSections, ctx), span.shares);

  // A shared slot counts once, as tall as the taller of the two.
  let interiorFixed = 0;
  let interiorGaps = 0;
  let activeChartGroupCount = 0;
  interiorEffective.forEach((entry, i) => {
    if (i > 0) interiorGaps += boundaryGap(theme, interiorEffective, i, vertical);
    if (entry.type === "charts") activeChartGroupCount++;
    else interiorFixed += entry.height;
  });

  // The rows' shared budget: the chart region minus its fixed content (KPI
  // bands inside it are ordinary stack entries) and the gaps around it.
  // chartRowGapCount counts only gaps *within* a chart group; gaps between
  // groups are already in interiorGaps. That is why the row solver needs it
  // instead of assuming n - 1 gaps.
  const chartsHeightBudget = chartsBottom - chartsTop - interiorFixed - interiorGaps;
  const chartRowGapCount = chartRowCount - activeChartGroupCount;

  const rowHeights = rowHeightSolver({
    chartsHeight: chartsHeightBudget,
    chartRowGapCount
  });

  const rowTops = new Array(chartRowCount).fill(0);
  const { placed: placedInterior } = placeStack(
    theme, interiorEffective, chartsTop, vertical, rowHeights, rowTops, gapToInterior, header
  );

  const placed = placedPrefix.concat(placedInterior);
  const sectionById = Object.fromEntries(placed.filter(s => s.id).map(s => [s.id, s]));

  // The title is always in the stack (even 0 px tall), so it is always placed.
  const placedTitle = placed.find(s => s.type === "title");
  const headerRect = { x: span.x, y: placedTitle ? placedTitle.top : theme.margin, w: span.w, h: theme.titleHeight };

  // SLICERS
  //
  // Horizontal: a band that pushes the KPI/chart content down.
  // Vertical: a column at the side that takes width, not height, so the
  // bands below are laid out as if there were no slicers.
  //
  // The nominal band top, right below the header, is only the fallback for
  // an empty horizontal band. A rendered band is placed by the walk in theme
  // order, and the returned slicersTop uses that (placedSlicers below).
  const slicersTop = headerRect.y + headerRect.h + theme.gapSmall;

  // The column (HD4) clears the header only when their x ranges overlap: below
  // it (30px, 20px on HD) when the header is first in the stack, above it when
  // the header sits lower down, and the full height when they don't overlap.
  const overlaps = span.x < slicerColumnLeft + columnWidth && slicerColumnLeft < span.x + span.w;
  // A shared slot is one entry, so a header beside the first band is first.
  const titleFirst = [...prefixEffective, ...interiorEffective][0]?.type === "title";
  const slicerColumnTop = overlaps && titleFirst ? headerRect.y + headerRect.h + theme.gapKpiToCharts : theme.margin;
  const slicerColumnBottom = overlaps && !titleFirst ? headerRect.y - theme.gapKpiToCharts : theme.canvasHeight - theme.margin;
  const slicerColumnHeight = slicerColumnBottom - slicerColumnTop;

  // A horizontal slicers section with slicers is always in `sectionById`.
  // The vertical column has no placed box (buildEffectiveStack() drops it,
  // since it sits beside the stack).
  const slicersSectionDef = sections.find(s => s.type === "slicers");
  const placedSlicers = !vertical && slicersSectionDef ? sectionById[slicersSectionDef.id] : undefined;

  return {
    // The header's rect (HD1-HD3). TITLE_Y is its top, kept for the renderer.
    header: headerRect,
    TITLE_Y: headerRect.y,
    slicersTop: placedSlicers ? placedSlicers.top : slicersTop,
    slicerColumnTop,
    slicerColumnHeight,
    slicerColumnWidth: columnWidth,
    slicerColumnLeft,
    hasColumn,
    contentLeft,
    contentWidth,
    chartsTop,
    chartsHeight: chartsHeightBudget,

    // The section order walked (the theme's, with a page's header moved).
    sectionOrder: sections,
    // Placed boxes; a shared header slot's title and partner carry
    // `left`/`width`, every other section spans its default width.
    sections: placed,
    sectionById,
    rowTops,
    rowHeights,
    chartRowGapCount
  };
}

