// assets/js/ui/jsonPanel.js
//
// The whole project as JSON, in a panel on the stage's right (Project menu →
// Edit as JSON). A person, or an agent whose output is pasted here, edits the
// text; Apply replaces every page with it, or changes nothing and lists what
// is wrong (state/projectFile.js applyProjectText(): JSON Pointer, code and
// an English message each, meant to be handed back to the agent).
//
// The text follows the canvas while it is unedited. Once edited, a canvas
// change only shows a note with Reload, so typing is never overwritten.
// Revert goes back to the project as it was before the last Apply (an Apply
// starts the undo history over, like Open).
//
// It tells the camera what it covers ({ source: "json", rect }), so the sheet
// steps aside as it does for the left card.

import { buildProjectJson, applyProjectText } from "../state/projectFile.js";
import { onSaveSettled } from "../state/persist.js";
import { renderTabBar } from "./tabs.js";
import { addWarning } from "./warnings.js";
import { confirmDialog } from "./dialog.js";
import { leave, replayClass, durationMs } from "./motion.js";
import { isStacked, stackedQuery } from "./layoutMode.js";
import { t } from "../i18n/i18n.js";

const INDENT = "  ";

let panel;
let text;
let report;
let stale;
let applyBtn;
let revertBtn;
let copyBtn;
let refreshUI;
let baseline = "";      // the project as last loaded into the text
let revertText = null;  // the project before the last Apply
let lines = [];         // the last report, as plain lines for Copy

const $ = id => document.getElementById(id);

// The project as the panel shows it: the saved file minus its save time.
function projectText() {
  const { savedAt, ...project } = JSON.parse(buildProjectJson());
  return JSON.stringify(project, null, 2);
}

const isOpen = () => panel && !panel.hidden && !panel.classList.contains("m-leave");
const dirty = () => text.value !== baseline;

export function initJsonPanel(options) {
  refreshUI = options.refreshUI;
  panel = $("json-panel");
  text = $("json-panel-text");
  report = $("json-panel-report");
  stale = $("json-panel-stale");
  applyBtn = $("json-panel-apply");
  revertBtn = $("json-panel-revert");
  copyBtn = $("json-panel-copy");
  if (!panel || !text || !report || !stale || !applyBtn || !revertBtn || !copyBtn) return;

  $("json-panel-close").addEventListener("click", () => closeJsonPanel());
  $("json-panel-reload").addEventListener("click", () => load());
  $("json-panel-format").addEventListener("click", format);
  applyBtn.addEventListener("click", () => apply(text.value));
  revertBtn.addEventListener("click", () => { if (revertText !== null) apply(revertText, { revert: true }); });
  copyBtn.addEventListener("click", copyReport);
  panel.addEventListener("keydown", onKeydown);
  text.addEventListener("input", () => { if (!dirty()) setStale(false); });

  onSaveSettled(follow);
  new ResizeObserver(publish).observe(panel);
  stackedQuery().addEventListener?.("change", publish);
}

/** Opens the panel with the project as it is now (the Project menu's item). */
export function openJsonPanel() {
  if (isOpen()) return text.focus();
  panel.classList.remove("m-leave");
  panel.hidden = false;
  text.scrollTop = 0;
  load();
  showReport({ errors: [], repairs: [] });
  replayClass(panel, "m-enter", durationMs("--base") + 100);
  publish();
  text.focus();
}

/** Closes it; unapplied edits are asked about first. Resolves whether it closed. */
export async function closeJsonPanel() {
  if (!isOpen()) return true;
  if (dirty() && !(await confirmDialog({
    title: t("jsonPanel.discardTitle"),
    message: t("jsonPanel.discardMessage"),
    confirmLabel: t("jsonPanel.discard"),
    danger: true
  }))) return false;
  // The camera moves back while the panel leaves (rule 16: overlap).
  document.dispatchEvent(new CustomEvent("kvapka:occlusion", { detail: { source: "json", rect: null } }));
  leave(panel, () => { panel.hidden = true; panel.classList.remove("m-leave"); });
  document.getElementById("project-menu-btn")?.focus();
  return true;
}

// Setting the value puts the caret, and the scroll, at the end: keep the
// reader's place (the top on open).
function load() {
  const top = text.scrollTop;
  baseline = text.value = projectText();
  text.setSelectionRange(0, 0);
  text.scrollTop = top;
  setStale(false);
}

