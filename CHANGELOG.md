# Changelog

All notable changes to kvapka are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and kvapka uses [Semantic Versioning](https://semver.org/).

## [1.0.0] – 2026-12-08

The first public release: kvapka is redesigned from the ground up.

### Added

- **Visual mode.** A Layout | Visuals switch in the stage corner draws every element the way Power BI does, as crisp vector graphics with sample data that you can shuffle. This covers stacked and clustered bar and column charts, line, area, stacked area, pie, donut, treemap and table, plus dropdown and list slicers and KPI cards.
- **Power BI chart kinds.** Pick a kind for each chart. It is exported as that Power BI visual.
- **Company themes.** Upload a Power BI theme (`.json`) to use your company's colours and fonts in visual mode. A kvapka default theme ships with the app.
- **Customize Elements.** Style each visual type and chart kind, the page header and the page background. The styles show on the canvas and are exported to PBIR.
- **Custom Layout.** A visual editor for templates: canvas, margins, gaps, header, slicer and KPI bands. Drag sections to reorder them, and delete custom layouts from their chips.
- **Page header.** A text element on the canvas that you can resize, align and drag between sections. It is exported as a Power BI text box.
- **Editable visual titles**, exported to PBIR.
- **Edit the project as JSON** in a side panel opened from the Project menu. Every error is reported with its path.
- **Smart camera.** The canvas zooms and pans to frame the selection in the free space beside the panels.
- **Small windows.** A bottom bar and a bottom sheet replace the side panel at 900 px and narrower.
- **Page pills.** Rename them inline, reorder them by dragging, and use the ⋯ menu.
- **Drag and drop everywhere.** Drop targets show a live, validated preview. Content nests to any depth, bands have unlimited rows, cards can span rows, and KPIs can be placed in every zone.
- **Resizing.** Drag the seams between band cards and rows to trade size between neighbours. Resizing beside a group scales the whole group.
- **Keyboard moves.** <kbd>Ctrl</kbd>+<kbd>Arrow</kbd> moves the selected element, with the same checks as a drag.
- **Vertical layouts** can fill the slicer column's height.
- The **v2 page format** with a JSON Schema and a [format guide](docs/page-format.md). Projects and sessions from earlier versions open automatically.

### Changed

- **A new interface:** a left strip with Studio, Layout and Elements, one floating card, and the canvas on a floating stage. The top bar is gone.
- Liquid-glass surfaces and buttons, with one consistent motion language. Every change of size, position or content is animated.
- **The new kvapka mark** replaces the drop logo.
- A new page starts with a stacked bar chart and a line chart.
- Vertical built-in layouts let the slicer column narrow to 110 px (FULL HD) and 90 px (HD), and their slicers start 70 px tall.
- Exported visuals follow the page's reading order.

### Fixed

- Many layout, drag-and-drop, resizing and export fixes from the redesign. Short slicer and KPI rows stay compact, and widths that don't fit are refused with a reason.

[1.0.0]: https://github.com/ttranka99/kvapka/releases/tag/v1.0.0
