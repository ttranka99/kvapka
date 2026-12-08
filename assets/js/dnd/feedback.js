// assets/js/dnd/feedback.js
//
// What a drag looks like: the ghost under the pointer, the indicator on the
// target, the placeholder at the landing box, the refusal (red, one shake,
// a reason). It draws and nothing else. It never decides a target, runs an op
// or reads the page, so it imports nothing from dnd/controller.js, targets.js
// or project.js; the controller calls it (API in .specs/phase-C.md).
//
// Everything lives in one fixed layer (#dnd-layer) that is laid exactly over
// #canvas on every call. It is not a child of #canvas because renderLayout()
// drops every child that isn't a card, and the projection re-renders mid-drag.
// Canvas px (target.rect, boxes) are scaled by visualScale() here: the layer
// is in screen px, so the camera's k counts too. Another sheet (Custom
// Layout's board) passes { layer, scale }: the sheet the boxes are on, and
// its screen px per canvas px.

import { flashAll, durationMs, reducedMotion } from "../ui/motion.js";
import { visualScale } from "./scale.js";
import { t } from "../i18n/i18n.js";

const LIFT = 1.03;          // the ghost's scale while carried
const BAR = 4;              // the insertion / seam bar's thickness, screen px
const TIP_GAP = 14;         // tooltip offset from the pointer
const TIP_EDGE = 8;         // the tooltip stays this far inside the viewport
const TIP_MS = 2500;        // a keyboard denial's tooltip goes after this
const GHOST_MAX = 280;      // the ghost's longest side, screen px, at most
const GHOST_ALPHA = 0.85;

let layer = null;
let ghost = null;           // { outer, inner, source, dx, dy, w, h, fromPalette }
let indicator = null;
let indicatorHidden = false;   // faded out while the placeholder shows the landing
let placeholder = null;
let tip = null;
let veils = [];
let dimmedCards = [];
let lastDeniedKey = null;   // the target a denial already shook for
let pointer = { x: 0, y: 0 };
let tipAnchor = null;       // a card's screen rect when the tip belongs to a keyboard move
let tipTimer = 0;

const px = p => ({ x: p.x ?? p.clientX ?? 0, y: p.y ?? p.clientY ?? 0 });
const canvasEl = () => document.getElementById("canvas");

function make(cls, parent) {
  const el = document.createElement("div");
  el.className = cls;
  parent.appendChild(el);
  return el;
}

// The layer follows the sheet's box (#canvas, or `over`) on every call, so a
// scroll or a window resize mid-drag can't leave an indicator behind.
function ensureLayer(over = canvasEl()) {
  if (!layer || !layer.isConnected) {
    layer = document.createElement("div");
    layer.id = "dnd-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
  }
  const r = over ? over.getBoundingClientRect() : { left: 0, top: 0, width: 0, height: 0 };
  layer.style.left = r.left + "px";
  layer.style.top = r.top + "px";
  layer.style.width = r.width + "px";
  layer.style.height = r.height + "px";
  return layer;
}

const place = (el, x, y, w, h) => {
  el.style.left = x + "px";
  el.style.top = y + "px";
  el.style.width = w + "px";
  el.style.height = h + "px";
};

// ---- ghost ------------------------------------------------------------

/** Lifts a copy of the card or palette tile and starts it under the pointer. */
/**
 * `realSize` {w, h} (screen px) is a locked element's own size: the ghost is
 * that card, not shrunk to a chip, so what you carry is what lands.
 */
