# 乔布斯风 · 竖屏发布会模式

用户说"乔布斯风""竖屏""手机上看""发布会讲稿""短视频演示""Keynote"，走这套。

```bash
python scripts/init_deck.py --out ./deck --title "一个字" --style jobs-keynote --ratio 9:16 --pages 8
```

画布 720×1280。生成后按下面的节奏规则重写每页内容。

---

## 一、这套风格的三条原点

1. **Less, but better** —— 一页只允许一个信息。放不下就拆成两页。
2. **黑是主角** —— 纯黑 `#000` 不是背景，是舞台。留白占页面 60% 以上才成立。
3. **字要大到位数清晰** —— 标题 ≥ 72px，关键数字 ≥ 160px，正文最小 32px。

违反任意一条，就不再是乔布斯风，只是"黑底 PPT"。

---

## 二、竖屏构图：三个区域

```
┌─────────────────┐  720 × 1280
│  上留白 20%     │  不放任何内容（拇指会遮挡顶部）
│                 │
│   内容核心区    │  60%：一句话 / 一个数字 / 一张图
│                 │
│  下留白 20%     │  不放内容（字幕/进度条位置）
└─────────────────┘
  ← 左右各留 56px 安全边距 →
```

规则：
- 内容永远**垂直居中**，不要顶天立地。
- 横向绝不超过 620px 宽（720 减去左右边距），长句必须主动断行。
- 需要配字幕的，把文字整体上移 8%（避开平台 UI 的底部遮挡）。

---

## 三、页面类型只有四种

### 1. 大字页（占比 50%）
```html
<section class="slide" data-title="一句话">
  <div class="inner center-v center-h">
    <h2 class="h1 anim" style="font-size:calc(var(--sc)*110px)">更快。</h2>
  </div>
  <div class="notes">停 2 秒。让这两个字砸下去。</div>
</section>
```

一页最多两行，每行不超过 6 个字。

### 2. 数字页（占比 25%）
```html
<section class="slide" data-title="17 小时">
  <div class="inner center-v center-h">
    <div class="metric anim" style="align-items:center">
      <div class="n" style="font-size:calc(var(--sc)*230px);line-height:1">17</div>
      <div class="l" style="font-size:calc(var(--sc)*30px);margin-top:calc(var(--sc)*16px)">小时续航，上一代是 9 小时</div>
    </div>
  </div>
</section>
```

数字旁边必须有对照（上一代 / 同行 / 目标），单个数字没有冲击力。

### 3. 产品图页（占比 15%）
```html
<section class="slide" data-title="产品">
  <div class="inner center-v">
    <div class="imgbox anim" style="background:#000">
      <img src="./img/product.png" alt="产品" style="object-fit:contain">
    </div>
    <p class="small anim center-h" style="margin-top:calc(var(--sc)*24px)">一句话说明这张图在看什么</p>
  </div>
</section>
```

图必须抠底 / 深色背景，浅底截图放在黑底上会很刺眼。

### 4. 黑场页（占比 10%，但决定节奏）
```html
<section class="slide" data-title="（黑场）">
  <div class="inner"></div>
</section>
```

纯黑空页，用来在重大转折前"清空听众的注意力"。位置：开讲前、进入下半场、公布价格前。

---

## 四、节奏设计（比单页更重要）

一条 8 页竖屏讲稿的典型节奏：

| 序 | 类型 | 内容示例 | 停留 |
|---|---|---|---|
| 1 | 黑场 | — | 1.5s |
| 2 | 大字 | 「你的无人机，只能飞 25 分钟。」 | 3s |
| 3 | 大字 | 「我们做到了 74 分钟。」 | 3s |
| 4 | 数字 | 74 分钟 + 对比条 | 4s |
| 5 | 大字 | 「为什么之前做不到？」 | 2s |
| 6 | 产品图 | 电池结构爆炸图 | 5s |
| 7 | 数字 | 3 项专利 / 1 次换电 | 4s |
| 8 | 大字 + 行动 | 「今天开始预订。」 | 5s |

三条节奏铁律：
- **连续两页不出现同一种类型**
- **每页停留 2–5 秒**（口播讲稿按这个时长写）
- **数字和图片页要留更久**，让眼睛有时间读

---

## 五、逐句字幕推进（口播视频专用）

竖屏演示直接当视频用，一页一句口播是最稳的做法：

- 一页 = 一句话 = 一次翻页，页数与口播句数一致（40 秒口播约 8–10 页）
- 每页文字就是那句话的**字幕**（可再精简到 12 字以内）
- 完整口语写进 `.notes`，导出 PPTX 后就是逐页讲稿

```html
<section class="slide" data-title="痛点">
  <div class="inner center-v center-h">
    <p class="big anim center-h" style="font-size:calc(var(--sc)*72px);line-height:1.3">飞 25 分钟<br>就得换电池</p>
  </div>
  <div class="notes">现在的无人机，飞 25 分钟就得落地换电池。一个测绘任务要换四次，一半时间在等。</div>
</section>
```

---

## 六、导出注意

| 用途 | 命令 | 说明 |
|---|---|---|
| 手机上直接看 | 只交 `index.html` | 微信里打开，上下滑翻页 |
| 发朋友圈/公众号 | `--png` | 逐页图，可直接拼长图 |
| 当视频素材 | `--png` | 每张图导入剪映，按 notes 配口播 |
| 给别人改 | `--pptx` | 竖屏 7.5×13.33 英寸 |

竖屏导出 PDF 时页面是 720×1280px，用手机阅读器看是满屏的。

---

## 七、常见翻车点

| 翻车 | 原因 | 修法 |
|---|---|---|
| 看起来像"黑底 PPT" | 一页放了 4 条要点 | 拆成 4 页，每页一条 |
| 字小得像说明书 | 沿用了 16:9 字号 | 竖屏标题 ≥72px，数字 ≥160px |
| 顶部内容被挡住 | 没留安全边距 | 内容垂直居中，上下各留 20% |
| 渐变色太花 | 强调色用了 3 种以上 | 只用 1 个强调色，面积 <15% |
| 节奏拖沓 | 每页都停 8 秒 | 大字页 2–3 秒，数字页 4 秒 |
