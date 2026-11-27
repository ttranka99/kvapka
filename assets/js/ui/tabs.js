import { getTabs, getActiveTabIndex, switchTab, addTab, removeTab, renameTab, moveTab, duplicateTab, tabElementCount, MAX_TABS, MAX_NAME_LENGTH } from "../state/tabs.js";
import { icon } from "./icon.js";
import { reducedMotion } from "./motion.js";
import { stackedQuery } from "./layoutMode.js";
import { confirmDialog } from "./dialog.js";
import { t } from "../i18n/i18n.js";
import { scheduleSave } from "../state/persist.js";

let tabBarEl;
let viewportEl;
let addBtnEl;
let scrollBtnEls;
let refreshUI;
let indicatorEl;             // the one sliding highlight behind the active pill (rule 20)

const scrollBehavior = () => (reducedMotion() ? "auto" : "smooth");

export function initTabsUI(options) {
  refreshUI = options.refreshUI;
  tabBarEl = document.getElementById("tab-bar");
  viewportEl = document.querySelector(".tab-viewport");
  addBtnEl = document.getElementById("tab-add");
  scrollBtnEls = Array.from(document.querySelectorAll(".tab-scroll"));

  // One highlight for the whole bar. It survives the rebuilds (they re-attach
  // it) so it can slide from the old active pill to the new one.
  indicatorEl = document.createElement("span");
  indicatorEl.className = "tab-indicator tab-indicator--instant";
  indicatorEl.setAttribute("aria-hidden", "true");
  tabBarEl.appendChild(indicatorEl);
  document.fonts?.ready.then(() => placeIndicator(true));

  // The bar is rebuilt on every change, so what must keep its identity (the
  // + button and the scroller) is wired once here. renderTabBar() only
  // refreshes its state.
  addBtnEl.addEventListener("click", () => {
    if (!addTab()) return;
    const index = getActiveTabIndex();
    renderTabBar({ index, type: "new" });
    refreshUI();
    // A new page opens straight into rename: that is when users want it, and
    // it shows that the pill can be renamed.
    const tabEl = tabBarEl.querySelector(".tab--active");
    if (tabEl) startRename(tabEl, tabEl.querySelector(".tab-label"), index);
  });

  scrollBtnEls.forEach(btn => {
    btn.addEventListener("click", () => {
      const dir = btn.dataset.dir === "prev" ? -1 : 1;
      viewportEl.scrollBy({ left: dir * viewportEl.clientWidth * 0.8, behavior: scrollBehavior() });
    });
  });

  viewportEl.addEventListener("scroll", updateScrollAffordances, { passive: true });

  // A mouse wheel only sends deltaY. Without this, users with no trackpad or
  // visible scrollbar can't scroll the strip.
  viewportEl.addEventListener("wheel", e => {
    if (e.deltaX !== 0 || e.deltaY === 0) return;
    if (viewportEl.scrollWidth <= viewportEl.clientWidth) return;
    e.preventDefault();
    viewportEl.scrollLeft += e.deltaY;
  }, { passive: false });

  // Catches window resizes and sidebar/rail width changes at the
  // breakpoints. Both change what fits.
  new ResizeObserver(updateScrollAffordances).observe(viewportEl);

  placeStrip();

  tabBarEl.addEventListener("keydown", onTabKeydown);
  tabBarEl.addEventListener("pointerdown", onPointerDown);

  renderTabBar();
}

const pillEls = () => Array.from(tabBarEl.querySelectorAll(".tab:not(.tab--leaving)"));
const barGap = () => parseFloat(getComputedStyle(tabBarEl).columnGap) || 6;
const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

// R6-c. One pill per page id: a render patches the pills it has and never
// rebuilds the bar, so an add or a remove can't flicker. A pill's motion is
// compositor-only: the neighbours glide by FLIP (transform), a new pill is
// revealed by a clip-path, a removed one is swept away by a clip-path.
const pillById = new Map();   // page id -> its pill
const GROW_MS = 220;
const SHRINK_MS = 180;        // 20% quicker than the way in
const GLIDE_MS = 320;         // the highlight's own slide (--slower)

