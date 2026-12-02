// assets/js/export/exportPowerBI.js
//
// Exports every tab as a page of a PBIR report, zipped for download. The zip
// mirrors a report folder (<name>.Report), so it unzips straight into one:
//
//   definition/pages/pages.json                         pageOrder + activePageName
//   definition/pages/<pageHash>/page.json               one per tab
//   definition/pages/<pageHash>/visuals/<hash>/visual.json
//                                                       one per slicer, KPI and chart,
//                                                       plus the header's text box
//
// Styling is visualTemplates.js plus the project's element styles
// (styleToPbir.js), and each page.json carries the page background. Positions come from collectPageBoxes() (layout/pageBoxes.js),
// which solves each page's snapshot (page + theme) with the layout engine, the
// same one the canvas uses, and never touches the live state. The page header is exported as a
// text box (its settings.headerText, or the tab's name).

import * as state from "../state/state.js";
import { getTabs, getActiveTabIndex, captureSnapshot } from "../state/tabs.js";
import { collectPageBoxes } from "../layout/pageBoxes.js";
import { VISUAL_SCHEMA, PAGE_SCHEMA, PAGES_SCHEMA, CHART_KIND_PBIR, textboxVisual } from "./visualTemplates.js";
import { buildVisual, buildPageObjects, literal } from "./styleToPbir.js";
import { getVisual } from "../visuals/registry.js";
import { kindTarget, headerTextStyle } from "../elements/elementStyleModel.js";
import { getElementStyles } from "../elements/elementStyles.js";
import { createZip } from "./zip.js";
import { makeCta, ctaSuccess } from "../ui/cta.js";
import { downloadBlob } from "./download.js";
import { fileTimestamp } from "../model/util.js";
import { slicerModeOf, chartKindOf } from "../model/ops.js";
import { addWarning, renderWarnings } from "../ui/warnings.js";
import { t, isFrom } from "../i18n/i18n.js";

// Where the pages folder sits inside a PBIR report folder.
const PAGES_ROOT = "definition/pages";

// 20-char lowercase hex, same format as PBIR object names.
// (crypto.getRandomValues also works on file://, unlike crypto.randomUUID.)
function genHash() {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return [...bytes].map(b => b.toString(16).padStart(2, "0")).join("");
}

// Styling (element styles over the templates) is the same for every page, so
// it is built once per export.

