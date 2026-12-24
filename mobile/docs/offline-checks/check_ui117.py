# -*- coding: utf-8 -*-
"""
1.1.18 哨兵：面板滑一下误关闭 / 浅色模式加号·模型名·思考强度胶囊底色改白。

主人原话：
  1) 「人设页，模型设置页等其他一些按钮打开后的页都有一个问题，手指在页面上滑动一下，
      该页面就会消失」
  2) 「在浅色背景模式下，把输入框左侧加号按钮的背景颜色改成和输入框的背景颜色一样白，
      还有会话页面的上方左侧的模型名以及上方右侧的思考强度按钮的背景颜色也改」
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC_DIR = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = SRC_DIR / "LocalChatActivity.java"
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
ui_raw = UI.read_text(encoding="utf-8")
ui = strip_comments(ui_raw)

# ── F. 面板滑一下不再误关闭 ──
bind = strip_comments(body_of(raw, "bindMaskTapToClose"))
check("F1", "getScaledTouchSlop()" in bind and "ACTION_DOWN" in bind
      and "ACTION_MOVE" in bind and "ACTION_UP" in bind
      and "!moved" in bind and "close.run()" in bind,
      "遮罩改成「按下→抬起位移不超过 touchSlop 才算点击」，滑动不再触发关闭",
      "bindMaskTapToClose 仍无位移判定（滑一下就会关）")

ov = strip_comments(body_of(raw, "showOverlay"))
check("F2", "bindMaskTapToClose(mask, this::closeOverlay)" in ov
      and "mask.setOnClickListener" not in ov
      and "card.setClickable(true)" in ov,
      "侧边栏遮罩改绑 tap-to-close，且面板本体 setClickable(true) 吃掉落在面板上的触摸",
      "侧边栏仍是 setOnClickListener / 面板未 clickable（触摸穿透）")

sh = strip_comments(body_of(raw, "showSheetLayer"))
check("F3", "bindMaskTapToClose(mask, this::closeSheet)" in sh
      and "mask.setOnClickListener" not in sh
      and "card.setClickable(true)" in sh,
      "临时面板（人设页、模型设置页等）遮罩改绑 tap-to-close，面板本体 clickable",
      "临时面板仍是 setOnClickListener / 面板未 clickable（滑一下即消失）")

# ── G. 浅色模式胶囊底色跟输入框一样白 ──
check("G1", "public static int fieldSolid()" in ui and "return dark ? chipSolid() : PANEL;" in ui,
      "Ui.fieldSolid()：浅色 = PANEL（与输入框同色白），深色保持 chipSolid()",
      "Ui 里没有 fieldSolid 或浅色没返回 PANEL")
build = strip_comments(body_of(raw, "buildUi"))
for tag, name, label in (("G2", "modelBtn", "顶栏左侧模型名"),
                         ("G3", "thinkingBtn", "顶栏右侧思考强度"),
                         ("G4", "plusBtn", "输入框左侧加号")):
    check(tag, (name + ".setBackground(Ui.roundStroke(Ui.fieldSolid()") in build,
          label + " 胶囊底色改用 Ui.fieldSolid()（浅色=输入框白）",
          label + " 仍用 chipSolid()（浅色下是淡灰蓝）")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
