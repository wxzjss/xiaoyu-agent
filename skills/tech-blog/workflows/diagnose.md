# 文章诊断（产出一份诊断意见，不直接改文章）

用户拿着自己写的技术文章问"哪里不好 / 怎么改"时走本工作流：产物是一份诊断意见文档，
原文章只读。诊断维度见 `references/article-diagnosis.md`，本文件定流程与产物结构。

## Step 1 取正文

1. 文章是 `.docx` / `.doc` 时转 HTML 并清洗：

   ```bash
   python3 <plugin_root>/skills/format-extract-engine/run.py "<文章路径>" --output-dir <work_dir>/stage2/intermediate/
   python3 <base_root>/scripts/extract_body.py --html <上一步 HTML 路径> --dir <work_dir>
   ```

2. 文章是 `.md` / `.txt` 或直接贴在对话里：把原文**原样**写成 `<work_dir>/stage2/body.html`（每段一个 `<p>`）。

## Step 2 诊断

Read `references/article-diagnosis.md` 与 `references/writing.md` §2、§5，通读原文，按下列维度逐项给结论：

| 维度 | 看什么 |
|--|--|
| 定位 | 读者与目标是否明确；独特价值是否成立（还是文档翻译体） |
| 结构 | 结论是否先行；章节是否一主题；层级是否超过三级 |
| 深度 | 是否有解释"为什么"；是否有取舍与边界 |
| 可验证性 | 代码能否运行、数据是否有环境与口径、出处是否可查 |
| 可读性 | 段落长度、术语解释、标题是否空泛、有没有"作者自己才懂"的段落 |
| 事实风险 | 疑似编造 / 过时 / 无出处的技术论断（列出原文位置） |

每条意见写：**位置（第几节 / 原句摘录）+ 问题 + 改法**（可直接替换的建议写法）。

## Step 3 写诊断报告并构建

1. `<work_dir>/stage2/meta.json`：`{"flavor": "diagnose", "title": "<原文章标题>诊断意见"}`。
2. 写 `<work_dir>/stage2/page.html`：封面 → 总体评价（100 字内）→ 优点（2–3 条，具体）→
   问题清单（按严重程度排序，用表格：位置 / 问题 / 改法）→ 逐条修改建议（可执行）→ 结论（改不改、先改哪三处）。
3. 构建：

   ```bash
   python3 <expert_root>/scripts/build.py --dir <work_dir> --diagnose
   ```

   `--diagnose` 不检查 TL;DR（诊断报告本身不是技术文章）。

## 交付补充项

总体结论一句话；最该先改的三处；需要作者补充的事实（数据、出处、实测）。
