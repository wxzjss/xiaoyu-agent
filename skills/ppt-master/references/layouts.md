# 版式库 · 28 种页面结构

统一约定：每个 `<section class="slide" data-title="...">` 内放 `<div class="inner [布局类]">`，再放内容。
`anim` 类用于入场动画，按 DOM 顺序自动错峰 85ms。页脚用 `.foot`（页码自动填）。

**版式节奏规则**：连续两页不要用同一种布局；每 3–4 页插入一个"呼吸页"（大字陈述 / 金句 / 章节过渡）。

---

## A. 开场类

### A1 封面 · 标准
```html
<section class="slide" data-title="封面">
  <div class="inner layout-cover">
    <div class="kicker anim">2026 Q4 · 经营复盘</div>
    <h1 class="cv-t anim">主标题写在这里<br>第二行补充</h1>
    <p class="cv-s anim">副标题：一句话说清这份材料给谁看、解决什么问题。</p>
    <div class="cv-m anim"><span>汇报人：张三</span><span>2026.10</span><span>部门</span></div>
  </div>
  <div class="notes">开场 30 秒：讲什么、为什么与你有关、能带走什么。</div>
</section>
```

### A2 封面 · 巨型标题（发布会风）
```html
<section class="slide" data-title="封面">
  <div class="inner layout-cover">
    <h1 class="cv-t anim" style="font-size:calc(var(--sc)*112px)">Reprint.</h1>
    <p class="cv-s anim">一个字也不多说。</p>
  </div>
</section>
```
> 标题能压到 5 个字以内就别写 8 个字。

### A3 章节过渡
```html
<section class="slide" data-title="第一部分">
  <div class="inner layout-section">
    <div class="sec-n anim">01</div>
    <h2 class="h1 anim">第一部分的标题</h2>
    <p class="lead anim" style="margin-top:calc(var(--sc)*18px)">一句话预告这一部分讲什么。</p>
  </div>
</section>
```

---

## B. 论点类

### B1 结论先行（第 2 页必放）
```html
<section class="slide" data-title="结论先行">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">结论先行 / Abstract</div></div>
    <div class="grow col center-v">
      <p class="big anim">一句话结论，<span class="accent">48 字以内</span>，让听众在前 30 秒抓住重点。</p>
      <div class="g3 anim">
        <div class="card"><div class="idx">01</div><div class="ct">支撑点一</div><div class="cb">一句话 + 一个数字。</div></div>
        <div class="card"><div class="idx">02</div><div class="ct">支撑点二</div><div class="cb">一句话 + 一个数字。</div></div>
        <div class="card"><div class="idx">03</div><div class="ct">支撑点三</div><div class="cb">一句话 + 一个数字。</div></div>
      </div>
    </div>
  </div>
</section>
```

### B2 大字陈述（呼吸页）
```html
<section class="slide" data-title="核心判断">
  <div class="inner center-v">
    <p class="big anim">一句真正重要的话。<br>不超过两行，<span class="mark">重点可以高亮</span>。</p>
    <p class="small anim" style="margin-top:calc(var(--sc)*26px)">— 补充出处或限定条件</p>
  </div>
</section>
```
> 这种页一页只说一件事，字号至少 48px。

### B3 金句 / 引用
```html
<section class="slide" data-title="引用">
  <div class="inner">
    <div class="quote anim">
      <p class="qt">一句能被记住、可以被直接引用的话。</p>
      <div class="cite">某某 · 2026 年行业报告</div>
    </div>
  </div>
</section>
```

### B4 三要点卡
```html
<section class="slide" data-title="三个要点">
  <div class="inner">
    <div class="head">
      <div class="kicker anim">Key Points</div>
      <h2 class="h2 anim">结论式标题：三件事都指向同一个结论</h2>
    </div>
    <div class="g3 grow">
      <div class="card anim"><div class="idx">01</div><div class="ct">要点名（≤10 字）</div><div class="cb">解释一到两句，带数字。</div></div>
      <div class="card anim"><div class="idx">02</div><div class="ct">要点名（≤10 字）</div><div class="cb">解释一到两句，带数字。</div></div>
      <div class="card anim"><div class="idx">03</div><div class="ct">要点名（≤10 字）</div><div class="cb">解释一到两句，带数字。</div></div>
    </div>
  </div>
</section>
```

