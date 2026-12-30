# 理解已有脑图 / 问答

读懂一份已有 `.xmind`，回答关于它的问题（某个分支讲什么、整体结构、某段文字在哪个节点、共有几个画布/tab 等）。用下面的 `mind_get_info` / `mind_get_outline`，不要解压文件去读 `content.json`。

要改内容则转 [edit-existing](edit-existing.md)。

## 调用约定

读操作同样经本 Skill 的 `edsdk.py`，路径必须带 `${CODEBUDDY_SKILL_DIR}`：

```bash
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" list mind
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" schema <工具名>
python3 "${CODEBUDDY_SKILL_DIR}/scripts/edsdk.py" call <工具名> ...
```

拿 `file_id` 的规则与编辑分支相同,见 [edit-existing](edit-existing.md)「工作流」。拿到真实 `file_id` 后再读,不要凭路径猜。调用任何 `mind_*` 前先 `schema` 该工具。

## 读侧常用工具

| 意图 | 工具 |
|---|---|
| 脑图整体:tab 列表 + 活动 tab 的节点树(id+标题+层级) + 节点总数 | `mind_get_info` |
| 把某个 tab 导成 markdown 大纲(只含 attached 层级),一次喂给模型 | `mind_get_outline` |
| 某个节点的全部属性(标题/折叠/超链/结构/备注/样式/图标与标签列表/子节点 id) | `mind_get_node` |
| 主题(topic / 结构 / 画布样式) | `mind_get_theme` |

不确定结构时先 `mind_get_info`(或 `mind_get_outline`)拿到节点 id 与层级,再按需 `mind_get_node` 精读,不要盲目逐个拉。

读完用自然语言回答用户;不要把内部工具名、`file_id`、节点 id 讲给用户。
