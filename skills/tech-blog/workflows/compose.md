# 技术文章 / 教程 / 架构设计 / 项目文档生成

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`（§1 总适用；转入时按 §2 / §3 取材），
   再 Read 本专家 `references/writing.md` §1 判题材，并按题材 Read 对应专题文件：
   `tech-article.md` / `tech-tutorial.md` / `arch-design.md` / `project-docs.md`。
2. 定三件事并写进自己的提纲：**读者**（层级 + 前置知识）、**读完能做什么**、**独特价值**（踩坑 / 实测 / 取舍）。
   独特价值写不出来就把范围收窄（例如从"全面介绍 K8s"收窄到"K8s 调度器调优的三个坑"）。
3. **找样张**：有联网能力时搜 2–3 篇同题材优秀文章，看 TL;DR、代码块与图的摆法；没有联网时按
   `references/layout.md` §1 自查。
4. 列提纲：按题材结构模板列 `h1` / `h2`；标出每个小节要不要代码块、表格、图。
5. 定配图计划（`references/figures.md` §2）：分支流程用 `data-flowchart`（写 HTML 时直接声明，不占
   生图配额）；要生图的结构图逐张列号（图号在这里定死，是本轮并发生图的输入）；哪些数据用表格、哪些要截图。
   `writing_mode=expand_existing` 时只给**新增章节**配图，原文块的图由脚本随原文回填，不另生成。

## Step 2 写 meta.json

`<work_dir>/stage2/meta.json`：

```json
{"flavor": "article", "title": "订单服务从 1.8 秒到 0.4 秒：三次索引重构", "stack": "MySQL 8.0 / Java 17"}
```

`flavor` 取 `article` / `tutorial` / `arch` / `docs`；`title` 必写；`stack` 写技术栈与版本，没有可留空。

## Step 3 生图、写整页并构建

1. **并发生图**：把 Step 1 配图计划里的图**一次性发出**——N 张正文示意图 + 1 张封面背景图，同一条消息
   的一个调用块（机制见 `<base_root>/references/figures.md` §2）。提示词模板见
   `references/figures.md` §2.1（正文示意图）与 §2.2（封面背景图）。
   `image_gen` 返回的文件名带时间戳，拿到后按约定重命名：正文图 `stage2/figures/fig-<图号>.png`、
   封面图 `stage2/figures/cover.png`。**任何一张失败都不重新生成**，HTML 照常写约定路径，
   build.py 换占位图并记 warning。
2. Read `<base_root>/references/html-delivery.md` §6 与 `<plugin_root>/agents/references/html_rules.md`，
   一次写好 `<work_dir>/stage2/page.html`：
   - 完整页面（`<!DOCTYPE html>` + `<head><style>` 含 `:root` 与 `@page` + `<body>`）；
   - 封面 → 目录（章节 ≥ 4）→ 正文首节 `data-page-restart="1"`；封面标题用 `<p>` 大字号；
   - TL;DR 用浅底卡片（单列 `<table>` 或 `div` + 边框），3–5 条；
   - 代码块 `<pre data-lang="…"><code>…</code></pre>`，超过 30 行拆片段；
   - 表格按 `layout.md` §4；图按 `figures.md`，图片存 `stage2/figures/`，`src` 绝对路径，图注单独一行；
     性能 / 对比数据命中 `html_rules.md` §12 触发条件时用原生图表（先 Read `<plugin_root>/agents/references/chart_html.md`）。
3. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>]
   ```

   由 `expand_writing` 转入时必须带 `--sources`：`writing_mode=expand_existing` 的原文靠它
   把 `<div data-src-block="b-NNNN"></div>` 占位回填成原文，并校验原文一块不少。
   漏写或多写占位都会报 problem。

4. 看 stdout：
   - `ok` 为 `true` → Step 4；
   - `problems`：代码块缺 `data-lang`、缺 TL;DR、缺封面等按提示改，重跑一次；
   - `warnings`：图表数 / 长代码行，能改就改，不必二次重跑。

## 交付补充项

题材判定；核心论点一句话；图表与代码块数量；需要作者确认的技术事实（【待确认】项）；
建议实测却未实测的数据；未采纳的格式要求（如双栏）。
