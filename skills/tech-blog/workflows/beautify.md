# 已有技术文章美化

只换版式，不改内容：正文表述、代码、数据、术语照原文，不增删段落、不改写句子、不补代码注释。

## Step 1 提取正文

1. 输入是 `.docx` / `.doc` 时转 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

2. 清洗成语义正文（**用本专家的脚本，不用 `<base_root>/scripts/extract_body.py`**——
   公共脚本没有代码块处理，代码会被拆成普通段落、缩进与 `data-lang` 全丢）：

   ```bash
   python3 <expert_root>/scripts/extract_article.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout：`outline` 是标题与疑似标题（`p?`），`front` 是首部块，`tail` 是最后 12 块，`[n]` 是块编号；
   `code_blocks` 是认出的代码块数，`code_blocks_without_lang` 是还缺语言标记的块号。

## Step 2 定结构

1. Read 本专家 `references/layout.md` 与 `figures.md`；按原文判 `flavor`
   （`article` / `tutorial` / `arch` / `docs`，判不准按 `article`）。
2. 只看 `outline` / `front` / `tail` 决定：
   - 删的块：原封面、原目录残留、页眉页脚残留（版式重做，内容不留）；
   - 改标签：漏成段落的"一、背景"改成 `h1`，小节改成 `h2`；
   - **校正代码块**：`tail` 里标成 `pre` 但其实是等宽字体的说明文字 → `<块号>=p`；
     明明是代码却还是 `p` 的 → `<块号>=pre`；
   - 有删改时带参数重跑一次：

     ```bash
     python3 <expert_root>/scripts/extract_article.py --html <同上> --dir <work_dir> \
       --drop 0-8 --retag 12=h1,15=h2,30=pre,31=p
     ```

3. 写 `<work_dir>/stage2/meta.json`：`{"flavor": "…", "title": "<原文标题>", "stack": "<原文技术栈，取不到留空>"}`。

## Step 3 重写整页并构建

1. 以 `stage2/body.html` 的内容为准，按 `layout.md` 的样张基准**重写** `<work_dir>/stage2/page.html`
   （新封面、新目录、新章节与代码块样式），文字、代码与数据原样搬过去。
   - `code_blocks_without_lang` 里的块：按代码内容补上 `data-lang`（build.py 硬查），**只加标记不改代码**；
   - 原文没有图或图已丢失时**不补生图**（美化不加内容）；原文自带的图按 `body.html` 里的路径照搬。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify
   ```

   `--beautify` 下 TL;DR 缺失降为 warning（原文没有就是没有，美化补不出来），
   代码块缺 `data-lang` 仍是 problem。
3. 按 `problems` 改一次，仍有问题带着交付并在说明里列出。

## 交付补充项

- 说明只换版式、未改内容；
- 认出的代码块数量，以及手工校正过的块（误判为代码的说明文字 / 补回的代码块）；
- `warnings` 里的原文问题（缺 TL;DR、没有图表、缺延伸阅读）逐条列出，建议另行补写；
- 原文的技术事实与数据未经核验，提醒用户自行确认。
