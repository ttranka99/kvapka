// assets/js/elements/board.js
//
// The Customize Elements preview: the page header's text (W-HDR-2), then one
// item per visual type (ELEMENT_TYPES), drawn by the same layers as the Studio canvas in visual mode
// (ui/canvasVisual.js), standing on the page itself: the section's viewport
// is painted with the draft page colour (elementsSection.js). Items are
// selected the way cards are in Studio: what is selected is what the controls
// edit.
//
// A type whose kinds have settings of their own (the chart) is drawn as the
// kind being styled (showKind): one kind picked, that kind; otherwise its
// default look. A new kind fills in (R3), as a chart's new kind does on the
// canvas.
//
// Items are absolutely placed boxes, packed by packBoard() and fitted to the
// board. A size change (a slicer's Dropdown <-> Basic) glides them; a resize
// of the board re-fits at once (R5), except while the section is pushed by the
// strip (push()): then they glide to where the push ends, on its own timing.
//
// The board only draws and reports: onPick(type, additive) for an item.

import { ELEMENT_TYPES, HEADER_TYPE, isKindTarget, baseOf, typeLabel, resolveStyles, headerCss } from "./elementStyleModel.js";
import { getVisual } from "../visuals/registry.js";
import { buildVisualLayer, syncVisualLayer, showVisualLayer, enterVisualLayer } from "../ui/canvasVisual.js";
import { el, chrome } from "../visuals/previewDom.js";
import { snapshotBoxes, playBoxes, flashEl, durationMs } from "../ui/motion.js";
import { bindRoving, syncRoving } from "../ui/roving.js";
import { t, getLocale } from "../i18n/i18n.js";

const GAP = 24;        // Power BI px between items
const PAD = 32;        // screen px kept clear around the items
const K_MIN = 0.3;
const K_MAX = 1.5;
const K_STEP = 0.02;

// Rows no wider than maxRow (Power BI px).
function rowsOf(sizes, maxRow) {
  const rows = [];
  sizes.forEach(s => {
    const row = rows[rows.length - 1];
    if (row && row.w + GAP + s.w <= maxRow) { row.items.push(s); row.w += GAP + s.w; row.h = Math.max(row.h, s.h); }
    else rows.push({ items: [s], w: s.w, h: s.h });
  });
  return rows;
}

const heightOf = rows => rows.reduce((sum, r) => sum + r.h, 0) + GAP * Math.max(0, rows.length - 1);

/**
 * Packs [{ type, w, h }] (Power BI px) into rows and fits them in availW ×
 * availH screen px, centred: the largest scale k whose rows (as wide as the
 * room allows at k) fit the height. Returns { k, boxes: Map type → { left,
 * top, width, height } } in screen px. Pure.
 */
export function packBoard(sizes, availW, availH) {
  const roomW = Math.max(1, availW - 2 * PAD);
  const roomH = Math.max(1, availH - 2 * PAD);
  let k = K_MIN;
  let rows = rowsOf(sizes, roomW / K_MIN);
  for (let at = K_MAX; at > K_MIN; at -= K_STEP) {
    const tried = rowsOf(sizes, roomW / at);
    if (heightOf(tried) * at <= roomH && Math.max(...tried.map(r => r.w)) * at <= roomW) { k = at; rows = tried; break; }
  }
  const boxes = new Map();
  let top = Math.max(PAD, (availH - heightOf(rows) * k) / 2);
  rows.forEach(row => {
    let left = Math.max(PAD, (availW - row.w * k) / 2);
    row.items.forEach(s => {
      boxes.set(s.type, { left, top, width: s.w * k, height: s.h * k });
      left += (s.w + GAP) * k;
    });
    top += (row.h + GAP) * k;
  });
  return { k, boxes };
}

const ITEM = ".el-board__item";
const HEADER_SIZE = [560, 60];   // the header's sample box, Power BI px
const keyOf = node => node.dataset.target;

