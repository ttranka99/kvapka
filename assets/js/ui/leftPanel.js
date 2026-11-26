// assets/js/ui/leftPanel.js
//
// The left panel: a slim strip of icons that is always there, and one card
// beside it that morphs between what it shows.
//
//   strip   the logo on top, then Studio, then Template, Element (off until
//           something is selected) and one icon per visual group
//           (treeChildren(), from visuals/registry.js categories()), then Custom
//           Layout and Customize Elements. Every one of them is the same kind of
//           row (no indent, no guide line: R-D19); a hairline divides Studio's
//           children from the sections. At the foot: the bell, the language pill,
//           Help, About and the expand toggle. In the two other sections the
//           children fold into Studio (they stagger out toward it, the icons
//           below close up, the open card leaves in step); back in Studio they
//           unfold again.
//           One ink blob behind the icons marks the active one. It is two
//           circles under an SVG goo filter (index.html #goo), so it stretches
//           and melts as it travels. The filter is on that layer only.
//   card    one floating window, one fixed width: Template, the selected
//           Element or a group of visuals. Switching eases its height; the old
//           content fades out with a little blur while the new rows fade and
//           rise, staggered. Opening scales it up from 0.95 at the strip icon;
//           closing goes back to it, 20% quicker. Reduced motion, the stacked
//           layout and the other sections jump instead.
//   modes   compact (64px, icons only; the card floats over the stage) and
//           expanded (220px, labels and count badges beside the icons, the
//           card docked next to it). Expanded sets body.lp-docked and
//           --lp-dock-w on <html> (the width the panel takes from the stage's
//           left edge, in px), and tells the camera nothing is covered. The
//           mode is remembered (ui/uiPrefs.js panelMode); under NARROW_PX it
//           starts compact. [ toggles it.
//
// Which card shows:
//   - a click on a strip icon commits that card; a second click on the open
//     one closes it. Hovering an icon for HOVER_MS (compact mode only) previews
//     its card without committing; leaving the strip and the card (LEAVE_MS)
//     puts the committed one back, and touching the preview (a click, a focus)
//     keeps it.
//   - selecting an element switches to Element, opening the card if it was
//     closed. Deselecting returns to the card that was open before, or closes
//     it if none was. The selection comes in as the kvapka:selection event
//     (ui/selection.js).
//   - real canvas work (a move, a resize, a drop, an add) closes a Template or
//     group card so the sheet has the room back, never the Element card, and
//     never when the card is docked (it covers nothing then).
//   - Esc closes the card (when nothing is selected: then Esc deselects);
//     / opens a group's search.
//
// The panel tells the camera what it covers: on every change, and on every
// frame of a morph, it dispatches kvapka:occlusion on the document with
// { left, top, right, bottom } in viewport px (the strip and the open card),
// or null when it covers nothing that matters (stacked, expanded, or another
// section is on screen). The camera never reads this DOM.
//
// Remembered across visits (ui/uiPrefs.js): the card that was open and the
// mode. Under NARROW_PX the card starts closed and the strip compact whatever
// was saved.
//
// Stacked (900px): the strip is a row across the top and the card a block
// under it (CSS); nothing animates and there is no expanded mode. Custom
// Layout and Customize Elements fold the children away.

import { categories } from "../visuals/registry.js";
import * as state from "../state/state.js";
import { getPrefs, updatePrefs, PANEL_MODES } from "./uiPrefs.js";
import { onLibraryEvent, focusLibrarySearch, setLibraryGroup } from "./palette.js";
import { reducedMotion } from "./motion.js";
import { t, applyStaticText, onLocaleChange, getLocale } from "../i18n/i18n.js";
import { icon } from "./icon.js";

const HOVER_MS = 150;       // hover on a strip icon before its card previews
const LEAVE_MS = 300;       // the pointer away from strip and card before a preview ends
const TIP_MS = 400;         // hover before a strip icon's tooltip shows
const NARROW_PX = 1280;     // narrower windows start with the card closed
const TIP_GAP = 8;          // px between the strip and a tooltip
const ICON_PX = 40;         // a strip icon cell: stands in for a missing one
const ROW_STEP_MS = 30;     // stagger between rows entering and children folding
const ROW_CAP = 8;          // rows past this one enter together
const ENTER_SCALE = 0.95;   // a card opens from this, and closes back to it

// --- Pure rules (the tests call these) -----------------------------------------

/** "template", "element" or "group" for a card id (a group's id is its category). */
export const cardKind = card => (card === "template" || card === "element" ? card : "group");

/**
 * What a selection change does to the card. `card` is the committed one (null
 * = closed), `back` the card to return to when the selection goes.
 * Selecting opens Element and remembers what was open; deselecting returns to
 * it (or closes). Anything else is untouched.
 */
export function reduceSelect({ card, back }, selected) {
  if (selected) return card === "element" ? { card, back } : { card: "element", back: card };
  if (card === "element") return { card: back ?? null, back: null };
  return { card, back: null };
}

/** What real canvas work does: closes a Template or group card, never Element
 *  (which also forgets the card it would return to: the work closed that). */
export function reduceWork({ card, back }) {
  return card === "element" ? { card, back: null } : { card: null, back: null };
}

/** The card to start with: the saved one if this build still has it, closed
 *  on a narrow window or when it was closed, otherwise Template. */
export function startCard({ lastCard, groupIds, narrow }) {
  if (narrow || lastCard === null) return null;
  return lastCard === "template" || groupIds.includes(lastCard) ? lastCard : "template";
}

