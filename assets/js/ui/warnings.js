import * as state from "../state/state.js";
import { icon } from "./icon.js";
import { leave, reducedMotion } from "./motion.js";
import { t, onLocaleChange } from "../i18n/i18n.js";
import { settleDiagnostics } from "../layout/diagnostics.js";


// Sprite icon per notification type (see the <defs> block in index.html).
const STATUS_ICON = { info: "info", warning: "warning", error: "error" };

// Higher is more serious. The bell takes the colour of the most serious
// notification, so an error never looks like info.
const SEVERITY = { info: 0, warning: 1, error: 2 };

// How long a toast stays on screen before it moves into the bell's panel.
const TIMEOUT_MS = 5000;

// Per-message metadata that state.warnings (a plain array of strings) can't
// hold: its type/color/icon, and whether its toast timeout has elapsed
// (movedToPanel). Keyed by the message text, like the DOM ids below.
const meta = new Map();

// The severity each message last had, kept after its metadata is dropped. A
// page switch swaps state.warnings for the other page's list, so a message
// that left the list and comes back with its page must not be re-typed to
// "warning" (the bell would lose its colour). Messages are few, but the map is
// capped so a long session can't grow it without end.
const lastType = new Map();
const LAST_TYPE_CAP = 200;
function rememberType(msg, type) {
  lastType.delete(msg);
  lastType.set(msg, type);
  if (lastType.size > LAST_TYPE_CAP) lastType.delete(lastType.keys().next().value);
}

// The toast on screen for each message. A Map, not an id derived from the text:
// two texts can hash alike, and a toast still fading out must not be found as
// the one for the same text coming back.
const toastEls = new Map();

// The message a toast element stands for, or undefined.
function msgOf(toast) {
  for (const [msg, el] of toastEls) if (el === toast) return msg;
  return undefined;
}

// Sends the message behind a toast to the panel, as its timeout would.
function sendToPanel(msg) {
  const m = meta.get(msg);
  if (m) clearTimeout(m.timerId);
  moveToPanel(msg);
}

// Moves a message into the panel, where it stays until its caller clears it
// from state.warnings.
function moveToPanel(msg) {
  const m = meta.get(msg);
  if (!m) return;

  m.movedToPanel = true;
}

function startTimeout(msg) {
  return setTimeout(() => {
    moveToPanel(msg);
    renderWarnings();
  }, TIMEOUT_MS);
}

// type: "info" | "warning" | "error". Defaults to "warning".
//
// A persistent condition (e.g. "second row is over the limit") calls this on
// every render while it holds, and clears the message from state.warnings
// when it stops (see syncLayoutDiagnostics below). So the
// same message can recur after it already moved into the panel (true, false,
// true again). The recurrence must bring the toast back, even though the
// string is still in state.warnings from before.
export function addWarning(msg, type = "warning") {
  if (!state.warnings.includes(msg)) {
    state.setWarnings([...state.warnings, msg]);
    meta.set(msg, { type, addedAt: Date.now(), movedToPanel: false, timerId: startTimeout(msg) });
    rememberType(msg, type);
    renderWarnings();
    ringBell();
    return;
  }

  // Already present. If it had moved into the panel, the condition has
  // recurred: bring it back as a toast and restart its countdown.
  const m = meta.get(msg);
  if (m && m.movedToPanel) {
    clearTimeout(m.timerId);
    m.movedToPanel = false;
    m.type = type;
    rememberType(msg, type);
    m.timerId = startTimeout(msg);
    m.addedAt = Date.now();
    renderWarnings();
    ringBell();
  }
}

// Layout conditions already reported, tracked apart from whether their toast
// has timed out into the bell's panel. state.warnings alone can't tell "the
// condition just came back" from "it never went away and the toast timed
// out". Without this, any unrelated re-render (e.g. removing a different KPI)
// would pop the toast back up. With it, a message is only added when the
// condition goes from false to true. Keyed by condition code, not by text: the
// text changes with the language, the code does not. Value: the message the
// condition is currently shown under.
const activeConditions = new Map();

// The texts the layout conditions are shown under right now. They are derived
// state: the next render recomputes them from the layout in the current
// language, so they are never stored with a page (state/tabs.js) and never
// run through a locale converter (a composite text such as "message + Affects:
// band" can't be matched back to one key).
export function layoutWarningTexts() {
  return new Set(activeConditions.values());
}

