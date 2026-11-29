// assets/js/visuals/chart.js — the chart descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { CHART_TEMPLATE } from "../export/visualTemplates.js";
import { theme, bool, title, background, border, shadow, padding, visualHeader } from "./styleFields.js";
import { el, part, fold, svgEl, setText } from "./previewDom.js";
import { resolveColor, rgba } from "./palette.js";

// A line as an SVG path through [x, y] points. The mock and the canvas draw
// their lines with it, in the same el-chart__* classes.
const pathOf = points => points.map(([x, y], n) => `${n ? "L" : "M"}${x},${y}`).join(" ");

// The mock: a small line chart in the first theme data color, with a point tooltip.
function buildChart(mock) {
  mock.appendChild(fold("title", part("div", "el-title", "title", t("elements.sample.chartTitle"))));
  const plot = part("div", "el-chart__plot", "plot");
  const points = [[0, 62], [1, 48], [2, 55], [3, 36], [4, 42], [5, 24], [6, 30], [7, 14]];
  const x = i => 30 + i * 52;
  const y = v => v * 1.6 + 8;
  const line = pathOf(points.map(([i, v]) => [x(i), y(v)]));
  const grid = [0, 1, 2, 3].map(n => `<line x1="30" x2="394" y1="${8 + n * 40}" y2="${8 + n * 40}" />`).join("");
  const labels = ["J", "F", "M", "A", "M", "J", "J", "A"]
    .map((m, i) => `<text x="${x(i)}" y="178" text-anchor="middle">${m}</text>`).join("");
  plot.innerHTML =
    `<svg viewBox="0 0 400 184" preserveAspectRatio="none" aria-hidden="true">
      <g class="el-chart__grid">${grid}</g>
      <path class="el-chart__area" d="${line} L${x(7)},128 L${x(0)},128 Z" />
      <path class="el-chart__line" d="${line}" />
      <circle class="el-chart__dot" cx="${x(5)}" cy="${y(24)}" r="4" />
      <g class="el-chart__axis">${labels}</g>
    </svg>`;
  mock.appendChild(plot);

  const tip = part("div", "el-tooltip", "tooltip");
  tip.appendChild(el("span", "el-tooltip__label", t("elements.sample.tooltipLabel")));
  tip.appendChild(el("strong", null, "84.2K"));
  mock.appendChild(tip);
}

// --- The canvas drawing (visual mode) --------------------------------------
//
// sample: { xTitle, yTitle, categories, values }. The plot is a stretched SVG (grid,
// area, line); every text is HTML, so a wide or tall card never squashes a
// letter. Built once; fill() only writes numbers, texts and the color.

const PLOT = 100;                        // the plot's own viewBox, 0..100 both ways
const GRID_LINES = [0, 1, 2, 3].map(n => (n * PLOT) / 3);
const SERIES_COLOR = { mode: "theme", id: 2 };

