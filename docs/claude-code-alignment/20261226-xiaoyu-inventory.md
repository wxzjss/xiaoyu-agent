# 小鱼Agent 现状盘点（对标 Claude Code 前置调研）

日期：2026-12-26　范围：只读盘点 `src/`、`src-ui/`、`public/`、`electron/`、`scripts/`

## 1. src/*.mjs 规模

共 **140 个 `.mjs`，83912 行**。前 25 名（行数 / 职责）：

| 文件 | 行 | 职责 |
|---|---|---|
| server.mjs | 17993 | HTTP 静态服务 + SSE 端点，几乎全部 API 路由都在这里 |
| tools.mjs | 4315 | 内置工具定义、`safePath` 沙箱、`runTool` 调度、工具输出闸门 |
| agent.mjs | 3773 | 主循环：调模型→跑工具→回填→循环，上下文消息拼装 |
| compress.mjs | 2461 | L3 历史折叠压缩、token 估算、压缩熔断 |
| compact-core.mjs | 2290 | 压缩内核：闸门、L2 瘦身、去图、死指针清扫 |
| my-memory.mjs | 1972 | 全局长期记忆本（固定格 + 滚动摘要 + 归档） |
| llm.mjs | 1646 | OpenAI 兼容流式客户端、思考档位、调用前压缩 |
| features.mjs | 1588 | 功能开关（功能→工具归属、按会话启用） |
| subagent.mjs | 1553 | 子智能体（小鲸）独立循环 |
| agents.mjs | 1508 | 智能体卡：人设 + 模型打包 |
| persona.mjs | 1448 | 系统提示词拼装（主要来源） |
| sessions-core.mjs | 1378 | 会话落盘、原子写、列表 |
| plan.mjs | 1255 | 多步清单 / 便签 / 进度注入 |
| mem-gc.mjs | 1113 | 孤儿记忆文件回收（打包后删） |
| qq-bridge.mjs | 1070 | QQ 消息桥接成一轮对话 |
| updater.mjs | 1015 | 版本自更新（GitHub 比对 + 备份 + 重启） |
| persona-store.mjs | 969 | 多套人设存储 |
| settings.mjs | 953 | 底线 / 安全词设置 |
| task-mode.mjs | 885 | 办事模式（主智能体只派活） |
| models.mjs | 852 | 模型端点配置 |
| qq.mjs | 791 | QQ 凭据 / 认人 / 收发 |
| identity.mjs | 719 | 当前身份（主人/小鱼/小鲸/自定义） |
| thinking.mjs | 699 | 思考档位与网关字段映射 |
| ui-guard.mjs | 695 | 桌面点击/打字护栏（Win 原生） |
| qq-onebot.mjs | 693 | OneBot v11 通道 |

## 2. 提示词组装

- **唯一拼装点**：`persona.mjs:174` `buildSystemPrompt()`（174–753 行），按顺序 push 各块后用 `\n\n` 拼接（:752）。块：`PLATFORM_BLOCK`、`PLAN_TICK_BLOCK`、`KNOW_WRITE_BLOCK`、人设正文 `loadPersona`（:568）、`settingsPromptBlock`、`toolBlock(sessionId)`（:1068–1233）、安全词、群成员、管理员、办事模式、`SELF_CHECK/TASTE/FORMAT/WORK_STYLE/WEB_FIRST`、知识索引、`REPORT_BLOCK`、`OWNER_RULES_BLOCK`、`ADAPT_BLOCK`、`memoryBlock/whaleMemoryBlock`（:1233/:1251）、技能索引、自压缩铁律。
- **分块函数**：有，但全部是文件内 `const XXX_BLOCK = [...].join(...)` 大段硬编码（persona.mjs 234/252/276/293/411/445/498/520/535/550 行起），没有独立提示词模板文件。
- **实际发给模型**：`agent.mjs:356` `contextMessage()` 把整份 rules 当 **user 消息**再发一遍（:503 `_rules`），顺序固定为 `_head→_rules→_adm→_silent→_docs→_mem→_plan→_now→_ctxLive`（:683，按"变化频率"排缓存）。`agent.mjs:705` `systemPrompt()` 只返回两句【本轮身份锚】（:723–727）。调用点 `agent.mjs:357/706/947`。
- **重复/超长**：① `adminPromptBlock` 在 persona:635 与 agent:520 各拼一次；② 同一条规矩两处写（persona.mjs:288 注释自认 WORK_STYLE 与 `spawn_workers` 描述重复）；③ "主人"改写 `retargetOwnerText` 对 rules 和 memory 各跑一遍（agent:503/645）；④ 注释极重：persona.mjs 1448 行中代码段不足一半，多为决策注释。