### B5 序号步骤（左文右步骤）
```html
<section class="slide" data-title="做法">
  <div class="inner">
    <div class="head"><div class="kicker anim">Approach</div><h2 class="h2 anim">我们做了三件事</h2></div>
    <div class="g21 grow">
      <div class="col center-v">
        <p class="lead anim">左侧解释：为什么是这三件事，它们之间什么关系。80 字以内。</p>
        <div class="rule thick anim"></div>
      </div>
      <div class="steps anim">
        <div class="step"><div><div class="st">第一件事</div><div class="sd">结果 + 数字。</div></div></div>
        <div class="step"><div><div class="st">第二件事</div><div class="sd">结果 + 数字。</div></div></div>
        <div class="step"><div><div class="st">第三件事</div><div class="sd">结果 + 数字。</div></div></div>
      </div>
    </div>
  </div>
</section>
```

---

## C. 数据类

### C1 四指标（KPI 卡）
```html
<section class="slide" data-title="关键数据">
  <div class="inner">
    <div class="head">
      <div class="kicker anim">Metrics</div>
      <h2 class="h2 anim">四个最有信息量的数字</h2>
      <p class="sub anim">每个数字都带参照系：同比 / 目标 / 行业均值。</p>
    </div>
    <div class="g4 grow center-v">
      <div class="card anim"><div class="metric"><div class="n">128<small>%</small></div><div class="l">目标完成率</div><div class="d">去年同期 96%</div></div></div>
      <div class="card anim"><div class="metric"><div class="n">3.4<small>亿</small></div><div class="l">营业收入</div><div class="d">同比 +37%</div></div></div>
      <div class="card anim"><div class="metric"><div class="n">62<small>%</small></div><div class="l">增量来自下沉市场</div><div class="d">客单价为一线 51%</div></div></div>
      <div class="card anim"><div class="metric"><div class="n">11<small>天</small></div><div class="l">平均交付周期</div><div class="d">缩短 40%</div></div></div>
    </div>
    <div class="foot"><span>数据来源：内部经营看板</span><span class="pg"></span></div>
  </div>
</section>
```

### C2 单指标放大（一个数字撑满一页）
```html
<section class="slide" data-title="核心数字">
  <div class="inner center-v center-h">
    <div class="kicker plain anim">2026 Q3 · 关键突破</div>
    <div class="metric anim" style="align-items:center">
      <div class="n" style="font-size:calc(var(--sc)*190px)">37<small>%</small></div>
      <div class="l" style="font-size:calc(var(--sc)*22px)">营收同比增长，行业均值的 3 倍</div>
    </div>
  </div>
</section>
```

### C3 条形对比
```html
<section class="slide" data-title="分渠道表现">
  <div class="inner">
    <div class="head"><div class="kicker anim">Breakdown</div><h2 class="h2 anim">直营贡献七成收入，但增速最慢</h2></div>
    <div class="grow center-v">
      <div class="bars anim">
        <div class="bar-row"><div class="bl">直营</div><div class="bar-track"><div class="bar-fill" style="--p:72%"></div></div><div class="bv">72%</div></div>
        <div class="bar-row"><div class="bl">经销商</div><div class="bar-track"><div class="bar-fill" style="--p:19%"></div></div><div class="bv">19%</div></div>
        <div class="bar-row"><div class="bl">线上</div><div class="bar-track"><div class="bar-fill" style="--p:9%"></div></div><div class="bv">9%</div></div>
      </div>
    </div>
    <div class="foot"><span>口径：2026 年 1–9 月累计收入</span><span class="pg"></span></div>
  </div>
</section>
```

