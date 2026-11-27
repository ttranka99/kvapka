// assets/js/visuals/slicer.js — the slicer descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { SLICER_TEMPLATE } from "../export/visualTemplates.js";
import { theme, num, bool, color, font, choice, background, border, shadow, padding, visualHeader } from "./styleFields.js";
import { part, textVars, colorOf, setText } from "./previewDom.js";
import { createSlicerSvg, drawSlicerSvg } from "./slicerSvg.js";

// The slicer's drawing, shared by the Customize Elements mock and the canvas
// in visual mode (ui/canvasVisual.js): one vector <svg> (visuals/slicerSvg.js)
// holding the header, a dropdown box and a list. Its title IS its header.
//
// The only HTML is .sv-title: an invisible box over the header text, so the
// inline title editor (renderLayout.js) has a text node to type into.
function buildSlicerBody(host) {
  host.appendChild(createSlicerSvg());
  host.appendChild(part("div", "sv-title", "header"));
}

// The svg's box: the frame minus its border and padding, in Power BI px.
function contentBox(styles, w, h) {
  const bw = styles["border.show"] ? Number(styles["border.width"]) || 0 : 0;
  const p = side => Number(styles[`padding.${side}`]) || 0;
  return { x: bw + p("left"), y: bw + p("top"), w: Math.max(1, w - 2 * bw - p("left") - p("right")), h: Math.max(1, h - 2 * bw - p("top") - p("bottom")) };
}

function draw(host, styles, w, h, extra) {
  const svg = host.querySelector(".el-slicer-svg");
  const box = contentBox(styles, w, h);
  const hb = drawSlicerSvg(svg, { w: box.w, h: box.h, styles, ...extra });
  // The title box sits over the header text.
  const title = host.querySelector(".sv-title");
  const s = title.style;
  s.setProperty("left", `${box.x + hb.x}px`);
  s.setProperty("top", `${box.y + hb.y}px`);
  s.setProperty("width", `${hb.w}px`);
  s.setProperty("height", `${hb.h}px`);
}

// sample: { header, items, selected, dropdown? }. The dropdown reads "All" (as
// Power BI draws a slicer with nothing selected) unless the sample names its own text.
// ctx.mode (visual mode): the slicer's own kind, "dropdown" or "list"
// (model/ops.js slicerModeOf). It wins over the style's data.mode, so each
// card is drawn as what it exports as. ctx.title is the typed title (it is
// the header), else the sample's field name. The mock passes no ctx.
function fillSlicer(host, sample, styles, ctx = {}) {
  const header = ctx.title || sample.header;
  const mode = ctx.mode ? (ctx.mode === "list" ? "list" : "dropdown") : (styles["data.mode"] === "Basic" ? "list" : "dropdown");
  setText(host.querySelector(".sv-title"), header);
  const frame = host.parentNode;
  if (frame) frame.dataset.mode = mode === "list" ? "basic" : "dropdown";
  draw(host, styles, ctx.w || 240, ctx.h || 92, {
    mode, header, headerShow: !!ctx.title || styles["header.show"] !== false,
    items: sample.items, selected: sample.selected,
    all: sample.dropdown ?? sample.items[sample.selected] ?? "",
    scale: ctx.scale
  });
}

// A zoom change redraws nothing but the svg's real size.
function rescaleSlicer(host, scale) {
  const svg = host.querySelector(".el-slicer-svg");
  if (svg) drawSlicerSvg(svg, { scale });
}

function buildSlicer(mock) {
  buildSlicerBody(mock);
  // The mock keeps its sample, so a restyle redraws without being handed one.
  mock._sample = {
    header: t("elements.sample.slicerHeader"),
    items: ["europe", "americas", "asia", "africa"].map(key => t(`elements.sample.${key}`)),
    selected: 0,
    dropdown: t("elements.sample.all")
  };
  fillSlicer(mock, mock._sample, {}, {});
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
      const [w, h] = slicer.preview.size(values);
      const mock = frame.querySelector(".el-mock");
      if (mock?._sample) fillSlicer(mock, mock._sample, values, { w, h });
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
    fill: fillSlicer,
    rescale: rescaleSlicer
  },
  pbir: { template: SLICER_TEMPLATE, zBase: 1000 }
};
