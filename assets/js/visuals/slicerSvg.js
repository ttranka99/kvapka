// assets/js/visuals/slicerSvg.js
//
// The slicer, drawn as one vector <svg> (Power BI's dropdown and Basic list in
// kvapka's element-style look). Used by the Customize Elements mock and by the
// canvas in visual mode, so a slicer is crisp at any zoom: the viewBox is in
// Power BI px and the svg itself is given the real on-screen size.
//
//   svg.el-slicer-svg
//     rect.sv-hbg, text.sv-header                 the header (the title, or the field name)
//     g.sv-dd     (class is-off when hidden: opacity 0, cross-faded by CSS, never removed)  rect.sv-box, text.sv-all, polyline.sv-chevron     dropdown: one box, nothing below
//     g.sv-list   g.sv-row (rect.sv-check, polyline.sv-tick, text.sv-item)…, rect.sv-scroll
//
// Nodes are built once (the rows when the item count changes); a later call
// only sets attributes and text.

import { FONTS, resolveColor } from "./palette.js";
import { svgEl } from "./previewDom.js";

const PX = 4 / 3;                // pt -> px
const MAX_ROWS = 12;
const MUTED = 0.6;               // "All" and the chevron: the item colour, softened
const LINE = "#c8c6c4";          // the dropdown box outline, as Power BI draws it (square corners)
const px = n => Math.round(n * 100) / 100;

const set = (node, attrs) => {
  for (const [k, v] of Object.entries(attrs)) {
    const s = String(v);
    if (node.getAttribute(k) !== s) node.setAttribute(k, s);
  }
};
const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };

