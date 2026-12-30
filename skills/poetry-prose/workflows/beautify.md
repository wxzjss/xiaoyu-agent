# 已有文学稿美化

只换版式，不改内容：诗行、段落、标点、引文、落款照原文，不增删字句、不改写、不调整断行与分节。
原文的格律、用典、引文问题不在这里改，只在交付说明里提示。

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

1. Read 本专家 `references/writing.md` §1（判 `form`）、`references/layout.md`、`references/figures.md` §2–§4。
2. 只看 `outline` / `front` / `tail` 决定：
   - 删的块：原封面、原目录残留、页眉页脚残留（版式重做，内容不留）；
   - 改标签：合集里漏成段落的篇名改成 `h1`；诗的节标题、散文的小标题保持原样，不新造标题；
   - 有删改时带参数重跑一次：

     ```bash
     python3 <base_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-3 --retag 5=h1
     ```

3. 写 `<work_dir>/stage2/meta.json`：`{"form": "<按原文判>", "title": "<原文标题>", "author": "<原文署名，没有不写>"}`。
   `form` 判不准时：分行短句为主按 `poem_modern`，成段为主按 `prose`。

## Step 3 重写整页并构建

1. 以 `stage2/body.html` 的内容为准，按 `layout.md` 的样张基准**重写** `<work_dir>/stage2/page.html`
   （新封面、题记位置、正文版心与行距），文字原样搬过去：
   - **诗歌**：每行一个 `<p class="verse">`（顶格、左对齐）；原文用 `<br>` 折行的拆成多个 `<p>`，
     拆行不改字；原文的空行即分节，节间用 `margin` 表达；
   - **散文 / 随笔 / 评论 / 演讲**：段落照原文，首行缩进两字、两端对齐；原文的分节符照搬，全篇统一成一种；
   - **题记、落款**：原文有就按 `layout.md` §1 的位置与对齐重排，原文没有不补；
   - **封面**：按 `figures.md` §2 默认素雅文字封面，标题与作者取原文；用户要求"有意境"时才生成封面图
     （这是版式，不算加内容）；
   - **原文的图**：路径按 `body.html` 照搬，原图注照搬；原文没有图不补。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify
   ```

   `--beautify` 不查诗行数（原文多长就是多长）；诗行缩进、缺封面仍是 problem。
3. 按 `problems` 改一次，仍有问题带着交付并在说明里列出。

## 交付补充项

- 说明只换版式、未改内容；判定的体裁（`form`）与对应的版式处理（诗行顶格 / 散文缩进）；
- 拆过 `<br>` 折行、统一过分节符的，说明"只改排法、未改字"；
- `warnings` 里的原文问题（【待核】、装饰偏多等）逐条列出；
- 原文引文、典故、格律未经核验，提醒作者自行确认；竖排 / 繁体等不支持的格式要求按 `layout.md` §5 说明。
