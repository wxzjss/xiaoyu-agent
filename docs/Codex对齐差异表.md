# Codex 对齐差异表（桌面版地基对照）

> 结论一句话：小鱼Agent 按 Codex 地基重做“消息/上下文/压缩/权限”的骨架，
> 小鱼特色只填充在骨架之上（人设提示词、视频背景、Tab 灰字、主人原话逐字、
> folded 原文可翻回、思考档位探测）。本表只记已取证的差异与处置，不冒充已全部施工。

## 1. 系统提示词与系统提醒

| 维度 | Codex（证据） | 小鱼现状（证据） | 处置 |
|---|---|---|---|
| 渲染方式 | `context-fragments/src/fragment.rs:94-119` 通用渲染；`developer_instructions.rs:25-43`、`guardian_policy.rs:21-39` 裸文本无包装；`user_instructions.rs:30-41` 用 `# AGENTS.md instructions` + `<INSTRUCTIONS>` 包装 | `src/persona.mjs:174 buildSystemPrompt()` 每轮重拼、无缓存，靠易变块后置保前缀稳定；`src/agent.mjs:754-759` 只留一句身份锚防双发 | **保留小鱼拼装顺序**，补 world_state 差分思路登记，不在本版重排提示词 |
| sections 分类 | `core/src/session/mod.rs:6026-6035,6192-6237` 分 developer_sections / contextual_user_sections / standalone；Guardian 单独成条 `session/mod.rs:6241-6250` | 无三分类，system + context 两路（`agent.mjs:390,747`） | 登记为后续结构改造，本版不拆 |
| 稳态 diff | `session/mod.rs:6192-6193` world_state 差分；`agents_md.rs:11-13,71` 替换时前置 replace 文案 | 每轮重建 system/context（`agent.mjs:881,1004-1093`），仅丢旧 context 副本 | 登记，不在本版做增量 diff |
| 人设/特色填充 | Codex 为通用 coding agent 提示词（`core/gpt_5_codex_prompt.md`、`gpt_5_2_prompt.md`） | 小鱼人设、视频背景、Tab 灰字等为填充层 | **保留**，不因对齐删除 |

## 2. 消息显示模型

| 维度 | Codex（证据） | 小鱼现状（证据） | 处置 |
|---|---|---|---|
| Item + display | `protocol/src/items.rs:250-283` AgentMessageItem；`display.rs:11-31` 版本化枚举（当前仅 v1，Show/Hide/Block 三态）；`items.rs:232-242` RenderedAgentMessage 明说不参与模型输入 | 无消息级 display/version；`src/server.mjs:1033` 只透传 sysNote 布尔，前端 `src-ui/items.js:310` 靠 role/context/sysNote/`_who/_sysNote` 等标记区分 | 本版加 `_dv=1` 兼容标记（旧消息无标记按 v1 读），不在本版重做渲染层 |
| 显示与存储分离 | `items.rs:275-282` content_format/rendering `#[serde(skip)]` 不落盘 | 消息即显示，靠标记字段区分 | 登记为后续大改造 |

## 3. 上下文记忆与压缩

| 维度 | Codex（证据） | 小鱼现状（证据） | 处置 |
|---|---|---|---|
| 触发线 | `context_window.rs:142-176` 全窗×effective_percent（默认95）；PostTurn 线默认关 | `compact-core.mjs:282-291 decideCompact`：≥0.70 或 ≥25万硬折、≥0.45 或 ≥12万只瘦身；保命线 93% `compact-core.mjs:125` | **保留小鱼双线**，不照搬 95 单线 |
| 三相位 | PreTurn/MidTurn/PostTurn（`turn.rs:986-1016,1117-1144,1838-1864`）统一检查点 | 轮首 `planTurnCompact` + 步级复查（`agent.mjs:1633-1650,3556-3611`），入口分散 | 本版只在注释/判定处注明相位对应，不重构入口 |
| 摘要生成 | 真模型调用（`compact.rs:284-302`），结果拼 `SUMMARY_PREFIX + 摘要`（`compact.rs:425-436`） | 自写七块（`self-compress.mjs:478-488`）+ 机械兜底段（`compact-core.mjs:2109-2218`） | **保留小鱼七块+兜底**，结构借鉴 Codex handoff 五要素，不换生成方式 |
| 主人原话 | 逆序遍历 user 消息，总预算 20K tokens（`compact.rs:71,793-895`），预算内原样、超限截断 | 兜底段「主人原话（照抄）」节（`compact-core.mjs:2200-2201`）+ 自写摘要含主人原话块 | 已对齐，保留 |
| 原文可翻回 | Codex 无 folded 原文存档 | `folded.mjs:18-27,150-175` 存 `.state/folded/<sid>/seg-*.txt`，`folded_list/folded_read` 可翻回；存失败放弃压缩（`compress.mjs:2014-2053`） | **小鱼特色保留** |
| 图片 | Codex 压缩不保证图片可见性细节 | `stripImages` 按预算留图+落盘指针（`compact-core.mjs:1906-1978`），本轮 user 图保护 | 保留，不为对齐删护栏 |
| rollover 水位 | `compact.rs:488-503` window_number/ids + `auto_compact_window.rs:74-80` advance | 无 window 水位，靠摘要段+尾巴逐字 | 登记后续 |

