# The kvapka page format (version 2)

A **page** is one report page as plain JSON. It says which visuals exist and where they sit. It holds no pixel positions: kvapka's layout engine works those out from the page and the theme. You can write a page by hand, or have an LLM write one, and then check it with `validate()` (see [Validation](#validation-and-normalization)).

For how to build pages in the app by dragging, see the [Drag and drop section of the README](../README.md#drag-and-drop).

The machine-readable part is [`schema/page-2.json`](schema/page-2.json) (JSON Schema, draft 2020-12). The schema covers shapes, literals and nesting. Some rules are beyond what a schema can say; they are marked **(validator)** below.

## The shape of a page

```json
{
  "format": "kvapka/page",
  "version": 2,
  "theme": "FULL_HD",
  "settings": { "maxPerRow": { "slicers": 7, "kpis": 6 }, "slicerColumnWidth": 290, "slicerColumnFill": false },
  "elements": { },
  "zones": { },
  "groups": [],
  "meta": {}
}
```

| key | rule |
|---|---|
| `format` | exactly `"kvapka/page"` |
| `version` | exactly `2` |
| `theme` | the id of the theme the page uses (a non-empty string). Zone keys are that theme's section ids. |
| `settings.maxPerRow.slicers`, `.kpis` | whole numbers from 1 to 12: how many fit in a band row |
| `settings.slicerColumnWidth` | a number ≥ 0, or `null` for the theme default |
| `settings.slicerColumnFill` | `true` or `false` |
| `settings.header` | optional: the page's header overrides `{ height, width, align, before }`, each `null` or missing for the theme's value. `height`, `width`: a number ≥ 0 (snapped to the theme's grid and clamped to its field bounds; `width` 0 = full width, otherwise at least 100). `align`: `"left"`, `"center"` or `"right"`. `before`: a section id (the header moves just before that section), `"end"` (last), an unknown id leaves the theme's position. A theme switch removes it. |
| `settings.headerText` | optional: the header's own text, a string of 1 to 120 characters (trimmed). Missing = the page's name, kept live (renaming the page renames an unset header). Not a layout input, and kept on a theme switch. Exported to Power BI as a text box. |
| `groups` | always `[]` (reserved) |
| `meta` | any JSON object. The **only** place where unknown keys are allowed (plus inside an element's `props`). |

Every other unknown key, at any level, is an error.

## Ids

Elements and containers share one id space. An id matches `^[a-z][a-z0-9_-]{0,39}$`: lower-case, starting with a letter, up to 40 characters. Every id is unique on the page **(validator)**. kvapka generates `el_xxxxxx` for elements and `ct_xxxxxx` for containers, but hand-written ids such as `revenue` or `region-filter` are fine. Zone keys are theme section ids and are not bound by the pattern.

## Elements

`elements` maps an id to what the visual is:

```json
"product": { "type": "slicer", "size": { "w": 400 }, "lock": ["w"], "props": {}, "styleOverrides": {} }
```

- **`type`** (required): a non-empty string. Known types are `slicer`, `kpi` and `chart`. Any other string is a valid **unknown type**: kvapka keeps it, saves it again and shows a labelled placeholder.
- **`size`** (optional): `{ "w": …, "h": … }` in canvas pixels. Each is a number above 0, or left out (`null` is not allowed in a saved page). A size without a lock is a *soft* size: a preference the layout may bend.
- **`lock`** (optional): a list drawn from `["w","h"]`, in that order, no duplicates. A locked axis is fixed, and must have a size on that axis **(validator)**.
- **`props`** (optional): an object. Unknown keys inside are kept. `props.title` (optional string, up to 120 characters, trimmed, no control characters) is the visual's title: shown on the canvas card and exported as the Power BI visual title. Without it the card shows its automatic name and nothing is exported.
  `props.slicerMode` (optional, slicers only): `"dropdown"` (one row, never spans) or `"list"` (Power BI's Basic list, can span rows; exported with mode `Basic`). Without it a slicer spanning more than one row is a list and any other a dropdown, so older pages need no change. `normalize()` drops any other value.
  `props.chartType` (optional, charts only): the chart's Power BI kind, one of `"barStacked"`, `"columnStacked"`, `"barClustered"`, `"columnClustered"`, `"line"`, `"area"`, `"areaStacked"`, `"pie"`, `"donut"`, `"table"`, `"treemap"`. It picks the exported `visualType` (`barChart`, `columnChart`, `clusteredBarChart`, `clusteredColumnChart`, `lineChart`, `areaChart`, `stackedAreaChart`, `pieChart`, `donutChart`, `tableEx`, `treemap`) and the canvas name. Without it a chart is a line chart, so older pages need no change. `normalize()` drops any other value.
  `props.sample` (optional object) is the dummy data the canvas draws the visual with in visual mode, not exported. Only these keys are kept: `xTitle`, `yTitle` (chart axis titles) and `label` (KPI), strings up to 40 characters, and `seed` (an integer 0 to 9999 that shuffles the generated numbers). Older keys (`series`, `categories`, `items`, `header`, `value`) are dropped on load. Strings are trimmed and have no control characters; empty values are dropped.
- **`styleOverrides`** (optional): `{}` only, reserved.

Every element must be placed in exactly one zone, once **(validator)**. A span (below) counts as one placement.

## Zones

`zones` maps a theme section id to a zone. The slicer section is always `"slicers"`; KPI sections are `kpi-1`, `kpi-2`…, chart sections `charts-1`…. Title sections have no zone. A zone has one of three kinds.

### band

The slicer band (horizontal placement) and every KPI section.

```json
{ "kind": "band", "rowHeight": 80, "rows": [["region", "date"], ["region", "product"]] }
```

`rows` is a list of rows, each a list of ids, left to right. A row is never empty (an empty zone is `"rows": []`). `rowHeight` is a number above 0 or `null` for the theme default; every row shares it unless `rowShares` says otherwise.

`rowShares` (optional, bands only) is a list of numbers, one per row, each above 0 and adding up to the number of rows (±0.001); missing or `null` means every row has share 1. It splits the band's fixed total (rows × `rowHeight` plus gaps) unevenly: row *i* is `rowHeight` × its share tall (on the 5 px step, never under the band's minimum height) and the last row takes what is left, so the band keeps its height. An edit that adds or removes a row drops it.

**Rows are explicit.** The rows are the ones the page says: kvapka never moves a card to another row on its own. A new row is made by dropping a card below the band's last row, and a click add goes to the last row while it has room, else into a new row. The only thing that rebuilds a band's rows from reading order is changing a per-row setting (`settings.maxPerRow`), which re-wraps that band. A band has as many rows as the page has height for; how many cards each row takes is a layout rule (see [Layout rules](#layout-rules)), not a format rule: a page with more is still valid.

**Spans.** The same id in consecutive rows means the element spans those rows. In the example `region` spans both rows. A span must cover consecutive rows, with no gap, and two spans may not cross, that is, A before B in one row but B before A in another **(validator)**. An id may not appear twice in one row. Slicers and KPIs can span; the span counts as a card in every row it covers.

### column

The slicer zone when the theme places slicers in a vertical column on the left or right.

```json
{ "kind": "column", "rowHeight": 80, "items": ["region", "date", "product"] }
```

`rowHeight` is kept only so switching back to a horizontal theme restores the band height; the column ignores it. The `column` kind is only valid for the key `slicers`.

### content

Every charts section: a list of top-level rows, each a tree of containers.

```json
{ "kind": "content", "rows": [
  { "id": "ct_r1", "dir": "row", "size": { "h": 300 }, "lock": ["h"], "children": [
    "trend",
    { "id": "ct_c1", "dir": "col", "size": { "w": 600 }, "lock": ["w"], "children": [
      "mix",
      { "id": "ct_r2", "dir": "row", "children": ["a", "b"] } ] } ] } ] }
```

A **container** is `{ id, dir, size?, lock?, children }`. `size` and `lock` work as on elements. Children are element ids or containers.

**Nesting.** `dir` alternates: a top-level row is `"row"`, its container children are `"col"`, theirs `"row"`, and so on. Containers nest to any depth. A nested container with fewer than two children (a top-level row may have one), and an empty top-level row, are errors.

## Which types go where

| zone | takes |
|---|---|
| `slicers` (band or column) | `slicer`, `kpi` |
| a KPI band | `kpi` |
| a content zone | `chart`, `kpi` |
| any zone | an unknown type |

A KPI can go anywhere and takes the rules of the zone it is in (see [Layout rules](#layout-rules)). Slicers stay in the slicer zone and charts in content zones **(validator)**. When `normalize` has to find a zone for an element, it only ever sends a KPI to a KPI band; a theme without KPI bands drops its KPIs.

## Layout rules

These come from the theme and the page settings. They are not checked by `validate`; the layout engine reports them, and kvapka refuses an edit that would break one.

**Band rows.**

- Every row takes at most `settings.maxPerRow` of the band's kind: `slicers` for the slicer band, `kpis` for a KPI band. There is one cap for all rows; a theme's old `secondRowMaxItems` is ignored when it loads and is not written.
- A spanning card counts in every row it covers.
- Rows are unlimited: only the per-row cap and the page height limit them. Every row is drawn; a band too tall for the page squeezes the charts below it, and past their minimum height the page does not fit. A theme's old `maxBandRows` and a KPI section's old `allowSecondRow` are ignored when they load and are not written. A page from kvapka 1 is wrapped at the one cap when it opens, so its cards may take one row more than they did then.
- A drop goes into the row under the pointer while that row is under its cap, whatever the other rows hold. The place in the row follows the card centres; the end of a row can always be reached. A new row is made only by dropping below the band's last row, and only while the page has the height for it. A card spans rows only through its span grip.
- These conditions reach the warning list under the band's name and the row's number: a row past the cap, and the last row at its cap (an info: the next card starts a new row).

**Band widths.** One rule for slicer and KPI bands. Each row is judged on its own, and a spanning card counts as a card in every row it covers.

- **Compact:** a row of at most three cards keeps the compact width (350 px in the slicer band, a KPI included; 250 px in a KPI band) or its own width, left-aligned. A card's own width is its locked width, else its soft width (a dragged size). With such a width in the row, it stays compact only while its cards and gaps take at most **half** of the band's width.
- **Fill:** any other row fills: its unlocked cards that don't span share what the locked cards and the spans leave, so the row ends at the band's right edge.
- **Soft widths** (decision H2) count like locks in the row rule, but bend: when a row's locked, soft and unlocked minimum widths overflow, the soft ones shrink proportionally (never below their minimum) before the row is reported. In a filling row with no card free of a width, the soft ones scale up to fill. Locked widths never change. A soft width holds until a card is added to its row (an insert, or a move from elsewhere): the row's soft widths then go back to auto, locked ones stay. The same goes for soft heights in a slicer column.
- Neighbours in a row are exactly one template gap apart. A row has a hole only before a spanning card (when its own cards left of the span end sooner than another row's) or at its right end: when the row is compact, when none of its cards after its last span (all of them, without a span) is unlocked, or when it ends in a span that another row holds back.
- Cards that can't fit at their minimum width make the page not fit (row 1 included). Locked widths that overflow a row are reported; a later row that doesn't fit, or a KPI band's first row that doesn't, makes the band draw nothing, and the export refuses the page. Nothing is drawn outside the band and cards never overlap.

**Band heights.** Every row of a band is `rowHeight` tall (or `rowHeight` × its `rowShares` entry), with the theme's small gap between rows. A card spanning rows *r* to *k* is as tall as those rows plus the gaps between them: (k − r + 1) × rowHeight + (k − r) × gap without shares. It has one width in all of them: its locked width, else its soft width (which doesn't bend), else the compact width. It stretches only when a row it covers fills but has no unlocked card of its own; then it takes that row's leftover, never so much that its other rows' unlocked cards drop below the compact width. Its x is the furthest right its left neighbours end in any of its rows, plus a gap. In a filling row that has an unlocked card right of the span, the extra width goes right of the span: its cards left of the span count at their compact or locked widths, so they don't push the span into its other rows. Cards left of a span widen past compact only while every row the span covers still gives its own unlocked cards the compact width; when no x keeps all of them at compact, the span sits where the narrowest of them is as wide as it can be (on the 5 px step). Cards right of it start a gap after it. When its rows can't fit their cards at those widths, the cards shrink as in a filling row, down to their minimums, and the span moves left only as far as those rows need.

**KPIs take the rules of their zone.**

- In the slicer band or column a KPI is slicer-like: the slicer row height and `minSlicerWidth` in the band, and the column's width and fill rules in the column.
- In a content zone it is chart-like but keeps the KPI minimums: 50 px wide and `kpiMinHeight` tall. A content row's minimum height is the largest minimum among its members, so a row of KPIs can be lower than a row with a chart.
- In a KPI band the KPI band rules apply.

**Nesting.** Content has no depth limit: any chart or group can be split left, right, top or bottom. A drop across a chart's container wraps the chart and the new card in a new container of the other direction; a drop across a group's edge puts the card beside the whole group. kvapka refuses a split only when the page would not fit (the small gap, the type minimums and the locks), and says which.

**Export order.** Power BI visuals are written charts first, then slicers, then KPIs. Within each type they follow the page's reading order: zones in theme section order, each zone left to right and top to bottom (a span at its first row; content depth-first). A KPI keeps the KPI z-order range wherever it sits.

## Validation and normalization

`validate(page)` in `assets/js/model/page.js` is strict and never throws. It returns `{ ok, errors: [{ path, code, message }] }`. `path` is a JSON Pointer such as `/zones/slicers/rows/1/0`; `code` is stable; `message` is English. It needs no theme.

`normalize(page, theme)` repairs a page against a theme. It returns `{ page, fixes: [{ path, code, message }] }`, never changes its input, and its result always passes `validate`. It does not re-wrap band rows or re-split content rows. Running it twice changes nothing the second time. It:

- makes the zones match the theme (adds missing ones, moves elements out of removed ones, turns the slicer zone into a band or a column to match the placement, keeping reading order);
- moves a slicer's lock (and a KPI's in the slicer zone) to the axis the placement uses;
- removes empty rows and one-child containers, keeps the first of a duplicate placement;
- places orphans: an element placed nowhere goes to the default zone of its type (the slicer zone, a KPI band or a content zone), an unknown type to the last content zone;
- snaps sizes to the theme step and drops invalid locks;
- replaces invalid or clashing ids.

### Error codes (`validate`)

| code | meaning |
|---|---|
| `not-object` | The page (or a value that must be an object) is not a JSON object. |
| `unknown-key` | A key that is not part of the format, outside `meta` and `props`. |
| `missing-key` | A required key is absent. |
| `bad-format` | `format` is not `"kvapka/page"`. |
| `bad-version` | `version` is not `2`. |
| `bad-theme` | `theme` is not a non-empty string. |
| `bad-settings` | `settings` is not an object. |
| `bad-max-per-row` | A `maxPerRow` value is not an integer from 1 to 12. |
| `bad-column-width` | `slicerColumnWidth` is not a number ≥ 0 or `null`. |
| `bad-column-fill` | `slicerColumnFill` is not a boolean. |
| `bad-header` | `header` is not an object, or one of its values is wrong (`height`/`width` not a number ≥ 0, `align` not left/center/right, `before` not a section id or `"end"`). An unknown key in it is `unknown-key`. |
| `bad-header-text` | `headerText` is not a string of 1 to 120 characters after trimming. |
| `bad-groups` | `groups` is not `[]`. |
| `bad-meta` | `meta` is not an object. |
| `bad-elements` | `elements` is not an object. |
| `bad-id` | An id does not match the id pattern. |
| `duplicate-id` | A container id repeats another id on the page. |
| `bad-element` | An element is not an object. |
| `bad-type` | `type` is not a non-empty string. |
| `bad-size` | A size is not an object, or `w`/`h` is not a number above 0. |
| `bad-lock` | `lock` is not a list drawn from `["w","h"]` in that order without duplicates. |
| `lock-without-size` | A locked axis has no size on that axis. |
| `bad-props` | `props` is not an object. |
| `bad-title` | `props.title` is not a string. |
| `bad-slicer-mode` | `props.slicerMode` is not `"dropdown"` or `"list"`. |
| `bad-chart-type` | `props.chartType` is not one of the chart kinds. |
| `bad-sample` | `props.sample` is not an object, has an unknown key, or a value of the wrong type or over its cap. |
| `bad-style-overrides` | `styleOverrides` is not `{}`. |
| `bad-zones` | `zones` is not an object. |
| `bad-zone-key` | A zone key is empty. |
| `bad-zone` | A zone is not an object. |
| `bad-zone-kind` | Unknown `kind`, or a kind that does not fit the key (`column` and `content` cannot use the other's key). |
| `bad-row-height` | `rowHeight` is not a number above 0 or `null`. |
| `bad-row-shares` | `rowShares` is not one number above 0 per row adding up to the row count. |
| `bad-rows` | `rows` (or a band row) is not a list. |
| `bad-items` | A column's `items` is not a list. |
| `empty-row` | A band row or top-level content row has no members. |
| `bad-ref` | A placement is not an id string (or a top-level content row is a bare id). |
| `unknown-element` | A placement names an id that has no element. |
| `duplicate-placement` | An element is placed twice (twice in one row, in two zones, or twice in a column). |
| `unplaced-element` | An element is placed nowhere. |
| `span-gap` | A span skips a row. |
| `span-cross` | Two spans swap order between rows. |
| `bad-container` | A container is not an object. |
| `bad-dir` | `dir` is not `"row"` or `"col"`. |
| `dir-not-alternating` | A top-level row is not `row`, or a container has the same direction as its parent. |
| `bad-children` | `children` is not a list. |
| `small-container` | A nested container has fewer than 2 children. |
| `type-not-allowed` | The element's type does not belong in that zone. |

### Fix codes (`normalize`)

| code | meaning |
|---|---|
| `unknown-key-dropped` | An unknown key was removed. |
| `header-repaired` | `format`, `version`, `theme` or `groups` was reset. |
| `settings-repaired` | `settings` was filled in or clamped (theme defaults for the caps); a `header` keeps only its valid non-null keys and is dropped when none is left. |
| `meta-repaired` | `meta` was not an object and became `{}`. |
| `id-replaced` | An invalid or clashing id was replaced with a generated one. |
| `element-dropped` | An element with no valid type, or with no zone that takes it, was removed. |
| `element-repaired` | `props` or `styleOverrides` was reset, or `props.title` was dropped (not a string) or cleaned and cut to 120 characters, or `props.sample` was cleaned (unknown or old keys dropped, values cut to their caps) or dropped. |
| `size-dropped` | An invalid size was removed. |
| `size-snapped` | A size was rounded to the theme step. |
| `lock-dropped` | A lock that was invalid or had no size was removed. |
| `lock-axis-changed` | The lock of a slicer, or of a KPI in the slicer zone, moved to the axis the placement uses (`w` in a band, `h` in a column). |
| `zone-added` | A zone the theme has was missing and was added empty. |
| `zone-repaired` | A zone's `kind` was guessed, its `rowHeight` reset, or its `rowShares` dropped (wrong length or a value not above 0) or rescaled (wrong sum). |
| `zone-kind-changed` | A zone changed kind to match the theme (band ↔ column, content). |
| `zone-removed` | A zone the theme no longer has was removed; its elements were moved. |
| `element-moved` | An element in the wrong zone, or in a removed zone, moved to the first default zone for its type. |
| `orphan-placed` | An element placed nowhere was added to the default zone for its type. |
| `placement-dropped` | A placement with no element behind it was removed. |
| `duplicate-placement-dropped` | A second placement of an element was removed; the first stays. |
| `span-repaired` | A span with a gap or a crossing was shortened. |
| `empty-row-removed` | An empty row was removed. |
| `container-added` | A bare id at the top of a content zone was wrapped in a row. |
| `container-removed` | An empty or broken container was removed. |
| `container-unwrapped` | A container with one child was replaced by that child. |
| `dir-fixed` | A container's direction was set to the alternating one. |

## A full example

```json
{
  "format": "kvapka/page",
  "version": 2,
  "theme": "FULL_HD",
  "settings": { "maxPerRow": { "slicers": 7, "kpis": 6 }, "slicerColumnWidth": 290, "slicerColumnFill": false },
  "elements": {
    "region":  { "type": "slicer" },
    "date":    { "type": "slicer" },
    "product": { "type": "slicer", "size": { "w": 400 }, "lock": ["w"] },
    "rev":     { "type": "kpi", "props": {} },
    "trend":   { "type": "chart" },
    "mix":     { "type": "chart" },
    "top10":   { "type": "chart", "size": { "h": 260 } },
    "map":     { "type": "map" }
  },
  "zones": {
    "slicers":  { "kind": "band", "rowHeight": 80, "rows": [["region", "date"], ["region", "product"]] },
    "kpi-1":    { "kind": "band", "rowHeight": 90, "rows": [["rev"]] },
    "charts-1": { "kind": "content", "rows": [
      { "id": "ct_r1", "dir": "row", "children": [
        "trend",
        { "id": "ct_c1", "dir": "col", "children": ["mix", "top10"] } ] },
      { "id": "ct_r2", "dir": "row", "children": ["map"] } ] }
  },
  "groups": [],
  "meta": { "author": "me" }
}
```

Here `region` spans the two slicer rows, `product` has a locked width of 400 px, `top10` has a soft height of 260 px, and `map` is an unknown type, so it shows as a placeholder.