// The title text goes in as a single-quoted PBIR string, the quote doubled.
const quoted = s => "'" + s.replace(/'/g, "''") + "'";

// A chart or KPI shows its title in the container's title object; a slicer in
// its header (that is where Power BI keeps the slicer's title).
function applyTitle(visual, kind, title) {
  const holder = kind === "slicer" ? (visual.objects ??= {}) : (visual.visualContainerObjects ??= {});
  const key = kind === "slicer" ? "header" : "title";
  if (!holder[key]?.[0]) holder[key] = [{ properties: {} }];
  const props = holder[key][0].properties ??= {};
  props.text = literal(quoted(title));
  props.show = literal("true");
}

// Each slicer's own mode (decision V-D7) wins over the Customize Elements
// style's data.mode: a list is Power BI's Basic list, a dropdown a Dropdown.
// Only a mode that differs from the styled visual is written, so a dropdown
// under the default style stays byte-identical.
function applySlicerMode(visual, mode) {
  if (mode !== "list" && mode !== "dropdown") return;
  const want = mode === "list" ? "'Basic'" : "'Dropdown'";
  const have = visual.objects?.data?.[0]?.properties?.mode?.expr?.Literal?.Value ?? "'Dropdown'";
  if (have === want) return;
  const data = (visual.objects ??= {}).data ??= [{ properties: {} }];
  if (!data[0]) data[0] = { properties: {} };
  (data[0].properties ??= {}).mode = literal(want);
}

// A chart's kind (v10) picks its visualType and adds that kind's own objects
// (the table's grid) over the styled chart's. The visual is already a copy,
// so the shared template is never touched. An unknown kind stays a line chart.
function applyChartKind(visual, kind) {
  const pbir = CHART_KIND_PBIR[kind];
  if (!pbir) return;
  visual.visualType = pbir.visualType;
  // The kind's template objects first; what the kind's styles set wins, property by property.
  Object.entries(structuredClone(pbir.objects || {})).forEach(([name, value]) => {
    const styled = visual.objects?.[name]?.[0]?.properties;
    (visual.objects ??= {})[name] = value;
    if (styled) Object.assign(value[0].properties ??= {}, styled);
  });
}

/** One visual.json. `visuals`: the styled visual per type ({ type: visual }),
 *  or a function (type, mode) giving it per chart kind. `mode`: a slicer's
 *  "dropdown" | "list" (slicerModeOf), a chart's kind (chartKindOf), else null. */
export function buildVisualJson(box, visuals, title, mode = null) {
  const json = {
    $schema: VISUAL_SCHEMA,
    name: genHash(),
    position: {
      x: box.x,
      y: box.y,
      z: box.z,
      height: box.height,
      width: box.width,
      tabOrder: box.tabOrder
    },
    visual: structuredClone(typeof visuals === "function" ? visuals(box.kind, mode) : visuals[box.kind])
  };
  if (title) applyTitle(json.visual, box.kind, title);
  if (box.kind === "slicer") applySlicerMode(json.visual, mode);
  if (box.kind === "chart") applyChartKind(json.visual, mode);
  return json;
}

/** One page.json. `objects` is the same for every page (buildPageObjects). */
export function buildPageJson({ name, displayName, canvas, objects }) {
  return {
    $schema: PAGE_SCHEMA,
    name,
    displayName,
    displayOption: "FitToPage",
    height: canvas.height,
    width: canvas.width,
    objects: structuredClone(objects)
  };
}

// A refused or failed export shows an error toast, never alert(), which a
// browser may suppress and hide the reason.
export function exportPowerBILayout() {
  let result;
  try {
    result = buildExport(captureSnapshot()); // active tab's true current state
  } catch (err) {
    console.error("[export]", err);
    result = { error: t("export.failed") };
  }

  // The bell holds only the latest attempt's outcome. The same error is kept,
  // not dropped and re-added, so its toast doesn't fade out under a new one.
  const stale = state.warnings.filter(w => w !== result.error && isFrom(w, "export."));
  if (stale.length > 0) {
    state.setWarnings(state.warnings.filter(w => !stale.includes(w)));
    renderWarnings();
  }

  if (result.error) {
    addWarning(result.error, "error");
    return;
  }
  downloadBlob(result.zip, result.filename);
  ctaSuccess(document.getElementById("export-layout"), t("cta.exported"));
  // People get stuck getting the zip into Power BI, so every export points at
  // the guide. Under "export." like the errors, so only the latest outcome
  // stays in the bell.
  addWarning(t("export.done", { file: result.filename }), "info");
}

/** The header's text box visual.json: on top of the cards (z 9000), last in
 *  tab order. `header`: { x, y, width, height, tabOrder }; `style`: the
 *  Customize Elements Header look (headerTextStyle()), never a background. */
export function buildHeaderJson(header, text, style) {
  return {
    $schema: VISUAL_SCHEMA,
    name: genHash(),
    position: { x: header.x, y: header.y, z: 9000, height: header.height, width: header.width, tabOrder: header.tabOrder },
    visual: textboxVisual(text, style)
  };
}

// The zip for every page, or { error } for the first page that can't be
// exported. The active tab's stored snapshot is stale, so it uses liveSnap.
export function buildExport(liveSnap) {
  const tabs = getTabs();
  const activeIndex = getActiveTabIndex();

  const styles = getElementStyles();
  // Styled once per type, or per chart kind (its own settings), on demand.
  const built = new Map();
  const styledVisuals = (type, mode) => {
    const target = kindTarget(type, mode);
    if (!built.has(target)) built.set(target, buildVisual(target, styles));
    return built.get(target);
  };
  const pageObjects = buildPageObjects(styles);
  const headerStyle = headerTextStyle(styles);

  const pageOrder = [];
  const files = [];
  let activePageName = null;

  for (let i = 0; i < tabs.length; i++) {
    const snap = i === activeIndex ? liveSnap : tabs[i].snapshot;
    const { boxes: visuals, ids, header, canvas } = collectPageBoxes(snap);

    if (visuals === null) return { error: t("export.pageInvalid", { page: tabs[i].name }) };
    if (visuals.length === 0) return { error: t("export.pageEmpty", { page: tabs[i].name }) };

    const pageName = genHash();
    pageOrder.push(pageName);
    if (i === activeIndex) activePageName = pageName;

    const page = buildPageJson({ name: pageName, displayName: tabs[i].name, canvas, objects: pageObjects });

    files.push({ path: `${PAGES_ROOT}/${pageName}/page.json`, data: JSON.stringify(page, null, 2) });

    visuals.forEach((box, n) => {
      if (!getVisual(box.kind)) return;     // a type this build has no descriptor for
      const title = snap.page.elements?.[ids[n]]?.props?.title;
      const mode = box.kind === "slicer" ? slicerModeOf(snap.page, ids[n]) : box.kind === "chart" ? chartKindOf(snap.page, ids[n]) : null;
      const visualJson = buildVisualJson(box, styledVisuals, typeof title === "string" ? title : "", mode);
      files.push({
        path: `${PAGES_ROOT}/${pageName}/visuals/${visualJson.name}/visual.json`,
        data: JSON.stringify(visualJson, null, 2)
      });
    });

    if (header) {
      const text = snap.page.settings?.headerText ?? tabs[i].name;
      const tabOrder = visuals.length ? visuals[visuals.length - 1].tabOrder + 1000 : 0;
      const headerJson = buildHeaderJson({ ...header, tabOrder }, text, headerStyle);
      files.push({
        path: `${PAGES_ROOT}/${pageName}/visuals/${headerJson.name}/visual.json`,
        data: JSON.stringify(headerJson, null, 2)
      });
    }
  }

  // pages.json registers every page. Without it Power BI reports
  // "ActivePageName not found" for a pasted page that isn't listed.
  const pages = {
    $schema: PAGES_SCHEMA,
    pageOrder,
    activePageName
  };

  files.unshift({ path: `${PAGES_ROOT}/pages.json`, data: JSON.stringify(pages, null, 2) });

  return { zip: createZip(files), filename: `kvapka-layout-${fileTimestamp()}.zip` };
}

export function initExportEvents() {
  const exportBtn = document.getElementById("export-layout");
  makeCta(exportBtn, "download");
  exportBtn.addEventListener("click", exportPowerBILayout);
}
