// assets/js/ui/palette.js
//
// The visual library in the left panel's group cards: a search field, then the
// visuals of the group the card shows (visuals/registry.js categories()). A search looks in every group at once and its results take
// the list's place, grouped, so the card can find anything. It is built from
// the registry alone, so a new descriptor file shows up in its group with no
// change here. ui/leftPanel.js picks the group with setLibraryGroup().
//
// Every row, chip and tile is a button: a click adds the way the old Add
// buttons did; a press that moves DRAG_PX hands over to the drag
// (dnd/controller.js beginPaletteDrag), which creates the element where it
// is dropped. Enter and Space click them.
//
// Search matches the translated label, the descriptor's keywords and the
// group's name, ignoring case and diacritics ("prurez" finds "průřez"). The
// filtering itself is libraryView(), a pure function the tests call.

import { categories } from "../visuals/registry.js";
import { getPage } from "../state/state.js";
import { icon } from "./icon.js";
import { getPrefs } from "./uiPrefs.js";
import { t, applyStaticText, onLocaleChange } from "../i18n/i18n.js";

const DRAG_PX = 4;   // screen px of travel that turns a press into a drag

// --- Pure: the search and the view model --------------------------------------

/** Lower case without diacritics (NFD, then the combining marks dropped), for
 *  matching Czech typed with or without háčky and čárky. */
export const foldText = s => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The query as words to find; empty means no search. */
export const queryTokens = query => foldText(query).split(/\s+/).filter(Boolean);

/** Whether every query word appears in one of `words`. */
export function matchesTokens(tokens, words) {
  const hay = words.map(foldText).join(" ");
  return tokens.every(token => hay.includes(token));
}

/**
 * What the library shows for `query`:
 *   { searching, groups: [{ id, icon, labelKey, open, items: [{ id, labelKey, icon, variant? }] }],
 *     hits: [typeId…], single: typeId | null, singleVariant }
 * A descriptor with `variants` (the slicer's dropdown and list) gives one item
 * per variant, matched by the variant's label and keywords plus the type's.
 * `hits` lists each type once; `single` is set only when one item matches.
 * `groups` is categories() (or a test's own), `labelOf` translates a key.
 * Searching, only groups with hits remain, all open. Without a search the
 * stored open state applies (a group not listed is open), and `only` (a group
 * id) narrows the list to that group, which is what a group card shows.
 */
export function libraryView({ groups, query = "", labelOf = key => key, groupsOpen = {}, only = null }) {
  const tokens = queryTokens(query);
  const searching = tokens.length > 0;
  const out = groups
    .map(g => {
      const groupLabel = labelOf(g.labelKey);
      const items = g.visuals.flatMap(v => (v.variants?.length
        ? v.variants.map(x => ({ item: { id: v.id, labelKey: x.labelKey, icon: x.icon || v.icon || v.id, variant: x.id }, words: [labelOf(x.labelKey), ...(x.keywords || [])] }))
        : [{ item: { id: v.id, labelKey: v.labelKey, icon: v.icon || v.id }, words: [] }])
        .map(({ item, words }) => ({ item, words: [...words, labelOf(v.labelKey), ...(v.keywords || []), groupLabel, v.id] })));
      return {
        id: g.id,
        icon: g.icon,
        labelKey: g.labelKey,
        open: searching || groupsOpen[g.id] !== false,
        items: (searching ? items.filter(x => matchesTokens(tokens, x.words)) : items).map(x => x.item),
      };
    })
    .filter(g => (searching ? g.items.length > 0 : !only || g.id === only));
  const all = out.flatMap(g => g.items);
  const one = searching && all.length === 1 ? all[0] : null;
  return {
    searching,
    groups: out,
    hits: [...new Set(all.map(item => item.id))],
    single: one ? one.id : null,
    singleVariant: one ? one.variant ?? null : null,
  };
}

// --- Events --------------------------------------------------------------------

// { kind: "add" | "drag" | "drop", type, variant? }. "add" is a click, "drag" a drag
// starting, "drop" a drag that changed the page (it landed).
const listeners = [];

/** Calls fn(event) on every add, drag start and landed drop from the library. */
export function onLibraryEvent(fn) {
  listeners.push(fn);
}

const emit = event => listeners.forEach(fn => fn(event));

// --- DOM -------------------------------------------------------------------------

let handlers = {};
let root = null;
let searchEl = null;
let groupsEl = null;
let emptyEl = null;
let view = null;
// The group the card shows while nothing is searched (a category id).
let currentGroup = null;

let controller = null;
// The controller is loaded on first use, so the panel works (clicks, KPI
// band buttons) even where the drag layer isn't present.
const loadController = () => (controller ||= import("../dnd/controller.js"));

// A drag from the library, until its pointerup tells whether it landed.
let pendingDrop = null;

/** Adds one `type` (of library `variant`, if it has variants) the way a click on its row does. */
export function addVisual(type, variant) {
  const page = getPage();
  handlers[type]?.(variant);
  // A refusal (a full band) changes nothing and isn't an add.
  if (getPage() === page) return;
  emit({ kind: "add", type, ...(variant ? { variant } : {}) });
}

