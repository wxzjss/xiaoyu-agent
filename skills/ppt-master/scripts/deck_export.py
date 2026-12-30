#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
ppt-master · deck_export.py
把单文件 HTML 演示导出为 PDF / 可编辑 PPTX / 图片版 PPTX / PNG。

用法：
    python deck_export.py ./deck/index.html --pdf
    python deck_export.py ./deck/index.html --pptx
    python deck_export.py ./deck/index.html --pptx-image
    python deck_export.py ./deck/index.html --png
    python deck_export.py ./deck/index.html --pdf --pptx          # 一次出多个

四种产物怎么选：
    --pdf         矢量文字，最清晰，发文件/打印用这个（推荐默认）
    --pptx        原生文本框，背景为高清截图，文字可改可编辑（别人要接手时用）
    --pptx-image  整页图片铺满，视觉 100% 还原，但不可编辑（复杂图形/赶时间）
    --png         逐页图片，做长图/公众号/朋友圈
"""

import argparse
import re
import sys
from pathlib import Path

# ------------------------------------------------------------------ 工具

CJK_SERIF = ("source han serif", "noto serif", "songti", "simsun", "serif")
MONO = ("jetbrains", "sf mono", "cascadia", "consolas", "courier", "mono")


def map_font(css_family: str) -> str:
    """把 CSS font-family 映射到 Windows/PowerPoint 上真实存在的字体。"""
    fam = (css_family or "").split(",")[0].strip().strip('"').strip("'")
    low = fam.lower()
    if any(k in low for k in CJK_SERIF):
        return "SimSun" if "georgia" not in low and "times" not in low else fam
    if any(k in low for k in MONO):
        return "Consolas"
    if "georgia" in low or "times" in low:
        return fam
    return "Microsoft YaHei"


def parse_color(css: str):
    from pptx.dml.color import RGBColor
    c = (css or "").strip()
    try:
        if c.startswith("rgb"):
            nums = re.findall(r"[\d.]+", c[c.index("(") + 1: c.index(")")])
            r, g, b = (int(float(x)) for x in nums[:3])
            a = float(nums[3]) if len(nums) > 3 else 1.0
            if a < 1:
                r, g, b = (int(v * a + 255 * (1 - a)) for v in (r, g, b))
            return RGBColor(r, g, b)
        if c.startswith("#"):
            h = c.lstrip("#")
            if len(h) == 3:
                h = "".join(ch * 2 for ch in h)
            return RGBColor(int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16))
    except Exception:
        pass
    return RGBColor(0, 0, 0)


# ------------------------------------------------------------------ 浏览器探针

GEOMETRY_JS = r"""
() => {
  const slides = Array.prototype.slice.call(document.querySelectorAll('.slide'));
  return slides.map(function (s) {
    const sr = s.getBoundingClientRect();
    const bg = getComputedStyle(s).backgroundColor;
    const skip = new Set();
    const texts = [];
    const els = s.querySelectorAll('*');
    for (let i = 0; i < els.length; i++) {
      const el = els[i];
      if (skip.has(el)) continue;
      if (el.classList.contains('notes')) continue;
      let has = false;
      for (let n = 0; n < el.childNodes.length; n++) {
        const c = el.childNodes[n];
        if (c.nodeType === 3 && c.textContent.trim()) { has = true; break; }
      }
      if (!has) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;

      const range = document.createRange();
      range.selectNodeContents(el);
      const r = range.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;

      const padL = parseFloat(st.paddingLeft) || 0;
      const padR = parseFloat(st.paddingRight) || 0;
      const cw = Math.max(10, el.clientWidth - padL - padR);

      texts.push({
        t: el.textContent.replace(/\s+/g, ' ').trim(),
        x: r.left - sr.left,
        y: r.top - sr.top,
        w: cw,
        h: r.height,
        size: parseFloat(st.fontSize) || 16,
        weight: parseInt(st.fontWeight, 10) || 400,
        color: st.color,
        align: st.textAlign,
        lh: st.lineHeight,
        font: st.fontFamily
      });

      // 后代不再重复采集，避免同一段文字被导出两次
      const kids = el.querySelectorAll('*');
      for (let k = 0; k < kids.length; k++) skip.add(kids[k]);
    }
    const nt = s.querySelector('.notes');
    return { bg: bg, texts: texts, notes: nt ? nt.innerText.trim() : '' };
  });
}
"""

CANVAS_JS = r"""
() => {
  const de = document.documentElement;
  const cs = getComputedStyle(de);
  return {
    w: parseFloat(cs.getPropertyValue('--w')) || 1280,
    h: parseFloat(cs.getPropertyValue('--h')) || 720,
    ratio: de.getAttribute('data-ratio') || '16:9',
    theme: de.getAttribute('data-theme') || ''
  };
}
"""

# 导出背景时隐藏文字颜色（保留布局与图形），文字交给 PPTX 文本框
HIDE_TEXT_CSS = """
.slide, .slide * {
  color: transparent !important;
  text-shadow: none !important;
  text-decoration-color: transparent !important;
  caret-color: transparent !important;
}
.slide .bar-fill { transition: none !important; }
"""

PREP_CSS = """
.hud { display: none !important; }
.deck { transform: none !important; box-shadow: none !important;
        border-radius: 0 !important; margin: 0 !important; }
