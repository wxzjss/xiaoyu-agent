# 编辑已有 PPTX

> 本页包含 `slidep script` 全部常用流程与完整 API 速查。`slidep` 已在 `PATH` 中，传 `--file-path "<PPT>"` 自动挂接预览实例并保存，无需前置 `get_pool_status` / `open_file`；编辑任务**只读本页即可动手**，禁止 `mkdir`、禁止 `Write` 临时 `.js` 文件，禁止无谓执行 `ls` / `which slidep`。

## 1. 标准三步流程

1. **按需读一次**（`snapshot` 输出的 `Page N`、`--pages` 与脚本数组/行列索引均为 **0 基**，即 `Page 0` 对应第 1 页；纯全稿字面替换可直接跳过本步）：
   ```bash
   # 全稿大纲（每页标题与元素 ID、坐标）
   slidep script snapshot --file-path "<PPT>"
   # 一次读全稿正文 + 演讲者备注（适合全稿理解/合页/补备注/按内容找页）
   slidep script snapshot --file-path "<PPT>" --fields text,notesText
   # 读指定页的精细样式（字号、颜色、填充、表格单元格）、图表摘要或 SmartArt 节点
   slidep script snapshot --file-path "<PPT>" --pages 6 --fields fill,text,textStyles.fontSizePt,textStyles.color
   slidep script snapshot --file-path "<PPT>" --fields chart,boundsPt
   slidep script snapshot --file-path "<PPT>" --fields smartArtNodes,boundsPt
   # 读文稿主题色板与默认字体，或排查图片像素尺寸与去重哈希
   slidep script snapshot --file-path "<PPT>" --fields theme
   slidep script snapshot --file-path "<PPT>" --fields media
   # 查看母版或版式（按母版顺序 0 基编号；版式记录的 pageId 即 layoutId）
   slidep script snapshot --file-path "<PPT>" --page-type layout --fields layoutName,masterId
   slidep script snapshot --file-path "<PPT>" --page-type master
   ```
   - `--fields` 默认输出紧凑行文本（需要机器解析投影 JSON 时加 `--json`）；`--raw` 与 `--fields`、`--json` 均互斥，不可同时传入；常见合法 `--fields` 为 `theme,text,notesText,background,fill,border,textStyles,paragraphStyles,chart,smartArtNodes,media,layoutId,layoutName,masterId`（`themeColors` / `colorScheme` 自动归一到 `theme.colors`）。
   - 目标对象缺失或必要信息不足时，先说明现状并向用户确认，不要自行臆造或覆盖原稿。
2. **一次改完并保存**（用 `-e` 内联或 `- <<'JS'` heredoc 传入脚本，**默认直接 `--save`，不做 `--dry-run`**）：
   ```bash
   # 原位修改并保存
   slidep script execute - --file-path "<PPT>" --save <<'JS'
   const prs = SlidesApp.getActivePresentation();
   // 写前校验目标存在再修改；所有修改在一次脚本内完成
   JS

   # 保留原文件与原预览，一步隔离另存到新路径（--output-path 须与 --file-path 不同，与 --dry-run/--from-disk 互斥）
   slidep script execute - --file-path "<原PPT>" --output-path "<新PPT>" <<'JS'
   // 在原文件磁盘隔离副本上执行并另存，不改原稿也不触碰原预览会话
   JS
   ```
   - 需传入本地图片时重复加 `--blob <name>=<绝对路径>`，脚本内通过 `Blobs.get("<name>")` 获取 `Blob`（正式执行自动上传，`--dry-run` 不上传）。
   - 仅当用户明确要求「暂不保存 / 仅预览改动」时才用 `--dry-run`。
3. **收口交付**：
   - `execute --save` / `--output-path` 成功返回 `status=applied`、`saved=true`、`verified=disk`、`savedPath` 与改动页回读摘要即已完成磁盘验真，**直接收口并按需调一次 `present_files` 交付，禁止再写校验脚本或补跑 `snapshot --from-disk`**。
   - **页码一律按 1 基汇报**：面向用户提及任意页面时（含过程说明与最终总结），必须把 `snapshot` / 脚本中的 `0` 基索引 `+1` 转为自然页码（如 `Page 0` → 第 1 页、`Page 12` → 第 13 页），**严禁把 0 基数字直接说成“第 N 页”，也不要在回复中暴露“0 基索引 / page index”等内部术语**。
   - 失败时不盲目重试：`--save` 返回 `applied: true, saved: false` 只补调 `slidep edit call save_file '{"file_path":"<PPT>"}'`；`--output-path` 保存失败原文件未改动，排查目标路径后重试；`submissionUnknown: true` 先只读 `snapshot` 核实现状。

