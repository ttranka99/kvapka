import * as state from "./state.js";
import { migrate } from "../model/migrate.js";
import { normalize } from "../model/page.js";

// A fresh page for the active theme, as a v2 page. It is written in today's
// template shape (the v1 snapshot) and carried over by migrate(), so the
// defaults stay the ones the app has always started with.
export function initState() {
    const theme = state.activeTheme;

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
    // Default chart rows: two charts in the first row, height computed
    // automatically.
    //
    const chartRows = [{ height: null, locked: false, items: [{}, {}] }];

    const { page } = migrate({
        slicers,
        kpiBands,
        chartRows,
        warnings: [],
        activeTemplate: theme.id,
        theme: JSON.parse(JSON.stringify(theme)),
        maxSlicers: theme.defaultSlicersPerRow,
        maxKpis: theme.defaultKpisPerRow,
        slicerColumnWidth: theme.slicerColumnWidth,
        slicerRowHeight: theme.slicerHeight,
        slicerColumnFill: false,
        kpiBandHeights: {}
    });

    state.setPage(normalize(page, theme).page);
    state.setWarnings([]);
}