// Gives a warning a new text without touching its place in the list, its type
// or its toast/panel state. Used when a condition's text changed under it
// (a language switch).
function renameWarning(from, to) {
  if (from === to) return;
  if (state.warnings.includes(to)) {
    // The new text is already there: just drop the old one.
    state.setWarnings(state.warnings.filter(w => w !== from));
    const old = meta.get(from);
    if (old) { clearTimeout(old.timerId); meta.delete(from); }
    return;
  }
  state.setWarnings(state.warnings.map(w => (w === from ? to : w)));
  const m = meta.get(from);
  if (m) {
    meta.delete(from);
    meta.set(to, m);
    const toast = toastEls.get(from);
    if (toast) {
      toastEls.delete(from);
      toastEls.set(to, toast);
      toast.querySelector(".toast-message").textContent = to;
    }
    if (lastType.has(from)) rememberType(to, lastType.get(from));
  }
}

// The one place layout conditions become warnings: renderLayout() calls it
// once per render with the diagnostics its solvers collected (see
// layout/diagnostics.js). It only touches the messages of conditions checked
// in that pass, so export results, user-action refusals and the like are
// left alone.
export function syncLayoutDiagnostics(diag) {
  settleDiagnostics(diag).forEach(({ code, message, severity, active }) => {
    const shownAs = activeConditions.get(code);

    // The condition is shown under another text (the language changed): swap
    // the text in place, so the bell doesn't grow a second copy.
    if (shownAs !== undefined && shownAs !== message && state.warnings.includes(shownAs)) {
      if (active) {
        renameWarning(shownAs, message);
        activeConditions.set(code, message);
        renderWarnings();
        return;
      }
      state.setWarnings(state.warnings.filter(w => w !== shownAs));
      activeConditions.delete(code);
      return;
    }

    // Already handled only if our tracking AND state.warnings both have it.
    // If something else wiped state.warnings (e.g. Reset Layout), the
    // message is added again.
    const trackedActive = shownAs === message && state.warnings.includes(message);

    if (active && !trackedActive) {
      addWarning(message, severity);
      activeConditions.set(code, message);
    } else if (!active) {
      if (state.warnings.includes(message)) {
        state.setWarnings(state.warnings.filter(w => w !== message));
      }
      activeConditions.delete(code);
    }
    // active && trackedActive: already reported and still true. Do nothing.
  });
}

// One swing of the bell each time a toast surfaces, to draw the eye to where
// it will go. Removing and re-adding the class restarts the animation when
// toasts arrive in quick succession.
function ringBell() {
  const bell = document.getElementById("notification-bell");
  if (!bell) return;
  bell.classList.remove("ringing");
  void bell.offsetWidth;
  bell.classList.add("ringing");
}

// A language switch re-keys every warning under its translated text. Each
// keeps its type and toast/panel state. A toast keeps the rest of its
// countdown and is retitled in place, not rebuilt.
onLocaleChange(rawConvert => {
  const now = Date.now();
  const next = new Map();
  const movedToasts = new Map();
  // Layout conditions keep their old text until the next render re-keys them
  // by code (syncLayoutDiagnostics). Everything else converts.
  const layout = layoutWarningTexts();
  const convert = msg => (layout.has(msg) ? msg : rawConvert(msg));
  meta.forEach((m, msg) => {
    const text = convert(msg);
    clearTimeout(m.timerId);
    const toast = toastEls.get(msg);
    if (toast) {
      toastEls.delete(msg);
      movedToasts.set(text, toast);
      toast.querySelector(".toast-message").textContent = text;
      toast.querySelector(".toast-label").textContent = t(`notifications.type.${m.type}`);
    }
    const timerId = m.movedToPanel
      ? null
      : setTimeout(() => { moveToPanel(text); renderWarnings(); }, Math.max(0, TIMEOUT_MS - (now - m.addedAt)));
    next.set(text, { ...m, timerId });
    if (lastType.has(msg)) rememberType(text, lastType.get(msg));
  });
  meta.clear();
  next.forEach((m, text) => meta.set(text, m));
  movedToasts.forEach((toast, text) => toastEls.set(text, toast));
  state.setWarnings(state.warnings.map(convert));
  renderWarnings();
});

