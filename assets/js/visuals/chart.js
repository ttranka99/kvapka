// assets/js/visuals/chart.js — the chart descriptor (see registry.js).

import { t } from "../i18n/i18n.js";
import { CHART_TEMPLATE } from "../export/visualTemplates.js";
import { theme, bool, title, background, border, shadow, padding, visualHeader, legend, axes, dataLabels, lineStyles, detailLabels, donutSlices, tableStyle } from "./styleFields.js";
import { el, svgEl, setText } from "./previewDom.js";
import { resolveColor, rgba } from "./palette.js";

// A line as an SVG path through [x, y] points, in the el-chart__* classes.
const pathOf = points => points.map(([x, y], n) => `${n ? "L" : "M"}${x},${y}`).join(" ");

// --- The canvas drawing (visual mode) --------------------------------------
//
// sample: { xTitle, yTitle, categories, values, series, slices, rows }. One
// drawing per chart kind (ctx.kind, see ui/canvasVisual.js; a missing or
// unknown kind draws as a line). Every plot is SVG geometry; the cartesian
// plots are stretched SVGs and every text is HTML, so a wide or tall card never
// squashes a letter. Pie and donut keep their own aspect (meet) so they stay
// round. A kind's nodes are built when the kind changes; otherwise fill() only
// writes numbers, texts and colors.

const PLOT = 100;                        // the plot's own viewBox, 0..100 both ways
const GRID_LINES = [0, 1, 2, 3].map(n => (n * PLOT) / 3);
const SERIES_COLOR = { mode: "theme", id: 2 };
// Series are theme data colors 2, 3, 4; slices and tiles 2..6.
const themeColor = id => resolveColor({ mode: "theme", id });
// The table's grid, as Power BI's default: theme color 0 darkened by 20%.
const TABLE_GRID = { mode: "theme", id: 0, percent: -0.2 };

const KINDS = new Set(["barStacked", "columnStacked", "barClustered", "columnClustered", "line", "area", "areaStacked", "pie", "donut", "table", "treemap"]);
const kindOf = kind => (KINDS.has(kind) ? kind : "line");
const isBars = kind => /^(bar|column)/.test(kind);
const hasSeriesLegend = kind => isBars(kind) || kind === "areaStacked";
// Only the stagger's first steps differ, so a long list doesn't trail behind.
const stagger = (node, i) => node.style.setProperty("--i", String(Math.min(i, 7)));
const round = n => Math.round(n * 100) / 100;

// The legend: a dot and a name per series or slice, rebuilt only when the count changes.
function fillLegend(root, names, colors) {
  const legend = root.querySelector(".vz-chart__legend");
  if (!legend) return;
  if (legend.children.length !== names.length) {
    legend.replaceChildren(...names.map((_, i) => {
      const item = el("span", "vz-legend__item");
      item.appendChild(el("span", "vz-legend__dot"));
      item.appendChild(el("span", "vz-legend__name"));
      stagger(item, i);
      return item;
    }));
  }
  names.forEach((name, i) => {
    const item = legend.children[i];
    item.children[0].style.setProperty("--c", colors[i]);
    setText(item.children[1], name);
  });
}

// Data labels and line markers: HTML over the stretched plot, placed in % of
// it ({ x, y } in PLOT units), so their text never stretches. Rebuilt only
// when the count changes.
function fillMarks(root, cls, marks) {
  const plot = root.querySelector(".vz-chart__plot");
  if (!plot) return;
  let layer = plot.querySelector(`.${cls}`);
  if (!layer) plot.appendChild(layer = el("div", `vz-marks ${cls}`));
  if (layer.children.length !== marks.length) layer.replaceChildren(...marks.map(() => el("span", "vz-mark")));
  marks.forEach((m, i) => {
    const node = layer.children[i];
    node.style.setProperty("--x", String(round(m.x)));
    node.style.setProperty("--y", String(round(m.y)));
    if (m.text != null) setText(node, m.text);
  });
}

