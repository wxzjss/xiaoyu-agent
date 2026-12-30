---
name: doc-typeset
description: 消费 design tokens + 文档内容，按 agents/references/html_rules.md 的 HTML 生成规范产出版式美化的 HT…
hidden: true
source: workbuddy-merge
---

# doc-typeset Skill

## 职责

接收上游 design-token skill 的 token 输出和原始文档内容，输出排版美化的完整 HTML 字符串。

## 输入契约

```typescript
interface TypesetInput {
  content: string;               // 原始文档内容（Markdown 或纯文本）
  design_tokens: DesignTokens;   // 来自 design-token skill 的 token 对象
  genre: string;                 // 文档类型（如 legal-contract, academic-paper 等）
  scene_type?: string;           // 可选：场景类型（如 formal, casual）
}
```

## 输出契约

```typescript
interface TypesetOutput {
  html: string;                   // 美化后的完整 HTML 字符串
  reference_used: string | null;  // 借鉴的参考样例名（读了 templates/ 下某样例时记其名，未借鉴为 null）
  components_inserted: string[];  // 插入的装饰组件列表
}
```

## 版式生成原则：约束盒子内的自由

版式分两层——**引擎合规**（必须逐条遵守，违反即排版事故）与**版式设计**（自由发挥，按内容与场景决定）。

### 必守：引擎合规清单

HTML 生成的全部硬规则见 **`<plugin_root>/agents/references/html_rules.md`（唯一规范，本文件不重复抄录）**：
文档骨架与输出格式、字体字号缩进、语义 `<section>` 分节、`@page` 页眉页脚页码封面、标题层级与章节编号、
`nav.doc-toc` 目录、CSS 变量、HTML 元素规范（含原文占位 `data-src-block`）、页面尺寸与版心宽度、
不支持的写法速查、genre 法定要素与装饰组件。

**生成前通读该文件，输出前按其自检**；与下文「版式设计区」冲突时，以该文件为准。

### 自由：版式设计区

以下决策**没有标准答案，按内容需要、受众、场景自由设计**：

- 封面布局：品牌区/核心区/数据区/元信息区的取舍与排布
- 版心密度、章节节奏、留白策略
- 标题视觉（字号级差、配色、对齐）、表格风格（现代/三线/斑马纹）
- 装饰组件的选用与组合（用不用 callout、data-card 怎么排）
- 页眉页脚内容设计（在 @page 语法内）

同一 genre 的不同文档，版式应当随内容特征（体量、章节深度、图表密度、正式度）呈现差异——**不要把同一套版式当作该 genre 的固定答案**。

### 强弱分治：强格式走模板骨架，其余自由设计

`templates/` 下模板按角色分两类：**固定模板**（`legal-contract.html` / `academic-paper.html`——法定布局惯例硬，强格式 genre 必须加载作骨架）与**参考样例**（其余模板——自由 genre 可选读找感觉，不构成结构约束）。两类角色由 genre 强弱决定，与模板文件本身无关。

**强格式 genre 按固定模板骨架生成**：`legal-contract`（合同——当事人/条款/签章的法定布局惯例）与 `academic-paper`（学术论文——封面题目/作者/日期排布等学位规范）的结构布局有硬惯例，生成时**必须先加载对应模板** `templates/{genre}.html` 作为骨架，按内容填充与微调——**结构布局以模板为准，不自行发明**（法定要素之外的小节组织仍随内容）。

**其余 genre（研报、商务报告、归档报告、会议纪要、散文等）自由设计**：不加载固定模板，版式在引擎合规约束内按内容特征自由发挥——封面布局、版心节奏、标题视觉、表格风格、组件组合均由内容决定。对某类版式没把握时，可选读参考样例（`templates/` 下对应文件或 `prompts/{genre}.md`）找感觉，然后自由变体。

> ⚠️ **样例甄别规则**：参考样例含历史遗留的不合规写法（如封面标题用 `<h1>`、annual-report 的多 h1 结构、无效属性），借鉴样例时**以 `html_rules.md` 与下文自检清单为准甄别，不盲从样例**；样例与规范冲突时一律以 `html_rules.md` 为准。

## 质量自检清单（输出前确认——仅 html-review 查不到的生成时防错项）

> 样式合规（裸值/变量/字体）、表格结构、标题层级、目录结构、法定要素等**由 html-review 门禁统一机器检查，生成侧无需自查**——脚本毫秒级完成且覆盖更全（含 DT-06 自引用等 LLM 易漏项），生成侧重复自查只会浪费轮次。本清单只保留门禁**查不到、必须在生成时做对**的事项：

1. [ ] 正文内部的章节、摘要、参考文献等未使用顶层 `<section>`（顶层 section = 分节点，误用导致错误分页；门禁无对应检查）
2. [ ] 左边框块文字开头有 `&nbsp;&nbsp;`（引擎转换后 Word 无左边框间距，文字贴线；门禁无对应检查）
3. [ ] 页眉页脚需求全部走 `@page`（用户要求时才加页眉，封面 margin-box 用 `content: none`；生成时定错载体，S3 无法补救）
4. [ ] `<meta name="docx-page-size" content="A4">` 声明存在，body 宽度有约束（页面尺寸载体缺失引擎无从恢复）
5. [ ] 装饰组件按触发条件插入，HTML 结构合法（无非法嵌套；嵌套错误转换静默丢弃）

## 文件结构

```
doc-typeset/
├── SKILL.md                      # 本文件（契约 + 版式自由原则 + 生成时防错项）
├── prompts/                      # 可选参考样例（历史 genre 排版 prompt，非必读）
├── templates/                    # 可选参考样例（历史版式 HTML 骨架，非必读）
└── components/                   # 组件标准结构速查（callout/divider/section-marker/data-card）
```


## 数据图表

遵循上游实时探测的布尔能力：`native_chart_html=false` 时用普通 table 表达数据，不生成图表figure；基础能力 true 且 `chart_colors=false` 时只省略colors，保留基础图表，不触发补色循环；`chart_colors=true` 才使用统一文体色板；`chart_data_labels=true` 且一图总数据点 ≤6 时写 `"dataLabels": true`。缺能力不允许删掉已有opaque原图。

扫描输入内容的每张数据表，按文体三档判定：禁止档——文体为{合同、公文正文、会议纪要、通知、制度}（公文附件的数据报告除外）、用户明确不配图、无可核验数据，保留普通表格；主动档——文体属于{经营分析、研报、年报、述职、市场分析、论文、商业计划书、投标书/解决方案、调研报告、白皮书/行业报告、数据型周报/月报/工作总结}，命中内容条件即出图；允许档——其余文体，表已在内容中且命中内容条件时允许出图。内容条件：存在 ≥3 个可比数值点，且表达{时间趋势、类别对比、构成占比、两变量关系、目标达成}之一。命中后先读 `../../agents/references/chart_html.md`，仅生成图表HTML协议的figure.ooxml-chart。数字和类别来自正文/来源表，禁止用生图模型画数值图。保留原数、单位、重复类别、缺测和零；按分析意图选column/bar/line/area/pie/doughnut/scatter。percent不预归一化，组合/次轴写系列th属性。图表数据子树不套普通装饰表格模板；原有opaque ref整段保留。输出后由html-review的确定性图表门禁检查，降级为表格必须说明。
