# 已有公文美化

只换版式，不改内容：正文文字、层次序数、数据、附件照原文输出，不增删段落、不改写表述、不补数据。
版头、落款、版记改由脚本按 `meta.json` 重排（内容取自原文），属于版式重排，不算改内容。

## Step 1 提取正文

1. 输入是 `content_doc_path` 指向的 `.docx` / `.doc` 时，转成 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

   提取失败时有 `created_content` 就按 `layout.md` §2 自己写 `body.html`（文字照抄），转 Step 2 第 3 步；
   否则如实报错并终止。

2. 清洗成语义正文：

   ```bash
   python3 <base_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout 的 `outline` 是标题与疑似标题（`p?`），`front` 是首部块，`tail` 是最后 12 块，`[n]` 是块编号。

## Step 2 定结构

1. Read `<base_root>/references/input-contract.md` §1、`<expert_root>/references/writing.md` §1、
   `<expert_root>/references/layout.md` §1–§2，判定文种与行文方向。
2. 只看 `outline`、`front`、`tail` 决定：
   - 要删的块：份号 / 密级 / 紧急程度、发文机关标志（红头）、发文字号 / 签发人、公文标题、主送机关、
     附件说明、发文机关署名 / 成文日期、抄送机关、印发机关和印发日期、原页眉页脚残留
     （这些要素全部写进 `meta.json`，由脚本重新生成，不删会重影）；
   - 要改的标签：漏成段落的"一、总体要求"改 `h1`、"（一）工作原则"改 `h2`、"1.××"改 `h3`，
     附件题名改 `h1`（脚本会把 h1–h3 整体降一级映射到公文的 h2–h4，**此处按 h1 / h2 / h3 填**）；
     误判的 `p?` 不动。

   有要删或要改的块时，带参数重跑一次（编号不变）：

   ```bash
   python3 <base_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-6,48-52 --retag 9=h1,14=h2
   ```

3. 写 `<work_dir>/stage2/meta.json`（`layout.md` §1）：从原文版头、落款、版记取文种、标题、发文机关名称、
   发文字号、签发人、主送机关、发文机关署名、成文日期、附件题名、抄送机关、印发机关与日期；
   取不到的留空（脚本补【待填】），不编造。

## Step 3 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify [--margin 上,右,下,左] [--body-size 16] [--line-height 1.75]
```

`--beautify` 下不重编层次序数（原文的"一、""（一）"原样保留），正文里残留的版头要素不拦；
`ok` 为 `false`（门禁的结构问题）时只改标签与 `meta.json`、不改原文，重跑一次；
仍为 `false` 时带着继续，剩余 `problems` 写进交付说明。

## 交付补充项

- 说明只按 GB/T 9704 调整了版式、未改动正文内容；
- 原文问题逐条列出（标题缺文种、请示多主送、层次序数混用、收束语缺失），建议另行修订；
- 版头 / 落款待填项清单；
- 印章提醒：成文日期处的印章需打印后人工加盖。