/** A button that adds `visual` on click and drags it onto the canvas. */
function visualButton(visual) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "lib-item lib-item--row";
  button.dataset.type = visual.id;
  if (visual.variant) button.dataset.variant = visual.variant;
  button.setAttribute("data-i18n-title", "palette.dragHint");
  button.title = t("palette.dragHint");
  button.innerHTML = icon(visual.icon || visual.id) + `<span class="lib-item-label" data-i18n="${visual.labelKey}"></span>`;
  button.querySelector(".lib-item-label").textContent = t(visual.labelKey);
  bind(button, visual.id, visual.variant);
  return button;
}

function bind(tile, type, variant) {
  let press = null;
  let dragged = false;

  tile.addEventListener("pointerdown", e => {
    if (e.button !== 0 || !e.isPrimary) return;
    press = { x: e.clientX, y: e.clientY, id: e.pointerId };
    // Captured, so a fast flick out of the tile still reaches us and starts the drag.
    try { tile.setPointerCapture(e.pointerId); } catch { /* no capture: moves over the tile still count */ }
    dragged = false;
    loadController();   // warm, so the drag starts without a wait
  });

  tile.addEventListener("pointermove", e => {
    if (!press || e.pointerId !== press.id) return;
    if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < DRAG_PX) return;
    press = null;
    dragged = true;
    try { tile.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    loadController().then(c => {
      if (c.isDragging()) return;
      pendingDrop = { type, variant, page: getPage() };
      c.beginPaletteDrag(type, e, tile, variant);
      // After the drag has measured the tile: a flyout may close now.
      emit({ kind: "drag", type, ...(variant ? { variant } : {}) });
    });
  });

  const release = () => { press = null; };
  tile.addEventListener("pointerup", release);
  tile.addEventListener("pointercancel", release);

  tile.addEventListener("click", e => {
    // The click that ends a drag isn't an add.
    if (dragged) { dragged = false; return; }
    addVisual(type, variant);
    // A mouse click lets go of the tile so the arrow keys work on the new card at
    // once. Enter / Space (detail 0) keep the focus: that is the keyboard rule.
    if (e.detail > 0) tile.blur();
  });
}

// The drop commits in the controller's own pointerup, which runs after this
// one (registered first), so the page is read a task later.
function watchDrops() {
  const settle = () => {
    if (!pendingDrop) return;
    const drop = pendingDrop;
    setTimeout(() => {
      if (pendingDrop !== drop) return;
      pendingDrop = null;
      if (getPage() === drop.page) return;
      emit({ kind: "drop", type: drop.type, ...(drop.variant ? { variant: drop.variant } : {}) });
    }, 0);
  };
  window.addEventListener("pointerup", settle);
  window.addEventListener("pointercancel", settle);
}

function currentView() {
  const prefs = getPrefs();
  return libraryView({
    groups: categories(),
    query: searchEl?.value ?? "",
    labelOf: key => t(key),
    groupsOpen: prefs.groupsOpen,
    only: currentGroup,
  });
}

function renderGroups() {
  view = currentView();
  groupsEl.textContent = "";
  for (const group of view.groups) {
    const wrap = document.createElement("div");
    wrap.className = "lib-group";
    wrap.dataset.category = group.id;

    // Only a search shows group names: the card's own head names the group
    // it is showing.
    if (view.searching) {
      const head = document.createElement("div");
      head.className = "lib-group-head";
      head.innerHTML = icon(group.icon, "lib-group-icon")
        + `<span class="lib-group-name" data-i18n="${group.labelKey}"></span>`
        + `<span class="lib-count">${group.items.length}</span>`;
      wrap.appendChild(head);
    }

    const list = document.createElement("div");
    list.className = "lib-items";
    group.items.forEach(item => {
      list.appendChild(visualButton(item));
    });
    wrap.appendChild(list);
    groupsEl.appendChild(wrap);
  }
  applyStaticText(groupsEl);
  emptyEl.hidden = !(view.searching && view.hits.length === 0);
  root.classList.toggle("is-searching", view.searching);
}

const render = renderGroups;

/** Shows group `id`'s visuals. The search starts afresh: it belongs to the
 *  card it was typed in. */
export function setLibraryGroup(id) {
  if (!root) return;
  currentGroup = id;
  if (searchEl) searchEl.value = "";
  render();
}

/** Focuses the search field (the / shortcut). */
export function focusLibrarySearch() {
  searchEl?.focus();
  searchEl?.select();
}

/**
 * Builds the library into `container` (#visual-library). `onAdd` maps a type
 * to its click handler: { slicer: fn, kpi: fn, chart: fn }; a type with
 * variants gets the clicked variant's id. A type without a
 * handler still renders and can be dragged.
 */
export function initPalette(container, onAdd = {}) {
  handlers = onAdd;
  root = container;
  if (!root) return;
  searchEl = root.querySelector("#library-search");
  groupsEl = root.querySelector("#library-groups");
  emptyEl = root.querySelector("#library-empty");
  if (!searchEl || !groupsEl || !emptyEl) return;

  searchEl.addEventListener("input", render);
  searchEl.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      // One hit: Enter adds it, so "/ kpi Enter" works without the mouse.
      if (view?.single) {
        e.preventDefault();
        addVisual(view.single, view.singleVariant ?? undefined);
      }
    } else if (e.key === "Escape") {
      // The nearest thing closes first: a query clears, an empty field lets
      // go of the focus.
      e.preventDefault();
      e.stopPropagation();
      if (searchEl.value) {
        searchEl.value = "";
        render();
      } else {
        searchEl.blur();
      }
    }
  });

  watchDrops();
  // Labels are data-i18n spans; a search must re-filter in the new language.
  onLocaleChange(render);
  render();
}
