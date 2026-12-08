// assets/js/elements/styleControls.js
//
// Field rows in folding groups, shared by both editors:
//   buildFieldControls(pane, { fields, groups, label, … }, ctx)   the generic
//     rows: a number (slider + box), an on/off switch, a choice (a one-row
//     segmented control, or a dropdown past SEGMENT_MAX options), each with
//     its reset button, changed dot and hover link, in collapsible groups
//     (a group may carry an on/off switch in its head). Custom Layout builds
//     its rows with it.
//   buildStyleControls(pane, types, ctx)   Customize Elements: the fields a
//     selection of types shares (elementStyleModel.js fieldsForTypes), plus
//     its own kinds (font, colour, the shadow pad) and the padding group.
// A field whose value differs between the selected targets reads "Mixed"
// (MIXED) until it is set, and then it holds one value for all of them.
//
// The rows never write anything themselves. Every edit goes through ctx:
//   ctx.edit([[key, value], …], transient)   one or more fields, every selected type
//   ctx.commit()                             a drag or typing run ends: one undo step
//   ctx.reset(keys)                          each type back to its own default
//   ctx.hover(part | null)                   a control points at its part of the board
//   ctx.collapsed                            Set of folded group ids (kept by the caller)
// sync(values, changed) writes the current values (selectionValues) and the
// changed keys (a Set) into the controls, and does nothing else.

import {
  FONTS,
  THEME_COLORS,
  SHADOW_PRESETS,
  MIXED,
  fieldsForTypes,
  groupsForTypes,
  groupLabel,
  fieldLabel,
  resolveColor
} from "./elementStyleModel.js";
import { el } from "../visuals/previewDom.js";
import { icon } from "../ui/icon.js";
import { createSwitch } from "../ui/switch.js";
import { rangeField } from "../ui/rangeField.js";
import { bindRoving, syncRoving } from "../ui/roving.js";
import { initThumb, syncThumb } from "../ui/thumb.js";
import { t } from "../i18n/i18n.js";

const SIDES = ["top", "right", "bottom", "left"];
const PADDING_ALL = "padding#all";   // the "All sides" row: not a field of its own
// A segmented row holds this many options at most; a longer list is a dropdown
// (a row that wraps no longer reads as one control).
const SEGMENT_MAX = 4;

// A fold that eases open and shut (the .collapsible grid-rows pattern, style.css).
function collapsible(content, expanded) {
  const outer = el("div", "collapsible" + (expanded ? " expanded" : ""));
  const inner = el("div", "collapsible-inner");
  inner.appendChild(content);
  outer.appendChild(inner);
  return outer;
}

/**
 * Appends `groups` of `fields` to `pane` (a fresh card pane: the card's swap
 * brings its rows in, ui/cardMorph.js). Returns { sync }.
 *   fields       [{ key, kind: "number" | "bool" | "choice" (or "enum") | "pad" | an extra kind,
 *                  group, part?, min?, max?, step?, unit?, options? }]
 *   groups       [{ id, label, showKey? }] in order; showKey puts that bool field's switch in the head
 *   label        key → the row's text
 *   optionLabel  option → its text (choices)
 *   kinds        { kind: (field, api) => row } for kinds of the caller's own
 *   groupBody    (group, fields, api) => a node for the whole body, or null for the plain rows
 * `api` hands an extra kind the shared parts: { fieldRow, numberField,
 * switchFor, selectField, register(key, entry), entry(key), ctx, label }. An
 * entry is { row, update(value) }, or { row, sync(values, changed) } for a row
 * that reads several keys.
 */
