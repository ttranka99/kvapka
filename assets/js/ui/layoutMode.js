// assets/js/ui/layoutMode.js
//
// Which of the two page layouts is on screen. At 900px and narrower the app
// is compact: the same fixed shell and camera as the desktop, with the strip
// as a bottom bar and the card as a bottom sheet (R-D28, R-D29). The name
// "stacked" is historical. The query is built once, since a MediaQueryList is
// a live object and building one per call is wasted work.

export const STACKED_QUERY = "(max-width: 900px)";

let stacked = null;

/** The shared MediaQueryList for the stacked layout (listen to its "change"). */
export function stackedQuery() {
  if (!stacked) stacked = window.matchMedia(STACKED_QUERY);
  return stacked;
}

/** True when the stacked (narrow) layout is on screen. */
export const isStacked = () => stackedQuery().matches;