export function startGhost(sourceEl, p, { fromPalette = false, realSize = null } = {}) {
  dropGhost();
  pointer = px(p);
  const r = sourceEl.getBoundingClientRect();
  const outer = document.createElement("div");
  outer.className = "dnd-ghost" + (fromPalette ? " dnd-ghost--tile" : "");
  const inner = make("dnd-ghost-inner", outer);
  const clone = sourceEl.cloneNode(true);
  // Nothing in a copy may be found by id, or acted on.
  [clone, ...clone.querySelectorAll("[id], [data-id]")].forEach(n => {
    n.removeAttribute("id");
    n.removeAttribute("data-id");
  });
  clone.querySelectorAll(".element-controls, .resize-handle, .add-control").forEach(n => n.remove());
  clone.classList.remove("selected", "is-moving", "split-target-highlight");
  inner.appendChild(clone);
  const gw = realSize ? realSize.w : r.width;
  const gh = realSize ? realSize.h : r.height;
  outer.style.width = gw + "px";
  outer.style.height = gh + "px";
  outer.style.opacity = String(GHOST_ALPHA);
  document.body.appendChild(outer);
  // A big card would hide its own target: shrink it, keeping the grab point.
  // A locked one keeps its real size; the grab point stays inside the card.
  const scale = realSize ? 1 : Math.min(1, GHOST_MAX / (Math.max(r.width, r.height) || 1));
  const grab = (v, size) => Math.min(Math.max(v, 0), size);
  ghost = {
    outer, inner, source: sourceEl, scale, fromPalette, realSize: !!realSize, w: gw, h: gh,
    dx: realSize ? grab((pointer.x - r.left) * (gw / (r.width || 1)), gw) : (pointer.x - r.left) * scale,
    dy: realSize ? grab((pointer.y - r.top) * (gh / (r.height || 1)), gh) : (pointer.y - r.top) * scale
  };
  // The copy lifts and zooms (zoomGhost) about the grab point, so that point stays under the pointer.
  inner.style.transformOrigin = `${ghost.dx / scale}px ${ghost.dy / scale}px`;
  moveGhost(pointer);
  if (!fromPalette) sourceEl.classList.add("dnd-source");
  void outer.offsetWidth;
  outer.classList.add("is-lifted");   // eases the lift in
}

/** The camera zooms out as a drag starts: the carried card follows, eased
 *  (style.css .dnd-ghost-inner), by `f`, the screen scale it lands on over
 *  the one it was grabbed at. A palette tile keeps its size. */
export function zoomGhost(f) {
  if (!ghost || ghost.fromPalette || !(f > 0) || Math.abs(f - 1) < 0.01) return;
  ghost.inner.style.scale = String(f);
}

/** Follows the pointer with no lag: a transform, never a transition. */
export function moveGhost(p) {
  pointer = px(p);
  if (ghost) ghost.outer.style.transform = `translate(${pointer.x - ghost.dx}px, ${pointer.y - ghost.dy}px) scale(${ghost.scale})`;
  if (tip && tip.classList.contains("is-on")) placeTip();
}

/**
 * Lands the ghost. `to`: a box in canvas px, or null. With a box it glides
 * there; with none a card glides back to its source and a palette tile fades.
 * The indicator, placeholder and tooltip go too (the drag is over).
 */
export function endGhost({ to = null, fromPalette = false, layer: over = canvasEl(), scale = null } = {}) {
  clearIndicator();
  hidePlaceholder();
  const g = ghost;
  if (!g) return;
  ghost = null;
  g.source.classList.remove("dnd-source");
  const finish = () => g.outer.remove();
  if (reducedMotion()) { finish(); return; }

  let box = null;
  if (to && over) {
    const cr = over.getBoundingClientRect();
    const s = scale ?? visualScale();
    box = { x: cr.left + to.x * s, y: cr.top + to.y * s, w: to.w * s, h: to.h * s };
  } else if (!fromPalette && !g.fromPalette && g.source.isConnected) {
    const r = g.source.getBoundingClientRect();
    box = { x: r.left, y: r.top, w: r.width, h: r.height };
  }
  g.outer.classList.add("is-landing");
  g.inner.style.scale = "";   // it lands at the box's own size
  if (box) {
    g.outer.style.transform = `translate(${box.x}px, ${box.y}px) scale(1)`;
    g.outer.style.opacity = "1";
    g.outer.style.width = box.w + "px";
    g.outer.style.height = box.h + "px";
    g.outer.classList.remove("is-lifted");
    // The real card is under it by now; let it show through at the end.
    if (to && (fromPalette || g.fromPalette)) g.outer.classList.add("is-fading");
  } else {
    // Nowhere to land: an exit, so it goes quicker than it lifted.
    g.outer.classList.add("is-leaving");
    setTimeout(finish, durationMs("--fast"));
    return;
  }
  g.outer.addEventListener("transitionend", e => { if (e.target === g.outer && e.propertyName === "transform") finish(); });
  setTimeout(finish, durationMs("--base") + 60);
}

