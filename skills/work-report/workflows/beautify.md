# 已有工作汇报美化

只换版式，不改内容：成果、问题、规划的文字与数据照原文，不增删段落、不改写表述、不补数据。

## Step 1 提取正文

1. 输入是 `.docx` / `.doc` 时转 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

2. 清洗成语义正文：

   ```bash
   python3 <base_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout 的 `outline` 是标题与疑似标题（`p?`），`front` 是首部块，`tail` 是最后 12 块，`[n]` 是块编号。

## Step 2 定结构

1. Read 本专家 `references/writing.md` §1、`layout.md`、`figures.md`。
2. 只看 `outline` / `front` / `tail` 决定：
   - 删的块：原封面、原目录残留、页眉页脚残留（版式重做，内容不留）；
   - 改标签：漏成段落的"一、本期成果"改成 `h1`，小节改成 `h2`；
   - 有删改时带参数重跑一次：

     ```bash
     python3 <base_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-8 --retag 12=h1,15=h2
     ```

3. 写 `<work_dir>/stage2/meta.json`：`kind` 按原文结构判定，`title` 取原文标题，`period` / `person` 取原文，
   取不到的留空。

## Step 3 重写整页并构建

1. 以 `stage2/body.html` 的内容为准，按 `layout.md` 的样张基准**重写** `<work_dir>/stage2/page.html`
   （新封面、新目录、新章节样式），文字与数据原样搬过去。原文数据表有 ≥3 个可比数据点的趋势 / 对比 / 占比时，
   可按 `references/charts.md` §3.1 改成原生图表（先 Read `<plugin_root>/agents/references/chart_html.md`）：
   数值、类别、系列原样搬进 figure 表格，不增删、不重算；原文没有数据就不画。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify
   ```

   `--beautify` 不检查必备块（原文可能本就没有），门禁仍按通用体裁跑。
3. 按 `problems` 改一次，仍有问题带着交付并在说明里列出。

## 交付补充项

- 说明只换版式、未改内容；
- `warnings` 里的原文问题（缺必备块、图表缺失）逐条列出，建议补写；
- 原文数据未动，提醒核对口径。
