// assets/js/visuals/sampleData.js
//
// The dummy data visual mode draws each visual with. Seeded by the element's
// id, so a visual keeps the same numbers on every render and every reload,
// and two visuals differ. What the user typed (props.sample) wins over the
// seeded value, key by key. Nothing here is exported to Power BI.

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
 * this id, with the user's `existingSample` (props.sample) over them. Null for
 * a type without a sample hook. A chart's values follow its categories: more
 * categories than numbers get more seeded numbers, fewer cut them.
 */
export function seededSample(type, elementId, existingSample) {
  const hook = getVisual(type)?.sample;
  if (!hook) return null;
  const random = rng(type + "|" + elementId);
  const sample = hook.defaults(random);
  Object.assign(sample, cleanSample(existingSample));
  if (Array.isArray(sample.categories) && Array.isArray(sample.values)) {
    while (sample.values.length < sample.categories.length) sample.values.push(Math.round(10 + random() * 85));
    sample.values.length = sample.categories.length;
  }
  return sample;
}
