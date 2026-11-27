// assets/js/state/state.js
//
// The live page (a v2 page, .specs/page-format-v2.md) and the constants the
// UI reads from the active theme.
//
// The constants are projected from a *theme* (assets/js/theme/themeModel.js),
// a JSON object the user can edit, save and share. ES module bindings are
// live views, and every consumer reads them at call time (`state.GAP_SMALL`,
// or a named import used inside a function), never at module load. So
// anything a theme can change is a `let` assigned by applyTheme().

import {
  normalizeTheme,
  cloneTheme,
  BUILTIN_THEMES,
  isVerticalPlacement,
  sideOfPlacement
} from "../theme/themeModel.js";
import { getTheme } from "../theme/themeStore.js";
import { setStep } from "../layout/sizeStep.js";
import { addWarning } from "../ui/warnings.js";
import { t, getLocale } from "../i18n/i18n.js";
import { solve } from "../layout/engine/solve.js";
import { reflow as reflowPage } from "../model/reflow.js";
import { normalize } from "../model/page.js";
import { own } from "../model/util.js";
import { noteLineage, noteAbsorb } from "../ui/motion.js";

export let activeTheme = normalizeTheme(BUILTIN_THEMES[0]);
export let activeTemplate = activeTheme.id;

export let CANVAS_WIDTH = activeTheme.canvasWidth;
export let CANVAS_HEIGHT = activeTheme.canvasHeight;
export let MARGIN = activeTheme.margin;
export let TITLE_HEIGHT = activeTheme.titleHeight;
export let GAP_SMALL = activeTheme.gapSmall;
export let GAP_KPI_TO_CHARTS = activeTheme.gapKpiToCharts;
export let SLICER_HEIGHT = activeTheme.slicerHeight;
// Vertical-slicer mode: slicers stack in one column instead of a horizontal
// band under the title. SLICER_HEIGHT is still the per-slicer *minimum* (and
// default) height. The column's width and fill switch are page values
// (page.settings).
export let MIN_SLICER_COLUMN_WIDTH = activeTheme.minSlicerColumnWidth;
export let MAX_SLICER_COLUMN_WIDTH = activeTheme.maxSlicerColumnWidth;
// Once the minimum-height stack fills this much of the column, unlocked
// slicers stretch to fill it, since a nearly full column with a ragged empty
// tail looks like a bug.
export let SLICER_FILL_THRESHOLD = activeTheme.slicerFillThreshold;
export let KPI_MIN_HEIGHT = activeTheme.kpiMinHeight;
export let MIN_SLICER_WIDTH = activeTheme.minSlicerWidth;
// KPIs have no theme minimum, so a fixed floor.
export const MIN_KPI_WIDTH = 50;
export let MIN_CHART_ROW_HEIGHT = activeTheme.minChartRowHeight;
export let MIN_CHART_WIDTH = activeTheme.minChartWidth;
// Absolute floor for a chart row or stacked cell when the usual minimums
// (MIN_CHART_ROW_HEIGHT and stack minimums) don't fit the charts area, e.g.
// many rows on HD. Rows still render within the canvas, and a warning tells
// the user they were shrunk below the normal minimum.
export let HARD_MIN_CHART_HEIGHT = activeTheme.hardMinChartHeight;
export let USABLE_WIDTH = CANVAS_WIDTH - 2 * MARGIN;
export const SCALE = 0.4;
// The scale actually used for rendering: SCALE, shrunk if the viewport is too
// narrow for the canvas. Read by renderLayout.js (drawing) and
// events/dragResize.js (converting drag deltas back to px).
export let EFFECTIVE_SCALE = SCALE;
export let MIN_COMPONENTS_PER_ROW = activeTheme.minPerRow;
export let MAX_COMPONENTS_PER_ROW = activeTheme.maxPerRow;
// The live page's per-row caps (page.settings.maxPerRow), projected by
// setPage() for the UI. Not a source of truth.
export let MAX_SLICERS = activeTheme.defaultSlicersPerRow;
export let MAX_KPIS = activeTheme.defaultKpisPerRow;

// Both are read-only projections of the active theme's `placement`, assigned
// only by applyTheme(). Orientation is part of the layout's identity, so
// changing it means choosing a different theme. There is deliberately no
// setter for either.
export let slicerOrientation = isVerticalPlacement(activeTheme.placement) ? "vertical" : "horizontal";
export let SLICER_SIDE = sideOfPlacement(activeTheme.placement);

