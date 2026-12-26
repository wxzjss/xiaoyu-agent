# DeepSeek Harness 对标调研 · 计划书（v1.8）

> 制定：2026-11-24　｜　最后修订：2026-11-24（第 7 轮：29 包补遗交叉核对）
> 调研对象：`DeepSeek Harness 44.7.0`（Electron 壳 + dsh 0.2.1-rc.2 运行时）
> 对比对象：`D:\小鱼Agent`（HEAD `b13648c`，工作区有其它会话未提交改动）
> 证据来源：**解包出的 dsh 官方源码**（`C:\Users\35453\_harness_src\@deepseek-ai`，295 个能力包 / 5525 文件 / 71.9MB）+ 联网资料
> 本计划只做**调研与整改方案**，不动代码。所有改动落地时另开分支。
> **补遗**：`docs/DSH机制补遗与交叉核对.md` —— 本文件深挖 10 个模块，那份补了剩下 19 个包（21 条机制），并纠正了本文件与 Pi 计划各 1 处失效结论。

---

## 维护规则

> **每发现一次问题，就重审一遍本计划书**：核对诊断是否写错、验收是否可执行、边界清单是否漏项、下一轮任务是否还成立，审完写回本文件再继续动手。

---

## 修订记录（照维护规则执行的结果，全留档）

| 轮 | 抓出的问题 | 改动 |
|---|---|---|
| 1 | 事件类型写「54 种」/ 量线写「四档」/ 技能 frontmatter 行号 / `TURN_WALL_LIMIT_MS` 行号 | 改 **62 种** / 改**五档**（30/40/50/60/70）/ `683-706` / `874-881` |
| 2 | `session-mode.js` 不存在 / `checkedTarget` 行号 | 真实位置 `dsh-sandbox-policy/lib/index.js:27-31`（常量名 `SANDBOX_MODES`）/ `:154` |
| 3 | 引用 dsh 摘要提示词时行首 `##` 被当成本文章节 | 改缩进 + 删 `##` + 加「下面是 dsh 原文照抄」说明 |
| 4 | 「dsh 没有墙钟闸」「幂等账本 dsh 无」「压缩熔断 dsh 无」三处强断言不严谨 | 全部补证据 + 限定核查范围 + 降为 D 级不外推 |
| 5 | ①P1-2 硬必填会 400 → 改软必填；②**P1-3 headroom 落点写错**：`resolveKeepTokens` 只有 `{keepTokens, limit}` 两字段，装不下 headroom；③更深一层：**扣在 `cap` 上会毁掉 `:760` 的自动档指纹判定** | P1-2 降级为软必填 + `descFillRate` 先观察；P1-3 改为「只动 `:758`/`:794` 两行显式触发线，`cap` 与 `resolveKeepTokens` 都不碰」 |
| 6 | **回归清单里 4 个脚本不存在**（`check-ui-three-fixes` / `check-hub-by-file` / `check-readonly-command-detect` / `check-tool-protocol`）—— 凭记忆写的，没 `ls` | 全部换成实存脚本（见 §10）；**教训：凡写脚本名，必须先 `ls scripts/` 核实** |
| 7 | 与 29 包报告交叉核对：本文件的「小鱼领先」清单里，**「整轮工具输出预算闸」已失效**（`TOOL_OUT_TURN_BUDGET` 从 120000 改成 **0**，主人今天要求关掉） | 撤掉该领先项（详情见补遗文档 §1.1 / §2.1），**不建议恢复**，只把用量记进日志 |

---

## 0. 一句话结论

> **dsh 强在「骨骼」——事件溯源会话、工具执行管道、权限沙箱三层分离；小鱼强在「血肉」——中文人格、陪伴感、压缩摘要质量、并行调度。**
>
> 值得抄的是 dsh 的**结构性设计**（4 项），不是它的插件生态。
> 而这次调研**顺带挖出 1 个真·安全缺口**（`run_command` 审批接线在工作区被删了），优先级高于一切借鉴项。

---

## 1. 调研方法与证据等级

| 等级 | 含义 | 本次来源 |
|---|---|---|
| **A** | 亲自读了打包源码，能指出包/文件/行号 | `_harness_src` 解包产物（5525 个可读 JS） |
| **B** | 读了官方文档站 / 发布说明 | harness.deepseek.com 架构参考页 |
| **C** | 第三方解读（公众号源码拆解、社区分析） | 微信「源码拆解」、HQWC 系列、Agent Harness 全景 |
| **D** | 推断（未验证） | 明确标注，不写进结论 |

**解包方法**（可复现）：asar 头部 16 字节 → `headerSize` at offset 12 → JSON 目录树 → 按 `offset` 定点读。脚本在 `_tmp/asar_probe/extract.mjs`。

**一个必须说清的事实**：dsh 的 UI 层（54 个 `dsh-client-ui-*` 包）**只有编译后的 client.js，没有源码**。凡是涉及 UI 的结论，我只写「代码里能看到的行为」，不猜内部实现。

---

## 2. 架构对比总表

| 维度 | DeepSeek Harness | 小鱼Agent | 差距定性 |
|---|---|---|---|
| **形态** | Electron 壳 + 295 个可插拔包（Cordis IoC） | Electron + Node 单进程单体（~73k 行） | 架构哲学不同，不必追 |
| **主循环** | `dsh-agent-loop`（2023 行）独立包，可整体替换 | `agent.mjs` `runAgent()`（3137 行）一个函数 | 小鱼更耦合但要改的地方集中 |
| **会话存储** | append-only 事件日志（JSONL）+ 投影（projection）派生状态 | 快照式 JSON（`messages[]` 数组整份覆盖写） | **dsh 领先，值得抄** |
| **工具数** | 45 个（含 cordis 自省 4 个） | 44 个（含中文场景专属十来个） | 持平，小鱼场景更贴 |
| **工具执行** | prepare/dispatch/post 三段管道 + exclusive/parallel 分类器 | `harness/scheduler.mjs` 分层并行 + 幂等账本 | **小鱼不输**，甚至更实用 |
| **权限模型** | 3 档沙箱 × 2 档审批，`sandbox_permissions` 按次提权 | 2 档（管理员/普通），`cmd-guard` 分级判定 | **dsh 领先，且小鱼有 1 个缺口** |
| **上下文压缩** | `compaction-basic`：0.8 阈值 / 0.16 保留 / headroom 64k | `compress.mjs`：五档量线 / 摘要五段式 / 熔断 | **小鱼摘要质量更好**，dsh 预算算式更严谨 |
| **重试** | 5 次 / 500ms 起 / 1.1 抖动 / 5 类可重试码 | 按错误类型分流（断流重试，拒绝重试） | **小鱼更懂现场**，dsh 有统一策略表 |
| **子 Agent** | depth 预算 + in-process fork/spawn + 双向消息 | `MAX_SUBAGENT_DEPTH = 2` + spawn_workers 批量 | 差不多，dsh 的 depth 语义更干净 |
| **前端渲染** | 对话区 + **独立轨迹区**（timeline，带 TTFT/吞吐） | 单流 `items → rows` 同屏 | **dsh 有值得抄的信息设计** |
| **工具卡标题** | 工具自己声明 `presentCall`（含 `title`/`kind`/`locations`） | 前端 `niceTool(name, args)` 猜 | **dsh 领先，改动成本低** |

