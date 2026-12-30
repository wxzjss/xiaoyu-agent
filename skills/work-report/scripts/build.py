#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""工作汇报构建（起草 / 美化）：整页 page.html → 契约检查 + 必备块核对 + 门禁 → formatted.html。

版式自由（样式由模型写），脚本只管确定性的部分：
  · 保留原文扩写：把 <div data-src-block> 占位回填成原文（--sources），回填后再做下列检查
  · 页面契约（完整 HTML / @page / 封面 / 图片绝对路径 / 封面标题不用 h1）——base/scripts/html_gate.py
  · 必备块核对（references/writing.md §1 按 kind 的块，缺块报 problem）——半标准内容维度
  · 数据可视化（原生图表 / viz / kpi-table 块的题注、引用、形式混用，只报 warning）——半标准图维度（charts.md）
  · 量化自查：数字个数、表格数、【待填】数量（只报 warning）
  · html-review 门禁（起草按 business-report，美化按 general）

用法：python3 build.py --dir <work_dir> [--sources <sources_dir>] [--beautify]
stdout：{"ok", "out_path", "kind", "blocks": [{"name","found","where"}], "vizzes", "kpis",
         "problems": [...], "warnings": [...]}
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

KINDS = ("annual", "project", "review", "weekly", "contest")
# references/writing.md §1：kind → [(块名, 匹配正则)]
BLOCKS = {
    "annual": [("本期成果", r"成果|业绩|完成情况"), ("工作回顾", r"回顾|背景|过程|做法"),
               ("问题与不足", r"不足|问题|短板"), ("下期规划", r"计划|规划|下一步|明年")],
    "project": [("背景与目标", r"背景|目标|立项"), ("进展与成果", r"进展|成果|完成"),
                ("风险与问题", r"风险|问题|卡点"), ("下一步计划", r"下一步|计划|后续")],
    "review": [("职责与目标", r"职责|岗位|目标"), ("履职成果", r"成果|业绩|完成"),
               ("不足与反思", r"不足|反思|问题"), ("改进措施", r"改进|提升|措施")],
    "weekly": [("本期完成", r"完成|进展|本周工作|本月工作"), ("下期计划", r"下期|下周|下月|计划"),
               ("问题与风险", r"问题|风险|需协调")],
    "contest": [("经历与业绩", r"经历|业绩|成果"), ("岗位认知", r"理解|认知|职责"),
                ("工作设想", r"设想|规划|思路"), ("承诺与表态", r"承诺|表态|保证")],
}
KIND_HINT = {"weekly": r"周报|月报|本周|本月", "contest": r"竞聘|竞选", "review": r"述职|复盘",
             "project": r"项目|阶段汇报|里程碑", "annual": r"年度|季度|总结|年终"}
PLACEHOLDER = re.compile(r"【待填[^】]*】")
# 数据可视化块（charts.md §3）：<table class="viz">（数据条 / 占比条 / 时间轴）、
# <table class="kpi-table">（大数字块）；题注用 <p class="viz-caption"> 承载
VIZ_TABLE = re.compile(r'<table\b[^>]*class="[^"]*\bviz\b[^"]*"', re.I)
KPI_TABLE = re.compile(r'<table\b[^>]*class="[^"]*\bkpi-table\b[^"]*"', re.I)
VIZ_CAPTION = re.compile(r'<p\b[^>]*class="[^"]*\bviz-caption\b[^"]*"[^>]*>(.*?)</p>', re.S | re.I)
# 原生图表（charts.md §3.1）：题注是 figure 自带的 figcaption
CHART_CAPTION = re.compile(r'<figure\b[^>]*\bclass="[^"]*\booxml-chart\b[^"]*"[^>]*>\s*<figcaption>(.*?)</figcaption>',
                           re.S | re.I)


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


def headings(html):
    return [(m.group(1).lower(), re.sub(r"<[^>]+>", "", m.group(2)).strip())
            for m in re.finditer(r"<(h[1-3])\b[^>]*>(.*?)</\1>", html, re.S | re.I)]


def detect_kind(html, meta):
    if meta.get("kind") in KINDS:
        return meta["kind"], "meta.json"
    text = html_gate.strip_tags(html)[:2000]
    title = meta.get("title") or ""
    for kind in ("weekly", "contest", "review", "project", "annual"):
        if re.search(KIND_HINT[kind], title + text):
            return kind, "标题 / 正文关键词"
    return "annual", "默认（年度总结的块最全）"


def check_blocks(html, kind):
    """按 kind 核对必备块：先看标题，再看正文（标题命中算命中，正文命中也算）。"""
    rows, missed = [], []
    hs = headings(html)
    flat = html_gate.strip_tags(html)
    for name, pattern in BLOCKS[kind]:
        where = next((t for _tag, t in hs if re.search(pattern, t)), "")
        if not where and re.search(pattern, flat):
            where = "正文"
        rows.append({"name": name, "found": bool(where), "where": where or "缺失"})
        if not where:
            missed.append(name)
    return rows, missed


