// assets/js/visuals/registry.js
//
// The one place that says what a visual type is. Customize Elements (styles,
// preview, tabs), the visual library, the Power BI export and the exported
// z-order all read it. A new type starts as one new file in this folder plus
// one line below, but a few places still name types: model/page.js
// ZONE_RULES, layout/engine/context.js typeMin(), dnd/project.js
// elementName() (+ its canvas.<type> text) and the click-add handler passed to
// initPalette() in app.js. The export order needs no edit (solve.js
// exportKinds()).
//
// Import direction: elements/, export/, ui/ and layout/engine/solve.js (for
// the export order and z bands) may import this registry; it never imports
// them (descriptors use visuals/styleFields.js, palette.js and previewDom.js
// instead).
//
// A descriptor:
//   {
//     id: "chart",                       // also the key in state and the style set
//     labelKey: "elements.type.chart",   // i18n key of the type's name
//     family: "filter" | "card" | "chart",   // informational for now
//     category: "filters" | "cards" | …,   // its group in the visual library (CATEGORIES)
//     keywords: ["…"],                   // optional: extra search words (any language)
//     icon: "chart",                     // optional sprite id, defaults to id
//     styleFields: [ field… ],           // the Customize Elements fields, in order
//     preview: {
//       size(values) -> [w, h],          // the visual's box on the Customize Elements board, Power BI px
//       applyStyles(frame, values)       // type-specific CSS vars / data attributes
//     },
//     sample: {                          // visual mode: the visual drawn with dummy data
//       defaults(rng) -> sample,         // seeded numbers, texts from t() (visuals/sampleData.js)
//       build(host),                     // the DOM, once, into host
//       fill(host, sample, styles, ctx)  // texts, numbers, colors; no new nodes unless the
//     },                                 // shape changed. ctx: { w, h, tall } of the card
//     pbir: { template, zBase }        // visual.json base, z-index band start
//   }
//
// The canvas layer (ui/canvasVisual.js) builds one frame per card with a
// "sample" hook, fills it from seededSample() and the project's element
// styles, and draws it at Power BI px under the card's controls. A type
// without the hook draws as the plain card.
//
// Reserved for later (not present yet): zones, minSize(theme, zoneKind),
// defaultSize.

import { slicer } from "./slicer.js";
import { kpi } from "./kpi.js";
import { chart } from "./chart.js";

// Display order: the order of the Customize Elements tabs.
const VISUALS = [slicer, kpi, chart];
const BY_ID = new Map(VISUALS.map(v => [v.id, v]));

/** The descriptor of `type`, or null for a type this build doesn't know. */
export const getVisual = type => BY_ID.get(type) || null;

/** Type ids in display order. */
export const visualTypes = () => VISUALS.map(v => v.id);

export const allVisuals = () => VISUALS.slice();

// The visual library's groups (ui/palette.js, ui/leftPanel.js), in display
// order. They follow the Power BI families, so a new type only names its
// category and lands in the right group with no panel code. Every group has
// a sprite icon (#i-cat-<id>) already, empty ones are just not shown.
export const CATEGORIES = [
  { id: "filters", icon: "cat-filters", labelKey: "library.cat.filters" },
  { id: "cards", icon: "cat-cards", labelKey: "library.cat.cards" },
  { id: "barColumn", icon: "cat-barColumn", labelKey: "library.cat.barColumn", parent: "charts" },
  { id: "lineArea", icon: "cat-lineArea", labelKey: "library.cat.lineArea", parent: "charts" },
  { id: "pieDonut", icon: "cat-pieDonut", labelKey: "library.cat.pieDonut", parent: "charts" },
  { id: "tableMatrix", icon: "cat-tableMatrix", labelKey: "library.cat.tableMatrix" },
  { id: "maps", icon: "cat-maps", labelKey: "library.cat.maps" },
  { id: "other", icon: "cat-other", labelKey: "library.cat.other" },
];
const CATEGORY_IDS = new Set(CATEGORIES.map(c => c.id));

/** A descriptor's group id. A missing or unknown category is "other", so a
 *  typo still shows the type somewhere. */
export const categoryOf = visual => (CATEGORY_IDS.has(visual?.category) ? visual.category : "other");

// A variant's group: its own category when it names one, else its descriptor's.
const variantCategory = (visual, variant) => (CATEGORY_IDS.has(variant?.category) ? variant.category : categoryOf(visual));

/**
 * The groups that have members, in CATEGORIES order, each with its visuals in
 * display order: [{ id, icon, labelKey, visuals: [descriptor…] }]. `visuals`
 * defaults to the registry; tests pass their own list.
 *
 * A descriptor whose variants name categories (the chart's kinds) appears in
 * every group one of them names, as a copy holding only that group's
 * variants. The slicer's variants name none, so it stays whole in Filters.
 */
export function categories(visuals = VISUALS) {
  return CATEGORIES
    .map(c => ({
      ...c,
      visuals: visuals.flatMap(v => {
        if (!v.variants?.length) return categoryOf(v) === c.id ? [v] : [];
        const own = v.variants.filter(x => variantCategory(v, x) === c.id);
        if (!own.length) return [];
        return [own.length === v.variants.length ? v : { ...v, variants: own }];
      })
    }))
    .filter(c => c.visuals.length > 0);
}

// The strip's families: groups naming the same `parent` share one strip row
// (and one card, which heads each group).
const FAMILIES = { charts: { icon: "chart", labelKey: "library.cat.charts" } };

/**
 * The strip's rows: categories() with the groups of one family merged, in the
 * place of its first group, into { id, icon, labelKey, members: [group ids],
 * visuals }. Groups without a parent pass through.
 */
export function stripGroups(groups = categories()) {
  const out = [];
  for (const g of groups) {
    if (!FAMILIES[g.parent]) { out.push(g); continue; }
    let family = out.find(f => f.id === g.parent);
    if (!family) out.push(family = { id: g.parent, ...FAMILIES[g.parent], members: [], visuals: [] });
    family.members.push(g.id);
    family.visuals.push(...g.visuals);
  }
  return out;
}

/** How many library rows a group shows: one per variant, one for a type with none. */
export const itemCount = group => (group?.visuals || []).reduce((n, v) => n + (v.variants?.length || 1), 0);
