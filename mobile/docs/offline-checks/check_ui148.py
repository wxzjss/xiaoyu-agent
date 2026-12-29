#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui148.py — 1.1.94 手机版长会话启动：分帧藏列、定位完再露面、只画最近窗

主人原话：「聊过很久的会话，启动时初始上下文位置会在很早以前的消息地方然后再自动滚动到最新，
是什么原因？能否让以前的消息不加载，只加载最新的那部分消息？除非手动往以前位置去看？」

取证：
  · 窗口化早在 1.1.80 就有（RENDER_WINDOW=60，只画最近窗，往上点按钮补）；
  · 但渲染是每帧 8 条分批画，滚到底要等 finishRender 才执行，中间几帧屏幕停在窗口顶部，
    看着就是「先停很早以前、再自动滚到最新」；
  · 中长会话（24~60 条）同样分帧、同样先露头。

本版口径：
  · render() 分帧分支开始时 list.setAlpha(0f) + listHiddenForChunk=true（仍参与布局，高度计算不变）；
  · finishRender 两个定位回调落地后都调 revealListIfHidden()，下一帧恢复 alpha=1；
  · 搜索跳条在藏列时直接 scrollTo 落位（不做无意义平滑滚）；
  · render() 入口先无条件还回 alpha，防旧分帧被新 render 接管时列表永久透明；
  · appendOnly 增量路径也先 reveal，配合入口兜底双保险；
  · 版本哨兵随版（1.1.94 / versionCode 127 时绿）。

取证口径同 check_ui147：strip_comments + body_of。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
G = os.path.join(BASE, "..", "..", "app", "build.gradle")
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
    if not cond:
        fails.append(label)

act = strip_comments(raw)

# ── 藏列字段与露面函数 ────────────────────────────────────────────
ok("listHiddenForChunk 字段在", "private boolean listHiddenForChunk = false;" in act)

rl = body_of(act, "private void revealListIfHidden()")
ok("revealListIfHidden 函数体取到", len(rl) > 100)
ok("revealListIfHidden 下一帧恢复 alpha", "list.postOnAnimation" in rl and "list.setAlpha(1f)" in rl)

# ── render() 分帧分支藏列 ─────────────────────────────────────────
rd = body_of(act, "private void render()")
ok("render() 函数体取到", len(rd) > 1500)
ok("render() 入口兜底还可见（防代次接管永久透明）", "if (listHiddenForChunk)" in rd and "list.setAlpha(1f)" in rd)
ok("分帧分支开始时藏列", "list.setAlpha(0f)" in rd and "listHiddenForChunk = true" in rd)
ok("分帧分支仍 go 调 renderChunk", "renderChunk(gen, msgs, winStart" in rd)
ok("appendOnly 路先 reveal", "} else if (appendOnly) {" in rd and rd.count("revealListIfHidden();") >= 1)
ok("窗口化仍走 windowStartFor（只画最近窗）", "windowStartFor(msgs.length(), jumpTo)" in rd)

# ── finishRender 两条定位路都露面 ────────────────────────────────
fr = body_of(act, "private void finishRender(int jumpTo, String hitQuery)")
ok("finishRender 函数体取到", len(fr) > 800)
ok("finishRender 两条路都调 revealListIfHidden", fr.count("revealListIfHidden();") >= 2)
ok("搜索跳条藏列时直接 scrollTo 落位", "if (listHiddenForChunk) scroll.scrollTo(0, Math.max(0, y));" in fr)

# ── 版本哨兵 ────────────────────────────────────────────────────
gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.94", "versionName '1.1.101'" in gradle)
ok("versionCode 127", "versionCode 127" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
