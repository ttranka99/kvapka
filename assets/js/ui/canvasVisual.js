// assets/js/ui/canvasVisual.js
//
// Visual mode's layer on a canvas card: the visual drawn with dummy data, the
// way Power BI would draw it. One layer per card, built once (the descriptor's
// sample.build), refilled only when what it shows changed (sample.fill), and
// never hit-testable: the card underneath keeps every click and drag.
//
// DOM, per layer:
//
//   .canvas-visual                 fades in and out; pointer-events none
//     .el-frame                    Power BI px, enlarged to the card by CSS zoom: --vscale
//       .el-mock                   the same mock Customize Elements draws
//         .el-fold[title]          the card's title, inside the visual (not a slicer:
//                                  its title is its header, .sv-title over the svg header)
//         …the type's parts        (visuals/<type>.js sample.build)
//
// The frame is as big as the card's solved box in Power BI px and is zoomed
// by the canvas scale (CSS zoom lays out at the real size, so text and lines
// are redrawn, never a stretched bitmap). A slicer's svg is given its real
// size, w * scale, with the viewBox in Power BI px. The project's element
// styles reach it through the same applyStyles() the mock uses.

import { getVisual } from "../visuals/registry.js";
import { getPage } from "../state/state.js";
import { chartKindOf, slicerModeOf } from "../model/ops.js";
import { seededSample } from "../visuals/sampleData.js";
import { el, part, fold, setText } from "../visuals/previewDom.js";
import { applyStyles } from "../elements/elementPreview.js";

/** True for a type that has a sample hook, so it can have a layer. */
export const hasVisualLayer = type => !!getVisual(type)?.sample;

/** A new, hidden layer for `type` (null for a type without a sample hook). */
export function buildVisualLayer(type) {
  const visual = getVisual(type);
  if (!visual?.sample) return null;
  const root = el("div", "canvas-visual");
  root.setAttribute("aria-hidden", "true");
  const frame = el("div", `el-frame el-frame--${type}`);
  frame.dataset.type = type;
  const mock = el("div", "el-mock");
  mock.dataset.part = "container";
  // A slicer's title is its header (the svg's), so it has no title of its own.
  if (type !== "slicer") mock.appendChild(fold("title", part("div", "el-title", "title")));
  visual.sample.build(mock);
  frame.appendChild(mock);
  root.appendChild(frame);
  root._vz = { type, frame, mock, key: null, scale: null, leaving: false, seed: undefined, kind: undefined };
  // One listener per layer: the fill-in is done when the layer's own span animation ends.
  root.addEventListener("animationend", e => {
    if (e.target === root) root.classList.remove("is-entering");
  });
  return root;
}

/** The node that holds the card's title inside the layer (the inline editor goes here). */
export const visualTitleNode = layer => layer?._vz?.mock.querySelector(layer._vz.type === "slicer" ? ".sv-title" : ".el-title") || null;

/**
 * Draws `layer` for one card. spec: { id, userSample, title, placeholder,
 * styles, w, h, scale, minHeight, epoch, locale, mode?, kind? }.
 *   w, h        the solved box in Power BI px
 *   scale       the canvas scale (drawn px per Power BI px)
 *   title       the text shown as the visual's title; placeholder: it is the auto name
 *   styles      the type's element styles (Customize Elements), or null
 *   minHeight   the type's minimum height (not read: a slicer is drawn by its
 *               mode, slicerModeOf(), not by how tall its card is)
 *   epoch       bumped when styles or theme colors change, so the layer redraws
 * A chart's kind (props.chartType) reaches its fill() as ctx.kind.
 * Does nothing if nothing it shows changed, except the scale, which is one
 * variable. Returns true if it redrew.
 */
