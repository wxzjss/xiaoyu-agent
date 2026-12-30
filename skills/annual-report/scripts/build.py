#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""年报构建（美化 / 基于材料整理）：stage2/body.html + stage2/meta.json → stage2/formatted.html。

版式固化在 source/head.html，法定文本与结构件由脚本按 meta.json 生成，模型只写叙述正文。

脚本生成的部分（模型不写）：
  · 封面：公司代码 / 公司简称 / 红色标题 / 披露日期
  · 董事会声明页：真实准确完整承诺、审计意见说明、利润分配方案、重大风险提示、非标意见特别提示
  · 目录（按正文 h1 / h2 自动生成锚点）
  · 节与标题编号（第一节…、一、、（一）、1、、(1).）
  · 表格 class（.annual-table / .fin-table）与数字列 .num-cell 右对齐
  · 横向财务节（data-landscape="1" 的块提升为 landscape 顶层 section）
  · 内部整理稿声明（非 --beautify 时生成：本稿不得作为法定披露文件报送）
  · 页脚页码、@page

之后按 kind 核对必备节，拦身份禁止项（投资评级 / 目标价 / 证券研究报告字样 / 分析师署名），
再跑 html-review 门禁（genre annual-report）。

用法：python3 build.py --dir <work_dir> [--beautify] [--margin 上,右,下,左]
                      [--body-size 10.5] [--line-height 1.5]
stdout：{"ok", "out_path", "kind", "sections", "tables", "placeholders",
         "problems", "warnings"}
