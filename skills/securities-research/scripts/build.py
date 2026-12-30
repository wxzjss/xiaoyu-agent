#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""证券研究报告成稿构建（个股 + 行业）：语义正文 + 研报要素 → 完整 HTML，并一次给出全部问题。

模型只写 <work_dir>/stage2/body.html（语义正文：h1–h3 / p / table / img / ul，其中核心观点与
风险提示用 abstract-card 卡承载）和 meta.json；本脚本负责确定性部分：
  1. 保留原文扩写：把 <div data-src-block> 占位回填成原文（--sources）；
  2. 补标记：封面（品牌区 / 核心区 / 数据区 / 元信息区）、目录、章节条（h1 → 深底白字）、
     三线表（表头上下线 + 末行下线）、数字列右对齐、预测年列（2025E）斜体、图题注、
     资料来源注、评级语义色；
  3. 生成法定载明事项（暂行规定第八条）与评级说明（执业规范第十四条）、持股披露、免责声明，
     模型不写、不改；原文已有免责 / 评级说明时保留原文，不重复追加；
  4. 套 head：配色方案注入 :root、涨跌色按标的市场取值、页眉（机构名 · 证券研究报告）、页码；
  5. 检查：法定要素、标题用语、图表引用、占位清单、html-review 门禁。

meta.json：{"type": "stock_deep" | "stock_note" | "industry_deep" | "industry_weekly" | "industry_note",
            "title": "...", "org": "XX证券股份有限公司",
            "category": "公司深度研究 | 信息技术", "subject": "示例科技（688111.SH）",
            "rating": "买入", "rating_action": "维持", "target_price": "58.00", "price": "42.50",
            "price_date": "2025-10-20", "market": "A股", "benchmark": "沪深300",
            "metrics": [["股价", "42.50"], ...], "analyst": {"name": "...", "cert": "...", "contact": "..."},
            "qualification": "本公司具备中国证监会核准的证券投资咨询业务资格",
            "rating_scale": {"horizon": "12 个月", "rows": [["买入", "..."], ...]},
            "holdings_disclosure": "...",
            "period": "2026 年第 45 周（11.03—11.07）",   # 行业周报 / 月报必填
            "date": "2026 年 11 月 10 日", "palette": "券商蓝", "data_mode": "model_knowledge", "toc": true}
用法：python3 build.py --dir <work_dir> [--sources <sources_dir>] [--margin 上,右,下,左]
        [--beautify]
