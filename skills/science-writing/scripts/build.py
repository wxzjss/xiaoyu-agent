#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""科普构建（起草 / 美化 / 审核）：整页 page.html → 契约检查 + 科普专项检查 + 门禁 → formatted.html。

科普的硬要求（本专家版式固定要求）：
  · 封面必须是整页背景图封面（data-cover-light），标题叠图不用 h1
  · 封面图必须是浅色（标题是深色字，转 docx 不压暗）
  · 正文三类视觉内容齐备：配图 + 数据表 table.data-table + 数据图 figure.ooxml-chart
  · 所有图都是 PNG，不用 SVG（转换时会被栅格化，中文可能变方框）；用什么方法生成不管
  · 文末必须有「参考资料」段（3–8 条可查来源）
与论文专家同口径：正文图文件缺失或为空时换成 source/placeholder.png 并记 warning（生成失败不重试）。
其余为量化自查（占位图、蓝色、绝对化表述、图数），只报 warning。

模式：
  · --sources：由 expand_writing 转入；先把 <div data-src-block> 占位回填成原文再做检查，成稿后查原文一块不少；
    数字只能取自资料，三类视觉内容缺失降为 warning（不逼模型编数据）
  · --beautify：已有科普美化，内容照原文；参考资料、三类视觉内容缺失降为 warning
  · --review：审核意见，跳过上述硬要求

用法：python3 build.py --dir <work_dir> [--sources <sources_dir>] [--beautify | --review]
stdout：{"ok", "out_path", "photos", "data_tables", "charts", "sources", "covered_bg",
        "problems", "warnings"}
"""
import argparse
import html as htmlmod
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

SOURCES = re.compile(r"参考资料|参考文献|资料来源|延伸阅读")
ABSOLUTE = re.compile(r"一定|必然|彻底|百分之百|绝对|治愈|根治|有毒|致癌")
PLACEHOLDER = re.compile(r"【待核实[^】]*】|【待填[^】]*】")

A4_RATIO = 210.0 / 297.0
COVER_MIN_MEAN = 205  # 封面整图平均亮度下限（0–255）：深色字压在图上要够亮
COVER_MIN_P5 = 120    # 最暗 5% 像素亮度下限：允许少量暗部细节，不允许大片深色

# 蓝色口径：色相 205°–250° 且饱和度 ≥25%、亮度 15%–90%（references/layout.md §2）
BLUE_HUE = (205.0, 250.0)
BLUE_NAMES = re.compile(
    r"\b(blue|navy|mediumblue|darkblue|midnightblue|royalblue|steelblue|dodgerblue|"
    r"cornflowerblue|deepskyblue|lightskyblue|skyblue|lightblue|powderblue|slateblue|"
    r"darkslateblue|lightsteelblue)\b", re.I)
HEX = re.compile(r"#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b")


def count_sources(html):
    tail = html[-3000:]
    m = SOURCES.search(tail)
    if not m:
        return 0
    text = html_gate.strip_tags(tail)
    return len(set(re.findall(r"(?:^|[\s\u3000])(\d{1,2})[.、]", text)))


def cover_img_src(html):
    """取 data-cover-light 那张封面图的 src（本地绝对路径）。"""
    i = html.find("data-cover-light")
    if i < 0:
        return ""
    m = re.search(r"<img\b[^>]*\bsrc\s*=\s*[\"']([^\"']+)[\"']", html[i:i + 1500], re.I)
    return m.group(1) if m else ""


def cover_lightness(path):
    """返回封面图（居中裁到 A4 比例后）的 (平均亮度, 5% 分位亮度)；缺 Pillow 或读图失败返回 None。"""
    try:
        from PIL import Image
    except ImportError:
        return None
    try:
        with Image.open(path) as im:
            g = im.convert("L")
    except (OSError, ValueError):
        return None
    w, h = g.size
    if w / float(h) > A4_RATIO:
        cw = int(round(h * A4_RATIO))
        g = g.crop(((w - cw) // 2, 0, (w - cw) // 2 + cw, h))
    else:
        ch = int(round(w / A4_RATIO))
        g = g.crop((0, (h - ch) // 2, w, (h - ch) // 2 + ch))
    hist = g.resize((210, 297)).histogram()
    total = float(sum(hist)) or 1.0
    mean = sum(i * n for i, n in enumerate(hist)) / total
    acc, p5 = 0, 0
    for i, n in enumerate(hist):
        acc += n
        if acc >= total * 0.05:
            p5 = i
            break
    return mean, p5


def check_cover_light(html, problems, warnings):
    src = cover_img_src(html)
    if not src or not src.startswith("/"):
        return
    if not os.path.isfile(src):
        warnings.append("封面图文件不存在，无法校验浅色：%s" % src)
        return
    light = cover_lightness(src)
    if light is None:
        warnings.append("封面未做浅色校验（缺 Pillow 或读图失败），请目视确认是浅色图：%s" % src)
        return
    mean, p5 = light
    if mean < COVER_MIN_MEAN or p5 < COVER_MIN_P5:
        problems.append(
            "封面图偏暗（平均亮度 %d，须 ≥%d；最暗 5%% 亮度 %d，须 ≥%d）：科普封面是浅色底 + 深色标题，"
            "转 docx 不压暗，暗图会让标题读不清。调亮或按 references/figures.md §3 的要求"
            "「高调、近白、无暗部」重生成一次；仍偏暗就改成浅色纯底 + 大字标题封面并在交付说明注明"
            % (mean, COVER_MIN_MEAN, p5, COVER_MIN_P5))


def _hsl(value):
    if len(value) == 3:
        value = "".join(c * 2 for c in value)
    r, g, b = (int(value[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    mx, mn = max(r, g, b), min(r, g, b)
    light = (mx + mn) / 2
    if mx == mn:
        return 0.0, 0.0, light
    d = mx - mn
    sat = d / (2 - mx - mn) if light > 0.5 else d / (mx + mn)
    if mx == r:
        hue = ((g - b) / d) % 6
    elif mx == g:
        hue = (b - r) / d + 2
    else:
        hue = (r - g) / d + 4
    return hue * 60, sat, light


def _blue_hits(text):
    hits = []
    for value in HEX.findall(text):
        hue, sat, light = _hsl(value)
        if BLUE_HUE[0] <= hue <= BLUE_HUE[1] and sat >= 0.25 and 0.15 <= light <= 0.90:
            hits.append("#" + value.upper())
    return hits + [m.group(0).lower() for m in BLUE_NAMES.finditer(text)]


def check_no_blue(html, warnings):
    """只扫 <style> 与行内 style，避免正文里的 # 号误报。"""
    css = "\n".join(re.findall(r"<style\b[^>]*>(.*?)</style>", html, re.S | re.I)
                    + re.findall(r"style\s*=\s*\"([^\"]*)\"", html, re.I))
    hits = _blue_hits(css)
    if hits:
        warnings.append(
            "用了蓝色 %d 处：%s——蓝色是 AI 生成文档的典型默认色，科普应避开。"
            "换成 references/layout.md §2 的调色板（墨绿 / 深青 / 赭石 / 紫棠 / 橄榄灰 / 玄墨），"
            "海洋与天空题材用「深青 #14494F」；用户点名要蓝色时不用改" % (len(set(hits)), "、".join(sorted(set(hits))[:6])))


