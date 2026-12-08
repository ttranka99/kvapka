// assets/js/ui/motion.js
//
// The motion system. Tokens and primitives (m-in/m-out, .m-enter/.m-leave,
// .m-reveal, .icon-swap) live in assets/style.css (:root, MOTION). This is
// the JS half: it reads the tokens, plays the exit on nodes about to be
// destroyed, and replays a canvas rebuild as movement.
//
// The rules, in order of precedence:
//
//   R1 Move    — a thing that survives a change glides to its new place.
//   R1a Lineage — a thing born from another (a split chart's halves) glides
//                out of it; a thing absorbed into another glides into it.
//   R2 Enter / leave — a new thing fades in (m-in / .m-reveal); a removed
//                thing fades out first (leave()); a thing revealed from
//                display:none fades in (.m-reveal). Exits are quicker.
//   R3 Swap    — replacing all content (another page or theme) doesn't
//                morph: the new content fades in.
//   R4 Patch, don't rebuild — when only state changed, toggle classes on the
//                existing nodes so their own transitions fire.
//   R5 Never   — drags, hover chrome and the most frequent clicks stay
//                instant. The canvas never eases on a window resize; the
//                chrome does, and the sheet re-fits every frame.
//   R6 One vocabulary — every duration comes from the tokens, JS included.
//   R7 Flash   — a state that was set on a thing that stays put (a lock, a
//                rename, an applied value) gets a soft halo. Releasing a
//                state (unlocking) is quiet. An action refused because of
//                locks flashes the locked things that blocked it.
//
// Nothing here is per element: a new surface picks a rule, not an animation.

const root = document.documentElement;

export const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* A token as ms, for the timeouts that back up animationend / transitionend
   (they don't fire if the node leaves the DOM first, or under some display
   changes). The extra slack keeps the fallback from beating a real end event. */
export function durationMs(token = "--base") {
  const raw = getComputedStyle(root).getPropertyValue(token).trim();
  const ms = raw.endsWith("ms") ? parseFloat(raw) : parseFloat(raw) * 1000;
  return (Number.isFinite(ms) ? ms : 180) + 30;
}

/** The jelly's one-wobble spring on `axis` ("x" or "y", style.css JELLY) as
 *  Web Animations timing, for motion that JS drives (the card's resize, a new
 *  element's pop). */
export function springTiming(axis) {
  const style = getComputedStyle(root);
  const ms = parseFloat(style.getPropertyValue(`--spring-${axis}-ms`));
  return {
    duration: Number.isFinite(ms) ? ms : 500,
    easing: style.getPropertyValue(`--spring-${axis}`).trim() || "ease-out",
  };
}

/* "Glide, then one wobble": the move decelerates past its end to 1 + f at 70%
   of the time, then eases back to 1, with no undershoot and no second bump.
   So the wobble starts as the move lands. `f` is the overshoot as a share of
   the move; overshoot() keeps it to `cap` px on long moves, so small moves
   keep the jelly's full give (23%) and long ones never fling. Curves are
   cached by f. */
const WOBBLE_PEAK = 70;   // % of the time at which the move peaks
const wobbleCurves = new Map();

export const overshoot = (distance, cap) => (distance > 0 ? Math.min(0.23, cap / distance) : 0);

export function wobbleEase(f) {
  const k = Math.round(Math.min(Math.max(f, 0), 0.23) * 100) / 100;
  let curve = wobbleCurves.get(k);
  if (!curve) {
    const pts = [];
    for (let i = 0; i <= 20; i++) {
      const u = i / 20;
      pts.push(`${((1 - (1 - u) ** 3) * (1 + k)).toFixed(4)} ${(u * WOBBLE_PEAK).toFixed(1)}%`);
    }
    for (let i = 1; i <= 10; i++) {
      const u = i / 10;
      pts.push(`${(1 + k - k * u * u * (3 - 2 * u)).toFixed(4)} ${(WOBBLE_PEAK + u * (100 - WOBBLE_PEAK)).toFixed(1)}%`);
    }
    curve = `linear(${pts.join(", ")})`;
    wobbleCurves.set(k, curve);
  }
  return curve;
}

/* The tinted glass buttons' light follows the pointer (style.css TINTED
   GLASS): over one, its light sits under the cursor (--lx/--ly, % of the
   button) and its rim's bright side turns to it (--la). One delegated
   listener, once a frame, for mouse and pen only; leaving clears them and the
   CSS eases the light back to rest. Nothing under reduced motion. */
