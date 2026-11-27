// assets/js/visuals/previewDom.js
//
// DOM and CSS-variable helpers the descriptors' preview builders share.

import { FONTS, resolveColor, rgba } from "./palette.js";

// What a "div" is made as. A mock inside a <button> is built with spans, since
// a button may hold only phrasing content (see inSpans).
let blockTag = "div";

/** Runs `build` with every "div" made as a "span" (the CSS gives the mock's
 *  parts their own display, so they lay out the same). */
export function inSpans(build) {
  blockTag = "span";
  try {
    return build();
  } finally {
    blockTag = "div";
  }
}

export const el = (tag, className, text) => {
  const node = document.createElement(tag === "div" ? blockTag : tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
};

export const part = (tag, className, name, text) => {
  const node = el(tag, `el-part ${className}`, text);
  node.dataset.part = name;
  return node;
};

// A part that can be switched off sits in a fold, so the rest of the mock
// slides up instead of jumping. data-fold names the switch (see CSS).
export const fold = (name, node) => {
  const outer = el("div", "el-fold");
  outer.dataset.fold = name;
  const inner = el("div", "el-fold__inner");
  inner.appendChild(node);
  outer.appendChild(inner);
  return outer;
};

/** Sets a node's text only if it differs, so a refill of the same text is free. */
export function setText(node, text) {
  if (node && node.textContent !== text) node.textContent = text;
}

/** An SVG element with attributes (the canvas drawings build theirs this way, no markup parsing). */
export function svgEl(tag, attrs = {}, className) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (className) node.setAttribute("class", className);
  return node;
}

export const svg = markup => {
  const wrap = document.createElement("span");
  wrap.innerHTML = markup;
  return wrap.firstElementChild;
};

export const CHEVRON = '<svg class="el-chevron" viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5l3 3 3-3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Power BI's visual header: the icons shown over a visual on hover.
export function chrome() {
  const node = part("div", "el-chrome", "chrome");
  node.innerHTML =
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v7M5 7l3 3 3-3M4 13h8" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
    '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6V3h3M13 6V3h-3M3 10v3h3M13 10v3h-3" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>' +
    '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="8" r="1.1" fill="currentColor"/><circle cx="8" cy="8" r="1.1" fill="currentColor"/><circle cx="12" cy="8" r="1.1" fill="currentColor"/></svg>';
  return node;
}

export const colorOf = value => resolveColor(value);

export function fill(show, color, transparency = 0) {
  return show ? rgba(colorOf(color), 1 - transparency / 100) : "transparent";
}

export function textVars(style, prefix, values, key, { sizeKey = "fontSize", colorKey = "color" } = {}) {
  style.setProperty(`--${prefix}-font`, FONTS[values[`${key}.fontFamily`]] || "inherit");
  style.setProperty(`--${prefix}-size`, `${values[`${key}.${sizeKey}`]}pt`);
  style.setProperty(`--${prefix}-color`, colorOf(values[`${key}.${colorKey}`]));
  const bold = values[`${key}.bold`];
  if (bold !== undefined) style.setProperty(`--${prefix}-weight`, bold ? "700" : "400");
}