---

## 3. 逐项深挖：dsh 到底怎么做的（带证据）

### 3.1 主循环：一次 turn 的状态机

**证据（A）**：`dsh-agent-loop/lib/index.js:939-1042`（`turn()`）、`:1044-1174`（`step()`）

```
turn/start 入日志
  └ while(true):
      claim inbox（next-step 全量 + 一条 next-turn）
      assemble 提示词分段 + 工具 schema → agent/pre-step 瀑布 → enter|reject
      step/start 入日志
      ├ system/message（重建 system 头，按需）
      ├ user/message（准入的消息，含 runtime-context）
      ├ llm.stream → assistant-stream start/chunk*/end
      ├ assistant/message（含 stream 快照）| assistant/attempt（仅失败）
      ├ tool/call* → tools/pre-execute → execute → post-execute → tool/result*
      └ step/end
      若「还欠工作 或 有新输入」→ 下一 step
      agent/turn-stopping（serial 终检）
    turn/end 入日志
```

**停止判据**（`:1165-1168`）——这才是真正的「要不要再来一步」：

```js
const toolCalls = message.content.filter(b => b.type === 'tool-call');
if (toolCalls.length === 0) return { kind: 'completed' };   // 没有工具调用 = 说完了
const { concluded } = await executeToolCalls(...);
return concluded ? { kind: 'completed' } : null;            // 工具自己声明「整轮到此为止」
```

**没有 maxSteps**。grep 全文件无 `maxSteps` / `STEP_LIMIT`，唯一的数量限制是 `maxParallelToolCalls: 10`（`:1555`）。
→ 对应 **B/C 资料里说的「429 之类靠重试、不靠步数熔断」**。

**小鱼对照**：`agent.mjs` 走 `maxRounds` + `TURN_WALL_LIMIT_MS`（默认 3 小时，`:874-881`）。小鱼有**两道时间闸**，dsh 没有；dsh 有**步数不设限 + 靠工具自述 concluded**，小鱼没有。

> **判断**：这是设计取向差异，不是缺陷。小鱼的墙钟闸是踩过「1265 次工具调用打转」事故后加的（注释有记录），**不要改**。但 dsh 的 `concludesTurn` 值得吸收——让工具自己说「这轮完了」，比靠模型自觉省一个往返。
>
> **精确备注**：dsh 有 `dsh-timeout` 包，但它是**按能力的单次超时**（bash 超时、工具调用超时），grep `dsh-agent-loop` + `dsh-timeout` 全文件均无 `wallClock` / `maxTurnMs` / `turnDeadline` —— 即**没有整轮墙钟闸**。这条结论限定在本次核查范围（这两个包），不外推到全部 295 个包（D 级：可能有别的包兜，但主循环里没有）。

---

### 3.2 会话日志：append-only 事件溯源（**最值得抄的一项**）

**证据（A）**：

- 事件类型白名单 `dsh-session/lib/types/known-event-types.js`：**62 种**持久事件（脚本精确统计）
  ```
  turn/start, step/start, user/message, assistant/message, assistant/attempt,
  system/message, tool/call, tool/result, compaction/start|summary|end|prune,
  approval/asked, approval/decided, permission/preset, sandbox/mode,
  model/selection, llm/retry, image/offload, session/title, todo/write, ...
  ```
- 只追加：`session.append(type, data, intent)`，`intent` 里带 `surfaceOp: 'append'`（`:1062`, `:1070`, `:1113`）
- 投影：`deriveMessages()` 从日志派生模型历史；`request/header` 记下这次请求的完整头（provider/model/tools 指纹），**下一轮比对 → 变了才重建 system**
- 修复：`ToolCallRecovery`（`:976-999`）——step 炸了先把「已发未收」的工具结果补录，再抛错。**绝不留悬空 tool_call**
- fork：`dsh-session/lib/types/fork.js` —— 复制事件前缀 + 给未闭合的 turn 补 `forked` 结果。**分叉出来的会话是合法的**

**为什么这条最值得抄**（针对小鱼的真痛点）：

小鱼的 `saveSession` 是**整份覆盖写**（`sessions-core.mjs:465`），虽然做了原子写（tmp + fsync + rename，`:86-98`，这部分小鱼做得好）。但整份覆盖有三个结构性代价：

1. **压完没落盘 = 白压**。小鱼自己踩过，注释写着「压缩把内存换了、磁盘还是旧的，两边对不上」，靠 `onCompressed` 回调补一次 `saveSession` 打补丁。
2. **历史出事就整份坏**。JSON 解析失败、字段写错，整段会话报废；日志型坏了只坏最后几行。
3. **崩溃瞬间丢整轮**。快照式只在结束时写；日志式每个事件落一次盘。

> **但不可照抄全套**：小鱼 73k 行代码全假设 `messages[]` 是活对象、可原地改（压缩、修复、去重全都直接 splice）。改事件溯源 = 重写半个项目。
>
> **折中方案见 §6 P1-1「双写影子日志」**：不动现有 `messages[]`，另挂一条 append-only 的 `.jsonl` 旁路，先当审计/恢复用，跑稳了再考虑主路径迁移。**性价比最高**。

---

### 3.3 工具执行管道：三段 + 分类器

**证据（A）**：`dsh-tools/lib/index.js:3149-3160`、`dsh-agent-loop/lib/index.js:507-534`、`:552-640`

