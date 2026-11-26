// assets/js/visuals/kpi.js — the KPI card descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { KPI_TEMPLATE } from "../export/visualTemplates.js";
import { theme, hex, num, bool, color, font, title, background, border, shadow, padding, visualHeader } from "./styleFields.js";
import { el, part, fold, textVars } from "./previewDom.js";

function buildKpi(mock) {
  mock.appendChild(fold("title", part("div", "el-title", "title", t("elements.sample.kpiTitle"))));
  const body = el("div", "el-kpi__body");
  body.appendChild(part("div", "el-kpi__value", "value", "1.24M"));
  body.appendChild(fold("category", part("div", "el-kpi__category", "category", t("elements.sample.kpiCategory"))));
  mock.appendChild(body);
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
  pbir: { template: KPI_TEMPLATE, zBase: 8000 }
};
