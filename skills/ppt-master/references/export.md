# 导出与排错

## 一、先选产物

| 产物 | 命令 | 什么时候用 | 代价 |
|---|---|---|---|
| **PDF**（推荐默认） | `--pdf` | 投屏、发群、打印、存档。文字是矢量的，任何设备都一样 | 不可编辑 |
| **可编辑 PPTX** | `--pptx` | 对方要接手改字。文字是原生文本框，背景是高清截图 | 图形/装饰不可编辑 |
| **图片版 PPTX** | `--pptx-image` | 图形复杂、赶时间、只要视觉一致 | 整页图片，完全不可编辑 |
| **PNG 逐页图** | `--png` | 做长图、发朋友圈、导入剪映当视频素材 | 每页一张图 |

一份材料通常交付两件：**`index.html`（自己讲）+ `<名字>.pdf`（发人）**。
需要别人改稿时再加 `--pptx`。

```bash
PY="C:/Users/admin/.workbuddy/binaries/python/envs/default/Scripts/python.exe"

# 一份命令出全套
"$PY" scripts/deck_export.py ./deck/index.html --pdf --pptx --png
```

产物落在 `index.html` 同目录：

```
deck/
├── index.html
├── deck.pdf            ← 或 <目录名>.pdf
├── deck.pptx
└── png/slide-01.png ...
```

---

## 二、PPTX 的两种模式有什么差别

`--pptx` 的做法是：**先把文字隐藏、截一张高清底图，再把每块文字还原成原生文本框叠上去**。

所以：
- ✅ 文字能改、能换字体、能调字号；讲稿进了备注栏
- ⚠️ 背景是图，改不了颜色和装饰；渐变/网格/斜切都在图里
- ⚠️ `<b>` 里的部分加粗、`<span class="accent">` 的局部变色会合并成整段一种样式（因为一段文字只导出一个文本框）

要改配色 → 改 HTML 的 `data-theme` 重新导出，不要在 PPTX 里改。

---

## 三、环境准备

```bash
# 首次使用，装一次浏览器内核（约 1 分钟）
"C:/Users/admin/.workbuddy/binaries/python/envs/default/Scripts/python.exe" -m playwright install chromium
```

依赖：`playwright`、`python-pptx`、`pillow`。缺失时装到隔离环境，**不要全局 pip**：

```bash
"C:/Users/admin/.workbuddy/binaries/python/envs/default/Scripts/pip.exe" install playwright python-pptx pillow
```

---

## 四、报错对照表

| 报错 / 现象 | 原因 | 解决 |
|---|---|---|
| `Executable doesn't exist at ...chromium` | 浏览器内核没装 | `python -m playwright install chromium` |
| `ModuleNotFoundError: playwright` | 用了系统的 python | 换上面的绝对路径解释器 |
| PDF 只有 1 页 / 后面全空白 | 打印样式被覆盖了 | 检查是否自己加了 `@page` 或改了 `.slide{position:fixed}` |
| PDF 每页都出现导航条 | 自加元素用了 `position:fixed` | 在 `@media print` 里加 `display:none` |
| PDF 文字变成方块 | 用了系统没有的字体 | 换回系统字体栈，或用 `--pptx-image` |
| PPTX 文字整体偏下十几像素 | 入场动画 `translateY` 没归位 | 确认导出前注入了 `.anim{transform:none}`（脚本已内置） |
| PPTX 某些页没有文本框 | 该页被判定为隐藏 | 脚本已用 `MEASURE_CSS` 处理；若仍出现，检查是否手写了 `opacity:0` 的内联样式 |
| PPTX 背景图模糊 | 截图缩放比 <1 | 脚本已用 `deviceScaleFactor=2`；若仍糊，把画布从 1280 提到 1920 再导出 |
| 导出很慢 | 每页都要等动画 + 截图 | 正常，10 页约 30–60 秒；页多时先删 `.anim` 可提速一倍 |
| 中文变成了英文标点 | 模板被编辑器自动替换 | 关掉编辑器的"智能引号" |
| PNG 边缘有灰边 | 舞台背景色溢出 | 确认 `.deck` 的 `border-radius:0`（脚本已注入） |

---

## 五、尺寸与比例

| 比例 | 画布 | PPTX 页面 | 场景 |
|---|---|---|---|
| `16:9` | 1280×720 | 13.33×7.5 in | 默认，投屏/电脑看 |
| `9:16` | 720×1280 | 7.5×13.33 in | 手机竖屏、短视频 |
| `4:3` | 1024×768 | 13.33×10 in | 老投影仪、教室（很多学校还是 4:3） |
| `16:10` | 1280×800 | 13.33×8.33 in | MacBook / 部分会议室屏 |

改比例不用重排版，版式会按 `--sc` 等比缩放。但**改完必须重新跑 `deck_lint.py`** —— 换比例最容易出现溢出。

---

## 六、画质与体积

| 目标 | 做法 |
|---|---|
| PDF 更小 | 图片先压到 1600px 宽 / JPEG 80；PDF 本身不大（10 页约 300KB） |
| PPTX 更小 | 用 `--pptx-image` 前先把画布降到 1024 宽；或用 `--pdf` 代替 |
| 截图更清晰 | 改画布到 1920×1080（`--ratio 16:9` 后手动改 `--w/--h`），或提高 `device_scale_factor` |
| 动画要保留 | PDF/PPTX 都留不住动画。要动画只能交 `index.html`，或录屏 |

---

## 七、交付检查（导出后必做）

1. **打开 PDF 翻到最后一页** —— 有没有页码错乱、有没有空白页（`.slide` 数量对不上）。
2. **PPTX 打开第 2 页，改一个字试试** —— 能改说明文本框真的在。
3. **PPTX 点"幻灯片放映"看一遍** —— 检查文字有没有超出页面边缘（截图背景不会溢出，但文本框可能）。
4. **手机打开 `index.html`** —— 上下滑能不能翻页，字会不会太小。