"""
import argparse
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts"))
sys.path.insert(0, BASE)
import plugin_root  # noqa: E402

PLUGIN = plugin_root.find()
HEAD = os.path.normpath(os.path.join(HERE, "..", "source", "head.html"))
REVIEW = os.path.join(PLUGIN, "skills", "html-review", "scripts", "review_html.py")
PAGE_WIDTH_CM = 21.0
CN = "一二三四五六七八九十"

# kind → (说明, 必备节关键词组)。每组内任一关键词命中即算该节存在。
KINDS = {
    "full": ("全本年度报告（通常用于已有年报美化）", (
        ("释义",),
        ("公司简介", "公司基本情况", "基本情况简介"),
        ("管理层讨论与分析", "经营情况讨论与分析", "董事会报告"),
        ("公司治理",),
        ("股份变动", "股东情况", "股本变动"),
        ("财务报告", "财务报表", "审计报告"),
    )),
    "summary": ("年度报告摘要", (
        ("公司基本情况", "公司简介"),
        ("主要财务数据", "主要会计数据", "财务指标"),
        ("股东情况", "股本变动", "前十名股东"),
        ("经营情况讨论与分析", "管理层讨论与分析", "经营情况"),
    )),
    "mdna": ("管理层讨论与分析（单节）", (
        ("经营情况讨论与分析", "管理层讨论与分析", "报告期内公司从事的业务"),
        ("主营业务分析", "经营业绩", "财务状况"),
        ("行业格局", "未来发展", "发展战略", "经营计划"),
        ("风险", "可能面对的风险"),
    )),
}
AUDIT_OPINIONS = {
    "standard": ("标准无保留意见", False),
    "emphasis": ("带强调事项段的无保留意见", False),
    "qualified": ("保留意见", True),
    "adverse": ("否定意见", True),
    "disclaimer": ("无法表示意见", True),
    "unaudited": ("未经审计", True),
}
DATA_SOURCES = ("provided", "user_stated")
# 定期报告的报告期：四种格式共用同一套版式与法定要素，只是报告名与审计要求不同（writing.md §1）
PERIODS = ("年度", "半年度", "第一季度", "第三季度")

# 法定文本：写死，不交给模型（compliance.md §2 L-1 / L-2）
PLEDGE = ("本公司董事会、监事会及董事、监事、高级管理人员保证%s内容的真实、准确、完整，"
          "不存在虚假记载、误导性陈述或重大遗漏，并承担个别和连带的法律责任。")
HEADS_PLEDGE = ("公司负责人、主管会计工作负责人及会计机构负责人（会计主管人员）保证%s中"
                "财务报告的真实、准确、完整。")
ALL_PRESENT = "公司全体董事出席董事会会议。"
FORWARD_LOOKING = ("本报告涉及未来计划等前瞻性陈述，不构成公司对投资者的实质承诺，"
                   "请投资者注意投资风险。")
NON_STANDARD_TIP = ("本期财务报告的审计意见为非标准无保留意见，请投资者特别关注审计报告中"
                    "涉及的相关事项及其对公司财务状况和经营成果的影响。")
INTERNAL_NOTICE = ("重要提示：本稿由 AI 依据所提供材料整理与排版，未经公司董事会、监事会审议，"
                   "未经会计师事务所审计确认，不构成法定信息披露文件，"
                   "不得作为%s报送交易所或监管机构，亦不得对外公开发布。")

PLACEHOLDER = re.compile(r"【待填[^】]*】|【待核[^】]*】")
# 身份禁止项（compliance.md §3）：年报是发行人披露文件，不得带证券研究报告的要素
BANNED = (
    (re.compile(r"投资评级|评级\s*[:：]\s*(?:买入|增持|中性|减持|卖出|推荐|看好|跑赢|优于)"
                r"|(?:买入|增持|减持|卖出|强烈推荐|谨慎推荐|跑赢行业|优于大市)\s*评级"),
     "投资评级", "年报是发行人披露文件，不得出现投资评级；删掉评级表述（信用评级、主体评级不在此限）"),
    (re.compile(r"目标价|目标股价|目标市值"),
     "目标价", "年报不得给出目标价；删掉该表述或改为对经营目标的客观描述"),
    (re.compile(r"证券研究报告"),
     "「证券研究报告」字样", "该字样是持牌机构研报的法定标识，年报不得使用；删掉"),
    (re.compile(r"分析师\s*[:：]|执业证书编号|执业证号|证券分析师登记编码|\bS\d{10}\b"),
     "分析师署名或执业编码", "年报由公司董监高署名，不挂证券分析师；删掉该署名区"),
    (re.compile(r"必涨|稳赚|保底收益|包赚|锁定收益|无风险收益"),
     "收益承诺类表述", "信息披露不得作收益承诺（虚假陈述风险）；删掉或改为客观陈述"),
)
EXAGGERATE = re.compile(r"全球第一|世界第一|国内第一|唯一一家|绝对领先|颠覆性|革命性")
# 数字单元格：含千分位 / 小数 / 百分号 / 负号，或空值占位
NUM_CELL = re.compile(r"^(?:[-−+]?[\d,，]+(?:\.\d+)?\s*%?|-{1,2}|—|－|不适用|/)$")
TABLE_RE = re.compile(r"(<table\b[^>]*>)(.*?)(</table>)", re.S | re.I)
TR_RE = re.compile(r"<tr\b[^>]*>.*?</tr>", re.S | re.I)
HEAD_TAGS = ("p", "table", "h1", "h2", "h3", "h4", "ul", "ol")


# ── meta ──────────────────────────────────────────────────────────────────────
def esc(text):
    return re.sub(r"[<>&]", "", str(text or "")).strip()


def load_meta(stage2, holes):
    with open(os.path.join(stage2, "meta.json"), encoding="utf-8") as f:
        meta = json.load(f)
    if not isinstance(meta, dict):
        raise ValueError("meta.json 应为一个对象")
    kind = (meta.get("kind") or "").strip()
    if kind not in KINDS:
        raise ValueError("meta.kind 应为：%s" % " / ".join("%s（%s）" % (k, v[0]) for k, v in KINDS.items()))
    meta["kind"] = kind
    opinion = (meta.get("audit_opinion") or "").strip()
    if opinion not in AUDIT_OPINIONS:
        raise ValueError("meta.audit_opinion 应为：%s"
                         % " / ".join("%s（%s）" % (k, v[0]) for k, v in AUDIT_OPINIONS.items()))
    meta["audit_opinion"] = opinion
    source = (meta.get("data_source") or "provided").strip()
    if source not in DATA_SOURCES:
        raise ValueError("meta.data_source 应为 provided（数据取自所给材料）"
                         " / user_stated（用户口述、无材料佐证）")
    meta["data_source"] = source
    period = (meta.get("report_period") or "年度").strip()
    if period not in PERIODS:
        raise ValueError("meta.report_period 应为：%s（默认年度）" % " / ".join(PERIODS))
    meta["report_period"] = period
    meta["report_name"] = "%s报告" % period
    for field, label in (("company_full_name", "公司全称"), ("report_year", "报告年度")):
        if not esc(meta.get(field)):
            value = "【待填：%s】" % label
            meta[field] = value
            holes.append(label)
    for field, label in (("company_abbr", "公司简称"), ("stock_code", "公司代码"),
                         ("disclosure_date", "披露日期"), ("audit_firm", "审计机构")):
        if not esc(meta.get(field)):
            meta[field] = "【待填：%s】" % label
            holes.append(label)
    risks = meta.get("major_risks") or []
    if not isinstance(risks, list):
        raise ValueError("meta.major_risks 应为字符串数组（重大风险提示，至少一条）")
    meta["major_risks"] = [esc(r) for r in risks if esc(r)]
    return meta


# ── 法定结构件 ────────────────────────────────────────────────────────────────
def cn_num(n):
    if n <= 10:
        return CN[n - 1]
    if n < 20:
        return "十" + CN[n - 11]
    if n % 10 == 0:
        return CN[n // 10 - 1] + "十"
    return CN[n // 10 - 1] + "十" + CN[n % 10 - 1]


# 标题编号体系（layout.md §3）：全本与摘要以「第X节」起，单节 MD&A 以「一、」起
SCHEMES = {
    "full": (lambda n: "第%s节　" % cn_num(n), lambda n: "%s、" % cn_num(n),
             lambda n: "（%s）" % cn_num(n), lambda n: "%d、" % n),
    "summary": (lambda n: "第%s节　" % cn_num(n), lambda n: "%s、" % cn_num(n),
                lambda n: "（%s）" % cn_num(n), lambda n: "%d、" % n),
    "mdna": (lambda n: "%s、" % cn_num(n), lambda n: "（%s）" % cn_num(n),
             lambda n: "%d、" % n, lambda n: "(%d). " % n),
}


def doc_title(meta):
    base = "%s%s年%s" % (esc(meta["company_full_name"]), esc(meta["report_year"]),
                         esc(meta["report_name"]))
    return base + "摘要" if meta["kind"] == "summary" else base


def cover_html(meta):
    parts = ['<p class="cover-code">公司代码：%s</p>' % esc(meta["stock_code"]),
             '<p class="cover-abbr">公司简称：%s</p>' % esc(meta["company_abbr"]),
             '<p class="cover-title">%s</p>' % doc_title(meta),
             '<p class="cover-sub">%s</p>'
             % ("管理层讨论与分析" if meta["kind"] == "mdna" else "　"),
             '<p class="cover-date">%s</p>' % esc(meta["disclosure_date"])]
    return "\n".join(parts)


def statement_html(meta, beautify, holes):
    opinion_text, non_standard = AUDIT_OPINIONS[meta["audit_opinion"]]
    name = esc(meta["report_name"])
    parts = ['<p class="statement-title">重要提示</p>',
             '<p class="board-statement">%s</p>' % (PLEDGE % name),
             '<p class="board-statement">%s</p>' % (HEADS_PLEDGE % name),
             '<p class="board-statement">%s</p>' % ALL_PRESENT]
    if meta["audit_opinion"] == "unaudited":
        parts.append('<p class="audit-opinion">本报告期财务报告未经会计师事务所审计。</p>')
    else:
        parts.append('<p class="audit-opinion">%s为本公司出具了%s的审计报告。</p>'
                     % (esc(meta["audit_firm"]), opinion_text))
    if non_standard and meta["audit_opinion"] != "unaudited":
        parts.append('<p class="audit-opinion">%s</p>' % NON_STANDARD_TIP)
    if esc(meta.get("profit_plan")):
        parts.append('<p class="board-statement">经董事会审议的报告期利润分配预案：%s</p>'
                     % esc(meta["profit_plan"]))
    else:
        parts.append('<p class="board-statement">经董事会审议的报告期利润分配预案：【待填：利润分配预案】</p>')
        holes.append("利润分配预案")
    parts.append('<p class="board-statement">%s</p>' % FORWARD_LOOKING)
    if meta["major_risks"]:
        parts.append('<p class="major-risk">重大风险提示：公司已在本报告中描述可能存在的风险，'
                     '敬请查阅相关内容。主要风险包括：%s。</p>'
                     % "；".join(meta["major_risks"]))
    else:
        parts.append('<p class="major-risk">重大风险提示：【待填：重大风险提示，至少一条】</p>')
        holes.append("重大风险提示（法定要素，必须补齐）")
    if not beautify:
        parts.append('<p class="internal-notice">%s</p>' % (INTERNAL_NOTICE % name))
        if meta["data_source"] != "provided":
            parts.append('<p class="doc-note">本稿部分数据由用户口述提供，无材料佐证，'
                         '使用前须与账套及审计底稿核对。</p>')
    return "\n".join(parts)


def toc_html(entries):
    """entries：[(level, text, anchor)]，level 为 1 / 2。"""
    out, open_sub = [], False
    for level, text, anchor in entries:
        if level == 1:
            if open_sub:
                out.append("</ol></li>")
                open_sub = False
            out.append('<li><a href="#%s">%s</a>' % (anchor, text))
            out.append("</li>")
        else:
            if out and out[-1] == "</li>":
                out.pop()
                out.append("<ol>")
                open_sub = True
            elif not open_sub:
                out.append("<li>")
                out.append("<ol>")
                open_sub = True
            out.append('<li><a href="#%s">%s</a></li>' % (anchor, text))
    if open_sub:
        out.append("</ol></li>")
    return ('<nav class="doc-toc" aria-label="文档目录">\n<p class="toc-title">目录</p>\n'
            '<ol class="toc-list">%s</ol>\n</nav>' % "".join(out))


# ── 正文加工 ──────────────────────────────────────────────────────────────────
def strip_tags(html):
    return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html)).strip()


def number_headings(body, beautify, entries, scheme):
    """给 h1–h4 重编号并挂锚点 id；beautify 时保留原文编号，只挂 id。"""
    counters = {1: 0, 2: 0, 3: 0, 4: 0}
    index = [0]

    def repl(m):
        level = int(m.group(1)[1])
        attrs, text = m.group(2) or "", strip_tags(m.group(3))
        counters[level] += 1
        for deeper in range(level + 1, 5):
            counters[deeper] = 0
        if not beautify:
            text = re.sub(r"^\s*(?:第[一二三四五六七八九十百\d]+节|[一二三四五六七八九十]+、"
                          r"|（[一二三四五六七八九十]+）|\(\d+\)\.?|\d+[、.]）?)\s*", "", text, count=1) or text
            text = scheme[level - 1](counters[level]) + text
        anchor = ""
        if level <= 2:
            index[0] += 1
            anchor = "section-%d" % index[0]
            entries.append((level, text, anchor))
            attrs = ' id="%s"%s' % (anchor, attrs)
        return "<h%d%s>%s</h%d>" % (level, attrs, text, level)

    return re.sub(r"<(h[1-4])((?:\s[^>]*)?)>(.*?)</\1>", repl, body, flags=re.S | re.I)


def ensure_table_structure(html):
    """表格有 <th> 却没有 <thead>/<tbody> 时自动补全（门禁 SI-02 的要求，确定性工作）。

    首部连续的含 th 行进 thead（支持两行表头），其余进 tbody。
    """
    def repl(m):
        open_tag, inner, close_tag = m.groups()
        if re.search(r"<t(?:head|body)\b", inner, re.I):
            return m.group(0)
        rows = TR_RE.findall(inner)
        if not rows or not any("<th" in row.lower() for row in rows):
            return m.group(0)
        head, rest = [], []
        for row in rows:
            if not rest and "<th" in row.lower():
                head.append(row)
            else:
                rest.append(row)
        parts = []
        if head:
            parts.append("<thead>%s</thead>" % "".join(head))
        if rest:
            parts.append("<tbody>%s</tbody>" % "".join(rest))
        return open_tag + "".join(parts) + close_tag

    return TABLE_RE.sub(repl, html)


def mark_tables(body, landscape):
    """统一表格 class 与数字列右对齐：确定性工作，模型不写 class。"""
    cls = "fin-table" if landscape else "annual-table"
    counter = [0]

    def table_repl(m):
        counter[0] += 1
        attrs = re.sub(r'\s*class\s*=\s*"[^"]*"', "", m.group(1) or "")
        return '<table class="%s"%s>' % (cls, attrs)

    body = ensure_table_structure(body)
    body = re.sub(r"<table((?:\s[^>]*)?)>", table_repl, body, flags=re.I)

    def cell_repl(m):
        tag, attrs, inner = m.group(1).lower(), m.group(2) or "", m.group(3)
        if NUM_CELL.match(strip_tags(inner)):
            attrs = re.sub(r'\s*class\s*=\s*"[^"]*"', "", attrs)
            attrs = ' class="num-cell"' + attrs
        return "<%s%s>%s</%s>" % (tag, attrs, inner, tag)

    return re.sub(r"<(td|th)((?:\s[^>]*)?)>(.*?)</\1>", cell_repl, body, flags=re.S | re.I), counter[0]


def split_landscape(body, problems):
    """把 <div data-landscape="1">…</div> 切成横向块，返回 [(is_landscape, html)]。"""
    pattern = re.compile(r'<div\s+data-landscape="1"\s*>(.*?)</div>', re.S | re.I)
    out, pos = [], 0
    for m in pattern.finditer(body):
        if "<div" in m.group(1):
            problems.append("data-landscape 块里嵌了 <div>：横向块内只放 <p class=\"table-title\"> 与 "
                            "<table>，不要嵌 div（切分会错位）")
        before = body[pos:m.start()].strip()
        if before:
            out.append((False, before))
        inner = m.group(1).strip()
        if inner:
            out.append((True, inner))
        pos = m.end()
    tail = body[pos:].strip()
    if tail or not out:
        out.append((False, tail))
    return out


def section_tail_ok(html):
    tail = re.findall(r"</([a-zA-Z0-9]+)>\s*$", html.strip())
    return bool(tail) and tail[-1].lower() in HEAD_TAGS


# ── 检查 ──────────────────────────────────────────────────────────────────────
def check(body, meta, beautify, tables, problems, warnings):
    kind = meta["kind"]
    desc, required = KINDS[kind]
    flat = strip_tags(body)

    for pattern, name, how in BANNED:
        hit = pattern.search(flat)
        if hit:
            problems.append("正文出现%s（「%s」）：%s" % (name, hit.group(0)[:20], how))

    missing = [groups[0] for groups in required if not any(k in flat for k in groups)]
    if missing:
        text = "%s缺必备内容：%s" % (desc, "、".join(missing))
        if beautify:
            warnings.append(text + "（原文就没有，只提示不补写；交付说明里列给用户）")
        else:
            problems.append(text + "（按 writing.md §2 补写对应章节，材料里没有的写"
                                   "「本报告期材料未提供该项」，不编造）")

    if not re.search(r"<h1\b", body, re.I):
        problems.append("正文没有 <h1>：年报的节标题用 <h1>（脚本编成「第一节　…」），"
                        "节内层级依次 <h2>（一、）/ <h3>（（一））/ <h4>（1、）")
    if re.search(r"<h[56]\b", body, re.I):
        problems.append("正文用了 <h5> / <h6>：引擎未实测这两级，第五级标题改用 "
                        '<p class="para-title">(1). …</p>（layout.md §3）')
    if not tables:
        (warnings if kind == "mdna" else problems).append(
            "正文没有表格：年报的财务与经营数据以表格承载（tables.md §1），"
            "至少给出主要会计数据表")
    hit = EXAGGERATE.search(flat)
    if hit:
        warnings.append("正文出现绝对化表述「%s」：信息披露宜用可核查的客观表述"
                        "（如「市场占有率 xx%%，数据来源 xx」）" % hit.group(0))
    if re.search(r"[！!]|[\U0001F300-\U0001FAFF\u2600-\u27BF]", flat):
        warnings.append("正文出现感叹号或表情符号：年报是监管文件，改成陈述句")
    if not beautify:
        if re.search(r"(?:约|大约|估计|预计|大概)\s*[\d一二三四五六七八九十]", flat):
            warnings.append("正文出现估算口径的数字（约 / 估计 / 预计）：财务与经营数据只写材料里有的实数，"
                            "前瞻性表述与历史数据分开陈述")
    low = body.lower()
    for marker, name in (("data-component=\"callout\"", "callout"),
                         ("data-component=\"data-card\"", "data-card"),
                         ("data-component=\"divider\"", "divider")):
        if marker in low:
            problems.append("正文用了装饰组件 %s：年报风格极度克制，不用 callout / data-card / divider"
                            "（layout.md §5），改用表格或正文段落承载" % name)


# ── head 覆盖参数 ─────────────────────────────────────────────────────────────
def apply_overrides(head, margin, body_size, line_height):
    fmt = lambda x: ("%.2f" % x).rstrip("0").rstrip(".")  # noqa: E731
    if margin:
        try:
            top, right, bottom, left = (float(x) for x in margin.split(","))
        except ValueError:
            raise ValueError("--margin 格式应为 上,右,下,左（cm），如 2.07,2.25,2.55,3.15")
        if not all(0 <= x < 8 for x in (top, right, bottom, left)):
            raise ValueError("--margin 每边应在 0–8cm 之间")
        page_margin = " ".join(fmt(x) + "cm" for x in (top, right, bottom, left))
        head = re.sub(r"(@page(?:\s+cover)?\s*\{\s*\n?\s*margin:\s*)[^;]*",
                      lambda m: m.group(1) + page_margin, head)
        head = re.sub(r"(--page-content-width\s*:\s*)[^;]*",
                      lambda m: m.group(1) + fmt(PAGE_WIDTH_CM - left - right) + "cm", head, 1)
    if body_size:
        if not 9 <= body_size <= 14:
            raise ValueError("--body-size 应在 9–14pt 之间（年报正文惯例 10.5pt）")
        head = re.sub(r"(--fs-body\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(body_size) + "pt", head, 1)
        head = re.sub(r"(--fs-h2\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(body_size) + "pt", head, 1)
    if line_height:
        if not 1.0 <= line_height <= 3.0:
            raise ValueError("--line-height 应在 1.0–3.0 倍之间")
        head = re.sub(r"(--lh-body\s*:\s*)[^;]*", lambda m: m.group(1) + fmt(line_height), head, 1)
    return head


def assemble(title, sections, margin, body_size, line_height):
    with open(HEAD, encoding="utf-8") as f:
        head = f.read()
    head = head.replace("{{TITLE}}", esc(title))
    head = apply_overrides(head, margin, body_size, line_height)
    return head + "\n".join(sections).strip() + "\n</body>\n</html>\n"


# ── 门禁 ──────────────────────────────────────────────────────────────────────
def run_gate(out_path, problems, warnings):
    if not os.path.isfile(REVIEW):
        warnings.append("门禁未执行：找不到 html-review")
        return
    proc = subprocess.run([sys.executable, "-B", REVIEW, "--html", out_path,
                           "--genre", "annual-report", "--require-page-furniture"],
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    out = (proc.stdout or "").strip()
    try:
        res = json.loads(out)
    except ValueError:
        warnings.append("门禁未执行：%s" % (proc.stderr or out).strip()[-300:])
        return
    if proc.returncode == 2:
        warnings.append("门禁未执行：exit 2")
        return
    for issue in res.get("actionable_feedback") or []:
        issue = str(issue)
        (warnings if "WARNING" in issue else problems).append(issue)


# ── 主流程 ────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="年报构建")
    ap.add_argument("--dir", required=True, help="work_dir（output/<request_id>）")
    ap.add_argument("--beautify", action="store_true",
                    help="已有年报美化：保留原文编号，缺节只报 warning，不插内部整理稿声明")
    ap.add_argument("--margin")
    ap.add_argument("--body-size", type=float)
    ap.add_argument("--line-height", type=float)
    args = ap.parse_args()

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    out_path = os.path.join(stage2, "formatted.html")
    holes = []
    try:
        meta = load_meta(stage2, holes)
        with open(os.path.join(stage2, "body.html"), encoding="utf-8") as f:
            body = f.read()
    except (OSError, ValueError) as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2

    problems, warnings = [], []
    if re.search(r"<style\b", body, re.I):
        warnings.append("body.html 里的 <style> 已忽略：年报版式固化在 source/head.html，"
                        "改页边距 / 字号 / 行距用 --margin / --body-size / --line-height")
        body = re.sub(r"<style\b[^>]*>.*?</style>", "", body, flags=re.S | re.I)
    body = re.sub(r"<!DOCTYPE[^>]*>|</?(?:html|head|body)\b[^>]*>", "", body, flags=re.I)
    if re.search(r"<section\b", body, re.I):
        warnings.append("body.html 里的 <section> 已拆除：顶层分节由脚本组装，"
                        '横向财务表用 <div data-landscape="1"> 包裹即可（layout.md §4）')
        body = re.sub(r"</?section\b[^>]*>", "", body, flags=re.I)

    entries = []
    body = number_headings(body, args.beautify, entries, SCHEMES[meta["kind"]])
    blocks = split_landscape(body, problems)
    tables_total = 0
    rendered = []
    for is_landscape, html in blocks:
        html, count = mark_tables(html, is_landscape)
        tables_total += count
        rendered.append((is_landscape, html))
    check(body, meta, args.beautify, tables_total, problems, warnings)

    sections = ['<section role="cover">\n%s\n</section>' % cover_html(meta),
                '<section role="cover">\n%s\n</section>' % statement_html(meta, args.beautify, holes)]
    if meta.get("toc", meta["kind"] != "mdna") and entries:
        sections.append('<section role="cover">\n%s\n</section>' % toc_html(entries))
    first_portrait = True
    for is_landscape, html in rendered:
        if not html:
            continue
        if not section_tail_ok(html):
            warnings.append("有一节以 </div> 之类的非平铺元素收尾：节尾垫一个 <p> 或 <table>，"
                            "否则前一节的分节符会丢（html_rules §3）")
        if is_landscape:
            sections.append('<section role="financials" data-orientation="landscape">\n%s\n</section>' % html)
        elif first_portrait:
            sections.append('<section role="body" data-page-restart="1">\n%s\n</section>' % html)
            first_portrait = False
        else:
            sections.append('<section role="body" data-orientation="portrait">\n%s\n</section>' % html)

    try:
        doc = assemble(doc_title(meta), sections, args.margin, args.body_size, args.line_height)
    except ValueError as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)

    body_holes = PLACEHOLDER.findall(body)
    if meta["data_source"] != "provided" and not args.beautify:
        warnings.append("meta.data_source 为 user_stated：正文数据无材料佐证，"
                        "交付说明必须写明「数据由用户口述、未经核对，使用前须与账套及审计底稿核对」")
    if holes:
        warnings.append("封面与声明页待填 %d 项（交付说明逐项列给用户）：%s"
                        % (len(holes), "、".join(holes[:8])))
    if body_holes:
        warnings.append("正文【待填】/【待核】%d 处（交付说明逐项列给用户）：%s"
                        % (len(body_holes), "、".join(body_holes[:6])))
    run_gate(out_path, problems, warnings)

    print(json.dumps({"ok": not problems, "out_path": out_path, "kind": meta["kind"],
                      "sections": len([e for e in entries if e[0] == 1]), "tables": tables_total,
                      "placeholders": len(holes) + len(body_holes),
                      "problems": problems, "warnings": warnings}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