# ── 正文图 ───────────────────────────────────────────────────────────────
_IMG_TAG = re.compile(r"<img\b[^>]*>", re.I)
PLACEHOLDER_IMG = os.path.normpath(os.path.join(HERE, "..", "source", "placeholder.png"))


def _src(tag):
    m = re.search(r"\bsrc\s*=\s*[\"']([^\"']+)[\"']", tag, re.I)
    return m.group(1) if m else ""


def split_images(html):
    """正文视觉按身份分成 (数据图, 配图)。数据图是原生图表 figure.ooxml-chart（charts.md §4）；
    旧稿里 <img data-chart="1"> 声明的图片数据图也算。"""
    body = html.split('role="body"', 1)[-1]
    charts = ["ooxml-chart"] * len(re.findall(r"<figure\b[^>]*\bclass=[\"'][^\"']*\booxml-chart\b", body, re.I))
    photos = []
    for tag in _IMG_TAG.findall(body):
        (charts if re.search(r"\bdata-chart\s*=\s*[\"']?1", tag, re.I) else photos).append(_src(tag))
    return charts, photos


def fill_missing_images(html, warnings):
    """与论文专家同口径：正文图（封面除外）src 指向的文件不存在或为空时换成占位图，
    记入 warnings（交付说明的占位图清单）。生成失败不重试，靠这里兜底。"""
    marker = 'role="body"'
    if marker not in html:
        return html
    head, body = html.split(marker, 1)

    def repl(m):
        tag = m.group(0)
        src = _src(tag)
        path = htmlmod.unescape(src)
        if path.startswith("file://"):
            path = path[7:]
        if re.match(r"^[a-z]+:", path, re.I) or (path and os.path.isfile(path) and os.path.getsize(path) > 0):
            return tag
        alt = re.search(r"\balt\s*=\s*[\"']([^\"']*)[\"']", tag, re.I)
        warnings.append("占位图：%s（%s），交付时告诉用户可替换"
                        % (htmlmod.unescape(alt.group(1)) if alt else "无图题", path or "无 src"))
        if src:
            return tag.replace(src, PLACEHOLDER_IMG, 1)
        return tag.replace("<img", '<img src="%s"' % PLACEHOLDER_IMG, 1)

    return head + marker + _IMG_TAG.sub(repl, body)


def check_no_svg(charts, photos, problems):
    svgs = [os.path.basename(p) for p in charts + photos if p.lower().split("?")[0].endswith(".svg")]
    if svgs:
        problems.append("正文图用了 SVG：%s——转 docx 时 SVG 会被栅格化，中文可能变方框。"
                        "所有图改为 PNG，存 stage2/figures/fig-<图号>.png"
                        "（references/figures.md §2）" % "、".join(svgs[:5]))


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

    回填必须在各项检查之前：占位符没有文字，不回填就查不出参考资料与原文自带的图表。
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