// Keeps `meta` in sync with `state.warnings`, the single source of truth for
// which warnings exist (some code sets it directly via state.setWarnings()).
// Called at the top of every renderWarnings() pass.
function syncMeta() {
  // Drop metadata and timers for resolved warnings, so they leave both the
  // toast area and the panel.
  for (const msg of Array.from(meta.keys())) {
    if (!state.warnings.includes(msg)) {
      clearTimeout(meta.get(msg).timerId);
      meta.delete(msg);
    }
  }

  // A warning with no metadata (set via state.setWarnings(), not
  // addWarning()) gets defaults and goes straight to the panel, not a fresh
  // toast with a new timer.
  state.warnings.forEach(msg => {
    if (!meta.has(msg)) {
      meta.set(msg, { type: lastType.get(msg) || "warning", addedAt: Date.now(), movedToPanel: true, timerId: null });
    }
  });
}

// A card like the sub-panels: a round chip tinted by the type, the type as the
// title, the message under it and a round close button. A thin bar at the foot
// runs down over the toast's remaining time, showing it will go to the bell and
// not just vanish. Errors are announced at once (role="alert"); the rest wait
// their turn.
function buildToast(msg, type, addedAt) {
  const toast = document.createElement("div");
  toast.className = `toast toast-${type}`;
  toast.setAttribute("role", type === "error" ? "alert" : "status");
  toast.style.setProperty("--toast-life", `${TIMEOUT_MS}ms`);
  toast.style.setProperty("--toast-elapsed", `${-Math.min(TIMEOUT_MS, Date.now() - addedAt)}ms`);

  toast.innerHTML = `
    <span class="toast-badge">${icon(STATUS_ICON[type] || "warning", "toast-icon")}</span>
    <div class="toast-body">
      <div class="toast-label"></div>
      <div class="toast-message"></div>
    </div>
    <button type="button" class="toast-close">${icon("close", "toast-close-icon")}</button>
    <span class="toast-countdown" aria-hidden="true"></span>
  `;
  toast.querySelector(".toast-label").textContent = t(`notifications.type.${type}`);
  toast.querySelector(".toast-message").textContent = msg;
  const close = toast.querySelector(".toast-close");
  close.title = t("notifications.dismiss");
  close.setAttribute("aria-label", t("notifications.dismiss"));
  // Closing a toast sends it to the bell's panel, as its timeout would.
  close.addEventListener("click", () => {
    const key = msgOf(toast);
    if (key !== undefined) sendToPanel(key);
    renderWarnings();
  });

  return toast;
}

function buildPanelItem(msg, type) {
  const item = document.createElement("div");
  item.className = `notification-item notification-${type}`;

  item.innerHTML = `
    ${icon(STATUS_ICON[type] || "warning", "notification-icon")}
    <div class="notification-message"></div>
  `;
  item.querySelector(".notification-message").textContent = msg;

  return item;
}

// Where the stack ends: a gutter above the window's bottom.
const STACK_GUTTER = 16;
const STACK_GAP = 8;
const GLIDE_MS = 240;

// Where a stack of toasts (newest first, their heights) hangs from `top0` in a window
// `winH` tall: the shift up needed to keep its bottom a gutter above the window's, how
// many toasts fit (the oldest drop first when even the full shift isn't enough), and
// each one's top. Pure, so the layout can be tested without a DOM.
export function stackFit(heights, top0, winH) {
  const cap = winH - STACK_GUTTER;
  const stackH = n => heights.slice(0, n).reduce((a, h) => a + h, 0) + STACK_GAP * Math.max(0, n - 1);
  const room = Math.max(top0 - STACK_GUTTER, 0);   // how far up the stack may go
  let count = heights.length;
  let over = top0 + stackH(count) - cap;
  while (over > room && count > 1) over = top0 + stackH(--count) - cap;
  const shift = 0 - Math.min(Math.max(over, 0), room);   // 0 - x, so no shift is 0, not -0
  const tops = [];
  let y = top0 + shift;
  for (let i = 0; i < count; i++) { tops.push(y); y += heights[i] + STACK_GAP; }
  return { shift, count, tops };
}