const LIT = ".glass:not(.action-bar)";   // the bar itself is glass; only its buttons follow the pointer
// A glass pill behind the controls it marks (a switch thumb, the page pill's
// highlight, the strip's marker) takes no pointer: it lights from the control
// over it. Its group is the ancestor that holds it.
const BEHIND = ".glass--behind";
const BEHIND_GROUP = `:has(> ${BEHIND}, > * > ${BEHIND})`;

// The glass under the pointer: the hovered glass itself, or the pill behind it.
function hostOf(e) {
  const own = e.target.closest?.(LIT);
  if (own && !own.matches(BEHIND)) return own;
  const group = e.target.closest?.(BEHIND_GROUP);
  if (!group) return null;
  for (const pill of group.querySelectorAll(BEHIND)) {
    const r = pill.getBoundingClientRect();
    if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) return pill;
  }
  return null;
}

export function initFollowLight() {
  let lit = null;
  let last = null;
  let frame = 0;
  const clear = () => {
    lit?.style.removeProperty("--lx");
    lit?.style.removeProperty("--ly");
    lit?.style.removeProperty("--la");
    lit = null;
  };
  const paint = () => {
    frame = 0;
    const host = reducedMotion() ? null : hostOf(last);
    if (host !== lit) clear();
    if (!host) return;
    lit = host;
    const r = host.getBoundingClientRect();
    const x = (last.clientX - r.left) / r.width;
    const y = (last.clientY - r.top) / r.height;
    host.style.setProperty("--lx", `${(x * 100).toFixed(1)}%`);
    host.style.setProperty("--ly", `${(y * 100).toFixed(1)}%`);
    // The rim's gradient runs away from the cursor, so it starts bright there.
    host.style.setProperty("--la", `${(Math.atan2(x - 0.5, 0.5 - y) * 180 / Math.PI + 180).toFixed(0)}deg`);
  };
  document.addEventListener("pointermove", e => {
    // Nothing lit and no glass (or glass pill's group) under the pointer: no frame to schedule.
    if (e.pointerType === "touch" || (!lit && !e.target.closest?.(`${LIT}, ${BEHIND_GROUP}`))) return;
    last = e;
    if (!frame) frame = requestAnimationFrame(paint);
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", clear);
}

/* Plays the exit on `el`, then calls `done` exactly once (the caller removes
   the node or re-renders there). Under reduced motion the shift/scale tokens
   are zeroed in CSS, so the exit is a plain fade with the same timing. */
export function leave(el, done) {
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    done();
  };
  el.classList.add("m-leave");
  el.addEventListener("animationend", e => { if (e.target === el) finish(); });
  setTimeout(finish, durationMs("--fast"));
}

/* The canvas card of element `id` (state/ids.js), or null. Cards carry
   their element id as data-id; the title bar isn't an element, so it keeps
   its DOM id and answers to the key "title" (a drag's or selection's key). */
export function cardEl(id) {
  if (typeof id !== "string" || !id) return null;
  if (id === "title") return document.getElementById("title-bar");
  return document.querySelector(`#canvas > .canvas-element[data-id="${CSS.escape(id)}"]`);
}

/* R7. The class goes on the node that exists after a render, so flash by
   element id once renderLayout() has returned. */
export function flash(id) {
  flashEl(cardEl(id));
}

/* R7 on a node the caller already holds (a control row, a field). */
export function flashEl(el) {
  if (el) replayClass(el, "m-flash", durationMs("--slower") * 4);   // the halo runs 4× --slower (style.css)
}

/** Plays `className`'s one-shot animation on `el` again from the start (a
 *  quick second call restarts it), and drops the class when it ends, or
 *  after `backstopMs` if animationend never comes. */
export function replayClass(el, className, backstopMs) {
  el.classList.remove(className);
  void el.offsetWidth;
  el.classList.add(className);
  const done = () => {
    el.classList.remove(className);
    el.removeEventListener("animationend", ended);
  };
  const ended = e => { if (e.target === el) done(); };
  el.addEventListener("animationend", ended);
  setTimeout(done, backstopMs);
}

/* R7, for a refusal: point at every locked card that blocked it. */
export function flashAll(ids) {
  ids.forEach(id => id && flash(id));
}

/* ----------------------------------------------------
   Canvas — R1/R2/R3 over a keyed patch.

   renderLayout() reconciles the cards by element id (data-id): survivors
   are patched in place, new ids get new nodes, gone ids lose theirs. The
   caller snapshots every card's visual box before the patch and plays the
   difference after it:
     - a survivor that moved glides: position by a transform (FLIP), size by
       a width/height transition, so its label and glyph never stretch;
     - a new id fades in, or glides out of its lineage source's old box
       (noteLineage, e.g. the second half of a split chart);
     - a gone id stays as a ghost (its old node) and fades out.
   The snapshot reads getBoundingClientRect(), so a glide still running
   continues from where it is instead of jumping.
-----------------------------------------------------*/
const CARD = "#canvas > .canvas-element[data-id], #title-bar";
// The title bar isn't an element, so it has no data-id. Its key can't clash
// with an element id (ids never start with "#").
const cardKey = el => el.dataset.id ?? "#title";

let lineage = {};
let absorbed = {};

/* R1a. `map` is { newId: fromId }: the new card glides out of the old one's
   box. A handler calls it right before it renders; the next play uses it up. */
export function noteLineage(map) {
  lineage = { ...lineage, ...map };
}

/* R1a in reverse. `map` is { goneId: intoId }: the removed card glides into
   the survivor's new box while it fades (a stack that collapsed). Used up by
   the next play, like noteLineage. */
export function noteAbsorb(map) {
  absorbed = { ...absorbed, ...map };
}

export function snapshotCanvas(canvas) {
  const rect = canvas.getBoundingClientRect();
  const items = new Map();
  canvas.querySelectorAll(CARD).forEach(el => {
    const r = el.getBoundingClientRect();
    items.set(cardKey(el), { left: r.left - rect.left, top: r.top - rect.top, width: r.width, height: r.height, el });
  });
  // Seen where they are; now land every glide, so the patch that follows
  // writes onto settled cards (a stale _motionFinal would undo its sizes).
  items.forEach(({ el }) => {
    el._motionFinal = null;
    stopGlide(el);
  });
  return { rect, items };
}

export function playCanvas(canvas, snap, opts) {
  const motion = opts && opts.motion;
  const from = lineage;
  const into = absorbed;
  lineage = {};
  absorbed = {};
  // Whatever happens below, nothing from an earlier glide may keep easing
  // toward a box the patch has since replaced.
  const cards = Array.from(canvas.querySelectorAll(CARD));
  cards.forEach(stopGlide);
  if (motion === false || !snap || reducedMotion()) return;
  // R5: a drag patches every tick, so nothing may ease behind the pointer.
  // The span grip is the exception: it patches once per row it reaches, not
  // per pixel, so each snap glides (the card's height, its neighbours' reflow).
  const body = document.body.classList;
  if (body.contains("is-resizing-chart") && !body.contains("is-span-dragging")) return;
  const rect = canvas.getBoundingClientRect();
  // The sheet was hidden (rail section) or resized (window, another theme's
  // canvas): everything moved, so don't animate card by card.
  if (snap.rect.width === 0 || rect.width === 0) return;
  if (Math.abs(rect.width - snap.rect.width) > 0.5 || Math.abs(rect.height - snap.rect.height) > 0.5) return;

  if (motion === "swap") {
    cards.forEach(el => fadeIn(el));
    return;
  }

  // Measured once for all cards, after stopGlide() cleared the transforms.
  const now = cards.map(el => {
    const r = el.getBoundingClientRect();
    return { left: r.left - rect.left, top: r.top - rect.top, width: r.width, height: r.height };
  });

  const seen = new Set();
  const sources = new Set();
  cards.forEach((el, i) => {
    const key = cardKey(el);
    seen.add(key);
    let was = snap.items.get(key);
    if (!was && from[key] && snap.items.has(from[key])) {
      was = snap.items.get(from[key]);
      sources.add(from[key]);
    }
    if (!was) { fadeIn(el, { pop: true }); return; }
    if (!same(was, now[i])) flip(el, was, now[i]);
  });

  snap.items.forEach((was, key) => {
    // A source another card grew out of has become that card.
    if (seen.has(key) || sources.has(key)) return;
    if (was.el.isConnected) return;
    const target = into[key] && seen.has(into[key]) ? now[cards.findIndex(el => cardKey(el) === into[key])] : null;
    ghost(canvas, was, cleanCard, target);
  });
}

// FLIP: the card already sits at its new box. A transform puts it back where
// it was seen, and its width/height start at the old size; then both glide to
// the new box and wobble once as they land, past it along the way they came
// (wobbleEase, at most CANVAS_CAP px): a card added with + is thrown out of
// its source, a dropped one out of the ghost, a neighbour along its shift.
const CANVAS_CAP = 8;
const GLIDE_MS = 290;

function flip(el, was, now) {
  const final = { width: el.style.width, height: el.style.height };
  el._motionFinal = final;
  el.style.transition = "none";
  const dx = was.left - now.left;
  const dy = was.top - now.top;
  el.style.transform = `translate(${dx}px, ${dy}px)`;
  el.style.width = was.width + "px";
  el.style.height = was.height + "px";
  void el.offsetWidth;
  const reach = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(was.width - now.width), Math.abs(was.height - now.height));
  el.style.transition = "";
  const easing = wobbleEase(overshoot(reach, CANVAS_CAP));
  // The box's length and curve, for .is-moving (style.css) to read.
  el.style.setProperty("--glide", `${GLIDE_MS}ms ${easing}`);
  // The visual drawn in it (visual mode) is laid out at the new size at once:
  // scaled from the old size, it rides the box's glide and wobble instead of
  // snapping. A brief stretch, composited; the card's own label never stretches.
  const frame = el._parts?.visual?.querySelector(":scope > .el-frame");
  if (frame && now.width > 0 && now.height > 0 && (Math.abs(was.width - now.width) >= 0.5 || Math.abs(was.height - now.height) >= 0.5)) {
    el._frameGlide = frame.animate(
      [{ transformOrigin: "0 0", transform: `scale(${was.width / now.width}, ${was.height / now.height})` }, { transformOrigin: "0 0", transform: "none" }],
      { duration: GLIDE_MS, easing });
  }
  el.classList.add("is-moving");
  el.style.transform = "";
  el.style.width = final.width;
  el.style.height = final.height;

  const token = (el._motionToken = {});
  const finish = () => {
    if (el._motionToken !== token) return;
    el._motionToken = null;
    el.classList.remove("is-moving");
    el.style.removeProperty("--glide");
    el._motionFinal = null;
  };
  el.addEventListener("transitionend", e => {
    if (e.target === el && /^(transform|width|height)$/.test(e.propertyName)) finish();
  });
  setTimeout(finish, GLIDE_MS + 60);
}