## 4. 主循环与续跑

| 维度 | Codex（证据） | 小鱼现状（证据） | 处置 |
|---|---|---|---|
| 续跑三条件 | `turn.rs:920-990` needs_follow_up = 模型发工具调用 ∨ pending 输入 ∨ resume_prompt；worker_self_stop 先抑制 | 无同名物；自动跟进在 server `persistDecide`（`server.mjs:2724-2791`），空文本归 autoContinue | 形态已近似，本版不重构 |
| 持续模式 | `prompts/templates/persistent_mode.md` 规矩块 + `PersistentTurnBudget` | `persist.mjs:40-50` 默认 20 次/30 分钟，`persistDecide:178-195`，收工信号 `【持续模式·收工】` | 已对齐，保留预算语义 |
| 工具阻断文案 | `hook_runtime.rs:86-89` Blocked(String) → `registry.rs:955-982` RespondToModel → `stream_events_utils.rs:458-487` 构 FunctionCallOutput(call_id="")；文案 `Tool call blocked by PreToolUse hook: …` | `agent.mjs` 合成配对 `BLOCKED:` 结果（call.id 配对） | **本版对齐文案前缀**为 Codex 口径，保留配对 call_id（OpenAI 协议需要配对，Codex 置空是其内部协议差异，不照搬） |
| 重复检测 | 全仓无重复指纹检测（grep 零真实命中），靠压缩防死循环 | 1.1.69 单本账+三规则统一拦单次（`repeat-guard.mjs`） | **小鱼特色保留**，不因 Codex 无此机制而删除 |

## 5. 权限模型

| 维度 | Codex（证据） | 小鱼现状 | 处置 |
|---|---|---|---|
| 评估单位 | `prompts/templates/permissions/approval_policy/on_request.md` 按管道/`&&`/`;`/子壳切段独立评估，升级带 sandbox_permissions + justification + prefix_rule | exec-policy 五类不可逆前置真拦 + 批准三作用域记忆（`approval-memory.mjs`），管理员档也不放行五类 | 形态不同目标同类，登记段评估为后续，不在本版换评估模型 |
| 沙箱档 | read_only / workspace_write / danger_full_access（`sandbox_mode/workspace_write.md` 等） | safePath 工作区围栏（`tools.mjs:612` 起） | 保留 |

## 6. 落盘格式（单独立项，不混入本版）

- Codex：rollout + window 水位（`compact.rs:99-119`）。
- 小鱼现状：整份 JSON 原子重写（`sessions-core.mjs:40-112,637-644`），消息无 seq，身份靠稳定 `_id`，`v=2/_idv=1`（`sessions-core.mjs:629,675-681`）。
- 迁移设计已在 `docs/逐条-append-落盘格式迁移设计.md`（#488，355 行），施工阶段一（双写影子，#499）单独立项，**不冒充本版已做**，不混入 1.1.69。

## 7. 本版（1.1.69）实际施工的对齐增量

1. 防空转全面重做（单本账+三规则+统一拦单次）——语义对齐 Codex PreToolUse 范式（拦单次、合成工具结果、不杀整轮）。
2. 删会话统一入口补 forgetRepeatSession（`server.mjs forgetEverythingAboutSession` + `repeat-guard.mjs`），消除跨会话串账。
3. BLOCKED 文案口径向 Codex `Tool call blocked by PreToolUse hook:` 靠拢（保留配对 call_id）。
4. 既有红修复：factory 快照重生成、ai-flavor 版本断言放宽为 ≥6、tool-self-desc 补 niceMcpTool 抽取、ui-modules 明示 qq.js 豁免、release-assets 夹具对齐草稿续传口径。

## 8. 明确不做（登记防止误以为已对齐）

- world_state 差分增量发送、sections 三分类、display 版本层重做渲染：均未施工，待后续单独立项。
- append 落盘迁移：#488 设计已交付，#499 阶段一未动工。
- 段评估式权限（按管道切段）：未换模型。
- 全量回归剩余红项（live 相关、消息顺序、颜色等 12 项）为既有独立缺陷，与本版防空转/对齐增量无因果，单独立项处理，不在本版顺手改动以免扩大风险面。
