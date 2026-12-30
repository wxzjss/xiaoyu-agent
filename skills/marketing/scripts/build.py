#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""营销文案构建：正文 + meta → 完整 HTML，并一次给出全部问题。

模型只写 <work_dir>/stage2/body.html（正文片段：h1–h3 / p / ul / table / img，可用 ../source/head.html
的组件 class、行内样式，也可自带 <style>）和 meta.json；本脚本负责：
  1. 保留原文扩写：把 <div data-src-block> 占位回填成原文（--sources）；
  2. 图只生成一次：缺图 / 生成失败 / 内容重复的图换占位图（封面换通用封面占位图）；图补 alt；表格补 <tbody>；
  3. 套 head：配色方案注入 :root、封面（meta.cover 整页衬底图 + 标题，由转换引擎直接铺底）、
     品牌 logo（meta.logo：封面左上角白底卡片 + 正文页眉，页眉走 @page content: url(data:...)）、
     正文分节、页码 / 原文页眉页脚；
  4. 检查：广告法违禁词、必须有图、封面横版、原文覆盖（--sources）、html-review 门禁
     （--beautify 美化已有文案时违禁词只报 warning，不改原文）。

meta.json：{"title": "主标题", "subtitle": "副标题", "kicker": "封面小字", "cover": "<封面图绝对路径>",
            "logo": "<logo 绝对路径>" 或 "占位", "palette": "科技蓝" 或 ["#主色", "#辅色", "#点缀色"],
            "page_number": false}
