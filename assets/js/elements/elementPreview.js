// assets/js/elements/elementPreview.js
//
// The live mock of one element type in Customize Elements, plus the guides
// that explain an edit while it happens.
//
// A mock is built once (per type, per mode) and then only restyled.
// applyStyles() writes CSS custom properties onto its frame, so a slider drag
// never rebuilds the DOM. Sizes are Power BI's own (px for boxes, pt for
// text), so the mock at 100 % matches the visual at 100 %.
//
// DOM, per mock:
//
//   .el-frame                    the visual's box; carries every variable
//     .el-mock                   border, background, radius, shadow, padding
//       …the type's parts        each [data-part] is highlightable
//     .el-guide--…               radius arcs, padding bands, shadow outline
//     .el-tag                    the value being set, next to what it sets
//
// Guides sit outside .el-mock so its rounded, clipped box can't cut them off.

import { shadowCss, shadowDirection, PAGE_TYPE } from "./elementStyleModel.js";
import { pageBackgroundCss } from "./pageStyle.js";
import { CANVAS_WIDTH, CANVAS_HEIGHT } from "../state/state.js";
import { getVisual } from "../visuals/registry.js";
import { el, chrome, colorOf, fill, textVars, inSpans } from "../visuals/previewDom.js";
import { t } from "../i18n/i18n.js";

/** The mock's frame size in Power BI px; null for an unknown type. */
export function frameSize(type, values) {
  if (type === PAGE_TYPE) return pageSize();
  const visual = getVisual(type);
  return visual ? visual.preview.size(values) : null;
}

/** A fresh mock frame for `type`. Style it with applyStyles().
 *  inline: built from spans, for a mock that sits inside a <button>. */
export function buildFrame(type, { inline = false } = {}) {
  return inline ? inSpans(() => buildFrameNow(type)) : buildFrameNow(type);
}

function buildFrameNow(type) {
  if (type === PAGE_TYPE) return buildPageFrame();
  const visual = getVisual(type);
  if (!visual) return el("div", "el-frame");
  const frame = el("div", `el-frame el-frame--${type}`);
  frame.dataset.type = type;

  const mock = el("div", "el-mock");
  mock.dataset.part = "container";
  visual.preview.build(mock);
  mock.appendChild(chrome());
  frame.appendChild(mock);

  // Guides, drawn while the value they explain is being set.
  const radius = el("div", "el-guide el-guide--radius");
  ["tl", "tr", "bl", "br"].forEach(c => radius.appendChild(el("span", `el-guide__corner el-guide__corner--${c}`)));
  frame.appendChild(radius);

  const padding = el("div", "el-guide el-guide--padding");
  ["top", "right", "bottom", "left"].forEach(side => padding.appendChild(el("span", `el-guide__band el-guide__band--${side}`)));
  frame.appendChild(padding);

  frame.appendChild(el("div", "el-guide el-guide--shadow"));
  frame.appendChild(el("div", "el-guide el-guide--border"));

  const ruler = el("div", "el-guide el-guide--ruler");
  ruler.appendChild(el("span", "el-guide__rule el-guide__rule--top"));
  ruler.appendChild(el("span", "el-guide__rule el-guide__rule--bottom"));
  frame.appendChild(ruler);

  frame.appendChild(el("div", "el-tag"));
  return frame;
}

/**
 * Writes one type's values onto a mock frame. Only custom properties and
 * data attributes, so it is safe on every slider frame.
 */
