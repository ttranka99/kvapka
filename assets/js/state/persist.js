// assets/js/state/persist.js
//
// Keeps the report's pages between visits, so a refresh, closed tab or crash
// doesn't lose a design. The page list is written to localStorage shortly
// after every change (ui/renderLayout.js and ui/tabs.js call scheduleSave)
// and read back once at start.
//
// Nothing leaves the device: no request, cookie or telemetry.
//
// localStorage can be unavailable (site-data policy, private windows, some
// file:// setups). Every access is guarded, so the app works without
// autosave, and storageAvailable() lets the caller warn the user.
//
// Two open copies of the app share one session; the last one to save wins.

import { sessionJSON, restoreTabs } from "./tabs.js";
import { MAX_FILE_BYTES } from "../model/util.js";

// The key keeps its v1 name so an autosave from an older build is found; the
// data inside says which version it is (state/tabs.js upgrades a v1 one on
// read, and the next save writes v2).
const STORAGE_KEY = "kvapka-session-v1";
// Where a stored session this build could not read is moved, so a bug in a
// newer build never deletes the only copy of a design. One slot: the next
// unreadable session replaces it.
const BACKUP_KEY = "kvapka-session-backup";
const PROBE_KEY = "kvapka-probe";
const SAVE_DELAY_MS = 300;
// A real session is a few tens of KB. Anything much larger wasn't written by
// this app, so it isn't parsed, and a session past it isn't written either
// (it would replace a readable copy with one the next visit refuses).
// In UTF-16 code units, as String.length counts.
const MAX_STORED_LENGTH = MAX_FILE_BYTES;

let timer = null;
// What this tab last wrote. Every render asks for a save, most of them after
// nothing changed (a selection, a hover); those skip the synchronous write.
let lastWritten = null;

function writeSession() {
  clearTimeout(timer);
  timer = null;
  try {
    const json = sessionJSON();
    if (json === lastWritten || json.length > MAX_STORED_LENGTH) return;
    localStorage.setItem(STORAGE_KEY, json);
    lastWritten = json;
  } catch {
    // Blocked or full storage: the session just isn't kept this time.
  }
}

// Moves an unreadable session out of the way: the next save starts clean,
// but the old text stays under BACKUP_KEY for a later build (or a person) to
// recover. If the backup can't be written (storage full), the session stays
// where it is until the next save replaces it.
function setSessionAside(raw) {
  lastWritten = null;
  try {
    localStorage.setItem(BACKUP_KEY, raw);
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Blocked or full storage: nothing to move.
  }
}

/**
 * Loads the stored pages into state/tabs.js. Returns false (and sets the
 * stored copy aside) when there is nothing usable, so the caller starts fresh.
 */
export function restoreSession() {
  let raw = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return false;
  }
  if (!raw) return false;

  let data = null;
  try {
    if (raw.length <= MAX_STORED_LENGTH) data = JSON.parse(raw);
  } catch {
    data = null;
  }
  if (data !== null && restoreTabs(data)) return true;

  setSessionAside(raw);
  return false;
}

const settled = [];

/** Saves the pages once changes settle. Called after every render. */
export function scheduleSave() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    writeSession();
    settled.forEach(fn => fn());
  }, SAVE_DELAY_MS);
}

/** Calls `fn` each time changes have settled (ui/jsonPanel.js follows the pages). */
export function onSaveSettled(fn) {
  settled.push(fn);
}

/** Whether this browser will actually keep anything between visits. */
export function storageAvailable() {
  try {
    localStorage.setItem(PROBE_KEY, "1");
    const ok = localStorage.getItem(PROBE_KEY) === "1";
    localStorage.removeItem(PROBE_KEY);
    return ok;
  } catch {
    return false;
  }
}

// A pending save is written at once when the page is hidden or closed, so
// the last edit isn't lost.
export function initSessionPersistence() {
  const flush = () => { if (timer !== null) writeSession(); };
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flush();
  });
}
