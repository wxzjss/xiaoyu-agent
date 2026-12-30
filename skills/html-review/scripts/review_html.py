#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""html-review 确定性质量门禁检测脚本。

纯 Python 3 标准库实现（html.parser + re + json + argparse），零第三方依赖，
任意 python3 解释器均可直接运行，无需 venv / pip。

一次性输出完整 HtmlReviewReport（JSON，stdout），html-review skill 据此实现
0 次 LLM 往返的确定性质量门禁。6 个维度的检测项与评分标准严格对齐
references/ 目录下的规则文件。

用法：
    python3 review_html.py --html <path> [--genre <genre>]
    cat page.html | python3 review_html.py --stdin --genre government-doc

退出码：
    0  检测通过（passed=true）
    1  检测不通过（passed=false）
    2  运行错误（输入缺失 / 解析失败）
"""

import argparse
import html as htmlmod
import json
import os
import re
import sys
from html.parser import HTMLParser

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from chart_html import analyze_charts
from chart_diagnostics import diagnostic_action, load_diagnostics

VOID_TAGS = {
    "area", "base", "br", "col", "embed", "hr", "img", "input",
    "link", "meta", "param", "source", "track", "wbr",
}
HEADING_TAGS = {"h1", "h2", "h3", "h4", "h5", "h6"}
CONTENT_TAGS = {"p", "table", "ul", "ol", "img", "figure", "blockquote", "pre", "dl"}
FONT_HOSTS = {"fonts.googleapis.com", "fonts.gstatic.com", "fonts.bunny.net"}


# --------------------------------------------------------------------------- #
# 轻量 DOM 树
# --------------------------------------------------------------------------- #
class Node:
    __slots__ = ("tag", "attrs", "children", "parent", "text_parts")

    def __init__(self, tag, attrs=None, parent=None):
        self.tag = tag
        self.attrs = dict(attrs or [])
        self.children = []
        self.parent = parent
        self.text_parts = []

    def raw_text(self):
        """本节点及所有后代拼接的原始文本（含实体占位）。"""
        buf = list(self.text_parts)
        for c in self.children:
            buf.append(c.raw_text())
        return "".join(buf)

    def text(self):
        """解码实体后的纯文本。"""
        return htmlmod.unescape(self.raw_text())

    def classes(self):
        return set((self.attrs.get("class") or "").split())

    def descendants(self):
        for c in self.children:
            yield c
            for d in c.descendants():
                yield d


class TreeBuilder(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=False)
        self.root = Node("#root")
        self.stack = [self.root]
        self.style_blocks = []
        self._in_style = False
        self._style_buf = []
        self.has_script = False

    def handle_starttag(self, tag, attrs):
        node = Node(tag, attrs, self.stack[-1])
        self.stack[-1].children.append(node)
        if tag == "script":
            self.has_script = True
        if tag == "style":
            self._in_style = True
            self._style_buf = []
        if tag not in VOID_TAGS:
            self.stack.append(node)

    def handle_startendtag(self, tag, attrs):
        node = Node(tag, attrs, self.stack[-1])
        self.stack[-1].children.append(node)
        if tag == "script":
            self.has_script = True

    def handle_endtag(self, tag):
        if tag == "style" and self._in_style:
            self._in_style = False
            self.style_blocks.append("".join(self._style_buf))
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        if self._in_style:
            self._style_buf.append(data)
        else:
            self.stack[-1].text_parts.append(data)

    def handle_entityref(self, name):
        if not self._in_style:
            self.stack[-1].text_parts.append("&%s;" % name)

    def handle_charref(self, name):
        if not self._in_style:
            self.stack[-1].text_parts.append("&#%s;" % name)


# --------------------------------------------------------------------------- #
# 工具
# --------------------------------------------------------------------------- #
_VAR_RE = re.compile(r"var\([^()]*\)")
_DECL_RE = re.compile(r"([\w-]+)\s*:\s*([^;{}]+)")
# issue 消息中属性值/URL 等取值的预览截断长度（防止超长值刷屏报告）
_VALUE_PREVIEW_LIMIT = 40
_COLOR_RE = re.compile(r"(#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\()")
_UNIT_RE = re.compile(r"\d+(\.\d+)?\s*(px|pt|em|rem|%|vh|vw|ch)")
_ROOT_BLOCK_RE = re.compile(r":root\s*\{([^}]*)\}")
_VAR_SELF_REF_RE = re.compile(r"(--[\w-]+)\s*:\s*var\(\s*(--[\w-]+)")


def strip_vars(text):
    prev = None
    while prev != text:
        prev = text
        text = _VAR_RE.sub("", text)
    return text


def collect_style_text(root, style_blocks):
    # 每段以 ";" 终止，避免无分号的 inline style 与相邻声明串味
    parts = [b if b.rstrip().endswith(("}", ";")) else b + ";" for b in style_blocks]
    for n in root.descendants():
        s = n.attrs.get("style")
        if s:
            parts.append(s if s.rstrip().endswith(";") else s + ";")
    return "\n".join(parts)


def is_empty_text(node):
    t = node.text().replace("\xa0", "").strip()
    return t == ""


# --------------------------------------------------------------------------- #
# 维度 1：design-token 合规性（权重 25%）
# --------------------------------------------------------------------------- #
def check_design_token(root, style_blocks):
    issues = []
    combined = collect_style_text(root, style_blocks)
    scannable = strip_vars(combined)

    violations = 0
    for m in _DECL_RE.finditer(scannable):
        prop = m.group(1).strip().lower()
        value = m.group(2).strip()
        if not value:
            continue
        # 跳过 CSS 自定义属性定义（--x: 字面量），token 定义处本就应为字面量
        if prop.startswith("--"):
            continue
        if _COLOR_RE.search(value):
            violations += 1
            issues.append(
                '[DT-01] style 中 %s 使用了裸色值 "%s"，请替换为 var(--color-*)'
                % (prop, value[:_VALUE_PREVIEW_LIMIT])
            )
            continue
        if prop == "font-size" and _UNIT_RE.search(value):
            violations += 1
            issues.append(
                '[DT-02] style 中 font-size 使用了裸字号 "%s"，请替换为 var(--fs-*)'
                % value[:_VALUE_PREVIEW_LIMIT]
            )
            continue
        if (prop == "margin" or prop == "padding"
                or prop.startswith("margin-") or prop.startswith("padding-")):
            # DT-03 裸间距——已删除（引擎转换正常；spacing token 档位有限，布局
            # 细节值无对应 token，强制 var 化反而诱发"为过检发明变量"的反模式）
            pass
        if prop == "font-family" and value:
            violations += 1
            issues.append(
                '[DT-04] style 中 font-family 直接指定字体族 "%s"，请替换为 var(--ff-*)'
                % value[:_VALUE_PREVIEW_LIMIT]
            )
            continue

    # DT-05：:root 变量块
    root_missing = False
    root_block = ""
    m = _ROOT_BLOCK_RE.search(combined)
    if m:
        root_block = m.group(1)
    else:
        root_missing = True
    if not root_missing:
        for req in ("--fs-body", "--color-text", "--ff-body"):
            if req not in root_block:
                root_missing = True
                issues.append("[DT-05] :root 变量块缺少必需变量 %s，请补充" % req)
    else:
        issues.append("[DT-05] HTML 缺少 :root 变量声明块，请在 <style> 内补充")

    # DT-06：CSS 变量自引用死循环（--X: var(--X)）——循环依赖使变量解析失败，
    # 该变量所有引用处取初始值（颜色/间距全丢）。实测事故形态（2026-10-10）：
    # :root 内 --color-primary: var(--color-primary) —— 规范示例历史遗留错误，
    # agent 照抄即翻车。每个自引用按 3 个违规计（事故级，放大权重）
    for dm in _VAR_SELF_REF_RE.finditer(combined):
        defined, referenced = dm.group(1), dm.group(2)
        if defined == referenced:
            violations += 3
            issues.append(
                '[DT-06] CSS 变量自引用死循环 "%s: var(%s)" —— 同名循环依赖使变量解析失败、'
                "该变量所有引用处取初始值（颜色/间距全丢）；改名别名或直接声明实际值"
                % (defined, referenced)
            )

    if violations == 0:
        score = 100
    elif violations <= 2:
        score = 80
    elif violations <= 5:
        score = 60
    elif violations <= 10:
        score = 40
    else:
        score = 20

    passed = (not root_missing) and score >= 80
    return {"passed": passed, "score": score, "issues": issues}


# --------------------------------------------------------------------------- #
# 维度 2：结构完整性（权重 25%）
# --------------------------------------------------------------------------- #
def check_structural_integrity(root, style_blocks=None, require_page_furniture=False):
    issues = []
    penalty = 0
    preorder = list(root.descendants())
    style_blocks_ref = style_blocks or []

    # SI-01 标题层级（已大幅放宽：Word 对层级连续性/起点均无要求，跳级与
    # h2 起笔均合法（引擎实测 2026-10-10）——不做 review，不提示，省 token。
    # 仅保留 h6 误用检查：正文场景 h6 几乎必然是把普通段落误写成标题）
    for n in preorder:
        if n.tag == "h6":
            penalty += 15
            issues.append(
                "[SI-01] 正文出现 <h6>——层级过深，通常为把普通段落误写成标题，请改用 <p> 或更高级别"
            )

    # SI-02 表格结构
    # 数据表（含 <th> 表头单元格）必须有 thead+tbody；布局表（无 th，如签章区/
    # 封面栅格/来源注释）无表头概念，只要求 <tbody> 包裹保证结构合法
    tables = [n for n in preorder if n.tag == "table"]
    for idx, tb in enumerate(tables, 1):
        desc_tags = {d.tag for d in tb.descendants()}
        has_th = "th" in desc_tags
        if has_th and ("thead" not in desc_tags or "tbody" not in desc_tags):
            penalty += 20
            issues.append(
                "[SI-02] 第 %d 个数据表（含 <th>）缺少 <thead>/<tbody>，请补全表格结构" % idx
            )
            continue
        if not has_th and "tbody" not in desc_tags:
            penalty += 20
            issues.append(
                "[SI-02] 第 %d 个 <table> 缺少 <tbody> 包裹，请将 <tr> 移入 <tbody>" % idx
            )
            continue
        if has_th:
            thead = next((d for d in tb.descendants() if d.tag == "thead"), None)
            if thead and any(c.tag == "td" for c in thead.descendants()) \
                    and not any(c.tag == "th" for c in thead.descendants()):
                penalty += 20
                issues.append(
                    "[SI-02] 第 %d 个 <table> 的 <thead> 使用 <td> 而非 <th>，请改为 <th>"
                    % idx
                )

    # SI-03 列表非法子元素
    for n in preorder:
        if n.tag in ("ul", "ol"):
            bad = [c.tag for c in n.children if c.tag not in ("li", "#root")]
            if bad:
                penalty += 10
                issues.append(
                    "[SI-03] <%s> 直接包含非 <li> 元素 %s，请仅保留 <li>"
                    % (n.tag, ",".join(sorted(set(bad))))
                )

    # SI-04 非法块级嵌套
    block = {"div", "table", "ul", "ol", "section"} | HEADING_TAGS
    for n in preorder:
        if n.tag == "p":
            if any(d.tag in block for d in n.descendants()):
                penalty += 15
                issues.append("[SI-04] <p> 内嵌套了块级元素，请将块级内容移出 <p>")

    # SI-05 img alt 与 src 路径规范
    for n in preorder:
        if n.tag == "img":
            src = (n.attrs.get("src") or "").strip()
            alt = n.attrs.get("alt")
            if alt is None or alt.strip() == "":
                penalty += 5
                issues.append(
                    '[SI-05] <img src="%s"> 缺少非空 alt 属性，请补充图片说明'
                    % (src[:_VALUE_PREVIEW_LIMIT])
                )
            # 本地转换引擎不知 HTML 所在目录，src 必须用绝对路径或 data: base64；
            # 相对路径与 file:// 转 docx 后图片丢失（http/https 由 SC-06 拦截）
            if not src:
                penalty += 15
                issues.append(
                    "[SI-10] <img> 缺少非空 src 属性，请填写本地绝对路径或 data:image/...;base64"
                )
            elif src.lower().startswith("file:"):
                penalty += 15
                issues.append(
                    '[SI-10] <img src="%s"> 使用了 file:// 协议，转 docx 后图片丢失，请去掉 file:// 改为本地绝对路径'
                    % (src[:50])
                )
            elif not (
                src.startswith("data:")
                or re.match(r"^(?:https?:)?//", src, re.I)
                or src.startswith("/")
                or re.match(r"^[A-Za-z]:[\\/]", src)
            ):
                penalty += 15
                issues.append(
                    '[SI-10] <img src="%s"> 使用了相对路径，转 docx 后图片丢失，请改为本地绝对路径（如 /abs/path/img.png）或 data:image/...;base64'
                    % (src[:50])
                )

    # SI-06 空链接
    for n in preorder:
        if n.tag == "a":
            href = n.attrs.get("href")
            if href is None:
                continue
            h = href.strip()
            if h == "" or h == "#":
                penalty += 5
                issues.append(
                    '[SI-06] <a href="%s"> 为空/占位链接，请补充有效 href 或改为文档内锚点'
                    % href
                )

    # SI-07 inline badge——已删除（引擎实测 2026-10-10：span+background+padding
    # +border-radius 落地为 Word 字符底纹（run 级 w:shd）+ 文字色，可还原；
    # 仅圆角直角化。不做 review 省 token）

    # 预解析 <style> 块中的 class→样式映射（简单解析 .className { ... } 模式；
    # SI-08 布局属性检查需要）
    _class_style_map = {}
    for block in style_blocks_ref:
        for cm in re.finditer(r"\.([\w-]+)\s*\{([^}]*)\}", block):
            _class_style_map[cm.group(1)] = cm.group(2)

    # SI-08 引擎不支持的 CSS 布局属性（position/float/flex/grid）
    # 转换引擎不支持 CSS 盒模型布局（权威注册描述 docengine_mcp_tools.go
    # insert_html_content 列为"已知不支持"），出现即静默降级为普通块级流，
    # 布局意图丢失，必须在生成侧杜绝。
    # 注：原 SI-08（table-in-table 嵌套禁令）已删除——引擎模型层支持真嵌套表格
    # （含 vMerge/gridSpan），2026-10 实测确认，不再作为引擎限制。
    _layout_res = (
        ("display:flex/inline-flex", re.compile(r"display\s*:\s*(?:inline-)?flex", re.I)),
        ("display:grid/inline-grid", re.compile(r"display\s*:\s*(?:inline-)?grid", re.I)),
        ("flex 简写属性", re.compile(r"(?:^|[;\s{])flex\s*:", re.I)),
        ("grid 布局属性", re.compile(r"grid-(?:template|column|row|area|gap)", re.I)),
        ("gap 间距属性", re.compile(r"(?:^|[;\s{])gap\s*:", re.I)),
        ("float", re.compile(r"(?:^|[;\s{])float\s*:", re.I)),
        ("position:absolute/fixed/sticky", re.compile(
            r"position\s*:\s*(?:absolute|fixed|sticky)", re.I)),
    )
    style_sources = list(style_blocks_ref)
    for n in preorder:
        s = n.attrs.get("style") or ""
        for cls_name in (n.attrs.get("class") or "").split():
            cls_style = _class_style_map.get(cls_name)
            if cls_style:
                s = s + ";" + cls_style
        if s:
            style_sources.append(s)
    seen_props = set()
    for src in style_sources:
        for name, rex in _layout_res:
            if name not in seen_props and rex.search(src):
                seen_props.add(name)
    for name in sorted(seen_props):
        penalty += 20
        issues.append(
            "[SI-08] 样式使用了引擎不支持的 CSS 布局属性（%s）。"
            "转换引擎不支持盒模型布局（position/float/flex/grid），会静默降级为普通块级流；"
            "请改用 <table> 承载多列/对齐型布局，纵向排布用默认块级流" % name
        )

    # 注：原 SI-10（@page { size } 检查）已删除——`size: landscape` 方向关键字引擎支持
    # （ParsePageSizeOrientation → 完整 pgSz 落库）；显式双尺寸（size: 297mm 210mm）
    # 宽高照声明落库但不带 orient 横向标记，该写法极冷门，由生成侧规范约束（doc-formatter §2.5），不做门禁。

    # SI-09 页眉页脚需求缺 @page（条件门禁：--require-page-furniture 时启用）
    # 用户要求页眉页脚/页码/封面时，S2 的 HTML 必须以 CSS @page 承载
    # （S3 引擎自动转 Word 页眉页脚域；工具补位是兜底而非正道）。
    if require_page_furniture:
        has_page_rule = any("@page" in (blk or "") for blk in style_blocks_ref)
        if not has_page_rule:
            penalty += 40
            issues.append(
                "[SI-09] 用户要求页眉页脚/页码/封面，但 HTML 缺少 CSS @page 规则。"
                "页眉页脚必须由 HTML 的 <style> 内 @page margin-box 承载"
                "（counter(page) 页码 / 命名页 + section[role] 分节），"
                "S3 引擎自动落地；禁止省略 @page 后改用 doc_insert_footer 工具补位，"
                "更禁止绕道 python-docx（见 doc-formatter §2.5）"
            )

    # SI-11 末节以 <div> 收尾（引擎已知缺陷，实测 2026-10-10：末节尾 div 使
    # 前一节 sectPr 丢失——目录节并入正文节、目录与正文连排同页。
    # 二分定位：div 在中段节/封面节不触发；div 后有平铺块级元素即恢复）
    body_node = next((n for n in preorder if n.tag == "body"), None)
    top_sections = [c for c in (body_node.children if body_node else root.children) if c.tag == "section"]
    if top_sections:
        last_sec = top_sections[-1]
        elem_children = [c for c in last_sec.children if c.tag != "#root"]
        if elem_children and elem_children[-1].tag == "div":
            penalty += 30
            issues.append(
                "[SI-11] 最后一个顶层 <section> 以 <div> 收尾——引擎缺陷使前一节"
                "分节符丢失（目录并入正文、连排同页）。请在末节尾部补平铺块级元素"
                "（<p>/<table>）垫底，或末章不加 div 包裹直接平铺"
            )

    # SI-12 公式里的不支持命令（实测 2026-11-24，editor_sdk 最新 master）：
    # \ce \SI \unit \pu \bm \textcolor 引擎不认识 → 整条公式降级为原文（+warnings）；
    # \tag \color 不报错但静默丢弃编号/颜色，且无任何告警，只能在生成侧拦。
    # 只扫含公式分隔符的文本与 data-latex 属性，<pre>/<code>/<script>/<style> 内是展示源码，跳过
    _latex_bad = re.compile(r"\\(ce|SI|unit|pu|bm|textcolor|color|tag)(?![A-Za-z])")
    _latex_delims = ("$", "\\(", "\\[")
    _latex_skip = {"pre", "code", "kbd", "samp", "script", "style", "textarea"}
    _latex_hits = {}
    for n in preorder:
        anc, skipped = n, False
        while anc is not None:
            if anc.tag in _latex_skip:
                skipped = True
                break
            anc = anc.parent
        if skipped:
            continue
        sources = []
        if n.attrs.get("data-latex"):
            sources.append(n.attrs["data-latex"])
        own = htmlmod.unescape("".join(n.text_parts))
        if any(d in own for d in _latex_delims):
            sources.append(own)
        for src in sources:
            for m in _latex_bad.finditer(src):
                _latex_hits.setdefault(m.group(1), src[max(0, m.start() - 8):m.end() + 12].strip())
    _latex_fix = {
        "ce": "改 \\mathrm{H_2O}、2\\mathrm{CO_2}",
        "SI": "手写数值与单位，如 5\\,\\mathrm{m/s}",
        "unit": "手写单位，如 \\mathrm{m}",
        "pu": "手写数值与单位，如 5\\,\\mathrm{m}",
        "bm": "向量改 \\vec{x}，粗体不支持",
        "textcolor": "颜色不支持，删掉并用公式外的文字说明",
        "color": "颜色不支持，删掉",
        "tag": "删掉，在公式段落后手写编号（1）",
    }
    for cmd in sorted(_latex_hits):
        penalty += 30
        if cmd in ("tag", "color"):
            why = "引擎不报错但会静默丢弃%s，且没有任何告警" % ("公式编号" if cmd == "tag" else "颜色")
        else:
            why = "引擎不认识该命令，整条公式降级为原文（转换结果 warnings 出现 math.latex_failed）"
        issues.append(
            "[SI-12] 公式使用了不支持的 \\%s（…%s…）——%s。%s" % (cmd, _latex_hits[cmd], why, _latex_fix[cmd])
        )

    score = max(0, 100 - penalty)
    return {"passed": score >= 75, "score": score, "issues": issues}


# --------------------------------------------------------------------------- #
# 维度 3：排版合理性（权重 20%）
# --------------------------------------------------------------------------- #
def check_typographic_quality(root, style_blocks=None):
    issues = []
    penalty = 0
    preorder = list(root.descendants())

    # TQ-01 段落长度
    for i, n in enumerate(preorder, 1):
        if n.tag == "p":
            length = len(n.text().strip())
            if length > 500:
                penalty += 10
                issues.append(
                    "[TQ-01] 存在 <p> 含 %d 字符，超出 500 字上限，请断段" % length
                )

    # TQ-02 连续空段落
    run = 0
    flagged = False
    for n in preorder:
        if n.tag == "p":
            if is_empty_text(n) and not list(n.descendants()):
                run += 1
                if run >= 3 and not flagged:
                    penalty += 15
                    flagged = True
                    issues.append(
                        "[TQ-02] 出现连续 3 个及以上空 <p>，请删除多余空段用 margin 控制间距"
                    )
            else:
                run = 0
                flagged = False

    # TQ-03 相邻标题无正文
    last_h = None
    seen_content = False
    for n in preorder:
        if n.tag in HEADING_TAGS:
            lvl = int(n.tag[1])
            if last_h is not None and not seen_content:
                if not (last_h == 1 and lvl == 2):
                    penalty += 10
                    issues.append(
                        "[TQ-03] <h%d> 后直接出现 <h%d>，中间无正文，请补充章节导语"
                        % (last_h, lvl)
                    )
            last_h = lvl
            seen_content = False
        elif n.tag in CONTENT_TAGS:
            if n.tag == "p":
                if not is_empty_text(n):
                    seen_content = True
            else:
                seen_content = True

    # TQ-04 h1 数量与文档名占层级（TQ-05 h2 数量检查已删除）
    h1_nodes = [n for n in preorder if n.tag == "h1"]
    h1 = len(h1_nodes)
    h2 = sum(1 for n in preorder if n.tag == "h2")
    # TQ-04：章级标题建议用 h1（中文 Word 惯例），多个 h1 正常（一章一个）。
    # 无 h1 不做检查——轻量文档从 h2 起笔合法（Word 无层级起点要求，
    # 引擎实测正常落地），属设计裁量不 review 省 token。
    # 仍扣分的真错误：单一 h1 与封面标题同文（文档名冒充章级标题，章被压到 h2）
    if h1 == 1 and h2 >= 2:
        def _norm(s):
            return "".join((s or "").split())
        cover_titles = set()
        for n in preorder:
            if n.tag == "p" and n.classes() & {"cover-title", "doc-title"}:
                t = _norm(n.text())
                if t:
                    cover_titles.add(t)
        if cover_titles:
            h1_text = _norm(h1_nodes[0].text())
            if h1_text and h1_text in cover_titles:
                penalty += 20
                issues.append(
                    "[TQ-04] 文档标题占用 <h1>（与封面标题同文），章级块被压到 <h2>——"
                    "文档标题应由封面承载不占层级，章升为 h1"
                )
    # TQ-05 h2 数量——已删除（数量提示纯审美裁量，与引擎能力和产物正确性无关）

    # TQ-06 正文字号一致性——已删除（引擎实测 2026-10-10 支持混合字号各自
    # 正确落地，12pt/9pt 并存渲染无误；多字号属设计裁量，不做 review 省 token）

    # TQ-07 caption 位置
    for n in preorder:
        if n.tag == "table":
            cap = next((c for c in n.children if c.tag == "caption"), None)
            if cap is not None and n.children[0] is not cap:
                penalty += 5
                issues.append("[TQ-07] <table> 的 <caption> 不是首个子元素，请前置")

    # TQ-08 封面块级元素必须显式声明 text-align（否则被 p{justify} 兜底导致字距撑开）
    cover_marker_classes = {"cover", "cover-page"}
    cover_child_marker_classes = {"subtitle", "report-tag", "report-title"}
    covers = [n for n in preorder if n.classes() & cover_marker_classes]
    for cover in covers:
        for d in cover.descendants():
            if d.tag not in ({"h1"} | {"div", "p"}):
                continue
            cls = d.classes()
            is_cover_block = (
                d.tag == "h1"
                or bool(cls & cover_child_marker_classes)
                or any(c.startswith("cover-") for c in cls)
            )
            if not is_cover_block:
                continue
            style = d.attrs.get("style", "") or ""
            if not re.search(r"\btext-align\s*:", style):
                penalty += 10
                label = "<%s%s>" % (
                    d.tag,
                    (" class=\"%s\"" % d.attrs["class"]) if d.attrs.get("class") else "",
                )
                issues.append(
                    "[TQ-08] 封面 %s 未显式声明 text-align，可能被 p{text-align:justify} 兜底导致字距撑开，请补 style=\"... text-align: center;\""
                    % label
                )

    # TQ-09 标题套引用块样式（左竖线 + 底纹）
    # 标题的层级只应由字号/字重/颜色/间距表达。套上 border-left 竖线 + 浅底纹后，
    # 转 docx 的标题看起来像一段引用或提示框，层级感丢失、与正文强调块混淆。
    # 整块铺满底色（background + color 的蓝底白字）是明确的标题样式，不在此列——
    # 故要求"左竖线"与"底纹"同时出现才判违规。
    _tq09_class_map = _class_style_index(style_blocks)
    for n in preorder:
        if n.tag not in HEADING_TAGS:
            continue
        if _is_quote_styled(_effective_style(n, _tq09_class_map)):
            penalty += 10
            issues.append(
                "[TQ-09] <%s>「%s」套了 border-left 竖线 + 底纹的引用块样式，"
                "转 docx 后会被读成引用而非章节标题；请改用字号/字重/颜色表达层级"
                % (n.tag, (n.text() or "").strip()[:20])
            )

    score = max(0, 100 - penalty)
    return {"passed": score >= 75, "score": score, "issues": issues}


# --------------------------------------------------------------------------- #
# 维度 4：文体契合度（权重 20%）
# --------------------------------------------------------------------------- #
def check_genre_fit(root, genre):
    genre = (genre or "general").strip().lower()
    if genre in ("general", "", "unknown"):
        return {"passed": True, "score": 100, "issues": []}

    all_classes = set()
    all_ids = set()
    data_comp = []
    for n in root.descendants():
        all_classes |= n.classes()
        if n.attrs.get("id"):
            all_ids.add(n.attrs["id"])
        dc = n.attrs.get("data-component")
        if dc:
            data_comp.append((dc, n))
    full_text = root.text()

    missing = []
    critical = False

    def has_class(*names):
        return any(c in all_classes for c in names)

    if genre == "government-doc":
        if not (has_class("doc-number") or ("〔" in full_text and "〕" in full_text and "号" in full_text)):
            missing.append("[GF-01] 缺少发文字号区（.doc-number 或 〔〕号 结构）")
        if not has_class("doc-issuer", "gov-doc-header"):
            missing.append("[GF-02] 缺少红头标题（.doc-issuer / .gov-doc-header）")
        if not has_class("doc-footer-sign", "issuer-sign"):
            missing.append("[GF-03] 缺少落款区（.doc-footer-sign / .issuer-sign）")

    elif genre == "legal-contract":
        if not has_class("party-info"):
            missing.append("[LC-01] 缺少当事人信息区（.party-info）")
        if not (re.search(r"第[\s\S]{0,6}?条", full_text) or re.search(r"第[\s\S]{0,6}?章", full_text)):
            missing.append("[LC-02] 缺少条款编号结构（第X条 / 第X章）")
        if not (has_class("signature-block") and has_class("signature-party")):
            missing.append("[LC-03] 缺少签章区（.signature-block + .signature-party）")

    elif genre == "academic-paper":
        if not has_class("abstract"):
            missing.append("[AP-01] 缺少摘要区（.abstract）")
        if not has_class("references"):
            missing.append("[AP-02] 缺少参考文献区（.references）")

    elif genre == "stock-research":
        # abstract-card 为 doc-typeset 元素规范 (d) 的标准摘要卡载体（SKILL/prompt/模板三方一致）
        if not has_class("abstract-card", "abstract-box", "research-abstract"):
            missing.append("[SR-01] 缺少摘要框（.abstract-card）")
        # 风险提示区两种承载都算通过：callout warning（doc-typeset 模板）与
        # abstract-card 内「风险提示」卡（experts/stock-research 骨架，研报禁 callout 彩色框）
        risk_ok = any(
            dc == "callout"
            and n.attrs.get("data-variant") == "warning"
            and ("风险" in n.text() or "风险" in (n.attrs.get("data-title") or ""))
            for dc, n in data_comp
        ) or any(
            "abstract-card" in n.classes() and n.tag == "table" and "风险提示" in n.text()
            for n in root.descendants()
        )
        if not risk_ok:
            missing.append("[SR-02] 缺少风险提示区（.abstract-card 风险卡或 callout warning，内含“风险”），"
                           "研报必须包含")
            critical = True
        if not has_class("disclaimer"):
            missing.append("[SR-03] 缺少免责声明区（.disclaimer）")

    elif genre == "business-report":
        if not has_class("executive-summary"):
            missing.append("[BR-01] 缺少执行摘要区（.executive-summary）")
        has_table = any(n.tag == "table" for n in root.descendants())
        has_card = any(dc == "data-card" for dc, _ in data_comp)
        if not (has_table or has_card):
            missing.append("[BR-02] 缺少数据表格（<table> 或 data-card）")

    elif genre == "meeting-minutes":
        if not (has_class("attendee-table") or ("姓名" in full_text and "部门" in full_text)):
            missing.append("[MM-01] 缺少出席人列表（.attendee-table 或 姓名/部门 表头）")
        if not has_class("agenda-list", "agenda-item"):
            missing.append("[MM-02] 缺少议题列表（.agenda-list / .agenda-item）")
        if not (has_class("resolution-list", "resolution-item") or "决议" in full_text):
            missing.append("[MM-03] 缺少决议区（.resolution-list / .resolution-item / “决议”）")

    elif genre == "annual-report":
        # 年报的法定要素由 experts/annual-report 的 build.py 生成；门禁拦旁路生成的年报
        pledge_ok = any(
            "board-statement" in n.classes() and "真实" in n.text() and "完整" in n.text()
            for n in root.descendants()
        )
        if not pledge_ok:
            missing.append("[AR-01] 缺少董事会声明（.board-statement 内含“真实、准确、完整”承诺），"
                           "年报必须包含")
            critical = True
        if not has_class("audit-opinion"):
            missing.append("[AR-02] 缺少审计意见说明（.audit-opinion，写明审计机构与意见类型）")
        if not (has_class("major-risk") or "重大风险提示" in full_text):
            missing.append("[AR-03] 缺少重大风险提示（.major-risk），年报必须包含")
            critical = True
        if not any(n.tag == "table" for n in root.descendants()):
            missing.append("[AR-04] 缺少数据表格（年报的财务与经营数据用 .annual-table 承载）")
    else:
        return {"passed": True, "score": 100, "issues": []}

    if critical:
        return {"passed": False, "score": 0, "issues": missing}
    if not missing:
        return {"passed": True, "score": 100, "issues": []}
    if len(missing) == 1:
        return {"passed": False, "score": 70, "issues": missing}
    return {"passed": False, "score": 50, "issues": missing}


# --------------------------------------------------------------------------- #
# 维度 5：装饰使用合理性（权重 10%）
# --------------------------------------------------------------------------- #
def _class_style_index(style_blocks):
    """解析 <style> 里的 .className { ... }，供「样式特征识别」在 class 与 inline 之间统一取值。"""
    out = {}
    for block in style_blocks or []:
        for cm in re.finditer(r"\.([\w-]+)\s*\{([^}]*)\}", block):
            out[cm.group(1)] = cm.group(2)
    return out


def _effective_style(node, class_style_map):
    """节点的生效样式串 = inline style + 其 class 命中的 <style> 规则。"""
    s = node.attrs.get("style") or ""
    for cls_name in (node.attrs.get("class") or "").split():
        extra = class_style_map.get(cls_name)
        if extra:
            s = s + ";" + extra
    return s


_RE_BORDER_LEFT = re.compile(r"border-left\s*:\s*(?!\s*(?:0|none))", re.I)
_RE_HAS_BG = re.compile(r"(?:^|[;\s{])(?:background|background-color)\s*:\s*(?!\s*(?:none|transparent))", re.I)


def _is_quote_styled(style_text):
    """引用块外观：左竖线 + 底纹。标题套这套会被读成引用，而非章节标题。"""
    return bool(_RE_BORDER_LEFT.search(style_text) and _RE_HAS_BG.search(style_text))


def _is_emphasis_block(node, class_style_map):
    """强调块：callout 组件，或带左竖线/底纹的块级段落（截图里的裸 <p style="border-left...">）。"""
    if node.attrs.get("data-component") == "callout":
        return True
    if node.tag not in ("p", "div"):
        return False
    if node.attrs.get("data-src-block") is not None:
        return False
    return _is_quote_styled(_effective_style(node, class_style_map))


def check_decoration_usage(root, style_blocks=None):
    issues = []
    penalty = 0
    preorder = list(root.descendants())
    class_style_map = _class_style_index(style_blocks)

    comp = {"callout": [], "data-card": [], "section-marker": [], "divider": []}
    for n in preorder:
        dc = n.attrs.get("data-component")
        if dc in comp:
            comp[dc].append(n)

    # DU-01 callout 频率
    n_callout = len(comp["callout"])
    if n_callout > 5:
        over = n_callout - 5
        penalty += 10 * over
        issues.append("[DU-01] 文档含 %d 个 callout，超出上限 5 个，请合并或改为正文" % n_callout)

    # DU-02 data-card 空内容
    for i, n in enumerate(comp["data-card"], 1):
        cls = set()
        for d in n.descendants():
            cls |= d.classes()
        if not (cls & {"card-value", "card-kv-list"}):
            penalty += 15
            issues.append("[DU-02] 第 %d 个 data-card 无实际内容，请填充数据或删除" % i)

    # DU-03 danger 语义匹配
    danger_kw = ("禁止", "严禁", "不得", "危险")
    for i, n in enumerate(comp["callout"], 1):
        if n.attrs.get("data-variant") == "danger":
            if not any(k in n.text() for k in danger_kw):
                penalty += 15
                issues.append(
                    "[DU-03] 第 %d 个 callout 使用 danger 变体但内容为普通提示，请改为 info/warning" % i
                )

    # DU-04 连续 divider
    prev_divider = False
    for n in preorder:
        dc = n.attrs.get("data-component")
        if dc == "divider":
            if prev_divider:
                penalty += 10
                issues.append("[DU-04] 出现连续 divider，请删除其中一个或在其间补充内容")
            prev_divider = True
        elif dc in ("callout", "data-card", "section-marker") or n.tag in CONTENT_TAGS or n.tag in HEADING_TAGS:
            if n.tag == "p" and is_empty_text(n):
                continue
            prev_divider = False

    # DU-05 section-marker 层级对齐
    for i, n in enumerate(preorder):
        if n.attrs.get("data-component") == "section-marker":
            level = n.attrs.get("data-level")
            nxt_h = None
            for m in preorder[i + 1:]:
                if m.tag in HEADING_TAGS:
                    nxt_h = m.tag
                    break
            if level and nxt_h and level != nxt_h:
                penalty += 10
                issues.append(
                    "[DU-05] section-marker data-level=%s 与紧邻标题 <%s> 层级不一致，请对齐"
                    % (level, nxt_h)
                )

    # DU-06 装饰密度（WARNING）
    n_p = sum(1 for n in preorder if n.tag == "p")
    numerator = n_callout + len(comp["data-card"]) + len(comp["section-marker"])
    if n_p > 0 and numerator / n_p > 0.5:
        issues.append(
            "[DU-06] 装饰密度 %.2f > 0.5（WARNING），装饰组件偏多，建议精简"
            % (numerator / n_p)
        )

    # DU-07 连续强调块堆叠
    # 普通叙述被逐段套成 callout / 左竖线底纹段落、一个接一个排下来时，装饰会压过正文、
    # 读者失去阅读重心。DU-01 只数 callout 总量、DU-04 只管 divider，都盖不到这种相邻堆叠；
    # 且截图事故里的强调块是裸 <p style="border-left...">（无 data-component），故按样式特征识别。
    emphasis_run = 0
    du07_reported = False
    for n in preorder:
        if n.attrs.get("data-src-block") is not None:
            continue
        if _is_emphasis_block(n, class_style_map):
            # 嵌在上一个强调块内部的子节点不重复计数
            emphasis_run += 1
            if emphasis_run >= 2 and not du07_reported:
                penalty += 15
                du07_reported = True
                issues.append(
                    "[DU-07] 出现连续 %d 个以上强调块（callout 或左竖线+底纹段落）相邻堆叠，"
                    "请让普通叙述回正文段落、并列要点改用 <ul>/<ol> 或 <table>，"
                    "相邻强调块之间须有正文或标题" % emphasis_run
                )
        elif n.tag in HEADING_TAGS or n.tag in CONTENT_TAGS or n.tag == "li":
            if n.tag == "p" and is_empty_text(n):
                continue
            emphasis_run = 0

    score = max(0, 100 - penalty)
    return {"passed": score >= 70, "score": score, "issues": issues}


# --------------------------------------------------------------------------- #
# 维度 6：安全性审查（XSS 防护，一票否决）
# --------------------------------------------------------------------------- #
def _host_of(url):
    m = re.match(r"\s*(?:https?:)?//([^/]+)", url)
    return m.group(1).lower() if m else None


def _is_docs_qq_image_host(host):
    # 腾讯文档图床（docimgN.docs.qq.com / docs.qq.com）判定：严格 host 后缀匹配，
    # 去端口防 "docimg8.docs.qq.com:443" 漏判，前导点防 "evildocs.qq.com" 误命中。
    # 该域名族是 convert_to_html 导出图片的图床，引擎 HardenImages 下载带 Referer
    #（docx-online !66674），create/overwrite 回写时上传替换（!66695），不丢图。
    h = host.split(":", 1)[0]
    return h == "docs.qq.com" or h.endswith(".docs.qq.com")


def check_security(root, style_text, raw_html, builder):
    issues = []
    fail = False
    preorder = list(root.descendants())

    # SC-01 <script>
    if builder.has_script:
        fail = True
        issues.append("[SC-01] 文档存在 <script> 标签，请完全删除")

    # SC-02 内联事件处理器
    for n in preorder:
        on_attrs = [k for k in n.attrs if re.match(r"on\w+$", k)]
        if on_attrs:
            fail = True
            issues.append(
                "[SC-02] <%s> 含内联事件属性 %s，请删除" % (n.tag, ",".join(on_attrs))
            )

    # SC-03 javascript: 伪协议
    for n in preorder:
        for a in ("href", "src", "action"):
            v = n.attrs.get(a)
            if v and v.strip().lower().startswith("javascript:"):
                fail = True
                issues.append(
                    '[SC-03] <%s %s="%s"> 使用 javascript: 伪协议，请改为安全写法'
                    % (n.tag, a, v[:_VALUE_PREVIEW_LIMIT])
                )

    # SC-04 危险嵌入标签
    for n in preorder:
        if n.tag in ("iframe", "object", "embed", "applet", "base"):
            fail = True
            issues.append("[SC-04] 文档存在 <%s> 危险嵌入标签，请删除" % n.tag)

    # SC-05 CSS 危险表达式
    low = style_text.lower()
    for pat, name in (
        (r"expression\s*\(", "expression()"),
        (r"url\(\s*['\"]?\s*javascript:", "url(javascript:)"),
        (r"-moz-binding", "-moz-binding"),
    ):
        if re.search(pat, low):
            fail = True
            issues.append("[SC-05] <style> 含危险表达式 %s，请删除" % name)

    # SC-06 外部资源引用
    for n in preorder:
        for a in ("src", "href", "action"):
            v = n.attrs.get(a)
            if not v:
                continue
            vs = v.strip()
            if vs.startswith("data:") or vs.startswith("#") or vs.startswith("mailto:"):
                continue
            host = _host_of(vs)
            if host is None:
                continue  # 相对路径，允许
            if host in FONT_HOSTS:
                issues.append(
                    "[SC-06] <%s> 引用外部字体服务 %s（WARNING），建议内联" % (n.tag, host)
                )
            elif a == "src" and n.tag == "img" and _is_docs_qq_image_host(host):
                # 腾讯文档图床外链图（convert_to_html 导出即此域）：引擎下载带 Referer
                #（!66674）+ 回写上传替换（!66695），不丢图。agent 直接保留 src，不要
                # 自己下载内联（agent 侧下载不带 Referer，403）。仅放 <img src>，href/action 仍拦
                continue
            else:
                fail = True
                issues.append(
                    '[SC-06] <%s %s="%s"> 引用外部资源，存在注入风险，请改为内联或删除'
                    % (n.tag, a, vs[:50])
                )

    return {"passed": not fail, "score": 0 if fail else 100, "issues": issues}


# --------------------------------------------------------------------------- #
# 主流程
# --------------------------------------------------------------------------- #
def review(html_str, genre=None, require_page_furniture=False, chart_colors=True):
    try:
        return _review(html_str, genre, require_page_furniture, chart_colors)
    except Exception as error:
        message = '[charts] HTML解析或校验失败: ' + str(error)[:300]
        return {'passed': False, 'score': 0, 'error': message,
                'dimensions': {'native_charts': {'passed': False, 'score': 0, 'issues': [message]}},
                'actionable_feedback': [message]}


def _review(html_str, genre=None, require_page_furniture=False, chart_colors=True):
    builder = TreeBuilder()
    builder.feed(html_str)
    builder.close()
    root = builder.root
    style_text = collect_style_text(root, builder.style_blocks)

    dt = check_design_token(root, builder.style_blocks)
    si = check_structural_integrity(root, builder.style_blocks, require_page_furniture)
    tq = check_typographic_quality(root, builder.style_blocks)
    gf = check_genre_fit(root, genre)
    du = check_decoration_usage(root, builder.style_blocks)
    sc = check_security(root, style_text, html_str, builder)
    charts = analyze_charts(html_str, chart_colors=chart_colors)
    blocking = charts['errors'] + [issue for issue in charts['warnings'] if not issue['code'].startswith('CHART_W_')]
    notices = ['[%s] %s' % (issue['code'], issue['message']) for issue in charts['warnings'] if issue['code'].startswith('CHART_W_')]
    nc_issues = ["[%s] %s" % (i["code"], i["message"]) for i in blocking]
    nc = {"passed": not nc_issues, "score": 0 if nc_issues else 100,
          "issues": nc_issues, "valid_count": charts["valid_count"],
          "preserved_count": charts["preserved_count"]}
    if blocking:
        actions = {diagnostic_action(issue) for issue in blocking}
        nc['next_action'] = 'abort' if 'abort' in actions else 'table' if 'table' in actions else 'retry'
        codes = load_diagnostics()
        nc['diagnostics'] = [{**issue, 'action': diagnostic_action(issue),
                              'fix': codes.get(issue['code'], {}).get('fix', '保留普通表格；原图引用错误必须停止。')}
                             for issue in blocking]

    composite = (
        dt["score"] * 0.25
        + si["score"] * 0.25
        + tq["score"] * 0.20
        + gf["score"] * 0.20
        + du["score"] * 0.10
    )
    score = round(composite)

    all_dims_passed = all(d["passed"] for d in (dt, si, tq, gf, du, nc))
    passed = bool(sc["passed"] and all_dims_passed and score >= 80)

    # actionable_feedback：安全 > 文体关键 > DT > SI > TQ > 装饰
    feedback = []
    for d in (sc, nc, gf, dt, si, tq, du):
        feedback.extend(d["issues"])
    feedback.extend(notices)

    return {
        "passed": passed,
        "score": score,
        "dimensions": {
            "design_token_compliance": dt,
            "structural_integrity": si,
            "typographic_quality": tq,
            "genre_fit": gf,
            "decoration_usage": du,
            "security": sc,
            "native_charts": nc,
        },
        "actionable_feedback": feedback,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description="html-review 确定性质量门禁检测")
    src = parser.add_mutually_exclusive_group(required=True)
    src.add_argument("--html", help="待检测 HTML 文件路径")
    src.add_argument("--stdin", action="store_true", help="从标准输入读取 HTML")
    parser.add_argument("--genre", default="general", help="文档类型（government-doc 等）")
    parser.add_argument('--chart-colors', choices=('true', 'false'), default='true', help='实际入口配色能力，旧基础入口传false')
    parser.add_argument(
        "--require-page-furniture",
        action="store_true",
        help="用户要求页眉页脚/页码/封面时传入：强制检查 HTML 含 CSS @page 规则（SI-09）",
    )
    args = parser.parse_args(argv)

    try:
        if args.stdin:
            html_str = sys.stdin.read()
        else:
            with open(args.html, "r", encoding="utf-8") as f:
                html_str = f.read()
    except OSError as e:
        sys.stderr.write("无法读取 HTML 输入: %s\n" % e)
        return 2

    if not html_str.strip():
        sys.stderr.write("HTML 输入为空\n")
        return 2

    report = review(html_str, args.genre, args.require_page_furniture, chart_colors=args.chart_colors == 'true')
    sys.stdout.write(json.dumps(report, ensure_ascii=False, indent=2))
    sys.stdout.write("\n")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
