// assets/js/elements/themeBlock.js
//
// The Power BI theme in Customize Elements' Page settings: a theme file
// (colours and fonts) belongs to the whole report, as in Power BI. It is not
// written into the export. It is project state, not part of the draft: choosing one applies
// at once, and Save & Apply is not needed (theme/pbiThemeStore.js).
//
// The themes are cards in one radio group, kvapka's own first; each shows its
// palette as a bar, and the active one wears the selected ring and a check.
// Under them a drop zone takes a .json file by drag and drop, or opens the
// file picker on click (Enter / Space).

import {
  getPbiThemes,
  getActivePbiTheme,
  setActivePbiTheme,
  addPbiTheme,
  deletePbiTheme,
  findPbiTheme,
  parsePbiTheme,
  KVAPKA_THEME
} from "../theme/pbiThemeStore.js";
import { MAX_FILE_BYTES } from "../model/util.js";
import { el } from "../visuals/previewDom.js";
import { icon } from "../ui/icon.js";
import { bindRoving, syncRoving } from "../ui/roving.js";
import { confirmDialog } from "../ui/dialog.js";
import { addWarning } from "../ui/warnings.js";
import { t } from "../i18n/i18n.js";

const BAR_COLORS = 8;

/** One theme's card: its name, a check when active, its palette as a bar. */
function themeCard(name, colors, active, onPick) {
  const card = el("button", "el-theme__card");
  card.type = "button";
  card.setAttribute("role", "radio");
  card.setAttribute("aria-checked", String(active));
  const top = el("span", "el-theme__top");
  top.appendChild(el("span", "el-theme__name", name));
  top.insertAdjacentHTML("beforeend", icon("check", "el-theme__check"));
  card.appendChild(top);
  const bar = el("span", "el-theme__bar");
  colors.slice(0, BAR_COLORS).forEach(hexValue => {
    const swatch = el("span", "el-theme__swatch");
    swatch.style.background = hexValue;
    bar.appendChild(swatch);
  });
  card.appendChild(bar);
  card.addEventListener("click", onPick);
  return card;
}

/** The block, rebuilt whole when the library changes (`refresh`). */
export function buildThemeBlock(refresh) {
  const block = el("section", "el-theme");
  block.setAttribute("aria-label", t("elements.theme.title"));
  block.appendChild(el("h3", "el-group__title el-theme__title", t("elements.theme.title")));

  const active = getActivePbiTheme();
  const list = el("div", "el-theme__list");
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", t("elements.theme.library"));
  list.appendChild(themeCard(t("elements.theme.kvapkaDefault"), KVAPKA_THEME.dataColors, active === null, () => setActivePbiTheme(null)));
  getPbiThemes().forEach(theme => {
    const item = el("div", "el-theme__item");
    item.appendChild(themeCard(theme.name, theme.dataColors, active !== null && active.id === theme.id, () => setActivePbiTheme(theme.id)));
    const remove = el("button", "el-theme__remove");
    remove.type = "button";
    remove.innerHTML = icon("close");
    remove.title = t("elements.theme.delete");
    remove.setAttribute("aria-label", t("elements.theme.deleteNamed", { name: theme.name }));
    remove.addEventListener("click", () => removeTheme(theme, refresh));
    item.appendChild(remove);
    list.appendChild(item);
  });
  bindRoving(list, ".el-theme__card");
  syncRoving(list, ".el-theme__card");
  block.appendChild(list);
  block.append(...dropZone());
  return block;
}

/** The drop zone and its file input (beside it: a button holds no input). */
function dropZone() {
  const zone = el("button", "el-drop");
  zone.type = "button";
  const badge = el("span", "el-drop__badge");
  badge.innerHTML = icon("upload", "el-drop__icon");
  zone.append(badge, el("span", "el-drop__title", t("elements.theme.drop")), el("span", "el-drop__hint", t("elements.theme.browse")));

  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".json,application/json";
  input.hidden = true;
  input.addEventListener("change", () => {
    readThemeFile(input.files && input.files[0]);
    input.value = "";              // so re-picking the same file still fires
  });
  zone.addEventListener("click", () => input.click());

  // dragenter/leave fire for every child: count them, so the state holds.
  let depth = 0;
  const over = on => zone.classList.toggle("is-over", on);
  zone.addEventListener("dragenter", e => { e.preventDefault(); depth += 1; over(true); });
  zone.addEventListener("dragover", e => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = "copy"; });
  zone.addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) over(false); });
  zone.addEventListener("drop", e => {
    e.preventDefault();
    depth = 0;
    over(false);
    readThemeFile(e.dataTransfer?.files?.[0]);
  });
  return [zone, input];
}

async function removeTheme(theme, refresh) {
  const ok = await confirmDialog({
    title: t("elements.theme.deleteTitle"),
    message: t("elements.theme.deleteText", { name: theme.name }),
    confirmLabel: t("elements.theme.delete"),
    danger: true
  });
  if (!ok) return;
  const result = deletePbiTheme(theme.id);
  if (!result.ok) addWarning(t(result.error), "error");
  refresh();
}

function readThemeFile(file) {
  if (!file) return;
  // Checked before reading, so an oversized file is never loaded.
  if (file.size > MAX_FILE_BYTES) {
    addWarning(t("elements.theme.fail", { reason: t("elements.theme.err.tooLarge") }), "error");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const parsed = parsePbiTheme(String(reader.result), file.name);
    if (!parsed.ok) {
      addWarning(t("elements.theme.fail", { reason: t(parsed.error) }), "error");
      return;
    }
    const known = findPbiTheme(parsed.theme) || (() => {
      const added = addPbiTheme(parsed.theme);
      if (!added.ok) addWarning(t("elements.theme.fail", { reason: t(added.error) }), "error");
      return added.theme;
    })();
    if (!known) return;
    setActivePbiTheme(known.id);
    addWarning(t("elements.theme.applied", { name: known.name }), "info");
  };
  reader.onerror = () => addWarning(t("elements.theme.fail", { reason: t("elements.theme.err.read") }), "error");
  reader.readAsText(file);
}