// The axes, grid and plot of the cartesian kinds. A bar chart turns it on its
// side: the categories go down the left and the values along the bottom.
function buildCartesian(root, kind) {
  if (hasSeriesLegend(kind)) root.appendChild(el("div", "vz-chart__legend"));
  const bars = kind.startsWith("bar");
  const body = el("div", "vz-chart__body");
  const yAxis = el("div", bars ? "vz-chart__y vz-chart__y--cats" : "vz-chart__y");
  if (!bars) {
    yAxis.appendChild(el("span", "vz-chart__ymax"));
    yAxis.appendChild(el("span", "vz-chart__ymin"));
  }
  body.appendChild(el("div", "vz-chart__ytitle"));
  body.appendChild(yAxis);
  const plot = el("div", "el-chart__plot vz-chart__plot");
  const chart = svgEl("svg", { viewBox: `0 0 ${PLOT} ${PLOT}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  const grid = svgEl("g", {}, "el-chart__grid");
  GRID_LINES.forEach(p => grid.appendChild(bars
    ? svgEl("line", { x1: p, x2: p, y1: 0, y2: PLOT })
    : svgEl("line", { x1: 0, x2: PLOT, y1: p, y2: p })));
  chart.appendChild(grid);
  if (isBars(kind)) chart.appendChild(svgEl("g", {}, "vz-chart__bars"));
  else if (kind === "areaStacked") chart.appendChild(svgEl("g", {}, "vz-chart__bands"));
  else {
    // Only an area chart is filled under its line; a line chart is the line alone.
    if (kind === "area") chart.appendChild(svgEl("path", {}, "el-chart__area"));
    chart.appendChild(svgEl("path", {}, "el-chart__line"));
  }
  plot.appendChild(chart);
  body.appendChild(plot);
  if (bars) {
    const x = el("div", "vz-chart__x vz-chart__x--vals");
    x.appendChild(el("span", "vz-chart__xmin"));
    x.appendChild(el("span", "vz-chart__xmax"));
    body.appendChild(x);
  } else body.appendChild(el("div", "vz-chart__x"));
  body.appendChild(el("div", "vz-chart__xtitle"));
  root.appendChild(body);
}

function buildPie(root) {
  root.appendChild(el("div", "vz-chart__legend"));
  const wrap = el("div", "vz-pie");
  const svg = svgEl("svg", { viewBox: "0 0 100 100", preserveAspectRatio: "xMidYMid meet", "aria-hidden": "true" });
  svg.appendChild(svgEl("g", {}, "vz-pie__slices"));
  svg.appendChild(svgEl("g", {}, "vz-pie__labels"));
  wrap.appendChild(svg);
  root.appendChild(wrap);
}

function buildTreemap(root) {
  const wrap = el("div", "vz-treemap");
  const svg = svgEl("svg", { viewBox: `0 0 ${PLOT} ${PLOT}`, preserveAspectRatio: "none", "aria-hidden": "true" });
  svg.appendChild(svgEl("g", {}, "vz-treemap__tiles"));
  wrap.appendChild(svg);
  wrap.appendChild(el("div", "vz-treemap__labels"));
  root.appendChild(wrap);
}

function buildTable(root) {
  const table = el("div", "vz-table");
  // The grid lines sit under the cells: one line under the header and under each row.
  table.appendChild(svgEl("svg", { preserveAspectRatio: "none", "aria-hidden": "true" }, "vz-table__grid"));
  const head = el("div", "vz-table__row vz-table__head");
  head.appendChild(el("span", "vz-table__cell"));
  head.appendChild(el("span", "vz-table__cell vz-table__num"));
  table.appendChild(head);
  table.appendChild(el("div", "vz-table__rows"));
  root.appendChild(table);
}

function buildKind(root, kind) {
  root.replaceChildren();
  if (kind === "pie" || kind === "donut") buildPie(root);
  else if (kind === "treemap") buildTreemap(root);
  else if (kind === "table") buildTable(root);
  else buildCartesian(root, kind);
  root._kind = kind;
}

function buildChartBody(host) {
  const root = el("div", "vz-chart");
  buildKind(root, "line");
  host.appendChild(root);
}

const niceNumber = n => String(Math.round(n));

// The x labels: one cell per category, rebuilt only when their number changes.
function fillTicks(axis, texts) {
  if (axis.children.length !== texts.length) axis.replaceChildren(...texts.map(() => el("span", "vz-chart__tick")));
  texts.forEach((text, i) => setText(axis.children[i], text));
}

function fillTitles(root, sample, swap) {
  setText(root.querySelector(".vz-chart__xtitle"), swap ? sample.yTitle : sample.xTitle);
  setText(root.querySelector(".vz-chart__ytitle"), swap ? sample.xTitle : sample.yTitle);
}

// Line and area: one path through the values. The line spans the lowest to the
// highest value (as it always has); an area stands on zero.
function fillLine(root, sample, fromZero) {
  const n = Math.max(1, Math.min(sample.categories.length, sample.values.length));
  const values = sample.values.slice(0, n);
  const lo = fromZero ? 0 : Math.min(...values);
  const hi = Math.max(...values);
  const span = hi - lo || 1;
  // The lowest value on the bottom grid line, the highest on the top one: the y labels name them.
  const points = values.map((v, i) => [((i + 0.5) / n) * PLOT, PLOT - ((v - lo) / span) * PLOT]);
  const line = pathOf(points);
  const first = points[0][0];
  const last = points[n - 1][0];
  root.querySelector(".el-chart__line").setAttribute("d", line);
  root.querySelector(".el-chart__area")?.setAttribute("d", `${line} L${last},${PLOT} L${first},${PLOT} Z`);
  setText(root.querySelector(".vz-chart__ymax"), niceNumber(hi));
  setText(root.querySelector(".vz-chart__ymin"), niceNumber(lo));
  fillTicks(root.querySelector(".vz-chart__x"), sample.categories.slice(0, n));
  fillTitles(root, sample, false);
  const marks = points.map(([x, y], i) => ({ x, y, text: niceNumber(values[i]) }));
  fillMarks(root, "vz-chart__labels", marks);
  fillMarks(root, "vz-chart__markers", marks.map(({ x, y }) => ({ x, y })));
}

// The series, cut to the categories they all have.
function seriesOf(sample) {
  const series = sample.series || [sample.values];
  const n = Math.max(1, Math.min(sample.categories.length, ...series.map(s => s.length)));
  return { n, series: series.map(s => s.slice(0, n)), colors: series.map((_, s) => themeColor(2 + s)) };
}

const seriesNames = count => t("visual.sample.items").split(",").slice(0, count);

// Stacked area: each series a band on top of the ones before it.
function fillAreaStacked(root, sample) {
  const { n, series, colors } = seriesOf(sample);
  const shown = series.slice(0, 2);
  const tops = [];
  shown.forEach((s, k) => tops.push(s.map((v, i) => v + (k ? tops[k - 1][i] : 0))));
  const hi = Math.max(1, ...tops[tops.length - 1]);
  const xOf = i => round(((i + 0.5) / n) * PLOT);
  const yOf = v => round(PLOT - (v / hi) * PLOT);
  const g = root.querySelector(".vz-chart__bands");
  if (g.children.length !== shown.length * 2) {
    g.replaceChildren();
    shown.forEach((_, k) => {
      const band = svgEl("path", {}, "vz-band");
      stagger(band, k);
      g.appendChild(band);
      g.appendChild(svgEl("path", {}, "vz-band-line"));
    });
  }
  shown.forEach((_, k) => {
    const top = tops[k].map((v, i) => [xOf(i), yOf(v)]);
    const base = (k ? tops[k - 1] : tops[k].map(() => 0)).map((v, i) => [xOf(i), yOf(v)]).reverse();
    const band = g.children[k * 2];
    band.setAttribute("d", `${pathOf(top)} ${pathOf(base).replace(/^M/, "L")} Z`);
    band.setAttribute("fill", rgba(colors[k], 0.55));
    const edge = g.children[k * 2 + 1];
    edge.setAttribute("d", pathOf(top));
    edge.setAttribute("stroke", colors[k]);
  });
  setText(root.querySelector(".vz-chart__ymax"), niceNumber(hi));
  setText(root.querySelector(".vz-chart__ymin"), "0");
  fillTicks(root.querySelector(".vz-chart__x"), sample.categories.slice(0, n));
  fillTitles(root, sample, false);
  fillLegend(root, seriesNames(shown.length), colors);
  const last = shown.length - 1;
  const marks = tops[last].map((v, i) => ({ x: xOf(i), y: yOf(v), text: niceNumber(v) }));
  fillMarks(root, "vz-chart__labels", marks);
  fillMarks(root, "vz-chart__markers", marks.map(({ x, y }) => ({ x, y })));
}

// Bars and columns, stacked or side by side, from zero to the largest value.
function fillBars(root, sample, kind) {
  const { n, series, colors } = seriesOf(sample);
  const bars = kind.startsWith("bar");
  const stacked = kind.endsWith("Stacked");
  const count = series.length;
  const sums = Array.from({ length: n }, (_, i) => series.reduce((a, s) => a + s[i], 0));
  const hi = Math.max(1, ...(stacked ? sums : series.flat()));
  const band = PLOT / n;
  const inner = band * 0.6;
  const g = root.querySelector(".vz-chart__bars");
  if (g.children.length !== n * count) {
    g.replaceChildren();
    for (let i = 0; i < n; i++) for (let s = 0; s < count; s++) {
      const rect = svgEl("rect", {}, "vz-bar");
      stagger(rect, i);
      g.appendChild(rect);
    }
  }
  const labels = [];
  for (let i = 0; i < n; i++) {
    let start = 0;
    for (let s = 0; s < count; s++) {
      const len = (series[s][i] / hi) * PLOT;
      // Across the band: one bar for the stack, or a third of it per series.
      const across = stacked ? i * band + (band - inner) / 2 : i * band + (band - inner) / 2 + (s * inner) / count;
      const thick = stacked ? inner : inner / count;
      const along = stacked ? start : 0;
      const rect = g.children[i * count + s];
      const box = bars
        ? { x: along, y: across, width: len, height: thick }
        : { x: across, y: PLOT - along - len, width: thick, height: len };
      for (const [k, v] of Object.entries(box)) rect.setAttribute(k, round(v));
      rect.setAttribute("fill", colors[s]);
      labels.push(bars
        ? { x: along + len, y: across + thick / 2, text: niceNumber(series[s][i]) }
        : { x: across + thick / 2, y: PLOT - along - len, text: niceNumber(series[s][i]) });
      start += len;
    }
  }
  const cats = sample.categories.slice(0, n);
  if (bars) {
    fillTicks(root.querySelector(".vz-chart__y--cats"), cats);
    setText(root.querySelector(".vz-chart__xmin"), "0");
    setText(root.querySelector(".vz-chart__xmax"), niceNumber(hi));
  } else {
    fillTicks(root.querySelector(".vz-chart__x"), cats);
    setText(root.querySelector(".vz-chart__ymax"), niceNumber(hi));
    setText(root.querySelector(".vz-chart__ymin"), "0");
  }
  fillTitles(root, sample, bars);
  fillLegend(root, seriesNames(count), colors);
  fillMarks(root, "vz-chart__labels", labels);
}

// A pie slice (r0 = 0) or a donut's ring piece, from angle a0 to a1.
function arcPath(r, r0, a0, a1) {
  r0 = round(r0);
  const at = (rad, a) => `${round(50 + rad * Math.cos(a))},${round(50 + rad * Math.sin(a))}`;
  const large = a1 - a0 > Math.PI ? 1 : 0;
  if (!r0) return `M50,50 L${at(r, a0)} A${r},${r} 0 ${large} 1 ${at(r, a1)} Z`;
  return `M${at(r, a0)} A${r},${r} 0 ${large} 1 ${at(r, a1)} L${at(r0, a1)} A${r0},${r0} 0 ${large} 0 ${at(r0, a0)} Z`;
}

const sliceColors = slices => slices.map((_, i) => themeColor(2 + (i % 5)));

// What a pie's detail label says (labels.labelStyle, Power BI's values).
const LABEL_PARTS = {
  Category: ["c"], Data: ["v"], "Percent of total": ["p"], Both: ["c", "v"],
  "Category, percent of total": ["c", "p"], "Data value, percent of total": ["v", "p"],
  "Category, data value, percent of total": ["c", "v", "p"]
};

function fillPie(root, sample, donut, styles = {}) {
  const slices = sample.slices || [];
  const colors = sliceColors(slices);
  const total = slices.reduce((a, s) => a + s.value, 0) || 1;
  const g = root.querySelector(".vz-pie__slices");
  if (g.children.length !== slices.length) {
    g.replaceChildren(...slices.map((_, i) => {
      const path = svgEl("path", {}, "vz-slice");
      stagger(path, i);
      return path;
    }));
  }
  const r = 48;
  const r0 = donut ? (r * (Number(styles["slices.innerRadiusRatio"]) || 60)) / 100 : 0;
  const parts = LABEL_PARTS[styles["labels.labelStyle"]] || LABEL_PARTS.Category;
  const texts = root.querySelector(".vz-pie__labels");
  if (texts.children.length !== slices.length) texts.replaceChildren(...slices.map(() => svgEl("text", { "text-anchor": "middle", "dominant-baseline": "middle" })));
  let a = -Math.PI / 2;                   // the first slice starts at twelve o'clock
  slices.forEach((s, i) => {
    // Never a whole turn: an arc's two ends would meet and draw nothing.
    const a1 = a + Math.min((s.value / total) * 2 * Math.PI, 2 * Math.PI - 1e-4);
    const path = g.children[i];
    path.setAttribute("d", arcPath(r, r0, a, a1));
    path.setAttribute("fill", colors[i]);
    // The label in the middle of the slice's ring.
    const mid = (a + a1) / 2;
    const at = (r + r0) / 2 + (donut ? 0 : r * 0.12);
    const label = texts.children[i];
    label.setAttribute("x", String(round(50 + at * Math.cos(mid))));
    label.setAttribute("y", String(round(50 + at * Math.sin(mid))));
    const say = { c: s.label, v: niceNumber(s.value), p: `${Math.round((s.value / total) * 100)}%` };
    label.textContent = parts.map(k => say[k]).join(" ");
    a = a1;
  });
  fillLegend(root, slices.map(s => s.label), colors);
}

// The squarified treemap (Bruls, Huizing, van Wijk): rows of tiles laid along
// the shorter side, each row kept while it makes its tiles squarer.
function worst(row, side) {
  const sum = row.reduce((a, b) => a + b, 0);
  return Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
}

function squarify(values, w, h) {
  const total = values.reduce((a, b) => a + b, 0) || 1;
  const areas = values.map(v => (v / total) * w * h);
  const out = [];
  let x = 0, y = 0, i = 0;
  while (i < areas.length) {
    const side = Math.min(w, h);
    const row = [areas[i]];
    let j = i + 1;
    while (j < areas.length && worst([...row, areas[j]], side) <= worst(row, side)) row.push(areas[j++]);
    const sum = row.reduce((a, b) => a + b, 0);
    if (w >= h) {                          // a column at the left
      const cw = sum / h;
      let cy = y;
      row.forEach(a => { out.push([x, cy, cw, a / cw]); cy += a / cw; });
      x += cw;
      w -= cw;
    } else {                               // a row at the top
      const rh = sum / w;
      let cx = x;
      row.forEach(a => { out.push([cx, y, a / rh, rh]); cx += a / rh; });
      y += rh;
      h -= rh;
    }
    i = j;
  }
  return out;
}

// Dark text on a light tile, white on a dark one.
function isLight(hexValue) {
  const n = parseInt(hexValue.slice(1), 16);
  return 0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255) > 160;
}

function fillTreemap(root, sample, ctx) {
  const slices = sample.slices || [];
  const colors = sliceColors(slices);
  // The split is made in the card's own proportions (less its padding and title),
  // then drawn in the stretched 0..100 box, so the tiles come out square on screen.
  const w = Math.max(1, (ctx.w || 440) - 30);
  const h = Math.max(1, (ctx.h || 260) - 54);
  const rects = squarify(slices.map(s => s.value), w, h)
    .map(([x, y, rw, rh]) => [(x / w) * PLOT, (y / h) * PLOT, (rw / w) * PLOT, (rh / h) * PLOT]);
  const g = root.querySelector(".vz-treemap__tiles");
  const labels = root.querySelector(".vz-treemap__labels");
  if (g.children.length !== slices.length) {
    g.replaceChildren(...slices.map((_, i) => {
      const rect = svgEl("rect", {}, "vz-tile");
      stagger(rect, i);
      return rect;
    }));
    labels.replaceChildren(...slices.map((_, i) => {
      const label = el("span", "vz-tile-label");
      label.appendChild(el("span", "vz-tile-label__name"));
      label.appendChild(el("span", "vz-tile-label__value"));
      stagger(label, i);
      return label;
    }));
  }
  slices.forEach((s, i) => {
    const [x, y, rw, rh] = rects[i];
    const rect = g.children[i];
    rect.setAttribute("x", round(x));
    rect.setAttribute("y", round(y));
    rect.setAttribute("width", round(rw));
    rect.setAttribute("height", round(rh));
    rect.setAttribute("fill", colors[i]);
    const label = labels.children[i];
    label.style.setProperty("--x", String(round(x)));
    label.style.setProperty("--y", String(round(y)));
    label.style.setProperty("--tw", String(round(rw)));
    label.style.setProperty("--th", String(round(rh)));
    label.classList.toggle("is-dark", isLight(colors[i]));
    setText(label.children[0], s.label);
    setText(label.children[1], niceNumber(s.value));
  });
}

function fillTable(root, sample) {
  const rows = sample.rows || [];
  const table = root.querySelector(".vz-table");
  const head = root.querySelector(".vz-table__head");
  setText(head.children[0], sample.xTitle);
  setText(head.children[1], sample.yTitle);
  const body = root.querySelector(".vz-table__rows");
  const grid = root.querySelector(".vz-table__grid");
  if (body.children.length !== rows.length) {
    body.replaceChildren(...rows.map((_, i) => {
      const row = el("div", "vz-table__row");
      row.appendChild(el("span", "vz-table__cell"));
      row.appendChild(el("span", "vz-table__cell vz-table__num"));
      stagger(row, i);
      return row;
    }));
    // One unit per row in the grid's height, the header's included: line k sits under row k.
    grid.setAttribute("viewBox", `0 0 100 ${rows.length + 1}`);
    grid.replaceChildren(...rows.map((_, i) => svgEl("line", { x1: 0, x2: 100, y1: i + 1, y2: i + 1 })));
    table.style.setProperty("--rows", String(rows.length + 1));
  }
  rows.forEach((r, i) => {
    setText(body.children[i].children[0], r.label);
    setText(body.children[i].children[1], niceNumber(r.value));
  });
  root.querySelector(".vz-table").style.setProperty("--grid", resolveColor(TABLE_GRID));
}

function fillChart(host, sample, styles, ctx = {}) {
  const kind = kindOf(ctx.kind);
  const root = host.querySelector(".vz-chart");
  if (root._kind !== kind) buildKind(root, kind);
  // The frame names the kind, as it names a slicer's mode.
  const frame = host.parentNode;
  if (frame) frame.dataset.kind = kind;
  if (isBars(kind)) fillBars(root, sample, kind);
  else if (kind === "areaStacked") fillAreaStacked(root, sample);
  else if (kind === "pie" || kind === "donut") fillPie(root, sample, kind === "donut", styles || {});
  else if (kind === "treemap") fillTreemap(root, sample, ctx);
  else if (kind === "table") fillTable(root, sample);
  else fillLine(root, sample, kind === "area");
  if (frame) applyKindStyles(frame, host, kind, styles || {});
  // Data color 2 of the theme: the first color after the background and foreground.
  const color = resolveColor(SERIES_COLOR);
  host.style.setProperty("--series", color);
  // The area chart's fill (a line chart has none).
  host.style.setProperty("--series-area", rgba(color, 0.45));
}

// A kind's own settings (chart.js variants' styleFields), as data attributes
// and variables on the frame: CSS switches parts off, sizes and colours them.
// A field the kind doesn't have reads as Power BI draws it.
function applyKindStyles(frame, host, kind, styles) {
  const on = (key, fallback = true) => (styles[key] ?? fallback) !== false ? "on" : "off";
  // A bar chart lies on its side: its categories are the left axis.
  const side = kind.startsWith("bar");
  frame.dataset.legend = on("legend.show");
  frame.dataset.legendPos = String(styles["legend.position"] || "Top").toLowerCase();
  frame.dataset.xaxis = on(side ? "valueAxis.show" : "categoryAxis.show");
  frame.dataset.yaxis = on(side ? "categoryAxis.show" : "valueAxis.show");
  frame.dataset.grid = on("valueAxis.gridlineShow");
  frame.dataset.labels = on("labels.show", kind === "pie" || kind === "donut" || kind === "treemap");
  frame.dataset.markers = on("lineStyles.showMarker", false);
  frame.dataset.gridH = on("grid.gridHorizontal");
  frame.dataset.gridV = on("grid.gridVertical", false);
  const s = host.style;
  s.setProperty("--label-color", styles["labels.color"] ? resolveColor(styles["labels.color"]) : "");
  s.setProperty("--label-size", styles["labels.fontSize"] ? `${styles["labels.fontSize"]}pt` : "");
  s.setProperty("--stroke", styles["lineStyles.strokeWidth"] ? String(styles["lineStyles.strokeWidth"]) : "");
  [["--th-color", "columnHeaders.fontColor"], ["--th-bg", "columnHeaders.backColor"],
    ["--td-color", "values.fontColorPrimary"], ["--td-bg", "values.backColorPrimary"]]
    .forEach(([name, key]) => s.setProperty(name, styles[key] ? resolveColor(styles[key]) : ""));
}

// A seeded random walk, drifting up a little: 8 months of sales.
function walk(rng, count) {
  let v = 30 + rng() * 25;
  return Array.from({ length: count }, () => {
    v = Math.min(96, Math.max(8, v + (rng() - 0.38) * 22));
    return Math.round(v);
  });
}

// The line's values come first, so a line chart keeps the numbers it always had.
function chartSample(rng) {
  const categories = t("visual.sample.months").split(",");
  const values = walk(rng, 8);
  const series = [0, 1, 2].map(() => walk(rng, 8));
  const slices = t("visual.sample.slices").split(",").slice(0, 5)
    .map(label => ({ label, value: Math.round(10 + rng() * 90) }))
    .sort((a, b) => b.value - a.value);
  const rows = categories.map((label, i) => ({ label, value: (values[i] || 0) * 100 + Math.floor(rng() * 100) }));
  return { xTitle: t("visual.sample.xTitle"), yTitle: t("visual.sample.yTitle"), categories, values, series, slices, rows };
}

// Each kind's own settings (Customize Elements, a kind opened on the board),
// on top of the Chart style every kind shares. Families share one list.
const CARTESIAN = [...axes(), ...dataLabels()];
const SERIES_BARS = [...legend(), ...CARTESIAN];
const LINES = [...CARTESIAN, ...lineStyles()];
const STACKED_AREA = [...legend(), ...CARTESIAN, ...lineStyles()];
const PIE = [...legend(), ...detailLabels()];
const DONUT = [...PIE, ...donutSlices()];
const TABLE = tableStyle();
const TREEMAP = [bool("labels.show", "labels", "labels", true)];

export const chart = {
  id: "chart",
  labelKey: "elements.type.chart",
  family: "chart",
  category: "other",
  keywords: ["chart", "graph", "visual", "graf", "vizuál"],   // generic only: every variant gets these, kind words live on the variants
  // --- chart kinds (W1) ---
  // One library row per Power BI kind (model/ops.js CHART_KINDS, in that order),
  // each in its own group. visualType is what it exports as (CHART_KIND_PBIR).
  variants: [
    { id: "barStacked", labelKey: "library.chart.barStacked", icon: "chart-barStacked", category: "barColumn", visualType: "barChart", keywords: ["stacked", "bar", "horizontal", "skládaný", "pruhový"], styleFields: SERIES_BARS },
    { id: "columnStacked", labelKey: "library.chart.columnStacked", icon: "chart-columnStacked", category: "barColumn", visualType: "columnChart", keywords: ["stacked", "column", "vertical", "skládaný", "sloupcový"], styleFields: SERIES_BARS },
    { id: "barClustered", labelKey: "library.chart.barClustered", icon: "chart-barClustered", category: "barColumn", visualType: "clusteredBarChart", keywords: ["clustered", "bar", "grouped", "skupinový", "pruhový"], styleFields: SERIES_BARS },
    { id: "columnClustered", labelKey: "library.chart.columnClustered", icon: "chart-columnClustered", category: "barColumn", visualType: "clusteredColumnChart", keywords: ["clustered", "column", "grouped", "skupinový", "sloupcový"], styleFields: SERIES_BARS },
    { id: "line", labelKey: "library.chart.line", icon: "chart-line", category: "lineArea", visualType: "lineChart", keywords: ["line", "trend", "spojnicový", "čára"], styleFields: LINES },
    { id: "area", labelKey: "library.chart.area", icon: "chart-area", category: "lineArea", visualType: "areaChart", keywords: ["area", "plošný", "plocha"], styleFields: LINES },
    { id: "areaStacked", labelKey: "library.chart.areaStacked", icon: "chart-areaStacked", category: "lineArea", visualType: "stackedAreaChart", keywords: ["stacked", "area", "skládaný", "plošný"], styleFields: STACKED_AREA },
    { id: "pie", labelKey: "library.chart.pie", icon: "chart-pie", category: "pieDonut", visualType: "pieChart", keywords: ["pie", "slice", "výsečový", "koláč"], styleFields: PIE },
    { id: "donut", labelKey: "library.chart.donut", icon: "chart-donut", category: "pieDonut", visualType: "donutChart", keywords: ["donut", "ring", "prstenec", "prstencový"], styleFields: DONUT },
    { id: "table", labelKey: "library.chart.table", icon: "chart-table", category: "tableMatrix", visualType: "tableEx", keywords: ["table", "grid", "rows", "tabulka", "řádky"], styleFields: TABLE },
    { id: "treemap", labelKey: "library.chart.treemap", icon: "chart-treemap", category: "other", visualType: "treemap", keywords: ["treemap", "tiles", "stromová", "mapa"], styleFields: TREEMAP }
  ],
  // --- end chart kinds ---
  styleFields: [
    ...title({ show: true, fontFamily: "Arial", fontSize: 13 }),
    ...background({}),
    ...border({ color: theme(0), radius: 10 }),
    ...shadow(),
    ...padding(15),
    ...visualHeader(),
    bool("visualTooltip.show", "behaviour", "tooltip", true)
  ],
  preview: {
    size: () => [440, 260],
    // Nothing beyond the common styles.
    applyStyles() {}
  },
  // Visual mode draws the chart with dummy data (see registry.js, "sample").
  sample: {
    defaults: chartSample,
    build: buildChartBody,
    fill: fillChart
  },
  pbir: { template: CHART_TEMPLATE, zBase: 0 }
};
