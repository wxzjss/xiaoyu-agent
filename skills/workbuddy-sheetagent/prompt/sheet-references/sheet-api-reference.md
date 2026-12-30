---
name: sheet-api-reference
description: >
  Complete TypeScript API reference for all SpreadsheetApp, Spreadsheet, Sheet, Range, PivotTable,
  EmbeddedChart, Filter, Utility, and related interfaces available in SheetAgent scripts.
  Read before the FIRST `run_command` script in each task (load once per task, no exceptions), and
  re-read only when you need to verify exact method signatures, parameter types, or return shapes. You may ONLY use APIs listed
  here (or in another reference file you have read). Do NOT guess API names from memory.
  Covers: SpreadsheetApp globals / Spreadsheet / Sheet / Range /
  EmbeddedChart / Filter / Utility / BorderSide / TableInfo / ConditionalFormat
  interfaces / data validation / ProtectRange interfaces (CLOUD_AGENT only). The PivotTable class and
  PivotTableDetailData typings live in the sheet-pivot-tables reference; this file keeps only
  the Sheet/Range pivot method signatures and PivotTableObjectInfoData. The chart-type contract —
  the ChartType enum values, ChartOptions and ChartTextStyle type shapes — lives in the
  charts-visual reference; this file keeps the Sheet chart method signatures (newChart /
  insertChart / removeChart / getCharts), the EmbeddedChart class, and ChartObjectInfoData.
---

# Sheet API Reference — Complete TypeScript Declarations

> **You may ONLY use the APIs listed below.** Do not guess API names from memory. If an API is not listed here, treat it as unavailable. Calling an undocumented API throws a `TypeError` that aborts the whole script — the message names a working alternative when one exists, so read it before retrying. If the required API does not exist, use JavaScript logic with existing APIs to achieve the goal (e.g., sort data in a JS array then write back with `setValues`). Do NOT guess or invent API methods.

## 1. API Reference

