// assets/js/export/visualTemplates.js
//
// Styling templates for exported Power BI visuals, copied verbatim from the
// reference PBIR export in assets/demo/visuals/. Only the reusable `visual`
// block is kept. `name` and `position` are generated per export, and
// data-specific values (like the demo card's 'Profit' title) are stripped.

export const VISUAL_SCHEMA =
  "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/visualContainer/2.10.0/schema.json";

export const PAGE_SCHEMA =
  "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/page/2.1.0/schema.json";

export const PAGES_SCHEMA =
  "https://developer.microsoft.com/json-schemas/fabric/item/report/definition/pagesMetadata/1.1.0/schema.json";

// The one drop shadow every visual exports by default (the chart's look:
// centred, the theme background 30 % darker). Matches shadow() in
// visuals/styleFields.js.
const DROP_SHADOW = [
  {
    properties: {
      show: { expr: { Literal: { Value: "true" } } },
      color: {
        solid: {
          color: { expr: { ThemeDataColor: { ColorId: 0, Percent: -0.3 } } }
        }
      },
      preset: { expr: { Literal: { Value: "'Center'" } } }
    }
  }
];

// From assets/demo/visuals/9d968fb9c05ebcd942a0 (slicer)
export const SLICER_TEMPLATE = {
  visualType: "slicer",
  objects: {
    data: [
      {
        properties: {
          mode: { expr: { Literal: { Value: "'Dropdown'" } } }
        }
      }
    ],
    header: [
      {
        properties: {
          fontFamily: { expr: { Literal: { Value: "'Arial'" } } },
          background: {
            solid: {
              color: { expr: { ThemeDataColor: { ColorId: 0, Percent: 0 } } }
            }
          }
        }
      }
    ],
    pendingChangesIcon: [
      {
        properties: {
          show: { expr: { Literal: { Value: "false" } } }
        }
      }
    ],
    items: [
      {
        properties: {
          fontFamily: { expr: { Literal: { Value: "'Arial'" } } },
          textSize: { expr: { Literal: { Value: "12D" } } },
          background: {
            solid: {
              color: { expr: { ThemeDataColor: { ColorId: 0, Percent: 0 } } }
            }
          }
        }
      }
    ]
  },
  visualContainerObjects: {
    border: [
      {
        properties: {
          show: { expr: { Literal: { Value: "true" } } },
          color: {
            solid: {
              color: { expr: { ThemeDataColor: { ColorId: 0, Percent: 0 } } }
            }
          },
          radius: { expr: { Literal: { Value: "8D" } } }
        }
      }
    ],
    dropShadow: DROP_SHADOW
  },
  drillFilterOtherVisuals: true
};

// From assets/demo/<page>/visuals/.../visual.json (card / KPI);
// the demo's data-specific title text ('Profit') is omitted.
export const KPI_TEMPLATE = {
  visualType: "card",
  objects: {
    labels: [
      {
        properties: {
          fontSize: { expr: { Literal: { Value: "14D" } } },
          bold: { expr: { Literal: { Value: "true" } } },
          fontFamily: { expr: { Literal: { Value: "'Arial'" } } },
          color: {
            solid: {
              color: { expr: { ThemeDataColor: { ColorId: 1, Percent: 0 } } }
            }
          }
        }
      }
    ],
    categoryLabels: [
      {
        properties: {
          fontSize: { expr: { Literal: { Value: "11D" } } },
          fontFamily: { expr: { Literal: { Value: "'Arial'" } } },
          color: {
            solid: {
              color: { expr: { ThemeDataColor: { ColorId: 1, Percent: 0 } } }
            }
          }
        }
      }
    ]
  },
  visualContainerObjects: {
    title: [
      {
        properties: {
          show: { expr: { Literal: { Value: "false" } } },
          fontSize: { expr: { Literal: { Value: "11D" } } }
        }
      }
    ],
    padding: [
      {
        properties: {
          left: { expr: { Literal: { Value: "5D" } } },
          top: { expr: { Literal: { Value: "5D" } } },
          right: { expr: { Literal: { Value: "5D" } } },
          bottom: { expr: { Literal: { Value: "5D" } } }
        }
      }
    ],
    border: [
      {
        properties: {
          show: { expr: { Literal: { Value: "true" } } },
          color: {
            solid: {
              color: { expr: { Literal: { Value: "'#FFFFFF'" } } }
            }
          },
          radius: { expr: { Literal: { Value: "10D" } } }
        }
      }
    ],
    dropShadow: DROP_SHADOW,
    visualHeader: [
      {
        properties: {
          foreground: {
            solid: {
              color: { expr: { ThemeDataColor: { ColorId: 0, Percent: 0 } } }
            }
          }
        }
      }
    ]
  },
  drillFilterOtherVisuals: true
};

