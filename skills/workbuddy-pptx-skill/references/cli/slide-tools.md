# PPT 编辑工具

[编辑流程](../../edit-existing.md) · [CLI 命令与返回值](slidep-cli.md#slidep-edit)

按[编辑流程](../../edit-existing.md)选用脚本或本页列出的编辑工具。首次使用或换版本后，用 `slidep edit schema --batch '["read_page_info","save_file"]'` 这样的命令一次查询所需工具。按 schema 的必填项、类型、范围和组合约束构造调用；同一会话可以复用已查的 schema。查参数时不翻源码包、`node_modules` 或 `dist`，优先根据 schema 和逐项错误调整。

## PPT 对象关系

用 `file_path` 找到已打开的文稿，页、表格行列索引从 0 开始，位置和尺寸按 schema 标注的单位填写（常用 pt）。[改标题示例](#修改第-2-页标题)

```text
演示文稿（file_path）
├─ 页面（page_index；页面信息同时返回 page_id）
│  ├─ 形状（shape_id）
│  │  ├─ 普通形状、文本框：正文、字符格式、段落、整框排版
│  │  ├─ 组合：组本身和组内成员各有 ID
│  │  ├─ 表格：行、列、单元格（先定位表格，再传行列）
│  │  ├─ 图表：数据系列、标题、图例、坐标轴等，用图表入口编辑
│  │  └─ 图片、音频、视频：页面对象引用文稿的媒体资源
│  ├─ 动画：保存在页面播放序列中，关联目标形状和触发条件
│  └─ 备注：附在页面上的演讲者备注，和页面正文分开
├─ 节：组织一段连续页面；不是页面上的形状
├─ 母版 → 版式 → 页面：背景、占位符和样式可沿此关系继承
└─ 主题：提供配色、字体和样式定义，供关联的母版和页面使用
```

编辑前确认对象类型和当前状态。布局或页序变化后，重新读取受影响的目标；批量删页的索引指向操作前的页序。局部失败时看 `failed`，只处理未完成的项；写入状态不明时先读回。

## 文件会话

- 读写工具按 `file_path` 自动打开或复用会话。需要密码等选项时，用 `open_file`。
- `save_file`：保存当前文稿并返回 `summary` 的页数、媒体数与内嵌对象数（`lost` 仅作导出计数参考；导出器精简 SVG 兜底图或不回写图表 `.xlsx` 属 SDK 已知问题，不影响 PPT 保存）。原格式另存时传 `output_path`，之后使用返回的 `output_path`。CSV 仅支持电子表格导出，导出后会话继续使用原路径。
- `close_file`：关闭指定文稿。

## 文稿

- `update_theme`：用 `theme_id` 切换文稿内已有主题，或应用内置主题的配色。省略 `theme_id` 时，可通过 `colors`、`fonts` 和 `theme_name` 修改第一套幻灯片母版使用的主题。只传要改的槽位，其余配色、字体和效果沿用原值。配色和字体格式与 `read_presentation_info` 的主题概要一致。例如 `{"file_path":"/abs/deck.pptx","colors":{"accent1":"2962FF"},"fonts":{"major_east_asian":"思源黑体"}}`。
- `update_presentation_size`：用 `aspect_ratio: "4:3"` 或 `"16:9"` 设置画布比例。默认模式可用 `scale_master_layout` 决定是否同时缩放母版和版式；`no_scale` 只平移普通页对象，`enlarge` 和 `reduce` 分别取较大、较小比例居中缩放。
- `replace_guides`：按完整列表更新文稿、母版或版式的参考线。空列表清除对应目标，省略的目标保持原状。
- `update_default_font`：修改文稿的默认文字样式，可传西文字体、东亚字体、字号、粗斜体、字距或颜色；已有文字的显式格式保留。
- `undo_ai_edit` 按版本号调用 Editor SDK 的 `slide_undo_ai_edit`。取版本号的方法见[撤销一次编辑](#撤销一次编辑)。
- `read_presentation_info`：一次返回 `data.pages`（页号、标题、版式、备注存在状态及形状数）、章节、母版与版式引用、主题配色和字体。用 `pages` 定位目标页，避免逐页读取全稿。省略的 `has_notes` 或 `hidden` 表示假。

### 撤销一次编辑

- **撤销当前会话的最后一次编辑**，调用 `read_presentation_info`，将返回的 `data.version` 传给 `undo_ai_edit` 的 `target_version`。
- **撤销更早的一次编辑**，使用那次编辑成功写入时返回的版本号。例如，两次 `create_pages` 各新增一页，分别返回 `version: 1` 和 `version: 2`。要移除第一次新增的页，传 `target_version: 1`，后加的页仍保留。

能否撤销由 SDK 根据当前会话的历史和改动类型判断。撤销后读取受影响的页面或对象，核对结果。

## 页面

新增、复制和移动页时，`insertion_index` 都按操作前的页序计算。原稿为 A、B、C 时，`2` 表示 B 与 C 之间。下面三行分别以这份原稿为起点。

```bash
slidep edit call create_pages '{"file_path":"/abs/deck.pptx","insertion_index":2}'
slidep edit call duplicate_pages '{"file_path":"/abs/deck.pptx","page_indexes":[0],"insertion_index":2}'
slidep edit call move_pages '{"file_path":"/abs/deck.pptx","page_indexes":[0],"insertion_index":2}'
```

三次独立操作的结果分别是「A、B、新页、C」、「A、B、A 的副本、C」和「B、A、C」。

- `create_pages`：一次新增一页或多页，使用指定的版式。
- `delete_pages`：按调用开始时的页索引删除；重复页只删一次，越界项单独报告。被删页的备注也会删除，其他页保持。
- `duplicate_pages`：按输入顺序复制，可多次选择同一源页，并可指定副本插入位置。备注随页复制，批注保留在原页。
- `move_pages`：按原文稿中的页序号选页，再指定插入位置或节尾。多页按原来在文稿里的顺序移动，备注随对应页面保留。
- `read_page_info`：传 `page_index`、`layout_id` 或 `master_id` 之一。返回所选页的形状概要与背景，普通页还返回动画、备注和版式引用。形状概要含 `shape_id`、`type`、`name`、以 pt 表示的 `x/y/w/h`，以及纯文本、主要字体、表格单元格文本、图表系列名或图片资源 ID。详细数据按形状读取。`notes.exists` 表示备注页是否存在，已有空备注返回 `{"exists":true,"text":""}`。
- `update_page_properties`：设置本页背景、可见性、版式关联和页面切换效果。
- `create_page_number`：添加动态页码；有匹配的版式或母版位置时沿用，否则放到页底。页面已有页码时直接返回。
- `create_datetime`：添加动态日期字段；有匹配的版式或母版位置时沿用，否则放到页底。可写入单行初始文字，演示软件打开时可能刷新。
- `update_footer`：用 `action: add` 新增页脚，内容相同时直接返回；用 `action: remove_all` 删除本页所有页脚占位符，保留同文案的正文。

## 节

- `create_section`：在指定页面前分出新节，或在指定节后新增空节；使用结果中的 `section_id`。
- `delete_sections`：默认只删节、保留页。要同时删除页，传一个节 ID 和 `remove_pages: true`。
- `move_section`：移动一个节及其所属幻灯片，节内页序保持。若返回 `replaced_section_ids`，后续操作使用其中的最新空节 ID。
- `update_section`：修改指定节的名称。

## 形状

- `create_shapes`：要新建的形状列表。每项填写位置、大小和外观。
- `create_line_shapes`：要新建的线条列表。每项填写两个端点及线条样式。
- `reorder_shapes`：用 `op: "BRING_TO_FRONT"` 置顶，`"SEND_TO_BACK"` 置底，`"BRING_FORWARD"` 上移一层，`"SEND_BACKWARD"` 下移一层。不同组合里的目标分别在各自容器内调整，同一容器内保留所选形状的相对顺序。
- `delete_shapes`：按 ID 删除页面中的一个或多个形状，也用于删除整张表格或图表。
- `update_shape_properties`：设置单个或多个形状的位置、尺寸、旋转、填充、边框和效果。同一组属性传 `shape_ids`，每个形状各自设置用 `shapes`。移动整组时传组的 ID。明确要改组内成员样式时才传 `member_style`。
- `group_shapes`：将同一页的顶层形状组合起来，保留成员相对层级和原位置。组成员的动画会移除，组外动画保留。表格不能参与组合。
- `ungroup_shapes`：解除指定组合，将成员移回父容器并保留页面位置。组本身的动画移除；以此组为触发器的其他动画移到默认播放序列。若非等比缩放会让旋转成员变形，拒绝解组。
- `reorder_shapes_in_group`：将同一组合的直接子形状移到指定层级。多选时，它们会组成一个连续的块，保留原有的相对顺序；`to_index` 等于子形状总数时移到末尾。
- `read_shape_info`：读取指定页上单个形状、文本框、图片、组合、表格或图表；支持用组内对象 ID 定位。提供逐段格式、链接、单元格样式、图表数据和形状 `raw_model`。图片只返回资源 ID、像素尺寸和 MIME 类型。需要原图时传 `export_image_to`，写到指定的新文件。

## 文字

- `create_textboxes`：要新建的文本框列表。每项填写文字、位置、大小、字体及可选的链接。
- `update_text`：替换形状的全部正文或指定文字范围，也可在指定位置插入或删除文字。整框传空串会清空文字并保留框。
- `replace_text_on_slide_page`：按字面值替换指定页上未组合的普通形状和文本框中的文字。保留原文字格式、文本框尺寸和自动拟合设置。动态字段、组内对象、表格单元格和图表文字使用对象对应的工具。无匹配或替换成原词时返回 `no_change`。
- `update_text_properties`：修改一个文字容器的字体、超链接、段落或整框排版，也可在末尾追加。省略 `text_range` 时，字体、链接和段落设置作用于整个文本框或指定单元格。显式范围从 `start_index` 开始，到 `end_index` 之前结束，按 UTF-16 计数。若同次调用还追加了文字，范围以追加前的正文为准。整框 `layout` 和追加无需范围，表格单元格不支持这两项操作。

### 修改第 2 页标题

文稿已打开。用户要求把第 2 页的「季度简报」改成「季度经营回顾」。先用该文稿的路径读取第 2 页。

```bash
slidep edit schema read_page_info
slidep edit call read_page_info '{"file_path":"/abs/deck.pptx","page_index":1}'
```

在返回的 `data.shapes` 中用原文和位置确认标题框。假设它的 `shape_id` 为 `"34"`，将读到的 ID 和新文字传给 `update_text`。

```bash
slidep edit schema update_text
slidep edit call update_text '{"file_path":"/abs/deck.pptx","page_index":1,"shape_id":"34","text":"季度经营回顾"}'
```

检查 `applied` 和 `status`，确认写入后用 `save_file` 保存。本例保存到当前路径。随后读回标题框，在 `data.shape.text.content` 核对新标题。

```bash
slidep edit schema save_file
slidep edit call save_file '{"file_path":"/abs/deck.pptx"}'
slidep edit schema read_shape_info
slidep edit call read_shape_info '{"file_path":"/abs/deck.pptx","page_index":1,"shape_id":"34"}'
```

### 给指定文字加粗

假设文本框正文为「本季度营收增长」。下面三行分别演示全文加粗、只加粗「营收」、只把「营收」替换为「利润」。「营」在索引 3，「增」在索引 5，因此后两种编辑使用同一选区。

```bash
slidep edit call update_text_properties '{"file_path":"/abs/deck.pptx","page_index":1,"shape_id":"34","font":{"bold":true}}'
slidep edit call update_text_properties '{"file_path":"/abs/deck.pptx","page_index":1,"shape_id":"34","text_range":{"start_index":3,"end_index":5},"font":{"bold":true}}'
slidep edit call update_text '{"file_path":"/abs/deck.pptx","page_index":1,"shape_id":"34","text_range":{"start_index":3,"end_index":5},"text":"利润"}'
```

## 表格

在第 2 行下方插两行，默认沿用原第 2 行的高度。若要沿用原第 5 行高度，另传 `"reference_row_index":4`。在 B 列右侧插一列时，只需指定 B 列和方向。插入上方或左侧时，对应的方向字段传 `false`。

```bash
slidep edit call insert_table_rows '{"file_path":"/abs/deck.pptx","page_index":0,"shape_id":"T1","row_index":1,"insert_below":true,"count":2}'
slidep edit call insert_table_columns '{"file_path":"/abs/deck.pptx","page_index":0,"shape_id":"T1","column_index":1,"insert_right":true}'
```

- `create_table`：在页面创建指定行列数的表格；总单元格数最多 10000。
- `insert_table_rows`：在表格中插入一行或多行，并按参考行设置高度。新增单元格数最多 10000；插入后表框高度随新增行增加。
- `insert_table_columns`：插入一列或多列，在原表宽内重新分配所有列的宽度；新增单元格数最多 10000。
- `delete_table_rows`：从指定行开始，删除一行或多行及其中的单元格。至少保留一行；如果被删行包含仍有剩余区域的合并区左上格，原正文和格式移到新的左上格。
- `delete_table_cols`：从指定列开始，删除一列或多列及其中的单元格。至少保留一列；如果被删列包含仍有剩余区域的合并区左上格，原正文和格式移到新的左上格。
- `merge_table_cells`：合并表格中的矩形单元格区域。范围最多 10000 格，不能和已有合并区相交；按从左到右、从上到下的顺序把原正文汇入左上格，并保留文字格式。
- `unmerge_table_cells`：拆分表格中的已合并单元格区域。范围必须完全匹配一个既有合并区，最多 10000 格；拆分后左上格保留正文，其余格为空。
- `update_table_cell_properties`：设置表格单元格的文字、样式，或同时设置两者。只传样式不会改掉原文字。
- `update_table_properties`：修改已有表格指定行的高度、指定列的宽度，或同时修改两者。

## 图表

- `create_chart`：在页面创建图表，并写入分类和系列数据。散点和气泡图用数字字符串填写横坐标；气泡大小与数值一一对应。
- `update_chart_type`：将只有一个子图的图表转为 schema 列出的分类图类型，并沿用原数据源。气泡图转折线图时，X 数据作类别，Y 数据作数值。转为饼图或环形图前须只保留一个系列。
- `replace_subchart_data`：用新数据替换指定子图表的全部系列和分类。保留坐标轴和其他子图表；系列格式可能重置。新数值写到图表数据中，不同步修改原嵌入工作簿。只修改页面上的标签会保留原图表数据。
- `create_chart_trendline`：给指定数据系列追加一条趋势线。原有趋势线保留。
- `delete_chart_trendlines`：删除指定数据系列的全部趋势线，包括原有的类型和样式设置。
- `update_chart_appearance`：修改同一图表的标题、图例、轴、主网格线、系列样式或数据标签。各组分别校验；合法修改合为一次提交，不重建图表数据或趋势线。

## 媒体

- `create_image`：插入图片，保留原图宽高比，禁止拉伸。width_pt 和 height_pt 是图片要等比放入的范围。
- `create_audio`：从本地文件嵌入音频，设置页面位置、大小和初始播放参数；不接受远程地址。
- `create_video`：从本地文件嵌入视频，设置页面位置、大小和初始播放参数；不接受远程地址。
- `update_media_properties`：调整已有音频或视频的裁剪和播放属性，不替换媒体文件。音量、循环、启动方式要求 SDK 暴露可写的播放节点；没有可写节点时逐项报错，仍执行有效裁剪。从 `failed` 查看未写入的播放属性。

## 动画

例如 `read_page_info` 的 `data.animations` 显示标题 S1 的第一个动画由按钮 B1 触发，读回的 `shape_id`、`animation_index` 和 `trigger_id` 可直接用于修改或删除。主序列的 `trigger_id` 为 `"default"`。

```bash
slidep edit call update_anim_properties '{"file_path":"/abs/deck.pptx","page_index":0,"shape_id":"S1","animation_index":0,"trigger_id":"B1","duration_ms":500}'
slidep edit call delete_anim '{"file_path":"/abs/deck.pptx","page_index":0,"shape_id":"S1","animation_index":0,"trigger_id":"B1"}'
```

- `create_anim`：为指定形状添加一种动画。例如 `anim_type: "fly_in", anim_subtype: "from_left"` 从左侧飞入，`anim_type: "fly_out", anim_subtype: "to_left"` 向左侧飞出。
- `delete_anim`：删除指定形状上的一项动画。省略 `trigger_id` 时跨序列查找唯一匹配；出现多个匹配时，工具返回候选序列供选择。
- `move_anim`：调整动画顺序或触发对象。同一序列填最终索引；移到另一序列时可填目标长度以追加。
- `update_anim_properties`：修改已有普通动画的类型、方向、时长、延迟和播放次数。形状和索引不足以定位时填 `trigger_id`。

## 备注

- `create_notes`：当 `read_page_info` 返回 `notes.exists: false` 时创建备注页。已有备注页时，即使 `text` 为空，也应使用 `update_notes_text`。
- `update_notes_text`：替换或追加已有备注正文；在文本中使用换行字符可保留换行。
- `delete_notes_page`：删除指定幻灯片关联的整张备注页，包含其正文和备注页内其他对象。

## 批注

批注入口暂时关闭。用户要求在 PowerPoint 的“审阅 → 批注”中添加意见时，说明当前能力限制，保留演讲者备注和正文。
