---
name: annual-report
description: 上市公司定期报告专家（本地通道）：年报 / 半年报 / 季报的**排版美化**与**基于材料整理**，排版一步完成。 覆盖全本定期报告美化、年度报告摘要整理、…
hidden: true
source: workbuddy-merge
---

# 上市公司定期报告专家

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> 本专家自包含：**直接生成 HTML**（排版一步完成），不走 doc-formatter / doc-converter。
> 内容是**半标准**（能写的范围受限，见 §1.1 与 `references/writing.md`）、版式是**标准化**（固化在
> `source/head.html`）：封面、董事会声明、审计意见说明、重大风险提示、目录、标题编号、表格 class、
> 横向财务节由脚本生成，模型只写 `meta.json` 与叙述正文。

## 1. 体裁边界与工作流

> 体裁已由编排层一次判定：进入本专家后不再转给其他专家或 Agent，下表只用于选工作流。

判断口径：**这份文件是不是以上市公司名义向交易所披露的定期报告**（年报 / 半年报 / 季报）。

| 用户要的 | 工作流 |
|--|--|
| 已有定期报告整篇排版美化（"把这份年报排一下"），不改内容 | `workflows/beautify.md`（`kind=full`） |
| 基于财务报表、经营材料整理**管理层讨论与分析** | `workflows/expand.md`（`kind=mdna`） |
| 基于已披露年报或财务材料整理**年度报告摘要** | `workflows/expand.md`（`kind=summary`） |
| 无材料的"写一份年报 / 生成一份年报" | **不做**，按 §1.1 拒绝 |
| 只问"年报怎么写 / 给个模板"（不成文） | 不产文档，直接答 |

`kind`（`full` / `summary` / `mdna`）与各自的必备内容见 `references/writing.md` §2；
报告期（`年度` / `半年度` / `第一季度` / `第三季度`）见 `references/writing.md` §1，四者共用同一套版式与法定要素。

### 1.1 本专家不从零生成定期报告（硬边界，不可协商）

定期报告的全部数据来自真实账套与审计底稿，由公司财务、法务、审计三方签字背责；**凭想象生成等于制造虚假披露文件**。因此：

- **有材料**（财务报表、试算平衡表、经营数据、已披露旧报告、董事会材料）→ 走 `workflows/expand.md`，只据材料整理。
- **无材料**但要"写一份年报" → **不进任何工作流**，直接回复用户，三句话讲清：
  1. 定期报告的数据必须来自账套与审计底稿，本专家不凭空生成，否则产物是虚假披露文件；
  2. 请提供材料（财务报表 / 经营数据 / 上一期已披露报告），可据此整理 MD&A、年报摘要或做全本排版；
  3. 若用户要的其实是**公司年度工作总结 / 年度经营汇报**（内部用、不对外披露），请其以「写一份年度工作总结」重新发起。

  说明后结束本轮，**不降级生成一份"示例年报"、不产出骨架模板文件、不转交 general-writer 代写**。

- `writing_mode = research_compose`（自行联网调研后撰写）→ **本专家不接受**：披露文件不得用检索到的同行数据填充。
  由 `expand_writing` 转入时若为该模式，按上面第 2 条回复用户，要求提供公司自己的材料。
  只接受 `organize`（据材料整理）；`expand_existing` 按 `organize` 处理（旧报告当材料重新组织，
  不逐块保留上一期原文），详见 `workflows/expand.md` Step 0。

## 2. Step 0 准备

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<公司简称><年度><报告名>" --default-filename 定期报告
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。
由 `expand_writing` 转入时已带 `output_docx_path`，原样使用，仍跑本步取 `work_dir`。

## 3. Step 1–3

Read `<expert_root>/workflows/` 下对应的工作流，执行其 Step 1–3，产出 `<work_dir>/stage2/formatted.html`。

**全程不提问**（`<base_root>/references/input-contract.md` §1）：不问篇幅；公司全称、股票代码、审计机构、利润分配预案等
事实缺了留【待填】，在交付说明里列出，不暂停链路、不按常识猜。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

## 5. 交付

deliver 的 `success` 为 `true` → 立即 `present_files(<output_docx_path>)` 打开成品预览（唯一一次 present，不得省略、不得只在回复里声明；未 present 不算交付完成）；`success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

给用户可点击的 .docx，并说明：

- **一句"本稿不是法定披露文件"**（`references/compliance.md` §4）：未经董事会、监事会审议，未经审计确认，
  不得报送交易所或对外发布；正式披露须由公司董监高签字并经审计机构、法律顾问核验。整理模式下该提示
  已由脚本写进文档首页，交付说明里仍要再说一次；
- 全部【待填】项逐项列出（封面与声明页的待填 + 正文待填）；
- 整理模式：用了哪些材料、哪些材料未被使用（`skipped_materials`）、哪些推荐章节因材料缺失而省略；
  数据口径与勾稽结果（`references/tables.md` §4）；
- 美化模式：只换了版式、未改动正文与数据；原文自带的封面与声明页已由脚本按法定文本重新生成；
  warnings 里的"原文问题"逐条列出，建议另行核对；
- `meta.data_source` 为 `user_stated` 时：数据由用户口述、无材料佐证，使用前须与账套及审计底稿核对。

## 6. 硬约束

- **不从零生成**：§1.1 是硬边界。无材料不生成，`research_compose` 不接受。
- **身份禁止项由脚本拦**（`references/compliance.md` §3）：投资评级、目标价、"证券研究报告"字样、
  证券分析师署名与执业编码、收益承诺类表述，出现即 `problems`，必须删。年报是发行人披露文件，
  不是投资建议。信用评级、主体评级不在此限。
- **法定文本由脚本写死**（`references/compliance.md` §2）：董监高真实准确完整承诺、审计意见说明、
  非标意见特别提示、前瞻性陈述声明、重大风险提示、非披露稿声明，**模型不写、不改、不缩写**。
  正文里自己写了会与声明页重影，美化时按 `workflows/beautify.md` Step 2 删掉。
- **数字只来自材料**（`references/writing.md` §4）：正文数字只取 `materials_digest.md`；缺数字用
  `summarize_data.py` 补算，不估算、不心算、不用网络数据补。拿不到就写"本报告期材料未提供该项"。
- **数字必须勾稽**（`references/tables.md` §4）：摘要数字 = 对应表格合计；表内分项合计 = 合计行；
  同一指标在不同章节口径一致。不一致时照原文排出，并在交付说明里指出。
- **结构由脚本生成**：封面、董事会声明页、目录、节与标题编号、表格 class 与数字列右对齐、
  横向财务节、页码，模型不写（`references/layout.md` §2）。
- **五级标题层次**：`h1`–`h4` 四级用标题元素，第五级用 `<p class="para-title">`
  （引擎未实测 `h5`/`h6`，写了报 problem，见 `references/layout.md` §3）。
- **版式固化**：只接受页边距、正文字号、行距三类调整（`references/layout.md` §6）；
  不加彩色标题、不放插图、不用 callout / data-card / divider（年报风格极度克制）。
- **美化不改内容**：正文文字、数据、表格照原文；原文问题只报不改。
- **门禁必须过**：`build.py` 的 `problems` 改完重跑一次；仍有 problem 时带着交付并在说明里列出。
