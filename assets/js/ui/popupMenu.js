// assets/js/ui/popupMenu.js
//
// A ⋯ menu: the page pill's (ui/tabs.js) and Custom Layout's head. It lives
// on <body> (a scroller would clip it) and opens from its trigger: it scales
// from 0.95 about the trigger in 200ms and leaves 20% quicker, in 160ms. Rows
// rise in 30ms apart (.tab-menu in style.css). Keys are menuController's.
// One menu is open at a time.

import { icon } from "./icon.js";
import { handleMenuKey } from "./menuController.js";

let open = null;   // { el, trigger, off, onClose }

/** Closes the open menu, if any; focus goes back to its trigger if asked. */
export function closePopupMenu(returnFocus) {
  if (!open) return;
  const m = open;
  open = null;
  m.off();
  m.trigger.setAttribute("aria-expanded", "false");
  m.el.classList.remove("open");
  setTimeout(() => m.el.remove(), 170);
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

  const trig = trigger.getBoundingClientRect();
  const w = el.offsetWidth;
  const h = el.offsetHeight;
  const left = Math.min(Math.max(trig.right - w, 8), window.innerWidth - w - 8);
  let top = trig.bottom + 6;
  const above = top + h > window.innerHeight - 8;
  if (above) top = Math.max(8, trig.top - 6 - h);
  el.style.left = left + "px";
  el.style.top = top + "px";
  // Opens from the trigger: the scale's origin is its centre.
  el.style.transformOrigin = `${trig.left + trig.width / 2 - left}px ${above ? h : 0}px`;
  trigger.setAttribute("aria-expanded", "true");

  const onDown = e => { if (!el.contains(e.target) && !trigger.contains(e.target)) closePopupMenu(false); };
  const onKey = e => { handleMenuKey(e, { items: () => buttons, close: closePopupMenu, stop: true }); };
  const onAway = () => closePopupMenu(false);
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", onAway);
  window.addEventListener("blur", onAway);
  scroller?.addEventListener("scroll", onAway, { passive: true });
  open = {
    el,
    trigger,
    onClose,
    off() {
      document.removeEventListener("pointerdown", onDown, true);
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
