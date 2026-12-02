// assets/js/ui/iconButton.js
//
// A button that shows only an icon. Its label is both the tooltip and the
// accessible name, so a caller can't give it one and forget the other.

import { icon } from "./icon.js";
import { reducedMotion } from "./motion.js";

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
/**
 * A lock button (the card's and the action bar's, both `.icon-btn`) shows
 * the current state and swaps to a preview of the click on hover (unlocked
 * shows the lock icon, locked the unlock icon). Both icons are always in the
 * DOM and toggled by CSS (.icon-btn:hover). Returns whether the state
 * flipped, which is when a cursor still on the button after the click needs
 * its hover preview suppressed (`.suppress-hover`).
 */
export function syncLockButton(btn, locked, title) {
  setLabel(btn, title);
  btn.setAttribute("aria-pressed", String(locked));
  if (btn._locked === locked) return false;
  const flipped = btn._locked !== undefined;   // a change, not the first draw
  btn._locked = locked;
  btn.classList.toggle("is-on", locked);
  btn.innerHTML = locked
    ? `<span class="icon-default">${icon("lock")}</span><span class="icon-hover">${icon("unlock")}</span>`
    : `<span class="icon-default">${icon("unlock")}</span><span class="icon-hover">${icon("lock")}</span>`;
  // The new icon turns in and the button pulses once (style.css .is-swapped).
  if (flipped && !reducedMotion()) {
    btn.classList.remove("is-swapped");
    void btn.offsetWidth;   // restart the animation on a quick second flip
    btn.classList.add("is-swapped");
    const done = e => {
      if (e.target !== btn) return;
      btn.classList.remove("is-swapped");
      btn.removeEventListener("animationend", done);
    };
    btn.addEventListener("animationend", done);
  }
  return true;
}

export function iconButton({ icon: name, html, label, className }) {
  const button = document.createElement("button");
  button.type = "button";
  if (className) button.className = className;
  button.innerHTML = html ?? icon(name);
  setLabel(button, label);
  return button;
}
