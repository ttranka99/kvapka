// assets/js/theme/layoutDrag.js
//
// Direct manipulation in Custom Layout: an edge handle sets one field, a
// part's grip moves it in the section stack (and the header to a side, HD5).
// Both run on one pointer loop (track): one tick per frame, Escape cancels.
//
// The stack logic is pure and tested headless (.specs/harness/hd3-editor,
// hd5-editor). `g` is the section walk the engine returns as solve().layout:
// g.sections is the drawn stack, which may leave out a section that takes no
// room (an empty band) or stands beside it (the slicer column).

import { TITLE_ALIGNS } from "./themeModel.js";

// A section's identity. The title has no id, so a missing id and null are one.
export const isSection = (s, type, id) => s.type === type && (s.id ?? null) === (id ?? null);

// An order+shape fingerprint, to tell a real move from a drop back where it started.
const signature = list => list.map(s => `${s.type}:${s.id ?? ""}:${s.rows ?? ""}`).join("|");

/** Each drawn entry's index in the raw `sections` (both in stack order). */
export function mapPlacedToRaw(sections, placed) {
  const rawIndex = [];
  let pi = 0;
  sections.forEach((s, i) => {
    if (pi >= placed.length) return;
    const p = placed[pi];
    if (isSection(s, p.type, p.id)) { rawIndex.push(i); pi++; }
  });
  return rawIndex;
}

// The section at `fromRaw`, put just before what sits at `beforeRaw` (an
// index into the original array).
function moveSection(sections, fromRaw, beforeRaw) {
  const list = sections.slice();
  const [item] = list.splice(fromRaw, 1);
  list.splice(fromRaw < beforeRaw ? beforeRaw - 1 : beforeRaw, 0, item);
  return list;
}

/**
 * Ctrl+Up/Down on a grip: `theme`'s sections with that section one drawn
 * slot up or down, or null when nothing moves. Ctrl+Left/Right on the
 * header's grip (`axis` "x"): its next side (TITLE_ALIGNS), or null at an end.
 */
export function sectionsMovedOneSlot(theme, g, type, id, direction, axis = "y") {
  if (axis === "x") return type === "title" ? TITLE_ALIGNS[TITLE_ALIGNS.indexOf(theme.titleAlign) + direction] ?? null : null;
  const sections = theme.sections;
  const rawIndex = mapPlacedToRaw(sections, g.sections);
  const gi = g.sections.findIndex(s => isSection(s, type, id));
  const ni = gi + direction;
  if (gi === -1 || ni < 0 || ni >= g.sections.length) return null;
  const next = moveSection(sections, rawIndex[gi], direction < 0 ? rawIndex[ni] : rawIndex[ni] + 1);
  return signature(next) === signature(sections) ? null : next;
}

/**
 * Every place a dragged section can land, fixed at the press: { y, invalid,
 * apply() → theme patch }, with `align`, x0, x1 for the header (each slot in
 * three thirds of the usable width). "Boundary" slots sit between drawn
 * entries; "split" slots inside a run of charts split that charts section
 * around the dragged one. The slot it came from (on its side) is invalid.
 */
export function buildDropSlots(theme, g, rawIndex, sections, draggedType, draggedRaw) {
  const original = signature(sections);
  const slots = [];
  const boundaryY = k => {
    if (g.sections.length === 0) return theme.margin;
    if (k === 0) return g.sections[0].top;
    if (k === g.sections.length) return g.sections[g.sections.length - 1].bottom;
    return (g.sections[k - 1].bottom + g.sections[k].top) / 2;
  };
  for (let k = 0; k <= g.sections.length; k++) {
    const next = moveSection(sections, draggedRaw, k < rawIndex.length ? rawIndex[k] : sections.length);
    slots.push({ kind: "boundary", y: boundaryY(k), invalid: signature(next) === original, apply: () => ({ sections: next }) });
  }
  g.sections.forEach((entry, gi) => {
    if (entry.type !== "charts") return;
    const { startRow, count } = entry.group;
    const groupRaw = rawIndex[gi];
    for (let r = 1; r < count; r++) {
      const y = (g.rowTops[startRow + r - 1] + g.rowHeights[startRow + r - 1] + g.rowTops[startRow + r]) / 2;
      slots.push({
        kind: "split",
        y,
        invalid: false,
        apply: () => {
          const orig = sections[groupRaw];
          const first = { ...orig, rows: r };
          // normalizeTheme() renames the id on a collision; it only differs from `first`.
          const second = { ...orig, rows: orig.rows === null ? null : orig.rows - r, id: `${orig.id}-split` };
          const list = sections.slice();
          const [dragged] = list.splice(draggedRaw, 1);
          list.splice(groupRaw > draggedRaw ? groupRaw - 1 : groupRaw, 1, first, dragged, second);
          return { sections: list };
        }
      });
    }
  });
  if (draggedType !== "title") return slots;
  const usable = theme.canvasWidth - 2 * theme.margin;
  return slots.flatMap(slot => TITLE_ALIGNS.map((align, i) => ({
    ...slot,
    align,
    x0: theme.margin + usable * i / 3,
    x1: theme.margin + usable * (i + 1) / 3,
    invalid: slot.invalid && align === theme.titleAlign,
    apply: () => ({ ...slot.apply(), titleAlign: align })
  })));
}

