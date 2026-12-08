// assets/js/ui/headMore.js
//
// The ⋯ of a card's head row in the stacked layout (≤900px): it opens the
// head's second group (.stage-more-group) as a small menu. A click outside or
// Esc closes it; picking something in it leaves it open. The CSS is the stage
// head's (style.css RESPONSIVE: shell); on the desktop the ⋯ is hidden and the
// group is just its children in the row. Used by a section's head
// (ui/sectionFrame.js); the stage head's own binding is in ui/tabs.js.

/** Binds `button` to open and close `head`'s group (the .more-open class). */
export function bindHeadMore(head, button, { skipEsc = () => false } = {}) {
  const setOpen = open => {
    head.classList.toggle("more-open", open);
    button.setAttribute("aria-expanded", String(open));
  };
  button.addEventListener("click", () => setOpen(!head.classList.contains("more-open")));
  document.addEventListener("pointerdown", e => {
    if (head.classList.contains("more-open") && !head.contains(e.target)) setOpen(false);
  });
  document.addEventListener("keydown", e => {
    if (e.key !== "Escape" || e.defaultPrevented || !head.classList.contains("more-open") || skipEsc()) return;
    e.preventDefault();
    setOpen(false);
    button.focus();
  });
  return setOpen;
}
