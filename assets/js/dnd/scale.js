// assets/js/dnd/scale.js
//
// The one screen-px-per-canvas-px the pointer code uses (the drag, its
// feedback layer, the resize handles), so they never disagree mid-move.

import * as state from "../state/state.js";
import { cameraK } from "../ui/camera.js";
import { visualScale as visual } from "../ui/cameraMath.js";

/**
 * Screen px per canvas px as the sheet is on screen now: EFFECTIVE_SCALE
 * times the camera's FLIP scale k (ui/camera.js), which is 1 at rest and
 * eases to 1 during a camera move. A drag that starts mid-move maps right.
 */
export function visualScale() {
  return visual(state.EFFECTIVE_SCALE, cameraK());
}