## 2. 高频配方（直接套用）

**全文替换（一步完成，无需 snapshot）**：
```bash
slidep script execute -e 'const n = SlidesApp.getActivePresentation().replaceAllText("旧文案", "新文案"); console.log({ replaced: n });' --file-path "<PPT>" --save
```
*(覆盖普通页、母版、版式静态文字、组合内形状、表格非覆盖格与已有备注页；`matchCase` 默认 `false`，传第 3 参 `true` 区分大小写。遇到动态字段/SmartArt 想跳过只读项并取明细时改用 `replaceAllTextWithReport("旧", "新")` 返回 `{ replaced, skipped }`。)*

**按标题删页**：
```bash
slidep script execute - --file-path "<PPT>" --save <<'JS'
const prs = SlidesApp.getActivePresentation();
const slides = prs.getSlides();
const idx = slides.findIndex((s) => s.getShapes().some((sh) => sh.getText().asString().includes("目标标题")));
if (idx < 0) throw new Error("未找到目标页");
slides[idx].remove();
console.log({ removedIndex: idx, remaining: prs.getSlides().length });
JS
```

**按条件定位某页并精准改单个文本框（保原格式）**：
```bash
slidep script execute - --file-path "<PPT>" --save <<'JS'
const prs = SlidesApp.getActivePresentation();
const el = prs.getPageElementById("<id>").asShape();
const tr = el.getText();
const n = tr.replaceAllText("旧词", "新词"); // 保留局部 run 样式；整框换字用 tr.setText("新文案")
if (n === 0) throw new Error("未命中原文");
console.log({ text: tr.asString() });
JS
```

**以某页为样板批量复制扩页（完全继承版式/图片/样式/边距）**：
```bash
slidep script execute - --file-path "<PPT>" --save <<'JS'
const prs = SlidesApp.getActivePresentation();
const templateSlide = prs.getSlides()[2]; // 样板页（0 基）
const copy1 = templateSlide.duplicate();  // 默认紧插在 templateSlide 之后，完整保留所有形状、图片、样式、边距
// 按形状 ID/顺序或内容定位 copy1 内的文本框改写文案；多余元素调用 .remove()
// 如需移到其他位置：copy1.move(insertIndex); // insertIndex 为移动前槽位 0..总页数
JS
```

**按版式建页 / 改母版 Logo 与主题色**（本地图加 `--blob logo="/abs/logo.png"`）：
```js
const prs = SlidesApp.getActivePresentation();
const slide = prs.appendSlide(prs.getLayoutById("<layoutId>")); // 支持跨母版；保持同风格核对 masterId
slide.getPlaceholder(SlidesApp.PlaceholderType.TITLE)?.asShape().getText().setText("项目复盘");

const logo = prs.getPageElementById("<masterLogoId>").asImage();
const [t, d] = [logo.getTitle(), logo.getDescription()];
logo.replace(Blobs.get("logo")).setTitle(t).setDescription(d);
prs.getMasters()[0].getColorScheme().setConcreteColor(SlidesApp.ThemeColorType.ACCENT1, "#1A365D");
```

**原位编辑 SmartArt 节点**：
```js
const frame = SlidesApp.getActivePresentation().getPageElementById("<smartArtId>");
const node = frame.getSmartArtNodes().find((n) => n.nodeId === "<nodeId>");
if (!node || node.readOnlyReason) throw new Error("节点不可写");
frame.setSmartArtNodeText(node.nodeId, "质量复核");
```

