// assets/js/layout/engine/solve.js
//
// The layout engine: one pure function of (page, theme) for the canvas, the
// export, the inspector and every "what if" a drag projects
// (.specs/page-format-v2.md §7). No state, no DOM, no timers; t() only
// renders diagnostic messages.
//
//   solve(page, theme) -> { boxes, containers, zones, diagnostics, ... }
//   pageBoxes(page, theme) -> { boxes, diagnostics, canvas }   (= collectPageBoxes)
//   minSize(page, theme, nodeId, axis)
//   fits(page, theme) -> { ok, diagnostics }

import { walkSections } from "../sectionWalker.js";
import { settleDiagnostics } from "../diagnostics.js";
import { getVisual, visualTypes } from "../../visuals/registry.js";
import { makeContext, sizeOf, typeMin } from "./context.js";
import { isLocked } from "../../model/util.js";
import { report, MSG, isBlocking, isEngineOnly } from "./diagnostics.js";
import { solveBand, measureBand, bandRowIds } from "./bands.js";
import { solveColumn, columnIds } from "./column.js";
import { rootRowHeights, layoutNode, minOf } from "./content.js";

const contentRows = zone => (zone && Array.isArray(zone.rows) ? zone.rows : []);

/**
 * Solves a page. Never empty: an overflowing page still gets boxes, plus an
 * active blocking diagnostic (and `invalid` where today renders nothing).
 *
 * Returns:
 *   boxes:       Map<elementId, { x, y, w, h }> (unrounded canvas px);
 *   containers:  Map<containerId, rect>;
 *   zones:       Map<zoneKey, rect> for the zones that take space;
 *   bandRows:    Map<bandKey, { tops, heights }> each drawn band row's top y and
 *                height (rows can differ in height, V-D8);
 *   diagnostics: every checked condition, settled (the last report per code),
 *                as { code, severity, message, active, blocking, params? };
 *   order:       [{ id, zone }] in reading order per zone kind: content,
 *                then slicers, then KPI bands (today's export order);
 *   invalid:     a slicer row or KPI band today renders nothing for;
 *   canvas:      { width, height };
 *   layout:      the section walk (rowTops, contentLeft, column box, ...).
 */
