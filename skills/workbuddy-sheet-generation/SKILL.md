---
name: workbuddy-sheet-generation
description: 生成一份全新的 Excel/xlsx 工作簿。触发条件是**意图为"生成新表"**——用户明确请求 "创建/生成/新建/做一份/from scratch" 一…
hidden: true
source: workbuddy-merge
---

# Excel 生成链路 (workbuddy-sheet-generation)

本 skill 采用 **spec + 引擎构建** 范式：主代理读取设计准则与范式后，按 `references/build_spec.md` 写一份声明式建表 spec（`spec.mjs`），由 `scripts/buildxlsx.mjs` 驱动本机 editor_sdk 一次性生成整份 xlsx——公式由引擎真实计算并带缓存值，错误公式会被门禁打回，AIGC 合规标识自动写入，产出本地 xlsx 文件。构建这一步由你直接完成、不委派子代理；spec 表达不了的部分（如透视表），构建成功后按 Step 5 的**精修**交给能做的工具 / skill 在产物上补齐。

---

## 适用范围与拒绝条件

**进入方式**：本 skill 不在模型的可用 skill 清单中，由 `workbuddy-sheetagent` 入口在选定「生成新结构的表」时按名转入——
内容不依赖已有表格时直接转入；要从已有表格得出时，在 `sheet-agent` 给出分析结果后转入。
如果你没有经过 `workbuddy-sheetagent` 就来到这里，且用户带了源表，建议先回到 `workbuddy-sheetagent` 判断路径。

**适用**（进入本 skill 的前提是**意图为"生成一份新工作簿"**）：

- 用户表达明确的"创建/生成/新建/做一份/from scratch"等**生成**意图
- 目标产出是**一份新的 xlsx 工作簿**（不修改任何已有源文件）
- 三类输入均可作为内容依据：
  - 纯文字需求（无附件）
  - 入口传入的 `<素材目录>`：按任务取好的素材数据（本地文件、在线文档、链接等），清单见其中的 `index.md`
  - **`workbuddy-sheetagent` 两步流程转入**：源表已由 `sheet-agent` 读取并分析，上下文里已有分析结果，以此作为内容依据，绝不写回源文件
- 支持将参考素材用于从零生成本地工作簿

**不适用**（命中任一项即退出，由 `workbuddy-sheetagent` 入口 重新分派）：

- **带源表的整理 / 汇总 / 分析，且上下文里还没有 `sheet-agent` 的分析结果**——用户给了源 xlsx / xls / csv / tsv，要求「整理成一份新表」「汇总成新表」或做分析 / 透视 / 清洗。核心动作是先读懂数据，**不要自行进入本 skill**：先走 `workbuddy-sheetagent`，由 `sheet-agent` 读取分析。
  **放行条件**：对话里已经有 `sheet-agent` 返回的分析结果时，本条**不适用**——这是 `workbuddy-sheetagent` 两步流程的第 2 步，直接进入本 skill，以该分析结果为内容依据落盘；不要因为用户消息里仍带着源表就退出，也不要再回 `workbuddy-sheetagent`。
- **编辑意图**——用户实际是要**编辑 / 分析 / 透视 / 清洗**源 xlsx / xls / csv / tsv 本身（应走 sheetagent 或本地编辑链路）。判定信号：
  - 措辞指向"改这个表"而非"另出一份新表"（"改这份表 / 修一下 / 补个公式 / 加一列 / 排序 / 筛选 / 合并 / 格式 / 透视 / 数据分析 / 清洗"）
  - 对源文件本身做变更、比对、审阅、修复
- **非表格产出**——用户要求生成 docx / pptx / md 等非表格

---



## 执行流程（5 步）

### Step 1: Reasoning & Naming

从已有信息推断标题与路径；必要信息缺失或存在关键歧义时，按 `workbuddy-sheetagent` §0.2 处理。

从用户需求推断两样即可：**展示标题**与**落盘位置**。