export function buildFieldControls(pane, {
  fields,
  groups: groupList,
  label: labelOf = key => key,
  optionLabel = option => t(`elements.option.${option}`),
  kinds = {},
  groupBody = null
}, ctx) {
  const rows = new Map();   // key → entry
  const groups = [];        // { section, group, keys }

  const linkHover = (node, part) => {
    node.addEventListener("mouseenter", () => ctx.hover(part));
    node.addEventListener("mouseleave", () => ctx.hover(null));
    node.addEventListener("focusin", () => ctx.hover(part));
    node.addEventListener("focusout", () => ctx.hover(null));
  };

  // A field's row: its label and a reset button that shows once it has changed.
  function fieldRow(field, { label = labelOf(field.key), id = `el-input-${field.key}`, keys = [field.key] } = {}) {
    const row = el("div", "theme-field el-field");
    row.dataset.part = field.part;
    const top = el("div", "el-field__top");
    const labelNode = el("label", "theme-field__label el-field__label", label);
    labelNode.htmlFor = id;
    top.appendChild(labelNode);
    const reset = el("button", "el-field__reset");
    reset.type = "button";
    reset.innerHTML = icon("reset");
    reset.title = t("elements.resetField");
    reset.setAttribute("aria-label", t("elements.resetFieldNamed", { name: label }));
    reset.addEventListener("click", () => ctx.reset(keys));
    top.appendChild(reset);
    row.appendChild(top);
    linkHover(row, field.part);
    return row;
  }

  // --- One builder per kind -------------------------------------------------------

  function numberField(field, { label, id, keys = [field.key], rowKey = field.key } = {}) {
    const row = fieldRow(field, { label, id, keys });
    const input = rangeField({ ...field, id: id ?? `el-input-${field.key}` });
    const write = (value, transient) => ctx.edit(keys.map(key => [key, value]), transient);
    input.range.addEventListener("input", () => { row.classList.add("is-live"); write(input.range.value, true); });
    input.range.addEventListener("change", () => {
      row.classList.remove("is-live");
      ctx.commit();
      // Pointer only: kept focus would count as typing, and Ctrl+Z couldn't undo the drag.
      input.range.blur();
    });
    input.number.addEventListener("input", () => { if (input.number.value !== "") write(input.number.value, true); });
    input.number.addEventListener("change", () => ctx.commit());
    input.number.addEventListener("blur", () => { ctx.commit(); update(row._value); });
    input.number.placeholder = t("elements.mixed");
    row.appendChild(input.node);
    const update = value => {
      row._value = value;
      row.classList.toggle("is-mixed", value === MIXED);
      if (value === MIXED) input.set(field.min, null);
      else input.set(value);
    };
    rows.set(rowKey, { row, update });
    return row;
  }

  function switchFor(field, label) {
    const sw = createSwitch({ label, id: `el-input-${field.key}`, onToggle: on => ctx.edit([[field.key, on]]) });
    const update = value => {
      sw.set(value === true);
      if (value === MIXED) sw.node.setAttribute("aria-checked", "mixed");
    };
    return { node: sw.node, update };
  }

  function boolField(field) {
    const row = fieldRow(field);
    row.classList.add("el-field--inline");
    const sw = switchFor(field, labelOf(field.key));
    row.querySelector(".el-field__top").appendChild(sw.node);
    rows.set(field.key, { row, update: sw.update });
    return row;
  }

  // A row of options, or (kind "pad") a 3×3 pad of options (the shadow's nine
  // directions: the square is the visual, each dot where its shadow falls), or
  // a dropdown for a long list.
  function choiceField(field) {
    const pad = field.kind === "pad";
    if (!pad && field.options.length > SEGMENT_MAX) return selectField(field, field.options.map(o => [o, optionLabel(o)]));
    const row = fieldRow(field);
    const group = el("div", pad ? "el-preset" : "theme-toggle el-toggle");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", labelOf(field.key));
    field.options.forEach(option => {
      const label = optionLabel(option);
      const button = el("button", pad ? "el-preset__cell glass glass--ink glass--chosen" : "theme-toggle__option", pad ? null : label);
      button.type = "button";
      button.title = label;
      button.dataset.value = option;
      button.setAttribute("role", "radio");
      if (pad) {
        button.setAttribute("aria-label", label);
        button.appendChild(el("span", "el-preset__mark"));
      }
      button.addEventListener("click", () => ctx.edit([[field.key, option]]));
      group.appendChild(button);
    });
    bindRoving(group, "[data-value]", pad ? { columns: 3 } : undefined);
    // A row slides one pill to the chosen option, as every switcher does
    // (ui/thumb.js); the 3×3 pad fades its cells instead.
    if (!pad) initThumb(group);
    row.appendChild(group);
    rows.set(field.key, {
      row,
      update: value => {
        group.querySelectorAll("[data-value]").forEach(b => {
          const on = b.dataset.value === value;
          b.classList.toggle("is-active", on);
          b.setAttribute("aria-checked", String(on));
        });
        if (!pad) syncThumb(group);
        syncRoving(group, "[data-value]");
      }
    });
    return row;
  }

  // A dropdown of [value, label] pairs; a mixed selection shows "Mixed".
  // `font` (value → CSS stack) draws each option in its own font.
  function selectField(field, options, font = null) {
    const row = fieldRow(field);
    const select = document.createElement("select");
    select.className = "el-select";
    select.id = `el-input-${field.key}`;
    const mixed = new Option(t("elements.mixed"), "");
    mixed.hidden = true;
    select.appendChild(mixed);
    options.forEach(([value, label]) => {
      const option = new Option(label, value);
      if (font) option.style.fontFamily = font[value];
      select.appendChild(option);
    });
    select.addEventListener("change", () => ctx.edit([[field.key, select.value]]));
    row.appendChild(select);
    rows.set(field.key, {
      row,
      update: value => {
        select.value = value === MIXED ? "" : value;
        if (font) select.style.fontFamily = value === MIXED ? "" : font[value];
      }
    });
    return row;
  }

  const api = {
    fieldRow, numberField, switchFor, selectField, ctx, label: labelOf,
    register: (key, entry) => rows.set(key, entry),
    entry: key => rows.get(key)
  };
  const BUILDERS = { number: numberField, bool: boolField, choice: choiceField, enum: choiceField, pad: choiceField };
  Object.entries(kinds).forEach(([kind, build]) => { BUILDERS[kind] = field => build(field, api); });

  // --- Groups ---------------------------------------------------------------------

  groupList.forEach(group => {
    const section = el("section", "el-group");
    section.dataset.group = group.id;
    const folded = ctx.collapsed.has(group.id);
    section.classList.toggle("is-collapsed", folded);

    const head = el("div", "el-group__head");
    const toggleBtn = el("button", "el-group__toggle");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", String(!folded));
    toggleBtn.appendChild(el("span", "el-group__title", group.label));
    toggleBtn.appendChild(el("span", "el-group__dot"));
    toggleBtn.insertAdjacentHTML("beforeend", icon("chevron", "el-group__chevron"));
    head.appendChild(toggleBtn);

    const groupFields = fields.filter(f => f.group === group.id);
    if (group.showKey) {
      const field = groupFields.find(f => f.key === group.showKey);
      const sw = switchFor(field, group.label);
      head.appendChild(sw.node);
      rows.set(field.key, { row: null, update: sw.update });
      linkHover(head, field.part);
    }
    section.appendChild(head);

    const body = el("div", "el-group__body");
    const own = groupFields.filter(f => f.key !== group.showKey);
    const whole = groupBody?.(group, own, api);
    if (whole) body.appendChild(whole);
    else own.forEach(field => body.appendChild((BUILDERS[field.kind] || (() => el("div")))(field)));
    const fold = collapsible(body, !folded);
    section.appendChild(fold);

    toggleBtn.addEventListener("click", () => {
      const shut = !section.classList.contains("is-collapsed");
      section.classList.toggle("is-collapsed", shut);
      fold.classList.toggle("expanded", !shut);
      toggleBtn.setAttribute("aria-expanded", String(!shut));
      if (shut) ctx.collapsed.add(group.id); else ctx.collapsed.delete(group.id);
    });

    pane.appendChild(section);
    groups.push({ section, group, keys: groupFields.map(f => f.key) });
  });

  function sync(values, changed) {
    rows.forEach((entry, key) => {
      if (entry.sync) { entry.sync(values, changed); return; }
      entry.update(values[key]);
      entry.row?.classList.toggle("is-changed", changed.has(key));
    });
    groups.forEach(({ section, group, keys }) => {
      section.classList.toggle("has-changes", keys.some(key => changed.has(key)));
      // A group switched off dims its fields; they apply again once it is on.
      section.classList.toggle("is-off", !!group.showKey && values[group.showKey] === false);
    });
  }

  return { sync };
}


