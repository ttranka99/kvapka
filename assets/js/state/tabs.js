import * as state from "./state.js";
import { initState, freshPage } from "./initState.js";
import { getTheme, getDefaultThemeId, makeThemeId } from "../theme/themeStore.js";
import {
  normalizeTheme,
  cloneTheme,
  getBuiltinTheme,
  BUILTIN_THEMES,
  isVerticalPlacement
} from "../theme/themeModel.js";
import { t, onLocaleChange } from "../i18n/i18n.js";
import { layoutWarningTexts } from "../ui/warnings.js";
import { getElementStyles, replaceElementStyles } from "../elements/elementStyles.js";
import { defaultElementStyles, normalizeElementStyles } from "../elements/elementStyleModel.js";
import { getActivePbiTheme, adoptPbiTheme } from "../theme/pbiThemeStore.js";
import { validate, normalize, containersOf, cleanTitle, cleanSample, PAGE_FORMAT } from "../model/page.js";
import { ID_PATTERN, isObj, clone } from "../model/util.js";
import { migrate } from "../model/migrate.js";

export const MAX_TABS = 12;

let tabs = [];            // { id, name, named, snapshot } — active tab's snapshot is stale by design
let activeTabIndex = 0;
let nextTabId = 1;
let nextPageNumber = 1;   // monotonic so "Page N" names don't repeat after closes

export function getTabs() { return tabs; }
export function getActiveTabIndex() { return activeTabIndex; }

// The tab snapshot (page-format-v2.md §1): the live v2 page, the theme by
// value, and the warnings of the moment.
function oneOffWarnings() {
  const layout = layoutWarningTexts();
  return state.warnings.filter(w => !layout.has(w));
}

export function captureSnapshot() {
  return {
    page: clone(state.getPage()),
    // The theme is stored by value as well as by id (page.theme), so a page
    // keeps rendering as authored if its custom theme is later renamed,
    // edited or deleted. The id alone would re-point the page at something
    // else.
    theme: clone(state.activeTheme),
    // Layout conditions are derived: the next render raises them again in
    // the current language. Only one-off messages are kept.
    warnings: clone(oneOffWarnings())
  };
}

export function loadSnapshot(snap) {
  // applyTheme() sets every theme-derived constant. The page's own values
  // (settings, band heights, sizes) live in the page, so nothing is restored
  // after it. normalize() makes the page fit this theme (a theme edited since
  // the snapshot was taken, an in-memory snapshot).
  // Everything that can throw runs first, so a bad snapshot changes nothing.
  const page = normalize(snap.page, snap.theme).page;
  // Nothing of the previous page stays. Its layout conditions come back from
  // the next render.
  const stored = Array.isArray(snap.warnings) ? snap.warnings.filter(w => typeof w === "string") : [];
  state.applyTheme(snap.theme ?? normalizeTheme({}));
  state.setPage(page);
  state.setWarnings(clone(stored));
}

/**
 * Re-points a page at a theme that has just been edited or deleted. Snapshots
 * hold themes by value (see captureSnapshot), so a saved edit only reaches
 * the pages using it when this is called for them.
 */
export function retargetTabsToTheme(themeId, theme) {
  tabs.forEach(tab => {
    if (tab.snapshot && tab.snapshot.theme?.id === themeId) {
      tab.snapshot.theme = theme ? clone(theme) : tab.snapshot.theme;
    }
  });
}

/** Every theme id currently in use by a page, including the live one. */
export function themeIdsInUse() {
  const ids = tabs
    .map((tab, i) => (i === activeTabIndex ? state.activeTemplate : tab.snapshot?.theme?.id))
    .filter(Boolean);
  return [...new Set(ids)];
}

// A fresh page. Its number is kept so the generated "Page N" name can follow
// a language switch until the user names the page.
function newTab() {
  const number = nextPageNumber++;
  return { id: nextTabId++, number, name: t("tabs.defaultName", { n: number }), named: false, snapshot: null };
}

