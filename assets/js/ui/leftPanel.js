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
//           children from the sections. At the foot: the bell, the language
//           toggle, Help, About and the expand toggle. In the two other sections
//           the children fold into Studio (they stagger out toward it, the icons
//           below close up, the open card leaves in step); back in Studio they
//           unfold again.
//           One ink indicator behind the icons marks the active one: a circle
//           when compact, a rounded rectangle the width of the row when expanded.
//           It slides to the new item (transform only, 240ms, a slight stretch
//           along the way, no bounce) while the two icons crossfade their colour;
//           expanding or collapsing the strip morphs its width and radius with
//           the strip. Hover is a static tint (CSS).
//           Studio is Esc: a click deselects, closes the card and the camera
//           pulls back (from the other sections it also switches to Studio).
//           The language item switches CS <-> EN with one click.
//   card    one floating window over the stage, one fixed width: Template, the
//           selected Element or a group of visuals. Its top is the stage
//           viewport's top (just below the head row, so it never covers the
//           page pills) and nothing moves when it opens, switches or closes:
//           only the camera reacts, through the occlusion. Switching eases its
//           height; the old content fades out with a little blur while the new
//           rows fade and rise, staggered. Opening scales it up from 0.95 at
//           the strip icon; closing goes back to it, 20% quicker. Reduced
//           motion and the other sections jump instead.
//   modes   compact (64px, icons only) and expanded (220px, labels and count
//           badges beside the icons). In both the stage sits right of the strip:
//           --lp-dock-w on <html> is the strip's footprint (gutter + strip + gap,
//           see dockWidth()) and body.lp-docked says "the stage is beside the
//           strip, nothing of it is under the strip" (the camera reads it).
//           The mode is remembered (ui/uiPrefs.js panelMode); under NARROW_PX it
//           starts compact. [ toggles it.
//
// Which card shows:
//   - a click on a strip icon commits that card; a second click on the open
//     one closes it. Hovering an icon for HOVER_MS (both modes) previews its
//     card without committing; leaving the strip and the card (LEAVE_MS) puts
//     the committed one back, and touching the preview (a click, a focus)
//     keeps it.
//   - selecting an element switches to Element, opening the card if it was
//     closed. Deselecting returns to the card that was open before, or closes
//     it if none was. The selection comes in as the kvapka:selection event
//     (ui/selection.js).
//   - canvas work (a move, a resize, a drop, an add) never closes the card:
//     filling a page means dropping visual after visual from the same card.
//     Only the user closes it (×, Esc, Studio, its own icon).
//   - Esc closes the card (when nothing is selected: then Esc deselects);
//     / opens a group's search.
//
// The panel tells the camera what it covers: on every change, and on every
// frame of a morph, it dispatches kvapka:occlusion on the document with
// { left, top, right, bottom } in viewport px (the open card only: the strip
// no longer overlaps the stage), or null when nothing covers it (no card,
// stacked, or another section is on screen). The camera never reads this DOM.
//
// Remembered across visits (ui/uiPrefs.js): the card that was open and the
// mode. Under NARROW_PX the card starts closed and the strip compact whatever
// was saved.
//
// Small windows (900px and narrower, "compact", R-D29): the strip is a bottom
// bar and the card a bottom sheet over the canvas. There is no expanded mode
// and no hover preview (no hover on touch); everything else animates as on
// the desktop.
//   bar     Studio, Layout, Elements, the card's own icon (Template when none
//           has been open) and a dots button. Priority+: fitBar() says how many
//           of the four fit; the rest, the other Studio children, the bell,
//           CS / EN, Help and About live in the dots popover (the real
//           buttons are moved in and back, so every handler keeps working).
//           --bar-h on <html> is the bar's height plus its gutter, for the
//           stage (ui/camera.js and the shell CSS).
//   sheet   the card, fixed above the bar, half or full height. The handle
//           and the head drag it with no tween; past full it rubber-bands, and
//           on release sheetSnap() picks half, full or closed. Only the full
//           sheet scrolls its body. It publishes its rect as the occlusion
//           while it is open, so the camera frames what is above it.