/* Puts `wanted` in order inside `parent`, starting at `first`, and moves only
   the nodes that are out of place. `skip` marks nodes that stay where they are
   and are not part of the order (a pill that is still leaving). */
export function placeKeyed(parent, first, wanted, skip = () => false) {
  let cursor = first;
  for (const el of wanted) {
    while (cursor && skip(cursor)) cursor = cursor.nextSibling;
    if (cursor === el) cursor = cursor.nextSibling;
    else parent.insertBefore(el, cursor);
  }
}

/* The highlight goes where the active pill is. offsetLeft is relative to
   .tab-bar (it is the positioned ancestor), so the bar's own scroll doesn't
   matter. A transform for the slide, so only the width is a layout property
   and it belongs to an absolutely placed node. `instant` skips the slide
   (first paint, a rename's typing, a rebuild with nothing to glide from).
   `m` is the active pill's offsets when the caller has already read them. */
function measureActive() {
  const el = tabBarEl.querySelector(".tab--active:not(.tab--leaving)");
  return el && el.offsetWidth ? { left: el.offsetLeft, top: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight } : null;
}

function placeIndicator(instant, m = measureActive()) {
  if (!indicatorEl) return;
  if (!m) {
    indicatorEl.style.opacity = "0";
    return;
  }
  const jump = instant || reducedMotion() || indicatorEl.style.opacity === "0" || indicatorEl.style.opacity === "";
  indicatorEl.classList.toggle("tab-indicator--instant", jump);
  indicatorEl.style.opacity = "1";
  indicatorEl.style.top = m.top + "px";
  indicatorEl.style.height = m.height + "px";
  indicatorEl.style.width = m.width + "px";
  indicatorEl.style.transform = `translateX(${m.left}px)`;
}

const rectsById = () => new Map(pillEls().map(el => [el.dataset.id, el.getBoundingClientRect()]));

function buildPill() {
  // The pill is the visual wrapper; the label inside it is the tab itself
  // (role, selection, focus). That keeps the ⋯ button, which a tab's
  // presentational subtree would hide, out of the tab.
  const tabEl = document.createElement("div");
  tabEl.className = "tab";
  tabEl.setAttribute("role", "presentation");

  const label = document.createElement("span");
  label.className = "tab-label";
  label.setAttribute("role", "tab");
  tabEl.appendChild(label);

  // The ⋯ lies over the pill's right padding (every pill reserves it), so
  // showing it on hover never changes the pill's width.
  const moreBtn = document.createElement("button");
  moreBtn.type = "button";
  moreBtn.className = "icon-circle tab-more";
  moreBtn.innerHTML = icon("more");
  moreBtn.title = t("tabs.more");
  moreBtn.setAttribute("aria-label", t("tabs.more"));
  moreBtn.setAttribute("aria-haspopup", "menu");
  moreBtn.setAttribute("aria-expanded", "false");
  moreBtn.tabIndex = -1;
  moreBtn.addEventListener("pointerdown", e => e.stopPropagation());   // not a drag handle
  moreBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (menu && menu.tabEl === tabEl) closeMenu(true);
    else openMenu(tabEl, Number(tabEl.dataset.index), e.detail === 0);
  });
  tabEl.appendChild(moreBtn);

  // The handlers read the pill's current index, so they stay right after a
  // reorder and the pill never needs rebuilding.
  tabEl.addEventListener("click", () => {
    if (switchTab(Number(tabEl.dataset.index))) { renderTabBar(); refreshUI(); }
  });
  tabEl.addEventListener("dblclick", () => startRename(tabEl, label, Number(tabEl.dataset.index)));
  tabEl.addEventListener("contextmenu", e => {
    e.preventDefault();
    openMenu(tabEl, Number(tabEl.dataset.index), false);
  });
  return tabEl;
}

