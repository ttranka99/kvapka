// assets/js/visuals/chart.js — the chart descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { CHART_TEMPLATE } from "../export/visualTemplates.js";
import { theme, bool, title, background, border, shadow, padding, visualHeader } from "./styleFields.js";
import { el, part, fold } from "./previewDom.js";

// A small line chart in the first theme data color, with a point tooltip.
function buildChart(mock) {
  mock.appendChild(fold("title", part("div", "el-title", "title", t("elements.sample.chartTitle"))));
  const plot = part("div", "el-chart__plot", "plot");
  const points = [[0, 62], [1, 48], [2, 55], [3, 36], [4, 42], [5, 24], [6, 30], [7, 14]];
  const x = i => 30 + i * 52;
  const y = v => v * 1.6 + 8;
  const line = points.map(([i, v], n) => `${n ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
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

export const chart = {
  id: "chart",
  labelKey: "elements.type.chart",
  family: "chart",
  category: "other",
  keywords: ["chart", "graph", "visual", "bar", "column", "line", "graf", "vizuál", "sloupcový", "spojnicový"],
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
  pbir: { template: CHART_TEMPLATE, zBase: 0 }
};
