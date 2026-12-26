# Pi 架构对标调研 · 计划书（v1.2）

> 制定：2026-11-24　｜　最后修订：2026-11-24（第 4 轮：与 29 包报告交叉核对后的更正）
> 调研对象：`Pi`（`github.com/badlogic/pi-mono`，现 `@earendil-works/*`，根 `package.json` 0.0.3）
> 对比对象：`D:\小鱼Agent`（HEAD `b13648c`，工作区有其它会话未提交改动）
> 输入材料：`C:\Users\35453\Downloads\pi-architecture.md`（他人通读源码的报告）
> 姊妹文档：`docs/DeepSeek-Harness对标调研计划书.md`（v1.7，dsh 对标）、`docs/DSH机制补遗与交叉核对.md`（29 包补遗，**v1.2 的两处更正来自它**）

---

## 维护规则

> **每发现一次问题，就重审一遍本计划书**：核对诊断是否写错、验收是否可执行、边界清单是否漏项、下一轮任务是否还成立，审完写回本文件再继续动手。
>
> 同一条规矩在 dsh 那份计划书上跑过 6 轮、抓出 12 处错。这份一样跑。

---

## 修订记录

| 轮 | 抓出的问题 | 改动 |
|---|---|---|
| 1 | **引用的 4 处行号全错**（`llm.mjs:1107-1116` 实为 `1102-1110`；`1089-1092` 实为 `1086-1088`；`1042-1064` 实为 `1045-1059`；`1035-1041` 实为 `1035-1040`） | 全部按 `sed -n` 实测行号改正 |
| 2 | **回归清单里 4 个脚本根本不存在**（`check-tool-protocol` / `check-ui-three-fixes` / `check-hub-by-file` / `check-readonly-command-detect`），凭记忆写的 | 全部换成 `ls scripts/` 能看见的真脚本；教训写进 §11 |
| 3 | ①token 数字两版不一致（38836/13k–16k vs 38820/19.6k），因为粗估除数变了却没统一口径；②`tools.length = 90` 与早前记的 44 冲突，没交代；③「按条判比 Pi 更准」这个推理有个**隐性前提**没写下来 | ①统一成「**16k±3k 量级**」并说明口径；②补「唯一名 90、无重名」实测；③补「一旦加了 salvage 解析器，该推理立刻失效」的警告 |
| **4** | **①X-6「整轮工具输出预算闸」已失效**（`TOOL_OUT_TURN_BUDGET` 从 120000 改成 **0**，主人今天要求关掉，`squeezeToolContent` 已成死代码）；**②P1-2 错了一半**：小鱼**已经有**「压缩后提示看过哪些文件」（`read-track.mjs` + `compress.mjs:1472`），只是没记「写过的」 | ①X-6 划掉并注明「两边都没这道闸了，扯平」；②P1-2 从「加文件清单 40 行」缩小成「给已有账本加 `mode` 字段 15 行」，验收脚本改名 `check-write-track.mjs` |

---

## 0. 先说清这份材料的可信度（别当成源码读）

pi-architecture.md 自称「不是网上评测文章的转述，而是实际拉取并阅读源码后整理的架构分析」。**但它是二手的**：写它的人读了源码，我没读。

所以证据等级必须分层，不能一锅端：

| 等级 | 含义 | 本次覆盖 |
|---|---|---|
| **A** | 我自己拉了源码、逐行核对 | `agent-loop.ts` 的截断防护 / 双层循环 / 并行保序（3 条，见 §3.1） |
| **B** | 文档给了文件名+函数名，且与我核实过的部分风格一致，可信但未复核 | 大部分架构描述 |
| **C** | 文档自己标了「需核实」 | `packages/chord`（1054 文件）、`apps/*`、部分 docs |
| **D** | 文档没写、我按常识推的 | 明确标 D，不进结论 |

**我实际做了什么核实**：拉 `raw.githubusercontent.com/badlogic/pi-mono/main/packages/agent/src/agent-loop.ts`，核对三处关键代码 —— 全部与文档描述一致，原文引在 §3.1。**这说明这份文档至少在 `agent-loop.ts` 上是诚实的**，可以当 B 级材料用。

**我没核实的**：`session-manager.ts`（文档说约 65KB）、`extensions/types.ts`（2358 行）、`compaction.ts`（35KB）、`skills.ts`、`packages/ai`。凡涉及这些的结论，本文只写「文档声称」，不写「事实」。

---

## 1. 一句话结论

> **Pi 的「极简」不是小鱼缺的东西，而是小鱼主动放弃的东西 —— 而且小鱼在几个关键点上比 Pi 走得更远。**
>
> 90 个工具的小鱼去抄 4 个工具的 Pi，是本末倒置。
> **真正该抄的只有 5 个零件**，其中最硬的一条是：**Pi 会把「可能被截断的工具调用」整批判失败并明说原因，小鱼现在是直接拿去执行。**
>
> 另外：**Pi 官方文档明确说「不做内置权限系统」** —— 这给主人 P0-1 那个「要不要恢复 run_command 审批」的判断，提供了一个第三方的、有分量的参照（见 §6 P0 引子）。

---

## 2. Pi 是什么（三句话）

1. **单 agent、终端优先、编码场景的 harness**。不是 Inflection 的 Pi 聊天助手，也不是 LangGraph 那类多 agent 编排框架。
2. **壳子极薄**：默认 4 个工具（`read`/`bash`/`edit`/`write`），系统提示词 preamble 一句，无子 agent、无 plan mode、无权限弹窗、无长期记忆。
3. **可塑性极强**：32 个生命周期钩子、工具/模型/提示词/UI 全可替换、TypeScript 扩展 jiti 热加载（无构建步骤）。

它的哲学赌注（文档原话）：

> 上下文窗口才是真正的瓶颈；厚重的框架开销是给弱模型打的补丁，对 RL 训练过的前沿模型反而有害。

**这句要记住** —— 它决定了小鱼哪些东西「不该学」，也决定了哪些「必须学」。

---

## 3. 逐项深挖：Pi 的做法 vs 小鱼的做法

### 3.1 双层循环与截断防护（**本次唯一亲手核实 PI 源码的一节**）

**Pi 的真实代码**（我拉取核对，`packages/agent/src/agent-loop.ts`）：

```ts
// Check for tool calls
const toolCalls = message.content.filter((c) => c.type === "toolCall");
hasMoreToolCalls = false;
if (toolCalls.length > 0) {
  // A "length" stop means the output was cut off by the token limit, so
  // every tool call in the message may carry truncated arguments. Fail
  // them all instead of executing potentially borked calls.
  const executedToolBatch = message.stopReason === "length"
    ? await failToolCallsFromTruncatedMessage(toolCalls, emit)
    : await executeToolCalls(currentContext, message, config, signal, emit);
  ...
}
```

`failToolCallsFromTruncatedMessage` 的注释写得很直白（原文）：

> Streamed tool-call arguments are finalized with a best-effort JSON salvage parser, so a truncated message can yield tool calls whose arguments parse and validate but are silently incomplete. None of them are safe to execute; report each as an error so the model can re-issue them.