function patchPill(tabEl, tab, index, isActive) {
  tabEl.dataset.id = tab.id;
  tabEl.dataset.index = String(index);
  tabEl.classList.toggle("tab--active", isActive);
  tabEl.classList.toggle("tab--untitled", !tab.named);
  const label = tabEl.firstChild;
  label.setAttribute("aria-selected", String(isActive));
  // Roving tabindex: one stop for the whole tablist, arrows move within it.
  label.tabIndex = isActive ? 0 : -1;
  // A rename in progress owns the label (its input lives inside it).
  if (!tabEl.classList.contains("tab--editing") && label.textContent !== tab.name) label.textContent = tab.name;
}

/* animate.type: "new" (an added or duplicated page: its pill grows out), "remove"
   (the pill is swept away), "move" (a reorder; `prev` is the rects measured before
   a drag's own transforms were cleared). Anything else (a switch, a project
   opening, a language change) patches with no motion. Reads first, then writes,
   then reads once for the final layout, then the animations: no read follows a
   write inside a frame beyond that one. */
export function renderTabBar(animate) {
  const tabs = getTabs();
  const active = getActiveTabIndex();
  // Closing a page that isn't open re-renders only this bar, not the canvas.
  scheduleSave();

  const kind = animate?.type;
  const motion = !!kind && !reducedMotion() && pillById.size > 0;
  const ids = new Set(tabs.map(tab => tab.id));

  // READ: where every pill is now (the First of FLIP).
  let first = null;
  let barBox = null;
  const goneBoxes = new Map();
  if (motion) {
    first = animate.prev || rectsById();
    barBox = tabBarEl.getBoundingClientRect();
    pillById.forEach((el, id) => {
      if (!ids.has(id)) goneBoxes.set(id, el.getBoundingClientRect());
    });
  }

  // WRITE: the new state. Nothing is rebuilt.
  pillById.forEach(el => el.getAnimations().forEach(a => { if (a.id === "tab-flip") a.cancel(); }));
  const gone = [];
  pillById.forEach((el, id) => {
    if (ids.has(id)) return;
    pillById.delete(id);
    gone.push([id, el]);
  });
  gone.forEach(([id, el]) => {
    const box = goneBoxes.get(id);
    if (!motion || kind !== "remove" || !box) { el.remove(); return; }
    // Frozen where it is, out of the flow: the row closes up at once and the
    // pill is swept away over its old place.
    el.classList.add("tab--leaving");
    el.setAttribute("aria-hidden", "true");
    el.firstChild.tabIndex = -1;
    Object.assign(el.style, {
      position: "absolute",
      left: box.left - barBox.left + "px",
      top: box.top - barBox.top + "px",
      width: box.width + "px",
      height: box.height + "px",
      margin: "0",
      pointerEvents: "none"
    });
  });

  const fresh = new Set();
  const wanted = tabs.map((tab, index) => {
    let el = pillById.get(tab.id);
    if (!el) {
      el = buildPill();
      pillById.set(tab.id, el);
      fresh.add(tab.id);
    }
    patchPill(el, tab, index, index === active);
    return el;
  });
  placeKeyed(tabBarEl, indicatorEl.nextSibling, wanted, el => el.classList.contains("tab--leaving"));
  addBtnEl.disabled = tabs.length >= MAX_TABS;
  scrollActiveIntoView();
  updateScrollAffordances();

  // READ: the final layout (the Last of FLIP) and the highlight's target.
  const last = motion ? wanted.map(el => el.getBoundingClientRect()) : null;
  const target = measureActive();

  // WRITE: the highlight slides, the neighbours glide, the new pill grows, the old one leaves.
  placeIndicator(!motion && !animate?.type, target);
  if (!motion) return;
  wanted.forEach((el, i) => {
    const id = tabs[i].id;
    if (fresh.has(id)) {
      if (kind === "new") {
        el.animate(
          [{ clipPath: "inset(0 100% 0 0)", opacity: 0 }, { clipPath: "inset(0 0 0 0)", opacity: 1 }],
          { duration: GROW_MS, easing: EASE_OUT }
        );
      }
      return;
    }
    const before = first.get(id);
    if (!before) return;
    const dx = before.left - last[i].left;
    if (Math.abs(dx) < 0.5) return;
    const anim = el.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: GLIDE_MS, easing: EASE_IN_OUT });
    anim.id = "tab-flip";
  });
  gone.forEach(([, el]) => {
    if (!el.classList.contains("tab--leaving")) return;
    const anim = el.animate(
      [{ clipPath: "inset(0 0 0 0)", opacity: 1 }, { clipPath: "inset(0 100% 0 0)", opacity: 0 }],
      { duration: SHRINK_MS, easing: EASE_IN_OUT, fill: "forwards" }
    );
    const done = () => el.remove();
    anim.finished.then(done, done);
  });
}

