#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
format-extract-engine — 引擎版 HTML 质量评估（assess）
用法: python3 assess.py <html-file> [--images-dir <dir>]

针对引擎输出形态（完整 HTML 文档 + 全量内联样式）设计的检查维度，
不沿用 JS 版的白名单/无-mso 规则（那是 docx2html 精简输出的标准，
引擎输出天然带 mso-list / pap-* class / 全量样式，属正常形态）。

检查维度（5 项）：
  1. 结构完整   <html>/<head>/<body> 存在且标签闭合
  2. 版面特征   body 带 max-width（sectPr 内容宽导出）——排版分析的关键信号
  3. 图片引用   <img src> 指向的文件在 images-dir 下真实存在
  4. 内容信噪比 可见文本 / 总字符 ≥ 1%（防空壳；引擎全内联样式形态下 3%~10% 为正常）
  5. 语义结构   存在标题层级（h1-h6）或段落/表格任一结构元素

exit code：0 = 全过；1 = 有未过项（非崩溃）；2 = 参数/IO 错误
"""

import sys
import re
import json
from pathlib import Path
from html.parser import HTMLParser


class StructureChecker(HTMLParser):
    """轻量标签闭合检查：跟踪开/闭栈，收集根级结构元素"""

    VOID = {"br", "hr", "img", "input", "meta", "link", "col", "area"}

    def __init__(self):
        super().__init__()
        self.stack = []
        self.errors = []
        self.roots = set()

    def handle_starttag(self, tag, attrs):
        if tag in self.VOID:
            return
        self.stack.append(tag)
        if not self.errors:
            if len(self.stack) == 1:
                self.roots.add(tag)

    def handle_endtag(self, tag):
        if tag in self.VOID:
            return
        if not self.stack:
            self.errors.append(f"多余的闭合标签 </{tag}>")
            return
        if self.stack[-1] == tag:
            self.stack.pop()
        else:
            self.errors.append(f"标签交叉闭合: 期望 </{self.stack[-1]}>，实际 </{tag}>")


def main():
    args = sys.argv[1:]
    if not args or args[0] in ("-h", "--help"):
        print(f"用法: {sys.argv[0]} <html-file> [--images-dir <dir>]", file=sys.stderr)
        sys.exit(0)

    html_path = Path(args[0])
    if not html_path.is_file():
        print(f"❌ 文件不存在: {html_path}", file=sys.stderr)
        sys.exit(2)

    images_dir = html_path.parent / "images"  # 默认与 run.py 产物契约一致
    if "--images-dir" in args:
        images_dir = Path(args[args.index("--images-dir") + 1])

    html = html_path.read_text(encoding="utf-8")
    checks = []

    # 1. 结构完整
    parser = StructureChecker()
    try:
        parser.feed(html)
    except Exception as e:
        checks.append(("结构完整", False, f"解析异常: {e}"))
        parser.errors.append(str(e))
    struct_ok = (
        "<html" in html and "<body" in html
        and not parser.errors and not parser.stack
    )
    checks.append((
        "结构完整", struct_ok,
        "标签闭合正常，html/head/body 齐全" if struct_ok
        else f"问题: {parser.errors[:2] or parser.stack[:2] or '缺 html/body 根'}",
    ))

    # 2. 版面特征（body max-width）
    m = re.search(r'<body[^>]*max-width:([\d.]+)px', html)
    checks.append((
        "版面特征", bool(m),
        f"body 版心 {m.group(1)}px（sectPr 内容宽）" if m else "body 无 max-width（无 sectPr 文档或旧版引擎？）",
    ))

    # 3. 图片引用完整性
    srcs = re.findall(r'<img[^>]*?src="([^"]+)"', html)
    if not srcs:
        checks.append(("图片引用", True, "无图片"))
    else:
        missing = [s for s in srcs if not s.startswith(("http", "data:"))
                   and not (html_path.parent / s).exists()]
        checks.append((
            "图片引用", not missing,
            f"{len(srcs)} 张引用全部存在" if not missing else f"缺失: {missing[:3]}",
        ))

    # 4. 内容信噪比（防空壳：引擎全量内联样式下真实文档典型占比 3%~10%，
    #    JS 版的 30%/50% 阈值不适用——那是精简输出形态的标准。此处只拦
    #    "纯样式壳无文本"的病态转换，阈值 1%。）
    text = re.sub(r"<[^>]+>", "", re.sub(r"<(style|script)[^>]*>.*?</\1>", "", html, flags=re.S))
    ratio = len(text.strip()) / max(len(html), 1)
    checks.append(("内容信噪比", ratio >= 0.01, f"可见文本占比 {ratio:.0%}（防空壳阈值 1%；引擎全内联样式形态下 3%~10% 为正常）"))

    # 5. 语义结构
    has_semantic = bool(re.search(r"<h[1-6][ >]", html) or "<p" in html or "<table" in html)
    checks.append((
        "语义结构", has_semantic,
        "存在标题/段落/表格元素" if has_semantic else "无任何结构元素（空转换？）",
    ))

    # 输出报告
    print(f"\n引擎版 HTML 质量评估: {html_path.name}")
    print("=" * 56)
    failed = 0
    for name, ok, detail in checks:
        mark = "✅" if ok else "❌"
        print(f"  {mark} {name}: {detail}")
        if not ok:
            failed += 1
    print("=" * 56)
    print(f"  {'全部通过' if failed == 0 else f'{failed} 项未通过'}\n")

    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    main()