export function solve(page, theme) {
  const c = makeContext(page || {}, theme);
  const t = c.theme;
  const zones = (page && page.zones) || {};
  const sections = t.sections;
  const diag = [];

  // --- measure the bands and collect the content rows ---------------------
  const slicerSection = sections.find(s => s.type === "slicers");
  const slicerKey = slicerSection ? slicerSection.id : "slicers";
  const slicerZone = zones[slicerKey];
  const slicerIds = c.vertical ? columnIds(slicerZone) : [...new Set(bandRowIds(slicerZone).flat())];
  const sectionHeights = new Map();
  if (!c.vertical && slicerSection) sectionHeights.set(slicerKey, measureBand(c, slicerSection, slicerZone).height);

  const kpiSections = sections.filter(s => s.type === "kpi");
  const kpiCardsBySectionId = new Map();
  kpiSections.forEach(s => {
    const zone = zones[s.id];
    kpiCardsBySectionId.set(s.id, [...new Set(bandRowIds(zone).flat())]);
    sectionHeights.set(s.id, measureBand(c, s, zone).height);
  });

  const chartsSections = sections.filter(s => s.type === "charts");
  const rows = [];
  const rowZone = [];
  const chartGroups = chartsSections.map(s => {
    const zr = contentRows(zones[s.id]);
    const g = { sectionId: s.id, startRow: rows.length, count: zr.length };
    zr.forEach(r => { rows.push(r); rowZone.push(s.id); });
    return g;
  });

  let rowHeights = [];
  let budget = 0, gapCount = 0;
  const v = walkSections(t, {
    slicerCount: slicerIds.length,
    slicersPerRow: c.maxSlicers,
    kpisPerRow: c.maxKpis,
    kpiCardsBySectionId,
    chartRowCount: rows.length,
    chartGroups,
    orientation: c.vertical ? "vertical" : "horizontal",
    slicerSide: c.side,
    columnWidth: c.columnWidth,
    sectionHeights,
    rowHeightSolver: ({ chartsHeight, chartRowGapCount }) => {
      budget = chartsHeight;
      gapCount = chartRowGapCount;
      rowHeights = rootRowHeights(c, rows, chartsHeight, chartRowGapCount);
      return rowHeights;
    }
  });

  const boxes = new Map();
  const containers = new Map();
  const zoneRects = new Map();
  const bandRows = new Map();
  const order = [];
  let invalid = false;
  const add = (list, zone) => list.forEach(b => {
    boxes.set(b.id, { x: b.x, y: b.y, w: b.w, h: b.h });
    order.push({ id: b.id, zone });
  });

  // --- content: every zone's rows, sized together -------------------------
  const contentOut = { boxes: [], containers, tooWide: [], squeezed: [] };
  const contentOrder = [];
  rows.forEach((row, i) => {
    const before = contentOut.boxes.length;
    layoutNode(c, row, v.contentLeft, v.rowTops[i], v.contentWidth, rowHeights[i], contentOut);
    for (let k = before; k < contentOut.boxes.length; k++) contentOrder.push(rowZone[i]);
  });

  // --- slicers, then KPI bands (today's diagnostic order) ------------------
  const slicerOrder = [];
  if (slicerSection || slicerZone) {
    if (c.vertical) {
      const { boxes: b } = solveColumn(c, slicerZone, v, diag);
      slicerOrder.push(...b);
      if (b.length) zoneRects.set(slicerKey, { x: v.slicerColumnLeft, y: v.slicerColumnTop, w: v.slicerColumnWidth, h: v.slicerColumnHeight });
    } else {
      // Beside a shared header (HD3) the band takes the walker's narrower span.
      const placed = v.sectionById[slicerKey];
      const left = placed?.left ?? c.margin;
      const available = placed?.width ?? c.usableWidth;
      const r = solveBand(c, {
        zoneKey: slicerKey, section: slicerSection, zone: slicerZone, rule: "slicers",
        left, available, top: v.slicersTop
      }, diag);
      slicerOrder.push(...r.boxes);
      bandRows.set(slicerKey, { tops: r.rowTops, heights: r.rowHeights });
      if (r.invalid) invalid = true;
      if (placed) zoneRects.set(slicerKey, { x: left, y: placed.top, w: available, h: placed.height });
    }
  }

  const kpiOrder = [];
  kpiSections.forEach(s => {
    const placed = v.sectionById[s.id];
    const left = placed?.left ?? v.contentLeft;
    const available = placed?.width ?? v.contentWidth;
    const r = solveBand(c, {
      zoneKey: s.id, section: s, zone: zones[s.id], rule: "kpi",
      left, available, top: placed ? placed.top : 0
    }, diag);
    r.boxes.forEach(b => kpiOrder.push({ ...b, zone: s.id }));
    bandRows.set(s.id, { tops: r.rowTops, heights: r.rowHeights });
    if (r.invalid) invalid = true;
    if (placed) zoneRects.set(s.id, { x: left, y: placed.top, w: available, h: placed.height });
  });

  chartsSections.forEach(s => {
    const placed = v.sectionById[s.id];
    if (placed) zoneRects.set(s.id, { x: v.contentLeft, y: placed.top, w: v.contentWidth, h: placed.height });
  });

  // --- content fit (engine-only, blocking) ---------------------------------
  const mins = rows.map(r => minOf(c, r, "h"));
  const below = rowHeights.filter((h, i) => h < mins[i]).length;
  const total = rowHeights.reduce((s, h) => s + h, 0) + gapCount * c.gap;
  const hardFloor = t.hardMinChartHeight;
  const squeezed = below > 0 || contentOut.squeezed.length > 0;
  report(diag, squeezed, "content.squeezed", "warning",
    MSG.content.squeezed({ rows: below, min: t.minChartRowHeight }),
    { rows: below, min: t.minChartRowHeight, ids: contentOut.squeezed.map(s => s.id) });
  const needAtFloor = rows.length ? rows.length * hardFloor + gapCount * c.gap : 0;
  // Bands have unlimited rows (decision G4): a stack that runs past the page
  // bottom is the same squeeze, charts or not.
  const pageBottom = t.canvasHeight - t.margin;
  const stackBottom = Math.max(0, ...v.sections.filter(s => s.type !== "charts").map(s => s.bottom));
  const stackOver = stackBottom > pageBottom + 0.5;
  const tooTall = (rows.length > 0 && (total > budget || rowHeights.some(h => h < hardFloor))) || stackOver;
  const tallP = rows.length || !stackOver
    ? { need: Math.max(total, needAtFloor), available: budget }
    : { need: stackBottom - t.margin, available: pageBottom - t.margin, bands: true };
  report(diag, tooTall, "content.tooTall", "error", MSG.content.tooTall(tallP), tallP);
  const wide = contentOut.tooWide[0];
  report(diag, contentOut.tooWide.length > 0, "content.tooWide", "error",
    MSG.content.tooWide({ need: wide ? wide.need : 0, available: wide ? wide.available : v.contentWidth }),
    { need: wide ? wide.need : 0, available: wide ? wide.available : v.contentWidth, ids: contentOut.tooWide.map(w => w.id) });

  contentOut.boxes.forEach((b, i) => { boxes.set(b.id, { x: b.x, y: b.y, w: b.w, h: b.h }); order.push({ id: b.id, zone: contentOrder[i] }); });
  add(slicerOrder, slicerKey);
  kpiOrder.forEach(b => { boxes.set(b.id, { x: b.x, y: b.y, w: b.w, h: b.h }); order.push({ id: b.id, zone: b.zone }); });

  const diagnostics = settleDiagnostics(diag).map(d => ({ ...d, blocking: isBlocking(d.code) }));
  return {
    boxes,
    containers,
    zones: zoneRects,
    bandRows,
    diagnostics,
    order,
    invalid,
    canvas: { width: t.canvasWidth, height: t.canvasHeight },
    layout: v
  };
}

