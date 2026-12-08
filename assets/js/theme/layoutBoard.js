// assets/js/theme/layoutBoard.js
//
// The Custom Layout preview: a sample page solved by the real layout engine
// (layout/engine/solve.js) for the draft theme, drawn as Studio draws its
// sheet. The sheet is the page, each card is a Studio visual layer
// (ui/canvasVisual.js), and the header is Studio's header block. So the
// preview shows exactly what the canvas does: compact or filled rows, row
// seams, a header sharing its slot.
//
// On top lie the layout's parts, which are what the controls edit: the
// header, the slicers, each KPI band, each run of charts. Nothing selected is
// the page. A selected part shows its handles (an edge drag sets one field)
// and, if it can move, its grip (drag it up or down the stack, Ctrl+arrows).
//
// The board only draws and reports, as elements/board.js does. Choosing,
// dragging and editing are the caller's: onPick(key) for a click, onHandle(
// handle, event) and onGrip(part, event) for a press, onGripKey(part, dir,
// axis) for Ctrl+arrows on a grip.
//
// The board has its own instance of Studio's camera (ui/camera.js), which
// moves the sheet. It frames the selected part in the area the caller's card
// leaves free (up to ZOOM_MAX), shows the whole sheet for the page and during
// a section drag, and has the sheet drawn once per move, at the scale the move
// ends on.

import { solve } from "../layout/engine/solve.js";
import { freshPage } from "../state/initState.js";
import { isVerticalPlacement, sideOfPlacement, FIELD_BY_KEY, fieldLabel } from "./themeModel.js";
import { getElementStyles } from "../elements/elementStyles.js";
import { typeLabel, resolveStyles } from "../elements/elementStyleModel.js";
import { buildVisualLayer, syncVisualLayer, showVisualLayer } from "../ui/canvasVisual.js";
import { el } from "../visuals/previewDom.js";
import { snapshotBoxes, playBoxes, settleBoxes, flashEl } from "../ui/motion.js";
import { createCamera } from "../ui/camera.js";
import { bindRoving, syncRoving } from "../ui/roving.js";
import { t, getLocale } from "../i18n/i18n.js";

// Every box that glides: a card, a part, the header (motion.js takes one simple selector).
const BOX = ".lb-box";
const keyOf = node => node.dataset.key;
const SHEET = ".lb-sheet";
const sheetKey = () => "sheet";
export const PAGE = "page";

/**
 * The page the preview solves: a new page of `theme`, with a card in every
 * KPI band (an empty band takes no room, so it couldn't be seen or picked)
 * and a chart row per fixed charts row, two at least.
 */
export function samplePage(theme) {
  const rows = theme.sections.filter(s => s.type === "charts").reduce((n, s) => n + (s.rows ?? 1), 0);
  const seeded = { ...theme, sections: theme.sections.map(s => (s.type === "kpi" ? { ...s, defaultCount: Math.max(1, s.defaultCount) } : s)) };
  return freshPage(seeded, { chartRows: Math.max(2, rows) });
}

/**
 * The parts of the solved layout `r`, in stack order: { key, type, id,
 * rect, movable }. Keys: "title", or "<type>:<id>". A part that takes no room
 * is left out.
 */
export function partsOf(theme, r) {
  const parts = [];
  const vertical = isVerticalPlacement(theme.placement);
  theme.sections.forEach(s => {
    const rect = s.type === "title" ? r.layout.header : r.zones.get(s.id);
    if (!rect || rect.w <= 0 || rect.h <= 0) return;
    parts.push({
      key: s.type === "title" ? "title" : `${s.type}:${s.id}`,
      type: s.type,
      id: s.id ?? null,
      rect,
      // The column stands beside the stack; charts are what the rest is placed against.
      movable: s.type === "title" || s.type === "kpi" || (s.type === "slicers" && !vertical)
    });
  });
  return parts;
}

/**
 * The edge handles of a selected part (or of the page): { field, axis, sign,
 * factor, edge, start } with `edge` a rect side in canvas px ({ x, y, w, h }
 * of the strip) and `start` the value a drag starts from.
 */
export function handlesOf(key, theme, r) {
  const m = theme.margin;
  const W = theme.canvasWidth;
  const H = theme.canvasHeight;
  const h = (field, sign, x, y, w, extra = {}) => ({ field, axis: "y", sign, factor: 1, edge: { x, y, w, h: 0 }, start: theme[field], ...extra });
  const v = (field, sign, x, y, hh, extra = {}) => ({ field, axis: "x", sign, factor: 1, edge: { x, y, w: 0, h: hh }, start: theme[field], ...extra });
  if (key === PAGE) {
    return [h("margin", 1, m, m, W - 2 * m), h("margin", -1, m, H - m, W - 2 * m), v("margin", 1, m, m, H - 2 * m), v("margin", -1, W - m, m, H - 2 * m)];
  }
  const part = partsOf(theme, r).find(p => p.key === key);
  if (!part) return [];
  const { x, y, w, h: ph } = part.rect;
  if (part.type === "title") {
    // A centred header grows on both sides; a side header only on its free side.
    const factor = theme.titleAlign === "center" ? 2 : 1;
    const width = { factor, start: w };
    const out = [h("titleHeight", 1, x, y + ph, w)];
    if (theme.titleAlign !== "right") out.push(v("titleWidth", 1, x + w, y, ph, width));
    if (theme.titleAlign !== "left") out.push(v("titleWidth", -1, x, y, ph, width));
    return out;
  }
  if (part.type === "slicers" && isVerticalPlacement(theme.placement)) {
    const right = sideOfPlacement(theme.placement) === "left";
    return [v("slicerColumnWidth", right ? 1 : -1, right ? x + w : x, y, ph)];
  }
  if (part.type === "slicers") return [h("slicerHeight", 1, x, y + ph, w)];
  if (part.type === "kpi") return [h("kpiMinHeight", 1, x, y + ph, w)];
  return [];
}

