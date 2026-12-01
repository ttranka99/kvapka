// assets/js/ui/rangeField.js
//
// The slider + number + unit row both editors use (theme/themeEditor.js for
// the layout, elements/styleControls.js for the element styles). It builds
// the inputs and writes values into them; each caller wires its own events,
// because the layout editor applies every keystroke and Customize Elements
// makes a drag one undo step.

const input = (type, className, { min, max, step }) => {
  const node = document.createElement("input");
  node.type = type;
  node.className = className;
  node.min = String(min);
  node.max = String(max);
  node.step = String(step);
  return node;
};

/**
 * { id, min, max, step, unit } → { node, range, number, set(value, shown) }.
 * set() moves the slider (and its filled part, --fill) to `value` and writes
 * `shown` (default: the value) into the number input unless someone is typing
 * in it. A null `shown` empties the input, so its placeholder reads.
 */
export function rangeField({ id, min, max, step, unit }) {
  const node = document.createElement("div");
  node.className = "theme-field__controls";

  const range = input("range", "theme-field__range", { min, max, step });
  range.tabIndex = -1;               // the number input is the keyboard path
  range.setAttribute("aria-hidden", "true");
  node.appendChild(range);

  const number = input("number", "theme-field__number", { min, max, step });
  number.id = id;
  node.appendChild(number);

  if (unit) {
    const u = document.createElement("span");
    u.className = "theme-field__unit";
    u.textContent = unit;
    node.appendChild(u);
  }

  const set = (value, shown = value) => {
    range.value = String(value);
    range.style.setProperty("--fill", `${((value - min) / (max - min)) * 100}%`);
    if (document.activeElement !== number) number.value = shown == null ? "" : String(shown);
  };
  return { node, range, number, set };
}
