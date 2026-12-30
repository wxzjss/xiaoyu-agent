#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""生成技术文章的整页封面占位图（source/cover-placeholder.png）——冷灰材质风格。

封面图由模型用 image_gen 生成一次（封面节内 <p data-cover-light="1"><img>）；没生成、生成失败、
文件不可用或文字区偏暗时，build.py 直接换成本脚本的产物，**不重试**。

视觉构成参考 industry-research 的 make_cover_art.py：
无具体图形、无文字，只有"材质感"——近白底 + 边角的冷灰丝绸曲面
（宽而柔的波形缎带，配一道更亮的高光缎带暗示曲面反光）。
技术文章用冷灰（石墨青灰）而非暖色：与代码块浅底、深青绿强调色同族。

设计约束：
  1. 竖版 A4 比例（768×1024）；
  2. 浅色为主：封面文字是深色，文字区亮度须 ≥228，颜色只放在右上角和底部 20% 的边角区；
  3. 全图无文字、无具体图形——"简洁商业感"来自材质，不来自画东西；
  4. 只用 Pillow 的渐变 + 模糊，任何环境可复现，不依赖图片生成模型。

用法（需要 Pillow，生成一次即可，产物随仓库分发）：
    python3 scripts/make_cover_art.py
"""
import math
import os
import random
import sys

W, H = 768, 1024

BASE_TOP = (252, 253, 253)      # 顶部近白（极淡冷调）
BASE_BOTTOM = (240, 243, 243)   # 底部极浅冷灰
SILK_DEEP = (186, 197, 198)     # 缎带暗面（石墨青灰）
SILK_MID = (209, 218, 218)      # 缎带亮面
SILK_COOL = (196, 209, 206)     # 一缕偏冷的灰绿，增加层次
HIGHLIGHT = (252, 254, 254)     # 高光

# 内容区（封面文字所在）：亮度下限校验用。右上角 x>58%、y<18% 无文字，留给缎带
CONTENT_BOXES = ((0.06, 0.04, 0.58, 0.18), (0.06, 0.18, 0.94, 0.72))
CONTENT_MIN_LUMA = 228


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

    out = os.path.normpath(os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                        "..", "source", "cover-placeholder.png"))
    os.makedirs(os.path.dirname(out), exist_ok=True)

    # 1. 底色：近白 → 极浅冷灰的竖向渐变
    img = Image.new("RGB", (W, H))
    d = ImageDraw.Draw(img)
    for y in range(H):
        d.line([(0, y), (W, y)], fill=_lerp(BASE_TOP, BASE_BOTTOM, (y / float(H - 1)) ** 1.6))

    two_pi = 2 * math.pi
    # 2. 缎带层：(颜色, 蒙版强度, 模糊半径, x0, x1, 中心线, 厚度)
    layers = [
        # 底部主缎带（暗面），自左下缓缓抬向右侧
        (SILK_DEEP, 215, 58, -60, W + 60,
         lambda x: H * 0.97 - 0.08 * x + 38 * math.sin(two_pi * x / W * 0.9 + 0.6),
         lambda x: 300 + 70 * math.sin(two_pi * x / W * 0.6 + 1.2)),
        # 底部第二道褶（亮面），压在主缎带上沿
        (SILK_MID, 185, 48, -60, W + 60,
         lambda x: H * 0.885 - 0.06 * x + 30 * math.sin(two_pi * x / W * 0.7 + 2.0),
         lambda x: 120 + 30 * math.sin(two_pi * x / W * 0.8)),
        # 底部一缕偏冷的灰绿，压在主缎带下沿
        (SILK_COOL, 120, 60, -60, W + 60,
         lambda x: H * 1.01 - 0.05 * x + 24 * math.sin(two_pi * x / W * 0.8 + 1.5),
         lambda x: 150 + 40 * math.sin(two_pi * x / W * 0.7)),
        # 底部高光：一道细而亮的反光
        (HIGHLIGHT, 205, 16, -60, W + 60,
         lambda x: H * 0.925 - 0.08 * x + 36 * math.sin(two_pi * x / W * 0.9 + 0.75),
         lambda x: 26 + 10 * math.sin(two_pi * x / W * 1.1)),
        # 右上角缎带：自顶部中段斜向右侧滑出，只占右上一角
        (SILK_MID, 175, 58, W * 0.52, W + 80,
         lambda x: -H * 0.05 + (x - W * 0.52) * 0.26 + 20 * math.sin(two_pi * x / W * 1.2),
         lambda x: 135 + 35 * math.sin(two_pi * x / W * 0.9 + 0.4)),
        # 右上角高光
        (HIGHLIGHT, 195, 14, W * 0.56, W + 80,
         lambda x: -H * 0.062 + (x - W * 0.56) * 0.26 + 20 * math.sin(two_pi * x / W * 1.2),
         lambda x: 16 + 6 * math.sin(two_pi * x / W * 1.3)),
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

    img.save(out, "PNG", optimize=True)

    g = img.convert("L")
    lo = min(g.crop(tuple(int(v * s) for v, s in zip(b, (W, H, W, H)))).getextrema()[0]
             for b in CONTENT_BOXES)
    print("%s  文字区最低亮度 %d（下限 %d） / 顶部 %d / 中部 %d / 底部 %d" % (
        out, lo, CONTENT_MIN_LUMA, g.getpixel((W // 2, 60)),
        g.getpixel((W // 2, H // 2)), g.getpixel((W // 2, H - 60))))
    if lo < CONTENT_MIN_LUMA:
        print("文字区过暗，封面深色标题会看不清", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
