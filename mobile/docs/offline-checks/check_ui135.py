# -*- coding: utf-8 -*-
"""
1.1.34 哨兵（纯 Python 静态断言，不需要真机/模拟器）：

  主人四条：
    ① 点开思考链后，点思考链里面的内容，不会闭合，而是会「弹一下」；
    ② 思考链内容还在不断出现的过程中，点【↓ 最新】回不到最新位置；
    ③ 点工具调用标题展开会移到顶部（好），但点正文内容却「弹一下」才闭合；
    ④ 上面两条的同一病根：收起时列表变矮、scrollY 不变 → 视野往上跳。

  修复要点：
    · 抽出 onSingleTap（SelTextView 第一次点只拿焦点，走不到 OnClickListener）：
      思考链正文、工具详情共用，判断「位移 ≤ slop、没到长按、没选中字」，一律 return false；
    · 抽出 keepAnchor：收起前记下这块在**视口**里的位置，收起后还原 → 原地合上而不跳；
    · 思考链展开/收起两处（流式 buildThinkBox、历史 renderPartsMessage）都接上；
    · tool row 的 toggle 收起也走 keepAnchor；
    · 双击菜单只挂思考链头部（挂整块会跟「点正文收起」抢手势）；
    · 【↓ 最新】改 settleToBottomWhileStreaming：同帧 scrollTo 落位 + 后续帧补，
      不再用 smoothScrollTo 去追每 33ms 长高的内容。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"

passed = 0
failed = 0


def ok(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print("  PASS  " + name)
    else:
        failed += 1
        print("  FAIL  " + name + ("  :: " + detail if detail else ""))


def strip_comments(text):
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text, name):
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized|volatile)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, text)
    if not m:
        return ""
    i = text.find("{", m.end() - 1)
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(text):
        if text[j] == "{":
            depth += 1
        elif text[j] == "}":
            depth -= 1
            if depth == 0:
                return text[i:j + 1]
        j += 1
    return text[i:]


src = strip_comments(SRC.read_text(encoding="utf-8"))

print("== 一、onSingleTap：SelTextView 的单击判据抽成公共方法 ==")
tap = body_of(src, "onSingleTap")
ok("存在 onSingleTap(View, Runnable)", tap != "", "方法缺失")
ok("判据齐全：ACTION_DOWN / ACTION_UP + slop + 长按时长",
   "ACTION_DOWN" in tap and "ACTION_UP" in tap and "getScaledTouchSlop()" in tap
   and "getLongPressTimeout()" in tap, "判据不全")
ok("有选中的文字时不算点击（长按选字不能顺带收起）",
   "hasSelection()" in tap, "没判选中态")
ok("一律 return false（不消费事件，滚动/选字不受影响）",
   tap.count("return false;") >= 1 and "return true;" not in tap, "消费了事件")

print()
print("== 二、keepAnchor：收起时不许「弹一下」 ==")
ka = body_of(src, "keepAnchor")
ok("存在 keepAnchor(View, int)", ka != "", "方法缺失")
ok("在 post 里按「锚点新的列表位置 - 原来的视口位置」还原",
   "offsetInList(anchor)" in ka and "beforeTopInViewport" in ka and "scrollTo" in ka,
   "没按视口位置还原")
vt = body_of(src, "viewportTopOf")
ok("有 viewportTopOf（offsetInList - scrollY），记住的是视口位置不是列表位置",
   "offsetInList" in vt and "getScrollY()" in vt, "取的不是视口位置")

print()
print("== 三、工具调用：点正文一下收起，且不跳 ==")
row = body_of(src, "buildToolRow")
ok("detail 走 onSingleTap（不再自己写一套 OnTouchListener）",
   "onSingleTap(detail, () ->" in row and "detail.setOnTouchListener" not in row,
   "还在自己实现")
ok("toggle 收起时走 keepAnchor",
   "keepAnchor(wrap, top)" in row and "viewportTopOf(wrap)" in row, "收起会跳")
ok("收起前先取视口位置（top 在 setVisibility 之前算）",
   row.find("viewportTopOf(wrap)") < row.find('sc.setVisibility(open[0] ? View.VISIBLE : View.GONE)'),
   "先收起后取位置，取到的已经是错的值")
ok("展开仍走 revealExpanded（移到顶部这个体验保留）",
   "revealExpanded(wrap)" in row, "展开不滚到这块了")

print()
print("== 四、思考链（流式 buildThinkBox）：点正文也收起 ==")
tb = body_of(src, "buildThinkBox")
ok("buildThinkBox 给正文挂 onSingleTap", "onSingleTap(body, () ->" in tb, "点正文不收起")
ok("收起后 keepAnchor（原地合上）", "keepAnchor(box, top)" in tb, "收起会跳")
ok("头部收起也走 keepAnchor", "keepAnchor(box, viewportTopOf(box))" in tb, "点头部收起会跳")
ok("手动收起后标记 thinkClosed（自动折叠不再弹开）",
   "turn.thinkClosed = true;" in tb, "收起后又被自动展开")

print()
print("== 五、思考链（历史 renderPartsMessage）：同上 ==")
rp = body_of(src, "renderPartsMessage")
ok("历史思考链正文也挂 onSingleTap", "onSingleTap(bodyRef, () ->" in rp, "历史里点正文不收起")
ok("历史思考链收起走 keepAnchor", "keepAnchor(thinkRef, top)" in rp, "历史里收起会跳")
ok("双击菜单只挂头部（挂整块会抢手势）",
   'bindDoubleTapTree(headRef, () -> showMessageActions(msgIndex, "assistant", thinkCopy));' in rp
   and "bindDoubleTapTree(think," not in rp, "仍挂整块，点正文会弹菜单")
ok("头部收起同样 keepAnchor",
   "keepAnchor(thinkRef, viewportTopOf(thinkRef))" in rp, "点头部收起会跳")

print()
print("== 六、【↓ 最新】：流式过程中真能到底 ==")
st = body_of(src, "settleToBottomWhileStreaming")
ok("存在 settleToBottomWhileStreaming", st != "", "方法缺失")
ok("用同帧 scrollTo 落位（不再 smoothScrollTo 追长高的内容）",
   "scroll.scrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()))" in st
   and "smoothScrollTo" not in st, "还在用平滑滚动追")
ok("按帧补到真的到底（postOnAnimation + bottomGap）",
   "postOnAnimation(this)" in st and "bottomGap() > 2" in st, "只滚一次，追不上")
jb = body_of(src, "onCreate") + src[src.find("jumpBottom.setOnClickListener"):]
seg = src[src.find("jumpBottom.setOnClickListener"):src.find("jumpBottom.setOnClickListener") + 900]
ok("【↓ 最新】的点击改成调用 settleToBottomWhileStreaming",
   "settleToBottomWhileStreaming();" in seg, "按钮还在走旧的 smoothScrollTo")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
