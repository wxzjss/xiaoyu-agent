# 小鱼Agent v1.1 · 功能扩展计划书

> 建立：2026-11-17 22:20
> 状态：执行中
> 版本目标：1.1.0
> 关联：`PLAN.md`（v1 重构基线）→ 本文件（v1.1 功能扩展）

---

## 0. 一句话

从「能跑的骨架」变成「能日常用、能发出去」的产品。

---

## 1. 需求矩阵

### 1.1 用户明确提出的（17 条）

| # | 需求 | 类型 | 归属阶段 |
|---|---|---|---|
| R1 | 启动默认全屏 | 窗口 | P1 |
| R2 | 移植 v0 视频背景 | 视觉 | P2 |
| R3 | 移植 v0 背景音乐 | 视觉 | P2 |
| R4 | 工作会话保持现有背景但可选切换；背景是聊天会话默认背景 | 视觉 | P2 |
| R5 | 窗口四周系统边框难看 → 自绘无边框 | 窗口 | P1 |
| R6 | 工具调用条点击展不开、显示不全 | Bug | P4 |
| R7 | 思考档位切换 | 模型 | P4 |
| R8 | 会话分聊天/工作，不同工作区 | 数据模型 | P3 |
| R9 | 聊天会话纯娱乐，可开多个智能体 | 数据模型 | P3 |
| R10 | 工作会话用现有人设 | 数据模型 | P3 |
| R11 | 聊天会话复制 v0 小鱼+小鲸人设（原封不动） | 数据模型 | P3 |
| R12 | 聊天会话权限有限 | 安全 | P3 |
| R13 | 输入框左侧加号，展开功能自定 | UI | P4 |
| R14 | 发文件（图片/文档/压缩包/视频），支持拖拽+粘贴 | 文件 | P5 |
| R15 | 联网能力 | 工具 | P5 |
| R16 | 她能给用户发文件 | 工具 | P5 |
| R17 | 发布到 GitHub | 发布 | P6 |

### 1.2 我补充的（用户没提但必须有）

| # | 补充项 | 为什么必须 |
|---|---|---|
| S1 | 无边框窗口的拖拽区、缩放边缘、双击最大化 | 去掉系统边框就必须自己实现，否则窗口拖不动、拉不大 |
| S2 | 窗口控制按钮（最小化/最大化/关闭）自绘 | 同上 |
| S3 | 全屏状态记忆 + Esc 退出提示 | 默认全屏后，用户不知道怎么退出会很慌 |
| S4 | 视频背景的开关 + 暗度调节 + 自定义文件 | 视频解码吃 GPU，笔记本会烫；必须能关 |
| S5 | 音乐自动播放限制处理 | 浏览器/Electron 禁止无交互自动播放，要「点一下才开始」 |
| S6 | 音乐音量记忆 + 静音 | 每次开机炸一下耳朵是灾难 |
| S7 | 会话类型迁移：老会话默认归「工作」 | 不然 34 个会话不知道去哪 |
| S8 | 每个工作会话独立工作区目录 | 「不同工作区」的落地方式 |
| S9 | 聊天会话权限白名单 | 「权限有限」要落到具体的工具集合 |
| S10 | 智能体切换时的上下文隔离 | 小鱼和小鲸不能共享记忆，否则人格串味 |
| S11 | 加号菜单的六项功能定义 | 用户让我定，得定清楚 |
| S12 | 附件类型白名单 + 大小上限 + 存储路径 | 不限制会被 4GB 视频卡死 |
| S13 | 拖拽的视觉反馈（覆盖层） | 拖到窗口上没反应，用户以为不支持 |
| S14 | 粘贴截图的命名与去重 | 连按三次 Ctrl+V 会产生三个同名文件 |
| S15 | 发文件的安全边界（不许发 .env/key） | agent 有读文件的权限，没有「不许外发」的约束 |
| S16 | 联网失败的可读报错 | 现在 fetch 失败只给英文堆栈 |
| S17 | 首次启动引导（没配模型时） | 发布给别人用，第一眼不能是空白 |
| S18 | 快捷键（新会话/发送/全屏/搜索） | 日常用的效率 |
| S19 | 托盘图标 + 关闭到托盘（可选） | 桌面应用惯例 |
| S20 | GitHub 发布的敏感信息扫描 | 仓库里有 key 就完蛋 |
| S21 | README 中英双语 + 截图 | 开源项目门面 |
| S22 | 版本号 + CHANGELOG | 发布必需 |
| S23 | LICENSE 与第三方许可声明 | 开源合规（Electron/React/字体） |
| S24 | 打包体积优化（去掉未用依赖） | 269MB 有点大 |

