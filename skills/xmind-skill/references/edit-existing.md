# 编辑已有脑图

上级：[SKILL.md](../SKILL.md)。读操作见 [understand](understand.md)。

对已有 `.xmind` 做修改：改节点文字、改节点颜色/样式、增删节点、把多个选中节点统一改样式、调整节点结构布局、加图标/备注/概要/外框等。改动实时反映到用户正在看的脑图视图。刚用 zen zip 生成并 `present_files` 过的文件也走这里。

## 禁止绕过 editor_sdk

已有文件上的任何修改都走下面的 `edsdk.py` → `mind_*`。不要自己写 Python / Node 脚本，也不要整文件重写 zip。下面都算违规，即使用户要大改、节点很多：

- `zipfile`（或等价库）解压 `.xmind`，改 `content.json` / `content.xml`，再打包覆盖
- 用 Read / Write 改包内 JSON，或另存一个新 zip 替换原文件
- 因为「改动大」就改走 [create-from-scratch](create-from-scratch.md) 的路径 A。路径 A 只用于磁盘上还不存在的新文件

批量用 `mind_add_nodes`、`mind_remove_nodes`，以及带 `node_ids` 的样式/文字接口，不要为此手写脚本。

## 调用约定

脚本路径必须带 `${CODEBUDDY_SKILL_DIR}`（Bash 的 cwd 是 workspace 根）：

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" list mind
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema <工具名>
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call <工具名> [k=v ...] [--json '{...}'] [--json-file args.json]
```

未设置 `editor_sdk_port` 时按 39099–39108 探测;鉴权时设 `editor_sdk_token`。

### 强制:先 schema 再调用

对任何 `mind_*`:**用到一个查一个**,不要一次性拉全量。

1. 从下面「常用编辑工具」或 `edsdk.py list mind` 选出工具
2. `python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema <工具名>`
3. 确认 `[✓]` 必填项、id 从 `mind_get_info` 来、样式字段名(camelCase)后再 `call`

未经 `schema` 直接拼参数属于流程违规。下面几个名字最容易和 schema 对不上,凭记忆会直接 -32603:

- 加子节点 / 加概要 / 加外框 / 重排子节点:父节点字段是 **`parent_id`**
- `mind_move_node`:目标父是 **`new_parent_id`**,不要传 `parent_id`
- `mind_remove_summary`:必填 **`parent_id` + `summary_id`**(不要用 `topic_id` 当删除键)
- `mind_remove_boundary`:必填 **`parent_id` + `boundary_id`**
- `mind_update_label`:必填 **`node_id`**,再加 `label_id`(或兼容别名 `id`)

## 工作流:先拿 file_id,再编辑,最后保存

本套操作实时可视。保存用 `save_file`;**不要主动 `close_file`**(会关掉用户正在看的视图)。

### 拿 `file_id`

- **上下文已注入**时直接用:如 `<active_document type="local" ... file_id="..."/>`,直接把该 `file_id` 传给 `mind_*`,不要重开。
- 未注入时:先让宿主 `present_files` 把该 `.xmind` 呈现给用户,再 `call get_pool_status --json '{"file_path":"<同一路径>"}'` 从 `editors` 里取真实 `file_id`(多为 UUID)。不要仅凭路径猜,也不要为已在预览的文档再 fresh `open_file`(会开出与预览脱节的另一实例)。

```bash
# 1. 定位节点:先读结构拿 node id
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call mind_get_info file_id=<file_id>

# 2. 先 schema,再改
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema mind_set_text
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call mind_set_text file_id=<file_id> node_id=<id> text="新标题"