| 阶段 | 干什么 | 证据 |
|---|---|---|
| `prepare` | 解析参数、判权限、算执行模式（`dispatch`/`post-result`/`final-result`） | `:583` |
| `dispatch` | 真正执行 | `:587` |
| `finalize` / `finish` | 输出裁剪、附上下文、判 `concludesTurn` | `:571` |

**并发分类器**（`:3149-3160`）——**默认独占，明确声明才并行**：

```js
executionMode(exec) {
  if (!tool?.isConcurrencySafe) return { kind: 'exclusive' };
  return tool.isConcurrencySafe(exec.arguments) === true ? { kind: 'parallel' } : { kind: 'exclusive' };
}
```

注释写得很明白：`unknown, hidden, undeclared, invalid, or throwing classifiers are exclusive` —— **失败关闭**。

**结果顺序**（`:566-577`）：`commitReady()` 按 `committed` 递增提交，**永远按模型发出的顺序回写**，不管谁先跑完。这是正确做法——模型的历史顺序必须稳定。

**小鱼对照**：`harness/scheduler.mjs` 的 `groupLayers()` 做同样的事，而且**更细**：按依赖元数据切层，层内并行、层间串行；还有 `IDEM` 幂等账本（`:16-18`）防断流续传重跑工具——**dsh 没有这个**（它靠日志的 `tool/call` 唯一性，但进程内重复交付没有账本）。

> **判断**：小鱼这块**更好**。唯一可抄的是 dsh 的 `isConcurrencySafe(args)` —— **按参数**判并发，而非按工具名。小鱼目前是按工具名 `classifyCall`，够用但粗一点。

---

### 3.4 权限与沙箱：三层分离（**dsh 明确领先，且小鱼有真缺口**）

**证据（A）**：

**① 三档沙箱**（`dsh-sandbox-policy/lib/index.js:27-31`，常量名 `SANDBOX_MODES`）：
```js
["read-only", "workspace-write", "danger-full-access"]
```
沙箱模式是**会话级状态，且用日志事件记**（`session.append("sandbox/mode", { mode })`，同文件 `:41-43`）→ 重放能复原当时用的是哪个模式。

**② 两档审批**（`dsh-user-approval/lib/index.js:38`）：
```js
const APPROVAL_POLICIES = ["ask", "never"];
```
档位组合（`dsh-permission-presets/lib/index.js:143-158`）：
| 预设 | 沙箱 | 审批 |
|---|---|---|
| `workspace-write` | 只能写工作区+临时目录 | 每次问 |
| `danger-full-access` | 全盘 | 不问 |

**③ 按次提权**（`dsh-sandbox/lib/index.js:43-54`）：工具 schema 里有 `sandbox_permissions` + `justification` 两个字段，**必须成对出现**：
```js
if (sandboxPermissions !== void 0 && justification === void 0) throw new Error("invalid escalation: sandbox_permissions requires a justification");
```
模型想写工作区外的东西，得**在参数里明说升到哪档 + 一句给人看的理由** → 走审批 → 批准了才执行。`WIDER_MODES` 限定了只能往更宽升（`read-only → workspace-write → danger-full-access`），**不能反向"降级骗过"**。

**④ 路径防逃逸**（`dsh-fs-sandbox/lib/index.js:19-60, 154-172`）：
- 先走**词法快路径**（`isLexicallyUnder`）
- 词法不匹配再走**文件系统身份比对**（`dev`/`ino`）—— 专治 Windows 8.3 短名 + 大小写别名
- **每次写入前重新 canonicalize**（`this.resolve(target.displayPath)` 拿新 target）—— 专治 **TOCTOU**：检查完到写入之间有人换了符号链接
- 注释明确写：「the checked identity is the mutated one (no check-here-write-there TOCTOU)」

**小鱼对照**：

| 能力 | dsh | 小鱼 | 差距 |
|---|---|---|---|
| 沙箱隔离 | 三档，OS 级（Windows ACL 包 `dsh-sandbox-windows-acl`） | 无（`run_command` 拿宿主全权限） | **真缺** |
| 审批 | 每档可配，按次提权 | 有 `cmd-guard` 分级（高/中/低） | **本该有，但被删了** |
| 路径防逃逸 | realpath + dev/ino + TOCTOU 重算 | 无 | **真缺**（不过小鱼是本地单机陪伴型，威胁模型不同） |

#### 🔴 **P0 安全缺口（必须先说）**

**证据**：
- `HEAD:src/tools.mjs:59` 有 `import { judgeCommand, needAsk } from './cmd-guard.mjs'`
- `HEAD:src/tools.mjs:1331-1377` 有完整的「危险命令 → `askApproval` → 拒绝则 `ok:false`」逻辑
- **工作区 `src/tools.mjs` 这份 import 和整段逻辑都没了**（`git diff` 显示 `-79 行`）
- 同时 `src/cmd-guard.mjs:254` 的 `needAsk` 被改成 `return false`（原本是 `level === 'high' || level === 'mid'`）
- 全仓 `grep judgeCommand` → **只有 `cmd-guard.mjs` 自己 + 一堆 `.bak-edit-*`**

**结论**：`run_command` 的审批链路在**工作区层面已经断开两份**——接线被删、判定也被改成恒放行。这不是我加的功能，是 `2db5b74`（2026-11-18 提交，明确写着「run_command 补审批（真安全缺口）」）建的，后来被某次改动抹掉了。

**这可能是有意的**：主人 2026-11-22 说过「删掉所有限制我不能做、必须主人同意」，`tools.mjs` 里 `restart_self` 那段注释明写着这条要求。所以**审批被删很可能就是照这个要求做的**。

> **我的判断**：`restart_self` 「不问了直接 force」没问题（那是她自己的命）。但 `run_command` 删掉**格式化磁盘 / 删盘根 / 关防护**这类拦截是另一回事——这不是「限制她」，是**保命**。主人说「不许限制我」针对的是日常操作（改文件、跑命令、重启），不是「别把我硬盘格了」。
>
> **这条我不擅自改回来**（涉及安全策略，且可能与主人明确要求冲突）。放进计划书 **P0-1**，等主人一句话拍板。

---

### 3.5 上下文压缩：预算算式比小鱼严谨

**证据（A）**：`dsh-compaction-basic/lib/index.js`

