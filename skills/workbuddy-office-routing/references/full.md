# Local Office/WPS Routing

> **Load this gate before creating or editing supported local Office files; read-only tasks do not require it solely because of file type.** This Skill only describes local file operations. It routes **content** work only — reading a document's content into context, editing, creating, transforming, and the like. Simply opening, previewing, or presenting a document for the user to *view* is the host's preview/present surface, not content work — call the host preview/present tool directly instead of routing it through this Skill.

**Load this Skill first** when creating or editing a supported local file (pdf, doc/docx/dot/wps/wpt, xls/xlsx/xlt/csv/tsv, ppt/pptx/pps/pot, xmind). Read-only tasks do not require it solely because of file type. It decides which Skill handles the task:

Read-only tasks use the routes below only when needed; once a route is selected, its execution channel restrictions apply. Creation and editing routes remain mandatory.

- **PDF** (read / summarize / ask) → `workbuddy-pdf`
- **All local spreadsheet tasks** (read / edit / analyze / create) → `workbuddy-sheetagent`
- **PPT** (generate / understand / edit) → `workbuddy-pptx`
- **Mind map** (generate / understand / edit `.xmind`) → `workbuddy-xmind`
- **All local Word tasks** (doc/docx/wps: read / Q&A / edit / polish / beautify / create, including thesis) → `workbuddy-docx`. See [Local Word](#local-word-docdocxwps).

**Default output format**: once a file deliverable is confirmed, text-based deliverables default to local DOCX (see [Format classification](#format-classification-prerequisite-step)).

**Out of scope**: file types other than those above.

## Host document context

The host injects a `<tencent_docs_editor_context>` block that surfaces local documents (e.g. `<active_document type="local" .../>`, `<local_files>`). 露出的文档提供上下文，只处理本轮明确要求的工作。

If the context block already injected a `file_id` for a document, follow the **Injected `file_id`** rule in [file_id resolution](#file_id-resolution-local-documents).

## Supported Local Formats

Use these extensions to decide whether this routing Skill applies:

| Type | Supported local file extensions |
|---|---|
| doc | `.doc` `.dot` `.wps` `.wpt` `.docx` `.dotx` `.docm` `.dotm` |
| sheet | `.xls` `.xlt` `.xlsx` `.xltx` `.xlsm` `.xltm` `.csv` `.tsv` |
| slide | `.ppt` `.pps` `.pot` `.pptx` `.ppsx` `.potx` `.pptm` `.ppsm` `.potm` |
| mind | `.xmind` |

Macro-enabled files (`.docm` `.dotm` `.xlsm` `.xltm` `.pptm` `.ppsm` `.potm`) can be opened as their corresponding doc/sheet/slide type, but macros are not executed. WPS-specific `.et` `.ett` `.dps` `.dpt` are not supported; ask the user to save them as `.xlsx` or `.pptx` first. Mind maps (`.xmind` / 脑图 / 思维导图) go through the **`workbuddy-xmind`** Skill — see [Local mind](#local-mind-generate--understand--edit). Editing a file that already exists uses editor_sdk `mind_*` only — do not unzip it and patch `content.json` with a script. A one-shot complete tree may be written as an **xmind-zen** zip only when that file is not on disk yet; a blank canvas prefers MCP `create_mind`.

## New Local File Creation

When the user asks to **generate / create / produce** a new document, spreadsheet, presentation, or mind map, produce a local Office/WPS-type file and route by file type. New local PPT (from scratch or from materials) uses **`workbuddy-pptx`** — see [Local PPT](#local-ppt-generate--understand--edit). New local Word documents use **`workbuddy-docx`**. New local mind map (`.xmind` / 脑图 / 思维导图) uses **`workbuddy-xmind`** — see [Local mind](#local-mind-generate--understand--edit). Do **not** force every new map through MCP `create_mind`.

### Format classification (prerequisite step)

This section decides format only, not whether a file is wanted. Once a file deliverable is confirmed, text-based deliverables default to local DOCX and route to `workbuddy-docx`, not Markdown / plain text — unless the user explicitly asks for another non-DOCX format. Whether to produce a file depends on the user's explicit file request in this turn, never on the content's genre: a reply-only request is answered in the conversation with no file. Outputs that clearly belong to sheet, ppt or mind are unaffected.

## Existing Local Documents

> Note: This section applies to **existing local** documents that need to be read or edited. For **new** document creation, see "New Local File Creation" above.

Every task resolves by file type and task nature:

1. **Local PPT** — generate from scratch or from materials, understand / Q&A an existing deck, or edit an existing pptx (including follow-up edits after generation) → use the **`workbuddy-pptx`** Skill. Do **not** load `workbuddy-local-office-edit` for PPT.
2. **Local mind** — generate a new map, understand / Q&A an existing map, or edit an existing `.xmind` (including follow-up edits after generation) → use the **`workbuddy-xmind`** Skill. Editing a file that already exists goes through editor_sdk `mind_*`; do **not** write a Python/Node script that unzips and patches `content.json`. Do **not** load `workbuddy-local-office-edit` for mind when `workbuddy-xmind` is available. To style only a substring of a node title, that Skill uses `mind_set_title_range_style`, not whole-node `mind_set_node_style`.
3. **Local Word (doc/docx/wps)** — any content work, including thesis / paper tasks → use the **`workbuddy-docx`** Skill. See [Local Word](#local-word-docdocxwps).
4. **Creating a new workbook** — the user's intent is to produce a brand-new `.xlsx` file at a **new file path** (independent from any source file), regardless of whether reference materials are attached → use the **`workbuddy-sheetagent`** Skill, which decides the execution path internally.
5. **Any task that touches an existing workbook** — editing existing cells, **adding / removing / renaming sheets inside it**, analyzing, aggregating, cleaning, reformatting, or otherwise modifying the source workbook in place (the source `.xlsx` file itself is the deliverable) → follow the sheet routing rules below.
6. **Local PDF reading** — summarizing, searching, or answering questions about a PDF's content → use the **`workbuddy-pdf`** Skill. See [Local PDF](#local-pdf-read--understand) below.

## Local PDF (read / understand)

Reading, summarizing, searching, or answering questions about a local PDF's content → use the **`workbuddy-pdf`** Skill, handing it the file path and the user's request. That Skill owns the extraction and its page-level visual checks — do not extract the PDF by any other means.

Out of scope for this route: previewing a PDF for the user to view (the host's preview surface, per [Showing a document to the user](#showing-a-document-to-the-user-preview)), and **producing or editing PDF files — unsupported in this release: do not attempt it via browser printing, pip-installed converters, or any other tool; tell the user it is unsupported and offer a non-PDF deliverable instead.** When a PDF is attached as **material** for another route (e.g. `workbuddy-pptx` materials, `workbuddy-sheetagent` references, DOCX creation from source materials), hand it to that route's Skill — those Skills parse their own materials.

## Local PPT (generate / understand / edit)

All local PPT content work goes through `workbuddy-pptx`. Invoke that Skill and follow its routing table:

- **Generate from scratch** or **from source materials** (DOCX, XLSX, PPT, PDF, etc.) → `workbuddy-pptx`. When materials are supplied, that Skill has built-in material parsing; do not parse those materials by any other means.
- **Understand / Q&A** an existing PPT (what a page says, overall structure) → `workbuddy-pptx`.
- **Edit** an existing pptx (change a title, change one page, add/remove slides, follow-up edits after generation) → `workbuddy-pptx`.

Do **not** send PPT tasks to `workbuddy-local-office-edit`. 

## Local mind (generate / understand / edit)

All local mind-map (`.xmind` / 脑图 / 思维导图) content work goes through `workbuddy-xmind`. Invoke that Skill and follow its path table. `workbuddy-xmind` counts as unavailable **only** if that Skill call itself fails with a not-found / unknown-skill error; only then fall back to the `workbuddy-local-office-edit` Skill and still follow the same create/edit split below.

- **Edit an existing `.xmind`** (change a title, restyle a node or a title substring, add/remove nodes, relationships, restructure, follow-up edits after generation — including a large change) → `workbuddy-xmind` `mind_*` through `edsdk.py` / editor_sdk. **Do not** write a Python or Node script that unzips the file, patches `content.json` / `content.xml`, and rezips it. **Do not** overwrite the file with a newly written zip. A big edit is still an edit: use `mind_add_nodes` / `mind_remove_nodes` / `node_ids` batch calls.
- **Generate a complete tree in one shot** only when the file does not exist yet (an outline, a weather/feature map, many nodes) → write an **xmind-zen** `.xmind` (zip of `manifest.json` + `metadata.json` + `content.json`). Then `present_files` so editor_sdk can open it. Do **not** emit XMind 8 `content.xml`. Do **not** put relationships / summaries / boundaries / title-range rich text into the zip — add those with `mind_*` after it is open. Do **not** use this path to replace a file the user already has.
- **Blank canvas, or create-then-immediately-edit** (empty map, only a center topic, user will watch nodes appear) → MCP `create_mind`, then `mind_*`. This is a blank-session factory, not a generation API — do not rebuild a large tree with dozens of `mind_add_node` when a zen zip would do.
- **Understand / Q&A** an existing map → `workbuddy-xmind` (`mind_get_info` / `mind_get_outline`). Do not unzip the file to read `content.json`.

Cloud / online 腾讯文档 mind maps (`create_mind_by_markdown`) are a different channel — do not use them for a local `.xmind`.

Do **not** send mind tasks to `workbuddy-local-office-edit` when `workbuddy-xmind` is available.

## Local Word (doc/docx/wps)

All local Word content work goes through `workbuddy-docx`, for every doc-type extension in [Supported Local Formats](#supported-local-formats): reading / Q&A, editing and polishing, localized or whole-document styling, creation from scratch or from materials, and thesis / academic paper tasks (generation, or formatting to a school / journal spec or Word template).

Hand it the raw request, file / material paths, any injected `file_id` and selection ranges. Do **not** pre-parse materials, pick its internal stage, route Word tasks to `workbuddy-local-office-edit` — `workbuddy-docx` decides internally.

## Sheet Files (spreadsheets)

Route all local **Excel workbook** content tasks (`.xlsx`, `.xls`, `.xlsm`, `.xlt`, `.xltx`, `.xltm`) to `workbuddy-sheetagent`, regardless of task complexity. This covers reading, editing, analyzing, cleaning, pivoting, formatting, adding/removing/renaming sheets, and creating workbooks from scratch or from materials. Use the same route for `.csv` and `.tsv` files as well.

Pass the original request and any file or material paths to that Skill without pre-reading or processing their contents. Let it choose the execution path; this routing Skill does not select subagents, generation workflows, or editing exceptions.

## file_id resolution (local documents)

`file_id` identifies an open local editor instance — never invent one from a path or filename. This section only fixes **when** each entry applies; the calling style, workflow, and error handling are owned by the routed Skill's own documentation.

- **Injected `file_id`** — if the context block already injected one (e.g. `<active_document type="local" ... file_id="..."/>`), use it directly. The document already has a live host-owned editor/preview instance — do **not** reopen or re-present it.
- **Existing PPT, no injected id** — resolve it through the **`workbuddy-pptx`** Skill's documented flow (`get_pool_status` / `present_files` / `open_file`), then do the content work through that Skill.
- **Existing mind, no injected id** — resolve it through the **`workbuddy-xmind`** Skill's documented flow (`present_files` / `get_pool_status` / `open_file`), then do the content work through that Skill.
- **Existing Word doc, no injected id** — hand it to **`workbuddy-docx`**; that Skill resolves the file handle through its own documented flow.
- **Existing sheet, no injected id** — resolve it through the **`workbuddy-local-office-edit`** Skill's documented flow (`get_pool_status` to find an already-open instance, `open_file` otherwise), then do the content work through that Skill.
- **Brand-new document (no file on disk yet)** — there is nothing to resolve; do **not** call `get_pool_status` / `open_file` on a path that does not exist. Creating the file and its first save are owned by the routed Skill (e.g. `workbuddy-pptx`, `workbuddy-docx`, `workbuddy-xmind` zen-zip or `create_mind`, `workbuddy-sheetagent`) or the host's create flow; once the file exists on disk, subsequent PPT edits stay with `workbuddy-pptx`, subsequent Word edits stay with `workbuddy-docx`, subsequent mind edits stay with `workbuddy-xmind`, and subsequent sheet edits re-enter here on the matching route above.

## Showing a document to the user (preview)

Previewing is the **host's preview surface**, not a content channel and not part of [file_id resolution](#file_id-resolution-local-documents). Present a local document to the user, per the host's preview instructions, whenever they should see it:

- **After creating a new local document** through a routed Skill (e.g. `workbuddy-pptx`, `workbuddy-xmind`, `workbuddy-sheetagent`), open it so the user can immediately see and work with the result.
- **After finishing edits** on a document that is not already visible to the user, once it is saved.

Do **not** re-preview a document the context block already injected with a live `file_id`: it already has a host-owned preview instance.