# 3. 保存(file_path 省略则覆盖原文件)—— 到此即可,不要主动 close
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call save_file file_id=<file_id>
```

编辑后若要基于现状继续操作,先重新 `mind_get_info`;不要沿用编辑前缓存的 node id / 结构。

## 常用编辑工具

先跑 `schema` 再用。id 均来自 `mind_get_info` / `mind_get_node`。

| 意图 | 工具 |
|---|---|
| 改节点标题(纯文本) | `mind_set_text` |
| 改节点样式(颜色/字号/边框/填充等,camelCase 字段,字段级 merge) | `mind_set_node_style` |
| 只给标题里**一段文字**上样式(局部上色/加粗,按 range 或 match_text) | `mind_set_title_range_style` |
| 加子节点 / 批量加同父子节点 | `mind_add_node` / `mind_add_nodes` |
| 删节点及其子树(可批量) | `mind_remove_nodes` |
| 移动节点(目标父用 `new_parent_id`,不是 `parent_id`) | `mind_move_node` |
| 同父下重排子节点(`parent_id` + 全排列 `node_ids`) | `mind_reorder_children` |
| 折叠/展开、结构布局、备注、超链 | `mind_set_node_collapse` / `mind_set_node_structure` / `mind_set_node_notes` / `mind_set_node_href` |
| 图标/标签/图片/附件 | `mind_add_marker` / `mind_add_label` / `mind_add_node_image` / `mind_add_node_attachment` |
| 换图标(含换颜色)/删标签,文件里已有的也行 | `mind_get_node` 看 `markers[]` / `labels[]` 拿 id,再 `mind_remove_marker`(也可直接传 xmind key 如 `star-yellow`) / `mind_remove_label`;换色直接加带色 key(如 `star-green`),不另传 color |
| 概要/外框/关联线 | `mind_add_summary` / `mind_add_boundary` / `mind_add_relationship`（关联线两端字段是 `end1_id` / `end2_id`，不是 `from_id` / `to_id`） |
| 删概要 / 删外框(都要 `parent_id` + 对应 id) | `mind_remove_summary` / `mind_remove_boundary` |
| 全 tab 纯文本查找替换 | `mind_find_replace_text` |
| tab(画布)增删改名/排序 | `mind_add_tab` / `mind_rename_tab` / `mind_remove_tab` / `mind_move_tab` |

## 多选:对一组节点统一操作(重要)

用户选中多个节点要求统一改动时,**优先用带 `node_ids`(数组)的批量入参一次改完**,不要对每个节点循环 N 次单节点调用:

- `mind_set_text` / `mind_set_node_style` / `mind_set_node_notes` / `mind_set_node_collapse` / `mind_set_node_structure` 都同时接受 `node_id`(单个)**或** `node_ids`(一组,应用同一改动),二者传其一。
- 返回 `updated` / `not_found` 两个 id 列表,据此向用户汇报结果。

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema mind_set_node_style
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call mind_set_node_style file_id=<file_id> \
  --json '{"node_ids":["<id1>","<id2>","<id3>"],"style":{"fill":"#ff0000ff"}}'
```

## 只改选中的一段文字(局部上样式)

节点标题是富文本。要**只给标题里的一段文字**改颜色/加粗/斜体等(而不是整节点),用 `mind_set_title_range_style`,**不要**用 `mind_set_node_style`(那是整节点)。

- 定位那段文字:优先用选区 payload 里的 `start`/`end`(UTF-16 码元偏移);payload 没带偏移时,用 `match_text=<用户选中的那段文字>` 让工具在标题里定位(同一段文字出现多次时用 `occurrence` 消歧,0-based)。
- `style` 用 run 级键:`color` / `fontFamily` / `background`(字符串)、`fontWeight` / `fontSize`(数字,fontWeight 如 700)、`italic` / `underline` / `strike`(布尔)。只有命中的那段会变,其余文字不动。

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema mind_set_title_range_style
# 例:只把标题里的"中雨"两字标红
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call mind_set_title_range_style file_id=<file_id> \
  --json '{"node_id":"<id>","match_text":"中雨","style":{"color":"#ff0000ff"}}'
```

## 汇报

改完用自然语言说明改了什么;不要把 `file_id`、node id、内部工具名暴露给用户。