- **推断标题**：从用户原话 / 附件名取一个简洁标题；用户明确指定的名字优先，实在无线索用 `workbook_<YYYYMMDD_HHMMSS>`。用户指定的是目录（"放到/放在/保存到"或目录路径）时只取作落盘目录，标题仍独立推断；只有显式文件名路径才拆 dirname/basename，并从 basename 去掉 `.xlsx`（避免 `Q1.xlsx.xlsx`、避免把整条路径当标题）。
- **`<sanitized_title>`**（文件系统用）：对**推断标题**（未截断）做 sanitize——删 `\ / : * ? " < > |`、trim 首尾空格、中间空格转 `_`、≤ 50 字符；只用于文件名 / 目录名，不碰路径分隔符。
- **`<title>`**（展示用）：即推断标题原样；本平台标题由文件名承载（引擎不写 OOXML 文档属性标题），交付话术中直接使用。

产出本地 xlsx，纸面算出（写进脚本的必须是绝对路径）：

- **落盘目录**：用上面从文件名 / 路径拆出的目录；无则默认 cwd。`~` 先展开成绝对路径。
- `<output_xlsx>` = `<落盘目录>/<sanitized_title>.xlsx`（最终交付物）；**已存在则加 `_<YYYYMMDD_HHMMSS>`，不覆盖、不询问**。
- `<work_dir>` = 同目录下的 `.<output_xlsx 的 stem>.ref/`（基名与 `<output_xlsx>` 一致：撞名带了时间戳时同步带上，二者始终配对；存 spec.mjs）。

> Step 1 只做纸面计算；工作目录在 Step 2 创建，其余文件按后续步骤生成。

### Step 2: 汇总内容依据

先建工作目录（本 skill 落盘的根，Step 4 的 `spec.mjs` 在其下）：`mkdir -p "<work_dir>"`。

再判断有无内容参考素材，按来源分流（**无参考 → 直接进 Step 3**）：

| 来源（如何识别） | 动作 |
|---|---|
| 入口传入的 `<素材目录>`（本地文件、在线文档、链接等素材的数据） | 先读 `index.md` 了解有哪些数据文件、各自来源，再按需读取。信息缺失时按 `workbuddy-sheetagent` §0.2 判断是否需要入口补取 |
| 消息里有本地 pdf / docx / pptx / 图片 / 压缩包或在线文档参考，但上下文里没有 `<素材目录>` | 回到 `workbuddy-sheetagent` 入口按「素材」一节准备好再继续，不要自己读原件抄数 |
| 上下文里已有 `sheet-agent` 对源表的分析结果（由 `workbuddy-sheetagent` 两步流程转入） | **直接以该分析结果作为内容依据，不再重复读取源表**（避免二次读取与口径不一致）。数值、行数、口径以子代理返回为准；**严禁**打开源文件写回、也不得在 Step 4 里把源路径当 `<output_xlsx>` |
| 本地 xlsx/xls/csv/tsv，且上下文里**没有**分析结果 | 属路由异常（带源表的请求应先经 `workbuddy-sheetagent`）：回到 `workbuddy-sheetagent` 走两步流程，由 `sheet-agent` 读取分析；**严禁**写回源文件 |

多个参考 → 逐个处理。

完成后进入 Step 3（参考内容在 Step 3 纳入原型判断）；写脚本时按需回看素材取具体数据。

### Step 3: 读设计准则与范式（动笔前必读）

> ⛔ **硬性规则——写建表产物（脚本或 spec）之前，必须先 Read `${CODEBUDDY_PLUGIN_ROOT}/skills/workbuddy-sheet-generation/references/schema_principle.md`，无例外。** 不读准则就动笔 = 任务失败。

按序读取，读完即据此直接写 Step 4 的建表代码（不另写设计文档）：

