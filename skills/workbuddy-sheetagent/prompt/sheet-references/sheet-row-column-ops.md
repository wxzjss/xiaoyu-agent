---
name: sheet-row-column-ops
description: >
  Row/column insert, delete, move, and resize (height/width + auto-fit) patterns for spreadsheet
  operations, including the destructive-sort-prevention rule for row-level sorts. Read before any
  `insertRows` / `insertColumns` / `deleteRows` / `deleteColumns` / `moveRows` / `moveColumns` /
  `setRowHeight(s)` / `setColumnWidth(s)` / `setRowHeightsForced`, or any task that implies one:
  插入行 / 插入列 / 删除行 / 删除列 / 移动行 / 移动列 / 调整行高 / 调整列宽 / 自动调整列宽 /
  冻结行列大小调整; "insert / delete / move rows or columns"; "resize row height / column width";
  "auto-fit column width"; "sort rows" (sort-range-coverage safety rule).
---

# Row / Column Operations — Authoritative Guide for Insert / Delete / Move / Resize

> **This reference is the single source of truth for row/column structural work in SheetAgent.** You MUST read and follow it before **any** row/column action — insert, delete, move, resize (single/range/forced), or auto-fit. Do **NOT** compose parameters from memory: the deletion-order rule, the pixel-unit rule, and the sort-coverage destructive-tear rule all live here, and getting them wrong produces index corruption, mislabeled units, or permanently scrambled rows.

All methods are called on a `Sheet` object. Row / column parameters are 1-based. Full signatures live in the `sheet-api-reference` file; below is the minimal cheat sheet plus the runtime pitfalls the LLM MUST avoid.

**API cheat sheet (Row ↔ Column symmetric):**

| Op | Row | Column |
|---|---|---|
| Insert | `sheet.insertRows(row, numRows?)` | `sheet.insertColumns(col, numCols?)` |
| Delete | `sheet.deleteRows(row, numRows)` | `sheet.deleteColumns(col, numCols)` |
| Move | `sheet.moveRows(startRow, numRows, destRow)` | `sheet.moveColumns(startCol, numCols, destCol)` |
| Size (single) | `sheet.setRowHeight(row, height)` | `sheet.setColumnWidth(col, width)` |
| Size (range) | `sheet.setRowHeights(startRow, numRows, height)` | `sheet.setColumnWidths(startCol, numCols, width)` |
| Size (fit content) | — | `sheet.autoResizeColumns(startCol, numCols)` |
| Size (forced) | `sheet.setRowHeightsForced(startRow, numRows, height)` *(currently identical to `setRowHeights` — no behavioral difference)* | — |

- Destination in `moveRows` / `moveColumns` is the index the block should land **before** (not after).
- All `size` values are integers in **pixels**.

**Example:**
```javascript
const sheet = SpreadsheetApp.getActiveSheet();
sheet.insertRows(3, 2);           // 2 rows before row 3
sheet.deleteColumns(4, 2);        // delete cols 4–5
sheet.moveColumns(1, 2, 6);       // move cols 1–2 to land before col 6
sheet.setRowHeight(1, 40);        // row 1 → 40px
sheet.setColumnWidths(1, 5, 120); // cols 1–5 → 120px
```

**Deletion order — HARD RULE:**
- When deleting **multiple rows**, delete from **bottom to top** to avoid index shifting.
- When deleting **multiple columns**, delete from **right to left** to avoid index shifting.
- For bulk conditional row deletion, use `Utility.keepRowsWhere()` / `Utility.deleteRowsWhere()` — see §5.5 rule 11 in the main prompt.

**Size unit — HARD RULE:**
- Both row height and column width are in **pixels (px)**. Parameters and return values are all pixels.
- When reporting sizes to the user, always say "像素" or "px" — **NEVER** say "磅" / "pt" / "points".

**Range.sort column coverage — HARD RULE (排序必须覆盖完整列宽):**
- `range.sort()` reorders only the columns INSIDE the range; columns outside it stay in place. Sorting a range NARROWER than the data block tears every record horizontally — out-of-range columns keep their old positions while the rest of each row moves, permanently scrambling each row's cross-column associations. This is **highly destructive** — do not rely on being able to undo it: `revertRevision` (where available) only covers local editor mode, not remote/online documents or CLOUD_AGENT, so prevention is mandatory, not recovery after the fact.
- Before any row-level sort, the sort range MUST span the full data-block width. Pick the boundary by `truncated`:
  - `truncated` **absent/false** → the block width is `start_col..end_col`.
  - `truncated: true` → **`end_col` is only the visible cutoff, NOT the block width** (`read_table` also returns it as `visible_end_col`). Using it would sort a narrower range and tear exactly the records this rule protects. You MUST first widen to `actual_end_col` (`actual_end_col_label`) per `truncation_warning`, confirm the real block edge with a `get_cell_ranges` read, and only then sort. The same applies to `end_row` vs `actual_end_row`.
- If you believe a narrower range is intended (e.g. genuinely independent side-by-side tables), STOP and confirm with the user first, stating the tearing risk explicitly.

**Auto-fit column width (自动调整列宽):**

Use `sheet.autoResizeColumns(startColumn, numColumns)` — do NOT write your own width heuristic:
```javascript
const sheet = SpreadsheetApp.getActiveSheet();
sheet.autoResizeColumns(1, sheet.getLastColumn());
```
- It measures the **displayed** text, so call it **after** values, number formats, fonts and `createFilter` — in the same script is fine. Measuring before a currency/date format is applied leaves the column too narrow.
- Long text is capped at 360px and wrapped automatically; columns with no content keep their width. To give a long-text column a specific width, call `setColumnWidth` for it **after** `autoResizeColumns`.