export let selectedElement = null;
export let warnings = [];

/** Ids of the theme's `kpi` sections, in `sections` order. */
export function kpiBandIds() {
  return activeTheme.sections.filter(s => s.type === "kpi").map(s => s.id);
}
export function setSelectedElement(v) { selectedElement = v; }
export function setWarnings(v) { warnings = v; }
export function setEffectiveScale(v) { EFFECTIVE_SCALE = v; }

export function isVerticalSlicers() { return slicerOrientation === "vertical"; }

function clampComponentsPerRow(v) {
  const value = Number.parseInt(v, 10);
  if (Number.isNaN(value)) return MAX_COMPONENTS_PER_ROW;
  return Math.min(MAX_COMPONENTS_PER_ROW, Math.max(MIN_COMPONENTS_PER_ROW, value));
}

/** The page's per-row cap for "slicers" or "kpis", clamped to the theme. */
export function maxPerRow(kind) {
  return kind === "kpis" ? MAX_KPIS : MAX_SLICERS;
}

/** The theme's clamp for a per-row cap (the sidebar selects). */
export function clampPerRow(v) {
  return clampComponentsPerRow(v);
}

/**
 * Projects a theme onto every constant the solvers read. It is the only
 * place these bindings are assigned wholesale.
 *
 * The per-row projections reset to the theme's defaults until the next
 * setPage() brings the page's own values (loadSnapshot, adoptTheme).
 *
 * Orientation and side are derived from the theme's placement, and nothing
 * else can set them.
 */
export function applyTheme(theme) {
  const t = normalizeTheme(theme);
  activeTheme = t;
  activeTemplate = t.id;

  CANVAS_WIDTH = t.canvasWidth;
  CANVAS_HEIGHT = t.canvasHeight;
  MARGIN = t.margin;
  TITLE_HEIGHT = t.titleHeight;
  GAP_SMALL = t.gapSmall;
  GAP_KPI_TO_CHARTS = t.gapKpiToCharts;
  SLICER_HEIGHT = t.slicerHeight;
  MIN_SLICER_WIDTH = t.minSlicerWidth;
  MIN_SLICER_COLUMN_WIDTH = t.minSlicerColumnWidth;
  MAX_SLICER_COLUMN_WIDTH = t.maxSlicerColumnWidth;
  SLICER_FILL_THRESHOLD = t.slicerFillThreshold;
  KPI_MIN_HEIGHT = t.kpiMinHeight;
  MIN_CHART_ROW_HEIGHT = t.minChartRowHeight;
  MIN_CHART_WIDTH = t.minChartWidth;
  HARD_MIN_CHART_HEIGHT = t.hardMinChartHeight;
  USABLE_WIDTH = CANVAS_WIDTH - 2 * MARGIN;

  MIN_COMPONENTS_PER_ROW = t.minPerRow;
  MAX_COMPONENTS_PER_ROW = t.maxPerRow;

  setStep(t.step);

  MAX_SLICERS = clampComponentsPerRow(t.defaultSlicersPerRow);
  MAX_KPIS = clampComponentsPerRow(t.defaultKpisPerRow);

  slicerOrientation = isVerticalPlacement(t.placement) ? "vertical" : "horizontal";
  SLICER_SIDE = sideOfPlacement(t.placement);

  return activeTheme;
}

/**
 * Applies a theme by id (built-in or saved custom). Unknown ids are ignored,
 * so a page whose custom theme was deleted keeps what it renders now instead
 * of falling back to a default.
 */
export function setLayoutTemplate(templateKey) {
  const theme = getTheme(templateKey);
  if (!theme) return null;
  return applyTheme(theme);
}

export function getActiveTheme() { return cloneTheme(activeTheme); }

// --- The live v2 page (.specs/page-format-v2.md) ---------------------------
//
// The page being edited, as a v2 page. Treated as immutable: every edit
// builds a new object (model/ops.js) and stores it with setPage(), so the
// layout below can be memoized on object identity.

let livePage = null;
let layoutMemo = [];   // [{ page, theme, locale, layout }], see layoutOf()

const clonePage = v => JSON.parse(JSON.stringify(v));

/** The live v2 page. Treat it as immutable. */
export function getPage() {
  // Before any page is loaded (a test, a module read early): an empty page
  // for the active theme.
  if (!livePage) setPage(normalize({}, activeTheme).page);
  return livePage;
}

/**
 * Stores `page` as the live page, as is. No render. The per-row caps are
 * projected onto MAX_SLICERS / MAX_KPIS for the UI that reads them.
 */