/** The box that covers all of `rects` ({ left, top, right, bottom }), or null. */
export function unionRect(rects) {
  const list = rects.filter(Boolean);
  if (!list.length) return null;
  return {
    left: Math.min(...list.map(r => r.left)),
    top: Math.min(...list.map(r => r.top)),
    right: Math.max(...list.map(r => r.right)),
    bottom: Math.max(...list.map(r => r.bottom)),
  };
}

/**
 * The strip rows that follow Studio, in order: Template, Element, then one per
 * group (they fold into Studio in the other sections). `groups` is categories()
 * (or a test's own).
 *   [{ id, kind: "template" | "element" | "group", labelKey, icon, count? }]
 */
export function treeChildren(groups) {
  return [
    { id: "template", kind: "template", labelKey: "template.title", icon: "template" },
    { id: "element", kind: "element", labelKey: "selection.title", icon: "element" },
    ...groups.map(g => ({ id: g.id, kind: "group", labelKey: g.labelKey, icon: g.icon, count: g.visuals.length })),
  ];
}

/** The strip mode to start with: the saved one, compact on a narrow window. */
export const startMode = ({ saved, narrow }) => (!narrow && saved === "expanded" ? "expanded" : "compact");

/**
 * What the docked panel takes from the stage's left edge, in px: the gutter,
 * the strip, the card beside it when one is open, and a gap before the stage.
 * 0 when compact (the panel floats over the stage). The same number is
 * --lp-dock-w on <html>.
 */
export function dockWidth({ expanded, cardOpen, gutter = 16, stripW = 220, cardW = 300, gap = 8 }) {
  if (!expanded) return 0;
  return gutter + stripW + (cardOpen ? gap + cardW : 0) + gap;
}

/** The delay of row `index` in a staggered entrance (rows past the cap enter together). */
export const staggerDelay = (index, step = ROW_STEP_MS, cap = ROW_CAP) => Math.min(Math.max(index, 0), cap) * step;

// --- State -----------------------------------------------------------------------

// Handed in by app.js (initLeftPanel), so this module stays free of the
// render chain and its pure rules load in the tests.
let deps = {
  activeSection: () => "studio",
  onSectionChange: () => {},
};
const activeSection = () => deps.activeSection();

let panel = null;
let strip = null;
let track = null;
let children = null;
let card = null;
let tip = null;
let committed = null;       // the card the user chose, or Element while selected
let shown = null;           // what the card shows: differs from committed while previewing
let back = null;            // the card Element returns to on deselect
let lastOpen = "template";  // what the Esc / card toggles reopen
let lastGroup = null;       // what / opens
let hasSelection = false;
let mode = "compact";       // the chosen strip mode; stacked windows are compact whatever it says

const stackedQuery = () => window.matchMedia("(max-width: 900px)");
const narrowQuery = () => window.matchMedia(`(max-width: ${NARROW_PX - 0.02}px)`);
const isStacked = () => stackedQuery().matches;
const inStudio = () => activeSection() === "studio";
const effectiveMode = () => (isStacked() ? "compact" : mode);
const isExpanded = () => effectiveMode() === "expanded";
// Whether the card can be searched at all: only with the canvas on screen.
const canToggle = () => !!card && inStudio();

const $ = id => document.getElementById(id);
const buttonFor = id => strip?.querySelector(`[data-card="${id}"]`);
const pane = kind => card.querySelector(`.lp-pane[data-pane="${kind}"]`);
const activePane = () => card.querySelector(".lp-pane.is-active");

// --- Content --------------------------------------------------------------------

function tokenMs(token) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const ms = raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
  return Number.isFinite(ms) ? ms : 0;
}

const easeToken = (token, fallback) => getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;

/** The card's own size move: a large surface, so the panel curve. */
function motionTiming() {
  return { duration: tokenMs("--slow") || 240, easing: easeToken("--ease-panel", "ease-out") };
}

/** The Element card's subtitle: the size the fields show. */
function elementSub() {
  return t("card.sub.element", { w: $("sel-width")?.textContent ?? "", h: $("sel-height")?.textContent ?? "" });
}

/** Puts card `id` into the card's head and shows its pane. No animation. */
function fill(id) {
  const kind = cardKind(id);
  card.dataset.kind = kind;
  card.querySelectorAll(".lp-pane").forEach(p => p.classList.toggle("is-active", p.dataset.pane === kind));

  const title = $("lp-title-static");
  const elementTitle = $("lp-title-element");
  const count = $("lp-count");
  elementTitle.hidden = kind !== "element";
  title.hidden = kind === "element";
  count.hidden = kind !== "group";

  if (kind === "template") {
    title.textContent = t("template.title");
    $("lp-sub").textContent = t("template.intro");
  } else if (kind === "element") {
    $("lp-sub").textContent = elementSub();
  } else {
    const group = categories().find(g => g.id === id);
    title.textContent = group ? t(group.labelKey) : "";
    count.textContent = String(group?.visuals.length ?? 0);
    $("lp-sub").textContent = t("palette.dragHint");
    setLibraryGroup(id);
  }
}

// --- The blob and the ghost ------------------------------------------------------

let blobLayer = null;
let blobHead = null;
let blobTail = null;
let ghostEl = null;
let blobRect = null;        // where the blob was last sent: { x, y, w, h } in track px
let litBtn = null;

/** A box's offset inside `ancestor` by layout alone, so a transform in flight
 *  (a button gliding while the children fold) doesn't move the answer. */
