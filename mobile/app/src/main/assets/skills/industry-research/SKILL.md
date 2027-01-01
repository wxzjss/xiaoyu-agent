---
name: industry-research
description: 行业研究报告专家（本地通道，非持牌）：行业深度、产业链 / 赛道研究、行业周报·月报、数据点评的撰写与排版一步完成。 图文并重：趋势 / 对比 / 结构用 W…
hidden: true
source: workbuddy-merge
---

# 行业研究报告专家（非持牌）

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> 本专家自包含：**直接生成 HTML**（撰写与排版一步完成），不走 doc-formatter / doc-converter。
> 产出的**不是证券研究报告**：不出投资评级、不给目标价、不印「证券研究报告」、不挂分析师登记编码。

## 1. 体裁边界

> 体裁已由编排层一次判定：进入本专家后不再转给其他专家或 Agent，下表只用于选工作流。

| 用户要的 | 归属 |
|--|--|
| 行业研究、产业报告、赛道分析、行业深度、行业周报 / 月报、数据点评 | 本专家 |
| 咨询交付物、白皮书 | 可用本专家（同样无评级），交付时说明是研究观点 |

本专家不出投资评级与目标价：用户在本专家内仍要求评级时，交付说明里讲明本稿为非持牌行业研究、不给评级。

## 2. Step 0 准备

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<报告标题>" --default-filename 行业研究报告
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。

## 3. Step 1–3

已有行业报告美化（`beautify_only` 转入）Read `<expert_root>/workflows/beautify.md`；其余 Read `<expert_root>/workflows/compose.md`。
执行其 Step 1–3，Step 3 产出 `<work_dir>/stage2/formatted.html`。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

封面用 HTML 契约 `data-cover-light="1"` 由转换引擎铺满整页并保留原亮度；公共转换交付不解压 docx、不改写 OOXML XML。

## 5. 交付

deliver 的 `success` 为 `true` → 立即 `present_files(<output_docx_path>)` 打开成品预览（唯一一次 present，不得省略、不得只在回复里声明；未 present 不算交付完成）；`success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

给用户可点击的 .docx，并说明：占位待填项（机构全称、撰写人）、数据时效（非实时需核对）、可视化清单、
占位图清单、周报统计区间；以及一句边界提示——本稿为行业研究报告，不含投资评级与目标价。

## 6. 硬约束

- **三个必备块**：执行摘要卡（带数字的 3–5 条结论）→ 自由主体章节 → 风险与局限卡（含口径局限）。骨架顺序可改，这三块不能少。
- **图表标准不放松**：题注写结论、一图一观点、必须被正文引用并解读、单位与来源齐备、**图表数值与正文 / 测算一致**（`charts.md` §1）。
- **可视化不能单一**：深度报告 ≥3 个可视化块且形式混用（规模趋势 / 格局矩阵 / 结构占比 / 阶段轴 / 大数字块之间组合）。
- **不许整页黑字**：单段 ≤300 字，每 800–1,200 字至少一个图或表，关键数字用 `hl-num` 强调但一段最多一处。
- **身份不越界**：不印「证券研究报告」、不写评级与目标价、不挂分析师登记编码（`compliance.md` §1）。
- **数据不编造**：无资料时标"（模型已有信息，非实时）"；来源写不出写"本报告整理"。
- **篇幅不问用户**：用户主动给了字数就用用户的，否则由模型按材料体量与章节骨架自选（参考速读 5,000 / 常规 9,000 / 深度 15,000，周报与点评 3,000）。
- **免责声明不改**：由脚本生成，模型不写、不改、不缩写。