import { categories } from "../visuals/registry.js";
import * as state from "../state/state.js";
import { getPrefs, updatePrefs, PANEL_MODES } from "./uiPrefs.js";
import { onLibraryEvent, focusLibrarySearch, setLibraryGroup } from "./palette.js";
import { reducedMotion, leave } from "./motion.js";
import { exitRows } from "./rowExit.js";
import { stackedQuery, isStacked } from "./layoutMode.js";
import { handleMenuKey } from "./menuController.js";
import { isTextField } from "./keys.js";
import { t, applyStaticText, onLocaleChange, getLocale, setLocale } from "../i18n/i18n.js";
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
const SLIDE_MS = 240;       // the indicator's slide to another item
const SLIDE_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";   // out-quint-ish: fast start, soft landing, no bounce
const STRETCH = 1.12;       // the indicator stretches this much along its axis at mid-travel
const SHEET_RISE = 24;      // px a sheet travels from the bar as it opens, and back as it closes
const SHEET_IN_MS = 240;    // a sheet opening (ease-out)
const SHEET_OUT_MS = 190;   // a sheet closing, toward the bar (20% quicker)
const SHEET_GAP = 8;        // px between the sheet's bottom and the bar
const SHEET_FLICK = 0.5;    // px/ms: a release faster than this decides the direction
const SHEET_RUBBER = 0.35;  // past full, the sheet follows the finger by this fraction (rule 19)
const SHEET_CLOSE = 0.3;    // let go below half minus this share of half and the sheet closes
const DRAG_SLOP = 4;        // px of finger travel before a press on the handle is a drag
const MORE_IN_MS = 200;     // the dots popover growing from its button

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
 * What the strip takes from the window's left edge, in px: the gutter, the strip
 * (64 compact, about 220 expanded) and a gap before the stage. The same number
 * is --lp-dock-w on <html>, in both modes: the stage always starts right of the
 * strip. The open card floats over the stage and takes nothing.
 */
export function dockWidth({ expanded, gutter = 16, compactW = 64, expandedW = 220, gap = 8 }) {
  return gutter + (expanded ? expandedW : compactW) + gap;
}

/** The other language of the CS / EN toggle. */
export const otherLocale = locale => (locale === "cs" ? "en" : "cs");

/**
 * The indicator's slide, as keyframes: the move (a translate between the two
 * item positions) and the stretch (scaleY up to STRETCH at mid-travel, back to
 * 1). `from` and `to` are { x, y } in track px. The stretch is empty when the
 * indicator doesn't move.
 */
export function slideFrames(from, to, stretch = STRETCH, axis = "y") {
  const at = p => `translate(${p.x}px, ${p.y}px)`;
  const scale = axis === "x" ? "scaleX" : "scaleY";   // the bar's indicator travels along x
  const moved = Math.abs(to.x - from.x) + Math.abs(to.y - from.y) >= 1;
  return {
    move: [{ transform: at(from) }, { transform: at(to) }],
    stretch: moved ? [{ transform: `${scale}(1)` }, { offset: 0.5, transform: `${scale}(${stretch})` }, { transform: `${scale}(1)` }] : [],
  };
}

/**
 * Priority+ for the bottom bar: how many of its items (first = most important)
 * fit beside the dots button, which is always kept. `widths` are the items'
 * widths with their gaps, `available` the room, `moreWidth` the dots button's
 * width with its gap. The count is a prefix: what doesn't fit moves into the
 * popover, last item first.
 */
export function fitBar(widths, available, moreWidth) {
  let used = Math.max(moreWidth, 0);
  let count = 0;
  for (const width of widths) {
    if (used + width > available) break;
    used += width;
    count++;
  }
  return count;
}

/** The sheet's two heights for `viewport` px between the stage head's bottom and
 *  the sheet's bottom edge: half of it, and full (its top a gutter under the head). */
export function sheetHeights(viewport, gutter = 16) {
  const half = Math.max(viewport, 0) / 2;
  return { half, full: Math.max(viewport - gutter, half) };
}

/** The height the sheet is drawn at while the finger holds it at `visible` px: past
 *  full only a fraction of the pull shows (rubber band, rule 19). */
export function sheetFollow(visible, full) {
  return visible > full ? full + (visible - full) * SHEET_RUBBER : Math.max(visible, 0);
}

/**
 * Where a released sheet goes: "half" | "full" | "closed". `height` is the
 * sheet's height when the press began, `dy` the finger's travel since (down is
 * positive), `velocity` its speed at release in px/ms (down is positive) and
 * `viewport` the room between the stage head's bottom and the sheet's bottom.
 * Faster than SHEET_FLICK decides the direction (one snap that way); otherwise
 * the nearest snap wins, and below half minus 30% of half it closes.
 */
export function sheetSnap({ dy, velocity, height, viewport, gutter = 16 }) {
  const { half, full } = sheetHeights(viewport, gutter);
  const visible = height - dy;
  if (Math.abs(velocity) > SHEET_FLICK) {
    if (velocity > 0) return visible > half ? "half" : "closed";
    return visible < half ? "half" : "full";
  }
  if (visible < half - SHEET_CLOSE * half) return "closed";
  return visible - half < full - visible ? "half" : "full";
}

/** The finger's speed in px/ms (down is positive) from its last samples [{ t, y }],
 *  looking back at most 100ms. 0 with fewer than two samples or no time between them. */
export function dragVelocity(samples) {
  const last = samples[samples.length - 1];
  const first = samples.find(s => last && s.t >= last.t - 100);
  if (!last || !first || last.t <= first.t) return 0;
  return (last.y - first.y) / (last.t - first.t);
}