function offsetIn(el, ancestor) {
  let x = 0;
  let y = 0;
  let node = el;
  while (node && node !== ancestor) {
    x += node.offsetLeft;
    y += node.offsetTop;
    node = node.offsetParent;
  }
  return node ? { x, y } : null;
}

/** Where the blob sits behind `btn`: its icon cell when compact, the whole
 *  row when expanded. */
function blobRectFor(btn) {
  if (!btn || btn.offsetParent === null) return null;
  const at = offsetIn(btn, track);
  if (!at) return null;
  if (isExpanded()) return { x: at.x, y: at.y, w: btn.offsetWidth, h: btn.offsetHeight };
  const cell = btn.querySelector(".lp-ico") || btn;
  return { x: at.x + cell.offsetLeft, y: at.y + cell.offsetTop, w: cell.offsetWidth, h: cell.offsetHeight };
}

const place = r => ({ transform: `translate(${r.x}px, ${r.y}px)`, width: `${r.w}px`, height: `${r.h}px` });

function applyPlace(el, r) {
  const p = place(r);
  el.style.transform = p.transform;
  el.style.width = p.width;
  el.style.height = p.height;
}

/** Where an element is drawn right now (mid-animation included). */
function drawnRect(el) {
  const cs = getComputedStyle(el);
  const m = new DOMMatrix(cs.transform === "none" ? undefined : cs.transform);
  return { x: m.m41, y: m.m42, w: parseFloat(cs.width), h: parseFloat(cs.height) };
}

let blobAnims = [];

/**
 * Sends the blob to `btn`. The head goes in 260ms and stretches by 12% along
 * the way, the tail follows 60ms later in 300ms; under the goo filter they
 * read as one liquid shape. Ease-in-out, no bounce. Without `animate` (or
 * under reduced motion, or the first time) it jumps.
 */
function placeBlob(btn, animate) {
  if (!blobLayer) return;
  const to = isStacked() ? null : blobRectFor(btn);
  if (!to) {
    blobLayer.classList.remove("is-on");
    blobRect = null;
    return;
  }
  const same = blobRect && ["x", "y", "w", "h"].every(k => Math.abs(blobRect[k] - to[k]) < 0.5);
  if (same && blobLayer.classList.contains("is-on")) return;
  const go = animate && blobRect && blobLayer.classList.contains("is-on") && !reducedMotion() && typeof blobHead.animate === "function";
  const fromHead = go ? drawnRect(blobHead) : null;
  const fromTail = go ? drawnRect(blobTail) : null;
  blobAnims.forEach(a => { try { a.cancel(); } catch { /* gone */ } });
  blobAnims = [];
  blobRect = to;
  applyPlace(blobHead, to);
  applyPlace(blobTail, to);
  blobLayer.classList.add("is-on");
  if (!go) return;

  const easing = easeToken("--ease-liquid", "cubic-bezier(0.65, 0, 0.35, 1)");
  blobAnims.push(blobHead.animate([place(fromHead), place(to)], { duration: 260, easing }));
  blobAnims.push(blobTail.animate([place(fromTail), place(to)], { duration: 300, delay: 60, easing, fill: "backwards" }));
  const dx = Math.abs(to.x - fromHead.x);
  const dy = Math.abs(to.y - fromHead.y);
  if (dx + dy >= 1) {
    const axis = dy >= dx ? "scaleY" : "scaleX";
    blobAnims.push(blobHead.firstElementChild.animate(
      [{ transform: "none" }, { offset: 0.45, transform: `${axis}(1.12)` }, { transform: "none" }],
      { duration: 260, easing },
    ));
  }
}

/** The faint ghost under the pointer: where the blob would go. */
function placeGhost(btn) {
  if (!ghostEl) return;
  const r = btn && btn !== litBtn && !btn.disabled && !isStacked() ? blobRectFor(btn) : null;
  if (!r) {
    ghostEl.classList.remove("is-on");
    return;
  }
  const wasOn = ghostEl.classList.contains("is-on");
  // It appears in place instead of travelling from wherever it was last.
  if (!wasOn) ghostEl.classList.add("is-placing");
  applyPlace(ghostEl, r);
  if (!wasOn) {
    void ghostEl.offsetWidth;
    ghostEl.classList.remove("is-placing");
  }
  ghostEl.classList.add("is-on");
}

/** The icon the blob sits behind: the section when it isn't Studio, else the
 *  card that shows, else Studio. */
function litTarget() {
  const section = activeSection();
  if (section !== "studio") return strip.querySelector(`[data-section="${section}"]`);
  return (shown && buttonFor(shown)) || strip.querySelector('[data-section="studio"]');
}

function syncStrip(animate = true) {
  strip.querySelectorAll("[data-card]").forEach(button => {
    const on = inStudio() && !!shown && button.dataset.card === shown;
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-expanded", String(on));
  });
  const element = $("strip-element");
  if (element) element.disabled = !hasSelection;
  const target = litTarget();
  strip.querySelectorAll(".lp-strip-btn.is-lit").forEach(button => { if (button !== target) button.classList.remove("is-lit"); });
  target?.classList.add("is-lit");
  litBtn = target;
  placeBlob(target, animate);
}

// --- Folding the children into Studio -----------------------------------------------

let folded = false;
let foldAnims = [];
let foldToken = 0;

function cancelFold() {
  foldToken++;
  foldAnims.forEach(a => { try { a.cancel(); } catch { /* gone */ } });
  foldAnims = [];
  if (!children) return;
  children.classList.remove("is-leaving");
  children.style.left = children.style.top = children.style.width = "";
  children.inert = false;
}

