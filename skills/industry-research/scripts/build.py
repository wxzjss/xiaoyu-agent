#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""行业研究报告成稿构建（非持牌）：语义正文 + 要素 → 完整 HTML，并一次给出全部问题。

不印「证券研究报告」、不出投资评级与目标价、不挂分析师登记编码——本专家产出的是行业研究报告，
不是证券研究报告。数据可视化由模型自选形式（内置 .viz 组件可用），脚本只保证：
  1. 保留原文扩写：把 <div data-src-block> 占位回填成原文（--sources）；
  2. 补标记：封面（机构 / 报告身份 / 期号 / 大数字）、目录、章节条、三线表、数字列、
     图题注、资料来源注、`class` 含 viz 的可视化块原样保留（不改结构，避免画错）；
  3. 生成免责声明与数据说明；
  4. 套 head：配色注入 :root、页眉（机构名 · 行业研究）、页码；
  5. 检查：可视化块与引用、资料来源、标题用语、占位清单、html-review 门禁。

meta.json：{"type": "industry_deep", "title": "...", "org": "XX研究院",
            "category": "行业深度研究 | 电力设备", "subject": "AI 数据中心液冷",
            "period": "2026 年第 45 周（11.03—11.07）", "author": "研究部 · 先进制造组",
            "metrics": [["市场规模", "180 亿元"], ...], "market": "A股",
            "date": "2026 年 11 月 10 日", "palette": "靛蓝", "data_mode": "model_knowledge"}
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
COVER_PLACEHOLDER = os.path.join(HERE, "..", "source", "cover-placeholder.png")  # 浅色雾蓝丝绸，无文字
REVIEW = os.path.join(PLUGIN, "skills", "html-review", "scripts", "review_html.py")
EXPAND = os.path.join(PLUGIN, "scripts", "wb", "local", "expand")
PAGE_WIDTH_CM = 21.0

# 子类型：目录、是否必须标资料来源、封面是否带统计区间、可视化块下限
# viz_min 只约束「有几块数据可视化」（图表 / 数据条 / 大数字块都算），不约束用哪种形式
TYPES = {
    "industry_deep": dict(cover=True, toc=True, source_note=True,
                          label="行业深度研究", period=False, viz_min=3),
    "industry_weekly": dict(cover=True, toc=False, source_note=False,
                            label="行业跟踪周报", period=True, viz_min=1),
    "industry_note": dict(cover=True, toc=False, source_note=False,
                          label="行业数据点评", period=False, viz_min=1),
}

PALETTES = {
    "靛蓝": ("#1F3B63", "#C08B3E"),
    "深青": ("#14494F", "#D08A3C"),
    "墨绿": ("#14503C", "#B98A46"),
    "砖红": ("#8E3B36", "#C99A4E"),
    "藏青灰": ("#1F3A5F", "#8A7A5C"),
    "玄墨黑": ("#1F2329", "#A8823C"),
}
DEFAULT_PALETTE = "靛蓝"

# 标的市场 → (涨色, 跌色, 默认指数名)
MARKETS = {
    "A股": ("#C62828", "#1E7B4A", "沪深300指数"),
    "港股": ("#1E7B4A", "#C62828", "恒生指数"),
    "美股": ("#1E7B4A", "#C62828", "标普500指数"),
}


def today_text():
    d = datetime.date.today()
    return "%d 年 %d 月 %d 日" % (d.year, d.month, d.day)


