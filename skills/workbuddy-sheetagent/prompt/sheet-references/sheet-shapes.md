---
name: sheet-shapes
description: >
  Full list of insertable shapes and lines for sheet.insertShape (local editor only): every
  shapeType value with its Chinese menu name, default fill, and how lines are drawn. Read before
  insertShape whenever the user names a shape or line. Triggers on: 插入形状 / 画个箭头 / 加个框 /
  流程图 / 标注 / 星形 / 画线 / 连接线 / 括号; "insert a shape / arrow / callout / line".
---

# Sheet Shapes — shapeType values

> `sheet.insertShape(drawingId, row, col, { shapeType, width, height, horizontalOffset, verticalOffset })`
> accepts **exactly** the names below — the same 167 items as the UI's 插入-形状 menu. Any other
> name (including OOXML names not in this menu, e.g. `gear6`, `funnel`, `line`) is rejected.
> Local editor only. Style is always the UI default; colors / text / line width cannot be set.
> To change the size later, call `sheet.resizeShape(drawingId, { width, height })` — it keeps the
> top-left corner, style and text; do not delete and re-insert.

Pick the shapeType by matching the user's wording to the **中文名** column. If several fit, prefer
the simpler one (e.g. 箭头 → `rightArrow`, 框 → `rect`, 圆角框 → `roundRect`).
`getObjectList(["shape"])` reports the same names back in `shape_info.shape_type`.

## 线条 (9) — drawn from the box's top-left corner to its bottom-right corner

| shapeType | 中文名 | Arrow |
|---|---|---|
| `noHeadStraight` | 直线 | none |
| `oneEndArrowStraight` | 直线箭头 | end (bottom-right) |
| `twoEndArrowStraight` | 双箭头直线 | both ends |
| `noHeadBent` | 连接符：肘形 | none |
| `oneEndArrowBent` | 连接符：肘形箭头 | end (bottom-right) |
| `twoEndArrowBent` | 连接符：肘形双箭头 | both ends |
| `noHeadCurved` | 连接符：曲线 | none |
| `oneEndArrowCurved` | 连接符：曲线箭头 | end (bottom-right) |
| `twoEndArrowCurved` | 连接符：曲线双箭头 | both ends |

- A line has no direction parameter: it always starts at `row`/`col` (+ offsets) and ends
  `width` x `height` px to the right and down; a single arrow is at the bottom-right end.
- Horizontal line: `height: 0`. Vertical line: `width: 0`. Both 0 is rejected.
- To point an arrow left / up, use a filled arrow **shape** instead (`leftArrow`, `upArrow`, ...).

## 矩形 (9)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `rect` | 矩形 | `#4472C4` |
| `roundRect` | 矩形：圆角 | `#4472C4` |
| `snip1Rect` | 矩形：剪去单角 | `#4472C4` |
| `snip2SameRect` | 矩形：剪去顶角 | `#4472C4` |
| `snip2DiagRect` | 矩形：剪去对角 | `#4472C4` |
| `snipRoundRect` | 矩形：一个圆顶角，剪去另一个顶角 | `#4472C4` |
| `round1Rect` | 矩形：单圆角 | `#4472C4` |
| `round2SameRect` | 矩形：圆顶角 | `#4472C4` |
| `round2DiagRect` | 矩形：对角圆角 | `#4472C4` |

## 基本形状 (41)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `ellipse` | 椭圆 | `#4472C4` |
| `triangle` | 等腰三角形 | `#4472C4` |
| `rtTriangle` | 直角三角形 | `#4472C4` |
| `parallelogram` | 平行四边形 | `#4472C4` |
| `trapezoid` | 梯形 | `#4472C4` |
| `diamond` | 菱形 | `#4472C4` |
| `pentagon` | 五边形 | `#4472C4` |
| `hexagon` | 六边形 | `#4472C4` |
| `heptagon` | 七边形 | `#4472C4` |
| `octagon` | 八边形 | `#4472C4` |
| `decagon` | 十边形 | `#4472C4` |
| `dodecagon` | 十二边形 | `#4472C4` |
| `pie` | 不完整圆 | `#4472C4` |
| `chord` | 弦形 | `#4472C4` |
| `teardrop` | 泪滴形 | `#4472C4` |
| `frame` | 图文框 | `#4472C4` |
| `halfFrame` | 半闭框 | `#4472C4` |
| `corner` | L形 | `#4472C4` |
| `diagStripe` | 斜纹 | `#4472C4` |
| `plus` | 十字形 | `#4472C4` |
| `plaque` | 缺角矩形 | `#4472C4` |
| `can` | 圆柱形 | `#4472C4` |
| `cube` | 立方体 | `#4472C4` |
| `bevel` | 矩形：棱台 | `#4472C4` |
| `donut` | 圆：空心 | `#4472C4` |
| `noSmoking` | 禁止符 | `#4472C4` |
| `blockArc` | 空心弧 | `#4472C4` |
| `foldedCorner` | 矩形：折角 | `#4472C4` |
| `smileyFace` | 笑脸 | `#4472C4` |
| `heart` | 心形 | `#4472C4` |
| `lightningBolt` | 闪电形 | `#4472C4` |
| `sun` | 太阳形 | `#4472C4` |
| `moon` | 新月形 | `#4472C4` |
| `cloud` | 云形 | `#4472C4` |
| `arc` | 弧形 | none (outline only) |
| `bracketPair` | 双括号 | `#00A3F5` |
| `bracePair` | 双大括号 | `#00A3F5` |
| `leftBracket` | 左中括号 | none (outline only) |
| `rightBracket` | 右中括号 | none (outline only) |
| `leftBrace` | 左大括号 | none (outline only) |
| `rightBrace` | 右大括号 | none (outline only) |

