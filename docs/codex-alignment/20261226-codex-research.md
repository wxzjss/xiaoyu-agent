# Codex 源码研读（2026-12-26）

> 来源：`C:/Users/35453/Desktop/codex-main/codex-rs`。下文路径均相对该目录（另有说明除外）。
> 说明：这是一份较新的 Codex 快照。提示词主体已不在 `core/*.md`，而是随模型目录下发（见 1）；`core/gpt_5_codex_prompt.md`、`core/gpt_5_2_prompt.md` 等仍存在，但在 `codex-rs` 内 grep 不到任何 `include_str!`/文件名引用，判断为历史遗留，仅可作风格参考。

---

## 1. 提示词（prompt）

**做法**
- 基础指令按模型下发：`models-manager/models.json` 每个模型有 `model_messages.instructions_template`（一段 17–26KB 的字面文本），另有 `persistent_instructions / tools / approvals / collaboration_modes / multi_agent / permissions / token_budget` 等子族。`prompts/src/model_messages.rs` 按族惰性解析，缺失时回落到内置默认（如 `persistent_mode.md`）。
- 指令结构（以 `gpt-6.2-sol` 为例，按标题顺序）：Personality → Writing style → Intermediate commentary → Final answer → Rules for getting work done → When to ask the user for permission → Autonomy and persistence → Frontend Design Guidance → Coding Style → Working with the user（含 Formatting rules / Visualizations）→ Other instructions → Using skills → Plugins and Apps。
- 对话双通道：`commentary`（过程播报）与 `final`（终答）分开；消息带 `phase: Commentary | PartialAnswer | FinalAnswer`。
- final answer 硬要求：必须复述"没有明确指示时做的决定/工作里的缺陷"；终答要自包含、不依赖已被折叠的 commentary；不复述显而易见的流程；文件引用写成可点击的 `[a.py](/abs/path:12)`，禁止 `file://`、禁止行区间；列表/标题之间必须空行。
- AGENTS.md：从 cwd 向上找 `project_root_markers`（默认 `.git`）确定项目根，再自根向下到 cwd 逐层收集并拼接，不越过项目根；每层 `AGENTS.override.md` 优先于 `AGENTS.md`，找不到再用 `project_doc_fallback_filenames`；总预算默认 32KiB，超出按剩余预算截断；用户级指令取自 `$CODEX_HOME/AGENTS.override.md` → `$CODEX_HOME/AGENTS.md`（非空即用、命中即停）。
- 注入形态：AGENTS.md 不是塞进 system，而是作为 user 角色片段 `# AGENTS.md instructions for {dir}\n\n<INSTRUCTIONS>…`，带 `content kind = agents_md.instructions` 元数据，便于识别、压缩时保留/替换。
- 环境上下文：`EnvironmentsState` 汇总 cwd、shell、文件系统权限（`<filesystem><workspace_roots>…<entry access=…>`）、网络、日期/时区、子智能体名单；系统提示外的一切"世界状态"由 `world_state` 各 Section 的 `render_diff` 只输出与上一轮快照的**差异**（新增/替换/移除通知），而不是每轮重发全文。

**证据**
- `models-manager/models.json:182`（gpt-6.2-sol）、`:256`（instructions_template 一行约 26KB）
- `prompts/src/model_instructions.rs:8-17`；`prompts/src/model_messages.rs:99-102`、`:63-67`（提醒模板与 `PERSISTENT_INSTRUCTIONS`）
- `prompts/templates/persistent_mode.md:1-13`（主动跟进、禁止重复消息）
- `protocol/src/models.rs:1066-1076`（MessagePhase）
- `core/src/agents_md.rs:5-22`（发现规则）、`:48-57`（文件名与预算提示）、`:215-300`（实现）
- `core/src/config/mod.rs:295`（`AGENTS_MD_MAX_BYTES = 32 KiB`）
- `codex-home/src/instructions/mod.rs:12-13`、`:39-45`（用户级 override 优先）
- `core/src/context/user_instructions.rs:26-41`（`# AGENTS.md instructions` + `<INSTRUCTIONS>`）
- `core/src/context/world_state/environment.rs:100-160`；`core/src/context/environment_context.rs:172-195`
- `core/src/context/world_state/mod.rs:106-113`（Placement）、`:452-510`（`WorldStateSection::render_diff`）

