# 通用文档生成

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`（§1 总适用；转入时按 §2 / §3 取材）。
2. 定 `doc_type`：`report`（商业报告）、
   `plan`（项目方案）、`email`（正式邮件）、`speech`（演讲稿）、`whitepaper`（白皮书 / 说明）、
   `other`（制度说明 / 说明书 / 表外的其他文体）。
3. Read `references/writing.md` §2，按 `doc_type` 取必备要素与篇幅；再定基调（`layout.md` §1）。
4. **找样张**：有联网能力时搜 2–3 份同类优秀文档，看要素摆放与版式；没有联网时按 `layout.md` §2 自查。
5. 列提纲：按必备要素逐条成节，标出哪些地方要表格、哪些要图（`figures.md` §1）。
6. 列事实缺口：政策文号、机构名、金额、日期、责任人等缺失项，全部写成【待填：××】。

## Step 2 写 meta.json

`<work_dir>/stage2/meta.json`：

```json
{"doc_type": "plan", "title": "客户服务中心改造项目方案", "org": "运营管理部"}
```

`doc_type` 与 `title` 必写；`org`（出具单位）、`audience`（读者）有就写。

## Step 3 写整页并构建

1. Read `<base_root>/references/html-delivery.md` §6 与 `<plugin_root>/agents/references/html_rules.md`，
   一次写好 `<work_dir>/stage2/page.html`：
   - 完整页面（`<!DOCTYPE html>` + `<head><style>` 含 `:root` 与 `@page` + `<body>`）；
   - 按 `layout.md` §1 选基调：商务写封面 + 目录 + 正文；一般基调写标题 + 正文 + 落款；
   - 商务文档正文首节 `data-page-restart="1"`，封面标题用 `<p>` 大字号（不用 `h1`）；
   - 章节序号统一用"一、二、三"（简历等惯例不编号的文体按惯例），层级不超过三级；
   - 待办与数据用表格（责任人 / 期限列必填），图按 `figures.md`；数据表命中 `html_rules.md` §12 触发条件时改用原生图表
     （先 Read `<plugin_root>/agents/references/chart_html.md`）。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>]
   ```

   `--sources` 只在 `expand_writing` 转入且 `writing_mode=expand_existing` 时传：脚本先把原文占位回填，
   成稿落盘后再查原文覆盖（缺块即 problem）。

3. 看 stdout：
   - `ok` 为 `true` → 按 `writing.md` §6 自查一遍，最弱一项能改就改；
   - `problems`（genre 法定要素缺失、报告缺执行摘要、方案缺里程碑等）按提示改，重跑一次；
   - `warnings`（图表、待填）能改就改。

## 交付补充项

文体判定与依据；用的哪套结构与基调；【待填】/【待核】清单；自查最弱的一项与原因；
未采纳的格式要求。
