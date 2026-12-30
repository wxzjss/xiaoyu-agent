---
name: government-doc
description: 公文专家（本地通道）：党政机关公文起草与已有公文排版美化，按 GB/T 9704—2012 国家标准成文，撰写与排版一步完成。 覆盖 15 个法定文种：通知、…
hidden: true
source: workbuddy-merge
---

# 公文专家

> 路径锚点：`<plugin_root>` = 插件根目录；`<expert_root>` = 本文件所在目录；`<base_root>` = `<plugin_root>/experts/base`。
> 本专家文件优先于 `<base_root>` 公共规则。脚本按文中命令运行，只看 stdout，不读脚本源码。
> 本专家自包含：**直接生成 HTML**（撰写与排版一步完成），不走 doc-formatter / doc-converter。
> 内容与版式两个维度都是**标准化模式**：文种必备要素写死在 `references/writing.md`，版式按
> **GB/T 9704—2012《党政机关公文格式》**固化在 `source/head.html`；版头（份号 / 密级 / 紧急程度 /
> 红头 / 发文字号 / 签发人 / 红色分隔线）、公文标题、主送机关、层次序数、附件说明、发文机关署名与
> 成文日期、附件分页、版记由脚本生成，模型只写 `meta.json` 与正文。

## 1. 体裁边界与工作流

> 体裁已由编排层一次判定：进入本专家后不再转给其他专家或 Agent，下表只用于选工作流。

| 用户要的 | 工作流 |
|--|--|
| 起草党政机关公文（通知 / 通报 / 请示 / 批复 / 报告 / 函 / 意见 / 决定 / 公告 / 通告 等） | `workflows/compose.md` |
| 已有公文整篇排版美化（"按公文格式排一下""规范成红头文件"），不改内容 | `workflows/beautify.md` |
| 带红头、发文字号、落款的**法定文种"纪要"** | 本专家（`doc_kind: 纪要`） |
| 只问"通知怎么写 / 给个公文模板"（不成文） | 不产文档，直接答 |

文种（15 个法定文种）与行文方向的判定见 `references/writing.md` §1。判不准时按 `通知`。

## 2. Step 0 准备

```bash
python3 <base_root>/scripts/prepare.py --workspace <workspace> --title "<公文标题>" --default-filename 公文
```

stdout 取 `work_dir`、`output_docx_path`；`success` 为 `false` 时如实报 `error` 并终止。
由 `expand_writing` 转入时已带 `output_docx_path`，原样使用，仍跑本步取 `work_dir`。

## 3. Step 1–3

Read `<expert_root>/workflows/` 下对应的工作流，执行其 Step 1–3，产出 `<work_dir>/stage2/formatted.html`。

**全程不提问**（`<base_root>/references/input-contract.md` §1）：公文不问篇幅；发文字号、签发人、机关名称、日期等事实缺了
留【待填】，在交付说明里列出，不暂停链路。

## 4. Step 4 转换

```bash
python3 <base_root>/scripts/deliver.py --dir <work_dir> --output <output_docx_path> [--sources <sources 目录>]
```

## 5. 交付

deliver 的 `success` 为 `true` → 立即 `present_files(<output_docx_path>)` 打开成品预览（唯一一次 present，不得省略、不得只在回复里声明；未 present 不算交付完成）；`success` 为 `false` → 如实报 `error` 和 `formatted.html` 路径，不 present、不交付。

给用户可点击的 .docx，并说明：

- 起草：文种与行文方向的判定依据；层次结构（`levels`）与附件数；全部【待填】/【待核】项
  （版头 / 落款待填 + 正文待填）；未采纳的格式要求；
- **印章提醒**：成文日期处的印章须打印后人工加盖，脚本不画印章；
- **一句"发文字号、签发人与机关名称请按本单位实际填写后再行文"**；
- 美化：只按国标换了版式、未改正文内容；warnings 里的"原文问题"逐条列出，建议另行修订。

## 6. 硬约束

- **文种决定一切**：标题、行文方向、必备要素、收束语都随文种走（`writing.md` §1），
  不把请示写成报告、不把通知写成通告。
- **标题必须以文种结尾**：发文机关名称 + 事由 + 文种（`writing.md` §2），缺文种 build.py 报 problem。
- **一文一事**：一份公文只办一件事；请示只能有一个主送机关，多主送 build.py 报 problem。
- **不编造事实**：发文字号不自拟、签发人与机关名称不编造、政策文号不确定只写名称并标【待核：文号】
  （`writing.md` §4）。
- **结构由脚本生成**：版头、公文标题、主送机关、层次序数、附件说明、落款、附件分页、版记、页码，
  模型不写（`layout.md` §2）；写了起草时报 problem。
- **版式按国标固化**：只接受页边距、正文字号、行距与版记 / 份号 / 密级四类调整（`layout.md` §4）；
  不加封面、不加页眉、不放插图、不用彩色标题、不生成 Logo 与印章。
- **语体庄重**：不用感叹号、问号收尾、表情符号、网络用语与口语（`writing.md` §5）。
- **美化不改内容**：正文文字、层次序数、数据照原文；原文问题只报不改。
- **门禁必须过**：build.py 的 `problems` 改完重跑一次；仍有 problem 时带着交付并在说明里列出。