// On a language switch: unnamed pages get the new language's generated name,
// and stored warnings are converted like the live ones (ui/warnings.js).
onLocaleChange(convert => {
  tabs.forEach(tab => {
    if (!tab.named) tab.name = t("tabs.defaultName", { n: tab.number });
    if (tab.snapshot) tab.snapshot.warnings = (tab.snapshot.warnings ?? []).map(convert);
  });
});

// The top built-in (FULL HD / HD) whose canvas is closest to `theme`'s.
function nearestTopBuiltin(theme) {
  const distance = b => Math.abs(b.canvasWidth - theme.canvasWidth) + Math.abs(b.canvasHeight - theme.canvasHeight);
  return BUILTIN_THEMES
    .filter(b => b.placement === "horizontal")
    .reduce((best, b) => (distance(b) < distance(best) ? b : best));
}

/**
 * The layout a new page starts on, given the one it is created from. A custom
 * layout is kept exactly, side column and all. A built-in keeps only its
 * resolution: new pages start with slicers on top, so FULL HD / HD with a
 * side column becomes the top FULL HD / HD.
 *
 * A deleted custom layout is not passed on. Its page keeps it by value, but
 * a new page falls back to the top built-in nearest its canvas size.
 */
export function newPageTheme(base) {
  if (!base.builtin) return getTheme(base.id) ?? getTheme(nearestTopBuiltin(base).id);
  if (!isVerticalPlacement(base.placement)) return getTheme(base.id) ?? base;
  return getTheme(nearestTopBuiltin(base).id);
}

// Seeds live state with fresh-page defaults (reuses initState)
function loadDefaults(theme) {
  state.applyTheme(theme);
  initState();
}

export function initTabs() {
  resetTabs();
}

/**
 * Replaces every page with one fresh "Page 1", as on a first visit (the
 * Project menu's "New project"). The caller refreshes the UI. Undo history
 * goes with the old pages (state/history.js keys it by tab object).
 */
export function resetTabs() {
  nextTabId = 1;
  nextPageNumber = 1;
  tabs = [newTab()];
  activeTabIndex = 0;
  // The first page uses the stored global default (FULL HD until the user
  // picks another with the "All" scope).
  loadDefaults(newPageTheme(getTheme(getDefaultThemeId()) ?? normalizeTheme({})));
}

/**
 * What serializeTabs() would return for a new project (resetTabs(), then
 * default element styles), built aside: live state and the pages are never
 * touched.
 */
export function serializeBlankTabs() {
  // The theme as applyTheme() would hold it (captureSnapshot clones that).
  const theme = normalizeTheme(newPageTheme(getTheme(getDefaultThemeId()) ?? normalizeTheme({})));
  return {
    version: SESSION_VERSION,
    activeTabIndex: 0,
    nextPageNumber: 2,
    tabs: [{
      number: 1,
      name: t("tabs.defaultName", { n: 1 }),
      named: false,
      snapshot: { page: freshPage(theme), theme: clone(theme), warnings: [] }
    }],
    elementStyles: defaultElementStyles(),
    // A new project keeps the company theme in use (it is a browser setting
    // too), so a fresh project never reads as having unsaved work.
    pbiTheme: getActivePbiTheme()
  };
}

// --- Session persistence -------------------------------------------------

// Shared by the autosave (state/persist.js) and project files
// (state/projectFile.js): both are this same serialized page list.
export const SESSION_VERSION = 2;
// Files from before the v2 page format. They are upgraded on read.
const V1_SESSION_VERSION = 1;
// Generous limits no real layout reaches. Anything past them wasn't written
// by this app.
const MAX_ITEMS = 100;
export const MAX_NAME_LENGTH = 40;   // the rename input's own maxLength (ui/tabs.js)
const MAX_PAGE_NUMBER = 100000;
const MAX_SIZE = 10000;       // px; past the largest canvas a theme allows (7680)
// The shape makeThemeId() produces, with room for hand-written ids.
const THEME_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

