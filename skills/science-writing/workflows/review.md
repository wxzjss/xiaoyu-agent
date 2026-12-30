# 科普稿审核（产出一份审核意见，不改原稿）

用户拿自己写的科普稿问"准不准 / 有没有问题 / 怎么改"时走本工作流。审核重点是**准确性**，
不是文笔。产物是一份审核意见文档，原稿只读。

## Step 1 取正文

```bash
python3 <plugin_root>/skills/format-extract-engine/run.py "<稿件路径>" --output-dir <work_dir>/stage2/intermediate/
python3 <base_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
```

稿件是 `.md` / `.txt` 或直接贴对话里时，原样写成 `<work_dir>/stage2/body.html`。

## Step 2 逐项审核

Read `references/writing.md` §3（准确性纪律）与 §5（反模式），通读原文，**按 §3 的八条逐条核**，
每条都要落到具体句子；另外补三项审核动作：

| 项 | 查什么 |
|--|--|
| 事实可查性 | 数字、年份、样本量、机构名、期刊名、人名逐个对照可查来源；查不到又没标【待核实】的，按疑似编造列出 |
| 来源对应 | 参考资料是否可查、编号与正文标注是否一一对应、图注是否标了来源 |
| 结构与节奏 | 按 `writing.md` §1 的六段结构看缺了哪段（常见缺"边界"）、前 300 字是否提出了要回答的问题 |

每条问题写：**原文摘录 + 问题类型 + 为什么有问题 + 改法（给出可替换的表述）**。

## Step 3 写审核意见并构建

1. `meta.json`：`{"title": "<原稿标题>审读意见"}`。
2. 写 `stage2/page.html`：封面（可用色块，审核报告不强制整页背景图）→ 总体结论（准确性是否可发布）→
   必须修改（错误与误导，按严重排序，表格：位置 / 原文 / 问题 / 改法）→ 建议修改（表述与结构）→
   需作者补充的证据与来源。配色仍取 `references/layout.md` §2，避开蓝色。
3. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> --review
   ```

   `--review` 不检查整页背景封面与参考资料（审核报告不是科普文章）。

## 交付补充项

结论一句话（可否发布）；必须改的错误条数；最需要补来源的三处。