def main():
    ap = argparse.ArgumentParser(description="科普构建")
    ap.add_argument("--dir", required=True)
    ap.add_argument("--sources", default="",
                    help="expand_writing 转入时的 sources 目录：回填 data-src-block 占位并查原文覆盖")
    mode = ap.add_mutually_exclusive_group()
    mode.add_argument("--beautify", action="store_true",
                      help="已有科普美化：参考资料与三类视觉内容缺失降为 warning（内容照原文，缺了也补不出来）")
    mode.add_argument("--review", action="store_true", help="审核意见：跳过整页背景封面 / 参考资料要求")
    args = ap.parse_args()
    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    try:
        html = html_gate.read_page(stage2)
    except (OSError, ValueError) as e:
        html_gate.emit({"ok": False, "error": str(e)})
        return 2

    problems, warnings = [], []
    sources_dir = os.path.abspath(args.sources) if args.sources else ""
    # SVG 与蓝色只查模型自己写的部分：回填进来的原文块模型改不了，报 problem 会死锁
    own_charts, own_photos = split_images(html)
    own_html = html
    if sources_dir:
        html = inject_sources(html, sources_dir, problems)   # 先回填，后面的检查才看得到原文
    html_gate.check_page(html, problems, warnings)
    html_gate.check_cover(html, problems)
    flat = html_gate.strip_tags(html)
    words = html_gate.count_words(html)
    images = len(re.findall(r"<img\b", html, re.I))
    covered = "data-cover-light" in html
    sources = count_sources(html)
    holes = PLACEHOLDER.findall(html)
    charts, photos = split_images(html)           # 数据图（data-chart）/ 配图
    data_tables = len(re.findall(r"<table\b[^>]*\bclass\s*=\s*[\"'][^\"']*\bdata-table\b", html, re.I))
    html = fill_missing_images(html, warnings)
    # 美化不加内容、扩写时数字只能取自资料：这两种情况缺了补不出来，硬要求降为 warning
    soft = args.beautify or bool(sources_dir)

    if not args.review:
        if not covered:
            problems.append("封面缺少整页背景图：科普的封面必须是满版浅色主视觉，在 section[role=\"cover\"] 内写 "
                            "<p data-cover-light=\"1\"><img src=\"绝对路径\"></p>，深色标题叠在图上（references/figures.md §3）")
        else:
            check_cover_light(html, problems, warnings)
        check_no_blue(own_html, warnings)
        if sources < 3:
            (warnings if args.beautify else problems).append(
                "文末缺少参考资料：科普必须给 3–8 条可查来源（期刊 / 机构 / 官方数据），"
                "用编号列表（1. 作者. 标题. 来源, 年份），正文关键论断标序号")
        short = words < 1500
        missing = []
        if not photos:
            missing.append("配图（实拍 / 氛围 / 示意图，正文 2–4 张）")
        if data_tables == 0:
            missing.append("数据表 <table class=\"data-table\">（三线表，罗列可对照的数值）")
        if not charts:
            missing.append("数据图（原生图表 figure.ooxml-chart，见 references/charts.md §4）")
        if missing:
            msg = ("缺少视觉内容：科普必须配图、数据表、数据图三类齐备，还缺 %s。"
                   "数据图写法见 references/charts.md §4；题注写「编号 + 结论」，"
                   "正文要出现「见图N / 见表N」并解读" % "、".join(missing))
            if soft:
                msg += "。资料 / 原文里没有可用数据时不要编，交付说明写明缺了哪类"
            (warnings if (short or soft) else problems).append(msg)
        check_no_svg(own_charts, own_photos, warnings if args.beautify else problems)
        if len(photos) > 5:
            warnings.append("正文配图 %d 张：超过 5 张会稀释文字，建议合并或删减" % len(photos))
        hits = ["「%s」" % m.group(0) for m in ABSOLUTE.finditer(flat)]
        if hits:
            warnings.append("绝对化 / 高风险表述 %d 处：%s——确认有明确来源与适用条件，否则改为限定表述"
                            % (len(hits), "、".join(sorted(set(hits))[:6])))
        if not re.search(r"证据|研究|数据显示|样本", flat):
            warnings.append("正文没有提到证据：关键论断要给出证据等级（随机对照 / 队列 / 动物实验 / 专家观点）")
    if holes:
        warnings.append("【待核实】%d 处（交付说明列给用户）：%s" % (len(holes), "、".join(holes[:5])))

    out = html_gate.finish(stage2, html, "general", problems, warnings)
    if sources_dir:
        check_source_kept(out, sources_dir, problems)   # 成稿落盘后再比对，查的是最终产物
    html_gate.emit({"ok": not problems, "out_path": out, "images": images,
                    "photos": len(photos), "data_tables": data_tables, "charts": len(charts),
                    "sources": sources, "covered_bg": covered,
                    "problems": problems, "warnings": warnings})
    return 0


if __name__ == "__main__":
    sys.exit(main())
