// assets/js/ui/switch.js
//
// The app's one on/off control: a pill with a sliding thumb, pink when on.
// Used for every plain on/off setting (Customize Elements fields and group
// heads, the KPI band "Second Row") so it always looks the same. Styled in
// style.css (.switch).

import { reducedMotion, durationMs } from "./motion.js";

/**
 * @param {object} options
 * @param {string} options.label      accessible name (the visible label
 *                                    usually sits beside it, outside)
 * @param {(on: boolean) => void} options.onToggle  called with the new state
 * @param {string} [options.id]
 * @returns {{ node: HTMLButtonElement, set: (on: boolean) => void }}
 */
export function createSwitch({ label, onToggle, id }) {
  const node = document.createElement("button");
  node.type = "button";
  node.className = "switch glass";
  node.setAttribute("role", "switch");
  node.setAttribute("aria-checked", "false");
  node.setAttribute("aria-label", label);
  if (id) node.id = id;

  const thumb = document.createElement("span");
  thumb.className = "switch__thumb";
  node.appendChild(thumb);

  node.addEventListener("click", e => {
    // A switch inside a clickable row must not also trigger the row.
    e.stopPropagation();
    onToggle(node.getAttribute("aria-checked") !== "true");
  });

  // The knob stretches 12% along its run while it moves, and is round again
  // when it lands (the motion rules' "stretch moving knobs"). Only a real
  // flip on screen stretches it, not the first paint.
  const set = on => {
    const next = String(on === true);
    const flip = node.isConnected && node.getAttribute("aria-checked") !== next;
    node.setAttribute("aria-checked", next);
    if (flip && !reducedMotion()) {
      thumb.animate([{ scale: "1 1" }, { scale: "1.12 .94", offset: 0.45 }, { scale: "1 1" }],
        { duration: durationMs("--base") - 30, easing: "ease-in-out" });
    }
  };

  return { node, set };
}