export function setPage(page) {
  livePage = page;
  const per = page?.settings?.maxPerRow || {};
  MAX_SLICERS = clampComponentsPerRow(per.slicers);
  MAX_KPIS = clampComponentsPerRow(per.kpis);
}

/**
 * solve(getPage(), activeTheme), memoized on the (page, theme) objects, so
 * the renderer, the handles and the inspector share one solve per change.
 */
export function getLayout() {
  return layoutOf(getPage());
}

// The locale is part of the key: a diagnostic's message is worded at solve
// time, and a language switch changes neither the page nor the theme. A key
// check (not a locale listener) so the memo is already stale when any
// listener re-renders, whatever the listener order.
//
// Two slots: the live page's solve and the last candidate checkFit() solved.
// An edit or a resize tick checks a candidate and then stores it, so the
// render that follows finds that solve here instead of running it again; a
// refused candidate leaves the live page's solve in place.
function layoutOf(page) {
  const locale = getLocale();
  const hit = layoutMemo.find(m => m.page === page && m.theme === activeTheme && m.locale === locale);
  if (hit) return hit.layout;
  const entry = { page, theme: activeTheme, locale, layout: solve(page, activeTheme) };
  const live = layoutMemo.find(m => m.page === livePage && m.theme === activeTheme && m.locale === locale);
  layoutMemo = live && live.page !== page ? [live, entry] : [entry];
  return entry.layout;
}

// The blocking codes active on a solved page.
const blockingCodes = layout =>
  new Set(layout.diagnostics.filter(d => d.active && d.blocking).map(d => d.code));

/**
 * Whether `candidate` fits, as tryEdit decides it: no blocking condition
 * that `baseline` (a solved layout, the live one by default) didn't have.
 * Returns { ok, diagnostics } with the new blockers. A drag passes the layout
 * from its start, so a tick never measures against its own previous tick.
 */
export function checkFit(candidate, baseline = getLayout()) {
  // fits(candidate) is exactly this filter over a solve; the solve goes
  // through the memo so storing the candidate next costs nothing.
  const blocking = layoutOf(candidate).diagnostics.filter(d => d.active && d.blocking);
  if (blocking.length === 0) return { ok: true, diagnostics: [] };
  const before = blockingCodes(baseline);
  const fresh = blocking.filter(d => !before.has(d.code));
  return { ok: fresh.length === 0, diagnostics: fresh };
}

/**
 * An edit v1 never refused (a per-row cap, the column fill switch): fn(page)
 * returns the new page, which is reflowed and stored as is.
 */
export function editPage(fn) {
  setPage(reflowPage(fn(clonePage(getPage())), activeTheme).page);
  return livePage;
}

/**
 * Runs one edit on the live page: fn(page) -> { page, lineage?, absorb? }
 * (an op from model/ops.js). Reflows the result for the active theme unless
 * reflow is false, then asks the engine whether it fits.
 *
 *   fits     the page is stored, lineage / absorb go to motion.js, and
 *            { ok: true, page, result } comes back
 *   no fit   nothing changes; { ok: false, diagnostics } comes back with the
 *            blocking conditions, and the caller shows the refusal
 *
 * A condition the page already had before the edit (a file that opened over
 * its limits) doesn't refuse it, or nothing on such a page could be fixed.
 * An op that throws (an OpError: a target that can't exist) is a refusal
 * with no diagnostics, and `error` holds it.
 */
export function tryEdit(fn, { reflow = true } = {}) {
  let result;
  try {
    result = fn(getPage());
  } catch (error) {
    if (error && error.name === "OpError") return { ok: false, diagnostics: [], error };
    throw error;
  }
  const next = reflow ? reflowPage(result.page, activeTheme).page : result.page;
  const verdict = checkFit(next);
  if (!verdict.ok) return { ok: false, diagnostics: verdict.diagnostics };
  setPage(next);
  if (result.lineage && Object.keys(result.lineage).length) noteLineage(result.lineage);
  if (result.absorb && Object.keys(result.absorb).length) noteAbsorb(result.absorb);
  return { ok: true, page: next, result };
}

/**
 * A theme switch (picker, placement switch, "apply to all pages"): applyTheme,
 * then the live page is carried over to it as v1 did. The page's settings
 * and band heights go back to the theme's defaults, KPI cards follow the
 * v1 band rules (reconcileKpiZones), every size and lock is reset (v1
 * resetSizingLocks: the canvas changed in both axes), and the page is
 * normalized and reflowed for the new theme.
 */
