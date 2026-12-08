// assets/js/ui/glass.js
//
// LIQUID GLASS refraction (style.css LIQUID GLASS), after kube.io's "Liquid
// Glass in the Browser". A glass panel's rim is a convex bezel: light through
// it bends (Snell, glass n = 1.5), so near the edge the panel shows what lies
// a little further out, squeezed in. The bend is a displacement map (R = x,
// G = y, 128 = none) drawn once per size into a canvas and used by an SVG
// filter as the panel's backdrop-filter. Chromium only: other browsers can't
// use an SVG filter as a backdrop-filter and keep the plain blur.
//
// Readable without a bigger blur (blur is what costs, every frame the backdrop
// moves): the body is frosted by one colour matrix (contrast down, light up:
// chart lines behind the text go faint), while the rim keeps the backdrop's
// own contrast so its bend shows. The map's B channel is the rim's weight.
//
// The map is drawn per size, never per frame: a panel whose size is easing
// (the card's morph) stretches the map it has (the feImage is resized with
// it, an attribute write) and gets a new one once it has settled, so
// refraction stays on through the move, with no swap to blur. A camera move
// under a panel changes nothing here: the compositor re-filters the backdrop
// as it did for the plain blur.

const BEZEL = 24;           // px of rim that bends
const DEPTH = 40;           // px of glass at the rim's top (how strongly it bends)
const N_GLASS = 1.5;
const RES = 0.5;            // the map is drawn at half size; it is smooth, the filter scales it
const SETTLE_MS = 160;      // a size held this long gets its own map
const FROST = 0.45;         // the body keeps this share of the backdrop's contrast, the rest is white
const SATURATE = 1.4;

// The body's one colour matrix: saturate, then contrast down toward white.
function frostMatrix() {
  const s = SATURATE, f = FROST, w = (1 - FROST).toFixed(3);
  const rows = [
    [0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s],
    [0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s]
  ];
  return rows.map(r => `${r.map(v => (v * f).toFixed(4)).join(" ")} 0 ${w}`).join(" ") + " 0 0 0 1 0";
}
const NS = "http://www.w3.org/2000/svg";

let defs = null;
let seq = 0;

/** Whether this browser can refract a backdrop (Chromium: Chrome, Edge). */
export const canRefract = () => !!navigator.userAgentData?.brands?.some(b => b.brand === "Chromium");

// The rim's surface: a convex squircle rising from the edge (x = 0) to the
// flat top (x = 1); its slope bends the light.
const height = x => Math.pow(1 - Math.pow(1 - x, 4), 1 / 4);

// How far (px) the light shifts sideways at a point `x` of the way across the
// rim: through a slope of angle a it refracts to asin(sin a / n), and the
// difference carried down through the glass's height there is the shift.
function shiftAt(x) {
  const dx = 0.001;
  const slope = (height(Math.min(1, x + dx)) - height(Math.max(0, x - dx))) / (2 * dx) * (DEPTH / BEZEL);
  const a = Math.atan(slope);
  const t = Math.asin(Math.sin(a) / N_GLASS);
  return DEPTH * height(x) * Math.tan(a - t);
}

