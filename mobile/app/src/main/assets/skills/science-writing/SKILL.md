---
name: science-writing
description: 科普写作专家（本地通道）：面向大众的科学解释文章、技术现象解读、健康与自然科普、科学辟谣，撰写与排版一步完成； 也承接基于资料的科普扩写、已有科普稿的排版美化…
hidden: true
source: workbuddy-merge
---

# 科普写作专家

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> **版式自由**：整页 HTML 与 CSS 由模型写（契约见 `<base_root>/references/html-delivery.md` §6）。
> 本专家只有两条视觉底线，细则各见一处：**浅色整页图封面**（`references/figures.md` §3）、
> **配色避开蓝色**（`references/layout.md` §2）。

## 1. 体裁边界

> 体裁已由编排层一次判定：进入本专家后不再转给其他专家或 Agent，下表只用于选工作流。

| 用户要的 | 归属 |
|--|--|
| 面向大众的科普解释、现象解读、辟谣、健康 / 自然 / 天文 / 生物类科普 | 本专家 |
| 只问"这个原理是什么"（要一个解释，不成文） | 不产文档，直接答 |

工作流三选一：撰写走 `workflows/compose.md`；**已有科普稿整篇排版美化**（"排一下版""换个样式"，不改内容）
走 `workflows/beautify.md`；用户拿自己的科普稿问"准不准 / 怎么改"走 `workflows/review.md`（出审核意见）。

**转入方式**（只影响取材与 Step 0，不改变工作流判定）：

| 来源 | 怎么做 |
|--|--|
| 无资料直接撰写 | 常规链路，Step 0 起 |
| 由 `expand_writing` 转入（带 `sources/`） | 走 `compose.md`；取材按 `<base_root>/references/input-contract.md` §2，`writing_mode=expand_existing` 时按 §3 写原文占位；Step 3 的 build 与 Step 4 的 deliver 都要带 `--sources` |
| 由 `beautify_only` 转入（带已有 .docx） | 走 `beautify.md`，内容来自原文，不新增不改写 |

## 2. Step 0 准备

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<标题>" --default-filename 科普文章
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。
由 `expand_writing` 转入时已带 `output_docx_path`，原样使用，仍跑本步取 `work_dir`。美化时标题取原文标题。

## 3. Step 1–3

Read `<expert_root>/workflows/` 下对应的工作流（撰写 `compose.md` / 美化 `beautify.md` / 审核 `review.md`），
执行其 Step 1–3，产出 `<work_dir>/stage2/formatted.html`。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

封面用 `data-cover-light="1"` 保持浅色底原亮度；`data-cover-bg="1"` 会按引擎契约压暗 10%，不用于科普封面。

## 5. 交付

deliver 的 `success` 为 `true` → 立即 `present_files(<output_docx_path>)` 打开成品预览（唯一一次 present，不得省略、不得只在回复里声明；未 present 不算交付完成）；`success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

给可点击的 .docx，说明：目标读者与核心问题、核心机制一句话、用到的类比与它的失效边界、
证据等级与哪些论断有争议或证据有限、全部【待核实】项、图片来源与许可、未采纳的格式要求（如分栏）。

## 6. 规则索引（每条只在一处写，改规则先改那一处）

| 查什么 | 唯一出处 |
|--|--|
| 读者定位、篇幅、六段结构、类比的用法与失效边界 | `references/writing.md` §1–§2 |
| 准确性纪律（证据分级、相关≠因果、争议标注、来源要求）、语言 | `references/writing.md` §3–§4 |
| 反模式、交付前自检 | `references/writing.md` §5–§6 |
| 样张基准、配色（禁蓝 + 六套调色板）、页面要素、图文节奏、用户格式白名单 | `references/layout.md` §1–§5 |
| 图量与三类视觉内容、图源、封面浅色硬要求、图注与来源、配图禁忌 | `references/figures.md` §1–§5 |
| 图的生成机制（PNG、命名、并发生成、失败降级）；流程 / 因果链示意用 `data-flowchart` 自绘（`html_rules.md` §8-k） | `references/figures.md` §2 |
| 数据图五条标准、何时画图何时用表、原生图表要求、HTML 写法、三线表、数据图禁忌 | `references/charts.md` §1–§6 |
