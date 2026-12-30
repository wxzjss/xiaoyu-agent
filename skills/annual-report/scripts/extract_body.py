#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""已有年报美化：把 docx 提取出的 HTML 清洗成语义正文 stage2/body.html（供 build.py 使用）。

去掉全部样式和 class，只留 h1–h4 / p / table / img / 行内强调；图片改绝对路径；
原文目录丢弃（build.py 重新生成）；封面信息（公司代码、简称、标题、披露日期）与董事会声明
丢弃，改由 meta.json 承载并由 build.py 按法定文本重新生成。

与 base/scripts/extract_body.py 的区别：年报有五级标题层次（第X节 / 一、/（一）/ 1、/ (1).），
标题保留到 h4（base 版压到 h3），第五级由 `--retag n=p5` 转成 <p class="para-title">。

用法：python3 extract_body.py --html <reference_format.html> --dir <work_dir>
        [--drop 0-9,25] [--retag 12=h1,13=h2,30=p5]
stdout：{"success": true, "body_path": "...", "tables": N, "images": N,
         "outline": ["[3] h1 第一节 释义", "[7] p? 一、报告期内公司从事的业务", ...],
         "front": [...首部块...], "tail": [...最后 12 块...]}
  outline 列出全部标题和疑似标题（p?）；front 列出第一个 h1 之前的块（原封面与声明页残留）。