1. **Read `schema_principle.md`**——建表所有设计决策（sheet 结构、列、公式、样式、条件格式、数据策略）以它为准；用户明确要求与之冲突时，以用户要求为准。
2. **识别场景原型**——有参考素材时先纳入其内容（先 Read `<素材目录>/index.md` 及相关数据文件），据**用户意图 + 参考内容**按其 §1 判定原型。
3. **按 `schema_principle.md §1`「范式文件」列直接 Read `${CODEBUDDY_PLUGIN_ROOT}/skills/workbuddy-sheet-generation/references/design_patterns/<范式文件>`，无需预先枚举目录**（组合场景读多个再融合；标"—用通用准则"或未命中则跳过，直接用通用准则）。pattern 是**可改编蓝图**、按需调整不僵化套用，且**只给场景布局/字段增益、绝不复制 `schema_principle` 的具体数值**；防错（公式坐标、布局锚点、空值/除零保护）仍以 `schema_principle` 为准。
4. **划分构建与精修**——对照 `build_spec.md` 把整份设计拆成两部分：
   - **构建**（Step 4 的 spec 一次建好，尽可能多做）：spec 能表达的一切——结构、数据、公式、样式、合并、条件格式、数据验证、冻结、筛选、列宽行高、图表。
   - **精修清单**（Step 5 在产物上补）：设计需要、但 spec 没有写口的部分（如透视表、批注），逐项写明类型、所在 sheet、数据源区域、放置位置与目的（透视表另写行 / 列分组、值字段与汇总方式）。spec 在这些位置留出空白区域，不写内容或样式。
   不要为了能进 spec 把设计降级成近似方案（如用户要透视表却只给 SUMIFS 区块）。清单为空时 Step 5 跳过精修。

### Step 4: 编写 spec 并用引擎构建

**先 Read `${CODEBUDDY_PLUGIN_ROOT}/skills/workbuddy-sheet-generation/references/build_spec.md`**（spec 的完整写法），再综合设计准则、pattern 与用户需求，用 Write 把 spec 写入 `<work_dir>/spec.mjs`（工作目录已在 Step 2 建好）。spec 是声明式的 JS 模块：结构、样式、公式、图表全部按 build_spec.md 的格式写；大量示例数据用 JS 循环生成，不逐字罗列。设计细节遵循 `schema_principle` 与命中 pattern、此处不复述；写 spec 时落实以下几条最易漏的规则：

- **素材里的数据由 `spec.mjs` 从 `<素材目录>` 的数据文件读入，不要抄进 spec**：spec 是普通 ESM 模块，用 `readFileSync`（`node:fs`）读 JSON / CSV 后在模块里解析成 rows；数字按 `index.md` 注明的写法换算（欧洲格式 `1.234,56` 与 `1,234.56` 不能用同一种去逗号；负数括号 `(1,234.00)` 转成负数；币种符号去掉、改用 `format` 表达），仍换算不了的值保留原文、不要猜，并在交付回复里列出。`index.md` 写有样式要点时按其应用。手抄成字面量的数组一处错位就整行串列，后续修正也只能整段重写。
- **公式**写在 `{ f: "=SUM(...)" }` 里，由引擎真实计算，**不在 JS 里算好再写死**；**写除法 / 比率公式时，当场带上分母空值和 0 值保护（§4.1）**，否则门禁会以 `#DIV/0!` 打回。
- **复杂表先定坐标锚点**（标题 / 表头 / 数据 / 合计的真实行号），公式坐标、填充范围、条件格式范围都由锚点推导，不套用默认第 2 行（§2.3）。
- 引擎不写 OOXML 文档属性标题（`docProps/core.xml` 的 title）——`<title>` 由文件名承载，无需也无法另写。

**构建**（Bash，一条命令完成建簿+写值+公式门禁+AIGC 合规标识+保存）：

```bash
node "${CODEBUDDY_PLUGIN_ROOT}/skills/workbuddy-sheet-generation/scripts/buildxlsx.mjs" \
  "<work_dir>/spec.mjs" "<output_xlsx>"
```