// Lands a card on its patched box at once.
function stopGlide(el) {
  el._motionToken = null;
  el._frameGlide?.cancel();
  el._frameGlide = null;
  el.classList.remove("is-moving", "m-enter--fade");
  el.style.transform = "";
  el.style.transition = "";
  el.style.removeProperty("--glide");
  if (el._motionFinal) {
    el.style.width = el._motionFinal.width;
    el.style.height = el._motionFinal.height;
    el._motionFinal = null;
  }
}

/* A snapshot of absolutely placed boxes inside `container`, keyed by
   `keyOf` (the Custom Layout preview uses data-key). The canvas has its own
   id-keyed snapshotCanvas above. */
export function snapshotBoxes(container, selector, keyOf = el => el.id) {
  const rect = container.getBoundingClientRect();
  const items = new Map();
  container.querySelectorAll(selector).forEach(el => {
    const r = el.getBoundingClientRect();
    items.set(keyOf(el), {
      left: r.left - rect.left,
      top: r.top - rect.top,
      width: r.width,
      height: r.height,
      el
    });
  });
  return { rect, items };
}

/* R1/R2/R3 for a container of plain boxes with no lineage (the Custom Layout
   preview's regions). `motion` "move" glides survivors, fades newcomers in
   and ghosts removed boxes; "swap" fades everything in. A container that
   changed size (another canvas size or scale) swaps too, since every box
   moved. `clean` strips the caller's chrome from a ghost. Drags pass no
   motion (R5). `timing` ({ duration, easing }) glides on another move's
   length and curve: the container is itself being resized by it (the strip's
   push), so a size change glides instead of swapping. */