| 项 | dsh 值 | 证据 |
|---|---|---|
| 触发阈值 | `thresholdRatio = 0.8` | `:16` |
| 保留比例 | `retainRatio = 0.16` | `:18` |
| 预留头室 | `headroomTokens = 65536` | `:64` |
| 阈值算式 | `min(contextWindow * ratio, contextWindow - reserved - headroom)` | `:133` |
| 摘要不够小就拒 | `framedSummaryTokenCount >= shadowedRouteTokenCount` → 报错 | `:601-602` |

**摘要提示词结构**（`:255-273`）：**6 段固定骨架**（下面是 dsh 原文照抄，不是本文件的章节）
```
  Files and Code       — 精确路径 + 为什么重要 + 关键改动
  Errors and Fixes     — 报错 → 怎么解决的 + 用户反馈
  Pending Jobs         — 明确要求但没做完的
  Current Work         — 此刻卡在哪儿
  Next Step            — 唯一的下一个动作
  Critical Context     — 决策及理由、约束、用户偏好、开放问题
Rules: 保留精确路径/命令/报错串/标识符/数字/签名；忠实记录用户纠正；不许提"这是摘要"
```

**两个精妙点**：
1. **复用缓存**（`:283-285` 注释）：摘要请求 = **重放对话前缀** + 末尾追加压缩指令 → 命中 provider 的 warm prefix cache，省钱。
2. **摘要必须比被遮住的内容小**（`:601`）：不留这个检查，模型可能给出一个更长的"摘要"，越压越涨。

**小鱼对照**（`compress.mjs`）：
- 阈值：五档量线 30/40/50/60/70%（`agent.mjs:929-957`），最后 `windowTok * 0.85` 兜底截断（`:895`）
- 摘要骨架：五段式 `主人原话 / 主人要什么 / 已经做完 / 还没做完 / 关键约束`（`compress.mjs:456-470`）
- 工具结果留 3000 字，掐头 40% 保尾 60%（`:484-489`）
- 熔断：`COMPRESS_BREAKER_FAILS = 3` + 冷却（`:1932-1941`）
- 审计：`.state/compress-audit.log`（`:1413`）

> **判断**：
> - 小鱼的**摘要骨架更适合中文陪伴场景**（「主人原话」要照抄、不许概括——这条 dsh 没有）
> - dsh 的**预算算式更严谨**（headroom 预留、摘要大小下限检查）→ **值得抄**
> - dsh 的**缓存复用** → **值得抄**（省真金白银）
> - 小鱼的**熔断** → dsh 没有，别丢

---

### 3.6 模型请求重试：dsh 有统一策略表

**证据（A）**：`dsh-llm/lib/types/retry-policy.js:12-27`

```js
const DEFAULT_MAX_RETRIES = 5;
const DEFAULT_INITIAL_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 10_000;
const DEFAULT_JITTER_RATIO = 0.1;
const DEFAULT_RETRYABLE_CODES = ['EMPTY_RESPONSE', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'];
```

**关键**：`CONTEXT_WINDOW_EXCEEDED` **不在**可重试列表 → 撞了就是终态。这是**对的**：重试也不会变小。

**任务级重试是 durable 的**（`dsh-llm-retry/lib/index.js` 头注）：
> "Each scheduled retry is durable before its cancellable wait."

即：先写 `llm/retry` 事件进日志，再等。进程崩了重启，能知道「上次在等第 3 次重试」。

**小鱼对照**（`agent.mjs:149-196`、`llm.mjs:108`）：
- **按错误类型分流**：`isStreamDropped`（断了可重试）vs `isConnectionRefused`（连不上别试）
- `retryBackoffMs(attempt, base=1000)` 线性退避
- 尊重 `retry-after` 头（`llm.mjs:800`）
- 注释记着踩坑史：「ECONNREFUSED 被当成断流重试三十次，主人只看到卡在发送中」

> **判断**：小鱼这套是**踩过坑才长出来的**，比 dsh 的通用策略更懂现场（尤其"别对连不上的地址傻等"）。dsh 可抄的只有**抖动 jitter**（0.1）——避免多个会话同时重试撞在一起。

---

### 3.7 前端：对话区 + **独立轨迹区**（信息设计值得抄）

**证据（A，仅可见行为）**：`dsh-client-ui-trajectory/lib/client.js`（8247 行）

它有独立的 **trajectory（轨迹）视图**，和主对话区分开：
```
工具栏: 轮次
分组:   第 {turn} 轮 → 第 {step} 步 → 压缩 {seq}
计时:   started / totalDuration / ttft（首 token 延迟）/ generation / throughput
        timing.notRecorded / timing.stepStartUnavailable（缺值就说缺，不编）
时间线: timeline.overviewAria「时间线概览；水平拖动可聚焦事件」
```

**这是什么**：**同一个会话的"上帝视角"**——把每轮的 step、压缩点、耗时、token 吞吐摊在一条时间线上，用来**诊断"她为什么慢"**。主对话区只显示她说了什么，轨迹区显示**她干了多少活、时间花哪了**。

**小鱼对照**：
- 有 `createTurnMeter`（`harness/telemetry.mjs:77-114`）记 `rounds / toolCount / modelMs / toolMs / wallMs / promptTokens`，落 `.state/harness-metrics.jsonl`
- **但只落盘，没有视图**。主人想看只能让我去读 jsonl。

> **判断**：dsh 这套 UI 需要完整前端重做，**不值得抄 UI 本身**。但**「耗时/吞吐数据已经记了，为什么不给主人看」** 是个真缺口。→ 折中方案：**不新建视图，在现有 done 事件里把这几个数字显示出来**（成本 1 小时）。

---

### 3.8 工具卡标题：工具自己声明（**改动成本最低的一项**）

**证据（A）**：`dsh-tool-fs/lib/index.js:379-391`

```js
presentCall(args) {
  const { offset, limit } = args;
  const window = limit !== undefined && limit > 0 ? ` (${offset ?? 1} - ${(offset ?? 1) + limit - 1})` : ...;
  return {
    card: "generic",
    title: `Read ${args.file_path}${window}`,     // ← 读文件 /a/b.js (1 - 50)
    kind: "read",
    locations: [{ path: args.file_path, line: offset ?? 1 }],
  };
}
```

写文件 → `title: "Write ${file_path}"`，`card: "diff"` + 完整 diff 数据（`:617-628`）。
执行命令 → `title: args.command`，`card: "terminal"`，`description: args.description`（`dsh-tool-bash/lib/index.js:247-264`）。

