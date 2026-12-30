#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ppt-master · init_deck.py
生成一份可直接双击打开的单文件 HTML 演示骨架（12 套主题内联，零外部依赖）。

用法：
    python init_deck.py --out ./deck --title "2026 Q3 经营复盘" --style deep-tech --ratio 16:9 --pages 9
    python init_deck.py --out ./deck --title "新品发布" --style jobs-keynote --ratio 9:16

产物：<out>/index.html
"""

import argparse
import sys
from datetime import date
from pathlib import Path
from textwrap import indent

SKILL_DIR = Path(__file__).resolve().parent.parent
TPL_PATH = SKILL_DIR / "assets" / "deck-template.html"
THEMES_PATH = SKILL_DIR / "assets" / "themes.css"

RATIOS = {"16:9": (1280, 720), "9:16": (720, 1280), "4:3": (1024, 768), "16:10": (1280, 800)}

STYLES = {
    "swiss-minimal": "瑞士极简",
    "deep-tech": "深空科技",
    "jobs-keynote": "乔布斯黑",
    "consulting-navy": "麦肯锡深蓝",
    "nordic-calm": "北欧雾灰",
    "warm-editorial": "暖调杂志",
    "data-mono": "数据黑白",
    "vibrant-pop": "活力渐变",
    "eco-green": "生态绿",
    "academic-blue": "学术蓝",
    "ink-brush": "东方墨",
    "mecha-orange": "机甲橙黑",
}


def esc(s: str) -> str:
    return (s or "").replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


# ---------------------------------------------------------------- 页面模板

def s_cover(o):
    return f'''<section class="slide" data-title="封面">
  <div class="inner layout-cover">
    <div class="kicker anim">{esc(o.eyebrow)}</div>
    <h1 class="cv-t anim">{esc(o.title)}</h1>
    <p class="cv-s anim">{esc(o.subtitle)}</p>
    <div class="cv-m anim"><span>{esc(o.author)}</span><span>{esc(o.date)}</span><span>{esc(o.org)}</span></div>
  </div>
  <div class="notes">开场 30 秒：说清三件事——今天讲什么、为什么与你有关、听完能带走什么。</div>
</section>'''


def s_statement(o):
    return '''<section class="slide" data-title="结论先行">
  <div class="inner">
    <div class="head tight">
      <div class="kicker anim">结论先行 / Abstract</div>
    </div>
    <div class="grow col center-v">
      <p class="big anim">把最重要的那句话放在这里，<span class="accent">48 字以内</span>——听众在前 30 秒就该知道你的结论。</p>
      <div class="g3 anim">
        <div class="card"><div class="idx">01</div><div class="ct">支撑点一</div><div class="cb">一句话说明它为什么成立，带一个数字。</div></div>
        <div class="card"><div class="idx">02</div><div class="ct">支撑点二</div><div class="cb">一句话说明它为什么成立，带一个数字。</div></div>
        <div class="card"><div class="idx">03</div><div class="ct">支撑点三</div><div class="cb">一句话说明它为什么成立，带一个数字。</div></div>
      </div>
    </div>
    <div class="foot"><span>把这一页当成整份材料的"电梯陈述"</span><span class="pg">02</span></div>
  </div>
  <div class="notes">这一页是全篇的锚。讲完停两秒，让对方消化。</div>
</section>'''


def s_metrics(o):
    return '''<section class="slide" data-title="关键数据">
  <div class="inner">
    <div class="head">
      <div class="kicker anim">关键数据 / Metrics</div>
      <h2 class="h2 anim">四个最有信息量的数字</h2>
      <p class="sub anim">每个数字都要带参照系：同比、目标值、或行业均值。孤立数字没有意义。</p>
    </div>
    <div class="g4 grow center-v">
      <div class="card anim"><div class="metric"><div class="n">128<small>%</small></div><div class="l">目标完成率</div><div class="d">去年同期 96%</div></div></div>
      <div class="card anim"><div class="metric"><div class="n">3.4<small>亿</small></div><div class="l">营业收入</div><div class="d">同比增长 37%</div></div></div>
      <div class="card anim"><div class="metric"><div class="n">62<small>%</small></div><div class="l">增量客户来自下沉市场</div><div class="d">客单价为一线 51%</div></div></div>
      <div class="card anim"><div class="metric"><div class="n">11<small>天</small></div><div class="l">平均交付周期</div><div class="d">缩短 40%</div></div></div>
    </div>
    <div class="foot"><span>数据来源：内部经营看板 · 统计口径见备注</span><span class="pg">03</span></div>
  </div>
  <div class="notes">只讲最关键的 1–2 个数字，其余让听众自己看。</div>
</section>'''


def s_points(o):
    return '''<section class="slide" data-title="核心做法">
  <div class="inner">
    <div class="head">
      <div class="kicker anim">核心做法 / Approach</div>
      <h2 class="h2 anim">我们做了三件事</h2>
    </div>
    <div class="g21 grow">
      <div class="col center-v">
        <p class="lead anim">左侧解释：为什么是这三件事。</p>
        <div class="rule thick anim"></div>
        <p class="small anim">细节写进讲稿备注。</p>
      </div>
      <div class="steps anim">
        <div class="step"><div><div class="st">第一件事</div><div class="sd">结果 + 数字。</div></div></div>
        <div class="step"><div><div class="st">第二件事</div><div class="sd">结果 + 数字。</div></div></div>
        <div class="step"><div><div class="st">第三件事</div><div class="sd">结果 + 数字。</div></div></div>
      </div>
    </div>
    <div class="foot"><span>章节 · 核心做法</span><span class="pg">04</span></div>
  </div>
  <div class="notes"></div>
</section>'''


def s_compare(o):
    return '''<section class="slide" data-title="方案对比">
  <div class="inner">
    <div class="head">
      <div class="kicker anim">对比 / Comparison</div>
      <h2 class="h2 anim">旧方案 vs 新方案</h2>
    </div>
    <div class="grow center-v">
      <div class="vs anim">
        <div class="side">
          <div class="sh">过去</div>
          <h3 class="h3">旧做法</h3>
          <ul class="bullets">
            <li>痛点一，带具体表现</li>
            <li>痛点二，带具体表现</li>
            <li>痛点三，带具体代价</li>
          </ul>
        </div>
        <div class="mid">VS</div>
        <div class="side win">
          <div class="sh">现在</div>
          <h3 class="h3">新做法</h3>
          <ul class="bullets">
            <li>改进一，带量化收益</li>
            <li>改进二，带量化收益</li>
            <li>改进三，带量化收益</li>
          </ul>
        </div>
      </div>
    </div>
    <div class="foot"><span>对比页只放同维度指标，避免"苹果比橘子"</span><span class="pg">05</span></div>
  </div>
  <div class="notes"></div>
</section>'''


def s_timeline(o):
    return '''<section class="slide" data-title="推进节奏">
  <div class="inner">
    <div class="head">
      <div class="kicker anim">路线图 / Roadmap</div>
      <h2 class="h2 anim">分四个阶段推进</h2>
    </div>
    <div class="grow center-v">
      <div class="timeline anim">
        <div class="tl-item"><div class="ty">Q4</div><div class="tt">启动</div><div class="td">完成方案评审与资源到位</div></div>
        <div class="tl-item"><div class="ty">Q1</div><div class="tt">试点</div><div class="td">单点验证，跑通最小闭环</div></div>
        <div class="tl-item"><div class="ty">Q2</div><div class="tt">推广</div><div class="td">复制到 3 个区域，建立 SOP</div></div>
        <div class="tl-item"><div class="ty">Q3</div><div class="tt">规模化</div><div class="td">全量上线，指标纳入考核</div></div>
      </div>
    </div>
    <div class="foot"><span>每个阶段写清"交付物"，不写"推进中"</span><span class="pg">06</span></div>
  </div>
  <div class="notes"></div>
</section>'''


def s_quote(o):
    return '''<section class="slide" data-title="金句">
  <div class="inner">
    <div class="quote anim">
      <p class="qt">一句能被记住的话，胜过五页解释。这句话应该可以直接被引用。</p>
      <div class="cite">—— 某某，2026</div>
    </div>
  </div>
  <div class="notes">念完停 3 秒再翻页。留白本身就是内容。</div>
</section>'''


def s_end(o):
    return f'''<section class="slide" data-title="结尾">
  <div class="inner layout-end">
    <div class="kicker plain anim">Thanks</div>
    <h1 class="h1 anim">谢谢</h1>
    <p class="lead anim">欢迎提问与讨论</p>
    <div class="tags anim"><span class="tag solid">下一步</span><span class="tag">{esc(o.author)}</span><span class="tag">{esc(o.contact)}</span></div>
  </div>
  <div class="notes">最后一句一定要落到"下一步行动"：谁、在什么时间、做什么。</div>
</section>'''


# ================================================================
# 课件场景（teaching deck）
# 课件与汇报的结构完全不同：汇报是"结论先行"，课件是"学习路径"。
# 三条课件专属规则体现在骨架里：
#   1. 先给目标（学完能做什么），再给地图（要走哪几段），学员才知道自己在哪
#   2. 一页只讲一个知识点，概念页必须配"类比"和"反例"
#   3. 每 8-10 分钟插一个互动（练习/提问），模块之间有明确过渡页
# ================================================================

def t_cover(o):
    return f'''<section class="slide" data-title="课程封面">
      <div class="inner layout-cover">
        <div class="kicker anim">{esc(o.eyebrow)}</div>
        <h1 class="cv-t anim">{esc(o.title)}</h1>
        <p class="cv-s anim">{esc(o.subtitle)}</p>
        <div class="cv-m anim"><span>讲师 {esc(o.author)}</span><span>{esc(o.duration)}</span><span>{esc(o.audience)}</span></div>
      </div>
      <div class="notes">开场 3 分钟：自我介绍 30 秒 → 抛一个问题把学员拉进来 → 说明这节课能解决他的什么麻烦。不要念目录。</div>
    </section>'''


def t_objectives(o):
    return '''<section class="slide" data-title="学习目标">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">学习目标 / Objectives</div>
          <h2 class="h2 anim">学完这节课，你能做到三件事</h2>
          <p class="sub anim">目标要写成"能做什么"，不写"了解什么"——行为动词才可验收。</p>
        </div>
        <div class="g3 grow center-v">
          <div class="card anim"><div class="idx">01</div><div class="ct">能说清</div><div class="cb">用自己的话讲明白这个流程有几个环节</div></div>
          <div class="card anim"><div class="idx">02</div><div class="ct">能做到</div><div class="cb">独立完成一次完整操作，不依赖提示</div></div>
          <div class="card anim"><div class="idx">03</div><div class="ct">能避开</div><div class="cb">识别三个最常见的错误并知道怎么改</div></div>
        </div>
        <div class="foot"><span>每个目标后面都要有对应的小结与练习来验证</span><span class="pg">02</span></div>
      </div>
      <div class="notes">讲目标时用"你"而不是"大家"。念完问一句："这三件里，哪一件对你最急？"</div>
    </section>'''


def t_map(o):
    return '''<section class="slide" data-title="课程地图">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">课程地图 / Agenda</div>
          <h2 class="h2 anim">今天走三段路</h2>
        </div>
        <div class="grow center-v">
          <div class="timeline anim">
            <div class="tl-item"><div class="ty">15 分钟</div><div class="tt">搞懂</div><div class="td">规则与流程，先破除误解</div></div>
            <div class="tl-item"><div class="ty">20 分钟</div><div class="tt">学会</div><div class="td">分环节拆解，配真实案例</div></div>
            <div class="tl-item"><div class="ty">10 分钟</div><div class="tt">用上</div><div class="td">练习 + 常见错误纠正</div></div>
          </div>
        </div>
        <div class="foot"><span>时间写在上面，让学员有预期，也方便你控场</span><span class="pg">03</span></div>
      </div>
      <div class="notes">地图只讲 40 秒。重点说"第三段要动手，别走神"。</div>
    </section>'''


def t_module(o):
    return '''<section class="slide" data-title="模块过渡">
      <div class="inner col center-v center-h">
        <div class="kicker plain anim">第一部分</div>
        <p class="big anim">先破除<span class="accent">一个误解</span></p>
        <p class="lead anim">很多人卡住，不是因为难，是因为一开始就理解错了</p>
      </div>
      <div class="notes">过渡页停 2 秒，语速放慢。这里是把学员注意力重新抓回来的位置。</div>
    </section>'''


def t_concept(o):
    return '''<section class="slide" data-title="核心概念">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">概念 / Concept</div>
          <h2 class="h2 anim">一页只讲一个概念</h2>
        </div>
        <div class="g21 grow">
          <div class="col center-v">
            <p class="lead anim">用一句大白话把它说清楚，再配一个生活里的类比。</p>
            <div class="rule thick anim"></div>
            <p class="small anim">反例放在右边第二栏：什么不算。边界比定义更重要。</p>
          </div>
          <div class="steps anim">
            <div class="step"><div><div class="st">它是什么</div><div class="sd">一句话定义，不超过 30 字</div></div></div>
            <div class="step"><div><div class="st">像什么</div><div class="sd">一个学员熟悉的生活类比</div></div></div>
            <div class="step"><div><div class="st">什么不算</div><div class="sd">最容易混淆的那个情况</div></div></div>
          </div>
        </div>
        <div class="foot"><span>概念页不要超过 60 字，细节全部进备注</span><span class="pg">05</span></div>
      </div>
      <div class="notes">讲概念时先问"你们觉得是什么"，再给定义。学员先说过一遍，记得更牢。</div>
    </section>'''


def t_case(o):
    return '''<section class="slide" data-title="真实案例">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">案例 / Case</div>
          <h2 class="h2 anim">一个真人真事</h2>
          <p class="sub anim">案例要具体到"姓什么、原来做什么、卡在哪、后来怎样"，抽象案例等于没讲。</p>
        </div>
        <div class="g3 grow center-v">
          <div class="card anim"><div class="idx">01</div><div class="ct">背景</div><div class="cb">他是谁，什么基础，为什么来学</div></div>
          <div class="card anim"><div class="idx">02</div><div class="ct">卡点</div><div class="cb">第一次失败在哪，具体到动作</div></div>
          <div class="card anim"><div class="idx">03</div><div class="ct">结果</div><div class="cb">改了什么，现在什么状态，带数字</div></div>
        </div>
        <div class="foot"><span>案例的作用是"他能做到，你也能"</span><span class="pg">06</span></div>
      </div>
      <div class="notes">案例讲完停 3 秒，让学员消化。不要急着说"所以我们方法论是……"。</div>
    </section>'''


def t_steps(o):
    return '''<section class="slide" data-title="操作步骤">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">流程 / Steps</div>
          <h2 class="h2 anim">拆成五步，照着做</h2>
        </div>
        <div class="g21 grow">
          <div class="col center-v">
            <p class="lead anim">每一步都要能回答：做什么、做到什么算完成。</p>
            <div class="rule thick anim"></div>
            <p class="small anim">步骤之间不要有"然后""接着"这种没有信息量的过渡。</p>
          </div>
          <div class="steps anim">
            <div class="step"><div><div class="st">第一步：准备</div><div class="sd">要带什么、要确认什么</div></div></div>
            <div class="step"><div><div class="st">第二步：执行</div><div class="sd">关键动作 + 验收标准</div></div></div>
            <div class="step"><div><div class="st">第三步：检查</div><div class="sd">三个检查点，逐条过</div></div></div>
          </div>
        </div>
        <div class="foot"><span>课件里的步骤，页数可以多，一页三步正好</span><span class="pg">07</span></div>
      </div>
      <div class="notes">讲到这一步时让学员跟着做一遍，不要只讲不练。</div>
    </section>'''


def t_mistakes(o):
    return '''<section class="slide" data-title="常见错误">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">避坑 / Pitfalls</div>
          <h2 class="h2 anim">三个最常见的错误</h2>
        </div>
        <div class="g3 grow center-v">
          <div class="card anim"><div class="idx">01</div><div class="ct">错法</div><div class="cb">具体表现 + 后果，正确做法写进备注</div></div>
          <div class="card anim"><div class="idx">02</div><div class="ct">错法</div><div class="cb">具体表现 + 后果，正确做法写进备注</div></div>
          <div class="card anim"><div class="idx">03</div><div class="ct">错法</div><div class="cb">具体表现 + 后果，正确做法写进备注</div></div>
        </div>
        <div class="foot"><span>只说错法，正确做法让学员先猜——这比直接给答案有效</span><span class="pg">08</span></div>
      </div>
      <div class="notes">每讲一个错法，先问"有没有人踩过这个坑"，举手的会明显多。</div>
    </section>'''


def t_exercise(o):
    return '''<section class="slide" data-title="练习">
      <div class="inner col center-v center-h">
        <div class="kicker plain anim">练习 / Practice</div>
        <p class="big anim">现在<span class="accent">轮到你</span></p>
        <p class="lead anim">按刚才的三步，把你的情况填进模板，写完举手</p>
        <div class="tags anim"><span class="tag solid">5 分钟</span><span class="tag">做完互相看一眼</span></div>
      </div>
      <div class="notes">练习页一定要给时间上限和交付物，否则学员会一直不做。倒计时可以投在屏幕上。</div>
    </section>'''


def t_recap(o):
    return '''<section class="slide" data-title="小结">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">小结 / Recap</div>
          <h2 class="h2 anim">记住这三句就够了</h2>
        </div>
        <div class="g3 grow center-v">
          <div class="card anim"><div class="idx">01</div><div class="ct">记忆点一</div><div class="cb">一句能背下来的话，不超过 20 字</div></div>
          <div class="card anim"><div class="idx">02</div><div class="ct">记忆点二</div><div class="cb">一句能背下来的话，不超过 20 字</div></div>
          <div class="card anim"><div class="idx">03</div><div class="ct">记忆点三</div><div class="cb">一句能背下来的话，不超过 20 字</div></div>
        </div>
        <div class="foot"><span>小结必须能对上开头的学习目标，逐条回应</span><span class="pg">10</span></div>
      </div>
      <div class="notes">小结让学员说，不要自己说。问："谁能用一句话总结？"</div>
    </section>'''


def t_action(o):
    return '''<section class="slide" data-title="课后行动">
      <div class="inner">
        <div class="head">
          <div class="kicker anim">课后 / Action</div>
          <h2 class="h2 anim">今晚就能做的三件事</h2>
        </div>
        <div class="grow center-v">
          <div class="steps anim">
            <div class="step"><div><div class="st">十分钟能做完的</div><div class="sd">降低启动成本，先动起来</div></div></div>
            <div class="step"><div><div class="st">明天能验证的</div><div class="sd">有一个明确的结果可以看</div></div></div>
            <div class="step"><div><div class="st">一周能见效的</div><div class="sd">带数字，让学员看到进步</div></div></div>
          </div>
        </div>
        <div class="foot"><span>课后动作要小到"不做会觉得不好意思"</span><span class="pg">11</span></div>
      </div>
      <div class="notes">这三件事要当场确认："今晚做第一件的有几个？举手。"</div>
    </section>'''


def t_qa(o):
    return f'''<section class="slide" data-title="答疑">
      <div class="inner layout-end">
        <div class="kicker plain anim">Q &amp; A</div>
        <h1 class="h1 anim">有问题现在问</h1>
        <p class="lead anim">课后也可以随时找我</p>
        <div class="tags anim"><span class="tag solid">{esc(o.author)}</span><span class="tag">{esc(o.contact)}</span></div>
      </div>
      <div class="notes">留 5 分钟答疑。没人问就先问一个自己准备好的高频问题。</div>
    </section>'''


COURSE_SEQ = [t_cover, t_objectives, t_map, t_module, t_concept, t_case,
              t_steps, t_mistakes, t_exercise, t_recap, t_action, t_qa]
COURSE_FILL = [t_concept, t_steps, t_case, t_mistakes, t_exercise]


def build_course(o):
    """课件按教学顺序出页：目标→地图→模块→概念→案例→步骤→避坑→练习→小结→行动→答疑。
    页数超出时，重复"概念/步骤/案例/避坑/练习"这五类，正好是加知识点的正确位置。"""
    n = max(len(COURSE_SEQ), o.pages)
    pages = list(COURSE_SEQ)
    k = 0
    while len(pages) < n:
        pages.insert(len(pages) - 1, COURSE_FILL[k % len(COURSE_FILL)])
        k += 1
    return "\n\n".join(indent(p(o), "    ") for p in pages[:n])


BUILDERS = [s_cover, s_statement, s_metrics, s_points, s_compare, s_timeline, s_quote, s_end]


def build_slides(o):
    if getattr(o, "scene", "report") == "course":
        return build_course(o)
    n = max(2, o.pages)
    pages = []
    for i in range(n):
        if i == 0:
            pages.append(s_cover(o))
        elif i == n - 1:
            pages.append(s_end(o))
        else:
            idx = 1 + (i - 1) % (len(BUILDERS) - 2)  # 在中间版式里循环
            pages.append(BUILDERS[idx](o))
    return "\n\n".join(indent(p, "    ") for p in pages)


# ---------------------------------------------------------------- 主流程

def main():
    ap = argparse.ArgumentParser(description="生成 PPT Master 演示骨架")
    ap.add_argument("--out", default="./deck", help="输出目录（默认 ./deck）")
    ap.add_argument("--title", default="演示文稿标题", help="封面主标题")
    ap.add_argument("--subtitle", default="副标题：一句话讲清这份材料解决什么问题。", help="封面副标题")
    ap.add_argument("--eyebrow", default="", help="封面上方小标签，默认自动生成")
    ap.add_argument("--author", default="汇报人", help="作者/汇报人")
    ap.add_argument("--org", default="", help="组织/部门")
    ap.add_argument("--contact", default="联系我", help="结尾页联系信息")
    ap.add_argument("--date", default="", help="日期，默认今天")
    ap.add_argument("--style", default="swiss-minimal", help="风格 id：" + ", ".join(STYLES))
    ap.add_argument("--ratio", default="16:9", help="画布比例：" + " / ".join(RATIOS))
    ap.add_argument("--scene", default="report",
                    help="场景：report 汇报/路演/分享（默认） · course 培训课件")
    ap.add_argument("--duration", default="45 分钟", help="课程时长，课件场景用（默认 45 分钟）")
    ap.add_argument("--audience", default="0 基础学员", help="学员画像，课件场景用")
    ap.add_argument("--pages", type=int, default=None,
                    help="页数（汇报默认 8，课件默认 16）")
    ap.add_argument("--force", action="store_true", help="覆盖已存在的 index.html")
    o = ap.parse_args()

    if o.style not in STYLES:
        sys.exit(f"[x] 未知风格: {o.style}\n    可选: {', '.join(STYLES)}")
    if o.ratio not in RATIOS:
        sys.exit(f"[x] 未知比例: {o.ratio}\n    可选: {', '.join(RATIOS)}")
    if not TPL_PATH.exists() or not THEMES_PATH.exists():
        sys.exit(f"[x] 缺少资源文件，请确认技能目录完整: {SKILL_DIR / 'assets'}")

    if o.pages is None:
        o.pages = 16 if o.scene == "course" else 8

    w, h = RATIOS[o.ratio]
    o.date = o.date or date.today().strftime("%Y.%m")
    o.eyebrow = o.eyebrow or f"{o.date} · PRESENTATION"

    out_dir = Path(o.out).expanduser().resolve()
    out_dir.mkdir(parents=True, exist_ok=True)
    index = out_dir / "index.html"
    if index.exists() and not o.force:
        sys.exit(f"[x] {index} 已存在。加 --force 覆盖，或换一个 --out 目录。")

    html = TPL_PATH.read_text(encoding="utf-8")
    themes = THEMES_PATH.read_text(encoding="utf-8")

    html = (html
            .replace("__THEMES__", themes.rstrip())
            .replace("__THEME__", o.style)
            .replace("__RATIO__", o.ratio)
            .replace("__TITLE__", esc(o.title))
            .replace("__W__", str(w))
            .replace("__H__", str(h))
            .replace("__SLIDES__", build_slides(o)))

    index.write_text(html, encoding="utf-8")

    kb = index.stat().st_size / 1024
    print(f"[ok] 已生成 {index}  ({kb:.0f} KB, {o.pages} 页)")
    scene_cn = "培训课件" if o.scene == "course" else "汇报/路演"
    print(f"     场景 {scene_cn} · 风格 {o.style}（{STYLES[o.style]}） · 比例 {o.ratio}（{w}x{h}）")
    if o.scene == "course":
        print(f"     学员 {o.audience} · 时长 {o.duration}")
        print("     课件节奏：每 8-10 分钟一个互动，每页只讲一个知识点，备注写讲解词")
    print(f"     下一步：编辑 index.html 的 <section class=\"slide\"> 内容 → 校验 → 导出")
    print(f"       python scripts/deck_lint.py \"{index}\"")
    print(f"       python scripts/deck_export.py \"{index}\" --pdf")


if __name__ == "__main__":
    main()
