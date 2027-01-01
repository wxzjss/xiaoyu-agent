---
name: meeting-minutes
description: 会议纪要专家（本地通道）：企业与团队会议纪要的撰写与排版美化，撰写与排版一步完成。 覆盖决策会 / 专题会、评审会 / 验收会、周月例会、启动会 / 立项会、…
hidden: true
source: workbuddy-merge
---

# 会议纪要专家

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> 本专家自包含：**直接生成 HTML**（撰写与排版一步完成），不走 doc-formatter / doc-converter。
> 内容与版式两个维度都是**标准化模式**：会议类型的必备块写死在 `references/writing.md`，版式固化在
> `source/head.html`；文头、会议基本信息表、出席人员表、章节与议题编号、决议表、待办表、签署区
> 由脚本生成，模型只写 `meta.json` 与议题讨论。

## 1. 体裁边界与工作流

> 体裁已由编排层一次判定：进入本专家后不再转给其他专家或 Agent，下表只用于选工作流。

| 用户要的 | 工作流 |
|--|--|
| 企业 / 团队会议纪要（决策会、评审会、例会、启动会、协调会） | `workflows/compose.md` |
| 把录音转写稿、速记、聊天记录、要点笔记整理成纪要 | `workflows/compose.md` |
| 已有纪要整篇排版美化（"把这份纪要排一下"），不改内容 | `workflows/beautify.md` |
| 只问"会议纪要怎么写 / 给个模板"（不成文） | 不产文档，直接答 |

会议类型（`decision` / `review` / `routine` / `kickoff` / `coordination`）与各自的必备块见
`references/writing.md` §1。判不准时：有拍板事项按 `decision`，只同步进展按 `routine`。

## 2. Step 0 准备

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<会议名称>会议纪要" --default-filename 会议纪要
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。
由 `expand_writing` 转入时已带 `output_docx_path`，原样使用，仍跑本步取 `work_dir`。

## 3. Step 1–3

Read `<expert_root>/workflows/` 下对应的工作流，执行其 Step 1–3，产出 `<work_dir>/stage2/formatted.html`。

**全程不提问**（`<base_root>/references/input-contract.md` §1）：纪要不问篇幅；人名、日期、责任人、金额等事实缺了
留【待填】，在交付说明里列出，不暂停链路。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

## 5. 交付

deliver 的 `success` 为 `true` → 立即 `present_files(<output_docx_path>)` 打开成品预览（唯一一次 present，不得省略、不得只在回复里声明；未 present 不算交付完成）；`success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

给用户可点击的 .docx，并说明：

- 起草：会议类型的判定依据；议题数 / 出席人数 / 决议条数 / 待办条数；全部【待填】/【待核】项；
  会上未形成结论的事项；未采纳的格式要求；
- **一句"签署区需打印后由记录人、审核人、批准人签字确认"**；
- 美化：只换了版式、未改动议题与决议内容；warnings 里的"原文问题"逐条列出，建议另行修订。

## 6. 硬约束

- **议定事项优先**：纪要的核心是决议与待办。`decision` / `coordination` 必须有决议，
  `routine` / `kickoff` 必须有待办，`review` 两者都要（`writing.md` §1），缺了 build.py 报 problem。
- **每条待办都要有责任人和具体期限**（`writing.md` §3）：拿不到留【待填：责任人】，不按职级猜，
  不写"尽快""抓紧"。
- **决议不写"原则同意"**：写清同意什么、附什么条件；暂缓类必须写重启条件。
- **分歧照记**：有争议就写清双方理由和悬置原因，不为了结论干净抹掉反对意见（`writing.md` §2）。
- **署名发言**：议题里写清"谁提出了什么"，纪要要能追溯意见来源。
- **不编造事实**：人名、部门、职务、日期、金额、责任人一律只写材料里有的（`writing.md` §4）。
- **结构由脚本生成**：文档标题、会议信息表、出席人表、章节与议题编号、决议表、待办表、签署区、页码，
  模型不写（`layout.md` §2）；写了起草时报 problem。
- **版式固化**：只接受页边距、正文字号、行距三类调整（`layout.md` §4）；不加封面、不加页眉、
  不放插图、不用彩色标题、不生成 Logo。
- **客观语体**：不用感叹号、表情符号、记录者主观判断、评价性修饰、模糊量词（`writing.md` §5）。
- **美化不改内容**：议题文字、决议表述、数据、人名照原文；原文问题只报不改。
- **门禁必须过**：build.py 的 `problems` 改完重跑一次；仍有 problem 时带着交付并在说明里列出。
