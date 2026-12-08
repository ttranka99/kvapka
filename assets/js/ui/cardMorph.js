// assets/js/ui/cardMorph.js
//
// The floating card's own motion, shared by Studio's card (ui/leftPanel.js)
// and a section's card (ui/sectionFrame.js), so both move the same way:
//
//   swap    the content changes (another card, another selection): the card
//           eases between two measured boxes while the old pane, kept at its
//           own width so it doesn't rewrap, fades out and blurs a little, and
//           the new rows fade in and rise over it.
//   change  rows of the open card show or hide: the card eases from its old
//           height to the new one; rows that appeared fade in and rise, rows
//           the change hid fade out first (ui/rowExit.js).
//
// The card's size is animated with the Web Animations API: it eases to its
// new size and wobbles once as it lands (resizeTiming); rows on --slow,
// --ease-out, 30ms apart.

import { reducedMotion, leave, wobbleEase, overshoot } from "./motion.js";
import { exitRows } from "./rowExit.js";

const ROW_STEP_MS = 30;     // stagger between rows entering
const ROW_CAP = 8;          // rows past this one enter together

/** The delay of row `index` in a staggered entrance (rows past the cap enter together). */
export const staggerDelay = (index, step = ROW_STEP_MS, cap = ROW_CAP) => Math.min(Math.max(index, 0), cap) * step;

export function tokenMs(token) {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(token).trim();
  const ms = raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
  return Number.isFinite(ms) ? ms : 0;
}

export const easeToken = (token, fallback) => getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;

/** The card's own size move: a large surface, so the panel curve. */
export function motionTiming() {
  return { duration: tokenMs("--slow") || 240, easing: easeToken("--ease-panel", "ease-out") };
}

/** The card's resize: it eases to its new size and wobbles once as it lands,
 *  at most CARD_CAP px past it (motion.js wobbleEase), so a long change never
 *  flings and the camera following it moves almost monotonically. */
const RESIZE_MS = 380;
const CARD_CAP = 12;
export function resizeTiming(from, to) {
  return { duration: RESIZE_MS, easing: wobbleEase(overshoot(Math.abs(to - from), CARD_CAP)) };
}

/** Rows fade in and rise 8px, 30ms apart, from `baseDelay` (ease-out). */
export function enterEls(rows, baseDelay) {
  const easing = easeToken("--ease-out", "ease-out");
  return rows.map((row, i) => row.animate(
    [{ opacity: 0, transform: "translateY(8px)" }, { opacity: 1, transform: "none" }],
    { duration: tokenMs("--slow") || 240, delay: baseDelay + staggerDelay(i), easing, fill: "backwards" },
  ));
}

const DEFAULT_PROBE = card => [...card.querySelectorAll(".sel-group, .sel-row, .field-note, .lp-pane button")];

/**
 * The motion of one `card`. Options:
 *   rows(pane)     a pane's rows, as a staggered entrance sees them (default: its children)
 *   probe(card)    the rows a change() may show or hide
 *   canAnimate()   false: everything is applied at once
 *   easeHeight()   false: change() keeps the card's height (the ≤900px sheet)
 *   onStart(box)   the card's own size starts moving toward `box` (its final
 *                  rect, null when it closes): Studio's camera aims there once
 *   onEnd()        the card's size settled or was cut short
 */
