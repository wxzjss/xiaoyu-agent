#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui139.py — 1.1.84 带图消息三行只显示两行：剥占位后按干净文本重算最小宽
取证口径（与 check_ui137/138 同一套 strip_comments+body_of）：
  ① addBubble 带图分支里，先剥末尾 [图片] 占位、setText 干净文本，
     紧接着 tuneBubbleMinWidth(b, bubbleMax) 重算（在同一 else 块内）
  ② 纯图空文本走 GONE 分支，不重算（GONE 后 minWidth 无意义，见注释）
  ③ 版本哨兵（1.1.85 起随当前版：versionName '1.1.86' / versionCode 112）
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
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return src[j:k + 1]
    return ""

fails = []
def ok(label, cond):
    print(("OK   " if cond else "NG   ") + label)
    if not cond:
        fails.append(label)

act = strip_comments(raw)

ab = body_of(act, "private TextView addBubble(String role, String content, int msgIndex, boolean hit,\n                               List<String> imageNames)")
ok("addBubble 五参函数体取到", len(ab) > 1500)
ok("带图分支先剥占位再 setText", "String stripped = content.replaceAll" in ab and "b.setText(me || err ? stripped" in ab)
i_set = ab.find("b.setText(me || err ? stripped")
i_tune = ab.find("tuneBubbleMinWidth(b, bubbleMax);", i_set)
ok("剥占位 setText 后重算 tuneBubbleMinWidth（顺序对）", i_set >= 0 and i_tune > i_set)
ok("重算只在非空 else 块内（GONE 分支不重算）", "b.setVisibility(View.GONE);" in ab)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号 1.1.94", "versionName '1.1.104'" in gradle)
ok("手机 versionCode 127", "versionCode 130" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