## 3. 工具系统

注册在 `tools.mjs:904` `export const tools = [...]`（904–3645），运行时分发 `runTool`（:3996），`toolSchemasForRequest`（:3722）经 `tool-deferral.mjs` 把非 `CORE_TOOLS`（:39）收成存根，`expand_tools` 展开。MCP 外部工具走 `registerExternalTools`（:3679）。

**共 94 个内置工具**（tools.mjs 内 44 内联 + say/send_file/generate_image/qq_send + expand_tools + 2332–2342 展开的 browser 12 / video 4 / life 3 / screen 4 / office 3 / ui 7 / borrowed 12）：

- 文件：read_file、write_file、edit_file、list_dir、search_files、find_files、read_image、send_files
- 命令/终端：run_command、restart_self、term_start/send/read/close、list_terminals、trace_turns、goal_set、ralph
- 计划/协作：plan、note、rename_session、ask_peer、list_peers、read_peer_mail、ask_subagent、spawn_worker(s)、stop_worker、tell_worker、watch_worker、list_workers
- 网络：web_search、fetch_url、fetch_txt、fetch_many、pack_book、browser_*（12）
- 记忆/知识：memory_add/search/pin、knowledge_browse/read/save、know_search/add/delete、folded_list/read、chronicle_toc/search/read、use_skill、import_dsh_skills
- 媒体：generate_image、video_probe/sheet/read/doctor、make_pptx/docx/xlsx、t2s_convert
- 桌面/生活：get_time/get_weather/get_location、look_screen、screen_watch_status/off/on、ui_observe/click/double_click/right_click/type/key/scroll、qq_send、say
- 调度：schedule_task、list_schedules、cancel_schedule

**可合并/低价值候选**：`knowledge_*` 与 `know_*` 两套知识库并存（语义重叠）；`fetch_txt`/`fetch_many`/`pack_book`/`t2s_convert`/`import_dsh_skills`/`screen_watch_status`/`video_doctor`/`trace_turns`/`ralph` 窄众且已被存根化；`say` 与 `qq_send`、`send_file` 与 `send_files` 近重复。

## 4. 前端与消息显示

- `public/index.html` **25291 行 / 1.3MB**：`<style>` 6 块，内联 `<script>` 6294–25274；`#log` 容器在 :6162；脚本顺序 :6284–6294（hljs → log.bundle.js → hub/sessions/chat/archive-work/appearance 模块 → 内联 boot），:25275 另引 `/ui/qq.js`。
- `src-ui/`：React 18 组件（LogView 880、ToolCard 368、AssistantBubble 289、FileCard 228、WorkerCard 220、TeamBar 219、EditArea 126、UserBubble 124、SysNote/MateBubble 81、ThinkBlock 47、GrayText 35、MdDiv 29、RowBoundary 40）+ 状态层 store.js 931、bridge.js 332（复用 index.html 的 mdInto/niceTool 等全局函数）、items.js 1494（消息→行转换）。
- **构建**：`esbuild.config.mjs` 以 `src-ui/main.jsx` 为入口打成 IIFE → `public/ui/log.bundle.js`（392KB，含 React，不 minify，提交进仓库）。`main.jsx:19` `mount()` 清空 `#log` 并 `flushSync(createRoot)` 挂 `<LogView/>`，暴露 `window.__logStore`。
- **线上真正路径**：index.html 加载 bundle，`chat.js` 调 `window.__logStore.setHistory/setLive`（chat.js:91/120），React `LogView` 渲染；index.html 里旧 DOM 渲染已删（chat.js:8 注释）。
- **消息行类型**（items.js `kind`）：user、assistant、think、tool、file、worker、mate、note、say（另 team/row 边界由 LogView 组合）。
- 备份残留：`public/index.html.bak-edit-*` 约 20 个，src-ui 亦有。

