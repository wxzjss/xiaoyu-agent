# 小鱼Agent v1 · 重构计划书

> 文档状态：**执行中**
> 建立时间：2026-11-17
> 最后更新：2026-11-17
> 维护方式：本文件是唯一权威计划源。任何新增需求追加到 §14「扩展槽」，做完后移入对应里程碑并勾选。

---

## 0. 怎么用这份文档

| 你想做什么 | 看哪一节 |
|---|---|
| 知道为什么重做 | §2 决策记录 |
| 知道新架构长什么样 | §4 九层架构 |
| 知道某个文件该搬还是该重写 | §6 资产移植清单 |
| 知道现在做到哪了 | §9 里程碑状态 |
| 想加需求 | §14 扩展槽（写完再回填 §9） |
| 关心数据会不会丢 | §7 数据兼容 |
| 关心安全边界 | §8 安全模型 |
| 出事了怎么退回去 | §11 风险与回滚 |

**铁律三条**
1. 老项目 `D:/小鱼Agent/` 全程只读。v1 任何操作不得改动它。
2. 每完成一个里程碑，必须跑 §10 的验收清单，通过才勾。
3. 新增需求必须先进 §14，不许口头立项。

---

## 1. 背景

### 1.1 现状规模（v0.9.50 实测）

| 指标 | 数值 |
|---|---|
| 源码模块 | 115 个 .mjs |
| 源码行数 | 69,106 行 |
| server.mjs | 16,690 行 / 204 个 API 路由 |
| public/index.html | 24,740 行 / 1.24 MB |
| tools.mjs | 3,618 行 / 44 个工具 |
| agent.mjs | 2,990 行 / 171 KB |
| 单元测试 | 0 |
| git 提交 | 4 |
| .bak 备份文件 | 342 |
| 顶层临时文件 | 275 |

### 1.2 结论

不是一个可以「打补丁」的项目。

- 外壳（HTTP 层 + 前端）合计 **41,430 行**，占 60%。这两块是耦合最重、最该推倒重来的部分。
- 内核（循环、工具、压缩、人设）约 **27,000 行**，其中相当一部分是可以搬的资产。
- 如果原地拆分：等于一边飞行一边换发动机，工期长、不可用窗口长、回滚困难。

---

## 2. 决策记录（ADR）

### ADR-001 走「新骨架 + 资产移植」，不做原地重构

- **状态**：已采纳
- **日期**：2026-11-17
- **背景**：server.mjs 16,690 行、index.html 24,740 行，且两者承担了全部业务。原地拆分需要长期冻结功能。
- **决策**：在 `v1/` 新建骨架，按九层架构组织；老项目的「实现」按清单搬迁，老项目的「结构」全部抛弃。
- **代价**：需要维护一段双份代码期。
- **收益**：新骨架一次性把安全、观测、协议、测试四层补齐，不用背历史包袱。
- **替代方案**：原地拆 server.mjs → 否决，因为拆分过程中 204 个路由同时不可用。

### ADR-002 保留 UI 视觉设计，不保留 UI 代码

- **状态**：已采纳
- **理由**：用户明确要求保留 UI 设计。设计 = 视觉 token + 交互范式；代码 = 24,740 行内联 HTML。
- **做法**：抽取设计 token（§5.9），用 React 重写组件，视觉对齐。

### ADR-003 保留人设、底线、安全词体系

- **状态**：已采纳
- **理由**：用户明确要求保留。这部分是业务资产，不是技术债。
- **做法**：数据结构不动，读写层重写（`store/persona.mjs`）。

### ADR-004 零依赖哲学保留，但允许两类例外

- **状态**：已采纳
- **保留零依赖**：HTTP 服务、路由、SSE 解析、二维码、压缩、zip —— 全部 Node 内置实现。
- **例外一**：`electron` + `react` + `esbuild`（构建与界面必需）。
- **例外二**：`ws`（WebSocket，MCP streamable HTTP 需要）。
- **理由**：v0 的「除 Electron 外零依赖」是优点，别丢。

### ADR-005 工具改「一工具一文件」

- **状态**：已采纳
- **理由**：v0 的 44 个工具塞在 3,618 行里，改一个要看全部。一工具一文件后，新增工具不动旧文件。
- **代价**：文件数变多，用 registry 汇总。

### ADR-006 所有工具统一过审批层

