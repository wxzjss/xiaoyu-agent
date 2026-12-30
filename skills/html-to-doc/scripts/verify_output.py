#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""verify_output.py —— S3 落盘后的完整校验（内容完整性 + 目录版式结构）。

背景（实测 2026-09-15）：引擎存在两处状态相关的偶发行为——
  1. 内容完整性兜底（历史版本曾出现转换丢段，现已覆盖引擎一次转换路径）；
  2. section_break / insert 交互偶发产生错误节结构（"目录"标题段被挂上 sectPr
     成为独立节尾，与 TOC 分隔两页；或拆出空白空节）。
链路侧以落盘后确定性校验暴露错误；失败须定位原因，不通过关闭校验或盲目重跑掩盖缺陷。

用法：
    python3 verify_output.py --html <S2产物.html> --docx <输出.docx> [--require-toc]

校验项：
    C-1 内容完整性：HTML 全部非空段落（p/h1-h6/li/td）特征逐段在 docx 中存在
    （--require-toc 时附加）：
    S-1 HTML 目录标题对应段存在，且其后出现 TOC 域，二者之间无节边界
    S-2 TOC 及子域结构闭合；只核对该 TOC 内 PAGEREF 与 HTML 内部链接数，
        空目录不强制 PAGEREF，缺链接不等同域被切断
    S-3 封面与"目录"标题之间无空节段落（无"空段挂 sectPr"结构）
    S-4 正文节页码重起（存在 w:pgNumType w:start="1"）
    S-6 标题样式绑定：HTML h1~h3 对应文本的 docx 段落须挂 Heading 样式
        （引擎默认只写 outlineLvl 不绑样式——Word 中标题显示"正文"，实测 2026-09-15）

输出：JSON（stdout）
    {"passed": bool, "content": {...}, "structure": {...}, "issues": [...]}