## 箭头总汇 (27)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `rightArrow` | 箭头：右 | `#4472C4` |
| `leftArrow` | 箭头：左 | `#4472C4` |
| `upArrow` | 箭头：上 | `#4472C4` |
| `downArrow` | 箭头：下 | `#4472C4` |
| `leftRightArrow` | 箭头：左右 | `#4472C4` |
| `upDownArrow` | 箭头：上下 | `#4472C4` |
| `quadArrow` | 箭头：十字 | `#4472C4` |
| `leftRightUpArrow` | 箭头：丁字 | `#4472C4` |
| `bentArrow` | 箭头：圆角右 | `#4472C4` |
| `uturnArrow` | 箭头：手杖形 | `#4472C4` |
| `leftUpArrow` | 箭头：直角双向 | `#4472C4` |
| `bentUpArrow` | 箭头：直角上 | `#4472C4` |
| `curvedRightArrow` | 箭头：右弧形 | `#4472C4` |
| `curvedLeftArrow` | 箭头：左弧形 | `#4472C4` |
| `curvedUpArrow` | 箭头：下弧形 | `#4472C4` |
| `curvedDownArrow` | 箭头：上弧形 | `#4472C4` |
| `stripedRightArrow` | 箭头：虚尾 | `#4472C4` |
| `notchedRightArrow` | 箭头：燕尾形 | `#4472C4` |
| `homePlate` | 五边形 | `#4472C4` |
| `chevron` | 箭头：V型 | `#4472C4` |
| `rightArrowCallout` | 标注：右箭头 | `#4472C4` |
| `downArrowCallout` | 标注：下箭头 | `#4472C4` |
| `leftArrowCallout` | 标注：左箭头 | `#4472C4` |
| `upArrowCallout` | 标注：上箭头 | `#4472C4` |
| `leftRightArrowCallout` | 标注：左右箭头 | `#4472C4` |
| `quadArrowCallout` | 标注：十字箭头 | `#4472C4` |
| `circularArrow` | 箭头：环形 | `#4472C4` |

## 公式形状 (6)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `mathPlus` | 加号 | `#4472C4` |
| `mathMinus` | 减号 | `#4472C4` |
| `mathMultiply` | 乘号 | `#4472C4` |
| `mathDivide` | 除号 | `#4472C4` |
| `mathEqual` | 等号 | `#4472C4` |
| `mathNotEqual` | 不等号 | `#4472C4` |

## 流程图 (28)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `flowChartProcess` | 流程图：过程 | `#4472C4` |
| `flowChartAlternateProcess` | 流程图：可选过程 | `#4472C4` |
| `flowChartDecision` | 流程图：决策 | `#4472C4` |
| `flowChartInputOutput` | 流程图：数据 | `#4472C4` |
| `flowChartPredefinedProcess` | 流程图：预定义过程 | `#4472C4` |
| `flowChartInternalStorage` | 流程图：内部贮存 | `#4472C4` |
| `flowChartDocument` | 流程图：文档 | `#4472C4` |
| `flowChartMultidocument` | 流程图：多文档 | `#4472C4` |
| `flowChartTerminator` | 流程图：终止 | `#4472C4` |
| `flowChartPreparation` | 流程图：准备 | `#4472C4` |
| `flowChartManualInput` | 流程图：手动输入 | `#4472C4` |
| `flowChartManualOperation` | 流程图：手动操作 | `#4472C4` |
| `flowChartConnector` | 流程图：接点 | `#4472C4` |
| `flowChartOffpageConnector` | 流程图：离页连接符 | `#4472C4` |
| `flowChartPunchedCard` | 流程图：卡片 | `#4472C4` |
| `flowChartPunchedTape` | 流程图：资料带 | `#4472C4` |
| `flowChartSummingJunction` | 流程图：汇总连接 | `#4472C4` |
| `flowChartOr` | 流程图：或者 | `#4472C4` |
| `flowChartCollate` | 流程图：对照 | `#4472C4` |
| `flowChartSort` | 流程图：排序 | `#4472C4` |
| `flowChartExtract` | 流程图：摘录 | `#4472C4` |
| `flowChartMerge` | 流程图：合并 | `#4472C4` |
| `flowChartOnlineStorage` | 流程图：存储数据 | `#4472C4` |
| `flowChartDelay` | 流程图：延期 | `#4472C4` |
| `flowChartMagneticTape` | 流程图：顺序访问存储器 | `#4472C4` |
| `flowChartMagneticDisk` | 流程图：磁盘 | `#4472C4` |
| `flowChartMagneticDrum` | 流程图：直接访问存储器 | `#4472C4` |
| `flowChartDisplay` | 流程图：显示 | `#4472C4` |

