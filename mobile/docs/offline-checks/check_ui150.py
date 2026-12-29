#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui150.py — 1.1.96 手机版「正在等待回复…」独立底行

主人报：「给手机版的发消息后，她回复时，第一句回复和【正在等待回复】在同一个气泡里。
能不能让【正在等待回复】的消息显示气泡始终处在最下面，直到最后一句话出现时消失。」

取证（LocalChatActivity.java）：
  · 以前 addBubble("assistant", "正在等待回复…") 挂的气泡本身就是流式第一段的正文气泡
    （进 seg.bubbles），renderLiveSeg 纯追加路直接 append 到它上面 → 等待字和第一句同框。
本版：
  · Turn.waitRow：等待行独立成行（showWaitRow 走 addBubble 同款行式挂 list 最末尾）；
  · 首段/beginUiSeg/attachLiveTurn 恢复时占位气泡初值留空（" "），等待文案改走独立行；
  · 流式期间 pinWaitRowIfNeeded 每拍续钉回末尾（新气泡到末尾后等待行会被压中间）；
  · 整轮收尾才消失：completeTurn / finalizeFailedTurn / stopTurn 三处 hideWaitRow 摘掉；
  · attachLiveTurn 作废旧 waitRow 引用 + showWaitRow 幂等挂回；
  · 版本哨兵随版（1.1.96 / versionCode 122 时绿）。

取证口径同 check_ui149：strip_comments + body_of。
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

# ── 等待行本体 ────────────────────────────────────────────────────
ok("Turn 有 waitRow 字段", "View waitRow;" in act)
sw = body_of(act, "private void showWaitRow(Turn turn)")
ok("showWaitRow 函数体取到且幂等（行还在当前 list 就直接 return）",
   len(sw) > 200 and "turn.waitRow.getParent() == list" in sw and "return;" in sw)
ok("showWaitRow 用 addBubble 挂「正在等待回复…」并取整行存 waitRow",
   'addBubble("assistant", "正在等待回复…")' in sw and "turn.waitRow = (View) w.getParent().getParent();" in sw)
hw = body_of(act, "private void hideWaitRow(Turn turn)")
ok("hideWaitRow 函数体：父容器是 list 才摘、摘完置 null",
   "turn.waitRow.getParent() == list" in hw and "list.removeView(turn.waitRow)" in hw and "turn.waitRow = null;" in hw)
pin = body_of(act, "private void pinWaitRowIfNeeded(Turn turn)")
ok("pinWaitRowIfNeeded 函数体：不是最后一个子项就摘下重挂末尾",
   "getChildAt(list.getChildCount() - 1)" in pin and "list.removeView(turn.waitRow)" in pin and "list.addView(turn.waitRow" in pin)

# ── 挂点：showWaitRow 在两处挂（startTurn 首段 + attachLiveTurn 恢复） ──
ok("showWaitRow 在 startTurn 里挂（首段气泡后）", "showWaitRow(turn);" in body_of(act, "private void startTurn("))
ok("showWaitRow 在 attachLiveTurn 里挂（恢复在途轮）", "showWaitRow(turn);" in body_of(act, "private boolean attachLiveTurn()"))
ok("attachLiveTurn 作废旧 waitRow 引用", "turn.waitRow = null;" in body_of(act, "private boolean attachLiveTurn()"))

# ── 占位气泡初值留空（不再画等待字到正文气泡上） ───────────────────
ok("startTurn 占位气泡初值留空、且仍在 render 之后",
   ('turn.bubble = addBubble("assistant", " ");' in body_of(act, "private void startTurn("))
   and 'turn.bubble = addBubble("assistant", "正在等待回复…");' not in body_of(act, "private void startTurn("))
ok("beginUiSeg 占位初值留空", 'addBubble("assistant", " ")' in body_of(act, "private void beginUiSeg("))
ok("attachLiveTurn 恢复时空正文初值留空", '_shownVis.isEmpty() ? " " : _shownVis' in act)

# ── 续钉：tickTurn 每拍调用 ────────────────────────────────────────
tk = body_of(act, "private void tickTurn(Turn turn)")
ok("tickTurn 每拍续钉等待行（followBottom 之前）", "pinWaitRowIfNeeded(turn);" in tk)

# ── 收尾三处摘除 ──────────────────────────────────────────────────
ok("completeTurn 成功收尾摘等待行", "hideWaitRow(turn);" in body_of(act, "private void completeTurn(Turn turn)"))
ok("finalizeFailedTurn 失败收尾摘等待行", "hideWaitRow(turn);" in body_of(act, "private void finalizeFailedTurn("))
ok("stopTurn 停止收尾摘等待行", "hideWaitRow(turn);" in body_of(act, "private void stopTurn()"))

# ── 等待文案本身不丢：只此一行在画它 ──────────────────────────────
ok("「正在等待回复…」全文只在 showWaitRow 一处画（不再进正文气泡）",
   act.count('addBubble("assistant", "正在等待回复…")') == 1 and 'WAIT_TEXT' in act)

# ── 版本哨兵 ──────────────────────────────────────────────────────
gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.96", "versionName '1.1.96'" in gradle)
ok("versionCode 122", "versionCode 122" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