function buildChartBody(host) {
  const root = el("div", "vz-chart");
  const body = el("div", "vz-chart__body");
  const yAxis = el("div", "vz-chart__y");
  yAxis.appendChild(el("span", "vz-chart__ymax"));
  yAxis.appendChild(el("span", "vz-chart__ymin"));
  body.appendChild(el("div", "vz-chart__ytitle"));
  body.appendChild(yAxis);
  const plot = el("div", "el-chart__plot vz-chart__plot");
  const chart = svgEl("svg", { viewBox: `0 0 ${PLOT} ${PLOT}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  const grid = svgEl("g", {}, "el-chart__grid");
  GRID_LINES.forEach(y => grid.appendChild(svgEl("line", { x1: 0, x2: PLOT, y1: y, y2: y })));
  chart.appendChild(grid);
  chart.appendChild(svgEl("path", {}, "el-chart__area"));
  chart.appendChild(svgEl("path", {}, "el-chart__line"));
  plot.appendChild(chart);
  body.appendChild(plot);
  body.appendChild(el("div", "vz-chart__x"));
  body.appendChild(el("div", "vz-chart__xtitle"));
  root.appendChild(body);
  host.appendChild(root);
}

const niceNumber = n => String(Math.round(n));

function fillChart(host, sample) {
  const n = Math.max(1, Math.min(sample.categories.length, sample.values.length));
  const values = sample.values.slice(0, n);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  // The lowest value on the bottom grid line, the highest on the top one: the y labels name them.
  const points = values.map((v, i) => [((i + 0.5) / n) * PLOT, PLOT - ((v - lo) / span) * PLOT]);
  const line = pathOf(points);
  const first = points[0][0];
  const last = points[n - 1][0];
  host.querySelector(".el-chart__line").setAttribute("d", line);
  host.querySelector(".el-chart__area").setAttribute("d", `${line} L${last},${PLOT} L${first},${PLOT} Z`);

  setText(host.querySelector(".vz-chart__ymax"), niceNumber(hi));
  setText(host.querySelector(".vz-chart__ymin"), niceNumber(lo));

  // The x labels: one cell per category, rebuilt only when their number changes.
  const x = host.querySelector(".vz-chart__x");
  if (x.children.length !== n) x.replaceChildren(...values.map(() => el("span", "vz-chart__tick")));
  sample.categories.slice(0, n).forEach((text, i) => setText(x.children[i], text));

  setText(host.querySelector(".vz-chart__xtitle"), sample.xTitle);
  setText(host.querySelector(".vz-chart__ytitle"), sample.yTitle);
  // Data color 2 of the theme: the first color after the background and foreground.
  const color = resolveColor(SERIES_COLOR);
  host.style.setProperty("--series", color);
  host.style.setProperty("--series-area", rgba(color, 0.14));
}

// A seeded random walk, drifting up a little: 8 months of sales.
function walk(rng, count) {
  let v = 30 + rng() * 25;
  return Array.from({ length: count }, () => {
    v = Math.min(96, Math.max(8, v + (rng() - 0.38) * 22));
    return Math.round(v);
  });
}

export const chart = {
  id: "chart",
  labelKey: "elements.type.chart",
  family: "chart",
  category: "other",
  keywords: ["chart", "graph", "visual", "bar", "column", "line", "graf", "vizuál", "sloupcový", "spojnicový"],
  // --- chart kinds (W1) ---
  // One library row per Power BI kind (model/ops.js CHART_KINDS, in that order),
  // each in its own group. visualType is what it exports as (CHART_KIND_PBIR).
  variants: [
    { id: "barStacked", labelKey: "library.chart.barStacked", icon: "chart-barStacked", category: "barColumn", visualType: "barChart", keywords: ["stacked", "bar", "horizontal", "skládaný", "pruhový"] },
    { id: "columnStacked", labelKey: "library.chart.columnStacked", icon: "chart-columnStacked", category: "barColumn", visualType: "columnChart", keywords: ["stacked", "column", "vertical", "skládaný", "sloupcový"] },
    { id: "barClustered", labelKey: "library.chart.barClustered", icon: "chart-barClustered", category: "barColumn", visualType: "clusteredBarChart", keywords: ["clustered", "bar", "grouped", "skupinový", "pruhový"] },
    { id: "columnClustered", labelKey: "library.chart.columnClustered", icon: "chart-columnClustered", category: "barColumn", visualType: "clusteredColumnChart", keywords: ["clustered", "column", "grouped", "skupinový", "sloupcový"] },
    { id: "line", labelKey: "library.chart.line", icon: "chart-line", category: "lineArea", visualType: "lineChart", keywords: ["line", "trend", "spojnicový", "čára"] },
    { id: "area", labelKey: "library.chart.area", icon: "chart-area", category: "lineArea", visualType: "areaChart", keywords: ["area", "plošný", "plocha"] },
    { id: "areaStacked", labelKey: "library.chart.areaStacked", icon: "chart-areaStacked", category: "lineArea", visualType: "stackedAreaChart", keywords: ["stacked", "area", "skládaný", "plošný"] },
    { id: "pie", labelKey: "library.chart.pie", icon: "chart-pie", category: "pieDonut", visualType: "pieChart", keywords: ["pie", "slice", "výsečový", "koláč"] },
    { id: "donut", labelKey: "library.chart.donut", icon: "chart-donut", category: "pieDonut", visualType: "donutChart", keywords: ["donut", "ring", "prstenec", "prstencový"] },
    { id: "table", labelKey: "library.chart.table", icon: "chart-table", category: "tableMatrix", visualType: "tableEx", keywords: ["table", "grid", "rows", "tabulka", "řádky"] },
    { id: "treemap", labelKey: "library.chart.treemap", icon: "chart-treemap", category: "other", visualType: "treemap", keywords: ["treemap", "tiles", "stromová", "mapa"] }
  ],
  // --- end chart kinds ---
  styleFields: [
    ...title({ show: true, fontFamily: "Arial", fontSize: 13 }),
    ...background({}),
    ...border({ color: theme(0), radius: 10 }),
    ...shadow({ show: true, color: theme(0, -0.3), preset: "Center" }),
    ...padding(15),
    ...visualHeader(),
    bool("visualTooltip.show", "behaviour", "tooltip", true)
  ],
  preview: {
    size: () => [440, 260],
    build: buildChart,
    // Nothing beyond the common styles.
    applyStyles() {}
  },
  // Visual mode draws the chart with dummy data (see registry.js, "sample").
  sample: {
    defaults: rng => ({
      xTitle: t("visual.sample.xTitle"),
      yTitle: t("visual.sample.yTitle"),
      categories: t("visual.sample.months").split(","),
      values: walk(rng, 8)
    }),
    build: buildChartBody,
    fill: fillChart
  },
  pbir: { template: CHART_TEMPLATE, zBase: 0 }
};