**可借鉴点**
1. 把"人设/写作风格/终答规范"做成可替换的模板文本，与运行时拼装代码分离；不同模型/场景只换模板，不改逻辑。
2. 终答规则写成可检查的硬条款（自包含、披露假设、链接格式、空行规则），比"简洁清晰"这种形容词有效。
3. 环境/权限/工具清单属于"世界状态"，用快照 diff 增量注入，能显著省 token，也天然避免重复。

---

## 2. 工具（tools）

**做法**
- 内建工具在 `spec_plan.rs` 按组注册：shell 组（`exec_command`、`write_stdin`）；MCP 资源组；工具组（`update_plan`、`request_user_input(_async)`、`send_message_to_user_async`、`request_permissions`、`config list/update`、`new_context_window`、`get_context_remaining`、`current_time`、`sleep`、`list_available_plugins_to_install`、`request_plugin_install`、`apply_patch`、`test_sync`、`view_image`）；协作组（`spawn_agent / send_message / followup_task / wait_agent / stop_agent / list_agents / list_agent_models`）；宿主工具 `web_search`（`ToolSpec::WebSearch`，按 cached/indexed/live 模式生成）；`tool_search` 做渐进披露，未直接暴露的工具标 `ToolExposure::Deferred`。
- schema 各自独立成文件：`exec_command` 参数 `cmd(必填)/workdir/tty/yield_time_ms/max_output_tokens/shell/login/environment_id` + 审批参数，返回 `output` 或 `session_id`；`write_stdin` 参数 `session_id(必填)/chars/yield_time_ms/max_output_tokens`；`update_plan` 参数 `explanation?` + `plan[{step,status: pending|in_progress|completed}]`，描述里写明"同一时刻至多一个 in_progress"；`apply_patch` 是 **freeform 工具**（非 JSON），用 Lark 文法约束 `*** Begin Patch / Add File / Update File / Move to / @@ / + - 空格`；MCP 工具命名为 `mcp__{server}__{tool}`，审批走 elicitation。
- 审批策略 `AskForApproval`：`untrusted`（未受信任项目，除非 execpolicy 规则放行否则都问）、`on-request`（模型自行决定何时问，默认）、`granular{ sandbox_approval, rules, skill_approval, request_permissions, mcp_elicitations }`（false=自动拒绝而不是弹窗）、`never`（从不问，失败直接回给模型）。
- 沙箱策略 `SandboxPolicy`：`danger-full-access`、`read-only{network_access}`、`external-sandbox{network_access}`、`workspace-write{writable_roots, network_access, exclude_tmpdir_env_var, exclude_slash_tmp}`；`WritableRoot` 强制 `.git`、`.codex` 等子路径只读，防止改 hooks 提权。
- 策略会写进提示词：按 `sandbox_mode` 选 `read_only/workspace_write/danger_full_access.md`，按 `approval_policy` 选 `never/unless_trusted/on_request…md`，再拼入实际可写根、已批准前缀、被拒读路径；路径总量上限 32KiB，按整条省略。
- 审批交互是 server→client 请求：`item/commandExecution/requestApproval`、`item/fileChange/requestApproval`、`item/permissions/requestApproval`；决策 `Accept / AcceptForSession / AcceptWithExecpolicyAmendment / ApplyNetworkPolicyAmendment / Decline / Cancel`。
- 输出截断：统一 `TruncationPolicy::Bytes(n) | Tokens(n)`（模型默认 `truncation_policy: {mode: tokens, limit: 10000}`），超限时头部插入 `Warning: truncated output (original token count: N)\nTotal output lines: M` 并做中段截断；另加 20% 序列化余量；错误详情单条 ≤256B、总计 ≤512B。

