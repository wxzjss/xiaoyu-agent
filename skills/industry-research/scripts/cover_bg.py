#!/usr/bin/env python3
# Copyright (c) 2026, Tencent Inc.
"""行业研究报告封面衬底图后处理：把 docx 第一节里的第一张嵌入图改成整页衬底（衬于文字下方、铺满页面）。

从 base/scripts/cover_bg.py 复制而来，**行业报告专用，不压暗**：公共版会压暗 10% 给营销封面的白字让路；
行业报告封面是浅色背景 + 深色文字，压暗只会让底发灰，所以这里原样铺图，不加 <a:lum>。

由本专家的 scripts/deliver.py 在 formatted.html 含 data-cover-light 时调用；也可单独运行：
python3 cover_bg.py --docx <path>
stdout：{"success": bool, "error": "..."}
"""
import argparse
import json
import os
import re
import sys
import tempfile
import zipfile

EMU_PER_TWIP = 635
A4_TWIPS = (11906, 16838)
_INLINE = re.compile(r"<wp:inline\b[^>]*>(.*?)</wp:inline>", re.S)
_ANCHOR = re.compile(r"<wp:anchor\b[^>]*>(.*?)</wp:anchor>", re.S)
_STRIP_SELF = re.compile(r"<wp:(?:extent|effectExtent|simplePos|wrapNone|wrapSquare|wrapTight|wrapTopAndBottom)\b[^>]*/?>", re.S)
_STRIP_PAIR = re.compile(r"<wp:(positionH|positionV|wrapSquare|wrapTight|wrapTopAndBottom)\b[^>]*>.*?</wp:\1>", re.S)
_LUM = re.compile(r"<a:lum\b[^>]*/>")


def _strip_wrap(inner):
    """丢掉 drawing 里旧的定位 / 环绕元素，下面重新组装成铺满页面的 behind anchor。"""
    inner = _STRIP_PAIR.sub("", inner)
    return _STRIP_SELF.sub("", inner)


def _page_emu(xml):
    sect = xml.find("<w:sectPr")
    m = re.search(r'<w:pgSz\b[^>]*w:w="(\d+)"[^>]*w:h="(\d+)"', xml[sect:] if sect >= 0 else "")
    w, h = (int(m.group(1)), int(m.group(2))) if m else A4_TWIPS
    return w * EMU_PER_TWIP, h * EMU_PER_TWIP


def _crop(cx, cy, page_w, page_h):
    """居中裁切到页面比例（srcRect 单位为 1/1000 %）。"""
    ri, rt = cx / float(cy), page_w / float(page_h)
    if abs(ri - rt) < 1e-3:
        return ""
    if ri > rt:
        side = int(round((1 - rt / ri) / 2 * 100000))
        return '<a:srcRect l="%d" r="%d"/>' % (side, side)
    side = int(round((1 - ri / rt) / 2 * 100000))
    return '<a:srcRect t="%d" b="%d"/>' % (side, side)


def _diag(xml, sect):
    n_in = len(list(_INLINE.finditer(xml[:sect] if sect >= 0 else xml)))
    n_an = len(list(_ANCHOR.finditer(xml[:sect] if sect >= 0 else xml)))
    return "封面节里有 %d 张 inline 图、%d 张 anchor 图（sectPr 在 %d）" % (n_in, n_an, sect)


def to_background(xml):
    """返回 (新 xml, 错误)。"""
    sect = xml.find("<w:sectPr")
    head = xml[:sect] if sect >= 0 else xml
    m = _INLINE.search(head) or _ANCHOR.search(head)
    if not m:
        return xml, "封面节里没有图片：%s" % _diag(xml, sect)
    inner = m.group(1)
    ext = re.search(r'<wp:extent cx="(\d+)" cy="(\d+)"\s*/>', inner)
    if not ext or "<pic:pic" not in inner:
        return xml, "封面图结构无法识别：%s" % _diag(xml, sect)
    cx, cy = int(ext.group(1)), int(ext.group(2))
    page_w, page_h = _page_emu(xml)

    inner = _strip_wrap(inner)  # 丢掉旧 extent / 定位 / 环绕，下面重新组装
    inner = _LUM.sub("", inner)  # 不压暗：去掉任何亮度调整
    inner = re.sub(r'(<a:xfrm>\s*<a:off\b[^>]*/>\s*)<a:ext cx="\d+" cy="\d+"\s*/>',
                   lambda x: x.group(1) + '<a:ext cx="%d" cy="%d"/>' % (page_w, page_h), inner, count=1)
    crop = _crop(cx, cy, page_w, page_h)
    if crop:
        inner = re.sub(r"(<a:blip\b(?:[^>]*/>|.*?</a:blip>))", lambda x: x.group(1) + crop, inner, count=1, flags=re.S)

    anchor = ('<wp:anchor distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" '
              'behindDoc="1" locked="1" layoutInCell="1" allowOverlap="1">'
              '<wp:simplePos x="0" y="0"/>'
              '<wp:positionH relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionH>'
              '<wp:positionV relativeFrom="page"><wp:posOffset>0</wp:posOffset></wp:positionV>'
              '<wp:extent cx="%d" cy="%d"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>'
              '%s</wp:anchor>') % (page_w, page_h, inner)
    return xml[:m.start()] + anchor + xml[m.end():], None


def apply(docx_path):
    """改写 docx（原子替换）。返回错误信息，成功为 None。"""
    try:
        with zipfile.ZipFile(docx_path) as z:
            items = [(info, z.read(info.filename)) for info in z.infolist()]
    except (OSError, zipfile.BadZipFile) as e:
        return "读取 docx 失败：%s" % e
    out, err = [], "docx 缺少 word/document.xml"
    for info, data in items:
        if info.filename == "word/document.xml":
            xml, err = to_background(data.decode("utf-8"))
            if err:
                return err
            data = xml.encode("utf-8")
        out.append((info, data))
    if err:
        return err
    fd, tmp = tempfile.mkstemp(suffix=".docx", dir=os.path.dirname(os.path.abspath(docx_path)))
    os.close(fd)
    try:
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as z:
            for info, data in out:
                z.writestr(info, data)
        os.replace(tmp, docx_path)
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    return None


def main():
    ap = argparse.ArgumentParser(description="行业研究报告封面衬底图后处理（不压暗）")
    ap.add_argument("--docx", required=True)
    args = ap.parse_args()
    err = apply(args.docx)
    print(json.dumps({"success": err is None, "error": err}, ensure_ascii=False))
    return 0 if err is None else 1


if __name__ == "__main__":
    sys.exit(main())
