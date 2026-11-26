// assets/js/ui/inspectorPlace.js
//
// Where the floating inspector sits on the stage: the top-right corner by
// default, the bottom-right one when the top would cover the selected
// element. Pure arithmetic on rects ({ left, top, right, bottom }, any common
// origin), so it tests without a DOM.

/** The area two rects share (0 when they only touch or miss). */
export function overlapArea(a, b) {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}

/**
 * The card's rect in each corner. `stage` is the stage box; `size` the
 * card's { w, h }. `topY` is the card's top edge when it sits at the top (below
 * the tab strip), `bottomY` its bottom edge when it sits at the bottom (above
 * the fit chip); `inset` the gap to the right edge.
 */
export function cornerRects({ stage, size, inset, topY, bottomY }) {
  const right = stage.right - inset;
  const left = right - size.w;
  return {
    top: { left, right, top: topY, bottom: topY + size.h },
    bottom: { left, right, top: bottomY - size.h, bottom: bottomY }
  };
}

/**
 * "top" or "bottom". The top corner wins unless it covers `target` (the
 * selected element's rect). If the bottom is clear it takes it; if both cover
 * it, the one with less overlap does, and a tie stays at the top. No target
 * (nothing measurable) stays at the top.
 */
export function pickCorner(target, rects) {
  if (!target) return "top";
  const top = overlapArea(rects.top, target);
  if (top === 0) return "top";
  const bottom = overlapArea(rects.bottom, target);
  return bottom < top ? "bottom" : "top";
}
