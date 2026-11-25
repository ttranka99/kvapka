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

export function shadow(d) {
  return [
    bool("dropShadow.show", "shadow", "shadow", d.show),
    color("dropShadow.color", "shadow", "shadow", d.color ?? hex("#000000")),
    num("dropShadow.transparency", "shadow", "shadow", 0, 100, 1, "%", d.transparency ?? 70),
    choice("dropShadow.preset", "shadow", "shadow", SHADOW_PRESETS, d.preset ?? "BottomRight"),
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
