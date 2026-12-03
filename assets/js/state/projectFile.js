// assets/js/state/projectFile.js
//
// A project file (.kvapka.json) is the whole page list as a file the user
// keeps: to reopen later, share, or use where site data is blocked. It is the
// autosave's serialized list (state/persist.js) plus a format marker, so it is
// read back through the same allow-list sanitizer. It is written as version 2
// (v2 pages); a version 1 file opens through the step migrator in
// state/tabs.js, and a newer one is refused.
//
// A file is untrusted input (e-mail, shared drive). It is only parsed as
// JSON, and restoreTabs() accepts every page or changes nothing. A bad file
// can't leave pages half-replaced or be autosaved over good work.
//
// It holds layout data only (page names, sizes, locks, the layout template,
// the element styles) and a save time: no user, machine or path. It is plain
// pretty-printed JSON, so anyone or any scanner can read it.

import { serializeTabs, serializeBlankTabs, restoreTabs, SESSION_VERSION } from "./tabs.js";
import { containersOf, elementIdsInReadingOrder } from "../model/page.js";
import { t } from "../i18n/i18n.js";
import { isObj, fileTimestamp, MAX_FILE_BYTES } from "../model/util.js";

const PROJECT_FORMAT = "kvapka-project";
// Same limit as the autosave (state/persist.js), in bytes (File.size).
export const MAX_PROJECT_BYTES = MAX_FILE_BYTES;

export function buildProjectJson() {
  return JSON.stringify({ format: PROJECT_FORMAT, savedAt: new Date().toISOString(), ...serializeTabs() }, null, 2);
}

export function projectFileName() {
  return `kvapka-project-${fileTimestamp()}.kvapka.json`;
}

// --- Unsaved changes ---------------------------------------------------------
//
// "New project" and "Open project" ask to save first only when there is
// something to lose. The pages as last saved to (or opened from) a file are
// kept as an in-memory signature. Before that, the baseline is a blank
// project, so an untouched first page is nothing to lose. The autosave
// doesn't count as saved, since it lives only in this browser.

let savedSignature = null;

// A snapshot with its ids renamed by position and its keys sorted. Element ids
// are random, so two equal pages (a fresh page and the blank project's) would
// otherwise never match.
function canonicalSnapshot(snap) {
  const names = new Map();
  elementIdsInReadingOrder(snap.page, snap.theme).forEach(id => names.set(id, "e" + names.size));
  containersOf(snap.page).forEach(({ node }) => names.set(node.id, "c" + names.size));
  const walk = v => {
    if (typeof v === "string") return names.get(v) ?? v;
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") {
      const out = {};
      Object.keys(v).map(k => [names.get(k) ?? k, k]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .forEach(([name, k]) => { out[name] = walk(v[k]); });
      return out;
    }
    return v;
  };
  return walk({ page: snap.page, theme: snap.theme });
}

// The page list minus what isn't work: the page counter and generated
// "Page N" names (they follow the language). Element styles do count.
function signature(session) {
  return JSON.stringify(session.tabs.map(tab => ({ ...tab, name: tab.named ? tab.name : null, snapshot: canonicalSnapshot(tab.snapshot) })))
    + session.activeTabIndex
    + JSON.stringify(session.elementStyles)
    + JSON.stringify(session.pbiTheme ?? null);
}

/** Records the pages as they are now as saved (after a save or an open). */
export function markSaved() {
  savedSignature = signature(serializeTabs());
}

/** Forgets the saved state, so a blank project is the baseline again. */
export function forgetSaved() {
  savedSignature = null;
}

/** Whether the pages hold work that isn't in a file and would be lost. */
export function hasUnsavedChanges() {
  const current = signature(serializeTabs());
  if (savedSignature !== null && current === savedSignature) return false;
  return current !== signature(serializeBlankTabs());
}

/**
 * Replaces the page list with the project file's and loads its active page
 * into live state (the caller refreshes the UI). On failure nothing changes,
 * and the error is a fixed message that never quotes the file.
 * @returns {{ ok: boolean, error?: string }}
 */
export function openProjectText(text) {
  const result = readProject(text);
  if (result.error) return { ok: false, error: result.error };
  if (!restoreTabs(result.data)) return { ok: false, error: t("project.damaged") };
  markSaved();
  return { ok: true };
}

/**
 * The JSON editor's Apply (ui/jsonPanel.js): like openProjectText(), but it
 * says what was wrong, for a person or an agent to fix. It does not count as
 * saved: the text lives in no file. Messages are English and keyed by stable
 * codes; paths are JSON Pointers into the project.
 * @returns {{ ok: boolean, errors: object[], repairs: object[] }}
 */
export function applyProjectText(text) {
  const report = { errors: [], repairs: [] };
  const result = readProject(text, report);
  if (result.error) return { ok: false, ...report };
  const ok = restoreTabs(result.data, report);
  return { ok, ...report };
}

// The parse and the envelope checks shared by Open and Apply. `report`, when
// given, gets the precise finding.
function readProject(text, report = null) {
  const fail = (error, path, code, message) => {
    report?.errors.push({ path, code, message });
    return { error };
  };
  if (text.length > MAX_PROJECT_BYTES) {
    return fail(t("project.tooLarge"), "", "too-large", `The project is over ${MAX_PROJECT_BYTES} characters.`);
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return fail(t("project.invalidJson"), "", "invalid-json", jsonErrorMessage(text, e));
  }
  if (!isObj(data) || data.format !== PROJECT_FORMAT) {
    return fail(t("project.notProject"), "/format", "bad-project-format", `format must be "${PROJECT_FORMAT}".`);
  }
  if (Number.isInteger(data.version) && data.version > SESSION_VERSION) {
    return fail(t("project.newerVersion"), "/version", "newer-version", `This app reads version ${SESSION_VERSION} or older.`);
  }
  return { data };
}

// The parser's message with a line and column. Browsers word it differently:
// V8 gives a position (or a line and column), Firefox a line and column.
function jsonErrorMessage(text, e) {
  const raw = String(e?.message ?? "Invalid JSON");
  if (/line \d+ column \d+/.test(raw)) return raw;
  const pos = raw.match(/position (\d+)/);
  if (!pos) return raw;
  const before = text.slice(0, Number(pos[1])).split("\n");
  return `${raw} (line ${before.length} column ${before[before.length - 1].length + 1})`;
}
