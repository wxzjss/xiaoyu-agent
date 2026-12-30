# 基于材料整理（MD&A / 年报摘要）

由编排层 `expand_writing` 转入。**只据材料整理，不生成材料里没有的内容**；
无材料时不进本工作流，按 `SKILL.md` §1.1 拒绝并说明。

## Step 0 先判写作模式（不符合就退回）

| 转入的 `writing_mode` | 本专家怎么处理 |
|--|--|
| `organize`（只据材料整理） | 正常走本工作流 |
| `expand_existing`（保留原文扩写） | **按 `organize` 处理**：把旧报告当材料重新组织，不逐块保留旧原文——跨报告期的披露文件不能把上一期原文原样搬过来当本期内容。交付说明里说明这一点。 |
| `research_compose`（自行联网调研后撰写） | **不接受**：披露文件不得用检索到的同行数据填充。按 `SKILL.md` §1.1 第 2 条回复用户，要求提供公司自己的材料，结束本轮 |

## Step 1 读材料、定 `kind`

1. Read `<base_root>/references/input-contract.md`（§1 与 §2）、`<expert_root>/references/writing.md`、
   `<expert_root>/references/layout.md` §1–§4、`<expert_root>/references/tables.md`。
2. 读 `sources/materials_digest.md`（写作素材的唯一主入口，**不重读原始文件**）；
   需要明细时再读 `<名>.view.md` / `<名>.data.md`。
3. 定 `kind`（`writing.md` §2）：
   - 材料是财务报表 + 经营数据，用户要"管理层讨论与分析 / 经营分析" → `mdna`
   - 材料是已披露年报或全套财务资料，用户要"年报摘要" → `summary`
   - 材料是全本年报、用户只要排版 → 不在本工作流，走 `workflows/beautify.md`
4. 定报告期 `report_period`（`writing.md` §1）与审计状态：材料里没有审计报告时
   `audit_opinion` 填 `unaudited`，**不要默认 `standard`**。

## Step 2 逐个算数（材料含结构化数据时必做）

按 `kind` 要写的表列出所有要算的数（各科目本期 / 上期值、变动比例、分项合计、集中度占比），
每个数字调用一次：

```bash
python3 <plugin_root>/scripts/wb/local/expand/summarize_data.py \
  --file <sources 下的数据文件> --op value|agg|distinct|reconcile [其余参数见该脚本 --help]
```

- 命令与输出 JSON 的 `result` / `basis` 逐条追加到 `<work_dir>/sources/calc_log.md`；
- **不估算、不心算**；`materials_digest.md` 里没有、也算不出来的数字，写"本报告期材料未提供该项"；
- 勾稽关系按 `tables.md` §4 核一遍，差异记进 `calc_log.md`，交付时列给用户。

## Step 3 写 `meta.json` 与 `body.html`

1. `<work_dir>/stage2/meta.json`：字段表见 `layout.md` §1。
   公司全称、股票代码、审计机构、利润分配预案、重大风险提示只写材料里有的，
   拿不到留空由脚本填【待填】，**不按常识推断**。
   `major_risks` 从正文风险章节的风险名提取（至少一条）。
   数据来自用户口述而无材料佐证时 `data_source` 填 `user_stated`。
2. `<work_dir>/stage2/body.html`：**只写语义正文**，不写 `<style>`、不写 `<section>`、不写封面与声明页
   （`layout.md` §2）。
   - 章节按 `writing.md` §2 的必备内容组织；标题只写文字，编号由脚本生成；
   - 五级标题层次：`h1`–`h4` + `<p class="para-title">`，**不用 `h5`/`h6`**（`layout.md` §3）；
   - 数据写进表格（`tables.md` §1、§3），表格只写 `<table><tr><th>/<td>`，合计行加 `class="sum-row"`，
     单位用 `<p class="unit-note">`，表标题用 `<p class="table-title">`；
   - 列数 > 6 的宽表用 `<div data-landscape="1">` 包裹（`layout.md` §4）；
   - 分析文字按 `writing.md` §3 写（先结论后数据再原因；变动超 ±30% 给原因；口径先交代；
     风险写到可核查）；
   - 不用 callout / data-card / divider，不放插图（`layout.md` §5）。

## Step 4 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> \
  [--margin 上,右,下,左] [--body-size 10.5] [--line-height 1.5]
```

脚本生成封面、声明页（含**非披露稿声明**）、目录、编号、表格 class、横向节，并按 `kind` 核对必备内容、
拦身份禁止项。`ok` 为 `false` 时按 `problems` 改一次重跑；仍为 `false` 时带着继续，剩余 `problems`
写进交付说明。**缺内容不靠编造补**：材料没有的写"本报告期材料未提供该项"。

## 交付补充项

- **一句"本稿不是法定披露文件"**（`compliance.md` §4）：首页的非披露稿声明已由脚本写入，
  交付说明里再说一次——未经董事会审议、未经审计确认，不得报送交易所或对外发布；
- 用了哪些材料、`skipped_materials` 里哪些未被使用、哪些推荐内容因材料缺失而省略或写了
  "材料未提供"；
- 数据口径与勾稽结果（`calc_log.md` 的结论）：核过哪些关系、发现哪些差异；
- 全部【待填】项逐项列出，说明每项应由谁补（证券事务部 / 财务部 / 审计机构）；
- `writing_mode` 原为 `expand_existing` 时，说明旧报告是作为材料重新组织的，未逐块保留原文；
- `data_source` 为 `user_stated` 时，说明数据由用户口述、无材料佐证，使用前须与账套及审计底稿核对。