### C4 表格
```html
<section class="slide" data-title="明细">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Detail</div><h2 class="h2 anim">三期对比：Q3 已回到增长轨道</h2></div>
    <table class="tbl anim">
      <thead><tr><th>指标</th><th class="num">Q1</th><th class="num">Q2</th><th class="num">Q3</th><th class="num">环比</th></tr></thead>
      <tbody>
        <tr><td>营业收入（万元）</td><td class="num">8,420</td><td class="num">9,150</td><td class="num">11,300</td><td class="num">+23.5%</td></tr>
        <tr class="hl"><td>毛利率</td><td class="num">31.2%</td><td class="num">33.8%</td><td class="num">36.1%</td><td class="num">+2.3pp</td></tr>
        <tr><td>客户数</td><td class="num">1,204</td><td class="num">1,288</td><td class="num">1,470</td><td class="num">+14.1%</td></tr>
      </tbody>
    </table>
    <div class="foot"><span>表格不超过 6 行 5 列；重点行用 class="hl"</span><span class="pg"></span></div>
  </div>
</section>
```

### C5 折线趋势（SVG 手绘，随主题变色）
```html
<section class="slide" data-title="趋势">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Trend</div><h2 class="h2 anim">连续五个季度上行，Q3 加速</h2></div>
    <div class="grow anim" style="display:flex;align-items:center">
      <svg viewBox="0 0 900 300" style="width:100%;height:auto;overflow:visible">
        <line x1="0" y1="250" x2="900" y2="250" stroke="var(--line)" stroke-width="2"/>
        <polyline points="40,210 220,180 400,150 580,90 760,42"
                  fill="none" stroke="var(--accent)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
        <g fill="var(--accent)">
          <circle cx="40" cy="210" r="7"/><circle cx="220" cy="180" r="7"/>
          <circle cx="400" cy="150" r="7"/><circle cx="580" cy="90" r="7"/><circle cx="760" cy="42" r="9"/>
        </g>
        <g fill="var(--ink-3)" font-size="18" font-family="var(--font-n)" text-anchor="middle">
          <text x="40" y="285">Q3'25</text><text x="220" y="285">Q4'25</text>
          <text x="400" y="285">Q1'26</text><text x="580" y="285">Q2'26</text><text x="760" y="285">Q3'26</text>
        </g>
        <text x="760" y="20" fill="var(--accent)" font-size="22" font-weight="700" text-anchor="middle">11.3</text>
      </svg>
    </div>
    <div class="foot"><span>单位：百万元 · 数据来源：财务月报</span><span class="pg"></span></div>
  </div>
</section>
```

### C6 占比环
```html
<section class="slide" data-title="构成">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Composition</div><h2 class="h2 anim">收入构成：三条腿，最短的那条在变长</h2></div>
    <div class="g12 grow center-v">
      <svg viewBox="0 0 200 200" style="width:100%;max-width:calc(var(--sc)*320px)">
        <circle cx="100" cy="100" r="72" fill="none" stroke="var(--line)" stroke-width="26"/>
        <circle cx="100" cy="100" r="72" fill="none" stroke="var(--accent)" stroke-width="26"
                stroke-dasharray="452 452" stroke-dashoffset="126" transform="rotate(-90 100 100)" stroke-linecap="butt"/>
        <text x="100" y="94" text-anchor="middle" font-size="34" font-weight="700" fill="var(--ink)" font-family="var(--font-n)">72%</text>
        <text x="100" y="120" text-anchor="middle" font-size="14" fill="var(--ink-3)">直营收入</text>
      </svg>
      <div class="col">
        <div class="row gap"><div style="width:calc(var(--sc)*12px);height:calc(var(--sc)*12px);background:var(--accent);border-radius:2px"></div><p class="body">直营 72% · 同比 +8pp</p></div>
        <div class="row gap"><div style="width:calc(var(--sc)*12px);height:calc(var(--sc)*12px);background:var(--line);border-radius:2px"></div><p class="body">经销商 19% · 同比 −5pp</p></div>
        <div class="row gap"><div style="width:calc(var(--sc)*12px);height:calc(var(--sc)*12px);background:var(--ink-3);border-radius:2px"></div><p class="body">线上 9% · 同比 −3pp</p></div>
      </div>
    </div>
  </div>
</section>
```

