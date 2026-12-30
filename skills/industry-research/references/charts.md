# 数据可视化：要什么图，怎么画由你定

> 本文件不规定你用哪种图、画几张、放在哪。它规定**一张合格的数据图必须做到什么**，并给出几种"渲染最稳"的写法供参考。
> 你自己组合 HTML（原生图表 `figure.ooxml-chart`、`<table class="viz">`、`kpi-table`、`<img>`）即可，脚本会原样保留、只在文档流里补题注位置校验。
> 趋势 / 对比 / 结构占比用 Word 原生图表（协议见 `<plugin_root>/agents/references/chart_html.md`，触发条件见 `html_rules.md` §12，
> 行业报告属主动档）；强弱矩阵、阶段轴、大数字块继续用 `viz` / `kpi-table`。数据图不生图。

## 1. 合格图的五条标准（硬）

1. **题注即结论**：原生图表写在 `<figcaption>图1 受政策驱动，2026 年规模达 233 亿元（亿元）</figcaption>`，`viz` 块写 `<p class="viz-caption">图2 …</p>`。写"图1 市场规模"不合格——读者看题注就该知道结论。
2. **一图一观点**：一张图只证明一件事。想证明两件事就拆两张，或把第二件写进正文。
3. **必须被引用并解读**：正文出现"见图1"并写清"这张图说明了什么/意味着什么"。图不能自己站在那儿。
4. **单位与来源齐备**：单位写题注或表头，来源写图下一行 `<p>资料来源：…</p>`；口径与正文一致。
5. **形态服从数据关系**，且**数据不失真**：图表表格填原始值（不带单位 / 百分号 / 千分位），与正文、测算表一致，不为好看改数、不插值。

## 2. 什么数据配什么图（判断用，不是清单）

| 你要说明的事 | 合适的形态 | 说明 |
|--|--|--|
| 规模随时间增长 | 原生图表 `column`；规模 + 增速用 `column` + 次轴 `line` | 年份做类别，预测年照写 `2026E` |
| 玩家 / 平台之间份额与差距、排名 | 原生图表 `bar`（数值降序） | 差距用长度表达，不用颜色表达 |
| 多维度强弱对比（如 5 个平台 × 4 个维度） | 对比矩阵 + 三档底色（`viz`） | 只标强/中/弱，不堆数字 |
| 品类 / 收入结构占比 | 原生图表 `pie` / `doughnut`；结构随年份变化用 `column` + `stacking:"percent"` | 类别 ≤5，多了改排序 `bar` |
| 行业发展阶段、政策节点 | 阶段时间轴 | 每段一句判断 |
| 一个关键规模 / 增速 / 排名 | 大数字块（kpi） | 3–4 个数字最有效，多于 6 个降级为表 |
| 产业链上下游关系 | 用户提供图原样用；否则**自绘 `data-flowchart`**（上游→中游→下游竖排或左右分层，`html_rules.md` §8-k） | 节点用 `flowChartProcess`、按环节分层、连线标供给方向；节点 ≤12，超过拆图；不生图（生图画产业链必糊） |

**一张深度报告里，形式要混用**：全是同一种图 = 依然是"单调"。规模趋势、格局矩阵、结构占比、阶段轴各来一个，层次自然出来。

## 3. 写法（可参考，也可改造）

原生图表（趋势 / 对比 / 结构；结构、属性白名单、数字写法与诊断码以 `chart_html.md` 为准）：

```html
<figure class="ooxml-chart" data-chart='{"type":"column","colors":["#1F3B63","#C08B3E","#4A6A94","#9DB2CF","#E0C28F","#8C8C8C"]}'>
<figcaption>图1 国内液冷市场两年翻四倍，2027 年达 31.1 亿元（规模：亿元；同比：比例）</figcaption>
<table><thead><tr><th>年份</th><th>规模</th><th data-series-type="line" data-axis="secondary">同比</th></tr></thead>
<tbody><tr><th>2025A</th><td>7.0</td><td></td></tr><tr><th>2026E</th><td>16.2</td><td>1.31</td></tr><tr><th>2027E</th><td>31.1</td><td>0.92</td></tr></tbody></table>
</figure>
<p class="viz-legend">口径：国内 AI 机柜液冷（冷板 + CDU + 管路），不含土建与配电；来源见表 2 测算。</p>
<p>资料来源：本报告测算（模型已有信息，非实时）</p>
```

- 题注只写在 `figcaption`（纯文本，「图N + 结论（单位）」），图上方不再另写 `viz-caption`；
- `colors` 全文同一组 6 色：主色、辅色取 `layout.md` §2 当前配色方案（`meta.palette`），其余用它们的深浅色，第 6 色为对照灰；
- 一图 ≤6 个数据点时写 `"dataLabels": true` 把数值标在图上，不再另附同一数据的查数表；
- 缺测（如首年无同比）留空 `<td></td>`，不写 0、不写「—」。

对比矩阵（三档底色，判断而非数字）：

```html
<p class="viz-caption">图2 头部平台在三个方面领先，价格是二线的唯一突破口</p>
<table class="viz">
<tr><th>平台</th><th>份额</th><th>交付能力</th><th>价格</th><th>客户结构</th></tr>
<tr><td class="v-label">平台 A</td><td class="v-value">22%</td><td class="v-cell-h">强</td><td class="v-cell-l">弱</td><td class="v-cell-m">中</td></tr>
<tr><td class="v-label">平台 B</td><td class="v-value">14%</td><td class="v-cell-m">中</td><td class="v-cell-m">中</td><td class="v-cell-h">强</td></tr>
</table>
```

阶段时间轴（一段一句判断）：

```html
<p class="viz-caption">图4 行业已过政策红利期，2026 年进入产能出清阶段</p>
<table class="viz">
<tr><td class="v-cell-l v-phase">2023 导入期</td><td class="v-cell-m v-phase">2024–25 扩产期</td><td class="v-cell-h v-phase">2026 出清期</td></tr>
<tr><td class="v-note">政策试点，规模 &lt;50 亿元</td><td class="v-note">产能翻倍，价格下行 18%</td><td class="v-note">开工率 78%，尾部退出</td></tr>
</table>
```

大数字块（每节最多一块，3–4 个数字）：

```html
<table class="kpi-table"><tr>
<td><p class="kpi-value">31.1 亿元</p><p class="kpi-label">2027 年市场规模（E）</p></td>
<td><p class="kpi-value">34%</p><p class="kpi-label">2027 年液冷渗透率</p></td>
<td><p class="kpi-value">+92%</p><p class="kpi-label">2027 年同比增速</p></td>
</tr></table>
```

## 4. 禁止

- 题注写名词（"图1 市场规模"）、图没有来源、图没被正文引用。
- 图表数值与正文 / 测算表不一致、为好看改数或补数；用 `▇` 字符拼条形图、用生图画数据图。
- 一张图塞 3 个结论；用颜色表达大小（颜色表达类别/强弱，大小用长度）。
- 饼图切 6 块以上、3D / 阴影 / 渐变 / 图例重复。
- 纯文字段落连续超过 1,200 字没有任何图或表。