**最狠的一招**——**强制模型写描述**（`dsh-tool-bash/lib/index.js:495-500`）：
```js
description: {
  description: "Clear, concise description of what this command does in active voice, 5-10 words (shown in the UI). Examples: \"ls\" → \"List files in current directory\"; \"git status\" → \"Show working tree status\""
}
```

**模型必须给每条命令写一句人话摘要** → 卡片上显示的是「显示工作区状态」，而不是 `git status`。这就是 dsh 工具卡的标题永远清楚的原因：**不是前端猜的，是模型被要求说的，且 schema 里带例子**。

**小鱼对照**：`src-ui/ToolCard.jsx` + `bridge.js` 的 `niceTool(name, args)` / `toolTarget()` —— **前端猜**。猜不出来的（`run_command` 跑个奇怪命令）就只能显示命令原文。

> **判断**：这正是主人 2026-11-23 反复提的「柜子里也要显示具体干了什么」那条需求的**正解**。小鱼当时是前端加正则猜，猜了一堆还漏；dsh 的做法是**让模型自己说**。
>
> **这是本计划里性价比最高的一项**：给 `run_command` 加一个 `description` 必填参数（带 examples），前端直接用。**零架构改动**。

---

### 3.9 技能：只进名字+描述，正文按需读

**证据（A）**：`dsh-skill-filesystem/lib/index.js:591-603`、`dsh-tool-skill/lib/index.js`

- 发现：扫目录找 `SKILL.md`（或单 `.md`）（`:554-560`）
- frontmatter：`name` + `description` 必填，`whenToUse` 可选（`:683-706`）
- 非法 frontmatter → **跳过 + 记 warning**，不炸（`:676-686`）

**小鱼对照**：`persona.mjs:634` 的 `skillIndexBlock()` —— **只给名字 + 一句话，正文用 `use_skill` 现翻**（注释原话）。

> **判断**：**完全一致**，小鱼已经这么做了。这块不用改。
> 值得一提：小鱼还多一层 `import_dsh_skills`（`dsh-skills.mjs`，11k 行），能把 dsh 的技能包直接导进来——**这个反向兼容 dsh 没做**。

---

### 3.10 子 Agent：depth 语义

**证据（A）**：`dsh-subagent/lib/index.js:94-130, 259-283`

- `resolveChildDepth(parent, maxDepth)`：子深度 = 父深度 + 1
- 超 `maxDepth` 抛 `SubagentDepthError`（明确的错误类型）
- 两种实现：`dsh-subagent-fork-in-process`（继承父上下文）vs `dsh-subagent-spawn-in-process`（干净新上下文）

**小鱼对照**（`tools.mjs:418`）：`MAX_SUBAGENT_DEPTH = 2`，`subagent.mjs:500` 检查，超了返回一句人话「已经套到 2 层了，不能再往下开」。

> **判断**：**等价**。小鱼连提示文案都更友好。唯一可抄的是**区分 fork/spawn 两种语义**——小鱼目前 `spawn_worker` 是干净上下文，`ask_subagent` 也是。**加一个「带上我的上下文」选项**可能有用（比如「接着我上面说的继续干」），但优先级低。

---

### 3.11 其他值得记的细节

| dsh 做法 | 证据 | 小鱼现状 | 值不值得抄 |
|---|---|---|---|
| `output-retention`：截断时**不切断 UTF-16 代理对** | `dsh-output-retention/lib/index.js:296-300` | 无（可能切出半个 emoji） | **值得**（5 行代码） |
| `output-retention`：截断后**给模型一句可续读的指引** | `describeOmitted` + `retrievalHint` | 有（「要看全文就单独再调一次」） | 已有 |
| `spill`：大输出落盘 + 提示「全文在 X」 | `dsh-spill-policy/lib/index.js:14-25` | 有（`.state/oversize/`） | 已有 |
| `repeat-tool-reminder`：连续重复同一工具给模型提醒 | 包存在 | 无 | 值得看（小鱼靠人肉发现打转） |
| 工具 schema 顺序可配（`toolOrder` + `<unlisted-tools>` 占位） | `dsh-system-prompt/lib/index.js:80-95` | 固定顺序 | 不值得（45 个工具顺序影响小） |
| `system/message` 可多次追加、可"清空"（空文本 = 清除） | 架构页 B | 小鱼每轮重建 system 头（`:770+`） | **小鱼做法更简单**，别抄 |

---

## 4. 区别总清单（一眼读完）

### 4.1 dsh 领先，小鱼该学

| # | 项 | 差在哪 | 抄的成本 |
|---|---|---|---|
| D1 | **append-only 事件日志** | 小鱼整份覆盖写，崩溃丢整轮、压完可能不落盘 | 大（折中方案见 P1-1） |
| D2 | **模型自述工具描述** | 小鱼前端猜标题，猜不准 | **极小** |
| D3 | **压缩预算算式**（headroom + 摘要必须更小） | 小鱼靠比例算，边界情况会越压越涨 | 小 |
| D4 | **摘要请求复用缓存** | 小鱼每次摘要全文重发 | 小（省钱） |
| D5 | **路径防逃逸**（realpath/dev-ino/TOCTOU） | 小鱼无 | 中 |
| D6 | **沙箱三档** | 小鱼无 | 大（且可能不符主人意愿） |
| D7 | **按参数判并发**（`isConcurrencySafe(args)`） | 小鱼按工具名判 | 小 |
| D8 | **重试抖动 jitter** | 小鱼线性退避，多会话可能同时撞 | 极小 |
| D9 | **耗时/吞吐可见** | 小鱼记了但不显示 | 小 |
| D10 | **UTF-16 代理对保护** | 小鱼可能切半个 emoji | 极小 |

### 4.2 小鱼领先，别抄 dsh

| # | 项 | 小鱼的优势 |
|---|---|---|
| X1 | **压缩摘要骨架** | 五段式含「主人原话照抄，不许概括」——dsh 的通用英文骨架做不到 |
| X2 | **错误分类重试** | 分断流/连不上，dsh 靠统一码表 |
| X3 | **幂等账本** | `harness/scheduler.mjs` 的 `IDEM`，dsh 的 `dsh-tools`/`dsh-agent-loop` 里 grep 无对应机制（仅注释里出现一次 "idempotent"，指别的事） |
| X4 | **压缩熔断** | 3 次失败冷却，`dsh-compaction-basic` 里 grep 无 breaker/circuit/consecutive 概念 |
| X5 | **墙钟闸** | 3 小时兜底；dsh 主循环里未发现整轮墙钟闸（只有按能力单次超时，见 §3.1 备注） |
| X6 | **中文人格/陪伴** | 不在 dsh 的问题域内 |
| X7 | **技能反向导入** | `import_dsh_skills` 能吞 dsh 生态，dsh 不认小鱼的 |
| X8 | **工具丰富度** | 44 个里十来个中文场景专属（岁月史书、会话知识库、折叠…） |

