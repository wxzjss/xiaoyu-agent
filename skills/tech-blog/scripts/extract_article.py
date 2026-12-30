#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""技术文章美化专用提取：已有文章（docx / HTML）→ 语义正文 stage2/body.html。

在公共 `base/scripts/extract_body.py` 之上只加一件事：**把代码块完整救回来**。
公共脚本按通用文档设计，没有 `pre` 分支——代码会被拆成裸字符串塞进 `<p>`，
缩进与换行在转 docx 时被折叠，`data-lang` 也丢了（tech-blog 的 build.py 硬查 data-lang）。
本脚本识别两种来源的代码：

  · `<pre>` / `<pre><code>`：HTML、Markdown 导出的文章——整块保留，顺带认 `class="language-xxx"`；
  · **等宽字体段落**：Word 文档里的代码不是 `<pre>`，而是 Consolas / Courier 的普通段落——
    按整段等宽字符占比 ≥ 80% 判定，连续多段合并成一个代码块。

等宽判定是启发式，会误判（整段用等宽字体的说明文字）。误判用 `--retag <块号>=p` 改回普通段落，
漏判用 `--retag <块号>=pre` 补成代码块。

其余行为（标题压平、目录丢弃、图片转绝对路径、表格保留、--drop / --retag）全部复用公共脚本。

用法：python3 extract_article.py --html <reference_format.html> --dir <work_dir>
        [--drop 0-9,25] [--retag 12=h1,30=pre,31=p]
stdout：{"success": true, "body_path": "...", "tables": N, "images": N,
         "code_blocks": N, "code_blocks_without_lang": [块号...],
         "outline": [...], "front": [...], "tail": [...]}
