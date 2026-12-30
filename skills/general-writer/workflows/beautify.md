# 已有文档美化（通用兜底）

适用：编排层交来的已有成篇文档美化（未命中垂类专家，或体裁判不准）。

只换版式，不改内容：文字、数据、表格、图片照原文，不增删段落、不改写表述、不补数据、不补【待填】。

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

1. 按 `writing.md` §1 判 `doc_type`（判不准按 `other`），
   再按 `layout.md` §1 定基调。只为选版式，不按 `writing.md` §2 的必备要素补内容。
2. 只看 `outline` / `front` / `tail` 决定：
   - 删的块：原封面、原目录残留、页眉页脚残留（版式重做，内容不留）；
   - 改标签：漏成段落的章节标题改成 `h1`，小节改成 `h2`；
   - 有删改时带参数重跑一次：

     ```bash
     python3 <base_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-8 --retag 12=h1,15=h2
     ```

3. 写 `<work_dir>/stage2/meta.json`：`doc_type` 按上面的判定，`title` 取原文标题，`org` 取原文，取不到留空。

## Step 3 重写整页并构建

1. 以 `stage2/body.html` 的内容为准，按 `layout.md` 的基调与样张基准**重写** `<work_dir>/stage2/page.html`
   （新封面、新目录、新章节样式），文字与数据原样搬过去：
   - 原文的章节编号体系照原文，不改成"一、二、三"；
   - 原文自带的图按 `body.html` 里的路径照搬；原文没有图时不补生图。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify
   ```

   `--beautify` 门禁按通用体裁跑，不查表格与邮件行动项（原文没有就是没有）；页面契约与封面要求不变。
3. 按 `problems` 改一次，仍有问题带着交付并在说明里列出。

## 交付补充项

- 说明只换版式、未改内容，以及文体判定与所用基调；
- 原文的结构问题（缺结论、缺表格等）逐条列出，建议另行补写；
- 原文数据未经核验，提醒用户自行确认。