```typescript
declare global {
  var SpreadsheetApp: {
    getActiveSpreadsheet(): Spreadsheet;
    getActiveSheet(): Sheet;
    getActiveRange(): Range;
    /**
     * Open a secondary workbook by its file_id for cross-workbook operations.
     *
     * `fileId` must be one of the IDs declared in `run_command`'s `secondary_file_ids`
     * parameter (obtained from `resolve_workbook`); otherwise this throws.
     *
     * **Usage**:
     *
     *   // file_id = primary (target) workbook, secondary_file_ids = ["src_file_id"]
     *   var source = SpreadsheetApp.openById("src_file_id");
     *   var srcSheet = source.getSheets()[0];
     *   var data = srcSheet.getDataRange().getValues();
     *   // Now write `data` into the active (primary) workbook
     *   var target = SpreadsheetApp.getActiveSpreadsheet();
     *   target.getActiveSheet().getRange(1, 1, data.length, data[0].length).setValues(data);
     *
     * The returned Spreadsheet object has the same API as getActiveSpreadsheet(),
     * but all read/write operations are routed to the specified file.
     */
    openById(fileId: string): Spreadsheet;

    Dimension: {
      ROWS: "ROWS";
      COLUMNS: "COLUMNS";
    };
    BorderStyle: {
      DOTTED: "DOTTED";
      DASHED: "DASHED";
      SOLID: "SOLID";
      SOLID_MEDIUM: "SOLID_MEDIUM";
      SOLID_THICK: "SOLID_THICK";
      DOUBLE: "DOUBLE";
      /** Hairline — thinner than SOLID. Not a standard Apps-Script value. */
      HAIR: "HAIR";
    };
    // ChartType — accepted `chartType` string values for sheet.newChart(...).
    // Values + ChartOptions/ChartTextStyle shapes and styling rules live in charts-visual.
    ChartType: { /* values: see charts-visual */ };
  };

  class Spreadsheet {
    getActiveSheet(): Sheet;
    getActiveRange(): Range;
    getSheetById(sheetId: string): Sheet;
    getSheetByName(name: string): Sheet | null;
    getSheets(): Sheet[];
    insertSheet(): Sheet;
    insertSheet(sheetIndex: number): Sheet;
    insertSheet(sheetName: string): Sheet;
    // sheetIndex is 0-based and validated by the engine; omit it to append at the current end.
    insertSheet(sheetName: string, sheetIndex: number): Sheet;
    deleteSheet(sheet: Sheet): void;
    moveActiveSheet(pos: number): void;
    moveSheet(srcIndex: number, desIndex: number): void;
    // DEFINED NAMES (Excel's Name Manager). A name maps to a reference/formula,
    // so formulas can say =SUM(销售额) instead of =SUM(Sheet1!A1:C10); when the
    // range moves, only the name's definition needs updating.
    // id is assigned by the ENGINE — it is the only handle for update/remove,
    // so capture the string returned by addDefinedName (or relist).
    // Omit sheetId for a workbook-scoped name; pass it to scope to one sheet.
    // updateDefinedName requires BOTH name and formula: it REPLACES the whole
    // record, so passing only one would blank the other.
    // Local editor only (not available in remote/cloud mode).
    getDefinedNames(): { id: string; name: string; formula: string; sheetId: string }[];
    addDefinedName(name: string, formula: string, sheetId?: string): string;  // returns id
    updateDefinedName(id: string, name: string, formula: string, sheetId?: string): Spreadsheet;
    removeDefinedName(id: string): Spreadsheet;
    setIterativeCalculation(
      enabled: boolean,
      options?: { maxIterations?: number; maxChange?: number },
    ): Spreadsheet;
    // WORKBOOK-level: switch between the 1900 and 1904 date epochs.
    // ⚠️ This REINTERPRETS existing date serials, it does not convert them: the same
    // stored number renders ~4 years apart under the two systems, so every existing
    // date appears to shift. Use ONLY to fix files authored on legacy Mac Excel whose
    // dates all read ~4 years off. To change one date, write that cell instead.
    // Local editor only (not available in remote/cloud mode).
    setDateSystem(use1904: boolean): Spreadsheet;
    // Undo support. Use these when the user says "undo what you just did":
    //   1. listRecentAiEdits() → find the record whose toolName matches what the
    //      user is describing (sheet_set_cell_value = wrote cells, etc.)
    //   2. revertRevision(thatRecord.version)
    // Only writes made through MCP tools are recorded — front-end edits are not.
    // Records live in the editor instance (reopening the file clears them) and
    // are capped at 200 per document. `total` is the count before `limit`.
    // revertRevision commits the inverse as a NEW revision (version keeps going
    // up; history is never rewritten), so the revert itself can be reverted.
    // It fails loudly rather than silently dropping changes when the target
    // revision cannot be inverted or no longer applies.
    // Local editor only (not available in remote/cloud mode).
    listRecentAiEdits(options?: {
      limit?: number;      // default 10, engine caps at 50
      toolName?: string;   // exact filter, e.g. "sheet_set_cell_value"
      recordDir?: string;  // persist records to <recordDir>/<file_id>.jsonl
    }): {
      records: Array<{ version: number; toolName: string; time: number }>;
      total: number;
    };
    revertRevision(targetVersion: number): {
      targetVersion: number; newVersion: number;
      revisionId: string; baseVersion: number; message: string;
    };
    // To duplicate a worksheet, call sheet.copyTo(newName) on the Sheet itself —
    // Spreadsheet has no copySheet().
  }

  class Sheet {
    getName(): string;
    getSheetId(): string;
    /** 1-based position of this worksheet in the workbook. */
    getIndex(): number;

    /** GRID SIZE — how many rows/columns this sheet HAS (e.g. 1000 x 26 on a new
     *  sheet, whether or not anything is written there). */
    getMaxRows(): number;
    getMaxColumns(): number;
    /** USED RANGE — the last row/column that actually HAS CONTENT; 0 on an empty
     *  sheet. This is what you want for "read all the data" and for
     *  "append after the existing rows":
     *    sheet.getRange(1, 1, sheet.getLastRow(), sheet.getLastColumn()).getValues()
     *    sheet.getRange(sheet.getLastRow() + 1, 1, n, m).setValues(rows)
     *  The one-liner above is only safe for SMALL sheets — a single read is capped
     *  at 24 blocks (~12000 rows of one column) and throws above that.
     *  See "Reading large ranges" below before reading a tall sheet.
     *  Do NOT confuse the two: on a fresh 1000-row sheet holding 3 rows of data,
     *  getMaxRows() is 1000 and getLastRow() is 3. */
    getLastRow(): number;
    getLastColumn(): number;
    /** Rename this worksheet (name: up to 31 chars). This is the ONLY way to rename —
     *  do NOT create a new sheet and delete the old one (that also fails when the file
     *  has a single visible sheet). Chainable: returns this sheet. */
    setName(name: string): Sheet;
    /** Sets the worksheet TAB color, not the workbook background or cell fill. Chainable.
     *  Available in both local editor and remote/online mode.
     *  color must be exactly eight ARGB hex digits, e.g. "FFFF0000" (red), or "" to clear.
     *  Case is preserved; # prefixes, six-digit RGB, whitespace and null are rejected.
     *  Examples: sheet.setTabColor("FF00aa88"); sheet.setTabColor("");
     *  This strict ARGB contract differs from Apps Script's CSS color/null convention. */
    setTabColor(color: string): Sheet;
    /** Reads the current TAB color from the host: eight ARGB hex digits, or "" if cleared.
     *  NOT GAS-compatible: returns ARGB rather than CSS. Throws on old hosts without readback
     *  or non-RGB theme/indexed colors that cannot be represented as ARGB. */
    getTabColor(): string;
    /** Duplicate this worksheet; newName is optional (max 31 chars).
     *  NOT GAS-compatible: unlike Apps Script this takes the new sheet's NAME (not a
     *  Spreadsheet) and returns the NEW sheet's id (a string), not a Sheet — so
     *  `sheet.copyTo(ss).setName(x)` throws. Pass the id to
     *  `SpreadsheetApp.getActiveSpreadsheet().getSheetById(id)` to get the Sheet object.
     *  Note: this is a method on Sheet, NOT `spreadsheet.copySheet(sheet, name)`. */
    copyTo(newName?: string): string;

    getRange(a1Notation: string): Range;
    getRange(row: number, col: number): Range;
    /** row/col are 1-based; numRows/numCols are COUNTS, not end positions
     *  (endRow = row + numRows - 1). e.g. getRange(4, 1, 8, 6) → A4:F11. */
    getRange(row: number, col: number, numRows: number, numCols: number): Range;
    getDataRange(): Range;
    getActiveRange(): Range;

    /** Read the merged regions of this sheet. This is how you inspect merges —
     *  there is no other way. All four optional params are 1-based and default to
     *  the whole sheet; a merge that merely OVERLAPS the queried box is included.
     *  Returns Range objects — chain .getA1Notation() / .breakApart() / .getValue(),
     *  or .getRow() / .getColumn() / .getNumRows() / .getNumColumns() for plain
     *  coordinates. getMerges() is an alias of getMergedRanges().
     *  Example: for (const r of sheet.getMergedRanges()) r.breakApart(); */
    getMergedRanges(startRow?: number, startCol?: number, numRows?: number, numCols?: number): Range[];
    getMerges(startRow?: number, startCol?: number, numRows?: number, numCols?: number): Range[];

    /** Clear the WHOLE worksheet: clear() erases content and styling,
     *  clearContents() erases content only. To clear part of a sheet, use
     *  `sheet.getRange(...).clear()` / `.clearContent()` instead.
     *  Chainable: returns this sheet. */
    clear(): Sheet;
    clearContents(): Sheet;

    /** Read the FULL configuration of an existing pivot table — the ONLY way to
     *  inspect one (PivotTable is write-only). Return shape PivotTableDetailData and
     *  the full inspect guidance live in the **sheet-pivot-tables** reference. */
    getPivotTableDetail(pivotTableId?: string, pivotTableName?: string): PivotTableDetailData;
    getObjectList(objectTypes?: string[], namePattern?: string): SheetObjectData[];
    /** Hydrate an existing pivot table by id (or name) into a pre-populated PivotTable
     *  instance for modification (then add*/set* → update() to commit). Use this — NOT
     *  createPivotTable with the same id. Modify-vs-rebuild pattern: sheet-pivot-tables. */
    getPivotTable(pivotTableIdOrName: string): PivotTable;

    insertRows(row: number, numRows?: number): void;
    deleteRow(row: number): void;
    deleteRows(row: number, numRows: number): void;
    /** Move `numRows` rows starting at `startRow` so they land before `destinationRow` (all 1-based). */
    moveRows(startRow: number, numRows: number, destinationRow: number): void;
    /** Move `numColumns` columns starting at `startColumn` so they land before `destinationColumn` (all 1-based). */
    moveColumns(startColumn: number, numColumns: number, destinationColumn: number): void;

    /** Row height APIs — unit: pixels (px). Both parameters and return values are in pixels. */
    getRowHeight(row: number): number;
    setRowHeight(row: number, height: number): void;
    setRowHeights(startRow: number, numRows: number, height: number): void;
    setRowHeightsForced(startRow: number, numRows: number, height: number): void;

    insertColumns(col: number, numCols?: number): void;
    deleteColumn(col: number): void;
    deleteColumns(col: number, numCols: number): void;
    /** Column width APIs — unit: pixels (px). Both parameters and return values are in pixels. */
    getColumnWidth(col: number): number;
    setColumnWidth(col: number, width: number): void;
    setColumnWidths(startCol: number, numCols: number, width: number): void;
    /** Fits each column to its displayed text (font size and bold included), measured from the
     *  first 500 rows. Text in a merge spanning several columns is ignored; a filter header
     *  created earlier in the same script gets room for its button. Width is capped at 360px and
     *  cells that would exceed it get wrap turned on. Columns with no text keep their width.
     *  Call it after values, number formats, fonts and the filter are set. */
    autoResizeColumns(startColumn: number, numColumns: number): Sheet;
    autoResizeColumn(columnPosition: number): Sheet;

    /** Available in both local editor and remote/online mode. On a host that lacks the outline
     *  tools the call is a no-op that logs one warning and lets the script continue — it does NOT
     *  throw, so do not wrap it in try/catch to keep a script alive, and do not treat a success
     *  return as proof the grouping exists.
     *  Group rows or columns: start is 1-based, count is positive, both are integers.
     *  addOutline raises depth by ONE (max 7); deleteOutline lowers it by ONE (min 0).
     *  Neither deletes cells nor automatically expands hidden groups. These deltas are
     *  NOT idempotent: after an ambiguous network failure, do not blindly repeat them.
     *  Example: sheet.addOutline("row", 2, 5) groups rows 2..6 inclusive.
     *  Returns this sheet; does not change cell values or grid size. */
    addOutline(dimensionType: "row" | "col", start: number, count: number): Sheet;
    deleteOutline(dimensionType: "row" | "col", start: number, count: number): Sheet;
    /** Collapse (true) or expand (false) a group using engine outline semantics.
     *  outlineLevel selects an existing depth (1..7), NOT a new depth.
     *  It is REQUIRED when expanding: sheet.updateOutline("row", 2, 5, false, 1).
     *  Only collapse may omit the selector; never pass 0 or null.
     *  Known engine limitation: expanding an outer group can partially reveal a collapsed
     *  inner group when it contains deeper nested levels. Do not assume arbitrary-depth collapse preservation.
     *  For an EXISTING group, use ONLY updateOutline. Never addOutline/deleteOutline as
     *  preparation, fallback or retry for collapse/expand: they change the grouping depth.
     *  Rows 3–4 means start=3, count=2 (not count=4). For an existing level-1 group:
     *    sheet.updateOutline("row", 3, 2, true, 1);
     *    sheet.updateOutline("row", 3, 2, false, 1);
     *  Re-read visible regions after collapse/expand before relying on old read_table boundaries. */
    updateOutline(dimensionType: "row" | "col", start: number, count: number, collapsed: boolean, outlineLevel?: number): Sheet;

    /** Freeze top N rows (0 = unfreeze rows, keeps column freeze). */
    setFrozenRows(rows: number): void;
    /** Freeze left N columns (0 = unfreeze columns, keeps row freeze). */
    setFrozenColumns(columns: number): void;

    /** Hide / show rows, columns and sheet tab. Indexes are 1-based; data is preserved (UI-only). */
    hideRow(rowIndex: number): Sheet;
    hideRows(rowIndex: number, numRows?: number): Sheet;
    showRows(rowIndex: number, numRows?: number): Sheet;
    unhideRow(rowIndex: number): Sheet;
    hideColumn(columnIndex: number): Sheet;
    hideColumns(columnIndex: number, numColumns?: number): Sheet;
    showColumns(columnIndex: number, numColumns?: number): Sheet;
    unhideColumn(columnIndex: number): Sheet;
    /** Read user-hidden rows/columns. Strictly symmetric with hideRows/showRows/
     *  hideColumns/showColumns: filter-driven hiding is NOT included.
     *  Positions are 1-based; getHiddenRows/getHiddenColumns return 1-based
     *  indices (empty array = nothing hidden). Available on both local and remote.
     *  No range limit: read a whole sheet in ONE call, e.g.
     *  getHiddenRows(1, sheet.getMaxRows()). Each upstream call has a fixed cost
     *  (remote rebuilds the workbook), so never chunk the range. The first read
     *  caches the sheet's hidden state for the rest of the script, so looping
     *  isRowHiddenByUser(r) afterwards is free. Never infer hidden state by
     *  sampling a few rows — read it. */
    isRowHiddenByUser(rowPosition: number): boolean;
    isColumnHiddenByUser(columnPosition: number): boolean;
    getHiddenRows(startRow?: number, numRows?: number): number[];
    getHiddenColumns(startColumn?: number, numColumns?: number): number[];
    hideSheet(): Sheet;
    // Show or blank out ZERO values across this sheet.
    // DISPLAY ONLY: the cell still stores 0, so getValue(), formula references and
    // SUM all still see 0. This is NOT a way to clear data — clear the range for that.
    // Available in both local editor and remote/cloud mode.
    setShowZeros(showZeros: boolean): Sheet;
    hideZeroValues(): Sheet;   // alias of setShowZeros(false)
    showZeroValues(): Sheet;   // alias of setShowZeros(true)
    // Custom sheet views (a.k.a. FILTER VIEWS): a personal view state that does
    // NOT affect what collaborators see. Different from createFilter(), which
    // sets the sheet's single shared filter that everyone sees.
    // Excel has no equivalent — this is closer to Google Sheets' filter views.
    // Views have NO name: `guid` is the only handle for switching/removing one,
    // so capture the value returned by addCustomSheetView — or recover a lost
    // guid with getCustomSheetViews().
    // columns: { col (0-based), visibleValues } — empty visibleValues = don't filter.
    // Range bounds are 1-based inclusive; give all four or none.
    // Online documents only (NOT available in the local editor).
    // ⚠️ Never use createFilter() as a stand-in: it changes the SHARED filter that
    // every collaborator sees — a different semantic, not a weaker version of this.
    getCustomSheetViews(): { guid: string; range: string; columns: { col: number; visibleValues: string[] }[] }[];   // list existing views; also recovers a lost guid
    addCustomSheetView(options?: {
      startRow?: number; startCol?: number; endRow?: number; endCol?: number;
      columns?: { col: number; visibleValues: string[] }[];
    }): string;   // returns the new view's guid
    removeCustomSheetView(guid: string): Sheet;   // removes only the personal view state
    // FLOATING IMAGE operations (beyond insert/remove). All URL-only: pass an
    // image URL, NOT a data URI or local path (those go through insertFloatImage).
    // row/col are 1-based; width/height are pixels. drawingId comes from
    // getObjectList(["floatImage"]). Available in both local and remote mode, with
    // two remote-only constraints: updateFloatImage swaps the link but cannot
    // move/resize (row/col/width/height are rejected there), and multiAddFloatImage
    // requires every image to sit in the same sheet.
    updateFloatImage(drawingId: string, imageUrl: string, options?: { row?: number; col?: number; width?: number; height?: number }): Sheet;
    multiAddFloatImage(images: Array<{ drawingId: string; image: string; row?: number; col?: number; width?: number; height?: number; zIndex?: number }>): Sheet;
    convertFloatImageToCellImage(drawingId: string, row: number, col: number): Sheet;
    showSheet(): Sheet;
    // Show/hide this sheet's GRIDLINES — the light grey cell boundaries drawn by
    // default across the whole sheet. Hiding them gives a clean canvas (reports, covers).
    // NOT the same as cell borders: this never affects borders set via Range.setBorder
    // or style APIs. Local editor only (not available in remote/cloud mode).
    setGridLinesVisible(visible: boolean): Sheet;
    hideGridLines(): Sheet;   // alias of setGridLinesVisible(false)
    showGridLines(): Sheet;   // alias of setGridLinesVisible(true)
    isSheetHidden(): boolean;

    newChart(
      drawingId: string,
      chartType: string,   // value list incl. combo presets: see charts-visual
      dataRange: Range,
      anchorRow: number, anchorCol: number,   // 0-based; -1, -1 = let newChart pick (see charts-create)
      offsetX: number, offsetY: number,
      width: number, height: number,          // default 600, 375
      options?: ChartOptions & {
        // Optional overrides of the Shim's data-layout inference (see charts-create — Common creation pitfalls)
        useColumnAsSeries?: boolean; firstRowAsHeader?: boolean;
        firstColumnAsCategory?: boolean;   // columns as series: first column = X axis; rows as series: first column = series names
      },
    ): EmbeddedChart;
    /** Builder form for series-based charts (non-contiguous columns, custom series names). See ChartBuilder. */
    newChart(): ChartBuilder;
    /** Compatibility no-op: chart is already inserted at newChart() time. */
    insertChart(chart: EmbeddedChart): void;
    // Delete: sheet.removeChart(chartId). Id lookup + reuse pitfalls: charts-delete.
    removeChart(chartId: string): void;
    // Insert a REAL ATTACHMENT (the file itself, not a link) into a cell: the bytes go
    // into the document's attachment storage, the cell shows the file name and opens the
    // file on click. row/col are 1-based; filePath is an absolute path readable from the
    // MCP server (the sandbox), not a browser path. options.fileName overrides the stored
    // name (default: filePath's file name — don't append an extension it already has),
    // options.text the cell text. Online only — a local workbook throws; fall back
    // to setLink() there. Files over 200MB are rejected.
    insertAttachment(row: number, col: number, filePath: string, options?: { fileName?: string; text?: string }): void;
    // Insert an image at the specified cell position. row and col are 1-based.
    // imageData: base64 encoded image data or data URI (e.g. "data:image/png;base64,...")
    insertImage(row: number, col: number, imageData: string): void;
    // Insert a FLOATING image: a drawing object anchored to a cell but laid out
    // independently of the grid (it does NOT scale with that cell's row height /
    // column width). Use insertImage above when the image should live inside the cell.
    // drawingId must be unique in the workbook; it is the id getObjectList reports
    // (object_type === "float_image") and the id removeImage takes.
    // row/col are 1-based. offsets/width/height are pixels; width/height 0 = intrinsic size.
    // Available in BOTH local and remote mode, but imageData has OPPOSITE forms:
    //   local:  data URI or local absolute path (http(s) URLs are rejected - export would
    //           drop the image silently).
    //   remote: an accessible http(s) URL (local paths / data URIs cannot be uploaded).
    // drawingId: required locally (workbook-unique; removeImage/update need it).
    //   Remotely the server assigns the id, so the value passed here is ignored --
    //   take the id from getObjectList for later remove/update.
    insertFloatImage(
      drawingId: string,
      row: number,
      col: number,
      imageData: string,
      options?: { horizontalOffset?: number; verticalOffset?: number; width?: number; height?: number; zIndex?: number },
    ): Sheet;
    // DELETE a floating image by its drawingId (look it up via getObjectList).
    // Available in BOTH local and remote mode: remote deletes by drawingId only
    // (it has no row/col form - see removeCellImage below, which is local-only).
    removeImage(drawingId: string): Sheet;
    // DELETE a cell image (image stored inside a cell) at the given 1-based row/col.
    // Local editor only (not available in remote/cloud mode).
    removeCellImage(row: number, col: number): Sheet;
    // Insert a floating SHAPE or LINE with the default style, same as the UI's "Insert > Shape".
    // LOCAL editor only. Top-left corner = 1-based row/col (+ pixel offsets), size = width x height
    // px (1..10000, default 120x80; a line may use 0 for one side); hidden rows/columns are skipped;
    // the new object lands on top of existing drawings. drawingId must be workbook-unique (also the
    // name and the id used by getObjectList(['shape']) / removeShape).
    // options.shapeType (default "rect"): one of the 167 names in sheet-shapes.md — 158 shapes
    // (OOXML preset names, e.g. roundRect, teardrop, snip1Rect) + 9 lines (menu names, e.g.
    // oneEndArrowStraight, twoEndArrowBent). READ sheet-shapes.md to map the user's wording.
    insertShape(
      drawingId: string,
      row: number,
      col: number,
      options?: {
        shapeType?: string;
        horizontalOffset?: number;
        verticalOffset?: number;
        width?: number;
        height?: number;
      },
    ): Sheet;
    // DELETE a shape (including hand-drawn lines) by drawingId. Image / chart ids are rejected.
    // LOCAL editor only.
    removeShape(drawingId: string): Sheet;
    // RESIZE an existing shape or line in place, same as dragging its corner in the UI: the
    // top-left corner stays; type, fill, outline, text, name and stacking order are kept. Pass at
    // least one of width / height in px (1..10000; a line may use 0 for one side); the omitted one
    // keeps its current value; hidden rows/columns are skipped. To change a shape's size, use this
    // instead of removeShape + insertShape (that loses text / style). Image / chart ids are
    // rejected. LOCAL editor only.
    resizeShape(drawingId: string, size: { width?: number; height?: number }): Sheet;
    // CONVERT a cell image into a FLOATING image. row/col are 1-based.
    // There is NO imageData/url parameter: the url is read from the cell by the
    // engine (cell images store it as ["url", width, height, [crop]?]). Passing a
    // url is rejected — it is written into the floating image's blip (embed/link)
    // and a wrong guess only shows up as a broken picture at export time.
    // The cell's content is cleared, and cell-image cropping is NOT carried over.
    // Find the resulting drawing id via getObjectList(['floatImage']).
    // Works in both local editor and remote/cloud mode: the url is read from the cell
    // itself by the backend, so pass row/col only (no imageData/url parameter).
    convertCellImageToFloatImage(
      row: number,
      col: number,
      options?: { width?: number; height?: number },
    ): Sheet;
    getCharts(): EmbeddedChart[];
    /** Exact-match lookup; must hit exactly one chart (0 → ERR_CHART_NOT_FOUND, >1 → ERR_INVALID_ARGUMENT). At least one criterion required. */
    findChart(criteria: {
      chartType?: string; dataRange?: Range; anchorRow?: number; anchorCol?: number; title?: string;
    }): EmbeddedChart;
    // This script method only creates the filter range; it does not accept MCP column criteria.
    // Creates the filter on this range. Call this FIRST before setColumnFilterCriteria —
    // a filter must exist for criteria to take effect. Throws if the sheet already has one.
    createFilter(range: Range): Filter;
    // Lazy handle to this sheet's filter. ALWAYS returns a non-null object even when no
    // filter exists, so a non-null return does NOT mean a filter is present. Prefer calling
    // createFilter() first (catch its "already has a filter" error) over getFilter() truthiness.
    getFilter(): Filter;
    getSheetName(): string;

    // [CLOUD_AGENT only]
    // Mark a range as private (content masked from viewers); isUnset=true removes the marking. All params 1-based.
    setPrivateRange(startRow: number, startCol: number, numRows: number, numCols: number, isUnset?: boolean): void;

    // Data validation — works in local editor mode and remote mode. type is case-insensitive.
    // The last argument depends on type:
    //   LIST / MULTIPLE_LIST → DataValidationOption[] (id defaults to text; colors are "#RRGGBB");
    //   WHOLE / DECIMAL / MUST_FLOAT / DATE / TIME / TEXT_LENGTH → DataValidationCriteria { op, formula1, formula2? };
    //   DATE / TIME may omit it: the cells must hold a date / time, with no range. When the user asks
    //   for "dates only" without a range, omit it — never invent one;
    //   NONE → omit it; NONE removes rules from the target.
    // MULTIPLE_LIST is remote/CloudAgent only: local files are xlsx, which has no multi-select
    // dropdown, so the local editor rejects it — use LIST there.
    // DECIMAL accepts any number in the range, integers included. For "decimals only, no integers" use
    // MUST_FLOAT (remote/CloudAgent only — xlsx has no such rule, so locally use DECIMAL and tell the user
    // integers still pass). MUST_FLOAT always needs a range; if the user gave none, ask — never invent one.
    // A new rule replaces any existing rule on those cells. DATE / TIME also give the target cells a
    // date / time number format that follows how the bounds are written: "2024-01-31" → yyyy-mm-dd,
    // "2024/01/31" → yyyy/mm/dd, "09:00" → hh:mm (seconds only when a bound has them, e.g. "18:30:00").
    // So write the bounds in the user's own style: "09:00 to 18:00" → "09:00" / "18:00", never "09:00:00".
    // If the user's words leave the style or the value unclear (e.g. "9 to 6"), ask with AskUserQuestion.
    // With no bounds the cells get yyyy/m/d or h:mm:ss.
    // ranges are A1 strings on this sheet such as ["A2:A100", "C2:C100"] (a single cell "B3" is fine);
    // use setDataValidationByColumns for whole columns — "A:A" and "$A$1" forms are rejected.
    // This does not grow the grid; use setDataValidationByColumns for future input rows.
    // e.g. sheet.setDataValidation("WHOLE", ["B2:B100"], { op: "between", formula1: 1, formula2: 100 });
    //      sheet.setDataValidation("DATE", ["C2:C100"], { op: "greater_than_or_equal", formula1: "2024-01-01" });
    //      sheet.setDataValidation("DATE", ["E2:E100"]);  // any date, no range
    //      sheet.setDataValidation("MUST_FLOAT", ["F2:F100"], { op: "between", formula1: 0, formula2: 100 });  // 3.5 ok, 5 rejected
    //      sheet.setDataValidation("LIST", ["D2:D100"], [{ text: "Yes" }, { text: "No" }]);
    setDataValidation(type: DataValidationType, ranges: string[], optionsOrCriteria?: DataValidationOption[] | DataValidationCriteria): void;
    // Whole columns: colIndexes are 0-based [{start,end}] (column A = 0); ignoreRows skips header rows;
    // rows added later inherit the rule. The last argument follows setDataValidation.
    // e.g. sheet.setDataValidationByColumns("TEXT_LENGTH", [{ start: 3, end: 3 }], 1, { op: "less_than_or_equal", formula1: 20 });
    setDataValidationByColumns(type: DataValidationType, colIndexes: Array<{ start: number; end: number }>, ignoreRows?: number, optionsOrCriteria?: DataValidationOption[] | DataValidationCriteria): void;

    /** Add a new conditional format rule. Returns { cf_id } — save for update/remove. */
    addConditionalFormat(params: AddConditionalFormatParams): { cf_id: string };
    /** Query existing rules on this sheet (optionally filtered by range). Returns brief info only (cf_id/priority/ranges) — rule details are NOT returned. */
    getConditionalFormats(params: GetConditionalFormatsParams): { items: ConditionalFormatItem[] };
    /** Full replacement of an existing rule identified by cf_id. */
    updateConditionalFormat(params: UpdateConditionalFormatParams): void;
    /** Remove one rule by cf_id, or all rules when is_remove_all: true. */
    removeConditionalFormat(params: RemoveConditionalFormatParams): void;

    // [CLOUD_AGENT only]
    /** Protect a range or the entire sheet. Returns { protect_range_id } — save for update/delete. */
    addProtectRange(params: AddProtectRangeParams): { protect_range_id: string };
    /** Change the protected range identified by protect_range_id. */
    updateProtectRange(params: UpdateProtectRangeParams): void;
    /** Remove a protection by protect_range_id. */
    deleteProtectRange(params: DeleteProtectRangeParams): void;
    /** List all protections on this sheet. */
    getProtectRanges(params: GetProtectRangesParams): { items: ProtectRangeItem[] };
  }

  /** Return shape of Range.auditFormulaConsistency(). All row/col indices are 0-based. */
  interface FormulaConsistencyReport {
    /** true when every formula cell shares the majority R1C1 pattern and there are no gaps. */
    is_consistent: boolean;
    total_formula_cells: number;
    distinct_patterns: number;
    majority_pattern: string;
    majority_count: number;
    groups: Array<{ r1c1: string; count: number; cells: Array<{ row: number; col: number }> }>;
    outliers: Array<{ row: number; col: number; r1c1: string }>;
    gaps: Array<{ row: number; col: number }>;
  }

  interface Range {
    getSheetId(): string;
    getRow(): number;
    getColumn(): number;
    getNumRows(): number;
    getNumColumns(): number;
    getA1Notation(): string;

    getValue(): string | number | boolean | null;
    getValues(): any[][];
    setValue(value: any): void;
    /** The matrix must match this range's row and column counts exactly.
     *  A shape mismatch is rejected before any value is queued for writing. */
    setValues(values: any[][]): void;
    /** Three different erasers — pick by what must survive:
     *  clear() erases content AND styling, clearContent() erases values and
     *  formulas but keeps styling, clearFormat() erases styling but keeps
     *  content. All three are chainable. */
    clear(): Range;
    clearContent(): Range;
    clearFormat(): Range;

    setFormula(formula: string): void;
    /** The matrix must match this range exactly; empty strings are skipped.
     *  Use clearContent() when existing formulas must be removed. */
    setFormulas(formulas: string[][]): void;
    getFormula(): string;
    getFormulas(): string[][];
    /** Audit this rectangle for formula-pattern consistency (R1C1-normalised):
     *  flags outlier formulas and non-formula gaps. Useful for the audit-spreadsheet flow. */
    auditFormulaConsistency(): FormulaConsistencyReport;

    getNumberFormat(): string;
    getNumberFormats(): string[][];
    setNumberFormat(fmt: string): void;
    setNumberFormats(fmts: string[][]): void;

    getBackground(): string;
    getBackgrounds(): string[][];
    setBackground(color: string | null): void;
    setBackgrounds(colors: (string | null)[][]): void;

    setFontColor(color: string): void;
    setFontColors(colors: string[][]): void;
    getFontColor(): string;
    getFontColors(): string[][];
    setFontFamily(family: string): void;
    setFontFamilies(families: string[][]): void;
    getFontFamily(): string;
    getFontFamilies(): string[][];
    setFontSize(size: number): void;
    setFontSizes(sizes: number[][]): void;
    getFontSize(): number;
    getFontSizes(): number[][];
    setFontLine(line: "underline" | "line-through" | "none"): void;
    setFontLines(lines: string[][]): void;
    getFontLine(): string;
    getFontLines(): string[][];
    setFontWeight(weight: "bold" | "normal"): void;
    setFontWeights(weights: string[][]): void;
    getFontWeight(): string;
    getFontWeights(): string[][];
    setFontStyle(style: "italic" | "normal"): void;
    setFontStyles(styles: string[][]): void;
    getFontStyle(): string;
    getFontStyles(): string[][];
    setWrap(wrap: boolean): void;
    setWraps(wraps: boolean[][]): void;
    getWrap(): boolean;
    getWraps(): boolean[][];
    /** "middle" is folded to "center"; getters return "" when unset. Setting "" clears the override. */
    setVerticalAlignment(align: "" | "top" | "center" | "middle" | "bottom" | "justify" | "distributed"): void;
    setVerticalAlignments(aligns: string[][]): void;
    getVerticalAlignment(): string;
    getVerticalAlignments(): string[][];

    /** "justify" = 两端对齐, "distributed" = 分散对齐, "center_continuous" = 跨列居中.
     *  center_continuous is NOT a merge: call it on the WHOLE span (e.g. getRange("A1:D1"))
     *  and keep the cells right of the text empty — layout stops at the first cell that is
     *  not center_continuous or has a value. Unknown names throw. */
    setHorizontalAlignment(align: "" | "general" | "left" | "center" | "right" | "fill" | "justify" | "center_continuous" | "distributed"): void;
    setHorizontalAlignments(aligns: string[][]): void;
    /** Returns the stored name or "" when unset; the value round-trips into setHorizontalAlignment(s). */
    getHorizontalAlignment(): string;
    getHorizontalAlignments(): string[][];

    /** Text rotation in degrees, -90..90: positive = counter-clockwise, negative = clockwise, 0 = none. */
    setTextRotation(degrees: number): void;
    setTextRotations(degrees: number[][]): void;
    /** true = stacked vertical text (one character per line); false = back to unrotated. */
    setVerticalText(vertical: boolean): void;
    getTextRotation(): { degrees: number; vertical: boolean };
    getTextRotations(): { degrees: number; vertical: boolean }[][];

    merge(): void;
    mergeAcross(): void;
    mergeVertically(): void;
    breakApart(): void;
    /** Merge regions overlapping this range (may extend outside it), and whether
     *  there is any. The read side of merging lives here and on Sheet — do NOT
     *  reach for other GAS-style spellings, they DO NOT EXIST. */
    getMergedRanges(): Range[];
    isPartOfMerge(): boolean;

    /** Create a pivot table, then configure via add*/set* → update(). Full usage in
     *  the **sheet-pivot-tables** reference. */
    createPivotTable(id: string, sourceData: Range, name?: string): PivotTable;

    /** Also returns the cell's own diagonals: diagonalDown (↘) / diagonalUp (↗), `null` when not
     *  drawn — read them back to verify a diagonal was added or removed. For a merged range the
     *  diagonal lives on the top-left anchor cell. */
    getBorder(): { top: BorderSide | null; bottom: BorderSide | null; left: BorderSide | null; right: BorderSide | null;
      diagonalDown: BorderSide | null; diagonalUp: BorderSide | null };
    getBorders(): { top: BorderSide | null; bottom: BorderSide | null; left: BorderSide | null; right: BorderSide | null;
      diagonalDown: BorderSide | null; diagonalUp: BorderSide | null }[][];
    /** diagonalDown (↘ top-left to bottom-right) / diagonalUp (↗ bottom-left to top-right) are
     *  the cell's OWN diagonal borders, not range-internal lines. Extra optional args at the end
     *  (after color/style) so existing 8-arg calls stay valid. Both diagonals share ONE line
     *  style — pass the same color/style for both.
     *  For a MERGED range, target only its top-left anchor: the engine renders just that cell's
     *  diagonal across the whole merged rectangle. The set_cell_range MCP tool normalizes this
     *  automatically; this shim method does NOT. To REMOVE a diagonal, use set_cell_range with
     *  `diagonalDown: false` / `diagonalUp: false` — passing false here only omits the line. */
    setBorder(
      top: boolean, left: boolean, bottom: boolean, right: boolean,
      vertical: boolean, horizontal: boolean, color?: string, style?: string,
      diagonalDown?: boolean, diagonalUp?: boolean,
    ): Range;
    setBorders(borders: {
      top: BorderSide | null; bottom: BorderSide | null; left: BorderSide | null; right: BorderSide | null;
      diagonalDown?: BorderSide | null; diagonalUp?: BorderSide | null;
    }[][]): Range;
    /** Attach a hyperlink to every cell in this range; omit displayText to keep each cell's text.
     *  NOT GAS-compatible: Apps Script's Range has no setLink/clearLink (hyperlinks there go through
     *  RichTextValue). Never fake a link with setValue(url) — that overwrites the cell text.
     *  One RPC per cell, capped at 500 cells per call (larger ranges throw before any write).
     *  linkType: "normal" (default, web URL) | "email" | "phone" | "worksheet". For email/phone pass the BARE address in url
     *  (a@b.com / 13800138000), never a mailto:/tel: prefix — a mailto:/tel: url written without linkType becomes a dead link
     *  when clicked. The value must pass the same validation as typing it in the UI (email: TLD of 2+ letters; phone: mobile,
     *  landline with optional extension, or a special number like 110/10086), otherwise the call throws before any write. For "worksheet" url is the target sheet's sheetId (must exist in this workbook), which links to that sheet.
     *  Example: range.setLink("a@b.com", undefined, "email"); range.setLink(otherSheet.getSheetId(), undefined, "worksheet"). */
    setLink(url: string, displayText?: string, linkType?: "normal" | "email" | "phone" | "worksheet"): Range;
    /** NOT GAS-compatible (see setLink). Remove the hyperlink; cell text is untouched. */
    clearLink(): Range;
    /** Insert blank cells at this range. "ROWS" shifts cells below this range DOWN, "COLUMNS" shifts
     *  cells to the right of it RIGHT. A range that spans every column (ROWS) / every row (COLUMNS)
     *  inserts whole rows / columns; any narrower range moves ONLY the columns (rows) it covers.
     *  ⚠️ Partial insert has the same formula / merged-cell caveats as deleteCells. */
    insertCells(shiftDimension: "ROWS" | "COLUMNS"): Range;
    /** Delete the cells of this range. "ROWS" shifts cells below it UP, "COLUMNS" shifts cells to its
     *  right LEFT. A range spanning every column (ROWS) / every row (COLUMNS) deletes whole rows /
     *  columns; any narrower range moves ONLY the columns (rows) it covers — other columns are untouched.
     *  ⚠️ Unlike the UI, a partial shift does NOT rewrite formula references: a formula pointing at a
     *  shifted or deleted cell keeps its text and silently reads whatever now sits at that address.
     *  Re-check dependent formulas afterwards (whole rows / columns do rewrite them).
     *  ⚠️ Do not cut through a merged cell — the UI refuses; here it is silently unmerged, or the call
     *  fails after already modifying data. Unmerge first. */
    deleteCells(shiftDimension: "ROWS" | "COLUMNS"): void;
    /** Sort the ROWS of this range in place. ⚠️ Only columns INSIDE this range move
     *  with each row; columns outside the range stay put. Sorting a range narrower
     *  than the data block TEARS every record horizontally (irreversible) — the sort
     *  range MUST span the block's full width. Boundary depends on read_table's
     *  `truncated`: false → start_col..end_col; true → end_col is only the visible
     *  cutoff (= visible_end_col), widen to actual_end_col and confirm the real edge
     *  before sorting (same for end_row vs actual_end_row). */
    sort(column: number): Range;
    sort(spec: { column: number; ascending?: boolean }): Range;
    sort(specs: { column: number; ascending?: boolean }[]): Range;

    /** Comments / 批注: full note-form vs anchor-form guidance and the group-id
     *  contract live in **sheet-comments** (single source of truth). Entry points:
     *  createComment(id?, text?) — id OPTIONAL (pass '' to derive it from the cell
     *  position, so the same cell always reuses the same anchor); the FIRST argument
     *  is the optional id, the SECOND is the text — createComment('nice') writes NO
     *  text (it takes 'nice' as the id). Cross-script delete: getComment() looks the
     *  anchor up by current position (returns null when absent; remote-only query),
     *  removeComment() deletes it and throws when the cell has no comment. */
    createComment(id?: string, text?: string): Comment;
    getComment(): Comment | null;
    removeComment(): void;
  }

  class Utility {
    static sleep(ms: number): void;
    static describeSheets(ss: Spreadsheet): { name: string; rows: number; cols: number }[];

    static readDataInBatches(
      sheet: Sheet, startRow: number, numCols: number,
      cb: (rows: any[][]) => void, batchSize?: number,
    ): void;

    static groupBy(data: any[][], keyCol: number, valueCol: number): {
      key: any; sum: number; count: number; avg: number;
    }[];
    static validateData(data: any[][], keyCols: number[]): {
      emptyRows: number[]; duplicateRows: number[];
    };

    static deleteRowsWhere(
      sheet: Sheet, info: TableInfo,
      predicate: (row: any[]) => boolean,
    ): { deleted: number; remaining: number };
    static keepRowsWhere(
      sheet: Sheet, info: TableInfo,
      predicate: (row: any[]) => boolean,
    ): { kept: number; removed: number };
    static deduplicateRows(sheet: Sheet, info: TableInfo, keyCol: number): {
      kept: number; removed: number;
    };

    static findAndReplace(sheet: Sheet, info: TableInfo, search: string, replace: string): number;
    static copyRowsTo(
      src: Sheet, dst: Sheet, srcInfo: TableInfo,
      predicate: (row: any[]) => boolean,
    ): number;
  }

  interface BorderSide {
    color: string;  // hex color e.g. "FF000000"
    style: string;  // "SOLID" | "SOLID_MEDIUM" | "SOLID_THICK" | "DASHED" | "DOTTED" | "DOUBLE" | "HAIR"
  }

  interface TableInfo {
    startRow: number; startCol: number; endRow: number; endCol: number;
    orientation: "ROW" | "COLUMN" | "MATRIX";
    headers: string[]; numCols: number; numDataRows: number;
    cells: Record<string, any>;
    formulas: Record<string, string>;
    formats: Record<string, string>;
    hasMore: boolean;
  }

  enum FilterCriteriaType {
    VALUE = 0,
    COLOR = 1,
    CONDITION = 2,
  }

  interface FilterColumnCriteria {
    // col: 0-based column index, e.g., to filter the 4th column, pass col = 3
    col: number;
    criteria: {
      type: FilterCriteriaType;
      visible_values: string[];
    };
  }

  // ChartOptions / ChartTextStyle full type shapes live in charts-visual (single
  // source of truth; not duplicated here to avoid drift). Used by newChart options?
  // (above) and setOptions/getOptions (below). Read charts-visual before filling them.

  class EmbeddedChart {
    getChartType(): string;
    getDrawingId(): string;
    getTitle(): string;
    /** Top-left anchor row (0-based); -1 when unknown. Use with getCharts() to
     *  probe existing charts' positions before placing a new one. */
    getAnchorRow(): number;
    /** Top-left anchor column (0-based); -1 when unknown. */
    getAnchorCol(): number;
    /** Chart width in px; -1 when the backend does not report a size. */
    getWidth(): number;
    /** Chart height in px; -1 when the backend does not report a size. */
    getHeight(): number;
    setOptions(options: ChartOptions): EmbeddedChart;
    /** Patch only series[index]; other series are untouched (sent as [{}, …, patch], merged by index on the backend). */
    updateSeries(index: number, patch: NonNullable<ChartOptions["series"]>[number]): EmbeddedChart;
    getOptions(): ChartOptions;
    setChartType(chartType: string): EmbeddedChart;
    setTitle(title: string): EmbeddedChart;
    setPosition(anchorRow: number, anchorCol: number, offsetX: number, offsetY: number): EmbeddedChart;
    setSize(width: number, height: number): EmbeddedChart;
    setDataRange(range: Range): EmbeddedChart;
    /** Rebuild an existing chart from explicit series (non-contiguous columns, custom names, per-series type/style). Exclusive with setDataRange. */
    setSeries(series: ChartSeries[], categoryRange?: Range): EmbeddedChart;
    /** Bounding rectangle of all referenced cells (values, series names, categories). For a non-contiguous source it also covers unused cells in between and logs a CHART_DATA_RANGE_NONCONTIGUOUS warning; use getRanges() instead. */
    getDataRange(): Range;
    /** Contiguous source: [getDataRange()]. Non-contiguous source: one value range per series, in series order, WITHOUT the series-name header or category range — pass each back as setSeries valueRange as-is. */
    getRanges(): Range[];
    remove(): void;
  }

  // ChartSeries — one series for ChartBuilder.setSeries / EmbeddedChart.setSeries. All ranges on the same sheet.
  interface ChartSeries {
    valueRange: Range;     // numbers only, one row or one column; the header cell goes to nameRange
    nameRange?: Range;     // single cell holding the series name
    name?: string;         // literal series name when there is no header cell
    type?: "COLUMN" | "STACKED_COLUMN" | "LINE" | "MARKER_LINE" | "AREA" | "STACKED_AREA";   // per-series type → combo chart
    style?: { fillColor?: string; lineColor?: string; lineWidthPt?: number; markerStyle?: string; markerSize?: number };
  }

  // ChartBuilder — returned by sheet.newChart() with no arguments. Creates the chart from explicit
  // series in one call. Chain the setters, then build(); nothing is written before build().
  class ChartBuilder {
    setChartType(chartType: string): ChartBuilder;
    /** categoryRange: category labels without header, same length as each valueRange. Required for FUNNEL / WATERFALL / REGION_MAP / TREEMAP; these and PIE plot only the first series. */
    setSeries(series: ChartSeries[], categoryRange?: Range): ChartBuilder;
    /** Same ChartOptions as newChart's options parameter; pass the complete styling here. */
    setOptions(options: ChartOptions): ChartBuilder;
    /** 0-based; omit to let build() pick a free spot (same placement rules as newChart with -1, -1). */
    setPosition(anchorRow: number, anchorCol: number, offsetX: number, offsetY: number): ChartBuilder;
    /** px; default 600 × 375. */
    setSize(width: number, height: number): ChartBuilder;
    build(): EmbeddedChart;
  }

  // class PivotTable (WRITE-ONLY pivot config class) — full declaration + create/
  // inspect/modify usage are the single source of truth in sheet-pivot-tables (not
  // duplicated here to avoid drift); Read it before any pivot work (§4.3.3). To READ
  // a pivot use sheet.getPivotTableDetail() (above); GAS-style getPivotTables() /
  // getPivotTableById() / getRowGroups() DO NOT EXIST.
  // Supported capabilities (all detailed in sheet-pivot-tables): field config with
  // per-field sort (ASC/DESC/MANUAL), show-values-as (PERCENT_OF_ROW etc.), compact
  // layout & grand-total toggles, style theme, data-source change, and refresh()
  // to recompute after source edits.

  // class Comment — full declaration + note-form vs anchor-form guidance live in
  // sheet-comments (single source of truth). Entry points:
  //   range.createComment(id?, text?): Comment  (id OPTIONAL: omit it and the id is derived
//                                            from the position, so the same cell reuses
//                                            the same anchor; see sheet-comments)
  //   comment.moveTo(range): Comment            (anchor relocation only, not text edit)
  //   comment.delete(): void
  //   comment.getRow() / getCol(): number       (0-based current anchor)

  class Filter {
    remove(): void;
    /** Set VALUE criteria for one column (columnPosition is 1-based).
     *  visibleValues must be nonempty; an empty array is rejected by MCP.
     *  Columns not passed keep their existing criteria.
     *  This script wrapper remains VALUE-only: COLOR/CONDITION objects belong to
     *  the existing MCP update_filter tool, not this method's visibleValues argument.
     *  IMPORTANT: Create a filter first via Sheet.createFilter(range). */
    setColumnFilterCriteria(columnPosition: number, visibleValues: string[]): void;
  }

  interface AdapterGridRange {
    sheet_id: string;
    start_row_index: number;
    start_col_index: number;
    end_row_index: number;
    end_col_index: number;
  }

  interface ChartObjectInfoData {
    chart_type: string;
  }

  interface PivotTableObjectInfoData {
    row_group_count: number;
    column_group_count: number;
    value_count: number;
  }

  interface TableObjectInfoData {
    has_header: boolean;
    column_count: number;
  }

  interface FloatImageObjectInfoData {
    width: number;
    height: number;
  }

  interface ShapeObjectInfoData {
    /** OOXML preset geometry name, e.g. "rect" / "rightArrow". */
    shape_type: string;
  }

  interface SheetObjectData {
    object_id: string;
    object_type: string;
    name: string;
    display_range?: AdapterGridRange;
    data_range?: AdapterGridRange;
    chart_info?: ChartObjectInfoData;
    pivot_table_info?: PivotTableObjectInfoData;
    table_info?: TableObjectInfoData;
    float_image_info?: FloatImageObjectInfoData;
    /** Only when object_type === "shape" (local editor). */
    shape_info?: ShapeObjectInfoData;
  }

  // interface PivotTableDetailData — the shape returned by Sheet.getPivotTableDetail()
  // (pivot_table_id / pivot_table_name / anchor_row|col (1-based) / row_group_columns /
  // column_group_columns / pivot_values / filters / source_data_range (1-based, closed)).
  // The full field-by-field declaration points to the **sheet-pivot-tables** reference,
  // which is always loaded before pivot work (§4.3.3); it is not duplicated here.

  type ConditionalFormatOp =
    | "GT" | "LT" | "GTE" | "LTE" | "EQ" | "NEQ"
    | "BETWEEN" | "NOT_BETWEEN"
    | ">" | "<" | ">=" | "<=" | "==" | "!=";

  interface ConditionalFormatStyle {
    /** Hex color with leading #, e.g. "#FF0000" */
    font_color?: string;
    /** Hex color with leading #, e.g. "#FFFF00" */
    bg_color?: string;
    bold?: boolean;
    italic?: boolean;
    underline?: boolean;
    strikethrough?: boolean;
  }

  /** 阈值（cfvo），色阶 / 数据条 / 图标集共用 */
  interface ConditionalFormatCfvo {
    /** MIN / MAX / NUM / PERCENT / PERCENTILE（大小写不敏感） */
    type: string;
    /** 数值，NUM / PERCENT / PERCENTILE 时使用 */
    value?: number;
    /** 该档位颜色 "#RRGGBB"；色阶每档必填 */
    color?: string;
  }

  interface ConditionalFormatRule {
    /** Rule type — determines which extra sub-object is required. */
    type:
      | "CF_CELL_IS"        // requires cell_is
      | "CF_UNIQUE_VALUES"  // no extra fields
      | "CF_DUPLICATE_VALUES" // no extra fields
      | "CF_TOP10"          // requires top10
      | "CF_ABOVE_AVERAGE"  // optional above_average sub-object
      | "CF_COLOR_SCALE"    // requires color_scale（2 或 3 档，每档带 color）
      | "CF_DATA_BAR"       // requires data_bar
      | "CF_ICON_SET"       // requires icon_set
      | "CF_EXPRESSION"     // requires expression（自定义公式）
      | "CF_CONTAINS_TEXT"      // requires text
      | "CF_NOT_CONTAINS_TEXT"  // requires text
      | "CF_BEGINS_WITH"        // requires text
      | "CF_ENDS_WITH"          // requires text
      | "CF_TIME_PERIOD"    // requires time_period
      | "CF_CONTAINS_BLANKS"      // no extra fields
      | "CF_NOT_CONTAINS_BLANKS"  // no extra fields
      | "CF_CONTAINS_ERRORS"      // no extra fields
      | "CF_NOT_CONTAINS_ERRORS"; // no extra fields
    /** Required when type === "CF_CELL_IS" */
    cell_is?: {
      op: ConditionalFormatOp;
      /** One formula for single-value ops; two formulas for BETWEEN / NOT_BETWEEN. */
      formulas: string[];
    };
    /** Required when type === "CF_TOP10" */
    top10?: {
      /** Number of top/bottom items or percentage points (1–1000). */
      rank: number;
      /** true = bottom N instead of top N */
      bottom?: boolean;
      /** true = treat rank as a percentage */
      percent?: boolean;
    };
    /** Optional when type === "CF_ABOVE_AVERAGE" */
    above_average?: {
      /** true = above average (default); false = below average */
      above_average?: boolean;
      /** true = include cells equal to the average */
      equal_average?: boolean;
      /** Standard deviation multiplier (0 = use mean directly) */
      std_dev?: number;
    };
    /** Required when type === "CF_COLOR_SCALE"：2 档=双色阶，3 档=三色阶，每档带 color */
    color_scale?: { cfvos: ConditionalFormatCfvo[] };
    /** Required when type === "CF_DATA_BAR" */
    data_bar?: {
      cfvos: ConditionalFormatCfvo[];
      fill_color?: string;
      border_color?: string;
      min_length?: number;
      max_length?: number;
      /** true = 只显示数据条、隐藏数值 */
      show_value?: boolean;
    };
    /** Required when type === "CF_ICON_SET" */
    icon_set?: {
      /** 图标样式名，OOXML ST_IconSetType 字面量（严格区分大小写），如 "3Arrows" / "3TrafficLights1" / "3TrafficLights2" / "3Symbols" / "5Rating"；红绿灯没有裸名 "3TrafficLights" */
      icon_set: string;
      cfvos: ConditionalFormatCfvo[];
      show_value?: boolean;
      percent?: boolean;
      /** true = 反转图标顺序 */
      reverse?: boolean;
    };
    /** Required when type === "CF_EXPRESSION"：自定义公式规则 */
    expression?: {
      /** 结果为布尔值的公式，如 "=A1>100" */
      formula: string;
    };
    /** Required for CONTAINS_TEXT / NOT_CONTAINS_TEXT / BEGINS_WITH / ENDS_WITH */
    text?: { text: string };
    /** Required when type === "CF_TIME_PERIOD"：如 Last7Days / ThisMonth / Yesterday */
    time_period?: { time_period: string };
    /**
     * 命中样式。色阶 / 数据条 / 图标集这类「可视化规则」自带颜色或图形，
     * 不需要也不应传 style；其余规则必填且至少一项非默认。
     */
    style?: ConditionalFormatStyle;
  }

  interface AddConditionalFormatParams {
    /** Range strings — each entry is "SheetID$A1:B100" or plain "A1:B100". */
    ranges: string[];
    rule: ConditionalFormatRule;
  }

  interface GetConditionalFormatsParams {
    /** Optional: filter results to rules that overlap these ranges. */
    ranges?: string[];
  }

  /** Brief info only — the full rule (type/style/params) is NOT echoed back by getConditionalFormats. */
  interface ConditionalFormatItem {
    cf_id: string;
    priority: number;
    ranges: string[];
  }

  interface UpdateConditionalFormatParams {
    cf_id: string;
    ranges: string[];
    rule: ConditionalFormatRule;
  }

  interface RemoveConditionalFormatParams {
    /** Remove a specific rule by id. Mutually exclusive with is_remove_all. */
    cf_id?: string;
    /** true = remove ALL rules on the sheet. Mutually exclusive with cf_id. */
    is_remove_all?: boolean;
  }

  type DataValidationType =
    | "LIST" | "MULTIPLE_LIST" | "NONE"
    | "WHOLE" | "DECIMAL" | "MUST_FLOAT" | "DATE" | "TIME" | "TEXT_LENGTH";

  type DataValidationOp =
    | "between" | "not_between" | "equal" | "not_equal"
    | "greater_than" | "less_than" | "greater_than_or_equal" | "less_than_or_equal";

  /** Dropdown option for LIST / MULTIPLE_LIST. */
  interface DataValidationOption {
    text: string;
    /** Defaults to text; existing cell values are matched to options by id. */
    id?: string;
    /** "#RRGGBB" */
    text_color?: string;
    /** "#RRGGBB" */
    bg_color?: string;
  }

  /** Rule for WHOLE / DECIMAL / MUST_FLOAT / DATE / TIME / TEXT_LENGTH. */
  interface DataValidationCriteria {
    /** Required for these types (DATE / TIME without a range: omit the whole object instead). */
    op?: DataValidationOp;
    /** WHOLE: integer (60 or "60"); DECIMAL / MUST_FLOAT: number (0.5, ".5", "1e3"; not "5.");
     *  TEXT_LENGTH: character count (20); DATE: "2024-01-31" | "2024/01/31" | "2024年01月31日"
     *  (4-digit year, 2-digit month and day, on or after 1900-03-01);
     *  TIME: "9:00" | "09:00" | "18:30:00" (24h). Numbers only for WHOLE / DECIMAL / MUST_FLOAT / TEXT_LENGTH. */
    formula1: string | number;
    /** Required for between / not_between, must be omitted otherwise. Same format as formula1. */
    formula2?: string | number;
  }

  // [CLOUD_AGENT only]
  interface ProtectRangeCoord {
    /** 0-based row index (closed interval). */
    start_row: number;
    /** 0-based column index (closed interval). */
    start_col: number;
    end_row: number;
    end_col: number;
  }

  interface AddProtectRangeParams {
    sheet_id: string;
    /** Protect a specific cell range. Mutually exclusive with whole_sheet. */
    range?: ProtectRangeCoord;
    /** true = protect the entire sheet. Mutually exclusive with range. */
    whole_sheet?: boolean;
  }

  interface UpdateProtectRangeParams {
    sheet_id: string;
    protect_range_id: string;
    /** New range to protect. Mutually exclusive with whole_sheet. */
    range?: ProtectRangeCoord;
    /** Forward-compat flag; the current backend requires `range` and may ignore this field. */
    whole_sheet?: boolean;
  }

  interface DeleteProtectRangeParams {
    sheet_id: string;
    protect_range_id: string;
  }

  interface GetProtectRangesParams {
    sheet_id: string;
  }

  interface ProtectRangeItem {
    protect_range_id: string;
    /** Present when a specific range is protected (not whole_sheet). */
    range?: ProtectRangeCoord;
    /** true when the entire sheet is protected. */
    whole_sheet?: boolean;
  }
}
```