export function applyStyles(frame, type, values) {
  if (type === PAGE_TYPE) {
    const [w, h] = pageSize();
    frame.style.setProperty("--w", `${w}px`);
    frame.style.setProperty("--h", `${h}px`);
    frame.style.setProperty("--bg", pageBackgroundCss(values));
    return;
  }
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

// --- The page ---------------------------------------------------------------
//
// An empty page at the active template's aspect ratio, filled with the
// background, with a few ghost visuals so the contrast shows. Not at Power BI
// px (a 1920 page would not fit): the long side is PAGE_LONG_SIDE.

const PAGE_LONG_SIDE = 560;

function pageSize() {
  const w = CANVAS_WIDTH || 1920;
  const h = CANVAS_HEIGHT || 1080;
  const k = PAGE_LONG_SIDE / Math.max(w, h);
  return [Math.round(w * k), Math.round(h * k)];
}

function buildPageFrame() {
  const frame = el("div", "el-frame el-frame--page");
  frame.dataset.type = PAGE_TYPE;
  const mock = el("div", "el-mock el-page");
  mock.dataset.part = "page";
  // Slicers along the top, a KPI row, two charts: the usual page.
  ["slicer", "slicer", "slicer", "kpi", "kpi", "kpi", "chart", "chart"].forEach(kind => {
    mock.appendChild(el("span", `el-page__ghost el-page__ghost--${kind}`));
  });
  frame.appendChild(mock);
  frame.appendChild(el("div", "el-tag"));
  return frame;
}

// --- Guides -----------------------------------------------------------------
//
// Which guide explains which field, and where its tag goes. Fields not
// listed pulse their part instead.

function guideFor(key) {
  if (key === "border.radius") return "radius";
  if (key.startsWith("padding.")) return "padding";
  if (key.startsWith("dropShadow.")) return "shadow";
  if (key.startsWith("border.")) return "border";
  if (/\.(fontSize|textSize)$/.test(key)) return "ruler";
  return null;
}

const GUIDE_CLASSES = ["show-radius", "show-padding", "show-shadow", "show-border", "show-ruler"];
const GUIDE_LINGER_MS = 900;
const timers = new WeakMap();

function placeTag(frame, text, x, y) {
  const tag = frame.querySelector(".el-tag");
  tag.textContent = text;
  tag.style.left = `${x}px`;
  tag.style.top = `${y}px`;
}

// A part's box in the frame's own (unzoomed) px.
function boxIn(frame, node) {
  const f = frame.getBoundingClientRect();
  const r = node.getBoundingClientRect();
  const zoom = f.width / frame.offsetWidth || 1;
  return {
    left: (r.left - f.left) / zoom,
    top: (r.top - f.top) / zoom,
    width: r.width / zoom,
    height: r.height / zoom
  };
}

/**
 * Explains the change just made to `key`: draws its guide with the value on a
 * tag, or pulses the part. Stays briefly after the last call.
 */
export function showGuide(frame, field, values, part) {
  const guide = guideFor(field.key);
  const [w, h] = frameSize(frame.dataset.type, values) || [0, 0];
  const value = values[field.key];

  frame.classList.remove(...GUIDE_CLASSES.filter(c => c !== `show-${guide}`));

  if (guide) {
    frame.classList.add(`show-${guide}`, "show-tag");
    if (guide === "radius") {
      placeTag(frame, t("elements.tag.radius", { value }), w - 4, h + 10);
    } else if (guide === "padding") {
      placeTag(frame, t("elements.tag.padding", { value }), w / 2, -26);
    } else if (guide === "shadow") {
      placeTag(frame, field.kind === "number" ? `${value} %` : t("elements.tag.shadow"), w / 2, h + 12);
    } else if (guide === "border") {
      placeTag(frame, field.key === "border.width" ? t("elements.tag.width", { value }) : t("elements.tag.border"), w / 2, -26);
    } else if (guide === "ruler") {
      const target = frame.querySelector(`[data-part="${part}"]`);
      if (target && target.offsetParent !== null) {
        const box = boxIn(frame, target);
        const ruler = frame.querySelector(".el-guide--ruler");
        ruler.style.top = `${box.top}px`;
        ruler.style.height = `${box.height}px`;
        placeTag(frame, t("elements.tag.size", { value }), w + 8, box.top + box.height / 2 - 10);
        frame.classList.add("tag-side");
      }
    }
    if (guide !== "ruler") frame.classList.remove("tag-side");
  } else {
    frame.classList.remove("show-tag");
    pulse(frame, part);
  }

  clearTimeout(timers.get(frame));
  timers.set(frame, setTimeout(() => hideGuides(frame), GUIDE_LINGER_MS));
}

export function hideGuides(frame) {
  frame.classList.remove(...GUIDE_CLASSES, "show-tag");
}

/** A soft ring on the part that just changed (motion.js R7). */
export function pulse(frame, part) {
  const target = part === "container" || part === "border" || part === "shadow" || part === "padding"
    ? frame.querySelector(".el-mock")
    : frame.querySelector(`[data-part="${part}"]`);
  if (!target) return;
  target.classList.remove("el-pulse");
  void target.offsetWidth;          // restart the animation
  target.classList.add("el-pulse");
}