/* --- Drag to reorder -------------------------------------------------------
   A press that moves past 4px picks the pill up. It follows the pointer with
   no tween (rule 14: nothing eases while it is held), the others glide aside
   to open its slot, and past either end it rubber-bands. Release drops it
   into the slot (a FLIP from where it is), Escape puts everything back. */
const DRAG_START = 4;
let drag = null;

const rubber = over => 32 * (1 - Math.exp(-over / 48));   // diminishing pull past the ends

function onPointerDown(e) {
  if (e.button !== 0 || e.pointerType === "touch" || drag) return;
  const tabEl = e.target.closest(".tab");
  if (!tabEl || tabEl.classList.contains("tab--editing") || e.target.closest(".tab-more")) return;
  if (getTabs().length < 2) return;
  drag = { el: tabEl, from: Number(tabEl.dataset.index), to: Number(tabEl.dataset.index), startX: e.clientX, scroll0: viewportEl.scrollLeft, live: false, pointerId: e.pointerId };
  window.addEventListener("pointermove", onDragMove);
  window.addEventListener("pointerup", onDragEnd);
  window.addEventListener("pointercancel", onDragCancel);
  window.addEventListener("keydown", onDragKey, true);
}

function dragCleanupListeners() {
  window.removeEventListener("pointermove", onDragMove);
  window.removeEventListener("pointerup", onDragEnd);
  window.removeEventListener("pointercancel", onDragCancel);
  window.removeEventListener("keydown", onDragKey, true);
}

function onDragMove(e) {
  if (!drag) return;
  const rawDx = e.clientX - drag.startX + (viewportEl.scrollLeft - drag.scroll0);
  if (!drag.live) {
    if (Math.abs(rawDx) < DRAG_START) return;
    closeMenu(true);
    drag.live = true;
    // Layout positions (offsetLeft), which ignore the transforms set below.
    drag.slots = pillEls().map(el => ({ left: el.offsetLeft, width: el.offsetWidth }));
    drag.gap = barGap();
    drag.el.classList.add("tab--dragging");
    tabBarEl.classList.add("tab-bar--dragging");
    try { drag.el.setPointerCapture(drag.pointerId); } catch { /* the pointer is already gone */ }
  }
  const { slots, from, gap } = drag;
  const me = slots[from];
  const minDx = slots[0].left - me.left;
  const maxDx = slots[slots.length - 1].left + slots[slots.length - 1].width - (me.left + me.width);
  const clamped = Math.min(Math.max(rawDx, minDx), maxDx);
  const over = rawDx < minDx ? rawDx - minDx : rawDx > maxDx ? rawDx - maxDx : 0;
  const shown = clamped + Math.sign(over) * rubber(Math.abs(over));
  drag.el.style.transform = `translateX(${shown}px)`;

  // The slot is the number of other pills whose middle the dragged one's
  // middle has passed.
  const centre = me.left + me.width / 2 + clamped;
  let to = 0;
  slots.forEach((s, j) => { if (j !== from && s.left + s.width / 2 < centre) to++; });
  drag.to = to;
  pillEls().forEach((el, j) => {
    if (j === from) return;
    let shift = 0;
    if (from < to && j > from && j <= to) shift = -(me.width + gap);
    else if (to < from && j >= to && j < from) shift = me.width + gap;
    el.classList.add("tab--glide");
    el.style.transform = shift ? `translateX(${shift}px)` : "";
  });
}

