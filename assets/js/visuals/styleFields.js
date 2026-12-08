// assets/js/visuals/styleFields.js
//
// Field builders shared by the visual descriptors (visuals/*.js). They live
// here, not in elements/elementStyleModel.js, so a descriptor never imports
// the model that is built from the descriptors.
//
// part  — the preview region the field changes; hovering either side
//         highlights the other.
// group — the collapsible group in the controls pane.

export const SHADOW_PRESETS = ["TopLeft", "Top", "TopRight", "Left", "Center", "Right", "BottomLeft", "Bottom", "BottomRight"];

export const theme = (id, percent = 0) => ({ mode: "theme", id, percent });
export const hex = value => ({ mode: "hex", hex: value });

export const num = (key, group, part, min, max, step, unit, def) => ({ key, group, part, kind: "number", min, max, step, unit, default: def });
export const bool = (key, group, part, def) => ({ key, group, part, kind: "bool", default: def });
export const color = (key, group, part, def) => ({ key, group, part, kind: "color", default: def });
export const font = (key, group, part, def) => ({ key, group, part, kind: "font", default: def });
export const choice = (key, group, part, options, def) => ({ key, group, part, kind: "enum", options, default: def });

export function background(d) {
  return [
    bool("background.show", "background", "container", true),
    color("background.color", "background", "container", d.color ?? theme(0)),
    num("background.transparency", "background", "container", 0, 100, 1, "%", 0)
  ];
}

export function border(d) {
  return [
    bool("border.show", "border", "border", true),
    color("border.color", "border", "border", d.color),
    num("border.width", "border", "border", 1, 10, 1, "px", 1),
    num("border.radius", "border", "border", 0, 40, 1, "px", d.radius)
  ];
}

// Every visual has the same default shadow: centred, the theme background 30 %
// darker (DROP_SHADOW in export/visualTemplates.js).
export function shadow() {
  return [
    bool("dropShadow.show", "shadow", "shadow", true),
    color("dropShadow.color", "shadow", "shadow", theme(0, -0.3)),
    num("dropShadow.transparency", "shadow", "shadow", 0, 100, 1, "%", 70),
    choice("dropShadow.preset", "shadow", "shadow", SHADOW_PRESETS, "Center"),
    choice("dropShadow.position", "shadow", "shadow", ["Outer", "Inner"], "Outer")
  ];
}

export function padding(value) {
  return ["top", "right", "bottom", "left"].map(side =>
    num(`padding.${side}`, "padding", "padding", 0, 40, 1, "px", value));
}

export function title(d) {
  return [
    bool("title.show", "title", "title", d.show),
    font("title.fontFamily", "title", "title", d.fontFamily ?? "Segoe UI"),
    num("title.fontSize", "title", "title", 8, 60, 1, "pt", d.fontSize),
    bool("title.bold", "title", "title", false),
    bool("title.italic", "title", "title", false),
    color("title.fontColor", "title", "title", theme(1)),
    choice("title.alignment", "title", "title", ["left", "center", "right"], "left")
  ];
}

export const visualHeader = () => [bool("visualHeader.show", "behaviour", "chrome", true)];

// --- Chart kinds (their own settings, see chart.js variants) -------------
// Names and enums are Power BI's (reportThemeSchema-2.159.json). Defaults are
// what the canvas draws; the export writes a kind's object only once a field
// of it was set for that kind (elements/elementStyleModel.js setKeysOf), so a
// default that differs from Power BI's own is never forced on a report.

export const LEGEND_POSITIONS = ["Top", "Bottom", "Left", "Right"];
export const LABEL_STYLES = ["Category", "Data", "Percent of total", "Both", "Category, percent of total",
  "Data value, percent of total", "Category, data value, percent of total"];

export const legend = () => [
  bool("legend.show", "legend", "legend", true),
  choice("legend.position", "legend", "legend", LEGEND_POSITIONS, "Top")
];

export const axes = () => [
  bool("categoryAxis.show", "axes", "xaxis", true),
  bool("valueAxis.show", "axes", "yaxis", true),
  bool("valueAxis.gridlineShow", "axes", "grid", true)
];

export const dataLabels = () => [
  bool("labels.show", "labels", "labels", false),
  color("labels.color", "labels", "labels", theme(1)),
  num("labels.fontSize", "labels", "labels", 8, 60, 1, "pt", 9)
];

export const lineStyles = () => [
  num("lineStyles.strokeWidth", "lines", "plot", 1, 10, 1, "px", 3),
  bool("lineStyles.showMarker", "lines", "plot", false)
];

export const detailLabels = () => [
  bool("labels.show", "labels", "labels", true),
  choice("labels.labelStyle", "labels", "labels", LABEL_STYLES, "Category")
];

export const donutSlices = () => [num("slices.innerRadiusRatio", "slices", "plot", 10, 90, 5, "%", 60)];

export const tableStyle = () => [
  bool("grid.gridHorizontal", "grid", "grid", true),
  bool("grid.gridVertical", "grid", "grid", false),
  color("columnHeaders.fontColor", "headers", "header", theme(1)),
  color("columnHeaders.backColor", "headers", "header", theme(0)),
  color("values.fontColorPrimary", "values", "rows", theme(1)),
  color("values.backColorPrimary", "values", "rows", theme(0))
];