export function createBoard({ onPick }) {
  const node = el("div", "el-board");
  node.setAttribute("role", "listbox");
  node.setAttribute("aria-multiselectable", "true");
  node.setAttribute("aria-label", t("elements.boardLabel"));

  const items = new Map();   // type → { item, layer, size: [w, h] | null, shown: target }
  let styles = null;
  let pushing = null;        // { width }: the room the strip's push ends in
  let epoch = 0;

  // An option of the listbox (a <button> may not hold the layer's divs);
  // roving tabindex makes one item the tab stop. `content` is a visual's
  // layer, or the header's text (layer null).
  function addItem(type, content, layer) {
    const item = el("div", "el-board__item");
    item.dataset.target = type;
    item.setAttribute("role", "option");
    item.setAttribute("aria-selected", "false");
    item.setAttribute("aria-label", typeLabel(type));
    item.append(content, el("span", "el-board__dot"));
    item.addEventListener("click", e => onPick(type, e.shiftKey || e.ctrlKey || e.metaKey));
    item.addEventListener("keydown", e => {
      if (e.key !== " " && e.key !== "Enter") return;
      e.preventDefault();
      onPick(type, e.shiftKey);
    });
    node.appendChild(item);
    items.set(type, { item, layer, size: null, shown: type, fresh: !!layer });
  }
  // The page header first (W-HDR-2): a sample text in its own look, as Studio draws it.
  addItem(HEADER_TYPE, el("span", "el-board__header", t("editor.part.header")), null);
  ELEMENT_TYPES.forEach(type => {
    const layer = buildVisualLayer(type);
    // The visual header's icons, as Power BI shows them on hover.
    layer.querySelector(".el-mock").appendChild(chrome());
    addItem(type, layer, layer);
  });
  bindRoving(node, ITEM);
  syncRoving(node, ITEM);

  // Places every item in `width` × the board's height and redraws its layer.
  function place(motion, width = node.clientWidth, timing) {
    if (!styles || width === 0) return;
    const sizes = [...items].map(([type, entry]) => {
      const [w, h] = entry.layer ? getVisual(type).preview.size(resolveStyles(styles, entry.shown)) : HEADER_SIZE;
      return { type, w, h, resized: !!entry.size && (entry.size[0] !== w || entry.size[1] !== h) };
    });
    const resized = sizes.filter(s => s.resized).map(s => s.type);
    const packed = packBoard(sizes, width, node.clientHeight);
    const snap = motion && (timing || resized.length) ? motion : null;
    epoch += 1;
    sizes.forEach(({ type, w, h }) => {
      const entry = items.get(type);
      entry.size = [w, h];
      const box = packed.boxes.get(type);
      Object.assign(entry.item.style, {
        left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px`
      });
      if (!entry.layer) {
        const look = headerCss(styles, packed.k);
        Object.assign(entry.item.firstChild.style, look.text, { background: look.background || "" });
        return;
      }
      syncVisualLayer(entry.layer, {
        id: `board-${type}`, userSample: null, title: typeLabel(entry.shown), placeholder: true,
        styles: resolveStyles(styles, entry.shown), w, h, scale: packed.k, epoch, locale: getLocale(),
        mode: null, kind: isKindTarget(entry.shown) ? entry.shown.split(".")[1] : null
      });
    });
    if (snap) {
      playBoxes(node, snap, { selector: ITEM, keyOf, motion: "move", timing, clean: ghost => ghost.removeAttribute("aria-selected") });
      // A new shape is new content: it fills in (R3), as a chart's new kind does.
      if (!timing) resized.forEach(type => enterVisualLayer(items.get(type).layer));
    }
    // New items fill in, in reading order (the canvas's wave).
    [...items.values()].filter(e => e.fresh).forEach((entry, order) => {
      entry.fresh = false;
      showVisualLayer(entry.layer, order);
    });
  }

  // Shown, hidden or resized: re-fit at once (R5: a resize never eases);
  // a push re-fits once, when it ends.
  new ResizeObserver(() => { if (!pushing) place(false); }).observe(node);

  return {
    node,
    /** Draws the draft `next` (every target). `motion`: a size change glides. */
    draw(next, { motion = true } = {}) {
      styles = next;
      place(motion ? snapshotBoxes(node, ITEM, keyOf) : null, pushing?.width);
    },
    /** Draws `type` as `target` (one of its kinds, or the type). */
    showKind(type, target) {
      const entry = items.get(type);
      if (!entry || entry.shown === target) return;
      entry.shown = target;
      entry.item.setAttribute("aria-label", typeLabel(target));
      place(null, pushing?.width);
      enterVisualLayer(entry.layer);
    },
    /** Marks the items of the selected targets (a kind marks its type). */
    select(targets) {
      items.forEach(({ item }, type) => item.setAttribute("aria-selected", String(targets.some(x => baseOf(x) === type))));
      syncRoving(node, ITEM);
    },
    /** A control points at `part` of the selected visuals (null: none). */
    hover(part, targets) {
      items.forEach(({ layer }, type) => {
        if (!layer) return;
        const on = !!part && targets.some(x => baseOf(x) === type);
        const mock = layer.querySelector(".el-mock");
        const box = part === "container" || part === "border" || part === "shadow" || part === "padding";
        mock.classList.toggle("is-linked", on && box);
        mock.querySelectorAll("[data-part]").forEach(p => p.classList.toggle("is-linked", on && !box && p.dataset.part === part));
      });
    },
    /** A dot on each item with unsaved edits (its own or any of its kinds'). */
    dots(targets) {
      items.forEach(({ item }, type) => item.classList.toggle("has-changes", targets.some(x => baseOf(x) === type)));
    },
    /** The strip pushes the section: the items glide to the room it ends in
     *  (`width`), on the push's own length and curve; `null` when it ended. */
    push(width, timing) {
      if (width === null) { pushing = null; place(false); return; }
      pushing = { width };
      place(snapshotBoxes(node, ITEM, keyOf), width, timing);
    },
    /** A discrete change eases the visuals' look (a drag never does, R5). */
    tween() {
      items.forEach(({ layer }) => {
        const frame = layer?.querySelector(".el-frame");
        if (!frame) return;
        frame.classList.add("is-tweening");
        clearTimeout(frame._tween);
        frame._tween = setTimeout(() => frame.classList.remove("is-tweening"), durationMs("--slow") + 60);
      });
    },
    /** R7: the selected visuals' look is now the project's. */
    flash(targets) {
      new Set(targets.map(baseOf)).forEach(type => flashEl(items.get(type)?.item));
    }
  };
}
