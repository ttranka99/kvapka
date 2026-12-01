// assets/js/theme/layoutControls.js
//
// The card of Custom Layout: the fields of the selected part only, built by
// the rows both editors share (elements/styleControls.js buildFieldControls).
// Which fields a part has follows from themeModel's FIELDS (fieldRegion), so a
// new tunable shows up in its part with no code here:
//   page    — canvas, margins and gaps, the per-row range, the grid, and the
//             slicer placement while the layout is new;
//   header  — its height and width (its side is set by dragging it, HD5);
//   slicers — row height and widths, or the column's widths;
//   a KPI band — its height and the gap above it;
//   charts  — the chart minimums.
// What only fills a new page (cards per row, the cards a band starts with)
// is one "Cards on a new page" group, under the part it fills.
//
// The card never writes the theme. Every edit goes through ctx (edit, commit,
// reset), as in Customize Elements.

import { FIELD_BY_KEY, GROUPS, PLACEMENTS, fieldsFor, fieldLabel, fieldHint, fieldRegion, placementLabel } from "./themeModel.js";
import { PAGE } from "./layoutBoard.js";
import { buildFieldControls } from "../elements/styleControls.js";
import { t } from "../i18n/i18n.js";

const PART_REGIONS = {
  title: ["title"],
  slicers: ["slicer", "slicer-column"],
  kpi: ["kpi"],
  charts: ["charts"]
};
const START = "start";                                   // the "Cards on a new page" group
const START_KEYS = new Set(["defaultSlicersPerRow", "defaultKpisPerRow"]);
const GAP_OPTIONS = ["auto", "small", "block"];
// Fields of the selected section itself, not of the theme.
const GAP_BEFORE = "section.gapBefore";
const CARD_COUNT = "section.defaultCount";

const partType = key => (key === PAGE ? PAGE : key.split(":")[0]);
const sectionOf = (theme, key) => (key === PAGE || key === "title" ? null : theme.sections.find(s => `${s.type}:${s.id}` === key));

/** The fields of part `key`: theme FIELDS plus the section's own. */
export function fieldsForPart(theme, key, { placementEditable = false } = {}) {
  const type = partType(key);
  const regions = PART_REGIONS[type];
  const fields = fieldsFor(theme.placement)
    .filter(f => {
      const region = fieldRegion(f, theme.placement);
      return regions ? regions.includes(region) : !Object.values(PART_REGIONS).flat().includes(region);
    })
    .map(f => ({ ...f, kind: "number", group: START_KEYS.has(f.key) ? START : f.group }));
  if (type === PAGE && placementEditable) fields.unshift({ key: "placement", kind: "choice", group: "canvas", options: PLACEMENTS });
  if (type === "slicers" || type === "kpi") fields.push({ key: GAP_BEFORE, kind: "choice", group: type === "kpi" ? "kpis" : "slicers", options: GAP_OPTIONS });
  if (type === "kpi") fields.push({ key: CARD_COUNT, kind: "number", group: START, min: 0, max: 12, step: 1 });
  return fields;
}

/** The value of each field of part `key` in `theme`, as the controls show it. */
export function valuesForPart(theme, key, fields) {
  const section = sectionOf(theme, key);
  const values = {};
  fields.forEach(f => {
    if (f.key === GAP_BEFORE) values[f.key] = section?.gapBefore;
    else if (f.key === CARD_COUNT) values[f.key] = section?.defaultCount;
    else values[f.key] = f.percent ? Math.round(theme[f.key] * 100) : theme[f.key];
  });
  return values;
}

/**
 * The theme patch an edit [[key, value], …] of part `key` makes: FIELDS
 * clamped and on their step, a section's own fields on that section.
 */
export function patchForPart(theme, key, entries) {
  const patch = {};
  let section = sectionOf(theme, key);
  entries.forEach(([field, raw]) => {
    if (field === "placement") { patch.placement = raw; return; }
    if (field === GAP_BEFORE) { section = { ...section, gapBefore: raw }; return; }
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    if (field === CARD_COUNT) { section = { ...section, defaultCount: Math.max(0, Math.min(12, Math.round(n))) }; return; }
    const f = FIELD_BY_KEY[field];
    if (f) patch[field] = f.percent ? Math.min(f.max, Math.max(f.min, n)) / 100 : Math.min(f.max, Math.max(f.min, Math.round(n)));
  });
  if (section && section !== sectionOf(theme, key)) patch.sections = theme.sections.map(s => (s.id === section.id && s.type === section.type ? section : s));
  return patch;
}

/** The fields of part `key` whose value differs between `theme` and `base`. */
export function changedForPart(theme, base, key, fields) {
  const now = valuesForPart(theme, key, fields);
  const was = valuesForPart(base, key, fields);
  return new Set(fields.map(f => f.key).filter(k => was[k] !== undefined && now[k] !== was[k]));
}

/**
 * Fills `pane` with the fields of part `key`. ctx: { edit(entries,
 * transient), commit(), reset(keys), collapsed }. Returns { fields, sync(theme, base) }.
 */
export function buildLayoutControls(pane, theme, key, ctx, options) {
  const fields = fieldsForPart(theme, key, options);
  const groups = [...GROUPS, { id: START, get label() { return t("editor.group.start"); } }]
    .filter(g => fields.some(f => f.group === g.id));
  const label = k => {
    if (k === "placement") return t("editor.placement");
    if (k === GAP_BEFORE) return t("editor.band.gapBefore");
    if (k === CARD_COUNT) return t("editor.band.count");
    return fieldLabel(FIELD_BY_KEY[k], theme.placement);
  };
  const optionLabel = o => (PLACEMENTS.includes(o) ? placementLabel(o) : t(`editor.band.gap${o[0].toUpperCase()}${o.slice(1)}`));
  const controls = buildFieldControls(pane, { fields, groups, label, optionLabel }, { ...ctx, hover: () => {} });
  // A field's hint is its label's tooltip: one place, not two.
  fields.forEach(f => {
    const hint = f.key === GAP_BEFORE ? t("editor.band.gapBeforeHint")
      : f.key === "titleWidth" ? `0 = ${t("header.fullWidth")}`
      : FIELD_BY_KEY[f.key] && fieldHint(FIELD_BY_KEY[f.key], theme.placement);
    const node = pane.querySelector(`label[for="el-input-${CSS.escape(f.key)}"]`);
    if (hint && node) node.title = hint;
  });
  return {
    fields,
    sync(next, base) { controls.sync(valuesForPart(next, key, fields), changedForPart(next, base, key, fields)); }
  };
}
