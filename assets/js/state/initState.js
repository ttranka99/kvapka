import * as state from "./state.js";
import { migrate } from "../model/migrate.js";
import { normalize } from "../model/page.js";
import { clone, own } from "../model/util.js";

// A fresh page for the active theme, as a v2 page. It is written in today's
// template shape (the v1 snapshot) and carried over by migrate(), so the
// defaults stay the ones the app has always started with.
//
// keepKpis (Reset layout): the KPI zones, their cards and rowHeights stay as
// they are, as on dev; only the slicers and chart rows are reseeded.
export function initState({ keepKpis = false } = {}) {
    const theme = state.activeTheme;
    const before = keepKpis ? state.getPage() : null;
    const page = seededPage(theme);

    if (before) {
        // Swap the fresh KPI zones (and their cards) for the ones on the page.
        // An id the page places but doesn't define is skipped: normalize()
        // below drops such a placement anyway.
        const kpiKeys = theme.sections.filter(s => s.type === "kpi").map(s => s.id);
        const zoneIds = z => (z?.kind === "band" ? z.rows.flat() : []);
        kpiKeys.forEach(key => {
            zoneIds(page.zones[key]).forEach(id => { delete page.elements[id]; });
            const zone = own(before.zones, key);
            if (!zone) return;
            page.zones[key] = clone(zone);
            zoneIds(zone).forEach(id => {
                const el = own(before.elements, id);
                if (el) page.elements[id] = clone(el);
            });
        });
    }

    state.setPage(normalize(page, theme).page);
    state.setWarnings([]);
}

/**
 * A fresh page for `theme` (a normalized theme), as initState() makes it,
 * without touching live state. The blank-project check (state/tabs.js
 * serializeBlankTabs) compares against it. `chartRows`: how many chart rows
 * of two (Custom Layout's sample page shows more than the one a page starts with).
 */
export function freshPage(theme, { chartRows = 1 } = {}) {
    return normalize(seededPage(theme, chartRows), theme).page;
}

// The default page in the v1 snapshot shape, carried over by migrate(). Not
// normalized yet.
function seededPage(theme, chartRowCount = 1) {
    //
    // Default slicers
    //
    // Sizes are null: computed automatically (width in the horizontal row,
    // height in the vertical column).
    const slicers = Array.from({ length: 3 }, () => ({ width: null, height: null, locked: false }));

    //
    // Default KPI cards: each KPI band the theme defines starts with its
    // defaultCount blanks.
    //
    const kpiBands = {};
    theme.sections
        .filter(s => s.type === "kpi")
        .forEach(s => {
            kpiBands[s.id] = Array.from({ length: s.defaultCount > 0 ? s.defaultCount : 0 }, () => ({ width: null, height: null, locked: false }));
        });

    //
    // Default chart rows: two charts per row (one row on a new page), height
    // computed automatically.
    //
    const chartRows = Array.from({ length: chartRowCount }, () => ({ height: null, locked: false, items: [{}, {}] }));

    const page = migrate({
        slicers,
        kpiBands,
        chartRows,
        warnings: [],
        activeTemplate: theme.id,
        theme: clone(theme),
        maxSlicers: theme.defaultSlicersPerRow,
        maxKpis: theme.defaultKpisPerRow,
        slicerColumnWidth: theme.slicerColumnWidth,
        slicerRowHeight: theme.slicerHeight,
        slicerColumnFill: false,
        kpiBandHeights: {}
    }).page;

    // Each row's pair starts as a stacked bar chart and a line chart. migrate()
    // places the charts in row order, so the element order is the pair order.
    Object.values(page.elements)
        .filter(el => el.type === "chart")
        .forEach((el, i) => { el.props = { ...el.props, chartType: DEFAULT_CHART_KINDS[i % 2] }; });
    return page;
}

const DEFAULT_CHART_KINDS = ["barStacked", "line"];