/** The delay of row `index` in a staggered entrance (rows past the cap enter together). */
export const staggerDelay = (index, step = ROW_STEP_MS, cap = ROW_CAP) => Math.min(Math.max(index, 0), cap) * step;

// --- State -----------------------------------------------------------------------

// Handed in by app.js (initLeftPanel), so this module stays free of the
// render chain and its pure rules load in the tests.
let deps = {
  activeSection: () => "studio",
  onSectionChange: () => {},
  clearSelection: () => {},    // what Esc does to the selection (ui/selection.js setSelected(null))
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
let mode = "compact";       // the chosen strip mode; small windows are compact whatever it says

// The bottom bar's pieces (small windows). Null when the markup lacks them.
let more = null;            // #lp-more: the dots popover
let moreBtn = null;         // the dots button, last on the bar
let moreOver = null;        // the popover's first group: bar items that didn't fit
let slot = null;            // the bar's card icon
let grip = null;            // the sheet's handle
let foot = null;            // the strip's foot: the bell, CS / EN, Help, About
let barItems = [];          // Studio, Layout, Elements, the slot: bar order, most important first
let inBar = false;          // the strip is laid out as the bottom bar
let moreOpen = false;
let slotId = null;          // the card the slot shows
let snapName = "half";      // the sheet's rest height: "half" | "full"
const cardMeta = new Map(); // card id -> its treeChildren() entry (icon, label key)

let narrowMql = null;
const narrowQuery = () => (narrowMql ??= window.matchMedia(`(max-width: ${NARROW_PX - 0.02}px)`));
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

// --- The indicator ----------------------------------------------------------

let indicator = null;       // .lp-indicator: placed by translate, sized by CSS (a circle, or the row)
let indicatorInner = null;  // its <i>: the shape, and what stretches
let indicatorAt = null;     // where it was last sent: { x, y } in track px
let indicatorAnims = [];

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

/** Where the indicator sits behind `btn`: its icon cell's corner. The width is
 *  CSS's (the cell compact, the whole row expanded). */
function indicatorTarget(btn) {
  if (!btn || btn.offsetParent === null) return null;
  const at = offsetIn(btn, track);
  if (!at) return null;
  const cell = btn.querySelector(".lp-ico") || btn;
  return { x: at.x + cell.offsetLeft, y: at.y + cell.offsetTop };
}

/** Where an element is drawn right now (mid-animation included). */
function drawnAt(el) {
  const cs = getComputedStyle(el);
  const m = new DOMMatrix(cs.transform === "none" ? undefined : cs.transform);
  return { x: m.m41, y: m.m42 };
}

/**
 * Slides the indicator to `btn`: transform only, SLIDE_MS, no bounce, a slight
 * stretch along the way (slideFrames). Without `animate` (or under reduced
 * motion, or the first time) it jumps. A slide in flight is taken over from
 * where it is drawn.
 */
function placeIndicator(btn, animate) {
  if (!indicator) return;
  const to = indicatorTarget(btn);
  if (!to) {
    indicator.classList.remove("is-on");
    indicatorAt = null;
    return;
  }
  const on = indicator.classList.contains("is-on");
  if (indicatorAt && on && Math.abs(indicatorAt.x - to.x) < 0.5 && Math.abs(indicatorAt.y - to.y) < 0.5) return;
  const go = animate && indicatorAt && on && !reducedMotion() && typeof indicator.animate === "function";
  const from = go ? drawnAt(indicator) : null;
  indicatorAnims.forEach(a => { try { a.cancel(); } catch { /* gone */ } });
  indicatorAnims = [];
  indicatorAt = to;
  indicator.style.transform = `translate(${to.x}px, ${to.y}px)`;
  indicator.classList.add("is-on");
  if (!go) return;

  const frames = slideFrames(from, to, STRETCH, isStacked() ? "x" : "y");
  indicatorAnims.push(indicator.animate(frames.move, { duration: SLIDE_MS, easing: SLIDE_EASE }));
  if (frames.stretch.length) indicatorAnims.push(indicatorInner.animate(frames.stretch, { duration: SLIDE_MS, easing: "ease-in-out" }));
}

/** The icon the indicator sits behind: the section when it isn't Studio, else the
 *  card that shows, else Studio. */
function litTarget() {
  const section = activeSection();
  if (section !== "studio") return strip.querySelector(`[data-section="${section}"]`);
  return (shown && buttonFor(shown)) || strip.querySelector('[data-section="studio"]');
}

function syncStrip(animate = true) {
  syncSlot();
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
  placeIndicator(target, animate);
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
  // The strip no longer overlaps the stage (beside it on the desktop, and the stage
  // ends above the bottom bar): only the open card, or sheet, floats over it.
  if (!strip || !inStudio() || !card.classList.contains("is-open")) return null;
  const r = card.getBoundingClientRect();
  if (!(r.width > 0 && r.height > 0)) return null;
  const rect = { left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) };
  // In compact mode the card is the bottom sheet: say so, since at full height its
  // shape alone looks like a wide side panel to the camera (cameraMath freeRect).
  if (isStacked()) rect.edge = "bottom";
  return rect;
}