# ── 保留原文扩写（writing_mode = expand_existing）────────────────────────────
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
    """把 <!-- src:b-NNNN --> 占位换成原文块。

    回填必须在各项检查之前：占位符没有文字，不回填就查不出必备块。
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
    rc, res = _run_json([sys.executable, "-B", os.path.join(EXPAND, "check_source_kept.py"),
                         "--html", out_path, "--source-blocks", blocks])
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


# ── 数据可视化检查（半标准：形式自由，只查「合格」标准）──────────────────────
def check_viz(html, warnings):
    """viz / kpi-table 块的题注、引用与形式混用检查，全部记 warning。

    工作汇报的可视化是「锦上添花」，不做 hard problem，只用量化指标引导（charts.md §1–§4）。
    """
    vizzes = len(VIZ_TABLE.findall(html))
    kpis = len(KPI_TABLE.findall(html))
    charts = CHART_CAPTION.findall(html)
    if vizzes == 0 and kpis == 0 and not charts:
        return
    caps = [re.sub(r"<[^>]+>", "", c).strip() for c in VIZ_CAPTION.findall(html) + charts]
    body = html_gate.strip_tags(html)
    kinds = (["图表"] if charts else []) + (["时间轴"] if vizzes else []) + (["指标卡"] if kpis else [])
    if len(kinds) == 1:
        warnings.append("可视化只用了「%s」一种形态：趋势 / 对比 / 占比用图表、核心结果用指标卡、阶段用时间轴、"
                        "多指标对照用表，混用才有层次（charts.md §2）" % kinds[0])
    for cap in caps:
        norm = re.sub(r"\s+", "", cap)
        if not norm:
            continue
        m = re.search(r"[图表]\s*\d+", cap)  # 去空白前取编号，否则「图1 2026 年…」会读成「图12026」
        if m and re.sub(r"\s+", "", m.group(0)) not in re.sub(r"\s+", "", body.replace(cap, "", 1)):
            warnings.append("可视化块「%s」未在正文引用：在它前面写「见图…/见表…」并解读（charts.md §1.3）"
                            % cap[:18])
        if re.fullmatch(r"[图表]\s*\d+\s*[\u4e00-\u9fff]{2,8}", norm):
            warnings.append("题注「%s」只是名词标签：改成结论式（把「是什么」换成「所以怎样」）（charts.md §1.1）"
                            % norm)


def main():
    ap = argparse.ArgumentParser(description="工作汇报构建")
    ap.add_argument("--dir", required=True)
    ap.add_argument("--beautify", action="store_true", help="美化：不检查必备块")
    ap.add_argument("--sources", default="",
                    help="expand_existing 转入时的 sources 目录：回填 data-src-block 占位并查原文覆盖")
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
    html_gate.check_cover(html, problems)
    meta = load_meta(stage2)
    kind, how = detect_kind(html, meta)
    numbers = len(re.findall(r"\d+(?:\.\d+)?\s*[%％]?|\d[\d,]*\.\d+", html_gate.strip_tags(html)))
    tables = len(re.findall(r"<table\b", html, re.I))
    holes = PLACEHOLDER.findall(html)

    rows = []
    if args.beautify:
        rows, missed = check_blocks(html, kind)
        for row in rows:
            if not row["found"]:
                warnings.append("原文缺少必备块「%s」（美化不改内容，建议补写）" % row["name"])
    else:
        rows, missed = check_blocks(html, kind)
        for name in missed:
            problems.append("[块] 缺少必备块「%s」：%s 类型的汇报必须有这一块（references/writing.md §1），"
                            "按该块要求补一节，标题写清块名" % (name, kind))
        if tables == 0:
            warnings.append("没有表格：成果与数据建议至少用一个表格 / 指标卡呈现（layout.md §4）")
        if numbers < 5:
            warnings.append("量化数字只有 %d 处：成果要写成「动作 + 量化结果 + 价值」" % numbers)
        if not re.search(r"摘要|核心成果|executive-summary", html):
            warnings.append("没有执行摘要：500 字以上建议在正文开头写一段执行摘要（writing.md §2）")

    if holes:
        warnings.append("【待填】%d 处（交付说明列给用户）：%s" % (len(holes), "、".join(holes[:6])))
    if how == "默认（年度总结的块最全）":
        warnings.append("未能从标题识别汇报类型，按 annual 核对必备块；类型不对时在 meta.json 写 kind")

    check_viz(html, warnings)
    out = html_gate.finish(stage2, html, "general" if args.beautify else "business-report", problems, warnings)
    if sources:
        check_source_kept(out, sources, problems)   # 成稿落盘后再比对，查的是最终产物
    html_gate.emit({"ok": not problems, "out_path": out, "kind": kind, "blocks": rows,
                    "tables": tables,
                    "vizzes": len(VIZ_TABLE.findall(html)), "kpis": len(KPI_TABLE.findall(html)),
                    "charts": len(CHART_CAPTION.findall(html)),
                    "placeholders": len(holes), "problems": problems, "warnings": warnings})
    return 0


if __name__ == "__main__":
    sys.exit(main())
