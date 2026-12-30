
# 从零构建 PPT

## 前置信息

### 目录结构

```markdown
<workspace_dir>/
├── <project_dir>/                  # 目录名 = pptx 文件名去后缀
│   ├── assets/                     # 静态资源
│   ├── slides/                     # DSL 源文件（每页一个 .slide）
│   │   ├── 01.slide
│   │   └── ...
│   └── <name>.pptx                 # 生成的演示文稿
```

命名约定：项目目录名与 pptx 文件名去后缀一致；页面文件 `{两位序号}.slide`；资源文件禁用中文、空格、特殊字符。

### CLI 工具

- slidep CLI：`create` / `page` / `lint` / `generate`，完整参数见 [slidep-cli.md](references/cli/slidep-cli.md)（用于生成阶段。编辑现有 PPT 见 [编辑流程](edit-existing.md)）

---

## Step 1：需求对齐

确定主题、目标、受众、页数预期

**对话策略**：

- **只问缺失的**：能从上下文推断的直接采用，一轮问完，文字提问 ≤ 3 个
- **页数规则**：用户指定则以用户为准；给了逐页大纲则对齐其页数；只给主题时自行推测合理页数并说明理由
- **默认不打断**：非硬阻塞的空缺按合理默认推进，不反复向用户确认
- **意图未对齐 → 禁止进入后续任何步骤**，不许一边做一边猜

**产物**：主题、目标、受众、页数预期均已明确，作为 Step 2 及之后所有步骤的输入。

---

## Step 2：收集信息与素材

### 2.1 提取用户上传的材料(如果有)

### 2.2 联网搜索补充

当模型信息不足、数据过时或需要行业案例时，主动联网搜索。

**触发信号**：

- 主题涉及数字 / 市场 / 行业等时效性信息 → 需要最新数据
- 主题含陌生术语 → 先查清楚
- 用户要求"有说服力"但未提供素材 → 补充外部佐证

若用户已提供完整参考材料，本步可跳过或降级为只查陌生概念。

## Step 3：设计 PPT

### 3.1 风格路由（选 scenario）

从用户 query 中识别主题领域、目标受众、使用场合、调性倾向，与预设风格比对：

| 风格                                                     | 核心调性                       | 适用场景                                                                                                      |
| :------------------------------------------------------- | :----------------------------- | :------------------------------------------------------------------------------------------------------------ |
| [通用](references/scenarios/general.md)                   | 自由设计、按需推导             | 产品介绍、技术分享、项目提案、职业培训、企业培训等大多数场景 |
| [工作汇报](references/scenarios/work-report.md)           | 数据说话、结论先行、面向决策   | 周报、月报、季报、季度经营汇报、年终总结、年度总结、述职（含晋升答辩）、OKR 复盘、KPI 达成、项目阶段汇报；以及**经营数据汇总分析、基于上传数据的分析 PPT**（门店、销售、运营、渠道、用户数据）     |
| [学术风](references/scenarios/academic.md)                | 可信、证据驱动、蓝白克制       | 开题 / 中期 / 高校答辩、科研结题、文献综述、学术会议、临床/医学汇报；以及**大学课程的学生汇报、小组作业** |
| [教学课件](references/scenarios/teaching-courseware.md)   | 教会学习者、问题驱动、讲别人的知识 | 中小学新授课、复习课、习题讲评课、公开课、微课、课后辅导讲义；以及**大学课程的授课讲义 / 课件** |
| [投资分析](references/scenarios/investment-analysis.md)   | 深度、严谨、证据留痕、假设透明 | 行业研究、公司深度、投研 deck、投委会汇报、券商研报、投资备忘录、IPO 路演、买方尽调、估值报告                 |
| [红金政务风](references/scenarios/redgold.md)             | 庄重、红金热烈、中文优先       | 党政机关汇报、国企央企汇报、专题学习宣讲、表彰大会                                                           |
| [品牌故事](references/scenarios/brand-storytelling.md)    | 叙事感、大留白、摄影主导、编辑级排版 | 品牌故事、品牌视觉方案、品牌概念提案、品牌手册 / 品牌年鉴、生活方式与消费品牌、创意展示；以及**艺术、艺术家介绍、艺术品**（画册、展览、作品集、艺术家 / 画廊 / 美术馆介绍） |
| [商业提案](references/scenarios/business-proposal.md)     | 外向有戏剧感、卖点密度高、证据驱动   | 服务报告、营销方案、销售提案、商业计划书（BP）、融资 / 投资路演、招商加盟说明、创业融资、对外商务提案与比稿；以及产品发布、品牌发布会、主题演讲式发布（**先判 A 说服型 / B 发布型**；品牌视觉与概念提案走品牌故事，投研 / 投委会 / 尽调走投资分析） |