# 免责声明四段（法定要素，写死不交给模型）
DISCLAIMER = [
    "本报告由{org}撰写，仅供阅读参考，不构成任何投资建议、要约或要约邀请，亦不构成对任何证券的推荐。",
    "本报告的数据与信息来源于公开资料及本报告测算，撰写方力求准确可靠，但不对其准确性与完整性作出保证；"
    "所载观点与数据可能在不事先通知的情况下调整。",
    "本报告不对具体证券给出投资评级或目标价。读者应结合自身情况独立判断并自行承担投资风险，"
    "不应将本报告作为投资决策的唯一依据。",
    "本报告版权归撰写方所有，未经书面许可，任何机构和个人不得以任何形式翻版、复制、发表或引用。",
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
            elif c.tag in UNWRAP and "data-src-block" not in c.attrs and "data-flowchart" not in c.attrs:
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
    if any(k in (t.attrs.get("class") or "") for k in ("viz", "callout")):
        if not any(e.tag in ("thead", "tbody") for e in t.children if isinstance(e, Node)):
            rows = t.find_all("tr")
            if rows:
                for e in list(t.children):
                    t.children.remove(e)
                thead = t.append(Node("thead"))
                thead.append(rows[0])
                tbody = t.append(Node("tbody"))
                for r in rows[1:]:
                    tbody.append(r)
        # 数据可视化块：模型自己排的结构（数据条 / 矩阵 / 时间轴 / 占比条），
        # 脚本不动 structure，只保证数值与来源由正文负责
        return None, t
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
def kpi_table(pairs, caption):
    """封面大数字块：一行 4 组，数值用大字，标签小字。"""
    pairs = [p for p in pairs if isinstance(p, (list, tuple)) and len(p) >= 2][:8]
    if not pairs:
        return None
    table = Node("table", {"class": "kpi-table"})
    tbody = table.append(Node("tbody"))
    for start in range(0, len(pairs), 4):
        tr = tbody.append(Node("tr"))
        row = pairs[start:start + 4]
        for label, value in row:
            td = tr.append(Node("td"))
            td.append(el("p", {"class": "kpi-value"}, str(value)))
            td.append(el("p", {"class": "kpi-label"}, str(label)))
    if caption:
        return el("div", {"class": "cover-metrics"}, el("p", {"class": "kpi-caption"}, caption), table)
    return table


def cover_section(meta, cfg):
    sec = el("section", {"role": "cover"})
    # 整页背景：data-cover-light 由转换引擎居中裁切、铺满整页且不压暗。
    # 必须是封面（也是全文档）第一张嵌入图。HTML 预览里它以通栏图片形式出现。
    sec.append(el("p", {"class": "cover-bg", "data-cover-light": "1"},
                  el("img", {"src": meta["cover"], "alt": "封面背景", "width": "620"})))
    brand = sec.append(el("div", {"class": "cover-brand"}))
    brand.append(el("p", {"class": "cover-org"}, (meta.get("org") or "").strip() or "【待填：发布机构全称】"))
    brand.append(el("p", {"class": "cover-doctype"}, "行业研究报告"))
    core = sec.append(el("div", {"class": "cover-core"}))
    core.append(el("p", {"class": "cover-category"}, meta.get("category") or cfg["label"]))
    period = (meta.get("period") or "").strip()
    if cfg["period"] and period:
        core.append(el("p", {"class": "cover-period"}, period))
    if meta.get("subject"):
        core.append(el("p", {"class": "cover-subject"}, meta["subject"]))
    core.append(el("p", {"class": "cover-title"}, meta["title"]))
    data = sec.append(el("div", {"class": "cover-data"}))
    pairs = meta.get("metrics") or []
    if pairs:
        data.append(kpi_table(pairs, (meta.get("period") or "").strip() or
                              ((meta.get("date") or "").strip() or today_text())))
    meta_lines = [("cover-analyst", "撰写：%s" % ((meta.get("author") or "").strip() or "【待填：撰写人 / 研究部】"))]
    if (meta.get("org") or "").strip():
        meta_lines.append(("", "机构：%s" % meta["org"].strip()))
    meta_lines.append(("", "发布日期：%s" % ((meta.get("date") or "").strip() or today_text())))
    block = sec.append(el("div", {"class": "cover-meta"}))
    for cls, text in meta_lines:
        block.append(el("p", {"class": cls} if cls else None, text))
    if meta.get("data_mode") != "provided":
        sec.append(el("p", {"class": "cover-notice"},
                      "数据说明：本报告数据来自模型已有信息，非实时取数；引用前请以统计局、行业协会与公司公告核对。"))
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


def legal_sections(meta, cfg):
    """免责声明（非持牌口径）：平铺段落收尾。"""
    out = [el("p", {"class": "disclaimer-title"}, "免责声明")]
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
                       ("LV2", _soft(primary, 0.45)), ("LV3", primary),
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


# 封面文字所在区域（按 A4 页面比例，x0, y0, x1, y1）：右上角 x>55%、y<20% 无文字，不查
COVER_TEXT_BOXES = ((0.06, 0.04, 0.55, 0.20), (0.06, 0.20, 0.94, 0.80))
COVER_MIN_MEAN = 220  # 文字区平均亮度下限（0–255）
COVER_MIN_P5 = 185    # 文字区最暗 5% 像素的亮度下限：防止局部深色块压住灰色辅助字
A4_RATIO = 210.0 / 297.0


def cover_lightness(path):
    """返回封面图文字区 (平均亮度, 5% 分位亮度)；没有 Pillow 或读图失败返回 None。
    先按引擎封面居中裁切方式裁到 A4 比例，测的就是铺满整页后文字底下的那块。"""
    try:
        from PIL import Image
    except ImportError:
        return None
    try:
        with Image.open(path) as im:
            g = im.convert("L")
    except (OSError, ValueError):
        return None
    w, h = g.size
    if w / float(h) > A4_RATIO:
        cw = int(round(h * A4_RATIO))
        g = g.crop(((w - cw) // 2, 0, (w - cw) // 2 + cw, h))
    else:
        ch = int(round(w / A4_RATIO))
        g = g.crop((0, (h - ch) // 2, w, (h - ch) // 2 + ch))
    g = g.resize((210, 297))
    hist = [0] * 256
    for box in COVER_TEXT_BOXES:
        part = g.crop(tuple(int(round(v * s)) for v, s in zip(box, (210, 297, 210, 297))))
        hist = [a + b for a, b in zip(hist, part.histogram())]
    total = float(sum(hist))
    mean = sum(i * n for i, n in enumerate(hist)) / total
    acc, p5 = 0, 0
    for i, n in enumerate(hist):
        acc += n
        if acc >= total * 0.05:
            p5 = i
            break
    return mean, p5


def resolve_cover(spec, warnings):
    """meta.cover → 实际使用的封面图。封面图只生成一次、必须是浅色：没写、生成失败（文件缺失 / 为空）、
    不是 PNG / JPEG、或文字区偏暗时直接用封面占位图，记入 warnings，不重试。"""
    path = spec.strip() if isinstance(spec, str) else ""
    if path.startswith("file://"):
        path = path[7:]
    if not path:
        reason = "meta.json 未写 cover"
    elif not os.path.isfile(path) or os.path.getsize(path) == 0:
        reason = "封面图生成失败或文件不存在（%s）" % path
    else:
        with open(path, "rb") as f:
            magic = f.read(8)
        if not (magic.startswith(b"\x89PNG") or magic.startswith(b"\xff\xd8")):
            reason = "封面图只支持 PNG / JPEG（%s）" % path
        else:
            light = cover_lightness(path)
            if light is None:
                warnings.append("封面背景未做浅色校验（缺 Pillow 或读图失败），请目视确认文字区是浅色：%s" % path)
                return os.path.abspath(path)
            mean, p5 = light
            if mean >= COVER_MIN_MEAN and p5 >= COVER_MIN_P5:
                return os.path.abspath(path)
            reason = ("生成的封面偏暗：文字区平均亮度 %d（须 ≥%d）、最暗 5%% 亮度 %d（须 ≥%d），深色文字会看不清"
                      % (mean, COVER_MIN_MEAN, p5, COVER_MIN_P5))
    warnings.append("占位图：封面背景（%s），已换成封面占位图" % reason)
    return os.path.abspath(COVER_PLACEHOLDER)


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
                         "--genre", "business-report", "--require-page-furniture"])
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
    ap = argparse.ArgumentParser(description="行业研究报告构建")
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
        palette_name, colors = resolve_palette(meta.get("palette"))
    except (OSError, ValueError) as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2

    problems, warnings = [], []
    sources = os.path.abspath(args.sources) if args.sources else ""
    if sources:
        body_html = inject_sources(body_html, sources, problems)
    body_html = fill_missing_images(body_html, warnings)
    meta["cover"] = resolve_cover(meta.get("cover"), warnings)

    if re.search(r"<style\b", body_html, re.I):
        warnings.append("body.html 里的 <style> 已忽略：版式由 source/head.html 固化，"
                        "换配色改 meta.json 的 palette")
    body_html = re.sub(r"<style\b[^>]*>.*?</style>", "", body_html, flags=re.S | re.I)

    org = (meta.get("org") or "").strip()
    if org in ("行业研究", "行业研究报告", "本公司") or org.startswith(("XX", "某某")):
        warnings.append("meta.json 的 org 是泛称「%s」：请写真实发布机构全称；不知道就留空，"
                        "封面显示待填、页眉只保留「行业研究」" % org)
    header = ("%s · 行业研究" % org) if org else "行业研究"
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
