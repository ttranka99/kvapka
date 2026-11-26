// assets/js/ui/leftPanel.js
//
// The left panel: a slim strip of icons that is always there, and one card
// beside it that morphs between what it shows.
//
//   strip   the sections (Studio, Layout, Elements), then Template, Element
//           (off until something is selected) and one icon per visual group
//           (visuals/registry.js categories()), then Help and About. Icons
//           only; Help and About have tooltips. The active one is a filled
//           ink circle.
//   card    one floating window: Template, the selected Element or a group
//           of visuals. Switching animates its size and content from the old
//           to the new (FLIP on the card, measured target); opening grows it
//           from the strip icon and closing shrinks it back. Reduced motion,
//           the stacked layout and the other sections jump instead.
//
// Which card shows:
//   - a click on a strip icon commits that card; a second click on the open
//     one closes it. Hovering an icon for HOVER_MS previews its card without
//     committing; leaving the strip and the card (LEAVE_MS) puts the
//     committed one back, and touching the preview (a click, a focus) keeps it.
//   - selecting an element switches to Element, opening the card if it was
//     closed. Deselecting returns to the card that was open before, or closes
//     it if none was. The selection comes in as the kvapka:selection event
//     (ui/selection.js).
//   - real canvas work (a move, a resize, a drop, an add) closes a Template or
//     group card so the sheet has the room back, never the Element card.
//   - Esc closes the card (when nothing is selected: then Esc deselects);
//     [ toggles it; / opens a group's search.
//
// The panel tells the camera what it covers: on every change, and on every
// frame of a morph, it dispatches kvapka:occlusion on the document with
// { left, top, right, bottom } in viewport px (the strip and the open card),
// or null when it covers nothing that matters (stacked, or another section is
// on screen). The camera never reads this DOM.
//
// Remembered across visits (ui/uiPrefs.js): the card that was open. Under
// NARROW_PX the card starts closed whatever was saved.
//
// Stacked (900px): the strip is a row across the top and the card a block
// under it (CSS); nothing animates. Custom Layout and Customize Elements hide
// the card and the Template / group icons (CSS, from the body classes).

import { categories } from "../visuals/registry.js";
import * as state from "../state/state.js";
import { getPrefs, updatePrefs } from "./uiPrefs.js";
import { onLibraryEvent, focusLibrarySearch, setLibraryGroup } from "./palette.js";
import { reducedMotion } from "./motion.js";
import { t, applyStaticText, onLocaleChange } from "../i18n/i18n.js";
import { icon } from "./icon.js";

const HOVER_MS = 150;       // hover on a strip icon before its card previews
const LEAVE_MS = 300;       // the pointer away from strip and card before a preview ends
const TIP_MS = 400;         // hover before a strip icon's tooltip shows
const NARROW_PX = 1280;     // narrower windows start with the card closed
const TIP_GAP = 8;          // px between the strip and a tooltip
const ICON_PX = 40;         // a strip button: the card grows from and shrinks to this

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
let card = null;
let tip = null;
let committed = null;       // the card the user chose, or Element while selected
let shown = null;           // what the card shows: differs from committed while previewing
let back = null;            // the card Element returns to on deselect
let lastOpen = "template";  // what [ reopens
let lastGroup = null;       // what / opens
let hasSelection = false;

const stackedQuery = () => window.matchMedia("(max-width: 900px)");
const narrowQuery = () => window.matchMedia(`(max-width: ${NARROW_PX - 0.02}px)`);
const isStacked = () => stackedQuery().matches;
const inStudio = () => activeSection() === "studio";
// Whether the card can be toggled at all: only with the canvas on screen.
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