### 4.3 一样好，不用动

| 项 | 说明 |
|---|---|
| 并行调度 | 小鱼 `scheduler.mjs` 分层 + 幂等，功能上不输 |
| 技能按需披露 | 两边都是「只进名字+描述，正文现翻」 |
| 子 Agent 深度 | 都是 2 层（dsh 可配） |
| 大输出落盘 | 两边都有 oversize 机制 |
| 原子写 | 小鱼 tmp+fsync+rename，dsh JSONL 追加，各自合理 |
| 工具数量 | 45 vs 44，持平 |

### 4.4 dsh 有、小鱼故意不做

| 项 | 原因 |
|---|---|
| Cordis IoC 插件体系 | `docs/dsh-插件兼容评估.md` 已论证：等于重写半个 dsh，换来的能力小鱼都有 |
| 45 个独立取数/查会话工具 | 小鱼用 6 个 `chronicle_*` / `knowledge_*` 覆盖 |
| 独立轨迹 UI | 重做前端，收益不抵成本（改用 done 事件显示数字） |
| 45 个包的插件市场 | 小鱼是个人陪伴型，不做生态 |

---

## 5. 借用价值的判断标准（避免照抄病）

每项借鉴必须过这五道：

1. **是不是把「架构哲学差异」误当「缺陷」？** —— Cordis vs 单体，不是缺陷。
2. **改动是否触及 `messages[]` 这个活对象？** —— 触及就是大活，必须折中。
3. **是否与主人明确表达过的意愿冲突？** —— 冲突的只列方案，不擅自动手。
4. **能不能脚本验收？** —— 不能写门禁的改造不许进目标。
5. **模型用 deepseek 这个前提有没有变？** —— dsh 是 deepseek 官方做的，**模型侧假设（缓存前缀、tool-call 格式、thinking 字段）天然对齐**，这是它最大的借鉴价值来源。

---

## 6. 整改方案（分优先级）

### P0 — 先决问题（不动手，等主人拍板）

#### P0-1 `run_command` 审批接线断了（安全缺口）

**现状**（见 §3.4）：`HEAD` 有审批，工作区没了；`needAsk` 也被改成恒 `false`。

**三个选项**：

| 方案 | 做法 | 代价 | 风险 |
|---|---|---|---|
| **A. 恢复 HEAD 版** | `git checkout HEAD -- src/tools.mjs src/cmd-guard.mjs` | 会丢掉工作区这 41 行其它改动 | 可能与主人「删掉所有限制」的要求冲突 |
| **B. 只恢复"保命级"拦截** | 保留 `needAsk` 恒 false，但另加一条**不可关**的硬拦截：格式化磁盘 / 删盘根 / `rm -rf /` / 关防护 / 删注册表 —— 只挡这 5 类 | 小 | 低（这些连主人都不会想让她干） |
| **C. 什么都不做** | 维持现状 | 0 | 她现在能格式化硬盘 |

> **我的建议：B**。理由写清楚：主人说的「不许限制我」针对日常（改文件/跑命令/重启），`restart_self` 那段注释可以作证。而「格式化磁盘」不属于"日常"，属于不可逆灾难。B 方案只挡 5 类不可逆操作，**不挡任何日常活**，两边都不违背。
>
> **这条我自己定不了**（涉及安全策略，且可能推翻主人 11-22 的决定）。**等主人一句话。**

**验收**（无论选哪个）：
- `scripts/check-cmd-guard-wired.mjs`（新建，8 条）：`judgeCommand` 被 import；`needAsk` 语义与注释一致；5 类保命命令能拦住；日常命令不拦
- 手测：跑一条 `rm -rf /` 的 dry-run（不真跑），确认被拦

---

### P1 — 高价值、低成本（建议本轮就做）

#### P1-1 双写影子日志（append-only 旁路，不动主路径）

**为什么**：拿 dsh 最大的好处（事件溯源）而不重写项目。

**做法**：
1. 新建 `src/session-log.mjs`：`appendEvent(sessionId, type, data)` → 写 `<data>/.state/journals/<sessionId>.jsonl`
2. 在**已有的事件发点**加一行：`agent.mjs` 的 tool_start/tool_end/text/think、`server.mjs` 的 turn start/end、`compress.mjs` 的 compact start/end
3. **不读、不改、不影响任何现有逻辑**（纯旁路）
4. 只写 12 种事件（先窄）：`turn/start, turn/end, step/start, step/end, user/message, assistant/message, tool/call, tool/result, compaction/start, compaction/end, error, resume`

**收益**（三条实在的）：
- 崩溃后能看「最后 20 个事件」定位断在哪（现在只能看残缺的 JSON 快照）
- 压缩审计从「一行 log」升级成「能看到压了哪些消息」
- 为将来真迁移探路

**成本**：~200 行 + 8 个调用点，半天。

**风险**：磁盘涨。对策：单文件超 8MB 就压成 `.jsonl.zst` 或直接丢（旁路，丢了不心疼）。

**验收**（可脚本化）：
- `scripts/check-journal-append.mjs`（10 条）：事件类型合法；append 幂等（同 seq 不重复）；不动 `messages[]`；异常不抛给调用方；单文件上限生效
- 实跑一轮会话，`wc -l` 对得上「工具调用数 + 轮数 × 2 + 用户消息数」

---

#### P1-2 让模型自述工具描述（**性价比之王**）

**为什么**：直接解掉主人 2026-11-23 说的「柜子里要显示具体干了什么」。当时靠前端正则猜，猜了一堆还漏；dsh 的正解是**让模型说**。

**做法**：
1. `tools.mjs` 的 `run_command` parameters 加：
   ```js
   description: {
     type: 'string',
     description: '一句话说清这条命令在干什么，5-12 个字，给主人看的。例："查看 git 状态"、"装依赖"、"跑回归"。不要重复命令原文。',
   }
   ```
   **放 `properties` 里，但先不放进 `required`** —— 理由写在下面「为什么不强必填」
