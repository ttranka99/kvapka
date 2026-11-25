// assets/js/visuals/registry.js
//
// The one place that says what a visual type is. Customize Elements (styles,
// preview, tabs), the Power BI export and the exported z-order all read it, so
// a new visual type is one new file in this folder plus one line below.
//
// Import direction: elements/ and export/ may import this registry; it never
// imports them (descriptors use visuals/styleFields.js, palette.js and
// previewDom.js instead).
//
// A descriptor:
//   {
//     id: "chart",                       // also the key in state and the style set
//     labelKey: "elements.type.chart",   // i18n key of the type's name
//     family: "filter" | "card" | "chart",   // informational for now
//     styleFields: [ field… ],           // the Customize Elements fields, in order
//     preview: {
//       size(values) -> [w, h],          // the mock's frame in Power BI px
//       build(mock),                     // fills the mock once
//       applyStyles(frame, values)       // type-specific CSS vars / data attributes
//     },
//     pbir: { template, zBase }        // visual.json base, z-index band start
//   }
//
// Reserved for phase B (not present yet): zones, minSize(theme, zoneKind),
// defaultSize, props (title, titleSize, …), canvas.render(el, box, mode).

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
