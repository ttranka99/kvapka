// assets/js/ui/rowExit.js
// Rows that a change hid keep showing while they fade out, then end hidden.
// The caller has already hidden them (so it could measure the new layout);
// this puts them back for the exit and hides them again when it ends.

/** Whether a row is hidden or on its way out. Code that decides whether to
 *  change a row reads this, not the class alone: during the exit the row is
 *  shown again (it fades out), and a re-render that took that for "shown"
 *  would restart the change and cut the card's resize short. */
export const rowHidden = el => el.classList.contains("hidden") || el.classList.contains("m-leave");

/**
 * `items`: [{ el, display, hadHidden }]: `display` is what the row showed
 * before the change, `hadHidden` whether the change hid it with the .hidden
 * class (else a stylesheet rule did). `leaveFn(el, done)` is motion.js leave().
 * Returns `finish()`, which ends the exit at once and is safe to call twice;
 * `done` runs once, after the rows are hidden again.
 */
export function exitRows(items, leaveFn, done) {
  let open = true;
  let pending = items.length;
  const finish = () => {
    if (!open) return;
    open = false;
    items.forEach(({ el, hadHidden }) => {
      el.classList.remove("m-leave");
      el.style.display = "";
      el.style.pointerEvents = "";
      if (hadHidden) el.classList.add("hidden");
    });
    done?.();
  };
  items.forEach(({ el, display }) => {
    el.classList.remove("hidden");
    el.style.display = display;
    el.style.pointerEvents = "none";
  });
  items.forEach(({ el }) => leaveFn(el, () => { pending -= 1; if (pending <= 0) finish(); }));
  if (!items.length) finish();
  return finish;
}