### 1.3 明确不做（写清楚，避免期待落空）

| 项 | 原因 |
|---|---|
| 自动更新（electron-updater） | 需要签名证书，本期先手工发版 |
| 多语言 i18n | 只有中文用户，不做抽象 |
| 无障碍（屏幕阅读器） | 本期不做，记进 backlog |
| 手机端同步 | v0 有，本期不移植 |
| 语音输入/输出 | v0 有，本期不移植 |
| 群聊多角色同场 | 先做「一个会话一个智能体」，群聊进 backlog |

---

## 2. 设计决策（ADR）

### ADR-101 无边框 + 自绘标题栏

- **决策**：`frame: false` + `titleBarStyle: 'hidden'`，自绘 44px 标题栏
- **理由**：Windows 默认边框在深色界面上是灰白条，割裂感强
- **代价**：必须自己实现拖拽（`-webkit-app-region: drag`）、缩放（Electron `resizable` 保留）、双击最大化
- **注意**：`-webkit-app-region: drag` 区域内的按钮必须设 `no-drag`，否则点不到

### ADR-102 默认全屏用「最大化」而不是「真全屏」

- **决策**：启动时 `maximize()`，不是 `setFullScreen(true)`
- **理由**：真全屏会隐藏任务栏，用户切不了别的程序；最大化保留任务栏更友好
- **例外**：F11 才是真全屏
- **记忆**：窗口状态存 `data/window.json`，下次按上次的来（首次默认最大化）

### ADR-103 视频背景用 CSS 三层，不做 canvas

- **决策**：`<video>` + 黑色蒙版 + 暗色薄纱三层，`object-fit: cover`
- **理由**：v0 实测这套最省事、不挡点击、不影响面板
- **性能**：`preload="auto"`、`loop`、`muted`；页面隐藏时 `pause()`
- **开关**：`data/skin.json` 存 `{ video: true, music: true, dim: 0.2, veil: 0.14, file: '' }`

### ADR-104 会话分型：`type: 'chat' | 'work'`

- **决策**：会话对象加 `type` 字段；`workspace` 字段存该会话的工作目录
- **默认**：新建时让用户选（两个大按钮），老的 34 个会话迁移为 `work`
- **工作区**：
  - work：`data/workspaces/<sessionId>/`，可自定义
  - chat：无工作区（不给文件工具）

### ADR-105 聊天会话的权限白名单

- **决策**：聊天会话只开放 `plan` / `note` / `memory_add` / `memory_search` / `read_file`（限附件目录）
- **禁**：`run_command` / `write_file` / `web_search` / `fetch_url` / 一切文件写操作
- **理由**：「纯娱乐」意味着不需要动手能力，能力越少越安全
- **实现**：`core/loop.mjs` 按会话 type 过滤 `toolSpecs()`，不是靠提示词约束

### ADR-106 聊天会话的智能体：一个会话一个角色

- **决策**：会话存 `agentId`，切换角色 = 换系统提示 + 换记忆文件
- **理由**：多人同场会让上下文混乱、token 翻倍；「可开多个智能体」通过「开多个会话」满足
- **数据**：`data/agents/{xiaoyu,jingyuniang}.md`，原封不动复制 v0 的人设

### ADR-107 思考档位：low / medium / high

- **决策**：会话级设置，存 `thinking: 'low'|'medium'|'high'`
- **映射**：
  - low → 不发 reasoning 参数、temperature 0.7、max_tokens 2048
  - medium → 默认，max_tokens 8192
  - high → 若 provider 支持则开 reasoning（OpenAI 的 `reasoning_effort`、Anthropic 的 thinking budget），max_tokens 16384
- **UI**：顶栏一个三档开关，切换即生效（下一轮）

### ADR-108 附件：先落盘再引用

- **决策**：上传的文件存 `data/uploads/<sessionId>/<ts>-<name>`，消息里存 `{type:'file', path, name, size, mime}`
- **理由**：不把 base64 塞进消息（会让会话文件爆炸）
- **限额**：单文件 100MB，单条消息最多 10 个附件
- **类型**：图片（png/jpg/gif/webp）、文档（pdf/docx/txt/md/xlsx/pptx）、压缩包（zip/7z/rar）、视频（mp4/mov/webm）、音频（mp3/wav/m4a）