---

## D. 结构类

### D1 左文右图
```html
<section class="slide" data-title="方案">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Solution</div><h2 class="h2 anim">一句结论式标题</h2></div>
    <div class="g21 grow">
      <div class="col center-v">
        <p class="lead anim">解释性文字 60–90 字。</p>
        <ul class="bullets anim"><li><b>要点</b>：说明</li><li><b>要点</b>：说明</li></ul>
      </div>
      <div class="imgbox anim"><img src="./img/xxx.png" alt="说明"></div>
    </div>
  </div>
</section>
```

### D2 上下图文（图占 60% 高度）
```html
<section class="slide" data-title="示意">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Overview</div><h2 class="h2 anim">标题</h2></div>
    <div class="imgbox grow anim"><img src="./img/xxx.png" alt=""></div>
    <div class="foot"><span>图注：一句话说明这张图要看什么</span><span class="pg"></span></div>
  </div>
</section>
```

### D3 三栏对比（同维度并列）
```html
<section class="slide" data-title="三种方案">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Options</div><h2 class="h2 anim">三个方案对比，推荐 B</h2></div>
    <div class="g3 grow">
      <div class="card anim"><div class="idx">方案 A</div><div class="ct">保守</div><div class="cb">成本低、周期长，18 个月见效。</div></div>
      <div class="card tint anim"><div class="idx">方案 B · 推荐</div><div class="ct">平衡</div><div class="cb">投入中等，9 个月见效，风险可控。</div></div>
      <div class="card anim"><div class="idx">方案 C</div><div class="ct">激进</div><div class="cb">投入大，5 个月见效，组织压力高。</div></div>
    </div>
  </div>
</section>
```

### D4 VS 对比
```html
<section class="slide" data-title="对比">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Comparison</div><h2 class="h2 anim">旧方案 vs 新方案</h2></div>
    <div class="grow center-v">
      <div class="vs anim">
        <div class="side"><div class="sh">过去</div><h3 class="h3">旧做法</h3>
          <ul class="bullets"><li>痛点一</li><li>痛点二</li><li>痛点三</li></ul></div>
        <div class="mid">VS</div>
        <div class="side win"><div class="sh">现在</div><h3 class="h3">新做法</h3>
          <ul class="bullets"><li>收益一</li><li>收益二</li><li>收益三</li></ul></div>
      </div>
    </div>
  </div>
</section>
```

### D5 2×2 矩阵
```html
<section class="slide" data-title="定位">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Positioning</div><h2 class="h2 anim">我们在"高频×高价值"象限，暂无对手</h2></div>
    <div class="grow anim" style="display:grid;grid-template-columns:1fr 1fr;grid-template-rows:1fr 1fr;gap:calc(var(--sc)*16px)">
      <div class="card"><div class="ct">低频 · 高价值</div><div class="cb">定制项目型</div></div>
      <div class="card tint"><div class="ct">高频 · 高价值 ★</div><div class="cb">我们在这里</div></div>
      <div class="card"><div class="ct">低频 · 低价值</div><div class="cb">已被替代</div></div>
      <div class="card"><div class="ct">高频 · 低价值</div><div class="cb">价格战红海</div></div>
    </div>
  </div>
</section>
```

---

## E. 流程类

### E1 时间线（4 段最佳）
```html
<section class="slide" data-title="路线图">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Roadmap</div><h2 class="h2 anim">分四个阶段推进</h2></div>
    <div class="grow center-v">
      <div class="timeline anim">
        <div class="tl-item"><div class="ty">Q4</div><div class="tt">启动</div><div class="td">方案评审与资源到位</div></div>
        <div class="tl-item"><div class="ty">Q1</div><div class="tt">试点</div><div class="td">单点跑通最小闭环</div></div>
        <div class="tl-item"><div class="ty">Q2</div><div class="tt">推广</div><div class="td">复制到 3 个区域</div></div>
        <div class="tl-item"><div class="ty">Q3</div><div class="tt">规模化</div><div class="td">全量上线并入考核</div></div>
      </div>
    </div>
  </div>
</section>
```