function endDragVisuals() {
  dragCleanupListeners();
  tabBarEl.classList.remove("tab-bar--dragging");
  const d = drag;
  drag = null;
  return d;
}

// Everything goes back where it was, gliding.
function settleDrag(d) {
  const els = pillEls();
  els.forEach(el => {
    el.classList.add("tab--glide");
    el.classList.remove("tab--dragging");
    el.style.transform = "";
  });
  setTimeout(() => els.forEach(el => el.classList.remove("tab--glide")), 260);
}

function onDragEnd() {
  const d = drag;
  if (!d) return;
  if (!d.live) { endDragVisuals(); return; }
  endDragVisuals();
  // The click that follows the release must not switch to the dropped pill.
  const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };
  document.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => document.removeEventListener("click", swallow, true), 0);

  if (d.to === d.from) { settleDrag(d); return; }
  // Measure with the drag transforms still on, so the FLIP starts from where
  // each pill is now, then rebuild in the new order.
  const prev = rectsById();
  pillEls().forEach(el => { el.style.transform = ""; el.classList.remove("tab--glide", "tab--dragging"); });
  if (moveTab(d.from, d.to)) renderTabBar({ type: "move", prev });
}

function onDragCancel() {
  const d = drag;
  if (!d) return;
  endDragVisuals();
  if (d.live) settleDrag(d);
}

function onDragKey(e) {
  if (e.key !== "Escape" || !drag) return;
  e.preventDefault();
  e.stopPropagation();
  const live = drag.live;
  const d = endDragVisuals();
  if (live) {
    const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };
    document.addEventListener("click", swallow, { capture: true, once: true });
    setTimeout(() => document.removeEventListener("click", swallow, true), 0);
    settleDrag(d);
  }
}

/* --- The ⋯ menu ------------------------------------------------------------
   Lives on <body> (the scroller clips anything that overflows it) and opens
   from its trigger: it scales from 0.95 about the ⋯ in 200ms and leaves 20%
   quicker, in 160ms. Rows rise in 30ms apart. */
let menu = null;   // { el, tabEl, off }

