# 已有定期报告美化

只换版式，不改内容：正文文字、数据、表格照原文输出，不增删章节、不重算数字、不补写分析。
原文的封面与声明页转写进 `meta.json`，由脚本按法定文本重新生成（`compliance.md` §2），属版式重排。

**先判体裁**：原文带投资评级、目标价、"证券研究报告"字样或分析师署名 → 不是定期报告，
回 `SKILL.md` §1 转 `securities-research`。原文是公司内部年度总结、不对外披露 → 转 `work-report`。

## Step 1 提取正文

1. 输入是 `content_doc_path` 指向的 `.docx` / `.doc` 时，转成 HTML（stdout 末行是 HTML 路径）：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<content_doc_path>" \
     --output-dir <work_dir>/stage2/intermediate/
   ```

   提取失败时有 `created_content` 就按 `layout.md` §2 自己写 `body.html`（文字照抄），转 Step 2 第 3 步；
   否则如实报错并终止。

2. 清洗成语义正文（**用本专家的脚本，不用 `base` 版**——年报要保留到 `h4`）：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

   stdout 的 `outline` 是标题与疑似标题（`p?`），`front` 是第一个 `h1` 之前的块（原封面与声明页残留），
   `tail` 是最后 12 块，`[n]` 是块编号。年报标题多，`outline` 最多给 200 条。

## Step 2 定结构

1. Read `<base_root>/references/input-contract.md` §1、`<expert_root>/references/writing.md` §1–§2、
   `<expert_root>/references/layout.md` §1–§4。`kind` 取 `full`（整本）或 `summary`（原文是年报摘要）。
2. 只看 `outline`、`front`、`tail` 决定：

   - **要删的块**（这些内容转写进 `meta.json`，由脚本重新生成，不删会重影）：
     原封面（公司代码、公司简称、报告标题、披露日期）、原声明页（董监高承诺、审计意见说明、
     非标意见提示、利润分配预案、前瞻性陈述声明、重大风险提示总述）、原目录残留、
     原页眉页脚残留、"本报告摘要来自年度报告全文"之类的导读句；
   - **要改的标签**：漏成段落的节标题改 `h1`（"第X节 ××"），二级改 `h2`（"一、"），
     三级改 `h3`（"（一）"），四级改 `h4`（"1、"），第五级改 `p5`（"(1)."，转成
     `<p class="para-title">`）；误判的 `p?` 不动。

   有要删或要改的块时，带参数重跑一次（编号不变）：

   ```bash
   python3 <expert_root>/scripts/extract_body.py --html <同上> --dir <work_dir> \
     --drop 0-18,420-436 --retag 20=h1,21=h2,35=h3,36=h4,37=p5
   ```

3. 写 `<work_dir>/stage2/meta.json`（字段表见 `layout.md` §1）：从原封面取公司代码、简称、全称、
   报告年度、报告期、披露日期；从原声明页取审计机构、审计意见类型、利润分配预案、重大风险提示；
   原文没有的留空（脚本补【待填】），**不替原文补、不按常识猜**。
   `audit_opinion` 按原文审计报告的意见类型填，查不到时年报不要默认 `standard`——
   在 `meta` 里留空会报错，此时按原文"未经审计"的表述填 `unaudited`，并在交付说明里请用户确认。

4. **宽表改横向**（可选但推荐）：`extract_body.py` 的输出里，列数 > 6 的表（合并资产负债表、
   利润表、现金流量表、所有者权益变动表）在纵向页排不下。用编辑工具在 `stage2/body.html` 里
   给这些表加 `<div data-landscape="1">` 包裹（`layout.md` §4）——财务报告整节连续多张宽表时，
   给整节加**一个**包裹即可，不要一张表一个。包裹内不要嵌 `<div>`。

## Step 3 构建

```bash
python3 <expert_root>/scripts/build.py --dir <work_dir> --beautify \
  [--margin 上,右,下,左] [--body-size 10.5] [--line-height 1.5]
```

`--beautify` 下：保留原文的标题编号（不重编）、缺必备节只报 warning 不拦、不插非披露稿声明。
但**身份禁止项仍会拦**（投资评级 / 目标价 / 证券研究报告字样 / 分析师署名 / 收益承诺）——
命中说明体裁可能判错，回 Step 2 前先按 `SKILL.md` §1 重判归属。

`ok` 为 `false` 时只改标签与 `meta.json`、**不改原文文字**，重跑一次；仍为 `false` 时带着继续，
剩余 `problems` 写进交付说明。

## 交付补充项

- 说明只调整了版式、未改动正文与数据；原文的封面与声明页已按法定文本重新生成；
- **一句"本稿不是法定披露文件"**（`compliance.md` §4）：排版稿不等于审定稿，对外披露须走公司
  信息披露流程；
- 原文问题逐条列出（缺必备节、审计意见类型不明、重大风险提示缺失、数字勾稽不一致），
  建议另行核对，不自行修改；
- 封面与声明页的待填项清单，说明每项应由谁补；
- 做了横向处理的财务报表清单（哪几张表改成了横向页）。