**判断标准**：用户场景是否**明确属于**上表某风格的特定领域。预设风格仅限垂直领域，产品介绍、工作总结、技术分享等通用场景走通用路线。命中商业提案后，先按文件内「分型判断」判定 A 说服型或 B 发布型，再套对应指导。

### 3.2 构建叙事与视觉（DESIGN.md）

1. **阅读 3.1 选定的 scenario 文件**，吸收该场景的配色 / 字体 / 布局候选 / 独有风格。
2. **读取场景规范后，统一阅读 [基础组件库](references/blocks.md)**，按内容功能选择组件，并按场景要求选择变体与组合方式。
3. **一定要阅读 `references/design-principle.md`**，掌握通用的结构原则、写作原则、禁令、叙事骨架、字段表，构建 `DESIGN.md`，综合 Step 1 对齐的需求、scenario 的具体视觉选项与 design-principle 的通用框架。

确定字体搭配时先用 `slidep tools fonts` 选可用字体，再写入设计；默认字体用法见 [Text](references/dsl/text.md#字体设置与嵌入)。列表已有的字体无需逐个查询，只有列表外的候选或需要确认样式时才用 `--name`。

---

## Step 4：创建空白 PPTX 并打开预览

进入逐页生成前，必须先完成本步。

1. 运行 `slidep create "<project_dir>/<filename>.pptx"` 创建空白文件
   - 文件名默认中文（如 `"季度汇报.pptx"`），用户明确要求英文时才用英文
2. 成功后**立即调用 `present_files`** 让文件在预览面板中打开，确保后续逐页制作时用户能实时看到渲染效果
   - 不得推迟到交付阶段，不得仅在文字中说明而不实际调用
   - 预览面向用户，Agent 不读取、不截图、不导出页面，也不依据用户预览做视觉核对

---

## Step 5：制作页面并及时写入

先单独制作首页并立即写入，让用户尽早看到内容。后续按大纲顺序，根据页面复杂度选择逐页制作或小批次写入，每次成功写页后文稿都会保存。首页和后续页都是正式内容，不向正式稿追加离序小样再删除或清空重建。

### 制作节奏与入口

- 首页、复杂图表页、需要新配图或尚未确定版式的页面，按下方每页流程使用单条 `page`，检查通过后立即写入。
- 用户表达「尽快出稿」「快速给结果」等意图时，优先使用 `generate`；首页先用脚本只写这一页，后续按下方小批次流程推进。
- 首页完成后，内容、素材和版式已明确的连续页面，可一次准备少量源文件，再用 `generate` 连续写入。建议每批 3-5 页；这是控制等待与返工的起点，可按复杂度缩小批次。
- 已有多页源文件需连续写入或组合修复时，优先使用 `generate`。单页处理直接使用 `page`，无需另写脚本。
- 每批写入后再准备下一批，不等整稿源文件全部完成；多个页面写入复用同一进程，不用 shell 或 `child_process` 循环启动 slidep。

### SlideDSL 与组件

每页是一个 `.slide` 文件，使用受限的 JSX DSL，直接编译成 OOXML（.pptx）。把它当 HTML + 内联 CSS 来写，禁止 React 生态概念（`import` / `export` / hooks / state），文件最后一个表达式必须是 `<Slide>`。

动笔前按需阅读本页用到的组件文档（`references/dsl/*.md`）：

| 组件                                    | 用途                |
| --------------------------------------- | ------------------- |
| [Slide](references/dsl/slide.md)         | 页面根容器          |
| [Box](references/dsl/box.md)             | 布局容器（Flexbox） |
| [Text](references/dsl/text.md)           | 文字内容            |
| [Image](references/dsl/image.md)         | 位图 / 照片         |
| [SVG](references/dsl/svg.md)             | 内联矢量图          |
| [Chart](references/dsl/chart.md)         | 图表                |
| [Table](references/dsl/table.md)         | 表格                |
| [FAIcon](references/dsl/faicon.md)       | Font Awesome 图标   |
| [CodeBlock](references/dsl/codeblock.md) | 代码块              |
| [Math](references/dsl/math.md)           | 数学公式            |
| [QRCode](references/dsl/qrcode.md)       | 二维码              |
| [Hyperlink](references/dsl/hyperlink.md) | 超链接              |
| [Animation](references/dsl/animation.md) | 入场/退出/强调动画  |
| [Diagram](references/dsl/diagram.md)     | 流程图/架构图路由   |

### 每页流程

1. **配图前置**：每页动笔前先生成**本页**所需图片，检查清晰、无水印、符合上下文后再写页面内容。禁止一次性生成全部页面图片。只核对素材文件本身，此处不检查 PPT 页面或渲染结果。
2. **写入页面源文件**：write_to_file 到 `slides/{NN}.slide`
3. **校验通过后立即写入（硬约束）**：使用 page 写页，命令内部检查候选并强制要求 lint.ok 为 true。缺图或图标加载失败固定阻断写入，无需传资源校验参数。单条 page 的正文内容页带--visual进行留白检查，同一页的 visual-vlm 最多修复 2 轮，封面、过渡页、结束页天然留白多，禁止带--visual，避免把设计留白误判为问题。

   新页追加，正文内容页执行：

   ```bash
   slidep page append "<pptx路径>" --dsl-file "slides/{NN}.slide" --visual
   ```

   封面、过渡页、结束页执行：

   ```bash
   slidep page append "<pptx路径>" --dsl-file "slides/{NN}.slide"
   ```

   成功回执为 `ok:true`、`pageIndex`、`slideCount`；有 warning 时才附带 `diagnostics`，不返回完整 `lint` 对象。页面此时已保存，`pageIndex` 是实际写入位置，索引从 0 开始；`slideCount` 是操作后的总页数。顺序追加后核对 `slideCount` 是否等于当前已完成的页数。失败回执为 `ok:false`、`error`，有校验诊断时附带 `diagnostics`；修正候选检查错误，提交、保存或回读故障按错误提示处理。

   回头修改已有页时使用返回的 pageIndex，正文内容页执行：

   ```bash
   slidep page replace "<pptx路径>" --page-index <pageIndex> --dsl-file "slides/{NN}.slide" --visual
   ```

   封面、过渡页、结束页省略 --visual。校验拒绝会保留旧页。不要从源文件名推测实际位置；需要中间补页或删除时使用 page insert-before / delete。成功插入后，原目标页及后续页索引加 1；成功删除后，剩余页索引减去其前方已删除页数，页数以写入回执的 slideCount 为准。

   直接使用写页内置检查，不先整批 lint 再写入。失败时先读 `diagnostics` 的 `ruleId` 与 `message`，定位元素后调整布局；已有诊断不足时才单独调用 `slidep lint`，必要时用 `--full-output` 保存并读取完整诊断。只修复并重写受影响的页，不反复微调同一布局或复检未修改的源文件。独立 lint 不接收位置参数；修复已有页仍用写页回执维护的 `pageIndex`。

   同一页的 visual-vlm 最多修复 2 轮。布局错误仍须修复到 ok:true。

### 小批次写入与续跑

沿用 Step 4 创建的文稿，复用一个 `write-pages.mjs`，每批只更新脚本中的待写源文件列表，命令行只传脚本路径。本例的脚本、PPTX 和 `slides/` 位于同一项目目录；首页已保存，本批追加第 2-4 页：

```js
export default async ({ slidep, fs }) => {
  const deck = await slidep.open('季度汇报.pptx');
  for (const name of ['02.slide', '03.slide', '04.slide']) {
    const { pageIndex, slideCount } = await deck.page.append({
      dslFile: 'slides/' + name,
    });
    const receipt = JSON.stringify({ source: name, pageIndex, slideCount });
    fs.appendFileSync('write-progress.jsonl', receipt + '\n');
    console.log(receipt);
  }
};
```

保存脚本后，先切换到该项目目录再执行：

```bash
cd "<项目目录>" && slidep generate write-pages.mjs
```

`dslFile` 的相对路径按每次 API 调用时的工作目录解析。`projectDir` 只指定 DSL 内图片等资源的根目录，不改变 `dslFile` 的解析位置。

同一文稿的写入串行执行，每次 API 调用都要 `await`，不同时运行多个 `page` / `generate`。每页成功后追加源文件名、`pageIndex`、`slideCount` 到进度文件并输出简短回执，不等整批结束才返回进度，也不输出完整页面结果。generate 不启用 `visual`，仍执行内置 lint 与资源门禁。完整接口见 [JS 生成脚本](references/cli/slidep-cli.md#slidep-generate)。

写页失败会使本次 generate 失败并封锁后续写入，前面成功的页保留。修复候选检查失败的页面后，仍用 `open` 打开原稿，仅保留失败页及尚未写入页的文件列表再运行；例如 02 成功、03 检查被拒绝，续跑列表改为 `['03.slide', '04.slide']`。已成功的页需要修改时用 `replace`，不要再次 append。不要重新 create 原稿或扫描全部源文件从头重放。

保存或回读故障、工具超时时，先确认原调用已结束，再按错误提示核对写入不确定的页。续跑依据源文件与成功回执的对应关系，不能只凭 `slideCount` 推算源文件序号；不要用自动重试循环反复 append。

需要批量预检时，`deck.lint()` 返回 `ok:false` 不会自动使 generate 失败或封锁写入；脚本须检查结果，需要整批失败时显式抛错。写页 API 始终执行自身的 lint 门禁。

### 视觉验收约束

验收以写页回执的 `ok` 和适用的 `diagnostics` 为准；单条 page 的正文内容页使用内置 `--visual`，generate 不启用 `visual`。Agent 不额外生成或读取 PPT 页面截图。全篇完成后不再做总览（overview）视觉检测。

## Step 6：结束

Step5完成所有页生成后直接结束PPT生成流程，不要再做任何其余的动作(禁止复检、禁止截图等)。


# 严格约束

- 在 TODO / 进度汇报中**必须使用用户术语**（内容大纲 / 风格设计 / 创建演示文稿 / 逐页制作 / 交付），**禁止暴露内部实现**（`JSX`、`DSL`、`slidep`、`lint`、`OOXML` 等）。沟通统一用「页 / 封面 / 目录 / 这一页」。
- 本技能slidep相关工具链已经内置实现截图和视觉检查，生成流程**禁止主动调用外部工具进行截图和视觉检查**（例如使用LibreOffice截图）。
- 已通过写页门禁的页面不再单独复检；失败候选修复后，重新写入时仍须通过本次门禁。
- 封面、过渡页、结束页的 page 写页及独立 lint 均不得启用 `--visual`；generate 脚本不启用 `visual`，禁止另跑截图或其他视觉检查补判。
