// assets/js/model/migrate.js
//
// v1 snapshot -> v2 page (.specs/page-format-v2.md §1, §5, §8). Pure: it
// imports no state, DOM or solver, so Node can load it as is.
//
//   migrate(snapshot) -> { page, theme }
//
// `snapshot` is what captureSnapshot() returns (state/tabs.js), after
// sanitizeSnapshot. The theme comes back by value, unchanged. The input is
// never mutated.
//
// Where today's code decides something, this mirrors it:
//   - the per-row caps are what setMaxSlicers()/setMaxKpis() would hold after
//     loadSnapshot() (state.js clampComponentsPerRow);
//   - band rows are today's wrap (reflow.js rewrapBand), over-limit pages too;
//   - chart rows go to charts sections by computeChartGroups();
//   - sizes: a v1 size counts only where today's solver reads it. A slicer or
//     KPI width is read only while locked (but a band's first card keeps an
//     unlocked width as a soft size, see below), a slicer height only while locked
//     in a vertical column. A chart width is read locked or not (a soft
//     size), as are stack heights; a locked stack height with no number
//     counts as MIN_CHART_ROW_HEIGHT (v1's stack-height rule). A lock whose
//     number is missing means nothing in v1 (the solver treats the element
//     as free), so it is dropped.

import { computeChartGroups } from "../layout/chartGroups.js";
import { clone, makeId, rewrapBand } from "./reflow.js";

const ID_PATTERN = /^[a-z][a-z0-9_-]{0,39}$/;
const isStacked = item => Array.isArray(item?.stack) && item.stack.length >= 2;
const isNum = v => Number.isFinite(v) && v > 0;

const isVerticalPlacement = p => p === "vertical-left" || p === "vertical-right";

// A stricter copy of state.js clampComponentsPerRow: parseInt, a non-number
// becomes the theme's max, then clamp. The page format caps it at 1-12.
function perRow(value, theme) {
  const min = Number.isFinite(theme.minPerRow) ? theme.minPerRow : 1;
  const max = Number.isFinite(theme.maxPerRow) ? theme.maxPerRow : 12;
  const n = Number.parseInt(value, 10);
  const v = Number.isNaN(n) ? max : Math.min(max, Math.max(min, n));
  return Math.min(12, Math.max(1, v));
}

// sizeStep.js snapToStep with the theme's step (setStep).
function snapper(theme) {
  const n = Math.round(Number(theme.step));
  const step = Number.isFinite(n) && n >= 1 ? n : 5;
  return v => Math.round(v / step) * step;
}

// Gives every element of the snapshot a valid, unique id (state/ids.js
// repair(), same rules): the first holder in reading order keeps a duplicated
// id, a stacked cell's own id goes to its first chart if that has none.
function repairIds(snap, bandOrder) {
  const refs = [];
  const cells = [];
  (snap.slicers || []).forEach(r => refs.push(r));
  bandOrder.forEach(id => (snap.kpiBands[id] || []).forEach(r => refs.push(r)));
  (snap.chartRows || []).forEach(row => (row.items || []).forEach(item => {
    if (isStacked(item)) {
      cells.push(item);
      item.stack.forEach(r => refs.push(r));
    } else {
      refs.push(item);
    }
  }));
  const valid = id => typeof id === "string" && ID_PATTERN.test(id);
  const taken = new Set();
  refs.forEach(r => { if (r && valid(r.id)) taken.add(r.id); });
  cells.forEach(cell => {
    const first = cell.stack[0];
    if (first && !valid(first.id) && valid(cell.id)) first.id = cell.id;
    delete cell.id;
  });
  const seen = new Set();
  refs.forEach(r => {
    if (valid(r.id) && !seen.has(r.id)) { seen.add(r.id); return; }
    r.id = makeId("el_", taken);
    seen.add(r.id);
  });
}

function sized(size, lockAxes) {
  const out = {};
  const s = {};
  if (isNum(size.w)) s.w = size.w;
  if (isNum(size.h)) s.h = size.h;
  if (s.w !== undefined || s.h !== undefined) out.size = s;
  const lock = ["w", "h"].filter(a => lockAxes.includes(a) && s[a] !== undefined);
  if (lock.length) out.lock = lock;
  return out;
}