// A toast stays until its warning is resolved (gone from state.warnings), it is
// closed, or TIMEOUT_MS passes, when it moves into the bell's panel.
//
// The stack hangs from the bell: the newest toast's top is the bell's top and
// older ones sit below it. When the bottom would pass the window's bottom, the
// whole stack shifts up to fit; if it still doesn't, the oldest move into the
// panel. Reads come first, then the writes, then one read of the new layout;
// the toasts that stay glide to their new places by FLIP (transform, additive,
// so it composes with an entrance still running).
function renderToasts() {
  const container = document.getElementById("toast-container");
  if (!container) return;

  const activeMsgs = state.warnings.filter(msg => !meta.get(msg)?.movedToPanel);
  const activeSet = new Set(activeMsgs);
  const fixed = getComputedStyle(container).position === "fixed";   // stacked layout: pinned to the bottom

  // READ: the stack as it is.
  const box = container.getBoundingClientRect();
  const toasts = Array.from(container.children).filter(el => !el.classList.contains("m-leave"));
  const before = new Map(toasts.map(el => [el, box.top + el.offsetTop]));
  const leaving = toasts.filter(el => !activeSet.has(msgOf(el)));
  const leavingAt = new Map(leaving.map(el => [el, el.offsetTop]));

  // WRITE: leaving toasts keep their place but leave the flow; new ones go on top.
  leaving.forEach(el => {
    el.style.position = "absolute";
    el.style.top = leavingAt.get(el) + "px";
    el.style.left = "0";
    toastEls.delete(msgOf(el));
    leave(el, () => el.remove());
  });
  activeMsgs.forEach(msg => {
    if (toastEls.has(msg)) return;
    const m = meta.get(msg);
    const toast = buildToast(msg, m?.type || "warning", m?.addedAt ?? Date.now());
    toastEls.set(msg, toast);
    container.prepend(toast);
  });
  container.style.top = fixed ? "" : "0px";

  // READ: the new layout. The live toasts are everything not leaving, in DOM order (newest first).
  const live = Array.from(container.children).filter(el => !el.classList.contains("m-leave"));
  if (!live.length) return;
  const top0 = container.getBoundingClientRect().top;
  const heights = live.map(el => el.offsetHeight);

  // The shift, and the oldest toasts that still don't fit.
  let shift = 0;
  if (!fixed) {
    const fit = stackFit(heights, top0, window.innerHeight);
    const n = fit.count;
    shift = fit.shift;
    // Past the room there is, the oldest go to the panel, where they stay until resolved.
    let sent = false;
    for (let k = live.length - 1; k >= n; k--) {
      const el = live[k];
      const key = msgOf(el);
      if (key !== undefined) { sendToPanel(key); toastEls.delete(key); sent = true; }
      el.remove();
    }
    live.length = n;
    container.style.top = shift + "px";
    // Only a message that moved changes what the panel and bell show.
    if (sent) queueMicrotask(renderWarnings);
  }

  // The FLIP: each toast that stays starts where it was and glides home.
  if (reducedMotion()) return;
  let y = top0 + shift;
  live.forEach((el, i) => {
    const was = before.get(el);
    if (was !== undefined) {
      const dy = was - y;
      if (Math.abs(dy) > 0.5) {
        el.animate(
          [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
          { duration: GLIDE_MS, easing: "cubic-bezier(0.77, 0, 0.175, 1)", composite: "add" }
        );
      }
    }
    y += heights[i] + STACK_GAP;
  });
}

// Moves every active toast into the panel at once, so opening the panel
// doesn't show the same notification in both places. Called when the panel
// opens.
function collapseActiveToastsToPanel() {
  let changed = false;
  meta.forEach((m, msg) => {
    if (!m.movedToPanel) {
      clearTimeout(m.timerId);
      moveToPanel(msg);
      changed = true;
    }
  });
  if (changed) renderWarnings();
}

// Whether any warning is showing as an active toast (not yet in the panel).
// Keeps the bell highlighted while something new is on screen.
function hasActiveToast() {
  return state.warnings.some(msg => !meta.get(msg)?.movedToPanel);
}

// The most serious type among the given messages, or null for none.
function topSeverity(msgs) {
  let top = null;
  msgs.forEach(msg => {
    const type = meta.get(msg)?.type || "warning";
    if (top === null || SEVERITY[type] > SEVERITY[top]) top = type;
  });
  return top;
}

// Shows the count badge on the bell, coloured by the most serious
// notification in the panel. While a toast is on screen it also fills the
// bell ("pulse-active") in the colour of the most serious active toast. The
// bell SVG is never modified, only these classes and attributes.
function renderBell() {
  const bell = document.getElementById("notification-bell");
  if (!bell) return;
  const count = state.warnings.length;
  bell.classList.toggle("has-notifications", count > 0);
  bell.classList.toggle("pulse-active", hasActiveToast());

  const active = state.warnings.filter(msg => !meta.get(msg)?.movedToPanel);
  bell.dataset.severity = topSeverity(active) || "info";

  const badge = bell.querySelector(".notification-badge");
  if (badge) {
    // Keep the last count and colour while the badge fades out, so it
    // doesn't blank or turn grey.
    if (count > 0) {
      badge.textContent = count > 9 ? "9+" : String(count);
      badge.dataset.severity = topSeverity(state.warnings);
    }
  }
}

// Rebuilds the notification list in the bell's panel. Unlike the toast area,
// it lists every current warning (toasts and timed-out ones), so nothing is
// lost before it's resolved. Resolved ones leave when the caller clears them
// from state.warnings.
function renderPanel() {
  const list = document.getElementById("notification-list");
  if (!list) return;
  list.innerHTML = "";

  if (state.warnings.length === 0) {
    const empty = document.createElement("div");
    empty.className = "notification-empty";
    empty.textContent = t("notifications.empty");
    list.appendChild(empty);
    return;
  }

  state.warnings.forEach(msg => {
    list.appendChild(buildPanelItem(msg, meta.get(msg)?.type || "warning"));
  });
}

export function renderWarnings() {
  syncMeta();
  renderToasts();
  renderBell();
  renderPanel();
}

// Wires the bell button (toggles the panel) and closes the panel on a click
// outside it. Runs once at module load, since the bell and panel aren't
// rebuilt by renderLayout. The "menu-open" class keeps the bell's hover
// chrome (rounded background) visible while the panel is open.
// The panel hangs from the bell like the toasts do: its top is the bell's top,
// and when its bottom would pass the window's bottom it shifts up to fit.
function fitPanel(panel) {
  panel.style.setProperty("--panel-shift", "0px");
  const top = panel.parentElement.getBoundingClientRect().top;
  const over = top + panel.offsetHeight - (window.innerHeight - STACK_GUTTER);
  const shift = over > 0 ? -Math.min(over, Math.max(top - STACK_GUTTER, 0)) : 0;
  panel.style.setProperty("--panel-shift", shift + "px");
}

function initBell() {
  const bell = document.getElementById("notification-bell");
  const panel = document.getElementById("notification-panel");
  if (!bell || !panel) return;

  bell.addEventListener("animationend", () => bell.classList.remove("ringing"));

  const setOpen = (open) => {
    if (open) fitPanel(panel);
    panel.classList.toggle("open", open);
    bell.classList.toggle("menu-open", open);
    bell.setAttribute("aria-expanded", String(open));
  };

  bell.addEventListener("click", (e) => {
    e.stopPropagation();
    const isOpen = !panel.classList.contains("open");
    setOpen(isOpen);
    if (isOpen) collapseActiveToastsToPanel();
  });

  // Esc closes the panel and hands focus back to the bell. Capture phase, so
  // it goes before the editor's and the shortcuts' Esc, which then stand down.
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || e.defaultPrevented || !panel.classList.contains("open")) return;
    if (document.querySelector("dialog[open]")) return;
    e.preventDefault();
    setOpen(false);
    bell.focus({ preventScroll: true });
  }, true);

  window.addEventListener("resize", () => {
    if (panel.classList.contains("open")) fitPanel(panel);
    renderToasts();
  });

  document.addEventListener("click", (e) => {
    if (!panel.classList.contains("open")) return;
    if (panel.contains(e.target) || bell.contains(e.target)) return;
    setOpen(false);
  });
}

initBell();