**双层循环**（原文结构）：

```ts
while (true) {                                   // 外层：follow-up 与显式续跑
  let hasMoreToolCalls = true;
  while (hasMoreToolCalls || pendingMessages.length > 0) {   // 内层：工具调用 + steering
    // prepareNextTurn → prepareRequest → streamAssistantResponse
    // → 执行工具 → finishTurn 决策 → 重新捞 steering
  }
  const followUpMessages = (await config.getFollowUpMessages?.()) || [];
  if (followUpMessages.length > 0) { pendingMessages = followUpMessages; continue; }
  if (explicitContinuation) { explicitContinuation = false; continue; }
  break;
}
```

**并行保序**（原文）：`finalizedCalls.push(...)` 按原始 `toolCalls` 顺序占位 → `Promise.all(...)` 按输入顺序返回 → 最终 `for (const finalized of orderedFinalizedCalls)` 按序 emit 并 push。**顺序确定，不靠运气。**

#### 小鱼这边对应的是什么

| 维度 | Pi | 小鱼 | 判断 |
|---|---|---|---|
| 插话（干活时用户再说话） | `steering` 队列（本轮工具跑完、下次 LLM 调用前注入）+ `follow-up`（要停时拉回来） | `src/inbox.mjs` `steer()`（注释写明「照 dsh 的 steering」），且前端有 `_steer` / `_steerAt` 把插话**画在「我说到哪儿」的位置** | **小鱼更强**（Pi 只有队列语义，没有位置化渲染） |
| 并行保序 | `Promise.all` + 占位数组 | `createCallAccumulator` + `appendToolResult` 按模型发出顺序回写 | **一样好** |
| 调度粒度 | `executionMode: "sequential" \| "parallel"`，**二值** | `harness/tool-spec.mjs` 的 `classifyCall` + `groupLayers` **依赖图分层** | **小鱼更强**（二值 vs 图） |
| **截断工具调用** | `stopReason === "length"` → **整批判失败 + 回写错误结果，让模型重发** | **没有任何对应拦截**（见 §3.2） | 🔴 **小鱼真缺** |

---

### 3.2 🔴 挖出来的真问题：小鱼会把「可能截断的工具调用」拿去执行

这不是我猜的，是三条代码路径拼出来的。

#### 路径一：断流时无条件交出半截参数

`src/llm.mjs:1102-1110`（流被掐断的 catch 分支）：

```js
// 流被掐断了。把已经攒好的 tool_calls 先交出去，别让这一轮白跑；
if (acc.size) {
  try {
    const _t2 = _xmlGuard.flush();
    if (_t2) yield { type: 'text', text: _t2 };
    yield { type: 'tool_calls', toolCalls: [...acc.values()].filter((t) => t.name) };
    acc.clear();
  } catch {}
}
```

`acc` 里装的是**流式拼起来的 arguments 字符串**（`src/llm.mjs:1035-1040` 逐帧 `cur.arguments += tc.function.arguments`）。流断在半个 JSON 里，交出去的 `arguments` 就是半截。**这里没有任何完整性判断。**

#### 路径二：XML 兜底解析不看截断信号

`src/llm.mjs:1086-1088`：

```js
let _xc = [];
if (!acc.size && (_xmlGuard.hit || /<(?:tool_call|invoke|run_command)\b/i.test(_xmlAcc))) {
  _xc = parseXmlToolCalls(_xmlAcc, _toolNames);
  if (_xc.length) yield { type: 'tool_calls', toolCalls: _xc };
}
```

模型写到一半被掐（`<tool_call name="write_file">` 后面参数没写完），`_xmlAcc` 里就是个残缺块 —— **照样尝试解析，能解析出来就执行**。

#### 路径三：`length` 与 `tool_calls` 可以同时为真

`src/llm.mjs:1045-1059`：`finish` 是逐帧覆盖的变量。

```js
if (finish === 'tool_calls' && acc.size) { ... yield { type: 'tool_calls', toolCalls: [...] }; acc.clear(); }
...
if (finish === 'length') yield { type: 'truncated' };
```

网关先发一帧 `finish_reason: 'tool_calls'`（交出一批调用），再发一帧 `finish_reason: 'length'`（发截断信号）→ agent 侧手上**既有 `toolCalls` 又有 `_truncated = true`**。

而 `src/agent.mjs:1804` 的续写条件是：

```js
if (_truncated && String(text).trim() && !(toolCalls && toolCalls.length)) {
```

`!(toolCalls && toolCalls.length)` —— **有工具调用就跳过续写，直接往下走执行**。也就是说：被标记为「被截断了」的那条消息里的工具调用，**照常执行**。

#### 为什么 Pi 把这事当回事

Pi 的注释点破了根因：流式 tool-call 参数用了「尽力 salvage 的 JSON 修复解析器」，所以**被截断的消息可能产出"看起来能解析、实际不完整"的参数**。

小鱼这边的情况**比 Pi 描述的更该警惕**，原因有两个：

1. 小鱼**没有** salvage 解析器（`grep salvage|repairJson|partialJson src/` 为空），所以畸形 JSON 会 parse 失败 —— 这一层反而更安全；
2. **但**没有任何「参数完整性校验」（Pi 有 `validateToolArguments` 走 schema 校验，小鱼的工具执行层是直接吃参数）。**一个语法合法但语义半截的参数，小鱼认不出来。**典型受害场景：`write_file` 的 `content` 被截在半句、`run_command` 的 `command` 被截成半条命令。

#### 老实说清楚：这条还没实测

上面三条路径是**读代码读出来的**，我没跑过真实截断场景。所以：

- 代码路径存在 = **A 级事实**
- 「线上真的踩过」= **未验证**，不能这么说
- 定级为 **P1，先写探测脚本复现，复现了再改**

**复现方法**（写进 `scripts/check-truncated-toolcall.mjs`）：
1. 造假 SSE 流：先给完整 `tool_calls` 帧，再给 `finish_reason: 'length'` 帧，然后断开；
2. 断言：agent 是否执行了那批工具；
3. 再造假流：`arguments` 只给半个 JSON 字符串就断，断言工具是否被调用、参数长什么样。

---

### 3.3 工具数量：90 vs 4（**本次实测的硬数字**）

Pi 的官方立场（README 原文）：

> Pi ships with powerful defaults but skips features like sub-agents and plan mode.

默认只激活 4 个：`read`、`bash`、`edit`、`write`（全部 8 个是 `read|bash|powershell|edit|write|grep|find|ls`，其余需显式启用）。

**我实测了小鱼这边**（新增 `scripts/schema-size.mjs`，直接 import 现场模块量的，可复现）：

| 项 | 工具数 | 字符 | 粗估 token |
|---|---|---|---|
| 全量（`toolSchemas`） | **90**（**唯一名 90，无重名**） | **38820** | ≈ 19.6k |
| 功能面板全开（`enabledToolSchemas('')`） | 90 | 38820 | ≈ 19.6k |
| **实际发请求的那份**（`toolSchemasForRequest('')`，含存根化） | 90 | **32880** | **≈ 16.2k** |

