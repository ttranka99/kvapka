// assets/js/elements/pageStyle.js
//
// The report page's background on the canvas. The colour lives in the
// project's element styles under "page" (elementStyleModel.js PAGE_FIELDS)
// and is written as --page-bg on <html>; #canvas paints
// var(--page-bg, #F8F8F8).
//
// Only the saved styles reach the canvas. The draft in Customize Elements
// tints its own preview, and the canvas follows on Save & Apply, like every
// other element style.

import { PAGE_TYPE, resolveColor, rgba } from "./elementStyleModel.js";
import { getElementStyles, onStylesChange, setProjectFields } from "./elementStyles.js";

/** The page's values as a CSS colour, transparency included. */
export function pageBackgroundCss(values) {
  const alpha = 1 - (values["background.transparency"] ?? 0) / 100;
  return rgba(resolveColor(values["background.color"]), alpha);
}

/** Paints the page background from a whole style set. */
export function applyPageStyle(styles) {
  const values = styles?.[PAGE_TYPE];
  if (!values) return;
  document.documentElement.style.setProperty("--page-bg", pageBackgroundCss(values));
}

/**
 * The one setter for the page background from outside the section: a future
 * Power BI theme upload calls this. `color` is a colour value
 * ({ mode: "hex", hex } or { mode: "theme", id, percent }); a bad one is
 * repaired. It becomes the project's style, so the canvas, the export and the
 * project file all agree.
 */
export function setPageBackground(color, transparency) {
  const entries = [["background.color", color]];
  if (transparency !== undefined) entries.push(["background.transparency", transparency]);
  return setProjectFields(PAGE_TYPE, entries);
}

/** Paints the current background and follows every saved change. Once, on boot. */
export function initPageStyle() {
  applyPageStyle(getElementStyles());
  onStylesChange(info => {
    if (info.saved || info.replaced) applyPageStyle(getElementStyles());
  });
  // A company theme changes what a theme-colored background resolves to.
  document.addEventListener("kvapka:theme-palette", () => applyPageStyle(getElementStyles()));
}