### ADR-109 加号菜单六项

| 项 | 作用 |
|---|---|
| 上传文件 | 打开文件选择器，支持多选 |
| 截图 | 调 `desktopCapturer` 截当前窗口，或提示用系统截图后粘贴 |
| 切换智能体 | 聊天会话专用，小鱼 ⇄ 小鲸 |
| 清空上下文 | 保留会话，清空消息（带确认） |
| 导出会话 | 下载 `.md` |
| 会话设置 | 打开右侧抽屉：类型/工作区/思考档位/背景 |

### ADR-110 GitHub 发布：只发代码，不发数据

- **决策**：两个仓库概念分开
  - **公开仓库**：源代码（`v1/`），不含 `data/`、`dist/`、`.env`
  - **Release**：附两个 exe
- **检查**：发版前跑 `scripts/scan-secrets.mjs`，命中即中止

---

## 3. 架构变更

### 3.1 新增模块

```
src/
├─ store/
│  ├─ agents.mjs        智能体人设读写（小鱼/小鲸）
│  └─ attachments.mjs   附件落盘与索引
├─ tools/
│  ├─ file/
│  │  └─ send.mjs       send_file：给用户发文件
│  └─ ...
├─ core/
│  └─ thinking.mjs      思考档位 → 模型参数映射
ui/src/
├─ components/
│  ├─ TitleBar.jsx      自绘标题栏（拖拽 + 三键）
│  ├─ VideoBg.jsx       视频背景三层
│  ├─ Music.jsx         背景音乐
│  ├─ PlusMenu.jsx      加号菜单
│  ├─ DropZone.jsx      拖拽覆盖层
│  └─ SessionCreate.jsx 新建会话时的类型选择
```

### 3.2 数据模型变更

```jsonc
// 会话
{
  "id": "...",
  "type": "chat" | "work",       // 新增
  "agentId": "xiaoyu" | "jingyuniang",  // 新增，chat 必填
  "workspace": "data/workspaces/<id>",  // 新增，work 必填
  "thinking": "low" | "medium" | "high", // 新增
  "messages": [...],
  "attachments": [...]            // 新增，本会话附件索引
}
```

```jsonc
// data/skin.json 新增
{
  "video": true,
  "music": false,
  "dim": 0.2,
  "veil": 0.14,
  "file": "",          // 自定义背景路径，空 = 内置
  "musicFile": "",
  "volume": 0.35
}
```

### 3.3 接口变更

| 接口 | 变更 |
|---|---|
| `POST /api/sessions` | body 加 `type` / `agentId` |
| `GET /api/agents` | 新增：列智能体 |
| `POST /api/upload` | 新增：multipart 上传 |
| `GET /api/uploads/:session/:file` | 新增：读附件 |
| `GET/POST /api/skin` | 新增：背景与音乐设置 |
| `GET /api/files/:path` | 新增：下载（send_file 用） |

---

## 4. 分阶段实施

### P1 窗口与全屏（R1 R5 + S1 S2 S3 S19）

- [ ] `frame: false` + 自绘标题栏（44px，拖拽区 + 三键）
- [ ] 启动 `maximize()`，F11 真全屏，Esc 退出
- [ ] 窗口状态记忆 `data/window.json`
- [ ] 边缘缩放（Electron `resizable: true` 保留即可，`frame:false` 下需 CSS `-webkit-app-region` 配合）
- **验收**：拖得动、拉得大、三键正常、下次记住大小

### P2 背景与音乐（R2 R3 R4 + S4 S5 S6）

- [ ] 复制 `assets/background.mp4` + `bg-music.m4a`
- [ ] `VideoBg.jsx` 三层结构
- [ ] 设置抽屉加「外观」页：开关、暗度、换本地文件
- [ ] 音乐：默认静音，点播放才响；音量记忆
- **验收**：视频能播、能关、能换；音乐点了才响、音量记住

### P3 会话分型（R8 R9 R10 R11 R12 + S7 S8 S9 S10 S11）

- [ ] 会话加 `type` / `agentId` / `workspace`
- [ ] 新建会话弹类型选择（聊天 / 工作）
- [ ] 工作会话：独立工作区目录
- [ ] 聊天会话：工具白名单 + 人设选小鱼/小鲸
- [ ] 复制 `persona/xiaoyu.md` → `data/agents/xiaoyu.md`
- [ ] 复制 `persona/agents/jingyuniang.md` → `data/agents/jingyuniang.md`
- [ ] 老会话迁移为 `work`
- **验收**：两种会话各开一个，工具列表不一样，人设不一样