// The whole page list as plain JSON, for state/persist.js. The active page's
// stored snapshot is stale by design, so it is captured fresh here. Element
// styles (Customize Elements) belong to the project, not a page, so they sit
// beside the pages. They are optional on read (a file saved before they
// existed opens with defaults).
export function serializeTabs() {
  return {
    version: SESSION_VERSION,
    activeTabIndex,
    nextPageNumber,
    tabs: tabs.map((tab, i) => ({
      number: tab.number,
      name: tab.name,
      named: tab.named,
      // Warnings are dropped on read (sanitizeSnapshot) and may quote a file
      // name. A saved project holds layout data only.
      snapshot: { ...(i === activeTabIndex ? captureSnapshot() : clone(tab.snapshot)), warnings: [] }
    })),
    elementStyles: clone(getElementStyles()),
    pbiTheme: getActivePbiTheme()
  };
}

/**
 * JSON.stringify(serializeTabs()), as the same string, without cloning every
 * page first: the autosave (state/persist.js) only needs the text.
 */
export function sessionJSON() {
  return JSON.stringify({
    version: SESSION_VERSION,
    activeTabIndex,
    nextPageNumber,
    tabs: tabs.map((tab, i) => ({
      number: tab.number,
      name: tab.name,
      named: tab.named,
      snapshot: i === activeTabIndex
        ? { page: state.getPage(), theme: state.activeTheme, warnings: [] }
        : { ...tab.snapshot, warnings: [] }
    })),
    elementStyles: getElementStyles(),
    pbiTheme: getActivePbiTheme()
  });
}

const size = v => (Number.isFinite(v) && v >= 0 && v <= MAX_SIZE ? v : null);
const list = (v, map) => {
  if (!Array.isArray(v) || v.length > MAX_ITEMS) throw new Error("bad list");
  return v.map(map);
};
// An element id (state/ids.js), kept only if it has the shape the app writes.
// A missing, invalid or duplicated one is replaced by migrate().
// Older builds drop the key, so files with ids still open there.
const withId = (out, v) => {
  if (typeof v?.id === "string" && ID_PATTERN.test(v.id)) out.id = v.id;
  return out;
};
// Slicers have both sizes, KPI cards only a height, so a size is kept only
// where the stored element had one.
const sized = v => {
  if (!isObj(v)) throw new Error("bad element");
  const out = withId({}, v);
  if ("width" in v) out.width = size(v.width);
  if ("height" in v) out.height = size(v.height);
  out.locked = v.locked === true;
  return out;
};

function sanitizeChartItem(v) {
  const item = withId({}, v);
  if (size(v?.width) !== null) item.width = v.width;
  if (typeof v?.locked === "boolean") item.locked = v.locked;
  // A stack has two charts or more (stackEvents.js unstacks one that drops
  // to a single chart), so a shorter one is read as no stack.
  if (v?.stack !== undefined) {
    const stack = list(v.stack, s => withId({ height: size(s?.height), locked: s?.locked === true }, s));
    if (stack.length >= 2) item.stack = stack;
  }
  return item;
}

// normalizeTheme() clamps every value but trusts the id and built-in flag.
// A built-in is read-only (the editor forks it), so a theme under a built-in
// id is replaced by the canonical copy. A file can't pass altered values off
// as FULL HD. Every other theme is custom, with an id shaped like the ones
// the app generates.
function sanitizeTheme(raw) {
  const theme = normalizeTheme(raw);
  const builtin = getBuiltinTheme(theme.id);
  if (builtin) return cloneTheme(builtin);
  theme.builtin = false;
  if (!THEME_ID_PATTERN.test(theme.id)) theme.id = makeThemeId(theme.label);
  return theme;
}