/** The ghost's size on screen when it is a real-size (locked) card, else null. */
export function ghostRealSize() {
  return ghost && ghost.realSize ? { w: ghost.w, h: ghost.h } : null;
}

/** The ghost's screen box as carried (its shrink included, the lift's 3 % not), or null. */
export function ghostRect() {
  if (!ghost) return null;
  const r = ghost.outer.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
}

function dropGhost() {
  if (!ghost) return;
  ghost.source.classList.remove("dnd-source");
  ghost.outer.remove();
  ghost = null;
}

// ---- indicators ---------------------------------------------------------

/**
 * The one line (or bar) on a target, from target.rect (canvas px) × visualScale().
 * Classes on #dnd-layer > .dnd-indicator, always .dnd-ind--bar plus
 * .is-vertical | .is-horizontal:
 *   gap         a 4px bar centred in the rect
 *   seam, newRow  the same, full rect width (.dnd-ind--seam for a seam)
 *   edge        a bar on the card's side the drop goes to
 *   end, empty  a bar centred in the rect
 * .is-denied turns it red; .is-hidden fades it out (the placeholder is the
 * only light then). Its element lives for the whole drag: a new target glides
 * it there (CSS), unless it is fresh, hidden or turns the other way, which
 * place it at once and fade it in. A dashed box is only ever the placeholder.
 */
export function showIndicator(target, { denied = false } = {}) {
  if (!target || !target.rect) { clearIndicator(); return; }
  // A new target ends the entry the last denial shook for.
  if (target.key !== lastDeniedKey) lastDeniedKey = null;
  if (!denied) hideTip();   // the reason belongs to a refused target only
  const L = ensureLayer();
  const fresh = !indicator || !indicator.isConnected;
  if (fresh) indicator = make("dnd-indicator", L);
  const s = visualScale();
  const { x, y, w, h } = target.rect;
  let vertical;
  let box;
  if (target.kind === "edge") {
    // The line sits on the side of the card the new one goes beside.
    const side = target.edge;
    vertical = side === "left" || side === "right";
    box = vertical
      ? [(x + (side === "right" ? w : 0)) * s - BAR / 2, y * s, BAR, h * s]
      : [x * s, (y + (side === "bottom" ? h : 0)) * s - BAR / 2, w * s, BAR];
  } else {
    // A bar, a seam or a new row runs along its rect; a gap, an
    // end strip or an empty zone is a bar down its longer side's middle.
    vertical = target.kind !== "seam" && target.kind !== "newRow" && h >= w;
    box = vertical
      ? [x * s + (w * s - BAR) / 2, y * s, BAR, h * s]
      : [x * s, y * s + (h * s - BAR) / 2, w * s, BAR];
  }
  const orient = vertical ? "v" : "h";
  const cls = "dnd-indicator dnd-ind--bar " + (vertical ? "is-vertical" : "is-horizontal")
    + (target.kind === "seam" ? " dnd-ind--seam" : "") + (denied ? " is-denied" : "");
  // From nothing (new, faded out, or the other way round) it appears where it
  // belongs and fades in; from another target it glides.
  const snap = fresh || indicatorHidden || indicator._orient !== orient;
  indicator._orient = orient;
  indicator._cls = cls;
  indicator.dataset.kind = target.kind;
  if (snap && !reducedMotion()) {
    indicator.className = cls + " is-hidden";
    indicator.style.transition = "none";
    place(indicator, ...box);
    void indicator.offsetWidth;
    indicator.style.transition = "";
  } else {
    place(indicator, ...box);
  }
  indicator.className = cls;
  indicatorHidden = false;
}

