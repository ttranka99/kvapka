// assets/js/ui/leftPanel.js
//
// The left panel: one floating card that holds the section switch, the
// Template panel, the selection panel and the visual library. Two views:
//
//   expanded   ~288px: everything, with labels. The body scrolls; the head
//              (section switch) and the foot (Help, About, pin, collapse)
//              stay put.
//   collapsed  a 64px strip of icons: the sections, then Template and one
//              icon per library group (visuals/registry.js categories()),
//              then Help, About and expand. Hovering an icon for HOVER_MS or
//              clicking it opens a flyout beside the strip, over the stage,
//              so nothing refits. A group's flyout has its visuals as tiles
//              that click to add and drag onto the canvas; the Template
//              flyout holds the real Template panel, moved in while open.
//
// The width animates in CSS and the canvas follows it frame by frame (the
// ResizeObserver in app.js initCanvasRefit). The two layers cross-fade
// instead of squeezing their text.
//
// Modes (ui/uiPrefs.js panelMode, remembered across visits):
//   auto       the default. The first real canvas action collapses the panel
//              (see workReaction). Expanding it re-arms that, so in auto the
//              panel is a drawer that gets out of the way after each use.
//   pinned     stays expanded. Canvas work folds the Template instead.
//   collapsed  stays collapsed: a manual collapse while pinned.
// The toggle rule (the collapse / expand buttons and the [ key):
//   collapsing a pinned panel saves "collapsed"; expanding a "collapsed" one
//   saves "pinned"; in auto both only change the view. The pin button in the
//   expanded panel switches auto <-> pinned. Opening Studio from the strip
//   expands it too, unless the mode is "collapsed".
//
// Other rules:
//   - Under NARROW_PX the panel starts collapsed whatever the mode (the mode
//     itself is not changed), and collapses when the window shrinks past it.
//   - At the stacked breakpoint (900px) the panel is the full-width block it
//     always was (CSS): no strip, no flyouts, and canvas work folds the
//     Template.
//   - Custom Layout and Customize Elements replace the work area as before.
//     The panel shows as the strip there (CSS, from the body classes), with
//     only the section icons, Help and About: Template and the library act
//     on a canvas that isn't on screen.

import { categories } from "../visuals/registry.js";
import { getPage } from "../state/state.js";
import { icon } from "./icon.js";
import { getPrefs, updatePrefs } from "./uiPrefs.js";
import { visualButton, onLibraryEvent, focusLibrarySearch } from "./palette.js";
import { setTemplateCollapsed } from "./templatePanel.js";
import { t, applyStaticText, onLocaleChange } from "../i18n/i18n.js";

const HOVER_MS = 150;       // hover on a strip icon before its flyout opens
const LEAVE_MS = 300;       // the pointer away from strip and flyout before it closes
const TIP_MS = 400;         // hover before a strip icon's tooltip shows
const NARROW_PX = 1280;     // narrower windows start collapsed
const FLYOUT_GAP = 8;       // px between the strip and a flyout

// Handed in by app.js (initLeftPanel), so this module stays free of the
// render chain and its pure rules load in the tests.
let deps = {
  activeSection: () => "studio",
  onSectionChange: () => {},
  openHelp: () => {},
  openAbout: () => {},
};
const activeSection = () => deps.activeSection();

/**
 * What a real canvas action does to the panel:
 *   "collapse"  the panel collapses (auto mode, expanded, beside the canvas);
 *   "fold"      the Template folds, the panel stays (pinned, or stacked);
 *   null        nothing (already collapsed).
 */
export function workReaction({ mode, view, stacked }) {
  if (stacked) return "fold";
  if (view === "collapsed") return null;
  return mode === "auto" ? "collapse" : "fold";
}

/** The view the panel starts in. */
export const initialView = ({ mode, narrow }) => (mode === "collapsed" || narrow ? "collapsed" : "expanded");

let panel = null;
let strip = null;
let flyout = null;
let tip = null;
let view = "expanded";

const narrowQuery = () => window.matchMedia(`(max-width: ${NARROW_PX - 0.02}px)`);
const stackedQuery = () => window.matchMedia("(max-width: 900px)");
const isStacked = () => stackedQuery().matches;
// The panel can change view only beside the canvas in Studio.
const canToggle = () => !isStacked() && activeSection() === "studio";

// --- View and mode -----------------------------------------------------------

function setView(next, { instant = false } = {}) {
  if (next !== "expanded" && next !== "collapsed") return;
  closeFlyout({ instant: true });
  hideTip();
  if (instant) {
    panel.classList.add("is-instant");
    requestAnimationFrame(() => requestAnimationFrame(() => panel.classList.remove("is-instant")));
  }
  view = next;
  panel.dataset.view = next;
  syncControls();
}

