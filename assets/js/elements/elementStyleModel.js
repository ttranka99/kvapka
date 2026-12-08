// assets/js/elements/elementStyleModel.js
//
// What Customize Elements can change on each exported visual, and the
// defaults. Like FIELDS in theme/themeModel.js, this table is the single
// source of truth: it drives the controls, the preview, the export
// (export/styleToPbir.js) and the clamping in normalizeElementStyles().
//
// One style set per element type (slicer / KPI card / chart), shared by every
// page. A field's key is its PBIR address, "<object>.<property>", e.g.
// "border.radius" is visual.visualContainerObjects.border[0].properties.radius.
// So the export needs no second mapping. Names were checked against
// Microsoft's report theme schema (reportThemeSchema-2.157.json: commonCards,
// visual-slicer, visual-card).
//
// Defaults match what export/visualTemplates.js always exported, plus Power
// BI's own defaults for anything the templates leave out. An uncustomized
// project therefore exports the same files as before.
//
// A color is a fixed hex or a theme slot with a shade: { mode: "hex", hex } or
// { mode: "theme", id, percent } (the ThemeDataColor the templates use).

import { t } from "../i18n/i18n.js";
import { allVisuals, visualTypes, getVisual } from "../visuals/registry.js";
import { color, num, hex, bool, font, theme } from "../visuals/styleFields.js";

// The visual types only. The palette, the layout engine, DnD and the visual
// export iterate these, so the page never shows up there.
export const ELEMENT_TYPES = visualTypes();

// The report page itself: not a visual, but styled in the same section and
// saved in the same set. Its fields are PBIR page objects (page.json
// objects.background), written by export/styleToPbir.js buildPageObjects().
export const PAGE_TYPE = "page";
export const PAGE_FIELDS = [
  color("background.color", "background", "page", hex("#F8F8F8")),
  num("background.transparency", "background", "page", 0, 100, 1, "%", 0)
];

// The page header (W-HDR-2): a text, not a visual. Its keys are the visuals'
// (so their labels), but the export writes them as the text box's run style
// (export/exportPowerBI.js buildHeaderJson). The background shows in Studio
// only: visual mode and the export keep the header a bare text.
export const HEADER_TYPE = "header";
export const HEADER_FIELDS = [
  font("title.fontFamily", "text", "title", "Segoe UI"),
  num("title.fontSize", "text", "title", 8, 60, 1, "pt", 18),
  bool("title.bold", "text", "title", true),
  color("title.fontColor", "text", "title", theme(1)),
  bool("background.show", "background", "container", false),
  color("background.color", "background", "container", theme(0)),
  num("background.transparency", "background", "container", 0, 100, 1, "%", 0)
];

// Everything Customize Elements edits and normalize repairs: the page and its
// header first, then the visuals.
export const STYLE_TARGETS = [PAGE_TYPE, HEADER_TYPE, ...ELEMENT_TYPES];

// A variant with settings of its own (a chart kind: pie, table…) is styled
// apart as the target "<type>.<variant>". It is stored sparse, only what was
// set for it; resolveStyles() fills the rest from its type, so a change to
// Chart reaches every kind that didn't set that field itself.
export const KIND_TARGETS = allVisuals().flatMap(v =>
  (v.variants || []).filter(x => x.styleFields).map(x => `${v.id}.${x.id}`));
export const isKindTarget = target => KIND_TARGETS.includes(target);
/** The type a target belongs to: "chart.pie" → "chart". */
export const baseOf = target => String(target).split(".")[0];
export const kindTarget = (type, variant) => (isKindTarget(`${type}.${variant}`) ? `${type}.${variant}` : type);
const variantOf = target => {
  const [type, id] = String(target).split(".");
  return getVisual(type)?.variants?.find(v => v.id === id) || null;
};

/** Every target the draft holds: the page, the types, the kinds. */
export const ALL_TARGETS = [...STYLE_TARGETS, ...KIND_TARGETS];

/** A reset on a kind: the field goes back to its type's value. */
export const INHERIT = Symbol("inherit");

// The PBIR objects that live on the visual container rather than the visual.
export const CONTAINER_OBJECTS = ["background", "border", "dropShadow", "padding", "title", "visualHeader", "visualTooltip"];

// Fonts, theme colors and the color helpers live in visuals/palette.js, the
// field builders in visuals/styleFields.js (so descriptors don't import this
// file). Re-exported here so existing imports keep working.
export { FONTS, THEME_COLORS, resolveColor, rgba } from "../visuals/palette.js";
export { SHADOW_PRESETS } from "../visuals/styleFields.js";
import { FONTS, THEME_COLORS, resolveColor, rgba } from "../visuals/palette.js";