**证据**
- `core/src/tools/spec_plan.rs:1478-1500`（`add_core_tool_sources`）、`:1572-1580`、`:1657`、`:1859`、`:1872`、`:1904-2100`（多智能体）
- `core/src/tools/handlers/shell_spec.rs:34-119`、`:138-165`；`plan_spec.rs:10-58`；`apply_patch_spec.rs:7-30`；`core/assets/tools/apply_patch.lark:1-17`
- `core/src/tools/hosted_spec.rs:14-45`；`spec_plan.rs:581-610`（tool_search 曝光）
- `protocol/src/protocol.rs:1167-1190`（AskForApproval）、`:1254-1300`（SandboxPolicy）、`:1310-1330`（WritableRoot）
- `prompts/src/permissions_instructions.rs:41-86` 及 `prompts/templates/permissions/**`
- `app-server-protocol/src/protocol/common.rs:2026-2053`；`app-server-protocol/src/protocol/v2/item.rs:76-110`
- `protocol/src/protocol.rs:3970-3993`；`utils/output-truncation/src/lib.rs:50-70`；`protocol/src/openai_models.rs:494`（truncation_policy 字段）

**可借鉴点**
1. 每个工具一份 schema 文件 + 一句"何时用"的描述；有副作用的工具才带审批参数。
2. 审批三态（问/自动拒/自动放）+ 沙箱三档（只读/工作区可写/全开）是正交的，且都显式写进提示词，模型知道当前边界。
3. 截断要"告诉模型被截了多少、原来多大"，并保留头尾、截中段。

---

## 3. 上下文与压缩（compaction）

**做法**
- 触发：每步算 `ContextWindowTokenStatus`。`active_context_tokens` 来自历史累计；自动压缩上限 `auto_compact_token_limit()` 缺省 = `context_window × 90%`（有配置则取 min(配置, 90%)）；硬上限 = `context_window × effective_context_window_percent/100`（默认 95%）。`token_limit_reached = scopeTokens ≥ 缓冲后上限 || active ≥ 硬上限`；另有 `model_post_turn_compact_threshold_percent` 支持"回合末按百分比提前压缩"。压缩范围可配 `Total` 或 `BodyAfterPrefix`（只算初始前缀之后新增的 token）。gpt-6.2-sol：窗口 500000 → 自动阈值约 450000。
- 压缩提示词：`prompts/templates/compact/prompt.md` 全文——"你正在做 CONTEXT CHECKPOINT COMPACTION，为接手的 LLM 写交接摘要：当前进度与关键决定、重要上下文/约束/用户偏好、剩余待办与明确下一步、继续工作所需的关键数据/示例/引用；简洁、结构化"。可由 `config.compact_prompt` 覆盖。
- 结果拼装：`summary_text = SUMMARY_PREFIX + 模型最后一条 assistant 文本`；`SUMMARY_PREFIX` 是一段固定英文交接前言（"Another language model started to solve this problem… use this summary to assist with your own analysis"），摘要本身以 **user 消息** 形式写回历史，并靠前缀识别（`is_summary_message`）。
- 保留内容：`build_compacted_history` 先保留必须保留的项，再从**最新往前**挑真实用户消息，预算 `COMPACT_USER_MESSAGE_MAX_TOKENS = 20000` token；超出预算的消息只保留能放下的文本前缀，丢弃图片/音频并标记"来源不完整"。摘要永远放最后；重建的初始上下文（系统前缀、环境、工具等）用 `insert_initial_context_before_last_real_user_or_summary` 插在"最后一条真实用户消息"之前。
- 压缩是一个可见生命周期：发 `TurnItem::ContextCompaction` 的 started/completed，走 pre/post compact hooks，支持"手动 / 自动 / 异步预压缩（在 PreTurn/PostTurn 且用量超过 `async_compaction_threshold_percent` 时后台先算好）"；token-budget 模式下则跳过模型摘要直接开新窗口。
- 将满提醒：可向模型注入 `Your context window is nearly exhausted (only {n} tokens remaining) and will be automatically reset… notes and history items will be persistent across windows`。
- 落盘：rollout 是 JSONL，每行 `{timestamp, ordinal?, …item}`（item 扁平展开）；`RolloutItem` 变体含 `SessionMeta / ResponseItem / Compacted(CompactedItem) / TurnContext / TokenUsageRecord / WorldState / EventMsg / DynamicToolsUpdated / RetainedContext` 等。`CompactedItem` 保存摘要文本、`replacement_history`、窗口编号与窗口 id、以及 `latest_token_usage_record`（让 resume 不必回扫历史就能恢复用量）。

