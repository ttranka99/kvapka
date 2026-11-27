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
import { color, num, hex } from "../visuals/styleFields.js";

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

// Everything Customize Elements edits and normalize repairs: the page first,
// then the visuals.
export const STYLE_TARGETS = [PAGE_TYPE, ...ELEMENT_TYPES];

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
  ...Object.fromEntries(allVisuals().map(v => [v.id, v.styleFields]))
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
 * The groups this type has fields in, in display order. A group's switch is
 * dropped where the type has no such field (the page's background is always
 * on).
 */
export function groupsFor(type) {
  const used = new Set(fieldsFor(type).map(f => f.group));
  return GROUPS.filter(g => used.has(g.id))
    .map(g => (g.showKey && !fieldFor(type, g.showKey) ? { ...g, showKey: null } : g));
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
  return out;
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
    const values = isObject(src[type]) ? src[type] : {};
    out[type] = {};
    fieldsFor(type).forEach(f => {
      out[type][f.key] = Object.prototype.hasOwnProperty.call(values, f.key)
        ? normalizeValue(f, values[f.key])
        : clone(f.default);
    });
  });
  return out;
}

export const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The keys of `type` whose value differs from the default. */
export function changedKeys(styles, type) {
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
