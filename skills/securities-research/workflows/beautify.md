# 已有行业研报美化

只换版式，不改内容：正文、数据、图表、评级照原文输出，不增删章节、不重算预测、不补写观点。
原文缺合规要素（评级说明、免责声明、资料来源）时由脚本补齐，属于合规补全，不算改内容。

**先判研究对象**：原文是单个上市公司 → `stock_deep`（或 `stock_note`：篇幅短、无估值推导）；是行业 → `industry_deep` / `industry_weekly` / `industry_note`。判错会导致骨架与评级体系套错（公司评级 vs 行业评级）。

## Step 1 提取正文

1. 输入是 `content_doc_path` 指向的 `.docx` 时，转成 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

   提取失败时有 `created_content` 就按 `layout.md` §3 自己写 `body.html`，转 Step 2 第 3 步；否则如实报错并终止。

2. 清洗成语义正文：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout 的 `outline` 是全部标题和疑似标题（`p?`），`front` 是第一个 `h1` 之前的块，每行开头 `[n]` 是块编号。

## Step 2 定结构

1. Read `<base_root>/references/input-contract.md` §1、`<expert_root>/references/writing.md` §1、`<expert_root>/references/layout.md` §1，判定子类型。
2. 只看 `outline` 和 `front` 决定：
   - 要删的块：原封面（机构名、评级、目标价、指标表、分析师信息写进 `meta.json`）、原目录残留、重复的页眉题名、原文自带的"投资评级说明 / 免责声明"（脚本会重新生成，避免重复）；
   - 要改的标签：漏成段落的标题改 `h1`–`h3`，层级不对的标题改级，误判的 `p?` 不动。

   有要删或要改的块时，带参数重跑一次（编号不变）：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <同上> --dir <work_dir> --drop 0-6 --retag 9=h1,10=h2
   ```

3. 写 `<work_dir>/stage2/meta.json`（`layout.md` §1）：从原封面与正文里取机构名、标的（公司或行业）、期号与统计区间、评级与评级动作、目标价与现价、分析师与登记编码、资格说明、发布日期；取不到的留 `【待填：…】`，不编造。原文明细里的个股评级列保留，脚本会自动补公司评级说明。
4. 原文的风险提示若不是 `abstract-card` 卡（如普通段落），只加 class 改成卡、不改文字：

   ```html
   <table class="abstract-card"><tr><td><p class="card-title">风险提示</p><p>……原文内容……</p></td></tr></table>
   ```

## Step 3 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify [--margin 上,右,下,左]
```

`--beautify` 下不查表数量、观点卡与盈利预测表（原文内容不增删），但法定要素与禁止表述仍会拦（缺「证券研究报告」字样或免责声明、标题含夸大 / 诱导用语、正文含收益承诺 / 内幕类用语），`ok` 为 `false` 时按 `problems` 只改标记不改原文，重跑一次；仍为 `false` 时带着继续，剩余 `problems` 写进交付说明。
