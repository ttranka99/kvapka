// assets/js/visuals/kpi.js — the KPI card descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { KPI_TEMPLATE } from "../export/visualTemplates.js";
import { theme, hex, num, bool, color, font, title, background, border, shadow, padding, visualHeader } from "./styleFields.js";
import { el, part, fold, textVars, setText } from "./previewDom.js";

// The card's drawing, shared by the Customize Elements mock and the canvas in
// visual mode (ui/canvasVisual.js): the same parts, filled with a sample.
function buildKpiBody(host) {
  const body = el("div", "el-kpi__body");
  body.appendChild(part("div", "el-kpi__value", "value"));
  body.appendChild(fold("category", part("div", "el-kpi__category", "category")));
  host.appendChild(body);
}

function fillKpi(host, sample) {
  setText(host.querySelector(".el-kpi__value"), sample.value);
  setText(host.querySelector(".el-kpi__category"), sample.label);
}

function buildKpi(mock) {
  mock.appendChild(fold("title", part("div", "el-title", "title", t("elements.sample.kpiTitle"))));
  buildKpiBody(mock);
  fillKpi(mock, { value: "1.24M", label: t("elements.sample.kpiCategory") });
}

// A seeded number so each card on a page reads differently: 1.2M, 840K, 63%.
function kpiValue(rng) {
  const n = 1 + Math.floor(rng() * 90) / 10;       // 1.0 .. 9.9
  const unit = ["M", "K", "%"][Math.floor(rng() * 3)];
  return unit === "%" ? `${Math.round(n * 9)}%` : `${n.toFixed(1)}${unit}`;
}

export const kpi = {
  id: "kpi",
  labelKey: "elements.type.kpi",
  family: "card",
  category: "cards",
  keywords: ["card", "kpi", "metric", "number", "value", "karta", "ukazatel", "metrika", "číslo"],
  styleFields: [
    font("labels.fontFamily", "value", "value", "Arial"),
    num("labels.fontSize", "value", "value", 8, 60, 1, "pt", 14),
    bool("labels.bold", "value", "value", true),
    color("labels.color", "value", "value", theme(1)),
    bool("categoryLabels.show", "category", "category", true),
    font("categoryLabels.fontFamily", "category", "category", "Arial"),
    num("categoryLabels.fontSize", "category", "category", 8, 60, 1, "pt", 11),
    color("categoryLabels.color", "category", "category", theme(1)),
    bool("wordWrap.show", "category", "category", true),
    ...title({ show: false, fontSize: 11 }),
    ...background({}),
    ...border({ color: hex("#FFFFFF"), radius: 10 }),
    ...shadow({ show: false }),
    ...padding(5),
    ...visualHeader(),
    bool("visualTooltip.show", "behaviour", "tooltip", true)
  ],
  preview: {
    size: () => [240, 130],
    build: buildKpi,
    applyStyles(frame, values) {
      textVars(frame.style, "value", values, "labels");
      frame.dataset.category = values["categoryLabels.show"] ? "on" : "off";
      frame.dataset.wrap = values["wordWrap.show"] ? "on" : "off";
      textVars(frame.style, "category", values, "categoryLabels");
    }
  },
  // Visual mode draws the card with dummy data (see registry.js, "sample").
  sample: {
    defaults: rng => ({ value: kpiValue(rng), label: t("visual.sample.kpiLabel") }),
    build: buildKpiBody,
    fill: fillKpi
  },
  pbir: { template: KPI_TEMPLATE, zBase: 8000 }
};
