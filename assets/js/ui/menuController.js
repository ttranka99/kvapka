// assets/js/ui/menuController.js
//
// The keyboard side of our two menus (the Project menu and a page's ⋯ menu), so
// they answer to the same keys:
//
//   Esc            close, focus back on the button that opened it
//   Tab            close and let focus move on
//   ↓ / ↑          next / previous item, wrapping
//   Home / End     first / last item
//
// Items that are disabled are skipped. Each menu keeps its own opening,
// placement and outside-click handling.

const MOVES = new Set(["ArrowDown", "ArrowUp", "Home", "End"]);

/**
 * Handles one keydown for an open menu; true when the key was one of its own.
 * @param {KeyboardEvent} e
 * @param {object} menu
 * @param {() => HTMLElement[]} menu.items  the items, in order
 * @param {(returnFocus: boolean) => void} menu.close
 * @param {boolean} [menu.stop]  also stop Esc from reaching other handlers
 */
export function handleMenuKey(e, { items, close, stop = false }) {
  if (e.key === "Escape") {
    e.preventDefault();
    if (stop) e.stopPropagation();
    close(true);
    return true;
  }
  if (e.key === "Tab") {
    close(false);
    return true;
  }
  if (!MOVES.has(e.key)) return false;

  e.preventDefault();
  const enabled = items().filter(item => !item.disabled);
  if (!enabled.length) return true;
  const at = enabled.indexOf(document.activeElement);
  let next;
  if (e.key === "Home") next = 0;
  else if (e.key === "End") next = enabled.length - 1;
  else if (e.key === "ArrowDown") next = (at + 1) % enabled.length;
  else next = at < 0 ? enabled.length - 1 : (at - 1 + enabled.length) % enabled.length;
  enabled[next].focus();
  return true;
}
