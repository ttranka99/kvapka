// assets/js/export/styleToPbir.js
//
// Turns a type's element styles (elements/elementStyleModel.js) into the
// `visual` block of a PBIR visual.json. The base is the fixed template from
// visualTemplates.js (reached through the visual registry), which also holds what the editor doesn't expose
// (pendingChangesIcon, stylePreset, drillFilterOtherVisuals…).
//
// Only changed objects are written over it. If any field of an object is off
// its default, all its editable fields are written, so Power BI draws what
// the preview showed, not a mix with its own defaults. An untouched object
// stays as in the template, so an uncustomized project exports byte-for-byte
// as before.

import { getVisual } from "../visuals/registry.js";
import { fieldsFor, CONTAINER_OBJECTS, sameValue, PAGE_TYPE, PAGE_FIELDS, resolveStyles, baseOf, isKindTarget, changedKeys } from "../elements/elementStyleModel.js";

export const literal = value => ({ expr: { Literal: { Value: value } } });

function encodeColor(color) {
  const expr = color.mode === "hex"
    ? { Literal: { Value: `'${color.hex}'` } }
    : { ThemeDataColor: { ColorId: color.id, Percent: color.percent } };
  return { solid: { color: { expr } } };
}

function encode(field, value) {
  switch (field.kind) {
    case "number": return literal(`${value}D`);
    case "bool": return literal(value ? "true" : "false");
    case "color": return encodeColor(value);
    default: return literal(`'${value}'`);        // enum, font
  }
}

/**
 * The `objects` block of a page.json: the page background (canvas colour and
 * transparency). Always written, defaults included, so Power BI shows the
 * colour the editor's canvas showed (page schema 2.1.0 PageFormattingObjects:
 * background is [{ properties: { color, transparency } }]).
 * @param {object} styles  the whole style set
 */
export function buildPageObjects(styles) {
  const values = styles[PAGE_TYPE];
  const properties = {};
  PAGE_FIELDS.forEach(field => {
    properties[field.key.split(".")[1]] = encode(field, values[field.key]);
  });
  return { background: [{ properties }] };
}

/**
 * The `visual` block for one element type or chart kind ("chart.pie"), or
 * null for a type the registry doesn't know. A kind's values are resolved
 * from its type (resolveStyles). An object of the kind's own settings is
 * written once a field of it was set for that kind, even at the default: the
 * default is what kvapka draws, not necessarily Power BI's.
 * @param {string} type  a type or a kind target
 * @param {object} styles  the whole style set (every target)
 */
export function buildVisual(type, styles) {
  const descriptor = getVisual(baseOf(type));
  if (!descriptor) return null;
  const visual = structuredClone(descriptor.pbir.template);
  const values = resolveStyles(styles, type);
  const own = new Set(isKindTarget(type) ? changedKeys(styles, type) : []);
  const baseKeys = new Set(descriptor.styleFields.map(f => f.key));

  // The fields, grouped by the PBIR object they belong to.
  const byObject = new Map();
  fieldsFor(type).forEach(field => {
    const object = field.key.split(".")[0];
    if (!byObject.has(object)) byObject.set(object, []);
    byObject.get(object).push(field);
  });

  byObject.forEach((fields, object) => {
    const kindOnly = fields.every(f => !baseKeys.has(f.key));
    if (kindOnly ? !fields.some(f => own.has(f.key)) : fields.every(f => sameValue(values[f.key], f.default))) return;

    const home = CONTAINER_OBJECTS.includes(object) ? "visualContainerObjects" : "objects";
    visual[home] ??= {};
    visual[home][object] ??= [{ properties: {} }];
    const properties = visual[home][object][0].properties ??= {};
    fields.forEach(field => {
      properties[field.key.split(".")[1]] = encode(field, values[field.key]);
    });
  });

  return visual;
}
