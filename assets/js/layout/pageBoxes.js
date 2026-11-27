// The exported boxes of one page, computed from its snapshot (the shape
// captureSnapshot() returns, state/tabs.js: { page, theme, warnings }).
//
// A thin wrapper over the engine's pageBoxes(). It reads the snapshot's page
// and theme and touches no live state, so it can run for any tab. Nothing is
// raised as a warning: conditions come back as diagnostics.

import { pageBoxes } from "./engine/solve.js";

// z-index bands mirror the demo export: charts at the bottom (0+), slicers
// above them (1000+), KPI cards on top (8000+). The engine sets them.

/**
 * Returns { boxes, ids, diagnostics, canvas } (ids[i] is the element of boxes[i]):
 *   boxes: [{ kind: "chart"|"slicer"|"kpi", x, y, width, height, z, tabOrder }]
 *     in export order (charts, then slicers, then KPIs), or null when the
 *     page is invalid (a slicer row or KPI band overflows, so the layout
 *     renders nothing for it);
 *   diagnostics: the conditions that hold, [{ code, severity, message }];
 *   canvas: the page's { width, height }.
 */
export function collectPageBoxes(snapshot) {
  return pageBoxes(snapshot.page, snapshot.theme);
}
