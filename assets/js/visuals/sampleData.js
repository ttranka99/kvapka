// assets/js/visuals/sampleData.js
//
// The dummy data visual mode draws each visual with. Seeded by the element's
// id and props.sample.seed, so a visual keeps the same numbers on every render
// and reload, and two visuals differ. Only the titles and label the user typed
// (props.sample) win over the defaults; categories, values and items are always generated. Nothing here is exported to Power BI.

import { getVisual } from "./registry.js";
import { cleanSample } from "../model/page.js";

// FNV-1a over the string's UTF-16 units: a stable 32-bit seed.
function hashString(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 seeded from a string: a function giving numbers in [0, 1). */
export function rng(seedString) {
  let a = hashString(String(seedString));
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The sample of element `elementId` of `type`: the descriptor's defaults for
 * this id and seed, with the user's titles and label over them. Null for a
 * type without a sample hook.
 */
export function seededSample(type, elementId, existingSample) {
  const hook = getVisual(type)?.sample;
  if (!hook) return null;
  const user = cleanSample(existingSample);
  const random = rng(type + "|" + elementId + ":" + (user.seed || 0));
  const sample = hook.defaults(random);
  for (const key of ["xTitle", "yTitle", "label"]) if (user[key]) sample[key] = user[key];
  return sample;
}
