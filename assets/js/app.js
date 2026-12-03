// assets/js/app.js
import { setSelected, setCardAnimator, initSelectionCopyButtons, initSelectionInlineEditing, refreshSelection } from "./ui/selection.js";
import { addWarning, renderWarnings } from "./ui/warnings.js";
import { initResizeEvents } from "./events/resizeEvents.js";
import { initExportEvents } from "./export/exportPowerBI.js";
import { initProjectMenu } from "./ui/projectMenu.js";
import { initJsonPanel } from "./ui/jsonPanel.js";
import { renderLayout, refreshHeaderText } from "./ui/renderLayout.js";
import { stageMoving } from "./ui/camera.js";
import { initTabs } from "./state/tabs.js";
import { restoreSession, initSessionPersistence, storageAvailable, scheduleSave } from "./state/persist.js";
import { initHistory, isGestureActive } from "./state/history.js";
import { initTabsUI, renderTabBar } from "./ui/tabs.js";
import * as state from "./state/state.js";
import { handleAppendSlicer } from "./events/slicerEvents.js";
import { initSlicerFill } from "./ui/slicerFill.js";
import { handleAppendKpi } from "./events/kpiEvents.js";
import {
  initThemePicker,
  renderThemeSelector,
  syncRowLimitOptions,
  syncPlacementControls,
  defaultThemeLabel,
  openActiveThemeEditor
} from "./ui/themePicker.js";
import { initPalette } from "./ui/palette.js";
import { initLeftPanel, animateCardChange } from "./ui/leftPanel.js";
import { initFollowLight } from "./ui/motion.js";
import { refract } from "./ui/glass.js";
import { handleAddChartRow } from "./events/chartEvents.js";
import { topLevelRows } from "./events/edit.js";
import { initRail, activeSection, onSectionChange } from "./ui/rail.js";
import { initElementsSection } from "./elements/elementsSection.js";
import { onStylesChange } from "./elements/elementStyles.js";
import { initAbout } from "./ui/about.js";
import { initHelp, openHelp, maybeShowWelcome } from "./ui/help.js";
import { rewrapBand } from "./model/reflow.js";
import { initShortcuts } from "./ui/shortcuts.js";
import { t, applyStaticText, onLocaleChange } from "./i18n/i18n.js";

// The static text in index.html, filled before anything reads or measures it.
applyStaticText();

// The visual library comes first (its rows are the kpi and slicer palette).
initPalette(document.getElementById("visual-library"), {
  slicer: variant => handleAppendSlicer(variant),
  kpi: () => handleAppendKpi(state.kpiBandIds()[0]),
  chart: variant => {
    // A click adds a row with one chart (of the clicked kind) at the end of the content zones.
    const rows = topLevelRows();
    const last = rows[rows.length - 1];
    if (last) handleAddChartRow(typeof last === "string" ? last : last.id, variant);
  }
});
applyStaticText();

const scopeNote = document.getElementById("theme-scope-note");
const slicersPerRowSelect = document.getElementById("slicers-per-row");
const slicersPerRowField = document.getElementById("slicers-per-row-field");
const kpisPerRowSelect = document.getElementById("kpis-per-row");

function syncTemplateControls() {
  renderThemeSelector();
  // States both: what this page uses, and what a new page starts on.
  scopeNote.textContent =
    t("template.scopeNote", { page: state.activeTheme.label, default: defaultThemeLabel() });
}

// The placement switch lives in themePicker.js, with the other layout
// controls. This is the sidebar row that follows the layout's shape: the
// vertical column is always one column, so a per-row limit does nothing
// there. The row animates away via .collapsible.
function syncSlicerRowVisibility() {
  const vertical = state.isVerticalSlicers();
  slicersPerRowField.classList.toggle("expanded", !vertical);
  // A collapsed .collapsible is 0px tall but its contents stay in the tab
  // order. Disabling the select keeps focus off an invisible control.
  slicersPerRowSelect.disabled = vertical;
}

// A per-row cap re-wraps its bands (reflow). Only those cards' sizes and the
// chart row heights can be invalidated (the band's height changes the chart
// region); chart widths are unaffected, so their locks stay.
function setPerRow(kind, value) {
  const type = kind === "slicers" ? "slicer" : "kpi";
  state.editPage(page => {
    page.settings.maxPerRow[kind] = state.clampPerRow(value);
    Object.values(page.elements).forEach(el => {
      if (el.type === type) { delete el.size; delete el.lock; }
    });
    state.activeTheme.sections.filter(s => s.type === "charts").forEach(s => {
      (page.zones[s.id]?.rows || []).forEach(row => { delete row.size; delete row.lock; });
    });
    // Band rows are explicit now; a changed cap re-wraps them from reading order.
    state.activeTheme.sections
      .filter(s => s.type === (kind === "slicers" ? "slicers" : "kpi") && page.zones[s.id])
      .forEach(s => { page = rewrapBand(page, state.activeTheme, s.id).page; });
    return page;
  });
  state.setWarnings([]);
  setSelected(null);
  syncRowLimitOptions();
  renderLayout();
  renderWarnings();
}

function initRowLimitControls() {
  slicersPerRowSelect.addEventListener("change", () => setPerRow("slicers", slicersPerRowSelect.value));
  kpisPerRowSelect.addEventListener("change", () => setPerRow("kpis", kpisPerRowSelect.value));
}

