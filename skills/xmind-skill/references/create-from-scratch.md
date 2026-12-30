# 从零创建 / 生成脑图

上级：[SKILL.md](../SKILL.md)。编辑已有脑图见 [edit-existing](edit-existing.md)。

`create_mind` 只造一张官方空白画布，不是按大纲生成器。生成完整树用 zen zip 更快、更稳；空白画布或创建后立刻连改才走 MCP。

用户要改的文件**已经在磁盘上**（上传的、打开的、之前生成的）时，不要走本页。那是编辑，去 [edit-existing](edit-existing.md)，用 `mind_*`。禁止用本页的 zip 覆盖已有文件，也禁止写 Python 脚本解压改 `content.json`。

## 选哪条路径

| 用户意图 | 路径 |
|---|---|
| 一次生成完整树（大纲落地、天气/功能图、很多节点） | **A. xmind-zen zip** → `present_files` |
| 只要空白画布，或创建后立刻看着改（空图、只要中心主题） | **B. `create_mind`** → `mind_*` → `save_file` |

打开之后的任何改动（含刚生成完要补关系线/概要/局部富文本）一律走 [edit-existing](edit-existing.md)，**不要再改 zip 里的 JSON**。

## 调用约定

脚本路径必须带 `${CODEBUDDY_SKILL_DIR}`（Bash 的 cwd 是 workspace 根）：

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" list mind
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema <工具名>
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call <工具名> [k=v ...] [--json '{...}'] [--json-file args.json]
```

未设置 `editor_sdk_port` 时按 39099–39108 探测;鉴权时设 `editor_sdk_token`。**先 `schema` 再 `call`**,不要凭摘要猜参数。

## 需求澄清

只问缺失的关键信息,一轮问完(≤3 个),能从主题推断的就不要问。沟通用「中心主题 / 分支 / 子节点」这类面向用户的说法,不要暴露 `file_id`、node id、工具名。

## 路径 A — 一次生成完整树（zen zip）

交付物必须是 **editor_sdk 能打开的 xmind-zen** 包，不是 XMind 8。

包内只要三个条目，**`manifest.json` 放第一个**：

- `manifest.json`：`{"file-entries":{"content.json":{},"metadata.json":{}}}`
- `metadata.json`：至少含 `creator`（`name` / `version`）
- `content.json`：数组，每项一张画布：`id`、`class: "sheet"`、`title`、`rootTopic`（`id` / `class: "topic"` / `title`；子节点放 `children.attached`）

禁止：

- `content.xml` / `content.xml` 老包、FreeMind `.mm`
- 在 zip 里写关系线、概要、外框、标题局部富文本（打开后用 `mind_*`）
- 生成并 `present_files` 之后继续改 zip / `content.json`

写完后宿主 `present_files` 打开该 `.xmind`。需要再改时按 [edit-existing](edit-existing.md) 用 `get_pool_status` 拿 `file_id`。

## 路径 B — 空白画布 / 创建后立刻连改

### 1. 新建空白脑图并呈现给用户

```bash
# 新建空白 .xmind(一个 tab + 一个根节点"中心主题"),返回 file_id 与临时 file_path
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call create_mind
```

拿到返回的 `file_id`(后续所有 `mind_*` 都用它)与 `file_path`。**随即让宿主 `present_files` 把该 file_path 呈现到预览面板**(只在回复里说"已创建"用户是看不到的)。

### 2. 拿到根节点 id

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call mind_get_info file_id=<file_id>
```

从返回的 `tree` 里取根节点 `id`（**是 UUID，不是字面量 `root`**），并用 `mind_set_text` 把根标题改成中心主题:

```bash
# 禁止 node_id=root —— create_mind 的根 id 必须从 mind_get_info.tree.id 读取
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call mind_set_text file_id=<file_id> node_id=<root_id> text="<中心主题>"
```

### 3. 需要补少量节点时再 `mind_add_nodes`

同一父节点下的多个子节点用 `mind_add_nodes` 一次性建。不要用这条路径堆一棵本可以走路径 A 的大树。

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call mind_add_nodes file_id=<file_id> \
  --json '{"parent_id":"<root_id>","titles":["分支一","分支二","分支三"]}'
```

建树过程中若要基于现状继续,先重新 `mind_get_info` 拿最新 id。

### 4. （可选）结构、样式、主题

按需 `mind_set_node_structure` / `mind_set_node_style` / `mind_set_theme` / `mind_add_*`。先保证结构与文字正确。

### 5. 保存

```bash
# file_path 指定目标路径则另存;省略则覆盖 create_mind 的临时文件
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call save_file file_id=<file_id> file_path="<目标.xmind 绝对路径>"
```

保存后**不要主动 `close_file`**(会关掉用户正在看的视图)。

## 汇报

用自然语言说明生成了什么(中心主题、有哪几个分支);不要把 `file_id`、node id、内部工具名暴露给用户。