.slide, .slide .anim { transition: none !important; }
.slide .anim { transform: none !important; opacity: 1 !important; }
.stage { display: block !important; }
"""


# 测量文字几何专用：临时把所有页设为可见（截图层用不到，测完立即移除）
MEASURE_CSS = """
.slide { visibility: visible !important; opacity: 1 !important; transform: none !important; }
.slide .anim { visibility: visible !important; opacity: 1 !important; transform: none !important; }
.hud { display: none !important; }
"""


def load_page(p, html: Path, w: int, h: int):
    browser = p.chromium.launch()
    page = browser.new_page(viewport={"width": int(w), "height": int(h)}, device_scale_factor=2)
    page.goto(html.as_uri())
    try:
        page.wait_for_function("document.fonts.status === 'loaded'", timeout=8000)
    except Exception:
        pass
    page.wait_for_timeout(500)
    page.add_style_tag(content=PREP_CSS)
    return browser, page


def goto(page, i: int, delay: int = 320):
    page.evaluate("(i) => window.deck && window.deck.go(i)", i)
    page.wait_for_timeout(delay)


# ------------------------------------------------------------------ 导出：PDF

def export_pdf(page, html: Path, out: Path, w: int, h: int):
    page.emulate_media(media="print")
    page.wait_for_timeout(300)
    page.pdf(
        path=str(out),
        width=f"{int(w)}px",
        height=f"{int(h)}px",
        print_background=True,
        prefer_css_page_size=True,
        margin={"top": "0", "bottom": "0", "left": "0", "right": "0"},
    )
    page.emulate_media(media="screen")
    size = out.stat().st_size / 1024
    print(f"[ok] PDF    {out}  ({size:.0f} KB, 矢量文字)")


# ------------------------------------------------------------------ 导出：PNG

def export_png(page, html: Path, outdir: Path, w: int, h: int):
    outdir.mkdir(parents=True, exist_ok=True)
    n = page.evaluate("() => window.deck.total")
    files = []
    for i in range(n):
        goto(page, i, 380)
        f = outdir / f"slide-{i + 1:02d}.png"
        page.locator("#deck").screenshot(path=str(f))
        files.append(f)
    print(f"[ok] PNG    {outdir}  共 {len(files)} 张")


# ------------------------------------------------------------------ 导出：PPTX

def pptx_dims(w, h):
    """长边固定 13.333in，返回 (width_in, height_in)。"""
    long_side = 13.333
    if w >= h:
        return long_side, long_side * h / w
    return long_side * w / h, long_side


def export_pptx(page, html: Path, out: Path, w: int, h: int, geom):
    from pptx import Presentation
    from pptx.util import Inches, Pt
    from pptx.enum.text import PP_ALIGN, MSO_ANCHOR, MSO_AUTO_SIZE
    from pptx.oxml.ns import qn

    win, hin = pptx_dims(w, h)
    px2in = win / w
    px2pt = win * 72 / w

    prs = Presentation()
    prs.slide_width = Inches(win)
    prs.slide_height = Inches(hin)
    blank = prs.slide_layouts[6]

    tmp = out.parent / "_pm_bg"
    tmp.mkdir(parents=True, exist_ok=True)

    total = len(geom)
    for i, pg in enumerate(geom):
        slide = prs.slides.add_slide(blank)

        # 1) 背景：隐藏文字后整页截图，保留全部视觉设计
        goto(page, i, 300)
        page.add_style_tag(content=HIDE_TEXT_CSS)
        page.wait_for_timeout(180)
        bgf = tmp / f"bg-{i + 1:02d}.png"
        page.locator("#deck").screenshot(path=str(bgf))
        slide.shapes.add_picture(str(bgf), 0, 0,
                                 width=prs.slide_width, height=prs.slide_height)

        # 2) 文字：逐块还原为原生可编辑文本框
        for t in pg["texts"]:
            txt = t["t"]
            if not txt:
                continue
            left = Inches(t["x"] * px2in)
            top = Inches(t["y"] * px2in)
            width = Inches(max(t["w"], 12) * px2in)
            height = Inches(max(t["h"], t["size"] * 1.3) * px2in)

            box = slide.shapes.add_textbox(left, top, width, height)
            tf = box.text_frame
            tf.word_wrap = True
            tf.auto_size = MSO_AUTO_SIZE.NONE
            tf.margin_left = 0
            tf.margin_right = 0
            tf.margin_top = 0
            tf.margin_bottom = 0
            tf.vertical_anchor = MSO_ANCHOR.TOP

            p = tf.paragraphs[0]
            al = (t["align"] or "left").lower()
            p.alignment = {"center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT,
                           "justify": PP_ALIGN.JUSTIFY}.get(al, PP_ALIGN.LEFT)
            p.space_before = Pt(0)
            p.space_after = Pt(0)
            try:
                lh = t["lh"]
                if lh and lh.endswith("px"):
                    p.line_spacing = max(0.85, float(lh[:-2]) / max(t["size"], 1))
                else:
                    p.line_spacing = 1.28
            except Exception:
                p.line_spacing = 1.28

            run = p.add_run()
            run.text = txt
            f = run.font
            f.size = Pt(max(6.0, t["size"] * px2pt))
            f.bold = t["weight"] >= 600
            f.color.rgb = parse_color(t["color"])
            name = map_font(t["font"])
            f.name = name
            try:
                rPr = run._r.get_or_add_rPr()
                ea = rPr.find(qn("a:ea"))
                if ea is None:
                    ea = rPr.makeelement(qn("a:ea"), {})
                    rPr.insert_element_before(ea, "a:cs", "a:sym", "a:hlinkClick")
                ea.set("typeface", name)
            except Exception:
                pass

        # 3) 讲稿备注
        if pg["notes"]:
            try:
                slide.notes_slide.notes_text_frame.text = pg["notes"]
            except Exception:
                pass

        if (i + 1) % 5 == 0 or i + 1 == total:
            print(f"     ... {i + 1}/{total} 页")

    # 清空占位版式残留（python-pptx 自带空白版式，无残留）
    prs.save(str(out))

    for f in tmp.glob("*.png"):
        try:
            f.unlink()
        except Exception:
            pass
    try:
        tmp.rmdir()
    except Exception:
        pass

    size = out.stat().st_size / 1024
    print(f"[ok] PPTX   {out}  ({size:.0f} KB, {total} 页, 文字可编辑)")


def export_pptx_image(page, html: Path, out: Path, w: int, h: int, geom):
    from pptx import Presentation
    from pptx.util import Inches

    win, hin = pptx_dims(w, h)
    prs = Presentation()
    prs.slide_width = Inches(win)
    prs.slide_height = Inches(hin)
    blank = prs.slide_layouts[6]

    tmp = out.parent / "_pm_img"
    tmp.mkdir(parents=True, exist_ok=True)
    n = page.evaluate("() => window.deck.total")

    for i in range(n):
        goto(page, i, 340)
        f = tmp / f"p-{i + 1:02d}.png"
        page.locator("#deck").screenshot(path=str(f))
        slide = prs.slides.add_slide(blank)
        slide.shapes.add_picture(str(f), 0, 0,
                                 width=prs.slide_width, height=prs.slide_height)
        if geom and i < len(geom) and geom[i]["notes"]:
            try:
                slide.notes_slide.notes_text_frame.text = geom[i]["notes"]
            except Exception:
                pass

    prs.save(str(out))
    for f in tmp.glob("*.png"):
        try:
            f.unlink()
        except Exception:
            pass
    try:
        tmp.rmdir()
    except Exception:
        pass
    size = out.stat().st_size / 1024
    print(f"[ok] PPTX   {out}  ({size:.0f} KB, {n} 页, 图片版不可编辑)")


# ------------------------------------------------------------------ 主流程

def main():
    ap = argparse.ArgumentParser(description="PPT Master 导出器")
    ap.add_argument("html", help="index.html 路径")
    ap.add_argument("--pdf", action="store_true", help="导出矢量 PDF")
    ap.add_argument("--pptx", action="store_true", help="导出可编辑 PPTX（文字可改）")
    ap.add_argument("--pptx-image", action="store_true", dest="pptx_image", help="导出图片版 PPTX")
    ap.add_argument("--png", action="store_true", help="导出逐页 PNG")
    ap.add_argument("--out", default="", help="输出目录，默认与 html 同级")
    args = ap.parse_args()

    html = Path(args.html).expanduser().resolve()
    if not html.exists():
        sys.exit(f"[x] 文件不存在: {html}")

    if not (args.pdf or args.pptx or args.pptx_image or args.png):
        args.pdf = True  # 默认给最有用的那个

    outdir = Path(args.out).expanduser().resolve() if args.out else html.parent
    outdir.mkdir(parents=True, exist_ok=True)
    stem = html.stem if html.stem != "index" else (html.parent.name or "deck")

    try:
        from playwright.sync_api import sync_playwright
    except ImportError:
        sys.exit("[x] 需要 playwright：pip install playwright && python -m playwright install chromium")

    with sync_playwright() as p:
        # 先拿画布尺寸
        probe_browser = p.chromium.launch()
        probe = probe_browser.new_page(viewport={"width": 1280, "height": 720})
        probe.goto(html.as_uri())
        probe.wait_for_timeout(350)
        canvas = probe.evaluate(CANVAS_JS)
        probe_browser.close()

        w, h = int(canvas["w"]), int(canvas["h"])
        print(f"[..] 画布 {w}x{h} · 比例 {canvas['ratio']} · 主题 {canvas['theme']}")

        browser, page = load_page(p, html, w, h)

        geom = None
        if args.pptx or args.pptx_image:
            page.evaluate("() => { const d = document.getElementById('deck');"
                          " d.style.transform='none'; d.style.width='%dpx'; d.style.height='%dpx'; }" % (w, h))
            # 临时让所有页可见，量完立刻撤掉，避免影响逐页截图
            handle = page.add_style_tag(content=MEASURE_CSS)
            page.wait_for_timeout(250)
            geom = page.evaluate(GEOMETRY_JS)
            handle.evaluate("el => el.remove()")
            page.wait_for_timeout(120)

        if args.pdf:
            export_pdf(page, html, outdir / f"{stem}.pdf", w, h)

        if args.png:
            export_png(page, html, outdir / "png", w, h)

        if args.pptx_image:
            export_pptx_image(page, html, outdir / f"{stem}_image.pptx", w, h, geom)

        if args.pptx:
            export_pptx(page, html, outdir / f"{stem}.pptx", w, h, geom)

        browser.close()

    print("[done] 导出完成")


if __name__ == "__main__":
    main()
