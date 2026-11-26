// assets/js/app.js
import { setSelected, selectedCard, initSelectionCopyButtons, initSelectionInlineEditing, refreshSelection } from "./ui/selection.js";
import { addWarning, renderWarnings } from "./ui/warnings.js";
import { initResizeEvents } from "./events/resizeEvents.js";
import { handleSplitChart } from "./events/stackEvents.js";
import { initExportEvents } from "./export/exportPowerBI.js";
import { initProjectMenu } from "./ui/projectMenu.js";
import { renderLayout } from "./ui/renderLayout.js";
import { initTabs } from "./state/tabs.js";
import { restoreSession, initSessionPersistence, storageAvailable, scheduleSave } from "./state/persist.js";
import { initHistory } from "./state/history.js";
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
import { initLeftPanel } from "./ui/leftPanel.js";
import { initInspector } from "./ui/inspector.js";
import { handleAddChartRow } from "./events/chartEvents.js";
import { topLevelRows } from "./events/edit.js";
import { initRail, activeSection, onSectionChange } from "./ui/rail.js";
import { initElementsSection } from "./elements/elementsSection.js";
import { onStylesChange } from "./elements/elementStyles.js";
import { initAbout, openAbout } from "./ui/about.js";
import { initHelp, openHelp, maybeShowWelcome } from "./ui/help.js";
import { rewrapBand } from "./model/reflow.js";
import { initShortcuts } from "./ui/shortcuts.js";
import { initStackedCover } from "./ui/stackedCover.js";
import { initThumb, syncThumb } from "./ui/thumb.js";
import { initTemplatePanel, syncTemplateSummary, syncTemplateFoldForPage } from "./ui/templatePanel.js";
import { t, applyStaticText, getLocale, setLocale, onLocaleChange } from "./i18n/i18n.js";

// The static text in index.html, filled before anything reads or measures it.
applyStaticText();

// The visual library comes first: its rows carry the legacy #add-kpi /
// #add-slicer ids.
initPalette(document.getElementById("visual-library"), {
  slicer: () => handleAppendSlicer(),
  kpi: () => handleAppendKpi(state.kpiBandIds()[0]),
  chart: () => {
    // A click adds a row with one chart at the end of the content zones.
    const rows = topLevelRows();
    const last = rows[rows.length - 1];
    if (last) handleAddChartRow(typeof last === "string" ? last : last.id);
  }
});
applyStaticText();

const addKpiBandsContainer = document.getElementById("add-kpi-bands");
const addChartSplitBtn = document.getElementById("add-chart-split");
const scopeNote = document.getElementById("theme-scope-note");
const slicersPerRowSelect = document.getElementById("slicers-per-row");
const slicersPerRowField = document.getElementById("slicers-per-row-field");
const kpisPerRowSelect = document.getElementById("kpis-per-row");

// The sidebar buttons append; the canvas "+" controls insert beside a card.

// Splits the selected chart into a col of two. The button is shown only for
// a chart in a row whose width isn't locked (updateSplitChartButtonVisibility
// in ui/selection.js); handleSplitChart checks again.
addChartSplitBtn.addEventListener("click", () => {
  const id = state.selectedElement?.id;
  if (id) handleSplitChart(id);
});

// Hovering the split button tints the chart it would split
// (.split-target-highlight in style.css, the same tint as the reset/export
// buttons). Toggled on the DOM node directly, not by re-render, since
// hovering changes no state.
addChartSplitBtn.addEventListener("mouseenter", () => {
  selectedCard()?.classList.add("split-target-highlight");
});
addChartSplitBtn.addEventListener("mouseleave", () => {
  selectedCard()?.classList.remove("split-target-highlight");
});

