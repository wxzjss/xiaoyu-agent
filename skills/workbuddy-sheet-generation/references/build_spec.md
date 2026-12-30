# spec.mjs 写作契约(buildxlsx 驱动的建表规格)

建表不再写 Python。你写一份**声明式 spec**(ESM 模块,`export default {...}`),驱动器
(`scripts/buildxlsx.mjs`)把它交给本机 editor_sdk 落成真 xlsx:公式由引擎真实计算,
错误公式会被门禁拦下(exit 1,带坐标),通过后自动写入 AIGC 合规标识并保存。

```bash
node "${CODEBUDDY_PLUGIN_ROOT}/skills/workbuddy-sheet-generation/scripts/buildxlsx.mjs" \
  "<work_dir>/spec.mjs" "<output_xlsx>"
```

exit=0 且 stdout 是 `{"status":"success",...}` → 交付;exit≠0 → 读 stderr 修 spec 重跑。
spec 是普通 JS 模块,可以用循环/变量/函数生成 rows(大量示例数据务必用 `Array.from` 之类
生成,不要逐字罗列)。

## 顶层

```js
export default {
  sheets: [ { name: "明细", rows: [...], ... }, ... ],  // 至少一个;名字 ≤31 字符,禁 \ / : * ? [ ]
};
```

顶层只认 `sheets`。每个 sheet 的键只认:`name` `rows` `styles` `styleRanges` `merges`
`freeze` `filter` `columns` `rowHeights` `validations` `conditionalFormats` `charts` `links` `dateSequences`。
**写任何别的键都会报错**——这表示 spec 没有这个写口(如透视表、批注、公式型条件格式、数据条、
打印设置),不要硬塞:把它列进精修清单,构建成功后在产物上补(见 SKILL.md Step 5「精修」);
精修也做不到的再如实告知用户。

## rows:单元格的写法

`rows` 是行的数组,每行是单元格的数组;行号/列号由数组位置决定(第 1 行 = `rows[0]`)。
单元格四种形态:

| 形态 | 含义 |
|---|---|
| `"文本"` / `42` / `true` | 原样值(字符串/数字/布尔)。**以 `=` 开头的字符串会被拒**——那是公式 |
| `null` | 空格(跳过) |
| `{ f: "=SUM(B2:B10)" }` | 公式。**必须 `=` 开头**;只写公式,不要在 JS 里算好结果 |
| `{ d: "2026-10-01" }` 或 `{ d: "2026-10-01 14:30" }` | 日期/日期时间。驱动器转序列号并配默认格式 |
| `{ v: 值 }` | 对象写法,可再带 `style` / `format` / `link`(见下) |
| `{ v: null, style: "money" }` | **显式空白 + 样式**:该格不写任何值(不是 0、不是空串),样式/格式照常下发——用于"此格暂无数据但要保持版式"的行 |

对象形态可选字段:
- `style: "样式名"` —— 引用本表 `styles` 里定义的名字(引用不存在的名字会报错);
- `format: "¥#,##0.00"` —— 该格的 number_format(会盖过样式的);
- `link: "https://..."` —— 超链接(显示文本用 `v` 的值)。

单元格对象**不能嵌套**:`{ v: { f: "=..." } }` 会被拒。用 `map` 给整行统一加样式时,已经是
`{f}`/`{d}` 的格要展开而不是再包一层:
`row.map(x => (typeof x === "object" && x !== null ? { ...x, style: "td" } : { v: x, style: "td" }))`。

```js
rows: [
  [{ v: "名称", style: "th" }, { v: "数量", style: "th" }, { v: "金额", style: "th" }],
  ["苹果", 2, { f: "=B2*3.5", style: "money" }],
  [{ v: "日期" }, { d: "2026-10-01" }, null],
]
```

## styles:命名样式(强烈推荐,省 token 且一致)

```js
styles: {
  th:    { bold: true, fill: "#4472C4", color: "#FFFFFF", align: "center", valign: "center" },
  money: { format: "¥#,##0.00" },
  pct:   { format: "0.0%" },
  warn:  { fill: "#FFC7CE", color: "#9C0006", bold: true },
}
```

样式对象支持的键(别的键会报错):
- `bold` `italic` `underline`(true/"double")`strike`:布尔
- `font`:字体名;`size`:字号
- `color`:字色;`fill`:底色 —— 都用 CSS `#RRGGBB`
- `align`: `left|center|right|general`;`valign`: `top|center|bottom`;`wrap`: 自动换行
- `format`: number_format 格式串(日期/金额/百分比列**必须**配)
- `border`: `"thin"`(整格四边+内部线)或按边 `{ bottom: "thin", top: { style: "medium", color: "#4472C4" } }`;
  线型名:`none/thin/medium/dashed/dotted/thick/double/hair`;边名:`top/bottom/left/right/innerV/innerH`