function publishOcclusion() {
  // A held sheet follows the finger: the camera reframes once, on release.
  if (drag) return;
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
 * The stage sits right of the strip in both modes: body.lp-docked and
 * --lp-dock-w on <html> (the px the strip takes from the window's left edge,
 * see dockWidth()). The value is the final one, set at once; the stage eases to
 * it with its own transition when the mode changes. Stacked, there is no
 * strip beside the stage: both are removed.
 */
function syncDock() {
  if (!panel) return;
  const beside = !isStacked();
  document.body.classList.toggle("lp-docked", beside);
  const style = document.documentElement.style;
  if (!beside) {
    style.removeProperty("--lp-dock-w");
    return;
  }
  const width = dockWidth({
    expanded: isExpanded(),
    gutter: cssPx("--gutter") || 16,
    compactW: cssPx("--strip") || 64,
    expandedW: cssPx("--lp-expanded-w", panel) || 220,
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

// The exit of rows an Element card change hid (animateCardChange): ended cleanly by stopAnims().
let endExit = null;

function stopAnims() {
  endExit?.();
  endExit = null;
  // A morph cut short stops following the card; whoever cut it publishes.
  tracking = false;
  cancelAnimationFrame(trackRaf);
  anims.forEach(a => { try { a.cancel(); } catch { /* already gone */ } });
  anims = [];
  cleanupMorph();
}

const canAnimate = () => !reducedMotion() && inStudio() && typeof card.animate === "function";

/** The strip icon's cell, or a stand-in at the strip's top. */
function iconBox(id) {
  const button = buttonFor(id);
  const r = (button?.querySelector(".lp-ico") || button)?.getBoundingClientRect();
  if (r && r.width > 0) return r;
  // On the bar a card with no icon of its own (Element, or a hidden slot) opens from the dots.
  if (isStacked() && moreBtn) return moreBtn.getBoundingClientRect();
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
  return enterEls(rowsOf(el), baseDelay);
}

function enterEls(rows, baseDelay) {
  const easing = easeToken("--ease-out", "ease-out");
  return rows.map((row, i) => row.animate(
    [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
    { duration: tokenMs("--slow") || 240, delay: baseDelay + staggerDelay(i), easing, fill: "backwards" },
  ));
}

/** The card pose it enters from and leaves to: nudged toward its icon (the sheet:
 *  down toward the bar) and a little smaller. */
const tuckedPose = () => (isStacked()
  ? `translateY(${SHEET_RISE}px) scale(${ENTER_SCALE})`
  : `translateX(-6px) scale(${ENTER_SCALE})`);

/** The card grows from its strip icon (the sheet rises from the bar icon): 0.95 and
 *  transparent to full, ease-out. */
function animateOpen(id) {
  const to = card.getBoundingClientRect();
  const from = iconBox(id);
  const timing = motionTiming();
  card.style.transformOrigin = `${from.left + from.width / 2 - to.left}px ${from.top + from.height / 2 - to.top}px`;
  const grow = card.animate([
    { opacity: 0, transform: tuckedPose() },
    { opacity: 1, transform: "none" },
  ], { duration: isStacked() ? SHEET_IN_MS : timing.duration, easing: easeToken("--ease-out", "ease-out") });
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
    { opacity: 0, transform: tuckedPose() },
  ], { duration: isStacked() ? SHEET_OUT_MS : timing.duration * 0.8, easing: "ease-in", fill: "forwards" });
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
    // A sheet always opens at half height.
    snapName = "half";
    applySheet();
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

/**
 * Runs `mutate` (it shows or hides rows of the open card) and eases the card
 * from its old height to the new one; rows that appeared fade in and rise.
 * The sheet (≤900px) keeps its snap height, so only the rows animate. Nothing
 * animates when the card is closed, under reduced motion, or when the height
 * and the visible rows are the same afterwards. Rows the change hid fade out
 * first (they stay shown until the exit ends, then are hidden again).
 */
export function animateCardChange(mutate) {
  if (!card || !card.classList.contains("is-open") || !canAnimate()) { mutate(); return; }
  stopAnims();
  const probe = () => [...card.querySelectorAll(".sel-group, .sel-row, .field-note, .lp-pane button")];
  const visible = els => new Set(els.filter(el => el.getClientRects().length > 0));
  const all = probe();
  const before = visible(all);
  const shown = new Map([...before].map(el => [el, getComputedStyle(el).display]));
  const from = card.getBoundingClientRect();
  mutate();
  const to = card.getBoundingClientRect();
  const appeared = all.filter(el => !before.has(el) && el.getClientRects().length > 0);
  // Rows the change hid: only the outermost (a hidden group takes its rows along).
  const gone = all.filter(el => before.has(el) && el.getClientRects().length === 0);
  const leaving = gone.filter(el => !gone.some(o => o !== el && o.contains(el)))
    .map(el => ({ el, display: shown.get(el), hadHidden: el.classList.contains("hidden") }));
  // The exit (--fast, shorter than the entrance) runs first; the height eases from halfway through it.
  const exitMs = leaving.length ? (tokenMs("--fast") || 120) : 0;
  const size = [];
  if (!isStacked() && Math.abs(to.height - from.height) >= 1) {
    const frames = [{ height: `${from.height}px` }, { height: `${to.height}px` }];
    size.push(card.animate(frames, { ...motionTiming(), delay: exitMs / 2, fill: "backwards" }));
  }
  const extras = enterEls(appeared, exitMs);
  if (leaving.length) endExit = exitRows(leaving, leave, () => { endExit = null; });
  if (size.length || extras.length) settle(size, null, extras);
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

// --- Studio = Esc ------------------------------------------------------------------

let studioIntent = false;   // Studio was clicked in another section: unfocus once it is on screen

/**
 * Unfocuses everything, as Esc does: the card closes, the selection goes (the
 * camera pulls back to the whole sheet on its own, from the selection event).
 * The card is closed first, so deselecting has no card of its own to return to.
 */
function unfocus({ instant = false } = {}) {
  clearTimeout(hoverTimer);
  back = null;
  commit(null, { instant });
  if (state.selectedElement) deps.clearSelection();
}

/** A click on the Studio icon. In Studio at once; from another section the
 *  section switch (ui/rail.js, which may first ask about a draft) comes first. */
function onStudioClick() {
  if (inStudio()) {
    unfocus();
    return;
  }
  studioIntent = true;
  // The switch has happened or been refused (Stay) by the time a confirm
  // dialog is gone; a refused one must not unfocus a later, unrelated return.
  const settle = () => setTimeout(() => { studioIntent = false; }, 50);
  if (document.querySelector("dialog[open]")) document.addEventListener("close", settle, { capture: true, once: true });
  else settle();
}

// --- The mode ----------------------------------------------------------------------

/** Puts the strip into the (effective) mode: the CSS, the toggle's label, the
 *  stage's offset and what the camera is told. */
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

// Drags, drops and adds from the library keep the card open, so a page fills
// visual after visual from the same card. A hover-previewed card the user
// works from becomes the committed one, so leaving the strip doesn't swap it.
function watchLibraryWork() {
  onLibraryEvent(() => adoptPreview());
}

// --- The section change ------------------------------------------------------------

/**
 * Another section came on screen. Leaving Studio, the children fold into it and
 * the open card leaves in step (it stays the committed card: coming back, it
 * returns). Coming back, they unfold and the card opens again.
 */
function onSectionChanged() {
  hideTip();
  stopAnims();
  // Studio was clicked from another section (Studio = Esc): it comes back with
  // nothing focused and the card closed.
  if (studioIntent && inStudio()) {
    studioIntent = false;
    unfocus({ instant: true });
  }
  if (!shown) card.classList.remove("is-open");
  const animate = !reducedMotion() && typeof card.animate === "function";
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
  // On the bar the children sit in the popover: nothing to glide.
  setFolded(!inStudio(), animate && !isStacked());
  syncStrip(animate);
  layoutBar();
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
  cardMeta.clear();
  treeChildren(categories()).forEach(child => {
    cardMeta.set(child.id, child);
    children.appendChild(childButton(child));
  });
  applyStaticText(children);
}

// The language item: the pill shows the language the app is in, and one click
// switches to the other (CS <-> EN) at once. Its tooltip and label for assistive
// tech name the language it goes to. app.js re-renders the canvas on the change.
function bindLang() {
  const button = $("lang-btn");
  const code = $("lang-code");
  if (!button || !code) return;
  const sync = () => {
    const now = getLocale();
    code.textContent = now.toUpperCase();
    code.lang = now;
    // The name holds the visible text (the code, and "Language" in the expanded strip).
    const action = t(otherLocale(now) === "en" ? "topbar.languageToEn" : "topbar.languageToCs");
    button.setAttribute("aria-label", t("topbar.languageName", { code: now.toUpperCase(), action }));
    button.dataset.tip = action;   // the tooltip says only where a click goes
  };
  button.addEventListener("click", () => setLocale(otherLocale(getLocale())));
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
    // The card floats in both modes, so a preview moves nothing but the card.
    if (!button.dataset.card || button.disabled) return;
    const id = button.dataset.card;
    clearTimeout(hoverTimer);
    if (shown === id || !inStudio() || isStacked()) return;
    hoverTimer = setTimeout(() => { if (shown !== id) show(id); }, HOVER_MS);
  });
  panel.addEventListener("pointerout", e => {
    const button = e.target.closest?.("[data-card]");
    if (button && !button.contains(e.relatedTarget)) clearTimeout(hoverTimer);
  });
  panel.addEventListener("pointerleave", () => {
    clearTimeout(hoverTimer);
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => {
      if (shown === committed || card.contains(document.activeElement)) return;
      show(committed);
    }, LEAVE_MS);
  });

  strip.addEventListener("click", e => {
    if (e.target.closest?.('[data-section="studio"]')) {
      onStudioClick();
      return;
    }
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
    // The dots popover answers first: Esc closes it, not the card.
    if (moreOpen && handleMenuKey(e, { items: moreItems, close: returnFocus => setMore(false, { returnFocus }), stop: true })) return;
    if (e.key !== "Escape" || e.defaultPrevented || !shown || !inStudio()) return;
    if (state.selectedElement) return;
    if (document.querySelector("dialog[open]")) return;
    if (isTextField(e.target)) return;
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
  const text = button.dataset.tip || button.getAttribute("aria-label") || "";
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

// --- The bottom bar (small windows) ---------------------------------------------------

/** The slot shows the card that is open, or the last one (Template at first); outside
 *  Studio there is no card, so it goes. */
function syncSlot() {
  if (!slot) return;
  const hidden = !inStudio();
  const changed = slot.hidden !== hidden;
  slot.hidden = hidden;
  const id = shown ?? lastOpen;
  const meta = cardMeta.get(id);
  if (meta && id !== slotId) {
    slotId = id;
    slot.dataset.card = id;
    slot.querySelector(".lp-ico").innerHTML = icon(meta.icon);
    const label = slot.querySelector(".lp-label");
    label.dataset.i18n = meta.labelKey;
    label.textContent = t(meta.labelKey);
    slot.setAttribute("data-i18n-aria-label", meta.labelKey);
    slot.setAttribute("aria-label", t(meta.labelKey));
  }
  if (changed) layoutBar();
}

/** Moves the strip's pieces into the bar's shape: the other Studio children and the
 *  foot go into the popover. Idempotent. */
function enterBar() {
  if (inBar || !more) return;
  inBar = true;
  more.append(children, foot);
  layoutBar();
  syncBarMetrics();
}

/** Puts them back for the desktop strip. */
function leaveBar() {
  if (!inBar || !more) return;
  setMore(false);
  barItems.forEach(item => { if (item.parentNode !== track) track.insertBefore(item, moreBtn); });
  track.insertBefore(children, barItems[1]);
  strip.insertBefore(foot, more);
  inBar = false;
  const root = document.documentElement.style;
  root.removeProperty("--bar-h");
  root.removeProperty("--head-h");
  card.style.height = "";
  delete card.dataset.snap;
}

/** Priority+: the items that fit stay on the bar, the rest lead the popover. */
function layoutBar() {
  if (!inBar) return;
  const size = cssPx("--bar-btn", strip) || 44;
  const gap = cssPx("--bar-gap", strip) || 4;
  const items = barItems.filter(item => !item.hidden);
  const fit = fitBar(items.map(() => size + gap), track.clientWidth + gap, size + gap);
  items.forEach((item, i) => {
    if (i < fit) {
      if (item.parentNode !== track) track.insertBefore(item, moreBtn);
    } else if (item.parentNode !== moreOver) {
      moreOver.appendChild(item);
    }
  });
  // A hidden item has no row in the popover either: it waits on the bar.
  barItems.filter(item => item.hidden && item.parentNode !== track).forEach(item => track.insertBefore(item, moreBtn));
}

/** --bar-h (the bar and its bottom gutter) and --head-h (the stage head's bottom)
 *  on <html>, for the shell, the flyouts and the popover. */
function syncBarMetrics() {
  if (!inBar) return;
  const root = document.documentElement.style;
  const gutter = parseFloat(getComputedStyle(strip).bottom) || 0;
  root.setProperty("--bar-h", `${strip.offsetHeight + gutter}px`);
  root.setProperty("--head-h", `${Math.round(headBottom())}px`);
}

const headBottom = () => document.getElementById("stage-head")?.getBoundingClientRect().bottom ?? 0;

/** Everything that depends on the window's or the bar's size. */
function syncBar() {
  if (!inBar) return;
  layoutBar();
  syncBarMetrics();
  if (!drag && !anims.length && card.classList.contains("is-open")) applySheet();
  syncStrip(false);
}

// --- The dots popover ----------------------------------------------------------------

const moreRows = () => [...more.querySelectorAll(".lp-strip-btn")].filter(b => b.id !== "lp-expand" && b.getClientRects().length > 0);
const moreItems = () => moreRows().filter(b => !b.disabled);

function onMoreOutside(e) {
  if (!more.contains(e.target) && !moreBtn.contains(e.target)) setMore(false);
}

/** Opens or closes the popover. It grows from the dots button; its rows stagger in. */
function setMore(open, { focus = false, returnFocus = false } = {}) {
  if (!more || open === moreOpen) return;
  moreOpen = open;
  more.classList.toggle("is-open", open);
  more.inert = !open;
  moreBtn.classList.toggle("is-open", open);
  moreBtn.setAttribute("aria-expanded", String(open));
  if (!open) {
    document.removeEventListener("pointerdown", onMoreOutside, true);
    if (returnFocus) moreBtn.focus();
    return;
  }
  document.addEventListener("pointerdown", onMoreOutside, true);
  const at = offsetIn(moreBtn, strip);
  if (at) more.style.transformOrigin = `${at.x + moreBtn.offsetWidth / 2 - more.offsetLeft}px ${at.y + moreBtn.offsetHeight / 2 - more.offsetTop}px`;
  if (!reducedMotion() && typeof more.animate === "function") {
    moreRows().forEach((row, i) => row.animate(
      [{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }],
      { duration: MORE_IN_MS, delay: staggerDelay(i), easing: easeToken("--ease-out", "ease-out"), fill: "backwards" },
    ));
  }
  if (focus) moreItems()[0]?.focus();
}

function bindMore() {
  moreBtn.addEventListener("click", e => setMore(!moreOpen, { focus: e.detail === 0 }));
  moreBtn.addEventListener("keydown", e => {
    if (moreOpen || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    setMore(true, { focus: true });
  });
  // Choosing a row closes the popover. In the capture phase: the bell stops its click.
  more.addEventListener("click", e => { if (e.target.closest?.(".lp-strip-btn")) setMore(false); }, true);
  // The dots carry the bell's dot: a notification is otherwise out of sight in here.
  const bell = $("notification-bell");
  if (bell && typeof MutationObserver === "function") {
    const sync = () => moreBtn.classList.toggle("has-dot", bell.classList.contains("has-notifications") || bell.classList.contains("pulse-active"));
    new MutationObserver(sync).observe(bell, { attributes: true, attributeFilter: ["class"] });
    sync();
  }
}

// --- The sheet -------------------------------------------------------------------------

let drag = null;            // a press on the handle or the head: { id, el, y0, h0, space, gutter, samples, moved }
let swallowClick = false;   // the click that ends a drag is not a tap

/** The room for the sheet: from the stage head's bottom to a gap above the bar. */
function sheetSpace() {
  const bottom = strip.getBoundingClientRect().top - SHEET_GAP;
  return { space: Math.max(bottom - headBottom(), 0), gutter: cssPx("--gutter") || 16 };
}

/** Sets the sheet's height to its rest snap. A sheet has a height of its own, not
 *  its content's: switching cards never moves it. */
function applySheet() {
  if (!card || !grip) return;
  if (!isStacked()) {
    card.style.height = "";
    delete card.dataset.snap;
    return;
  }
  const { space, gutter } = sheetSpace();
  const heights = sheetHeights(space, gutter);
  card.style.height = `${Math.round(snapName === "full" ? heights.full : heights.half)}px`;
  card.dataset.snap = snapName;
  const key = snapName === "full" ? "sheet.collapse" : "sheet.expand";
  grip.setAttribute("data-i18n-aria-label", key);
  grip.setAttribute("aria-label", t(key));
}

/** Eases the sheet to `name` ("half" | "full" | "closed") from where it is drawn. */
function moveSheet(name) {
  if (name === "closed") {
    commit(null);
    return;
  }
  snapName = name;
  const from = card.getBoundingClientRect().height;
  applySheet();
  const to = card.getBoundingClientRect().height;
  if (!canAnimate() || Math.abs(to - from) < 1) {
    publishOcclusion();
    return;
  }
  stopAnims();
  const frames = [{ height: `${from}px` }, { height: `${to}px` }];
  settle([card.animate(frames, { duration: tokenMs("--slow") || SHEET_IN_MS, easing: easeToken("--ease-out", "ease-out") })], null);
}

function onGripDown(e) {
  if (!isStacked() || !shown || e.button > 0 || e.target.closest?.(".lp-close")) return;
  stopAnims();
  const { space, gutter } = sheetSpace();
  drag = { id: e.pointerId, el: e.currentTarget, y0: e.clientY, h0: card.getBoundingClientRect().height, space, gutter, samples: [{ t: e.timeStamp, y: e.clientY }], moved: false };
  swallowClick = false;
  e.currentTarget.setPointerCapture?.(e.pointerId);
}

function onGripMove(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const dy = e.clientY - drag.y0;
  if (!drag.moved) {
    if (Math.abs(dy) < DRAG_SLOP) return;
    drag.moved = true;
    card.classList.add("is-dragging");
  }
  drag.samples.push({ t: e.timeStamp, y: e.clientY });
  if (drag.samples.length > 8) drag.samples.shift();
  // Held: the sheet follows the finger, no tween (rule 14); past full it rubber-bands (rule 19).
  card.style.height = `${sheetFollow(drag.h0 - dy, sheetHeights(drag.space, drag.gutter).full)}px`;
}

function onGripUp(e) {
  if (!drag || e.pointerId !== drag.id) return;
  const d = drag;
  drag = null;
  d.el.releasePointerCapture?.(e.pointerId);
  card.classList.remove("is-dragging");
  if (!d.moved) {
    publishOcclusion();
    return;
  }
  swallowClick = true;
  setTimeout(() => { swallowClick = false; }, 50);
  const last = d.samples[d.samples.length - 1];
  moveSheet(sheetSnap({ dy: last.y - d.y0, velocity: dragVelocity(d.samples), height: d.h0, viewport: d.space, gutter: d.gutter }));
}

function bindSheet() {
  [grip, card.querySelector(".lp-card-head")].forEach(el => {
    el.addEventListener("pointerdown", onGripDown);
    el.addEventListener("pointermove", onGripMove);
    el.addEventListener("pointerup", onGripUp);
    el.addEventListener("pointercancel", onGripUp);
  });
  // A tap, or Enter / Space, switches half and full.
  grip.addEventListener("click", () => {
    if (swallowClick) { swallowClick = false; return; }
    if (shown) moveSheet(snapName === "full" ? "half" : "full");
  });
  grip.addEventListener("keydown", e => {
    if ((e.key !== "ArrowUp" && e.key !== "ArrowDown") || !shown) return;
    e.preventDefault();
    moveSheet(e.key === "ArrowUp" ? "full" : "half");
  });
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
  indicator = track.querySelector(".lp-indicator");
  indicatorInner = indicator?.firstElementChild ?? null;
  more = panel.querySelector("#lp-more");
  moreBtn = $("lp-more-btn");
  moreOver = $("lp-more-over");
  slot = $("lp-bar-card");
  grip = $("lp-grip");
  foot = strip.querySelector(".lp-strip-foot");
  const studioBtn = strip.querySelector('[data-section="studio"]');
  const layoutBtn = strip.querySelector('[data-section="layout"]');
  const prvkyBtn = strip.querySelector('[data-section="prvky"]');
  if (!(more && moreBtn && moreOver && slot && grip && foot && studioBtn && layoutBtn && prvkyBtn)) more = null;
  else barItems = [studioBtn, layoutBtn, prvkyBtn, slot];

  tip = document.createElement("div");
  tip.className = "lp-tip";
  tip.setAttribute("aria-hidden", "true");
  tip.innerHTML = '<span class="lp-tip-text"></span><kbd hidden></kbd>';
  document.body.appendChild(tip);

  buildChildren();
  bindLang();
  bindStrip();
  bindTips();
  watchLibraryWork();
  if (more) {
    bindMore();
    bindSheet();
  }

  // What the card covers changes with the section on screen, the window and
  // the card's own content (a note appearing). A morph cut short by a section
  // change still has to finish what it was doing.
  deps.onSectionChange(onSectionChanged);
  window.addEventListener("resize", scheduleOcclusion);
  window.addEventListener("resize", syncBar);
  if (typeof ResizeObserver === "function") {
    new ResizeObserver(scheduleOcclusion).observe(card);
    // The indicator follows its icon when the strip's layout moves under it
    // (a no-op when it is already there); on the bar, a change of width also
    // decides what fits, and the bar's height is the stage's bottom.
    new ResizeObserver(() => { syncBar(); syncStrip(false); }).observe(track);
    new ResizeObserver(syncBarMetrics).observe(strip);
    const head = document.getElementById("stage-head");
    if (head) new ResizeObserver(syncBar).observe(head);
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
    drag = null;
    if (isStacked()) enterBar(); else leaveBar();
    if (!shown) card.classList.remove("is-open");
    if (shown) fill(shown);
    applySheet();
    applyMode(false);
    setFolded(!inStudio(), false);
    scheduleOcclusion();
  });

  onLocaleChange(() => {
    slotId = null;
    if (shown) fill(shown);
    applySheet();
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
  if (isStacked()) enterBar();
  committed = start;
  if (start) lastOpen = start;
  setFolded(!inStudio(), false);
  applyMode(false);
  // Opens on the saved card with no animation: it isn't a change.
  show(start, { instant: true });
  syncStrip(false);
  publishOcclusion();
}
