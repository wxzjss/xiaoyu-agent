#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""已有营销文案美化：把 docx 提取出的 HTML 清洗成正文 body.html（供 build.py 使用）。

去掉全部样式和 class，只留 h1–h3 / p / ul / ol / table / img 与行内强调；图片改绝对路径；原文目录丢弃。
输出每块编号的大纲，供模型决定删除哪些块（原封面等）、哪些块改成标题。

用法：python3 extract_body.py --html <提取出的 HTML> --dir <work_dir> [--drop 0-3,25] [--retag 5=h1,9=h2,30=p]
stdout：{"success": true, "body_path": "...", "chars": N, "images": N, "tables": N,
         "outline": ["[3] h1 产品亮点", "[7] p? 一、限时福利", ...], "blocks": ["[0] p 品牌名", ...]}
  outline 列出全部标题和疑似标题（p?）；blocks 列出前 40 块的开头文字。
"""
import argparse
import html as htmlmod
import json
import os
import re
import sys
from html.parser import HTMLParser

VOID = {"img", "br", "hr", "meta", "link", "input", "col", "wbr", "source"}
BLOCKS = {"p", "h1", "h2", "h3", "h4", "h5", "h6", "table", "div", "ul", "ol", "figure", "section"}
INLINE = {"strong", "b", "em", "i", "sup", "sub", "br"}
KEEP_ATTR = {"td": ("colspan", "rowspan"), "th": ("colspan", "rowspan")}
CONTENT_WIDTH_PX = 643
HEADING_LIKE = re.compile(r"^([一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|0?\d[.、．]\s*\S|\d{2}\s|[A-Z]{2,}\s)")
TOC_LINE = re.compile(r"(\.{3,}|…{2,}|·{3,})\s*\d+\s*$|^\s*目\s*录\s*$")


# ── 最小 DOM（标准库 html.parser）─────────────────────────────────────────────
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


# ── 清洗 ──────────────────────────────────────────────────────────────────────
def _style(node):
    return node.attrs.get("style", "").replace(" ", "").lower()


def _width_px(img):
    m = re.search(r"width:([\d.]+)px", _style(img)) or re.match(r"([\d.]+)", img.attrs.get("width", ""))
    return min(CONTENT_WIDTH_PX, round(float(m.group(1)))) if m else CONTENT_WIDTH_PX


def clean_inline(node, base):
    out = []
    for c in node.children:
        if isinstance(c, str):
            out.append(c)
            continue
        if c.tag == "img":
            src = c.attrs.get("src", "")
            if src and not re.match(r"^(/|[a-z]+:)", src, re.I):
                src = os.path.normpath(os.path.join(base, src))
            out.append(Node("img", [("src", src), ("alt", c.attrs.get("alt", "")), ("width", str(_width_px(c)))]))
            continue
        kids = clean_inline(c, base)
        style, tag = _style(c), c.tag
        if tag == "span" and "vertical-align:super" in style:
            tag = "sup"
        elif tag == "span" and "vertical-align:sub" in style:
            tag = "sub"
        elif tag == "span" and re.search(r"font-weight:(bold|[6-9]00)", style):
            tag = "strong"
        if tag in INLINE:
            n = Node({"b": "strong", "i": "em"}.get(tag, tag))
            for k in kids:
                n.append(k)
            out.append(n)
        else:
            out.extend(kids)
    return out


def has_text(nodes):
    return any((isinstance(n, str) and n.strip()) or (isinstance(n, Node) and (n.tag == "img" or has_text(n.children)))
               for n in nodes)


def _only_imgs(inline):
    imgs = [k for k in inline if isinstance(k, Node) and k.tag == "img"]
    rest = el("x", None, *[k for k in inline if not (isinstance(k, Node) and k.tag == "img")]).text().strip()
    return imgs if imgs and not rest else None


def table_to_block(t, base):
    table = Node("table")
    for row in t.find_all("tr"):
        tr = table.append(Node("tr"))
        cells = row.elements("td", "th")
        for img in row.find_all("img"):  # 单元格内的图按列宽收窄
            img.attrs["width"] = str(min(_width_px(img), CONTENT_WIDTH_PX // max(1, len(cells)) - 12))
            img.attrs.pop("style", None)
        for c in cells:
            cell = tr.append(Node(c.tag, [(k, v) for k, v in c.attrs.items() if k in KEEP_ATTR[c.tag] and v not in ("", "1")]))
            for kid in c.children:  # 单元格内每段保留为 <p>
                inline = clean_inline(kid, base) if isinstance(kid, Node) and kid.tag == "p" else clean_inline(el("x", None, kid), base)
                if has_text(inline):
                    cell.append(el("p", None, *inline))
    return table


def blocks_of(node, base, out):
    for c in node.children:
        if isinstance(c, str):
            if c.strip():
                out.append(el("p", None, c.strip()))
            continue
        tag = c.tag
        if tag in ("head", "style", "script", "nav", "title", "meta"):
            continue
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            text = el("x", None, *clean_inline(c, base)).text().strip()
            if text:
                out.append(el("h%d" % min(int(tag[1]), 3), None, text))
        elif tag == "p":
            if c.attrs.get("data-style-name", "").lower().startswith("toc"):
                continue
            inline = clean_inline(c, base)
            if has_text(inline) and not TOC_LINE.search(el("x", None, *inline).text()):
                imgs = _only_imgs(inline)
                for b in ([el("p", None, img) for img in imgs] if imgs else [el("p", None, *inline)]):
                    out.append(b)
        elif tag == "table":
            out.append(table_to_block(c, base))
        elif tag == "img":
            out.append(el("p", None, *clean_inline(el("x", None, c), base)))
        elif tag in ("ul", "ol"):
            lst = Node(tag)
            for li in c.elements("li"):
                inline = clean_inline(li, base)
                if has_text(inline):
                    lst.append(el("li", None, *inline))
            if lst.children:
                out.append(lst)
        else:
            blocks_of(c, base, out)


def parse_ranges(spec):
    out = set()
    for part in filter(None, (s.strip() for s in (spec or "").split(","))):
        a, _, b = part.partition("-")
        out.update(range(int(a), int(b or a) + 1))
    return out


def main():
    ap = argparse.ArgumentParser(description="已有营销文案 → 正文")
    ap.add_argument("--html", required=True)
    ap.add_argument("--dir", required=True)
    ap.add_argument("--drop", default="", help="删除的块编号，如 0-3,25")
    ap.add_argument("--retag", default="", help="改标签，如 5=h1,9=h2,30=p")
    args = ap.parse_args()
    try:
        with open(args.html, encoding="utf-8") as f:
            root = parse(f.read())
        drop = parse_ranges(args.drop)
        retag = {}
        for part in filter(None, (s.strip() for s in args.retag.split(","))):
            i, _, tag = part.partition("=")
            if tag not in ("h1", "h2", "h3", "p"):
                raise ValueError("--retag 只能改成 h1/h2/h3/p：%s" % part)
            retag[int(i)] = tag
    except (OSError, ValueError) as e:
        print(json.dumps({"success": False, "error": str(e)}, ensure_ascii=False))
        return 2

    blocks = []
    blocks_of(root, os.path.dirname(os.path.abspath(args.html)), blocks)
    kept, outline, preview = [], [], []
    for i, b in enumerate(blocks):
        if i in drop:
            continue
        if i in retag and b.tag in ("p", "h1", "h2", "h3"):
            b.tag = retag[i]
            if b.tag != "p":
                b.children = [b.text().strip()]
        text = re.sub(r"\s+", " ", b.text()).strip()
        line = "[%d] %s %s" % (i, b.tag, text[:30] or ("<img>" if b.find_all("img") else ""))
        if b.tag in ("h1", "h2", "h3"):
            outline.append(line)
        elif b.tag == "p" and len(text) <= 24 and HEADING_LIKE.match(text):
            outline.append("[%d] p? %s" % (i, text))
        if len(preview) < 40:
            preview.append(line)
        kept.append(b)

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    os.makedirs(stage2, exist_ok=True)
    body = "\n".join(serialize(b) for b in kept) + "\n"
    path = os.path.join(stage2, "body.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    print(json.dumps({
        "success": True, "body_path": path, "chars": len(re.sub(r"\s", "", "".join(b.text() for b in kept))),
        "images": body.count("<img"), "tables": sum(1 for b in kept if b.tag == "table"),
        "outline": outline, "blocks": preview,
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