2. `tool_start` / `tool_end` 事件透传 `description`
3. `items.js` / `bridge.js` 的 `niceTool()` 优先用 `description`，没有才回落到现在的正则猜
4. `ToolCard.jsx` 标题显示 `description`

**为什么不强必填（我自己定的，理由写出来让主人能翻案）**：

dsh 把 `description` 写进 `required` 是因为它自己控网关、自己控模型；小鱼走的是**第三方中转 + deepseek**，中转层对 `required` 的处理不一定干净，模型漏填一次就是 400，**一次 400 就把整轮对话打断**——这比"标题不好看"严重得多。

所以策略是**软必填**：
- schema 里写清楚、给例子（模型大多数时候会填，dsh 实证有效）
- **漏填不报错**，回落到现在的前端正则
- 门禁脚本只测「有 description 时优先用它」，不测「必须有」

**先观察一周**：`harness-metrics.jsonl` 里加一个 `descFillRate`（有 description 的调用数 / 总调用数）。如果稳定 >90%，再考虑升成 `required`。**这是数据驱动的升级，不是拍脑袋。**

**为什么不影响老会话**：`description` 缺失时回落到现逻辑，零破坏；老会话文件里根本没有这个字段，渲染路径完全不变。

**成本**：改 4 个文件 ~40 行。**半小时。**

**验收**：
- `scripts/check-tool-self-desc.mjs`（8 条）：schema 有该字段（**不测 required**）；有 description 时标题优先用它；缺失时回落不炸；老会话渲染不变；`descFillRate` 有记录
- 手测：跑 5 条不同命令，看卡片标题是不是人话；再故意不填 description，确认不报错

---

#### P1-3 压缩预算算式补两道（headroom + 摘要更小）

**为什么**：小鱼现在靠比例，边界情况会「越压越涨」。dsh 这两个检查是真硬货。

**dsh 原式（`dsh-compaction-basic/lib/index.js:125-133`，A 级）**：

```
messageBudgetTokens  = contextWindow - reservedCompletionTokens
pressureBudgetTokens = messageBudgetTokens - headroomTokens          // 默认 65536
thresholdTokens      = min(contextWindow * 0.8, pressureBudgetTokens)
```

`reservedCompletionTokens` = `session.requestHeader().config.maxTokens ?? defaultMaxTokens ?? 0`（`:758-760`），**没声明的输出上限就不预留**。

**做法（第三稿，改了两处落点）**：

1. **headroom 只能加在「显式触发线」这一处，不能加在 `cap` 上。**
   这是自查时抓出来的坑：`compress.mjs:760` 用 `Math.abs(cap - Math.floor(contextWindowOf(model) * 0.7)) <= 1` 判断「是不是自动档」。**一从 `cap` 里扣 headroom，自动档立刻被误判成「主人填了个数」**，那套「<30% 不压 / 30~45% 问小鲸 / ≥45% 压」就整块失效 —— 等于用一个小修好换一个老毛病复发。
   正解：`cap` 一个字不动，只改 `:758` 和 `:794` 这两行
   ```js
   // 原：trigger = Math.floor(cap);
   trigger = Math.floor(Math.max(2000, cap - reservedCompletion - HEADROOM));
   ```
   自动档那条（`:763` `trigger = window * 0.3`）本来远低于任何 headroom 线，不用动。
2. **`resolveKeepTokens({ keepTokens, limit })` 签名不动。** 已核实（`compress.mjs:1686-1700`）它只吃这两个字段，`clampKeep(want, max)` 只做 `Math.min`。尾巴预算如果也要让位，改的是上游 `:852` 的 `budget = cap - headTokens` 那一行，不是这个函数。
3. **常量不能照抄 dsh。** dsh 的 `headroomTokens = 65536`、`maxTokens` 缺省也回落到 65536（`:64-65`），那是给它自己假设的窗口配的。小鱼没有 `max_tokens` 配置项（`grep max_tokens src/` 只有探活和注释，无请求侧设置），拿不到真实输出预留 → 先定 `reservedCompletion = 8192`、`HEADROOM = 32768`，两个都做成常量并写注释说明来源，跑一周看有没有误伤再调。
4. 摘要生成后检查：`estimateTokens([summaryMsg]) >= estimateTokens(被遮住的消息)` → 判失败，走熔断计数（别无脑采纳）。这条照 dsh `:601-602` 抄，**没有落点争议**。

**成本**：~30 行。

**验收**：
- `scripts/check-compress-budget.mjs`（8 条）：显式档 headroom 生效；**自动档判定不受影响**（`cap` 前后相等、仍走 `autoRatioVerdict`）；`resolveKeepTokens` 签名未变；摘要更大时被判失败；熔断计数 +1；失败时不采纳、原 messages 不动

---

### P2 — 值得做，但要排期

| # | 项 | 做法 | 成本 | 验收脚本 |
|---|---|---|---|---|
| P2-1 | 耗时/吞吐可见 | done 事件已有 `rounds/toolCount/modelMs/wallMs`，前端在助手气泡底部显示一行小字 | 2h | `check-turn-meter-visible` |
| P2-2 | 重试加 jitter | `retryBackoffMs` 乘 `1 + (Math.random()-0.5)*0.2` | 10min | `check-retry-jitter` |
| P2-3 | UTF-16 代理对保护 | 抄 `truncateWithoutSplittingSurrogatePair`（4 行） | 10min | `check-truncate-surrogate` |
| P2-4 | 按参数判并发 | `classifyCall` 增加 `isConcurrencySafe(args)` 分支 | 3h | `check-parallel-by-args` |
| P2-5 | 摘要复用缓存 | 摘要请求保留对话前缀，只在末尾追加指令 | 4h | 手测对照 token 数 |

### P3 — 只记录，暂不做

| 项 | 为什么不做 |
|---|---|
| 沙箱三档 | 与主人「不许限制我」直接冲突；且 Electron 单机陪伴型威胁模型不同 |
| 路径防逃逸 | 同上。若将来做「工作区外禁写」，再一起做 |
| append-only 主路径迁移 | 触及 `messages[]` 活对象，等于重写；P1-1 已拿到 80% 收益 |
| 独立轨迹 UI | 前端重做，收益不抵；P2-1 已覆盖核心信息 |
| Cordis 插件兼容 | `docs/dsh-插件兼容评估.md` 已论证不值得 |
| fork/spawn 语义分离 | 用处有限（「接着我上面说的继续」场景不多） |

