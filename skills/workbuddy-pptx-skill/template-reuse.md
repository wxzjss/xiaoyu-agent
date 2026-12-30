# 基于模板生成 PPT（DSL 模板复用）

上级：[SKILL.md](SKILL.md)。CLI 完整参数见 [slidep-cli.md](references/cli/slidep-cli.md)。

> **仅用于基于 PPTX 模板复用从零生成一份新演示文稿，PPT 编辑禁止使用本流程。**

只有用户明确提供 PPTX 作为**模板**并要求生成新演示文稿时，才允许进入。执行 `convert` / `init` / `prepare` 前，必须通过 [SKILL.md 的任务路由判定](SKILL.md#任务路由)；条件不成立时拒绝执行本流程并说明原因。

修改已有稿件、生成后的改稿、增删页、整稿重排、按模板改样式或另存副本，都走 [edit-existing](edit-existing.md)。不得因编辑工具报错或能力缺失，把编辑目标当模板转换后重建整稿；后文的改 DSL 和回改页仅限本次新稿生成过程。

**严格遵守 [SKILL.md](SKILL.md) 截图禁令**：全程**禁止**调用 `shots` / `overview` / `screenshot` 或读取任何模板/成品 PNG（包括 `source-view/`、`shots/`、`overview/`）。模板理解、选页、版面与残留验收基于结构化目录（`template-catalog.md`）、`prepare` 预检与 `page`/`generate` 内置 lint。成品结构核验在本地用 `snapshot --from-disk`。

核心原则：**内容决定写什么，模板决定长什么样。**
复用优先级：**原页面 > 原组件 > 模板设计语言**。
- **禁止**脱离模板从零重画；
- **也禁止机械套版换字**：当模板原版式与内容高度契合时，用工具批量改槽位；当要点数量不匹配、结构需调整，或模板属于单壳空白正文（如仅提供页头/页脚外壳的汇报模板）时，必须由 **Agent 主动改写 DSL**（增删完整组件子树，或在安全内容区内使用标准 JSX 组件构建高表达力版面），充分发挥模板视觉语言与 Agent DSL 编排的双重优势。

---

## 执行预算与主链路

**职责边界**：`slidep template-reuse` 下属命令（`convert` / `catalog` / `prepare` / `outline` / `set-text` / `tidy`）**只负责辅助产出与预检 DSL（`.slide`）**；空白稿创建与逐页写入走与 [create-from-scratch](create-from-scratch.md) 一致的官方生成链路（`template-reuse init` → 立即打开预览 → **`slidep page`** / **`slidep generate`**），让用户实时看到页面一页一页生成出来。

```text
① 转换        代码   slidep template-reuse convert（默认 --no-shots，产出 template-catalog.md + baseline-lint.json）
② 叙事与选页  Agent  写 STORY.md（锁定总页数、实质内容与逐页来源页/改造档位 A/B/C）
③ 建稿与预览  Agent  template-reuse init → 本地 present_files
④ 首页先出    Agent  准备 P01 DSL → slidep page append（带 --theme）立即呈现封面
⑤ 小批流式写  Agent  按 3-5 页一小批：工具改槽位(A) 或 Agent 改写 DSL(B/C) → prepare 预检 → slidep generate 连续 append
⑥ 整稿核验    Agent  prepare --check-deck + 成品结构快照（from-disk）
```

先锁定工作量再动手，避免边做边扩：

- **页数先定稿**：用户指定页数时严格遵守；未指定时在选页前按 `封面 + 目录 + 结束 + 每章章节页 + 每章正文页` 算出明确页数并锁进 `STORY.md`。此后不得因素材丰富或写到一半冒出新论点而临时加页；确需增页时同步合并或删掉同量页面。
- **立即打开预览**：建空白稿后，立即调用 `present_files`。禁止等全部页面写完才打开预览。
- **3–5 页一小批**：多页连续写入统一用 `slidep generate`（同进程复用字体与引擎缓存，每页 `append` 完成即保存、预览逐页刷新），禁止在 shell 里 `for` 循环反复冷启动 `slidep page`。
- **不重复手动 lint**：`slidep page` 与 `slidep generate` 写入时已内置 lint（自动命中 `reports/baseline-lint.json` 缓存），禁止额外跑独立的 `slidep lint`。
- **先适配，再改结构**：模板已有视觉重点（高亮卡、编号、强调色）时，优先移动内容去匹配原重点，不交换卡片配色；只有原结构确实装不下或表达不了内容关系时，才增删组件或在内容区重排。
- **试错有上限**：同一页连续 2 轮修复仍未解决同一问题时，停止局部微调，改为精简文案、换来源页或调整内容分配。
- **过程汇报精简**：只在关键节点输出（转换完成、STORY 完成、首页已写入、各小批完成、交付完成），批次中间不逐页汇报。

## 目录约定

```text
<run>/
├── template/                         # ① 的产物（只读，绝不要改）
│   ├── slides/NN.slide               # 模板页 Source DSL（NN 从 01 起）
│   ├── assets/                       # 模板资源（POSIX 相对路径）
│   ├── theme.json                    # 模板主题
│   ├── template-catalog.md           # 结构化目录（角色、同构族、L1 锁定词、坐标、槽位上限、安全区与可用字体）
│   ├── template-catalog.json         # 机器可读目录（供 prepare 与整稿门禁使用）
│   └── reports/baseline-lint.json    # 模板页预计算 lint 基线缓存
├── STORY.md                          # ② 的叙事大纲（锁定总页数、实质要点、来源页与改造档位）
├── plan.json                         # ④⑤ 供 prepare 批量产出与预检 DSL 的计划文件
├── slides/NN.slide                   # ④⑤ 产出的成品页 DSL（工具生成或 Agent 编辑）
└── <filename>.pptx                   # 本地成品（按本次演示主题命名，勿用固定 deck.pptx）
```

---

## ① 转换

```bash
slidep template-reuse convert "<template.pptx>" "<run>"
```

转换仅读取模板。DSL、图片资源、主题、目录与 baseline 写入 `<run>/template/`。同一任务内假设模板不变；源文稿身份记在 `manifest.json` 的 `source` 中，不能将其作为成品目标。

SDK 未适配或损坏的页内操作同样会使该页不可选。共享对象解析失败或资源错误无法定位到具体页时，转换阻断继续使用；页面列表不能完整读取时直接报错，避免来源页编号变化。

- 默认**不渲染截图**（跳过 20–30s 渲染开销），自动产出 `template-catalog.md` 和 `reports/baseline-lint.json`。
- 转换门禁报资源缺失或语法错误时，读取报告定位损坏来源页。
- 如果 `template/` 由旧版转换且缺少 `template-catalog.md`，执行：
  ```bash
  slidep template-reuse catalog "<run>/template" --refresh-baseline-cache
  ```

---

## ② 写 STORY.md 并完成选页映射

先依据用户需求和素材建立完整叙事，再结合 `<run>/template/template-catalog.md` 锁定每页来源页与改造方式。

### 2.1 STORY 叙事原则

- **同模板重跑先复用**：本次 `<run>` 或同模板近期产物已有确认过的 `STORY.md` 和页面映射时，核对需求/页数/内容无变化则直接复用，只重做变化页。
- **章节与页数严格锁定**：用户点名的章节必须全部出现、顺序一致，每章至少 1 页正文；总页数写入「意图」后不得临时扩页。
- **先写实质内容**：每页写清听众读完应获得的具体对象、动作、依据或结论，不要只堆标签或套话；案例、对照、流程、测算必须服务该页要讲清的核心论点。
- **过程必须落到结果**：需求里的「阶段性成果 / 完成情况 / 价值 / 结论 / 下一步」等结果项，必须在正文页有可直接读到的成果表述，不能只写目标或动作，也不得只塞进 ending 页标题。
- **事实与假设分开**：事实来自用户素材或可靠来源，**模板示例数字不是事实**；自拟场景、预算和目标需明确标注「示例」或「规划假设」，不虚构已实现业绩、履历或统计数据，保持单位与口径一致。
- **不收窄需求**：具体案例用于支撑原主题而非替代原主题；资料不足时说明缺口，不把实际汇报悄悄改成规划方案。

### 2.2 读 `template-catalog.md` 并选页

一次通读 `<run>/template/template-catalog.md`，掌握角色（`cover / toc / section / content / ending`）、同构页族、L1 固定锁定词（页眉/页脚/品牌装饰默认保留勿改）、各槽位 `id`/栏号/坐标/字数上限/`[含强调run]`/表图清单、安全内容区（`safeContentRect`）以及「自定义页可用字体」。

选页规则：
1. **首尾页必须保留**：模板有可用封面/结束页时复用为首页、末页，保留视觉结构并按主题改写文案。来源页损坏时按转换步骤的替换规则处理；用户明确省略时可省略。
2. **按信息关系选页，不只看容量**：说明来源页为何适合表达步骤、对比、组成、趋势或案例；没有有效数据时换页或在内容区重排，不硬套图表。
3. **角色隔离与多样性**：正文页必须落在正文版式上，不选封面/目录/章节/结束页；同一正文来源页最多连续用 2 次（单壳正文模板不受此限）。
4. **标明改造档位（A / B / C）**：
   - `A`：原版式高度契合 → `plan.json` 批量改槽位；
   - `B`：版式接近但需微调结构（增删卡片/拆字/局部对齐与样式）→ Agent 编辑 DSL；
   - `C`：单壳空白正文、纯图无文本框封面/尾页，或模板缺少合适结构 → 保留模板外壳 + Agent 在安全内容区内用标准 JSX 组件自由编排。

### 2.3 `STORY.md` 骨架

```markdown
# STORY

## 意图
受众：…… / 核心目标：…… / 页数：N 页 / 内容边界：……
页数口径：封面 1 + 目录 1 + 结束 1 + 章节页 X + 正文页 Y

## 章节（与用户需求逐字一致、顺序一致）
1. ……
2. ……

## 模板页清单（摘自 template-catalog.md）
- 封面：`slides/01.slide` / 目录：`slides/02.slide` / 章节：`slides/04.slide` / 结束：`slides/05.slide`
- 正文版式：`slides/03.slide`（单壳正文，安全区 `left=70, top=115, width=1140, height=547`）…

## 逐页大纲
### P01 封面
- 来源页：`slides/01.slide` · 档位 A
- 内容：主标题……；副标题……

### P04 正文：业务上云整体流程
- 来源页：`slides/03.slide` · 档位 C（单壳重排：顶部 KPI 条 + 四阶段横向流程卡 + 准出标准）
- 听众收获：……
- 内容要点：……
```

---

## ③ 创建空白稿并立即打开预览

进入写页前必须完成本步。文件名先定稿且全程不变，使用可读中文主题名，勿用 `deck.pptx`。

1. 按模板原始 EMU 尺寸创建空白 PPTX（自动读取 `template/manifest.json`）：
   ```bash
   slidep template-reuse init "<run>" --out "<run>/<filename>.pptx"
   ```
2. 成功后**立即调用 `present_files`** 打开 `<run>/<filename>.pptx`，确保后续首页与每一小批写入时用户都能在预览面板中实时看到页面逐页生成。
   - 不得推迟到交付阶段，不得只在文字中说明而不实际调用。
   - 预览面向用户，Agent 不读取、不截图、不导出页面。

---

## ④ 先写首页（P01），让用户尽早看到封面

先单独准备并写入第 1 页封面，**只有第 1 页需要传 `--theme`**（主题写入一次即可）：

1. 准备 `<run>/slides/01.slide`：
   - 档位 A（带文本框封面）：写 `plan.json` 后跑 `slidep template-reuse prepare "<run>" --plan "<run>/plan.json" --only-pages 1`；
   - 档位 C（纯图无文本框封面）：复制 `template/slides/01.slide` 到 `<run>/slides/01.slide`，在安全区内用 `<Box>` + `<Text>` 叠加主副标题（登记为 `customDslFile` 后过 `prepare --only-pages 1`）。
2. 立即写入封面（`slidep page` 内置 lint 与基线比对，无需单独跑 `slidep lint`）：
   ```bash
   slidep page append "<run>/<filename>.pptx" \
     --dsl-file "<run>/slides/01.slide" \
     --project-dir "<run>/template" \
     --theme "<run>/template/theme.json"
   ```
   确认返回 `{"ok":true,"pageIndex":0,"slideCount":1}` 后再进入后续批次。

没有 `theme.json` 时省略 `--theme`。

---

## ⑤ 按 3–5 页小批次流式产出 DSL 与写入

首页落地后，剩余页面按 **3–5 页一小批**推进（如 P02–P05、P06–P09、P10–P12），每批完成即立刻写入并刷新用户预览。

### 5.1 按三档策略产出本批 DSL（工具提效 + Agent 改写）

#### 档位 A · 原版式高度契合：`plan.json` + `prepare` 批量改写

在 `<run>/plan.json` 中声明本批页面的槽位改写规则，运行 `prepare` 一次性完成复制、文本/强调/表格/图表/图片改写、字体预检、基线缓存校验与两阶段安全 auto-fit（默认开启，可用 `--no-auto-fit` 关闭；优先右侧安全扩宽，再轻度微调字号；**不写 PPTX**）：

```bash
slidep template-reuse prepare "<run>" --plan "<run>/plan.json" --only-pages 2-5
```

`plan.json` 示例（可混合 A 档槽位改写与 B/C 档 `customDslFile`）：

```json
{
  "strictResidue": false,
  "autoFit": true,
  "slides": [
    {
      "page": 2,
      "source": "slides/02.slide",
      "role": "toc",
      "edits": {
        "0001ea": "目录",
        "0001eb": "01 项目背景\n02 核心方案\n03 实测数据\n04 下一步规划"
      }
    },
    {
      "page": 4,
      "source": "slides/06.slide",
      "role": "content",
      "edits": {
        "0002a1": "核心交付效率提升",
        "0002a2": "交付周期：**缩短 35%**，发布频率提升至 **2.1 次/周**",
        "0002a3": ["质量治理：", [{"text": "线上 P1 故障归零", "emphasis": true}]],
        "0002a9": null
      },
      "tableEdits": {
        "0003bf": {
          "cells": [
            ["指标", "Q2 基线", "Q3 实绩"],
            ["需求交付周期", "14.2 天", "9.2 天"]
          ]
        }
      },
      "chartEdits": {
        "000ab7": {
          "title": "季度交付周期趋势（天）",
          "categories": ["Q1", "Q2", "Q3"],
          "series": [{"name": "平均周期", "values": [16.5, 14.2, 9.2]}]
        }
      },
      "imageEdits": {
        "0004c1": "./assets/custom-diagram.png"
      }
    },
    {
      "page": 5,
      "source": "slides/03.slide",
      "role": "content",
      "customDslFile": "slides/05.slide"
    }
  ]
}
```

- **保留同段强调 run**：目录标注 `[含强调run]` 时，冒号前缀 `"新前缀：新正文"`、`**强调片段**` 或结构化数组 `[["普通", {"text": "35%", "ref": 1}]]` 均可保留原样式；传 `null` 删除多余元素或隐藏水印。
- **改已有表/图**：优先用 `tableEdits` / `chartEdits` 同步替换表头、数据、标题、系列与类目。

#### 档位 B · 版式接近但结构需微调：Agent 直接编辑 `slides/NN.slide`

当模板页结构接近但**要点数量不同、需要增删卡片、拆字大标题字数变化、需要改段落对齐/行距/局部样式**时，不要硬塞进原槽位；先复制到 `<run>/slides/NN.slide`（或先跑一次 `prepare`/`set-text` 改好大部分文本），再由 Agent 直接编辑 `<run>/slides/NN.slide` 并在 `plan.json` 中登记 `"customDslFile": "slides/NN.slide"`：

- **先读大纲定位行号**：如需精确查单页槽位行号与分组，运行 `slidep template-reuse outline "<run>/slides/NN.slide" --project-dir "<run>/template"`，无需通读几百行背景/装饰 XML。
- **外壳与标记不动**：保留背景图、品牌 Logo、装饰条、页头页脚和第一行 `{/* template-source: slides/MM.slide */}`，不要把两页模板拼在一起（多个来源标记会报错）。
- **增删完整组件子树**：要点数量与模板不一致时，复制或删除完整组件（底板、装饰、编号、标题、描述等整组子树），赋予新 `id` 并等距重排；整组平移只改父 `<Box>`，不要手拼残缺卡片；改标签宽度时连带移动相邻正文并保持间距。
- **拆字大标题**：一框一字时按新字数增删框并等距排列。
- **段落排版与多 run 细节**：在 `txBody` 中默认保留 `rPr` 只改 `"t"`；特别留意原模板的分散/两端对齐（短文案改长易把末字挤到行末），按需调整 `algn` / `lnSpc` 或框尺寸；仅需改一句话中某一段（保留装饰符号如 `···`）时直接改对应 run。
- **优先让内容适配模板重点**：模板已高亮某张卡/编号/强调色时，优先把最需要强调的条目放到原重点上，不要交换多张卡片配色。

#### 档位 C · 单壳空白正文模板或缺少合适结构：保留外壳 + Agent 在安全内容区自由编排 DSL

面对**单壳模板（如 CSIG 仅提供带页头/页脚的空白正文壳 `slides/03.slide`）**、**纯图无文本框封面/尾页**、或模板内完全没有适合表达当前数据/流程/矩阵关系的版式时，**必须主动发挥 Agent 编写 JSX DSL 的能力**，不要把大段正文硬塞进单个文本框：

1. **保留外壳**：从最契合的模板外壳页（如 `slides/03.slide`）复制出 `<run>/slides/NN.slide`，完整保留外层 `<Slide>`、来源标记 `{/* template-source: ... */}` 及外壳装饰元素（背景、页头色条、Logo、页脚条）。
2. **按内容关系在安全区内编排高表现力组件**：
   - 严格落在 `template-catalog.md` 的 `safeContentRect` 内（并保持足够呼吸感与清晰层级），结合 [blocks.md](references/blocks.md) 与 DSL 组件规范按需选用：
     - 布局与文案：[box.md](references/dsl/box.md)（Flex/网格卡片、指标条、流程阶梯、双栏对比、路线图）、[text.md](references/dsl/text.md)；
     - 原生表格：[table.md](references/dsl/table.md)（支持 `defaultCellStyle` 与 `colSpan`/`rowSpan`，**严禁用 `<Box>` 拼表**）；
     - 原生图表与图示：[chart.md](references/dsl/chart.md)、[diagram.md](references/dsl/diagram.md)、[svg.md](references/dsl/svg.md)、[faicon.md](references/dsl/faicon.md)（`icon://` 图标）、[image.md](references/dsl/image.md)。
3. **严守模板设计语言与字体规范**：
   - **配色**：只取 `template-catalog.md` 的配色 tokens 与外壳主色/中性色阶，不引入模板外的视觉体系；
   - **文字组件铁律**：新增文字一律用 `<Text>`（或带合法 `txBody` 的模板 `<Shape>`），**严禁写无 `txBody` 的 `<Shape>文本</Shape>`**（否则会静默丢字）；
   - **字体选用**：直接选用 `template-catalog.md` 顶部的「自定义页可用字体」（或运行 `slidep tools fonts` 查看可用字族、运行 `slidep tools fonts --name "<字体名>"` 查看可用字重），**不要**照抄模板 `theme.json` 中本机未安装的字体名（如 `等线`），也不要对仅支持常规字重的字体硬写 `fontWeight: 'bold'`。
4. **统一过 `prepare` 预检**：将所有 B/C 档页面以 `"customDslFile": "slides/NN.slide"` 登记进 `plan.json` 并随本批跑 `prepare --only-pages ...`，统一享受同进程字体校验、溢出检测与基线豁免。

### 5.2 内容与视觉保真红线

- **必须替换的**：所有模板示例文字、占位符、与本主题无关的章节名；不需要的文本框整个删掉（传 `null` 或删除节点），不要留空框。
- **图表整体改写**：保留图表风格，绝不保留示例数值；数据、系列、轴、单位、标签同步更新，使图形与正文表达一致；绝不恢复模板数据后只改标签应付。
- **图片分清用途**：品牌与装饰图保留；不相关的业务内容图可在原图片槽替换为相关素材并延续裁切样式；品类或场景示意图不得冒充项目实物、客户或团队证据。
- **装不下时的处理顺序**：先精简措辞或换来源页 → 其次安全扩宽或调整文本框尺寸 → 最后才缩小字号（不小于模板正文字号的 80%）。
- **禁止通过回退模板原文过检**：`prepare` 返回 `failedPages` 时，只修报错页对应的 `#id` 或结构后加 `--only-pages` 重跑，通过后再写入 PPTX。

### 5.3 流式写入 PPTX（`slidep generate` 小批 / `slidep page` 单页）

- **3–5 页小批次写入**（推荐：同进程复用字体与引擎缓存，每页 `append` 完成即保存、用户预览逐页刷出）：
  编写简短的 `<run>/batch.mjs` 并执行 `slidep generate "<run>/batch.mjs"`：
  ```js
  export default async ({ slidep, fs }) => {
    const deck = await slidep.open('<run>/<filename>.pptx', {
      projectDir: '<run>/template',
    });
    const files = ['02.slide', '03.slide', '04.slide', '05.slide'];
    for (const name of files) {
      const { pageIndex, slideCount } = await deck.page.append({
        dslFile: `<run>/slides/${name}`,
      });
      fs.appendFileSync('<run>/write-progress.jsonl', JSON.stringify({ name, pageIndex, slideCount }) + '\n');
    }
    return { written: files.length };
  };
  ```
- **单页追加或定向回改**：直接调用 `slidep page`（内置 lint，无需单独跑 `slidep lint`）：
  ```bash
  # 单页追加
  slidep page append "<run>/<filename>.pptx" --dsl-file "<run>/slides/06.slide" --project-dir "<run>/template"

  # 按返回的 0-based pageIndex 原地替换修复页（0 <= pageIndex < 当前页数）
  slidep page replace "<run>/<filename>.pptx" --page-index 3 --dsl-file "<run>/slides/04.slide" --project-dir "<run>/template"
  ```

- **顺序追加与索引铁律**：
  - 建稿阶段全部使用 `append` 靠写入顺序自然得到页序，不传 `--page-index`；回改已有页才用 `replace`（`0..slideCount-1`），插页用 `insert-before`（`0..slideCount`）。
  - 每批写完核对回执 `slideCount`：必须等于当前已写入总页数；若某页被内置 lint 拦截，修复该页 DSL 后**仅续写未写入页**，严禁重跑已写入页导致重复追加。
- **关于 `--visual`**：标准模板复用页版式已固定，**默认不带 `--visual`**（避免冗余 VLM 耗时与误报）；仅在 C 档单壳大幅自建内容区的正文页按需使用（封面/目录/章节/结束页禁止带 `--visual`）。

---

## ⑥ 整稿核验与交付（零截图）

全部批次写完后：

1. 执行一次整稿一致性复核（检查首尾页角色、连续复用、最小字号与模板残留，不改 PPTX）：
   ```bash
   slidep template-reuse prepare "<run>" --plan "<run>/plan.json" --check-deck
   ```
2. 核对最后一次 `page` / `generate` 回执的 `slideCount` 与 `STORY.md` 锁定总页数一致。需要二次确认磁盘页面文本/结构（例如验证 C 档自定义页是否真实落字）时，仅允许用：
   ```bash
   slidep script snapshot --file-path "<run>/<filename>.pptx" --from-disk
   ```
   （纯文本结构树，严禁截图或读图。）
3. 交付 `<run>/<filename>.pptx`，并说明来源页替换或未完成部分。切勿修改 `<run>/template/` 下的只读文件。

---

## 常见问题

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 写入返回 `resource-load` 失败 | 漏了 `--project-dir "<run>/template"` | 补上 `--project-dir` 后重写该页 |
| 颜色与原模板不一致 | 第 1 页 `page append` 漏了 `--theme` | 新建重来，或给第 1 页 `replace` 补 `--theme` |
| `font-unavailable` / `No exact usable face` | 自定义页照抄了未安装的模板字体（如 `等线`）或不存在的字重 | 改用 `template-catalog.md` 顶部「自定义页可用字体」或 `slidep tools fonts` 清单 |
| 自定义页落盘后文本为空 | 写了无 `txBody` 的 `<Shape>文本</Shape>` | 改用 `<Box>` + `<Text>` 后 `page replace` |
| `template-text-residue` warning | 文本框文字与模板来源页完全相同 | 核对是否为刻意保留的品牌/页脚/固定序号；若是漏改占位词则必须修改 |
| `template/slides/` 中 `txBody` 是单行长 JSON | 模板包由旧版本转换 | 运行 `slidep template-reuse tidy "<run>/template/slides"` |