function syncTemplateControls() {
  renderThemeSelector();
  // States both: what this page uses, and what a new page starts on.
  scopeNote.textContent =
    t("template.scopeNote", { page: state.activeTheme.label, default: defaultThemeLabel() });
  syncTemplateSummary();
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

// One "add KPI" button per band beyond the first (the header band uses the
// static #add-kpi). Rebuilt on every sync because the band count can change
// (theme switch or section reorder). The first generated button keeps the id
// "add-kpi-band2" so the two-band case stays addressable by it.
function syncKpiBandControls() {
  const extraIds = state.kpiBandIds().slice(1);
  addKpiBandsContainer.innerHTML = "";

  extraIds.forEach((id, i) => {
    const btn = document.createElement("button");
    btn.className = "full-btn band2-btn";
    if (i === 0) btn.id = "add-kpi-band2";
    btn.textContent = extraIds.length > 1 ? t("add.kpiBand", { n: i + 2 }) : t("add.kpiBandMiddle");
    btn.addEventListener("click", () => handleAppendKpi(id));
    addKpiBandsContainer.appendChild(btn);
  });
}

function syncRowLimitControls() {
  syncRowLimitOptions();
  syncTemplateSummary();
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
  syncRowLimitControls();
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
  // A new page opens the Šablona panel; one already worked on stays folded.
  syncTemplateFoldForPage();
  syncTemplateControls();
  syncPlacementControls();
  syncSlicerRowVisibility();
  syncKpiBandControls();
  syncRowLimitControls();
  // Another page or theme is new content, not moved content (see motion.js
  // R3), so it fades in instead of morphing card by card.
  renderLayout({ motion });
  renderWarnings();
}

// The CS / EN switch in the top bar. The language changes in place: i18n.js
// refills the static markup and each module converts its own text. This file
// re-renders the text parts of the sidebar and canvas. Unlike
// refreshUIFromState it keeps the selection and the Šablona fold, and the
// canvas relabels without motion.
const localeSwitch = document.querySelector(".lang-switch");
const localeButtons = localeSwitch.querySelectorAll("[data-locale]");

// The sliding thumb (ui/thumb.js) follows .active. It transitions only after
// landing, so a page loading in English starts on EN instead of sliding from
// CS.
function syncLocaleButtons() {
  localeButtons.forEach(button => {
    const active = button.dataset.locale === getLocale();
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  syncThumb(localeSwitch);
}

function initLocaleSwitch() {
  localeButtons.forEach(button => {
    button.addEventListener("click", () => setLocale(button.dataset.locale));
  });
  syncLocaleButtons();
  initThumb(localeSwitch);

  onLocaleChange(() => {
    syncLocaleButtons();
    syncTemplateControls();
    syncKpiBandControls();
    syncRowLimitControls();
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
  initTabsUI({ refreshUI: refreshUIFromState });
  initThemePicker({ refreshUI: refreshUIFromState });
  initElementsSection();
  // Element styles are project data, autosaved like pages once saved (not
  // while a draft is edited). No render needed: the canvas is hidden during
  // editing and re-rendered on return (rail.js).
  onStylesChange(info => { if (info.saved || info.replaced) scheduleSave(); });
  initRail({ openEditor: openActiveThemeEditor });
  // The section switch's sliding pill, like the other switchers.
  const sectionSwitch = document.querySelector(".lp-sections");
  if (sectionSwitch) initThumb(sectionSwitch);
  initHelp();
  initAbout();
  initLocaleSwitch();
  initRowLimitControls();
  // The heights change, so a selected slicer's panel values follow.
  initSlicerFill({ onChange: () => { renderLayout(); refreshSelection(); } });
  syncTemplateControls();
  syncSlicerRowVisibility();
  syncKpiBandControls();
  syncRowLimitControls();
  renderLayout();
  // After the first render, so it can tell whether the sidebar fits.
  initTemplatePanel();
  initLeftPanel({ activeSection, onSectionChange, openHelp, openAbout });
  initStackedCover();
  initResizeEvents();
  initExportEvents();
  initProjectMenu({ refreshUI: refreshUIFromState });
  initHistory({ refreshUI: () => refreshUIFromState({ motion: "move" }) });
  initSelectionCopyButtons();
  initSelectionInlineEditing();
  initInspector();
  initShortcuts({ openHelp });
  setSelected(null);
  initCanvasRefit();
  // If site data is blocked, say so now instead of losing pages next visit.
  if (!storageAvailable()) addWarning(t("session.storageUnavailable"), "info");
  // A first visit opens with the three steps, once the page has been drawn.
  requestAnimationFrame(() => maybeShowWelcome({ restored }));
}

// Refits the canvas in the same frame the stage changes size (window drag,
// snap, scrollbar, stacked breakpoint), not 150ms after the last resize
// event, when the old wider sheet would push the page sideways. The camera
// (ui/camera.js) sees the new size and cuts to its shot, with no tween. The
// panel floats over the stage, so opening or morphing it doesn't resize
// anything here: it says what it covers (kvapka:occlusion) and the camera
// moves the sheet. The debounced resize stays for everything else and as the
// fallback without ResizeObserver.
function initCanvasRefit() {
  window.addEventListener("resize", debounce(renderLayout, 150));
  const main = document.querySelector(".stage-viewport");
  if (!main || typeof ResizeObserver !== "function") return;
  const app = document.querySelector(".app");
  let lastWidth = main.clientWidth;
  let lastHeight = main.clientHeight;
  let queued = false;
  new ResizeObserver(() => {
    // Width always matters. Height matters on the desktop, where it changes
    // only with the window; in the stacked layout it changes on every render
    // (the sheet is part of it) and must not re-enter.
    // Zero means hidden behind another rail section; rail.js refits on return.
    const width = main.clientWidth;
    const height = main.clientHeight;
    const stacked = getComputedStyle(app).flexDirection === "column";
    const changed = width !== lastWidth || (!stacked && height !== lastHeight);
    if (width === 0 || !changed || queued) return;
    lastWidth = width;
    lastHeight = height;
    queued = true;
    // Same frame, so the sheet follows the window instead of jumping after it.
    requestAnimationFrame(() => { queued = false; renderLayout(); });
  }).observe(main);
}

window.addEventListener("DOMContentLoaded", start);
