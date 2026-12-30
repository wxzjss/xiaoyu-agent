# 已有科普稿美化

只换版式，不改内容：正文表述、数据、引文、参考资料照原文，不增删段落、不改写句子、不补类比与证据。
原文的准确性问题不在这里改（那是 `review.md` 的事），只在交付说明里提示。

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

1. Read 本专家 `references/layout.md`、`figures.md` §3–§4、`charts.md` §4–§5。
2. 只看 `outline` / `front` / `tail` 决定：
   - 删的块：原封面、原目录残留、页眉页脚残留（版式重做，内容不留）；
   - 改标签：漏成段落的"一、为什么……"改成 `h1`，小节改成 `h2`；
   - 有删改时带参数重跑一次：

     ```bash
     python3 <base_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-8 --retag 12=h1,15=h2
     ```

3. 写 `<work_dir>/stage2/meta.json`：`{"title": "<原文标题>", "readers": "<按原文判，判不准写大众>", "sources": <原文参考资料条数，没有写 0>}`。

## Step 3 重写整页并构建

1. 以 `stage2/body.html` 的内容为准，按 `layout.md` 的样张基准**重写** `<work_dir>/stage2/page.html`
   （新封面、新目录、新章节样式、引文块与要点卡样式），文字与数据原样搬过去：
   - **封面**：按 `figures.md` §3 生成一张浅色整页背景图（这是版式，不算加内容），标题与副标题取原文；
   - **原文的表**：数值表加 `class="data-table"` 套三线表样式，表头没包 `<thead>`、行没包 `<tbody>` 的补上结构，
     单元格内容不动；
   - **原文的图**：路径按 `body.html` 照搬；其中的统计图片在 `<img>` 上加 `data-chart="1"`（算作数据图，不重画）；原图注照搬，
     原文没有图注的不补写结论；
   - 原文没有图、表或参考资料时**不补**（美化不加内容），build 只报 warning。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify
   ```

   `--beautify` 下参考资料不足、三类视觉内容不齐、原图是 SVG 都降为 warning
   （原文没有就是没有，美化补不出来）；封面缺整页图、封面偏暗仍是 problem。
3. 按 `problems` 改一次，仍有问题带着交付并在说明里列出。Step 4 转换照常执行，封面保留 `data-cover-light="1"`。

## 交付补充项

- 说明只换版式、未改内容；
- 新生成的只有封面图；原文的表 / 图加了哪些标记（`data-table` / `data-chart`）；
- `warnings` 里的原文问题（缺参考资料、视觉内容不齐、绝对化表述、没交代证据）逐条列出，
  建议另行补写或走审读（`review.md`）；
- 原文的科学事实与数据未经核验，提醒用户自行确认。
