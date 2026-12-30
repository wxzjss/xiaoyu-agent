#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""行业研究报告要素检查（由 build.py 调用）：非持牌口径。

查三组东西：
  A 身份（不能像证券研究报告）：不得出现「证券研究报告」字样、投资评级、目标价、分析师登记编码；
  B 结构（行业报告该有的东西）：执行摘要、风险 / 局限提示、资料来源、免责声明、可视化块数量与引用；
  C 可读性（避免"整页黑字"）：可视化形式不单一、关键数字有强调、单段不过长、标题不是名词标签。

problems 是必须改的；C 组基本都进 warnings，因为它影响观感但不影响事实成立。
"""
import html as htmlmod
import re

CJK = re.compile(r"[\u3400-\u9fff\uf900-\ufaff]")
CARD = re.compile(r'<table\b[^>]*class="[^"]*\babstract-card\b[^"]*"[^>]*>(.*?)</table>', re.S | re.I)
SECTION_COVER = re.compile(r'<section\b[^>]*role="cover"[^>]*>.*?</section>', re.S | re.I)
LEGAL_HEAD = re.compile(r'<p\b[^>]*class="disclaimer-title"', re.I)
PLACEHOLDER = re.compile(r"【待填[^】]*】|_{4,}")
VIZ_TABLE = re.compile(r'<table\b[^>]*class="[^"]*\bviz\b[^"]*"', re.I)
KPI_BLOCK = re.compile(r'<table\b[^>]*class="[^"]*\bkpi-table\b[^"]*"', re.I)
CAPTION = re.compile(r'<p\b[^>]*class="(?:viz-caption|table-caption|figure-caption)"[^>]*>(.*?)</p>', re.S | re.I)
IMG_BLOCK = re.compile(r'<p\b[^>]*class="figure-img"', re.I)

# 标题不得夸大、诱导（同研报口径）
TITLE_BANNED = ("暴涨", "狂飙", "飙涨", "起飞", "炸裂", "爆发式", "史诗级", "千载难逢", "闭眼买",
                "抄底良机", "妖股", "稳赚", "必涨")
BODY_BANNED = ("必涨", "稳赚", "保底", "保本", "翻倍收益", "锁定收益", "无风险收益", "保证不亏",
               "内幕消息", "内幕知情", "庄家", "主力资金", "建议满仓")
STOCK_WORDS = ("买入", "增持", "减持", "卖出", "目标价", "投资评级")
SUMMARY_TITLES = ("执行摘要", "内容摘要", "摘要", "关键发现", "核心发现", "主要结论", "本周观点", "本期观点")


def _text(s):
    return htmlmod.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


def _norm(s):
    return re.sub(r"\s+", "", _text(s))


def _body(doc):
    """封面与免责段落之外的正文（含 CSS 注释的 <style> 先剥掉）。"""
    body = re.sub(r"<style\b.*?</style>", " ", SECTION_COVER.sub(" ", doc), flags=re.S | re.I)
    m = LEGAL_HEAD.search(body)
    return body[:m.start()] if m else body


def _viz_blocks(doc):
    """可视化块清单：[(类型, 题注文本)]，按文档顺序。"""
    items = []
    for m in re.finditer(r'<table\b[^>]*class="([^"]*)"[^>]*>|<p\b[^>]*class="figure-img"|'
                         r'<figure\b[^>]*\bclass="[^"]*\booxml-chart\b[^"]*"[^>]*>.*?</figure>', doc, re.I | re.S):
        if m.group(0).lower().startswith("<p"):
            items.append(("图片", ""))
            continue
        if m.group(0).lower().startswith("<figure"):  # 原生图表：题注是自带的 figcaption
            cap = re.search(r"<figcaption>(.*?)</figcaption>", m.group(0), re.S | re.I)
            items.append(("原生图表", _text(cap.group(1)) if cap else ""))
            continue
        cls = m.group(1) or ""
        if "viz" in cls:
            items.append(("可视化表", ""))
        elif "kpi-table" in cls:
            items.append(("大数字块", ""))
    caps = [_text(c) for c in CAPTION.findall(doc)]
    out = []
    k = 0
    for kind, own in items:
        if kind == "原生图表":
            out.append((kind, own))
            continue
        cap = ""
        if kind != "大数字块" and k < len(caps):
            cap = caps[k]
            k += 1
        out.append((kind, cap))
    return out


def check(meta, doc, cfg, beautify=False):
    """返回 (problems, warnings)。"""
    problems, warnings = [], []
    text = _text(doc)
    body_html = _body(doc)
    body_text = _text(body_html)

    # ── A 身份：不能像证券研究报告 ──
    if "证券研究报告" in text:
        problems.append("出现了「证券研究报告」字样：非持牌机构不能用该字样，删掉（它只属于持牌机构的证券研究报告）")
    if (meta.get("rating") or "").strip():
        problems.append("meta.json 不要写 rating：行业研究报告不给投资评级，结论写进执行摘要")
    # 「不给目标价」「不做评级」这类否定表述放行，只拦真正的评级 / 目标价
    def _real(word):
        for m in re.finditer(re.escape(word), body_text):
            before = body_text[max(0, m.start() - 12):m.start()]
            if not re.search(r"(不给|不含|不涉及|不提供|没有|无|不出|不做)[^。；]{0,8}$", before):
                return True
        return False

    hits = [w for w in STOCK_WORDS if _real(w)]
    if hits:
        problems.append("正文出现评级 / 目标价用语「%s」：行业研究报告不对具体证券评级或给目标价；"
                        "删掉这些评级表述" % "、".join(hits))
    if (meta.get("analyst") or {}).get("cert") if isinstance(meta.get("analyst"), dict) else False:
        warnings.append("meta.json 里写了 analyst.cert：非持牌报告不印分析师登记编码，封面不会显示，可删掉")

    # ── B 结构 ──
    summary = [inner for inner in CARD.findall(doc)
               if any(k in _text(inner) for k in SUMMARY_TITLES)]
    if not summary:
        problems.append("缺执行摘要：正文开头写 <table class=\"abstract-card executive-summary\"><tr><td>"
                        "<p class=\"card-title\">执行摘要</p><p>…</p></td></tr></table>，3–5 条结论，"
                        "每条带数字")

    risk = [inner for inner in CARD.findall(doc) if "风险" in _text(inner) or "局限" in _text(inner)]
    if not risk:
        problems.append("缺风险 / 局限提示：正文末尾写一张卡，2–3 条，每条「风险名：影响 + 触发条件」；"
                        "产业报告诚实交代口径局限同样算（如样本偏差、数据非实时）")

    if cfg["source_note"] and "资料来源" not in text and "数据来源" not in text and not beautify:
        problems.append("缺资料来源：每张图 / 表后写 <p>资料来源：…</p>；无法确认来源写「本报告整理」")

    if "disclaimer" not in doc:
        problems.append("缺免责声明：由 build.py 生成，body.html 里不要写")

    vizzes = _viz_blocks(doc)
    need = cfg.get("viz_min") or 1
    if not beautify and len(vizzes) < need:
        problems.append("可视化块只有 %d 个，至少 %d 个：行业报告不能整页黑字。可用"
                        "原生图表（figure.ooxml-chart，趋势 / 对比 / 结构）、对比矩阵 / 阶段时间轴（<table class=\"viz\">）、"
                        "大数字块（kpi-table）或图片"
                        % (len(vizzes), need))
    if not beautify and vizzes:
        kinds = {k for k, _ in vizzes}
        if len(kinds) == 1 and len(vizzes) >= 2:
            warnings.append("可视化只用了「%s」一种形式：规模趋势 / 结构占比用原生图表、格局用矩阵、"
                            "阶段用时间轴，混用才有层次" % list(kinds)[0])
        for kind, cap in vizzes:
            m = re.search(r"[图表]\s*\d+", cap or "")
            if m and _norm(m.group(0)) not in _norm(body_html.replace(cap, "", 1)):
                warnings.append("%s「%s」未在正文引用：在它前面写「见图…/见表…」" % (kind, (cap or "")[:18]))
            if kind != "大数字块" and not (cap or "").strip():
                warnings.append("有%s没有题注：题注写结论（例：受政策驱动，2026 年规模达 233 亿元），"
                                "不要只写「行业规模」" % kind)
            if cap and re.fullmatch(r"[图表]\s*\d+\s*[\u4e00-\u9fff]{2,8}", _norm(cap)):
                warnings.append("题注「%s」只是名词标签：改成结论式（把「是什么」换成「所以怎样」）" % _norm(cap))

    # ── C 可读性 ──
    if not re.search(r'class="[^"]*\bhl\b|class="[^"]*\bhl-num\b|<strong>', body_html, re.I):
        warnings.append("正文没有任何强调：关键数字用 <span class=\"hl-num\">…</span> 或 <strong>，"
                        "但一段最多强调一处")
    longs = [p for p in re.findall(r"<p\b[^>]*>(.*?)</p>", body_html, re.S)
             if len(CJK.findall(_text(p))) > 300]
    if longs:
        warnings.append("有 %d 个段落超过 300 字：长段拆开，或把其中的数据抽成 viz 块" % len(longs))

    heads = [meta.get("title") or ""] + [_text(h) for h in re.findall(r"<h[1-3]\b[^>]*>(.*?)</h[1-3]>", doc, re.S)]
    hits = sorted({w for h in heads for w in TITLE_BANNED if w in h})
    if hits:
        problems.append("标题含夸大 / 诱导用语「%s」：改成陈述式" % "、".join(hits))
    hits = sorted({w for w in BODY_BANNED if w in body_text})
    if hits:
        problems.append("正文含收益承诺 / 内幕类用语「%s」：删除" % "、".join(hits))

    if cfg.get("period") and not (meta.get("period") or "").strip():
        warnings.append("封面缺统计区间：meta.json 的 period 写「2026 年第 45 周（11.03—11.07）」")

    if PLACEHOLDER.search(text):
        warnings.append("成稿仍有占位待填：%s（交付说明里列出）"
                        % "、".join(sorted(set(PLACEHOLDER.findall(text)))[:6]))
    return problems, warnings