function closeMenu(returnFocus) {
  if (!menu) return;
  const m = menu;
  menu = null;
  m.off();
  m.tabEl.classList.remove("tab--menu-open");
  const trigger = m.tabEl.querySelector(".tab-more");
  trigger?.setAttribute("aria-expanded", "false");
  m.el.classList.remove("open");
  setTimeout(() => m.el.remove(), 170);
  if (returnFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
}

async function deletePage(index) {
  const tab = getTabs()[index];
  if (!tab || getTabs().length <= 1) return;
  const count = tabElementCount(index);
  if (count > 0) {
    const ok = await confirmDialog({
      title: t("tabs.deleteTitle"),
      message: t("tabs.deleteMessage", { name: tab.name, n: count }),
      confirmLabel: t("tabs.menu.delete"),
      danger: true
    });
    if (!ok) return;
  }
  // The list can't change while the modal is up, but check anyway.
  if (getTabs()[index] !== tab) return;
  const swapped = removeTab(index);
  renderTabBar({ type: "remove" });
  if (swapped) refreshUI();
}

function duplicatePage(index) {
  if (!duplicateTab(index)) return;
  const at = getActiveTabIndex();
  renderTabBar({ type: "new", index: at });
  refreshUI();
}

function openMenu(tabEl, index, viaKeyboard) {
  closeMenu(false);
  const tabs = getTabs();
  const el = document.createElement("div");
  el.className = "tab-menu";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", t("tabs.more"));

  const items = [
    { icon: "pencil", label: t("tabs.menu.rename"), run: () => startRename(tabEl, tabEl.querySelector(".tab-label"), index) },
    { icon: "copy", label: t("tabs.menu.duplicate"), disabled: tabs.length >= MAX_TABS, run: () => duplicatePage(index) },
    { icon: "close", label: t("tabs.menu.delete"), danger: true, disabled: tabs.length <= 1, run: () => deletePage(index) }
  ];
  const buttons = items.map((item, i) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "tab-menu-item" + (item.danger ? " tab-menu-item--danger" : "");
    btn.setAttribute("role", "menuitem");
    btn.disabled = !!item.disabled;
    btn.style.setProperty("--i", String(i));
    btn.innerHTML = icon(item.icon);
    const text = document.createElement("span");
    text.textContent = item.label;
    btn.appendChild(text);
    btn.addEventListener("click", () => { closeMenu(false); item.run(); });
    el.appendChild(btn);
    return btn;
  });
  document.body.appendChild(el);

  const trig = tabEl.querySelector(".tab-more").getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = Math.min(Math.max(trig.right - w, 8), window.innerWidth - w - 8);
  let top = trig.bottom + 6;
  const above = top + h > window.innerHeight - 8;
  if (above) top = Math.max(8, trig.top - 6 - h);
  el.style.left = left + "px";
  el.style.top = top + "px";
  // Opens from the ⋯: the scale's origin is the trigger's centre.
  el.style.transformOrigin = `${trig.left + trig.width / 2 - left}px ${above ? h : 0}px`;

  tabEl.classList.add("tab--menu-open");
  tabEl.querySelector(".tab-more").setAttribute("aria-expanded", "true");

  const onDown = e => { if (!el.contains(e.target) && !e.target.closest(".tab-more")) closeMenu(false); };
  const onKey = e => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeMenu(true); return; }
    if (e.key === "Tab") { closeMenu(false); return; }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const enabled = buttons.filter(b => !b.disabled);
    if (!enabled.length) return;
    const at = enabled.indexOf(document.activeElement);
    const next = e.key === "ArrowDown" ? (at + 1) % enabled.length : (at - 1 + enabled.length) % enabled.length;
    enabled[at < 0 && e.key === "ArrowUp" ? enabled.length - 1 : next].focus();
  };
  const onAway = () => closeMenu(false);
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onAway);
  window.addEventListener("blur", onAway);
  viewportEl.addEventListener("scroll", onAway, { passive: true });
  menu = {
    el,
    tabEl,
    off() {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onAway);
      window.removeEventListener("blur", onAway);
      viewportEl.removeEventListener("scroll", onAway);
    }
  };

  void el.offsetWidth;   // commit the closed state so the open one transitions
  el.classList.add("open");
  if (viaKeyboard) buttons.find(b => !b.disabled)?.focus();
}

/* The pills live in the stage head, the header row of the stage card (index.html),
   above the sheet and independent of its size, so a page switch doesn't move them.
   In the stacked layout the sheet scrolls away under the panels, so the whole head is
   lifted out of the card to be the page's sticky top row (style.css, max-width: 900px);
   there its ⋯ holds undo / redo and Project. It is one node that is moved, not
   duplicated, so its listeners and ResizeObserver come along. */
function placeStrip() {
  const head = document.getElementById("stage-head");
  const main = document.querySelector(".main");
  const app = document.querySelector(".app");

  const stacked = stackedQuery();
  const place = () => {
    if (stacked.matches) document.body.insertBefore(head, app);
    else main.prepend(head);
    setMoreOpen(false);
    updateScrollAffordances();
    scrollActiveIntoView();
  };
  place();
  stacked.addEventListener("change", place);
  bindMore(head);
}