// Stored data is untrusted (anything with access to the browser's storage can
// rewrite it), so a snapshot is rebuilt field by field from an allow-list.
// Throws on a shape it can't use.
function sanitizeSnapshotV1(snap) {
  if (!isObj(snap)) throw new Error("bad snapshot");
  const theme = sanitizeTheme(snap.theme);
  const kpiBands = {};
  const bands = isObj(snap.kpiBands) ? snap.kpiBands : {};
  // Only the bands this theme defines. Any other key (e.g. "__proto__") is
  // dropped.
  theme.sections
    .filter(s => s.type === "kpi")
    .forEach(s => {
      if (Object.prototype.hasOwnProperty.call(bands, s.id)) kpiBands[s.id] = list(bands[s.id], sized);
    });

  // One height per band. Files from before it existed may still have
  // per-card heights (the row took the tallest), so that becomes the band's.
  const kpiBandHeights = {};
  const storedHeights = isObj(snap.kpiBandHeights) ? snap.kpiBandHeights : {};
  Object.keys(kpiBands).forEach(id => {
    const stored = Object.prototype.hasOwnProperty.call(storedHeights, id) ? size(storedHeights[id]) : null;
    const legacy = kpiBands[id].map(k => k.height).filter(h => h !== null && h !== undefined);
    const height = stored ?? (legacy.length ? Math.max(...legacy) : null);
    if (height !== null) kpiBandHeights[id] = height;
  });

  // Ids are not repaired here: migrate() gives every element a valid, unique
  // one, as ensureSnapshotIds() did.
  return {
    slicers: list(snap.slicers, sized),
    kpiBands,
    kpiBandHeights,
    chartRows: list(snap.chartRows, row => ({
      height: size(row?.height),
      locked: row?.locked === true,
      items: list(row?.items, sanitizeChartItem)
    })).filter(row => row.items.length > 0),
    // Warnings belong to the moment they were raised, not the page.
    warnings: [],
    activeTemplate: theme.id,
    theme,
    maxSlicers: snap.maxSlicers,
    maxKpis: snap.maxKpis,
    slicerColumnWidth: size(snap.slicerColumnWidth) ?? theme.slicerColumnWidth,
    // Missing in files saved before the band height could change.
    slicerRowHeight: size(snap.slicerRowHeight) ?? theme.slicerHeight,
    // Missing in files saved before the Fill switch existed: off.
    slicerColumnFill: snap.slicerColumnFill === true
  };
}

// --- v2 snapshots ------------------------------------------------------------

const MAX_ELEMENTS = 400;     // 12 pages of a few dozen elements is a lot already

function capAxes(obj) {
  if (!isObj(obj)) return;
  if (isObj(obj.size)) {
    for (const axis of Object.keys(obj.size)) {
      if (!(Number.isFinite(obj.size[axis]) && obj.size[axis] <= MAX_SIZE)) delete obj.size[axis];
    }
    if (Array.isArray(obj.lock)) obj.lock = obj.lock.filter(a => obj.size[a] !== undefined);
    if (Object.keys(obj.size).length === 0) delete obj.size;
    if (Array.isArray(obj.lock) && obj.lock.length === 0) delete obj.lock;
  }
}