export function adoptTheme(theme) {
  const oldSections = activeTheme.sections;
  const page = clonePage(getPage());
  applyTheme(theme);
  const t = activeTheme;

  page.theme = t.id;
  page.settings = {
    maxPerRow: { slicers: clampComponentsPerRow(t.defaultSlicersPerRow), kpis: clampComponentsPerRow(t.defaultKpisPerRow) },
    slicerColumnWidth: null,
    slicerColumnFill: false
  };
  reconcileKpiZones(page, oldSections, t.sections);
  Object.values(page.elements).forEach(el => { delete el.size; delete el.lock; });
  Object.values(page.zones).forEach(zone => {
    if ("rowHeight" in zone) zone.rowHeight = null;
    if (zone.kind === "content") zone.rows.forEach(clearContainerSizes);
  });

  const fixed = normalize(page, t).page;
  setPage(reflowPage(fixed, t).page);
  return livePage;
}

function clearContainerSizes(node) {
  if (!node || typeof node !== "object") return;
  delete node.size;
  delete node.lock;
  (node.children || []).forEach(clearContainerSizes);
}

/**
 * reconcileKpiBands for v2 zones: carries the KPI cards across a theme
 * switch with the same four rules (id match, positional fallback, seed,
 * rehome to the nearest band, drop with a warning if the theme has none).
 * Mutates `page`.
 */
function reconcileKpiZones(page, oldSections, newSections) {
  const oldKpi = oldSections.filter(s => s.type === "kpi");
  const newKpi = newSections.filter(s => s.type === "kpi");
  const zones = page.zones || {};
  const cardsOf = id => {
    const z = own(zones, id);
    if (!z || z.kind !== "band") return undefined;
    const seen = new Set();
    const out = [];
    z.rows.forEach(row => row.forEach(x => { if (!seen.has(x)) { seen.add(x); out.push(x); } }));
    return out;
  };
  // Keyed by section id, so no prototype under them.
  const oldCards = Object.create(null);
  oldKpi.forEach(s => { oldCards[s.id] = cardsOf(s.id); });

  const next = Object.create(null);
  const claimed = new Set();
  newKpi.forEach(s => {
    if (oldKpi.some(o => o.id === s.id) && oldCards[s.id] !== undefined) {
      next[s.id] = oldCards[s.id];
      claimed.add(s.id);
    }
  });
  const unmatchedOld = oldKpi.filter(o => !claimed.has(o.id));
  newKpi.filter(s => next[s.id] === undefined).forEach((s, i) => {
    const donor = unmatchedOld[i];
    if (donor && oldCards[donor.id] !== undefined) {
      next[s.id] = oldCards[donor.id];
      claimed.add(donor.id);
    }
  });
  const taken = new Set([...Object.keys(page.elements)]);
  const freshKpi = () => {
    let id;
    do {
      let s = "";
      for (let i = 0; i < 6; i++) s += Math.floor(Math.random() * 36).toString(36);
      id = "el_" + s;
    } while (taken.has(id));
    taken.add(id);
    page.elements[id] = { type: "kpi" };
    return id;
  };
  newKpi.forEach(s => {
    if (next[s.id] !== undefined) return;
    next[s.id] = s.defaultCount > 0 ? Array.from({ length: s.defaultCount }, freshKpi) : [];
  });
  oldKpi.filter(o => !claimed.has(o.id)).forEach(o => {
    const cards = oldCards[o.id];
    if (!cards || cards.length === 0) return;
    if (newKpi.length === 0) {
      addWarning(t("warnings.kpi.cardsDropped", { count: cards.length }), "warning");
      cards.forEach(id => { delete page.elements[id]; });
      return;
    }
    const oldIndex = oldSections.indexOf(o);
    let nearest = newKpi[0];
    let nearestDist = Infinity;
    newKpi.forEach(s => {
      const dist = Math.abs(newSections.indexOf(s) - oldIndex);
      if (dist < nearestDist) { nearestDist = dist; nearest = s; }
    });
    next[nearest.id] = [...(next[nearest.id] || []), ...cards];
  });

  // Old KPI zones go; the new ones hold one row each until reflow wraps them.
  oldKpi.forEach(o => { delete zones[o.id]; });
  newKpi.forEach(s => { zones[s.id] = { kind: "band", rowHeight: null, rows: next[s.id].length ? [next[s.id]] : [] }; });
  page.zones = zones;
}