/**
 * Folds the children into Studio (other sections) or unfolds them. The layout
 * is final at once (the children leave or join the flow) and the motion is
 * transform and opacity only: the children stagger toward or out of Studio
 * (30ms apart, scaled and faded: 20% shorter on the way out), and the icons
 * below glide to their new place (FLIP).
 */
function setFolded(fold, animate) {
  if (!children || fold === folded) return;
  folded = fold;
  cancelFold();
  const studio = strip.querySelector('[data-section="studio"]');
  const followers = [...track.querySelectorAll(":scope > .lp-strip-btn")].filter(b => b !== studio);
  const kids = [...children.querySelectorAll(".lp-child")];
  if (!animate || !kids.length) {
    children.classList.toggle("is-folded", fold);
    return;
  }

  const token = foldToken;
  const slow = tokenMs("--slow") || 240;
  const before = followers.map(b => b.offsetTop);
  const studioMid = studio.offsetTop + studio.offsetHeight / 2;

  if (fold) {
    // Pin the children where they are, out of the flow, and let the rest close up.
    const kidMid = kids.map(k => (offsetIn(k, track)?.y ?? 0) + k.offsetHeight / 2);
    children.style.left = `${children.offsetLeft}px`;
    children.style.top = `${children.offsetTop}px`;
    children.style.width = `${children.offsetWidth}px`;
    children.classList.add("is-leaving");
    children.inert = true;
    const out = slow * 0.8;
    kids.forEach((kid, i) => foldAnims.push(kid.animate(
      [{ opacity: 1, transform: "none" }, { opacity: 0, transform: `translateY(${studioMid - kidMid[i]}px) scale(0.6)` }],
      { duration: out, delay: staggerDelay(i), easing: "ease-in", fill: "forwards" },
    )));
    foldAnims.push(children.animate([{ opacity: 1 }, { opacity: 0 }], { duration: out, delay: staggerDelay(kids.length - 1) / 2, easing: "ease-in", fill: "forwards" }));
    glide(followers, before, slow);
    Promise.allSettled(foldAnims.map(a => a.finished)).then(() => {
      if (token !== foldToken) return;
      children.classList.add("is-folded");
      cancelFold();
    });
    return;
  }

  children.classList.remove("is-folded");
  const kidMid = kids.map(k => (offsetIn(k, track)?.y ?? 0) + k.offsetHeight / 2);
  kids.forEach((kid, i) => foldAnims.push(kid.animate(
    [{ opacity: 0, transform: `translateY(${studioMid - kidMid[i]}px) scale(0.6)` }, { opacity: 1, transform: "none" }],
    { duration: slow, delay: 40 + staggerDelay(i), easing: easeToken("--ease-out", "ease-out"), fill: "backwards" },
  )));
  foldAnims.push(children.animate([{ opacity: 0 }, { opacity: 1 }], { duration: slow, delay: 40, easing: "ease-out", fill: "backwards" }));
  glide(followers, before, slow);
}

/** FLIP: each of `els` was at `before` (offsetTop) and is laid out elsewhere now. */
function glide(els, before, duration) {
  els.forEach((el, i) => {
    const delta = before[i] - el.offsetTop;
    if (Math.abs(delta) < 1) return;
    foldAnims.push(el.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }], { duration, easing: easeToken("--ease-in-out", "ease-in-out") }));
  });
}

// --- Occlusion -------------------------------------------------------------------

let lastOcclusion = "";
let occlusionRaf = 0;
let tracking = false;
let trackRaf = 0;

function occlusionNow() {
  // Docked (expanded) the stage steps aside, so nothing floats over it.
  if (!strip || isStacked() || isExpanded() || !inStudio()) return null;
  const box = r => (r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, right: r.right, bottom: r.bottom } : null);
  const rects = [box(strip.getBoundingClientRect())];
  if (card.classList.contains("is-open")) rects.push(box(card.getBoundingClientRect()));
  const u = unionRect(rects);
  return u && { left: Math.round(u.left), top: Math.round(u.top), right: Math.round(u.right), bottom: Math.round(u.bottom) };
}

function publishOcclusion() {
  const detail = occlusionNow();
  const key = JSON.stringify(detail);
  if (key === lastOcclusion) return;
  lastOcclusion = key;
  document.dispatchEvent(new CustomEvent("kvapka:occlusion", { detail }));
}

/** One publish a frame at most, for changes that come in bursts. */
function scheduleOcclusion() {
  if (occlusionRaf) return;
  occlusionRaf = requestAnimationFrame(() => { occlusionRaf = 0; publishOcclusion(); });
}

/** Publishes on every frame while `tracking`, so the camera follows a morph. */
function trackMorph() {
  tracking = true;
  cancelAnimationFrame(trackRaf);
  const tick = () => {
    publishOcclusion();
    if (tracking) trackRaf = requestAnimationFrame(tick);
  };
  tick();
}

function stopTracking() {
  tracking = false;
  cancelAnimationFrame(trackRaf);
  publishOcclusion();
}

// --- Docking ----------------------------------------------------------------------

const cssPx = (token, el = document.documentElement) => parseFloat(getComputedStyle(el).getPropertyValue(token)) || 0;

/**
 * Expanded mode docks the panel: body.lp-docked and --lp-dock-w on <html> (the
 * px the panel takes from the stage's left edge, see dockWidth()). The value is
 * the final one, set at once; the stage eases to it with its own transition.
 * Compact removes both.
 */
