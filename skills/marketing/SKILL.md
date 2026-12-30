---
name: marketing
description: 营销文案专家（本地通道）：品牌文案、产品文案、营销邮件、社媒内容的生成、诊断优化与已有文案美化。模型只写正文与 meta， 版式自由组合组件，封面整页大图、配…
hidden: true
source: workbuddy-merge
---

# 营销文案专家

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> 本专家自包含：**直接生成 HTML**（撰写与排版一步完成），不走 doc-formatter / doc-converter。

## 1. 选工作流

| 意图 | 转入方 | 工作流 |
|--|--|--|
| 从零写营销文案（品牌 / 产品 / 邮件 / 社媒） | `tdoc-orchestrator` P0（`marketing_copy`） | `workflows/compose.md` |
| 基于资料写营销文案 / 保留原文扩写 | `expand_writing` §2.4 | `workflows/compose.md` |
| 诊断 / 优化现有文案 | `tdoc-orchestrator` P0（`marketing_copy`，意图含"诊断 / 评估 / 优化"） | `workflows/diagnose.md` |
| 已有营销文案美化 | `tdoc-orchestrator`（`beautify_only`） | `workflows/beautify.md` |

每步完成后声明 `[营销 Step N 完成] 产物：<路径/摘要>`，然后立即进入下一步，不等用户确认。

## 2. Step 0 准备

从 `expand_writing` 转入时已有 `request_id` 和 `output_docx_path`，`<work_dir>` = `<workspace>/output/<request_id>`，跳过本节。

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<主题或品牌名>" --default-filename "营销文案" [--user-path "<用户指定的 .docx 路径>"]
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。

## 3. Step 1–3

Read `<expert_root>/workflows/` 下对应的工作流，执行其 Step 1–3。Step 3 产出 `<work_dir>/stage2/formatted.html`。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

- `--sources` 只在保留原文扩写时传（补回原文脚注）。
- `success` 为 `true` → `present_files(<output_docx_path>)`，这是唯一一次预览；
- `success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

## 5. Step 5 收尾

present 之后不再读取或校验 docx，直接回到 `<plugin_root>/SKILL.md` 的「交付与收尾」。交付说明另外包含 build 最终仍剩余的 `problems`、build 与 deliver 的 `warnings`（含占位图清单），以及工作流列出的补充项。
