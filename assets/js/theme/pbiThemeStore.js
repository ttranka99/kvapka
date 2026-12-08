// assets/js/theme/pbiThemeStore.js
//
// Company Power BI themes (the report theme .json a company hands out): a
// small library in localStorage, one of them active, and the code that applies
// it. Applying changes the preview's theme colors and fonts only
// (visuals/palette.js, elements/elementStyleModel.js). It is NOT exported:
// Power BI draws the real theme itself (decision V-D3).
//
// A theme file is untrusted. parsePbiTheme() reads an allow-list of keys into
// a fresh object with literal keys, so nothing else (a "__proto__" key, a
// script-looking string) is ever copied. The stored list and a project's copy
// go back through the same normaliser.

import { MAX_FILE_BYTES } from "../model/util.js";
import { setThemePalette, setThemeFonts, FONT_NAME } from "../visuals/palette.js";
import {
  defaultElementStyles,
  setDefaultOverrides,
  themeTextOverrides,
  STYLE_TARGETS,
  fieldFor,
  sameValue
} from "../elements/elementStyleModel.js";
import { getElementStyles, setProjectFields } from "../elements/elementStyles.js";

const LIST_KEY = "kvapka-pbi-themes-v1";
const ACTIVE_KEY = "kvapka-pbi-active-v1";
export const MAX_PBI_THEMES = 20;
const MAX_DATA_COLORS = 40;
const MAX_NAME = 60;
const ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const HEX_PATTERN = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;
const TEXT_CLASSES = ["callout", "title", "header", "label"];

/** The kvapka default theme: what "no company theme" (null) draws. Never stored. */
export const KVAPKA_ID = "kvapka";
export const KVAPKA_THEME = Object.freeze({
  id: KVAPKA_ID,
  name: "kvapka",
  dataColors: Object.freeze(["#FB49A3", "#B9A7FF", "#7FD8CB", "#FFC98B", "#8EC5FF", "#F7A1C4", "#A3A7C2", "#FFE58F"]),
  background: "#FFFFFF",
  foreground: "#252423",
  text: Object.freeze({})
});

const own = (o, k) => o !== null && typeof o === "object" && Object.prototype.hasOwnProperty.call(o, k);

// --- Normalising ---------------------------------------------------------

function hexOf(v) {
  if (typeof v !== "string" || !HEX_PATTERN.test(v)) return null;
  const h = v.slice(1).toUpperCase();
  return "#" + (h.length === 3 ? [...h].map(c => c + c).join("") : h);
}

function cleanText(src) {
  const out = {};
  TEXT_CLASSES.forEach(name => {
    const s = own(src, name) ? src[name] : null;
    if (s === null || typeof s !== "object") return;
    const style = {};
    if (own(s, "fontFace") && typeof s.fontFace === "string" && FONT_NAME.test(s.fontFace.trim())) {
      style.fontFace = s.fontFace.trim();
    }
    const size = own(s, "fontSize") ? Number(s.fontSize) : NaN;
    if (Number.isFinite(size) && size >= 6 && size <= 72) style.fontSize = Math.round(size * 10) / 10;
    const color = own(s, "color") ? hexOf(s.color) : null;
    if (color) style.color = color;
    if (Object.keys(style).length) out[name] = style;
  });
  return out;
}

const slug = name => String(name).toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24) || "theme";

/**
 * Rebuilds a theme record from untrusted input, field by field. `text` is the
 * record's own { callout, title, header, label }. Returns null when there is
 * no usable data color.
 */
export function normalizePbiRecord(raw, fallbackName = "Theme") {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const colors = (own(raw, "dataColors") && Array.isArray(raw.dataColors) ? raw.dataColors.slice(0, 1000) : [])
    .map(hexOf).filter(Boolean).slice(0, MAX_DATA_COLORS);
  if (!colors.length) return null;
  const nameRaw = own(raw, "name") && typeof raw.name === "string" ? raw.name.trim() : "";
  const name = (nameRaw || String(fallbackName).trim() || "Theme").slice(0, MAX_NAME);
  let id = own(raw, "id") && typeof raw.id === "string" && ID_PATTERN.test(raw.id) ? raw.id : "pbi-" + slug(name);
  if (id === KVAPKA_ID) id = "pbi-kvapka"; // the id belongs to the built-in default
  const rec = {
    id,
    name,
    dataColors: colors,
    background: hexOf(own(raw, "background") ? raw.background : null) || "#FFFFFF",
    foreground: hexOf(own(raw, "foreground") ? raw.foreground : null) || "#252423",
    text: cleanText(own(raw, "text") ? raw.text : null)
  };
  const accent = hexOf(own(raw, "tableAccent") ? raw.tableAccent : null);
  if (accent) rec.tableAccent = accent;
  return rec;
}

/**
 * Reads a Power BI theme file's text. Returns { ok: true, theme } or
 * { ok: false, error } with an i18n key. `fileName` names a theme that has no
 * "name".
 */
export function parsePbiTheme(text, fileName = "") {
  if (typeof text !== "string" || text.length > MAX_FILE_BYTES) return { ok: false, error: "elements.theme.err.tooLarge" };
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, error: "elements.theme.err.invalidJson" };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return { ok: false, error: "elements.theme.err.notTheme" };
  const base = String(fileName).replace(/\.json$/i, "").replace(/[\\/]/g, "");
  const theme = normalizePbiRecord({
    name: own(data, "name") ? data.name : "",
    dataColors: own(data, "dataColors") ? data.dataColors : null,
    background: own(data, "background") ? data.background : null,
    foreground: own(data, "foreground") ? data.foreground : null,
    tableAccent: own(data, "tableAccent") ? data.tableAccent : null,
    text: own(data, "textClasses") ? data.textClasses : null
  }, base);
  if (!theme) return { ok: false, error: "elements.theme.err.noColors" };
  return { ok: true, theme };
}