**新建图表 / 表格转图表 / 原位改图表类型、数据与外观（单次脚本闭环）**：
```js
const prs = SlidesApp.getActivePresentation();
const slide = prs.getSlides()[2];

// 1) 表格转图表：读表坐标与数据 → 删旧表 → 原位插入带外观的柱状图/折线图
const tbl = slide.getTables()[0];
const [x, y] = [tbl.getLeft(), tbl.getTop()];
const categories = [];
const values = [];
for (let r = 1; r < tbl.getNumRows(); r++) {
  categories.push(tbl.getCell(r, 0).getText().asString().trim());
  values.push(Number(tbl.getCell(r, 1).getText().asString().trim()));
}
tbl.remove();
slide.insertChart(
  {
    chartType: "column",
    categories,
    series: [{ name: "营收", values, color: "#1A365D" }],
    title: "季度营收趋势",
    appearance: {
      legend: { visible: true, position: "top" },
      dataLabels: { visible: true, position: "outside_end", showValue: true },
      valueAxis: { title: "金额（万元）", displayUnit: "ten_thousands", numberFormat: "#,##0.0" },
    },
  },
  x, y, 560, 280,
);

// 2) 原位修改已有图表：柱状图改折线图（保留原数据）、换数据或调外观
const chart = slide.getCharts()[0]; // 或 prs.getPageElementById("<chartId>").asChart()
chart.setChartType("line")
  .setTitle("季度营收折线图")
  .updateAppearance({ legend: { visible: true, position: "bottom" }, seriesColors: ["#2B6CB0"] });
```

**批量写演讲者备注**：
```bash
slidep script execute - --file-path "<PPT>" --save <<'JS'
const prs = SlidesApp.getActivePresentation();
const slides = prs.getSlides();
const notesMap = { 0: "第一页讲稿...", 1: "第二页讲稿..." };
for (const [idxStr, text] of Object.entries(notesMap)) {
  slides[Number(idxStr)].getNotesPage().getSpeakerNotesShape().getText().setText(text);
}
JS
```
*(空备注首次写入会自动建备注页；若极少数稿件缺 `NotesMaster` 报错，再改用 `slidep edit call create_notes` 创建。)*

**调整排版、坐标与强调样式（单位 `pt`，左上 `(0,0)`）**：
```js
const s = slide.getPageElementById("<id>").asShape();
s.setLeft(80).setTop(180).setWidth(200).setHeight(90);
s.getFill().setSolidFill("#1A365D"); // 6位 hex，注意 setSolidFill 返回 void 不可链式
const tr = s.getText();
tr.getTextStyle().setBold(true).setFontSize(18).setForegroundColor("#FFFFFF");
tr.getParagraphStyle().setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER).setLineSpacing(120);
```

## 3. `SlidesApp` 完整 API 速查（仅可调用下列接口）

