#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""已有研报美化：把 docx 提取出的 HTML 清洗成语义正文 body.html（供 build.py 使用）。

去掉全部样式和 class，只留 h1–h3 / p / table / img / 行内强调；图片改绝对路径；
原文目录丢弃（build.py 重新生成）；封面信息（机构名、评级、目标价、指标表）丢弃，
改由 meta.json 承载。输出每块编号的大纲，供模型决定删除哪些块、哪些块改成标题。

用法：python3 extract_body.py --html <reference_format.html> --dir <work_dir>
        [--drop 0-9,25] [--retag 12=h1,13=h2,30=p]
stdout：{"success": true, "body_path": "...", "words": N, "images": N, "tables": N,
         "outline": ["[3] h1 一、行业概况", "[7] p? （二）竞争格局", ...],
         "front": ["[0] p XX证券股份有限公司", ...]}
  outline 列出全部标题和疑似标题（p?）；front 列出第一个 h1 之前的块。
"""
import argparse
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build import Node, el, parse, serialize  # noqa: E402
from check_report import count_words  # noqa: E402

INLINE = {"strong", "b", "em", "i", "sup", "sub", "br"}
KEEP_ATTR = {"img": ("src", "alt", "width"), "td": ("colspan", "rowspan"), "th": ("colspan", "rowspan")}
HEADING_LIKE = re.compile(r"^([一二三四五六七八九十]+、|（[一二三四五六七八九十]+）|\d{1,2}(\.\d{1,2}){0,2}\s*[^\d\s.、年月日%]"
                          r"|风险提示$|核心观点$|投资建议$|附录)", re.I)
TOC_LINE = re.compile(r"(\.{3,}|…{2,}|·{3,})\s*\d+\s*$|^\s*目\s*录\s*$")


def _style(node):
    return node.attrs.get("style", "").replace(" ", "").lower()


def _width_px(img):
    m = re.search(r"width:([\d.]+)px", _style(img)) or re.match(r"([\d.]+)", img.attrs.get("width", ""))
    return min(535, round(float(m.group(1)))) if m else 535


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


def table_to_blocks(t, base):
    rows = t.find_all("tr")
    if not rows:
        return []
    table = Node("table")
    cap = t.elements("caption")
    if cap:
        table.append(el("caption", None, *clean_inline(cap[0], base)))
    for r in rows:
        tr = table.append(Node("tr"))
        for c in r.elements("td", "th"):
            cell = tr.append(Node(c.tag, [(k, v) for k, v in c.attrs.items()
                                          if k in KEEP_ATTR[c.tag] and v not in ("", "1")]))
            parts = []
            for kid in c.children:  # 单元格内多段落用 <br> 连接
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
            kids = [k for k in clean_inline(c, base) if not (isinstance(k, Node) and k.tag == "strong")] \
                or clean_inline(c, base)
            text = "".join(k if isinstance(k, str) else k.text() for k in kids).strip()
            if text:
                out.append(el("h%d" % min(int(tag[1]), 3), None, text))
        elif tag == "p":
            if c.attrs.get("data-style-name", "").lower().startswith("toc"):
                continue  # 原文目录项，build.py 重新生成
            inline = clean_inline(c, base)
            if has_text(inline) and not TOC_LINE.search(el("x", None, *inline).text()):
                imgs = [k for k in inline if isinstance(k, Node) and k.tag == "img"]
                if imgs and not el("x", None, *[k for k in inline
                                                if not (isinstance(k, Node) and k.tag == "img")]).text().strip():
                    for img in imgs:
                        out.append(el("p", None, img))
                else:
                    out.append(el("p", None, *inline))
        elif tag == "table":
            out.extend(table_to_blocks(c, base))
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
    ap = argparse.ArgumentParser(description="已有研报 → 语义正文")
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
    kept, outline, front, seen_h1 = [], [], [], False
    for i, b in enumerate(blocks):
        if i in drop:
            continue
        if i in retag and b.tag in ("p", "h1", "h2", "h3"):
            b.tag = retag[i]
            if b.tag != "p":
                b.children = [b.text().strip()]
        text = re.sub(r"\s+", " ", b.text()).strip()
        seen_h1 = seen_h1 or b.tag == "h1"
        line = "[%d] %s %s" % (i, b.tag, text[:40])
        if b.tag in ("h1", "h2", "h3"):
            outline.append(line)
        elif b.tag == "p" and len(text) <= 30 and HEADING_LIKE.match(text):
            outline.append("[%d] p? %s" % (i, text[:40]))
        if not seen_h1:
            front.append(line if b.tag != "table" else "[%d] table %s" % (i, text[:40]))
        kept.append(b)

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    os.makedirs(stage2, exist_ok=True)
    body = "\n".join(serialize(b) for b in kept) + "\n"
    path = os.path.join(stage2, "body.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    print(json.dumps({
        "success": True, "body_path": path, "words": count_words(body),
        "images": body.count("<img"), "tables": sum(1 for b in kept if b.tag == "table"),
        "outline": outline, "front": front[:20],
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