/* Stacked only: the ⋯ opens the head's second group (undo / redo, Project). A click
   outside or Esc closes it; picking something in it leaves it open, since Project
   opens a menu of its own. */
let headEl = null;

function setMoreOpen(open) {
  if (!headEl) return;
  headEl.classList.toggle("more-open", open);
  document.getElementById("stage-more")?.setAttribute("aria-expanded", String(open));
}

function bindMore(head) {
  headEl = head;
  const button = document.getElementById("stage-more");
  if (!button) return;
  button.addEventListener("click", () => setMoreOpen(!head.classList.contains("more-open")));
  document.addEventListener("pointerdown", e => {
    if (head.classList.contains("more-open") && !head.contains(e.target)) setMoreOpen(false);
  });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented || !head.classList.contains("more-open")) return;
    if (document.querySelector(".project-menu.open")) return;   // that menu's own Esc goes first
    e.preventDefault();
    setMoreOpen(false);
    button.focus();
  });
}

/* Scrolls the minimum distance to reveal the active tab. scrollIntoView()
   also scrolls every ancestor, which drags the whole page when stacked.

   Uses rects, not offsetLeft: the tabs' offsetParent is the positioned
   ancestor holding the strip (the stage head), not .tab-bar, so offsetLeft
   would have the wrong origin. */
function scrollActiveIntoView(behavior) {
  const activeEl = tabBarEl.querySelector(".tab--active");
  if (!activeEl) return;

  const pad = 8; // keeps the tab clear of the edge fade
  const view = viewportEl.getBoundingClientRect();
  const tab = activeEl.getBoundingClientRect();

  let delta = 0;
  if (tab.left - pad < view.left) delta = tab.left - pad - view.left;
  else if (tab.right + pad > view.right) delta = tab.right + pad - view.right;
  if (delta === 0) return;

  // Snap through the last `pad` pixels at either end, so revealing the first
  // or last tab leaves no sliver of scroll that keeps an arrow lit.
  const max = viewportEl.scrollWidth - viewportEl.clientWidth;
  let left = viewportEl.scrollLeft + delta;
  if (left < pad) left = 0;
  else if (left > max - pad) left = max;

  viewportEl.scrollTo({ left, behavior: behavior || "auto" });
}

/* Arrows and edge fades both show which side has hidden tabs, so both come
   from the scroll position.

   The arrows are added or removed as a pair, using "would the tabs overflow
   even without the arrows?". One at a time would be a feedback loop: an
   arrow appearing narrows the viewport and changes the overflow that
   showed it. At the ends the spare arrow is dimmed, not removed, so the
   strip doesn't change width while scrolling. */
function updateScrollAffordances() {
  if (!viewportEl) return;

  const arrowsShown = !scrollBtnEls[0].hidden;
  const arrowsWidth = arrowsShown
    ? scrollBtnEls.reduce((sum, btn) => sum + btn.getBoundingClientRect().width + 6, 0)
    : 0;
  const needsArrows = tabBarEl.scrollWidth > viewportEl.clientWidth + arrowsWidth + 1;
  scrollBtnEls.forEach(btn => { btn.hidden = !needsArrows; });

  const max = viewportEl.scrollWidth - viewportEl.clientWidth;
  // 1px of slack: fractional widths mean scrollLeft rarely hits 0 or max.
  const canPrev = viewportEl.scrollLeft > 1;
  const canNext = viewportEl.scrollLeft < max - 1;

  viewportEl.classList.toggle("can-scroll-prev", canPrev);
  viewportEl.classList.toggle("can-scroll-next", canNext);

  scrollBtnEls.forEach(btn => {
    btn.disabled = btn.dataset.dir === "prev" ? !canPrev : !canNext;
  });
}

// Focus lives on the label inside the pill (see buildPill).
function focusTab(tabEl) {
  tabEl?.firstChild.focus();
}