function syncControls() {
  const mode = getPrefs().panelMode;
  const pin = panel.querySelector("#panel-pin");
  if (pin) {
    pin.setAttribute("aria-pressed", String(mode === "pinned"));
    const label = t(mode === "pinned" ? "panel.unpin" : "panel.pin");
    pin.setAttribute("aria-label", label);
    pin.title = label;
  }
  // The collapse button's tooltip names its key, as the spec of the strip's
  // expand button does.
  const collapse = panel.querySelector("#panel-collapse");
  if (collapse) collapse.title = `${t("panel.collapse")}  [`;
}

/** Collapses or expands the panel by the toggle rule (see the top). */
export function togglePanel({ focus = false } = {}) {
  if (!panel || !canToggle()) return false;
  const mode = getPrefs().panelMode;
  if (view === "expanded") {
    if (mode === "pinned") updatePrefs({ panelMode: "collapsed" });
    setView("collapsed");
    if (focus) panel.querySelector("#panel-expand")?.focus();
  } else {
    if (mode === "collapsed") updatePrefs({ panelMode: "pinned" });
    setView("expanded");
    if (focus) panel.querySelector("#panel-collapse")?.focus();
  }
  return true;
}

function togglePin() {
  const mode = getPrefs().panelMode;
  updatePrefs({ panelMode: mode === "pinned" ? "auto" : "pinned" });
  syncControls();
}

/** Real work on the canvas happened: collapse or fold, per workReaction. */
function onCanvasWork() {
  if (activeSection() !== "studio") return;
  const reaction = workReaction({ mode: getPrefs().panelMode, view, stacked: isStacked() });
  if (reaction === "collapse") setView("collapsed");
  else if (reaction === "fold") setTemplateCollapsed(true);
}

/** The / shortcut: the library's search, opening the panel if needed. */
export function searchVisuals() {
  if (!panel || activeSection() !== "studio") return false;
  if (view === "collapsed" && !isStacked()) {
    if (getPrefs().panelMode === "collapsed") updatePrefs({ panelMode: "pinned" });
    setView("expanded");
  }
  focusLibrarySearch();
  return true;
}

// A gesture on the sheet (a move, a resize, a "+", a lock) or a click on a
// layout action is work when it changed the page. A plain selection doesn't.
// The page is replaced on every edit (state.js), so identity says it all. The
// edit commits in the handlers' own pointerup / click, after this one, so it
// is read a task later. A cancelled gesture (a touch turned scroll) isn't work.
function watchCanvasWork() {
  let before = null;
  window.addEventListener("pointerdown", e => {
    before = e.target?.closest?.("#canvas") ? getPage() : null;
  }, true);
  window.addEventListener("pointerup", () => {
    if (!before) return;
    const page = before;
    before = null;
    setTimeout(() => { if (getPage() !== page) onCanvasWork(); }, 0);
  }, true);
  window.addEventListener("pointercancel", () => { before = null; }, true);

  window.addEventListener("click", e => {
    if (!e.target?.closest?.(".lib-actions button")) return;
    const page = getPage();
    setTimeout(() => { if (getPage() !== page) onCanvasWork(); }, 0);
  }, true);

  // Adds and drops from the library or a flyout.
  onLibraryEvent(event => {
    if (event.kind === "drag") closeFlyout({ instant: true });
    else onCanvasWork();
  });
}

// --- The strip -----------------------------------------------------------------

function buildStripGroups() {
  const holder = strip.querySelector("#lp-strip-groups");
  if (!holder) return;
  holder.textContent = "";
  for (const group of categories()) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "lp-strip-btn";
    button.dataset.flyout = group.id;
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("data-i18n-aria-label", group.labelKey);
    button.innerHTML = icon(group.icon);
    holder.appendChild(button);
  }
  applyStaticText(holder);
}

// --- Flyouts -------------------------------------------------------------------

let open = null;            // { key, button } of the open flyout
let openTimer = 0;
let leaveTimer = 0;
let hideTimer = 0;
let templateHome = null;    // where the Template panel goes back to

function fillFlyout(key) {
  restoreTemplate();
  const body = flyout.querySelector(".lp-fly-body");
  const title = flyout.querySelector(".lp-fly-title");
  const count = flyout.querySelector(".lp-fly-count");
  body.textContent = "";
  flyout.dataset.kind = key === "template" ? "template" : "group";

  if (key === "template") {
    title.textContent = t("template.title");
    count.hidden = true;
    const node = document.querySelector(".panel-template");
    if (node) {
      // One Template panel: it moves in here and back on close.
      templateHome = document.createComment("panel-template");
      node.before(templateHome);
      body.appendChild(node);
      setTemplateCollapsed(false);
    }
    return;
  }

  const group = categories().find(g => g.id === key);
  if (!group) return;
  title.textContent = t(group.labelKey);
  count.hidden = false;
  count.textContent = String(group.visuals.length);
  const grid = document.createElement("div");
  grid.className = "lp-fly-tiles";
  group.visuals.forEach(v => grid.appendChild(visualButton(v, "tile")));
  body.appendChild(grid);
}

