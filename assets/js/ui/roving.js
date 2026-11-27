// assets/js/ui/roving.js
//
// Arrow-key movement for a row of tabs or radio buttons: one Tab stop for the
// whole group (the checked item), the arrows move within it and choose as they
// go, and Home / End jump to the ends. The items are real buttons, so a click
// (or Enter / Space) already does the choosing; an arrow just focuses the
// neighbour and clicks it.

const CHECKED = '[aria-checked="true"], [aria-selected="true"]';

/** Gives the checked item (or the first, when none is) the group's one Tab stop. */
export function syncRoving(container, selector) {
  const items = [...container.querySelectorAll(selector)];
  const stop = items.find(item => item.matches(CHECKED)) || items[0];
  items.forEach(item => { item.tabIndex = item === stop ? 0 : -1; });
}

/**
 * Binds the arrow keys on `container`. `columns` makes Up / Down step a whole
 * row of a grid (a 3 × 3 pad); without it every arrow steps one item.
 * Call syncRoving() whenever the checked item changes.
 */
export function bindRoving(container, selector, { columns = 0 } = {}) {
  container.addEventListener("keydown", e => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const items = [...container.querySelectorAll(selector)].filter(item => !item.disabled);
    const at = items.indexOf(e.target.closest(selector));
    if (at < 0) return;

    const down = columns || 1;
    let next;
    if (e.key === "ArrowRight") next = at + 1;
    else if (e.key === "ArrowLeft") next = at - 1;
    else if (e.key === "ArrowDown") next = at + down;
    else if (e.key === "ArrowUp") next = at - down;
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = items.length - 1;
    else return;

    e.preventDefault();
    // A single row wraps around; a grid stops at its edges.
    if (!columns) next = (next + items.length) % items.length;
    if (next < 0 || next >= items.length || next === at) return;
    items[next].focus();
    items[next].click();
  });
}