function onTabKeydown(e) {
  const tabEl = e.target.closest(".tab");
  // The ⋯ keeps its own Enter and Space.
  if (!tabEl || e.target.closest(".tab-more")) return;

  const count = getTabs().length;
  const index = Number(tabEl.dataset.index);
  let next = null;

  // Alt+←/→ moves the page itself, not the focus. It is the keyboard way to
  // reorder, and the active page stays active.
  if (e.altKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
    e.preventDefault();
    const to = index + (e.key === "ArrowRight" ? 1 : -1);
    const prev = rectsById();
    if (!moveTab(index, to)) return;
    renderTabBar({ type: "move", prev });
    focusTab(tabBarEl.querySelector(".tab--active"));
    return;
  }
  if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
    e.preventDefault();
    openMenu(tabEl, index, true);
    return;
  }

  if (e.key === "ArrowRight") next = (index + 1) % count;
  else if (e.key === "ArrowLeft") next = (index - 1 + count) % count;
  else if (e.key === "Home") next = 0;
  else if (e.key === "End") next = count - 1;
  else if (e.key === "F2" || e.key === "Enter") {
    e.preventDefault();
    startRename(tabEl, tabEl.querySelector(".tab-label"), index);
    return;
  } else return;

  e.preventDefault();
  if (!switchTab(next)) return;
  renderTabBar();
  refreshUI();
  focusTab(tabBarEl.querySelector(".tab--active"));
  scrollActiveIntoView(scrollBehavior());
}

function startRename(tabEl, label, index) {
  if (tabEl.classList.contains("tab--editing")) return;

  // The label stays as the pill's sizer and the input sits over it, so the
  // pill keeps its shape (a fixed-width input would make it jump). Typing is
  // mirrored into the label, so the pill follows the text.
  const input = document.createElement("input");
  input.type = "text";
  input.className = "tab-rename-input";
  input.value = getTabs()[index].name;
  input.maxLength = MAX_NAME_LENGTH;
  input.setAttribute("aria-label", t("tabs.menu.rename"));
  tabEl.classList.add("tab--editing");
  label.appendChild(input);
  input.focus();
  input.select();

  const mirror = () => {
    label.firstChild.textContent = input.value || "​";  // never collapse to 0 width
    updateScrollAffordances();
    placeIndicator(true);   // the pill follows the text, so does the highlight
  };
  input.addEventListener("input", mirror);

  // Ending the edit restores the pill in place instead of rebuilding the bar.
  // The edit usually ends on a mousedown (blur) on another pill. A rebuild
  // then would replace that pill before mouseup, so the click would never
  // fire and switching would take two clicks.
  let finished = false;   // guards against blur firing during DOM teardown
  const finish = changed => {
    if (finished) return;
    finished = true;
    const tab = getTabs()[index];
    // No renderTabBar() here, so save the session directly.
    if (changed) scheduleSave();
    input.remove();
    label.textContent = tab.name;
    tabEl.classList.remove("tab--editing");
    tabEl.classList.toggle("tab--untitled", !tab.named);
    if (changed) {
      tabEl.classList.add("m-flash");
      tabEl.addEventListener("animationend", () => tabEl.classList.remove("m-flash"), { once: true });
    }
    updateScrollAffordances();
    placeIndicator(true);
  };
  const commit = () => finish(renameTab(index, input.value));
  const cancel = () => { finish(false); focusTab(tabEl); };

  input.addEventListener("blur", commit);
  input.addEventListener("keydown", e => {
    e.stopPropagation();          // the tablist's arrow keys are not for typing
    if (e.key === "Enter") { e.preventDefault(); commit(); focusTab(tabEl); }
    else if (e.key === "Escape") { e.preventDefault(); cancel(); }
  });
  input.addEventListener("click", e => e.stopPropagation());
  input.addEventListener("dblclick", e => e.stopPropagation());
}
