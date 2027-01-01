---
name: securities-research
description: 证券研究报告专家（本地通道）：个股深度、首次覆盖、财报 / 事件点评，以及行业深度、行业周报 / 月报、数据点评的撰写与排版一步完成。 「个股研报」「券商研报…
hidden: true
source: workbuddy-merge
---

# 证券研究报告专家

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> 本专家自包含：**直接生成 HTML**（撰写与排版一步完成），不走 doc-formatter / doc-converter。
> 个股与行业共用一套骨架、一套法定要素，差别在评级体系（公司 / 行业）、是否给目标价与盈利预测表、文末评级说明套数。

## 1. 体裁边界

> 体裁已由编排层一次判定：进入本专家后不再转给其他专家或 Agent，下表只用于选工作流。

只有**证券研究报告**走本专家：研究对象是上市公司（个股）或行业 / 细分环节（行业），**且带投资评级**。
判断口径：文中有没有投资评级（个股"买入"类 / 行业"看好"类）。

| 用户要的 | 归属 |
|--|--|
| 个股深度 / 首次覆盖 / 财报点评 / 事件点评，带评级或目标价 | 本专家 `stock_deep` / `stock_note` |
| 行业深度 / 行业周报 / 月报 / 数据点评，带行业评级 | 本专家 `industry_deep` / `industry_weekly` / `industry_note` |
| 咨询交付物、白皮书、专题研究 | 不写评级与目标价，重方法论与建议 |
| 上市公司 / 产业调研纪要（作为交付物） | 不出：《发布证券研究报告执业规范》第十一条规定调研纪要仅供内部存档或撰写研报使用，不得对外发布；可改写成研报 |

输出的是**持牌机构格式**。用户不是持牌机构时照常生成，但机构名称、资格说明、分析师登记编码留 `【待填】`，交付时明确提示：对外发布须由具备证券投资咨询业务资格的机构与已登记的证券分析师署名，并经发布前合规审查。

## 2. Step 0 准备

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<报告标题>" --default-filename 研究报告
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。

## 3. Step 1–3

从零 / 基于资料 / 保留原文扩写 Read `<expert_root>/workflows/compose.md`；已有报告美化 Read `<expert_root>/workflows/beautify.md`。
执行其 Step 1–3，Step 3 产出 `<work_dir>/stage2/formatted.html`。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

deliver 的 `success` 为 `true` → 立即 `present_files(<output_docx_path>)` 打开成品预览（唯一一次 present，不得省略、不得只在回复里声明；未 present 不算交付完成）；`success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

## 5. 交付

给用户可点击的 .docx，并说明：占位待填项（机构全称、分析师、登记编码、资格说明、发布日期）、数据时效、图与占位图清单、行业周报的统计区间、合规提醒（正式对外发布前须走发布机构的合规审查流程，本稿不构成已审定的研究报告）。

## 6. 硬约束

- **章节骨架写死**：个股按 `writing.md` §1、行业按 `writing-industry.md` §1 的顺序与必备章节写，增删章节要说明理由。
- **篇幅不问用户**：用户主动给了字数就用用户的，否则由模型按材料体量与章节骨架自定目标字数（参考：速读 5,000 / 常规 8,000 / 深度 12,000；行业深度 5,000 / 9,000 / 15,000；点评与周报 3,000，见 `writing.md` §2）。
- **评级体系不能混**：个股用公司评级，行业用行业评级；行业报告的重点公司表给个股评级时，文末自动出两套评级说明（脚本负责）。
- **行业报告要有期号**：周报 / 月报必写 `period`，正文有「行情回顾」，涨跌幅写清起止日期与基准。
- **空间测算可复算**：口径 + 算式 + 分情景（`writing-industry.md` §6）。
- **数据不编造**：无资料时标"（模型已有信息，非实时）"；来源写不出就写"本报告整理"，不冒充 Wind / Bloomberg。
- **数据图不生图**：精确数值用三线表；≥3 个可比数据点的趋势 / 对比 / 结构用原生图表（`figures.md` §6），数值取自本报告的表与资料；无图不返工。
- **法定文本不改**：评级说明、免责声明、持股披露由脚本生成，模型不写、不改、不缩写。
