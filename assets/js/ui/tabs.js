import { getTabs, getActiveTabIndex, switchTab, addTab, removeTab, renameTab, moveTab, duplicateTab, tabElementCount, MAX_TABS, MAX_NAME_LENGTH } from "../state/tabs.js";
import { icon } from "./icon.js";
import { reducedMotion } from "./motion.js";
import { confirmDialog } from "./dialog.js";
import { t } from "../i18n/i18n.js";
import { scheduleSave } from "../state/persist.js";

let tabBarEl;
let viewportEl;
let addBtnEl;
let scrollBtnEls;
let refreshUI;
let indicatorEl;             // the one sliding highlight behind the active pill (rule 20)
let builtSignature = null;   // the tab list the bar was last built from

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

const signatureOf = tabs => JSON.stringify(tabs.map(tab => [tab.name, tab.named]));

const pillEls = () => Array.from(tabBarEl.querySelectorAll(".tab"));
const barGap = () => parseFloat(getComputedStyle(tabBarEl).columnGap) || 6;
const EASE_IN_OUT = "cubic-bezier(0.77, 0, 0.175, 1)";
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";

/* The highlight goes where the active pill is. offsetLeft is relative to
   .tab-bar (it is the positioned ancestor), so the bar's own scroll doesn't
   matter. A transform for the slide, so only the width is a layout property
   and it belongs to an absolutely placed node. `instant` skips the slide
   (first paint, a rename's typing, a rebuild with nothing to glide from). */
function placeIndicator(instant) {
  if (!indicatorEl) return;
  const activeEl = tabBarEl.querySelector(".tab--active");
  if (!activeEl || !activeEl.offsetWidth) {
    indicatorEl.style.opacity = "0";
    return;
  }
  const jump = instant || reducedMotion() || indicatorEl.style.opacity === "0" || indicatorEl.style.opacity === "";
  indicatorEl.classList.toggle("tab-indicator--instant", jump);
  indicatorEl.style.opacity = "1";
  indicatorEl.style.top = activeEl.offsetTop + "px";
  indicatorEl.style.height = activeEl.offsetHeight + "px";
  indicatorEl.style.width = activeEl.offsetWidth + "px";
  indicatorEl.style.transform = `translateX(${activeEl.offsetLeft}px)`;
}

/* A new pill grows out of the + (it is the next thing in the row, so the
   + glides along as the width opens). Width, not scale, so the others make
   room. Clipped while it runs, so the label doesn't spill. */
function growPill(el) {
  if (reducedMotion()) return;
  const gap = barGap();
  const width = el.offsetWidth;
  el.style.overflow = "hidden";
  el.style.transformOrigin = "right center";
  const anim = el.animate(
    [
      { width: "0px", paddingLeft: "0px", paddingRight: "0px", marginRight: `-${gap}px`, opacity: 0, transform: "scale(0.9)" },
      { width: width + "px", marginRight: "0px", opacity: 1, transform: "none" }
    ],
    { duration: 220, easing: EASE_OUT }
  );
  const done = () => { el.style.overflow = ""; el.style.transformOrigin = ""; };
  anim.finished.then(done, done);
}

/* The way out: 20% quicker than the way in (176 vs 220ms), shrinking toward
   its neighbour while the rest of the row closes the gap with it. `done`
   changes the state and rebuilds, so it runs exactly once, last. */
function collapsePill(el, done) {
  if (!el || reducedMotion()) { done(); return; }
  const gap = barGap();
  el.style.overflow = "hidden";
  el.style.pointerEvents = "none";
  const anim = el.animate(
    [
      { width: el.offsetWidth + "px", marginRight: "0px", opacity: 1 },
      { width: "0px", paddingLeft: "0px", paddingRight: "0px", marginRight: `-${gap}px`, opacity: 0 }
    ],
    { duration: 176, easing: EASE_IN_OUT, fill: "forwards" }
  );
  anim.finished.then(done, done);
}

/* FLIP for a reorder: `prev` is every pill's rect by tab id, measured before
   the rebuild. The new pills start where the old ones were and glide home. */
function glideFrom(prev) {
  if (!prev || reducedMotion()) return;
  const tabs = getTabs();
  pillEls().forEach((el, i) => {
    const before = prev.get(tabs[i].id);
    if (!before) return;
    const dx = before.left - el.getBoundingClientRect().left;
    if (Math.abs(dx) < 0.5) return;
    el.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: 240, easing: EASE_IN_OUT });
  });
}