// Export kinds in today's order: charts, slicers, KPIs (phase-D §8), then
// every other registered type in registry order, so a new visual type is
// exported without an edit here. Within a kind, page reading order: zones in
// theme section order, each zone in its own order. v1 pages keep their order,
// since their KPIs sit only in bands. A type the registry doesn't know has no
// PBIR template and is left out.
const FIRST_KINDS = ["chart", "slicer", "kpi"];
export const exportKinds = () => [...FIRST_KINDS, ...visualTypes().filter(k => !FIRST_KINDS.includes(k))];

/**
 * The page's export boxes, as collectPageBoxes() (layout/pageBoxes.js):
 * { kind, x, y, width, height, z, tabOrder } in export order, rounded, or
 * null when today renders nothing (a slicer row or KPI band overflows).
 * `header` is the header's rect { x, y, width, height }, rounded, or null
 * when the page has none (0 px tall); the export draws it as a text box.
 * `diagnostics` are the active conditions without the engine-only fit codes,
 * so they equal today's warnings.
 */
export function pageBoxes(page, theme) {
  const s = solve(page, theme);
  const diagnostics = s.diagnostics
    .filter(d => d.active && !isEngineOnly(d.code))
    .map(({ code, severity, message }) => ({ code, severity, message }));
  const hd = s.layout.header;
  const header = hd && hd.w > 0 && hd.h > 0
    ? { x: Math.round(hd.x), y: Math.round(hd.y), width: Math.round(hd.w), height: Math.round(hd.h) }
    : null;
  if (s.invalid) return { boxes: null, header, diagnostics, canvas: s.canvas };

  const elements = (page && page.elements) || {};
  // The walked order: the theme's, with a page's header override applied.
  const sectionIndex = new Map(s.layout.sectionOrder.map((sec, i) => [sec.id, i]));
  const rank = zone => (sectionIndex.has(zone) ? sectionIndex.get(zone) : Infinity);
  // A stable sort keeps each zone's own order.
  const reading = s.order.map((o, i) => ({ ...o, i })).sort((a, b) => rank(a.zone) - rank(b.zone) || a.i - b.i);
  const entries = [];
  exportKinds().forEach(kind => reading.forEach(({ id }) => {
    if (elements[id] && elements[id].type === kind) entries.push({ id, kind, box: s.boxes.get(id) });
  }));
  const boxes = entries.map(({ kind, box }, n) => ({
    kind,
    x: Math.round(box.x),
    y: Math.round(box.y),
    width: Math.round(box.w),
    height: Math.round(box.h),
    z: (getVisual(kind)?.pbir.zBase ?? 0) + n,
    tabOrder: n * 1000
  }));
  // `ids` runs parallel to `boxes` (the goldens compare boxes only), so the
  // export can find each box's element (its title).
  return { boxes, ids: entries.map(e => e.id), header, diagnostics, canvas: s.canvas };
}

