---
name: charts-visual
description: >
  The chart visual contract: ChartType enum values, ChartOptions / ChartTextStyle type shapes,
  plus the styling-decision rules — title / legend / font-size hierarchy, axis scale derivation,
  data-label density, series colors. Read whenever a chart task needs a chart-type value, the
  options type shape, or a styling / axis-scale / data-label decision. Triggers on: 图表样式 /
  配色 / 系列颜色 / 字号 / 坐标轴刻度 / scale / 数据标签 / 图例; "chart styling / colors /
  axis scale / data labels / legend / fonts". Loaded with charts-create for every chart creation,
  and with charts-edit only when an edit changes a visual attribute (not for a pure setDataRange rebind).
---

# Sheet Charts — Visual Contract (Chart Types, Options Shape & Styling Rules)

> **This reference is the single source of truth for the chart *visual* layer:** the `ChartType`
> enum values, the `ChartOptions` / `ChartTextStyle` type shapes, and every styling decision —
> title / legend / font-size hierarchy, axis scale derivation, data-label density, series colors.
> Read it whenever a chart task needs a chart-type value, the options type shape, or a
> styling / axis-scale / data-label decision. **charts-create** always loads this file together with
> itself (creation must apply full styling in the same `newChart` call — see system prompt rule 12),
> and **charts-edit** loads it whenever an edit touches a visual attribute (not for a pure
> `setDataRange` rebind). The chart *method* signatures (`Sheet.newChart` / `EmbeddedChart`) live in
> **sheet-api-reference**; how to build / place / delete a chart lives in **charts-create** /
> **charts-edit** / **charts-delete**.

## Structured WARN lines from `[log]` (protocol reminder)

Chart operations may emit `[WARN:<level>:<code>] {json}` lines in the `[log]` section of the
`run_command` result. The full code table and reading protocol live in **charts-create** — read it
before your first chart run in this task. In particular, an `error`-level line (e.g.
`ERR_SCALE_NOT_FINITE` from a NaN axis bound) means the payload was rejected and the chart did
**not** land as intended; retry with fixed parameters instead of proceeding. Exception: the
post-create checks `CHART_DATA_RANGE_EMPTY` / `CHART_AXIS_SCALE_NO_OVERLAP` / `CHART_DATA_TEXT_NUMBERS`
reject nothing — the chart exists; handle them as their rows in charts-create say.

## Chart type contract — `ChartType` enum values

These are the accepted `chartType` string values for `sheet.newChart(...)`. Pass the string directly
(e.g. `'LINE'`). The combo entries carry usage notes — full combo patterns live in **charts-create**.

```typescript
ChartType: {
  AREA: "AREA";
  LINE: "LINE";
  RADAR: "RADAR";
  SCATTER: "SCATTER";
  PIE: "PIE";
  DOUGHNUT: "DOUGHNUT";
  BAR: "BAR";
  COLUMN: "COLUMN";
  PIE_OF_PIE: "PIE_OF_PIE";
  BUBBLE: "BUBBLE";
  /** Custom combo chart — MUST be used together with ChartOptions.series[i].type / .axis.
   *  If every series omits `type`, the backend falls back to its built-in default and
   *  renders **all series as clustered columns** (a semantically neutral fallback;
   *  it does NOT auto-add a line or area, which is rarely what the user wants).
   *  Always set series[i].type / .axis explicitly, OR switch to one of the three
   *  Excel presets below. See **charts-create** (Combo Charts) for the recommended patterns. */
  CUSTOM_COMBO: "CUSTOM_COMBO";
  /** Excel preset combo — clustered column + line, sharing one y-axis. The last series defaults to the line. */
  CLUSTERED_COLUMN_AND_LINE_COMBO: "CLUSTERED_COLUMN_AND_LINE_COMBO";
  /** Excel preset combo — clustered column + line, with the line bound to the SECONDARY axis.
   *  **Strongly recommended for "revenue + growth-rate" style dual-axis scenarios** where the
   *  two metrics have very different magnitudes. */
  CLUSTERED_COLUMN_AND_LINE_ON_SECONDARY_AXIS_COMBO: "CLUSTERED_COLUMN_AND_LINE_ON_SECONDARY_AXIS_COMBO";
  /** Funnel — ordered stages, one value per stage. */
  FUNNEL: "FUNNEL";
  TREEMAP: "TREEMAP";
  /** Waterfall — running increase / decrease bars; mark total bars via `waterfallOptions.subtotalIndices`. */
  WATERFALL: "WATERFALL";
  REGION_MAP: "REGION_MAP";
  STACKED_BAR: "STACKED_BAR";
  PERCENT_STACKED_BAR: "PERCENT_STACKED_BAR";
  STACKED_COLUMN: "STACKED_COLUMN";
  PERCENT_STACKED_COLUMN: "PERCENT_STACKED_COLUMN";
  STACKED_LINE: "STACKED_LINE";
  PERCENT_STACKED_LINE: "PERCENT_STACKED_LINE";
  MARKER_LINE: "MARKER_LINE";
  STACKED_MARKER_LINE: "STACKED_MARKER_LINE";
  PERCENT_STACKED_MARKER_LINE: "PERCENT_STACKED_MARKER_LINE";
  STACKED_AREA: "STACKED_AREA";
  PERCENT_STACKED_AREA: "PERCENT_STACKED_AREA";
  BAR_OF_PIE: "BAR_OF_PIE";
  SMOOTH_LINE_AND_MARKER_SCATTER: "SMOOTH_LINE_AND_MARKER_SCATTER";
  SMOOTH_LINE_SCATTER: "SMOOTH_LINE_SCATTER";
  STRAIGHT_LINE_AND_MARKER_SCATTER: "STRAIGHT_LINE_AND_MARKER_SCATTER";
  STRAIGHT_LINE_SCATTER: "STRAIGHT_LINE_SCATTER";
  MARKER_RADAR: "MARKER_RADAR";
  FILLED_RADAR: "FILLED_RADAR";
  /** Stock charts — the column ORDER inside dataRange is fixed (after the date/category column):
   *  HIGH_LOW_CLOSE_STOCK               → High, Low, Close
   *  OPEN_HIGH_LOW_CLOSE_STOCK          → Open, High, Low, Close        (candlestick / K 线)
   *  VOLUME_HIGH_LOW_CLOSE_STOCK        → Volume, High, Low, Close
   *  VOLUME_OPEN_HIGH_LOW_CLOSE_STOCK   → Volume, Open, High, Low, Close
   *  Fewer columns than required → the engine falls back to LINE. See **charts-create** (Stock Charts). */
  HIGH_LOW_CLOSE_STOCK: "HIGH_LOW_CLOSE_STOCK";
  OPEN_HIGH_LOW_CLOSE_STOCK: "OPEN_HIGH_LOW_CLOSE_STOCK";
  VOLUME_HIGH_LOW_CLOSE_STOCK: "VOLUME_HIGH_LOW_CLOSE_STOCK";
  VOLUME_OPEN_HIGH_LOW_CLOSE_STOCK: "VOLUME_OPEN_HIGH_LOW_CLOSE_STOCK";
};
```

