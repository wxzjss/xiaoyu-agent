#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui140.py — 1.1.85 带图三行只显示两行（真根：图异步解码落位，预留高度未到）

主人真机反馈（1.1.83 同框后、1.1.84 重算最小宽之后）：带图三行文字只显示两行，
纯文字同句三行全在。1.1.84 的「剥占位后重算 tuneBubbleMinWidth」打空——用户消息
走 renderMessageBubbles，占位在进 addBubble 前（4397 行）就剥掉了，那次重算等于空转。

真根在 addBubble 带图分支的异步落位：图走 loadImageInto 后台解码，缓存未命中时
第一帧先按「没图」测量，ImageView 高度 0；图落位后 box 不重测，文字区按旧窄布局
裁掉第三行。修法（1.1.85）：画图前主线程同步 probeImageSize 只读 bounds，给每张图
定死显式宽高 LayoutParams，第一帧即最终高度。

取证口径（与 check_ui137/138/139 同一套 strip_comments+body_of）：
  ① probeImageSize 存在：inJustDecodeBounds + outWidth/outHeight + 读不到返 null；
  ② addBubble 带图分支先 probe、量到后 iv.setLayoutParams(显式 iw/ih)，且发生在
     loadImageInto 之前；
  ③ loadImageInto 之后补边距那行不再无条件 WRAP_CONTENT 覆盖（读回已设的 ilp）；
  ④ 1.1.84 的剥占位重算仍在（parts 路径需要，留作双保险）；
  ⑤ 版本哨兵（1.1.86 起随当前版：versionName '1.1.86' / versionCode 112）。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
raw = io.open(SRC, encoding="utf-8").read()

def strip_comments(s):
    s = re.sub(r"/\*.*?\*/", "", s, flags=re.S)
    s = re.sub(r"//.*", "", s)
    return s

def body_of(src, name):
    i = src.find(name)
    if i < 0:
        return ""
    j = src.find("{", i)
    if j < 0:
        return ""
    depth = 0
    for k in range(j, len(src)):
        c = src[k]
        if c == "{": depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return src[j:k + 1]
    return ""

fails = []
def ok(label, cond):
    print(("OK   " if cond else "NG   ") + label)
    if not cond: fails.append(label)

act = strip_comments(raw)

# ① probeImageSize 在、只读 bounds、量不到返 null
pb = body_of(act, "static int[] probeImageSize(String path)")
ok("probeImageSize 函数体取到", len(pb) > 80)
ok("只读 bounds（inJustDecodeBounds + outWidth/outHeight）", "inJustDecodeBounds = true" in pb and "outWidth" in pb and "outHeight" in pb)
ok("量不到返 null（调用方退回旧异步撑高）", "return null;" in pb)

# ② addBubble：先 probe 给显式宽高，再 loadImageInto
ab = body_of(act, "private TextView addBubble(String role, String content, int msgIndex, boolean hit,\n                               List<String> imageNames)")
ok("addBubble 五参函数体取到", len(ab) > 1500)
i_probe = ab.find("probeImageSize(path)")
i_lp = ab.find("iv.setLayoutParams(new LinearLayout.LayoutParams(iw, ih))")
i_load = ab.find("loadImageInto(iv, path, maxW);")
ok("带图分支先 probe 量尺寸", i_probe >= 0)
ok("量到后给图定死显式宽高 LayoutParams", i_lp >= 0)
ok("显式宽高在 loadImageInto 之前（第一帧即最终高度）", i_probe >= 0 and i_lp >= 0 and i_load > i_lp)
ok("宽高按图宽上限缩放且夹住最大高", "Math.min(maxW, size[0])" in ab and "Math.min(maxH, ih)" in ab)

# ③ 补边距不再冲掉预留高
ok("补边距读回已设 LayoutParams，不再无条件 WRAP_CONTENT 覆盖", "iv.getLayoutParams() instanceof LinearLayout.LayoutParams" in ab)

# ④ 1.1.84 剥占位重算仍在（parts 路径留双保险）
i_set = ab.find("b.setText(me || err ? stripped")
i_tune = ab.find("tuneBubbleMinWidth(b, bubbleMax);", i_set)
ok("剥占位 setText 后仍重算 tuneBubbleMinWidth（1.1.84 双保险保留）", i_set >= 0 and i_tune > i_set)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号 1.1.94", "versionName '1.1.106'" in gradle)
ok("手机 versionCode 127", "versionCode 132" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails)); sys.exit(1)
print("PASS")
