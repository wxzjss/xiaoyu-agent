---
name: xmind-skill
description: 读取与问答按需选用；创建、编辑仍按本技能处理。创建、理解与编辑思维导图（脑图 / .xmind）。已有 .xmind 的任何修改（改文字、改样式、增删节点、调结
hidden: true
source: workbuddy-merge
---

# WorkBuddy-XMind Skill

思维导图（脑图 / `.xmind`）的创建、理解与编辑。**改已有文件一律走本 Skill 的 `edsdk.py` → editor_sdk `mind_*`**，禁止自己写脚本改 zip。一次新建、且磁盘上还没有该文件时，完整树可以先写 **xmind-zen** 包；空白画布用 MCP `create_mind`。文件一旦存在，之后的改动实时反映到用户正在看的脑图视图。

## 快速导航

| 任务类型 | 执行路径 |
|---|---|
| 从零创建 / 生成脑图 | 阅读 [create-from-scratch](references/create-from-scratch.md)（完整树 → zen zip；空白画布 → `create_mind`） |
| 理解已有脑图 / 问答 | 阅读 [understand](references/understand.md) |
| 编辑已有脑图（改文字、改颜色/样式、增删节点、批量统一操作、调结构等） | 阅读 [edit-existing](references/edit-existing.md) |

## 硬规则:生成与编辑分流

- **编辑已有 `.xmind`（最高优先级）**:用户要改一份已经存在的脑图——改文字、改颜色/样式、增删节点、调结构、批量改、在已有树上加一批节点——一律 `edsdk.py` → editor_sdk 的 `mind_*`。禁止自己写 Python / Node 脚本（`zipfile` 解压、改 `content.json` / `content.xml`、再打包），也禁止用 Read/Write 改包内 JSON 后覆盖原文件。节点多、要大改，仍然是编辑：用 `mind_add_nodes` / `mind_remove_nodes` / 带 `node_ids` 的批量接口，不要改走脚本。
- **一次新建完整树**（磁盘上还没有这个文件：大纲/天气/功能图、节点较多）:写 editor_sdk 能打开的 **xmind-zen** `.xmind`（`manifest.json` + `metadata.json` + `content.json`），再 `present_files`。禁止 XMind 8 的 `content.xml`。这条只用于新建，不能用来覆盖或重写已有文件。
- **只要空白画布，或创建后立刻连改**:用 `create_mind`，不要手搓 zip，也不要用几十次 `mind_add_node` 去堆一棵本可以一次写完的树。
- **文件一旦存在或已打开**:之后所有改动走 `mind_*`。禁止再改 zip / `content.json`。关系线、概要、外框、标题局部富文本不要写进生成用的 zip，打开后用 `mind_*` 加。

## 调用约定（两个分支通用）

所有操作经本 Skill 的 `edsdk.py`;脚本路径必须带 `${CODEBUDDY_SKILL_DIR}`（Bash 的 cwd 是 workspace 根，裸 `edsdk.py` 会找不到文件）：

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" list mind            # 列出全部 mind_* 工具(一句话摘要)
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema <工具名>       # 查单个工具的参数(必填项/类型)
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call <工具名> [k=v ...] [--json '{...}']
```

未设置 `editor_sdk_port` 时按 39099–39108 探测;鉴权时设 `editor_sdk_token`。

**强制:先 `schema` 再 `call`。** 对任何 `mind_*`,用到哪个先 `schema` 哪个,确认必填项与取值后再 `call`,不要凭摘要猜参数。

## 硬规则:改颜色/样式前先分清"整节点"还是"一段文字"

选区 payload(`<selection_payload>`)里如果 `nodes[].textSelection` 存在,或用户明说"选中的这几个字 / 这段文字 / 把 XX 标红",说明用户**只选了节点标题里的一段子串**,不是整个节点:

- **必须用 `mind_set_title_range_style`**(定位用 `match_text=<那段文字>`,或 payload 里的 `start`/`end`),只给那段上色/加粗。
- **禁止**这种场景用 `mind_set_node_style`(那是整节点,会把整行文字都染了 —— 正是要避免的 bug)。

只有用户要改**整个节点**的样式时才用 `mind_set_node_style`。拿不准时,按"用户选了一段文字"处理,用 `mind_set_title_range_style`。