// A page read from storage or a file. Same stance as the v1 sanitizer: what
// this app could not have written is repaired or refused, never trusted.
// validate() accepts it as is, or normalize() repairs what it can; the
// result must pass validate(). A value that is not a page at all throws.
function sanitizePage(raw, theme, at = "") {
  if (!isObj(raw)) refuse(at, "not-object", "The page is not a JSON object.");
  if (raw.format !== PAGE_FORMAT) refuse(at + "/format", "bad-format", `format must be "${PAGE_FORMAT}".`);
  if (!isObj(raw.elements)) refuse(at + "/elements", "bad-elements", "elements must be an object.");
  if (!isObj(raw.zones)) refuse(at + "/zones", "bad-zones", "zones must be an object.");
  if (Object.keys(raw.elements).length > MAX_ELEMENTS) {
    refuse(at + "/elements", "too-many-elements", `A page holds at most ${MAX_ELEMENTS} elements.`);
  }
  const page = clone(raw);
  // The theme by value (snapshot.theme) is the truth; the id follows it.
  page.theme = theme.id;
  Object.values(page.elements).forEach(capAxes);
  // A title is untrusted text too: cap it here; a non-string is left for
  // normalize() below to drop.
  Object.values(page.elements).forEach(el => {
    if (isObj(el) && isObj(el.props) && typeof el.props.title === "string") {
      const title = cleanTitle(el.props.title);
      if (title) el.props.title = title; else delete el.props.title;
    }
    // The sample data is untrusted text as well: same caps (model/page.js cleanSample).
    if (isObj(el) && isObj(el.props) && "sample" in el.props) {
      const sample = cleanSample(el.props.sample);
      if (Object.keys(sample).length) el.props.sample = sample; else delete el.props.sample;
    }
  });
  containersOf(page).forEach(({ node }) => capAxes(node));
  Object.values(page.zones).forEach(zone => {
    if (isObj(zone) && "rowHeight" in zone && !(Number.isFinite(zone.rowHeight) && zone.rowHeight <= MAX_SIZE)) zone.rowHeight = null;
  });
  if (isObj(page.settings) && !(Number.isFinite(page.settings.slicerColumnWidth) && page.settings.slicerColumnWidth <= MAX_SIZE)) {
    page.settings.slicerColumnWidth = null;
  }
  // The header overrides' sizes get the same cap (null = the theme's).
  const header = isObj(page.settings) ? page.settings.header : null;
  if (isObj(header)) {
    for (const k of ["height", "width"]) if (Number.isFinite(header[k]) && header[k] > MAX_SIZE) header[k] = null;
  }
  if (validate(page).ok) return page;
  const { page: repaired, fixes } = normalize(page, theme);
  findings?.repairs.push(...fixes.map(f => ({ ...f, path: at + f.path })));
  const check = validate(repaired);
  if (!check.ok) {
    findings?.errors.push(...check.errors.map(e => ({ ...e, path: at + e.path })));
    throw new Error("unrepairable page");
  }
  return repaired;
}

// Stored data is untrusted, so a snapshot is rebuilt from an allow-list:
// the theme as in v1, the page through validate() / normalize(). Warnings
// belong to the moment they were raised, not the page.
function sanitizeSnapshot(snap, at = "") {
  if (!isObj(snap)) refuse(at, "bad-snapshot", "snapshot must be an object with page and theme.");
  const theme = sanitizeTheme(snap.theme);
  return { page: sanitizePage(snap.page, theme, at + "/page"), theme, warnings: [] };
}

// The step migrator for stored files. A v1 snapshot's lists go through the
// v1 allow-list, then migrate() builds the v2 page from them.
function v1ToV2Snapshot(snap) {
  const v1 = sanitizeSnapshotV1(snap);
  const { page, theme } = migrate(v1);
  return { page, theme, warnings: [] };
}

// Runs before the version check: a v1 file becomes a v2 one. Anything it
// can't convert is left for the checks below to refuse (or throws, which
// restoreTabs() also treats as a refusal). A file newer than this app is
// not touched.
function upgradeSession(data) {
  if (!isObj(data) || data.version !== V1_SESSION_VERSION) return data;
  if (!Array.isArray(data.tabs) || data.tabs.length > MAX_TABS) return data;
  return {
    ...data,
    version: SESSION_VERSION,
    tabs: data.tabs.map(tab => (isObj(tab) ? { ...tab, snapshot: v1ToV2Snapshot(tab.snapshot) } : tab))
  };
}

// What a restore found, for whoever asked (the JSON editor, via
// state/projectFile.js): `errors` refuse the data, `repairs` are what
// sanitizing changed. Each is { path (JSON Pointer), code, message (English) }.
// Null while no one asked.
let findings = null;

function refuse(path, code, message) {
  findings?.errors.push({ path, code, message });
  throw new Error(code);
}

/**
 * Replaces the page list with a serialized one and loads its active page into
 * live state. Returns false, changing nothing, if this app couldn't have
 * written the data. `report` ({ errors: [], repairs: [] }), when given, is
 * filled with what was refused or repaired.
 */
