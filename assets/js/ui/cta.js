// assets/js/ui/cta.js
//
// The action button for the primary verbs (Export, Save & Apply), after the
// liquid-glass Action Button: a pink pill body with the label and a separate
// round droplet holding the icon. On hover the droplet stretches toward the
// body on a gooey bridge and melts in (an SVG goo filter over the two shapes,
// #cta-goo in index.html; the label and icon sit above it, crisp). A success
// swaps the icon for a check that draws in, brings the new label in letter
// by letter out of a blur and swells the button once. Styled in style.css
// (ACTION BUTTON).

import { icon } from "./icon.js";
import { reducedMotion, durationMs } from "./motion.js";

const CHECK = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="cta__check" d="M5 13l4 4L19 7"/></svg>';
const HOLD_MS = 1600;   // how long a success reads before the button returns

/** Turns `button` (a .btn-primary whose label is its first <span>) into an
 *  action button with `iconName` in its droplet. */
export function makeCta(button, iconName) {
  button.classList.add("cta");
  button.querySelector(":scope > svg")?.remove();
  const label = button.querySelector(":scope > span");
  label?.classList.add("cta__label");
  const goo = document.createElement("span");
  goo.className = "cta__goo";
  goo.setAttribute("aria-hidden", "true");
  goo.innerHTML = '<span class="cta__body"></span><span class="cta__drop"></span>';
  const mark = document.createElement("span");
  mark.className = "cta__icon";
  mark.setAttribute("aria-hidden", "true");
  mark.innerHTML = icon(iconName);
  button.prepend(goo);
  button.append(mark);
  button._ctaIcon = mark.innerHTML;
}

// The label's text as letters that rise out of a blur, 10 ms apart.
function spell(label, text) {
  label.textContent = "";
  [...text].forEach((ch, i) => {
    const letter = document.createElement("span");
    letter.className = "cta__letter";
    letter.textContent = ch;
    letter.style.setProperty("--i", String(i));
    label.appendChild(letter);
  });
}

/** Plays the success on `button` (a makeCta one): a check, `text` spelled in,
 *  one swell; then the button returns to its own label and icon. */
export function ctaSuccess(button, text) {
  const label = button.querySelector(".cta__label");
  const mark = button.querySelector(".cta__icon");
  if (!label || !mark || button.classList.contains("is-success")) return;
  // Its own markup, not its text: a stable label holds both languages.
  const own = label.innerHTML;
  if (reducedMotion()) return;
  button.classList.add("is-success");
  mark.innerHTML = CHECK;
  spell(label, text);
  setTimeout(() => {
    button.classList.remove("is-success");
    mark.innerHTML = button._ctaIcon;
    label.innerHTML = own;
    // The own label comes back out of the same blur.
    label.classList.remove("is-back");
    void label.offsetWidth;
    label.classList.add("is-back");
  }, HOLD_MS + durationMs("--base"));
}