### E2 横向流程（带箭头）
```html
<section class="slide" data-title="流程">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Process</div><h2 class="h2 anim">从线索到交付，五个环节</h2></div>
    <div class="grow center-v">
      <div class="row anim" style="align-items:stretch">
        <div class="card" style="flex:1"><div class="idx">01</div><div class="ct">获客</div></div>
        <div style="display:flex;align-items:center;color:var(--accent);font-size:calc(var(--sc)*24px)">→</div>
        <div class="card" style="flex:1"><div class="idx">02</div><div class="ct">评估</div></div>
        <div style="display:flex;align-items:center;color:var(--accent);font-size:calc(var(--sc)*24px)">→</div>
        <div class="card" style="flex:1"><div class="idx">03</div><div class="ct">方案</div></div>
        <div style="display:flex;align-items:center;color:var(--accent);font-size:calc(var(--sc)*24px)">→</div>
        <div class="card" style="flex:1"><div class="idx">04</div><div class="ct">交付</div></div>
        <div style="display:flex;align-items:center;color:var(--accent);font-size:calc(var(--sc)*24px)">→</div>
        <div class="card tint" style="flex:1"><div class="idx">05</div><div class="ct">续约</div></div>
      </div>
    </div>
  </div>
</section>
```

### E3 漏斗
```html
<section class="slide" data-title="转化">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Funnel</div><h2 class="h2 anim">线索到成交转化 8.2%，卡在评估环节</h2></div>
    <div class="grow col center-v">
      <div class="anim" style="display:flex;flex-direction:column;gap:calc(var(--sc)*10px);align-items:center">
        <div style="width:92%;background:var(--accent);color:var(--accent-ink);padding:calc(var(--sc)*14px);text-align:center;font-weight:650">线索 12,400</div>
        <div style="width:68%;background:var(--accent);opacity:.82;color:var(--accent-ink);padding:calc(var(--sc)*14px);text-align:center;font-weight:650">有效沟通 5,200</div>
        <div style="width:44%;background:var(--accent);opacity:.66;color:var(--accent-ink);padding:calc(var(--sc)*14px);text-align:center;font-weight:650">方案评估 1,860</div>
        <div style="width:22%;background:var(--accent);opacity:.5;color:var(--accent-ink);padding:calc(var(--sc)*14px);text-align:center;font-weight:650">成交 1,020</div>
      </div>
    </div>
  </div>
</section>
```

### E4 循环（飞轮）
```html
<section class="slide" data-title="飞轮">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Flywheel</div><h2 class="h2 anim">越用越准，越准越多人用</h2></div>
    <div class="grow anim" style="display:flex;align-items:center;justify-content:center;gap:calc(var(--sc)*20px)">
      <div class="card" style="flex:1;text-align:center"><div class="ct">更多数据</div></div>
      <div style="color:var(--accent);font-size:calc(var(--sc)*26px)">→</div>
      <div class="card" style="flex:1;text-align:center"><div class="ct">模型更准</div></div>
      <div style="color:var(--accent);font-size:calc(var(--sc)*26px)">→</div>
      <div class="card" style="flex:1;text-align:center"><div class="ct">体验更好</div></div>
      <div style="color:var(--accent);font-size:calc(var(--sc)*26px)">→</div>
      <div class="card tint" style="flex:1;text-align:center"><div class="ct">更多用户</div></div>
    </div>
  </div>
</section>
```

---

## F. 组织类

