---
name: workbuddy-docx-skill
description: Professional Word document (.docx) authoring and beautification assistant. Use w
hidden: true
source: workbuddy-merge
---



# Word 文档创作与美化

一个面向实战的 Word（.docx）技能：既能**从零生成**专业文档，也能对**已有文档做排版美化与风格统一**。核心依赖 `python-docx`，所有产物都是标准 .docx，可直接在 Word / WPS 打开。

## 能力边界

- ✅ 生成：研报、论文、公文、合同、商业计划书、会议纪要、产品方案等结构化 .docx
- ✅ 美化：统一标题层级、正文字体、表格样式、页眉页脚、封面、目录
- ✅ 自动化：通过 `scripts/make_docx.py` 把"大纲 JSON"一键渲染成成品 .docx
- ⚠️ 不负责：文档的**事实准确性与内容合规**（由调用方/用户负责）；不替代专业法务/学术校对

## 标准工作流（创作）

1. **明确类型与受众**：先确认文档类型（研报 / 论文 / 公文 / 合同 / 方案），不同类别的版式与措辞差异很大。
2. **规划结构大纲**：用"章节 → 要点"的层级列出骨架（建议 2–4 级标题），避免写到一半结构崩塌。
3. **撰写内容**：先填干货（结论、数据、论点），再润色。遵循"先结论后展开"。
4. **套用版式**：用 `assets/style-guide.md` 的规范统一字体、字号、行距、配色；用 `assets/cover-template.md` 做封面。
5. **生成文件**：调用 `scripts/make_docx.py`，传入大纲 JSON，输出 .docx。
6. **自检**：检查标题层级连续、表格不溢出、中文字体生效、页码/页眉正确。

## 标准工作流（美化已有文档）

1. 读取现有 .docx，盘点其标题层级、字体、配色、表格样式的不一致处。
2. 按 `assets/style-guide.md` 定义一套目标样式（字体、字号、颜色、间距）。
3. 用 python-docx 批量重设：Normal 样式、各级标题、表格边框与底纹、页眉页脚。
4. 输出美化后的新文件，保留原文内容，仅改版式。

## 中文字体要点（易错）

- 务必同时设置 **西文与中文** 字体名（`font.name` + `w:eastAsia`），否则中文会回退到默认字体、版式错乱。
- 推荐组合：正文「微软雅黑 / 等线」，标题「微软雅黑 / 黑体」，正式公文可用「仿宋 / 楷体 / 方正小标宋」。
- 行距建议 1.5 倍或固定值；段前/段后间距统一，避免"看着挤"。

## 脚本用法

`scripts/make_docx.py` 把一个大纲 JSON 渲染为标准 .docx：

```bash
# 由大纲生成文档
python scripts/make_docx.py --json outline.json --out report.docx

# 也可在 Python 内直接调用函数（见脚本 docstring）
```

大纲 JSON 结构（节选自 `scripts/make_docx.py` 的 `build_from_outline`）：

```json
{
  "meta": { "title": "文档标题", "subtitle": "副标题", "author": "作者", "date": "2026-10-26" },
  "blocks": [
    { "type": "h1", "text": "第一章 引言" },
    { "type": "p",  "text": "正文段落……", "style": "body" },
    { "type": "bullets", "items": ["要点一", "要点二"] },
    { "type": "table", "headers": ["指标", "数值"], "rows": [["营收", "12亿"], ["净利", "3亿"]] },
    { "type": "pagebreak" }
  ]
}
```

支持的 block 类型：`h1/h2/h3`（标题）、`p`（正文）、`bullets`（无序列表）、`numbered`（有序列表）、`table`（表格）、`pagebreak`（分页）、`cover`（封面页，读取 meta）。

## 交付检查清单

- [ ] `display_name` / `description_zh` / `version` 已填写且合规
- [ ] 标题层级从 1 开始、不跳级
- [ ] 中文与西文字体均已设置
- [ ] 表格宽度适配页面、无溢出
- [ ] 如需页码/页眉，已正确插入域
- [ ] 输出文件用 Word/WPS 实测可打开、无乱码

## 参考资源

- 版式与配色规范：`assets/style-guide.md`
- 封面模板：`assets/cover-template.md`
- 生成脚本：`scripts/make_docx.py`