"""
import argparse
import json
import os
import re
import sys

INLINE = {"strong", "b", "em", "i", "u", "sup", "sub", "br"}
KEEP_ATTR = {"img": ("src", "alt", "width"), "td": ("colspan", "rowspan"), "th": ("colspan", "rowspan")}
# 年报的五级编号 + 常见无编号节标题
HEADING_LIKE = re.compile(r"^(第[一二三四五六七八九十百零〇\d]+[节章]|[一二三四五六七八九十]+、"
                          r"|（[一二三四五六七八九十]+）|\(\d+\)\.?|\d{1,2}[、.]\s*[^\d\s.、年月日%]"
                          r"|释义$|公司简介|管理层讨论与分析|公司治理|重要事项|股份变动"
                          r"|财务报告|审计报告|重大风险提示)")
TOC_LINE = re.compile(r"(\.{3,}|…{2,}|·{3,})\s*\d+\s*$|^\s*目\s*录\s*$")
RETAG_OK = ("h1", "h2", "h3", "h4", "p", "p5")


class Node:
    def __init__(self, tag, attrs=None):
        self.tag, self.attrs, self.children = tag, dict(attrs or []), []

    def text(self):
        return "".join(c if isinstance(c, str) else c.text() for c in self.children)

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

    def append(self, child):
        if isinstance(child, Node):
            child.parent = self
        self.children.append(child)
        return child


def el(tag, attrs=None, *children):
    n = Node(tag, attrs)
    for c in children:
        n.append(c)
    return n


class _Builder:
    """够用的 HTML → 树解析（标准库 html.parser 的薄包装）。"""

    def parse(self, html):
        from html.parser import HTMLParser

        void = {"img", "br", "hr", "meta", "link", "input", "col", "wbr", "source"}

        class _P(HTMLParser):
            def __init__(self):
                super().__init__(convert_charrefs=True)
                self.root = Node("#root")
                self.cur = self.root

            def handle_starttag(self, tag, attrs):
                node = self.cur.append(Node(tag, attrs))
                if tag not in void:
                    self.cur = node

            def handle_startendtag(self, tag, attrs):
                self.cur.append(Node(tag, attrs))

            def handle_endtag(self, tag):
                node, root = self.cur, self.root
                while node is not root and node.tag != tag:
                    node = getattr(node, "parent", root)
                if node is not root:
                    self.cur = node.parent

            def handle_data(self, data):
                self.cur.append(data)

        p = _P()
        p.feed(html)
        p.close()
        return p.root


_SERIALIZE_VOID = {"img", "br", "hr"}


def serialize(node):
    import html as h

    if isinstance(node, str):
        return h.escape(node, quote=False)
    attrs = "".join(' %s="%s"' % (k, h.escape(v, quote=True)) for k, v in node.attrs.items())
    if node.tag in _SERIALIZE_VOID:
        return "<%s%s>" % (node.tag, attrs)
    return "<%s%s>%s</%s>" % (node.tag, attrs, "".join(serialize(c) for c in node.children), node.tag)


def _width_px(img):
    style = img.attrs.get("style", "").replace(" ", "").lower()
    m = re.search(r"width:([\d.]+)px", style) or re.match(r"([\d.]+)", img.attrs.get("width", ""))
    return min(550, round(float(m.group(1)))) if m else 550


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
        tag, style = c.tag, c.attrs.get("style", "").replace(" ", "").lower()
        if tag == "span" and "vertical-align:super" in style:
            tag = "sup"
        elif tag == "span" and "vertical-align:sub" in style:
            tag = "sub"
        elif tag == "span" and re.search(r"font-weight:(bold|[6-9]00)", style):
            tag = "strong"
        if tag in INLINE:
            n = Node({"b": "strong", "i": "em"}.get(tag, tag))
            n.children = kids
            out.append(n)
        else:
            out.extend(kids)
    return out


def has_text(nodes):
    return any((isinstance(n, str) and n.strip())
               or (isinstance(n, Node) and (n.tag == "img" or has_text(n.children))) for n in nodes)


def table_to_block(t, base):
    rows = t.find_all("tr")
    if not rows:
        return []
    table = Node("table")
    for r in rows:
        tr = table.append(Node("tr"))
        for c in r.elements("td", "th"):
            cell = tr.append(Node(c.tag, [(k, v) for k, v in c.attrs.items()
                                          if k in KEEP_ATTR[c.tag] and v not in ("", "1")]))
            parts = []
            for kid in c.children:
                inline = clean_inline(kid, base) if isinstance(kid, Node) and kid.tag == "p" \
                    else clean_inline(el("x", None, kid), base)
                if has_text(inline):
                    if parts:
                        parts.append(Node("br"))
                    parts.extend(inline)
            for p in parts:
                cell.append(p)
    return [table]


def blocks_of(node, base, out):
    for c in node.children:
        if isinstance(c, str):
            if c.strip():
                out.append(el("p", None, c.strip()))
            continue
        tag = c.tag
        if tag in ("head", "style", "script", "nav", "title", "meta", "header", "footer"):
            continue
        if tag in ("h1", "h2", "h3", "h4", "h5", "h6"):
            text = el("x", None, *clean_inline(c, base)).text().strip()
            if text:
                out.append(el("h%d" % min(int(tag[1]), 4), None, text))
        elif tag == "p":
            if c.attrs.get("data-style-name", "").lower().startswith("toc"):
                continue
            inline = clean_inline(c, base)
            if has_text(inline) and not TOC_LINE.search(el("x", None, *inline).text()):
                out.append(el("p", None, *inline))
        elif tag == "table":
            out.extend(table_to_block(c, base))
        elif tag == "img":
            out.append(el("p", None, *clean_inline(el("x", None, c), base)))
        elif tag in ("ul", "ol"):
            for li in c.elements("li"):
                inline = clean_inline(li, base)
                if has_text(inline):
                    out.append(el("p", None, *inline))
        else:
            blocks_of(c, base, out)


def parse_ranges(spec):
    out = set()
    for part in filter(None, (s.strip() for s in (spec or "").split(","))):
        a, _, b = part.partition("-")
        out.update(range(int(a), int(b or a) + 1))
    return out


def main():
    ap = argparse.ArgumentParser(description="已有年报 → 语义正文")
    ap.add_argument("--html", required=True)
    ap.add_argument("--dir", required=True)
    ap.add_argument("--drop", default="", help="删除的块编号，如 0-9,25")
    ap.add_argument("--retag", default="", help="改标签，如 12=h1,13=h2,30=p5（p5 = 第五级标题）")
    args = ap.parse_args()
    try:
        with open(args.html, encoding="utf-8") as f:
            root = _Builder().parse(f.read())
        drop = parse_ranges(args.drop)
        retag = {}
        for part in filter(None, (s.strip() for s in args.retag.split(","))):
            i, _, tag = part.partition("=")
            if tag not in RETAG_OK:
                raise ValueError("--retag 只能改成 %s：%s" % (" / ".join(RETAG_OK), part))
            retag[int(i)] = tag
    except (OSError, ValueError) as e:
        print(json.dumps({"success": False, "error": str(e)}, ensure_ascii=False))
        return 2

    blocks, kept, lines, outline, first = [], [], [], [], None
    blocks_of(root, os.path.dirname(os.path.abspath(args.html)), blocks)
    for i, b in enumerate(blocks):
        if i in drop:
            continue
        if i in retag and b.tag in ("p", "h1", "h2", "h3", "h4"):
            tag = retag[i]
            if tag == "p5":
                b.tag = "p"
                b.attrs["class"] = "para-title"
                b.children = [b.text().strip()]
            else:
                b.tag = tag
                b.attrs.pop("class", None)
                if tag != "p":
                    b.children = [b.text().strip()]
        text = re.sub(r"\s+", " ", b.text()).strip()
        label = "p5" if b.attrs.get("class") == "para-title" else b.tag
        line = "[%d] %s %s" % (i, label, text[:40])
        if b.tag in ("h1", "h2", "h3", "h4"):
            outline.append(line)
        elif b.tag == "p" and label == "p" and HEADING_LIKE.match(text):
            outline.append("[%d] p? %s" % (i, text[:40]))
        if first is None and b.tag in ("h1", "h2"):
            first = len(lines)
        lines.append(line)
        kept.append(b)

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    os.makedirs(stage2, exist_ok=True)
    body = "\n".join(serialize(b) for b in kept) + "\n"
    path = os.path.join(stage2, "body.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    print(json.dumps({
        "success": True, "body_path": path,
        "tables": sum(1 for b in kept if b.tag == "table"),
        "images": sum(len(b.find_all("img")) for b in kept),
        "outline": outline[:200], "front": lines[:first if first is not None else 20][:25],
        "tail": lines[-12:],
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