用法：python3 build.py --dir <work_dir> [--sources <sources_dir>] [--beautify]
stdout：{"ok": bool, "out_path": "...", "palette": "...", "images": N, "problems": [...], "warnings": [...]}
退出码：0（含 ok=false）；2 输入缺失或格式错误
"""
import argparse
import base64
import hashlib
import html as htmlmod
import json
import os
import re
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.normpath(os.path.join(HERE, "..", "..", "base", "scripts")))
import plugin_root  # noqa: E402

PLUGIN = plugin_root.find()  # 源码树比打包产物多一层 local/online，不能写死 ".."
HEAD = os.path.join(HERE, "..", "source", "head.html")
PLACEHOLDER = os.path.join(HERE, "..", "source", "placeholder.png")
LOGO_PLACEHOLDER = os.path.join(HERE, "..", "source", "logo-placeholder.png")
COVER_PLACEHOLDER = os.path.join(HERE, "..", "source", "cover-placeholder.jpg")  # 通用竖版封面，无文字
REVIEW = os.path.join(PLUGIN, "skills", "html-review", "scripts", "review_html.py")
EXPAND = os.path.join(PLUGIN, "scripts", "wb", "local", "expand")

# 预设配色（主色 / 辅色 / 点缀色），与 references/layout.md「预设配色方案」一致
PALETTES = {
    "活力橙": ("#FF6B35", "#FF3CAC", "#F9D649"),
    "科技蓝": ("#0052D9", "#3259B4", "#86B7FE"),
    "极简黑白": ("#1D1D1F", "#000000", "#0071E3"),
    "激情红": ("#F40009", "#E50914", "#221F1F"),
    "暖橙黄": ("#FF6900", "#FFC72C", "#FF9900"),
    "抖音炫动": ("#FE2C55", "#25F4EE", "#000000"),
    "自然绿": ("#006241", "#1E3932", "#F2F0EB"),
}
DEFAULT_PALETTE = "活力橙"
HEX = re.compile(r"^#[0-9A-Fa-f]{6}$")
DARK_TEXT, LIGHT_TEXT = "#1F2329", "#FFFFFF"
CONTENT_WIDTH_PX = 643  # A4 宽 21cm - 左右各 2cm
COVER_LOGO_BOX_PX = (150, 54)  # 封面 logo 最大宽高（不含白底卡片内边距）
COVER_FIRST_TOP_PT = {"mk-cover-kicker": 200, "mk-cover-title": 220, "mk-cover-sub": 220}

# 广告法违禁词（见 references/compliance.md）
BANNED = [
    "唯一", "顶级", "极致", "最佳", "最高级", "国家级", "万能",
    "全网最低", "销量第一", "排名第一", "包治百病", "100%有效", "永久免费",
    "绝对", "极品", "第一品牌", "领军", "领衔", "零风险", "无副作用", "确保成功",
]
# "最X" 绝对化用语（排除 最终/最初/最后/最为/最新 等非绝对化）
MOST_RE = re.compile(r"最(?:好|低|优|大|小|快|慢|强|多|省|先|进|划|算|顶|级|质|安|全|有|效|廉|价)")
# "第一"（排除 第一步 / 第一次 / 第一时间 等序数用法）
FIRST_RE = re.compile(r"第一(?!步|次|天|时间|期|批|届|季|轮|章|节|部分|阶段|个|位|名[单册])")
# 营销版式自由：不按 token 规范查裸色值 / 裸字号 / 裸字体，不查装饰密度与外部字体提示
SKIP_CODES = ("[DT-01]", "[DT-02]", "[DT-04]", "[DU-06]", "[SC-06] <link>", "外部字体服务")


# ── 配色 ──────────────────────────────────────────────────────────────────────
def _rgb(hex_color):
    return [int(hex_color[i:i + 2], 16) for i in (1, 3, 5)]


def _on_color(hex_color):
    """底色上的文字色：亮底用深字，暗底用白字。"""
    r, g, b = (c / 255.0 for c in _rgb(hex_color))
    return DARK_TEXT if 0.299 * r + 0.587 * g + 0.114 * b > 0.6 else LIGHT_TEXT


def _soft(hex_color, keep=0.1):
    return "#%02X%02X%02X" % tuple(round(c * keep + 255 * (1 - keep)) for c in _rgb(hex_color))


def resolve_palette(spec):
    if spec in (None, ""):
        spec = DEFAULT_PALETTE
    if isinstance(spec, str):
        if spec not in PALETTES:
            raise ValueError("meta.palette 没有方案「%s」，可用：%s；或写成 [\"#主色\", \"#辅色\"]"
                             % (spec, " / ".join(PALETTES)))
        return spec, PALETTES[spec]
    if isinstance(spec, list) and 1 <= len(spec) <= 3 and all(isinstance(c, str) and HEX.match(c) for c in spec):
        colors = list(spec) + [spec[-1]] * (3 - len(spec))
        return "自定义", tuple(c.upper() for c in colors)
    raise ValueError("meta.palette 应为方案名或 1–3 个 #RRGGBB 色值，如 [\"#0052D9\", \"#3259B4\"]")


# ── 组装 ──────────────────────────────────────────────────────────────────────
_STYLE = re.compile(r"<style\b[^>]*>(.*?)</style>", re.S | re.I)


def split_body(body_html):
    """模型若写了完整文档，只取 <body> 内容；<style> 抽出来放进 head。"""
    css = "\n".join(m.group(1).strip() for m in _STYLE.finditer(body_html))
    body_html = _STYLE.sub("", body_html)
    m = re.search(r"<body\b[^>]*>(.*)</body>", body_html, re.S | re.I)
    if m:
        body_html = m.group(1)
    body_html = re.sub(r"</?(?:html|head|body)\b[^>]*>|<!DOCTYPE[^>]*>|<meta\b[^>]*>|<title>.*?</title>",
                       "", body_html, flags=re.S | re.I)
    return body_html.strip(), css


def _css_text(text):
    return re.sub(r"[\"\\{};<>]", "", text).strip()


def page_boxes(page_number, header, footer):
    out = []
    if header:
        out.append('@top-center { content: "%s"; }' % _css_text(header))
    if page_number:
        out.append("@bottom-center { content: counter(page); }")
    if footer:
        out.append('@bottom-left { content: "%s"; }' % _css_text(footer))
    return "".join("\n  " + x for x in out)


def logo_data_uri(path):
    """把 PNG / JPEG logo 转成 @page margin-box 可直接消费的 data URI。"""
    mime = "image/jpeg" if path.lower().endswith((".jpg", ".jpeg")) else "image/png"
    with open(path, "rb") as f:
        return "data:%s;base64,%s" % (mime, base64.b64encode(f.read()).decode("ascii"))


def fit_size(path, max_w, max_h):
    """等比缩放进 max_w × max_h（px），读不出尺寸时按满框。"""
    w, h = _image_size(path) or (max_w, max_h)
    scale = min(max_w / float(w), max_h / float(h))
    return max(1, int(round(w * scale))), max(1, int(round(h * scale)))


def cover_logo(logo):
    """封面左上角白底卡片（适配任何底色的 logo），返回 (html, 占用高度 pt)。"""
    w, h = fit_size(logo, *COVER_LOGO_BOX_PX)
    # 宽度写在 td 上：table 带 class 时转换会忽略 table 的行内 width，铺成通栏白条（实测）
    html = ('<table class="mk-cover-logo"><tbody><tr><td style="width:%dpt"><p><img src="%s" alt="品牌 logo" '
            'width="%d" height="%d"></p></td></tr></tbody></table>'
            % (int(round(w * 0.75 + 18)), htmlmod.escape(logo), w, h))
    return html, h * 0.75 + 16


def cover_section(meta, logo=None):
    esc = htmlmod.escape
    lines = ['<p class="mk-cover-img" data-cover-bg="1"><img src="%s" alt="封面" width="%d"></p>'
             % (esc(meta["cover"]), CONTENT_WIDTH_PX)]
    shift = 0
    if logo:
        logo_html, shift = cover_logo(logo)
        lines.append(logo_html)
    texts = [("mk-cover-kicker", meta.get("kicker")), ("mk-cover-title", meta["title"]),
             ("mk-cover-sub", meta.get("subtitle"))]
    first = True
    for cls, text in texts:
        if not (text or "").strip():
            continue
        style = ""
        if first:
            if cls != "mk-cover-kicker":
                cls += " mk-cover-first"
            if shift:
                style = ' style="margin-top:%dpt"' % max(60, COVER_FIRST_TOP_PT[cls.split()[0]] - shift)
        first = False
        lines.append('<p class="%s"%s>%s</p>' % (cls, style, esc(text.strip())))
    return '<section role="cover">\n%s\n</section>\n' % "\n".join(lines)


def assemble(meta, colors, body_html, extra_css, header=None, footer=None, logo=None):
    with open(HEAD, encoding="utf-8") as f:
        head = f.read()
    head = head.replace("{{LOGO_BOX}}", ('@top-left { content: url("%s") " 品牌印记"; width: 24px; height: 24px; }'
                                         % logo_data_uri(logo)) if logo else "", 1)
    primary, secondary, accent = colors
    for key, value in (("PRIMARY", primary), ("SECONDARY", secondary), ("ACCENT", accent),
                       ("ON_PRIMARY", _on_color(primary)), ("ON_SECONDARY", _on_color(secondary)),
                       ("ON_ACCENT", _on_color(accent)), ("SOFT", _soft(primary))):
        head = head.replace("{{%s}}" % key, value)
    head = head.replace("{{PAGE_BOXES}}", page_boxes(meta.get("page_number"), header, footer))
    head = head.replace("{{EXTRA_CSS}}", extra_css.replace("</", "<\\/"))
    head = head.replace("{{TITLE}}", htmlmod.escape(meta["title"]))
    if meta.get("cover"):
        body = cover_section(meta, logo) + '<section data-page-restart="1">\n%s\n</section>' % body_html
    else:
        body = "<section>\n%s\n</section>" % body_html
    return head + body + "\n</body>\n</html>\n"


# ── 修补 ──────────────────────────────────────────────────────────────────────
_IMG = re.compile(r"<img\b[^>]*>", re.I)
_TABLE = re.compile(r"(<table\b[^>]*>)(.*?)(</table>)", re.S | re.I)


def fill_missing_images(body_html, warnings, placeholder=PLACEHOLDER):
    """src 指向的图片不存在或为空（生成失败）时换成占位图，并记入 warnings（交付说明的占位图清单）。"""
    def repl(m):
        tag = m.group(0)
        src = re.search(r"\bsrc\s*=\s*\"([^\"]*)\"", tag)
        path = htmlmod.unescape(src.group(1)) if src else ""
        if path.startswith("file://"):
            path = path[7:]
        if re.match(r"^[a-z]+:", path, re.I) or (path and os.path.isfile(path) and os.path.getsize(path) > 0):
            return tag
        alt = re.search(r"\balt\s*=\s*\"([^\"]*)\"", tag)
        warnings.append("占位图：%s（%s）" % (htmlmod.unescape(alt.group(1)) if alt else "无说明", path or "无 src"))
        new_src = 'src="%s"' % htmlmod.escape(os.path.abspath(placeholder))
        return tag.replace(src.group(0), new_src) if src else tag.replace("<img", "<img " + new_src, 1)
    return _IMG.sub(repl, body_html)


def trim_logo(path, out_dir):
    """裁掉 logo 四周的白边 / 透明边（生成图常留 20% 白边，页眉里显得很小）。没有 Pillow 或无需裁时返回原路径。"""
    try:
        from PIL import Image, ImageChops
    except ImportError:
        return path
    try:
        with Image.open(path) as im:
            im = im.convert("RGBA")
            bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
            flat = Image.alpha_composite(bg, im).convert("RGB")
            diff = ImageChops.difference(flat, Image.new("RGB", im.size, (255, 255, 255)))
            box = diff.convert("L").point(lambda v: 255 if v > 24 else 0).getbbox()
            if not box:
                return path
            pad = max(2, int(0.04 * max(box[2] - box[0], box[3] - box[1])))
            box = (max(0, box[0] - pad), max(0, box[1] - pad), min(im.width, box[2] + pad), min(im.height, box[3] + pad))
            if (box[2] - box[0]) * (box[3] - box[1]) > 0.9 * im.width * im.height:
                return path
            out = os.path.join(out_dir, "logo_trimmed.png")
            im.crop(box).save(out)
            return out
    except (OSError, ValueError):
        return path


def resolve_logo(spec, warnings, out_dir):
    """meta.logo → 实际使用的 logo 路径；"占位"、文件缺失或非 PNG / JPEG 时用 logo 占位图并记入 warnings。"""
    spec = (spec or "").strip() if isinstance(spec, str) else ""
    if not spec:
        return None
    path = spec[7:] if spec.startswith("file://") else spec
    if spec == "占位":
        reason = "用户选择占位"
    elif not os.path.isfile(path) or os.path.getsize(path) == 0:
        reason = "文件不存在（%s）" % path
    elif not _image_size(path):
        reason = "只支持 PNG / JPEG（%s）" % path
    else:
        return os.path.abspath(trim_logo(path, out_dir))
    warnings.append("logo 占位：%s，封面与页眉已留出 logo 位置，替换成正式 logo 即可" % reason)
    return os.path.abspath(LOGO_PLACEHOLDER)


def fill_alt(body_html):
    """缺 alt 或 alt 为空的图补上「配图」（美化时原文图通常没有说明）。"""
    def repl(m):
        tag = m.group(0)
        if re.search(r'\balt\s*=\s*"[^"]*[^"\s][^"]*"', tag):
            return tag
        tag = re.sub(r'\s+alt\s*=\s*"\s*"', "", tag)
        return tag.replace("<img", '<img alt="配图"', 1)
    return _IMG.sub(repl, body_html)


def add_tbody(body_html):
    def repl(m):
        start, inner, end = m.groups()
        if re.search(r"<(?:tbody|thead|table)\b", inner, re.I):
            return m.group(0)
        cap = re.match(r"\s*<caption\b.*?</caption>", inner, re.S | re.I)
        pre = cap.group(0) if cap else ""
        return start + pre + "<tbody>" + inner[len(pre):] + "</tbody>" + end
    return _TABLE.sub(repl, body_html)


# ── 检查 ──────────────────────────────────────────────────────────────────────
def plain_text(html):
    html = re.sub(r"<(style|script)\b.*?</\1>", "", html, flags=re.S | re.I)
    return htmlmod.unescape(re.sub(r"<[^>]+>", " ", html))


def scan_banned(text):
    hits = []
    low = text.lower()
    for w in BANNED:
        if w.lower() in low:
            hits.append(w)
    for m in list(FIRST_RE.finditer(text))[:1] + list(MOST_RE.finditer(text)):
        if m.group(0) not in hits:
            hits.append(m.group(0))
    return hits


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


def inject_sources(body_html, sources, problems):
    blocks = os.path.join(sources, "source_blocks.json")
    if not os.path.isfile(blocks):
        return body_html
    with tempfile.TemporaryDirectory() as tmp:
        src, dst = os.path.join(tmp, "draft.html"), os.path.join(tmp, "injected.html")
        with open(src, "w", encoding="utf-8") as f:
            f.write(re.sub(r"<!--\s*src:(b-\d+)\s*-->", r'<div data-src-block="\1"></div>', body_html))
        _, res = _run_json([sys.executable, "-B", os.path.join(EXPAND, "inject_source_blocks.py"),
                            "--html", src, "--source-blocks", blocks, "--out", dst])
        if os.path.isfile(dst):
            with open(dst, encoding="utf-8") as f:
                body_html = f.read()
    if res.get("missing_placeholders"):
        problems.append("body.html 里这些占位在原文中不存在，删掉：%s" % ", ".join(res["missing_placeholders"]))
    if res.get("unused_blocks"):
        problems.append("原文块漏了占位，按 source_view.md 的顺序补上 <div data-src-block=\"…\"></div>：%s"
                        % ", ".join(res["unused_blocks"]))
    if res.get("error"):
        problems.append("原文回填失败：%s" % res["error"])
    return body_html


_PAGE_NO_ONLY = re.compile(r"^[\s\d第页共/\-—–.,·]*$|^\s*page\s*\d+(\s*of\s*\d+)?\s*$", re.I)


def load_header_footer(sources):
    """原文页眉页脚，去掉只含页码的条目。"""
    path = os.path.join(sources or "", "source_header_footer.json")
    if not sources or not os.path.isfile(path):
        return None
    with open(path, encoding="utf-8") as f:
        hf = json.load(f)
    return {key: [x for x in hf.get(key) or [] if isinstance(x, dict)
                  and not _PAGE_NO_ONLY.match(x.get("text") or "")] for key in ("headers", "footers")}


def first_text(hf, key):
    return next((x["text"].strip() for x in (hf or {}).get(key, []) if (x.get("text") or "").strip()), None)


def check_source_kept(out_path, sources, hf, problems):
    blocks = os.path.join(sources, "source_blocks.json")
    if not os.path.isfile(blocks):
        return
    with tempfile.TemporaryDirectory() as tmp:
        cmd = [sys.executable, "-B", os.path.join(EXPAND, "check_source_kept.py"), "--html", out_path,
               "--source-blocks", blocks]
        if hf:
            hf_path = os.path.join(tmp, "header_footer.json")
            with open(hf_path, "w", encoding="utf-8") as f:
                json.dump(hf, f, ensure_ascii=False)
            cmd += ["--source-header-footer", hf_path]
        rc, res = _run_json(cmd)
    if rc != 0:
        missing = res.get("missing") or []
        ids = ", ".join(sorted({m.get("id", "?") for m in missing if isinstance(m, dict)})) or res.get("error", "")
        problems.append("原文文字缺失（检查对应块的占位是否被删或改写）：%s" % ids)


def _image_size(path):
    """PNG / JPEG 像素尺寸，读不出返回 None。"""
    try:
        with open(path, "rb") as f:
            head = f.read(26)
            if head[:8] == b"\x89PNG\r\n\x1a\n":
                return struct.unpack(">II", head[16:24])
            if head[:2] != b"\xff\xd8":
                return None
            f.seek(2)
            while True:
                marker, size = struct.unpack(">HH", f.read(4))
                if 0xFFC0 <= marker <= 0xFFCF and marker not in (0xFFC4, 0xFFC8, 0xFFCC):
                    h, w = struct.unpack(">xHH", f.read(5))
                    return w, h
                f.seek(size - 2, 1)
    except (OSError, struct.error):
        return None


def dedupe_images(body_html, cover, warnings):
    """图只生成一次、不重生成：内容重复的图（封面优先保留，其余按出现顺序保留第一张）换成占位图。
    返回 (body_html, cover)。"""
    placeholders = {os.path.abspath(p) for p in (PLACEHOLDER, COVER_PLACEHOLDER, LOGO_PLACEHOLDER)}
    seen, dup = {}, set()
    srcs = [htmlmod.unescape(m) for m in re.findall(r'<img\b[^>]*\bsrc="([^"]*)"', body_html)]
    for path in dict.fromkeys(([cover] if cover else []) + srcs):
        if not os.path.isfile(path) or os.path.abspath(path) in placeholders:
            continue
        with open(path, "rb") as f:
            digest = hashlib.md5(f.read()).hexdigest()
        if digest in seen:
            dup.add(path)
            warnings.append("占位图：%s 与 %s 内容重复，已换成占位图"
                            % (os.path.basename(path), os.path.basename(seen[digest])))
        else:
            seen[digest] = path
    if dup:
        body_html = re.sub(r'(<img\b[^>]*\bsrc=")([^"]*)(")', lambda m: m.group(1) + (
            htmlmod.escape(os.path.abspath(PLACEHOLDER)) if htmlmod.unescape(m.group(2)) in dup else m.group(2))
            + m.group(3), body_html)
    size = _image_size(cover) if cover and os.path.isfile(cover) else None
    if size and size[0] > size[1]:
        warnings.append("封面图是横版（%dx%d），铺满竖版 A4 时已居中裁掉两侧" % size)
    return body_html, cover


_STAT = re.compile(r'<p\b[^>]*class="[^"]*\bmk-stat\b(?!-)[^"]*"[^>]*>(.*?)</p>', re.S | re.I)


def check_stats(body_html, problems):
    """数据大字只放「数字 + 单字单位」：中文多了字形高、中西文自动间距，同行几格会高低错位。"""
    for m in _STAT.finditer(body_html):
        text = plain_text(m.group(1)).strip()
        if len(re.findall(r"[\u4e00-\u9fff]", text)) > 1 or len(text) > 8:
            problems.append("数据大字「%s」只放数字 + 单字单位（如 98%%、¥1280、3 倍），说明文字移到 mk-stat-label" % text)


def run_gate(out_path, problems, warnings):
    rc, res = _run_json([sys.executable, "-B", REVIEW, "--html", out_path, "--genre", "marketing-doc"])
    if rc == 2 or (rc != 0 and "actionable_feedback" not in res):
        warnings.append("门禁未执行：%s" % (res.get("error") or "exit %d" % rc))
        return
    for issue in res.get("actionable_feedback") or []:
        issue = str(issue)
        if any(code in issue for code in SKIP_CODES):
            continue
        (warnings if "WARNING" in issue else problems).append(issue)


def main():
    ap = argparse.ArgumentParser(description="营销文案构建")
    ap.add_argument("--dir", required=True, help="work_dir（output/<request_id>）")
    ap.add_argument("--sources", default="")
    ap.add_argument("--beautify", action="store_true")
    args = ap.parse_args()

    stage2 = os.path.join(os.path.abspath(args.dir), "stage2")
    out_path = os.path.join(stage2, "formatted.html")
    try:
        with open(os.path.join(stage2, "body.html"), encoding="utf-8") as f:
            body_html = f.read()
        with open(os.path.join(stage2, "meta.json"), encoding="utf-8") as f:
            meta = json.load(f)
        if not isinstance(meta, dict) or not (meta.get("title") or "").strip():
            raise ValueError("meta.json 需要 title")
        palette_name, colors = resolve_palette(meta.get("palette"))
    except (OSError, ValueError) as e:
        print(json.dumps({"ok": False, "error": str(e)}, ensure_ascii=False))
        return 2

    problems, warnings = [], []
    body_html, extra_css = split_body(body_html)

    hits = scan_banned(plain_text(body_html) + " " + " ".join(
        str(meta.get(k) or "") for k in ("title", "subtitle", "kicker")))
    for w in hits:
        msg = "广告法违禁词「%s」：按 references/compliance.md 替换建议改" % w
        if args.beautify:
            warnings.append(msg + "（美化不改原文，提醒用户自查）")
        else:
            problems.append(msg)

    sources = os.path.abspath(args.sources) if args.sources else ""
    if sources:
        body_html = inject_sources(body_html, sources, problems)
    if meta.get("cover"):
        cover = fill_missing_images('<img src="%s" alt="封面">' % htmlmod.escape(meta["cover"]), warnings,
                                    COVER_PLACEHOLDER)
        meta["cover"] = htmlmod.unescape(re.search(r'src="([^"]*)"', cover).group(1))
    body_html = add_tbody(fill_alt(fill_missing_images(body_html, warnings)))

    n_img = len(_IMG.findall(body_html)) + (1 if meta.get("cover") else 0)
    if n_img == 0:
        problems.append("营销文案必须有图：meta.json 加 cover 封面图，或正文加 <img>（见 references/figures.md）")
    body_html, meta["cover"] = dedupe_images(body_html, meta.get("cover"), warnings)
    check_stats(body_html, problems)
    logo = resolve_logo(meta.get("logo"), warnings, stage2)

    hf = load_header_footer(sources)
    doc = assemble(meta, colors, body_html, extra_css, first_text(hf, "headers"), first_text(hf, "footers"), logo)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(doc)

    if sources:
        check_source_kept(out_path, sources, hf, problems)
    run_gate(out_path, problems, warnings)
    print(json.dumps({"ok": not problems, "out_path": out_path, "palette": palette_name, "images": n_img,
                      "problems": problems, "warnings": warnings}, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
