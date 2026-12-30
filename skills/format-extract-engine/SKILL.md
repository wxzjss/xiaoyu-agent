---
name: format-extract-engine
description: 把 .docx 文档经**引擎直转**（editor-sdk 本机 POST /localapi/doc/convert_to_html）为完整 HTML 文…
hidden: true
source: workbuddy-merge
---

# format-extract-engine — 引擎版 DOCX 格式提取

<goal>
把一个 .docx 文件经引擎本机 `POST /localapi/doc/convert_to_html` 转为**完整 HTML 文档** + **图片资产**（`images/`），供调用方提取排版特征（标题 / 表格 / 底纹 / 字体 / 行距 / 缩进 / 版心宽度）。打开文档使用 MCP `open_file`，HTML 导出使用同一 editor-sdk 进程的本机 `/localapi`，不通过 MCP 转换工具。

**引擎提取契约**：

| 项目 | format-extract-engine（本 Skill） |
|---|---|
| 转换内核 | editor-sdk 本机 `POST /localapi/doc/convert_to_html` |
| HTML 形态 | **完整 HTML 文档**（含 body 版心 / 页面 meta） |
| 格式保真 | 引擎直转全格式 |
| 兜底 | **无 JS 兜底**，引擎不可用即失败 |
| 环境依赖 | Python 与运行中的 editor-sdk（支持本机转换端点） |

**职责边界**：只负责"docx → HTML/images"与"HTML 质量评估"。产物如何使用由调用方决定。
</goal>

<tools>

| 入口 | 用途 |
|------|------|
| `run.py`（一键入口） | docx → HTML：本机转换端点探活 → MCP open_file(wait) → POST /localapi/doc/convert_to_html → 图片 src 改写 → 位图对账 → manifest |
| `assess.py`（独立评估） | 引擎版 HTML 质量检查（5 项：结构完整 / 版面特征 / 图片引用 / 信噪比 / 语义结构） |

</tools>

---

<input-contract>

## 输入契约（调用方需提供）

| 参数 | 必填 | 说明 |
|------|------|------|
| `<docx-path>` | 是 | 要转换的 `.docx` 文件路径，优先绝对路径 |
| `--output-dir` | **是** | 输出**父目录**；脚本自动追加 `<artifact_id>/` 子目录隔离（不传 exit 2） |
| `--mcp-url` | 否 | 引擎 MCP 端点地址。缺省时自动发现：`EDITOR_SDK_MCP_URL` / `editor_sdk_port` 环境变量 > `~/.editor_sdk_ports` > 端口扫描 39099-39108（在同一地址上探测本机转换端点；只接受本机回环 http 地址） |

## 产物契约

```
<--output-dir>/<artifact_id>/          # artifact_id = <docx_stem>_<md5_8>，幂等隔离
├── reference_format.html              # 完整 HTML 文档（引擎原生产出）
├── images/                            # 图片资产（src 已改写为 ./images/ 相对引用）
└── format_artifact.json               # manifest（backend=engine + mcp_url + html_form）
```

- 成功时 **stdout 最后一行 = HTML 绝对路径**
- exit code：`0` 成功 / `1` 失败（含引擎不可用）/ `2` 参数错误

</input-contract>

---

<workflow>

## 标准流程

```bash
python3 <skill-dir>/run.py <docx-path> --output-dir <目标父目录>
```

内部步骤：artifact_id 计算 → 目录隔离 → **本机转换端点探活**（向 `/localapi/doc/convert_to_html` POST 空参数；新版通常返回 400，缺路由返回 404）→ MCP `open_file(wait=true)` → 本机 `POST /localapi/doc/convert_to_html`（传入 `file_id`、`image_dir`）→ 图片 src 改写（纯文件名 → `./images/文件名`，唯一后处理）→ 位图对账 → HTML 与 manifest 写盘。

## 失败语义（无兜底）

| 场景 | exit | stderr 要点 |
|------|------|------------|
| 引擎不可达 / 缺本机转换端点 | 1 | 引擎不可用 + 候选端点错误 |
| 打开失败 / 转换失败 | 1 | 引擎原始错误信息 |
| 输入文件不存在 | 1 | 解析后的绝对路径 |
| 输入 DOCX 密码保护（CFB 加密 Office 流） | 1 | `REF_DOC_PASSWORD_PROTECTED`，提示移除密码后重试；不按损坏或模板排版降级 |
| 输入 DOCX 损坏或正文结构不可读 | 1 | `DOCX_INVALID` + 原始错误 |
| 空文档 / 仅图片，无可提取正文 | 1 | `NO_TEXT_LAYER`，不执行 OCR，不宣称完成正文提取 |
| 缺 --output-dir | 2 | 提示必传 |

**本 Skill 不做 JS 自动降级**。失败必须向用户说明原因，不调用已下线的旧技能，不把失败宣称为提取成功。调用方如采用其他替代操作，须明确告知限制与实际结果，不宣称完成原提取。

## 质量评估（可选）

```bash
python3 <skill-dir>/assess.py <html-file>
```

5 项检查针对**引擎输出形态**设计（不沿用 JS 版白名单——引擎输出的 `mso-*` 属性 / `pap-*` class / 全量内联样式属正常形态，是保真的一部分）。

</workflow>

---

<restrictions>

- **不要绕过 `run.py` 直接调用转换端点**：本机路由探活、MCP 打开等待、图片 src 契约和位图对账都在 `run.py` 内
- **不要对产物 HTML 做剥壳/片段化**：完整文档是本 Skill 的契约（body 版心宽度是排版特征）
- **不要做 JS 自动兜底或调用已下线的旧技能**：失败如实反馈，替代操作必须说明限制与结果
- **不要在 SKILL.md 里引用调用方的具体阶段 / 字段 / 脚本名**

</restrictions>

---

<environment>

## 引擎端点与版本要求

- **版本要求**：实例必须支持本机 `POST /localapi/doc/convert_to_html`，与 MCP 使用同一 editor-sdk 进程；不要求 MCP `tools/list` 包含转换工具。脚本以空参数探活，HTTP 404 或不符合响应契约的候选视为不可用，继续探测下一候选。
- 端点发现（端口来源与 `<plugin_root>/scripts/wb/local/edsdk.py` 相同，但逐个探活、不发送鉴权 token）：`--mcp-url` 参数 > `EDITOR_SDK_MCP_URL` 环境变量 > `editor_sdk_port` 环境变量 > `~/.editor_sdk_ports` 配置端口（优先探测）> 端口扫描 39099-39108；只接受 `127.0.0.1` / `::1` / `localhost` 的 http 地址，不走系统代理

</environment>
