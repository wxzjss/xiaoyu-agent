---
name: general-writer
description: 通用文档创作与美化专家（本地通道）：全局兜底——没命中任何垂类专家的成篇文档都由它承接，含从零撰写、基于资料扩写、 已有文档美化，不限文体（商业报告、项目方案…
hidden: true
source: workbuddy-merge
---

# 通用文档创作与美化

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> **定位：全局兜底**（P0 末位）。编排层没有命中任何垂类专家的成篇文档都交本专家，
> 不论文体、不论从零写 / 扩写 / 美化。体裁已由编排层一次判定：进入本专家后不再转给其他专家或 Agent。
> **版式自由**：整页 HTML 与 CSS 由模型写（契约见 `<base_root>/references/html-delivery.md` §6）。

## 1. 文体判定

| 用户要的 | 怎么做 |
|--|--|
| 成篇文档（商业报告、项目方案、正式邮件、演讲稿、白皮书、制度说明、说明书、简历及其他任何文体） | 本专家撰写 / 美化 |
| 只问"××怎么写 / 给我个模板"（不成文） | 不产文档，直接答 |

文体判定、必备要素与篇幅见 `references/writing.md` §1–§2；`doc_type` 取 `report` / `plan` / `email` / `speech` / `whitepaper` / `other`，必写进 `meta.json`。
判定顺序：先按内容判断；表里没有的文体按 `other`，按该文体的通行惯例自定结构；判不准时按"项目方案"（结构最通用）。

**转入方式**（不改变文体判定，只影响取材与 Step 0）：

| 来源 | 怎么做 |
|--|--|
| 无资料直接撰写 | 常规链路，Step 0 起 |
| 由 `expand_writing` 转入（带 `sources/`） | 已带 `output_docx_path`，原样使用，仍跑 Step 0 取 `work_dir`；取材按 `<base_root>/references/input-contract.md` §2，`writing_mode=expand_existing` 时按 §3 写原文占位，Step 3 的 build 与 Step 4 的 deliver 都要带 `--sources` |
| 由 `beautify_only` 转入（带已有文档 `content_doc_path`） | 走 `workflows/beautify.md`，内容来自原文，不新增不改写 |

## 2. Step 0 准备

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<标题>" --default-filename 文档
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。
由 `expand_writing` 转入时已带 `output_docx_path`，原样使用，仍跑本步取 `work_dir`。

## 3. Step 1–3

Read `<expert_root>/workflows/compose.md`（已有文档美化走 `workflows/beautify.md`），执行其 Step 1–3，
产出 `<work_dir>/stage2/formatted.html`。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

## 5. 交付

deliver 的 `success` 为 `true` → 立即 `present_files(<output_docx_path>)` 打开成品预览（唯一一次 present，不得省略、不得只在回复里声明；未 present 不算交付完成）；`success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

给可点击的 .docx，说明：文体判定、用了哪套结构、事实缺口（【待填】/【待核】清单）、
由 `expand_writing` 转入时另附：取材来源（`materials_digest.md` 用了哪些）、
`expand_existing` 的原文保留情况、`skipped_materials` 跳过的资料清单。
美化交付按 `workflows/beautify.md` 的「交付补充项」。

## 6. 硬约束

- **文体决定一切**：正式度、人称、篇幅、结构都随文体走（`writing.md` §2），不把商业报告写成推文、不把方案写成邮件。
- **美化不改内容**：`beautify.md` 只换版式，文字与数据照原文；`expand_existing` 的原文由脚本回填，AI 不重写原文块。
- **不编事实**：数字、名称、时间、政策文号、机构名不知道就写【待填：××】，不虚构；引用法规政策必须写全称。
- **不排法定公文格式**：不排红头、发文字号、主送机关、出席人表等公文 / 纪要的法定版式要素。
- **先自查再交**（`writing.md` §6）：核对事实依据、逻辑、结构、精炼、风格一致与受众适配，改掉最弱的一项再交付；不打分、不输出评分报告。
- **版式要素**：报告 / 方案 / 演讲稿必须有封面（`section[role="cover"]`）、正文首节 `data-page-restart="1"`、
  `@page` 页脚页码；邮件不排封面与页码。