// The fields come from each descriptor's styleFields (visuals/*.js), in the
// order they are listed there.
export const FIELDS = {
  [PAGE_TYPE]: PAGE_FIELDS,
  [HEADER_TYPE]: HEADER_FIELDS,
  ...Object.fromEntries(allVisuals().map(v => [v.id, v.styleFields])),
  ...Object.fromEntries(KIND_TARGETS.map(target => [target, [...getVisual(baseOf(target)).styleFields, ...variantOf(target).styleFields]]))
};

// The controls pane's groups, in order. `showKey` is the group's on/off
// switch, drawn in its head, not as a row.
export const GROUPS = [
  { id: "style", showKey: null },
  { id: "header", showKey: "header.show" },
  { id: "items", showKey: null },
  { id: "value", showKey: null },
  { id: "category", showKey: "categoryLabels.show" },
  { id: "title", showKey: "title.show" },
  { id: "legend", showKey: "legend.show" },
  { id: "axes", showKey: null },
  { id: "labels", showKey: "labels.show" },
  { id: "lines", showKey: null },
  { id: "slices", showKey: null },
  { id: "grid", showKey: null },
  { id: "headers", showKey: null },
  { id: "values", showKey: null },
  // The header's own text (its keys are title.*, but it isn't a visual's title).
  { id: "text", showKey: null },
  { id: "background", showKey: "background.show" },
  { id: "border", showKey: "border.show" },
  { id: "shadow", showKey: "dropShadow.show" },
  { id: "padding", showKey: null },
  { id: "behaviour", showKey: null }
];

export const groupLabel = id => t(`elements.group.${id}`);
export const fieldLabel = key => t(`elements.field.${key}`);
export const typeLabel = type => {
  if (type === PAGE_TYPE) return t("elements.page.label");
  if (type === HEADER_TYPE) return t("selection.kind.header");
  if (isKindTarget(type)) return t(variantOf(type).labelKey);
  const visual = getVisual(type);
  return visual ? t(visual.labelKey) : String(type);
};

export function fieldsFor(type) {
  return FIELDS[type] || [];
}

export function fieldFor(type, key) {
  return fieldsFor(type).find(f => f.key === key) || null;
}

/**
 * The groups these fields fall in, in display order. A group's switch is
 * dropped where the fields have no such key (the page's background is always
 * on).
 */
function groupsOf(fields) {
  const used = new Set(fields.map(f => f.group));
  const keys = new Set(fields.map(f => f.key));
  return GROUPS.filter(g => used.has(g.id))
    .map(g => (g.showKey && !keys.has(g.showKey) ? { ...g, showKey: null } : g));
}

export const groupsFor = type => groupsOf(fieldsFor(type));

// --- A selection of types (Customize Elements edits several at once) ------

/** Stands for a field whose value differs between the selected types. */
export const MIXED = Symbol("mixed");

/**
 * The fields every one of `types` has (same key, same kind), in the first
 * type's order. Their defaults are the first type's; read a type's own default
 * through fieldFor(type, key).
 */
export function fieldsForTypes(types) {
  const [first, ...rest] = types;
  // Same key, kind and group: a card's "labels" (its value) is not a chart's data labels.
  return fieldsFor(first).filter(f => rest.every(type => {
    const other = fieldFor(type, f.key);
    return other?.kind === f.kind && other.group === f.group;
  }));
}

export const groupsForTypes = types => groupsOf(fieldsForTypes(types));

/** Key → the shared value, or MIXED where the types differ. */
export function selectionValues(styles, types) {
  const out = {};
  fieldsForTypes(types).forEach(f => {
    const [first, ...rest] = types.map(type => resolveStyles(styles, type)[f.key]);
    out[f.key] = rest.every(v => sameValue(v, first)) ? first : MIXED;
  });
  return out;
}

/** The shared keys that any of `types` has changed from its own default. */
export function changedKeysFor(styles, types) {
  const changed = new Set(types.flatMap(type => changedKeys(styles, type)));
  return fieldsForTypes(types).map(f => f.key).filter(key => changed.has(key));
}

// --- Values ----------------------------------------------------------------

const clone = v => JSON.parse(JSON.stringify(v));

// --- Company theme defaults ---------------------------------------------
//
// An active Power BI theme (theme/pbiThemeStore.js) changes what "default"
// means for some font fields. The override is written into the field's own
// `default`, so defaultElementStyles(), the field repair, "reset", the
// changed check and the export's "is it customised" test all agree. The
// original defaults are kept to put back.
const BASE_DEFAULTS = new Map();   // field → its default before any override

