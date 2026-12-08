// assets/js/ui/sectionFrame.js
//
// The frame of a section that edits something beside Studio (Customize
// Elements; Custom Layout is to follow). It wears Studio's own parts through
// shared CSS (style.css), so switching sections moves nothing but content:
//
//   .section-frame            the stage card's rect and surface
//     .section-head           = .stage-head: 56px row, padding 8/14
//       .section-titles       the section's title, left (where the page pills are)
//       .section-actions      = .stage-actions: tools (34px ghost icons), undo /
//                               redo, then the text buttons, primary last; at
//                               ≤900px the tools and undo / redo fold into a ⋯
//                               menu, as Studio's head does (ui/headMore.js)
//     .section-preview        = the stage viewport: inset, radius, stage wash
//     .section-card           = the floating card (Studio's lp-card surface and
//                               head), a gutter inside the stage, under the head
//       .lp-card-head > .lp-card-title, .lp-card-sub
//       .lp-card-body > .lp-pane.section-pane
//
// The card moves as Studio's does (ui/cardMorph.js): frame.swap(fill) puts
// new content in a fresh pane, and the card eases to its new size while the
// old pane fades out and the new rows rise in.
//
// Undo / redo carry data-history, so state/history.js keeps them in step with
// whatever history is active (setHistoryDelegate).

import { el } from "../visuals/previewDom.js";
import { icon } from "./icon.js";
import { createCardMorph } from "./cardMorph.js";
import { isStacked } from "./layoutMode.js";
import { reducedMotion } from "./motion.js";
import { refract } from "./glass.js";
import { bindHeadMore } from "./headMore.js";
import { t } from "../i18n/i18n.js";

function historyButton(kind) {
  const button = el("button", "btn btn-ghost history-btn");
  button.type = "button";
  button.dataset.history = kind;
  button.innerHTML = icon(kind);
  button.title = t(`history.${kind}`);
  button.setAttribute("aria-label", button.title);
  button.disabled = true;
  return button;
}

/**
 * { title, tools: [button…], actions: [button…], className } → { root,
 * titles, preview, card, cardTitle, cardSub, swap }. The caller fills titles
 * and preview; swap(fill) shows new card content: fill(pane) fills a fresh
 * pane (and may set the card's title), animated as Studio's card switches.
 */
export function buildSectionFrame({ title, tools = [], actions = [], className = "" }) {
  const root = el("div", `section-frame ${className}`.trim());

  const head = el("header", "section-head");
  const titles = el("div", "section-titles");
  titles.appendChild(el("h2", "lp-card-title section-title", title));
  head.appendChild(titles);
  const side = el("div", "section-actions");
  // The stage head's second group: inline on the desktop, the ⋯ menu stacked.
  const group = el("div", "stage-more-group");
  tools.forEach(tool => group.appendChild(tool));
  const history = el("div", "history-buttons");
  history.setAttribute("role", "group");
  history.setAttribute("aria-label", t("history.group"));
  history.append(historyButton("undo"), historyButton("redo"));
  group.appendChild(history);
  side.appendChild(group);
  actions.forEach(action => side.appendChild(action));
  const more = el("button", "icon-circle stage-more");
  more.type = "button";
  more.innerHTML = icon("more");
  more.title = t("section.more");
  more.setAttribute("aria-label", more.title);
  more.setAttribute("aria-expanded", "false");
  side.appendChild(more);
  head.appendChild(side);
  bindHeadMore(head, more);
  root.appendChild(head);

  const preview = el("div", "section-preview");
  root.appendChild(preview);

  const card = el("section", "section-card");
  refract(card);
  const cardHead = el("header", "lp-card-head");
  const cardTitles = el("div", "lp-card-titles");
  const cardTitle = el("h3", "lp-card-title");
  const cardSub = el("p", "lp-card-sub");
  cardTitles.append(cardTitle, cardSub);
  cardHead.appendChild(cardTitles);
  card.appendChild(cardHead);
  const body = el("div", "lp-card-body");
  card.appendChild(body);
  root.appendChild(card);

  const morph = createCardMorph(card, {
    // Only on screen: a section built while hidden has nothing to ease from.
    canAnimate: () => !reducedMotion() && typeof card.animate === "function" && card.getClientRects().length > 0,
    // Under the page (≤900px) the card is in flow: its rows move, its height follows.
    easeHeight: () => !isStacked()
  });

  function swap(fill) {
    morph.swap(() => {
      // The pane that left last time is gone by now; the one leaving now stays
      // until the next swap, hidden once its exit ends (.lp-pane without .is-active).
      body.querySelectorAll(".lp-pane:not(.is-active)").forEach(p => p.remove());
      body.querySelector(".lp-pane.is-active")?.classList.remove("is-active");
      const pane = el("div", "lp-pane section-pane is-active");
      body.appendChild(pane);
      fill(pane);
      body.scrollTop = 0;
      return pane;
    }, { head: cardHead });
  }

  return { root, titles, preview, card, cardTitle, cardSub, swap };
}
