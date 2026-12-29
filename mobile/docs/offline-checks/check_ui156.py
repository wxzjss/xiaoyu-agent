#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""1.1.102 等待气泡硬单例哨兵：同屏至多一个「正在等待回复…」——已有就不新建（主人原话）。
根因：1.1.26 前只有一个占位气泡、首字即整段替换，天然单例；1.1.98 加段末尾巴等待气泡
后双来源并存，同拍「先切段建新占位、再按旧段引用补尾巴」叠两个，轮次多就三个。
本版三道闸：①hasVisibleWait 全轮扫描（尾巴行+占位气泡显示/记账）；
②showSegWaitBubble 建前硬守卫 + tickTurn 段末按旧段引用补尾巴时段不一致直接不补；
③startTurn/attachLiveTurn 建新占位前先清全轮；外加 clearWaitingPlaceholder 双路判据
（记账命中也算，堵 ChatMd.render 把显示文本染掉导致的漏清）。"""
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

# ① hasVisibleWait 存在且扫两路（尾巴行 + 占位气泡）
chk("hasVisibleWait 定义存在", "private boolean hasVisibleWait(Turn turn)" in src)
_h = src.find("private boolean hasVisibleWait(Turn turn)")
_body = src[_h:_h + 2600] if _h >= 0 else ""
chk("hasVisibleWait 扫尾巴等待行", "s.waitBubbleRow != null && s.waitBubbleRow.getParent() == list" in _body)
chk("hasVisibleWait 扫占位气泡记账", "WAIT_TEXT.equals(shown)" in _body)
chk("hasVisibleWait 只认可见气泡", "b.getVisibility() != View.VISIBLE" in _body)

# ② showSegWaitBubble 建前硬守卫：已有可见等待字就不新建（在 addBubble 之前）
_s = src.find("private boolean showSegWaitBubble(Turn turn, Seg seg)")
chk("showSegWaitBubble 存在", _s >= 0)
_sbody = src[_s:_s + 1500] if _s >= 0 else ""
_gu = _sbody.find("if (hasVisibleWait(turn)) return false;")
_cr = _sbody.find('addBubble("assistant", WAIT_TEXT)')
chk("showSegWaitBubble 建前硬守卫在创建之前", 0 <= _gu < _cr)

# ③ tickTurn 段末补尾巴：段不一致（cur 不是 uiSeg 当前段）直接不补
chk("tickTurn 段末段一致守卫", "turn.segs.get(turn.uiSeg) == cur" in src)

# ④ startTurn / attachLiveTurn 建新占位前先清全轮
chk("startTurn 建首段占位前清全轮", src.count("hideWaitRow(turn);\n        turn.bubble = addBubble(\"assistant\", WAIT_TEXT);") >= 1)
chk("attachLiveTurn 建占位前清全轮", src.count("hideWaitRow(turn);\n        turn.bubble = addBubble(\"assistant\", _shownVis.isEmpty() ? WAIT_TEXT : _shownVis);") >= 1)

# ⑤ clearWaitingPlaceholder 双路判据
chk("clearWaitingPlaceholder 记账路判据", 'WAIT_TEXT.equals(shown)' in src and '"\\u601d\\u8003\\u4e2d\\u2026".equals(shown)' in src)

# ⑥ 版本
g = io.open(GRADLE, encoding="utf-8").read()
chk("versionName 1.1.106", "versionName '1.1.106'" in g)
chk("versionCode 132", "versionCode 132" in g)

print("----")
print("FAILURES: %d" % len(fails))
sys.exit(1 if fails else 0)