/** v1 snapshot -> { page, theme }. */
export function migrate(v1snapshot) {
  const snap = clone(v1snapshot);
  const theme = snap?.theme;
  if (!theme || !Array.isArray(theme.sections)) throw new Error("migrate: the snapshot has no theme");
  const sections = theme.sections;
  const vertical = isVerticalPlacement(theme.placement);
  const snap1 = snapper(theme);

  const kpiSections = sections.filter(s => s.type === "kpi");
  snap.slicers = snap.slicers || [];
  snap.kpiBands = snap.kpiBands || {};
  snap.chartRows = snap.chartRows || [];
  // A band the theme doesn't list is homed in the first KPI band, so no card
  // is lost (sanitizeSnapshot already drops such bands).
  const listed = new Set(kpiSections.map(s => s.id));
  Object.keys(snap.kpiBands).filter(id => !listed.has(id)).forEach(id => {
    if (kpiSections[0]) snap.kpiBands[kpiSections[0].id] = [...(snap.kpiBands[kpiSections[0].id] || []), ...snap.kpiBands[id]];
    delete snap.kpiBands[id];
  });
  repairIds(snap, kpiSections.map(s => s.id));

  const elements = {};
  const zones = {};
  const taken = new Set();
  const place = (id, type, props) => { elements[id] = { type, ...props }; taken.add(id); };

  // --- slicers ---
  const slicersSection = sections.find(s => s.type === "slicers");
  const slicersKey = slicersSection?.id ?? "slicers";
  snap.slicers.forEach(s => {
    // Only the axis the placement uses is read, and only while locked.
    const axis = vertical ? "h" : "w";
    place(s.id, "slicer", s.locked === true ? sized({ [axis]: vertical ? s.height : s.width }, [axis]) : {});
  });

  // --- KPI cards ---
  // An unlocked width only matters on a band's first card: a later row of
  // one to three cards follows row 1's first width, and v1 counts a stored
  // width there as a custom one (v1's KPI solver, isCustomWidth rule). So that
  // card keeps it as a soft size.
  kpiSections.forEach(sec => {
    (snap.kpiBands[sec.id] || []).forEach((k, i) => {
      const props = k.locked === true ? sized({ w: k.width }, ["w"]) : i === 0 ? sized({ w: k.width }, []) : {};
      place(k.id, "kpi", props);
    });
  });

  // --- charts ---
  const minChartRow = Number.isFinite(theme.minChartRowHeight) ? theme.minChartRowHeight : 0;
  const rows = snap.chartRows.map(row => {
    const children = [];
    (row.items || []).forEach(item => {
      const wLocked = item.locked === true && isNum(item.width);
      if (isStacked(item)) {
        item.stack.forEach(e => {
          const h = e.locked === true && !isNum(e.height) && minChartRow > 0 ? minChartRow : e.height;
          place(e.id, "chart", sized({ h }, e.locked === true ? ["h"] : []));
        });
        children.push({
          id: null,
          dir: "col",
          ...sized({ w: item.width }, wLocked ? ["w"] : []),
          children: item.stack.map(e => e.id)
        });
      } else {
        place(item.id, "chart", sized({ w: item.width }, wLocked ? ["w"] : []));
        children.push(item.id);
      }
    });
    return {
      id: null,
      dir: "row",
      ...sized({ h: row.height }, row.locked === true && isNum(row.height) ? ["h"] : []),
      children
    };
  });
  // Containers get their ids after every element has one, so none collide.
  rows.forEach(r => {
    r.id = makeId("ct_", taken);
    r.children.forEach(c => { if (typeof c === "object") c.id = makeId("ct_", taken); });
  });
  // Key order: id first, as the format shows it.
  const ordered = c => ({ id: c.id, dir: c.dir, ...(c.size ? { size: c.size } : {}), ...(c.lock ? { lock: c.lock } : {}),
    children: c.children.map(x => (typeof x === "object" ? ordered(x) : x)) });
  const contentRows = rows.map(ordered);

  // --- settings and heights ---
  const colWidth = Number.isFinite(snap.slicerColumnWidth)
    ? Math.min(theme.maxSlicerColumnWidth ?? Infinity, Math.max(theme.minSlicerColumnWidth ?? 0, snap.slicerColumnWidth))
    : null;
  const slicerHeight = Number.isFinite(theme.slicerHeight) ? theme.slicerHeight : null;
  const slicerRowHeight = Number.isFinite(snap.slicerRowHeight)
    ? Math.max(slicerHeight ?? 0, snap1(snap.slicerRowHeight))
    : slicerHeight;
  const kpiMin = Number.isFinite(theme.kpiMinHeight) ? theme.kpiMinHeight : 0;
  const bandHeights = snap.kpiBandHeights && typeof snap.kpiBandHeights === "object" ? snap.kpiBandHeights : {};

  const page = {
    format: "kvapka/page",
    version: 2,
    theme: theme.id ?? snap.activeTemplate,
    settings: {
      maxPerRow: { slicers: perRow(snap.maxSlicers, theme), kpis: perRow(snap.maxKpis, theme) },
      slicerColumnWidth: colWidth,
      slicerColumnFill: snap.slicerColumnFill === true
    },
    elements,
    zones,
    groups: [],
    meta: {}
  };

  // --- zones, in theme order ---
  // Bands start as one row in reading order; rewrapBand() below splits them.
  const groups = computeChartGroups(sections, contentRows.length);
  const oneRow = ids => (ids.length ? [ids] : []);
  sections.forEach(sec => {
    if (sec.type === "slicers") {
      const ids = snap.slicers.map(s => s.id);
      zones[sec.id] = vertical
        ? { kind: "column", rowHeight: slicerRowHeight, items: ids }
        : { kind: "band", rowHeight: slicerRowHeight, rows: oneRow(ids) };
    } else if (sec.type === "kpi") {
      const ids = (snap.kpiBands[sec.id] || []).map(k => k.id);
      const h = Object.prototype.hasOwnProperty.call(bandHeights, sec.id) && Number.isFinite(bandHeights[sec.id])
        ? Math.max(kpiMin, snap1(bandHeights[sec.id]))
        : null;
      zones[sec.id] = { kind: "band", rowHeight: h, rows: oneRow(ids) };
    } else if (sec.type === "charts") {
      const g = groups.find(x => x.sectionId === sec.id);
      zones[sec.id] = { kind: "content", rows: g ? contentRows.slice(g.startRow, g.startRow + g.count) : [] };
    }
  });
  // A theme always has a slicers section (normalizeTheme), but be safe.
  if (!zones[slicersKey] && !slicersSection) {
    zones[slicersKey] = { kind: vertical ? "column" : "band", rowHeight: slicerRowHeight, ...(vertical ? { items: [] } : { rows: [] }) };
  }

  let out = page;
  Object.keys(zones).forEach(key => {
    if (zones[key].kind === "band") out = rewrapBand(out, theme, key).page;
  });
  return { page: out, theme: clone(theme) };
}

