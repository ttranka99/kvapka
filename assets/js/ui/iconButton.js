// assets/js/ui/iconButton.js
//
// A button that shows only an icon. Its label is both the tooltip and the
// accessible name, so a caller can't give it one and forget the other.

import { icon } from "./icon.js";

/** Sets both the tooltip and the accessible name of an icon-only button. */
export function setLabel(button, label) {
  button.title = label;
  button.setAttribute("aria-label", label);
}

/**
 * @param {object} options
 * @param {string} [options.icon]      sprite icon name (see ui/icon.js)
 * @param {string} [options.html]      ready icon markup, instead of `icon`
 * @param {string} options.label       tooltip and accessible name
 * @param {string} [options.className]
 */
export function iconButton({ icon: name, html, label, className }) {
  const button = document.createElement("button");
  button.type = "button";
  if (className) button.className = className;
  button.innerHTML = html ?? icon(name);
  setLabel(button, label);
  return button;
}
