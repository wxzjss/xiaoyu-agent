# 已有行业报告美化

只换版式，不改内容：正文、数据、图表、结论照原文输出，不增删章节、不重算测算、不补写观点。
原文缺免责声明时由脚本补齐（合规补全，不算改内容）。

## Step 1 读原文并切块

1. 原文为 `.docx`：先按编排层的只读快照链路拉快照，再切主文档块：

   ```bash
   python3 <plugin_root>/scripts/wb/local/expand/snapshot_docx.py \
     --file "<原文>" --out <work_dir>/sources/<名>.snapshot.json
   python3 <plugin_root>/scripts/wb/local/expand/build_source_blocks.py \
     --snapshot <work_dir>/sources/<名>.snapshot.json \
     --out-dir <work_dir>/sources --kind main
   ```

2. 原文为 `.md` / `.txt`：直接切主文档块：

   ```bash
   python3 <plugin_root>/scripts/wb/local/expand/build_source_blocks.py \
     --text-file "<原文>" --out-dir <work_dir>/sources --kind main
   ```

3. 原文为 `.html`：不走 `source_blocks` 链路，直接用 `extract_body.py` 清洗成
   `<work_dir>/stage2/body.html`：

   ```bash
   python3 <base_root>/scripts/extract_body.py --html "<原文>" --dir <work_dir>
   ```

4. `.docx` / `.md` / `.txt` 会得到 `source_view.md`（切块视图）与 `source_blocks.json`；
   `.html` 只得到 `stage2/body.html`，后续不写原文块占位。
5. **判子类型**：有期号 / 统计区间 / 行情回顾 → `industry_weekly`；篇幅长、有空间测算 → `industry_deep`；否则 `industry_note`。

## Step 2 写 meta.json

从原封面与正文里取机构名、报告标题、研究对象、期号、撰写人、发布日期；取不到的留 `【待填：…】`，不编造。
封面背景按 `layout.md` §3「封面背景图」用 image_gen 生成 **1 张**写进 `cover`（装饰性背景，不算改内容）；失败由 build 换封面占位图（`<base_root>/references/figures.md` §2）。

- 原文若有投资评级 / 目标价 / 分析师登记编码 / 「证券研究报告」字样：**不要带进来**。
  这说明原文是证券研究报告：**停止美化并如实返回**，说明应由编排层改派 `experts/securities-research`（本专家自身不转交其他专家）；本专家只做非持牌版本。
- 原文的评级结论可以保留其分析含义，但改写为不带评级的表述（"看好行业景气"→"我们判断景气延续"）。

## Step 3 写 body.html

`.docx` / `.md` / `.txt`：按 `source_view.md` 的块顺序输出，**每一块都要有对应位置**，
用 `<!-- src:b-1 -->` 注释占位，脚本会回填原文。

`.html`：`extract_body.py` 已产出 `stage2/body.html`，只按 `outline` / `front` / `tail`
增删或改标签，不写原文块占位。

补充项：

1. 开头加执行摘要卡（从原文的摘要 / 结论段提炼，3–5 条，每条带数字）；
2. 原文的纯数据段落可以改造成原生图表（`figure.ooxml-chart`，见 `charts.md` §3）或 `viz` 矩阵，但**数值不得改动**，也不得新增数据；
3. 原文的图保持 `<img>`，路径不变；
4. 末尾加风险与局限卡（原文有风险章节则用原文内容，不新增风险点）。

## Step 4 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify
```

- `.docx` / `.md` / `.txt` 额外传 `--sources <work_dir>/sources`，由脚本回填并校验原文块；
  `.html` 不传 `--sources`，正文已在 `stage2/body.html`。
- `--beautify` 下**不查可视化块数量**（原文内容不增删），但身份越界仍会拦：
  出现「证券研究报告」、评级、目标价 → 必须删；
- 原文自带页眉页脚时，docx / md / txt 的 `--sources` 会保留。

## 交付补充项

- 说明版式已换、内容未改（图表数量、结论均与原文一致）；
- 列出去掉的持牌要素（若原文有评级 / 目标价 / 登记编码，说明已移除并建议走证券研究报告专家）；
- 原文缺来源注的地方已标"资料来源：原文未标注"，请用户补充真实来源。