/** The overrides a theme's text classes make, keyed "<type>|<field key>". */
export function themeTextOverrides(text) {
  const map = {};
  const put = (types, family, size, style) => {
    if (!style) return;
    types.forEach(type => {
      if (style.fontFace) map[`${type}|${family}`] = style.fontFace;
      if (style.fontSize) map[`${type}|${size}`] = style.fontSize;
    });
  };
  put(ELEMENT_TYPES, "title.fontFamily", "title.fontSize", text?.title);
  put(["kpi"], "labels.fontFamily", "labels.fontSize", text?.callout);
  put(["kpi"], "categoryLabels.fontFamily", "categoryLabels.fontSize", text?.label);
  put(["slicer"], "items.fontFamily", "items.textSize", text?.label);
  put(["slicer"], "header.fontFamily", "header.textSize", text?.header);
  return map;
}

/**
 * Sets (or with null/{} clears) the default overrides. A value the field
 * cannot hold (unknown font, size out of range) is repaired like any other.
 */
export function setDefaultOverrides(map) {
  BASE_DEFAULTS.forEach((base, field) => { field.default = base; });
  BASE_DEFAULTS.clear();
  if (!isObject(map)) return;
  STYLE_TARGETS.forEach(type => {
    fieldsFor(type).forEach(f => {
      const key = `${type}|${f.key}`;
      if (!Object.prototype.hasOwnProperty.call(map, key)) return;
      const value = normalizeValue(f, map[key]);
      BASE_DEFAULTS.set(f, f.default);
      f.default = value;
    });
  });
}

export function defaultElementStyles() {
  const out = {};
  STYLE_TARGETS.forEach(type => {
    out[type] = {};
    fieldsFor(type).forEach(f => { out[type][f.key] = clone(f.default); });
  });
  // A kind starts with nothing of its own: all of it comes from its type.
  KIND_TARGETS.forEach(target => { out[target] = {}; });
  return out;
}

/**
 * A target's whole values: a type's set as stored; a kind's is its type's,
 * then its own fields' defaults, then what was set for the kind.
 */
export function resolveStyles(styles, target) {
  if (!isKindTarget(target)) return styles[target];
  const own = Object.fromEntries(variantOf(target).styleFields.map(f => [f.key, f.default]));
  return { ...styles[baseOf(target)], ...own, ...styles[target] };
}

const HEX_PATTERN = /^#[0-9a-f]{6}$/i;
const isObject = v => v !== null && typeof v === "object" && !Array.isArray(v);

function normalizeColor(raw, fallback) {
  if (!isObject(raw)) return clone(fallback);
  if (raw.mode === "hex" && typeof raw.hex === "string" && HEX_PATTERN.test(raw.hex)) {
    return { mode: "hex", hex: raw.hex.toUpperCase() };
  }
  if (raw.mode === "theme" && Number.isInteger(raw.id) && raw.id >= 0 && raw.id < THEME_COLORS.length) {
    const p = Number(raw.percent);
    const percent = Number.isFinite(p) ? Math.round(Math.min(0.6, Math.max(-0.6, p)) * 100) / 100 : 0;
    return { mode: "theme", id: raw.id, percent };
  }
  return clone(fallback);
}

/** One field's value, repaired to something the field can hold. */
export function normalizeValue(field, raw) {
  switch (field.kind) {
    case "number": {
      const n = typeof raw === "string" ? Number(raw.replace(",", ".")) : Number(raw);
      if (!Number.isFinite(n)) return field.default;
      const stepped = Math.round(n / field.step) * field.step;
      return Math.min(field.max, Math.max(field.min, stepped));
    }
    case "bool":
      return typeof raw === "boolean" ? raw : field.default;
    case "enum":
      return field.options.includes(raw) ? raw : field.default;
    case "font":
      return Object.prototype.hasOwnProperty.call(FONTS, raw) ? raw : field.default;
    case "color":
      return normalizeColor(raw, field.default);
    default:
      return field.default;
  }
}

// Before every visual shared one shadow, slicers and cards stored theirs off,
// black, from the bottom right. A set still exactly at that old default was
// never touched, so it takes today's default; a shadow someone set is kept.
const OLD_SHADOW = {
  "dropShadow.show": false,
  "dropShadow.color": { mode: "hex", hex: "#000000" },
  "dropShadow.transparency": 70,
  "dropShadow.preset": "BottomRight",
  "dropShadow.position": "Outer"
};
const isOldShadow = values => Object.entries(OLD_SHADOW).every(([key, v]) => sameValue(values[key], v));
const withoutShadow = values => Object.fromEntries(Object.entries(values).filter(([key]) => !(key in OLD_SHADOW)));