- **状态**：已采纳
- **理由**：v0 的 ui-guard 只覆盖 6 个 UI 动作，`run_command` 反而没有任何审批，这是最危险的不对称。
- **做法**：审批下沉到 `tools/index.mjs` 的 dispatch 出口，任何工具调用都过一遍 `safety/approval.mjs`。

---

## 3. 目标与非目标

### 3.1 目标（必须达成）

- [ ] G1 服务能启动、能聊天、能调工具、能流式输出。
- [ ] G2 架构分层清晰，单文件不超过 800 行。
- [ ] G3 所有工具调用经过统一审批层，危险动作必须人类确认。
- [ ] G4 每一轮有可回放的 trace（JSONL，按 session 分文件）。
- [ ] G5 有冒烟测试，`npm test` 可跑，覆盖核心链路。
- [ ] G6 支持 OpenAI / Anthropic / Gemini 三种 provider。
- [ ] G7 支持 MCP 客户端，能挂外部工具。
- [ ] G8 老数据（会话、人设、底线、模型配置）可导入。
- [ ] G9 UI 视觉与 v0 一致（同一套 token）。
- [ ] G10 有执行隔离，`run_command` 不在宿主全权限下跑。

### 3.2 非目标（本期不做）

- 手机端 APK 打包（v0 有，v1 只保留 HTTP 接口，壳后续再说）
- QQ / OneBot 桥接（v0 有，暂不移植）
- 语音 TTS / 语音运行时
- 视频背景 / 背景音乐
- 自动更新 / 发布流水线
- 团队模式 / 多 agent 协作（留接口，不实现）
- 成本硬闸（用户明确：第 6 点不管）

---

## 4. 九层架构

```
┌──────────────────────────────────────────────────────────┐
│ 9 分发层   electron/  pack/  更新                          │
├──────────────────────────────────────────────────────────┤
│ 8 观测层   obs/log.mjs  obs/trace.mjs                     │
├──────────────────────────────────────────────────────────┤
│ 7 验收层   test/  校验器（独立于 agent）                    │
├──────────────────────────────────────────────────────────┤
│ 6 模型层   llm/index.mjs + providers/{openai,anthropic,gemini} │
├──────────────────────────────────────────────────────────┤
│ 5 记忆层   store/memory.mjs  会话记忆 + 长期记忆             │
├──────────────────────────────────────────────────────────┤
│ 4 安全层   safety/{approval,policy,sandbox}.mjs            │
├──────────────────────────────────────────────────────────┤
│ 3 感知层   tools/screen/*  （后续）                         │
├──────────────────────────────────────────────────────────┤
│ 2 协议层   proto/mcp/client.mjs + tools/index.mjs          │
├──────────────────────────────────────────────────────────┤
│ 1 编排层   core/loop.mjs  core/context.mjs  core/compress.mjs │
├──────────────────────────────────────────────────────────┤
│ 0 服务层   server/router.mjs + routes/*.mjs                │
└──────────────────────────────────────────────────────────┘
```

### 4.1 层间契约

| 层 | 输入 | 输出 | 不许做什么 |
|---|---|---|---|
| server | HTTP 请求 | JSON / SSE | 不许直接碰工具、不许拼提示词 |
| core | messages + tools | 事件流 | 不许直接发 HTTP、不许读 token |
| llm | messages + 参数 | token 流 | 不许知道工具存在 |
| tools | 参数对象 | `{text, images?}` | 不许直接弹 UI |
| safety | 工具名 + 参数 | allow / deny / ask | 不许执行业务 |
| obs | 事件 | 文件 | 不许阻塞主流程 |

**核心原则：core 不知道 llm 是什么品牌，llm 不知道 tool 是什么，tool 不知道 UI 存在。**

### 4.2 每轮生命周期的数据流

```
POST /api/chat
  → server/routes/chat.mjs        解析请求、建 turnId
  → core/loop.mjs                 runTurn()
      ├─ obs/trace.mjs            turn.start
      ├─ core/context.mjs         buildMessages()
      ├─ core/compress.mjs        超阈值则压
      ├─ llm/index.mjs            stream()
      │     └─ providers/*        解析 SSE
      ├─ 收到 tool_calls
      │     ├─ safety/approval    判 allow/deny/ask
      │     │     └─ ask → 推 SSE 事件等前端答复
      │     ├─ tools/index.mjs    dispatch()
      │     └─ 结果回灌 messages
      └─ 循环直到无 tool_calls
  → obs/trace.mjs                 turn.end
```

