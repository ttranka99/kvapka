// assets/js/elements/kindPicker.js
//
// The kinds of a type whose kinds have settings of their own (the chart's
// bar, line, pie…), as a grid of their library icons at the top of the
// Customize Elements card, as Power BI's Visualizations pane shows them.
// "All charts" comes first and is the type itself: an edit there reaches
// every kind. A click picks one kind; Shift/Ctrl+click adds or removes one.
// The picker only reports: onPick(target, additive).

import { KIND_TARGETS, baseOf, typeLabel } from "./elementStyleModel.js";
import { getVisual } from "../visuals/registry.js";
import { el } from "../visuals/previewDom.js";
import { icon } from "../ui/icon.js";
import { bindRoving, syncRoving } from "../ui/roving.js";
import { t } from "../i18n/i18n.js";

const ITEM = "[data-target]";
const COLUMNS = 6;

/** The kind targets of a type ("chart" → ["chart.barStacked", …]); [] for a type without. */
export const kindsOf = type => KIND_TARGETS.filter(target => baseOf(target) === type);

/** The type whose kinds `selection` is in (the type itself, or some of its kinds), or null. */
export function kindTypeOf(selection) {
  const type = baseOf(selection[0]);
  return kindsOf(type).length && selection.every(target => baseOf(target) === type) ? type : null;
}

/**
 * The next selection after a pick in the picker. `target` is the type (all
 * kinds) or one kind; `additive` adds or removes it. No kind left, or every
 * kind, is the type.
 */
export function pickKind(selection, target, additive) {
  const type = baseOf(target);
  if (target === type || !additive) return [target];
  const kinds = selection.filter(x => x !== type);
  const next = kinds.includes(target) ? kinds.filter(x => x !== target) : [...kinds, target];
  const all = kindsOf(type);
  if (!next.length || all.every(kind => next.includes(kind))) return [type];
  return all.filter(kind => next.includes(kind));
}

/** The picker for `type`, showing `selection`. */
export function buildKindPicker(type, selection, onPick) {
  const node = el("div", "el-kinds");
  node.setAttribute("role", "listbox");
  node.setAttribute("aria-multiselectable", "true");
  node.setAttribute("aria-label", t("elements.kinds.label", { type: typeLabel(type) }));

  const option = (target, className) => {
    const button = el("button", `${className} glass glass--ink glass--chosen`);
    button.type = "button";
    button.dataset.target = target;
    button.setAttribute("role", "option");
    const on = selection.includes(target);
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-selected", String(on));
    button.addEventListener("click", e => onPick(target, e.shiftKey || e.ctrlKey || e.metaKey));
    node.appendChild(button);
    return button;
  };

  const all = option(type, "el-kinds__all");
  all.textContent = t("elements.kinds.all", { type: typeLabel(type) });

  const variants = getVisual(type).variants || [];
  kindsOf(type).forEach(target => {
    const variant = variants.find(v => `${type}.${v.id}` === target);
    const button = option(target, "el-kinds__item");
    button.innerHTML = icon(variant?.icon || type);
    button.title = typeLabel(target);
    button.setAttribute("aria-label", button.title);
  });

  bindRoving(node, ITEM, { columns: COLUMNS });
  syncRoving(node, ITEM);
  return node;
}