// A part's name on the board and in the card's title.
export function partLabel(theme, key) {
  if (key === PAGE) return t("editor.part.page");
  if (key === "title") return t("editor.part.header");
  const [type, id] = key.split(":");
  if (type === "kpi") {
    const bands = theme.sections.filter(s => s.type === "kpi");
    return bands.length > 1 ? t("editor.part.kpiN", { n: bands.findIndex(s => s.id === id) + 1 }) : t("editor.part.kpi");
  }
  if (type === "slicers") return t(isVerticalPlacement(theme.placement) ? "editor.part.column" : "editor.part.slicers");
  return t("editor.part.charts");
}

/**
 * `occlusion(r)`: what covers the board (the floating card), in the board's
 * own px, or null; the camera frames beside it.
 */
export function createLayoutBoard({ onPick, onHandle, onGrip, onGripKey, occlusion }) {
  const node = el("div", "lb-board");
  node.setAttribute("role", "listbox");
  node.setAttribute("aria-label", t("editor.boardLabel"));
  const sheet = el("div", "lb-sheet");
  node.appendChild(sheet);
  node.addEventListener("click", e => {
    if (!e.target.closest(".lb-part, .lb-handle")) onPick(PAGE);
  });

  const cards = new Map();   // "<zone>:<n>" → { item, layer }
  let theme = null;
  let solved = null;
  let selected = PAGE;
  let k = 1;                 // the scale the sheet is drawn at (the camera's)
  let epoch = 0;

  const camera = createCamera({
    viewport: () => node,
    wrapper: () => sheet,
    sheet: () => sheet,
    sizeOf: () => ({ w: theme.canvasWidth, h: theme.canvasHeight }),
    boxesOf: () => new Map(partsOf(theme, solved).map(p => [p.key, p.rect])),
    occlusion,
    // Every part is a band as wide as the sheet: framed with its neighbours
    // (or with context across) it would never zoom.
    alone: true
  });
  camera.setRenderer(() => draw(null));

  const px = v => `${v * k}px`;
  const place = (n, { x, y, w, h }) => Object.assign(n.style, { left: px(x), top: px(y), width: px(w), height: px(h) });

  function drawCards(page) {
    const styles = getElementStyles();
    const seen = new Set();
    const count = new Map();
    const fresh = [];
    solved.order.forEach(({ id, zone }) => {
      // Ids are new on every sample page; a card is its place in its zone.
      const n = count.get(zone) ?? 0;
      count.set(zone, n + 1);
      const key = `${zone}:${n}`;
      const type = page.elements[id].type;
      seen.add(key);
      let entry = cards.get(key);
      if (entry && entry.type !== type) { entry.item.remove(); entry = null; }
      if (!entry) {
        const item = el("div", "lb-box lb-card");
        item.dataset.key = key;
        const layer = buildVisualLayer(type);
        if (layer) item.appendChild(layer);
        sheet.appendChild(item);
        entry = { item, layer, type };
        cards.set(key, entry);
        fresh.push(entry);
      }
      const box = solved.boxes.get(id);
      place(entry.item, box);
      if (entry.layer) {
        syncVisualLayer(entry.layer, {
          id: `layout-${key}`, userSample: null, title: typeLabel(type), placeholder: true,
          styles: resolveStyles(styles, type), w: box.w, h: box.h, scale: k, epoch, locale: getLocale(), mode: null, kind: null
        });
      }
    });
    cards.forEach((entry, key) => { if (!seen.has(key)) { entry.item.remove(); cards.delete(key); } });
    fresh.forEach((entry, order) => entry.layer && showVisualLayer(entry.layer, order));
  }

  function drawTitle() {
    let title = sheet.querySelector(".lb-title");
    const hd = solved.layout.header;
    if (!hd || hd.h <= 0) { title?.remove(); return; }
    if (!title) {
      title = el("div", "canvas-element title lb-box lb-title");
      title.dataset.key = "header";
      title.appendChild(el("div", "canvas-element-label"));
      sheet.prepend(title);
    }
    place(title, hd);
    // A sample text, drawn as Studio's header (a text with no fill).
    title.firstChild.textContent = t("editor.part.header");
  }

  function drawParts() {
    sheet.querySelectorAll(".lb-part:not(.is-ghost), .lb-handle, .lb-usable").forEach(n => n.remove());
    if (selected === PAGE) {
      const m = theme.margin;
      const usable = el("div", "lb-usable");
      place(usable, { x: m, y: m, w: theme.canvasWidth - 2 * m, h: theme.canvasHeight - 2 * m });
      sheet.appendChild(usable);
    }
    partsOf(theme, solved).forEach(part => {
      const item = el("div", "lb-box lb-part");
      item.dataset.key = part.key;
      item.setAttribute("role", "option");
      item.setAttribute("aria-selected", String(part.key === selected));
      const label = partLabel(theme, part.key);
      item.setAttribute("aria-label", label);
      item.addEventListener("click", () => onPick(part.key));
      item.addEventListener("keydown", e => {
        if (e.key === " " || e.key === "Enter") { e.preventDefault(); onPick(part.key); }
      });
      place(item, part.rect);
      if (part.movable && part.key === selected) item.appendChild(grip(part, label));
      sheet.appendChild(item);
    });
    handlesOf(selected, theme, solved).forEach(handle => {
      // Studio's own edge grips: a column grip on an x edge, a row grip on a y edge.
      const strip = el("div", `lb-handle ${handle.axis === "x" ? "chart-resize-handle" : "row-resize-handle"}`);
      strip.title = t("editor.dragToAdjust", { field: fieldLabel(FIELD_BY_KEY[handle.field], theme.placement) });
      const { x, y, w, h } = handle.edge;
      Object.assign(strip.style, handle.axis === "x" ? { left: px(x), top: px(y), height: px(h) } : { left: px(x), top: px(y), width: px(w) });
      strip.addEventListener("pointerdown", e => onHandle(handle, e));
      sheet.appendChild(strip);
    });
    syncRoving(node, ".lb-part");
  }

  // The part's name chip, which is also its grip: it moves this part.
  function grip(part, label) {
    const chip = el("span", "lb-grip glass squash");
    chip.tabIndex = 0;
    chip.setAttribute("role", "button");
    chip.setAttribute("aria-label", t("editor.preview.moveBand", { label }));
    chip.title = t("editor.preview.moveBandHint");
    chip.appendChild(el("span", "lb-grip__dots"));
    chip.appendChild(el("span", null, label));
    chip.addEventListener("pointerdown", e => onGrip(part, e));
    chip.addEventListener("click", e => e.stopPropagation());
    chip.addEventListener("keydown", e => {
      if (!e.ctrlKey) return;
      const dir = { ArrowUp: [-1, "y"], ArrowDown: [1, "y"], ArrowLeft: [-1, "x"], ArrowRight: [1, "x"] }[e.key];
      if (!dir || (dir[1] === "x" && part.type !== "title")) return;
      e.preventDefault();
      onGripKey(part, dir[0], dir[1]);
    });
    return chip;
  }

  function draw(motion) {
    if (!theme || node.clientWidth === 0) return;
    // The parts and cards glide in the sheet; where the sheet sits is the
    // camera's, so it only fades in (a swap). Never under a camera move: its
    // transform scales what the snapshots measure (a move's render lands a
    // glide that runs).
    if (Math.abs(camera.cameraK() - 1) > 1e-4) motion = null;
    const snaps = motion ? [snapshotBoxes(node, SHEET, sheetKey), snapshotBoxes(sheet, BOX, keyOf)] : null;
    settleBoxes(node, SHEET);
    settleBoxes(sheet, BOX);
    const page = samplePage(theme);
    solved = solve(page, theme);
    k = camera.cameraScale(k);
    epoch += 1;
    Object.assign(sheet.style, { width: px(theme.canvasWidth), height: px(theme.canvasHeight) });
    drawTitle();
    drawCards(page);
    drawParts();
    camera.placeCamera();
    if (!snaps) return;
    if (motion === "swap") playBoxes(node, snaps[0], { selector: SHEET, keyOf: sheetKey, motion });
    playBoxes(sheet, snaps[1], { selector: BOX, keyOf, motion, clean: ghost => ghost.replaceChildren() });
  }

  bindRoving(node, ".lb-part");
  // A resize cuts to the shot (camera.js); a push refits by the camera's move.
  new ResizeObserver(() => { if (!camera.stageMoving()) draw(null); }).observe(node);

  return {
    node,
    /** The solved sample page of the last draw. */
    solved: () => solved,
    /** Canvas px → screen px, as on screen now (the camera's k included). */
    scale: () => k * camera.cameraK(),
    sheet,
    /** The board's camera: the editor drives its drag and push. */
    camera,
    /** Draws `next`: "move" glides what changed, "swap" fades it in, null redraws in place (a drag, R5). */
    draw(next, { motion = "move" } = {}) {
      theme = next;
      draw(motion);
    },
    /** Selects `key`; the camera frames it (the page: the whole sheet). */
    select(key) {
      selected = key;
      draw(null);
      camera.select(key === PAGE ? null : key);
    },
    /** The node of a part ("title", "kpi:kpi-1"), for a drag or a flash. */
    part: key => sheet.querySelector(`.lb-part[data-key="${CSS.escape(key)}"]`),
    /** R7: the layout is now the project's. */
    flash() { flashEl(sheet); }
  };
}