"""
import argparse
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts"))
sys.path.insert(0, BASE)
import extract_body as base  # noqa: E402

# Word / 编辑器里代码常用的等宽字体；"monospace" 兜住 CSS 通用族
MONO = re.compile(r"consolas|courier|monaco|menlo|monospace|dejavu sans mono|"
                  r"source code pro|fira code|jetbrains mono|cascadia|sf mono|等宽", re.I)
LANG_IN_CLASS = re.compile(r"(?:language|lang|highlight)-([\w+#.-]+)", re.I)
MONO_RATIO = 0.8   # 整段等宽字符占比达到多少才算代码段落
RETAG_TAGS = ("h1", "h2", "h3", "p", "pre")


def plain_text(node):
    """取原始文本：保留换行与缩进，只把不间断空格换成普通空格、去掉行尾空白。"""
    text = node.text().replace("\xa0", " ").replace("\r\n", "\n").replace("\r", "\n")
    return "\n".join(line.rstrip() for line in text.split("\n")).strip("\n")


def lang_of(node):
    """从 data-lang 或 class="language-xxx" 取语言标记，取不到返回空串。"""
    lang = node.attrs.get("data-lang", "").strip()
    if lang:
        return lang
    for holder in [node] + node.find_all("code"):
        m = LANG_IN_CLASS.search(holder.attrs.get("class", ""))
        if m:
            return m.group(1)
    return ""


def code_block(text, lang="", from_para=False):
    """<pre data-lang="…"><code>text</code></pre>，与 tech-blog 的 HTML 契约一致。

    `from_para` 记来源：等宽段落来的块彼此可合并，`<pre>` 来的块边界明确、不参与合并。
    """
    code = base.Node("code")
    code.children = [text]
    pre = base.Node("pre", [("data-lang", lang)] if lang else None)
    pre.children = [code]
    pre.from_para = from_para
    return pre


def mono_chars(node):
    """(等宽字符数, 总字符数)：某节点标了等宽字体，其整棵子树都算等宽，不再下钻。"""
    if isinstance(node, str):
        return 0, len(node.strip())
    style = node.attrs.get("style", "") + " " + node.attrs.get("class", "")
    if MONO.search(style):
        return len(node.text().strip()), len(node.text().strip())
    mono = total = 0
    for child in node.children:
        m, t = mono_chars(child)
        mono += m
        total += t
    return mono, total


def as_code_para(node):
    """等宽字体段落 → 代码块；不是就返回 None 交回公共逻辑按普通段落处理。"""
    mono, total = mono_chars(node)
    if not total or mono / float(total) < MONO_RATIO:
        return None
    text = plain_text(node)
    return code_block(text, lang_of(node), from_para=True) if text.strip() else None


_orig_blocks_of = base.blocks_of


def blocks_of(node, base_dir, out):
    """公共 blocks_of 的包装：先认代码，其余逐个原样交回公共实现。"""
    for child in node.children:
        block = None
        if isinstance(child, base.Node):
            if child.tag == "pre":
                text = plain_text(child)
                block = code_block(text, lang_of(child)) if text.strip() else None
                if block is None:
                    continue
            elif child.tag == "p":
                block = as_code_para(child)
        if block is not None:
            out.append(block)
            continue
        wrap = base.Node("#wrap")      # 不用 el()：避免改写 child.parent
        wrap.children = [child]
        _orig_blocks_of(wrap, base_dir, out)


# 公共实现内部递归调用模块级 blocks_of，patch 后嵌套结构里的代码块同样能被认出
base.blocks_of = blocks_of


def merge_code(blocks):
    """连续的**等宽段落**合并成一块：Word 里一段代码往往是几十个独立段落。

    `<pre>` 来源的块有明确边界，相邻也不合并，否则两段不同语言的代码会被粘成一块。
    """
    out = []
    for b in blocks:
        prev = out[-1] if out else None
        if (b.tag == "pre" and getattr(b, "from_para", False)
                and prev is not None and prev.tag == "pre" and getattr(prev, "from_para", False)):
            merged = prev.text().rstrip("\n") + "\n" + b.text()
            lang = prev.attrs.get("data-lang", "") or b.attrs.get("data-lang", "")
            out[-1] = code_block(merged, lang, from_para=True)
            continue
        out.append(b)
    return out


def main():
    ap = argparse.ArgumentParser(description="已有技术文章 → 语义正文（保留代码块）")
    ap.add_argument("--html", required=True)
    ap.add_argument("--dir", required=True)
    ap.add_argument("--drop", default="", help="删除的块编号，如 0-9,25")
    ap.add_argument("--retag", default="", help="改标签，如 12=h1,30=pre,31=p")
    args = ap.parse_args()
    try:
        with open(args.html, encoding="utf-8") as f:
            root = base._Builder().parse(f.read())
        drop = base.parse_ranges(args.drop)
        retag = {}
        for part in filter(None, (s.strip() for s in args.retag.split(","))):
            i, _, tag = part.partition("=")
            if tag not in RETAG_TAGS:
                raise ValueError("--retag 只能改成 %s：%s" % ("/".join(RETAG_TAGS), part))
            retag[int(i)] = tag
    except (OSError, ValueError) as e:
        print(json.dumps({"success": False, "error": str(e)}, ensure_ascii=False))
        return 2

    blocks = []
    blocks_of(root, os.path.dirname(os.path.abspath(args.html)), blocks)
    blocks = merge_code(blocks)   # 合并在编号之前：模型看到的块号与 --drop / --retag 一致

    kept, lines, outline, no_lang, first = [], [], [], [], None
    for i, b in enumerate(blocks):
        if i in drop:
            continue
        want = retag.get(i)
        if want == "pre" and b.tag in ("p", "pre"):
            b = code_block(plain_text(b))
        elif want and want != "pre" and b.tag in ("p", "pre", "h1", "h2", "h3"):
            text = b.text()
            b = base.Node(want)
            b.children = [re.sub(r"\s+", " ", text).strip() if want != "p" else text]
        text = re.sub(r"\s+", " ", b.text()).strip()
        line = "[%d] %s %s" % (i, b.tag, text[:40])
        if b.tag in ("h1", "h2", "h3"):
            outline.append(line)
        elif b.tag == "p" and base.HEADING_LIKE.match(text):
            outline.append("[%d] p? %s" % (i, text[:40]))
        elif b.tag == "pre" and not b.attrs.get("data-lang"):
            no_lang.append(i)
        if first is None and b.tag in ("h1", "h2"):
            first = len(lines)
        lines.append(line)
        kept.append(b)

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    os.makedirs(stage2, exist_ok=True)
    body = "\n".join(base.serialize(b) for b in kept) + "\n"
    path = os.path.join(stage2, "body.html")
    with open(path, "w", encoding="utf-8") as f:
        f.write(body)
    print(json.dumps({
        "success": True, "body_path": path,
        "tables": sum(1 for b in kept if b.tag == "table"),
        "images": sum(len(b.find_all("img")) for b in kept),
        "code_blocks": sum(1 for b in kept if b.tag == "pre"),
        "code_blocks_without_lang": no_lang,
        "outline": outline[:120], "front": lines[:first if first is not None else 20][:25],
        "tail": lines[-12:],
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
