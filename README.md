<p align="center">
  <img src="assets/img/favicon/favicon.svg" alt="kvapka logo" width="96" />
</p>

<h1 align="center">kvapka</h1>

<p align="center">
  <strong>Power BI report layout designer</strong><br />
  Design Power BI report layouts in your browser: pick a template, arrange visuals and themes,
  then export a PBIR project ready to open in Power BI Desktop.
</p>

<p align="center">
  <img alt="Version 1.0.0" src="https://img.shields.io/badge/version-1.0.0-2b3038" />
  <img alt="MIT licence" src="https://img.shields.io/badge/licence-MIT-2b3038" />
  <img alt="Vanilla JS" src="https://img.shields.io/badge/vanilla-JS-2b3038" />
</p>

<p align="center"><a href="https://kvapka-app.cz"><strong>Open kvapka →</strong></a></p>

<p align="center">
  <img src="assets/img/screenshot.png" alt="kvapka in visual mode: a FULL HD page with three slicers, a stacked bar chart and a line chart" width="800" />
</p>

> 🇨🇿 The app is in Czech by default and has an English UI too. Switch with the CS / EN item in the left strip, or open it with `?lang=en` / `?lang=cs`.

---

## What it is

kvapka is a static web app that helps you plan the grid of a Power BI report page: the header, slicers, KPI cards and chart rows. It calculates exact positions and sizes, then exports placeholder visuals in the **PBIR** format that Power BI Desktop reads.

- **Runs entirely in the browser.** There is no backend, no account and no tracking.
- **Nothing to install.** Open it in a browser and start designing.
- **Self-hosted fonts.** The app makes no requests to third parties.

## Features

- **Templates** for FULL HD and HD pages, with slicers in a band at the top or in a column on the left. Build your own in **Custom Layout**: canvas, margins, gaps, header, slicer and KPI bands, drag sections to reorder them.
- **Visual library.** Slicers, KPI cards and every common Power BI chart kind: stacked and clustered bar and column, line, area, stacked area, pie, donut, treemap and table. Search it with <kbd>/</kbd>, add by click or drag.
- **Visual mode.** The Layout | Visuals switch in the stage corner draws each visual as Power BI does, with sample data you can shuffle, so you can judge the page before any data exists.
- **Company themes.** Upload a Power BI theme to see your colours and fonts. **Customize Elements** styles each visual type, the page header and the page background, and the styles go into the export.
- **Drag and drop** with a live preview of where a card lands, neighbours that make room and a clear reason when something doesn't fit. See [Drag and drop](#drag-and-drop).
- **Precise sizes.** Drag the seams between cards and rows to resize, snapped to a 5 px grid. Lock a size with the padlock. Click a card to see its exact position and size.
- **Smart camera.** The canvas zooms to the selection and keeps clear of the panels. It works on small windows too, with a bottom bar and sheet.
- **Multiple pages** as pills: rename inline, reorder by dragging, each page with its own template.
- **Export to Power BI.** One zip holds every page as a PBIR `definition/pages` folder, with titles, styles and the page header.
- **Projects.** Save and open all your pages as a `.kvapka.json` file, or edit the whole project as JSON in a side panel. Autosave keeps your work in the browser.
- **Undo / redo**, keyboard shortcuts, a notifications panel, and a Czech and English UI.

## How it works

1. **Pick a template.** In **Studio**, the Template card sets the resolution, where the slicers go and how many fit in a row. Make your own in **Custom Layout**.
2. **Add and arrange visuals.** Add slicers, KPIs and charts from the visual library by clicking or dragging. Drag cards to move them, drag the seams to resize, and switch to **Visuals** to see them with sample data.
3. **Style them.** In **Customize Elements**, upload your Power BI theme and adjust each visual type.
4. **Export.** **Export Layout** downloads a zip with every page, ready to go into a Power BI project.

## Drag and drop

Press a card and drag it (it lifts after 4 px). A placeholder shows where it will land and its exact size, and the neighbours slide aside. Release to drop. Esc, or releasing off the canvas, cancels. Every drop is one undo step.

- **Add.** Drag a visual from the library onto the canvas. A click adds it at the default spot.
- **Drop spots.** The left or right edge of a chart puts two cards side by side, the top or bottom edge stacks them, a gap inserts between cards, and a strip below a band or between rows starts a new row. Content nests to any depth; a split is refused only when the page would not fit.
- **Band rows and spans.** Slicers and KPIs sit in bands with as many rows as you need. The grip on a card's bottom edge spans it across several rows.
- **KPIs anywhere.** A KPI follows the rules of where it lands: under the slicers it joins the KPI band, among the charts it acts like a chart, in the slicer row or column it acts like a slicer.
- **The header** can be dragged between sections and to either side.
- **Sizes.** A locked size travels with the card. An unlocked size resets to auto.
- **Refusals.** If a drop can't fit, the placeholder turns red, the card shakes, blocking cards pulse and a tooltip gives the reason.
- **Keyboard.** <kbd>Ctrl</kbd>+<kbd>Arrow</kbd> moves the selected card one step, with the same checks.