**证据**
- `core/src/session/context_window.rs:29-47`、`:115-175`
- `protocol/src/openai_models.rs:502-508`、`:627-638`（90% 推导）
- `prompts/templates/compact/prompt.md:1-9`；`prompts/templates/compact/summary_prefix.md:1`
- `core/src/compact.rs:71`、`:283-296`、`:436`、`:651-700`、`:712-760`、`:766-880`
- `core/src/compact_token_budget.rs:19-66`；`core/src/session/async_compaction.rs:47-90`
- `prompts/src/model_messages.rs:63-66`（将满提醒）
- `rollout/src/recorder.rs:70-80`；`history/src/lib.rs:476-500`（RolloutItem）、`:647-667`（CompactedItem）、`:726-734`（RolloutLine）

**可借鉴点**
1. "摘要 + 最近 N token 真人消息原文"是最稳妥的压缩产物；给原文留明确预算（我们可照 20000 或按窗口比例），比只留摘要不丢用户原话。
2. 摘要前缀固定且可识别，才能防止二次压缩把摘要当用户话再摘一遍。
3. 压缩要作为一条可见消息/事件出现在 UI 里，而不是静默替换历史。
4. 将满时主动提醒模型，能减少"突然失忆"的突兀感。

---

## 4. 消息项与 UI 协议

**做法**
- 统一条目 `ThreadItem = { …payload(扁平), startedAtMs?, completedAtMs? }`；`payload.type` 区分：`userMessage / hookPrompt / agentMessage / functionCallOutput / plan / reasoning / commandExecution / fileChange / mcpToolCall / dynamicToolCall / collabAgentToolCall / subAgentActivity / webSearch / imageView / sleep / imageGeneration / enteredReviewMode / exitedReviewMode / contextCompaction`。
- 字段设计要点：`agentMessage{id,text,phase,memoryCitation,delivery,questions,fileEnvironment}`；`reasoning{id,summary[],content[]}`；`commandExecution{id,command,cwd,processId,source,status,commandActions[],aggregatedOutput,exitCode,durationMs}`；`fileChange{changes[],status}`；`mcpToolCall{server,tool,status,arguments,result,error,durationMs}`；`collabAgentToolCall{tool,status,senderThreadId,receiverThreadIds,prompt,model,agentsStates}`；`functionCallOutput{name,namespace,kind,isSteer,output}`。
- 状态枚举：`CommandExecutionStatus{InProgress,Completed,Failed,Declined}`、`McpToolCallStatus{InProgress,Completed,Failed}`、`PatchApplyStatus{Completed,Failed,Declined}`、`CollabAgentToolCallStatus{InProgress,Completed,Failed,Interrupted}`。
- Turn：`{id, clientTurnId, rootTurnId, items[], itemsView(NotLoaded|Summary|Full), status(Completed|Interrupted|Failed|InProgress), error, startedAt, completedAt, durationMs}`。
- 事件：`turn/started`、`turn/completed`、`turn/diff/updated`、`turn/plan/updated`、`item/started`、`item/completed`、`thread/tokenUsage/updated`；增量与快照分离：`item/agentMessage/delta`、`item/plan/delta`、`item/commandExecution/outputDelta`、`item/fileChange/patchUpdated`、`item/mcpToolCall/progress`、`item/reasoning/summaryTextDelta|textDelta|summaryPartAdded`。
- TUI：每个事件映射成 HistoryCell。命令卡只显示摘要行（`tool_call_labels`），细节进 raw/transcript；相邻工具调用归入 `ActivityGroup{calls, details}`，调用位置固定、完成后只更新状态；计划用专用 cell，流式阶段有 `StreamingPlanTailCell` 预览；错误/审批/提问各有独立 cell。

