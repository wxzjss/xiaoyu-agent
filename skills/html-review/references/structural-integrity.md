# 结构完整性检测规则

**维度权重：25%**

## 检测目标

确保 HTML 文档结构合法，元素嵌套正确，必需元素完整存在。

## 检测项列表

### SI-01：h6 层级过深（跳级检查已删除）

Word 对标题层级连续性/起点均无要求（引擎实测 2026-10-10：h1 后直接 h3、h2 起笔均正常落地）——跳级与 h2 起笔属设计裁量，不做 review 省 token。仅保留 h6 误用检查：正文场景 h6 几乎必然是把普通段落误写成标题。

**违规模式：** 正文中出现 `<h6>`

---

### SI-02：表格结构完整性

- **数据表**（含 `<th>` 表头单元格）：必须包含 `<thead>` 和 `<tbody>`，且 `<thead>` 内用 `<th>`
- **布局表**（无 `<th>`，如签章区双列、封面栅格、来源注释）：只要求 `<tbody>` 包裹 `<tr>`（无表头概念，不强求 `<thead>`）

**违规模式：**
- 数据表缺 `<thead>/<tbody>`
- `<thead>` 内使用 `<td>` 而非 `<th>`
- 任意 `<table>` 内直接放 `<tr>`（无 `<tbody>` 包裹）

**合规示例：**
```html
<!-- 数据表 -->
<table>
  <thead><tr><th>列1</th><th>列2</th></tr></thead>
  <tbody><tr><td>值1</td><td>值2</td></tr></tbody>
</table>

<!-- 布局表（签章区双列并排） -->
<table class="signature-block">
  <tbody><tr><td class="signature-party">甲方…</td><td class="signature-party">乙方…</td></tr></tbody>
</table>
```

---

### SI-03：列表结构完整性

`<ol>` 和 `<ul>` 内只能直接包含 `<li>`，不得直接包含 `<p>` 或其他块级元素。

**违规模式：**
```html
<ul>
  <p>这不是列表项</p>  ❌
</ul>
```

**合规示例：**
```html
<ul>
  <li>这是列表项</li>
</ul>
```

---

### SI-04：禁止非法块级嵌套

`<p>` 内不得嵌套块级元素（`<div>`、`<table>`、`<ul>`、`<ol>`、`<h1>`-`<h6>` 等）。

**违规模式：**
```html
<p>
  文本
  <div>这是非法嵌套</div>  ❌
</p>
```

---

### SI-05：图片必须有 alt 属性

所有 `<img>` 必须包含非空的 `alt` 属性。

**违规模式：**
- `<img src="...">` （缺少 alt）
- `<img src="..." alt="">` （alt 为空）

**合规示例：**
- `<img src="..." alt="图表：2024年营收趋势">`

---

### SI-06：链接 href 不得为空

`<a>` 标签的 `href` 属性不得为 `#` 占位（锚点链接除外）或空字符串。

**例外：** `href="#section-N"` 等文档内锚点链接允许。

---

### SI-08：禁止引擎不支持的 CSS 布局属性

转换引擎不支持 CSS 盒模型布局——`position` / `float` / `flex` / `grid` 出现即被静默降级为普通块级流，布局意图丢失。检测范围：所有 inline `style` 属性、class 引用的 `<style>` 规则、`<style>` 块全文。

**违规模式：**
```css
display: flex;            /* ❌ flex 容器 */
display: grid;            /* ❌ grid 容器 */
float: left;              /* ❌ 浮动 */
position: absolute;       /* ❌ 绝对定位（fixed/sticky 同） */
flex: 1;                  /* ❌ flex 简写 */
grid-template-columns: 1fr 1fr;  /* ❌ grid 布局属性 */
```

**替代方案：**
- 多列 / 对齐型布局 → `<table>` 承载（docx 表格对齐可靠）
- 纵向排布 → 默认块级流（`<p>`/`<div>` 顺序堆叠）
- 间距 → `margin-*` / `padding-*`（引擎支持）

> 注：原 SI-08（table-in-table 嵌套禁令）已于 2026-10 删除——引擎模型层支持真嵌套表格（含 `vMerge`/`gridSpan`），实测确认不再作为引擎限制。`abstract-card` 内只承载 `<p>` 仍作为组件约定（见 doc-typeset），不再由本维度扣分。

---

### SI-10：图片 `src` 必须为绝对路径或 `data:` URI

转换引擎通过字符串接收 HTML，不知道 HTML 文件所在目录；相对路径或 `file://` 协议会导致转换后图片丢失。

**违规模式：**
- `<img src="images/a.png" alt="示意">`（相对路径）
- `<img src="./images/a.png" alt="示意">`（相对路径）
- `<img src="file:///abs/path/a.png" alt="示意">`（`file://` 协议）
- `<img src="" alt="示意">`（空 `src`）

**合规示例：**
- `<img src="/abs/path/images/a.png" alt="示意">`
- `<img src="data:image/png;base64,..." alt="示意">`

### SI-11：末节以 `<div>` 收尾（引擎缺陷规避，事故级）

最后一个顶层 `<section>` 的最后一个子元素若为 `<div>`，转换引擎会丢失前一节的 sectPr（Word 分节符）——目录节并入正文节、目录与正文连排同页。实测最小复现与边界（2026-10-10，引擎 39401）：末节尾 div 必触发；div 在中段节/封面节不触发；div 后有平铺块级元素（`<p>`/`<table>`）即恢复。

**违规模式：** 末节最后子元素为 `<div>`（如末章 `<div class="chapter">` 包裹后直接闭合 section）

**修正：** 末节尾部补平铺块级元素垫底，或末章不加 div 包裹直接平铺。**注意：不要用嵌套 `<section>` 替代 div**——实测嵌套 section 会生成额外分节（规范"内层降级"未实现），每章被强制另起页。

---

## 评分标准

| 违规严重程度 | 扣分 |
|------------|------|
| SI-01 正文出现 h6 | -15 |
| SI-02 表格缺结构 | -20 |
| SI-03 列表非法子元素 | -10 |
| SI-04 非法块嵌套 | -15 |
| SI-05 缺 alt（每处） | -5 |
| SI-06 空链接（每处） | -5 |

| SI-08 引擎不支持的布局属性（每类） | -20 |
| SI-10 图片 src 非绝对路径 / 使用 file://（每处） | -15 |

初始分 100，扣分后最低 0。综合分 < 75 则该维度 `passed = false`。

## 修正建议格式

```
[SI-0X] {问题描述}，建议 {具体修正方式}
```

示例：
- `[SI-01] <h1> 后直接出现 <h3>，标题层级跳级，请在中间补充 <h2> 层级章节`
- `[SI-02] 第 3 个 <table> 缺少 <thead>，请将第一行 <tr> 移入 <thead> 并将 <td> 改为 <th>`