function motionTiming() {
  const easing = getComputedStyle(document.documentElement).getPropertyValue("--ease-panel").trim();
  return { duration: tokenMs("--slow") || 240, easing: easing || "ease-out" };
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

function syncStrip() {
  strip.querySelectorAll("[data-card]").forEach(button => {
    const on = !!shown && button.dataset.card === shown;
    button.classList.toggle("is-active", on);
    button.setAttribute("aria-expanded", String(on));
  });
  const element = $("strip-element");
  if (element) element.disabled = !hasSelection;
}

// --- Occlusion -------------------------------------------------------------------

let lastOcclusion = "";
let occlusionRaf = 0;
let tracking = false;
let trackRaf = 0;

function occlusionNow() {
  if (!strip || isStacked() || !inStudio()) return null;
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

// --- The morph -------------------------------------------------------------------

let anims = [];

function stopAnims() {
  // A morph cut short stops following the card; whoever cut it publishes.
  tracking = false;
  cancelAnimationFrame(trackRaf);
  anims.forEach(a => { try { a.cancel(); } catch { /* already gone */ } });
  anims = [];
  card.classList.remove("is-morphing");
  card.querySelectorAll(".lp-pane.is-leaving").forEach(p => { p.classList.remove("is-leaving"); p.style.width = ""; });
}

const canAnimate = () => !reducedMotion() && !isStacked() && inStudio() && typeof card.animate === "function";

/** The strip button's box, or a stand-in at the strip's top. */
function iconBox(id) {
  const r = buttonFor(id)?.getBoundingClientRect();
  if (r && r.width > 0) return r;
  const s = strip.getBoundingClientRect();
  return { left: s.left + (s.width - ICON_PX) / 2, top: s.top + 12, width: ICON_PX, height: ICON_PX };
}

function settle(list, done) {
  anims = list;
  card.classList.add("is-morphing");
  trackMorph();
  Promise.allSettled(list.map(a => a.finished)).then(() => {
    // A newer morph took over: it owns the cleanup.
    if (anims !== list) return;
    anims = [];
    done?.();
    // Fills (a close holds its last frame) end with the morph.
    list.forEach(a => { try { a.cancel(); } catch { /* already gone */ } });
    card.classList.remove("is-morphing");
    card.querySelectorAll(".lp-pane.is-leaving").forEach(p => { p.classList.remove("is-leaving"); p.style.width = ""; });
    stopTracking();
  });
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
    // Shrinks back into the icon it grew from.
    const to = iconBox(prevId || "template");
    const timing = motionTiming();
    const rect = from;
    const shrink = card.animate([
      { width: `${rect.width}px`, height: `${rect.height}px`, opacity: 1, transform: "none" },
      { offset: 0.6, opacity: 1 },
      { width: `${ICON_PX}px`, height: `${ICON_PX}px`, opacity: 0, transform: `translate(${to.left - rect.left}px, ${to.top - rect.top}px)` },
    ], { ...timing, duration: timing.duration * 0.85, fill: "forwards" });
    const fade = card.querySelectorAll(".lp-card-head, .lp-card-body");
    settle([shrink, ...[...fade].map(el => el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: timing.duration * 0.4, fill: "forwards" }))],
      () => { card.classList.remove("is-open"); });
    return;
  }

  fill(next);

  if (!wasOpen) {
    card.classList.add("is-open");
    if (!animate) { publishOcclusion(); return; }
    const to = card.getBoundingClientRect();
    const icon = iconBox(next);
    const timing = motionTiming();
    const grow = card.animate([
      { width: `${ICON_PX}px`, height: `${ICON_PX}px`, opacity: 0, transform: `translate(${icon.left - to.left}px, ${icon.top - to.top}px)` },
      { offset: 0.35, opacity: 1 },
      { width: `${to.width}px`, height: `${to.height}px`, opacity: 1, transform: "none" },
    ], timing);
    const fade = [...card.querySelectorAll(".lp-card-head, .lp-card-body")].map(el =>
      el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: timing.duration * 0.6, delay: timing.duration * 0.3, fill: "backwards" }));
    settle([grow, ...fade]);
    return;
  }

  // Open to open: the card eases to the new size while the old content fades
  // out (kept at its own width, so it doesn't rewrap) and the new fades in.
  const incoming = activePane();
  card.querySelector(".lp-card-body").scrollTop = 0;
  if (!animate) {
    publishOcclusion();
    return;
  }
  if (outgoing && outgoing !== incoming) {
    outgoing.style.width = `${outgoingWidth}px`;
    outgoing.classList.add("is-leaving");
  }
  card.classList.add("is-morphing");
  const to = card.getBoundingClientRect();
  const timing = motionTiming();
  const list = [];
  if (Math.abs(to.width - from.width) >= 1 || Math.abs(to.height - from.height) >= 1) {
    list.push(card.animate([
      { width: `${from.width}px`, height: `${from.height}px` },
      { width: `${to.width}px`, height: `${to.height}px` },
    ], timing));
  }
  if (outgoing && outgoing !== incoming) {
    list.push(outgoing.animate([{ opacity: 1 }, { opacity: 0 }], { duration: timing.duration * 0.45, fill: "forwards" }));
  }
  if (incoming) {
    list.push(incoming.animate([{ opacity: 0 }, { opacity: 1 }], { duration: timing.duration * 0.6, delay: timing.duration * 0.3, fill: "backwards" }));
  }
  list.push(card.querySelector(".lp-card-head").animate([{ opacity: 0 }, { opacity: 1 }], { duration: timing.duration * 0.6, fill: "backwards" }));
  settle(list);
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
  if (!inStudio()) return;
  const next = reduceWork({ card: committed, back });
  if (next.card === committed && next.back === back) return;
  committed = next.card;
  back = next.back;
  // The work closed it; that isn't a choice to remember.
  show(committed);
}

