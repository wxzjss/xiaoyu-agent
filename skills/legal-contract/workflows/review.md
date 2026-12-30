# 合同审查

产物是一份独立的**审查意见书**（.docx），原合同只读、不改。审查意见书的结构固定：
审查结论 → 必备条款核对 → 逐条审查意见 → 表述规范问题 → 审查说明。
核对表、表述问题表、审查说明由脚本生成；模型写结论、总体意见和逐条意见。

## Step 1 提取合同正文

1. 合同是 `.docx` / `.doc` 时，转成 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<合同路径>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

   再清洗成语义正文（**不删块**，首部与签署栏也要审）：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   `outline` 里漏成段落的"第X条"不用改标签，scan 能按段首识别。
2. 合同是 `.txt` / `.md`，或提取失败、只有 `expand_writing` 的 `sources/`：按原文顺序把文字**原样**写进
   `<work_dir>/stage2/body.html`，每段一个 `<p>`，表格写 `<table>`，不改字、不补字。

## Step 2 扫描

1. Read `<expert_root>/references/writing.md` §1 判定合同类型；按用户身份定立场（"我是乙方""帮我们公司看看"），
   没说就是 `中立`。
2. 扫描：

   ```bash
   python3 <expert_root>/scripts/review.py scan --dir <work_dir> --type <合同类型> --stance <中立|甲方|乙方> [--term-months N] [--lang en]
   ```

   `--term-months` 只用于劳动合同（合同期限月数，用于核对试用期上限）。合同是英文时加 `--lang en`
   （按 "1. / Clause 1 / Schedule 1" 切条、按英文关键词核对，`compliance.md` §4 末段）；审查意见书仍用中文写。
   stdout：`checklist`（必备条款 ✓ / ✗）、`findings`（`F01`… 规则命中）、`must_handle`（必须处理的编号）、
   `view_path`（按条切分的合同全文）。`articles` 为 0 时说明没切出条款，回 Step 1 检查正文。

## Step 3 写审查意见并构建

1. Read `<expert_root>/references/review-guide.md` 与 `<expert_root>/references/compliance.md` §3，
   再 Read `view_path` 通读合同全文。
2. 按 `review-guide.md` §4 写 `<work_dir>/stage2/review.json`：
   - `must_handle` 的每一项都进某条意见的 `refs` 或 `dismissed`；核对表误判（条款其实有，只是标题不同）用 `checklist_overrides` 修正；
   - 再按 `review-guide.md` §2 补充脚本查不出的问题（权利义务失衡、责任上限、验收可操作性等）；
   - `where` 用 scan 的条款标签（`第X条` / `Clause N` / `首部` / `签署页` / `附件X` / `Schedule N` / `全文` / `缺失`）。
3. 构建：

   ```bash
   python3 <expert_root>/scripts/review.py build --dir <work_dir> [--margin 上,右,下,左]
   ```

4. 看 stdout：
   - `ok` 为 `true` → 进入 Step 4；
   - `ok` 为 `false` → 按 `problems` 改 `review.json`，重跑一次；仍为 `false` 时带着继续，剩余 `problems` 写进交付说明；
   - 有 `error` → 先确认 scan 已跑、`review.json` 是合法 JSON。

## 交付补充项

- 审查结论与高 / 中 / 低风险条数；
- 高风险意见逐条一句话（条款位置 + 问题 + 建议）；
- 需要直接改合同时，告诉用户可另行发起「按意见书在原合同上修改」。