function syncDock() {
  if (!panel) return;
  const docked = isExpanded();
  document.body.classList.toggle("lp-docked", docked);
  const style = document.documentElement.style;
  if (!docked) {
    style.removeProperty("--lp-dock-w");
    return;
  }
  const width = dockWidth({
    expanded: true,
    cardOpen: inStudio() && !!shown,
    gutter: cssPx("--gutter") || 16,
    stripW: cssPx("--lp-expanded-w", panel) || 220,
    cardW: cssPx("--card-w", card) || 300,
  });
  style.setProperty("--lp-dock-w", `${width}px`);
}

// --- The morph -------------------------------------------------------------------

let anims = [];

function cleanupMorph() {
  card.classList.remove("is-morphing", "is-folding");
  card.style.transformOrigin = "";
  card.querySelectorAll(".lp-pane.is-leaving").forEach(p => { p.classList.remove("is-leaving"); p.style.width = ""; });
}

function stopAnims() {
  // A morph cut short stops following the card; whoever cut it publishes.
  tracking = false;
  cancelAnimationFrame(trackRaf);
  anims.forEach(a => { try { a.cancel(); } catch { /* already gone */ } });
  anims = [];
  cleanupMorph();
}

const canAnimate = () => !reducedMotion() && !isStacked() && inStudio() && typeof card.animate === "function";

/** The strip icon's cell, or a stand-in at the strip's top. */
function iconBox(id) {
  const button = buttonFor(id);
  const r = (button?.querySelector(".lp-ico") || button)?.getBoundingClientRect();
  if (r && r.width > 0) return r;
  const s = strip.getBoundingClientRect();
  return { left: s.left + (s.width - ICON_PX) / 2, top: s.top + 12, width: ICON_PX, height: ICON_PX };
}

/**
 * Runs the card's own animations (`list`: its size or scale, which the camera
 * follows) and the content's (`extras`: rows, fades). `done` runs when all
 * have ended, then the fills (a close holds its last frame) are dropped.
 */
function settle(list, done, extras = []) {
  const all = [...list, ...extras];
  anims = all;
  card.classList.add("is-morphing");
  if (list.length) trackMorph();
  const ended = group => Promise.allSettled(group.map(a => a.finished));
  if (list.length) ended(list).then(() => { if (anims === all) stopTracking(); });
  ended(all).then(() => {
    // A newer morph took over: it owns the cleanup.
    if (anims !== all) return;
    anims = [];
    done?.();
    all.forEach(a => { try { a.cancel(); } catch { /* already gone */ } });
    cleanupMorph();
    stopTracking();
  });
}

/** The pane's rows, as a staggered entrance sees them: the search and the
 *  visuals of a group, the direct blocks of the other panes. */
function rowsOf(el) {
  if (!el) return [];
  const rows = el.dataset.pane === "group"
    ? [el.querySelector(".lib-search"), ...el.querySelectorAll(".lib-item")]
    : [...el.children];
  return rows.filter(row => row && row.getClientRects().length > 0);
}

