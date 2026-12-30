#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""生成行业研究报告的整页封面占位图（source/cover-placeholder.png）——商业简洁风格。

封面图由模型用 image_gen 生成一次（meta.cover）；没生成、生成失败、文件不可用或文字区偏暗时，
build.py 直接换成本脚本的产物，不重试。

参考 marketing 的 cover-placeholder.jpg（雾蓝丝绸曲面）的视觉构成，但更简洁：
无具体图形、无文字，只有"材质感"——近白底 + 边角的淡雾蓝丝绸曲面
（宽而柔的波形缎带，配一道更亮的高光缎带暗示曲面反光）。

整页衬底的实现链路：HTML 封面放普通 <img>（<p> 带 data-cover-light="1"），
转换引擎把它居中裁切、衬于文字下方、铺满整页（不压暗）。

设计约束：
  1. 竖版 A4 比例（1240×1754）；
  2. 浅色为主：封面文字是深色（主色/正文色/灰色辅助字），背景内容区亮度须 ≥225，
     颜色只放在右上角和底部 20% 的边角区；
  3. 全图无文字、无具体图形——"简洁商业感"来自材质，不来自画东西；
  4. 只用 Pillow 的渐变 + 模糊，任何环境可复现，不需要图片生成模型。

用法（需要 Pillow，生成一次即可，产物随仓库分发）：
    python3 scripts/make_cover_art.py
"""
import math
import os
import random
import sys

W, H = 1240, 1754
# 雾蓝系（与 meta.palette 默认「靛蓝」#1F3B63 同族，任何配色下都协调）
BASE_TOP = (252, 253, 254)     # 顶部近白
BASE_BOTTOM = (242, 245, 249)  # 底部极浅雾蓝
SILK_DEEP = (170, 190, 217)    # 缎带暗面（只出现在底部边角）
SILK_MID = (198, 213, 233)     # 缎带亮面
HIGHLIGHT = (255, 255, 255)    # 高光
# 内容区（封面文字所在）：亮度下限校验用。右上角 x>55%、y<20% 无文字，留给缎带
CONTENT_BOXES = ((0.06, 0.04, 0.55, 0.20), (0.06, 0.20, 0.94, 0.80))
CONTENT_MIN_LUMA = 225


def _lerp(a, b, t):
    return tuple(int(round(a[i] + (b[i] - a[i]) * t)) for i in range(3))


def _ribbon(draw, x0, x1, yfn, thfn, fill, steps=240):
    """沿 x 画一条中心线为 yfn(x)、厚度为 thfn(x) 的缎带多边形。"""
    top, bot = [], []
    for i in range(steps + 1):
        x = x0 + (x1 - x0) * i / float(steps)
        y, t = yfn(x), thfn(x)
        top.append((x, y - t / 2.0))
        bot.append((x, y + t / 2.0))
    draw.polygon(top + bot[::-1], fill=fill)


def main():
    try:
        from PIL import Image, ImageChops, ImageDraw, ImageFilter
    except ImportError:
        print("需要 Pillow：pip install Pillow", file=sys.stderr)
        return 2

    # 1. 底色：近白 → 极浅雾蓝的竖向渐变
    img = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        d.line([(0, y), (W, y)], fill=_lerp(BASE_TOP, BASE_BOTTOM, (y / float(H - 1)) ** 1.6))

    two_pi = 2 * math.pi
    # 2. 缎带层：(颜色, 蒙版强度, 模糊半径, x0, x1, 中心线, 厚度)
    layers = [
        # 底部主缎带（暗面），从左下缓缓抬向右侧
        (SILK_DEEP, 225, 55, -60, W + 60,
         lambda x: H * 0.97 - 0.08 * x + 38 * math.sin(two_pi * x / W * 0.9 + 0.6),
         lambda x: 300 + 70 * math.sin(two_pi * x / W * 0.6 + 1.2)),
        # 底部第二道褶（亮面），压在主缎带上沿
        (SILK_MID, 190, 45, -60, W + 60,
         lambda x: H * 0.885 - 0.06 * x + 30 * math.sin(two_pi * x / W * 0.7 + 2.0),
         lambda x: 120 + 30 * math.sin(two_pi * x / W * 0.8)),
        # 底部高光：一道细而亮的反光
        (HIGHLIGHT, 210, 16, -60, W + 60,
         lambda x: H * 0.925 - 0.08 * x + 36 * math.sin(two_pi * x / W * 0.9 + 0.75),
         lambda x: 26 + 10 * math.sin(two_pi * x / W * 1.1)),
        # 右上角缎带：从顶部中段斜向右侧滑出，只占右上一角
        (SILK_MID, 200, 55, W * 0.38, W + 80,
         lambda x: -H * 0.03 + (x - W * 0.38) * 0.30 + 22 * math.sin(two_pi * x / W * 1.2),
         lambda x: 150 + 40 * math.sin(two_pi * x / W * 0.9 + 0.4)),
        # 右上角高光
        (HIGHLIGHT, 200, 14, W * 0.42, W + 80,
         lambda x: -H * 0.045 + (x - W * 0.42) * 0.30 + 22 * math.sin(two_pi * x / W * 1.2),
         lambda x: 18 + 6 * math.sin(two_pi * x / W * 1.3)),
    ]
    for color, strength, blur, x0, x1, yfn, thfn in layers:
        mask = Image.new("L", (W, H), 0)
        _ribbon(ImageDraw.Draw(mask), x0, x1, yfn, thfn, strength)
        mask = mask.filter(ImageFilter.GaussianBlur(blur))
        img = Image.composite(Image.new("RGB", (W, H), color), img, mask)

    # 3. 极淡噪点，去掉渐变条带感
    random.seed(42)
    noise = Image.new("L", (W, H), 0)
    nd = ImageDraw.Draw(noise)
    for _ in range(W * H // 40):
        nd.point((random.randrange(W), random.randrange(H)), fill=random.randrange(4))
    noise = noise.filter(ImageFilter.GaussianBlur(1))
    img = ImageChops.subtract(img, Image.merge("RGB", (noise, noise, noise)))

    out = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                        "..", "source", "cover-placeholder.png"))
    img.save(out, "PNG", optimize=True)

    g = img.convert("L")
    lo = min(g.crop(tuple(int(v * s) for v, s in zip(b, (W, H, W, H)))).getextrema()[0]
             for b in CONTENT_BOXES)
    print("%s  内容区最低亮度 %d（下限 %d） / 顶部 %d / 中部 %d / 底部 %d" % (
        out, lo, CONTENT_MIN_LUMA, g.getpixel((W // 2, 60)),
        g.getpixel((W // 2, H // 2)), g.getpixel((W // 2, H - 60))))
    if lo < CONTENT_MIN_LUMA:
        print("内容区过暗，封面深色文字会看不清", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