`styleRanges: [{ range: "A1:F1", style: "th" }]` 把样式整块贴到一个区域——表头、汇总行、
整列格式用它,比给每格写 `style` 更省。同一格既在 `styleRanges` 里、又在单元格上写了
`style` / `format` 时,单元格自身的设置后下发、覆盖重叠的字段。

## 其余结构(全部可选)

- `merges: ["A1:D1"]` —— 合并(单格合并和互相重叠的合并会被拒)。
- `freeze: { rows: 1, cols: 0 }` —— 冻结行列数。
- `filter: "A1:F101"` —— 自动筛选区域,首行视为表头。
- `columns: { "A": 14, "C:E": 20 }` —— 列宽(字符宽,与 Excel 列宽同单位;长文本列 28~36、
  备注列 34~50,并配 `wrap`)。
- `rowHeights: { "2": 30, "5:8": 22 }` —— 行高(像素,行号 1-based)。含长文本的行**不要**定行高。
- `validations`:
  - 下拉 `{ range: "D2:D100", list: ["已完成", "进行中", "未开始"] }`
  - 界值 `{ range: "B2:B100", type: "WHOLE", op: "between", value: 1, value2: 100 }`
    (type: WHOLE/DECIMAL/DATE/TIME/TEXT_LENGTH)
- `dateSequences`: `{ range: "A2:A128", start: "2026-10-05", count: 127, unit: "day", step?: 1, asFormula?: false, style?: "...", format?: "yyyy-mm-dd" }`
  —— **长日期序列的声明式生成(推荐)**:driver 从单一 start + count/step/unit 确定性展开,
  闰年/月末/跨月边界由实现保证(自 2026-10-19 起含 1900–2100 全域 fuzz 校验)。
  `range` 必须是单行或单列且尺寸等于 `count`(count/end 一致性硬约束);`start` 只接受
  `"YYYY-MM-DD"`(date-only 契约,datetime 拒绝),非法日历日期(如 `2026-02-30`、平年 `02-29`)拒绝;
  `unit`: day/week/month/year(month/year 钉住日号,短月收敛到月末,如 2024-01-31 按月 = 02-29/03-31)。
  `asFormula: true` 时首格写 `=DATE(y,m,d)` 作可编辑锚,其余格引用首格——day/week 用 `=$A$2+k`,
  month/year 用 `=EDATE($A$2,k)`(EDATE 自首格锚定,保留日号锚:2024-01-31 按月 = 02-29/03-31,与
  字面量展开逐格等价)。改首格日期,后续格全部联动重算。
  样式 `style`(引用 styles 名,未定义拒绝)与 `format`(默认 `yyyy-mm-dd`,或沿用 style 的 format)
  在字面量与公式两种形态下同样生效。
  序列与 `rows` 里的有值格、其他 dateSequences 声明冲突时拒绝(显式空白 `v:null` 样式格不冲突)。
  **边界**:序列不变量仅在 dateSequences 声明处校验;手写日期列**不做**序列推断——台账里
  重复日期、事件日志、周末/节假日断续、源数据表、月末日历(`2024-01-31/02-29/03-31`)都是
  合法数据,门禁不拦。长序列请用声明式生成,逐行手写时序号换算/重复/跳日由评测基准
  (wrong start/count/end 的独立 oracle)负责判定。
- `conditionalFormats`: `{ range: "H2:H100", op: ">=", value: 1, style: { fill: "#C6EFCE", color: "#006100" } }`
  (op: `>` `<` `>=` `<=` `==` `!=` `between` `notBetween`,between 要带 `value2`)
- `links: [{ cell: "B5", url: "https://..." }]`(也可直接写在单元格的 `link` 字段上)
- `charts`: `{ type, data, at, title?, width?, height?, firstRowHeader?, firstColCategory?, byColumn? }`
  - `type`:`line` `markerLine` `area` `clusteredColumn` `stackedColumn` `clusteredBar`
    `stackedBar` `pie` `doughnut` `scatter` `radar` `clusteredColumnAndLineCombo`(柱线组合)等
  - `data`: 数据区域(如 `"A1:C13"`),**必须与图表同一个子表**(跨表数据源会被拒——把图表放到
    数据所在表,或在图表所在表备一块图表用数据)
  - `at`: 左上角锚点(如 `"F2"`);`width`/`height` 像素(默认 480×300)
  - 默认首行当表头、首列当分类轴、**每个数据列是一个系列**(`firstRowHeader`/`firstColCategory`
    可关;只有"每行一个系列"的版式才写 `byColumn: false`,默认按列)

## 防错要点(门禁拦不住的靠你)

- 公式坐标自己算准:先定标题/表头/数据/合计的真实行号再写公式;除法/比率当场带
  `IF(OR(分母="",分母=0),"",...)` 保护(否则门禁会以 `#DIV/0!` 打回)。
- 公式里的子表引用写子表名(`=SUMIF(明细!B:B,A3,明细!D:D)`);子表名含空格/特殊字符时加单引号。
- 门禁只保证「公式算得出、无错误值」;「列够不够、内容对不对」仍按设计准则自检。
