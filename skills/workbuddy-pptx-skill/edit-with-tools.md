# 使用工具编辑 PPT

沿用[公共编辑流程](edit-existing.md)确定文稿和改动范围。通过 `file_path` 指向当前工作稿。

## 1. 选工具和查参数

从[工具清单](references/cli/slide-tools.md)选工具，首次使用或换版本后用 `slidep edit schema <工具名>` 确认必填项、类型、取值范围、互斥项和单位。同一会话复用已查的 schema。页码、表格行列和动画索引从 0 开始。[命令格式与返回值](references/cli/slidep-cli.md#slidep-edit)

## 2. 读取页面与对象状态

- 只知道页标题时，用 `read_presentation_info` 找页。
- 已知页码时，用 `read_page_info` 读该页。例如第 3 页传 `page_index: 2`。
- 查逐段格式、表格单元格样式、图表数据或组内对象时，用 `read_shape_info`。

## 3. 执行编辑与回执核对

调用时，把 JSON 参数对象放在工具名后。多步按依赖顺序执行，先确认工具覆盖的对象范围，尤其是全稿替换时的组合内文字和表格单元格。

- 一次删除多页时，按删除前的页序传索引。删页或清空前，先确认后续写入所需的参数和原值。
- 下一步依赖新对象时，先创建并取返回的 ID，再准备下一步。增删页或改文字后，重新确认页序或字符区间。
- 查每项 `status`、`applied` 和 `failed`。部分失败、超时或结果不明时，先读回受影响对象，只补尚未生效的项。需要撤销某次修改时，取该次修改的版本号调用 `undo_ai_edit`。

`slidep edit` 支持批量调用，每批最多 200 条。

## 4. 保存与回执

原位保存用 `slidep edit call save_file '{"file_path":"/abs/deck.pptx"}'`。另存时加 `output_path`，按返回的 `data.output_path` 找到交付文件。

`save_file` 返回 `ok: true` 即已完成磁盘保存；`data.summary.lost` 仅作导出计数参考（除主动删页/删图外，导出器精简 SVG 兜底图、不回写图表旧 `.xlsx` 附件属 SDK 已知问题，不影响 PPT 保存），无需因此解包检查。保存后的对象核对见[编辑手册](edit-existing.md)。

## 5. 工具的格式副作用与边界

- `replace_text_on_slide_page` 只替换指定页未组合的普通形状和文本框。对同一形状的多段字符样式，用 `update_text_properties` 按 `text_range` 逐段修改，并用 `read_shape_info` 核对。
- `update_table_cell_properties` 只传样式时保留原文字。
- `replace_subchart_data` 替换指定子图全部系列和分类，可能重置系列格式，也不会同步原嵌入工作簿。改前用 `read_shape_info` 记下样式，按需用 `update_chart_appearance` 恢复。

### 示例：把柱状图的显示单位改成万元

用 `read_shape_info` 查看数值轴标题、数字格式和系列数据。例如原始数据 10,000 元要显示为 1 万元。若已确认刻度按万元显示，用 `update_chart_appearance` 把轴标题从“元”改成“万元”。若刻度仍按元显示，先确认工具能调整显示倍率，并保留原始系列数据。工具缺少所需设置时如实说明限制。保存后从磁盘副本读回标题、数字格式、数据标签和系列数据。实际显示的刻度无法从读回字段确认时，说明该项未确认。