### P4 UI 细节（R6 R7 R13 + S18）

- [ ] 修工具条：点击展开、内容不截断、长内容可滚动
- [ ] 思考档位三档开关
- [ ] 加号菜单六项
- [ ] 快捷键
- **验收**：点工具条能展开、切档位生效、加号能用

### P5 文件与联网（R14 R15 R16 + S12 S13 S14 S15 S16）

- [ ] 上传接口（multipart）+ 附件落盘
- [ ] 拖拽覆盖层
- [ ] 粘贴图片
- [ ] 消息里渲染附件卡片（图片预览、文件下载）
- [ ] `send_file` 工具（agent 发给用户）
- [ ] 联网：补 UA/超时/编码处理，失败给中文提示
- **验收**：拖一个 zip 进去、粘一张图、让她发个文件出来

### P6 发布准备（R17 + S17 S20 S21 S22 S23 S24）

- [ ] README 重写（中英 + 截图）
- [ ] LICENSE + 第三方许可
- [ ] CHANGELOG
- [ ] `scripts/scan-secrets.mjs`
- [ ] .gitignore 复查
- [ ] 打包 + 产物校验
- [ ] GitHub 仓库结构与 Release 说明
- **验收**：`git archive` 出来能给别人跑

---

## 5. 验收标准（v1.1 完成定义）

| # | 标准 |
|---|---|
| 1 | 双击 exe 直接最大化打开，界面完整，无系统灰边 |
| 2 | 窗口能拖、能拉、能最小化/最大化/关闭 |
| 3 | 视频背景在播，能在设置里关掉、换文件 |
| 4 | 音乐默认不响，点了才响，音量记住 |
| 5 | 新建会话能选「聊天」或「工作」 |
| 6 | 聊天会话里工具只有聊天类；工作会话有全套 |
| 7 | 聊天会话能切小鱼/小鲸，人设逐字来自 v0 |
| 8 | 工作会话各自有独立目录 |
| 9 | 工具条点击能展开，内容完整 |
| 10 | 思考档位三档可切 |
| 11 | 加号菜单六项都能用 |
| 12 | 拖文件进窗口有覆盖层，松手能上传 |
| 13 | Ctrl+V 粘图能进消息 |
| 14 | 她能用 send_file 给我一个文件 |
| 15 | 联网搜索和抓网页能用，失败有中文提示 |
| 16 | 打包出 exe，双击能跑，数据在 APPDATA |
| 17 | 仓库里没有 key、没有 data、没有 exe |

---

## 6. 风险

| 风险 | 影响 | 对策 |
|---|---|---|
| 无边框窗口拖不动 | 高 | `-webkit-app-region: drag` + 按钮 `no-drag`，实测 |
| 视频背景吃 GPU | 中 | 提供开关；页面隐藏时暂停 |
| 自动播放被拦 | 中 | 首次点击才播，记状态 |
| 附件太大撑爆 | 中 | 单文件 100MB、单条 10 个 |
| 聊天会话权限漏放 | 高 | 工具白名单在 loop 层过滤，不靠提示词 |
| 智能体串味 | 中 | 每个 agent 独立记忆文件 |
| GitHub 泄露 key | 极高 | 发版前扫描，命中中止 |

---

## 7. GitHub 发布清单

**仓库结构**

```
xiaoyu-agent/
├─ README.md            中英双语
├─ README.en.md
├─ LICENSE              MIT
├─ CHANGELOG.md
├─ .gitignore
├─ assets/              图标 + 截图（不含大视频）
├─ electron/  src/  ui/  test/  scripts/
└─ docs/                计划与设计
```

**发版前必查**

- [ ] `git grep -n "sk-" ` 无命中
- [ ] 无 `.env` / `data/` / `node_modules/` / `dist/`
- [ ] `assets/background.mp4` 是否要带（11MB，建议放 Release 而不是仓库）
- [ ] README 截图是新界面
- [ ] 版本号 `1.1.0`
- [ ] Release 附 `Setup.exe` + `Portable.exe`

**不建议放进仓库的**

- 11MB 的背景视频（放 Release 附件，或首次启动引导用户选本地视频）
- 打包产物
- 任何用户数据

---

## 8. 变更日志

| 日期 | 变更 |
|---|---|
| 2026-11-17 | 建立，需求矩阵 17 条 + 补充 24 条 + 不做 6 条 |
