#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui137.py — 1.1.82 手机版收尾两份小气泡：completeTurn 强制整列重画
取证口径（与 check_ui128 / check_ui133 同一套 strip_comments+body_of）：
  ① renderForceFull() 入口在（铅封置位/复位）
  ② appendOnly 第一道闸是 !renderForceFull
  ③ completeTurn 函数体内 renderedCount=-1 在 renderForceFull() 之前（顺序对），
     且这段代码里不再有独立的普通 render(); 调用裸奔
  ④ 收尾兜底：turn.rowViews 里残留在列上的行会被 list.removeView 摘掉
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

ok("renderForceFull 入口在", "private void renderForceFull()" in act)
rb = body_of(act, "private void renderForceFull()")
ok("铅封置位+复位成对", "renderForceFull = true;" in rb and "renderForceFull = false;" in rb and "render();" in rb)
ok("铅封字段在", "private boolean renderForceFull = false;" in act)
ok("appendOnly 第一道闸是 !renderForceFull", "boolean appendOnly = !renderForceFull && jumpTo < 0" in act)

ct = body_of(act, "private void completeTurn(")
ok("completeTurn 函数体取到", len(ct) > 500)
a = ct.find("renderedCount = -1;")
b = ct.find("renderForceFull();")
ok("收尾先 renderedCount=-1 再 renderForceFull()", a >= 0 and b > a)
ok("completeTurn 里不再裸调普通 render()", "render();" not in ct)
ok("收尾兜底摘残流式行（rowViews->removeView）", "turn.rowViews" in ct and "list.removeView(rv)" in ct)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