/** Whether the page fits: no active blocking diagnostic. */
export function fits(page, theme) {
  const diagnostics = solve(page, theme).diagnostics.filter(d => d.active && d.blocking);
  return { ok: diagnostics.length === 0, diagnostics };
}

// Where `id` sits: { zoneKey, section, zone, node } or null.
function locate(page, theme, id) {
  const c = makeContext(page, theme);
  const zones = page.zones || {};
  for (const section of c.theme.sections) {
    const zone = zones[section.id];
    if (!zone) continue;
    if (section.id === id) return { c, section, zone, node: zone, isZone: true };
    if (section.type === "charts") {
      const stack = [...contentRows(zone)];
      while (stack.length) {
        const n = stack.pop();
        if (n === id || (n && n.id === id)) return { c, section, zone, node: n };
        if (n && typeof n === "object") stack.push(...(n.children || []));
      }
    } else if ((section.type === "slicers" && c.vertical ? columnIds(zone) : bandRowIds(zone).flat()).includes(id)) {
      return { c, section, zone, node: id };
    }
  }
  return null;
}

/**
 * The smallest size `nodeId` (an element, a container or a zone key) can take
 * on `axis` ("w" | "h"), from type minimums and locks, bottom-up. null for an
 * id the page doesn't place.
 */
export function minSize(page, theme, nodeId, axis) {
  const at = locate(page, theme, nodeId);
  if (!at) return null;
  const { c, section, zone, node } = at;
  if (section.type === "charts") {
    if (at.isZone) {
      const rs = contentRows(zone);
      if (!rs.length) return 0;
      const parts = rs.map(r => minOf(c, r, axis));
      return axis === "h" ? parts.reduce((s, p) => s + p, 0) + (rs.length - 1) * c.gap : Math.max(...parts);
    }
    return minOf(c, node, axis);
  }
  if (section.type === "slicers" && c.vertical) {
    const items = columnIds(zone);
    const one = id => {
      const el = c.elements[id] || {};
      return isLocked(el, "h") ? sizeOf(el, "h") : typeMin(c, el.type, "column", "h");
    };
    if (axis === "w") return c.columnWidth;
    if (at.isZone) return items.length ? items.reduce((s, id) => s + one(id), 0) + (items.length - 1) * c.gap : 0;
    return one(node);
  }
  const { rows, rowHeight, rowHeights, height } = measureBand(c, section, zone);
  const kind = section.type === "slicers" ? "slicers" : "band";
  const one = id => {
    const el = c.elements[id] || {};
    return isLocked(el, "w") ? sizeOf(el, "w") : typeMin(c, el.type, kind, "w");
  };
  if (at.isZone) {
    if (axis === "h") return height;
    return Math.max(0, ...rows.map(r => r.reduce((s, id) => s + one(id), 0) + (r.length - 1) * c.gap));
  }
  if (axis === "w") return one(node);
  const own = rows.map((r, i) => (r.includes(node) ? i : -1)).filter(i => i >= 0);
  if (!own.length) return rowHeight;
  return own.reduce((s, i) => s + rowHeights[i], 0) + (own.length - 1) * c.gap;
}

/**
 * An element's own minimum width by the zone it sits in (not its lock): what
 * the inspector checks a typed width against. One source with the solver, so a
 * KPI in the slicer band needs a slicer's width. null for an id not placed.
 */
export function typeMinWidth(page, theme, nodeId) {
  const at = locate(page, theme, nodeId);
  if (!at || at.isZone) return null;
  const { c, section, node } = at;
  const el = c.elements[node] || {};
  const kind = section.type === "charts" ? "content" : section.type === "slicers" ? (c.vertical ? "column" : "slicers") : "band";
  return typeMin(c, el.type, kind, "w");
}

export { softPolicy } from "./content.js";
