// assets/js/ui/popupMenu.js
//
// A ⋯ menu: the page pill's (ui/tabs.js) and Custom Layout's head. It is a
// native popover="auto" on <body>: the top layer (no scroller clips it), and
// the browser's light dismiss and Esc close it. placeMenu() puts it under its
// trigger (above when there is no room); it swells out of the trigger and
// leaves quicker (.tab-menu, SELECT MENUS in style.css), rows rising 30ms
// apart. Arrow keys are menuController's. One menu is open at a time.

import { icon } from "./icon.js";
import { handleMenuKey } from "./menuController.js";

let open = null;   // { el, trigger, off, onClose }

/**
 * Shows popover `el` from `trigger` and places it under it, right edges
 * aligned (above when there is no room below), within the window. Its scale
 * opens from the trigger. The Project menu uses it too.
 */
export function placeMenu(el, trigger) {
  el.showPopover({ source: trigger });   // the trigger stays its invoker: clicking it isn't light dismiss
  const trig = trigger.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = Math.min(Math.max(trig.right - w, 8), window.innerWidth - w - 8);
  let top = trig.bottom + 6;
  const above = top + h > window.innerHeight - 8;
  if (above) top = Math.max(8, trig.top - 6 - h);
  el.style.left = left + "px";
  el.style.top = top + "px";
  el.style.transformOrigin = `${trig.left + trig.width / 2 - left}px ${above ? h : 0}px`;
}

/** Closes the open menu, if any; focus goes back to its trigger if asked.
 *  `byBrowser`: the browser is already hiding it (light dismiss, Esc). */
export function closePopupMenu(returnFocus, byBrowser = false) {
  if (!open) return;
  const m = open;
  open = null;
  m.off();
  m.trigger.setAttribute("aria-expanded", "false");
  m.el.classList.remove("open");
  // The close transition keeps it drawn (display/overlay, allow-discrete).
  if (!byBrowser) m.el.hidePopover();
  // Gone once its close transition has played (none under reduced motion);
  // read a frame later, as a browser close is only now starting.
  requestAnimationFrame(() => {
    Promise.allSettled(m.el.getAnimations().map(a => a.finished)).then(() => m.el.remove());
  });
  if (returnFocus && m.trigger.isConnected) m.trigger.focus({ preventScroll: true });
  m.onClose?.();
}

/** The trigger whose menu is open, or null. */
export const popupMenuTrigger = () => open?.trigger ?? null;

/**
 * Opens a menu under `trigger` (above it when there is no room):
 * items = [{ icon, label, run, danger?, disabled? }]. `scroller` closes it
 * when scrolled; `onClose` runs when it closes.
 */
export function openPopupMenu(trigger, items, { label, viaKeyboard = false, scroller = null, onClose = null } = {}) {
  closePopupMenu(false);
  const el = document.createElement("div");
  el.className = "tab-menu";
  el.popover = "auto";
  el.setAttribute("role", "menu");
  el.setAttribute("aria-label", label);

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
    btn.addEventListener("click", () => { closePopupMenu(false); item.run(); });
    el.appendChild(btn);
    return btn;
  });
  document.body.appendChild(el);
  placeMenu(el, trigger);
  trigger.setAttribute("aria-expanded", "true");
  // The browser closed it (a click outside, Esc): leave in step with it.
  el.addEventListener("beforetoggle", e => { if (e.newState === "closed" && open?.el === el) closePopupMenu(false, true); });

  const onKey = e => { handleMenuKey(e, { items: () => buttons, close: closePopupMenu, stop: true }); };
  const onAway = () => closePopupMenu(false);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onAway);
  window.addEventListener("blur", onAway);
  scroller?.addEventListener("scroll", onAway, { passive: true });
  open = {
    el,
    trigger,
    onClose,
    off() {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("resize", onAway);
      window.removeEventListener("blur", onAway);
      scroller?.removeEventListener("scroll", onAway);
    }
  };

  void el.offsetWidth;   // commit the closed state so the open one transitions
  el.classList.add("open");
  if (viaKeyboard) buttons.find(b => !b.disabled)?.focus();
}