退出码：0=通过；1=校验失败（定位原因，禁止跳过失败校验宣称通过）；2=输入错误
纯 Python 3 标准库。
"""
from __future__ import annotations

import argparse
import html as _html
import json
import logging
import os
import re
import sys
import zipfile
import xml.etree.ElementTree as ET
from html.parser import HTMLParser
from typing import NamedTuple

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "html-review", "scripts"))
from chart_html import analyze_charts, chart_summary, verify_docx_charts, without_native_charts

logging.basicConfig(level=logging.WARNING, format="%(levelname)s %(message)s", stream=sys.stderr)

_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")
_EMPTY_SECT_RE = re.compile(r"<w:p\b[^>]*>\s*<w:pPr>\s*<w:sectPr")
_HTML_COMMENT_RE = re.compile(r"<!--.*?-->", re.S)
# (?<!/) 排除自闭合 <li/>（自闭合无配对闭合标签，入栈会导致栈残留）
_LI_OPEN_RE = re.compile(r"<li\b[^>]*(?<!/)>", re.I)
_LI_CLOSE_RE = re.compile(r"</li\s*>", re.I)
_LIST_BLOCK_RE = re.compile(r"<(ol|ul)\b[^>]*>.*?</\1>", re.S | re.I)


class _LiEvent(NamedTuple):
    pos: int          # 标签起始偏移
    is_open: bool     # True=开标签，False=闭标签
    after_open: int   # 开标签结束偏移（闭标签恒 0）


def _li_inners(body: str) -> list[str]:
    """平衡扫描提取每个 <li> 的完整内容（按开/闭计数配对，含嵌套各层）。

    正则非贪婪 `(.*?)</li>` 遇嵌套列表会在内层 </li> 提前截断：外层 li
    的捕获片段缺嵌套 <ol> 的闭合标签，无法剔除子块 → 父+子文本拼接成
    docx 里不存在的假特征（实测 2026-09-17：嵌套 TOC 二级条目 C-1 误报）。
    每层 li 各自产出 inner：外层含嵌套块（由调用方剔除），内层独立——
    父/子条目均成为可校验特征。
    未闭合的外层 li 无法定位内容边界，不产特征并告警（stderr）——
    残段截断位置任意会产生假特征，宁可告警不静默。
    """
    events = [_LiEvent(m.start(), True, m.end()) for m in _LI_OPEN_RE.finditer(body)]
    events += [_LiEvent(m.start(), False, 0) for m in _LI_CLOSE_RE.finditer(body)]
    events.sort()
    out, stack = [], []  # stack: [(open_pos, inner_start)]
    for ev in events:
        if ev.is_open:
            stack.append((ev.pos, ev.after_open))
        elif stack:
            _, inner_start = stack.pop()
            out.append(body[inner_start:ev.pos])
        else:
            logging.debug("多余 </li>（无对应开标签，偏移 %d），已忽略", ev.pos)
    if stack:
        preview = _WS_RE.sub("", _TAG_RE.sub("", body[stack[-1][1]:stack[-1][1] + 40]))
        logging.warning(
            "%d 个 <li> 未闭合（开标签偏移: %s），其内容未纳入 C-1 特征；"
            "最后一个起始片段: %s…",
            len(stack),
            ", ".join(str(p) for p, _ in stack),
            preview[:20],
        )
    return out


def html_paragraph_feats(html: str) -> list[str]:
    m = re.search(r"<body[^>]*>(.*?)</body>", html, re.S | re.I)
    body = m.group(1) if m else html
    body = _HTML_COMMENT_RE.sub("", body)
    body = re.sub(r"<(script|style)[^>]*>.*?</\1>", "", body, flags=re.S | re.I)
    feats = []
    # li 用平衡扫描单独提取（见 _li_inners）；其余标签正则非嵌套，维持 finditer
    inners = [(t.group(2)) for t in re.finditer(
        r"<(p|h[1-6]|td|blockquote|math)\b[^>]*>(.*?)</\1>", body, re.S | re.I)]
    inners += [i for i in _li_inners(body)]
    for inner in inners:
        # li 先剔除嵌套列表块（完整闭合），只留直接文本——父/子条目各自独立成特征
        inner = _LIST_BLOCK_RE.sub("", inner)
        # 实体解码放在标签剔除之后——先对整个 body unescape 会把文本节点的
        # &lt;/&gt; 转成真实尖括号，干扰标签边界匹配/被误当子标签剔除（AI 评审
        # 2026-09-16）。解码仍是必须的：引擎把实体转为真实字符（&nbsp;→U+00A0），
        # 不解码特征串与 docx 文本不匹配会误报 C-1（实测 2026-09-16）
        text = _WS_RE.sub("", _html.unescape(_TAG_RE.sub("", inner)))
        if len(text) >= 8:
            feats.append(text[:16])
    return feats


class _TocCollector(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack = []
        self.blocks = []

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        block, title = self.stack[-1][1:] if self.stack else (None, False)
        if tag == "nav" and "doc-toc" in (attrs.get("class") or "").split():
            block = {"title": [], "links": 0, "entries": 0}
            self.blocks.append(block)
        if block is not None:
            title = title or "toc-title" in (attrs.get("class") or "").split()
            if tag == "a" and (attrs.get("href") or "").startswith("#") and len(attrs["href"]) > 1:
                block["links"] += 1
            if tag == "li":
                block["entries"] += 1
        if tag not in ("img", "br", "hr", "meta", "link", "input", "source", "wbr"):
            self.stack.append((tag, block, title))

    def handle_endtag(self, tag):
        for index in range(len(self.stack) - 1, -1, -1):
            if self.stack[index][0] == tag:
                del self.stack[index:]
                break

    def handle_data(self, text):
        if self.stack and self.stack[-1][1] is not None and self.stack[-1][2]:
            self.stack[-1][1]["title"].append(text)


def toc_contract(html):
    collector = _TocCollector()
    collector.feed(html)
    collector.close()
    return collector.blocks


def _word_fields(xml):
    fields, stack = [], []
    w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
    root = ET.fromstring(xml)
    paragraphs = {id(node): index for index, node in enumerate(root.iter(w + "p"))}

    def finish(field):
        field["instruction"] = "".join(field.pop("parts"))
        if stack:
            stack[-1]["children"].append(field)
        fields.append(field)

    def visit(node, paragraph=-1):
        paragraph = paragraphs.get(id(node), paragraph)
        if node.tag == w + "fldSimple":
            field = {"parts": [node.get(w + "instr", "")], "closed": True,
                     "separate": True, "children": [], "start_paragraph": paragraph,
                     "end_paragraph": paragraph}
            stack.append(field)
            for child in node:
                visit(child, paragraph)
            finish(stack.pop())
            return
        if node.tag == w + "fldChar":
            kind = node.get(w + "fldCharType")
            if kind == "begin":
                stack.append({"parts": [], "closed": False, "separate": False,
                              "children": [], "start_paragraph": paragraph})
            elif stack and kind == "separate":
                stack[-1]["separate"] = True
            elif stack and kind == "end":
                field = stack.pop()
                field["closed"] = True
                field["end_paragraph"] = paragraph
                finish(field)
        elif node.tag == w + "instrText" and stack:
            stack[-1]["parts"].append(node.text or "")
        for child in node:
            visit(child, paragraph)

    visit(root)
    while stack:
        finish(stack.pop())
    return fields


def _toc_field_status(xml, expected_links):
    fields = _word_fields(xml)
    tocs = [f for f in fields if re.match(r"\s*TOC\b", f["instruction"], re.I)]
    if not tocs:
        return {"toc_field": False, "pageref_count": 0}, ["[S-2] 未找到 TOC 域指令"]
    toc = tocs[0]
    descendants = []
    pending = list(toc["children"])
    while pending:
        field = pending.pop()
        descendants.append(field)
        pending.extend(field["children"])
    pagerefs = [f for f in descendants if re.match(r"\s*PAGEREF\b", f["instruction"], re.I)]
    issues = []
    if not toc["closed"] or not toc["separate"] or any(not f["closed"] or not f["separate"] for f in descendants):
        issues.append("[S-2] TOC 域或其内部子域的 begin/separate/end 结构不完整")
    if len(pagerefs) < expected_links:
        issues.append(f"[S-2] TOC 内页码引用不足（{len(pagerefs)}/{expected_links}），请检查目录条目及锚点；不等同于域截断")
    return {"toc_field": True, "pageref_count": len(pagerefs), "toc_field_closed": toc["closed"],
            "toc_start_paragraph": toc["start_paragraph"],
            "toc_end_paragraph": toc.get("end_paragraph")}, issues


def check(args) -> dict:
    issues = []
    try:
        # --html 支持逗号分隔多文件（兼容能力；主路径为单文件完整 HTML）
        html_parts = []
        for p in str(args.html).split(","):
            p = p.strip()
            if p:
                with open(p, encoding="utf-8", errors="replace") as source:
                    html_parts.append(source.read())
        html = "\n".join(html_parts)
        doc = zipfile.ZipFile(args.docx).read("word/document.xml").decode("utf-8", "ignore")
    except OSError as e:
        print(json.dumps({"passed": False, "error": f"输入读取失败: {e}"}, ensure_ascii=False))
        sys.exit(2)

    # ---- C-1 内容完整性 ----
    try:
        charts = analyze_charts(html, chart_colors=getattr(args, 'chart_colors', True))
    except Exception as error:
        message = '[charts] HTML解析或校验失败: ' + str(error)[:300]
        return {'passed': False, 'error': message, 'content': {}, 'structure': {}, 'issues': [message]}
    issues.extend("[%s] %s" % (i["code"], i["message"]) for i in charts["errors"])
    chart_output = verify_docx_charts(args.docx, charts, getattr(args, "preserved_charts_verified", False),
                                    getattr(args, 'preserved_chart_count', None))
    issues.extend(chart_output["issues"])
    feats = html_paragraph_feats(without_native_charts(html, charts))
    if not feats and not (charts["valid_count"] or charts["preserved_count"]):
        # 空 HTML/结构异常提取不到特征时不得静默通过（verify_content 评审修复随合并带入）
        issues.append("[C-1] HTML 未提取到任何段落特征（文件为空或结构异常），无法校验内容完整性")
    # docx 侧同样做实体解码（与特征侧对称）：正文含 &lt;div&gt; 类转义文本时，
    # document.xml 里是 XML 实体字面，特征侧 unescape 后是真尖括号——不对称
    # 会把完整存在的段误报为丢段（实测 2026-10-19：正文写 "div > p" 误报 C-1）
    plain = _WS_RE.sub("", _html.unescape(_TAG_RE.sub("", doc)))
    missing = [f for f in feats if f not in plain]
    content = {"total": len(feats), "missing_count": len(missing), "missing": missing[:10]}
    if missing:
        issues.append(
            f"[C-1] 内容缺失 {len(missing)}/{len(feats)} 段（转换丢段）："
            + "; ".join(missing[:3])
        )

    structure = {}
    # 标题样式 ID 集合：styles.xml 中含 outlineLvl 或名称含 heading/标题 的样式
    # （引擎为 level=N 生成随机样式 ID，大纲级别在样式定义里而非段落上）——
    # S-6 对所有文档校验，构建不依赖 --require-toc
    heading_style_ids = set()
    try:
        styles = zipfile.ZipFile(args.docx).read("word/styles.xml").decode("utf-8", "ignore")
        for sm in re.finditer(r'<w:style [^>]*w:styleId="([^"]+)"[^>]*>(.*?)</w:style>', styles, re.S):
            sid, sbody = sm.group(1), sm.group(2)
            if "outlineLvl" in sbody or re.search(r'w:val="[^\"]*[Hh]eading', sbody):
                heading_style_ids.add(sid)
    except (OSError, KeyError):
        pass
    structure["heading_style_count"] = len(heading_style_ids)
    if args.require_toc:
        contract = toc_contract(html)
        expected = contract[0] if contract else {"title": [], "links": 0, "entries": 0}
        expected_title = _WS_RE.sub("", "".join(expected["title"])) or "目录"
        structure["toc_expected_links"] = expected["links"]
        # 定位"目录"标题段（nav.doc-toc 的 toc-title 转为普通段，只按文本匹配；
        # 排除 TOC 条目段——条目含 PAGEREF 域）
        title_span = None
        for m in re.finditer(r"<w:p\b[^>]*>((?:(?!</w:p>).)*?)</w:p>", doc, re.S):
            seg = m.group(0)
            if "PAGEREF" in seg or "instrText" in seg:
                continue
            txt = _WS_RE.sub("", _html.unescape("".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", seg))))
            if txt == expected_title:
                title_span = (m.start(), m.end())
                break
        structure["toc_title_found"] = title_span is not None
        if not title_span:
            issues.append(f"[S-1] 未找到目录标题段（文本={expected_title}）")

        # S-2 只检查对应 TOC 的域结构和其内部页码引用。
        try:
            toc_status, toc_issues = _toc_field_status(doc, expected["links"])
            structure.update(toc_status)
            issues.extend(toc_issues)
            if title_span and toc_status["toc_field"]:
                w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
                paragraphs = list(ET.fromstring(doc).iter(w + "p"))
                title_index = next((i for i, p in enumerate(paragraphs)
                    if _WS_RE.sub("", "".join(t.text or "" for t in p.iter(w + "t"))) == expected_title), -1)
                toc_index = toc_status["toc_start_paragraph"]
                gap = paragraphs[title_index:toc_index]
                boundaries = sum(1 for p in gap for _ in p.iter(w + "sectPr"))
                structure["sect_between_title_and_toc"] = boundaries
                if toc_index <= title_index:
                    issues.append("[S-1] TOC 域不在目录标题之后")
                elif boundaries:
                    issues.append(f"[S-1] 目录标题与 TOC 域之间有 {boundaries} 个节边界")
        except ET.ParseError as error:
            issues.append(f"[S-2] 无法解析目录域结构: {error}")
        if expected["entries"] > expected["links"]:
            issues.append("[S-2] HTML 目录条目缺少内部锚点，请修正 href；不等同于域截断")

        # S-3 封面与目录之间无"真空节"（相邻两个 sectPr 之间无任何文本内容）
        if title_span:
            sects = [m for m in re.finditer(r"<w:sectPr", doc)]
            empty_real = 0
            for k in range(len(sects) - 1):
                if sects[k + 1].start() >= title_span[0]:
                    break
                gap = doc[sects[k].end():sects[k + 1].start()]
                texts = re.findall(r"<w:t[^>]*>([^<]*)</w:t>", gap)
                if not any(t.strip() for t in texts):
                    empty_real += 1
            structure["empty_section_before_toc"] = empty_real
            if empty_real:
                issues.append("[S-3] 封面与目录之间存在真空节（相邻分节符间无内容——空白页来源）")

            # S-7 封面内容与目录必须分节：目录标题段之前，最近分节符之后不得
            # 残留内容段——nav 与封面内容同 section 时无分节符，封面与目录连排
            # 同页（实测 2026-09-17：agent 按旧示例把 nav 放进封面 section）
            before = doc[: title_span[0]]
            last_sect_end = before.rfind("</w:sectPr>")
            # 分节并入前段形态（引擎合法形态）：sectPr 位于封面末段 w:pPr 内部，
            # 该段的文本 run 在 sectPr 之后的 XML 位置——同段文本属于封面节，
            # 不算泄漏；只扫分节段落结束（</w:p>）之后的内容
            if last_sect_end >= 0:
                para_end = before.find("</w:p>", last_sect_end)
                scan_from = para_end + len("</w:p>") if para_end >= 0 else last_sect_end + 11
            else:
                scan_from = 0
            head = before[scan_from:]
            cover_leak = [t for t in re.findall(r"<w:t[^>]*>([^<]*)</w:t>", head) if t.strip()]
            structure["cover_toc_sectioned"] = not cover_leak
            if cover_leak:
                issues.append(
                    f"[S-7] 目录标题前有 {len(cover_leak)} 个内容段未分节——封面与目录连排同页"
                    "（nav.doc-toc 须独占一个 cover section，不得与封面内容同节）"
                )

        # S-4 正文页码正确：正文节 pgNumType start∈{0,1}（0=目录页占第0页不显示，
        # 正文第一页=1；1=目录独立节重起），且目录页无页眉页脚（titlePg 在目录所在节）
        start0 = 'w:start="0"' in doc
        start1 = 'w:start="1"' in doc
        structure["body_start0"] = start0
        structure["body_start1"] = start1
        structure["titlePg"] = "titlePg" in doc
        if not (start0 or start1):
            issues.append("[S-4] 正文节未设置页码重起（pgNumType start=0/1 均缺失）")
        elif start0 and "titlePg" not in doc:
            issues.append("[S-4] start=0 方案要求 titlePg（目录页=正文节第一页无页眉页脚）")

        # S-5 正文第一段另起页：TOC 域之后第一个真身标题段，其之前存在节边界
        # （sectPr，正文新节 nextPage 自然另起页）或该段自身带 pageBreakBefore
        toc_field_m = re.search(r"<w:instrText[^>]*>[^<]*TOC", doc)
        search_from = toc_field_m.end() if toc_field_m else 0
        first_body_h1 = None
        for m in re.finditer(r"<w:p\b[^>]*>((?:(?!</w:p>).)*?)</w:p>", doc, re.S):
            if m.start() < search_from:
                continue
            seg = m.group(0)
            if "outlineLvl" in seg and "PAGEREF" not in seg:
                first_body_h1 = m
                break
        pb = bool(first_body_h1 and "pageBreakBefore" in first_body_h1.group(0))
        sect_before = bool(
            first_body_h1 and "<w:sectPr" in doc[search_from:first_body_h1.start()]
        )
        structure["body_first_h1_page_break"] = pb
        structure["body_first_h1_new_section"] = sect_before
        if first_body_h1 and not (pb or sect_before):
            issues.append("[S-5] 正文第一段标题既无前置节边界也无 pageBreakBefore（正文与目录连排同页）")

        # S-8 目录后内容分节：TOC 域之后、下一分节符之前不得出现内容段
        # （目录块独占一节；摘要等前置内容与正文另节排布）
        if structure.get("toc_end_paragraph") is not None:
            w = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
            paragraphs = list(ET.fromstring(doc).iter(w + "p"))
            end = structure["toc_end_paragraph"]
            toc_tail_leak = []
            if next(paragraphs[end].iter(w + "sectPr"), None) is None:
                for paragraph in paragraphs[end + 1:]:
                    txt = _WS_RE.sub("", "".join(t.text or "" for t in paragraph.iter(w + "t")))
                    if txt:
                        toc_tail_leak.append(txt[:12])
                    if next(paragraph.iter(w + "sectPr"), None) is not None:
                        break
            structure["toc_tail_sectioned"] = not toc_tail_leak
            if toc_tail_leak:
                issues.append(
                    f"[S-8] 目录之后有 {len(toc_tail_leak)} 个内容段未分节——目录与后续内容连排同页"
                    "（目录块须独占一节，摘要/正文另节）"
                )

    # S-6 标题样式绑定：HTML h1~h3 对应段落须挂 Heading 样式（pStyle ∈ 含
    # outlineLvl 的样式集合——TOC 条目段 pStyle=TOC1 不在集合，不误判）
    heading_feats = []
    for m in re.finditer(r"<(h[1-3])[^>]*>(.*?)</\1>", html, re.S | re.I):
        t = _WS_RE.sub("", _html.unescape(_TAG_RE.sub("", m.group(2))))
        if len(t) >= 4:
            heading_feats.append(t[:14])
    if heading_feats:
        styled = 0
        sample_missing = []
        for feat in heading_feats:
            found_styled = False
            for pm in re.finditer(r"<w:p\b[^>]*>((?:(?!</w:p>).)*?)</w:p>", doc, re.S):
                seg = pm.group(0)
                if feat not in _WS_RE.sub("", "".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", seg))):
                    continue
                ps = re.search(r'<w:pStyle w:val="([^"]+)"', seg)
                if ps and ps.group(1) in heading_style_ids:
                    found_styled = True
                    break
            if found_styled:
                styled += 1
            else:
                sample_missing.append(feat)
        structure["heading_style_bound"] = f"{styled}/{len(heading_feats)}"
        if sample_missing and styled < len(heading_feats):
            issues.append(
                f"[S-6] {len(heading_feats) - styled}/{len(heading_feats)} 个标题未绑 Heading 样式"
                f"（Word 中显示'正文'，需 doc_apply_named_style 兜底，见 Skill ④f）："
                + "; ".join(sample_missing[:3])
            )

    passed = not issues
    return {"passed": passed, "content": content, "structure": structure, "charts": {**chart_summary(charts), "output": chart_output}, "issues": issues}


def main() -> int:
    ap = argparse.ArgumentParser(description="S3 落盘后完整校验（内容+结构）")
    ap.add_argument("--html", required=True)
    ap.add_argument("--docx", required=True)
    ap.add_argument("--require-toc", action="store_true", help="启用目录结构校验（S-1~S-7）")
    ap.add_argument('--chart-colors', choices=('true', 'false'), default='true')
    ap.add_argument("-v", "--verbose", action="store_true", help="输出 debug 日志（HTML 解析异常排查）")
    args = ap.parse_args()
    args.chart_colors = args.chart_colors == 'true'
    if args.verbose:
        logging.getLogger().setLevel(logging.DEBUG)
    report = check(args)
    sys.stdout.write(json.dumps(report, ensure_ascii=False, indent=2))
    sys.stdout.write("\n")
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())