## `run_command` write verification response

With `verify_writes: true`, `run_command` returns `verification` in its response.
Primary and `openById` writes are read back from their respective files; writes and
clears in one file do not replace another file's verification intent. Diagnostic
coordinates are **0-based** and include `file_id` because sheet IDs may repeat
across workbooks; the text summary in `error` names the same cells in A1 notation.
A formula cell that produced no result within the verification wait is reported with
`actual: "(formula not calculated)"`; a formula cell that holds a plain value instead of a formula is
reported with `actual` starting `"(no formula)"`. Every value and formula cell written in the call is
read back, within a per-call read limit. A `skipped` reason names writes that were not verified
(missing `file_id`, read limit, read failure); unverified writes make `verification.ok` false.
Comparison and formula-error policy are implemented in `mcp/src/runtime/write_gate.ts`.

```typescript
interface VerifyMismatch {
  file_id: string;
  sheet_id: string;
  row: number;
  col: number;
  expected: string;
  actual: string;
}

interface VerifyErrorCell {
  file_id: string;
  sheet_id: string;
  row: number;
  col: number;
  value: string;
}

interface VerifyResult {
  ok: boolean;
  checked_cells: number;
  mismatched: VerifyMismatch[];
  error_cells: VerifyErrorCell[];
  skipped?: string;
}
```

