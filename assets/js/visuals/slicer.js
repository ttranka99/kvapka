// assets/js/visuals/slicer.js — the slicer descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { SLICER_TEMPLATE } from "../export/visualTemplates.js";
import { theme, num, bool, color, font, choice, background, border, shadow, padding, visualHeader } from "./styleFields.js";
import { el, part, fold, svg, CHEVRON, ERASER, textVars, colorOf, setText } from "./previewDom.js";

// The slicer's drawing, shared by the Customize Elements mock and the canvas
// in visual mode (ui/canvasVisual.js): the header, a dropdown and a list.
function buildSlicerBody(host) {
  // Power BI's header: the field name, and the eraser (clear selections) at the far right.
  const header = part("div", "el-slicer__header", "header");
  header.appendChild(el("span", "el-slicer__name"));
  header.appendChild(svg(ERASER));
  host.appendChild(fold("header", header));

  const items = part("div", "el-slicer__items", "items");
  const dropdown = el("div", "el-dropdown");
  dropdown.appendChild(el("span", "el-dropdown__text"));
  dropdown.appendChild(svg(CHEVRON));
  items.appendChild(dropdown);
  items.appendChild(el("div", "el-list"));
  host.appendChild(items);
}

// sample: { header, items, selected, dropdown? }. The dropdown shows the
// selected item unless the sample names its own text ("All", as Power BI
// draws a slicer with nothing selected).
// ctx.mode (visual mode): the slicer's own kind, "dropdown" or "list"
// (model/ops.js slicerModeOf). It wins over the style's data.mode, so each
// card is drawn as what it exports as. The mock passes no ctx.
function fillSlicer(host, sample, styles, ctx) {
  setText(host.querySelector(".el-slicer__name"), sample.header);
  setText(host.querySelector(".el-dropdown__text"), sample.dropdown ?? sample.items[sample.selected] ?? "");
  const list = host.querySelector(".el-list");
  // Rows are built only when the number of items changes.
  if (list.children.length !== sample.items.length) {
    list.replaceChildren(...sample.items.map(() => {
      const row = el("div", "el-list__item");
      row.appendChild(el("span", "el-list__box"));
      row.appendChild(el("span", "el-list__text"));
      return row;
    }));
  }
  sample.items.forEach((text, i) => {
    const row = list.children[i];
    row.classList.toggle("is-checked", i === sample.selected);
    // The fill-in animation staggers the rows by this (visual mode, at most 8).
    row.style.setProperty("--i", String(Math.min(i, 7)));
    setText(row.lastElementChild, text);
  });
  const frame = host.parentNode;
  if (ctx && ctx.mode && frame) frame.dataset.mode = ctx.mode === "list" ? "basic" : "dropdown";
}

function buildSlicer(mock) {
  buildSlicerBody(mock);
  fillSlicer(mock, {
    header: t("elements.sample.slicerHeader"),
    items: ["europe", "americas", "asia", "africa"].map(key => t(`elements.sample.${key}`)),
    selected: 0,
    dropdown: t("elements.sample.all")
  });
}

export const slicer = {
  id: "slicer",
  labelKey: "elements.type.slicer",
  family: "filter",
  category: "filters",
  keywords: ["filter", "slicer", "filtr", "průřez", "výběr"],
  // One library item each (ui/palette.js). The id is stored as
  // props.slicerMode (decision V-D7): a dropdown is one row, a list can span.
  variants: [
    { id: "dropdown", labelKey: "library.slicer.dropdown", icon: "slicer", keywords: ["dropdown", "rozbalovací"] },
    { id: "list", labelKey: "library.slicer.list", icon: "slicer-list", keywords: ["list", "basic", "seznam"] }
  ],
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
  // Visual mode draws the slicer with dummy data (see registry.js, "sample").
  sample: {
    defaults: () => ({
      header: t("visual.sample.header"),
      items: t("visual.sample.items").split(","),
      // Nothing selected: the box reads "All" and no row is ticked.
      selected: -1,
      dropdown: t("elements.sample.all")
    }),
    build: buildSlicerBody,
    fill: fillSlicer
  },
  pbir: { template: SLICER_TEMPLATE, zBase: 1000 }
};
