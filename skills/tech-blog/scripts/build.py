#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""技术写作构建（起草 / 美化 / 诊断）：整页 page.html → 契约检查 + 技术文体检查 + 门禁 → formatted.html。

版式自由，脚本只查确定性项：
  · 保留原文扩写：把 <div data-src-block> 占位回填成原文（--sources），回填后再做下列检查
  · 页面契约（完整 HTML / @page / 封面 / 图片绝对路径）——base/scripts/html_gate.py
  · 代码块：必须有 data-lang、单块行数、最长行宽
  · 结论先行：TL;DR / 前置说明（诊断报告与美化不要求）
  · 图表数量、延伸阅读、【待确认】计数（只报 warning）

用法：python3 build.py --dir <work_dir> [--sources <sources_dir>] [--beautify] [--diagnose]
stdout：{"ok", "out_path", "flavor", "code_blocks", "tables", "images", "problems", "warnings"}
"""
import argparse
import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata

HERE = os.path.dirname(os.path.abspath(__file__))
BASE = os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts"))
sys.path.insert(0, BASE)
import html_gate  # noqa: E402
import plugin_root  # noqa: E402

# 源码树是 src/experts/local/<expert>/，打包后是 <plugin>/experts/<expert>/，层数不同，不写死 ".."
PLUGIN = plugin_root.find()
EXPAND = os.path.join(PLUGIN, "scripts", "wb", "local", "expand")

COVER_PLACEHOLDER = os.path.normpath(os.path.join(HERE, "..", "source", "cover-placeholder.png"))
COVER_MIN_MEAN = 225   # 文字区平均亮度下限
COVER_MIN_P5 = 185     # 文字区最暗 5% 像素亮度下限

FLAVORS = ("article", "tutorial", "arch", "docs", "diagnose")
TLDR = re.compile(r"TL;?DR|结论先行|读完你会|你将学会|本文要点|前置条件|快速开始", re.I)
EXTEND = re.compile(r"延伸阅读|参考资料|参考文献|附录|变更记录|常见问题|FAQ")
COVER_IMG = re.compile(r"(<p\b[^>]*\bdata-cover-light\s*=\s*[\"'][^\"']*[\"'][^>]*>\s*<img\b[^>]*\bsrc\s*=\s*[\"'])([^\"']+)([\"'])",
                       re.I | re.S)


def cover_lightness(path):
    """封面图文字区（按引擎封面居中裁切方式裁到 A4 比例后取上 72%）的
    (平均亮度, 最暗 5% 亮度)；缺 Pillow 或读图失败返回 None。"""
    try:
        from PIL import Image
    except ImportError:
        return None
    try:
        img = Image.open(path).convert("L")
    except Exception:  # noqa: BLE001 — 读图失败一律降级，不区分原因
        return None
    w, h = img.size
    ratio = 11906 / 16838.0  # A4 纵向宽高比
    if w / float(h) > ratio:  # 过宽：左右居中裁切
        nw = int(round(h * ratio))
        img = img.crop(((w - nw) // 2, 0, (w - nw) // 2 + nw, h))
    else:                      # 过高：上下居中裁切
        nh = int(round(w / ratio))
        img = img.crop((0, (h - nh) // 2, w, (h - nh) // 2 + nh))
    w, h = img.size
    box = img.crop((int(w * 0.06), int(h * 0.04), int(w * 0.94), int(h * 0.72)))
    px = list(box.getdata())
    if not px:
        return None
    mean = sum(px) / float(len(px))
    px.sort()
    return mean, px[max(0, int(len(px) * 0.05) - 1)]


def resolve_cover(html, warnings):
    """封面整页背景图只生成一次、必须是浅色：文件缺失 / 为空 / 不是 PNG·JPEG / 文字区偏暗时，
    直接换成 source/cover-placeholder.png，记入 warnings，**不重试、不重新生成**。"""
    m = COVER_IMG.search(html)
    if not m:
        return html
    path = (m.group(2) or "").strip()
    if path.startswith("file://"):
        path = path[7:]
    if not path:
        reason = "封面节的 <img> 没写 src"
    elif not os.path.isfile(path) or os.path.getsize(path) == 0:
        reason = "封面图生成失败或文件不存在（%s）" % path
    else:
        with open(path, "rb") as f:
            magic = f.read(8)
        if not (magic.startswith(b"\x89PNG") or magic.startswith(b"\xff\xd8")):
            reason = "封面图只支持 PNG / JPEG（%s）" % path
        else:
            light = cover_lightness(path)
            if light is None:
                warnings.append("封面背景未做浅色校验（缺 Pillow 或读图失败），请目视确认文字区是浅色：%s" % path)
                return html
            mean, p5 = light
            if mean >= COVER_MIN_MEAN and p5 >= COVER_MIN_P5:
                return html
            reason = ("生成的封面偏暗：文字区平均亮度 %d（须 ≥%d）、最暗 5%% 亮度 %d（须 ≥%d），深色文字会看不清"
                      % (mean, COVER_MIN_MEAN, p5, COVER_MIN_P5))
    if not os.path.isfile(COVER_PLACEHOLDER):
        warnings.append("封面背景异常（%s），且占位图缺失：先运行 scripts/make_cover_art.py" % reason)
        return html
    warnings.append("占位图：封面背景（%s），已换成封面占位图，可自行替换" % reason)
    return html[:m.start()] + m.group(1) + os.path.abspath(COVER_PLACEHOLDER) + m.group(3) + html[m.end():]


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
    """把 <div data-src-block="b-NNNN"></div> 占位换成原文块。

    回填必须在各项检查之前：占位符没有文字，不回填就查不出 TL;DR 与代码块。
    """
    blocks = os.path.join(sources, "source_blocks.json")
    if not os.path.isfile(blocks):
        return html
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


def code_blocks(html):
    """[(lang, 行数, 最长行字符数)]。"""
    out = []
    for m in re.finditer(r"<pre\b([^>]*)>(.*?)</pre>", html, re.S | re.I):
        attrs, body = m.group(1), m.group(2)
        lang = re.search(r"data-lang\s*=\s*[\"']([^\"']+)[\"']", attrs)
        if not lang:
            cls = re.search(r"class\s*=\s*[\"'][^\"']*language-([\w+#-]+)", attrs)
            lang = cls
        text = re.sub(r"<[^>]+>", "", body)
        lines = [ln for ln in text.splitlines()]
        longest = max((len(ln) for ln in lines), default=0)
        out.append((lang.group(1) if lang else "", len(lines), longest))
    return out


FLOW_NODE = re.compile(r"<div\b([^>]*\bdata-node\s*=\s*[\"']([^\"']*)[\"'][^>]*)>(.*?)</div>", re.S | re.I)
DIAMONDS = ("flowchartdecision", "diamond")


def flowchart_nodes(html, problems):
    """data-flowchart 节点文字只显示一行、不自动换行：估算字宽，超过 data-w 就报 problem。
    汉字 / 全角约 14px，其余算半个字；内边距按 20px；菱形只有中间一半能放字。"""
    for m in FLOW_NODE.finditer(html):
        attrs, key, body = m.group(1), m.group(2), m.group(3)
        if re.search(r"<br\b", body, re.I):
            problems.append("流程图节点「%s」里有 <br>：节点文字不支持换行，缩短成一行" % key)
        text = html_gate.strip_tags(body).strip()
        width = re.search(r"\bdata-w\s*=\s*[\"']?(\d+(?:\.\d+)?)", attrs)
        if not text or not width:
            continue
        shape = re.search(r"\bdata-shape\s*=\s*[\"']([^\"']+)", attrs)
        units = sum(1.0 if unicodedata.east_asian_width(c) in ("W", "F") else 0.5 for c in text)
        per = 28 if shape and shape.group(1).lower() in DIAMONDS else 14
        need = int(units * per + 20 + 0.5)
        if float(width.group(1)) < need:
            problems.append("流程图节点「%s」文字「%s」约需宽 %dpx，data-w 只有 %s：节点文字不会换行，"
                            "缩短文字或加宽节点（见 figures.md §2.0）" % (key, text, need, width.group(1)))


def main():
    ap = argparse.ArgumentParser(description="技术写作构建")
    ap.add_argument("--dir", required=True)
    ap.add_argument("--sources", default="",
                    help="expand_existing 转入时的 sources 目录：回填 data-src-block 占位并查原文覆盖")
    ap.add_argument("--diagnose", action="store_true", help="诊断报告：不检查 TL;DR")
    ap.add_argument("--beautify", action="store_true",
                    help="已有文章美化：TL;DR 缺失降为 warning（内容照原文，缺了也改不了）")
    args = ap.parse_args()
    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    try:
        html = html_gate.read_page(stage2)
    except (OSError, ValueError) as e:
        html_gate.emit({"ok": False, "error": str(e)})
        return 2

    problems, warnings = [], []
    sources = os.path.abspath(args.sources) if args.sources else ""
    # 代码块检查只针对模型自己写的块：回填进来的原文块模型改不了，报 problem 会死锁
    own_blocks = code_blocks(html)
    if sources:
        html = inject_sources(html, sources, problems)   # 先回填，后面的检查才看得到原文
    html = resolve_cover(html, warnings)
    html_gate.check_page(html, problems, warnings)
    html_gate.check_cover(html, problems)
    meta = load_meta(stage2)
    flavor = meta.get("flavor") if meta.get("flavor") in FLAVORS else ("diagnose" if args.diagnose else "article")
    diagnose = args.diagnose or flavor == "diagnose"
    flat = html_gate.strip_tags(html)
    blocks = code_blocks(html)
    tables = len(re.findall(r"<table\b", html, re.I))
    images = len(re.findall(r"<img\b", html, re.I))
    holes = re.findall(r"【待确认[^】]*】|【待填[^】]*】", html)

    if not diagnose:
        for i, (lang, lines, longest) in enumerate(own_blocks, 1):
            if not lang:
                problems.append("第 %d 个代码块没有 data-lang：写成 <pre data-lang=\"python\">（或 class=\"language-python\"）"
                                % i)
            if lines > 30:
                warnings.append("第 %d 个代码块有 %d 行：超过 30 行请拆成关键片段，并说明省略部分" % (i, lines))
            if longest > 120:
                warnings.append("第 %d 个代码块最长一行 %d 字符：代码会折行错乱，缩短或拆行" % (i, longest))
        if flavor in ("article", "tutorial", "arch") and not TLDR.search(flat[:1200]):
            # 美化只换版式不改内容，原文没有结论先行块时补不出来，降为 warning 让交付说明带出
            (warnings if args.beautify else problems).append(
                "开头缺少结论先行块：写 3–5 条 TL;DR（article / arch）或「读完你会 + 前置条件 + 耗时」"
                "（tutorial），放在正文第一屏")
        if flavor in ("article", "tutorial") and not blocks:
            warnings.append("没有代码块：技术文章/教程一般至少一块示例代码或命令")
        if tables + images == 0:
            warnings.append("没有任何图表：至少给一个表格（参数 / 版本 / 数据对照）或一张图")
        if not EXTEND.search(flat):
            warnings.append("没有结尾的延伸阅读 / 常见问题 / 变更记录：技术文章建议给出处与后续阅读")
    if holes:
        warnings.append("【待确认】%d 处（交付说明列给用户）：%s" % (len(holes), "、".join(holes[:5])))
    flowchart_nodes(html, problems)

    out = html_gate.finish(stage2, html, "general", problems, warnings)
    if sources:
        check_source_kept(out, sources, problems)   # 成稿落盘后再比对，查的是最终产物
    html_gate.emit({"ok": not problems, "out_path": out, "flavor": flavor,
                    "code_blocks": len(blocks), "tables": tables, "images": images,
                    "problems": problems, "warnings": warnings})
    return 0


if __name__ == "__main__":
    sys.exit(main())