> **`HISTOGRAM` / `STACKED_AREA_AND_CLUSTERED_COLUMN_COMBO` are left out of the list above on purpose.** `newChart()` still takes
> these names, but the engine rejects creating them (`ERR_UNSUPPORTED_CHART_TYPE`). If the user asks for one, tell them it isn't
> supported yet — do not retry other type names. A histogram can be approximated by binning into a helper column and drawing a `COLUMN` chart (see charts-create).
>
> **3D variants (`area3D` / `line3D` / `pie3D` / `column3D` / `clusteredColumn3D` / `clusteredBar3D` / `stackedColumn3D` / `percentStackedColumn3D` / `stackedBar3D` / `percentStackedBar3D` / `stackedArea3D` / `percentStackedArea3D` / `bubble3D`) and `wordCloud` are rejected**: the editor cannot render 3D charts, and `wordCloud` has no engine path. If the user asks for one, say so and offer the 2D equivalent (`COLUMN` / `BAR` / `LINE` / `AREA` / `PIE` / `BUBBLE`) — do not retry other type names.

## Options type shapes — `ChartTextStyle` & `ChartOptions`

```typescript
interface ChartTextStyle {
  fontFamily?: string;
  fontSize?: number;
  color?: string;
  bold?: boolean;
  italic?: boolean;
  /** Rotation in degrees, -90~90. Mainly for axis tick labels. */
  rotation?: number;
  /** Text direction. Default horizontal; `vertical` stacks CJK text vertically. */
  textDirection?: "horizontal" | "vertical" | "rotate90" | "rotate270" | "wordArtVertical";
}

/** Line dash for axis / gridline styles; unknown values fall back to "solid".
 *  Not the same set as `series[i].marker.symbol`'s "dash" | "dot". */
type AxisLineDash =
  | "solid" | "dot" | "dash" | "lgDash" | "dashDot" | "lgDashDot" | "lgDashDotDot"
  | "sysDash" | "sysDot" | "sysDashDot" | "sysDashDotDot";

interface ChartOptions {
  /** Whole-chart background / border / corners / built-in style. */
  chartSpace?: {
    fill?: string;                              // background hex, e.g. '#FFFFFF'
    border?: { color?: string; width?: number }; // width in pt
    roundedCorners?: boolean;
    style?: number;                             // built-in style, integer 1~48
  };
  /** Plot area (the region inside the axes). */
  plotArea?: {
    fill?: string;
    border?: { color?: string; width?: number };
  };
  // Note: there is NO chart-level `textStyle` here. Backend silently
  // ignores `textStyle` at the top of `options`; set `textStyle` on each
  // visible sub-block instead (see the Styling section below — recommended sizes:
  // title 16/bold, axis title 12/bold, legend 12, tick label 11,
  // data label 10–11).
  /** How blank cells inside the data range are plotted. Default GAP (leave a
   *  gap in the line/area). ZERO treats blanks as 0 (rarely what you want —
   *  it fabricates a data point). SPAN draws a continuous line across the
   *  gap as if the blank cell were not there (only meaningful for LINE/AREA
   *  family charts; ignored otherwise). */
  dispBlanksAs?: "GAP" | "ZERO" | "SPAN";
  title?: {
    text?: string;
    visible?: boolean;
    overlay?: boolean;
    textStyle?: ChartTextStyle;
  };
  xAxis?: {
    /** Only `CATEGORY` <-> `DATE` switching is supported. `VALUE` is rejected, and `yAxis.type`
     *  is never accepted. Omit it unless the user asks to switch the axis type. */
    type?: "CATEGORY" | "DATE";
    visible?: boolean;
    title?: {
      text?: string;
      visible?: boolean;
      textStyle?: ChartTextStyle;
    };
    /** Numeric X axes only (scatter / bubble). Ignored on category axes. */
    scale?: { min?: number; max?: number; orientation?: "MIN_MAX" | "MAX_MIN" };
    majorUnit?: number;
    minorUnit?: number;
    labelPosition?: "HIGH" | "LOW" | "NEXT_TO" | "NONE";
    numberFormat?: string;
    majorTickMark?: "CROSS" | "INSIDE" | "OUTSIDE" | "NONE";
    minorTickMark?: "CROSS" | "INSIDE" | "OUTSIDE" | "NONE";
    gridlines?: boolean;
    minorGridlines?: boolean;
    /** Style of the major / minor gridlines and of the axis line itself; width in pt. Passing a
     *  gridline style also shows that gridline. */
    gridlineStyle?: { color?: string; width?: number; dash?: AxisLineDash };
    minorGridlineStyle?: { color?: string; width?: number; dash?: AxisLineDash };
    axisLineStyle?: { color?: string; width?: number; dash?: AxisLineDash };
    textStyle?: ChartTextStyle;
    /** Where the OTHER axis crosses this one: AUTO_ZERO (default), or pinned to
     *  this axis's MAX/MIN. Mutually exclusive with crossesAt, which crosses at
     *  an exact value and wins when both are set. */
    crosses?: "AUTO_ZERO" | "MAX" | "MIN";
    crossesAt?: number;
  };
  yAxis?: {
    visible?: boolean;
    title?: {
      text?: string;
      visible?: boolean;
      textStyle?: ChartTextStyle;
    };
    scale?: {
      min?: number;
      max?: number;
      orientation?: "MIN_MAX" | "MAX_MIN";
      /** newChart only. Shim fills min/max from the data; explicit min/max win. See Axes → scale. */
      mode?: "auto" | "symmetric";
    };
    majorUnit?: number;
    minorUnit?: number;
    /** Value axis only; builtInUnit wins over customUnit, "none" clears. */
    dispUnits?: {
      builtInUnit?: "hundreds" | "thousands" | "tenThousands" | "hundredThousands"
        | "millions" | "tenMillions" | "hundredMillions" | "billions" | "trillions" | "none";
      customUnit?: number;
    };
    labelPosition?: "HIGH" | "LOW" | "NEXT_TO" | "NONE";
    numberFormat?: string;
    majorTickMark?: "CROSS" | "INSIDE" | "OUTSIDE" | "NONE";
    minorTickMark?: "CROSS" | "INSIDE" | "OUTSIDE" | "NONE";
    gridlines?: boolean;
    minorGridlines?: boolean;
    /** Style of the major / minor gridlines and of the axis line itself; width in pt. Passing a
     *  gridline style also shows that gridline. */
    gridlineStyle?: { color?: string; width?: number; dash?: AxisLineDash };
    minorGridlineStyle?: { color?: string; width?: number; dash?: AxisLineDash };
    axisLineStyle?: { color?: string; width?: number; dash?: AxisLineDash };
    textStyle?: ChartTextStyle;
    /** Same semantics as on xAxis. `yAxis.crossesAt: 0` is the scatter four-quadrant case. */
    crosses?: "AUTO_ZERO" | "MAX" | "MIN";
    crossesAt?: number;
  };
  /** Secondary y-axis (right side). Only takes effect in combo charts that have
   *  at least one SECONDARY series, and in VOLUME_* stock charts (the price axis);
   *  ignored otherwise. Field shape is identical
   *  to yAxis — the backend matches them by OOXML val_ax.ax_pos == 'r'.
   *  Compatibility: when `secondaryYAxis` is omitted, the backend falls back and
   *  applies `yAxis` to the secondary axis too (legacy behavior). To keep primary
   *  and secondary `scale.min/max` independent, you MUST provide both explicitly.
   *  Typical example (column revenue + crosses-zero growth-rate line; each axis
   *  computed from a data-scan (see the Axes section below) on its own source columns):
   *    yAxis:          { scale: { min: 0,     max: 500  }, numberFormat: '#,##0', gridlines: true  },
   *    secondaryYAxis: { scale: { min: -0.20, max: 0.40 }, numberFormat: '0.0%',  gridlines: false } */
  secondaryYAxis?: {
    visible?: boolean;
    title?: {
      text?: string;
      visible?: boolean;
      textStyle?: ChartTextStyle;
    };
    scale?: {
      min?: number;
      max?: number;
      orientation?: "MIN_MAX" | "MAX_MIN";
    };
    majorUnit?: number;
    minorUnit?: number;
    dispUnits?: { /* same as yAxis.dispUnits */ };
    labelPosition?: "HIGH" | "LOW" | "NEXT_TO" | "NONE";
    numberFormat?: string;
    majorTickMark?: "CROSS" | "INSIDE" | "OUTSIDE" | "NONE";
    minorTickMark?: "CROSS" | "INSIDE" | "OUTSIDE" | "NONE";
    gridlines?: boolean;
    minorGridlines?: boolean;
    textStyle?: ChartTextStyle;
    crosses?: "AUTO_ZERO" | "MAX" | "MIN";
    crossesAt?: number;
  };
  legend?: {
    visible?: boolean;
    position?: "TOP" | "BOTTOM" | "LEFT" | "RIGHT" | "TOP_RIGHT";
    overlay?: boolean;
    textStyle?: ChartTextStyle;
  };
  /** Bar/column geometry (bar/column charts only). */
  barOptions?: { gapWidth?: number /* 0~500 */; overlap?: number /* -100~100 */ };
  /** Pie geometry (pie only). */
  pieOptions?: { firstSliceAng?: number /* 0~360 */ };
  /** Doughnut geometry (doughnut only). */
  doughnutOptions?: { firstSliceAng?: number /* 0~360 */; holeSize?: number /* 10~90 */ };
  /** Waterfall options (single-series waterfall only). */
  waterfallOptions?: {
    /** Zero-based indices (header excluded) of total bars drawn from zero; unique, non-negative. Replaces as a whole; `[]` clears. */
    subtotalIndices?: number[];
    /** Increase / decrease / total bar colors (#RRGGBB), written per bar from the current values and totals; unset kinds keep their color. Re-set after data or `subtotalIndices` change. */
    increaseColor?: string;
    decreaseColor?: string;
    totalColor?: string;
  };
  /** Stock-chart styling (stock charts only). newChart auto-fills: rising red #EB5454, falling
   *  green #47B262, dark-gray #595959 high-low lines; VOLUME_HIGH_LOW_CLOSE also gets `series[0].color` = the workbook theme / learned palette's 1st color for the volume bars (VOLUME_OPEN_* gets light-gray #A6A6A6 instead, so the red/green candles stay the focus); HLC types get a size-9 close dash — pass only the
   *  fields you want to change. upColor / downColor need an Open column (OPEN_* / VOLUME_OPEN_*). */
  stockOptions?: {
    upColor?: string;        // candle body when close >= open
    downColor?: string;      // candle body when close < open
    gapWidth?: number;       // 0~500, gap between candles (% of body width)
    hiLowLineColor?: string; // high-low line (wick)
    hiLowLineWidth?: number; // pt
    volumeColorByDirection?: boolean; // VOLUME_* only, default false (single color); true = color each volume bar by that day's direction
  };
  series?: Array<{
    color?: string;
    /** Series outline. Bar/pie/area: the border. Line/scatter: the line itself
     *  (border.width = line thickness, pt). */
    border?: { color?: string; width?: number };
    /** Point marker; line / scatter / radar only. */
    marker?: {
      symbol?: "circle" | "square" | "diamond" | "triangle" | "star" | "plus" | "x" | "dash" | "dot" | "none" | "auto";
      size?: number; // 2~72
      color?: string;
    };
    /** Smooth curve; line / scatter only. */
    smooth?: boolean;
    /** Slice pull-out percentage; pie / doughnut only, 0~400. */
    explosion?: number;
    /** Per-point styles, merged by `index` (unlisted points are kept, `[]` clears all).
     *  `color` works on column/bar/line/area/scatter/radar/bubble/pie/doughnut; `explosion`
     *  (0~400, single slice pull-out, overrides series-level) only on pie/doughnut. */
    dataPoints?: Array<{ index: number; color?: string; explosion?: number }>;
    dataLabel?: {
      visible?: boolean;
      showValue?: boolean;
      showPercentage?: boolean;
      showCategoryName?: boolean;
      showSeriesName?: boolean;
      /** Leader line (SINGULAR `showLeaderLine`; the plural spelling is silently ignored). */
      showLeaderLine?: boolean;
      leaderLineStyle?: { color?: string; width?: number };
      position?:
        | "BEST_FIT"
        | "CENTER"
        | "INSIDE_BASE"
        | "INSIDE_END"
        | "OUTSIDE_END"
        | "ABOVE"
        | "BELOW"
        | "LEFT"
        | "RIGHT";
      numberFormat?: string;
      /** Separator string joining multiple label parts (e.g. category name
       *  + value) into one line. Default ", ". */
      separator?: string;
      textStyle?: ChartTextStyle;
    };
    /** Per-series chart type (combo charts only). When any series[i].type
     *  disagrees with the top-level chartType, the shim auto-rewrites the
     *  whole chart_type to customCombo on the wire. OOXML only allows mixing
     *  COLUMN / STACKED_COLUMN / LINE / MARKER_LINE / AREA / STACKED_AREA;
     *  other values (PIE / SCATTER / BUBBLE / RADAR / ...) are silently
     *  ignored by the backend. See **charts-create** (Combo Charts). */
    type?:
      | "COLUMN" | "STACKED_COLUMN"
      | "LINE" | "MARKER_LINE"
      | "AREA" | "STACKED_AREA";
    /** Numeric axis this series is bound to. SECONDARY = right-side secondary
     *  axis (required for "revenue + growth-rate" style dual-axis charts);
     *  defaults to PRIMARY. Only takes effect in combo charts (a chart with
     *  at least one series whose type differs from the top-level chartType,
     *  or where the top-level type is CUSTOM_COMBO / a secondary-axis preset). */
    axis?: "PRIMARY" | "SECONDARY";
    /** Regression lines fitted to this series; ignored on pie/doughnut.
     *  Whole-array replacement: [] clears them, omitting the key keeps them.
     *  See "Trend lines" below. */
    trendlines?: Array<{
      type?: "linear" | "log" | "poly" | "power" | "exp" | "movingAvg";
      name?: string;
      /** Polynomial order, only used when type="poly" (2–6). */
      order?: number;
      /** Moving-average period, only used when type="movingAvg" (≥2). */
      period?: number;
      /** Periods to extend the trendline forward/backward past the data. */
      forward?: number;
      backward?: number;
      /** Force the trendline through this Y-intercept. */
      intercept?: number;
      /** Show the fitted equation on the chart. */
      dispEq?: boolean;
      /** Show the R² value on the chart. */
      dispRSqr?: boolean;
      lineColor?: string;
      lineWidth?: number;
    }>;
    /** Error bars; ignored on pie/doughnut/radar.
     *  Whole-array replacement: [] clears them, omitting the key keeps them.
     *  See "Error bars" below. */
    errBars?: Array<{
      /** "x" only on scatter / bubble; default "y". */
      direction?: "x" | "y";
      /** Default "both". */
      barType?: "both" | "plus" | "minus";
      /** Default "fixedVal". */
      valueType?: "fixedVal" | "percentage" | "stdDev" | "stdErr";
      /** fixedVal: absolute amount (default 1); percentage: % of each value (default 5);
       *  stdDev: multiples of σ (default 1); stdErr: unused. Must be >= 0. */
      value?: number;
      /** Drop the end caps. */
      noEndCap?: boolean;
      lineColor?: string;
      lineWidth?: number;
    }>;
  }>;
}
```