export function playBoxes(container, snap, { selector, keyOf = el => el.id, motion, clean, timing } = {}) {
  if (!motion || !snap || reducedMotion()) return;
  const rect = container.getBoundingClientRect();
  if (snap.rect.width === 0 || rect.width === 0) return;

  const boxes = Array.from(container.querySelectorAll(selector));
  const resized = Math.abs(rect.width - snap.rect.width) > 0.5 || Math.abs(rect.height - snap.rect.height) > 0.5;
  if (motion === "swap" || (resized && !timing)) {
    boxes.forEach(el => fadeIn(el));
    return;
  }

  const seen = new Set();
  boxes.forEach(el => {
    const key = keyOf(el);
    seen.add(key);
    const was = snap.items.get(key);
    if (!was) { fadeIn(el); return; }
    const r = el.getBoundingClientRect();
    const now = { left: r.left - rect.left, top: r.top - rect.top, width: r.width, height: r.height };
    if (!same(was, now)) glide(el, was, timing);
  });

  snap.items.forEach((was, key) => {
    if (!seen.has(key)) ghost(container, was, clean);
  });
}

export function settleBoxes(container, selector) {
  container.querySelectorAll(`${selector}.is-ghost`).forEach(el => el.remove());
  container.querySelectorAll(`${selector}.is-moving, ${selector}.m-enter--fade`).forEach(el => {
    el.classList.remove("is-moving", "m-enter--fade");
    if (el._motionFinal) {
      setBox(el, el._motionFinal);
      el._motionFinal = null;
    }
  });
}

