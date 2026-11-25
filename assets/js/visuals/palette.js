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

// The theme color slots as the preview draws them (Power BI's default theme).
// ColorId 0 is the background, 1 the foreground, 2+ the data colors. In
// Power BI they follow the report's own theme.
export const THEME_COLORS = [
  "#FFFFFF", "#252423", "#118DFF", "#12239E", "#E66C37",
  "#6B007B", "#E044A7", "#744EC2", "#D9B300", "#D64550"
];

function mix(hexValue, target, amount) {
  const n = parseInt(hexValue.slice(1), 16);
  const channel = shift => {
    const c = (n >> shift) & 255;
    return Math.round(c + (target - c) * amount);
  };
  return "#" + [16, 8, 0].map(s => channel(s).toString(16).padStart(2, "0")).join("").toUpperCase();
}

/** A color value as the hex the preview draws (the default Power BI theme). */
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