## 星与旗帜 (20)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `irregularSeal1` | 爆炸型1 | `#4472C4` |
| `irregularSeal2` | 爆炸型2 | `#4472C4` |
| `star4` | 星形：四角 | `#4472C4` |
| `star5` | 星形：五角 | `#4472C4` |
| `star6` | 星形：六角 | `#4472C4` |
| `star7` | 星形：七角 | `#4472C4` |
| `star8` | 星形：八角 | `#4472C4` |
| `star10` | 星形：十角 | `#4472C4` |
| `star12` | 星形：十二角 | `#4472C4` |
| `star16` | 星形：十六角 | `#4472C4` |
| `star24` | 星形：二十四角 | `#4472C4` |
| `star32` | 星形：三十二角 | `#4472C4` |
| `ribbon2` | 带形：上凸 | `#4472C4` |
| `ribbon` | 带形：前凸 | `#4472C4` |
| `ellipseRibbon2` | 带形：上凸弯 | `#4472C4` |
| `ellipseRibbon` | 带形：前凸弯 | `#4472C4` |
| `verticalScroll` | 卷形：垂直 | `#4472C4` |
| `horizontalScroll` | 卷形：水平 | `#4472C4` |
| `wave` | 波形 | `#4472C4` |
| `doubleWave` | 双波形 | `#4472C4` |

## 标注 (16)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `wedgeRectCallout` | 对话气泡：矩形 | `#4472C4` |
| `wedgeRoundRectCallout` | 对话气泡：圆角矩形 | `#4472C4` |
| `wedgeEllipseCallout` | 对话气泡：圆形 | `#4472C4` |
| `cloudCallout` | 思想气泡：云 | `#4472C4` |
| `borderCallout1` | 标注：线形 | `#4472C4` |
| `borderCallout2` | 标注：弯曲线形 | `#4472C4` |
| `borderCallout3` | 标注：双弯曲线形 | `#4472C4` |
| `accentCallout1` | 标注：线形(带强调线) | `#4472C4` |
| `accentCallout2` | 标注：弯曲线形(带强调线) | `#4472C4` |
| `accentCallout3` | 标注：双弯曲线形(带强调线) | `#4472C4` |
| `callout1` | 标注：线形(无边框) | `#4472C4` |
| `callout2` | 标注：弯曲线形(无边框) | `#4472C4` |
| `callout3` | 标注：双弯曲线形(无边框) | `#4472C4` |
| `accentBorderCallout1` | 标注：线形(带边框和强调线) | `#4472C4` |
| `accentBorderCallout2` | 标注：弯曲线形(带边框和强调线) | `#4472C4` |
| `accentBorderCallout3` | 标注：双弯曲线形(带边框和强调线) | `#4472C4` |

## 动作按钮 (11)

| shapeType | 中文名 | Default fill |
|---|---|---|
| `actionButtonHome` | 主页 | `#4472C4` |
| `actionButtonHelp` | 帮助 | `#4472C4` |
| `actionButtonInformation` | 信息 | `#4472C4` |
| `actionButtonBackPrevious` | 上一个 | `#4472C4` |
| `actionButtonForwardNext` | 下一个 | `#4472C4` |
| `actionButtonBeginning` | 开始 | `#4472C4` |
| `actionButtonEnd` | 结束 | `#4472C4` |
| `actionButtonReturn` | 返回 | `#4472C4` |
| `actionButtonDocument` | 文档 | `#4472C4` |
| `actionButtonSound` | 声音 | `#4472C4` |
| `actionButtonMovie` | 电影 | `#4472C4` |

All shapes and lines use a 1px solid `#172C51` outline.
