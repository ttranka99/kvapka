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
// Search works like a SaaS picker: every typed word must start a word of the
// translated label, the keywords or the group's name, ignoring case and
// diacritics ("prurez" finds "Průřez", "slo" finds Sloupcový but not číslo).
// Results are ranked (label beats keyword beats shared words), the matched
// beginnings are marked, the best one is pre-selected, ↑/↓ moves the
// selection and Enter adds it. The filtering and ranking are libraryView(),
// a pure function the tests call.

import { categories } from "../visuals/registry.js";
import { getPage } from "../state/state.js";
import { icon } from "./icon.js";
import { getPrefs } from "./uiPrefs.js";
import { uniqueId } from "./dialog.js";
import { t, applyStaticText, onLocaleChange } from "../i18n/i18n.js";

const DRAG_PX = 4;   // screen px of travel that turns a press into a drag

// --- Pure: the search and the view model --------------------------------------

/** Lower case without diacritics (NFD, then the combining marks dropped), for
 *  matching Czech typed with or without háčky and čárky. */
export const foldText = s => String(s ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** The query as words to find; empty means no search. */
export const queryTokens = query => foldText(query).split(/\s+/).filter(Boolean);

/** The folded words of `texts`, split on anything that isn't a letter or digit. */
const wordsOf = texts => texts.flatMap(s => foldText(s).split(/[^\p{L}\p{N}]+/u)).filter(Boolean);

// Points for a query word that starts a word in each tier: the item's own
// label, its own keywords, then what it shares with its type and group.
const TIER_POINTS = [3, 2, 1];

/**
 * How well `tokens` match an item whose words come in `tiers` ([[label],
 * [own keywords], [shared words]]): 0 unless every token starts some word
 * ("slo" finds Sloupcový, never číslo), else each token's best tier points,
 * plus 2 when the label starts with the whole query.
 */
export function matchScore(tokens, tiers) {
  const words = tiers.map(wordsOf);
  let score = 0;
  for (const token of tokens) {
    const tier = words.findIndex(list => list.some(word => word.startsWith(token)));
    if (tier < 0) return 0;
    score += TIER_POINTS[tier];
  }
  return foldText(tiers[0][0]).startsWith(tokens.join(" ")) ? score + 2 : score;
}

/**
 * What the library shows for `query`:
 *   { searching, groups: [{ id, icon, labelKey, open, items: [{ id, labelKey, icon, variant?, marks? }] }],
 *     hits: [typeId…], single: typeId | null, singleVariant, top: { id, variant } | null }
 * A descriptor with `variants` (the slicer's dropdown and list) gives one item
 * per variant, matched by the variant's label and keywords plus the type's.
 * `hits` lists each type once; `single` is set only when one item matches;
 * `top` is the best match (what Enter adds first).
 * `groups` is categories() (or a test's own), `labelOf` translates a key.
 * Searching, only groups with hits remain, all open, ranked by matchScore():
 * items best first, groups by their best item; each item carries `marks`
 * (the query words its label highlights). Without a search the
 * stored open state applies (a group not listed is open), and `only` (a group
 * id, or a family's ids) narrows the list to those groups: what a group card shows.
 */
export function libraryView({ groups, query = "", labelOf = key => key, groupsOpen = {}, only = null }) {
  const tokens = queryTokens(query);
  const searching = tokens.length > 0;
  const out = groups
    .map(g => {
      const groupLabel = labelOf(g.labelKey);
      // A variant's own words are its label and keywords; the type's label and
      // keywords are shared by all its variants, like the group's name.
      const items = g.visuals.flatMap(v => (v.variants?.length
        ? v.variants.map(x => ({ item: { id: v.id, labelKey: x.labelKey, icon: x.icon || v.icon || v.id, variant: x.id }, tiers: [[labelOf(x.labelKey)], x.keywords || [], [labelOf(v.labelKey), ...(v.keywords || [])]] }))
        : [{ item: { id: v.id, labelKey: v.labelKey, icon: v.icon || v.id }, tiers: [[labelOf(v.labelKey)], v.keywords || [], []] }])
        .map(({ item, tiers }) => ({ item, tiers: [tiers[0], tiers[1], [...tiers[2], groupLabel, v.id]] })));
      const ranked = searching
        ? items.map(x => ({ item: { ...x.item, marks: tokens }, score: matchScore(tokens, x.tiers) }))
          .filter(x => x.score > 0)
          .sort((a, b) => b.score - a.score)
        : items;
      return {
        id: g.id,
        icon: g.icon,
        labelKey: g.labelKey,
        open: searching || groupsOpen[g.id] !== false,
        items: ranked.map(x => x.item),
        best: ranked[0]?.score ?? 0,
      };
    })
    .filter(g => (searching ? g.items.length > 0 : !only || [].concat(only).includes(g.id)))
    .sort((a, b) => b.best - a.best)
    .map(({ best, ...g }) => g);
  const all = out.flatMap(g => g.items);
  const one = searching && all.length === 1 ? all[0] : null;
  const top = searching && all.length ? { id: all[0].id, variant: all[0].variant ?? null } : null;
  return {
    searching,
    groups: out,
    hits: [...new Set(all.map(item => item.id))],
    single: one ? one.id : null,
    singleVariant: one ? one.variant ?? null : null,
    top,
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

/** Fills `span` with `label`, the word beginnings a query word in `marks`
 *  matched wrapped in <mark> (compared folded, shown with the original letters). */
function markLabel(span, label, marks) {
  const folded = foldText(label);
  // Folding keeps the length for the precomposed letters labels use; if it
  // ever doesn't, the label shows unmarked rather than marked in the wrong place.
  if (folded.length !== label.length) { span.textContent = label; return; }
  let at = 0;
  for (const word of folded.matchAll(/[\p{L}\p{N}]+/gu)) {
    const hit = marks.filter(m => word[0].startsWith(m)).sort((a, b) => b.length - a.length)[0];
    if (!hit) continue;
    span.append(label.slice(at, word.index));
    const mark = document.createElement("mark");
    mark.textContent = label.slice(word.index, word.index + hit.length);
    span.append(mark);
    at = word.index + hit.length;
  }
  span.append(label.slice(at));
}

/** A button that adds `visual` on click and drags it onto the canvas. */
function visualButton(visual) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "lib-item lib-item--row";
  button.id = uniqueId("lib-option");
  button.setAttribute("role", "option");
  button.dataset.type = visual.id;
  if (visual.variant) button.dataset.variant = visual.variant;
  button.setAttribute("data-i18n-title", "palette.dragHint");
  button.title = t("palette.dragHint");
  button.innerHTML = icon(visual.icon || visual.id) + `<span class="lib-item-label"></span>`;
  const label = button.querySelector(".lib-item-label");
  // A marked search label has no data-i18n, so applyStaticText leaves the
  // marks alone; a language switch re-renders the list anyway.
  if (visual.marks) markLabel(label, t(visual.labelKey), visual.marks);
  else { label.setAttribute("data-i18n", visual.labelKey); label.textContent = t(visual.labelKey); }
  bind(button, visual.id, visual.variant);
  return button;
}

// The row Enter adds while searching (an index into the shown rows), -1 for none.
let active = -1;

/** Selects shown row `index` (clamped), as the search field's active option. */
function setActive(index) {
  const rows = [...groupsEl.querySelectorAll(".lib-item")];
  active = rows.length ? Math.max(0, Math.min(index, rows.length - 1)) : -1;
  rows.forEach((row, i) => {
    row.classList.toggle("is-active", i === active);
    row.setAttribute("aria-selected", String(i === active));
  });
  const row = rows[active];
  if (row) {
    searchEl.setAttribute("aria-activedescendant", row.id);
    row.scrollIntoView({ block: "nearest" });
  } else {
    searchEl.removeAttribute("aria-activedescendant");
  }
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

    // A search or a family card (Charts) shows group names; a one-group card's
    // own head names the group it is showing.
    if (view.searching || view.groups.length > 1) {
      const head = document.createElement("div");
      head.className = "lib-group-head";
      head.innerHTML = `<span class="lib-group-name" data-i18n="${group.labelKey}"></span>`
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
  // A search pre-selects its best match (the first row); no search, no selection.
  if (view.searching) setActive(0);
  else { active = -1; searchEl.removeAttribute("aria-activedescendant"); }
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
      // Enter adds the selected row (the best match until ↑/↓ moves it), so
      // "/ kpi Enter" works without the mouse.
      const row = active >= 0 ? groupsEl.querySelectorAll(".lib-item")[active] : null;
      if (row) {
        e.preventDefault();
        addVisual(row.dataset.type, row.dataset.variant);
      }
    } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && active >= 0) {
      e.preventDefault();
      setActive(active + (e.key === "ArrowDown" ? 1 : -1));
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