## Page format

A page is stored as plain JSON (version 2): which visuals exist and how they nest, with no pixel positions, because the layout engine works those out. Read the [page format guide](docs/page-format.md) or use the [JSON Schema](docs/schema/page-2.json) to write or validate pages by hand or with an LLM.

## Importing into Power BI (PBIR)

The export contains the `definition/pages` folder of a Power BI project in PBIR format. It is **not** a `.pbix` file and can't be opened directly.

1. In Power BI Desktop, save the report as a Power BI project (`.pbip`) in PBIR format. If your version lists *"Power BI Project (.pbip) save option"* and *"Store reports using enhanced metadata format (PBIR)"* under Preview features, turn them on first.
2. Close Power BI Desktop.
3. Back up the project folder, then delete the `definition/pages` folder inside `<name>.Report`.
4. Unzip the export into `<name>.Report`, so its `definition/pages` takes that place.
5. Open the `.pbip` again and fill the placeholder visuals with your fields.

> [!WARNING]
> The export replaces **all** of the report's pages, so a new, empty report is the safest place to start.

## Keyboard shortcuts

| Keys | Action |
| --- | --- |
| <kbd>Ctrl</kbd>+<kbd>S</kbd> | Save the project |
| <kbd>Ctrl</kbd>+<kbd>E</kbd> | Export for Power BI |
| <kbd>Ctrl</kbd>+<kbd>Z</kbd> | Undo |
| <kbd>Ctrl</kbd>+<kbd>Y</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>Z</kbd> | Redo |
| <kbd>Delete</kbd> / <kbd>Backspace</kbd> | Remove the selected element |
| <kbd>Esc</kbd> | Clear the selection, or cancel a move in progress |
| <kbd>←</kbd> <kbd>↑</kbd> <kbd>→</kbd> <kbd>↓</kbd> | Select the neighbouring element |
| <kbd>Ctrl</kbd>+<kbd>←</kbd> <kbd>↑</kbd> <kbd>→</kbd> <kbd>↓</kbd> | Move the selected element |
| <kbd>F2</kbd> | Rename the focused page |
| <kbd>[</kbd> | Expand or collapse the left panel |
| <kbd>/</kbd> | Search the visuals |
| <kbd>V</kbd> | Switch between Layout and Visuals |
| <kbd>Ctrl</kbd>+<kbd>0</kbd> | Show the whole page |
| <kbd>?</kbd> | Open Help |

On macOS, use <kbd>⌘</kbd> in place of <kbd>Ctrl</kbd>.

## Project structure

```text
index.html            the app shell and icon sprite
privacy.html          privacy policy (CS / EN)
terms.html            terms of use (CS / EN)
CHANGELOG.md          what changed in each release
docs/                 the v2 page format guide and its JSON Schema
assets/
  style.css           app styles
  elements.css        Customize Elements styles
  theme-editor.css    Custom Layout styles
  fonts/              self-hosted Plus Jakarta Sans (SIL OFL)
  img/                logo, favicons, screenshot and social image
  js/
    app.js            entry point
    version.js        the running version (single source of truth)
    model/            page model (v2): validation, ops, reflow, migration
    layout/           the pure layout engine: bands, columns, content, diagnostics
    dnd/              drag-and-drop: drop targets, validation, feedback, keyboard moves
    events/           resize, edit and add/remove handlers
    visuals/          the visual types, their vector drawings and sample data
    elements/         Customize Elements: style controls and the Power BI theme
    theme/            templates, Custom Layout and the theme stores
    export/           Power BI PBIR export and the zip writer
    state/            app state, undo history, autosave, project files, pages
    i18n/             translation runtime and locale files (cs, en)
    ui/               the shell: strip, card, stage, camera, dialogs, menus, motion
```

## Translations

All UI text lives in `assets/js/i18n/locales/`. To add a language:

1. Copy `en.js` to `<code>.js` and translate the values. Keep the keys as they are.
2. Import it and add it to `LOCALES` in `assets/js/i18n/i18n.js`.

`{name}` marks a value the app fills in. You can move it anywhere in the sentence, but keep it. A string can also be a plural set (`{ one, few, many, other }`), chosen by its `{count}`.

## Versioning

kvapka follows [Semantic Versioning](https://semver.org/). The version shown in the app comes from [`assets/js/version.js`](assets/js/version.js). Each release adds a [CHANGELOG](CHANGELOG.md) entry and gets a matching `vX.Y.Z` git tag.

## Feedback and contributing

Found a bug or have an idea? [Open an issue](https://github.com/ttranka99/kvapka/issues/new). You can also use the **Report a bug** and **Suggest an idea** links in the app's About panel, which fill in your version for you.

## Privacy

Your pages, templates and settings are stored only in your browser's `localStorage`. Nothing is sent to a server. See the [privacy policy](privacy.html) and [terms of use](terms.html).

## Licence

kvapka is released under the [MIT licence](LICENSE). © 2026 Tien Tran.

The bundled [Plus Jakarta Sans](assets/fonts/OFL.txt) font is licensed under the SIL Open Font License 1.1.
