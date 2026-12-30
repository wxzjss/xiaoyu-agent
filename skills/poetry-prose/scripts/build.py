#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""文学稿件构建（撰写 / 美化）：整页 page.html → 契约检查 + 文学排版检查 + 门禁 → formatted.html。

版式自由，脚本只查确定性项（references/layout.md §3、§4）：
  · 诗歌：诗行不得缩进、单行不得过长
  · 全部：装饰克制（emoji / 分隔线 / 渐变）、引文待核标记
  · 页面契约（完整 HTML / @page / 封面 / 图片绝对路径）——base/scripts/html_gate.py

模式：
  · --sources：由 expand_writing 转入；先把 <div data-src-block> 占位回填成原文再做检查，成稿后查原文一块不少；
    诗行缩进只查模型自己写的部分（回填进来的原文块模型改不了）
  · --beautify：已有文学稿美化，内容照原文

用法：python3 build.py --dir <work_dir> [--sources <sources_dir>] [--beautify]
stdout：{"ok", "out_path", "form", "lines", "avg_line", "problems", "warnings"}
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

FORMS = ("poem_modern", "poem_classic", "prose", "essay", "critique", "speech")
PROSE_FORMS = ("prose", "essay", "critique", "speech")
DECOR = re.compile(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]")
PLACEHOLDER = re.compile(r"【待核[^】]*】|【待填[^】]*】")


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


def body_html(html):
    return html.split('role="body"', 1)[-1]


def verse_lines(html):
    """诗的正文行：正文节内的非空段落文本。"""
    body = body_html(html)
    out = []
    for m in re.finditer(r"<p\b([^>]*)>(.*?)</p>", body, re.S | re.I):
        text = re.sub(r"<[^>]+>", "", m.group(2)).strip()
        if text:
            out.append((m.group(1), text))
    return out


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

    回填必须在各项检查之前：占位符没有文字，不回填就查不出诗行。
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


def main():
    ap = argparse.ArgumentParser(description="文学稿件构建")
    ap.add_argument("--dir", required=True)
    ap.add_argument("--sources", default="",
                    help="expand_writing 转入时的 sources 目录：回填 data-src-block 占位并查原文覆盖")
    ap.add_argument("--beautify", action="store_true",
                    help="已有文学稿美化：不查诗行数（内容照原文）")
    args = ap.parse_args()
    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    try:
        html = html_gate.read_page(stage2)
    except (OSError, ValueError) as e:
        html_gate.emit({"ok": False, "error": str(e)})
        return 2

    problems, warnings = [], []
    sources = os.path.abspath(args.sources) if args.sources else ""
    # 诗行缩进只查模型自己写的部分：回填进来的原文块模型改不了，报 problem 会死锁
    own_lines = verse_lines(html)
    if sources:
        html = inject_sources(html, sources, problems)   # 先回填，后面的检查才看得到原文
    html_gate.check_page(html, problems, warnings)
    html_gate.check_cover(html, problems)
    meta = load_meta(stage2)
    form = meta.get("form") if meta.get("form") in FORMS else "prose"
    lines = verse_lines(html)
    avg = round(sum(len(t) for _a, t in lines) / len(lines), 1) if lines else 0
    plain = html_gate.strip_tags(html)

    if form.startswith("poem"):
        indented = [t for a, t in own_lines if re.search(r"text-indent\s*:\s*([1-9]|2em)", a)]
        if indented:
            problems.append("诗行缩进：诗歌每行必须顶格（text-indent: 0），检查这 %d 行——如「%s」"
                            % (len(indented), indented[0][:20]))
        if not lines:
            problems.append("正文没有诗行：每行一个 <p>，不要写成整段散文再靠 <br> 折行")
        elif avg > 40:
            warnings.append("诗行平均 %s 字：%s" % (avg, "原文用 <br> 折行的，拆成每行一个 <p class=\"verse\">（拆行不改字）"
                                                    if args.beautify else "现代诗一行 8–25 字为宜，过长的行拆开"))
        if not args.beautify and len(lines) < 4:
            warnings.append("只有 %d 行：诗至少 4 行，短诗也应有完整的一节" % len(lines))
    else:
        if len(lines) and avg < 8:
            warnings.append("段落平均仅 %s 字：散文段落过碎，检查是不是把诗行排版用到了散文上" % avg)

    emojis = DECOR.findall(plain)
    rules = len(re.findall(r"<hr\b", html, re.I))
    gradients = len(re.findall(r"linear-gradient|radial-gradient", html, re.I))
    if emojis or rules + gradients > 2:
        warnings.append("装饰偏多（emoji %d 个、分隔线 %d 条、渐变 %d 处）：文学排版全篇装饰不超过两处"
                        % (len(emojis), rules, gradients))
    if re.search(r"font-family\s*:[^;]*,[^;]*,[^;]*,[^;]*,[^;]*;", html):
        warnings.append("字体族声明超过 4 项：全篇字体不超过 2 种（衬线正文 + 标题）")
    holes = PLACEHOLDER.findall(html)
    if holes:
        warnings.append("【待核】%d 处（交付说明列给用户）：%s" % (len(holes), "、".join(holes[:5])))

    out = html_gate.finish(stage2, html, "general", problems, warnings)
    if sources:
        check_source_kept(out, sources, problems)   # 成稿落盘后再比对，查的是最终产物
    html_gate.emit({"ok": not problems, "out_path": out, "form": form, "lines": len(lines),
                    "avg_line": avg, "problems": problems, "warnings": warnings})
    return 0


if __name__ == "__main__":
    sys.exit(main())
