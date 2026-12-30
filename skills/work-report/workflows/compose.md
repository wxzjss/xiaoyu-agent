# 工作汇报生成

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`；§1 总是适用；由 `expand_writing` 转入时按 §2 取材
   （只用 `sources/` 产物，不重读原文件；数字取自 `materials_digest.md`，缺数字用 `summarize_data.py` 补算），
   `expand_existing` 按 §3：原文块只写占位，不重新输出原文。
2. Read 本专家 `references/writing.md` §1，定 `kind`（`annual` / `project` / `review` / `weekly` / `contest`）：
   看用户说的周期（年度 / 季度 / 项目 / 周 / 竞聘）与汇报目的；判不准按 `annual`。
3. **找样张**：有联网能力时搜索 2–3 篇同类优秀汇报，记下封面构图、成果摆放、数据呈现方式；
   没有联网能力时按 `references/layout.md` §1 的样张基准表自查。样张只借结构与版式，不抄内容。
4. 列必备块清单（`writing.md` §1 中该 `kind` 的全部块），给每块准备素材：
   - 成果 / 业绩：动作 + 量化结果 + 价值，缺数据写【待填：××数据】；
   - 问题 / 不足：客观与主观分开，每条配改进措施与时间点；
   - 规划：1–3 项重点 + 指标 + 时间点，需资源支持的单独写。
5. 定可视化与配图计划：逐张数据表过 `html_rules.md` §12 的触发条件（工作汇报属主动档：≥3 个可比数据点的
   趋势 / 对比 / 占比 / 目标达成就出原生图表），其余用指标卡 / 时间轴 / 表（`references/charts.md` §2）；
   封面用色块还是背景图、正文是否要场景图 / 概念示意图（`references/figures.md`）。
   数据图不生图，生图只用于封面主视觉与概念示意图。

## Step 2 写 meta.json

`<work_dir>/stage2/meta.json`：

```json
{"kind": "annual", "title": "2026 年度工作总结", "period": "2026 年 1—12 月",
 "person": "张伟", "report_to": "技术中心"}
```

`kind` 必写；`title` 必写；`period` / `person` / `report_to` 用户给了才写，没给留空并在正文用【待填】。

## Step 3 写整页并构建

1. Read `<base_root>/references/html-delivery.md` §6、`<plugin_root>/agents/references/html_rules.md`，
   再 Read `references/charts.md`（计划里有原生图表时再 Read `<plugin_root>/agents/references/chart_html.md`），一次写好 `<work_dir>/stage2/page.html`：
   - 完整页面：`<!DOCTYPE html>` + `<head><style>`（含 `:root` 变量表与 `@page`）+ `<body>`；
   - 封面 `<section role="cover">` → 目录 `nav.doc-toc`（章节 ≥ 4 时）→ 正文 `<section role="body" data-page-restart="1">`；
   - 章节用 `h1`，小节用 `h2`；封面标题用 `<p>` 大字号，不用 `h1`；
   - 必备块按 `writing.md` §1 的顺序成节，标题写清块名（"一、本期成果"）；
   - 数据可视化按 `charts.md`（原生图表 / 数据条 / 指标卡 / 时间轴 / 表），关键数字加粗放大；
   - 图片存 `stage2/figures/`，`src` 写绝对路径，包在 `<p>` 里显式居中，图注单独一行；
   - `writing_mode=expand_existing` 时：原文块写 `<div data-src-block="b-NNNN"></div>` 占位
     （锚点见 `source_view.md`），不展开原文；新增内容写在占位块之间或末尾。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>]
   ```

   由 `expand_writing` 转入时必须带 `--sources`：`expand_existing` 的原文靠它把
   `<div data-src-block="b-NNNN"></div>` 占位回填成原文，并校验原文一块不少；漏写 / 多写占位都会报 problem。

3. 看 stdout：
   - `ok` 为 `true` → Step 4；
   - `problems` 里有缺块（`[块]` 开头）→ 补该块，不要靠改标题蒙混关键词；其余按提示改，重跑一次；
   - `warnings` 里的可视化 / 待填项，能改就改，不必为它重跑第二次。

## 交付补充项

汇报类型与判定依据；必备块核对结果（`blocks` 字段）；图表用法摘要（哪个数据用了哪种形态）；
全部【待填】项；数据口径提醒（"数据与口径请核对后使用"）；未采纳的格式要求；
由 `expand_writing` 转入时另附取材来源（用到了哪些资料）与 `expand_existing` 的原文保留情况。