// The map for a w × h panel with corner radius r: at each pixel, the distance
// in from the rounded rect's edge and the outward direction there (the
// gradient of its signed distance), so the rim bends toward its own edge.
function drawMap(w, h, r) {
  const W = Math.max(2, Math.round(w * RES));
  const H = Math.max(2, Math.round(h * RES));
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  const img = ctx.createImageData(W, H);
  for (let o = 0; o < img.data.length; o += 4) {
    img.data[o] = img.data[o + 1] = 128;   // no shift
    img.data[o + 2] = 0;                    // no rim
    img.data[o + 3] = 255;
  }
  const profile = [];
  let max = 0;
  for (let i = 0; i <= 64; i++) {
    profile.push(shiftAt(i / 64));
    max = Math.max(max, Math.abs(profile[i]));
  }
  const hw = w / 2, hh = h / 2, rr = Math.min(r, hw, hh);
  const band = Math.ceil(Math.max(BEZEL, rr) * RES) + 1;   // only the rim bends; the middle stays neutral
  for (let py = 0; py < H; py++) {
    const rim = py < band || py >= H - band;
    for (let px = 0; px < W; px++) {
      if (!rim && px === band) px = Math.max(band, W - band);
      const x = (px + 0.5) / RES - hw, y = (py + 0.5) / RES - hh;
      const qx = Math.abs(x) - (hw - rr), qy = Math.abs(y) - (hh - rr);
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
      const outside = Math.hypot(ox, oy) + Math.min(Math.max(qx, qy), 0) - rr;
      const d = -outside;   // px in from the edge
      let vx = 0, vy = 0, weight = 0;
      if (d >= 0 && d < BEZEL && max > 0) {
        let nx, ny;
        if (ox > 0 || oy > 0) { const l = Math.hypot(ox, oy); nx = ox / l; ny = oy / l; }
        else if (qx > qy) { nx = 1; ny = 0; }
        else { nx = 0; ny = 1; }
        const m = profile[Math.round((d / BEZEL) * 64)] / max;
        vx = Math.sign(x) * nx * m;
        vy = Math.sign(y) * ny * m;
        const u = d / BEZEL;
        weight = 1 - u * u * (3 - 2 * u);   // 1 at the edge, easing to 0 where the bezel ends
      }
      const o = (py * W + px) * 4;
      img.data[o] = 128 + Math.round(vx * 127);
      img.data[o + 1] = 128 + Math.round(vy * 127);
      img.data[o + 2] = Math.round(weight * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  return { url: canvas.toDataURL(), scale: 2 * max };
}

function node(tag, attrs, parent) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  parent?.appendChild(n);
  return n;
}

/**
 * Gives `el` a refracting backdrop (Chromium; elsewhere nothing). The panel's
 * own CSS reads var(--lg-refract) (style.css LIQUID GLASS). It follows `el`'s
 * size by itself.
 */
export function refract(el, { blur = 3 } = {}) {
  if (!canRefract()) return () => {};
  if (!defs) {
    const svg = node("svg", { class: "lg-defs", width: "0", height: "0", "aria-hidden": "true", focusable: "false" }, document.body);
    defs = node("defs", {}, svg);
  }
  const id = `lg-refract-${++seq}`;
  const filter = node("filter", {
    id, x: "0", y: "0", width: "1", height: "1",
    filterUnits: "objectBoundingBox", primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB"
  }, defs);
  // Sized in px: Chromium leaves a percentage-sized feImage empty here.
  const map = node("feImage", { x: "0", y: "0", width: "1", height: "1", preserveAspectRatio: "none", result: "map" }, filter);
  node("feGaussianBlur", { in: "SourceGraphic", stdDeviation: String(blur), result: "soft" }, filter);
  const shift = node("feDisplacementMap", { in: "soft", in2: "map", scale: "0", xChannelSelector: "R", yChannelSelector: "G", result: "bent" }, filter);
  // Body: frosted. Rim: the bent backdrop as it is, laid over it by the rim's weight.
  node("feColorMatrix", { in: "bent", type: "matrix", values: frostMatrix(), result: "frost" }, filter);
  node("feColorMatrix", { in: "map", type: "matrix", values: "0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 1 0 0", result: "weight" }, filter);
  node("feComposite", { in: "bent", in2: "weight", operator: "in", result: "rim" }, filter);
  node("feComposite", { in: "rim", in2: "frost", operator: "over" }, filter);
  let drawn = "";
  let timer = 0;
  const draw = (w, h) => {
    const key = `${Math.round(w / 2)}x${Math.round(h / 2)}`;   // a 2px change is not worth a new map
    if (key === drawn) return;
    drawn = key;
    const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
    const { url, scale } = drawMap(w, h, radius);
    map.setAttribute("href", url);
    shift.setAttribute("scale", scale.toFixed(2));
  };
  // Every size change stretches the map at once; a size that holds gets its own.
  const follow = (w, h) => {
    if (!(w > 0 && h > 0)) return;
    map.setAttribute("width", w.toFixed(1));
    map.setAttribute("height", h.toFixed(1));
    if (!drawn) { draw(w, h); return; }
    clearTimeout(timer);
    timer = setTimeout(() => draw(w, h), SETTLE_MS);
  };
  new ResizeObserver(([entry]) => {
    const box = entry.borderBoxSize?.[0];
    if (box) follow(box.inlineSize, box.blockSize);
  }).observe(el);
  el.style.setProperty("--lg-refract", `url(#${id})`);
  el.classList.add("lg-refracts");
}