// --- The library ---------------------------------------------------------

function readRaw() {
  try {
    const raw = localStorage.getItem(LIST_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeRaw(list) {
  try {
    localStorage.setItem(LIST_KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

let cache = null;
let current = null;      // the record applied now (may not be in the library)

function themes() {
  if (cache === null) {
    const seen = new Set();
    cache = readRaw().slice(0, MAX_PBI_THEMES).map(r => normalizePbiRecord(r))
      .filter(r => r && !seen.has(r.id) && seen.add(r.id));
  }
  return cache;
}

const clone = v => (v === null ? null : JSON.parse(JSON.stringify(v)));

export const getPbiThemes = () => themes().map(clone);

/** The library theme with the same name and colors, or null. */
export function findPbiTheme(rec) {
  const found = themes().find(t => t.name === rec.name && sameValue(t.dataColors, rec.dataColors)
    && t.background === rec.background && t.foreground === rec.foreground);
  return found ? clone(found) : null;
}

/** Adds a theme. A taken id is replaced by a free one. */
export function addPbiTheme(raw) {
  const rec = normalizePbiRecord(raw);
  if (!rec) return { ok: false, error: "elements.theme.err.noColors" };
  const list = themes();
  if (list.length >= MAX_PBI_THEMES) return { ok: false, error: "elements.theme.err.full" };
  const base = rec.id;
  for (let n = 2; list.some(t => t.id === rec.id); n++) rec.id = `${base}-${n}`;
  list.push(rec);
  if (!writeRaw(list)) {
    cache = null;
    return { ok: false, error: "elements.theme.err.saveFailed" };
  }
  return { ok: true, theme: clone(rec) };
}

/** Removes a theme; deleting the active one switches to none. */
export function deletePbiTheme(id) {
  const list = themes();
  if (id === KVAPKA_ID) return { ok: true }; // the default is not in the library
  const i = list.findIndex(t => t.id === id);
  if (i < 0) return { ok: false, error: "elements.theme.err.notFound" };
  const wasActive = current !== null && current.id === id;
  list.splice(i, 1);
  if (!writeRaw(list)) {
    cache = null;
    return { ok: false, error: "elements.theme.err.saveFailed" };
  }
  if (wasActive) setActivePbiTheme(null);
  return { ok: true };
}

// --- The active theme ----------------------------------------------------

/** The record applied now, or null. */
export const getActivePbiTheme = () => clone(current);

function writeActive(id) {
  try {
    if (id === null) localStorage.removeItem(ACTIVE_KEY);
    else localStorage.setItem(ACTIVE_KEY, id);
  } catch {
    /* blocked storage: the theme just doesn't persist */
  }
}

/**
 * Applies a theme (or none): palette, fonts and font defaults, then every
 * style still at the old default follows the new one, and the page is told
 * (kvapka:theme-palette; the Elements mocks, the page background and the
 * canvas redraw on it). Does not touch the library or the stored choice.
 */
export function applyPbiTheme(raw) {
  const rec = raw ? normalizePbiRecord(raw) : null;
  const before = defaultElementStyles();
  current = rec;
  setThemePalette(rec);
  setThemeFonts(rec);
  setDefaultOverrides(rec ? themeTextOverrides(rec.text) : null);
  followDefaults(before, defaultElementStyles());
  if (typeof document !== "undefined" && typeof document.dispatchEvent === "function" && typeof CustomEvent !== "undefined") {
    document.dispatchEvent(new CustomEvent("kvapka:theme-palette"));
  }
}

// A saved field that sat at the old default moves to the new one. A field the
// user changed on purpose keeps its value.
function followDefaults(before, after) {
  const saved = getElementStyles();
  STYLE_TARGETS.forEach(type => {
    const entries = [];
    Object.keys(after[type]).forEach(key => {
      if (sameValue(before[type][key], after[type][key])) return;
      if (fieldFor(type, key) && sameValue(saved[type][key], before[type][key])) entries.push([key, after[type][key]]);
    });
    if (entries.length) setProjectFields(type, entries);
  });
}

/** Chooses a library theme (or null for none), remembers it and applies it. */
export function setActivePbiTheme(id) {
  const rec = id === null ? null : themes().find(t => t.id === id);
  if (id !== null && !rec) return false;
  writeActive(rec ? rec.id : null);
  applyPbiTheme(rec);
  return true;
}

/**
 * Makes a project's theme the active one: re-read through the normaliser,
 * added to the library when it is not there yet (the library may be full, then
 * it is applied for this session only).
 */
export function adoptPbiTheme(raw) {
  const rec = raw ? normalizePbiRecord(raw) : null;
  if (!rec) { setActivePbiTheme(null); return; }
  const known = findPbiTheme(rec) || (addPbiTheme(rec).theme ?? null);
  if (known) setActivePbiTheme(known.id);
  else applyPbiTheme(rec);
}

/** On boot: applies the remembered theme. */
export function initPbiTheme() {
  let id = null;
  try { id = localStorage.getItem(ACTIVE_KEY); } catch { /* none */ }
  const rec = id ? themes().find(t => t.id === id) : null;
  applyPbiTheme(rec || null);
}
