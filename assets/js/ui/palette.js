// assets/js/ui/palette.js
//
// The visual library in the left panel: a search field, a Recent row, then
// one collapsible group per category (visuals/registry.js categories()). It is
// built from the registry alone, so a new descriptor file shows up in its
// group with no change here. ui/leftPanel.js uses visualButton() for the
// collapsed strip's flyout tiles, so both places add and drag the same way.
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
import { getPrefs, updatePrefs, noteRecent } from "./uiPrefs.js";
import { t, applyStaticText, onLocaleChange } from "../i18n/i18n.js";

const DRAG_PX = 4;   // screen px of travel that turns a press into a drag

// Ids the pre-palette buttons had, kept for anything that looks them up. Only
// the library's own rows carry them (Recent and the flyouts repeat types).
const LEGACY_ID = { slicer: "add-slicer", kpi: "add-kpi" };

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
 *   { searching, groups: [{ id, icon, labelKey, open, items: [{ id, labelKey, icon }] }],
 *     hits: [typeId…], single: typeId | null, recent: [typeId…] }
 * `groups` is categories() (or a test's own), `labelOf` translates a key.
 * Searching, only groups with hits remain, all open. Without a search the
 * stored open state applies (a group not listed is open). Recent drops types
 * this build doesn't know and hides while searching.
 */
export function libraryView({ groups, query = "", labelOf = key => key, recent = [], groupsOpen = {} }) {
  const tokens = queryTokens(query);
  const searching = tokens.length > 0;
  const known = new Set(groups.flatMap(g => g.visuals.map(v => v.id)));
  const out = groups
    .map(g => {
      const groupLabel = labelOf(g.labelKey);
      const visuals = searching
        ? g.visuals.filter(v => matchesTokens(tokens, [labelOf(v.labelKey), ...(v.keywords || []), groupLabel, v.id]))
        : g.visuals;
      return {
        id: g.id,
        icon: g.icon,
        labelKey: g.labelKey,
        open: searching || groupsOpen[g.id] !== false,
        items: visuals.map(v => ({ id: v.id, labelKey: v.labelKey, icon: v.icon || v.id })),
      };
    })
    .filter(g => !searching || g.items.length > 0);
  const hits = out.flatMap(g => g.items.map(item => item.id));
  return {
    searching,
    groups: out,
    hits,
    single: hits.length === 1 ? hits[0] : null,
    recent: searching ? [] : recent.filter(type => known.has(type)),
  };
}

// --- Events --------------------------------------------------------------------

// { kind: "add" | "drag" | "drop", type }. "add" is a click, "drag" a drag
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
let recentEl = null;
let groupsEl = null;
let emptyEl = null;
let view = null;

let controller = null;
// The controller is loaded on first use, so the panel works (clicks, KPI
// band buttons) even where the drag layer isn't present.
const loadController = () => (controller ||= import("../dnd/controller.js"));

// A drag from the library, until its pointerup tells whether it landed.
let pendingDrop = null;

/** Adds one `type` the way a click on its row does. */
export function addVisual(type) {
  const page = getPage();
  handlers[type]?.();
  // A refusal (a full band) changes nothing and isn't an add.
  if (getPage() === page) return;
  noteRecent(type);
  renderRecent();
  emit({ kind: "add", type });
}

/**
 * A button that adds `visual` on click and drags it onto the canvas.
 * `variant`: "row" (the library), "chip" (Recent) or "tile" (a flyout).
 */
export function visualButton(visual, variant = "row") {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `lib-item lib-item--${variant}`;
  button.dataset.type = visual.id;
  button.setAttribute("data-i18n-title", "palette.dragHint");
  button.title = t("palette.dragHint");
  button.innerHTML = icon(visual.icon || visual.id) + `<span class="lib-item-label" data-i18n="${visual.labelKey}"></span>`;
  button.querySelector(".lib-item-label").textContent = t(visual.labelKey);
  bind(button, visual.id);
  return button;
}

function bind(tile, type) {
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
      pendingDrop = { type, page: getPage() };
      c.beginPaletteDrag(type, e, tile);
      // After the drag has measured the tile: a flyout may close now.
      emit({ kind: "drag", type });
    });
  });

  const release = () => { press = null; };
  tile.addEventListener("pointerup", release);
  tile.addEventListener("pointercancel", release);

  tile.addEventListener("click", e => {
    // The click that ends a drag isn't an add.
    if (dragged) { dragged = false; return; }
    addVisual(type);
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
      noteRecent(drop.type);
      renderRecent();
      emit({ kind: "drop", type: drop.type });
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
    recent: prefs.recent,
    groupsOpen: prefs.groupsOpen,
  });
}

