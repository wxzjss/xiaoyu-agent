# 工作流：已有营销文案美化

只换版式、不改内容：正文文字、数据、价格、原图照原文输出，不增删段落、不改写措辞。可以新加封面图和装饰性配图，可以给原文块套组件。

## Step 1 提取正文

1. 输入是 `content_doc_path` 指向的 `.docx` 时，转成 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

   提取失败时有 `created_content` 就以它为内容自己写 `body.html`，转 Step 2 第 3 步；否则如实报错并终止。

2. 清洗成正文：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout 的 `outline` 是全部标题和疑似标题（`p?`），`blocks` 是前 40 块的开头文字，每行开头 `[n]` 是块编号。

## Step 2 定结构与版式

1. Read `<expert_root>/references/layout.md` 和 `<expert_root>/references/figures.md`。
2. 只看 `outline` 和 `blocks` 决定：
   - 要删的块：原封面（标题、副标题、品牌名写进 `meta.json`；原封面图可作 `meta.cover`）、原目录残留；
   - 要改的标签：漏成段落的标题改 `h1`–`h3`，误判的 `p?` 不动。

   有要删或要改的块时，带参数重跑一次（编号不变）：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-3 --retag 5=h1,9=h2
   ```

3. 写 `<work_dir>/stage2/meta.json`（`layout.md` §1）：配色按原文品牌色或调性选；原文没有可用的封面图时，按 `figures.md` §3「封面图提示词」生成 1 张。`logo`：原文里有品牌 logo 图就直接用它的路径；没有时取 `user_query` 中用户给出的「logo 来源」，未给出写 `"占位"`。要生成的封面图、logo、装饰配图按 `figures.md` §3 出图。
4. 按需给 `body.html` 套组件（只加 class 或包一层组件结构，不改文字）：口号 / 金句 → `mk-display` 或 `mk-quote`，行动号召 → `mk-cta`，并列卖点 → `mk-cards`，关键数字 → `mk-stats`，原文表格 → `mk-table`。

## Step 3 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify
```

结果处理同 `compose.md` Step 3，但只改标记、不改原文内容；原文命中的违禁词只在 `warnings` 里列出，交付时提醒用户自查。
