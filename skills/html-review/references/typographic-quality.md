# 排版合理性检测规则

**维度权重：20%**

## 检测目标

确保文档排版合理，段落长度适当，空白分布正常，视觉层次清晰。

## 检测项列表

### TQ-01：段落长度控制

单个 `<p>` 内文字不得超过 **500 个字符**。超过应拆分为多段。

**违规模式：**
- 单段落包含 600+ 字符的连续文字

**修正方向：** 按语义在合适位置断段，每段 150-300 字为宜。

---

### TQ-02：禁止过多连续空段落

连续出现 **3 个或以上**内容为空（或仅含空白符）的 `<p>` 标签为异常。

**违规模式：**
```html
<p>&nbsp;</p>
<p></p>
<p> </p>
```

**修正方向：** 删除多余空段，用 CSS `margin` 控制间距。

---

### TQ-03：标题后必须有正文

两个相邻标题之间（同级或降级）必须有至少一段正文内容。不允许 `h2` 紧接 `h3` 而中间无内容。

**违规模式：**
```html
<h2>第一章</h2>
<h3>第一节</h3>  <!-- 中间无任何内容 ❌ -->
```

**合规示例：**
```html
<h2>第一章</h2>
<p>本章概述...</p>
<h3>第一节</h3>
```

**例外：** `<h1>` 紧接 `<h2>` 允许（文档开头可以直接分章）。

---

### TQ-04：章级标题建议用 h1（无 h1 已放宽为 WARNING）

中文 Word 惯例：**章级块（含摘要/参考文献/附录）用 `h1`，节用 `h2`**；文档标题由封面承载，不占标题层级；目录标题用 `p.toc-title`（标题元素会被目录自收录）。

**违规模式（仍扣分）：** 单一 `<h1>` 与封面标题同文（文档名冒充章级标题，真正的章被压到 h2）；章节标题使用非标题元素（`div`/`p` + class 模拟——无 Heading 语义，目录收录不到）。

**无 h1 不做检查：** 轻量文档从 h2 起笔合法（Word 无层级起点要求，引擎实测正常落地）——属设计裁量，不 review 省 token。

注：多个 `<h1>` 是**正常结构**（一章一个），不扣分。

---

### TQ-07：表格标题（caption）位置

有 `<caption>` 的表格，`<caption>` 必须是 `<table>` 的第一个子元素，不得放在 `<tbody>` 后。

---

### TQ-08：封面块级元素必须显式声明 text-align

若文档存在 `.cover` 容器，其**直接后代**中的块级封面元素（`<h1>`、`class` 含 `subtitle` / `report-tag` / `report-title` / `cover-*` 的块级元素）必须在 `style` 属性内**显式包含 `text-align`** 声明。

**违规模式：**
```html
<style>
  p { text-align: justify; }  /* 常见默认 */
  .cover { text-align: center; }
</style>
<section class="cover">
  <h1 style="font-size: var(--fs-cover-title);">模拟人生 4</h1>  <!-- ❌ 未显式声明 text-align -->
  <div class="subtitle" style="color: var(--color-muted);">副标题</div>  <!-- ❌ -->
</section>
```

**为什么严重：** `text-align` 不从 `.cover` 继承到子块。当 CSS 里存在 `p { text-align: justify }`（正文两端对齐是常见默认），封面 `<h1>` / `.subtitle` 若未自己写对齐，转 docx 后会被 justify 兜底，出现 "模 拟 人 生 4"（字距被强行撑开）的严重视觉 bug。

**合规示例：**
```html
<h1 style="font-size: var(--fs-cover-title); text-align: center;">模拟人生 4</h1>
<div class="subtitle" style="color: var(--color-muted); text-align: center;">副标题</div>
```

**修正方向：** 在每个封面块级元素的 `style` 内补 `text-align: center`（或 left/right 视设计而定），不允许"靠父容器继承"。

---

### TQ-09：标题不得套引用块样式（左竖线 + 底纹）

`h1`~`h6` 的生效样式**不得同时**含非 none 的 `border-left` 与非 transparent 的 `background`。
生效样式 = inline `style` + 其 `class` 命中的 `<style>` 规则。

标题层级只应由字号、字重、颜色、间距表达。套上"左竖线 + 浅底纹"后，转 docx 的标题看起来像
一段引用或提示框，层级感丢失、与正文强调块混淆；整篇出现多个"竖线框"时读者无法分辨哪一行是章节标题。

**违规模式：**
```html
<h2 style="border-left:4px solid #1565C0;background:#eef4fb;padding:8px">（一）一键 ROOT</h2>

<style>.quote-h{border-left:4px solid var(--color-primary);background:#eef4fb}</style>
<h2 class="quote-h">（一）一键 ROOT</h2>   ❌（class 定义同样命中）
```

**合法（不判违规）：**
```html
<!-- 字号/字重/颜色表达层级 -->
<h2 style="font-size:var(--fs-h2);font-weight:var(--fw-bold);color:var(--color-primary)">（一）一键 ROOT</h2>
<!-- 整块铺满底色是明确的标题样式，不会被误读为引用 -->
<h2 style="background-color:#0d47a1;color:#ffffff;font-weight:700">（二）章节标题</h2>
```

**修正方向：** 去掉 `border-left`，改用字号 / 字重 / 颜色表达层级；确需底色时用整块 `background-color` + 对比文字色。

---

## 评分标准

| 违规类型 | 扣分 |
|---------|------|
| TQ-01 超长段落（每处） | -10 |
| TQ-02 连续空段落 | -15 |
| TQ-03 相邻标题无正文（每处） | -10 |
| TQ-04 正文无 h1 章级标题 | -20 |

| TQ-07 caption 位置错误 | -5 |
| TQ-08 封面块级元素缺 text-align（每处） | -10 |
| TQ-09 标题套引用块样式（每处） | -10 |

初始分 100，扣分后最低 0。综合分 < 75 则该维度 `passed = false`。

## 修正建议格式

```
[TQ-0X] {问题描述}，建议 {具体修正方式}
```

示例：
- `[TQ-01] 第 2 个 <p> 包含 650 字符，超出 500 字上限，请在第 3 句后断段`
- `[TQ-03] <h2 id="section-3"> 后直接出现 <h3>，中间无正文，请补充章节导语`
- `[TQ-08] 封面 <h1> 未显式声明 text-align，可能被 p{text-align:justify} 兜底导致字距撑开，请补 style="... text-align: center;"`
- `[TQ-09] <h2>「（一）一键 ROOT」套了 border-left 竖线 + 底纹的引用块样式，请改用字号/字重/颜色表达层级`