// --- Customize Elements ------------------------------------------------------------

/**
 * Appends the groups a selection of `types` shares to `pane`, with Customize
 * Elements' own kinds and the padding group. Returns { sync }.
 */
export function buildStyleControls(pane, types, ctx) {
  const fields = fieldsForTypes(types).map(f => (f.key === "dropShadow.preset" ? { ...f, kind: "pad", options: SHADOW_PRESETS } : f));
  return buildFieldControls(pane, {
    fields,
    groups: groupsForTypes(types).map(group => ({ ...group, label: groupLabel(group.id) })),
    label: fieldLabel,
    kinds: { font: fontField, color: colorField },
    groupBody: (group, own, api) => (group.id === "padding" ? paddingGroup(own, api) : null)
  }, ctx);
}

const fontField = (field, { selectField }) => selectField(field, Object.keys(FONTS).map(name => [name, name]), FONTS);

// A swatch that opens, in place, the theme colors (with a shade) and a custom
// color. Theme colors follow the report theme in Power BI.
function colorField(field, { fieldRow, ctx, register }) {
  const row = fieldRow(field);
  row.classList.add("el-field--color");
  let current = MIXED;
  const themeOf = () => (current !== MIXED && current.mode === "theme" ? current : { mode: "theme", id: 0, percent: 0 });

  const trigger = el("button", "el-color");
  trigger.type = "button";
  trigger.id = `el-input-${field.key}`;
  trigger.setAttribute("aria-expanded", "false");
  const chip = el("span", "el-color__chip");
  const text = el("span", "el-color__text");
  trigger.append(chip, text);
  trigger.insertAdjacentHTML("beforeend", icon("chevron", "el-color__chevron"));
  row.appendChild(trigger);

  const panel = el("div", "el-color-panel");
  panel.appendChild(el("span", "el-color-panel__label", t("elements.color.theme")));
  const slots = el("div", "el-color-panel__slots");
  THEME_COLORS.forEach((hexValue, id) => {
    const slot = el("button", "el-color-panel__slot");
    slot.type = "button";
    slot.dataset.id = String(id);
    slot.style.background = hexValue;
    slot.title = slotName(id);
    slot.setAttribute("aria-label", slot.title);
    slot.addEventListener("click", () => ctx.edit([[field.key, { ...themeOf(), id }]]));
    slots.appendChild(slot);
  });
  panel.appendChild(slots);

  const shadeRow = el("label", "el-color-panel__shade");
  shadeRow.appendChild(el("span", null, t("elements.color.shade")));
  const shade = document.createElement("input");
  shade.type = "range";
  shade.className = "theme-field__range";
  shade.min = "-60";
  shade.max = "60";
  shade.step = "5";
  const shadeValue = el("span", "el-color-panel__shade-value");
  shade.addEventListener("input", () => ctx.edit([[field.key, { ...themeOf(), percent: Number(shade.value) / 100 }]], true));
  shade.addEventListener("change", () => ctx.commit());
  shadeRow.append(shade, shadeValue);
  panel.appendChild(shadeRow);

  panel.appendChild(el("span", "el-color-panel__label", t("elements.color.custom")));
  const customRow = el("div", "el-color-panel__custom");
  const picker = document.createElement("input");
  picker.type = "color";
  picker.className = "el-color-panel__picker";
  picker.setAttribute("aria-label", t("elements.color.custom"));
  const hexInput = document.createElement("input");
  hexInput.type = "text";
  hexInput.className = "el-color-panel__hex";
  hexInput.maxLength = 7;
  hexInput.spellcheck = false;
  hexInput.setAttribute("aria-label", t("elements.color.hex"));
  picker.addEventListener("input", () => ctx.edit([[field.key, { mode: "hex", hex: picker.value.toUpperCase() }]], true));
  picker.addEventListener("change", () => ctx.commit());
  hexInput.addEventListener("input", () => {
    const v = hexInput.value.trim();
    const hexValue = v.startsWith("#") ? v : `#${v}`;
    if (/^#[0-9a-f]{6}$/i.test(hexValue)) ctx.edit([[field.key, { mode: "hex", hex: hexValue.toUpperCase() }]], true);
  });
  hexInput.addEventListener("change", () => ctx.commit());
  customRow.append(picker, hexInput);
  panel.appendChild(customRow);
  const fold = collapsible(panel, false);
  panel.inert = true;              // folded controls stay out of the tab order
  row.appendChild(fold);

  trigger.addEventListener("click", () => {
    const open = !fold.classList.contains("expanded");
    fold.classList.toggle("expanded", open);
    panel.inert = !open;
    trigger.setAttribute("aria-expanded", String(open));
    row.classList.toggle("is-open", open);
  });

  register(field.key, {
    row,
    update: value => {
      current = value;
      const mixed = value === MIXED;
      const hexValue = mixed ? "" : resolveColor(value);
      row.classList.toggle("is-mixed", mixed);
      chip.style.background = hexValue;
      text.textContent = mixed ? t("elements.mixed") : colorText(value);
      slots.querySelectorAll("[data-id]").forEach(slot => {
        slot.classList.toggle("is-active", !mixed && value.mode === "theme" && Number(slot.dataset.id) === value.id);
      });
      shade.disabled = mixed || value.mode !== "theme";
      const percent = !mixed && value.mode === "theme" ? Math.round(value.percent * 100) : 0;
      shade.value = String(percent);
      shadeValue.textContent = `${percent > 0 ? "+" : ""}${percent} %`;
      if (!mixed) picker.value = hexValue.toLowerCase();
      if (document.activeElement !== hexInput) hexInput.value = !mixed && value.mode === "hex" ? value.hex : "";
      hexInput.placeholder = hexValue;
    }
  });
  return row;
}

// Padding: "All sides" sets the four at once and reads Mixed while they
// differ; the sides fold open beneath it.
function paddingGroup(sideFields, { numberField, entry }) {
  const wrap = el("div", "el-padding");
  const keys = sideFields.map(f => f.key);
  wrap.appendChild(numberField(sideFields[0], {
    label: t("elements.paddingAll"), id: "el-input-padding-all", keys, rowKey: PADDING_ALL
  }));
  // The "All sides" row reads the four: one value, or Mixed while they differ.
  const all = entry(PADDING_ALL);
  all.sync = (values, changed) => {
    const sides = SIDES.map(side => values[`padding.${side}`]);
    all.update(sides.every(v => v === sides[0]) ? sides[0] : MIXED);
    all.row.classList.toggle("is-changed", SIDES.some(side => changed.has(`padding.${side}`)));
  };
  const toggle = el("button", "el-link");
  toggle.type = "button";
  toggle.innerHTML = icon("link");
  toggle.appendChild(el("span", null, t("elements.paddingUnlink")));
  toggle.setAttribute("aria-expanded", "false");
  wrap.appendChild(toggle);
  const sides = el("div", "el-padding__sides");
  sideFields.forEach(field => sides.appendChild(numberField(field)));
  const fold = collapsible(sides, false);
  sides.inert = true;
  wrap.appendChild(fold);
  toggle.addEventListener("click", () => {
    const open = !fold.classList.contains("expanded");
    fold.classList.toggle("expanded", open);
    sides.inert = !open;
    toggle.setAttribute("aria-expanded", String(open));
  });
  return wrap;
}

// Slots 0 and 1 are the background and text colors, the rest data colors,
// named as in Power BI's color picker.
function slotName(id) {
  if (id === 0) return t("elements.color.background");
  if (id === 1) return t("elements.color.foreground");
  return t("elements.color.slot", { n: id - 1 });
}

function colorText(value) {
  if (value.mode === "hex") return value.hex;
  const percent = Math.round(value.percent * 100);
  const name = slotName(value.id);
  if (percent === 0) return name;
  return t(percent > 0 ? "elements.color.lighter" : "elements.color.darker", { name, value: Math.abs(percent) });
}
