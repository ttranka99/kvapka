// assets/js/ui/uiPrefs.js
//
// How the left panel was left: the card it had open, which library groups are
// open in a search and the visual types added last. Kept in localStorage under
// its own key, so it is a preference of this browser, never part of a project
// or the autosave.
//
//   { lastCard: "template" | <categoryId> | null,   // the card open when last left; null = closed
//     groupsOpen: { <categoryId>: bool },           // a group not listed is open
//     recent: [typeId…] }                           // newest first, at most RECENT_MAX
//
// The Element card is never stored: it only exists while something is
// selected. An old blob (panelMode, inspectorCompact) is repaired to this
// shape, the dropped fields going away.
//
// Guarded the way state/persist.js guards the session: blocked storage, bad
// JSON or a value written by something else falls back to the defaults, and
// the app works on without remembering.

const STORAGE_KEY = "kvapka-ui-v1";
// A few hundred bytes in practice. Anything much larger wasn't written here.
const MAX_STORED_LENGTH = 16 * 1024;

export const RECENT_MAX = 4;

export const defaultPrefs = () => ({ lastCard: "template", groupsOpen: {}, recent: [] });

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
  if (Array.isArray(raw.recent)) {
    for (const type of raw.recent) {
      if (isId(type) && !out.recent.includes(type) && out.recent.length < RECENT_MAX) out.recent.push(type);
    }
  }
  return out;
}

/** `list` with `type` moved to the front, without duplicates, capped. */
export function pushRecent(list, type, max = RECENT_MAX) {
  return [type, ...list.filter(t => t !== type)].slice(0, max);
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

/** Notes a type as just added: Recent shows it first. */
export const noteRecent = type => updatePrefs(p => ({ recent: pushRecent(p.recent, type) }));

/** Forgets the cached copy, so the next getPrefs() reads storage again (tests). */
export function resetPrefsCache() {
  prefs = null;
}
