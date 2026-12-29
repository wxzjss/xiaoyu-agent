#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui152.py — 1.1.98 手机版「等待字进占位气泡」+ 工具行鼓包收口

主人令①：「发消息前会有空白气泡，这个空白气泡改成【正在等待回复】，当第一个字出现时
【正在等待回复】这几个字消失，当最后一个字结束时如果这一轮还没结束，那么就再起一个
气泡显示【正在等待回复】，以此类推。」

本版落地（LocalChatActivity.java）：
  · startTurn 首段 / beginUiSeg 新段 / attachLiveTurn 恢复时占位气泡初值 = WAIT_TEXT，
    bubbleShown 记账同步 WAIT_TEXT（首字走整段 setText 替换，不 append 叠字）；
  · 一段文字吐完、本轮未完（段不动且 !netDone）→ showSegWaitBubble 在段末另起等待气泡，
    幂等；下一段 beginUiSeg 建好时 hideSegWaitBubble 摘上一段尾巴——以此类推；
  · 整轮收尾 completeTurn/finalizeFailedTurn/stopTurn 用 hideWaitRow（清占位+摘尾巴）；
  · 1.1.96 的独立底行整套删除：Turn.waitRow 字段、showWaitRow、pinWaitRowIfNeeded 全部下线
    （hideWaitRow 只剩「清占位+摘尾巴」这个收尾口）。

主人令②：「工具调用的气泡，为什么在工作过程中这么鼓？看着很不舒服。而一轮结束后又回复
正常了。」取证：流式期工具行是挂在正文气泡 box 里 index=1 的裸灰字 LinearLayout
（buildToolRow 无背景无内边距、head 走 Ui.text 默认 fontPadding）；收尾 renderForceFull
重画走 addBubble 纯文字气泡（11dp 横边距 + 9dp 纵边距白底）和 renderPartsMessage 的
parts 工具行（box 无背景）两套画法——过程态 vs 收尾态视觉不一致显得「鼓」。另详情
ScrollView GONE 折叠态仍可能按内容量最小高占位（展开过再收起尤其明显）。
本版：buildToolRow 流式行挂白底描边框（Ui.roundStroke PANEL/LINE/12，和正文气泡同款），
head 关 includeFontPadding，详情容器折叠态 0 高、展开恢复 WRAP_CONTENT（42% 限高不变）。

版本哨兵：1.1.98 / versionCode 124。
取证口径同 check_ui150：strip_comments + body_of。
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

# ── 等待字进占位气泡（首字替换） ────────────────────────────────────
ok("startTurn 首段占位气泡初值 WAIT_TEXT 且仍在 render 之后",
   'turn.bubble = addBubble("assistant", WAIT_TEXT);' in body_of(act, "private void startTurn(")
   and body_of(act, "private void startTurn(").find('addBubble("assistant", WAIT_TEXT)')
       > body_of(act, "private void startTurn(").find("render();"))
ok("startTurn 首段 bubbleShown 记账同步 WAIT_TEXT（首字整段替换不 append）",
   "firstSeg.bubbleShown.add(WAIT_TEXT);" in act)
ok("beginUiSeg 新段占位初值 WAIT_TEXT + 记账同步",
   'TextView b = addBubble("assistant", WAIT_TEXT);' in body_of(act, "private void beginUiSeg(")
   and "seg.bubbleShown.add(WAIT_TEXT);" in act)
ok("attachLiveTurn 恢复时空正文初值 WAIT_TEXT",
   '_shownVis.isEmpty() ? WAIT_TEXT : _shownVis' in act)
ok("attachLiveTurn 记账同步 WAIT_TEXT", "_shownVis.isEmpty() ? WAIT_TEXT : shown" in act)

# ── 段完没收尾再起等待气泡 ──────────────────────────────────────────
ss = body_of(act, "private boolean showSegWaitBubble(Turn turn, Seg seg)")
ok("showSegWaitBubble 函数体取到：幂等（还在就 return false）+ addBubble(WAIT_TEXT) + 登记 rows",
   len(ss) > 200 and "seg.waitBubbleRow.getParent() == list" in ss
   and 'addBubble("assistant", WAIT_TEXT)' in ss and "seg.rows.add(row);" in ss)
hs = body_of(act, "private void hideSegWaitBubble(Seg seg)")
ok("hideSegWaitBubble 函数体：只摘本段尾巴行 + 置 null",
   "list.removeView(row)" in hs and "seg.waitBubbleRow = null;" in hs)
tk = body_of(act, "private void tickTurn(Turn turn)")
ok("tickTurn 段完未收尾起尾巴等待气泡（_curStillLast + _drainedNow + !netDone → showSegWaitBubble）",
   "showSegWaitBubble(turn, cur)" in tk and "!turn.netDone" in tk)