export function restoreTabs(input, report = null) {
  findings = report;
  try {
    const data = upgradeSession(input);
    if (!isObj(data)) refuse("", "not-object", "The project is not a JSON object.");
    if (data.version !== SESSION_VERSION) refuse("/version", "bad-version", `version must be ${SESSION_VERSION}.`);
    if (!Array.isArray(data.tabs) || data.tabs.length === 0 || data.tabs.length > MAX_TABS) {
      refuse("/tabs", "bad-tabs", `tabs must be a list of 1 to ${MAX_TABS} pages.`);
    }
    const active = data.activeTabIndex;
    if (!Number.isInteger(active) || active < 0 || active >= data.tabs.length) {
      refuse("/activeTabIndex", "bad-active-tab", "activeTabIndex must be the index of one of the tabs.");
    }

    const restored = data.tabs.map((tab, i) => {
      const n = tab?.number;
      if (!isObj(tab)) refuse(`/tabs/${i}`, "bad-tab", "A tab must be an object.");
      if (!Number.isInteger(n) || n < 1 || n > MAX_PAGE_NUMBER) {
        refuse(`/tabs/${i}/number`, "bad-tab-number", `number must be an integer from 1 to ${MAX_PAGE_NUMBER}.`);
      }
      const named = tab.named === true && typeof tab.name === "string" && tab.name.trim() !== "";
      return {
        id: i + 1,
        number: tab.number,
        // An unnamed page's name is generated, so it uses the current
        // language, not the saved one.
        name: named ? tab.name.trim().slice(0, MAX_NAME_LENGTH) : t("tabs.defaultName", { n: tab.number }),
        named,
        snapshot: sanitizeSnapshot(tab.snapshot, `/tabs/${i}/snapshot`)
      };
    });

    // Ids only matter within this session, so they are renumbered. The page
    // counter must stay past every number in use so "Page N" names don't
    // repeat.
    const highestNumber = Math.max(...restored.map(tab => tab.number));
    const pageNumber = Number.isInteger(data.nextPageNumber) && data.nextPageNumber <= MAX_PAGE_NUMBER + 1
      ? data.nextPageNumber
      : 0;

    // The company theme first: element-style defaults follow it. A file
    // without the field (saved before it existed) leaves the active theme alone.
    if (Object.prototype.hasOwnProperty.call(data, "pbiTheme")) adoptPbiTheme(data.pbiTheme);

    // Rebuilt from an allow-list like snapshots; never throws.
    const elementStyles = normalizeElementStyles(data.elementStyles);

    loadSnapshot(restored[active].snapshot);
    replaceElementStyles(elementStyles);
    tabs = restored;
    activeTabIndex = active;
    nextTabId = restored.length + 1;
    nextPageNumber = Math.max(pageNumber, highestNumber + 1);
    return true;
  } catch (e) {
    // A refusal deep in a sanitizer that no check above named.
    if (findings && findings.errors.length === 0) findings.errors.push({ path: "", code: "unreadable", message: String(e?.message ?? e) });
    return false;
  } finally {
    findings = null;
  }
}

// All mutators return true when live state was swapped (caller must refreshUI)
export function switchTab(index) {
  if (index === activeTabIndex || index < 0 || index >= tabs.length) return false;
  tabs[activeTabIndex].snapshot = captureSnapshot();
  activeTabIndex = index;
  loadSnapshot(tabs[index].snapshot);
  return true;
}

export function addTab() {
  if (tabs.length >= MAX_TABS) return false;
  // A new page uses the layout of the page it was created from, but none of
  // its elements.
  const theme = newPageTheme(state.activeTheme);
  tabs[activeTabIndex].snapshot = captureSnapshot();
  tabs.push(newTab());
  activeTabIndex = tabs.length - 1;
  loadDefaults(theme);          // new tab is immediately active with fresh defaults
  return true;
}

