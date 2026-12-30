# 行业研究报告生成

适用于从零写、基于资料写、保留原文扩写。三者步骤相同，只是取材不同。

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`。§1 总是适用；转入时按 §2 取材；保留原文扩写还要按 §3 规划新内容插在哪些原文块之间。
2. Read `<expert_root>/references/writing.md`，定下：
   - 子类型（`industry_deep` / `industry_weekly` / `industry_note`）与本章骨架（§1 三个必备块 + §2 常用骨架，**可增删可重排**）；
   - 一句话主结论，以及支撑它的 3–4 个论据；
   - 空间测算的口径与算式（§4、`charts.md`）；
   - **可视化清单**：这一篇要证明的几件事分别用什么形态（规模趋势 / 格局矩阵 / 结构占比 / 阶段轴 / 大数字块），
     深度报告至少 3 块且形式不单一（`charts.md` §2）。形式你定，标准见 `charts.md` §1。行业报告属
     `html_rules.md` §12 主动档：有 ≥3 个可比数据点的趋势 / 对比 / 占比就用原生图表，没有可核验数据不画。
3. Read `<expert_root>/references/compliance.md`，确认身份边界（不出评级 / 目标价 / 证券研究报告字样）与数据来源要求。
4. **定篇幅**（`industry_deep` 时；周报 / 点评跳过）：**不向用户提问**。用户主动给了字数就用用户的；否则由模型按材料体量与章节骨架自行定目标字数，参考档位：约 5,000（快速评估）/ 9,000（每章补 1–2 个论据）/ 15,000（深度档），资料单薄取下档、饱满可取上档。定下后不再改口。
5. Read `<expert_root>/references/layout.md` 与 `tables.md`，确认组件用法（执行摘要卡、结论条、原生图表、`viz` 表、`kpi-table`、三线表）与禁止项；清单里有原生图表时
   Read `<plugin_root>/agents/references/chart_html.md`（图表 HTML 契约）。
6. 判定数据模式：用户提供了资料 → `data_mode: "provided"`；否则 `"model_knowledge"`（正文数据点标"（模型已有信息，非实时）"）。

## Step 2 写 meta.json

按 `layout.md` §1 写 `<work_dir>/stage2/meta.json`。要点：

- `type` / `title` / `date` 必填；`org` 只在用户给出真实机构时填，不知道就留空（封面自动显示待填，页眉只保留「行业研究」）；撰写人不知道时写 `【待填：撰写人 / 研究部】`。禁止拿「行业研究」「本公司」「XX研究院」等泛称当机构；
- `metrics` 放 3–4 个最想让人记住的数字（封面大数字块用它）；
- 周报 / 月报必写 `period`（期号 + 统计区间）；
- 配色：用户给了品牌色写色值数组，否则按气质选（默认「靛蓝」）；
- 封面背景：从零创作**必须尝试**按 `layout.md` §3「封面背景图」用 image_gen 生成 **1 张**，路径写进 `cover`；不要为省成本 / 避免扣费跳过。失败换封面占位图（`<base_root>/references/figures.md` §2）。

## Step 3 写正文并构建

1. Read `<expert_root>/references/layout.md` §3–§5，一次写好 `<work_dir>/stage2/body.html`：
   - 开头**执行摘要卡**（`class="abstract-card executive-summary"`，卡标题「执行摘要」，3–5 条，每条带数字）；
   - 主体章节按 Step 1 定的骨架写，`h1` 用「一、」编号；每个可视化块写结论式题注（图N；原生图表写在 `figcaption` 里，`viz` 块写在上方），下方写资料来源；
   - 末尾**风险与局限卡**（含口径局限）；
   - 封面、目录、免责声明**不写**，脚本生成。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>] [--margin 上,右,下,左]
   ```

   - `--sources` 只在保留原文扩写时传；`--margin` 只在用户要求改页边距时传。
3. 看 stdout：
   - `ok` 为 `true` → Step 4；
   - `ok` 为 `false` → 按 `problems` 改，重跑一次；仍为 `false` 时带剩余问题继续，写进交付说明；
   - `warnings` 里的「可视化只用了 X 一种形式」「有段落超过 300 字」「题注只是名词标签」属于层次问题，
     **值得改一轮**：把同一种图换成矩阵 / 占比 / 时间轴，或把长段拆出数据。

## 交付补充项

- 说明这是**行业研究报告**（非证券研究报告），不含投资评级与目标价；
- 写清本篇的自定篇幅、可视化块清单（几张图、分别证明什么）；
- 占位待填项（机构全称、撰写人）与占位图清单（含封面是否用了占位图）；
- 数据时效：`model_knowledge` 模式下数据非实时，提示以统计局 / 行业协会 / 公司公告核对；
- 周报提示统计区间与基准。
