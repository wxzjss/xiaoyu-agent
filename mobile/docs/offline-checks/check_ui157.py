#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""1.1.103 插话入箱即上屏哨兵：主人插的话不等整轮收尾，queueSteerIfDraft 入箱那一拍
就画右侧用户气泡（登记 turn.rowViews 供收尾清场摘；收尾 renderForceFull 整列重画由
存档 _steer 接管，不重复不丢）。回归根因：以前 queueSteerIfDraft 只入信箱零绘制，
气泡要等 completeTurn 落盘整列重画才冒出来。"""
import io, os, sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SRC = os.path.join(ROOT, "mobile", "app", "src", "main", "java", "com", "xiaoyu",
                   "agent", "mobile", "LocalChatActivity.java")
GRADLE = os.path.join(ROOT, "mobile", "app", "build.gradle")

fails = []
def chk(name, cond):
    print(("PASS " if cond else "FAIL ") + name)
    if not cond:
        fails.append(name)

src = io.open(SRC, encoding="utf-8").read()

# ① queueSteerIfDraft 函数体存在且入箱后立刻画
_q = src.find("private boolean queueSteerIfDraft()")
chk("queueSteerIfDraft 存在", _q >= 0)
_body = src[_q:_q + 2200] if _q >= 0 else ""
chk("入箱后 addBubble(user) 立刻画", 'addBubble("user", text, -1)' in _body)
chk("入箱在绘制之前（先入信箱再上屏）",
    0 <= _body.find("turn.steerInbox.add") < _body.find('addBubble("user", text, -1)'))
chk("绘制登记进 turn.rowViews（收尾清场可摘）", "turn.rowViews.add(row)" in _body)
chk("绘制前先摘段末等待行（硬单例）", "hideSegWaitBubble(seg)" in _body)
chk("贴底跟随", "scrollToBottomReliably()" in _body)
chk("流式气泡 msgIndex=-1 不折叠不绑操作菜单", 'addBubble("user", text, -1)' in _body)

# ② 收尾整列重画接管：completeTurn 仍走 renderForceFull 且登记行兜底摘
chk("completeTurn 强制整列重画", "renderForceFull();" in src)
chk("completeTurn 兜底摘 turn.rowViews", "for (View rv : new java.util.ArrayList<>(turn.rowViews))" in src)

# ③ 版本
g = io.open(GRADLE, encoding="utf-8").read()
chk("versionName 1.1.109", "versionName '1.1.109'" in g)
chk("versionCode 134", "versionCode 134" in g)

print("----")
print("FAILURES: %d" % len(fails))
sys.exit(1 if fails else 0)