function restoreTemplate() {
  if (!templateHome) return;
  const node = flyout.querySelector(".panel-template");
  if (node) templateHome.replaceWith(node);
  else templateHome.remove();
  templateHome = null;
}

function placeFlyout(button) {
  const panelBox = panel.getBoundingClientRect();
  const box = button.getBoundingClientRect();
  const margin = 8;
  flyout.style.left = `${panelBox.right + FLYOUT_GAP}px`;
  flyout.style.maxHeight = `${window.innerHeight - 2 * margin}px`;
  const height = flyout.offsetHeight;
  const top = Math.min(Math.max(margin, box.top - 12), window.innerHeight - margin - height);
  flyout.style.top = `${Math.max(margin, top)}px`;
}

function openFlyout(key, button, { focus = false } = {}) {
  clearTimeout(openTimer);
  clearTimeout(leaveTimer);
  clearTimeout(hideTimer);
  hideTip();
  if (open?.button && open.button !== button) open.button.setAttribute("aria-expanded", "false");
  if (open?.key !== key) fillFlyout(key);
  open = { key, button };
  button.setAttribute("aria-expanded", "true");
  flyout.classList.remove("is-instant");
  placeFlyout(button);
  flyout.classList.add("is-open");
  if (focus) flyout.querySelector(".lp-fly-body button, .lp-fly-body select, .lp-fly-body input")?.focus();
}

/** Closes the open flyout. `instant` skips the fade (a drag starting, the
 *  panel changing view). */
function closeFlyout({ instant = false, returnFocus = false } = {}) {
  clearTimeout(openTimer);
  clearTimeout(leaveTimer);
  if (!open) return;
  const { button } = open;
  open = null;
  button.setAttribute("aria-expanded", "false");
  if (returnFocus) button.focus();
  flyout.classList.toggle("is-instant", instant);
  flyout.classList.remove("is-open");
  clearTimeout(hideTimer);
  // The Template goes home once the fade is over (at once when instant).
  const settle = () => { if (!open) restoreTemplate(); };
  if (instant) settle();
  else hideTimer = setTimeout(settle, 200);
}

// The pointer left the strip and the flyout. A focused field inside (a
// select's list is open, a value being typed) keeps it open.
function scheduleLeave() {
  clearTimeout(leaveTimer);
  leaveTimer = setTimeout(() => {
    if (open && flyout.contains(document.activeElement)) return;
    closeFlyout();
  }, LEAVE_MS);
}

function bindFlyouts() {
  strip.addEventListener("pointerover", e => {
    clearTimeout(leaveTimer);
    const button = e.target.closest?.("[data-flyout]");
    if (!button || e.pointerType !== "mouse") return;
    if (open?.button === button) return;
    clearTimeout(openTimer);
    // From one open flyout to the next icon there is no wait.
    if (open) openFlyout(button.dataset.flyout, button);
    else openTimer = setTimeout(() => openFlyout(button.dataset.flyout, button), HOVER_MS);
  });
  strip.addEventListener("pointerout", e => {
    const button = e.target.closest?.("[data-flyout]");
    if (button && !button.contains(e.relatedTarget)) clearTimeout(openTimer);
  });
  strip.addEventListener("pointerleave", scheduleLeave);
  flyout.addEventListener("pointerenter", () => clearTimeout(leaveTimer));
  flyout.addEventListener("pointerleave", scheduleLeave);
  // Tabbing out of a flyout opened from the keyboard closes it.
  flyout.addEventListener("focusout", e => {
    const to = e.relatedTarget;
    if (open && to && !flyout.contains(to) && !strip.contains(to)) closeFlyout();
  });

  strip.addEventListener("click", e => {
    const button = e.target.closest?.("[data-flyout]");
    if (!button) return;
    const keyboard = e.detail === 0;
    if (open?.button === button) {
      // A click after the hover opened it keeps it; a second one closes.
      if (keyboard || open.clicked) closeFlyout({ returnFocus: keyboard });
      else open.clicked = true;
      return;
    }
    openFlyout(button.dataset.flyout, button, { focus: keyboard });
    open.clicked = true;
  });

  document.addEventListener("keydown", e => {
    if (!open || e.key !== "Escape" || e.defaultPrevented) return;
    // A modal opened from the flyout (a confirm) owns its Escape.
    if (document.querySelector("dialog[open]")) return;
    e.preventDefault();
    e.stopPropagation();
    closeFlyout({ returnFocus: flyout.contains(document.activeElement) || open.button === document.activeElement });
  }, true);

  document.addEventListener("pointerdown", e => {
    if (!open) return;
    if (flyout.contains(e.target) || strip.contains(e.target)) return;
    if (e.target.closest?.("dialog")) return;
    closeFlyout();
  }, true);

  window.addEventListener("resize", () => closeFlyout({ instant: true }));
}