// `motion` is renderLayout's: a page or theme switch fades in ("swap"); undo /
// redo passes "move", so the change plays as movement.
function refreshUIFromState({ motion = "swap" } = {}) {
  setSelected(null);
  syncTemplateControls();
  syncPlacementControls();
  syncSlicerRowVisibility();
  syncRowLimitOptions();
  // Another page or theme is new content, not moved content (see motion.js
  // R3), so it fades in instead of morphing card by card.
  renderLayout({ motion });
  renderWarnings();
}

// The CS / EN toggle is the strip's language item (ui/leftPanel.js, one click). The
// language changes in place: i18n.js refills the static markup and
// each module converts its own text. This file re-renders the text parts of the
// sidebar and canvas. Unlike refreshUIFromState it keeps the selection, and the
// canvas relabels without motion.
function initLocaleSync() {
  onLocaleChange(() => {
    syncTemplateControls();
    syncRowLimitOptions();
    renderTabBar();
    // The cards are patched in place, so the selection mark stays, and the
    // selection itself survived (ui/selection.js relabelled it).
    renderLayout({ motion: false });
    renderWarnings();
  });
}

function debounce(fn, waitMs) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), waitMs);
  };
}

function start() {
  // The pages from the last visit, or a fresh first page.
  const restored = restoreSession();
  if (!restored) initTabs();
  initSessionPersistence();
  initTabsUI({ refreshUI: refreshUIFromState, onRename: refreshHeaderText });
  initThemePicker({ refreshUI: refreshUIFromState });
  initElementsSection();
  // Element styles are project data, autosaved like pages once saved (not
  // while a draft is edited). No render needed: the canvas is hidden during
  // editing and re-rendered on return (rail.js).
  onStylesChange(info => { if (info.saved || info.replaced) scheduleSave(); });
  initRail({ openEditor: openActiveThemeEditor });
  initHelp();
  initAbout();
  initLocaleSync();
  initRowLimitControls();
  // The heights change, so a selected slicer's panel values follow.
  initSlicerFill({ onChange: () => { renderLayout(); refreshSelection(); } });
  syncTemplateControls();
  syncSlicerRowVisibility();
  syncRowLimitOptions();
  renderLayout();
  setCardAnimator(animateCardChange);
  initLeftPanel({ activeSection, onSectionChange, clearSelection: () => setSelected(null) });
  initResizeEvents();
  initExportEvents();
  initProjectMenu({ refreshUI: refreshUIFromState });
  initJsonPanel({ refreshUI: refreshUIFromState });
  initHistory({ refreshUI: () => refreshUIFromState({ motion: "move" }) });
  initSelectionCopyButtons();
  initSelectionInlineEditing();
  initShortcuts({ openHelp });
  initFollowLight();
  // The floating glass that lives as long as the page refracts its backdrop.
  document.querySelectorAll("#lp-card, #project-menu, #lp-more, #json-panel").forEach(el => refract(el));
  setSelected(null);
  initCanvasRefit();
  // If site data is blocked, say so now instead of losing pages next visit.
  if (!storageAvailable()) addWarning(t("session.storageUnavailable"), "info");
  // A first visit opens with the three steps, once the page has been drawn.
  requestAnimationFrame(() => maybeShowWelcome({ restored }));
}

// Refits the canvas in the same frame the stage changes size (window drag,
// snap, compact breakpoint), not 150ms after the last resize
// event, when the old wider sheet would push the page sideways. The camera
// (ui/camera.js) sees the new size and cuts to its shot, with no tween. The
// panel floats over the stage, so opening or morphing it doesn't resize
// anything here: it says what it covers (kvapka:occlusion) and the camera
// moves the sheet. Without ResizeObserver a debounced window resize does it,
// though never under a drag (the drag owns the canvas until it ends).
function initCanvasRefit() {
  const main = document.querySelector(".stage-viewport");
  if (!main || typeof ResizeObserver !== "function") {
    // A plain call: renderLayout must not read the event as its options.
    window.addEventListener("resize", debounce(() => { if (!isGestureActive()) renderLayout(); }, 150));
    return;
  }
  let lastWidth = main.clientWidth;
  let lastHeight = main.clientHeight;
  let queued = false;
  let missed = false;   // a resize that came while the stage was moving
  const refit = () => {
    queued = true;
    // Same frame, so the sheet follows the window instead of jumping after it.
    requestAnimationFrame(() => { queued = false; renderLayout(); });
  };
  // A real window keeps resizing while the strip docks back beside the stage
  // (a maximize animates, an edge drag goes on): those sizes were skipped
  // below, so once the stage stops moving it is fitted to the window it ended in.
  const pushEnd = e => {
    if (e.target !== main || e.propertyName !== "margin-left" || !missed) return;
    missed = false;
    refit();
  };
  main.addEventListener("transitionend", pushEnd);
  main.addEventListener("transitioncancel", pushEnd);
  new ResizeObserver(() => {
    // The shell is fixed at every size, so the viewport changes only with the
    // window (or the compact bar's height), never with the sheet: both axes count.
    // Zero means hidden behind another rail section; rail.js refits on return.
    const width = main.clientWidth;
    const height = main.clientHeight;
    const changed = width !== lastWidth || height !== lastHeight;
    if (width === 0 || !changed || queued) return;
    lastWidth = width;
    lastHeight = height;
    // The docked panel pushing the stage: the camera refits it in one move
    // (ui/camera.js), so no render per frame here.
    if (stageMoving()) { missed = true; return; }
    refit();
  }).observe(main);
}

window.addEventListener("DOMContentLoaded", start);