export function createCardMorph(card, {
  rows = pane => [...pane.children],
  probe = DEFAULT_PROBE,
  canAnimate = () => !reducedMotion() && typeof card.animate === "function",
  easeHeight = () => true,
  onStart = () => {},
  onEnd = () => {}
} = {}) {
  let anims = [];
  let endExit = null;   // the exit of rows a change() hid: ended cleanly by stop()

  function clean() {
    card.classList.remove("is-morphing", "is-folding");
    card.style.transformOrigin = "";
    card.querySelectorAll(".lp-pane.is-leaving").forEach(p => { p.classList.remove("is-leaving"); p.style.width = ""; });
  }

  /** Ends whatever runs, at its end state. */
  function stop() {
    endExit?.();
    endExit = null;
    // A morph cut short: whoever cut it reports the card's new place.
    onEnd(false);
    anims.forEach(a => { try { a.cancel(); } catch { /* already gone */ } });
    anims = [];
    clean();
  }

  /**
   * Runs the card's own animations (`list`: its size or scale) and the
   * content's (`extras`: rows, fades). `done` runs when all have ended, then
   * the fills (a close holds its last frame) are dropped. `target` is the
   * card's final box (null: it closes), measured before `list` started.
   */
  function settle(list, done, extras = [], target) {
    const all = [...list, ...extras];
    anims = all;
    card.classList.add("is-morphing");
    if (list.length) onStart(target);
    const ended = group => Promise.allSettled(group.map(a => a.finished));
    if (list.length) ended(list).then(() => { if (anims === all) onEnd(true); });
    ended(all).then(() => {
      // A newer morph took over: it owns the cleanup.
      if (anims !== all) return;
      anims = [];
      done?.();
      all.forEach(a => { try { a.cancel(); } catch { /* already gone */ } });
      clean();
      onEnd(true);
    });
  }

  const enterRows = (pane, baseDelay) => enterEls(pane ? rows(pane).filter(r => r && r.getClientRects().length > 0) : [], baseDelay);

  /**
   * The open card's content was swapped: it was `from` (a rect, measured
   * before anything changed) showing `outgoing` (its width `outgoingWidth`),
   * and shows `incoming` now. The caller has already stopped the morph and
   * swapped the content.
   */
  function swapFrom({ from, outgoing, outgoingWidth, incoming, head }) {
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
    // Width and height each wobble by their own change.
    if (Math.abs(to.width - from.width) >= 1) {
      size.push(card.animate([{ width: `${from.width}px` }, { width: `${to.width}px` }], resizeTiming(from.width, to.width)));
    }
    if (Math.abs(to.height - from.height) >= 1) {
      size.push(card.animate([{ height: `${from.height}px` }, { height: `${to.height}px` }], resizeTiming(from.height, to.height)));
    }
    if (swapped) {
      extras.push(outgoing.animate([{ opacity: 1, filter: "blur(0px)" }, { opacity: 0, filter: "blur(4px)" }],
        { duration: 120, easing: "ease-in", fill: "forwards" }));
    }
    if (head) extras.push(head.animate([{ opacity: 0 }, { opacity: 1 }], { duration: timing.duration * 0.6, fill: "backwards" }));
    extras.push(...enterRows(incoming, 60));
    settle(size, null, extras, to);
  }

  /**
   * Swaps the content in one go: `mutate()` puts the new content in and
   * returns its pane (an .lp-pane: the old one is the card's .lp-pane.is-active).
   */
  function swap(mutate, { head = null } = {}) {
    const from = card.getBoundingClientRect();
    const outgoing = card.querySelector(".lp-pane.is-active");
    const outgoingWidth = outgoing ? outgoing.offsetWidth : 0;
    stop();
    const incoming = mutate();
    if (!canAnimate() || from.width === 0) return;
    swapFrom({ from, outgoing, outgoingWidth, incoming, head });
  }

  /**
   * Runs `mutate` (it shows or hides rows of the open card) and eases the card
   * from its old height to the new one; rows that appeared fade in and rise.
   * Nothing animates under reduced motion, or when the height and the visible
   * rows are the same afterwards. Rows the change hid fade out first (they stay
   * shown until the exit ends, then are hidden again).
   */
  function change(mutate) {
    if (!canAnimate()) { mutate(); return; }
    stop();
    const visible = els => new Set(els.filter(el => el.getClientRects().length > 0));
    const all = probe(card);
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
    if (easeHeight() && Math.abs(to.height - from.height) >= 1) {
      const frames = [{ height: `${from.height}px` }, { height: `${to.height}px` }];
      size.push(card.animate(frames, { ...resizeTiming(from.height, to.height), delay: exitMs / 2, fill: "backwards" }));
    }
    const extras = enterEls(appeared, exitMs);
    if (leaving.length) endExit = exitRows(leaving, leave, () => { endExit = null; });
    if (size.length || extras.length) settle(size, null, extras, to);
  }

  return {
    swap, swapFrom, change, settle, stop, enterRows,
    /** Whether something of the card is moving. */
    get busy() { return anims.length > 0; }
  };
}
