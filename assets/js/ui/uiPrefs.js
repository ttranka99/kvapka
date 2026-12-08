// assets/js/ui/uiPrefs.js
//
// How the left panel was left: the card it had open, which library groups are
// open in a search and whether the strip is compact or expanded. Kept in
// localStorage under its own key, so it is a preference of this browser, never
// part of a project or the autosave.
//
//   { lastCard: "template" | <categoryId> | null,   // the card open when last left; null = closed
//     groupsOpen: { <categoryId>: bool },           // a group not listed is open
//     panelMode: "compact" | "expanded",            // the strip: icons only, or labelled and docked
//     visualMode: bool }                            // visual mode: the visuals drawn with sample data
//
// The Element card is never stored: it only exists while something is
// selected. An old blob is repaired to this shape: the dropped fields (the
// Recent list, inspectorCompact) go away and any panelMode that isn't one of
// the two modes (the R2 "pinned" / "collapsed" / "floating") becomes compact.
//
// Guarded the way state/persist.js guards the session: blocked storage, bad
// JSON or a value written by something else falls back to the defaults, and
// the app works on without remembering.

const STORAGE_KEY = "kvapka-ui-v1";
// A few hundred bytes in practice. Anything much larger wasn't written here.
const MAX_STORED_LENGTH = 16 * 1024;

export const PANEL_MODES = ["compact", "expanded"];

export const defaultPrefs = () => ({ lastCard: "template", groupsOpen: {}, panelMode: "compact", visualMode: false });

const isId = v => typeof v === "string" && v.length > 0 && v.length <= 64;

/** Any parsed value as valid prefs: unknown fields drop, bad ones default. */
export function repairPrefs(raw) {
  const out = defaultPrefs();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  // null is a real value (the card was closed); a missing or bad one opens on Template.
  if (raw.lastCard === null) out.lastCard = null;
  else if (isId(raw.lastCard) && raw.lastCard !== "element") out.lastCard = raw.lastCard;
  // An old blob that kept the panel collapsed keeps the card closed.
  else if (raw.lastCard === undefined && raw.panelMode === "collapsed") out.lastCard = null;
  if (raw.groupsOpen && typeof raw.groupsOpen === "object" && !Array.isArray(raw.groupsOpen)) {
    for (const [id, open] of Object.entries(raw.groupsOpen)) {
      if (isId(id) && typeof open === "boolean") out.groupsOpen[id] = open;
    }
  }
  if (PANEL_MODES.includes(raw.panelMode)) out.panelMode = raw.panelMode;
  if (typeof raw.visualMode === "boolean") out.visualMode = raw.visualMode;
  return out;
}

/** Prefs from a stored string (null, bad JSON or oversize give the defaults). */
export function parsePrefs(text) {
  if (typeof text !== "string" || text.length > MAX_STORED_LENGTH) return defaultPrefs();
  try {
    return repairPrefs(JSON.parse(text));
  } catch {
    return defaultPrefs();
  }
}

let prefs = null;

/** The current prefs, read from storage once. Treat as read-only. */
export function getPrefs() {
  if (!prefs) {
    let text = null;
    try {
      text = localStorage.getItem(STORAGE_KEY);
    } catch {
      // Blocked storage: defaults for this visit.
    }
    prefs = parsePrefs(text);
  }
  return prefs;
}

/** Applies `patch` (an object, or a function of the prefs returning one),
 *  repairs the result and writes it. Returns the new prefs. */
export function updatePrefs(patch) {
  const current = getPrefs();
  const next = typeof patch === "function" ? patch(current) : patch;
  prefs = repairPrefs({ ...current, ...next });
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Blocked or full storage: kept for this visit only.
  }
  return prefs;
}

/** Forgets the cached copy, so the next getPrefs() reads storage again (tests). */
export function resetPrefsCache() {
  prefs = null;
}
