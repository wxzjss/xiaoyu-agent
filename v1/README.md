# 小鱼Agent v1.1

> 一个能日常用的桌面 Agent：Electron 外壳 + 零依赖 Node 内核 + 多 provider + 统一审批 + 可回放 trace。
>
> 支持视频背景、双角色聊天、会话分型（工作/聊天）、拖拽上传、她给你发文件。

---

## 快速开始

```bash
# 1. 装依赖（只装 Electron / React / esbuild）
npm install

# 2. 构建前端
npm run build:ui

# 3. 起桌面窗口
npm start

# Windows 上也可以直接双击 start.bat（会自己清掉 ELECTRON_RUN_AS_NODE）
# 或者只起服务，用浏览器打开
npm run server
```

打开后点右上【设置】→ 模型 → 填一个端点（接口地址 / 模型名 / Key）→ 测连通 → 保存。

---

## 和 v0 的关系

| | v0（老版本） | v1（这一版） |
|---|---|---|
| 源码 | 69,106 行 / 115 个模块 | 5,897 行 / 62 个文件 |
| 最大单文件 | server.mjs 16,690 行 | 341 行 |
| API 路由 | 204 个挤在 1 个文件 | 21 个分散在 7 个文件 |
| 前端 | 24,740 行单 HTML | React 组件化 |
| 测试 | 0 | 22 条，全绿 |
| 模型协议 | 只 OpenAI 兼容 | OpenAI / Anthropic / Gemini |
| 工具协议 | 无 | MCP 客户端 |
| 审批 | 只管 UI 动作 | 所有工具统一过闸 |
| 日志 | 散落五处 | 单一出口，JSONL |
| trace | 无 | 每轮可回放 |

**v0 的目录一个字节都没改**，随时能回去。

---

## 会话分两种

| | 工作会话 | 聊天会话 |
|---|---|---|
| 工作区 | 独立目录，工具能自由读写 | 没有 |
| 工具 | 12 个全开 | 只有 plan / note / memory_add / memory_search |
| 人设 | 你自己维护的 `persona.md` | 小鱼 / 小鲸（可切） |
| 适合 | 写代码、处理文件、跑脚本 | 纯聊天 |

侧栏顶部两个按钮：「+ 工作」「+ 聊天」。

聊天会话的人设是**从 v0 原封不动复制**的：

- `data/agents/xiaoyu.md` —— 小鱼
- `data/agents/jingyuniang.md` —— 小鲸

想改就直接编辑这两个文件。

---

## 文件

**收**：把文件拖进窗口，或者 Ctrl+V 粘贴截图。单个最大 100MB，支持图片 / 文档 / 压缩包 / 视频 / 音频。

**发**：让她调 `send_file`，文件会显示成可下载的卡片。只能发工作区里的文件，`.env` 和密钥类硬拦。

---

## 界面

- 无边框窗口，自绘标题栏（拖拽区 + 三个窗口键）
- 启动默认最大化；F11 真全屏，Esc 退出
- 视频背景（可关 / 可换 / 可调暗度），带三层压暗
- 背景音乐（默认不响，点了才播）
- 思考档位三档：快 / 中 / 深
- 加号菜单：上传文件 / 切换角色 / 截图提示 / 清空上下文 / 导出会话 / 会话设置

---

## 架构

九层，自下而上：

```
server/     HTTP 层：router + routes/*（21 个接口，分 7 个域）
core/       Agent 循环：loop / context / compress / turn-state / events
llm/        模型层：index（路由）+ providers/{openai,anthropic,gemini}
tools/      工具层：注册表 + 一工具一文件
safety/     安全层：policy（判）+ approval（问）+ sandbox（隔离）
proto/mcp/  协议层：MCP 客户端 + 桥接
store/      存储层：会话 / 人设 / 设置 / 模型 / 迁移
obs/        观测层：log（JSONL）+ trace（每轮可回放）
ui/         界面层：React + 设计 token 照抄 v0
```

### 层间铁律

- `core` 不知道 `llm` 是什么品牌
- `llm` 不知道 `tools` 存在
- `tools` 不知道 `ui` 存在
- **所有工具调用都必须过 `tools/index.mjs` 的 dispatch，审批在出口做**

### 为什么这么分

v0 的教训：`server.mjs` 一个文件装了 9 个子系统，任何一处语法错误整个 app 起不来；`ui-guard` 的护栏写在工具内部，于是 `run_command` 就漏了。

v1 把「判断」和「执行」拆开，把「审批」放到唯一出口 —— 想漏都漏不掉。

---

## 安全模型

三层，逐层收窄：

