# 【WorkBuddy 融合·已删清单】

2027-01-01 主人令：「看之前从 workbuddy 那里借鉴的技能，有什么是只有 workbuddy 能用，小鱼 Agent 用不了的，可以删」。
逐份核对 117 份 `source: workbuddy-merge` 技能后，**硬依赖 WorkBuddy 平台私有运行时 / 工具 / 插件 / 连接器、小鱼里没有对应物**的 40 份已删（同时从桌面 `skills/`、手机 APK `assets/skills/`、运行层 `data/code/skills/` 删除）。

## A. WorkBuddy 平台/云服务/工具专属（8）

| 技能 | 硬依赖 |
|---|---|
| `workbuddy-browser-use` | WorkBuddy 内嵌浏览器 MCP（`WorkBuddy Browser` IAB + 插件配置）；小鱼有自己的 browser_* 工具 |
| `workbuddy-computer-use` | WorkBuddy Computer Use 插件运行时（权限系统 + JS 注入通道） |
| `find-skills` | WorkBuddy 技能市场：`~/.workbuddy/skills-marketplace` + `search_and_install_skills` |
| `mini-program-development` | `workbuddy_miniprogram_scaffold` / `workbuddy_sites_deploy` 宿主工具 + WorkBuddy 云发布 |
| `agent-proposal-pdf` | 产出的提示词/专家清单是给「复制到 WorkBuddy 运行」用的（匹配 WorkBuddy 能力/专家团） |
| `geo-map-compliance-guard` | 依赖 WorkBuddy 运行时替换的占位符 `__WB_HTTP_PORT__` / `__WB_TMAP_SECRET__`（腾讯地图代理 key），小鱼预览不会替换 |
| `buddy-image-processing` | `connect_cloud_service` 领 token + `copilot.tencent.com` + WorkBuddy app.asar 定位 |
| `buddy-multimodal-generation` | 同上：脚本走 WorkBuddy 云端临时 token（`copilot.tencent.com`） |

## B. WorkBuddy 文档/办公插件栈（25）

依赖 WorkBuddy 本地 `editor_sdk` 服务（`edsdk.py` → `POST /mcp`、`/localapi/...`）、SheetAgent MCP、`workbuddy-pdf` CLI（由 WorkBuddy 应用按需下载，技能包内无 bin）、或 `<plugin_root>/experts/base`（小鱼里不存在）：

- `workbuddy-pdf`（CLI 靠 WorkBuddy 应用下载，`bin/` 不存在）
- `workbuddy-sheetagent`（SheetAgent MCP + `.codebuddy-plugin` hooks）
- `workbuddy-sheet-generation`（workbuddy-sheetagent 的子流程）
- `workbuddy-pptx-skill`（`scripts/edsdk.py` → editor_sdk）
- `xmind-skill`（`scripts/edsdk.py` → editor_sdk mind_*）
- `html-to-doc`（`<plugin_root>/scripts/wb/local/edsdk.py` + `.codebuddy-plugin`）
- `format-extract-engine`（POST `/localapi/doc/convert_to_html`）
- `workbuddy-office-routing`（路由到上面整套 WorkBuddy office 插件 + edsdk）
- `tdoc-orchestrator`（`<plugin_root>` 的 agents/experts/base，本目录缺 base）
- `paper`（`editor_sdk_port` / `edsdk` / `WORKBUDDY_CONFIG_DIR`）
- `doc-typeset`（强制规范文件 `<plugin_root>/agents/references/html_rules.md`、`../../agents/references/chart_html.md` 缺失）
- `generate-fillable-contract-html`（只服务 `html-to-doc` 的 `data-docx-field/bookmark` 管线）
- 本地通道专家 13 份（Step 0 就调 `<base_root>/scripts/prepare.py`，`<base_root>=<plugin_root>/experts/base` 不存在，交付还依赖 WorkBuddy 的 `present_files`）：
  `annual-report`、`brief-compose`、`general-writer`、`government-doc`、`industry-research`、`legal-contract`、`marketing`、`meeting-minutes`、`poetry-prose`、`science-writing`、`securities-research`、`tech-blog`、`work-report`

## C. WorkBuddy 连接器 / CLI 账号类（7）

| 技能 | 硬依赖 |
|---|---|
| `github` | WorkBuddy github connector（`github` MCP server） |
| `libtv-blender-live-action` | LibTV MCP 连接器 + WorkBuddy `DeferExecuteTool` |
| `libtv-to-treatment` | LibTV 连接器 / 画布读取 |
| `music-driven-product-ad` | LibTV + WorkBuddy `DeferExecuteTool` |
| `wecom-unified` | `wecom-cli` + WorkBuddy 本地运行时（企微账号链路） |
| `tmeet-skill` | `tmeet` CLI + 腾讯会议账号 |
| `dalan-ld-blender` | 插件工具 `mcp__dalan-ld-blender__dalan_status/permit`（WorkBuddy 市场插件，小鱼未配） |

## 保留但注意前提（未删）

- **Godot / 游戏开发族**（`godot-*`、`game-*`、`*-system`、`project-scaffold` 等）：依赖 `godot-mcp`，小鱼可配 MCP 后跑；没配时这些技能已带【运行前提】降级为「只给代码说明」。
- `workbuddy-docx-skill`：`scripts/make_docx.py` 是纯 python-docx，可独立跑（需本机有 python-docx）。
- `ai97-media`：依赖本机 AI97 客户端（`D:\AI97\AI97Media.exe` 存在），不依赖 WorkBuddy 账号；但脚本里写死了 `C:\Users\35453\.workbuddy\skills\ai97-media\output` 路径。
- `design-token` / `html-review`：组件自包含（脚本/主题模板都在），保留。
- `finance-skill`：知识本体自足的金融技能（正文里提到的 WebSearch(mode=deep/lite) 小鱼没有，遇到时按小鱼 web_search 口径走）。
- `session-continuity`：方法论通用，其中 WorkBuddy 路径只是示例。
- `pdf-image-text-extractor`：依赖第三方 REDFOX API Key（不是 WorkBuddy 专属）。
