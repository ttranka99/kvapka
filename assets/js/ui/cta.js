// assets/js/ui/cta.js
//
// The action button (Export), after the liquid-glass Action Button's hover,
// press and success, on the one pink pill: the icon leans 3px on hover, the
// press is the shared jelly, and a success swaps the icon for a check that
// pops and draws in, then the icon pops back. The label and the button's size
// never change. Styled in style.css (ACTION BUTTON).

import { reducedMotion, durationMs } from "./motion.js";

const CHECK = '<svg class="cta__check" aria-hidden="true"><use href="#i-check"/></svg>';
const HOLD_MS = 1600;   // how long a success reads before the button returns

/** Turns `button` (a .btn-primary: an <svg> icon, then its label <span>)
 *  into an action button; the icon is wrapped so a success can swap it. */
export function makeCta(button) {
  const svg = button.querySelector(":scope > svg");
  button.querySelector(":scope > span")?.classList.add("cta__label");
  if (!svg) return;
  button.classList.add("cta");
  const mark = document.createElement("span");
  mark.className = "cta__icon";
  mark.setAttribute("aria-hidden", "true");
  svg.replaceWith(mark);
  mark.appendChild(svg);
  button._ctaIcon = mark.innerHTML;
}

// Swaps the icon box's content and replays its pop-in.
function swapIcon(mark, html) {
  mark.innerHTML = html;
  mark.classList.remove("is-in");
  void mark.offsetWidth;
  mark.classList.add("is-in");
}

/** Plays the success on `button` (a makeCta one): the icon becomes a check
 *  for a moment, then the button's own icon returns. */
export function ctaSuccess(button) {
  const mark = button.querySelector(".cta__icon");
  if (!mark || button.classList.contains("is-success")) return;
  if (reducedMotion()) return;
  button.classList.add("is-success");
  swapIcon(mark, CHECK);
  setTimeout(() => {
    button.classList.remove("is-success");
    swapIcon(mark, button._ctaIcon);
  }, HOLD_MS + durationMs("--base"));
}
