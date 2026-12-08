// assets/js/visuals/palette.js
//
// Fonts and theme colors as the preview draws them, plus the color helpers.
// Kept apart from elements/elementStyleModel.js (which re-exports all of it)
// so the visual descriptors can use them without an import cycle.

// Power BI's built-in fonts, with the CSS stack the preview uses for each.
export const FONTS = {
  "Segoe UI": "'Segoe UI', system-ui, sans-serif",
  "Segoe UI Semibold": "'Segoe UI Semibold', 'Segoe UI', system-ui, sans-serif",
  "Segoe UI Light": "'Segoe UI Light', 'Segoe UI', system-ui, sans-serif",
  "Arial": "Arial, Helvetica, sans-serif",
  "Arial Black": "'Arial Black', Arial, sans-serif",
  "Calibri": "Calibri, Carlito, sans-serif",
  "Candara": "Candara, Calibri, sans-serif",
  "Consolas": "Consolas, 'Courier New', monospace",
  "Corbel": "Corbel, Calibri, sans-serif",
  "Courier New": "'Courier New', Courier, monospace",
  "DIN": "DIN, 'D-DIN', Bahnschrift, sans-serif",
  "Georgia": "Georgia, serif",
  "Tahoma": "Tahoma, Verdana, sans-serif",
  "Times New Roman": "'Times New Roman', Times, serif",
  "Trebuchet MS": "'Trebuchet MS', sans-serif",
  "Verdana": "Verdana, sans-serif"
};

// The theme color slots as the preview draws them (the kvapka default theme:
// signature pink and a pastel set). ColorId 0 is the background, 1 the
// foreground, 2+ the data colors. In Power BI they follow the report's own theme.
export const THEME_COLORS = [
  "#FFFFFF", "#252423", "#FB49A3", "#B9A7FF", "#7FD8CB",
  "#FFC98B", "#8EC5FF", "#F7A1C4", "#A3A7C2", "#FFE58F"
];

// The kvapka default slots, kept apart so "no company theme" can restore them.
const DEFAULT_COLORS = Object.freeze([...THEME_COLORS]);
const BUILTIN_FONTS = new Set(Object.keys(FONTS));

/**
 * Points the theme slots at a company Power BI theme (theme/pbiThemeStore.js),
 * or back at the defaults with null. THEME_COLORS stays the same array of the
 * same length: stored color ids are capped by it (normalizeColor).
 * Slot 0 is the background, 1 the foreground, 2-9 the first 8 data colors.
 */
export function setThemePalette(rec) {
  const next = DEFAULT_COLORS.map((fallback, i) => {
    if (!rec) return fallback;
    if (i === 0) return rec.background || fallback;
    if (i === 1) return rec.foreground || fallback;
    return rec.dataColors?.[i - 2] || fallback;
  });
  next.forEach((c, i) => { THEME_COLORS[i] = c; });
}

/**
 * Adds the fonts a company theme names as extra FONTS entries (the preview
 * falls back to Segoe UI where the machine lacks them) and removes the ones
 * the last theme added. Returns the font names now added.
 */
export function setThemeFonts(rec) {
  Object.keys(FONTS).forEach(name => { if (!BUILTIN_FONTS.has(name)) delete FONTS[name]; });
  const added = [];
  Object.values(rec?.text || {}).forEach(style => {
    const name = style?.fontFace;
    if (typeof name !== "string" || !FONT_NAME.test(name) || Object.prototype.hasOwnProperty.call(FONTS, name)) return;
    FONTS[name] = `'${name}', 'Segoe UI', sans-serif`;
    added.push(name);
  });
  return added;
}

// The same rule parsePbiTheme applies, so a stored name is always safe in CSS.
export const FONT_NAME = /^[\p{L}\p{N} -]{1,60}$/u;

function mix(hexValue, target, amount) {
  const n = parseInt(hexValue.slice(1), 16);
  const channel = shift => {
    const c = (n >> shift) & 255;
    return Math.round(c + (target - c) * amount);
  };
  return "#" + [16, 8, 0].map(s => channel(s).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** A color value as the hex the preview draws (the active theme). */
export function resolveColor(value) {
  if (!value) return "#000000";
  if (value.mode === "hex") return value.hex;
  const base = THEME_COLORS[value.id] ?? "#000000";
  const p = value.percent || 0;
  return p > 0 ? mix(base, 255, p) : p < 0 ? mix(base, 0, -p) : base;
}

export function rgba(hexValue, alpha) {
  const n = parseInt(hexValue.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(alpha * 1000) / 1000})`;
}