/** Rows fade in and rise 8px, 30ms apart, from `baseDelay` (ease-out). */
function enterRows(el, baseDelay) {
  const easing = easeToken("--ease-out", "ease-out");
  return rowsOf(el).map((row, i) => row.animate(
    [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
    { duration: tokenMs("--slow") || 240, delay: baseDelay + staggerDelay(i), easing, fill: "backwards" },
  ));
}

/** The card grows from its strip icon: 0.95 and transparent to full, ease-out. */
function animateOpen(id) {
  const to = card.getBoundingClientRect();
  const from = iconBox(id);
  const timing = motionTiming();
  card.style.transformOrigin = `${from.left + from.width / 2 - to.left}px ${from.top + from.height / 2 - to.top}px`;
  const grow = card.animate([
    { opacity: 0, transform: `translateX(-6px) scale(${ENTER_SCALE})` },
    { opacity: 1, transform: "none" },
  ], { duration: timing.duration, easing: easeToken("--ease-out", "ease-out") });
  const head = card.querySelector(".lp-card-head").animate([{ opacity: 0 }, { opacity: 1 }],
    { duration: timing.duration * 0.6, delay: 40, fill: "backwards" });
  settle([grow], null, [head, ...enterRows(activePane(), 80)]);
}

/** The card goes back into its strip icon, 20% quicker than it came. */
function animateClose(id, done) {
  const rect = card.getBoundingClientRect();
  const to = iconBox(id);
  const timing = motionTiming();
  card.style.transformOrigin = `${to.left + to.width / 2 - rect.left}px ${to.top + to.height / 2 - rect.top}px`;
  const shrink = card.animate([
    { opacity: 1, transform: "none" },
    { opacity: 0, transform: `translateX(-6px) scale(${ENTER_SCALE})` },
  ], { duration: timing.duration * 0.8, easing: "ease-in", fill: "forwards" });
  settle([shrink], done);
}

/**
 * Shows card `next` (null closes). `instant` skips the animation. The old
 * size is read before anything changes and the new one after the content is
 * swapped in, so the card eases between two measured boxes.
 */
function show(next, { instant = false } = {}) {
  if (!card || next === shown) return;
  const prevId = shown;
  shown = next;
  if (next) { lastOpen = next === "element" ? lastOpen : next; if (cardKind(next) === "group") lastGroup = next; }
  syncStrip();
  syncDock();

  const wasOpen = card.classList.contains("is-open");
  const from = wasOpen ? card.getBoundingClientRect() : null;
  const outgoing = wasOpen ? activePane() : null;
  const outgoingWidth = outgoing ? outgoing.offsetWidth : 0;
  stopAnims();
  const animate = !instant && canAnimate();

  if (next === null) {
    if (!wasOpen) { scheduleOcclusion(); return; }
    if (!animate) {
      card.classList.remove("is-open");
      publishOcclusion();
      return;
    }
    animateClose(prevId || "template", () => { card.classList.remove("is-open"); });
    return;
  }

  fill(next);

  if (!wasOpen) {
    card.classList.add("is-open");
    if (!animate) { publishOcclusion(); return; }
    animateOpen(next);
    return;
  }

  // Open to open: the card eases to the new height (the width is one for all)
  // while the old content, kept at its own width so it doesn't rewrap, fades
  // out and blurs a little, and the new rows fade in and rise over it.
  const incoming = activePane();
  card.querySelector(".lp-card-body").scrollTop = 0;
  if (!animate) {
    publishOcclusion();
    return;
  }
  const swapped = outgoing && outgoing !== incoming;
  if (swapped) {
    outgoing.style.width = `${outgoingWidth}px`;
    outgoing.classList.add("is-leaving");
  }
  card.classList.add("is-morphing");
  const to = card.getBoundingClientRect();
  const timing = motionTiming();
  const size = [];
  const extras = [];
  if (Math.abs(to.width - from.width) >= 1 || Math.abs(to.height - from.height) >= 1) {
    size.push(card.animate([
      { width: `${from.width}px`, height: `${from.height}px` },
      { width: `${to.width}px`, height: `${to.height}px` },
    ], timing));
  }
  if (swapped) {
    extras.push(outgoing.animate([{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(4px)" }],
      { duration: 120, easing: "ease-in", fill: "forwards" }));
  }
  extras.push(card.querySelector(".lp-card-head").animate([{ opacity: 0 }, { opacity: 1 }], { duration: timing.duration * 0.6, fill: "backwards" }));
  extras.push(...enterRows(incoming, 60));
  settle(size, null, extras);
}

// --- Committing ------------------------------------------------------------------

function persist(next) {
  if (next !== "element") updatePrefs({ lastCard: next });
}

/** The user chose `next` (null closes). */
function commit(next, { save = true, instant = false } = {}) {
  committed = next;
  back = null;
  if (save) persist(next);
  show(next, { instant });
}

/** Touching a preview keeps it. */
function adoptPreview() {
  if (shown === committed) return;
  commit(shown);
}

function onSelection(detail) {
  hasSelection = !!detail && (detail.id != null || detail.kind != null);
  const next = reduceSelect({ card: committed, back }, hasSelection);
  committed = next.card;
  back = next.back;
  show(committed);
  syncStrip();
}

/** Real work on the canvas happened (see watchCanvasWork). */
function onCanvasWork() {
  // Docked, the card covers nothing: there is no room to give back.
  if (!inStudio() || isExpanded()) return;
  const next = reduceWork({ card: committed, back });
  if (next.card === committed && next.back === back) return;
  committed = next.card;
  back = next.back;
  // The work closed it; that isn't a choice to remember.
  show(committed);
}

// --- The mode ----------------------------------------------------------------------

/** Puts the strip into the (effective) mode: the CSS, the toggle's label, the
 *  dock, what the camera is told and the blob's size. */
function applyMode(animate) {
  const expanded = isExpanded();
  panel.dataset.mode = expanded ? "expanded" : "compact";
  const toggle = $("lp-expand");
  if (toggle) {
    const key = expanded ? "strip.collapse" : "strip.expand";
    toggle.setAttribute("aria-expanded", String(expanded));
    toggle.setAttribute("data-i18n-aria-label", key);
    toggle.setAttribute("aria-label", t(key));
    const label = toggle.querySelector(".lp-label");
    label.dataset.i18n = key;
    label.textContent = t(key);
  }
  hideTip();
  placeGhost(null);
  syncDock();
  syncStrip(animate);
  publishOcclusion();
}

/** Sets the strip mode ("compact" | "expanded"). Saved unless `save` is false. */
export function setPanelMode(next, { save = true } = {}) {
  if (!panel || !PANEL_MODES.includes(next)) return;
  mode = next;
  if (save) updatePrefs({ panelMode: next });
  applyMode(true);
  // A hover preview doesn't outlive a docked card.
  if (isExpanded() && shown !== committed) show(committed);
}

/** The [ shortcut: expands the strip, or folds it back to icons. */
export function togglePanel() {
  if (!panel || isStacked()) return false;
  setPanelMode(mode === "expanded" ? "compact" : "expanded");
  return true;
}

/** The / shortcut: a group's search, opening the group card if needed. */
export function searchVisuals() {
  if (!canToggle()) return false;
  if (cardKind(shown) !== "group") {
    const group = lastGroup && categories().some(g => g.id === lastGroup) ? lastGroup : categories()[0]?.id;
    if (!group) return false;
    commit(group);
  } else {
    adoptPreview();
  }
  focusLibrarySearch();
  return true;
}

// A gesture on the sheet (a move, a resize, a "+", a lock) is work when it
// changed the page. A plain selection doesn't. The page is replaced on every
// edit (state.js), so identity says it all. The edit commits in the handlers'
// own pointerup / click, after this one, so it is read a task later. A
// cancelled gesture (a touch turned scroll) isn't work.
function watchCanvasWork() {
  let before = null;
  window.addEventListener("pointerdown", e => {
    before = e.target?.closest?.("#canvas") ? state.getPage() : null;
  }, true);
  window.addEventListener("pointerup", () => {
    if (!before) return;
    const page = before;
    before = null;
    setTimeout(() => { if (state.getPage() !== page) onCanvasWork(); }, 0);
  }, true);
  window.addEventListener("pointercancel", () => { before = null; }, true);

  // Adds and drops from the library. A drag starting keeps the card open (the
  // camera shows the whole sheet beside it); only a drop that lands closes it.
  onLibraryEvent(event => {
    if (event.kind === "drag") adoptPreview();
    else onCanvasWork();
  });
}

// --- The section change ------------------------------------------------------------

/**
 * Another section came on screen. Leaving Studio, the children fold into it and
 * the open card leaves in step (it stays the committed card: coming back, it
 * returns). Coming back, they unfold and the card opens again.
 */
function onSectionChanged() {
  hideTip();
  placeGhost(null);
  stopAnims();
  if (!shown) card.classList.remove("is-open");
  const animate = !reducedMotion() && !isStacked() && typeof card.animate === "function";
  const open = card.classList.contains("is-open");

  if (!inStudio()) {
    if (open && animate) {
      card.classList.add("is-folding");
      animateClose(shown, () => {});
    }
  } else if (open && animate) {
    // The body classes that hide the card are gone by the next frame.
    requestAnimationFrame(() => {
      if (!inStudio() || !shown || !card.classList.contains("is-open")) return;
      animateOpen(shown);
    });
  }
  setFolded(!inStudio(), animate);
  syncStrip(animate);
  syncDock();
  publishOcclusion();
}

// --- The strip -------------------------------------------------------------------

/** One strip button for a row that follows Studio. */
function childButton(child) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "lp-strip-btn lp-child";
  button.dataset.card = child.id;
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", "lp-card");
  button.setAttribute("data-i18n-aria-label", child.labelKey);
  if (child.kind === "element") {
    // Off until something is selected.
    button.id = "strip-element";
    button.disabled = true;
  }
  button.innerHTML = `<span class="lp-ico">${icon(child.icon)}</span><span class="lp-label" data-i18n="${child.labelKey}"></span>`
    + (child.count != null ? `<span class="lib-count lp-badge">${child.count}</span>` : "");
  return button;
}

function buildChildren() {
  children.textContent = "";
  treeChildren(categories()).forEach(child => children.appendChild(childButton(child)));
  applyStaticText(children);
}

// The language pill: it shows the language the app is in, and opens a popover with
// the two choices (the segmented .lang-switch, wired by app.js). The popover is a
// flyout beside the strip (the strip clips); a click outside, a pick or Esc closes it.
function bindLang() {
  const button = $("lang-btn");
  const pop = $("lang-pop");
  const code = $("lang-code");
  if (!button || !pop || !code) return;
  const sync = () => {
    code.textContent = getLocale().toUpperCase();
    code.lang = getLocale();
  };
  const set = open => {
    pop.classList.toggle("open", open);
    button.classList.toggle("menu-open", open);
    button.setAttribute("aria-expanded", String(open));
  };
  const isOpen = () => pop.classList.contains("open");
  button.addEventListener("click", () => set(!isOpen()));
  pop.addEventListener("click", e => { if (e.target.closest("[data-locale]")) set(false); });
  document.addEventListener("pointerdown", e => {
    if (isOpen() && !pop.contains(e.target) && !button.contains(e.target)) set(false);
  });
  // Before the card's own Esc handler (bindStrip), which skips a handled key.
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented || !isOpen()) return;
    e.preventDefault();
    set(false);
    button.focus();
  });
  sync();
  onLocaleChange(sync);
}

