# 科普文章生成

由 `expand_writing` 转入（带 `sources/`）时也走本文件，差异集中在文末「基于资料写作」一节，先读那一节再开始 Step 1。

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`（§1 总适用；转入时按 §2 / §3 取材），
   再 Read 本专家 `references/writing.md`（读者、篇幅、结构、准确性纪律的唯一出处）。
2. 定四件事：**一个问题**（全文只回答一个）、**核心机制**（用一句话说清）、
   **证据**（最强的一条是什么、属于哪一级证据）、**类比**（每个类比一句失效边界，写法见 `writing.md` §2）。
3. **找样张**：有联网能力时搜 2–3 篇同类优秀科普，看封面、图文节奏、引文块用法；没有联网时按
   `references/layout.md` §1 自查。
4. 列提纲：按 `writing.md` §1 的六段结构展开；机制部分拆 2–4 小节，一层一个概念，每小节配一个类比。
5. 定视觉计划：图量与三类视觉内容见 `references/figures.md` §1；某件事该画图还是该用表，见
   `references/charts.md` §2；主色按 `references/layout.md` §2 从六套调色板里选。
6. 备齐参考资料与图（与正文写作分开，一次做完）：
   - 参考资料 3–8 条，要求与编号写法见 `writing.md` §3；
   - 封面 + 正文所有图并发生成，命名、格式、失败降级见 `references/figures.md` §2；
     数据图不生图，Step 3 直接写原生图表（`references/charts.md` §3–§4）。

## Step 2 写 meta.json

`<work_dir>/stage2/meta.json`：

```json
{"title": "为什么深海鱼上岸就活不了", "readers": "大众", "sources": 5}
```

`title` 必写；`readers` 可写"大众"/"中学生"/"行业外专业人士"；`sources` 写参考资料条数。

## Step 3 写整页并构建

1. Read `<base_root>/references/html-delivery.md` §6 与 `<plugin_root>/agents/references/html_rules.md`，
   再 Read `references/charts.md` 与 `<plugin_root>/agents/references/chart_html.md`（数据图契约），一次写好 `<work_dir>/stage2/page.html`：
   - 完整页面（`<!DOCTYPE html>` + `<head><style>` 含 `:root` 与 `@page` + `<body>`）；
   - 主色 / 强调色取自 `references/layout.md` §2；版心、页脚、正文首节页码、目录取舍见 `layout.md` §3；
   - 封面按 `references/figures.md` §3（整页浅色图 + 深色叠字标题）；
   - 正文节奏按 `layout.md` §4（单栏、行距 1.75、每 300–500 字一个视觉停顿）；
   - 数据图（`figure.ooxml-chart`）与数据表的 HTML 写法、`<tbody>` / `<thead>` 结构见 `charts.md` §4–§5，
     `viz-caption` / `viz-source` 等 class 的样式要自己写进 `<style>`；
   - 图注、编号、正文引用、图片来源按 `figures.md` §4 写。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>]
   ```

   由 `expand_writing` 转入时必须带 `--sources`（见下节）。

3. 看 stdout：
   - `ok` 为 `true` → Step 4；
   - `problems`（封面缺整页浅色图、封面偏暗、图表三类不齐、数据图用了 SVG、缺参考资料、原文占位或覆盖不全）
     按提示改，重跑一次；
   - `warnings`（占位图、蓝色、图数、争议标注）能改就改，不必二次重跑；占位图写进交付说明。

## 基于资料写作（由 `expand_writing` 转入）

取材纪律以 `<base_root>/references/input-contract.md` §2 为准，本节只写科普的差异：

| 环节 | 做法 |
|--|--|
| 证据与参考资料 | 先用 `materials_digest.md` 里带出处的研究 / 数据填证据段与参考资料；不够 3 条时用 `web_search` 补可查来源，没有网络就如实少列，交付说明写明 |
| 数字 | 正文、数据表、数据图里的数字只取自资料或 `web_search` 结果（`<base_root>/references/input-contract.md` §2），不估算。没有可画的数据就不画数据图，build 在 `--sources` 下只报 warning |
| 配图 | 资料自带的图（`images_done.json` 里 `ok=true` 的）可直接当配图，图注标出处；缺的再生成，规则同 Step 1.6 |
| 保留原文（`writing_mode=expand_existing`） | 按 `<base_root>/references/input-contract.md` §3 只写 `<div data-src-block="b-NNNN"></div>` 占位，每块恰好一个、顺序不变；新增的钩子、类比、边界、参考资料插在原文块之间或末尾。**只给新增内容配图**，原文块里的图由脚本随原文回填，不另生成 |
| 构建与转换 | Step 3 的 build、Step 4 的 deliver 都带 `--sources <sources 目录>`：build 先回填占位再检查，成稿后核对原文一块不少；漏写或多写占位都是 problem |

交付时另说明：用了哪些资料、`skipped_materials` 里跳过的资料、哪些论断靠 `web_search` 补证、哪类视觉内容因资料无数据而缺。
