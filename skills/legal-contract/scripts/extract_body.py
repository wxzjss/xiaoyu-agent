#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""已有合同美化 / 审查：把 docx 提取出的 HTML 清洗成语义正文 stage2/body.html。

去掉全部样式和 class，只留 h1–h3 / p / table / img / 行内强调；图片改绝对路径；原文目录丢弃。
输出每块编号的大纲，供模型决定删除哪些块（美化时删原首部与签署栏，改由 meta.json 承载）、
哪些块改成标题（漏成段落的「第X条」「附件X」）。审查时不删块，原样交给 review.py scan。

用法：python3 extract_body.py --html <reference_format.html> --dir <work_dir>
        [--drop 0-9,25] [--retag 12=h1,13=h2,30=p]
stdout：{"success": true, "body_path": "...", "tables": N,
         "outline": ["[3] h2 第一条 合同标的", "[7] p? 第二条 价款与支付", ...],
         "front": [...第一个条款之前的块...], "tail": [...最后 12 块...]}
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from contract_lib import ART, ART_EN, Node, el, parse, serialize  # noqa: E402

INLINE = {"strong", "b", "em", "i", "u", "sup", "sub", "br"}
KEEP_ATTR = {"img": ("src", "alt", "width"), "td": ("colspan", "rowspan"), "th": ("colspan", "rowspan")}
HEADING_LIKE = re.compile(r"^(第[一二三四五六七八九十百零〇\d]+[章条]|附件[一二三四五六七八九十\d]*|"
                          r"[一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|"
                          r"(Clause|Article|Section|PART|Schedule|Appendix|Annex|Exhibit)\s+[\dIVXA-Z]+\b|\d+\.\s+[A-Z])")
TOC_LINE = re.compile(r"(\.{3,}|…{2,}|·{3,})\s*\d+\s*$|^\s*目\s*录\s*$")


def _style(node):
    return node.attrs.get("style", "").replace(" ", "").lower()


def _width_px(img):
    m = re.search(r"width:([\d.]+)px", _style(img)) or re.match(r"([\d.]+)", img.attrs.get("width", ""))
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
        style, tag = _style(c), c.tag
        if tag == "span" and "vertical-align:super" in style:
            tag = "sup"
        elif tag == "span" and "vertical-align:sub" in style:
            tag = "sub"
        elif tag == "span" and re.search(r"font-weight:(bold|[6-9]00)", style):
            tag = "strong"
        elif tag == "span" and "text-decoration:underline" in style:
            tag = "u"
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
    ap = argparse.ArgumentParser(description="已有合同 → 语义正文")
    ap.add_argument("--html", required=True)
    ap.add_argument("--dir", required=True)
    ap.add_argument("--drop", default="", help="删除的块编号，如 0-9,25")
    ap.add_argument("--retag", default="", help="改标签，如 12=h1,13=h2,30=p")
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
    kept, outline, lines, first_clause = [], [], [], None
    for i, b in enumerate(blocks):
        if i in drop:
            continue
        if i in retag and b.tag in ("p", "h1", "h2", "h3"):
            b.tag = retag[i]
            if b.tag != "p":
                b.children = [b.text().strip()]
        text = re.sub(r"\s+", " ", b.text()).strip()
        line = "[%d] %s %s" % (i, b.tag, text[:40])
        if b.tag in ("h1", "h2", "h3"):
            outline.append(line)
        elif b.tag == "p" and HEADING_LIKE.match(text):
            outline.append("[%d] p? %s" % (i, text[:40]))
        if first_clause is None and (b.tag in ("h1", "h2") or ART.match(text)
                                     or re.match(r"^\s*(Clause|Article)\s+\d+", text) and ART_EN.match(text)):
            first_clause = len(lines)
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
        "outline": outline[:120], "front": lines[:first_clause if first_clause is not None else 20][:25],
        "tail": lines[-12:],
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