/** Fades the indicator out and keeps its element: the placeholder takes over. */
export function hideIndicator() {
  if (indicator && indicator.isConnected && !indicatorHidden) {
    indicatorHidden = true;
    indicator.className = (indicator._cls || "dnd-indicator") + " is-hidden";
  }
  hideTip();
  lastDeniedKey = null;
}

export function clearIndicator() {
  if (indicator) { indicator.remove(); indicator = null; }
  indicatorHidden = false;
  hideTip();
  lastDeniedKey = null;
}

/**
 * A dashed box at the landing rect (canvas px) with its size, e.g. "420 × 260".
 * While it is up a new box moves and resizes it (CSS) instead of making a new
 * one; the label changes in place.
 */
export function showPlaceholder(box, label, { layer: over, scale = null } = {}) {
  if (!box) { hidePlaceholder(); return; }
  const L = ensureLayer(over);
  if (!placeholder || !placeholder.isConnected) {
    placeholder = make("dnd-placeholder", L);
    make("dnd-placeholder-label", placeholder);
  }
  const s = scale ?? visualScale();
  place(placeholder, box.x * s, box.y * s, box.w * s, box.h * s);
  const tag = placeholder.firstChild;
  tag.textContent = label ?? "";
  fitLabel(tag, box.x * s, box.y * s, box.w * s, box.h * s, L);
}

// The label sits inside the placeholder while it fits there (one line, always).
// Otherwise it is a small pill outside the box: above it, or below when there is
// no room above, kept inside the canvas.
function fitLabel(tag, x, y, w, h, L) {
  const B = 2, MARGIN = 6;   // the placeholder's border, the pill's distance from the box
  tag.classList.remove("is-outside");
  tag.style.left = tag.style.top = "";
  const lw = tag.offsetWidth, lh = tag.offsetHeight;
  if (lw + 8 <= w && lh + 4 <= h) return;
  const canvasW = parseFloat(L.style.width) || 0, canvasH = parseFloat(L.style.height) || 0;
  let top = y - lh - MARGIN;
  if (top < 0) top = Math.min(y + h + MARGIN, Math.max(0, canvasH - lh));
  const left = Math.max(0, Math.min(x + w / 2 - lw / 2, canvasW - lw));
  tag.classList.add("is-outside");
  tag.style.left = left - x - B + "px";
  tag.style.top = top - y - B + "px";
}

/** Removes the placeholder; with `fade` it fades out first (an exit, so it is quick). */
export function hidePlaceholder({ fade = false } = {}) {
  if (!placeholder) return;
  const el = placeholder;
  placeholder = null;
  if (!fade || reducedMotion()) { el.remove(); return; }
  el.className = "dnd-placeholder is-leaving";
  setTimeout(() => el.remove(), durationMs("--fast"));
}

// ---- refusal --------------------------------------------------------------

/**
 * A denied target: red indicator, the ghost (or `el`) shakes once per entry
 * into `target.key`, locked blockers pulse, a tooltip gives the reason.
 * A null target (a keyboard move) shakes every time. Reduced motion keeps the
 * tooltip and the red and drops the shake. `reason` is { key, params }, or a
 * text already in the user's language (an engine diagnostic's message).
 */
export function deny(target, { reason = null, blockers = [], pointer: p = null, el = null } = {}) {
  if (p) pointer = px(p);
  if (target) showIndicator(target, { denied: true });
  const entry = !target || target.key !== lastDeniedKey;
  if (target) lastDeniedKey = target.key;
  if (entry) {
    shake(el || (ghost && ghost.inner));
    flashAll(blockers);
  }
  if (reason) showTip(typeof reason === "string" ? reason : t(reason.key, reason.params), !target && el ? el : null);
}