## Reading large ranges

A single `getValues()` / `getFormulas()` / `getBackgrounds()` call is capped at
**24 blocks**, a block being 500 rows x 20 columns — roughly 12000 rows of one
column. Over the cap the call throws (it never silently truncates) and the error
tells you how to split it.

Read in chunks and aggregate as you go, keeping the aggregate rather than the rows.
Do not shrink the chunk "to be safe": every read re-assembles the whole document
upstream, so smaller chunks multiply the cost instead of spreading it.

## Key Constraints

- All batch setter methods require 2D arrays with dimensions exactly matching the target `Range`
- `range.clearContent()` erases content and keeps styling; `range.clear()` erases content **and** styling; `range.clearFormat()` erases styling only; `sheet.clear()` / `sheet.clearContents()` do the same over the whole worksheet. `setValue(null)` writes the literal string `"null"`
- After `setFormula()`, verify the result and fall back if the formula errors
- Delete columns from back to front to avoid index shifting
- `groupBy` and `deduplicateRows` use **0-based** column indices
- `newChart()` uses **0-based** `anchorRow` and `anchorCol`; pass `-1, -1` when the user did not name a location
- Color values must be hex strings with a leading `#`

## API Constraint

- You may **ONLY** use APIs documented in this API Reference, in a reference file you have read (e.g. the `charts-visual` / `charts-create` reference), or in currently loaded skills
- Do **NOT** rely on prior knowledge of any API — if it is not in the API Reference, a reference file you have read, or a loaded skill, it does not exist
- Calling an undocumented API will cause a runtime error
- If the required API does not exist, use JavaScript logic with existing APIs to achieve the goal (e.g., sort data in JS array then write back with setValues). Do NOT guess or invent API methods.
