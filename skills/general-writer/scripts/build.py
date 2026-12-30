#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""通用文档构建（整页 HTML，版式自由）：契约检查 + 体裁检查 + 门禁 → formatted.html。

版式自由：整页 HTML 与 CSS 由模型写在 stage2/page.html 里，脚本只查确定性项：
  · 保留原文扩写/美化：把 <div data-src-block> 占位回填成原文（--sources），回填后再做下列检查
  · 页面契约（完整 HTML / @page / 图片绝对路径 / 封面标题层级）——base/scripts/html_gate.py
  · 按 doc_type 选 html-review 体裁（商业报告 / 通用），体裁法定要素由门禁查（--beautify 一律按通用）
  · 封面要求：report / plan / whitepaper 必须有封面；email 不加
  · 图表、待填项只报 warning（--beautify 不查图表：原文没有就是没有）

用法：python3 build.py --dir <work_dir> [--sources <sources_dir>] [--beautify]
stdout：{"ok", "out_path", "doc_type", "genre", "tables", "problems", "warnings"}
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts"))
sys.path.insert(0, BASE)
import html_gate  # noqa: E402
import plugin_root  # noqa: E402

# 源码树是 src/experts/local/<expert>/，打包后是 <plugin>/experts/<expert>/，层数不同，不写死 ".."
PLUGIN = plugin_root.find()
EXPAND = os.path.join(PLUGIN, "scripts", "wb", "local", "expand")

DOC_TYPES = ("report", "plan", "email", "speech", "whitepaper", "other")
GENRE = {"report": "business-report"}
COVER = ("report", "plan", "whitepaper")
PLACEHOLDER = re.compile(r"【待填[^】]*】|【待核[^】]*】")
EMAIL_ACTION = re.compile(r"请于|请在|回复|确认|截止")


def load_meta(stage2):
    path = os.path.join(stage2, "meta.json")
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            meta = json.load(f)
        return meta if isinstance(meta, dict) else {}
    except ValueError:
        return {}


def detect_doc_type(meta, html):
    if meta.get("doc_type") in DOC_TYPES:
        return meta["doc_type"], "meta.json"
    title = meta.get("title") or ""
    if re.search(r"方案|规划|实施计划|计划书", title):
        return "plan", "标题关键词"
    if re.search(r"报告|白皮书|说明", title):
        return "report", "标题关键词"
    return "other", "默认（其他文体）"


# ── 保留原文扩写 / 美化（writing_mode = expand_existing / beautify）────────────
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


def inject_sources(html, sources, problems):
    """把 <!-- src:b-NNNN --> / <div data-src-block> 占位换成原文块。

    回填必须在各项检查之前：占位符没有文字，不回填就查不出越界特征。
    """
    blocks = os.path.join(sources, "source_blocks.json")
    if not os.path.isfile(blocks):
        return html
    res = {"error": "回填未执行"}
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, "draft.html"), os.path.join(tmp, "injected.html")
        with open(src, "w", encoding="utf-8") as f:
            f.write(re.sub(r"<!--\s*src:(b-\d+)\s*-->", r'<div data-src-block="\1"></div>', html))
        _, res = _run_json([sys.executable, "-B", os.path.join(EXPAND, "inject_source_blocks.py"),
                            "--html", src, "--source-blocks", blocks, "--out", dst])
        if os.path.isfile(dst):
            with open(dst, encoding="utf-8") as f:
                html = f.read()
    if res.get("missing_placeholders"):
        problems.append("page.html 里这些占位在原文中不存在，删掉：%s" % ", ".join(res["missing_placeholders"]))
    if res.get("unused_blocks"):
        problems.append("原文块漏了占位，按 source_view.md 的顺序补上 <div data-src-block=\"…\"></div>：%s"
                        % ", ".join(res["unused_blocks"]))
    if res.get("error"):
        problems.append("原文回填失败：%s" % res["error"])
    return html


def check_source_kept(out_path, sources, problems):
    """原文文字必须一字不少地出现在成稿里（退出码 1 = 有缺失，不是执行失败）。"""
    blocks = os.path.join(sources, "source_blocks.json")
    if not os.path.isfile(blocks):
        return
    cmd = [sys.executable, "-B", os.path.join(EXPAND, "check_source_kept.py"),
           "--html", out_path, "--source-blocks", blocks]
    hf = os.path.join(sources, "source_header_footer.json")
    if os.path.isfile(hf):
        cmd += ["--source-header-footer", hf]
    rc, res = _run_json(cmd)
    if res.get("error"):
        problems.append("原文覆盖门禁执行失败：%s" % res["error"])
        return
    missing = res.get("missing") or []
    if missing:
        detail = "；".join("%s「%s」" % (m.get("id"), m.get("text", "")) for m in missing[:5])
        problems.append("原文有 %d 块没出现在成稿里（占位被删或原文被改写）：%s"
                        % (res.get("missing_count", len(missing)), detail))
    elif rc not in (0, 1):
        problems.append("原文覆盖门禁异常退出（exit %d）" % rc)


def main():
    ap = argparse.ArgumentParser(description="通用文档构建")
    ap.add_argument("--dir", required=True)
    ap.add_argument("--sources", default="",
                    help="expand_existing / beautify 转入时的 sources 目录：回填 data-src-block 占位并查原文覆盖")
    ap.add_argument("--beautify", action="store_true",
                    help="美化已有文档：门禁按通用体裁，不查表格与邮件行动项")
    args = ap.parse_args()
    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    try:
        html = html_gate.read_page(stage2)
    except (OSError, ValueError) as e:
        html_gate.emit({"ok": False, "error": str(e)})
        return 2

    problems, warnings = [], []
    sources = os.path.abspath(args.sources) if args.sources else ""
    if sources:
        html = inject_sources(html, sources, problems)   # 先回填，后面的检查才看得到原文
    html_gate.check_page(html, problems, warnings)
    meta = load_meta(stage2)
    doc_type, how = detect_doc_type(meta, html)
    genre = "general" if args.beautify else GENRE.get(doc_type, "general")

    if doc_type in COVER:
        html_gate.check_cover(html, problems)
    elif re.search(r'role="cover"', html) and doc_type == "email":
        warnings.append("邮件一般不加封面：用主题行 + 称谓开头")

    flat = html_gate.strip_tags(html)
    tables = len(re.findall(r"<table\b", html, re.I))
    holes = PLACEHOLDER.findall(html)

    if not args.beautify:
        if doc_type in ("report", "plan", "whitepaper") and tables == 0:
            warnings.append("没有表格：%s 至少给一个数据表 / 里程碑表 / 预算表" % doc_type)
        if doc_type == "email" and not EMAIL_ACTION.search(flat):
            warnings.append("邮件缺行动与期限：补「请于×日前回复 / 确认」")

    if holes:
        warnings.append("【待填】/【待核】%d 处（交付说明列给用户）：%s" % (len(holes), "、".join(holes[:6])))
    if how == "默认（其他文体）":
        warnings.append("未能从标题识别文体，按 other 处理；文体明确时在 meta.json 写 doc_type")

    out = html_gate.finish(stage2, html, genre, problems, warnings)
    if sources:
        check_source_kept(out, sources, problems)   # 成稿落盘后再比对，查的是最终产物
    report = {"ok": not problems, "out_path": out, "doc_type": doc_type, "genre": genre,
              "tables": tables, "placeholders": len(holes),
              "problems": problems, "warnings": warnings}
    with open(os.path.join(stage2, "build-report.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)
    html_gate.emit(report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