### F1 团队
```html
<section class="slide" data-title="团队">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Team</div><h2 class="h2 anim">四个人，加起来做过 30 个项目</h2></div>
    <div class="g4 grow">
      <div class="card anim"><div class="ct">张三</div><div class="cb">创始人 / 产品</div><div class="small">前 XX 产品负责人，10 年</div></div>
      <div class="card anim"><div class="ct">李四</div><div class="cb">技术</div><div class="small">前 XX 架构师，8 年</div></div>
      <div class="card anim"><div class="ct">王五</div><div class="cb">增长</div><div class="small">从 0 到 100 万用户</div></div>
      <div class="card anim"><div class="ct">赵六</div><div class="cb">交付</div><div class="small">服务过 40+ 客户</div></div>
    </div>
  </div>
</section>
```

### F2 客户 / 背书墙
```html
<section class="slide" data-title="客户">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Customers</div><h2 class="h2 anim">已服务 40 家企业，续约率 92%</h2></div>
    <div class="grow" style="display:grid;grid-template-columns:repeat(5,1fr);gap:calc(var(--sc)*16px);align-content:center">
      <div class="card anim center-h" style="justify-content:center;align-items:center"><span class="small">客户 LOGO</span></div>
      <!-- 重复 10 个格子 -->
    </div>
  </div>
</section>
```
> 没有真实 logo 就放文字名称，别从网上下载 logo 图片。

### F3 架构 / 生态图
```html
<section class="slide" data-title="架构">
  <div class="inner">
    <div class="head tight"><div class="kicker anim">Architecture</div><h2 class="h2 anim">三层结构，数据层是壁垒</h2></div>
    <div class="grow col center-v anim" style="gap:calc(var(--sc)*14px)">
      <div class="card" style="text-align:center"><div class="ct">应用层：学员端 / 教练端 / 管理端</div></div>
      <div style="text-align:center;color:var(--accent);font-size:calc(var(--sc)*20px)">↕</div>
      <div class="card tint" style="text-align:center"><div class="ct">能力层：排课 / 考核 / 结算 / 报表</div></div>
      <div style="text-align:center;color:var(--accent);font-size:calc(var(--sc)*20px)">↕</div>
      <div class="card" style="text-align:center"><div class="ct">数据层：飞手档案 / 飞行时长 / 就业匹配</div></div>
    </div>
  </div>
</section>
```

---

## G. 收尾类

### G1 行动号召
```html
<section class="slide" data-title="下一步">
  <div class="inner center-v">
    <div class="kicker anim">Next Step</div>
    <h2 class="h1 anim">请批准 Q4 的 120 万预算</h2>
    <ul class="bullets lg anim" style="margin-top:calc(var(--sc)*26px)">
      <li>11 月 15 日前完成立项与采购</li>
      <li>11 月底前完成首批 3 个区域培训</li>
      <li>需要 HR 支持 2 名兼职讲师</li>
    </ul>
  </div>
</section>
```
> 最后一页最忌讳只写"谢谢"。一定要落到"谁、什么时候、做什么"。

### G2 谢谢 / Q&A
```html
<section class="slide" data-title="谢谢">
  <div class="inner layout-end">
    <div class="kicker plain anim">Thanks</div>
    <h1 class="h1 anim">谢谢</h1>
    <p class="lead anim">欢迎提问与讨论</p>
    <div class="tags anim"><span class="tag solid">下一步：11 月立项</span><span class="tag">张三</span><span class="tag">zhangsan@example.com</span></div>
  </div>
</section>
```

---

## 版式速查

| 想表达 | 用哪个 |
|---|---|
| 我要下结论 | B1 结论先行 / B2 大字陈述 |
| 我有四个数字 | C1 四指标 / C2 单指标放大 |
| 我要比大小 | C3 条形 |
| 我要看趋势 | C5 折线 |
| 我要看构成 | C6 占比环 |
| 我要严谨明细 | C4 表格 |
| 我要讲结构 | D3 三栏 / D5 矩阵 / F3 架构 |
| 我要讲新旧差异 | D4 VS |
| 我要讲时间 | E1 时间线 |
| 我要讲步骤 | E2 流程 / B5 步骤 |
| 我要讲转化 | E3 漏斗 |
| 我要讲循环 | E4 飞轮 |
| 该喘口气了 | B2 / B3 / A3 |
| 要资源、要决策 | G1 行动号召 |