/** The [ shortcut: closes the open card, or opens the Element card for a
 *  selection, otherwise the last one. */
export function togglePanel() {
  if (!canToggle()) return false;
  commit(committed ? null : hasSelection ? "element" : lastOpen);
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

// --- The strip -------------------------------------------------------------------

function buildStripGroups() {
  const holder = strip.querySelector("#lp-strip-groups");
  if (!holder) return;
  holder.textContent = "";
  for (const group of categories()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lp-strip-btn";
    button.dataset.card = group.id;
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-controls", "lp-card");
    button.setAttribute("data-i18n-aria-label", group.labelKey);
    button.innerHTML = icon(group.icon);
    holder.appendChild(button);
  }
  applyStaticText(holder);
}

let hoverTimer = 0;
let leaveTimer = 0;

function bindStrip() {
  panel.addEventListener("pointerover", e => {
    clearTimeout(leaveTimer);
    const button = e.target.closest?.("[data-card]");
    if (!button || !strip.contains(button) || button.disabled || e.pointerType !== "mouse") return;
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
  if (!tip) return;
  const text = button.getAttribute("aria-label") || "";
  if (!text) return;
  tip.querySelector(".lp-tip-text").textContent = text;
  const kbd = tip.querySelector("kbd");
  kbd.textContent = button.dataset.kbd || "";
  kbd.hidden = !button.dataset.kbd;
  const box = button.getBoundingClientRect();
  tip.style.left = `${strip.getBoundingClientRect().right + TIP_GAP}px`;
  tip.style.top = `${box.top + box.height / 2}px`;
  tip.classList.add("is-shown");
}

function hideTip() {
  clearTimeout(tipTimer);
  tip?.classList.remove("is-shown");
}

// Template, Element and the groups are named by their card's head, so only
// the sections, Help and About get a tooltip.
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
  card = document.getElementById("lp-card");
  if (!panel || !strip || !card) return;

  tip = document.createElement("div");
  tip.className = "lp-tip";
  tip.setAttribute("aria-hidden", "true");
  tip.innerHTML = '<span class="lp-tip-text"></span><kbd hidden></kbd>';
  document.body.appendChild(tip);

  buildStripGroups();
  bindStrip();
  bindTips();
  watchCanvasWork();

  // What the card covers changes with the section on screen, the window and
  // the card's own content (a note appearing, a Recent row filling).
  // A morph cut short by a section change still has to finish what it was doing.
  const settleNow = () => { stopAnims(); if (!shown) card.classList.remove("is-open"); };
  deps.onSectionChange(() => { hideTip(); settleNow(); publishOcclusion(); });
  window.addEventListener("resize", scheduleOcclusion);
  if (typeof ResizeObserver === "function") new ResizeObserver(scheduleOcclusion).observe(card);

  narrowQuery().addEventListener?.("change", e => {
    if (e.matches && committed && committed !== "element") commit(null, { save: false, instant: true });
  });
  stackedQuery().addEventListener?.("change", () => {
    // The card is laid out another way: re-apply what it shows without a morph.
    settleNow();
    if (shown) fill(shown);
    scheduleOcclusion();
  });

  onLocaleChange(() => { if (shown) fill(shown); });

  const start = startCard({
    lastCard: getPrefs().lastCard,
    groupIds: categories().map(g => g.id),
    narrow: narrowQuery().matches,
  });
  hasSelection = !!state.selectedElement;
  committed = start;
  if (start) lastOpen = start;
  // Opens on the saved card with no animation: it isn't a change.
  show(start, { instant: true });
  syncStrip();
  publishOcclusion();
}