> token 粗估口径：CJK 1 字 ≈ 1 token，ASCII 3.5 字 ≈ 1 token。**这是估算不是真分词** —— 换个除数（比如 ASCII 按 4 字）得 15k 出头。**所以正确的说法是「16k ± 3k 量级」，别报成精确值。**

**顺带量到一个对成本很要紧的事实**：连续两次独立进程 import，`JSON.stringify(toolSchemas)` 都是 38820 字符、sha1 都是 `5397761a…` —— **工具 schema 是完全确定的**。

这件事的意义在 §3.9：DeepSeek 按前缀命中计价，**这段 16k token 的 schema 是一个永远不变的前缀，理论上每轮都该命中**。要是哪天它命不中，问题一定不在工具定义，在别的前缀段（system / context）。

**这个数字意味着什么**：小鱼**每一次请求**都要为工具定义付 16k token 量级的固定开销。Pi 付的是 1k–2k 量级。

但**别急着下结论说小鱼错了**，因为：

1. **DeepSeek 的上下文缓存按前缀命中计价**，这段 schema 每轮一模一样，是完美的缓存前缀 —— 实际计费远低于名义值。小鱼已经在统计 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`（`src/agent.mjs:3102-3124`、`src/rates.mjs:223-239`），**说明这事已经有可见度**。
2. **小鱼已经有 deferral**（`src/tools.mjs:3504-3528` `toolSchemasForRequest` + `applyDeferral` + `expand_tools`）：长尾工具收成「名字 + 一句话 + 空参数」的存根，参数说明等 `expand_tools` 展开后才给。**这正是 Pi `exposure: deferred` 的可运行实现** —— Pi 只有声明字段，小鱼有跑起来的机制。

所以这一节的结论是：

- 🔴 **问题是真的**：16k±3k token/请求的工具开销，值得量、值得压；
- ✅ **但不是「抄 Pi 变极简」**：小鱼是产品，90 个工具是主人的能力面。正确做法是**把 deferral 的覆盖面和阈值调好 + 把缓存命中率做成指标**，不是砍工具。
- ⬜ **下一件事**：把「工具 schema 占总 prompt 的比例」和「缓存命中率」一起做成看板。**光有数字，没有对照，改不动。**

---

### 3.4 消息模型：显式富类型 vs 隐式挂字段

Pi 的做法（文档 + 我的核实）：

- `AgentMessage = Message | CustomAgentMessages[...]` —— 标准消息 + **显式声明**的自定义消息；
- `defaultConvertToLlm()` **只过滤出 `system|user|assistant|toolResult` 四类**，自定义消息默认丢弃；
- 文件头注释（原文）：`Agent loop that works with AgentMessage throughout. Transforms to Message[] only at the LLM call boundary.`

**一句话：一个显式的转换边界，UI/状态消息永远污染不了模型上下文。**

小鱼的做法：在 `messages[]` 上**挂私有字段**，靠各处 `filter` 剥：

| 字段 | 用途 | 在哪里剥 |
|---|---|---|
| `context: true` | 运行时上下文的 user 副本 | `agent.mjs:784-795` |
| `_internal: true` | 一次性内部指令（如"接着往下写"） | `llm.mjs` WIRE_KEYS 白名单（`:405`） |
| `_dropRetryHint` | 别沉淀进历史 | 各处 |
| `_steer` / `_steerAt` | 插话及其位置 | 前端 `server.mjs:857` |
| `_sysNote` | 系统提示条 | 前端 |
| `_whale` / `_whaleSide` | 群聊插话 | `server.mjs:928-941` |

`llm.mjs:405` 的白名单是最后一道闸：

```js
const WIRE_KEYS = ['role', 'content', 'name', 'tool_calls', 'tool_call_id', 'reasoning_content'];
```

**这个设计不是"错"，它是"够用"** —— 白名单兜底确实挡住了脏字段上线。但代价写在 `agent.mjs:784-795` 那段血泪注释里：

> 压缩生成的摘要同样是 `role:'user' + context:true`。以前这里只认 `context`，于是摘要正好在 `messages[1]` 时被整段覆盖 —— 早期对话摘要当场蒸发，模型下一轮就"失忆"。

**这就是隐式富类型的典型事故：两个语义不同的东西共用了同一个字段。**

判断：**P2，别现在动。** 改成 Pi 那种显式 `CustomAgentMessages` + 单一 `convertToLlm` 边界，要重接整个 `messages` 链路（压缩、会话落盘、前端渲染、子 agent、群聊），风险和收益严重不匹配。**但值得记在账上**，以后写新字段时至少加个 `_kind` 前缀、别再用 `context` 这种泛名。

---

### 3.5 会话：JSONL 追加式 DAG vs 整份覆盖写

Pi（文档声称，B 级）：`~/.pi/agent/sessions/{timestamp}_{sessionId}.jsonl`，每条 entry 有 `id` / `parentId` / `timestamp` 构成 DAG，`leafId` 指当前叶，分支 = 把 leaf 移回更早的 entry 再追加。`buildSessionProjection(entries, leafId)` 从叶子回溯重建上下文。因为 entry 里记了 `model_change` / `thinking_level_change`，**会话能在中途换模型/思考级别并正确回放**。

小鱼（已核实）：`src/sessions-core.mjs:465` `saveSession()` **整份覆盖写**，`SCHEMA_VERSION = 2`。原子写做得不错（`:86-98`：`.tmp-<pid>-<rand>` → `openSync` → `fsyncSync` → `renameSync`）。

| 维度 | Pi | 小鱼 |
|---|---|---|
| 写入方式 | append-only JSONL | 整份覆盖（原子 rename） |
| 分支 | DAG，支持 | 无（`grep branch\|fork src/sessions-core.mjs` 为空） |
| 跨模型回放 | 记 `model_change` / `thinking_level_change` | 不记（只在 usage 里有模型名） |
| 崩溃安全 | append 天然安全 | 靠 fsync + rename，也够 |

**判断**：**P2，跟着 dsh 那份的 P1-1 影子日志一起做，别单开一摊。**
两份计划书对「事件溯源」的态度必须是一致的 —— dsh 那份已经定了「双写影子日志、不动主路径」，这里直接复用那条结论，**不要因为 Pi 也这么做就升优先级**。分支（DAG）依然是 P3 不做（dsh 那份的结论：用处有限）。

**唯一新增的一条**：**把「这轮用的哪个模型」记进会话**。理由不是回放，是**排查**：主人换了模型之后，历史里的表现异常到底是不是换模型导致的，现在查不出来。这个成本极低（会话里加一个 `model` 字段），但不在本次 P1 范围，列 P2。

---

### 3.6 压缩：Pi 的「动过哪些文件」清单（**这条要修正：小鱼已经做了一半**）

Pi（文档声称）：`extractFileOperations()` 从上一次压缩的 `details` 与消息的工具调用里累积 `readFiles` / `modifiedFiles`，让摘要能说清「动过哪些文件」。默认配置 `{ enabled: true, reserveTokens: 16384, keepRecentTokens: 20000 }`。

小鱼（已核实）：`src/compress.mjs` 的摘要骨架是五段式（`:456-470`）——`主人原话`（照抄不许概括）/ `主人要什么` / `已经做完` / `还没做完` / `关键约束`。

**小鱼的五段式质量明显高于 Pi 的通用摘要**（这点 dsh 那份已经确认过：小鱼的摘要质量是优势项）。

> **【2026-11-24 更正】** 本节初稿写「但它缺一份文件清单」——**这句错了一半**。
> 交叉核对 `docs/DSH机制补遗与交叉核对.md` §1.3 发现：小鱼**已经有**「压缩后提示看过哪些文件」的完整实现：
> `src/read-track.mjs`（`MAX_FILES 8` 环形 / `RESTORE_FILES 5` / `RESTORE_TOTAL 10000`，只记路径不记内容、不落盘）
> + `compress.mjs:1472` `filesHint = restoreHint(sessionId)` 已接线
> + 记账点在 `tools.mjs` `clipToolResult` 里 `if (name === 'read_file' && r.ok) noteFileRead(...)`。
>
> **所以真实缺口只剩「写过的文件」** —— 因为记账条件写死了 `name === 'read_file'`。

差别在哪（修正后）：

- 现在压缩后，模型知道「刚才看过 a.mjs」，**但不知道「刚才改过 b.mjs」**；
- 后果比多读一次文件**严重得多**：会**重复改**（同一处改两遍）或**漏改**（以为改过了其实没有）。
- 而 Pi 的 `modifiedFiles` 正是这一面。

**结论**：这一条**仍然值得做，但成本从 40 行降到 15 行** —— 不新造 `collectFileOps()`，只给已有的 `read-track.mjs` 加一个 `mode` 字段。具体做法见 §6 P1-2（已重写）。

**那个「不能从 tool 结果找路径」的坑仍然成立**：`clipToolResult()`（`:484-489`）会把结果掐到 3000 字符，路径可能没了 —— 所以记账用 `rawArgs`（现有代码正是这么做的，`noteFileRead` 就是从 `rawArgs.path` 取的），不碰结果。

---

### 3.7 工具集变化：Pi 的 `declareToolChanges()`（**这条对 90 工具的小鱼比对 4 工具的 Pi 更有意义**）

Pi（文档声称）：启动时调 `declareToolChanges()`，把当前工具集与 transcript 中已声明工具的差值，写成 system message 的 `toolsAdded` / `toolsRemoved` 字段 —— 这样**回放会话时模型看到的工具集永远和运行时一致**。

**为什么这条对小鱼更要紧**：

Pi 只有 8 个工具，且默认固定 4 个 —— 变不了几回。小鱼的工具集是**动态的**：

| 变化来源 | 证据 |
|---|---|
| 功能面板开关（按会话） | `tools.mjs:3497-3502` `enabledToolSchemas(sessionId)` |
| 存根化 / `expand_tools` 展开 | `tools.mjs:3518-3528` |
| 借工具 | `src/borrowed-tools.mjs` |
| 子 agent 深度限制 | `tools.mjs:418` `MAX_SUBAGENT_DEPTH = 2` |
| 主人权限模式 | `tools.mjs:336` `setFullAccess(on)` |

也就是说：**同一个会话，今天模型看到的工具集和昨天可能不一样，而历史里没有任何记录。**

后果很具体：主人回过头翻老会话，看到「她当时说没有这个工具」或「当时用了某个现在关掉的工具」，**无法判断是工具当时真没有、还是被关掉了**。排查这类问题时只能猜。

**判断：P2。** 成本低（在会话里加一条 `tools/changed` 记录），价值在**可排查性**而不是功能。但它和 P1-1 影子日志是同一类事 —— 所以**合并进影子日志那批事件类型里，不单独立项**。

---

### 3.8 权限：Pi 明确「不做」（**这条是给主人拍板用的**）

Pi README 原文（文档引用）：

> Pi does not include a built-in permission system for restricting filesystem, process, network, or credential access. By default, it runs with the permissions of the user and process that launched it.

官方给的三种隔离方案全部是**外部**的：Gondolin 扩展（工具路由到本地 Linux 微 VM）、普通 Docker、OpenShell 策略沙箱。

**结论：Pi 把安全边界交给操作系统/容器，不做权限弹窗。**

现在三方立场摆齐了：

| | 立场 | 证据 |
|---|---|---|
| **dsh**（DeepSeek 官方） | 三档沙箱 × 两档审批，按次提权必须成对，TOCTOU 重解析 | `dsh-sandbox-policy`、`dsh-user-approval`、`dsh-sandbox:52-54` |
| **Pi**（Earendil） | **明确不做内置权限系统**，交给容器 | README 原文 |
| **小鱼**（当前工作区） | **全放开**（`cmd-guard.mjs:254` `needAsk` 被改成 `return false`，`tools.mjs` 里的接线整段没了） | dsh 那份计划书 P0-1 |

**这个对照的价值**：它证明「不做权限系统」是一个**正当的产品选择**，不是失误 —— Pi 这么选了，而且活得很好（Terminal-Bench 第 2）。

**但它不能给小鱼当挡箭牌，理由是两者的风险面不一样**：

- Pi 是**终端工具**，用户是开发者，出事了自己认；官方还敢在 README 上明写「裸跑风险自负」。
- 小鱼是**桌面产品**，主人拿它改自己电脑上的文件、跑命令、发消息。**主人不是"授权即认账"的开发者，是产品使用者。**

所以 Pi 这条只提供「**立场合法性**」，不提供「**小鱼可以不做**」的论据。

**P0-1 的三个选项不变，我的建议还是 B**（只挡 5 类不可逆操作，日常一条不挡）。Pi 的出现让 C 选项（不动）多了一分道理，但没有改变 B 更稳的判断。

---

### 3.9 缓存：Pi 有 cache-warming，小鱼有统计但没策略

Pi（文档声称）：内置 `cache-warming.ts`、`cache-stats.ts`、`session-resources.ts`，「缓存命中是 Pi 成本优势的重要来源」；`sessionId` 透传给 provider。

小鱼（已核实）：只有**统计**，没有**策略**。

- `agent.mjs:3102-3124`：累加 `prompt_cache_hit_tokens` / `prompt_cache_miss_tokens`（注释写明 DeepSeek 一直在报这两个数）；
- `rates.mjs:223-239`：计费时按 hit/miss 分开算；
- 没有预热、没有"前缀是否稳定"的审计、没有命中率告警。

**判断：P2，但只做「审计」不做「预热」。**

理由：DeepSeek 的上下文缓存是**按前缀自动命中**的，不需要客户端预热（那是 Anthropic 显式 `cache_control` 那套要干的事）。小鱼真正该做的是**测量前缀稳定性**：

- 工具 schema 每轮一模一样 → 应该 100% 命中（16k token 白拿）；
- 但 `systemPrompt()` 每轮重算（`agent.mjs:766-767` `refreshSystem` 时重建），**如果重算结果有任何不确定性，前缀就断了**；
- 一旦断了，这 16k token 就按全价付。

**这一条和 §3.3 是同一件事的两面**：工具 schema 这 16k token 到底有没有走缓存命中，现在没人知道。**把它做成一个数，比讨论要不要砍工具重要一百倍。**

---

### 3.10 其他值得记的 Pi 细节（不进整改清单，只存档）

| 细节 | Pi 做法 | 小鱼的对应 |
|---|---|---|
| `replay: "never" \| "safe"` | durable 意图已存在但结果未知时的恢复策略，**区分"没跑过"与"跑了但不知道结果"** | `IDEM` 幂等账本只管"同一个键只跑一次"，不区分这两种状态 → 比 Pi 粗，但够用 |
| `shouldTerminateToolBatch` | **仅当本批所有工具结果都 `terminate === true`** 才终止批次（避免单个工具喊停误杀整批） | 小鱼是「有工具返回终止标志就停」还是「全部才停」—— **待查**（P3，先查再定） |
| `validateToolArguments`（schema 校验） | 每个工具调用先过 schema | 小鱼没有独立校验层，直接吃参数（见 §3.2） |
| `outputSchema` / `structuredContent` | 声明了 outputSchema 的工具返回结构化结果 | 小鱼工具结果统一是字符串 → 够用，不追 |
| `getApiKey(provider)` 每轮动态取 | 专为短时效 OAuth token 设计（GitHub Copilot 那类） | 小鱼走自建中转，key 长时效 → 不需要 |
| `Profile/trust` 项目信任 | `project_trust` 钩子 | 小鱼无多项目概念 → 不需要 |
| 32 个生命周期钩子 | 扩展可订阅全流程 | 小鱼无插件化需求（主人是使用者不是扩展开发者）→ **P3 不做** |
| 10 种线协议 × 40+ provider | 协议与 provider 解耦，`models.json` 加自定义模型不改代码 | 小鱼单走中转 + deepseek → **不抄**（这是"模型自由"，小鱼要的是"开箱能用"） |

---

## 4. 区别总清单

### 4.1 Pi 领先，小鱼该学（去重后只有 5 条）

| # | 项 | Pi 证据 | 小鱼的缺口 | 优先级 |
|---|---|---|---|---|
| **P-1** | **截断消息里的工具调用整批判失败 + 回写错误结果** | `agent-loop.ts` `failToolCallsFromTruncatedMessage`（已核实原文） | 三条路径都不拦，可能执行半截参数 | **P1**（先复现再改） |
| **P-2** | **压缩提示补「改过的文件」**（读过的**已有** `read-track.mjs`） | `extractFileOperations()` 的 `modifiedFiles` 那一半 | `noteFileRead` 只在 `name === 'read_file'` 触发，写过的没记 | **P1**（最便宜，~15 行） |
| **P-3** | **前缀缓存稳定性可测量** | `cache-warming.ts` / `cache-stats.ts` | 只统计 hit/miss，无前缀审计 | **P2** |
| **P-4** | 工具集变化记入会话 | `declareToolChanges()` | 工具集动态变化但历史无记录 | **P2**（并入影子日志） |
| **P-5** | `replay: never \| safe` 的语义细分 | `AgentTool.replay` | `IDEM` 不区分「没跑过」与「跑了但不知道结果」 | **P3** |

### 4.2 小鱼领先，别抄 Pi（这次比 dsh 那次更多）

| # | 项 | 小鱼证据 | Pi 的对应 |
|---|---|---|---|
| **X-1** | **工具存根化 + 按需展开**（deferral） | `tools.mjs:3504-3528` `applyDeferral` / `expand_tools` **已运行** | 只有 `exposure: deferred` **声明字段**，文档未说明运行时实现 |
| **X-2** | **依赖图分层调度** | `harness/tool-spec.mjs` `classifyCall` + `groupLayers` | `executionMode` **二值**（sequential / parallel） |
| **X-3** | **插话位置化渲染** | `server.mjs:857` `_steer` + `_steerAt`（把主人的话画在「我说到哪儿」） | 只有 `steering` 队列语义，UI 层无位置信息 |
| **X-4** | **幂等账本** | `harness/scheduler.mjs:17-18` `IDEM`（400 条上限，按 run nonce 隔离） | `replay` 字段只声明意图，无运行时账本 |
| **X-5** | **中文人格 / 五段式摘要** | `compress.mjs:456-470`（主人原话照抄不许概括） | 通用英文摘要 |
| ~~X-6~~ | ~~整轮工具输出预算闸~~ **【已撤，2026-11-24 更正】** | 机制**确实存在**（`agent.mjs:1094` `TOOL_OUT_TURN_BUDGET` + `:1100` `squeezeToolContent`），但 **`= 0`，主人今天要求关掉了**，`:2606` 的 `if (TOOL_OUT_TURN_BUDGET > 0 && ...)` 恒假 → `squeezeToolContent` 现在是死代码。**不能算领先项** | Pi 那边 `clipToolResult` 那类按单条结果裁，也无整轮预算 → **两边都没这道闸了，扯平**。详见 `docs/DSH机制补遗与交叉核对.md` §1.1 / §2.1 |
| **X-7** | 权限/审批机制 | `ui-guard.mjs:637-643` + `server.mjs` 真 `makeAskApproval` 注入 | **明确不做** |

### 4.3 一样好，不用动

- 并行执行 + 结果按原始顺序回写（两边都对）
- 原子写盘 / append 安全（小鱼 fsync+rename，Pi append）
- 技能渐进披露（小鱼 `src/dsh-skills.mjs`，Pi `skills.ts`；都是「提示词只放名字+描述，正文按需 read」）
- 系统提示词分节（Pi 是 `Record<string,string>` sections；小鱼是 `buildSystemPrompt()` 单块 + system 只留身份锚、规矩放 user 副本兜底 —— **实现不同，但小鱼那个选择有真理由**：`agent.mjs:562-576` 注释写「很多网关会丢 system」，为了网关鲁棒性故意不 section 化）

### 4.4 Pi 有、小鱼故意不做

| 项 | 为什么不做 |
|---|---|
| 32 钩子扩展系统 | 小鱼是产品不是平台，没有「用户写扩展」的场景 |
| 10 协议 × 40 provider | 小鱼单走中转 + deepseek；模型自由度不是主人的诉求，"开箱能用"才是 |
| codemode 元工具（写脚本批量调工具） | 小鱼 90 工具的场景确实对症，但 **deferral + 分层并行已经解决了大半**，且 codemode 要求模型会写 JS、调试脚本，对非开发者是负担。**记录在案，P3 备选** |
| subagent / plan mode | 小鱼**有**（`MAX_SUBAGENT_DEPTH = 2`），Pi 反而没有 → 不是"不做"，是方向相反 |
| MCP | Pi 以扩展形式提供；小鱼 `dsh-skills` 走技能路线 → 已在 `dsh-插件兼容评估.md` 结论：不做运行时兼容 |

---

## 5. 本次新增的三个实测发现（硬数据）

| # | 发现 | 证据 | 等级 |
|---|---|---|---|
| **F1** | 小鱼工具有 **90 个**；schema 全量 38820 字符 ≈ 19.6k token，实际发送 32880 字符 ≈ 16.2k token（**每次请求都付**）；两次独立进程 sha1 相同，**完全确定** | `scripts/schema-size.mjs`（本次新建，可复现） | A | A（数字）/ B（token 估算口径） |
| **F2** | 小鱼有**三条路径**会把可能截断的工具调用交出去执行：断流兜底（`llm.mjs:1102-1110`）、XML 兜底（`:1086-1088`）、`length`+`tool_calls` 双信号（`agent.mjs:1804` 的条件要求无工具调用才续写） | 代码路径 | A（路径存在）/ D（线上是否踩过，未验证） |
| **F3** | 小鱼**没有** JSON salvage 修复解析器（`grep salvage\|repairJson\|partialJson src/` 为空） | grep | A |

F3 要特别说：**这一条对小鱼是好事**。Pi 之所以要么整批判失败，正是因为它有 salvage 解析器会产出"看似合法实则残缺"的参数。小鱼天生的严格 parse 反而挡住了这类。**所以 P-1 的修法不是照抄 Pi，而是「在已经严格的基础上，补一条明说的错误」** —— 见 §6 P1-1。

---

## 6. 整改方案

### P0 — 等主人拍板（不变）

#### P0-1 `run_command` 审批缺口（承 dsh 计划书，Pi 的立场不改变结论）

三个选项 A（恢复 HEAD 全量）/ B（只恢复 5 类保命拦截）/ **C（不动）**。

**保留 dsh 那份的建议：B。**

**Pi 这条新增的只是"立场合法性"**：Pi 官方明确不做内置权限系统，说明这不是失误而是正当选择。但 Pi 是终端工具（用户=开发者，风险自负），小鱼是桌面产品（用户=产品使用者）——**所以 Pi 不能给小鱼当挡箭牌**。

**这条我自己定不了，等主人一句话。**

---

### P1 — 本轮就做（两项，合计约 3 小时）

#### P1-1 截断的工具调用：明说原因，别静默丢

**为什么**：§3.2 那三条路径。核心不是"会执行半截参数"（大概率 parse 就失败），而是**失败了模型不知道为什么**——那次调用凭空消失，模型看不到任何反馈，可能重复发、也可能放弃。

**做法**：

1. **在 `llm.mjs` 交出工具调用前打标记**，不改现有交出逻辑（避免破坏现网）：
   - 断流兜底处（`:1102-1110`）：交出的每个 toolCall 加 `_maybeTruncated: true`；
   - `finish === 'length'` 时如果 `acc.size` 有值：同样打标（新增一个分支，别跟 `tool_calls` 分支抢）；
   - XML 兜底处（`:1086-1088`）：`_truncated` 为真时打标。
2. **在 `agent.mjs` 执行前拦一道**：带 `_maybeTruncated` 的调用，**不执行**，直接给每条回写一条 `role:'tool'` 的错误结果：
   ```
   （这次调用的参数可能被上游截断了，没有执行。请重新完整地发一次。）
   ```
3. **注意 `agent.mjs:1804` 的条件**：现在要求 `!toolCalls.length` 才续写。改成「全部被判定为截断 → 也走续写」，否则会卡成一堆错误结果没人管。

**关键：不照抄 Pi 的"整批判失败"。** Pi 是「一条消息里只要有截断，全部判失败」；小鱼的情况更细 —— 断流兜底那批里，**已经完整拼好的调用其实是好的**（`createCallAccumulator` 已经保证同 id 补全）。所以小鱼的策略是**按条打标、按条判**，比 Pi 那套更准。区别要写进代码注释。

**这个"更准"成立的前提，必须写在注释里一起记下来**：小鱼**没有** salvage 修复解析器（F3），所以「`JSON.parse` 通过 ⇒ 参数完整」这条推理是真的 —— 真截断必然 parse 失败。**一旦将来有人给 `llm.mjs` 加了「尽力修复半截 JSON」的容错，这条推理立刻失效，必须退回到 Pi 那种"整批判失败"。**这是个隐性耦合，不写下来早晚被人踩掉。

**成本**：~25 行，涉及 `llm.mjs` + `agent.mjs`，两个文件。

**前置**：**先写 `scripts/check-truncated-toolcall.mjs` 复现**。复现不出来就不改 —— 这条是读代码读出来的，必须先坐实。

**验收**：
- `check-truncated-toolcall.mjs`（6 条）：
  1. 假流「完整 tool_calls 帧 + length 帧」→ 工具**不执行**，回写错误结果
  2. 假流「参数半截后断开」→ 工具不执行
  3. 假流「完整 tool_calls 帧 + 正常 finish」→ 工具**正常执行**（不能误伤）
  4. 错误结果文字能被模型看懂（含"重新发一次"）
  5. 全部截断时走续写，不卡死
  6. 事件序列里 `tool_start` / `tool_end` 成对（前端不留悬空卡）
- 回归：`check-tool-registry` / `check-tool-call-slim` / `check-tool-start-pair` / `check-steer-dedupe`（第 6 条「事件成对」不用新写，**现有 `check-tool-start-pair.mjs` 就是干这个的**，扩展它即可）

---

#### P1-2 压缩提示补「**改过的**文件」（原方案已缩小，见下方更正）

> **【2026-11-24 更正 · 原方案错了一半】** 本节初稿写「五段式摘要无文件清单，要加 `collectFileOps()` ~40 行」。
> 交叉核对（`docs/DSH机制补遗与交叉核对.md` §1.3）发现：**小鱼已经有「压缩后提示看过哪些文件」了** ——
> `src/read-track.mjs`（`MAX_FILES 8` 环形 / `RESTORE_FILES 5` / `RESTORE_TOTAL 10000`）+ `compress.mjs:1472` `filesHint = restoreHint(sessionId)` 已接线。
> **真实缺口只剩「写过的文件」**：`noteFileRead` 只在 `name === 'read_file'` 时触发。

**为什么**：压缩后模型知道「刚才看过 a.mjs」，**但不知道「刚才改过 b.mjs」**。后果比多读一次文件糟 —— 会**重复改**（同一处改两遍）或**漏改**（以为改过了其实没有）。

**做法（复用已有账本，不新造）**：

1. `read-track.mjs` 的条目加一个 `mode: 'read' | 'write'` 字段（**别开第二个账本**，一份环形表就够）；
2. 记账点：`clipToolResult`（`tools.mjs:3608`）里那个 `if (name === 'read_file' && r.ok)` 扩成按工具名分流 —— `read_file` → read；`write_file` / `edit_file` / `apply_patch` → write；
3. `restoreHint()` 输出改成两段（改过的优先）：
   ```
   压缩前你改过的文件（原文已折起，别凭记忆续写）：
   - src/a.mjs（改过）
   压缩前你在看的文件：
   - docs/c.md（上次读了约 120 行）
   ```
4. **写入优先保留**：`slice(-RESTORE_FILES)` 取最近几份时，写过的不许被只读过的挤掉；
5. 上限沿用现有的 `RESTORE_TOTAL = 10000`，**不新增封顶常量**。

**成本**：~15 行，单文件（`read-track.mjs` + `tools.mjs` 一个 if + `restoreHint` 文案）。

**验收**：
- `scripts/check-write-track.mjs`（6 条）：
  1. `write_file` / `edit_file` / `apply_patch` 都能记成 write
  2. `read_file` 仍记成 read（**不能回归**）
  3. 同一文件先读后写 → 只留一条，`mode` 升为 write（不是两条）
  4. 写过的不被只读过的挤掉（写 3 个 + 读 5 个，上限 5 时写作优先）
  5. 没写过任何文件时，不输出「改过的」那一段（不凭空多一段）
  6. `RESTORE_TOTAL` 封顶仍生效
- 回归：`check-compress` / `check-compress-verbatim` / `read-track.test.mjs`（**已有单测，直接跑**）

---

### P2 — 值得做，但要排期

| # | 项 | 做法 | 成本 | 验收 |
|---|---|---|---|---|
| **P2-1** | **工具 schema 开销看板** | `.state/harness-metrics.jsonl` 里加 `toolSchemaTokens` / `toolSchemaRatio`（占 prompt 比例）；同时把 `prompt_cache_hit_tokens / (hit+miss)` 的**每轮命中率**也记进去 | ~15 行 | `check-schema-cost.mjs`：三个数都有、命中率是比例不是绝对数 |
| **P2-2** | **前缀稳定性审计** | 每轮算 `systemPrompt + contextMessage + toolSchemas` 的 sha1，跟上一轮比；变了就记一条 `prefix/break`，写明是哪一块变的 | ~30 行 | `check-prefix-stable.mjs`：同一会话连发 3 轮，sha1 必须相同；`refreshSystem` 触发时才变 |
| **P2-3** | 工具集变化记入会话 | 合并进 dsh 那份的 P1-1 影子日志，加 `tools/changed` 事件（`added` / `removed` 数组） | 影子日志内 | `check-journal-append.mjs` 加 2 条 |
| **P2-4** | 会话记 `model` | `sessions-core.mjs` 每条 assistant 消息加 `model` 字段；老会话没有就留空 | ~10 行 | `check-session-model.mjs`：新会话有、老会话不炸 |
| **P2-5** | `shouldTerminateToolBatch` 语义核对 | **先查**小鱼是"任一 terminate 就停"还是"全部才停"；若是前者，评估误杀风险 | 先查后定 | 查完写结论回本文件 |

---

### P3 — 只记录，暂不做

| 项 | 为什么不做 |
|---|---|
| 显式 `CustomAgentMessages` + `convertToLlm` 单边界 | 要重接 messages 全链路（压缩/落盘/前端/子 agent/群聊），风险收益不匹配。**但新字段一律加 `_kind` 前缀，别再用 `context` 这种泛名** |
| JSONL DAG 分支 | 与 dsh 那份一致：用处有限 |
| 32 钩子扩展系统 | 小鱼没有「用户写扩展」的场景 |
| codemode 元工具 | deferral + 分层并行已解决大半；要求模型会写 JS 调试脚本，对非开发者是负担。**若将来工具破 150 个再回来看** |
| 10 协议 × 40 provider | 模型自由度不是主人诉求 |
| 缓存预热（cache-warming） | DeepSeek 是按前缀自动命中的，不需要客户端预热；只做审计（P2-2） |

---

## 7. 与 dsh 计划书的关系（去重表）

两份不能各写各的，否则会撞车。逐项对齐：

| 事项 | dsh 计划书（v1.6） | 本计划书 | 合并方式 |
|---|---|---|---|
| 事件溯源 / 影子日志 | **P1-1**（双写旁路，12 个事件发点） | §3.5 结论：复用，不单开 | **以 dsh 那份为准**；本计划只加 `tools/changed`（P2-3） |
| 会话分支 / DAG | P3 不做 | P3 不做 | 一致 |
| 工具自述描述（`description` 进 schema） | **P1-2**（软必填 + `descFillRate`） | 未提（Pi 无此机制） | **以 dsh 那份为准** |
| 压缩预算算式（headroom + 摘要更小） | **P1-3**（只动 `:758`/`:794` 两行，`cap` 不碰） | §3.6 是**另一条**（文件清单） | **两条都做，互不冲突**，但同属 `compress.mjs` → **排期别撞车，先做 P1-2（清单）再做 P1-3（算式）** |
| 并发分类器 | dsh 是 `exclusive` 默认，小鱼已有分层调度 → 不抄 | X-2 确认小鱼更强 | 一致 |
| 权限沙箱 | **P0-1**（等拍板） | 未改结论，只补 Pi 的立场参照 | **以 dsh 那份为准** |
| `run_command` 审批 | P0-1 | 同 | 同一件事 |
| 墙钟闸 / 幂等账本 / 五档量线 / 熔断 | 小鱼领先 | 同（X-4 等） | 一致 |

**结论：两份计划书没有冲突项，只有两个重叠点（影子日志、compress.mjs 排期），已在上表锁死归属。**

---

## 8. 分阶段任务清单

### 阶段 0（今天）：主人拍板
- [ ] P0-1 选 A / B / C（**仍是唯一卡点，两份计划书共用一个决定**）
- [ ] P1 / P2 有异议的现在提

### 阶段 1（1 小时）：复现优先
- [ ] 写 `scripts/check-truncated-toolcall.mjs`，**先复现 F2**
- [ ] 复现成功 → 进阶段 2；复现不出来 → 在 §5 F2 那行补「未能复现，降为 B 级」，**不改代码**

### 阶段 2（半天）：两个 P1
- [ ] P1-2 压缩摘要文件清单（先做，风险最低、单文件）
- [ ] 跑 `check-compress-*` 全套
- [ ] P1-1 截断工具调用明说原因
- [ ] 跑 `check-tool-registry` + `check-tool-call-slim` + `check-tool-start-pair` + `check-steer-dedupe`
- [ ] `npm run build:ui` + `node scripts/sync-live.mjs`

### 阶段 3（1 天）：把成本变成数字
- [ ] P2-1 schema 开销看板
- [ ] P2-2 前缀稳定性审计
- [ ] 实跑一个长会话，看这 16k token 到底命中没命中

### 阶段 4（并入 dsh 那份的阶段 3）
- [ ] P2-3 `tools/changed` 事件
- [ ] P2-4 会话记 `model`
- [ ] P2-5 terminate 语义核对（查完写结论）

---

## 9. 边界清单（这次踩到的坑）

| # | 坑 | 说明 |
|---|---|---|
| 1 | **pi-architecture.md 是二手材料** | 写它的人读了源码，我没读。除 `agent-loop.ts` 三处外，其余全是 B 级。**文中「需核实」的地方（chord 1054 文件、apps/*）不要在结论里当事实用** |
| 2 | **别被"极简"叙事带走** | Pi 的 4 个工具是**编码场景**的选择。小鱼的 90 个工具是**办公交付**的选择。场景不同，"工具少"不是普世正确 |
| 3 | **Pi 不做权限 ≠ 小鱼可以不做** | 用户画像不同：Pi 的用户是开发者（风险自负），小鱼的用户是产品使用者 |
| 4 | **`tools.length` 是 90，不是 44** | 早前会话摘要里记过 44，那是子集/旧数。以运行时 `toolSchemas` 为准：实测 90 条，且**唯一名也是 90（无重名）**，不是重复计数 |
| 5 | **token 估算是粗的** | CJK 1 字≈1 token、ASCII 3.5-4 字符≈1 token。**量级可信、个位不可信**，报告里别写成精确值 |
| 6 | **工具结果会被掐瘦，别从里面找路径** | `clipToolResult` 3000 字符（头 40% + 尾 60%）。取文件路径必须从 `tool_calls.arguments` |
| 7 | **`compress.mjs` 两句改动会撞车** | 本计划 P1-2（清单）和 dsh 计划 P1-3（算式）都在这个文件。**先清单后算式**，别并行改 |
| 8 | **`cap` 身兼两职**（承 dsh 那份第 11 处自审发现） | `compress.mjs:760` 拿 `cap` 当"是不是自动档"的指纹。**任何往 `cap` 上做减法的主意都要先看这一行** |

---

## 10. 风险与回滚

| 改动 | 风险 | 回滚 |
|---|---|---|
| P1-1 截断拦截 | **误伤正常调用**（把完整调用也判成截断 → 工具永远跑不了） | 标记字段是新增的，去掉 `_maybeTruncated` 判断即可回到现行为；`check-truncated-toolcall` 第 3 条专门锁"不误伤" |
| P1-1 改 `agent.mjs:1804` 条件 | 可能引出无限续写循环 | 续写有 `bumpStreak` 上限 8 次（`:1805-1807`），天然有闸；真出问题回滚那一行 |
| P1-2 摘要加文件清单 | 摘要变长 → 挤占预算（`compress.mjs` 有"摘要必须更小"的检查） | 清单上限 30 条；超了截断。真影响就整个第六段关掉（1 行） |
| P2-2 前缀 sha1 | 每轮多算一次 hash（3 段字符串，微秒级） | 纯旁路，删掉不影响运行 |

**统一回滚方式**：所有改动独立提交，出问题 `git revert <hash>`。**不做 amend，不做 force push。**
**特别警告**：工作区 `src/tools.mjs` 有其它会话的未提交改动（`git diff` 显示 `-79 行`）。**任何提交都不许 `git add -A`。**

---

## 11. 验收总表

| 脚本 | 条数 | 覆盖 |
|---|---|---|
| `check-truncated-toolcall.mjs` | 6 | P1-1：三种截断路径不执行、正常路径不误伤、错误文字可懂、不卡死、事件成对 |
| `check-write-track.mjs` | 6 | P1-2：写工具能记 write / 读仍记 read（不回归）/ 先读后写只留一条且升为 write / 写的优先保留 / 没写不输出空段 / `RESTORE_TOTAL` 仍生效（+ 已有 `read-track.test.mjs` 直接跑） |
| `check-schema-cost.mjs` | 4 | P2-1：三个数都有、命中率是比例 |
| `check-prefix-stable.mjs` | 4 | P2-2：连发 3 轮 sha1 相同、只有 refreshSystem 才变 |
| `check-session-model.mjs` | 3 | P2-4：新会话有、老会话不炸、字段不泄漏到 wire |
| `check-journal-append.mjs`（dsh 那份） | +2 | P2-3：`tools/changed` 类型合法、含 added/removed |

**非门禁的测量工具**（只打印、不判、不写文件）：
- `scripts/schema-size.mjs` —— **本次新建**。量工具 schema 的字符数与粗估 token，附确定性 sha1 核对。P2-1 做看板之前，先用它拿到基线。

**回归必跑**（改动前后各一次，对比。**已逐个 `ls scripts/` 核实存在，不是凭记忆写的**）：
```
# 工具链（P1-1 直接相关）
check-tool-registry   check-tool-call-slim   check-tool-start-pair   check-tool-deferral
check-tool-out-budget check-tool-naming       check-order-quiet
# 插话链（P1-1 会碰 toolCalls，顺带覆盖）
check-steer-dedupe    check-steer-position   check-steer-history-dom
# 压缩链（P1-2 直接相关）
check-compress   check-compress-breaker   check-compress-verbatim   check-compress-silent
# 渲染（任何改动后都跑）
check-log-react       check-live-render-dom  check-tool-hub-leak
```

---

## 12. 结论

**一句话**：Pi 是一把锋利的刀，小鱼是一整个厨房。刀比厨房锋利，但厨房不因为刀锋利就该把自己拆了。

**这次真正值得抄的，去重后只有 2 个 P1 + 5 个 P2**：

1. **截断的工具调用要明说原因**（P1-1）—— 不是"Pi 有所以我们要有"，是因为**现在静默丢了模型不知道**。
2. **压缩提示补「改过的文件」**（P1-2，**已从「加整份文件清单」缩小**）—— 读过的文件小鱼早就记了（`read-track.mjs`），只缺写过的。~15 行。
3. 把 16k token 的工具开销变成数字（P2-1）+ 前缀稳定性（P2-2）—— **这两条是同一件事**，比讨论"要不要砍工具"重要得多。
4. 工具集变化记入会话（P2-3）、会话记 model（P2-4）—— 都是**可排查性**，不是功能。

**三条最该记住的判断**：

- **Pi 的"极简"是小鱼主动放弃的，不是缺失的。** 90 个工具 vs 4 个工具，是两种产品定位，不是两个水平。
- **小鱼在 4 个关键点上比 Pi 走得更远**：工具存根化（有运行时实现 vs 只有声明字段）、依赖图调度（vs 二值开关）、插话位置化渲染、幂等账本。
- **但「整轮工具输出预算闸」这条领先项已撤**（`TOOL_OUT_TURN_BUDGET = 0`，主人今天要求关掉）。**两边现在都没这道闸，扯平。**
- **Pi 明确"不做权限系统"给了主人一个正当选项，但不能给小鱼当挡箭牌** —— 用户画像不一样。

**一个必须主人拍板的**：`run_command` 那 5 类保命拦截要不要恢复（P0-1）。**三份文档共用这一个决定，等主人一句话。**

> 补遗文档（`docs/DSH机制补遗与交叉核对.md`）另外挖出 2 条和 Pi 无关、但同样 P1 的真缺口：
> **写文件覆盖前不做版本对账**（会无声盖掉别的会话的改动）、**没有重复工具调用检测**（反复读同一批文件）。
> 那两条跟本文件不重叠，是并列的 P1。

---

*调研人：小鱼　｜　Pi 侧：仅 `agent-loop.ts` 三处为我亲手核实（A 级），其余为二手材料（B 级）；小鱼侧全部亲手读源码（A 级）；F1 数字为现场 import 实测　｜　未验证项已标注 D 级*