---

## 5. 目录结构与模块职责

```
v1/
├─ package.json
├─ docs/PLAN.md                     ← 本文件
├─ electron/
│  ├─ main.cjs                      主进程：起服务 + 开窗
│  └─ preload.cjs                   安全桥（contextIsolation）
├─ src/
│  ├─ main.mjs                      进程入口（可被 Electron 或 node 直接跑）
│  ├─ config.mjs                    环境变量 + 路径解析
│  ├─ core/
│  │  ├─ loop.mjs                   runTurn()，工具循环
│  │  ├─ turn-state.mjs             每轮局部状态（零模块级可变变量）
│  │  ├─ context.mjs                消息拼装（系统提示 + 人设 + 记忆 + 历史）
│  │  ├─ compress.mjs               压缩管线（单一入口）
│  │  └─ events.mjs                 事件类型定义
│  ├─ llm/
│  │  ├─ index.mjs                  provider 路由器
│  │  ├─ sse.mjs                    SSE 解析（零依赖）
│  │  ├─ retry.mjs                  重试策略（429/5xx/408/529）
│  │  └─ providers/
│  │     ├─ openai.mjs              /chat/completions
│  │     ├─ anthropic.mjs           /v1/messages
│  │     └─ gemini.mjs              generateContent
│  ├─ tools/
│  │  ├─ index.mjs                  注册表 + dispatch（唯一出口）
│  │  ├─ _kit.mjs                   共享工具函数（路径校验、截断）
│  │  ├─ fs/
│  │  │  ├─ read.mjs write.mjs list.mjs search.mjs
│  │  ├─ shell/
│  │  │  └─ run.mjs
│  │  ├─ web/
│  │  │  ├─ search.mjs fetch.mjs
│  │  ├─ meta/
│  │  │  └─ plan.mjs note.mjs
│  │  └─ memory/
│  │     ├─ add.mjs search.mjs
│  ├─ safety/
│  │  ├─ approval.mjs               统一审批闸门
│  │  ├─ policy.mjs                 危险词 / 路径 / 能力规则
│  │  └─ sandbox.mjs                执行隔离
│  ├─ store/
│  │  ├─ sessions.mjs               会话读写
│  │  ├─ persona.mjs                人设
│  │  ├─ settings.mjs               底线 / 安全词
│  │  ├─ models.mjs                 模型端点
│  │  └─ migrate.mjs                v0 数据迁移
│  ├─ obs/
│  │  ├─ log.mjs                    JSONL 日志
│  │  └─ trace.mjs                  每轮 trace
│  ├─ proto/mcp/
│  │  ├─ client.mjs                 MCP 客户端
│  │  └─ transport.mjs              stdio / streamable HTTP
│  └─ server/
│     ├─ router.mjs                 20 行路由器
│     ├─ http.mjs                   请求解析 / 响应工具
│     └─ routes/
│        ├─ chat.mjs sessions.mjs models.mjs
│        ├─ settings.mjs tools.mjs health.mjs
├─ ui/
│  ├─ index.html                    只留挂载点
│  ├─ build.mjs                     esbuild
│  └─ src/
│     ├─ main.jsx  App.jsx
│     ├─ theme.css                  设计 token（照抄 v0）
│     ├─ components/  Message.jsx Sidebar.jsx Composer.jsx ToolCard.jsx
│     └─ lib/ api.js stream.js
└─ test/
   ├─ smoke.test.mjs
   ├─ approval.test.mjs
   ├─ compress.test.mjs
   └─ router.test.mjs
```

**硬约束：单文件 ≤ 800 行。超过就拆。**

---

## 6. 资产移植清单

### 6.1 直接搬（改 import 即可）

| 源 | 目标 | 说明 |
|---|---|---|
| src/qrcode.mjs | src/util/qrcode.mjs | 零依赖二维码，留着 |
| src/zh-convert.mjs | src/util/zh.mjs | 繁简转换 |
| src/session-log.mjs | src/store/export.mjs | zip 导出（自写 zip 容器，有价值） |
| src/rates.mjs | src/llm/rates.mjs | 价目表 |
| src/mode.mjs | src/store/mode.mjs | 安全词档位 |