let hoverTimer = 0;
let leaveTimer = 0;

function bindStrip() {
  panel.addEventListener("pointerover", e => {
    clearTimeout(leaveTimer);
    const button = e.target.closest?.(".lp-strip-btn");
    if (!button || !strip.contains(button) || e.pointerType !== "mouse") return;
    placeGhost(button);
    // A preview needs a card that floats; docked, it would shove the stage about.
    if (!button.dataset.card || button.disabled || isExpanded()) return;
    const id = button.dataset.card;
    clearTimeout(hoverTimer);
    if (shown === id || !inStudio() || isStacked()) return;
    hoverTimer = setTimeout(() => { if (shown !== id) show(id); }, HOVER_MS);
  });
  panel.addEventListener("pointerout", e => {
    const button = e.target.closest?.("[data-card]");
    if (button && !button.contains(e.relatedTarget)) clearTimeout(hoverTimer);
  });
  strip.addEventListener("pointerleave", () => placeGhost(null));
  panel.addEventListener("pointerleave", () => {
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      if (shown === committed || card.contains(document.activeElement)) return;
      show(committed);
    }, LEAVE_MS);
  });

  strip.addEventListener("click", e => {
    const button = e.target.closest?.("[data-card]");
    if (!button || button.disabled) return;
    clearTimeout(hoverTimer);
    const id = button.dataset.card;
    const keyboard = e.detail === 0;
    // A click on the open card's icon closes it; on a preview, it keeps it.
    if (committed === id && shown === id) {
      commit(null);
      return;
    }
    commit(id);
    if (keyboard) card.querySelector(".lp-pane.is-active button, .lp-pane.is-active input, .lp-pane.is-active select")?.focus();
  });

  $("lp-expand")?.addEventListener("click", () => togglePanel());

  // Using a preview (a click, typing, tabbing in) makes it the choice.
  card.addEventListener("pointerdown", adoptPreview);
  card.addEventListener("focusin", adoptPreview);
  card.addEventListener("pointerenter", () => clearTimeout(leaveTimer));

  $("lp-close")?.addEventListener("click", e => {
    const id = shown;
    commit(null);
    if (e.detail === 0 && id) buttonFor(id)?.focus();
  });

  // Esc closes the card, unless something is selected (then it deselects, in
  // ui/shortcuts.js) or a field or a modal has its own use for it.
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented || !shown || !inStudio()) return;
    if (state.selectedElement) return;
    if (document.querySelector("dialog[open]")) return;
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target?.tagName || "")) return;
    e.preventDefault();
    const id = shown;
    commit(null);
    if (card.contains(e.target)) buttonFor(id)?.focus();
  });

  document.addEventListener("kvapka:selection", e => onSelection(e.detail));
}