/** The slot nearest the pointer's y; among a header's thirds, the nearest x. */
export function pickSlot(slots, y, x = 0) {
  let best = null;
  let bestDist = Infinity;
  let bestSide = Infinity;
  slots.forEach(s => {
    const d = Math.abs(y - s.y);
    const side = s.align ? Math.max(s.x0 - x, 0, x - s.x1) : 0;
    if (d < bestDist || (d === bestDist && side < bestSide)) { bestDist = d; bestSide = side; best = s; }
  });
  return best;
}

/** The value a handle lands on, `delta` screen px from the press at scale k. */
export const handleValue = (handle, delta, k) => handle.start + (delta / k) * handle.sign * handle.factor;

// --- the pointer loop -------------------------------------------------------------

/**
 * Follows the pointer from `event` until it is released: frame(e) once per
 * animation frame with the newest move, end() on release, cancel() on
 * Escape or a lost pointer. While it runs, body.is-layout-dragging.
 */
function track(event, { frame, end, cancel }) {
  event.preventDefault();
  event.stopPropagation();
  let raf = null;
  let latest = null;
  const tick = () => { raf = null; if (latest) frame(latest); };
  const move = e => { latest = e; if (raf === null) raf = requestAnimationFrame(tick); };
  const stop = () => {
    if (raf !== null) cancelAnimationFrame(raf);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", lost);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove("is-layout-dragging");
  };
  // Lands on the pointer's last position, not the last drawn frame.
  const up = () => { if (raf !== null) tick(); stop(); end(); };
  const lost = () => { stop(); cancel(); };
  // Capture phase: Escape aborts the drag only, not the section.
  const key = e => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    lost();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", lost);
  window.addEventListener("keydown", key, true);
  document.body.classList.add("is-layout-dragging");
}

/**
 * An edge handle's drag. set(value) each frame (a transient edit, R5: it
 * follows the pointer), commit() at the end, revert() on Escape.
 */
export function dragHandle(handle, event, { scale, set, commit, revert }) {
  if (event.button !== 0) return;
  const start = handle.axis === "x" ? event.clientX : event.clientY;
  track(event, {
    frame: e => set(handleValue(handle, (handle.axis === "x" ? e.clientX : e.clientY) - start, scale)),
    end: commit,
    cancel: revert
  });
}

/**
 * A part's grip drag. follow(box, point) gets, each frame, where the lifted
 * part is (canvas px: up and down the sheet, the header sideways too) and the
 * pointer held to that (client px);
 * preview(patch | null) shows the stack with the nearest slot applied (null:
 * as it was), drop(patch) keeps it, and nothing changes on Escape or a drop
 * back where it was. sheetRect() and scale() are read live: the camera moves
 * the sheet under the drag.
 */
export function dragSection(part, event, { theme, g, sheetRect, scale, follow, preview, drop }) {
  if (event.button !== 0) return;
  const sections = theme.sections;
  const draggedRaw = sections.findIndex(s => isSection(s, part.type, part.id));
  if (draggedRaw === -1) return;
  const slots = buildDropSlots(theme, g, mapPlacedToRaw(sections, g.sections), sections, part.type, draggedRaw);
  const { x, y, w, h } = part.rect;
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
  // The pointer in canvas px, with the sheet's rect and scale it was read at.
  const at = e => {
    const r = sheetRect();
    const s = scale();
    return { x: (e.clientX - r.left) / s, y: (e.clientY - r.top) / s, r, s };
  };
  const press = at(event);
  const grab = { x: press.x - x, y: press.y - y };
  let chosen = null;
  track(event, {
    frame: e => {
      const p = at(e);
      // Up and down the sheet; the header sideways too, inside the usable width.
      const box = {
        x: part.type !== "title" ? x : clamp(p.x - grab.x, theme.margin, theme.canvasWidth - theme.margin - w),
        y: clamp(p.y - grab.y, 0, theme.canvasHeight - h),
        w,
        h
      };
      follow(box, { x: p.r.left + (box.x + grab.x) * p.s, y: p.r.top + (box.y + grab.y) * p.s });
      const slot = pickSlot(slots, p.y, p.x);
      if (slot === chosen) return;
      chosen = slot;
      preview(slot && !slot.invalid ? slot.apply() : null);
    },
    end: () => drop(chosen && !chosen.invalid ? chosen.apply() : null),
    cancel: () => drop(null)
  });
}
