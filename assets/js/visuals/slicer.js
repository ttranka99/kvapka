// assets/js/visuals/slicer.js — the slicer descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { SLICER_TEMPLATE } from "../export/visualTemplates.js";
import { theme, num, bool, color, font, choice, background, border, shadow, padding, visualHeader } from "./styleFields.js";
import { el, part, fold, svg, CHEVRON, textVars, colorOf } from "./previewDom.js";

function buildSlicer(mock) {
  mock.appendChild(fold("header", part("div", "el-slicer__header", "header", t("elements.sample.slicerHeader"))));

  const items = part("div", "el-slicer__items", "items");

  const dropdown = el("div", "el-dropdown");
  dropdown.appendChild(el("span", null, t("elements.sample.all")));
  dropdown.appendChild(svg(CHEVRON));
  items.appendChild(dropdown);

  const list = el("div", "el-list");
  ["europe", "americas", "asia", "africa"].forEach((key, i) => {
    const row = el("div", "el-list__item" + (i === 0 ? " is-checked" : ""));
    row.appendChild(el("span", "el-list__box"));
    row.appendChild(el("span", null, t(`elements.sample.${key}`)));
    list.appendChild(row);
  });
  items.appendChild(list);

  mock.appendChild(items);
}

export const slicer = {
  id: "slicer",
  labelKey: "elements.type.slicer",
  family: "filter",
  category: "filters",
  keywords: ["filter", "slicer", "dropdown", "list", "filtr", "průřez", "výběr", "seznam"],
  styleFields: [
    choice("data.mode", "style", "items", ["Dropdown", "Basic"], "Dropdown"),
    bool("header.show", "header", "header", true),
    font("header.fontFamily", "header", "header", "Arial"),
    num("header.textSize", "header", "header", 8, 60, 1, "pt", 10),
    bool("header.bold", "header", "header", false),
    color("header.fontColor", "header", "header", theme(1)),
    color("header.background", "header", "header", theme(0)),
    font("items.fontFamily", "items", "items", "Arial"),
    num("items.textSize", "items", "items", 8, 60, 1, "pt", 12),
    color("items.fontColor", "items", "items", theme(1)),
    color("items.background", "items", "items", theme(0)),
    ...background({}),
    ...border({ color: theme(0), radius: 8 }),
    ...shadow({ show: false }),
    ...padding(5),
    ...visualHeader()
  ],
  preview: {
    // The Basic list is taller than the dropdown.
    size: values => (values["data.mode"] === "Basic" ? [240, 188] : [240, 92]),
    build: buildSlicer,
    applyStyles(frame, values) {
      const s = frame.style;
      frame.dataset.mode = values["data.mode"] === "Basic" ? "basic" : "dropdown";
      frame.dataset.header = values["header.show"] ? "on" : "off";
      textVars(s, "header", values, "header", { sizeKey: "textSize", colorKey: "fontColor" });
      s.setProperty("--header-bg", colorOf(values["header.background"]));
      textVars(s, "items", values, "items", { sizeKey: "textSize", colorKey: "fontColor" });
      s.setProperty("--items-bg", colorOf(values["items.background"]));
    }
  },
  pbir: { template: SLICER_TEMPLATE, zBase: 1000 }
};