export function removeTab(index) {
  if (tabs.length <= 1 || index < 0 || index >= tabs.length) return false;
  const wasActive = index === activeTabIndex;
  tabs.splice(index, 1);
  if (wasActive) {
    activeTabIndex = Math.min(index, tabs.length - 1); // right neighbor, else new last
    loadSnapshot(tabs[activeTabIndex].snapshot);
    return true;
  }
  if (index < activeTabIndex) activeTabIndex--;
  return false;
}

// Returns true when the name changed. `named` records that the user chose the
// name; until then the tab shows the generated "Page N".
export function renameTab(index, name) {
  const trimmed = String(name).trim().slice(0, MAX_NAME_LENGTH);
  const tab = tabs[index];
  if (!trimmed || !tab || trimmed === tab.name) return false;   // empty → keep old name
  tab.name = trimmed;
  tab.named = true;
  return true;
}

// --- Page ops: reorder and duplicate (R5-c) ----------------------------------

/**
 * Moves a page to another slot. The active page stays the active page, so no
 * live state is swapped and the caller only re-renders the bar. Returns true
 * when the order changed. Undo history follows the page (it is keyed by the
 * tab object), and the order is saved with the session like any other change.
 */
export function moveTab(from, to) {
  if (!Number.isInteger(from) || !Number.isInteger(to)) return false;
  if (from === to || from < 0 || to < 0 || from >= tabs.length || to >= tabs.length) return false;
  const [tab] = tabs.splice(from, 1);
  tabs.splice(to, 0, tab);
  if (activeTabIndex === from) activeTabIndex = to;
  else if (from < activeTabIndex && activeTabIndex <= to) activeTabIndex--;
  else if (to <= activeTabIndex && activeTabIndex < from) activeTabIndex++;
  return true;
}

/**
 * Copies a page into the slot after it and opens the copy. A named page's
 * copy is named "<name> (copy)"; an unnamed one just gets the next "Page N".
 * Like addTab(), returns true when live state was swapped (caller refreshUI).
 */
export function duplicateTab(index) {
  if (tabs.length >= MAX_TABS || index < 0 || index >= tabs.length) return false;
  const source = tabs[index];
  const snapshot = index === activeTabIndex ? captureSnapshot() : clone(source.snapshot);
  tabs[activeTabIndex].snapshot = captureSnapshot();
  const copy = newTab();
  if (source.named) {
    copy.name = t("tabs.copyName", { name: source.name }).slice(0, MAX_NAME_LENGTH);
    copy.named = true;
  }
  copy.snapshot = snapshot;
  tabs.splice(index + 1, 0, copy);
  activeTabIndex = index + 1;
  loadSnapshot(copy.snapshot);
  return true;
}

/** How many elements page `index` holds, for the delete confirmation. */
export function tabElementCount(index) {
  const tab = tabs[index];
  if (!tab) return 0;
  const page = index === activeTabIndex ? state.getPage() : tab.snapshot?.page;
  return page && page.elements && typeof page.elements === "object" ? Object.keys(page.elements).length : 0;
}

/**
 * Applies a theme to every page at once (the "global" half of the
 * global/per-page split). Each page keeps its elements; only the layout
 * rules change, and locked sizes they could invalidate are reset per page,
 * as in a single-page theme switch.
 */
export function applyThemeToAllTabs(theme) {
  // Pages other than the active one live in snapshots, and re-solving one
  // means making it live briefly, as the exporter does. The caller applies
  // the theme to the active page, since that one also refreshes the UI.
  const live = captureSnapshot();

  tabs.forEach((tab, i) => {
    if (i === activeTabIndex || !tab.snapshot) return;
    loadSnapshot(tab.snapshot);
    // The whole v1 theme switch: sizes and locks reset, KPI cards carried,
    // page normalized and reflowed for the theme.
    state.adoptTheme(theme);
    state.setWarnings([]);
    tab.snapshot = captureSnapshot();
  });

  loadSnapshot(live);
}
