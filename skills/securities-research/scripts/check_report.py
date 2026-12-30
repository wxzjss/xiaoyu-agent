#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""证券研报要素检查（由 build.py 调用）：法定载明事项 L-1～L-11、行业惯例 C-1～C-6、质量线 Q-1～Q-4、图表引用。

个股（stock_deep / stock_note）与行业（industry_deep / industry_weekly / industry_note）共用同一套法定要素，
差异在：评级体系（公司评级 / 行业评级）、是否给目标价与盈利预测表、文末评级说明套数（行业报告的重点公司表
出现个股评级时要两套）、周报的期号与行情回顾。

problems 里的每条都写明在 body.html / meta.json 里怎么改；免责声明、评级说明、封面由脚本
生成，不列入可修项。--beautify（已有研报美化）只查法定要素是否存在，不查盈利预测表
完整度：原文内容不增删。
"""
import html as htmlmod
import re

CARD = re.compile(r'<table\b[^>]*class="[^"]*\babstract-card\b[^"]*"[^>]*>(.*?)</table>', re.S | re.I)
SECTION_COVER = re.compile(r'<section\b[^>]*role="cover"[^>]*>.*?</section>', re.S | re.I)
LEGAL_HEAD = re.compile(r'<p\b[^>]*class="(?:rating-title|disclaimer-title)"', re.I)
PLACEHOLDER = re.compile(r"【待填[^】]*】|_{4,}")
OPINION_TITLES = ("核心观点", "本周观点", "本期观点", "核心结论")

# 执业规范第十三条：标题不得夸大、诱导、煽动（compliance.md §6）
TITLE_BANNED = ("暴涨", "狂飙", "飙涨", "起飞", "炸裂", "爆发式", "史诗级", "千载难逢", "闭眼买",
                "抄底良机", "妖股", "稳赚", "必涨")
# 收益承诺与内幕类（同表；「无风险利率」等正常术语不在列）
BODY_BANNED = ("必涨", "稳赚", "保底", "保本", "翻倍收益", "锁定收益", "无风险收益", "保证不亏",
               "内幕消息", "内幕知情", "庄家", "主力资金", "建议满仓")
# 默认评级体系的上行空间区间（下限含、上限不含）；meta.rating_scale 自定义时不校验
DEFAULT_BANDS = {"买入": (15.0, 10 ** 6), "增持": (5.0, 15.0), "中性": (-5.0, 5.0),
                 "减持": (-10 ** 6, -5.0), "卖出": (-10 ** 6, -5.0)}


def _num(value):
    try:
        return float(str(value).replace(",", "").replace("元", "").strip())
    except (TypeError, ValueError):
        return None


def _upside(meta):
    """上行空间（%），目标价或现价缺失时返回 None。"""
    target, price = _num(meta.get("target_price")), _num(meta.get("price"))
    if not target or not price:
        return None
    return (target - price) / price * 100


def _text(s):
    return htmlmod.unescape(re.sub(r"<[^>]+>", "", s or "")).strip()


def _norm(s):
    return re.sub(r"\s+", "", _text(s))


def _cards(html):
    return [m.group(1) for m in CARD.finditer(html)]


def _card_with(html, keyword):
    for inner in _cards(html):
        if keyword in _text(inner):
            return inner
    return ""


def check(meta, doc, cfg, beautify=False):
    """返回 (problems, warnings)。"""
    problems, warnings = [], []
    text = _text(doc)

    # L-1 「证券研究报告」字样（封面）
    if "cover-doctype" not in doc or "证券研究报告" not in text:
        problems.append("封面缺少「证券研究报告」字样：由 build.py 生成，检查 body.html 是否误写了封面")

    # L-2 / L-3 / L-4 法定载明事项（未知时留占位并在交付说明提醒，不编造）
    for mark, field in (("【待填：发布机构全称】", "org"), ("【待填：证券投资咨询业务资格说明】", "qualification"),
                        ("【待填：分析师姓名】", "analyst.name"), ("【待填：分析师登记编码】", "analyst.cert")):
        if mark in text:
            warnings.append("法定载明事项仍是占位 %s：meta.json 的 %s 填入真实信息后重跑（暂行规定第八条）"
                            % (mark, field))

    # L-9 标题与用语：不得夸大、低俗、诱导、煽动；不得对估值、评级作保证
    heads = [meta.get("title") or ""] + [_text(h) for h in re.findall(r"<h[1-3]\b[^>]*>(.*?)</h[1-3]>", doc, re.S)]
    hits = sorted({w for h in heads for w in TITLE_BANNED if w in h})
    if hits:
        problems.append("标题含夸大 / 诱导用语「%s」（执业规范第十三条）：改成观点式陈述" % "、".join(hits))
    body_text = _text(SECTION_COVER.sub(" ", doc.split("rating-title")[0]))
    hits = sorted({w for w in BODY_BANNED if w in body_text})
    if hits:
        problems.append("正文含收益承诺 / 内幕类用语「%s」（compliance.md §6）：删除或改为评级与风险表述"
                        % "、".join(hits))

    # L-6 信息和资料来源
    has_source = "资料来源" in text
    if cfg["source_note"] and not has_source and not beautify:
        problems.append("缺少资料来源注：每张图表后写 <p>资料来源：公司公告 / Wind / 本报告测算</p>"
                        "（数据来源不得编造，无来源时写「资料来源：本报告整理」）")
    elif not has_source:
        warnings.append("全文没有「资料来源」注：至少为主要图表补一条来源")

    # L-7 使用风险提示（免责声明；美化时原文自带免责声明即算齐备，由脚本套 class）
    if "disclaimer" not in doc:
        problems.append("缺少免责声明：由 build.py 自动生成，body.html 里不要写；出现本条说明正文把免责声明"
                        "包进了表格或卡片，改回平铺 <p>")
    else:
        dis = "".join(_text(m) for m in re.findall(r'<p\b[^>]*class="disclaimer"[^>]*>(.*?)</p>', doc, re.S))
        for kw in ("不构成", "风险"):
            if kw not in dis:
                problems.append("免责声明缺少「%s」表述：meta.json 的 disclaimer 自定义内容须含该字样，"
                                "否则删掉 disclaimer 字段用默认四段" % kw)

    if beautify:
        # 原文结构既成事实：不要求核心观点卡 / 风险卡 / 盈利预测表 / 目标价
        return problems, warnings

    # C-1 观点卡（个股写「核心观点」，行业周报写「本周观点」，月报写「本期观点」）
    if not any(any(k in _text(inner) for k in OPINION_TITLES) for inner in _cards(doc)):
        problems.append("缺少核心观点卡：body.html 开头写 "
                        "<table class=\"abstract-card\"><tr><td><p class=\"card-title\">核心观点</p>"
                        "<p>…</p></td></tr></table>（3—5 条结论 + 评级/目标价）")

    # C-2 / Q-1 风险提示卡：独立区块 + 至少 3 条
    need_risk = 3 if "deep" in str(meta.get("type")) else 2
    risk = _card_with(doc, "风险提示")
    if not risk:
        problems.append("缺少风险提示卡：在正文末章之后写 "
                        "<table class=\"abstract-card\"><tr><td><p class=\"card-title\">风险提示</p>"
                        "<p><strong>风险名</strong>：风险描述 + 影响 + 触发条件</p>…</td></tr></table>")
    else:
        n = len([p for p in re.findall(r"<p\b[^>]*>(.*?)</p>", risk, re.S) if _norm(p) and "风险提示" not in _norm(p)])
        if n < need_risk:
            problems.append("风险提示只有 %d 条：至少写 %d 条，每条为「<strong>风险名</strong>：描述 + 影响 + 触发条件」"
                            % (n, need_risk))

    # 评级须属于所用评级体系（默认五档，或 meta.rating_scale）
    rating = (meta.get("rating") or "").strip()
    allowed = cfg.get("ratings") or []
    if rating not in allowed:
        problems.append("meta.json 的 rating 须为 %s 之一（当前「%s」）；机构有自己的评级体系时写 meta.rating_scale"
                        % (" / ".join(allowed), rating))

    # L-8 投资评级分类及含义（执业规范第十四条）
    need_rating = "行业评级" if cfg["rate"] == "industry" else "公司评级"
    if "rating-title" not in doc or not re.search(r">%s<" % need_rating, doc):
        problems.append("缺少投资评级说明（%s）：由 build.py 自动生成，body.html 里不要写；出现本条说明正文把"
                        "评级说明写成了非平铺结构" % need_rating)
    if cfg.get("company_block") and not re.search(r">公司评级<", doc):
        problems.append("正文有重点公司个股评级，但缺公司评级说明表：由 build.py 自动补，检查评级说明是否被覆盖")
    if cfg.get("company_block") and not (meta.get("holdings_disclosure") or "").strip():
        warnings.append("正文给了个股评级：按暂行规定，机构持有该股达已发行股份 1% 以上须在报告中披露持股情况。"
                        "确认后写 meta.holdings_disclosure；不涉及则在交付说明里注明已核对")

    # C-5 目标价与评级自洽（仅默认评级体系可机读阈值）
    upside = _upside(meta)
    if upside is not None and not meta.get("rating_scale") and rating in DEFAULT_BANDS:
        low, high = DEFAULT_BANDS[rating]
        if not (low <= upside < high):
            problems.append("上行空间 %.1f%% 与评级「%s」不符（默认体系：买入 ≥15%%，增持 5%%—15%%，中性 -5%%—5%%，"
                            "减持 / 卖出 < -5%%）：改评级，不改目标价凑数" % (upside, rating))

    # C-4 盈利预测表（个股深度）
    if cfg["forecast"]:
        tables = re.findall(r"<table\b[^>]*>(.*?)</table>", doc, re.S | re.I)
        ok = any(all(k in _text(t) for k in ("营业收入", "归母净利润", "每股收益")) for t in tables)
        if not ok:
            problems.append("缺少盈利预测表：写一张表头为 2023A/2024A/2025E… 的三线表，"
                            "行含 营业收入 / 同比增长 / 归母净利润 / 每股收益 / 毛利率 / ROE / PE（见 tables.md §2）")

    # C-5 目标价
    target_price = str(meta.get("target_price") or "").strip()
    if cfg["target_price"]:
        if not target_price:
            problems.append("meta.json 缺 target_price：个股深度报告必须给出目标价，封面与核心观点同步显示")
        elif target_price not in text:
            problems.append("目标价 %s 未在正文出现：在核心观点与投资建议里写明「目标价 %s 元」及上行空间"
                            % (target_price, target_price))

    # 表 / 图（不计评级说明表与封面）
    m = LEGAL_HEAD.search(doc)
    content = doc[:m.start()] if m else doc
    content = SECTION_COVER.sub(" ", content)
    n_table = len(re.findall(r'<table\b[^>]*class="[^"]*three-line-table', content, re.I))
    n_fig = len(re.findall(r"<img\b|<figure\b[^>]*\booxml-chart\b", content, re.I))
    need = 2 if str(meta.get("type")).endswith("_deep") else 1
    if n_table < need:
        problems.append("只有 %d 张三线表，至少 %d 张：把关键数据（市场规模、份额、财务、可比公司）"
                        "整理成表，不要让数字散落在正文里" % (n_table, need))
    if n_fig == 0:
        warnings.append("全文没有图：资料里有 ≥3 个可比数据点的趋势 / 对比 / 结构时，用原生图表"
                        "（figure.ooxml-chart，见 figures.md）；没有真实数据就不画，无图不返工")

    # 图表引用
    for cap in re.findall(r'<p\b[^>]*class="table-caption"[^>]*>(.*?)</p>', content, re.S | re.I):
        m2 = re.search(r"表\s*[A-Z]?\d+", _text(cap))
        if not m2:
            continue
        rest = _text(content.replace(cap, "", 1))
        if m2.group(0) not in rest:
            warnings.append("表「%s」未在正文引用：在表前段落写「见表…」" % _text(cap)[:20])

    # 行业报告：周报 / 月报的期号与统计区间、行情回顾
    if cfg.get("period") and not (meta.get("period") or "").strip():
        warnings.append("封面缺统计区间：meta.json 的 period 写「2026 年第 45 周（11.03—11.07）」，"
                        "周报 / 月报必须交代统计期")
    if meta.get("type") == "industry_weekly" and not re.search(r"行情回顾|市场回顾", text):
        warnings.append("周报没有「行情回顾」章节：写板块与个股区间涨跌幅、估值分位（口径写清起止日期）")

    if PLACEHOLDER.search(text):
        warnings.append("成稿仍有占位待填：%s（交付说明里列出）"
                        % "、".join(sorted(set(PLACEHOLDER.findall(text)))[:6]))
    return problems, warnings
