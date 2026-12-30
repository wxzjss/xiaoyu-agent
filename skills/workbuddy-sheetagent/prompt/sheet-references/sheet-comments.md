---
name: sheet-comments
description: >
  Cell comments / 批注 creation, relocation, removal, and position-based lookup for spreadsheet
  operations. Read before any `createComment` / `getComment` / `removeComment` / `moveTo` /
  `delete` on a comment, or any task that adds / moves / deletes / finds comments
  (评论 / 批注 / note): "add a comment"; "leave a note on this cell"; "move the comment";
  "delete / remove the comment"; "what comment is on this cell"; "批注"; "备注".
---

# Sheet Comments — Authoritative Guide for Comment Operations

<!-- build-note: 2026-10-09 batch re-publish (ci guard fix 786feb79a5a5); content unchanged. -->

> **This reference is the single source of truth for comment work in SheetAgent.** Read it before
> any comment action. Do **NOT** compose comment parameters from memory: the note-form vs
> anchor-form distinction and the group-id contract live here.

## Comments

### Two Forms

- **Note form** (`createComment(id, text)` with non-empty `text`): the text is written to the
  comment backend under the anchor — collaborative and visible to other viewers, rendered by
  the frontend exactly like a human-added comment (thread body lives in the comment backend).
- **Anchor form** (`createComment(id)` with no text): only an anchor is attached to the cell;
  add the body later via another `createComment` call at the same cell (appended to the thread).

For agent-driven workflows prefer **note form** — the body can be verified after re-reading via
the comment anchor in the same session (on the remote host).

### Group-Id Contract

`createComment(id?, text?)` — **the id is optional; prefer omitting it (pass `''`).**

- When omitted, the runtime derives the id from the position: `sheet_id` + A1 reference, e.g.
  `BB08J2B3`. This is the **same rule the server and the local engine use**, so the id is stable
  per cell.
- Adding a second comment **at the same cell** therefore reuses the same anchor, and the body is
  **appended as a second entry in that thread** — exactly what happens when a human adds a second
  comment on the same cell.
- A different cell naturally yields a different id → a separate anchor.
- Only pass an explicit id when you specifically need a caller-chosen one.

> ⚠️ Do **not** mint a fresh unique id per call (`note_1`, `note_2`, …) for the same cell. That
> creates a second anchor at the same position, and the frontend only renders the first one — the
> second comment becomes invisible to the user, even though the call reported success.

### Example — Add, Move, Delete

```javascript
const sheet = SpreadsheetApp.getActiveSheet();

// 1) Add a note-form comment at B2 (1-based in the public API; converted internally).
// id 省略（传 ''）→ 由位置生成 BB08J2B3；同一格再次调用会复用同一锚点、追加为第二条
const note = sheet.getRange(2, 2).createComment('', '此行数据待复核');
// note-form: body goes to the comment backend under the anchor (thread single source).

// 2) Move the comment to D5 (target Range's top-left becomes the new anchor).
note.moveTo(sheet.getRange(5, 4));

// 3) Delete it.
note.delete();
```

### Semantics & Limits

> ⚠️ `moveTo` only relocates the anchor (row/col/sheet). It does **not** edit the comment text —
> there is no text-edit API; to change text, delete and re-create with the same id.

> ⚠️ `delete()` removes the anchor. On hosts where the body lives in the comment backend
> (anchor form), the frontend cleans the backend entry; agent code does not need to do anything.

> ⚠️ `getRow()/getCol()` return the **current** 0-based anchor after `moveTo`.

### Cross-Script Delete Pattern (read-back required)

`createComment` returns a `Comment` handle that is only valid **inside the same script run**. A
**different** run (a later AI turn / a separate script) has no handle — it must look the comment
up by position first, then delete:

```javascript
// Later script run: delete the comment at B2 without a prior handle.
const rng = SpreadsheetApp.getActiveSheet().getRange(2, 2);
const c = rng.getComment();          // null if the cell has no comment
if (c) { c.delete(); }
// Or, equivalently: rng.removeComment();  (throws if no comment at the cell)
```

- `getComment()` matches the anchor by the **Range's own current coordinates** (strict
  row/col equality). If rows/cols were inserted/deleted after the comment was created, the
  engine moved the anchor but an old `getRange` still carries the old coordinates — re-derive
  the Range at the new position first (or list anchors by position) before querying; a stale
  Range returns `null` and `removeComment` would then throw "no comment".
- `removeComment()` = `getComment()` + `delete()`; it **throws** when the cell
  has no comment — treat the error as "nothing to delete", not as a tool failure.
- Comment **querying is remote-only** (the local engine has add/update/remove only). In local
  runs `getComment` throws "not supported by local sheet api" — the caller should treat the cell
  as unqueryable rather than retry. This also means the cross-script delete pattern below
  **does not work on the local host**: use the `Comment` handle from the same script run
  (`const c = sheet.getRange(...).createComment(...); c.delete();`) instead — local runs have
  no way to look up a comment left by a previous run.

> ⚠️ **Parameter-order trap** in `createComment(id?, text?)`: the FIRST argument is the optional
> id, the SECOND is the text. `createComment('nice')` attaches an **empty bare anchor** at the
> cell (the string `'nice'` is taken as the id) — it does NOT write "nice" as the body. To put
> text on a cell: `createComment('', 'nice')`.

### API Reference

```typescript
class Range {
  /**
   * Attach a comment to this cell (top-left of the Range).
   * id is OPTIONAL: omit it (pass '') and it is derived from the position
   * (sheet_id + A1 reference, e.g. BB08J2B3), so the same cell always maps to the same
   * anchor and a second call on that cell appends to the same thread.
   */
  createComment(id?: string, text?: string): Comment;

  /**
   * Look up the comment anchored at this cell (top-left). Returns null when
   * the cell has no comment. Matching is by the Range's own coordinates:
   * after rows/cols shift, re-derive the Range at the comment's new position
   * before querying. Query is remote-only; on the local host this throws.
   */
  getComment(): Comment | null;

  /**
   * Delete the comment anchored at this cell (top-left). Throws when the cell
   * has no comment. This is the cross-script delete path (remote host only):
   * query-by-position then remove — no handle from a previous run is needed.
   * On the local host use the same-run Comment handle's delete() instead.
   */
  removeComment(): void;
}

class Comment {
  /** Move the anchor to the target Range's top-left cell. Chainable. */
  moveTo(target: Range): Comment;
  /** Delete this comment. */
  delete(): void;
  /** Current anchor position (0-based). */
  getRow(): number;
  getCol(): number;
}
```

<!-- e2e-trigger: 2026-10-01 SIT 插件包刷新（comment 能力端到端验证） -->