// From assets/demo/visuals/383880213297d2b27fe5 (lineChart). Used for all
// charts; users can swap the visual type in Power BI and the container
// styling carries over.
export const CHART_TEMPLATE = {
  visualType: "lineChart",
  visualContainerObjects: {
    padding: [
      {
        properties: {
          top: { expr: { Literal: { Value: "15D" } } },
          left: { expr: { Literal: { Value: "15D" } } },
          right: { expr: { Literal: { Value: "15D" } } },
          bottom: { expr: { Literal: { Value: "15D" } } }
        }
      }
    ],
    title: [
      {
        properties: {
          show: { expr: { Literal: { Value: "true" } } },
          fontFamily: { expr: { Literal: { Value: "'Arial'" } } },
          fontSize: { expr: { Literal: { Value: "13D" } } }
        }
      }
    ],
    // From the sample report: Power BI's own charts hide the subtitle.
    subTitle: [
      {
        properties: {
          show: { expr: { Literal: { Value: "false" } } }
        }
      }
    ],
    border: [
      {
        properties: {
          show: { expr: { Literal: { Value: "true" } } },
          color: {
            solid: {
              color: { expr: { ThemeDataColor: { ColorId: 0, Percent: 0 } } }
            }
          },
          radius: { expr: { Literal: { Value: "10D" } } }
        }
      }
    ],
    dropShadow: DROP_SHADOW,
    visualTooltip: [
      {
        properties: {
          show: { expr: { Literal: { Value: "true" } } }
        }
      }
    ],
    stylePreset: [
      {
        properties: {
          name: { expr: { Literal: { Value: "'None'" } } }
        }
      }
    ]
  },
  drillFilterOtherVisuals: true
};

// The chart kinds (v10, model/ops.js CHART_KINDS): each kind's visualType and
// the objects it adds over CHART_TEMPLATE, read from the sample report's
// visual.json files. Only the table has any: its grid, as Power BI writes it.
export const CHART_KIND_PBIR = {
  barStacked: { visualType: "barChart" },
  columnStacked: { visualType: "columnChart" },
  barClustered: { visualType: "clusteredBarChart" },
  columnClustered: { visualType: "clusteredColumnChart" },
  line: { visualType: "lineChart" },
  area: { visualType: "areaChart" },
  areaStacked: { visualType: "stackedAreaChart" },
  pie: { visualType: "pieChart" },
  donut: { visualType: "donutChart" },
  table: {
    visualType: "tableEx",
    objects: {
      grid: [
        {
          properties: {
            gridHorizontal: { expr: { Literal: { Value: "true" } } },
            gridHorizontalColor: {
              solid: {
                color: { expr: { ThemeDataColor: { ColorId: 0, Percent: -0.2 } } }
              }
            }
          }
        }
      ]
    }
  },
  treemap: { visualType: "treemap" }
};

// The page header's text box: bold, Power BI's default font and colour
// (null), no background. The header has no card, so no shadow either.
export const HEADER_TEXT_STYLE = { bold: true, fontSize: 18, fontFamily: null, color: null };

/** A textbox visual holding one run of `text` in `style`. */
export function textboxVisual(text, style = HEADER_TEXT_STYLE) {
  const textStyle = {};
  if (style.bold) textStyle.fontWeight = "bold";
  textStyle.fontSize = style.fontSize + "pt";
  if (style.fontFamily !== null) textStyle.fontFamily = style.fontFamily;
  if (style.color !== null) textStyle.color = style.color;
  return {
    visualType: "textbox",
    objects: {
      general: [{ properties: { paragraphs: [{ textRuns: [{ value: text, textStyle }] }] } }]
    },
    visualContainerObjects: {
      background: [{ properties: { show: { expr: { Literal: { Value: "false" } } } } }]
    },
    drawVisualHeader: false
  };
}