function same(a, b) {
  return Math.abs(a.left - b.left) < 0.5 && Math.abs(a.top - b.top) < 0.5
    && Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}

function setBox(el, box) {
  el.style.left = box.left + "px";
  el.style.top = box.top + "px";
  el.style.width = box.width + "px";
  el.style.height = box.height + "px";
}

// Invert: put the card back at its old box, let the browser see it there,
// then ease it to the geometry renderLayout() gave it. The start box is set
// with transitions off, or a box that always eases some geometry (the
// preview's regions ease top/height for the reorder drag) would slide toward
// the start box and never leave from it.
function glide(el, was, timing) {
  const final = { left: el.style.left, top: el.style.top, width: el.style.width, height: el.style.height };
  el._motionFinal = final;
  el.style.transition = "none";
  setBox(el, was);
  void el.offsetWidth;
  el.style.transition = "";
  // Another move's length and curve, over the .is-moving rule's.
  if (timing) Object.assign(el.style, { transitionDuration: `${timing.duration}ms`, transitionTimingFunction: timing.easing });
  el.classList.add("is-moving");
  Object.assign(el.style, final);

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    el.classList.remove("is-moving");
    el.style.transitionDuration = el.style.transitionTimingFunction = "";
    el._motionFinal = null;
  };
  // Only the card's own geometry counts; box-shadow (hover ring) and bubbled
  // opacity (controls) transitions also end mid-glide.
  el.addEventListener("transitionend", e => {
    if (e.target === el && /^(left|top|width|height)$/.test(e.propertyName)) finish();
  });
  setTimeout(finish, timing ? timing.duration + 60 : durationMs("--base"));
}

// A newcomer fades in; an added element (`pop`) also swells in from .94 on
// the jelly's one wobble. A one-shot scale with no fill, so no stacking
// context outlives it; the box itself is already final (FLIP untouched).
function fadeIn(el, { pop = false } = {}) {
  el.classList.add("m-enter--fade");
  void el.offsetWidth;
  el.classList.remove("m-enter--fade");
  if (pop) el.animate([{ scale: 0.94 }, { scale: 1 }], springTiming("y"));
}

// The render detached the old node, so it is reused as its own ghost (glyph,
// label and size intact). `clean` strips what a removed thing shouldn't have:
// states, controls, and anything the next snapshot would find it by.
// With `to`, the ghost also eases into that box while it fades (an absorbed
// card). Position by the separate translate property, which composes with the
// transform m-leave's animation owns; size by width/height, as a card glides.
function ghost(container, was, clean, to) {
  const el = was.el;
  el.classList.remove("is-moving");
  if (clean) clean(el);
  el.classList.add("is-ghost");
  el.removeAttribute("id");   // nothing must find it, including the next snapshot
  setBox(el, was);
  container.appendChild(el);
  leave(el, () => el.remove());
  if (to) {
    el.style.transition = "translate var(--fast) var(--ease-in-out), width var(--fast) var(--ease-in-out), height var(--fast) var(--ease-in-out)";
    void el.offsetWidth;
    el.style.translate = `${to.left - was.left}px ${to.top - was.top}px`;
    el.style.width = to.width + "px";
    el.style.height = to.height + "px";
  }
}

function cleanCard(el) {
  stopGlide(el);
  el.removeAttribute("data-id");
  el.classList.remove("selected", "split-target-highlight", "width-locked", "height-locked");
  el.querySelectorAll(".element-controls").forEach(c => c.remove());
}

/* Liquid glass in motion (after bilalgursen/liquid-glass's tabs): a sliding
   highlight turns clear glass while its transform transition runs and settles
   back into a flat pill when it lands (style.css .is-moving). `pseudo` is
   "::before" when the highlight is the element's pseudo (ui/thumb.js), "" when
   it is the element (ui/tabs.js's indicator). */
export function glassWhileMoving(el, pseudo = "") {
  const mine = e => e.target === el && e.propertyName === "transform" && e.pseudoElement === pseudo;
  const settle = e => { if (mine(e)) el.classList.remove("is-moving"); };
  el.addEventListener("transitionrun", e => { if (mine(e)) el.classList.add("is-moving"); });
  el.addEventListener("transitionend", settle);
  el.addEventListener("transitioncancel", settle);
}