/** The empty drawing; fill it with drawSlicerSvg(). */
export function createSlicerSvg() {
  const svg = svgEl("svg", { class: "el-slicer-svg", "aria-hidden": "true", preserveAspectRatio: "xMinYMin meet" });
  const dd = svgEl("g", {}, "sv-dd");
  [svgEl("rect", {}, "sv-box"), svgEl("text", {}, "sv-all"),
    svgEl("polyline", { fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" }, "sv-chevron")].forEach(n => dd.appendChild(n));
  const list = svgEl("g", {}, "sv-list");
  [svgEl("rect", {}, "sv-hbg"), svgEl("text", {}, "sv-header"), dd, list].forEach(n => svg.appendChild(n));
  svg._sv = { rows: [], fitKey: new Map() };
  return svg;
}

// Cuts `full` to fit `max` px with an ellipsis. Measured only when the text, the
// width or the font changed (and only where the browser can measure).
function fit(svg, node, full, max, key) {
  const memo = svg._sv.fitKey;
  const sig = full + "\x01" + Math.round(max) + "\x01" + key;
  if (memo.get(node) === sig) return;
  text(node, full);
  if (typeof node.getComputedTextLength !== "function" || max <= 0) { memo.set(node, sig); return; }
  const natural = node.getComputedTextLength();
  if (natural === 0 && full) return;          // not laid out yet (detached or hidden): measure again next time
  memo.set(node, sig);
  if (natural <= max) return;
  let lo = 0, hi = full.length;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    node.textContent = full.slice(0, mid) + "…";
    if (node.getComputedTextLength() <= max) lo = mid; else hi = mid - 1;
  }
  node.textContent = full.slice(0, lo) + "…";
}

/**
 * Draws (or updates) a slicer. Every field is optional after the first call;
 * what is given is merged into what the svg already holds.
 *   w, h        the drawing's box in Power BI px
 *   scale       drawn px per Power BI px (the canvas scale); omitted: 1
 *   mode        "dropdown" | "list"
 *   header      the header text; headerShow: false hides it
 *   items       the list's labels; selected: the ticked index (-1 none)
 *   all         the dropdown's text ("All")
 *   styles      the slicer's element styles (header.*, items.*, border.*)
 * Returns the header's box { x, y, w, h } in Power BI px (for the title editor).
 */
export function drawSlicerSvg(svg, opts) {
  const s = svg._sv;
  Object.assign(s, Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)));
  const w = Math.max(1, s.w || 1), h = Math.max(1, s.h || 1);
  const scale = s.scale || 1;
  const st = s.styles || {};
  const list = s.mode === "list";

  set(svg, { viewBox: `0 0 ${px(w)} ${px(h)}`, width: px(w * scale), height: px(h * scale) });
  // Inside a frame that is zoomed by the canvas scale, the svg undoes it: it is
  // drawn at w * scale real px, never stretched.
  svg.style.zoom = opts.scale !== undefined || s.scale ? String(1 / scale) : "";

  const hs = (Number(st["header.textSize"]) || 10) * PX;
  const is = (Number(st["items.textSize"]) || 12) * PX;
  const hFont = FONTS[st["header.fontFamily"]] || FONTS.Arial;
  const iFont = FONTS[st["items.fontFamily"]] || FONTS.Arial;
  const hColor = resolveColor(st["header.fontColor"]);
  const iColor = resolveColor(st["items.fontColor"]);
  const iBg = st["items.background"] ? resolveColor(st["items.background"]) : "none";
  // The box keeps its own outline: the card's border colour defaults to the
  // background (white), which would hide the box against the card.
  const line = LINE;
  const showHeader = s.headerShow !== false;
  const sig = [hFont, hs, iFont, is].join("|");

  // --- Header
  const hbg = svg.querySelector(".sv-hbg");
  const header = svg.querySelector(".sv-header");
  const headerH = showHeader ? Math.round(hs * 1.3) + 6 : 0;
  set(hbg, { x: 0, y: 0, width: px(w), height: headerH, fill: showHeader && st["header.background"] ? resolveColor(st["header.background"]) : "none" });
  set(header, {
    x: 4, y: px(2 + hs), "font-family": hFont, "font-size": px(hs), fill: hColor,
    "font-weight": st["header.bold"] ? 700 : 400, display: showHeader ? "inline" : "none"
  });
  if (showHeader) fit(svg, header, s.header || "", w - 8, "h" + sig);
  const headerBox = { x: 4, y: 2, w: Math.max(0, w - 8), h: Math.round(hs * 1.3) };

  // --- Dropdown: one box, "All", a chevron
  const dd = svg.querySelector(".sv-dd");
  const boxH = Math.round(is * 1.2 + 8);
  const top = headerH + 2;
  dd.classList.toggle("is-off", list);
  const box = dd.querySelector(".sv-box");
  set(box, { x: 4.5, y: top + 0.5, width: px(Math.max(0, w - 9)), height: boxH - 1, rx: 0, fill: iBg, stroke: line, "stroke-width": 1 });
  const all = dd.querySelector(".sv-all");
  set(all, { x: 14, y: px(top + boxH / 2), "dominant-baseline": "central", "font-family": iFont, "font-size": px(is), fill: iColor, "fill-opacity": MUTED });
  fit(svg, all, s.all ?? "", w - 50, "a" + sig);
  const cx = w - 18, cy = top + boxH / 2;
  set(dd.querySelector(".sv-chevron"), {
    points: `${px(cx - 5)},${px(cy - 2.5)} ${px(cx)},${px(cy + 2.5)} ${px(cx + 5)},${px(cy - 2.5)}`,
    stroke: iColor, "stroke-opacity": MUTED, "stroke-width": 1.2
  });

  // --- List: checkbox rows, a scrollbar only on overflow
  const g = svg.querySelector(".sv-list");
  g.classList.toggle("is-off", !list);
  const items = (s.items || []).slice(0, MAX_ROWS);
  if (s.rows.length !== items.length) {
    s.rows.forEach(r => r.remove());
    s.rows = items.map(() => {
      const row = svgEl("g", {}, "sv-row");
      [svgEl("rect", {}, "sv-check"),
        svgEl("polyline", { fill: "none", "stroke-linecap": "round", "stroke-linejoin": "round" }, "sv-tick"),
        svgEl("text", {}, "sv-item")].forEach(n => row.appendChild(n));
      g.appendChild(row);
      return row;
    });
    s.scroll?.remove();
    s.scroll = svgEl("rect", {}, "sv-scroll");
    g.appendChild(s.scroll);
  }
  const rowH = Math.round(is * 1.3 + 6);
  const boxS = Math.round(is * 1.05);
  const room = h - top - 2;
  const fitRows = Math.max(1, Math.floor(room / rowH));
  items.forEach((label, i) => {
    const row = s.rows[i];
    const y = top + i * rowH;
    const on = i === s.selected;
    set(row, { display: i < fitRows ? "inline" : "none" });
    // Through the CSSOM: the CSP blocks a style attribute.
    row.style.setProperty("--i", String(Math.min(i, 7)));
    const check = row.querySelector(".sv-check");
    set(check, {
      x: 8.5, y: px(y + (rowH - boxS) / 2 + 0.5), width: boxS - 1, height: boxS - 1, rx: 0,
      fill: on ? iColor : "none", stroke: on ? iColor : "#a19f9d", "stroke-width": 1
    });
    const bx = 8.5, by = y + (rowH - boxS) / 2 + 0.5, b = boxS - 1;
    set(row.querySelector(".sv-tick"), {
      points: `${px(bx + b * 0.22)},${px(by + b * 0.52)} ${px(bx + b * 0.42)},${px(by + b * 0.72)} ${px(bx + b * 0.78)},${px(by + b * 0.28)}`,
      stroke: iBg === "none" ? "#fff" : iBg, "stroke-width": 1.3, display: on ? "inline" : "none"
    });
    const item = row.querySelector(".sv-item");
    set(item, { x: px(8 + boxS + 8), y: px(y + rowH / 2), "dominant-baseline": "central", "font-family": iFont, "font-size": px(is), fill: iColor });
    fit(svg, item, label, w - (8 + boxS + 8) - 14, "i" + sig);
  });
  const overflow = list && items.length > fitRows;
  set(s.scroll, {
    x: px(w - 7), y: top + 2, width: 3, height: px(Math.max(8, (room - 4) * fitRows / Math.max(1, items.length))), rx: 1.5,
    fill: LINE, display: overflow ? "inline" : "none"
  });
  return headerBox;
}
