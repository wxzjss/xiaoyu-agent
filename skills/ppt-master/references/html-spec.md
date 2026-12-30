# HTML 演示技术规范

## 1. 文件形态

一份演示 = **一个 `.html` 文件**，CSS 与 JS 全部内联，零外部依赖。

- 字体只用系统字体栈（Windows / macOS 都有），**不引外链字体**（投屏断网就废）
- 图片用相对路径 `./img/x.png` 或 data URI；不引 CDN 图片
- 单个文件控制在 200KB 以内，超过就把图片压一下

## 2. 画布机制（不要改这套逻辑）

```css
html{ --w:1280; --h:720; --sc:calc(var(--w)/1280) }
.deck{ width:calc(var(--w)*1px); height:calc(var(--h)*1px); transform:scale(var(--zoom)) }
```

- 画布是**固定像素**的（16:9 默认 1280×720），由 JS 按窗口大小算 `--zoom` 等比缩放，所以任何屏幕都不会变形。
- 所有尺寸（字号、间距、圆角）都写成 `calc(var(--sc) * N px)`，换比例（9:16 / 4:3）时整版等比缩放，不用重写样式。
- **禁止**把画布改成 `width:100vw` 这类响应式写法 —— 会让版式在投屏时跑掉。

## 3. 页面结构

```html
<section class="slide" data-title="目录里显示的名字">
  <div class="inner [布局类]">
    ...内容...
    <div class="foot"><span>左页脚</span><span class="pg"></span></div>
  </div>
  <div class="notes">讲稿，屏幕上不显示，导出时进 PPTX 备注</div>
</section>
```

- `data-title` 决定目录（按 O 打开）里显示什么，必填。
- `.foot .pg` 的页码由脚本自动填，不用手写数字。
- `.notes` 里写 2–4 句口语，别写成书面语。

## 4. Class 速查

| 类别 | Class | 说明 |
|---|---|---|
| 版式容器 | `.inner` + `.layout-cover` `.layout-section` `.layout-end` `.layout-statement` | 一整页的整体排布 |
| 对齐 | `.center-v`（垂直居中） `.center-h`（水平居中） | 常与 `.grow` 组合 |
| 标题 | `.kicker`（小标签）`.h1` `.h2` `.h3` `.big` | 封面大标题用 `.cv-t` |
| 正文 | `.lead`（24px）`.body`（20px）`.small`（15px） | 一页只用其中 2 种 |
| 栅格 | `.row`（横排）`.col`（竖排）`.g2` `.g3` `.g4` `.g21` `.g12` | 与 `.grow` 组合占满剩余高度 |
| 卡片 | `.card` `.card.tint`（强调底）`.card.flat`（左侧色条） | 内含 `.idx` `.ct` `.cb` |
| 数据 | `.metric`（内含 `.n` `.l` `.d`）`.bars`+`.bar-row` `.tbl` | 数字用 `.num` |
| 流程 | `.timeline`+`.tl-item`（`.ty` `.tt` `.td`）`.steps`+`.step` | `.tl-item.cur` 高亮当前阶段 |
| 对比 | `.vs` + `.side` / `.side.win` + `.mid` | 两栏自动等高 |
| 其他 | `.quote`（`.qt` `.cite`）`.tags`+`.tag` `.rule` `.mark` `.accent` `.pill` | `.mark` 是高亮底色 |
| 图片 | `.figure`（`.cap` 图注）`.imgbox`（自适应容器） | `img{object-fit:cover}` |
| 动画 | `.anim` | 按 DOM 顺序自动错峰 85ms 入场 |

**优先级提醒**：`.grow` 只给 `flex:1`，本身不是 flex 容器。要垂直居中必须 `class="grow center-v"` 或 `class="grow col center-v"`。

## 5. 动画与翻页

- 入场动画：给元素加 `.anim`，切到该页时按顺序淡入上移。不加就静态显示。
- 交互：`← → ↑ ↓ Space PgUp PgDn Home End` 翻页，`O` 目录，`F` 全屏，滚轮/触屏滑动也支持。
- 不要自己写 `<script>` 改这套逻辑；需要定制就在模板末尾追加。

## 6. 打印 / PDF 规则

`@media print` 已把每页 `break-after:page` 铺开，`@page size` 等于画布尺寸。所以：

- 导出 PDF 走浏览器打印引擎，**文字是矢量的**（可选中、可搜索、放大不虚）。
- 打印时 `.anim` 强制置为终态，不会出现元素缺失。
- 自己加装饰元素时，如果用了 `position:fixed`，务必在打印样式里隐藏（否则每页都会出现）。

## 7. 加图片

```html
<div class="imgbox"><img src="./img/photo.jpg" alt="照片说明"></div>
<!-- 带图注 -->
<div class="figure"><img src="./img/chart.png" alt=""><div class="cap">图 1：2026 年产能分布</div></div>
```

- 图片放 `index.html` 同级的 `img/` 目录，用相对路径。
- **不要臆造网络图片 URL**。没有素材就用 CSS/SVG 画示意图，或留占位框并告知用户替换。
- 照片类建议 1600px 宽、JPEG 质量 80，单张控制在 300KB 内。

## 8. 图表怎么画

不引图表库。两种方式：

1. **CSS 条形图**：`.bars` + `.bar-row`，宽度用 `style="--p:72%"`（这是允许的行内定制）。
2. **手写 SVG**：用 `var(--accent)` `var(--ink)` 上色，跟随主题换肤。

```html
<svg viewBox="0 0 600 200" style="width:100%;height:auto">
  <polyline points="0,160 150,120 300,90 450,40" fill="none" stroke="var(--accent)" stroke-width="4"/>
</svg>
```

> 图表必须有单位与来源，写在 `.foot` 或图注里。

## 9. 换风格 / 加风格

换风格：改 `<html data-theme="风格id">` 一个属性即可，全部视觉跟着变。

加一套新风格：在 `<style>` 的主题区追加一个块，必须定义全部变量：

```css
html[data-theme="my-style"]{
  --page-bg:#eee; --bg:#fff; --surface:#fafafa;
  --ink:#111; --ink-2:#444; --ink-3:#888;
  --accent:#0055ff; --accent-ink:#fff; --accent-soft:#e8f0ff;
  --line:#ddd; --radius:8px; --radius-sm:4px; --radius-pill:99px;
  --dot-radius:50%; --shadow:none; --h-weight:700;
  --font-h:var(--font-sans); --font-b:var(--font-sans);
  --font-m:var(--font-mono); --font-n:var(--font-figure);
}
```

漏变量会导致 `deck_lint.py` 报 `theme-missing`。

## 10. 禁止事项

| 禁止 | 原因 |
|---|---|
| 行内写 `style="font-size:..."` | 换风格/换比例时全乱；只有 `--p:` 宽度、`flex:1` 这类布局微调例外 |
| 用 emoji 当图标 | Windows / macOS / 手机渲染不一致，投屏容易变方块 |
| 引外部字体、CDN、iframe | 断网即废，导出时也会缺字 |
| 一页堆 3 种以上字号 | 视觉噪音，最多 3 级（标题 / 正文 / 注释） |
| 正文用 `#999` 这类浅灰 | 投影仪一打就看不见，次要文字也不要低于 `--ink-3` |
| 直接在 `.slide` 上加 `position:static` | 会破坏翻页堆叠，打印样式已单独处理 |