### Trend lines (`series[i].trendlines`)

A real regression fit computed and drawn by the backend — use it when the user asks for a trend
or a fitted line, instead of a fabricated `ŷ` column or a `*_SCATTER` line variant (those only
connect the raw points in data order).

```javascript
chart.setOptions({
  series: [{
    trendlines: [
      { type: 'linear', dispEq: true, dispRSqr: true, lineColor: '#E15759', lineWidth: 1.5 },
    ],
  }],
});
```

`linear` is the common case; `poly` + `order` for a curved fit, `movingAvg` + `period` to smooth
noise instead of fitting a formula, `log`/`power`/`exp` for those curve shapes. `forward` /
`backward` project the line past the data range. Set `dispEq` / `dispRSqr` only when the user
wants the formula / R² printed — most requests just want the line.

### Error bars (`series[i].errBars`)

Add only when the user asks for error bars / uncertainty ranges — never by default. Works on
column / bar / line / area / scatter / bubble; column and line use the first entry only,
scatter / bubble may add an `x` entry. At most 2 entries per series (one `y`, one `x`).

```javascript
chart.setOptions({
  series: [{
    errBars: [{ valueType: 'percentage', value: 10, lineColor: '#595959', lineWidth: 1 }],
  }],
});
```

`percentage` is the common case (length scales with each point's value); `fixedVal` / `stdDev` /
`stdErr` give every point the same length. Per-point custom values are not supported — say so
instead of faking it.

### Series & geometry fields

- **Line / radar charts**: `series[i].border.width` is the line thickness, not an outline; when unset the Shim defaults it to 2pt.
  Line markers are on by default (auto-off above 20 points per series; an explicit `marker` or `MARKER_LINE` keeps them). Hide with `marker: { symbol: 'none' }`.
- **Clustered column / bar**: don't set `overlap` on stacked types — it must stay 100.
- **Pie / doughnut**: recolor slices with `dataPoints`. Do not set `varyColors` (the engine ignores it).
- **One color per bar / column** (single series, user explicitly asks for it): `varyColors` does not work — set `series[0].dataPoints = [{ index: 0, color: '#…' }, { index: 1, color: '#…' }, …]`, one entry per category, taking the colors from the chart's theme palette. Default single-series column / bar / radar stay one color; do not apply this unprompted, and skip it above ~8 categories.
- **`PIE_OF_PIE` / `BAR_OF_PIE`**: the merged "Other" slice is an extra point at `index = category count`
  (default gray `#BFBFBF`); recolor it by adding that index to the full `dataPoints` array.
- **`dispUnits`**: 万 = `tenThousands`, 亿 = `hundredMillions`; add the unit to the axis title (e.g. "销售额（万元）").
- **`chartSpace.style`** (1~48): only when the user asks for a built-in style; invalid values are dropped.
- **`xAxis.scale`**: set bounds from the X column's real min/max, same as yAxis.

## Chart Styling Recommendations

> Default-styled charts often look bare (no title, no legend). The recommendations below
> should be **passed in the `options` argument of `newChart(...)` in a single call** — do NOT do
> "create a default chart first, then call `chart.setOptions({...})` to style it" as two steps:
> that adds an extra write, shows the user an unstyled intermediate chart, and risks leaving an
> "ugly half-finished chart" if the flow is interrupted. Reserve `setOptions` for **modifying an existing chart** (see **charts-edit**).
> Even when the user did not explicitly specify title / legend details, fill in the reasonable defaults below — do not skip them.

> **Series colors** — do NOT set `series[i].color` by default. Let the platform pick colors (matches existing charts, else the source range's header / fill colors, else the built-in palette). Only set colors when the user explicitly asks for a specific palette / brand color / per-series color mapping. If you do set them, use `#RRGGBB` (not CSS names like `'red'` / `'blue'`).
> `color` also accepts an 8-digit `#AARRGGBB` form — the **leading** `AA` is opacity (`00` transparent → `FF` opaque); use it only when the user explicitly asks for a specific transparency. **`BUBBLE` is the exception**: a 6-digit color is always auto-injected to ~50% opacity (`#80RRGGBB`) so overlapping bubbles stay legible. Omit `color` to accept that; to opt out, pass 8 digits explicitly (`#FFRRGGBB` = fully opaque).

**Font defaults (per sub-block, REQUIRED)** — there is **no chart-level default `textStyle`**; the backend ignores any `textStyle` at the top level of `options`. Every sub-block that has visible text MUST carry its own `textStyle.fontSize`, otherwise that text falls back to the platform's bare default (which doesn't match the rest of the workbook).

- Sub-blocks that need an explicit `textStyle`: `title.textStyle` / `legend.textStyle` / `xAxis.textStyle` / `yAxis.textStyle` / `yAxis.title.textStyle` (and `secondaryYAxis.title.textStyle` when the secondary y-axis title is enabled) / `series[i].dataLabel.textStyle`. **Note**: at chart-creation time (`newChart`) the x-axis title is never configured (see Axes below), so do NOT emit `xAxis.title.textStyle` then — **except for `SCATTER`, where both the x-axis title and its `textStyle` ARE required at creation (see charts-create — Scatter Charts).** If the user later explicitly asks to add an x-axis title via `setOptions`, send a minimal patch `{ xAxis: { title: { text: ..., visible: true, textStyle: { bold: true, fontSize: 12 } } } }` — see **charts-edit**.
- Recommended sizes (establish the hierarchy: title > axis title > body > tick / data label):
  - **Title**: `{ bold: true, fontSize: 16 }`
  - **Axis title** (`yAxis.title.textStyle` / `secondaryYAxis.title.textStyle` — and `xAxis.title.textStyle` if the user explicitly asks for an x-axis title later via `setOptions`): `{ bold: true, fontSize: 12 }`
  - **Legend**: `{ fontSize: 12 }`
  - **Tick labels** (`xAxis.textStyle` / `yAxis.textStyle`): `{ fontSize: 11 }`
  - **Data label** (`series[i].dataLabel.textStyle`): `{ fontSize: 11 }` (range 10–11)
- **Color** stays at the platform default (black); do not set `textStyle.color` unless the user asks.

**Title** — one sentence telling the user "what they're looking at": include the time / object / scope.

- The text should be informative (e.g. `'2025 Q1 Channel Revenue Share'`); avoid placeholders like `'Chart1'` / `'Chart'` / `'Visualization'`.
- `textStyle: { bold: true, fontSize: 16 }`; default color is black (no need to set `textStyle.color` explicitly). The bold + larger size makes the title stand out above body text.
- `visible` defaults to `true`. **Always emit `overlay: false` explicitly** — OOXML's default is `true`, which makes the title cover the plot area and clash with the data when the workbook is opened in native Excel. The Shim layer will auto-inject `overlay: false` when omitted, but writing it explicitly keeps the intent visible in the script.

```javascript
{
  title: {
    text: '2025 Monthly Revenue by Product Line',
    visible: true,
    overlay: false,                                  // required — OOXML default is true
    textStyle: { bold: true, fontSize: 16 },
  },
}
```

**Legend** — required for multi-series, optional for single-series.

- Multi-series (≥2): `visible: true` is required, otherwise the user cannot tell which color maps to which series.
- Single-series: the legend is just dead space; set `visible: false` and let the title carry the meaning.
- **Pie family exception (`PIE` / `PIE_3D` / `PIE_OF_PIE` / `BAR_OF_PIE` / `DOUGHNUT`) — omit `legend.visible`; the Shim pairs it with the slice labels.** Exactly one of the two carries the category names: **≤ 8 categories → labels on, legend off** (the label already shows category + percentage, a legend would repeat it); **> 8 categories → labels off, legend on**. If you turn labels off or drop `showCategoryName`, the Shim keeps the legend on. When the Shim turns the legend on it also fills `position: 'BOTTOM'` if you did not set one. An explicit `legend.visible` is always respected — pass `true` only when the user asks for a legend.
- **Default `position`: `'BOTTOM'` for ALL chart types** (column / bar / line / area / scatter / pie / doughnut / radar) whenever the legend is enabled. Bottom keeps a consistent layout across the workbook and leaves the most horizontal space for the plot area. Only switch to `'RIGHT'` when the legend has many entries and `'BOTTOM'` would wrap into 3+ rows, or when the user explicitly asks for a side legend.
- `textStyle: { fontSize: 12 }` (body size) — always set explicitly; there is no chart-level fallback, omitting it makes the legend render at the platform's bare default.
- `overlay` defaults to `false`; do **not** set `true` unless the user explicitly asks for a tight overlay layout — `true` puts the legend on top of the data and hides values.

```javascript
{
  legend: {
    visible: true,
    position: 'BOTTOM',          // default for all chart types
    textStyle: { fontSize: 12 },
  },
}
```

**Axes** (`xAxis` / `yAxis`) — directly affect read-accuracy of the chart.

- **Axis titles**:
  - **`xAxis.title` — do NOT configure on chart creation (`newChart`).** The x-axis carries categorical labels (month names, product names, region codes, dates, IDs, …) that already speak for themselves; auto-adding an `xAxis.title` block at creation time just duplicates content and crowds the plot area. So when calling `newChart(...)`, omit the `xAxis.title` block entirely (no `text`, no `visible`, no `textStyle`).
  - **Exception — `SCATTER` charts.** A scatter's x-axis is a numeric VALUE axis with no self-describing labels, so its x-axis title is required and MUST be set at creation (with `textStyle: { bold: true, fontSize: 12 }`, plus **`overlay: false`** — see the axis-title overlay rule below). This is the one chart type where you emit `xAxis.title` in the `newChart` call — see **charts-create** (Scatter Charts).
  - **Exception — explicit user request on an existing chart.** If the user *explicitly* asks you to add / change / remove an x-axis title on a chart that already exists (e.g. *"add an x-axis title 'Month'"*), send a minimal `setOptions` patch with just the `xAxis.title` block (`text`, `visible: true`, `overlay: false`, `textStyle: { bold: true, fontSize: 12 }`) — see **charts-edit**. Do **not** invent an `xAxis.title` on your own initiative — only do it when the user explicitly asks.
  - **`yAxis.title.text` — required** when the column header is an abbreviation or units are not explicit (e.g. `"Revenue ($)"`, `"GMV ($M)"`, `"DAU"`); may be omitted when the column header is already self-explanatory. Same rule applies to `secondaryYAxis.title.text` in combo charts.
  - **Axis-title `overlay: false` is required on every axis-title block you set** (`xAxis.title.overlay` / `yAxis.title.overlay` / `secondaryYAxis.title.overlay`). OOXML's default is `true`, which makes native Excel push the axis title on top of the plot area and overlap the tick labels. The Shim layer will auto-inject `false` when the block itself is present but `overlay` is omitted, but write it explicitly to keep the intent visible.
- **`numberFormat`**: almost always set on the y-axis — percent `'0.00%'` / currency `'$#,##0'` / thousands `'#,##0'`. Without it, long numbers like `1234567` will squeeze the x-axis.
- **`scale` — declare intent instead of computing bounds.** For the value axis of a column / bar / line / area chart (stacked included; `xAxis` for horizontal `BAR`), pass `scale: { mode: 'auto' }` in `newChart` and the Shim fills in `min` / `max` from the data. Use `mode: 'symmetric'` (`±max(|min|, |max|)`) for data that swings around zero.
  - Column / bar / area keep a zero baseline; a line over data clustered in a narrow upper band gets a tight lower bound.
  - Explicit `min` / `max` win; `mode` only fills the missing side. Set them yourself only when the user states a range.
  - `mode` is **not** resolved for combo charts (`customCombo` and the combo presets), the secondary y-axis, a numeric scatter / bubble X axis, radar, or ranges over 500×500 cells (log: `SCALE_INTENT_UNRESOLVED`, the engine then auto-fits). For those, scan the data and set `min` / `max` explicitly.
  - Do not guess round bounds (`max: 100` / `max: 1000`) without data: values above the cap get clipped, values far below make the chart look flat.
- **`gridlines`**: turn on for the **primary** y-axis (`yAxis.gridlines: true`) — helps eyeballing values horizontally; default off for the x-axis (column width already separates categories — extra vertical lines look noisy). **Default off for the secondary y-axis (`secondaryYAxis.gridlines: false`)** — two sets of horizontal gridlines from primary + secondary overlap and clash, leaving the plot area visually noisy. Always emit `secondaryYAxis.gridlines: false` explicitly when configuring a combo chart with a secondary axis; do not rely on the fallback.
- **`textStyle`**: tick labels at `{ fontSize: 11 }`; axis title at `{ fontSize: 12, bold: true }`. Always set tick-label `textStyle` explicitly — there is no chart-level fallback, omitting it makes the axis render at the platform's bare default. Axis-title `textStyle` is only emitted when that axis title itself is enabled — by default that means `yAxis.title` (and `secondaryYAxis.title` in combo charts); the x-axis title is normally off at creation time, and its `textStyle` only needs to be set if the user later explicitly asks to enable it via `setOptions`.
- **`xAxis.type`** supports only `'CATEGORY'` <-> `'DATE'` switching, in `newChart` options or a `setOptions` patch. By default it is inferred from the source column (text → CATEGORY, dates → DATE); set it only when the user asks to switch a text axis to a date axis or back, or when the inferred type is wrong. `'VALUE'` and any `yAxis.type` are rejected and fail the whole `run_command`. Match case exactly (uppercase).

```javascript
// Column chart over revenue data: declare the intent, the Shim fills min / max.
{
  // At creation time, do NOT emit `xAxis.title` (see Axis titles rule above).
  // Only add it later via setOptions if the user explicitly asks.
  xAxis: {
    gridlines: false,
    textStyle: { fontSize: 11 },
  },
  yAxis: {
    title: { text: 'Revenue ($)', visible: true, textStyle: { fontSize: 12, bold: true } },
    numberFormat: '#,##0',
    scale: { mode: 'auto' },
    gridlines: true,
    textStyle: { fontSize: 11 },
  },
}
```

**Data labels** (`series[i].dataLabel`) — write the value directly on the data point; decide which flags to enable based on chart type + series count + density.

**MANDATORY preflight before emitting any `series[i].dataLabel` block** — count data rows AND series first, then decide. Do not decide from chart size, aesthetics, font size, or label position.

```javascript
const pointsPerSeries = dataRangeRows - headerRows; // usually: dataRangeRows - 1
const seriesCount = options.series?.length ?? (dataRangeCols - 1);
const isAlwaysLabeled = ['PIE', 'DOUGHNUT', 'BUBBLE'].includes(chartType);
const isNeverLabeled = ['LINE', 'MARKER_LINE', 'AREA', 'STACKED_AREA'].includes(chartType);
const enableDataLabels = isAlwaysLabeled || (!isNeverLabeled && seriesCount === 1 && pointsPerSeries <= 9);
```

The decision order and rationale for each branch are spelled out below ("Whether to enable"). If `enableDataLabels` is `false`, you MUST NOT emit `dataLabel.visible: true`. **To disable labels, omit the `dataLabel` block entirely — never emit `dataLabel: { visible: false }` in a `newChart` call** (that explicit form is only for `setOptions` on an existing chart). Drop `dataLabel` from the series entry, or omit the `series` block when it carries nothing else. **Exception: `BUBBLE`** — see its bullet below; omit-to-disable does NOT apply to it.

```javascript
series: [{ /* no dataLabel key → no labels */ }]   // or omit `series` entirely
```

For example, `sheet.getRange(1, 10, 12, 2)` used for a `BAR` chart has 1 header row + 11 data rows, so it is **11 points/series** — single series, more than 9 points, so data labels MUST be disabled.

- **Whether to enable** — judged by **chart type first, then series count, then data points per series**. Decide in this order:
  - **Pie family (`PIE` / `PIE_3D` / `PIE_OF_PIE` / `BAR_OF_PIE` / `DOUGHNUT`) — the Shim decides visibility.** All of them plot a single series, so the rule is: **≤ 8 categories → labels on, legend off** (category name + percentage, never the series name); **> 8 categories → labels off, legend on** (the Shim logs `PIE_FAMILY_LABELS_HIDDEN`). The rules below do NOT apply to the pie family. Explicit `dataLabel.visible` / `legend.visible` are always respected: pass `dataLabel: { visible: true }` if the user wants labels on a many-category pie.
  - **`BUBBLE` — labeled by default** (`showValue`, `CENTER`; named bubbles show the series name `ABOVE`). `showCategoryName`/`showPercentage` stay `false` (a percentage label on a bubble renders as `value×100%`, e.g. `15,1500%`). Labels and legend are either/or: with an explicit `legend.visible: true`, or more than 10 named bubbles, no label is injected. To have no labels, write `dataLabel: { visible: false }` on the series (turning the legend on also suppresses the injected labels).
  - **`LINE` / `MARKER_LINE` / `AREA` / `STACKED_AREA` — ALWAYS disable**, regardless of series count (even single-series). The line/area shape itself already carries the trend; per-point labels are redundant clutter. Only enable if the user explicitly asks.
  - **≥ 2 series (multi-series column/bar) → MUST disable by default**, regardless of point count. Multiple bars already sit close together per category; per-point labels on every series crowd and overlap into an unreadable blob. Only enable if the user explicitly asks.
  - **Single series (column/bar), ≤ 9 points** → enable (the user reads values at a glance, no need to consult the y-axis).
  - **Single series (column/bar), ≥ 10 points** → **MUST disable**. This is a hard stop: do not emit `dataLabel.visible: true`, and do not try to rescue it by shrinking `fontSize`, changing `position`, or making the chart wider.
- **Default `show*` flags — differ by chart type:**
  - Column / bar: exactly ONE flag — `showValue: true` only + `numberFormat`.
  - Pie family (same for `PIE` / `PIE_3D` / `PIE_OF_PIE` / `BAR_OF_PIE` / `DOUGHNUT`): `showCategoryName: true` + `showPercentage: true`, with `showValue: false` and `showSeriesName: false`. The series name is identical on every slice, so it is pure noise. Join with `separator: ' '` → renders `Category 12.3%`. Keep `numberFormat: '0.0%'` plain — never wrap it in quoted parens to fake `(12.3%)`. If you omit the block, the Shim injects these flags without `position` / `textStyle`; write the block when you need the styling below.
  - Bubble: exactly ONE flag — `showValue: true` (named bubbles: `showSeriesName`) — exactly the auto-injected default, so **omit the whole `dataLabel` block** unless the user wants a different flag/style.
- **All four `show*` flags must be emitted explicitly whenever you do write a `dataLabel` block** (pin the unused ones to `false`).
- **`position`** — pick per chart type (for column/bar it sits outside the data point so the label never overlaps it):
  - Column / bar: `'OUTSIDE_END'`.
  - Pie / doughnut — preflight whether the slice label fits inside every slice (not a fixed slice-count threshold):
    ```js
    const fitsInside = sliceCount <= 6 && Math.min(...shares) >= 0.08;
    ```
    - Pie fits → `position: 'BEST_FIT'`, `textStyle: { fontSize: 14, color: '#FFFFFF', bold: true }`.
    - Pie doesn't fit → `position: 'OUTSIDE_END'`, `showLeaderLine: true`, `textStyle: { fontSize: 14, color: '#000000', bold: false }`.
    - Doughnut — always omit `position` in both cases (the backend rejects this field for doughnut/radar and Excel reports the file as damaged): fits → `showLeaderLine: false`, `textStyle: { fontSize: 14, color: '#FFFFFF', bold: true }`; doesn't fit → `showLeaderLine: true`, `textStyle: { fontSize: 14, color: '#000000', bold: false }`.
- **`textStyle.fontSize`**: 10–11 for column/bar; 14 for pie/doughnut (both branches above). Always set explicitly — there is no chart-level fallback.

```javascript
// Column / bar:
{
  series: [
    {
      // No `color` here — let the platform apply its default palette.
      dataLabel: {
        visible: true,                    // ≥ 10 points/series: omit the whole dataLabel block (never visible:false in newChart).
        showValue: true,
        showPercentage: false,
        showCategoryName: false,
        showSeriesName: false,
        position: 'OUTSIDE_END',
        numberFormat: '#,##0',
        textStyle: { fontSize: 11 },
      },
    },
  ],
}

// Pie — fitsInside === true:
{
  series: [
    {
      dataLabel: {
        visible: true,
        showValue: false,
        showPercentage: true,
        showCategoryName: true,
        showSeriesName: false,
        position: 'BEST_FIT',
        separator: ' ',
        numberFormat: '0.0%',             // plain — no quoted parens
        textStyle: { fontSize: 14, color: '#FFFFFF', bold: true },
      },
    },
  ],
}

// Pie — fitsInside === false:
{
  series: [
    {
      dataLabel: {
        visible: true,
        showValue: false,
        showPercentage: true,
        showCategoryName: true,
        showSeriesName: false,
        position: 'OUTSIDE_END',
        showLeaderLine: true,
        separator: ' ',
        numberFormat: '0.0%',
        textStyle: { fontSize: 14, color: '#000000', bold: false },
      },
    },
  ],
}

// Doughnut — same label content as pie (category + percentage), legend omitted (Shim turns it off);
// `position` is always omitted (backend rejects it for doughnut). fitsInside === true:
{
  series: [
    {
      dataLabel: {
        visible: true,
        showValue: false,
        showPercentage: true,
        showCategoryName: true,
        showSeriesName: false,
        showLeaderLine: false,
        separator: ' ',
        numberFormat: '0.0%',             // plain — no quoted parens
        textStyle: { fontSize: 14, color: '#FFFFFF', bold: true },
      },
    },
  ],
}

// Doughnut — fitsInside === false:
{
  series: [
    {
      dataLabel: {
        visible: true,
        showValue: false,
        showPercentage: true,
        showCategoryName: true,
        showSeriesName: false,
        showLeaderLine: true,
        separator: ' ',
        numberFormat: '0.0%',
        textStyle: { fontSize: 14, color: '#000000', bold: false },
      },
    },
  ],
}
```

## Common visual pitfalls to avoid

- Emitting `xAxis.type: 'VALUE'`, a lowercase value, or any `yAxis.type` → the backend rejects it (`xAxis.type only supports CATEGORY / DATE switching` / `yAxis.type switching is not supported`) and the entire `run_command` fails. Only uppercase `'CATEGORY'` / `'DATE'` are accepted on `xAxis`.
- Emitting an `xAxis.title` block in a `newChart(...)` call when the user did **not** explicitly ask for one → at chart-creation time the x-axis title must be omitted (no `text`, no `visible`, no `textStyle`); see the Axes section above. Adding it later via `setOptions` is allowed **only** when the user explicitly asks for an x-axis title on an existing chart.
- Leaving `secondaryYAxis.gridlines` at its default (or copying `yAxis.gridlines: true` over) when the chart has a secondary y-axis → primary + secondary horizontal gridlines overlap and clash. Always emit `secondaryYAxis.gridlines: false` explicitly in combo charts with a SECONDARY axis.
- Setting `textStyle` at the **top level of `options`** → the backend ignores it (there is no chart-level default). Put `textStyle` on each visible sub-block instead: title 16/bold, y-axis title 12/bold, legend 12, tick label 11, data label 10–11.
- Omitting `textStyle` on `legend` / `xAxis` / `yAxis` (tick labels) / `series[i].dataLabel` and assuming a chart-level fallback → there is none, those sub-blocks will fall back to the platform's bare default. Always set each block's own `textStyle.fontSize` per the recommended sizes above.
- Leaving `dataLabel.visible: true` on a **multi-series (≥2 series)** column/bar chart, a single-series column/bar chart with **10 or more data points**, or **any `LINE` / `MARKER_LINE` / `AREA` / `STACKED_AREA`** chart (single- or multi-series, any point count) → in all these cases labels default to off; turn them off by **omitting the `dataLabel` block**. Shrinking `fontSize` or changing `position` does not fix this, and never emit `dataLabel: { visible: false }` in a `newChart` call. **Exceptions**: pie/doughnut always keep `visible: true`; `BUBBLE` defaults to `visible: true` too and must be disabled via explicit `dataLabel: { visible: false }` (see Bubble bullet above), not by omitting the block.
- Wrong: using `sheet.getRange(1, 10, 12, 2)` for a single-series `BAR` ranking chart (1 header row + 11 data rows), then emitting `dataLabel.visible: true`. Right: this is **11 points/series**, so **omit the `dataLabel` block** (never emit `dataLabel: { visible: false }` in a `newChart` call). Same applies to any 2+ series chart regardless of point count.
- Stacking `show*` flags beyond the sanctioned combo for the chart type (pie family: `showCategoryName + showPercentage`), or wrapping the pie/doughnut percentage `numberFormat` in quoted parens to fake `(12.3%)` (see quoted-parens warning above).
- Using a fixed slice-count threshold to pick pie/doughnut `position`/styling instead of the `fitsInside` preflight → never emit `INSIDE_END` directly, and never mismatch color/bold with the branch (white+bold is the "fits" branch only, black+not-bold is the "doesn't fit" branch only) — applies to doughnut's `textStyle`/`showLeaderLine` too, even though it never emits `position` itself.
- Pie family: passing `legend.visible: false` together with labels that lack the category name (`showCategoryName: false` or `visible: false`) → no category identification anywhere on the chart. Omit `legend.visible` and let the Shim pair it with the labels.
- Hand-computing axis bounds where `mode` applies (`Math.min` / `Math.max` over raw cells yields NaN on `#N/A`) or guessing round values → NaN, clipped or flat charts. Pass `scale: { mode: 'auto' }`; set explicit bounds only for a user-stated range or where `mode` is not resolved.
- Column / bar / area / stacked-* chart with `yAxis.scale.min` set to a non-zero value → visually exaggerates the difference; keep the zero baseline (`mode: 'auto'` does).
- Setting `series[i].color` by default (rather than letting the platform palette apply) → only set colors when the user explicitly asks. If you do, use `#RRGGBB`, never CSS names like `'red'` / `'blue'`.