function renderRecent() {
  if (!recentEl) return;
  view = currentView();
  const row = recentEl.querySelector(".lib-recent-row");
  row.textContent = "";
  const byId = new Map(categories().flatMap(g => g.visuals).map(v => [v.id, v]));
  view.recent.forEach(type => row.appendChild(visualButton(byId.get(type), "chip")));
  recentEl.hidden = view.recent.length === 0;
}

function renderGroups() {
  view = currentView();
  groupsEl.textContent = "";
  for (const group of view.groups) {
    const wrap = document.createElement("div");
    wrap.className = "lib-group";
    wrap.dataset.category = group.id;

    const bodyId = `lib-group-${group.id}`;
    const head = document.createElement("button");
    head.type = "button";
    head.className = "lib-group-head";
    head.setAttribute("aria-expanded", String(group.open));
    head.setAttribute("aria-controls", bodyId);
    head.innerHTML = icon(group.icon, "lib-group-icon")
      + `<span class="lib-group-name" data-i18n="${group.labelKey}"></span>`
      + `<span class="lib-count">${group.items.length}</span>`
      + icon("chevron", "lib-group-chevron");

    const body = document.createElement("div");
    body.className = "collapsible" + (group.open ? " expanded" : "");
    body.id = bodyId;
    const inner = document.createElement("div");
    inner.className = "collapsible-inner";
    const list = document.createElement("div");
    list.className = "lib-items";
    group.items.forEach(item => {
      const row = visualButton(item, "row");
      if (LEGACY_ID[item.id] && !view.searching) row.id = LEGACY_ID[item.id];
      list.appendChild(row);
    });
    inner.appendChild(list);
    body.appendChild(inner);
    // Closed, the rows are clipped, not gone: inert keeps them out of the tab order.
    body.inert = !group.open;

    head.addEventListener("click", () => {
      // A search shows every group it hits; the stored state is for browsing.
      if (view.searching) return;
      const open = head.getAttribute("aria-expanded") !== "true";
      head.setAttribute("aria-expanded", String(open));
      body.classList.toggle("expanded", open);
      body.inert = !open;
      updatePrefs(p => ({ groupsOpen: { ...p.groupsOpen, [group.id]: open } }));
    });

    wrap.append(head, body);
    groupsEl.appendChild(wrap);
  }
  applyStaticText(groupsEl);
  emptyEl.hidden = !(view.searching && view.hits.length === 0);
  root.classList.toggle("is-searching", view.searching);
}

function render() {
  renderGroups();
  renderRecent();
}

/** Focuses the search field (the / shortcut). */
export function focusLibrarySearch() {
  searchEl?.focus();
  searchEl?.select();
}

/**
 * Builds the library into `container` (#visual-library). `onAdd` maps a type
 * to its click handler: { slicer: fn, kpi: fn, chart: fn }. A type without a
 * handler still renders and can be dragged.
 */
export function initPalette(container, onAdd = {}) {
  handlers = onAdd;
  root = container;
  if (!root) return;
  searchEl = root.querySelector("#library-search");
  recentEl = root.querySelector("#library-recent");
  groupsEl = root.querySelector("#library-groups");
  emptyEl = root.querySelector("#library-empty");
  if (!searchEl || !recentEl || !groupsEl || !emptyEl) return;

  searchEl.addEventListener("input", render);
  searchEl.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      // One hit: Enter adds it, so "/ kpi Enter" works without the mouse.
      if (view?.single) {
        e.preventDefault();
        addVisual(view.single);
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