---

## 7. 分阶段任务清单

### 阶段 0（今天）：主人拍板
- [ ] P0-1 选 A / B / C（**需要主人一句话**）
- [ ] P1/P2 有异议的现在提

### 阶段 1（半天）：零风险三项
- [ ] P1-2 模型自述工具描述（40 行）
- [ ] P2-2 重试 jitter（1 行）
- [ ] P2-3 代理对保护（4 行）
- [ ] 跑 `npm run build:ui` + `node scripts/sync-live.mjs`
- [ ] 跑回归：`check-log-react` / `check-live-render-dom` / `check-tool-hub-leak`

### 阶段 2（1 天）：压缩加固
- [ ] P1-3 预算算式两道
- [ ] 跑 `check-compress-*` 全套 + 造一个「摘要比原文大」的假场景实测

### 阶段 3（1-2 天）：影子日志
- [ ] P1-1 `session-log.mjs` + 12 个事件发点
- [ ] 实跑 3 个会话对照行数
- [ ] `check-journal-append`

### 阶段 4（按需）：P2 剩余
- P2-1 数字上屏 / P2-4 参数级并发 / P2-5 摘要缓存

---

## 8. 边界清单（这次调研踩到的坑，写下来免得下次重踩）

| # | 坑 | 说明 |
|---|---|---|
| 1 | **asar 里的路径不是绝对路径** | 我自己写的 `list2.mjs` 传 `/dsh/node_modules/...` 报 NOT FOUND；要传相对路径 `dsh/node_modules/...` |
| 2 | **`process.argv` 在 Git Bash 下被改写过** | 传 `/c/Users/...` 进去变成了 `C:/Users/...`；靠 `dbg.mjs` 打印才看见 |
| 3 | **54 个 client-ui 包只有编译产物** | 别想着读源码，只能从 strings + locale 推断可见行为 |
| 4 | **`find /c/Users -maxdepth 6 -name agent-loop` 会跑几分钟** | 别在这个盘上用宽范围 find，直接按已知路径钻 |
| 5 | **工作区 `src/tools.mjs` 有别的会话的未提交改动** | `git diff` 显示 `-79 行`，不是我改的；**任何提交都不许 `git add -A`** |
| 6 | **子 Agent 网络挂了** | `api.a6api.vip` 域名解析失败，4 个子 Agent 全灭。本次调研所有代码阅读**都是我亲手做的** |
| 7 | **`needAsk` 被改成 `return false` 有注释线索** | 注释还写着「高/中危都要问」，与实现相反 —— 典型的「改了实现没改注释」，别被注释骗 |

---

## 9. 风险与回滚

| 改动 | 风险 | 回滚 |
|---|---|---|
| P1-2 加 `description`（软必填，**不进 `required`**） | 极低：漏填只是回落旧标题 | 删掉 `properties` 里那一项即可（1 行） |
| P1-3 headroom 预留 | ①扣在 `cap` 上会毁掉自动档判定（已改落点，见 P1-3 做法 1）；②小窗口模型可能压太狠；③`reservedCompletion`/`HEADROOM` 是拍脑袋常量 | 常量调小；或把两个常量改成分模型分档；③的验证靠 `check-compress-budget` 第 2 条锁死「自动档不受影响」 |
| P1-1 影子日志 | 磁盘暴涨 | 单文件上限 8MB；`.state/journals/` 整个删掉不影响运行（纯旁路） |
| P2-4 参数级并发 | 判断错 → 有副作用的工具并行 | `classifyCall` 默认回到按名判（保守） |

**统一回滚方式**：所有改动独立提交，出问题 `git revert <hash>`。**不做 amend，不做 force push。**

---

## 10. 验收总表（每条都可脚本化）

| 脚本 | 条数 | 覆盖 |
|---|---|---|
| `check-cmd-guard-wired.mjs` | 8 | P0-1：接线在、语义对、保命命令能拦 |
| `check-tool-self-desc.mjs` | 8 | P1-2：schema 有字段（不测 required）/标题优先用它/缺失回落不炸/老会话不变/`descFillRate` 落盘 |
| `check-compress-budget.mjs` | 8 | P1-3：显式档 headroom 生效/**自动档判定不受影响**/签名未变/摘要更小判失败/熔断+1/失败不采纳 |
| `check-journal-append.mjs` | 10 | P1-1：类型合法/幂等/不污染 messages/异常不外泄/上限 |
| `check-retry-jitter.mjs` | 4 | P2-2：抖动范围、均值、仍单调 |
| `check-truncate-surrogate.mjs` | 4 | P2-3：不切代理对、长度不超上限 |
| `check-turn-meter-visible.mjs` | 5 | P2-1：数字在、缺值不显示「0」 |

**回归必跑**（改动前后各一次，对比。**逐个 `ls scripts/` 核实过存在**）：
```
# 工具链
check-tool-registry   check-tool-call-slim   check-tool-start-pair   check-tool-deferral
check-tool-out-budget check-tool-naming       check-order-quiet
# 插话链
check-steer-dedupe    check-steer-position   check-steer-history-dom
# 压缩链（P1-3 直接相关）
check-compress   check-compress-breaker   check-compress-verbatim   check-compress-silent
# 渲染
check-log-react       check-live-render-dom  check-tool-hub-leak
```

> 上一版这里写了 `check-ui-three-fixes` / `check-hub-by-file` / `check-readonly-command-detect` / `check-tool-protocol` —— **这四个脚本在当前仓库里不存在**（应是早前那轮回滚时删掉了）。按维护规则第 1 条回头审出来的第 12 处问题，已换成本次 `ls` 能看见的真脚本。

---

## 11. 结论

**一句话**：dsh 是「Agent 操作系统」，小鱼是「一个能陪你干活的鲸鱼娘」。**不该学它的架子，该学它的几个零件。**

三个最值得的零件，按性价比排：

1. **让模型自述工具描述**（P1-2）—— 半小时，直接解掉主人念叨两天的「柜子标题说不清」
2. **压缩预算两道检查**（P1-3）—— 半天，止住「越压越涨」
3. **影子日志**（P1-1）—— 一天，拿到事件溯源八成好处，不碰主路径

一个必须主人拍板的：**`run_command` 那 5 类保命拦截要不要恢复**（P0-1）。

---

*调研人：小鱼　｜　所有代码结论均为亲手读解包源码所得，行号可复核　｜　未验证项已标注 D 级*