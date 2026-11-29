// assets/js/ui/toggle.js
//
// A two- or three-way choice as a small segmented toggle (.theme-toggle),
// shared by the theme editor and the Element card. The slate pill slides to
// the chosen option (ui/thumb.js).

import { initThumb, syncThumb } from "./thumb.js";

// `onPick` gets the option's value; the caller refreshes the active one via
// setToggleValue.
export function toggle(className, options, onPick) {
  const group = document.createElement("div");
  group.className = `theme-toggle ${className}`;
  options.forEach(([value, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "theme-toggle__option";
    b.dataset.value = value;
    b.textContent = label;
    b.addEventListener("click", () => onPick(value));
    group.appendChild(b);
  });
  // The slate pill slides to the chosen option (ui/thumb.js).
  initThumb(group);
  return group;
}

export function setToggleValue(group, value) {
  group.querySelectorAll(".theme-toggle__option").forEach(b => {
    const on = b.dataset.value === String(value);
    b.classList.toggle("is-active", on);
    b.setAttribute("aria-pressed", String(on));
  });
  syncThumb(group);
}