export function syncVisualLayer(layer, spec) {
  const vz = layer._vz;
  const visual = vz && getVisual(vz.type);
  if (!visual) return false;
  if (vz.scale !== spec.scale) {
    const first = vz.scale === null;
    vz.scale = spec.scale;
    vz.frame.style.setProperty("--vscale", String(spec.scale));
    // Only the size: no refill.
    if (!first) visual.sample.rescale?.(vz.mock, spec.scale);
  }
  const sample = seededSample(vz.type, spec.id, spec.userSample);
  const w = Math.round(spec.w);
  const h = Math.round(spec.h);
  // A slicer draws as its own kind, a dropdown box or a header + list (V-D7).
  // A caller with no page element (the Customize Elements board) passes its
  // own mode and kind; a null mode lets the style's data.mode decide.
  const mode = "mode" in spec ? spec.mode : vz.type === "slicer" ? slicerModeOf(getPage(), spec.id) : null;
  // A chart draws as its own kind (bars, pie, table…); a missing one is a line.
  const kind = "kind" in spec ? spec.kind : chartKindOf(getPage(), spec.id);
  const key = [spec.epoch, spec.locale, w, h, mode, kind, spec.title, spec.placeholder, JSON.stringify(sample)].join("\x01");
  if (vz.key === key) return false;
  vz.key = key;

  const styles = spec.styles || {};
  applyStyles(vz.frame, vz.type, styles);
  // applyStyles sizes the frame as the mock; the canvas wants the solved box.
  vz.frame.style.setProperty("--w", `${w}px`);
  vz.frame.style.setProperty("--h", `${h}px`);

  // The title is the visual's own: on when it was typed, or when the style shows one.
  // A slicer's title is its header: the typed title, else the seeded field name.
  const titleOn = !spec.placeholder || styles["title.show"] === true;
  const title = visualTitleNode(layer);
  if (vz.type !== "slicer") {
    vz.frame.dataset.title = titleOn ? "on" : "off";
    setText(title, spec.title);
    title.classList.toggle("is-placeholder", !!spec.placeholder);
  }

  visual.sample.fill(vz.mock, sample, styles, {
    w, h, mode, kind, scale: spec.scale, title: vz.type === "slicer" && !spec.placeholder ? spec.title : ""
  });

  // Shuffle data changed this card's seed: its data fills in again. The first
  // sync only records the seed (the layer's show animates itself).
  const seed = spec.userSample?.seed || 0;
  const reseeded = vz.seed !== undefined && vz.seed !== seed;
  vz.seed = seed;
  // A new kind is new nodes: they fill in rather than jump (rule 21).
  const rekinded = vz.kind !== undefined && vz.kind !== kind;
  vz.kind = kind;
  if ((reseeded || rekinded) && layer.classList.contains("is-shown") && !vz.leaving) enterVisualLayer(layer, 0);
  return true;
}

// The fill-in is one class: the CSS animates transform, opacity and a clip only.
// Not under reduced motion (an instant fill).
const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const ENTER_STEP = 25;          // ms of wave per card in reading order
const ENTER_CAP = 250;

/** Plays the data fill-in on one layer; `order` is its place in the wave (0 = first). */
export function enterVisualLayer(layer, order = 0) {
  if (reducedMotion()) return;
  layer.style.setProperty("--enter-delay", `${Math.min(order * ENTER_STEP, ENTER_CAP)}ms`);
  layer.classList.remove("is-entering");
  void layer.offsetWidth;       // so a second fill restarts the animation
  layer.classList.add("is-entering");
}

/**
 * Fades the layer in (after one reflow, so the start state lands first). With
 * `order` (its place among the layers shown together) the data fills in too;
 * a layer shown again while it was leaving does not.
 */
export function showVisualLayer(layer, order) {
  layer._vz.leaving = false;
  void layer.offsetWidth;
  layer.classList.add("is-shown");
  if (typeof order === "number") enterVisualLayer(layer, order);
}

/** Starts the fade out; the caller removes the layer once it has run. */
export function hideVisualLayer(layer) {
  layer._vz.leaving = true;
  layer.classList.remove("is-shown", "is-entering");
}