// --- Tooltips ------------------------------------------------------------------

let tipTimer = 0;

function showTip(button) {
  // Expanded, the labels are on screen.
  if (!tip || isExpanded()) return;
  const text = button.getAttribute("aria-label") || "";
  if (!text) return;
  tip.querySelector(".lp-tip-text").textContent = text;
  const kbd = tip.querySelector("kbd");
  kbd.textContent = button.dataset.kbd || "";
  kbd.hidden = !button.dataset.kbd;
  const box = button.getBoundingClientRect();
  const iconCell = button.querySelector(".lp-ico")?.getBoundingClientRect() ?? box;
  tip.style.left = `${strip.getBoundingClientRect().right + TIP_GAP}px`;
  tip.style.top = `${iconCell.top + iconCell.height / 2}px`;
  tip.classList.add("is-shown");
}

function hideTip() {
  clearTimeout(tipTimer);
  tip?.classList.remove("is-shown");
}

// Template, Element and the groups are named by their card's head, so only
// the logo, the sections, the bell, the language pill, Help, About and the
// toggle get a tooltip.
const tipTarget = e => {
  const button = e.target.closest?.(".lp-strip-btn");
  return button && !button.dataset.card ? button : null;
};

function bindTips() {
  strip.addEventListener("pointerover", e => {
    hideTip();
    const button = tipTarget(e);
    if (!button || e.pointerType !== "mouse") return;
    tipTimer = setTimeout(() => showTip(button), TIP_MS);
  });
  strip.addEventListener("pointerleave", hideTip);
  strip.addEventListener("pointerdown", hideTip);
  strip.addEventListener("focusin", e => {
    const button = tipTarget(e);
    if (button?.matches(":focus-visible")) showTip(button);
  });
  strip.addEventListener("focusout", hideTip);
}

// --- Init ------------------------------------------------------------------------

/**
 * options: { activeSection, onSectionChange } from ui/rail.js. Help and About
 * are wired by ui/help.js and ui/about.js, by their ids.
 */
export function initLeftPanel(options = {}) {
  deps = { ...deps, ...options };
  panel = document.getElementById("left-panel");
  strip = panel?.querySelector(".lp-strip");
  track = panel?.querySelector("#lp-track");
  children = panel?.querySelector("#lp-children");
  card = document.getElementById("lp-card");
  if (!panel || !strip || !track || !children || !card) return;
  blobLayer = track.querySelector(".lp-blob");
  blobHead = track.querySelector(".lp-blob-head");
  blobTail = track.querySelector(".lp-blob-tail");
  ghostEl = track.querySelector(".lp-ghost");

  tip = document.createElement("div");
  tip.className = "lp-tip";
  tip.setAttribute("aria-hidden", "true");
  tip.innerHTML = '<span class="lp-tip-text"></span><kbd hidden></kbd>';
  document.body.appendChild(tip);

  buildChildren();
  bindLang();
  bindStrip();
  bindTips();
  watchCanvasWork();

  // What the card covers changes with the section on screen, the window and
  // the card's own content (a note appearing). A morph cut short by a section
  // change still has to finish what it was doing.
  deps.onSectionChange(onSectionChanged);
  window.addEventListener("resize", scheduleOcclusion);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(scheduleOcclusion).observe(card);
    // The blob follows its icon when the strip's layout moves under it
    // (a no-op when it is already there).
    new ResizeObserver(() => syncStrip(false)).observe(track);
  }

  narrowQuery().addEventListener?.("change", e => {
    if (!e.matches) return;
    if (committed && committed !== "element") commit(null, { save: false, instant: true });
    // Starting compact is for narrow windows; it isn't a choice to remember.
    if (mode === "expanded") { mode = "compact"; applyMode(false); }
  });
  stackedQuery().addEventListener?.("change", () => {
    // The card is laid out another way: re-apply what it shows without a morph.
    stopAnims();
    if (!shown) card.classList.remove("is-open");
    if (shown) fill(shown);
    applyMode(false);
    setFolded(!inStudio(), false);
    scheduleOcclusion();
  });

  onLocaleChange(() => {
    if (shown) fill(shown);
    applyMode(false);
  });

  const prefs = getPrefs();
  const start = startCard({
    lastCard: prefs.lastCard,
    groupIds: categories().map(g => g.id),
    narrow: narrowQuery().matches,
  });
  mode = startMode({ saved: prefs.panelMode, narrow: narrowQuery().matches });
  hasSelection = !!state.selectedElement;
  committed = start;
  if (start) lastOpen = start;
  setFolded(!inStudio(), false);
  applyMode(false);
  // Opens on the saved card with no animation: it isn't a change.
  show(start, { instant: true });
  syncStrip(false);
  publishOcclusion();
}
