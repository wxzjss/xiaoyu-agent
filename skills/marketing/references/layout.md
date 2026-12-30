# 版式写法 · 自由模式

> 没有固定版式。head、封面、分节、页码由 `build.py` 组装；下列写法都经过转换实测，**只用本文件出现的写法**就不会丢样式。

## 1. meta.json

```json
{
  "title": "主标题（必填，封面大字）",
  "subtitle": "副标题 / 口号（可选）",
  "kicker": "封面顶部小字：品牌名 / 活动名 / 日期（可选）",
  "cover": "<封面图绝对路径>",
  "logo": "<logo 绝对路径> 或 \"占位\"",
  "palette": "科技蓝",
  "page_number": false
}
```

- `cover`：有就生成整页封面（图铺满 A4、衬在文字下方、自动轻微压暗，标题白字压在图上）；没有就不出封面。
- `logo`：按 `figures.md` §5 取值；有就放在封面左上角白底卡片，并由 `@page` 的 `content: url(data:...)` 写进正文每页页眉；不写就不放。
- `palette`：按下表选方案名；用户给了品牌色时写成 `["#主色", "#辅色", "#点缀色"]`（1–3 个）。不写默认「活力橙」。
- `page_number`：多页长文案可设 `true`（正文页脚居中页码，封面不显示）。

## 2. 预设配色方案

按品牌调性选一套。色值取自各品牌公开 VI（参考）；用户明确指定某品牌时用该品牌官方色，不套表。

| 方案 | 主色 | 辅色 | 点缀色 | 适用场景 | 参考品牌 |
|--|--|--|--|--|--|
| 活力橙（默认） | #FF6B35 | #FF3CAC | #F9D649 | 活动 / 推广 / 年轻消费品 | — |
| 科技蓝 | #0052D9 | #3259B4 | #86B7FE | B2B / SaaS / 科技 / 金融 | 腾讯、字节跳动 |
| 极简黑白 | #1D1D1F | #000000 | #0071E3 | 高端 / 极简 / 数码 | 苹果、耐克 |
| 激情红 | #F40009 | #E50914 | #221F1F | 快消 / 娱乐 / 餐饮 | 可口可乐、Netflix、华为 |
| 暖橙黄 | #FF6900 | #FFC72C | #FF9900 | 电商 / 消费品 / 食品 | 小米、麦当劳、阿里、Amazon |
| 抖音炫动 | #FE2C55 | #25F4EE | #000000 | 短视频 / 社媒 / 潮流 | 抖音 |
| 自然绿 | #006241 | #1E3932 | #F2F0EB | 餐饮 / 健康 / 环保 | 星巴克 |

色块上的文字色（黑 / 白）和浅底色由 build 按亮度自动算，不用写。

## 3. body.html 写法

只写正文片段（不写 `<html>` / `<head>`）。可用元素：`h1`–`h3`、`p`、`ul` / `ol`、`table`、`img`、`strong` / `em` / `span`。

### 组件（直接用 class，按内容自由组合）

| 组件 | 写法 | 效果 |
|--|--|--|
| 大字金句 | `<p class="mk-display">夏天，就该轻一点</p>` | 30pt 主色居中大字 |
| 导语 | `<p class="mk-lead">…</p>` | 13pt 灰色导语 |
| 满版大图 | `<p class="mk-hero"><img src="…" alt="…" width="643"></p>` | 通栏主视觉 |
| 普通配图 | `<p class="mk-img"><img src="…" alt="…" width="400"></p>` | 居中配图 |
| 图注 / 来源 | `<p class="mk-note">图片来源：Unsplash</p>` | 9pt 灰字 |
| 金句色条 | `<p class="mk-quote">“…”</p>` | 浅底主色粗体引语 |
| 行动按钮 | `<p class="mk-cta">立即抢购 · 首单立减</p>` | 主色底白字色块 |
| 高亮标签 | `<span class="mk-tag">限时</span>` / `<span class="mk-em">关键词</span>` | 点缀色底 / 主色粗体 |

色块卡片（一行 2–4 张，`td` 加 `alt` 用辅色、加 `soft` 用浅底）：

```html
<table class="mk-cards"><tr>
  <td><p class="mk-card-title">0 糖</p><p>说明文字</p></td>
  <td class="alt"><p class="mk-card-title">鲜榨</p><p>说明文字</p></td>
  <td class="soft"><p class="mk-card-title">冰爽</p><p>说明文字</p></td>
</tr></table>
```

图文双栏（左图右文或左文右图，图宽 ≤ 300，两栏顶对齐）：

```html
<table class="mk-split"><tr>
  <td style="width:45%"><p class="mk-img"><img src="…" alt="…" width="280"></p></td>
  <td><h2>小标题</h2><p>说明文字</p></td>
</tr></table>
```

数据大字（数值必须真实，不编造；`mk-stat` 只放数字 + 单字单位，说明文字放 `mk-stat-label`）：

```html
<table class="mk-stats"><tr>
  <td><p class="mk-stat">98%</p><p class="mk-stat-label">复购意愿</p></td>
  <td><p class="mk-stat">3 倍</p><p class="mk-stat-label">同比增长</p></td>
</tr></table>
```

对比 / 价格表：`<table class="mk-table">`，表头用 `<thead><tr><th>…</th></tr></thead>`，数据行放 `<tbody>`。

### 自由发挥

- 组件不够用时可以写行内 `style`，或在 body 开头写一段 `<style>` 自定义 class（build 会移进 head）。配色可直接用变量 `var(--c-primary)` / `var(--c-secondary)` / `var(--c-accent)` / `var(--c-soft)`。
- 实测能转的 CSS：`color`、`background`（段落 / 单元格 / 行内）、`font-size`、`font-weight`、`text-align`、`margin-top` / `margin-bottom`、`padding`、`border` / `border-bottom`、`line-height`、表格 `width` / `vertical-align`。

### 禁止（转换会丢或错位）

- `display:flex` / `grid`、`position`、`float`、`::before` / `::after`、`opacity`、`vh`：多栏一律用 `<table>`。
- `background-image`：背景图转换时丢失，封面图走 `meta.cover`，正文图用 `<img>`。
- `@import` 外部 CSS、外链图片、`<script>`。
- `<img>` 必须包在 `<p>` 里；`<p>` 里不能嵌 `<p>` / `<table>` / `<div>`。
- 正文不写 `h4`–`h6`；单段不超过 500 字。
