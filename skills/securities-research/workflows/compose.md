# 研报生成

适用于从零写、基于资料写、保留原文扩写。三者步骤相同，只是取材不同。

## Step 1 规划

不落盘，只在思考中完成。

1. Read `<base_root>/references/input-contract.md`。§1 总是适用；转入时按 §2 取材；保留原文扩写还要按 §3 规划新内容插在哪些原文块之间。
2. Read `<expert_root>/references/writing.md`（个股）与 `writing-industry.md`（行业）中对应的一份，定下：
   - 子类型（`stock_deep` / `stock_note` / `industry_deep` / `industry_weekly` / `industry_note`）与章节骨架（个股见 `writing.md` §1，行业见 `writing-industry.md` §1）；
   - 各章字数（按 §1、§2 分配）；
   - 核心观点 3–5 条、每章的关键论据与数据点；
   - 评级档位与目标价推导路径（§6）；
   - 深度报告还要按 §10 定拆解路径（收入拆解 / 空间测算 / 供需 / 格局），按 §11 选估值方法。
3. Read `<expert_root>/references/compliance.md`，确认评级枚举、基准指数、`data_mode`、禁止表述（§2、§3、§7）。
4. **定篇幅**（`*_deep` 时；点评 / 周报跳过）：**不向用户提问**。用户主动给了字数（含"不少于 X 字"）就用用户的；否则由模型按材料体量与章节骨架自行定目标字数，参考档位：约 5,000（快速评估）/ 8,000（每章补 1–2 个论据）/ 12,000（深度档，行业深度 15,000），资料单薄取下档、饱满可取上档。点评与周报固定 3,000 字。定下后本报告内不再改口。

5. Read `<expert_root>/references/tables.md` 与 `figures.md`，逐张定下表与图：表号、表题、列与行、资料来源；图选用户资料里的现成图，数据图用原生图表（`figures.md` §6，数值取自本报告的表 / 资料，**不用生图**）。
6. 判定数据模式：用户提供了资料 → `data_mode: "provided"`；否则 `"model_knowledge"`（正文数据点标"（模型已有信息，非实时）"）。

## Step 2 写 meta.json

按 `<expert_root>/references/layout.md` §1 写 `<work_dir>/stage2/meta.json`。缺项处理：

- 法定载明事项（机构名、分析师姓名、登记编码、业务资格说明、发布日期）不知道时**不编造**，留空或写 `【待填：…】`——封面会补占位，交付时提醒用户补；
- 用户没给评级方向时按正文逻辑选定（个股 `买入/增持/中性/减持/卖出`，行业 `看好/中性/看淡`），并让正文与之自洽（`compliance.md` §3）；
- 行业周报 / 月报必写 `period`（期号 + 统计区间）；
- 配色：用户给了品牌色写色值数组，否则按机构气质选方案名。

## Step 3 写正文并构建

1. Read `<expert_root>/references/layout.md` §3–§5，一次写好 `<work_dir>/stage2/body.html`：
   - 核心观点卡在最前，风险提示卡在正文最后；
   - 章节用 `h1` / `h2` / `h3`，编号按 §4；
   - 封面、目录、评级说明、免责声明**不写**，脚本生成。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>] [--margin 上,右,下,左]
   ```

   - `--sources` 只在保留原文扩写时传（回填原文并检查原文是否完整）；
   - `--margin` 只在用户要求改页边距时传。
3. 看 stdout：
   - `ok` 为 `true` → 进入 Step 4；
   - `ok` 为 `false` → 按 `problems` 改 `body.html` / `meta.json`，重跑一次；仍为 `false` 时带着继续，剩余 `problems` 写进交付说明；
   - 有 `error` → 按提示改 `meta.json` 后重跑。

## 交付补充项

- 通知用户：成稿是研报体裁，**法定必载项已按监管口径生成**（证券研究报告字样、评级说明、免责声明）；
- 交付说明里写清本篇按哪一档写（速读 / 常规 / 深度）；
- 占位待填清单：机构全称、分析师姓名、登记编码、业务资格说明、发布日期（有则跳过）；
- 数据时效：`model_knowledge` 模式下数据非实时，提示以公司公告 / Wind 核对；
- 用占位图的图号与图题清单；
- 合规提醒：正式对外发布前须走发布机构的合规审查流程，本稿不构成已审定的研究报告。
