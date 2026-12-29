# -*- coding: utf-8 -*-
"""
发图后正文显示不全 / 超长句折行哨兵（1.1.15 加）。

主人原话：
  「她给我发一张图后说的话显示不全，很艰难才滑动看到下面的话，希望能改一下。」
  「还有如果有超长句，是否会限制在框框里？」

两条根因：
  1) 图片是后台线程解码完才 setImageBitmap 的，比气泡文字晚一截。render() 那一刻
     按「还没图」的高度滚到底；图一落位，下面的文字被顶出视口，屏幕停在半截话上。
     修法：loadImageInto 塞图前先记 stickBottom（是否贴底），图落位后再贴底一次；
     已经往上翻旧消息的绝不抢滚动；scrollToBottomReliably 再补一帧（90ms）。
  2) 可选中 TextView（setTextIsSelectable(true)）在手指落到文字上时会对父容器
     requestDisallowInterceptTouchEvent(true)，把外层 ScrollView 的滚动拦截权抢走 ——
     按在字上拖滚不动，只能拿图/缝隙当把手，所以「很艰难才滑得动」。
     修法：新增 SelTextView，super 处理完把拦截权还给父容器；气泡、代码段、代码框、
     思考正文、看图/读文件正文、错误气泡、导入预览全部改用（Ui.selectable）。
另外钉住：超长句（无空格长串 / URL）在气泡内折行，不横向溢出——
  setHorizontallyScrolling(false) + BREAK_STRATEGY_HIGH_QUALITY + maxWidth 82% 屏。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC_DIR = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = SRC_DIR / "LocalChatActivity.java"
SEL = SRC_DIR / "SelTextView.java"
CODEBOX = SRC_DIR / "CodeBox.java"
UI = SRC_DIR / "ui/Ui.java"


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text: str, name: str) -> str:
    pattern = (r"(?m)^[ \t]*(?:private|public|protected|static|final|synchronized"
               r"|abstract|native|[ \t])*[\w\.<>\[\],\?]+[ \t]+"
               + re.escape(name) + r"[ \t]*\(")
    m = re.search(pattern, text)
    if not m:
        raise SystemExit("源码里找不到方法定义 " + name)
    i = m.end() - 1
    depth = 0
    while i < len(text):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                break
        i += 1
    j = text.find("{", i)
    if j < 0:
        raise SystemExit("方法 " + name + " 没有函数体")
    depth = 0
    k = j
    while k < len(text):
        if text[k] == "{":
            depth += 1
        elif text[k] == "}":
            depth -= 1
            if depth == 0:
                return text[j + 1:k]
        k += 1
    raise SystemExit("方法 " + name + " 的大括号不配平")


def biggest_body(text: str, name: str) -> str:
    """同名重载里挑函数体最长的那一个（addBubble 有几个转发壳，body_of 只能抓到第一个）。"""
    best = ""
    start = 0
    while True:
        idx = text.find(name + "(", start)
        if idx < 0:
            break
        start = idx + len(name) + 1
        line_start = text.rfind("\n", 0, idx) + 1
        head = text[line_start:idx]
        if "new " in head or "=" in head or "." in head.strip() or "return" in head:
            continue
        i = idx + len(name)
        depth = 0
        while i < len(text):
            if text[i] == "(":
                depth += 1
            elif text[i] == ")":
                depth -= 1
                if depth == 0:
                    break
            i += 1
        j = text.find("{", i)
        if j < 0:
            continue
        d = 0
        k = j
        while k < len(text):
            if text[k] == "{":
                d += 1
            elif text[k] == "}":
                d -= 1
                if d == 0:
                    break
            k += 1
        b = text[j + 1:k]
        if len(b) > len(best):
            best = b
    return best

passed = 0
failed = 0


def check(tag, cond, okmsg, failmsg):
    global passed, failed
    if cond:
        passed += 1
        print("OK   " + tag + " " + okmsg)
    else:
        failed += 1
        print("FAIL " + tag + " " + failmsg)


raw = SRC.read_text(encoding="utf-8")
src = strip_comments(raw)
sel = strip_comments(SEL.read_text(encoding="utf-8")) if SEL.is_file() else ""
cb = strip_comments(CODEBOX.read_text(encoding="utf-8"))
ui = strip_comments(UI.read_text(encoding="utf-8"))

# ── A. SelTextView：可选中但不抢滚动 ──
check("A1", SEL.is_file() and "class SelTextView extends TextView" in sel
      and "setTextIsSelectable(true);" in sel,
      "SelTextView 继承 TextView 且默认可选中", "缺 SelTextView 或其可选中设置")
check("A2", "super.onTouchEvent(e)" in sel
      and "ACTION_DOWN" in sel and "ACTION_MOVE" in sel
      and "boolean disallow = false;" in sel and "requestDisallowInterceptTouchEvent(disallow)" in sel and "innerMode" in sel,
      "SelTextView 在 DOWN/MOVE 把拦截权还给父容器（滚动优先，长按选字仍可用）",
      "SelTextView 没把触摸拦截权还给父容器")
bubble = strip_comments(biggest_body(raw, "addBubble"))
check("A3", "new SelTextView(this)" in bubble
      and "b.setTextIsSelectable(true);" not in bubble,
      "气泡正文改用 SelTextView", "气泡正文仍用普通 selectable TextView")
check("A4", "new SelTextView(this)" in strip_comments(body_of(raw, "renderAssistantBody")),
      "带代码/多段正文的文本段也改用 SelTextView", "代码段正文仍抢滚动")
check("A5", cb.count("new SelTextView(") >= 2 and "setTextIsSelectable(true)" not in cb,
      "CodeBox（框内 + 全屏）两处改用 SelTextView", "CodeBox 仍有抢滚动的 selectable 文本")
check("A6", "public static TextView selectable(" in ui and "SelTextView" in ui
      and "Ui.selectable(" in src and "setTextIsSelectable(true)" not in src,
      "看图/读文件/思考正文/错误气泡/导入预览都走 Ui.selectable；LocalChatActivity 不再手设 selectable",
      "还有普通 selectable TextView 漏在滚动容器里")

# ── B. 图片晚到后重新贴底 ──
load = strip_comments(body_of(raw, "loadImageInto"))
check("B1", "boolean stickBottom" in load and "canScrollVertically(1)" in load
      and "<= 160" in load and "iv.setImageBitmap(done);" in load
      and load.index("boolean stickBottom") < load.index("iv.setImageBitmap(done)"),
      "塞图前先记「是否贴底」", "没在 setImageBitmap 前判断贴底")
check("B2", "if (stickBottom) scrollToBottomReliably();" in load
      and load.index("iv.setImageBitmap(done);") < load.index("if (stickBottom) scrollToBottomReliably();"),
      "图落位后再贴底一次（不贴底时不抢滚动）", "图落位后没补滚动")
rely = strip_comments(body_of(raw, "scrollToBottomReliably"))
check("B3", "postDelayed" in rely and "90" in rely and rely.count("!isFinishing()") >= 2,
      "scrollToBottomReliably 补一帧（90ms）并守住界面已销毁", "scrollToBottomReliably 只滚一次/不防已销毁")
check("B4", "if (done == null || isFinishing())" in load,
      "解码失败/界面销毁时直接隐藏，不误滚", "失败分支没兜住")

# ── C. 超长句限制在气泡里 ──
check("C1", "b.setMaxWidth(bubbleMax);" in bubble
      and "bubbleMax = (int) (getResources().getDisplayMetrics().widthPixels * 0.82f);" in bubble
      and "b.setHorizontallyScrolling(false);" in bubble
      and "BREAK_STRATEGY_HIGH_QUALITY" in bubble,
      "气泡最宽 82% 屏 + 关横向滚动 + 高质量折行：超长句（URL/无空格长串）在框内折行",
      "超长句约束不完整")
check("C2", "COLLAPSED_LINES = 12" in src and "COLLAPSE_CHARS = 600" in src
      and "shouldCollapse" in bubble and "展开全文" in bubble,
      "超长回复（>600 字）先折叠 12 行 + 展开全文，不会一条撑爆整屏", "长文折叠丢了")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
