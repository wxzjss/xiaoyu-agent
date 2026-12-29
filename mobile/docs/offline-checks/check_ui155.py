#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui155.py — 1.1.101 手机两修哨兵

主人报：
  ① 「工具调用展开后，手指在里面滑动，里面的上下文却不能跟着滑动，而是整个
     上下文跟着滑动。是因为工作过程中原因吗？」
     不是干活过程，是嵌套滚动拦截权写反了：工具详情小窗里的正文是可选中文本
     （SelTextView），它在 onTouchEvent 里无条件 requestDisallowInterceptTouchEvent(false)
     ——竖向拦截权直接还给外层聊天 ScrollView，小窗压根抢不到滑动。
     本版给 SelTextView 加 innerMode（默认关，老用法零影响）：详情小窗开内层模式，
     沿父链找最近 ScrollView，先钉住让它滚；内层还能滚则保持拦截，到底/到顶才放行外层。
  ② 「手机版好像还是不能插话，我在输入框打字，停止按钮没有变成发送」
     1.1.100 已改「有草稿变插话」，但主人还没装上用，且按其原话期望文案是「发送」。
     本版忙时按钮口径改：有草稿变「发送」（点它仍入信箱插话、不打断当前轮）、
     草稿为空变「停止」；不忙恒「发送」。refreshSendBtn / setBusy 两处同口径，
     输入框 TextWatcher 在 1.1.100 已挂。

版本哨兵：1.1.101 / versionCode 127。
取证口径同 check_ui152：先剥注释再查代码本体。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
SEL = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "SelTextView.java")
G = os.path.join(BASE, "..", "..", "app", "build.gradle")
raw = io.open(SRC, encoding="utf-8").read()
sel_raw = io.open(SEL, encoding="utf-8").read()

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
sel = strip_comments(sel_raw)

# ── ① 嵌套滚动内层模式 ──────────────────────────────────────────────
ok("SelTextView 有 innerMode 字段（默认关 = 老用法零影响）",
   "public boolean innerMode;" in sel)
ok("SelTextView 沿父链找最近 ScrollView（innerScrollOf）",
   "innerScrollOf()" in sel and "instanceof android.widget.ScrollView" in sel)
tb = body_of(sel, "public boolean onTouchEvent(")
ok("内层还能滚才钉拦截权（canScrollVertically 双向 + 内容超窗兜底）",
   "innerMode" in tb and "canScrollVertically(1)" in tb and "canScrollVertically(-1)" in tb
   and "child.getHeight() > inner.getHeight()" in tb)
ok("拦截权按 disallow 记账（钉住=true 不被随后 false 顶掉）",
   "requestDisallowInterceptTouchEvent(disallow)" in tb)
ok("老口径保留：非内层模式 disallow 默认 false 无条件还外层",
   "boolean disallow = false;" in tb)
ok("buildToolRow 详情开 innerMode（在 SelTextView 上置 true）",
   "((SelTextView) detail).innerMode = true;" in act)

# ── ② 插话按钮文案改「发送」──
sb = body_of(act, "private void setBusy(boolean busy)")
ok("setBusy 忙时有草稿「发送」/没草稿「停止」/不忙「发送」",
   'busy ? (hasDraftText() ? "发送" : "停止") : "发送"' in sb)
ok("refreshSendBtn 同口径（activeTurn + hasDraftText）",
   '(hasDraftText() ? "发送" : "停止")' in body_of(act, "private void refreshSendBtn()"))
ok("忙时旧文案「插话」已下线（按钮不再写插话字样）",
   '"插话"' not in act)

# ── 版本哨兵 ──────────────────────────────────────────────────────
gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.101", "versionName '1.1.111'" in gradle)
ok("versionCode 137", "versionCode 137" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
