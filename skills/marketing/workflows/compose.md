# 工作流：营销文案生成

> 适用于从零写、基于资料写、保留原文扩写，只是取材不同。

## Step 1 规划

不落盘，只在思考中完成。

0. 品牌 logo：按 `<expert_root>/references/figures.md` §5 判断要不要放 logo；需要时取 `user_query` 中用户给出的「logo 来源」，专家不提问，未给出按 `"占位"` 处理。
1. 从 `user_query` 确认文案类别、受众、品牌调性、核心卖点、投放渠道、品牌色、篇幅（Slogan 等超短文案不凑字数）。信息不足按 `<base_root>/references/input-contract.md` §1 处理。
2. 由 `expand_writing` 转入时按 `<base_root>/references/input-contract.md` §2 取材；保留原文扩写再按 §3 规划新内容插在哪些原文块之间。
3. Read `<expert_root>/references/writing.md` 定结构；Read `<expert_root>/references/figures.md` 按 §1 预算定下每张图的用途与提示词，封面图按 §3「封面图提示词」逐项写满。

## Step 2 出图

按 `figures.md` §3 出图：Step 1 定稿的全部图位（封面、正文图、§5 要生成或搜索的 logo）按 `<base_root>/references/figures.md` §2 一次提交。失败或不满意都不重新生成，由 build 换占位图。

## Step 3 写正文并构建

1. Read `<expert_root>/references/layout.md`，一次写好 `<work_dir>/stage2/meta.json` 和 `<work_dir>/stage2/body.html`。
2. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> [--sources <sources 目录>]
   ```

   `--sources` 只在保留原文扩写时传。
3. 看 stdout：
   - `ok` 为 `true` → 进入 Step 4；
   - `ok` 为 `false` → 按 `problems` 改 `body.html` / `meta.json`（违禁词按 `compliance.md` 替换），重跑一次；仍为 `false` 时带着继续；
   - 有 `error` → 按提示改 `meta.json` 后重跑。

## 交付补充项

- 联网搜图的来源与授权说明（若用了搜图）；
- logo 为 AI 生成示意稿或占位时，提醒正式使用前替换；
- 文中需用户核实的数字、价格、活动时间。