/**
 * Rebuilds a stored style set field by field from the table, allow-list style
 * like sanitizeSnapshot() in state/tabs.js. Unknown types and keys are
 * dropped, bad values fall back to the default, and a missing set (older
 * project file, or one saved before the page had a style) gives the defaults.
 */
export function normalizeElementStyles(raw) {
  const src = isObject(raw) ? raw : {};
  const out = {};
  STYLE_TARGETS.forEach(type => {
    const stored = isObject(src[type]) ? src[type] : {};
    const values = isOldShadow(stored) ? withoutShadow(stored) : stored;
    out[type] = {};
    fieldsFor(type).forEach(f => {
      out[type][f.key] = Object.prototype.hasOwnProperty.call(values, f.key)
        ? normalizeValue(f, values[f.key])
        : clone(f.default);
    });
  });
  // A kind keeps only the fields set for it, each repaired; the rest stays out.
  KIND_TARGETS.forEach(target => {
    const stored = isObject(src[target]) ? src[target] : {};
    out[target] = {};
    fieldsFor(target).forEach(f => {
      if (Object.prototype.hasOwnProperty.call(stored, f.key)) out[target][f.key] = normalizeValue(f, stored[f.key]);
    });
  });
  return out;
}

export const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The keys of `type` whose value differs from the default; for a kind, the
 *  keys set for it (a reset sends them back to the type). */
export function changedKeys(styles, type) {
  if (isKindTarget(type)) return fieldsFor(type).filter(f => f.key in (styles[type] || {})).map(f => f.key);
  return fieldsFor(type).filter(f => !sameValue(styles[type][f.key], f.default)).map(f => f.key);
}

// --- Colors, for the preview and the canvas ---------------------------------

// Where each preset throws the shadow: [x, y] unit directions.
const SHADOW_DIRECTIONS = {
  TopLeft: [-1, -1], Top: [0, -1], TopRight: [1, -1],
  Left: [-1, 0], Center: [0, 0], Right: [1, 0],
  BottomLeft: [-1, 1], Bottom: [0, 1], BottomRight: [1, 1]
};

/** The CSS box-shadow Power BI's preset roughly draws, at `scale`. */
export function shadowCss(values, scale = 1) {
  if (!values["dropShadow.show"]) return "none";
  const [dx, dy] = SHADOW_DIRECTIONS[values["dropShadow.preset"]] || [0, 0];
  const center = dx === 0 && dy === 0;
  const distance = 5 * scale;
  const blur = 10 * scale;
  const spread = (center ? 3 : 0) * scale;
  const alpha = 1 - values["dropShadow.transparency"] / 100;
  const inset = values["dropShadow.position"] === "Inner" ? "inset " : "";
  const c = rgba(resolveColor(values["dropShadow.color"]), alpha);
  return `${inset}${dx * distance}px ${dy * distance}px ${blur}px ${spread}px ${c}`;
}

export const shadowDirection = preset => SHADOW_DIRECTIONS[preset] || [0, 0];

/** A style set's background as a CSS colour, or null while it is off. */
export const backgroundCss = values => (values["background.show"]
  ? rgba(resolveColor(values["background.color"]), 1 - values["background.transparency"] / 100)
  : null);

/**
 * The header text's style, as the export's text box takes it. A font or colour
 * left at its default is null: Power BI's own in the export, the app's on the
 * canvas.
 */
export function headerTextStyle(styles) {
  const values = styles[HEADER_TYPE];
  const changed = new Set(changedKeys(styles, HEADER_TYPE));
  return {
    bold: values["title.bold"],
    fontSize: values["title.fontSize"],
    fontFamily: changed.has("title.fontFamily") ? values["title.fontFamily"] : null,
    color: changed.has("title.fontColor") ? resolveColor(values["title.fontColor"]) : null
  };
}

/** The header's look as CSS at `scale` (screen px per Power BI px): Studio's canvas and the board. */
export function headerCss(styles, scale) {
  const look = headerTextStyle(styles);
  return {
    text: {
      fontFamily: look.fontFamily ? FONTS[look.fontFamily] : "",
      fontWeight: look.bold ? "700" : "400",
      color: look.color || "",
      fontSize: `${(look.fontSize * 4) / 3 * scale}px`       // pt to px
    },
    background: backgroundCss(styles[HEADER_TYPE])
  };
}