## 5. 上下文 / 记忆压缩

| 模块 | 触发 | 保留策略 |
|---|---|---|
| compact-core `slimHistory` :1293 | ≥45% 或 120k tokens（SOFT_RATIO :85），硬线 70%/250k | 尾 14 条原样；旧工具结果超 3000 字、旧正文超 6000 字换短指针，幂等 |
| compact-core `stripImages` :1796 / `sweepDeadPointers` :2177 | 每轮（不等到 55%） | 图片移出上下文、清死指针 |
| compress `compressHistory` :955 | cap −8192 输出预留 −32768 余量（:929–931） | 留尾部（默认 20%，下限 6000 token / ≥8 条）；只认 AI 手写 selfNote，否则摘要模型兜底；连败 3 次熔断 :2367 |
| self-compress.mjs | 回复里出现【压缩记忆 seg-…】 | 程序收集写入会话本子 |
| turn-slim `slimRoundMessages` :155 | 回合内每圈（agent.mjs:2060、subagent.mjs:1245） | 近 2 圈原样，更早工具结果留头 2 行+尾 2 行 |
| folded.mjs `saveSegment` | 每次折叠 | 原文落 `.state/folded/<sid>/seg-*` + index.json，可 folded_read 翻回 |
| session-memory.mjs / my-memory.mjs | 每轮注入 | 滚动摘要上限 80 条（DIGEST_LIMIT），超了归档；my-memory 另有 8 固定格 + 归档索引 |
| mem-gc.mjs | 维护脚本 | 孤儿 chronicle/folded/selfnote/slim/tool-out 先 gz 再删；`NEVER_TOUCH` :170 不碰 memory/sessions |
| mem-rotate.mjs | 维护脚本 | memory-archive 90 天打包、.trash 30 天打包 |
| maintenance.mjs + maint-schedule.mjs | 每日一次 detached 子进程 `scripts/maint.mjs` | 只压 `.trash`（memory/sessions/oversize） |
| state-sweep.mjs | 巡检 | 只体检 + 孤儿记忆本挪 `.trash` |

**并存**：L1 `clipToolResult`（tools.mjs）/ L2 `slimHistory` / 回合内 `turn-slim` 三套瘦身；`compress.mjs` 与 `compact-core` 两套内核（后者带 `autoVerdictFromCompact` 桥）；回收侧 mem-gc / mem-rotate / maintenance / state-sweep 四套重叠。

## 6. 臃肿 / 可退役候选

1. **32 个 `.bak-edit-*` 文件**（src 7、public 约 20、src-ui 4、public/ui 1），发布白名单虽排除但污染仓库。
2. **untracked 杂项**：根目录 `abyss-test.html`（257KB）、`_t_api.mjs`、`runall2.err`（0 字节）、`undefined/`、`v1/`、`_tmp/`、`_tmp2/`、`_wt_head/`、`.builds1.txt`、`.buildseg_quit.txt`；`games/abyss/src/__live.js`、`tmp_a.txt` 等；`src-ui/_t_process_aside.mjs`、`_t_verify_long.mjs` 是临时测试脚本，无引用。
3. **重复实现**：`main.cjs`（根，64KB）与 `electron/` 并存，疑似旧入口；`knowledge_*` vs `know_*`；四套回收器可收敛为一套。
4. **超大单文件**：server.mjs 17993 行、public/index.html 25291 行、tools.mjs 4315、agent.mjs 3773 —— 最适合先拆（index.html 已开始往 public/ui/*.js 拆）。
5. **提示词**：大量块硬编码在 persona.mjs 且决策注释比正文长，建议外置为模板文件 + 单一来源。
6. **工具面**：94 个内置工具中约 9–11 个窄众/重复（见 §3），对标 Claude Code 前可先收敛。