### 6.2 抄思路重写

| 源 | 目标 | 抄什么 |
|---|---|---|
| src/ui-guard.mjs（DANGER_WORDS / 快照 TTL / 失败关闭） | safety/policy.mjs + safety/approval.mjs | 危险词按语义分三组，英文不进口控件名 |
| src/tools.mjs（44 个工具实现） | tools/**/*.mjs | 逐个搬实现，重写包装 |
| src/compress.mjs（1980 行） | core/compress.mjs | 分段摘要思路，砍掉四个冗余模块 |
| src/llm.mjs（1375 行） | llm/** | SSE 解析 + 重试策略 |
| src/session-memory.mjs | store/memory.mjs | 滚动摘要 + 固定记忆两段结构 |
| src/rewind.mjs | store/rewind.mjs | 遮蔽式回退 |
| src/persona.mjs + persona-store.mjs | store/persona.mjs | 提示词拼装顺序 |
| src/config.mjs | src/config.mjs | .env 解析 |

### 6.3 只抄数据，不抄代码

| 源 | 处理 |
|---|---|
| .state/sessions/*.json | 迁移器读，转 v1 格式 |
| .state/persona.md / personas.json | 原样复制 |
| .state/models.json | 迁移，API Key 保留 |
| .state/features.json | 转成 v1 的 tools.enabled 列表 |
| .state/memory/*.md | 原样复制 |

### 6.4 不移植（本期）

qq-bridge / qq-onebot / qq-media / qq-server / napcat-runtime / voice-runtime / tts / merge-voice / skin / whale-* / fish-presence / mobile / cron / plugins / team / agents / subagent / selfwake / deadline / inbox / outbox / peer

---

## 7. 数据兼容

### 7.1 目录

```
~/.xiaoyu-agent/            (或 v1/data/)
├─ sessions/<id>.json
├─ memory/<id>.md
├─ persona.md
├─ personas.json
├─ settings.json            底线 / 安全词
├─ models.json              端点（含 key）
├─ features.json            工具开关
└─ logs/<date>.jsonl
```

### 7.2 迁移规则

- 只读老目录，写新目录，**不删不改老数据**。
- 迁移前打印差异摘要，用户确认后写。
- 冲突策略：v1 已存在同名会话 → 加后缀 `-migrated`，不覆盖。
- 迁移可重入（幂等）：用 `migratedAt` 标记。

### 7.3 会话格式

```jsonc
{
  "kind": "xiaoyu.session",
  "version": 2,
  "id": "...",
  "title": "...",
  "createdAt": 0,
  "updatedAt": 0,
  "model": "provider/model-id",
  "messages": [{ "role": "user|assistant|tool", "content": "...", "usage": {} }],
  "meta": { "migratedFrom": "v0", "migratedAt": 0 }
}
```

---

## 8. 安全模型

### 8.1 三层

**第一层：策略（policy.mjs）**
- 路径白名单（WORKSPACE 内可读写，外需审批）
- 危险词表（删除/支付/注销三组，中文优先）
- 命令模式表（`rm -rf` / `format` / `del /f /s` / `Remove-Item -Recurse`）
- 能力清单：每个工具声明 `{risk: 'read'|'write'|'exec'|'net', scope: [...]}`

**第二层：审批（approval.mjs）**
- 判定结果三态：`allow` / `deny` / `ask`
- `ask` 走 SSE 推给前端，等答复；60 秒超时按 `deny`
- **失败关闭**：判不准就 deny
- 每个决策写 trace

**第三层：隔离（sandbox.mjs）**
- `run_command` 默认在受限模式下跑：
  - Windows：低权限 token（`runas /trustlevel`）或独立工作目录 + 环境变量白名单
  - 可升级到 AppContainer（需额外权限，作为可选路径）
- 网络：默认放行本机，外部域名按需
- 超时：默认 120s，可传
- 输出截断：单条 8000 字，整轮 120000 字

### 8.2 审批矩阵

| 风险级别 | 例子 | 判定 |
|---|---|---|
| read | read_file / list_dir / search_files | allow |
| write-in | write_file（工作区内） | allow |
| write-out | write_file（工作区外） | ask |
| exec-safe | `ls` `cat` `node -v` | allow |
| exec-risk | 含删除/格式化/管道覆盖 | ask |
| exec-unknown | 判不准 | ask |
| net | fetch_url 外网 | allow |
| destructive | `rm -rf` / 格式化 | deny |

---

## 9. 里程碑状态

| ID | 里程碑 | 状态 | 完成时间 |
|---|---|---|---|
| M0 | 计划书 | ✅ 完成 | 2026-11-17 |
| M1 | 工程骨架 | ✅ 完成 | 2026-11-17 |
| M2 | 核心循环 + LLM | ✅ 完成 | 2026-11-17 |
| M3 | 工具注册表 + 核心工具 | ✅ 完成 | 2026-11-17 |
| M4 | 安全审批层 | ✅ 完成 | 2026-11-17 |
| M5 | 观测层 | ✅ 完成 | 2026-11-17 |
| M6 | 前端骨架 | ✅ 完成 | 2026-11-17 |
| M7 | MCP 客户端 | ✅ 完成 | 2026-11-17 |
| M8 | 数据迁移 | ✅ 完成 | 2026-11-17 |
| M9 | 冒烟测试 | ✅ 完成 | 2026-11-17 |

### 首版实际交付（2026-11-17）

| 项 | 计划 | 实际 |
|---|---|---|
| 源码行数 | — | 5,897 行 / 62 个文件 |
| 最大单文件 | ≤800 行 | 341 行（smoke.test.mjs） |
| API 路由 | 分层 | 21 条 / 7 个路由文件 |
| 工具 | 核心 6 个起 | 11 个 + MCP 动态桥接 |
| Provider | 3 个 | 3 个（openai / anthropic / gemini） |
| 测试 | 20+ | 22 条，全绿 |
| 前端 | React 组件化 | 6 个组件 + 设计 token 照抄 v0 |
| 迁移 | 会话/人设/底线/模型 | 4 类全部支持 + dry-run |

**未完成（明确划到 EXT）**：手机端壳、语音、团队模式、子 agent、自动更新、QQ 桥。

### 验收复核（2026-11-17）

- [x] `npm start` 起得来，`/api/health` 返回 ok
- [x] 目录结构与 §5 一致
- [x] 假 LLM 跑通一轮：提问 → 调工具 → 回灌 → 出答案
- [x] 三个 provider 请求体能生成
- [x] 429 会重试，400 不重试（retry.mjs 判定表）
- [x] 工具列表可被 `/api/tools` 列出
- [x] 单个工具文件 ≤ 200 行
- [x] `rm -rf` 被 deny
- [x] 工作区外写文件触发 ask
- [x] 60 秒不答按 deny
- [x] 每次决策有日志
- [x] 每轮生成 `<turnId>.jsonl`
- [x] 视觉 token 与 v0 一致
- [x] 单文件 ≤ 300 行（前端）
- [x] 老会话能读（dry-run 实测：34 会话 / 50 记忆 / 人设 / 3 端点）
- [x] `npm test` 全绿

### 每个里程碑的验收标准

**M1 骨架**
- [ ] `npm start` 起得来，浏览器 `:8787/api/health` 返回 ok
- [ ] 目录结构与 §5 一致
- [ ] 无循环依赖

**M2 循环**
- [ ] 假 LLM（本地 mock）能跑通一轮：提问 → 调工具 → 回灌 → 出答案
- [ ] 三个 provider 各自的请求体能生成（不校验真 key）
- [ ] 429 会重试，408 会重试，400 不重试

**M3 工具**
- [ ] read/write/list/search/run_command/plan 六个跑通
- [ ] 工具列表可被 `/api/tools` 列出
- [ ] 单个工具文件 ≤ 200 行

**M4 安全**
- [ ] `rm -rf` 被 deny
- [ ] 工作区外写文件触发 ask
- [ ] 60 秒不答按 deny
- [ ] 每次决策有 trace

**M5 观测**
- [ ] 每轮生成 `<turnId>.jsonl`
- [ ] 含 llm.request / llm.chunk / tool.call / tool.result / turn.end
- [ ] 能按 turnId 回放

**M6 前端**
- [ ] 视觉 token 与 v0 一致（逐项比对 §5.9）
- [ ] 能发消息、看流式、看工具卡片
- [ ] 单文件 ≤ 300 行

**M7 MCP**
- [ ] 能连一个 stdio MCP server 并列出工具
- [ ] 能调用并拿到结果
- [ ] 挂掉不影响主流程

**M8 迁移**
- [ ] 老会话能读进来
- [ ] 人设 / 底线 / 模型配置不丢
- [ ] 幂等：跑两次结果一致

**M9 测试**
- [ ] `npm test` 全绿
- [ ] 覆盖：路由存活 / 审批三态 / 压缩不炸 / 循环一轮

---

## 10. 测试策略

### 10.1 分层

| 层 | 手段 | 数量目标 |
|---|---|---|
| 单元 | node:test，纯函数 | 20+ |
| 集成 | 起真服务 + 假 LLM | 10+ |
| 冒烟 | 真 Electron 起窗 | 3+ |
| 手工 | 真模型对话 | 每里程碑 1 次 |

### 10.2 假 LLM 设计

`test/fake-llm.mjs`：起一个 HTTP 服务，按脚本返回 SSE。
- 场景 A：纯文本回复
- 场景 B：一次工具调用
- 场景 C：三次工具调用后答
- 场景 D：429 后成功
- 场景 E：流中断

**这是整套测试的地基**，先写它。

### 10.3 非对称验收（v0 缺的那层）

- 工具执行后，用**独立的** read_file 复核（不复用 agent 的返回值）
- 文件写入后比对实际 diff 大小
- 命令执行后检查退出码，不信 agent 自述

---

## 11. 风险与回滚

| 风险 | 概率 | 影响 | 对策 |
|---|---|---|---|
| 新架构跑不起来 | 中 | 高 | 每个里程碑必须可运行，不许「先写完再跑」 |
| 移植时丢功能 | 高 | 中 | §6 清单逐项勾，丢的写明「本期不做」 |
| 老数据被改坏 | 低 | 高 | 老目录只读，迁移只写新目录 |
| 时间超预期 | 高 | 中 | 里程碑可独立交付，M3 完成即「能用」 |
| 依赖装不上 | 低 | 中 | 复用老 node_modules（electron/react/esbuild 已在） |

### 回滚

- 代码回滚：`git checkout` 到上一个里程碑 tag
- 数据回滚：v1 数据目录独立，删掉即回到干净状态
- 完全回滚：老项目 `D:/小鱼Agent/` 从未被改动，随时可用

**v1 建独立 git 仓库，每个里程碑打 tag。**

---

## 12. UI 设计规范（必须保留）

### 12.1 颜色 token（照抄 v0）

```css
:root {
  --bg: #000000;
  --panel: #171a21;
  --panel-2: #0f1319;
  --raise: #1b2129;
  --hover: #1d2430;
  --border: #262b36;
  --text: #e6e9ef;
  --dim: #8b95a7;
  --accent: #4f8cff;
  --ok: #3fb950;
  --err: #f85149;
  --toolhub-bg: #1e232c;
  --toolhub-bg2: #232935;
  --scroll: #2c333f;
  --scroll-hover: #3b4553;
  --radius: 8px;
  --input-bg: rgba(10, 12, 17, .55);
}
```

### 12.2 字体

- 正文：`inherit`（跟随系统）
- 代码/等宽：`ui-monospace, Consolas, "Courier New", monospace`

### 12.3 交互范式（保留）

- 顶栏：会话 / 功能 / 设置 / 模型 / 纯净模式 / 清空当前
- 气泡：用户右侧、AI 左侧，鼠标悬停出现编辑按钮
- 工具调用：折叠条，可展开看参数和结果
- 流式输出：逐字追加，底部有光标
- 输入区：多行，Enter 发送 / Shift+Enter 换行

### 12.4 不能改的

- 主色 `#4f8cff`
- 深黑底 `#000000`
- 圆角 `8px`
- 气泡左右分的布局

---

## 13. 变更日志

| 日期 | 变更 | 影响范围 |
|---|---|---|
| 2026-11-17 | 建立文档，确定 ADR-001~006 | 全部 |

---

## 14. 扩展槽（新需求写这里）

> 格式：`### EXT-编号 标题` + 背景 / 期望 / 优先级 / 归属里程碑

### EXT-001 手机端 WebView 壳
- 背景：v0 有 mobile/ 工程，v1 未移植
- 期望：保留 HTTP 接口，壳后续打
- 优先级：低
- 归属：M10（未排期）

### EXT-002 语音
- 背景：v0 有 TTS + 语音运行时
- 期望：独立成插件，不进核心
- 优先级：低
- 归属：M11（未排期）

### EXT-003 团队模式
- 背景：v0 有 team / subagent / agents
- 期望：v1 先留 `core/loop.mjs` 的子 agent 接口
- 优先级：中
- 归属：M12

---

## 16. 交付标准（「做完了」的定义）

> 这一节是后来补的。起因：第一版汇报说「做完了」，但交付物只有源码，
> 用户要的是能双击的 exe。所以把「做完」的定义写死：**没有 exe，就不叫做完。**

### 16.1 七条硬指标

| # | 指标 | 验收方式 | 状态 |
|---|---|---|---|
| 1 | 有 `.exe`，双击能开窗 | 真双击，看到窗口 | ✅ 已验（用户截图确认） |
| 2 | 窗口里能聊天 | 填真端点，发一句，收到回复 | ✅ 已验（打包版 4.2s） |
| 3 | 能调工具 | 让它读文件，看到工具卡片 | ✅ 已验（list_dir 成功） |
| 4 | 危险操作弹确认 | 让它删文件，弹「不许/允许」 | ✅ 已验（收到 tool.ask，超时按拒绝） |
| 5 | 数据在 `%APPDATA%`，卸载不丢 | 装完看目录，卸载后目录还在 | ✅ 已验（`%APPDATA%\小鱼Agent-v1\data`） |
| 6 | 免安装版也能跑 | 拷到别的目录双击 | ✅ 已验（`D:\_xyportable_test` 独立跑通） |
| 7 | 源码版与打包版行为一致 | 各跑一遍同一句话 | ✅ 已验（两边都 PASS） |

### 16.4 实测暴露的第三个问题：审批把会话卡死

**现象**：`dir /a` 这种只读命令被判成 `unknown` → ask → 60 秒超时 → deny。
连问三轮，会话卡死 3 分钟。

**根因**：只读白名单太窄，只认裸 `dir`，不认 `dir /a`。

**修法（三层）**：
1. 白名单补齐带开关的形式（`dir /a`、`ls -la`、`Get-ChildItem`…）
2. 超时从 60s 降到 25s
3. 新增 `safety/trust.mjs`：审批弹窗第三个按钮「允许，以后这类别问」→ 记进 `data/trusted.json`
   - 模式粒度：`dir /a /s` → `dir *`；`git status --x` → `git status *`
   - 危险模式永远进不来（policy 层直接 deny，连问都不问）
   - 本轮内同类命令只问一次（`approvalMemo`）

**实测效果**：`dir /a` 从 60 秒降到 4.7 秒，0 次询问。信任表记住后同类命令 0 次询问。

### 16.2 打包必须处理的路径问题

| 问题 | 处理 |
|---|---|
| `app.asar` 只读，`data/` 写不进去 | `IS_PACKAGED` 为真时数据目录改到 `%APPDATA%/小鱼Agent/data` |
| `sandbox/` 在 asar 里也不可写 | 打包态工作区挪到 `DATA_DIR/workspace` |
| ESM `import()` 不认 `D:\...` | 用 `pathToFileURL().href` |
| `ELECTRON_RUN_AS_NODE` 残留 | 启动器 spawn 前删掉 |
| 开两个实例抢端口 | `requestSingleInstanceLock()` |
| asar 里 ESM 可能加载失败 | 本期 `asar: false`，稳定优先，体积换可靠性 |

### 16.3 交付物清单

- `dist/installer/XiaoyuAgent-v1.0.0-Setup-x64.exe` —— 安装包
- `dist/installer/XiaoyuAgent-v1.0.0-Portable.exe` —— 免安装单文件
- `dist/installer/win-unpacked/小鱼Agent.exe` —— 解压版
- `README.md` —— 怎么用
- `docs/PLAN.md` —— 这份计划

---

## 15. 待决问题

| # | 问题 | 需要谁定 | 状态 |
|---|---|---|---|
| 1 | v1 数据目录放 `%APPDATA%` 还是项目内 `data/` | 主人 | 待定（暂用项目内） |
| 2 | 是否需要兼容 v0 的插件格式（plugins.mjs） | 主人 | 待定（暂不兼容） |
| 3 | 打包方式：继续 electron-builder 还是换 | 主人 | 待定（继续） |
| 4 | 是否保留「纯净模式」 | 主人 | 待定（保留，成本低） |
