---
name: sheet-filter-ops
description: >
  Filter / AutoFilter create-or-reuse detection, column criteria (visibleValues string coercion,
  case-sensitive boolean matching), and clear patterns. Read before any `createFilter` /
  `getFilter` / `setColumnFilterCriteria` / `Filter.remove`, or any task that implies one:
  筛选 / 自动筛选 / 只显示 / 隐藏某些值 / 按条件筛选 / 清除筛选; "filter / show only / hide
  specific values"; "clear the filter".
---

# Filter / AutoFilter Operations — Authoritative Guide for Create / Query / Clear

> **This reference is the single source of truth for filter work in SheetAgent.** You MUST read and follow it before **any** filter action — create, reuse, set column criteria, or clear. Do **NOT** compose parameters from memory: the two-step create+criteria pattern, the `visibleValues` string-coercion trap, and the lazy-handle reuse-vs-create detection all live here, and getting them wrong produces silent empty-filter results or a failing `run_command`.

Filters are structural — use `run_command`. Available APIs: `Sheet.createFilter(range)`, `Sheet.getFilter()`, `Filter.setColumnFilterCriteria(columnPosition, visibleValues)`, `Filter.remove()`. Do **NOT** call `Range.createFilter()` — it does not exist. Full method signatures live in the `sheet-api-reference` file; below is the workflow plus the runtime pitfalls the LLM MUST avoid.

**Key rules:**
- **Setting a filter is TWO steps — do not skip either.** (1) `createFilter(range)` establishes the filter; (2) `setColumnFilterCriteria(...)` applies the column condition. `createFilter(range)` alone only attaches dropdowns; `setColumnFilterCriteria(...)` alone is a **silent no-op** when the sheet has no filter yet (the server drops it without error). To "filter / only show / keep" specific values, you MUST call `createFilter(range)` first, then `setColumnFilterCriteria`.
- `columnPosition` is **1-based** (column C = `3`). `visibleValues` = array of values to show. **`visibleValues` must be a non-empty array — `[]` is rejected by the server (not a "hide all" shortcut).** To hide specific values, list every value you want to KEEP visible instead; columns you don't pass keep their existing criteria (incremental update).
- **`visibleValues` elements are coerced to strings — pass string literals, never raw booleans/numbers/`null`.** Non-string elements (`[true]`, `[1]`, `[null]`) are silently stringified (`true` → `"true"`) rather than rejected, so a type mistake will NOT surface as an error — it just silently filters to the wrong (usually empty) result. Matching against the cell is an **exact, case-sensitive** string comparison, so **always use uppercase `'TRUE'` / `'FALSE'` for boolean columns** — lowercase `'true'`/`'false'` will NOT match and silently yields an empty filter, it is not merely a style preference.
  - For numeric columns, pass the value as a string matching the cell's displayed form (e.g. `'50%'` under percent format, `'1,234'` under thousand-separator format), not the raw number.
  - For date columns, pass the formatted string (e.g. `'2024/01/15'`), not the raw serial number.
  - When unsure of the exact displayed form, first sample the column via `read_table` / `get_cell_ranges` and reuse those exact strings.
- `sheet.getFilter()` returns a **lazy filter handle**: it almost always returns a non-`null` object, but **this does NOT mean the sheet currently has a filter**. The real existence check happens server-side when `remove()` / `setColumnFilterCriteria()` is actually invoked. Therefore `sheet.getFilter() || sheet.createFilter(range)` is **WRONG** — `getFilter()` is always truthy, so the `createFilter` branch never runs. A bare `if (filter)` guard is likewise insufficient to detect an existing filter.
- To "reuse or create": call `createFilter(range)` **first** (it throws when a filter already exists) and, on **any** error, fall back to `sheet.getFilter()` — see the example below. **Caught errors only ever expose `e.message`/`e.stack` as plain text — there is no structured `e.code`.** Do not branch on an exact message string or a numeric code; use a broad `catch` and treat any failure here as "a filter already exists".
- When clearing an existing filter, wrap `remove()` in `try/catch` and swallow **any** error — the "no filter yet" case is one of several possible server messages (all sharing the same generic argument-error code), none of which is programmatically distinguishable from `e` alone, so don't try to match on message text or code.
- Base the filter range on **confirmed data bounds** (`actual_end_row` / `actual_end_col` from `read_table`), not on trailing blank columns.

**Example — create (or reuse) a filter, then set column criteria:**
```javascript
const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('data');
// Resolve the filter range first (based on confirmed data bounds — avoid trailing blank columns).
const range = sh.getRange('A1:D100');
// ⚠️ createFilter MUST be called on Sheet with range as an argument — NOT on Range.
// Step 1 — ensure a filter exists. getFilter() is a lazy handle and CANNOT be used to
// detect an existing filter, so create it first and fall back on ANY error from it
// (caught errors only expose plain-text e.message, never a structured code — don't
// branch on exact message text). Never write `sh.getFilter() || sh.createFilter(range)` — it never creates.
let filter;
try {
  filter = sh.createFilter(range);
} catch (e) {
  // any error here is treated as "sheet already has a filter" → reuse it
  filter = sh.getFilter();
}
// Step 2 — set column criteria.
// Show only "Beijing" and "Shanghai" in column A (1-based).
filter.setColumnFilterCriteria(1, ['Beijing', 'Shanghai']);
// ⚠️ visibleValues must be NON-EMPTY — passing [] to "hide a whole column" is REJECTED
// by the server. To hide "Inactive" in column B, list the values you want to KEEP instead:
filter.setColumnFilterCriteria(2, ['Active', 'Pending']);
// Boolean column — pass a STRING, not a raw boolean, and it MUST be uppercase: matching is
// an exact, case-sensitive comparison against the cell's display value ("TRUE"/"FALSE").
filter.setColumnFilterCriteria(3, ['TRUE']);   // ✅ correct
// filter.setColumnFilterCriteria(3, ['true']); // ❌ wrong: lowercase never matches → silently empty result
// filter.setColumnFilterCriteria(3, [true]);   // ❌ wrong: coerced to the string 'true' → same silent-empty bug
```

**Example — clear an existing filter (swallow any "no filter yet" error):**
```javascript
// getFilter() returns a lazy handle; a non-null handle does NOT guarantee a filter exists,
// so remove() must be wrapped in try/catch. The "no filter" failure shares a generic
// argument-error code with several unrelated failures and exposes only plain-text e.message
// (no structured e.code), so just swallow ANY error here rather than matching on text/code.
const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('data');
const existing = sh.getFilter();
if (existing) {
  try { existing.remove(); } catch (e) { /* no filter existed (or other failure) — ignore */ }
}
```