- exit=0 且 stdout 为 `{"status":"success",...}` → 产物已是带公式缓存值、零公式错误、含 AIGC 标识的成品，进入 Step 5。
- exit≠0 → 读 stderr：spec 校验错误按指出的字段修；公式门禁会列出每个错误单元格的坐标与公式原文，**回 spec.mjs 修公式后用同一命令重跑**（失败不留产物，原路径可直接复用）；"连不上本机 editor_sdk / editor_sdk 过旧" 说明运行环境的引擎异常或版本不含自定义属性 API，如实告知用户，不要降级到手搓文件。

### Step 5: 校验与交付

在机器校验之外，核对产物的命名、结构、内容与计算逻辑是否符合用户要求（结构原则见 `schema_principle.md` §2.1）。批量数据优先用脚本汇总核验，避免逐格人工计数；发现差异时定向修复。交付只声称已有证据支持的结果，明确未完成或无法验证的部分。校验与精修遵循 `workbuddy-sheetagent` §0.1 的引擎通道约束，不重复已完成的同项全簿验证。

**本平台：门禁与合规标识已在构建内完成；精修清单非空时先精修，再交付**。

Step 4 的 `buildxlsx.mjs` 成功（exit=0）即表示：所有公式已由引擎算出缓存值且无错误值、AIGC 隐式标识（GB 45438-2025）已写入、文件已落盘到 `<output_xlsx>`。**失败（exit≠0）的产物不存在或不完整，禁止交付**——按 stderr 修 spec 后重跑 Step 4。

**精修**（Step 3 的精修清单非空时）：构建产物已是合格的底稿，精修是在它上面补齐 spec 做不到的部分，不是重建。

- 回到 `workbuddy-sheetagent` 的委派契约（§3），把 `<output_xlsx>` 当作「改已有表格」委派 `sheet-agent`：文件定位传 `<output_xlsx>` 的绝对路径并注明「这是刚生成的文件」，期望返回里逐项写明精修清单要补的对象（写**要什么结果**，不写怎么做、用哪个工具），并要求逐项回报完成与否。
- 清单里有 `sheet-agent` 范围外、但已加载的其他 skill / 工具能做的项，交给那个 skill / 工具。
- 精修失败或做不到的项**如实告知用户**，不要静默换成近似方案；也不要为此重跑 Step 4 覆盖已交付的文件。

**交付**：

```
已为您生成 <output_xlsx>，包含 <N> 个工作表：<sheet_names>。
```

有精修时，按 `sheet-agent` 的回报补一句已补齐的对象；没能补上的项写明原因。

---

## 错误处理

| 场景 | 处理 |
|---|---|
| `buildxlsx.mjs` exit≠0：spec 校验失败 | 报错会指出具体字段与位置；「不支持的字段」= spec 没有这个写口，把它从 spec 移到精修清单（Step 3④），构建后由 Step 5 精修补齐；改 `spec.mjs` 后重跑 |
| 精修时 `sheet-agent` 回报某项做不到 | 交付时如实说明该项未补及原因；不得静默换成近似方案，不得重跑 Step 4 覆盖产物 |
| `buildxlsx.mjs` exit≠0：公式门禁 | 报错列出每个错误单元格的子表/坐标/错误值/公式原文，回 spec 修公式（补空值/除零保护、修坐标/引用）后重跑；同一 spec 至多重试 2 次定向修复，仍不过则停下向用户说明具体错误 |
| `buildxlsx.mjs` exit≠0：连不上引擎 / 引擎过旧 | 本机 editor_sdk 未运行或版本不含自定义属性 API（写不了 AIGC 合规标识）→ **不得交付**，告知用户升级/修复腾讯文档 AI 引擎后重试；不得降级为手写文件绕过门禁 |
| `buildxlsx.mjs` exit≠0：目标文件已存在 | 驱动器不覆盖已有文件：按 Step 1 给 `<output_xlsx>` 加 `_<YYYYMMDD_HHMMSS>` 另起名后重跑，不要删掉已有文件 |
| `buildxlsx.mjs` exit≠0：公式超时未算出 | 用 `--calc-timeout` 调大预算重跑一次，仍超时则向用户说明 |