const rectsById = () => {
  const tabs = getTabs();
  return new Map(pillEls().map((el, i) => [tabs[i].id, el.getBoundingClientRect()]));
};

export function renderTabBar(animate) {
  const tabs = getTabs();
  const active = getActiveTabIndex();
  // Closing a page that isn't open re-renders only this bar, not the canvas.
  scheduleSave();

  // Switching pages only changes which pill is lit, so keep the pills and
  // patch their state. That lets the pill's colour transition play (motion.js
  // R4) and the highlight slide. The signature covers everything the build
  // below derives from the list: while it matches, every pill and closure
  // `index` is still right.
  const signature = signatureOf(tabs);
  if (!animate && signature === builtSignature && !tabBarEl.querySelector(".tab--editing")) {
    pillEls().forEach((tabEl, index) => {
      const isActive = index === active;
      tabEl.classList.toggle("tab--active", isActive);
      tabEl.setAttribute("aria-selected", String(isActive));
      tabEl.tabIndex = isActive ? 0 : -1;
    });
    placeIndicator();
    scrollActiveIntoView();
    updateScrollAffordances();
    return;
  }

  // scrollLeft is lost with the DOM, so carry it over by hand. Otherwise a
  // rename would jump the strip back to the start.
  const savedScroll = viewportEl ? viewportEl.scrollLeft : 0;

  tabBarEl.innerHTML = "";
  tabBarEl.appendChild(indicatorEl);
  builtSignature = signature;

  tabs.forEach((tab, index) => {
    const tabEl = document.createElement("div");
    tabEl.className = "tab" + (index === active ? " tab--active" : "") + (tab.named ? "" : " tab--untitled");
    tabEl.setAttribute("role", "tab");
    tabEl.setAttribute("aria-selected", String(index === active));
    // Roving tabindex: one stop for the whole tablist, arrows move within it.
    tabEl.tabIndex = index === active ? 0 : -1;
    tabEl.dataset.index = String(index);

    const label = document.createElement("span");
    label.className = "tab-label";
    label.textContent = tab.name;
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

    tabEl.addEventListener("click", () => {
      if (switchTab(Number(tabEl.dataset.index))) { renderTabBar(); refreshUI(); }
    });
    tabEl.addEventListener("dblclick", () => startRename(tabEl, label, Number(tabEl.dataset.index)));
    tabEl.addEventListener("contextmenu", e => {
      e.preventDefault();
      openMenu(tabEl, Number(tabEl.dataset.index), false);
    });
    tabBarEl.appendChild(tabEl);
  });

  addBtnEl.disabled = tabs.length >= MAX_TABS;

  viewportEl.scrollLeft = savedScroll;
  placeIndicator(!animate);
  if (animate?.type === "new") growPill(pillEls()[animate.index]);
  if (animate?.type === "move") glideFrom(animate.prev);
  scrollActiveIntoView();
  updateScrollAffordances();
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
  collapsePill(pillEls()[index], () => {
    const swapped = removeTab(index);
    renderTabBar();
    if (swapped) refreshUI();
  });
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

  const stacked = window.matchMedia("(max-width: 900px)");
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

function onTabKeydown(e) {
  const tabEl = e.target.closest(".tab");
  if (!tabEl) return;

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
    tabBarEl.querySelector(".tab--active")?.focus();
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
  const focused = tabBarEl.querySelector(".tab--active");
  if (focused) focused.focus();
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
    builtSignature = signatureOf(getTabs());
    if (changed) {
      tabEl.classList.add("m-flash");
      tabEl.addEventListener("animationend", () => tabEl.classList.remove("m-flash"), { once: true });
    }
    updateScrollAffordances();
    placeIndicator(true);
  };
  const commit = () => finish(renameTab(index, input.value));
  const cancel = () => { finish(false); tabEl.focus(); };

  input.addEventListener("blur", commit);
  input.addEventListener("keydown", e => {
    e.stopPropagation();          // the tablist's arrow keys are not for typing
    if (e.key === "Enter") { e.preventDefault(); commit(); tabEl.focus(); }
    else if (e.key === "Escape") { e.preventDefault(); cancel(); }
  });
  input.addEventListener("click", e => e.stopPropagation());
  input.addEventListener("dblclick", e => e.stopPropagation());
}