```ts
// 文稿入口与外部本地文件 Blob（只可同步顶层执行，无 open/save/main）
SlidesApp.getActivePresentation(): Presentation
Blobs.get(name: string): Blob; Blobs.has(name: string): boolean; Blobs.names(): string[]
Presentation.getSlides(): Slide[]
Presentation.getMasters(): Master[]; Presentation.getLayouts(): Layout[]
Presentation.getSlideById(id: string): Slide | null
Presentation.getLayoutById(id: string): Layout | null
Presentation.getPageElementById(id: string): PageElement | null  // 递归查普通页、版式、母版、组内与已有备注页
Presentation.getPageWidth(): number   // pt
Presentation.getPageHeight(): number  // pt
Presentation.appendSlide(source?: Slide | Layout): Slide        // 省略自动复用/补建 BLANK；传 Layout 按版式建页；传 Slide 复制整页
Presentation.insertSlide(index: number, source?: Slide | Layout): Slide
Presentation.replaceAllText(findText: string, replaceText: string, matchCase?: boolean): number
Presentation.replaceAllTextWithReport(findText: string, replaceText: string, matchCase?: boolean): { replaced: number; skipped: unknown[] }

// 通用页面 Page（Slide / Layout / Master 共用）
Page: getObjectId(), getPageType() ("SLIDE"|"LAYOUT"|"MASTER"), asSlide(), asLayout(), asMaster(),
  getPageElements(), getShapes(), getGroups(), getLines(), getImages(), getTables(), getCharts(), getPlaceholders(),
  getPlaceholder(type, index?), getPageElementById(id),
  getBackground(): PageBackground,  // setSolidFill(hex|Color|ThemeColorType, alpha?), setTransparent(), setPictureFill(blob)
  getColorScheme(): ColorScheme,    // getThemeColors(), getConcreteColor(theme), setConcreteColor(theme, hex|r,g,b|Color)（仅母版可写）
  replaceAllText(findText, replaceText, matchCase?): number,
  group(elements: PageElement[]): Group,
  insertPageElement(el), insertGroup(group),
  insertShape("TEXT_BOX"|"RECTANGLE"|"ELLIPSE", left?, top?, width?, height?): Shape,
  insertShape(shape: Shape): Shape,  // 复制已有形状
  insertTextBox(text: string, left?, top?, width?, height?): Shape,
  insertLine("STRAIGHT"|"BENT"|"CURVED", x1, y1, x2, y2): Line,
  insertLine(line: Line): Line,
  insertImage(imageOrBlob, left?, top?, width?, height?): Image,
  insertTable(rows, cols, left?, top?, width?, height?): Table,
  insertTable(table: Table): Table,
  insertChart(spec: { chartType, categories, series, title?, appearance? }, left?, top?, width?, height?): Chart

// 普通页 / 版式 / 母版专属方法
Slide: getLayout(): Layout, getNotesPage(): NotesPage, isSkipped(), setSkipped(v: boolean),
  duplicate(): Slide, move(index: number): void, remove(): void  // move 传移动前槽位 0..总页数，禁传 -1
Layout: getMaster(): Master, getLayoutName(): string | null
Master: getLayouts(): Layout[]

// 公共元素 PageElement（asShape / asGroup / asLine / asImage / asTable / asChart 须类型匹配）
// 坑点：PageElement 没有 getText()！遍历元素改文字时优先用 page.getShapes()，或先判断 getPageElementType() === SlidesApp.PageElementType.SHAPE 再 el.asShape().getText()
// 坑点：getParentPage() 返回通用 Page；调用普通页专属方法（如 getNotesPage）前先 .asSlide()
PageElement: getObjectId(), getPageElementType(), getParentPage(): Page, getParentGroup(),
  getLeft(), getTop(), getWidth(), getHeight(), setLeft/Top/Width/Height(pt),
  duplicate(), remove(), bringForward(), bringToFront(), sendBackward(), sendToBack(), // 排序仅顶层元素
  getSmartArtNodes(): { nodeId: string; parentId?: string; readOnlyReason?: string; text: string }[],
  setSmartArtNodeText(nodeId: string, text: string): void
Group: getChildren(), ungroup() // 仅顶层解一层

// 形状 Shape & 图片 Image & 线条 Line（坐标/尺寸单位 pt，宽高须 > 0）
Shape: setLeft(x), setTop(y), setWidth(w), setHeight(h), setRotation(deg), scaleWidth(r), scaleHeight(r),
  alignOnPage("CENTER"|"HORIZONTAL_CENTER"|"VERTICAL_CENTER"),
  setContentAlignment("TOP"|"MIDDLE"|"BOTTOM"), getText(): TextRange,
  getFill(): Fill, getBorder(): Border, setLinkUrl(u), setLinkSlide(slide|SlidePosition), removeLink()
Image: getBlob(), replace(blobSource, crop?), // replace 会清空 title/description，需保留时先读再写回
  getTitle(), getDescription(), setTitle(t), setDescription(d),
  getPlaceholderType(), getPlaceholderIndex(), getParentPlaceholder(),
  getBorder(), setLeft/Top/Width/Height/Rotation, setLinkUrl(u), setLinkSlide(s), removeLink()
Line: getStart()/getEnd() (Point: getX/getY), setStart(x,y), setEnd(x,y),
  setWeight(pt), setDashStyle("SOLID"|"DOT"|"DASH"|"DASH_DOT"|"LONG_DASH"|"LONG_DASH_DOT"),
  setStartArrow/setEndArrow("NONE"|"STEALTH_ARROW"|"FILL_ARROW"|"FILL_CIRCLE"|"FILL_DIAMOND"), getLineFill()

// 填充与边框（setSolidFill 返回 void 不可链式；string 须为 6 位 "#RRGGBB"）
Fill: getType(), isVisible(), getSolidFill(), setSolidFill(hex|Color|ThemeColorType, alpha?), setTransparent()
Border: getWeight(), setWeight(pt), setDashStyle(s), isVisible(), setTransparent(), getLineFill().setSolidFill(...)

// 文字 TextRange（UTF-16 偏移 [start, end)；全文末尾恒带不可删 "\n"）
TextRange: asString(), getLength(), isEmpty(), getRange(s, e), getRuns(), getParagraphs(),
  setText(t), clear(s?, e?), appendText(t), insertText(off, t), appendParagraph(t), insertParagraph(off, t),
  find(regexStr, startOff?), replaceAllText(oldStr, newStr, matchCase?),
  getTextStyle(): TextStyle | null, getParagraphStyle(): ParagraphStyle, getListStyle(): ListStyle
// 坑点：文本增删后同框其余旧局部 TextRange 失效，多处局部改写须记数值偏移并从后往前倒序重新 getRange！

TextStyle: setFontFamily(f), setFontSize(pt), setBold(b), setItalic(b), setUnderline(b), setStrikethrough(b),
  setBaselineOffset("NONE"|"SUPERSCRIPT"|"SUBSCRIPT"),
  setForegroundColor("#RRGGBB"|Color|ThemeColorType), setBackgroundColor("#RRGGBB"), setBackgroundColorTransparent(),
  setLinkUrl(u), setLinkSlide(slide|SlidePosition), removeLink()
ParagraphStyle: setParagraphAlignment("START"|"CENTER"|"END"|"JUSTIFIED"),
  setLineSpacing(percent), setSpaceAbove(pt), setSpaceBelow(pt),
  setIndentStart(pt), setIndentEnd(pt), setIndentFirstLine(pt)
ListStyle: applyListPreset(SlidesApp.ListPreset.DISC_CIRCLE_SQUARE | DIGIT_ALPHA_ROMAN | ...), removeFromList()

// 表格 Table（0 基行列；getWidth/getHeight 恒 null，仅顶层支持 setLeft/setTop）
Table: getNumRows(), getNumColumns(), getRow(r), getColumn(c), getCell(r, c),
  appendRow(), appendColumn(), insertRow(r), insertColumn(c) // 含合并格的表不可插删行列
TableRow/TableColumn: getIndex(), getCell(i), remove()
TableCell: getText(), getFill(), setContentAlignment("TOP"|"MIDDLE"|"BOTTOM"),
  getMergeState() ("NORMAL"|"HEAD"|"MERGED"), getRowSpan(), getColumnSpan(), getHeadCell() // MERGED 须先 getHeadCell()

// 原生图表 Chart（继承 PageElement：支持 getLeft/Top/Width/Height、setLeft/Top/Width/Height、duplicate、remove、调序）
// chartType 支持："column"|"stacked_column"|"percent_stacked_column"|"bar"|"stacked_bar"|"percent_stacked_bar"|
//   "line"|"stacked_line"|"area"|"stacked_area"|"pie"|"doughnut"|"scatter"|"radar"
Chart: getChartId(), getTitle(): string | null, setTitle(title: string | null): Chart,
  getChartType(subchartIndex?): string, setChartType(chartType, subchartIndex?): Chart,
  getData(): { subcharts: { chartType, categories, series: { name, values }[] }[] },
  replaceData({ categories, series: { name, values, color? }[] }, subchartIndex?): Chart,
  updateAppearance({
    title?, subchartIndex?,
    legend?: { visible?, position?: "top"|"bottom"|"left"|"right"|"top_right", overlay? },
    dataLabels?: { visible?, position?, showValue?, showPercent?, showCategory?, showSeriesName?, numberFormat?, seriesIndex? },
    valueAxis?: { title?, hidden?, visible?, displayUnit?: "none"|"hundreds"|"thousands"|"ten_thousands"|"millions"|"billions"..., numberFormat?, majorGridlines? },
    categoryAxis?: { title?, hidden?, visible?, numberFormat?, majorGridlines? },
    seriesColors?: string[]
  }): Chart
```

## 4. 能力边界与 `slidep edit` 兜底

仅当任务明确涉及**图表趋势线、合并表格增删行列或合并/拆分、组内调序、动画、节、整体主题设置、画布比例、页码/日期/页脚、音视频、按版本撤销**时，才阅读 [edit-with-tools.md](edit-with-tools.md) 并调用 `slidep edit`（使用 `slidep edit schema --batch '[...]'` 一次查完参数）。其余所有编辑（含常规图表新建、换类型、换数据与调外观）全部用 `slidep script` 一次搞定。
