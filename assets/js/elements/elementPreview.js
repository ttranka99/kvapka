// assets/js/elements/elementPreview.js
//
// Styles a visual's drawing: the frame the Studio canvas (visual mode) and the
// Customize Elements board both draw (ui/canvasVisual.js). applyStyles()
// writes CSS custom properties and data attributes onto the frame, so a
// slider drag never rebuilds the DOM. Sizes are Power BI's own (px for boxes,
// pt for text).
//
// DOM, per frame:
//
//   .el-frame                    the visual's box; carries every variable
//     .el-mock                   border, background, radius, shadow, padding
//       …the type's parts        each [data-part] is highlightable

import { shadowCss, shadowDirection } from "./elementStyleModel.js";
import { getVisual } from "../visuals/registry.js";
import { colorOf, fill, textVars } from "../visuals/previewDom.js";

/**
 * Writes one type's values onto a mock frame. Only custom properties and
 * data attributes, so it is safe on every slider frame.
 */
export function applyStyles(frame, type, values) {
  const visual = getVisual(type);
  if (!visual) return;
  const s = frame.style;
  const [w, h] = visual.preview.size(values);
  s.setProperty("--w", `${w}px`);
  s.setProperty("--h", `${h}px`);

  s.setProperty("--bg", fill(values["background.show"], values["background.color"], values["background.transparency"]));
  const bw = values["border.show"] ? values["border.width"] : 0;
  s.setProperty("--bw", `${bw}px`);
  s.setProperty("--bc", colorOf(values["border.color"]));
  s.setProperty("--r", `${values["border.radius"]}px`);
  s.setProperty("--shadow", shadowCss(values));
  const [dx, dy] = shadowDirection(values["dropShadow.preset"]);
  s.setProperty("--sdx", `${dx * 5}px`);
  s.setProperty("--sdy", `${dy * 5}px`);
  ["top", "right", "bottom", "left"].forEach(side => {
    s.setProperty(`--p${side[0]}`, `${values[`padding.${side}`]}px`);
  });

  frame.dataset.shadow = values["dropShadow.show"] ? (values["dropShadow.position"] === "Inner" ? "inner" : "outer") : "off";
  frame.dataset.chrome = values["visualHeader.show"] ? "on" : "off";
  frame.dataset.tooltip = values["visualTooltip.show"] === false ? "off" : "on";

  if ("title.show" in values) {
    frame.dataset.title = values["title.show"] ? "on" : "off";
    textVars(s, "title", values, "title", { colorKey: "fontColor" });
    s.setProperty("--title-style", values["title.italic"] ? "italic" : "normal");
    s.setProperty("--title-align", values["title.alignment"]);
  }

  visual.preview.applyStyles(frame, values);
}