// After the pages settle (persist.js): follow the canvas while unedited.
function follow() {
  if (!isOpen()) return;
  const now = projectText();
  if (now === baseline) return;
  if (dirty()) setStale(true);
  else load();
}

function setStale(on) {
  if (stale.hidden === !on) return;
  stale.hidden = !on;
}

function apply(source, { revert = false } = {}) {
  if (document.body.classList.contains("theme-editor-open")) {
    addWarning(t("project.replaceDisabled"), "info");
    return;
  }
  const before = projectText();
  const result = applyProjectText(source);
  showReport(result);
  if (!result.ok) {
    if (revert) text.value = source;
    selectParseError(result.errors[0]);
    return;
  }
  revertText = revert ? null : before;
  revertBtn.disabled = revertText === null;
  // The rest of the app follows as on Open (projectMenu.js handleFile()).
  renderTabBar();
  refreshUI();
  load();
  const n = result.repairs.length;
  addWarning(revert ? t("jsonPanel.reverted") : n ? t("jsonPanel.appliedRepairs", { count: n }) : t("jsonPanel.applied"), "info");
}

function format() {
  try {
    text.value = JSON.stringify(JSON.parse(text.value), null, 2);
    showReport({ errors: [], repairs: [] });
  } catch {
    // Not JSON, so this only parses: it reports the line and changes nothing.
    const result = applyProjectText(text.value);
    showReport(result);
    selectParseError(result.errors[0]);
  }
}

// The report rows: the old ones leave, then the new ones rise in one after
// another (rows 30ms apart, rule 3).
function showReport({ errors, repairs }) {
  const rows = [...errors.map(f => ["is-error", f]), ...repairs.map(f => ["is-repair", f])];
  lines = rows.map(([, f]) => `${f.path || "/"}: ${f.message} (${f.code})`);
  copyBtn.hidden = lines.length === 0;
  const fill = () => rows.forEach(([kind, f], i) => {
    const li = document.createElement("li");
    li.className = `json-panel-row ${kind} m-enter`;
    li.style.setProperty("--i", String(i));
    const where = document.createElement("code");
    where.textContent = f.path || "/";
    const what = document.createElement("span");
    what.textContent = ` ${f.message} (${f.code})`;
    li.append(where, what);
    report.append(li);
  });
  const old = [...report.children];
  if (!old.length) return fill();
  let left = old.length;
  old.forEach(li => leave(li, () => { li.remove(); if (--left === 0) fill(); }));
}

// A syntax error says "line N column M": put the caret there.
function selectParseError(finding) {
  const m = finding?.code === "invalid-json" && finding.message.match(/line (\d+) column (\d+)/);
  if (!m) return;
  const rows = text.value.split("\n");
  const line = Math.min(Number(m[1]), rows.length) - 1;
  const start = rows.slice(0, line).reduce((sum, row) => sum + row.length + 1, 0);
  text.focus();
  text.setSelectionRange(start, start + rows[line].length);
}

async function copyReport() {
  try {
    await navigator.clipboard.writeText(lines.join("\n"));
    addWarning(t("jsonPanel.copied"), "info");
  } catch {
    addWarning(t("jsonPanel.copyFailed"), "error");
  }
}

// Keys stay in the panel (no canvas shortcuts while typing). Tab indents,
// Ctrl+Enter applies, Esc closes.
function onKeydown(e) {
  e.stopPropagation();
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    apply(text.value);
  } else if (e.key === "Escape") {
    e.preventDefault();
    closeJsonPanel();
  } else if (e.key === "Tab" && e.target === text && !e.shiftKey && !e.ctrlKey && !e.altKey) {
    e.preventDefault();
    // insertText keeps the browser's own undo; elsewhere a plain insert.
    if (!document.execCommand?.("insertText", false, INDENT)) text.setRangeText(INDENT, text.selectionStart, text.selectionEnd, "end");
  }
}

// What it covers, in client px, for the camera and the stage corner. From the
// layout box, not the drawn one, so the entrance's scale isn't measured.
function publish() {
  if (!isOpen()) return;
  const main = panel.offsetParent?.getBoundingClientRect();
  if (!main) return;
  const left = main.left + panel.offsetLeft;
  const top = main.top + panel.offsetTop;
  const rect = { left, top, right: left + panel.offsetWidth, bottom: top + panel.offsetHeight };
  if (isStacked()) rect.edge = "bottom";
  document.dispatchEvent(new CustomEvent("kvapka:occlusion", { detail: { source: "json", rect } }));
}