// --- Tooltips ------------------------------------------------------------------

let tipTimer = 0;

function tipText(button) {
  return button.getAttribute("aria-label") || "";
}

function showTip(button) {
  if (!tip || open?.button === button) return;
  const text = tipText(button);
  if (!text) return;
  tip.querySelector(".lp-tip-text").textContent = text;
  const kbd = tip.querySelector("kbd");
  kbd.textContent = button.dataset.kbd || "";
  kbd.hidden = !button.dataset.kbd;
  const box = button.getBoundingClientRect();
  tip.style.left = `${panel.getBoundingClientRect().right + FLYOUT_GAP}px`;
  tip.style.top = `${box.top + box.height / 2}px`;
  tip.classList.add("is-shown");
}

function hideTip() {
  clearTimeout(tipTimer);
  tip?.classList.remove("is-shown");
}

function bindTips() {
  strip.addEventListener("pointerover", e => {
    const button = e.target.closest?.(".lp-strip-btn, .rail-btn");
    if (!button || e.pointerType !== "mouse") return;
    hideTip();
    // A group's flyout names it; its tooltip would only cover the flyout.
    if (button.dataset.flyout) return;
    tipTimer = setTimeout(() => showTip(button), TIP_MS);
  });
  strip.addEventListener("pointerleave", hideTip);
  strip.addEventListener("pointerdown", hideTip);
  strip.addEventListener("focusin", e => {
    const button = e.target.closest?.(".lp-strip-btn, .rail-btn");
    if (button?.matches(":focus-visible")) showTip(button);
  });
  strip.addEventListener("focusout", hideTip);
}

// --- Init ------------------------------------------------------------------------

/**
 * options: { activeSection, onSectionChange } from ui/rail.js and
 * { openHelp, openAbout } for the strip's own Help and About buttons.
 */
export function initLeftPanel(options = {}) {
  deps = { ...deps, ...options };
  panel = document.getElementById("left-panel");
  strip = panel?.querySelector(".lp-strip");
  if (!panel || !strip) return;

  flyout = document.createElement("div");
  flyout.className = "lp-flyout";
  flyout.id = "lp-flyout";
  flyout.setAttribute("role", "group");
  flyout.innerHTML = `<div class="lp-fly-head"><span class="lp-fly-title"></span><span class="lib-count lp-fly-count"></span></div><div class="lp-fly-body"></div>`;
  document.body.appendChild(flyout);

  tip = document.createElement("div");
  tip.className = "lp-tip";
  tip.setAttribute("aria-hidden", "true");
  tip.innerHTML = '<span class="lp-tip-text"></span><kbd hidden></kbd>';
  document.body.appendChild(tip);

  buildStripGroups();
  bindFlyouts();
  bindTips();
  watchCanvasWork();

  panel.querySelector("#panel-collapse")?.addEventListener("click", e => togglePanel({ focus: e.detail === 0 }));
  panel.querySelector("#panel-expand")?.addEventListener("click", e => togglePanel({ focus: e.detail === 0 }));
  panel.querySelector("#panel-pin")?.addEventListener("click", togglePin);
  strip.querySelector("#strip-help")?.addEventListener("click", e => deps.openHelp({ returnFocus: e.currentTarget }));
  strip.querySelector("#strip-about")?.addEventListener("click", () => deps.openAbout());

  // Opening Studio from the strip brings the panel back (not in "collapsed"
  // mode, which is the user's own choice). rail.js switches the section.
  strip.querySelectorAll('.rail-btn[data-section="studio"]').forEach(button => {
    button.addEventListener("click", () => {
      if (view === "collapsed" && getPrefs().panelMode !== "collapsed" && !isStacked()) setView("expanded");
    });
  });

  deps.onSectionChange(() => { closeFlyout({ instant: true }); hideTip(); });

  narrowQuery().addEventListener?.("change", e => { if (e.matches && view === "expanded") setView("collapsed"); });
  stackedQuery().addEventListener?.("change", () => { closeFlyout({ instant: true }); hideTip(); });

  onLocaleChange(() => {
    syncControls();
    if (open) fillFlyout(open.key);
  });

  setView(initialView({ mode: getPrefs().panelMode, narrow: narrowQuery().matches }), { instant: true });
}