ok("tickTurn 切到下一段时摘上一段尾巴（hideSegWaitBubble(prevSeg)）",
   "hideSegWaitBubble(prevSeg);" in tk)
ok("tickTurn 不再续钉独立底行（pinWaitRowIfNeeded 已删）",
   "pinWaitRowIfNeeded(turn);" not in tk)

# ── 独立底行整套下线 ───────────────────────────────────────────────
ok("旧独立底行全部下线：无 pinWaitRowIfNeeded 定义、无 View waitRow; 字段",
   "private void pinWaitRowIfNeeded" not in act and "View waitRow;" not in act)
ok("showWaitRow 方法定义已删（只剩注释里提过）",
   "private void showWaitRow" not in act)

# ── 收尾三处 ──────────────────────────────────────────────────────
ok("completeTurn 收尾走 hideWaitRow（清占位+摘尾巴）", "hideWaitRow(turn);" in body_of(act, "private void completeTurn(Turn turn)"))
ok("finalizeFailedTurn 失败收尾走 hideWaitRow", "hideWaitRow(turn);" in body_of(act, "private void finalizeFailedTurn("))
ok("stopTurn 停止收尾走 hideWaitRow", "hideWaitRow(turn);" in body_of(act, "private void stopTurn()"))
hw = body_of(act, "private void hideWaitRow(Turn turn)")
ok("hideWaitRow 新口径：clearWaitingPlaceholders + hideSegWaitBubble(curSeg)",
   "clearWaitingPlaceholders(turn);" in hw and "hideSegWaitBubble(turn.segs.get(turn.uiSeg))" in hw)

# ── 等待字替换链路本体还在 ──────────────────────────────────────────
ok("renderLiveSeg 的 WAIT_TEXT append 守卫还在（首字不 append 叠字）",
   '!WAIT_TEXT.equals(_prevShown)' in body_of(act, "private boolean renderLiveSeg("))
ok("clearWaitingPlaceholder 认 WAIT_TEXT（新气泡出现先清旧等待字）",
   "WAIT_TEXT.equals(t)" in body_of(act, "private void clearWaitingPlaceholder("))

# ── 工具行鼓包收口 ─────────────────────────────────────────────────
bt = body_of(act, "private View buildToolRow(final JSONObject rec, boolean history)")
ok("buildToolRow 流式行挂白底描边框（roundStroke PANEL/LINE/12，同正文气泡）",
   "Ui.roundStroke(Ui.PANEL, Ui.LINE, 12, this)" in bt)
ok("buildToolRow head 关 includeFontPadding（行高不再被字距撑鼓）",
   "head.setIncludeFontPadding(false);" in bt)
ok("buildToolRow 详情容器初始 0 高（折叠态不占位）",
   "ViewGroup.LayoutParams.MATCH_PARENT, 0" in bt)
ok("buildToolRow toggle 切高：展开 WRAP_CONTENT / 收起 0",
   "_lp.height = open[0] ? ViewGroup.LayoutParams.WRAP_CONTENT : 0;" in bt)

# ── 路径节不上屏（主人追加令） ──────────────────────────────────────
ok("路径节显示总闸：renderMessageBubbles 剥路径节再上屏",
   "【主人随这条消息一起发来的图片】" in body_of(act, "private TextView renderMessageBubbles("))
ok("路径节不参与搜索命中（plain 先剥再判 hit，出现次数=" + str(act.count("【主人随这条消息一起发来的图片】")) + "）",
   act.count("【主人随这条消息一起发来的图片】") >= 3)

# ── 图片与文本分气泡（主人令） + 路径节只给语言模型 ─────────────────
mb = body_of(act, "private TextView renderMessageBubbles(")
ok("renderMessageBubbles 图各自独立成气泡（addImageBubble）、文字纯文字气泡",
   "addImageBubble(f.getAbsolutePath(), role)" in mb and "addBubble(role, segs.get(s), msgIndex, hit, null)" in mb)
pb = body_of(act, "private TextView renderPartsMessage(")
ok("renderPartsMessage 图在函数头独立成气泡、正文纯文字（无同框 segImages）",
   "addImageBubble(f.getAbsolutePath(), role)" in pb and "segImages" not in pb)
img_turn = body_of(act, "private void startImageTurn(")
ok("生图入口 startImageTurn 不带路径节/look_at_image（只发本句原文+参考图字节）",
   "主人随这条消息一起发来的图片" not in img_turn and "look_at_image" not in img_turn)
lu = body_of(act, "private static String lastUserPlainText(Session session)")
ok("生图重试文本 lastUserPlainText 先剥路径节再当 prompt",
   "【主人随这条消息一起发来的图片】" in lu)

# ── 版本哨兵 ──────────────────────────────────────────────────────
gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.98", "versionName '1.1.98'" in gradle)
ok("versionCode 124", "versionCode 124" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