**证据**
- `app-server-protocol/src/protocol/v2/item.rs:280-300`（ThreadItem 包装）、`:362-598`（payload 全部变体）、`:1242-1247`（CommandExecutionStatus）
- `protocol/src/items.rs:638-642`、`:460-465`；`protocol/src/protocol.rs:4349-4353`
- `app-server-protocol/src/protocol/v2/thread_data.rs:402-430`（Turn）；`v2/turn.rs:36-42`（TurnStatus）、`:617-680`（Turn/Plan 通知）
- `app-server-protocol/src/protocol/common.rs:2202-2256`（通知方法名）
- `tui/src/history_cell/exec.rs:27-40`、`activity_group.rs:1-31`、`plans.rs:1-80`

**可借鉴点（为什么清晰）**
1. 先定"条目类型 + 状态机"，UI 只按 `type + status` 选卡片，不靠解析文本猜。
2. 每个工具项都带 `id / status / startedAtMs / completedAtMs`，以及该类型特有的结果字段（exitCode、durationMs、error），所以"进行中→完成/失败/被拒"是数据驱动而非文案驱动。
3. 流式 delta 只做预览，最终以 `item/completed` 快照为准，避免增量与最终不一致。
4. 计划、diff、用量是独立通知，不和助手正文混在一条消息里；终答与过程播报用 `phase` 区分。

---

## 5. 历史 / 续跑 / 分叉

**做法**
- 会话初始化统一为 `InitialHistory`：`New`、`Cleared`、`Resumed(ResumedHistory{conversation_id, history, rollout_path})`、`Forked(Vec<RolloutItem>)`。
- 续跑：`RolloutRecorder::resume(path)` 打开已有 JSONL（有写锁、ordinal 单调递增），`get_rollout_history` 读回全部 item 重建内存历史；`CompactedItem.latest_token_usage_record` 让 resume 直接恢复用量；`ResumedHistory.history_revision` 是存储层版本号。
- 分叉：RPC `thread/fork`，参数 `threadId`、`lastTurnId`（含该轮）、`beforeTurnId`（不含该轮及其后，与 lastTurnId 互斥）、`path`、`model/modelProvider` 覆盖等；rollout 记录 `forked_from_id` 与 `forked_from_ordinal_exclusive` 切点，新线程从父历史切片起步、获得新 thread id。
- 列表/检索：rollout 目录外另有 `state_db` 与 `session_index`（线程名、归档、游标分页），JSONL 是事实源，索引可重建。

**证据**
- `history/src/lib.rs:745-750`（InitialHistory）、`:761-775`（forked_from_id）
- `rollout/src/recorder.rs:399-408`、`:438`、`:1306`、`:2284`
- `app-server-protocol/src/protocol/common.rs:613-623`（thread/resume、thread/fork）
- `app-server-protocol/src/protocol/v2/thread.rs:625-680`（ThreadForkParams）
- `rollout/src/state_db.rs`、`rollout/src/session_index.rs`

**可借鉴点**
1. 用"追加写 JSONL + 每行带 timestamp/ordinal"做事实源，索引另存可重建；崩溃后最多丢最后一行。
2. 续跑 = 重放事件重建状态；分叉 = 按 turn 切点复制前缀 + 新 id，并记 `forkedFrom`，不必复制整个目录。
3. 压缩点要把"窗口编号 + 用量快照"一起落盘，续跑才能无缝接上。

---

## 附：与本项目对照时可优先落地的 5 条

1. 终答硬规则（自包含、披露假设、链接格式）写进模板并做成可替换文本。
2. 工具条目统一 `{id,type,status,startedAtMs,completedAtMs,payload}`，状态用枚举。
3. 压缩产物 = 固定前缀摘要 + 最近 20000 token 用户原文，压缩本身发一条可见事件。
4. 自动压缩阈值显式化：窗口 90% 软阈值、95% 硬上限，并提前给模型"将满"提醒。
5. 历史落盘每行带 ordinal，续跑重放、分叉按 turn 切点复制。