**第一层 策略（policy.mjs）**
- 路径白名单：工作区内自由读写，区外要问
- 危险命令表：`rm -rf` / `format` / `del /s /q` / 管道下载执行 → 直接拒
- 只读命令白名单：`ls` / `cat` / `git status` → 放行
- 判不准 → 问（不是放行）

**第二层 审批（approval.mjs）**
- 三态：allow / deny / ask
- ask 走 SSE 推到界面，25 秒不答按拒绝（失败关闭）
- 弹窗三个选项：不许 / 允许这一次 / **允许，以后这类别问**
- 「以后别问」记进 `data/trusted.json`，按命令首词归纳（`dir *` / `git status *`）
- 危险模式永远进不了信任表（policy 层直接拒，连问都不问）
- 同一轮里同类命令只问一次，不会一条条烦你

**第三层 隔离（sandbox.mjs）**
- 环境变量净化：子进程拿不到 API Key / Token / 私钥
- cwd 锁定工作区
- 超时杀进程树
- 输出限额

**说清楚做不到什么**：这是「防呆 + 防误伤 + 防泄密」，不是「防定向攻击」。
真正的强隔离要靠 OS 账号分权，那属于部署层。

---

## 观测

两套，用途不同：

- `data/logs/YYYY-MM-DD.jsonl` —— 系统视角，跨模块，按天分文件
- `data/traces/<turnId>.jsonl` —— 事务视角，一轮一个文件，逐步可回放

每一步都记：`turn.start` → `llm.request` → `llm.response` → `tool.call` → `tool.result` → `turn.end`。

出问题不用猜，直接看 trace。

---

## MCP

在 `data/mcp.json` 里配：

```json
{
  "servers": [
    {
      "name": "filesystem",
      "command": "npx",
      "args": ["-y", "@modelcontextprotocol/server-filesystem", "D:/tmp"]
    }
  ]
}
```

重启后工具会以 `mcp__<server>__<tool>` 的名字出现。
MCP 工具一律按 `exec` 风险处理（server 说它只读不算数）。

---

## 打包成 exe

```bash
npm run pack:dir    # 只出解压版 → dist/installer/win-unpacked/小鱼Agent.exe
npm run pack:exe    # 出安装包 + 免安装单文件
```

产物在 `dist/installer/`：

| 文件 | 说明 |
|---|---|
| `XiaoyuAgent-v1.0.0-Setup-x64.exe` | NSIS 安装包，可选安装目录、建桌面快捷方式 |
| `XiaoyuAgent-v1.0.0-Portable.exe` | 免安装单文件，拷走就能用 |
| `win-unpacked/小鱼Agent.exe` | 解压版，调试用 |

**数据位置**（打包版和源码版不一样，这是故意的）：

- 源码态：项目内 `data/`
- 打包版：`%APPDATA%\小鱼Agent-v1\data\` —— 因为 app.asar 只读，写不进去；带 `-v1` 是为了不和 v0 的 `%APPDATA%\小鱼Agent\data` 撞车（两边会话格式不一样，实测撞过）

卸载不删数据（`deleteAppDataOnUninstall: false`）。

---

## 数据迁移

```bash
node scripts/migrate.mjs --dry   # 看会迁多少
node scripts/migrate.mjs         # 真迁
```

迁什么：会话、会话记忆、人设、模型端点。
老目录只读，不覆盖，幂等（跑两次结果一样）。

---

## 目录

```
v1/
├─ electron/      主进程 + 安全桥
├─ src/
│  ├─ core/       循环 / 上下文 / 压缩 / 轮次状态
│  ├─ llm/        模型路由 + 三个 provider
│  ├─ tools/      工具注册表 + fs / shell / web / meta / memory
│  ├─ safety/     策略 / 审批 / 隔离
│  ├─ proto/mcp/  MCP 客户端
│  ├─ store/      会话 / 人设 / 设置 / 模型 / 迁移
│  ├─ obs/        日志 / trace
│  └─ server/     路由 + 接口
├─ ui/            React 界面
├─ test/          冒烟测试
├─ scripts/       迁移等维护脚本
└─ docs/PLAN.md   重构计划书
```

---

## 本期没做（v0 有，按需回迁）

QQ 桥 / OneBot / 语音 TTS / 视频背景 / 背景音乐 / 手机端 APK / 自动更新 / 团队模式 / 子 agent

接口留了，实现没搬。要哪个说一声。

---

## 测试

```bash
npm test
```

22 条，覆盖：
- 服务层：health / 404 / 会话增删
- 循环层：纯文本 / 一次工具 / 三次工具 / 工具真执行
- 安全层：递归删除拒 / 强制删除拒 / 下载执行拒 / 未知命令问 / 越界写问
- 压缩层：阈值不触发 / 触发折叠 / 单条压头尾
- 估算层：中英文 token 差

---

## 许可

MIT