/** A shake of `el` with no tooltip: "nowhere to go". */
export function nudge(el) {
  shake(el);
}

function shake(el) {
  if (!el || reducedMotion()) return;
  el.classList.remove("dnd-shake");
  void el.offsetWidth;   // restart if it is still shaking
  el.classList.add("dnd-shake");
  const done = () => el.classList.remove("dnd-shake");
  el.addEventListener("animationend", done, { once: true });
  setTimeout(done, durationMs("--slower") + 60);
}

// A keyboard denial has no pointer to follow and no drag to end it, so its tip
// sits by the card and goes on a timer or the next key / press.
function showTip(text, anchorEl = null) {
  clearTimeout(tipTimer);
  document.removeEventListener("keydown", hideTip, true);
  document.removeEventListener("pointerdown", hideTip, true);
  tipAnchor = anchorEl ? anchorEl.getBoundingClientRect() : null;
  if (tipAnchor) {
    tipTimer = setTimeout(hideTip, TIP_MS);
    document.addEventListener("keydown", hideTip, true);
    document.addEventListener("pointerdown", hideTip, true);
  }
  if (!tip || !tip.isConnected) {
    tip = document.createElement("div");
    tip.className = "dnd-tip";
    tip.setAttribute("role", "status");
    document.body.appendChild(tip);
  }
  tip.textContent = text;
  tip.classList.add("is-on");
  placeTip();
}

function placeTip() {
  const vw = document.documentElement?.clientWidth || globalThis.innerWidth || Infinity;
  const vh = document.documentElement?.clientHeight || globalThis.innerHeight || Infinity;
  const w = tip.offsetWidth || 260;
  const h = tip.offsetHeight || 32;
  let x, y;
  if (tipAnchor) {
    // Above the card, or below it when there is no room above.
    x = tipAnchor.left;
    y = tipAnchor.top - h - TIP_GAP / 2;
    if (y < TIP_EDGE) y = tipAnchor.bottom + TIP_GAP / 2;
  } else {
    // Right of and below the pointer; flipped left / above when that overflows.
    x = pointer.x + TIP_GAP;
    y = pointer.y + TIP_GAP;
    if (x + w + TIP_EDGE > vw) x = pointer.x - TIP_GAP - w;
    if (y + h + TIP_EDGE > vh) y = pointer.y - TIP_GAP - h;
  }
  x = Math.max(TIP_EDGE, Math.min(x, vw - w - TIP_EDGE));
  y = Math.max(TIP_EDGE, Math.min(y, vh - h - TIP_EDGE));
  tip.style.transform = `translate(${x}px, ${y}px)`;
}

function hideTip() {
  clearTimeout(tipTimer);
  document.removeEventListener("keydown", hideTip, true);
  document.removeEventListener("pointerdown", hideTip, true);
  tipAnchor = null;
  if (tip) { tip.remove(); tip = null; }
}

// ---- dimmed zones -----------------------------------------------------------

/**
 * Dims what can't take the dragged type. Each entry is either a card id (the
 * card gets .is-dnd-dimmed) or a { x, y, w, h } box in canvas px (a veil,
 * .dnd-veil, for a zone with no cards in it). The caller owns which zones;
 * this only paints them.
 */
export function dimZones(zones = []) {
  undimZones();
  const L = ensureLayer();
  const s = visualScale();
  zones.forEach(z => {
    if (typeof z === "string") {
      const card = document.querySelector(`#canvas > .canvas-element[data-id="${CSS.escape(z)}"]`);
      if (card) { card.classList.add("is-dnd-dimmed"); dimmedCards.push(card); }
    } else if (z && typeof z.w === "number") {
      const v = make("dnd-veil", L);
      place(v, z.x * s, z.y * s, z.w * s, z.h * s);
      veils.push(v);
    }
  });
}

export function undimZones() {
  dimmedCards.forEach(c => c.classList.remove("is-dnd-dimmed"));
  dimmedCards = [];
  veils.forEach(v => v.remove());
  veils = [];
}