stdout：{"ok": bool, "out_path": "...", "type": "...", "problems": [...], "warnings": [...]}
退出码：0（含 ok=false）；2 输入缺失或格式错误
"""
import argparse
import datetime
import html as htmlmod
import json
import os
import re
import subprocess
import sys
import tempfile
from html.parser import HTMLParser

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts")))
import plugin_root  # noqa: E402

PLUGIN = plugin_root.find()  # 源码树比打包产物多一层 local/online，不能写死 ".."
HEAD = os.path.join(HERE, "..", "source", "head.html")
PLACEHOLDER = os.path.join(HERE, "..", "source", "placeholder.png")
REVIEW = os.path.join(PLUGIN, "skills", "html-review", "scripts", "review_html.py")
EXPAND = os.path.join(PLUGIN, "scripts", "wb", "local", "expand")
PAGE_WIDTH_CM = 21.0

# 子类型：是否有目录、评级体系、是否必须给目标价与盈利预测表、是否必须标资料来源
TYPES = {
    "stock_deep": dict(cover=True, toc=True, rate="stock", target_price=True,
                       forecast=True, source_note=True, label="公司深度研究", period=False),
    "stock_note": dict(cover=True, toc=False, rate="stock", target_price=False,
                       forecast=False, source_note=False, label="公司跟踪报告", period=False),
    "industry_deep": dict(cover=True, toc=True, rate="industry", target_price=False,
                          forecast=False, source_note=True, label="行业深度研究", period=False),
    "industry_weekly": dict(cover=True, toc=False, rate="industry", target_price=False,
                            forecast=False, source_note=False, label="行业跟踪周报", period=True),
    "industry_note": dict(cover=True, toc=False, rate="industry", target_price=False,
                          forecast=False, source_note=False, label="行业数据点评", period=False),
}

# 券商品牌配色（主色 / 辅色），与 references/layout.md §2 一致
PALETTES = {
    "券商蓝": ("#14497C", "#4A7CA8"),
    "深蓝金": ("#002B5C", "#A67C00"),
    "中国红": ("#A6192E", "#7A1220"),
    "藏青灰": ("#1F3A5F", "#5A6B7B"),
    "墨绿": ("#14503C", "#5F7A6B"),
    "玄墨黑": ("#1F2329", "#5C636A"),
}
DEFAULT_PALETTE = "券商蓝"

# 标的市场 → (涨色, 跌色, 默认评级基准)
MARKETS = {
    "A股": ("#C62828", "#1E7B4A", "沪深300指数"),
    "港股": ("#1E7B4A", "#C62828", "恒生指数"),
    "美股": ("#1E7B4A", "#C62828", "标普500指数"),
}

# 默认评级体系（执业规范第十四条只要求披露分类及含义；分类、阈值、期限由机构自定，
# meta.rating_scale 可整体覆盖）与评级语义色
DEFAULT_HORIZON = "6—12 个月"
RATINGS = {
    "stock": ("公司评级", [
        ("买入", "预计未来 6—12 个月内相对基准指数涨幅在 15% 以上"),
        ("增持", "预计未来 6—12 个月内相对基准指数涨幅在 5%—15% 之间"),
        ("中性", "预计未来 6—12 个月内相对基准指数涨幅在 -5%—5% 之间"),
        ("减持", "预计未来 6—12 个月内相对基准指数涨幅在 -15%—-5% 之间"),
        ("卖出", "预计未来 6—12 个月内相对基准指数跌幅在 15% 以上"),
    ]),
    "industry": ("行业评级", [
        ("看好", "预计未来 6—12 个月内行业指数相对基准指数涨幅在 5% 以上"),
        ("中性", "预计未来 6—12 个月内行业指数相对基准指数涨幅在 -5%—5% 之间"),
        ("看淡", "预计未来 6—12 个月内行业指数相对基准指数跌幅在 5% 以上"),
    ]),
}
RATING_CLASS = {"买入": "rating-buy", "强烈推荐": "rating-buy", "推荐": "rating-buy",
                "增持": "rating-hold", "谨慎增持": "rating-hold", "谨慎推荐": "rating-hold",
                "跑赢行业": "rating-buy", "优于大市": "rating-buy",
                "中性": "rating-neutral", "持有": "rating-neutral", "同步大市": "rating-neutral",
                "减持": "rating-sell", "卖出": "rating-sell", "回避": "rating-sell",
                "跑输行业": "rating-sell", "弱于大市": "rating-sell",
                "看好": "rating-buy", "超配": "rating-buy", "看淡": "rating-sell", "低配": "rating-sell"}

QUALIFICATION_PLACEHOLDER = "【待填：证券投资咨询业务资格说明】"


def rating_scale(meta, cfg, key=None):
    """返回 (表题, 期限, [(评级, 含义)])：报告主评级读 meta.rating_scale，重点公司表读
    meta.company_rating_scale。"""
    key = key or cfg["rate"]
    title, rows = RATINGS[key]
    spec = meta.get("rating_scale" if key == cfg["rate"] else "company_rating_scale")
    if not spec:
        return title, DEFAULT_HORIZON, rows
    if not isinstance(spec, dict) or not isinstance(spec.get("rows"), list) or len(spec["rows"]) < 2 \
            or not all(isinstance(r, (list, tuple)) and len(r) == 2 and all(isinstance(x, str) and x.strip()
                                                                            for x in r) for r in spec["rows"]):
        raise ValueError('meta.rating_scale / company_rating_scale 应为 {"horizon": "12 个月", '
                         '"rows": [["买入", "含义"], …]}（至少 2 档）')
    return title, (spec.get("horizon") or DEFAULT_HORIZON).strip(), [(a.strip(), b.strip()) for a, b in spec["rows"]]


def has_company_rating(body_html):
    """正文是否出现个股评级（行业报告的重点公司表）：表头含「评级」且单元格里有公司评级词。"""
    words = {name for name, _ in RATINGS["stock"][1]} | {"推荐", "持有", "回避"}
    for table in re.findall(r"<table\b.*?</table>", body_html, re.S | re.I):
        if "abstract-card" in table[:300]:
            continue
        head = re.search(r"<tr\b[^>]*>(.*?)</tr>", table, re.S | re.I)
        if not head or "评级" not in re.sub(r"<[^>]+>", "", head.group(1)):
            continue
        if words & set(re.findall(r"[\u4e00-\u9fff]{2,4}", re.sub(r"<[^>]+>", " ", table))):
            return True
    return False


def today_text():
    d = datetime.date.today()
    return "%d 年 %d 月 %d 日" % (d.year, d.month, d.day)


# 免责声明四段（法定要素，写死不交给模型）
DISCLAIMER = [
    "本报告由{org}制作，仅供本公司客户使用。本报告不构成对任何人的投资建议，亦不构成任何要约或要约邀请。"
    "本报告所载观点、估值与预测可能在不发出通知的情形下作出更改，投资者应自行判断并自行承担投资风险。",
    "本报告所载信息与数据来源于公开资料、公司公告及本公司研究测算，本公司力求准确可靠，但不对其准确性与完整性作出保证。"
    "本公司及关联机构可能持有本报告所述证券的仓位，可能为其提供或争取提供承销、财务顾问、做市等服务，投资者应知悉上述潜在利益冲突。",
    "本报告所载观点仅反映分析师出具本报告时的判断。分析师薪酬的任何部分与本公司具体业务收入无关联，分析师对本报告内容的客观性与独立性负责。"
    "本公司对本报告保留一切权利，未经书面许可，任何机构和个人不得以任何形式翻版、复制、发表或引用。",
    "市场有风险，投资需谨慎。投资者不应将本报告作为作出投资决策的唯一参考依据，亦不应因本报告而替代自身的独立判断。"
    "本报告版权归本公司所有，未经授权不得复制、转发或用于任何商业用途。",
]

# ── 最小 DOM（标准库 html.parser）─────────────────────────────────────────────
VOID = {"img", "br", "hr", "meta", "link", "input", "col", "wbr", "source"}
BLOCKS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "table", "div", "ul", "ol", "figure", "section"}
UNWRAP = {"html", "body", "section", "main", "article", "figure", "div"}
DROP = {"head", "style", "script", "nav", "title"}
CHART_CLASSES = {"ooxml-chart", "tdoc-chart-preserved"}  # 原生图表 figure 整块保留（html_rules.md §12）


class Node:
    def __init__(self, tag, attrs=None, parent=None):
        self.tag, self.attrs, self.children, self.parent = tag, dict(attrs or {}), [], parent

    def elements(self, *tags):
        return [c for c in self.children if isinstance(c, Node) and (not tags or c.tag in tags)]

    def find_all(self, tag):
        out = []
        for c in self.children:
            if isinstance(c, Node):
                if c.tag == tag:
                    out.append(c)
                out.extend(c.find_all(tag))
        return out

    def text(self):
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)

    def add_class(self, *names):
        have = self.attrs.get("class", "").split()
        self.attrs["class"] = " ".join(have + [n for n in names if n not in have])

    def classes(self):
        return set(self.attrs.get("class", "").split())

    def append(self, child):
        if isinstance(child, Node):
            child.parent = self
        self.children.append(child)
        return child


def el(tag, attrs=None, *children):
    node = Node(tag, attrs)
    for c in children:
        node.append(c)
    return node


class _Builder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.root = Node("#root")
        self.cur = self.root

    def _close_implied(self, tag):
        implied = {"p": BLOCKS, "li": {"li"}, "tr": {"tr"}, "td": {"td", "th", "tr"}, "th": {"td", "th", "tr"}}
        while self.cur.tag in implied and tag in implied[self.cur.tag]:
            self.cur = self.cur.parent

    def handle_starttag(self, tag, attrs):
        self._close_implied(tag)
        node = self.cur.append(Node(tag, [(k, v if v is not None else "") for k, v in attrs]))
        if tag not in VOID:
            self.cur = node

    def handle_startendtag(self, tag, attrs):
        self._close_implied(tag)
        self.cur.append(Node(tag, [(k, v if v is not None else "") for k, v in attrs]))

    def handle_endtag(self, tag):
        node = self.cur
        while node is not self.root and node.tag != tag:
            node = node.parent
        if node is not self.root:
            self.cur = node.parent

    def handle_data(self, data):
        self.cur.append(data)

    def handle_comment(self, data):
        m = re.fullmatch(r"\s*src:(b-\d+)\s*", data)
        if m:  # 原文锚点注释直接当占位
            self.cur.append(Node("div", [("data-src-block", m.group(1))]))


def parse(html):
    b = _Builder()
    b.feed(html)
    b.close()
    return b.root


def serialize(node):
    if isinstance(node, str):
        return htmlmod.escape(node, quote=False)
    attrs = "".join(' %s="%s"' % (k, htmlmod.escape(v, quote=True)) for k, v in node.attrs.items())
    if node.tag in VOID:
        return "<%s%s>" % (node.tag, attrs)
    inner = "".join(serialize(c) for c in node.children)
    return "<%s%s>%s</%s>" % (node.tag, attrs, inner, node.tag)


def norm(s):
    return re.sub(r"\s+", "", s)


def plain(text):
    return re.sub(r"\s+", "", text or "")


# ── 顶层块整理 ────────────────────────────────────────────────────────────────
def top_blocks(root):
    """拍平成顶层块序列：去掉 section/div 包裹、模型写的目录与样式，裸文字包成 <p>。"""
    out = []

    def walk(node):
        for c in node.children:
            if isinstance(c, str):
                if c.strip():
                    out.append(el("p", None, c.strip()))
            elif c.tag in DROP:
                continue
            elif c.tag == "figure" and CHART_CLASSES & set(c.attrs.get("class", "").split()):
                out.append(c)
            elif c.tag in UNWRAP and "data-src-block" not in c.attrs:
                walk(c)
            elif "data-src-block" in c.attrs:
                out.append(c)
            elif c.tag == "img":
                out.append(el("p", None, c))
            else:
                out.append(c)

    walk(root)
    return out


def only_images(node):
    if node.tag != "p":
        return False
    imgs = node.find_all("img")
    return bool(imgs) and not norm(node.text())


_NUM = re.compile(r"^[\s(（]*[-+−]?[\d.,，]+[%‰]?[)）*]*\s*$")
_E_COL = re.compile(r"(?:19|20)\d{2}\s*[Ee]")
_CAP_TABLE = re.compile(r"^\s*表\s*[A-Z]?\d")
_CAP_FIGURE = re.compile(r"^\s*图\s*[A-Z]?\d")
_NOTE = re.compile(r"^\s*(注[:：]|资料来源)")


def is_card(node):
    return node.tag == "table" and "abstract-card" in node.classes()


def make_card(t):
    """核心观点 / 风险提示卡：确保 tbody > tr > td 结构，首个短段落作卡标题。"""
    rows = t.find_all("tr")
    body = rows[0].elements("td", "th") if rows else []
    if body:
        cells = [c for c in body if norm(c.text())]
        inner = cells[0] if cells else body[0]
    else:  # 模型直接写 <table><p>…</p></table>
        inner = Node("td")
        for c in list(t.children):
            if isinstance(c, Node) and c.tag in ("tbody", "thead"):
                continue
            inner.append(c)
        t.children = []
    ps = inner.elements("p")
    if not any("card-title" in p.classes() for p in ps) and ps:
        first = ps[0]
        text = norm(first.text())
        if len(text) <= 10 and ("观点" in text or "风险" in text or "提示" in text):
            first.add_class("card-title")
    new = Node("table", t.attrs)
    td = el("td", None, *inner.children)
    new.append(el("tbody", None, el("tr", None, td)))
    return new


def make_table(t, caption_text=None):
    """三线表：补齐 thead/tbody，表头改 th，数字列右对齐，预测年列斜体，末行加下线。

    返回 (表题节点或 None, 表格节点)。表题用平铺段落而不是 <caption>：转换引擎对 caption
    的支持不明确，且表题要在表上方独立成段。
    """
    rows = t.find_all("tr")
    if not rows:
        return None, t
    cap = next(iter(t.elements("caption")), None)
    caption_text = (caption_text or (cap.text().strip() if cap is not None else "")).strip()
    head = [r for r in rows if r.parent is not None and r.parent.tag == "thead"] or [rows[0]]
    body = [r for r in rows if r not in head]
    e_cols = {idx for idx, cell in enumerate(head[-1].elements("td", "th")) if _E_COL.search(cell.text())}
    for r in head:
        for cell in r.elements("td", "th"):
            cell.tag = "th"
            cell.attrs.pop("class", None)
    for r in body:
        for idx, cell in enumerate(r.elements("td", "th")):
            cell.tag = "td"
            cell.attrs.pop("class", None)
            if idx == 0:
                cell.add_class("td-left")
            elif _NUM.match(cell.text()):
                cell.add_class("td-num")
            if idx in e_cols and _NUM.match(cell.text()):
                cell.add_class("estimated")
    if body:
        for cell in body[-1].elements("td"):
            cell.add_class("td-last")
    new = Node("table", {"class": "three-line-table"})
    thead = new.append(Node("thead"))
    for r in head:
        thead.append(r)
    tbody = new.append(Node("tbody"))
    for r in body:
        tbody.append(r)
    return (el("p", {"class": "table-caption"}, caption_text) if caption_text else None), new


def make_figure(p, blocks, i, out):
    p.attrs = {"class": "figure-img"}
    for img in p.find_all("img"):
        img.attrs.pop("height", None)
        img.attrs.setdefault("width", "535")
    out.append(p)
    nxt = blocks[i + 1] if i + 1 < len(blocks) else None
    if nxt is not None and nxt.tag == "p" and _CAP_FIGURE.match(nxt.text()):
        for img in p.find_all("img"):
            if not img.attrs.get("alt", "").strip():
                img.attrs["alt"] = nxt.text().strip()
        return
    alt = next((img.attrs.get("alt", "") for img in p.find_all("img") if img.attrs.get("alt")), "")
    if alt:
        out.append(el("p", {"class": "figure-caption"}, alt.strip()))


def enrich(blocks):
    """逐块补 class，返回整理后的块序列。"""
    out = []
    after = None  # 上一个块是图 / 表时，紧随的"注：/资料来源："段落是图表注
    i = 0
    while i < len(blocks):
        b = blocks[i]
        nxt = blocks[i + 1] if i + 1 < len(blocks) else None
        if b.tag == "h1":
            b.add_class("section-header")
            out.append(b)
            after = None
        elif b.tag in ("h2", "h3"):
            out.append(b)
            after = None
        elif b.tag == "table" and is_card(b):
            out.append(make_card(b))
            after = "card"
        elif b.tag == "table":
            for node in make_table(b):
                if node is not None:
                    out.append(node)
            after = "table"
        elif b.tag == "p" and _CAP_TABLE.match(b.text()) and nxt is not None and nxt.tag == "table":
            for node in make_table(nxt, b.text().strip()):
                if node is not None:
                    out.append(node)
            after, i = "table", i + 1
        elif b.tag == "figure":  # 原生图表：结构由 chart_html.md 约束，原样保留，题注在 figcaption 里
            out.append(b)
            after = "figure"
        elif only_images(b):
            make_figure(b, blocks, i, out)
            after = "figure"
        elif b.tag == "p" and after == "figure" and _CAP_FIGURE.match(b.text()):
            b.attrs = {"class": "figure-caption"}
            out.append(b)
        elif b.tag == "p" and after in ("figure", "table", "card") and _NOTE.match(b.text()):
            b.attrs = {"class": "figure-note" if after == "figure" else "data-source"}
            out.append(b)
            after = None
        else:
            out.append(b)
            after = None
        i += 1
    style_legal_blocks(out)
    return out


# ── 封面 / 目录 / 法定要素 ────────────────────────────────────────────────────
def _rating_class(rating):
    return RATING_CLASS.get(rating, "rating-neutral")


def metrics_table(pairs, caption):
    rows = [list(r) for r in pairs if isinstance(r, (list, tuple)) and len(r) >= 2]
    if not rows:
        return None
    per_row = 4  # 一行 4 组「标签 + 数值」
    table = Node("table", {"class": "metrics-table"})
    colspan = str(2 * min(len(rows), per_row))
    table.append(el("thead", None, el("tr", None, el("th", {"colspan": colspan}, caption))))
    tbody = table.append(Node("tbody"))
    for start in range(0, len(rows), per_row):
        tr = tbody.append(Node("tr"))
        for label, value in rows[start:start + per_row]:
            tr.append(el("td", {"class": "m-label"}, str(label)))
            tr.append(el("td", {"class": "m-value"}, str(value)))
    return table


def cover_section(meta, cfg):
    sec = el("section", {"role": "cover"})
    sec.append(el("p", {"class": "cover-org"}, meta.get("org") or "【待填：发布机构全称】"))
    sec.append(el("p", {"class": "cover-doctype"}, "证券研究报告"))
    core = sec.append(el("div", {"class": "cover-core"}))
    category = meta.get("category") or cfg["label"]
    core.append(el("p", {"class": "cover-category"}, category))
    period = (meta.get("period") or "").strip()
    if cfg["period"] and period:
        core.append(el("p", {"class": "cover-period"}, period))
    if meta.get("subject"):
        core.append(el("p", {"class": "cover-subject"}, meta["subject"]))
    rating = (meta.get("rating") or "").strip()
    if rating:
        text = rating + ("（%s）" % meta["rating_action"] if meta.get("rating_action") else "")
        core.append(el("p", {"class": "cover-rating " + _rating_class(rating)}, text))
    core.append(el("p", {"class": "cover-title"}, meta["title"]))
    data = sec.append(el("div", {"class": "cover-data"}))
    stamp = period if cfg["period"] and period else ((meta.get("price_date") or "").strip() or today_text())
    caption = "核心指标（%s）" % stamp if cfg["rate"] == "industry" else "核心指标（%s收盘）" % stamp
    table = metrics_table(meta.get("metrics") or [], caption)
    if table is not None:
        data.append(table)
    # 暂行规定第八条：(三) 资格说明 (四) 分析师姓名及登记编码 (五) 发布时间——缺项留占位，不省略
    meta_lines = []
    analyst = meta.get("analyst") if isinstance(meta.get("analyst"), dict) else {}
    meta_lines.append(("cover-analyst", "分析师：%s" % (analyst.get("name") or "【待填：分析师姓名】")))
    meta_lines.append(("", "登记编码：%s" % (analyst.get("cert") or "【待填：分析师登记编码】")))
    if analyst.get("contact"):
        meta_lines.append(("", "联系方式：%s" % analyst["contact"]))
    meta_lines.append(("", (meta.get("qualification") or "").strip() or QUALIFICATION_PLACEHOLDER))
    meta_lines.append(("", "发布日期：%s" % ((meta.get("date") or "").strip() or today_text())))
    box = sec.append(el("div", {"class": "cover-meta"}))
    for cls, text in meta_lines:
        box.append(el("p", {"class": cls} if cls else None, text))
    if meta.get("data_mode", "model_knowledge") != "provided":
        sec.append(el("p", {"class": "cover-notice"},
                      "数据说明：本报告所引数据基于模型已有信息（非实时），不代表最新披露，"
                      "请以公司公告、交易所及 Wind 等官方渠道数据为准。"))
    return sec


def toc_section(headings):
    root = el("ol", {"class": "toc-list"})
    last = None
    for h in headings:
        a = el("a", {"href": "#" + h.attrs["id"]}, h.text().strip())
        if h.tag == "h1" or last is None:
            last = root.append(el("li", None, a))
        else:
            sub = last.elements("ol")
            sub = sub[0] if sub else last.append(el("ol"))
            sub.append(el("li", None, a))
    return el("section", {"role": "cover"},
              el("nav", {"class": "doc-toc", "aria-label": "文档目录"},
                 el("p", {"class": "toc-title"}, "目　录"), root))


LEGAL_TITLES = {"免责声明": "disclaimer-title", "分析师声明": "disclaimer-title",
                "投资评级说明": "rating-title", "评级说明": "rating-title"}


def has_legal(blocks):
    for b in blocks:
        if b.tag in ("p", "h1", "h2") and norm(b.text()) in LEGAL_TITLES:
            return True
    return False


def style_legal_blocks(blocks):
    """原文自带免责声明 / 评级说明时（美化场景）套 class 并降为平铺段落，不改文字。

    标题若是原文的 h1/h2，一并转成 p：研报目录只收正文一二级标题，法定要素不进目录。
    """
    mode = None
    for b in blocks:
        if b.tag in ("h1", "h2", "h3"):
            text = norm(b.text())
            mode = LEGAL_TITLES.get(text)
            if mode:
                b.tag = "p"
                b.attrs = {"class": mode}
                continue
            mode = None
            continue
        if b.tag != "p":
            mode = None
            continue
        text = norm(b.text())
        if text in LEGAL_TITLES:
            b.attrs = {"class": LEGAL_TITLES[text]}
            mode = LEGAL_TITLES[text]
        elif mode == "disclaimer-title" and text:
            b.add_class("disclaimer")


def rating_table(title, rows):
    out = [el("p", {"class": "table-caption"}, title)]
    table = Node("table", {"class": "three-line-table"})
    thead = table.append(Node("thead"))
    thead.append(el("tr", None, el("th", {"class": "td-left"}, "评级"), el("th", {"class": "td-left"}, "含义")))
    tbody = table.append(Node("tbody"))
    for n, (name, meaning) in enumerate(rows):
        tr = tbody.append(Node("tr"))
        tr.append(el("td", {"class": "td-left"}, name))
        tr.append(el("td", {"class": "td-left" + (" td-last" if n == len(rows) - 1 else "")}, meaning))
    out.append(table)
    return out


def legal_sections(meta, cfg):
    """评级说明（执业规范第十四条）+ 持股披露（如有）+ 免责声明：由脚本生成，平铺块级元素收尾。"""
    out = []
    title, horizon, rows = rating_scale(meta, cfg)
    benchmark = meta.get("benchmark") or MARKETS[meta.get("market") or "A股"][2]
    out.append(el("p", {"class": "rating-title"}, "投资评级说明"))
    if cfg["rate"] == "industry":
        out.append(el("p", {"class": "rating-note"},
                      "以报告发布日后的 %s内行业指数相对同期%s的涨跌幅为基准，行业评级说明如下表。"
                      % (horizon, benchmark)))
        out += rating_table(title, rows)
        if cfg.get("company_block"):
            ctitle, chorizon, crows = rating_scale(meta, cfg, "stock")
            out.append(el("p", {"class": "rating-note"},
                          "文中重点公司评级以报告发布日后的 %s内公司股价相对同期%s的涨跌幅为基准，说明如下表。"
                          % (chorizon, benchmark)))
            out += rating_table(ctitle, crows)
    else:
        out.append(el("p", {"class": "rating-note"},
                      "以报告发布日后的 %s内公司股价相对同期%s的涨跌幅为基准，评级说明如下表。" % (horizon, benchmark)))
        out += rating_table(title, rows)
    holdings = (meta.get("holdings_disclosure") or "").strip()
    if holdings:
        out.append(el("p", {"class": "disclaimer-title"}, "重要披露"))
        out.append(el("p", {"class": "disclaimer"}, holdings))
        out.append(el("p", {"class": "disclaimer"}, "提请投资者在阅读和使用本报告时充分考虑以上披露信息及其可能带来的利益冲突。"))
    out.append(el("p", {"class": "disclaimer-title"}, "免责声明"))
    org = meta.get("org") or "本公司"
    custom = (meta.get("disclaimer") or "").strip()
    paragraphs = [custom] if custom else DISCLAIMER
    for para in paragraphs:
        out.append(el("p", {"class": "disclaimer"}, para.replace("{org}", org)))
    return out


# ── head 覆盖参数 ─────────────────────────────────────────────────────────────
def set_margin(head, spec):
    try:
        top, right, bottom, left = (float(x) for x in spec.split(","))
    except ValueError:
        raise ValueError("--margin 格式应为 上,右,下,左（cm），如 2.2,2.2,2,2.2")
    if not all(0 <= x < 8 for x in (top, right, bottom, left)):
        raise ValueError("--margin 每边应在 0–8cm 之间")
    fmt = lambda x: ("%.2f" % x).rstrip("0").rstrip(".") + "cm"  # noqa: E731
    head = re.sub(r"(@page\b[^{]*\{\s*margin:\s*)[^;]*",
                  lambda m: m.group(1) + " ".join(fmt(x) for x in (top, right, bottom, left)), head)
    width = fmt(PAGE_WIDTH_CM - left - right)
    return re.sub(r"(?m)^(\s*--page-content-width\s*:\s*)[^;]*;", lambda m: m.group(1) + width + ";", head)


def _on_color(hex_color):
    r, g, b = (int(hex_color[i:i + 2], 16) / 255.0 for i in (1, 3, 5))
    return "#FFFFFF" if 0.299 * r + 0.587 * g + 0.114 * b < 0.6 else "#1A1A1A"


def _soft(hex_color, keep=0.08):
    rgb = [int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]
    return "#%02X%02X%02X" % tuple(round(c * keep + 255 * (1 - keep)) for c in rgb)


def resolve_palette(spec):
    hexed = re.compile(r"^#[0-9A-Fa-f]{6}$")
    if spec in (None, "", {}):
        spec = DEFAULT_PALETTE
    if isinstance(spec, str):
        if spec not in PALETTES:
            raise ValueError("meta.palette 没有方案「%s」，可用：%s；或写成 [\"#主色\", \"#辅色\"]"
                             % (spec, " / ".join(PALETTES)))
        return spec, PALETTES[spec]
    if isinstance(spec, list) and 1 <= len(spec) <= 2 and all(isinstance(c, str) and hexed.match(c) for c in spec):
        colors = list(spec) + [spec[-1]] * (2 - len(spec))
        return "自定义", tuple(c.upper() for c in colors)
    raise ValueError("meta.palette 应为方案名或 1–2 个 #RRGGBB 色值，如 [\"#14497C\", \"#4A7CA8\"]")


def page_boxes(header):
    boxes = []
    if header:
        boxes.append('@top-center { content: "%s"; }' % re.sub(r"[\"\\{};<>]", "", header))
    boxes.append("@bottom-center { content: counter(page); }")
    return "".join("\n  " + x for x in boxes)


def assemble(meta, colors, body_html, extra_css, header, margin=None):
    with open(HEAD, encoding="utf-8") as f:
        head = f.read()
    primary, secondary = colors
    up, down, _bench = MARKETS.get(meta.get("market") or "A股", MARKETS["A股"])
    for key, value in (("PRIMARY", primary), ("SECONDARY", secondary), ("SOFT", _soft(primary)),
                       ("ON_PRIMARY", _on_color(primary)), ("UP", up), ("DOWN", down)):
        head = head.replace("{{%s}}" % key, value)
    head = head.replace("{{PAGE_BOXES}}", page_boxes(header))
    head = head.replace("{{EXTRA_CSS}}", extra_css.replace("</", "<\\/"))
    head = head.replace("{{TITLE}}", htmlmod.escape(meta["title"]))
    if margin:
        head = set_margin(head, margin)
    return head + body_html.strip() + "\n</body>\n</html>\n"


def build_body(meta, cfg, blocks, beautify=False, warnings=None):
    content = enrich(blocks)
    for n, b in enumerate([x for x in content if x.tag in ("h1", "h2")], 1):
        b.attrs = dict([("id", "section-%d" % n)] + [(k, v) for k, v in b.attrs.items() if k != "id"])
    sections = [cover_section(meta, cfg)]
    if cfg["toc"]:
        heads = [b for b in content if b.tag in ("h1", "h2")]
        if heads:
            sections.append(toc_section(heads))
    body_nodes = list(content)
    legal_in_body = has_legal(content)
    if not legal_in_body:
        body_nodes += legal_sections(meta, cfg)
    elif not beautify and warnings is not None:
        warnings.append("body.html 里写了免责声明 / 投资评级说明，已按原文保留而未追加脚本版本："
                        "研报的法定文本应由脚本生成，删掉正文里的这两项后重跑")
    body = el("section", {"role": "body", "data-page-restart": "1"})
    for b in body_nodes:
        body.append(b)
    sections.append(body)
    return "\n".join(serialize(s) for s in sections)


# ── 原文回填 / 图占位 / 门禁 ──────────────────────────────────────────────────
def _run_json(cmd):
    proc = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, universal_newlines=True)
    out = (proc.stdout or "").strip()
    try:
        return proc.returncode, json.loads(out)
    except ValueError:
        for line in reversed(out.splitlines()):
            try:
                return proc.returncode, json.loads(line)
            except ValueError:
                continue
    return proc.returncode, {"error": (proc.stderr or out).strip()[-300:]}


def inject_sources(body_html, sources, problems):
    blocks = os.path.join(sources, "source_blocks.json")
    if not os.path.isfile(blocks):
        return body_html
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, "draft.html"), os.path.join(tmp, "injected.html")
        with open(src, "w", encoding="utf-8") as f:
            f.write(re.sub(r"<!--\s*src:(b-\d+)\s*-->", r'<div data-src-block="\1"></div>', body_html))
        _, res = _run_json([sys.executable, "-B", os.path.join(EXPAND, "inject_source_blocks.py"),
                            "--html", src, "--source-blocks", blocks, "--out", dst])
        if os.path.isfile(dst):
            with open(dst, encoding="utf-8") as f:
                body_html = f.read()
    if res.get("missing_placeholders"):
        problems.append("body.html 里这些占位在原文中不存在，删掉：%s" % ", ".join(res["missing_placeholders"]))
    if res.get("unused_blocks"):
        problems.append("原文块漏了占位，按 source_view.md 的顺序补上 <div data-src-block=\"…\"></div>：%s"
                        % ", ".join(res["unused_blocks"]))
    if res.get("error"):
        problems.append("原文回填失败：%s" % res["error"])
    return body_html


_IMG = re.compile(r"<img\b[^>]*>", re.I)


def fill_missing_images(body_html, warnings):
    def repl(m):
        tag = m.group(0)
        src = re.search(r'\bsrc\s*=\s*"([^"]*)"', tag)
        path = htmlmod.unescape(src.group(1)) if src else ""
        if path.startswith("file://"):
            path = path[7:]
        if re.match(r"^[a-z]+:", path, re.I) or (path and os.path.isfile(path) and os.path.getsize(path) > 0):
            return tag
        alt = re.search(r'\balt\s*=\s*"([^"]*)"', tag)
        warnings.append("占位图：%s（%s）" % (htmlmod.unescape(alt.group(1)) if alt else "无图题", path or "无 src"))
        new_src = 'src="%s"' % os.path.abspath(PLACEHOLDER)
        return tag.replace(src.group(0), new_src) if src else tag.replace("<img", "<img " + new_src, 1)

    return _IMG.sub(repl, body_html)


_PAGE_NO_ONLY = re.compile(r"^[\s\d第页共/\-—–.,·]*$|^\s*page\s*\d+(\s*of\s*\d+)?\s*$", re.I)


def load_header_footer(sources):
    path = os.path.join(sources or "", "source_header_footer.json")
    if not sources or not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as f:
        hf = json.load(f)
    return {key: [x for x in hf.get(key) or [] if isinstance(x, dict)
                  and not _PAGE_NO_ONLY.match(x.get("text") or "")] for key in ("headers", "footers")}


def check_source_kept(out_path, sources, hf, problems):
    blocks = os.path.join(sources, "source_blocks.json")
    if not os.path.isfile(blocks):
        return
    with tempfile.TemporaryDirectory() as tmp:
        cmd = [sys.executable, "-B", os.path.join(EXPAND, "check_source_kept.py"), "--html", out_path,
               "--source-blocks", blocks]
        if hf:
            hf_path = os.path.join(tmp, "header_footer.json")
            with open(hf_path, "w", encoding="utf-8") as f:
                json.dump(hf, f, ensure_ascii=False)
            cmd += ["--source-header-footer", hf_path]
        rc, res = _run_json(cmd)
    if rc != 0:
        missing = res.get("missing") or []
        ids = ", ".join(sorted({m.get("id", "?") for m in missing if isinstance(m, dict)})) or res.get("error", "")
        problems.append("原文文字缺失（检查对应块的占位是否被删或改写）：%s" % ids)


# 只豁免 DT-01：配色方案本身就是 :root 里的色值，不是"正文裸色值"
SKIP_CODES = ("[DT-01]",)


def run_gate(out_path, problems, warnings, beautify=False):
    rc, res = _run_json([sys.executable, "-B", REVIEW, "--html", out_path,
                         "--genre", "stock-research", "--require-page-furniture"])
    if rc == 2 or (rc != 0 and "actionable_feedback" not in res):
        warnings.append("门禁未执行：%s" % (res.get("error") or "exit %d" % rc))
        return
    for issue in res.get("actionable_feedback") or []:
        issue = str(issue)
        if any(code in issue for code in SKIP_CODES):
            continue
        # 美化模式不改原文结构：原文没有摘要卡 / 风险卡时按原样保留，降级为 warning
        soft = beautify and any(code in issue for code in ("[SR-01]", "[SR-02]", "[SR-03]"))
        (warnings if "WARNING" in issue or soft else problems).append(issue)


# ── 主流程 ────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser(description="证券研究报告构建")
    ap.add_argument("--dir", required=True, help="work_dir（output/<request_id>）")
    ap.add_argument("--sources", default="")
    ap.add_argument("--margin")
    ap.add_argument("--beautify", action="store_true")
    args = ap.parse_args()

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    out_path = os.path.join(stage2, "formatted.html")
    try:
        with open(os.path.join(stage2, "body.html"), encoding="utf-8") as f:
            body_html = f.read()
        with open(os.path.join(stage2, "meta.json"), encoding="utf-8") as f:
            meta = json.load(f)
        if not isinstance(meta, dict) or meta.get("type") not in TYPES:
            raise ValueError("meta.json 需要 type（%s）和 title" % " / ".join(TYPES))
        if not (meta.get("title") or "").strip():
            raise ValueError("meta.json 需要 title")
        cfg = dict(TYPES[meta["type"]])
        if "toc" in meta:
            cfg["toc"] = bool(meta["toc"])
        cfg["ratings"] = [name for name, _ in rating_scale(meta, cfg)[2]]
        cfg["company_block"] = cfg["rate"] == "industry" and has_company_rating(body_html)
        palette_name, colors = resolve_palette(meta.get("palette"))
    except (OSError, ValueError) as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2

    problems, warnings = [], []
    sources = os.path.abspath(args.sources) if args.sources else ""
    if sources:
        body_html = inject_sources(body_html, sources, problems)
    body_html = fill_missing_images(body_html, warnings)

    if re.search(r"<style\b", body_html, re.I):
        warnings.append("body.html 里的 <style> 已忽略：研报版式由 source/head.html 固化，"
                        "换配色改 meta.json 的 palette")
    body_html = re.sub(r"<style\b[^>]*>.*?</style>", "", body_html, flags=re.S | re.I)

    org = (meta.get("org") or "").strip()
    header = ("%s · 证券研究报告" % org) if org else "证券研究报告"
    try:
        doc = assemble(meta, colors, build_body(meta, cfg, top_blocks(parse(body_html)), args.beautify, warnings),
                   "", header, args.margin)
    except ValueError as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)

    sys.path.insert(0, HERE)
    from check_report import check  # noqa: E402
    found, found_warnings = check(meta, doc, cfg, args.beautify)
    problems += found
    warnings += found_warnings
    if sources:
        check_source_kept(out_path, sources, load_header_footer(sources), problems)
    run_gate(out_path, problems, warnings, args.beautify)
    print(json.dumps({"ok": not problems, "out_path": out_path, "type": meta["type"],
                      "palette": palette_name, "problems": problems, "warnings": warnings}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
