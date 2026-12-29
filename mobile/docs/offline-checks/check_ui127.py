# -*- coding: utf-8 -*-
"""
1.1.27 哨兵（2026-12-25）：
  · 输入框长高时 + / 发送 不再往上跑：输入行从 LinearLayout(weight) 换成 FrameLayout，
    三个孩子都 gravity=BOTTOM，按钮宽度变化时同步输入框左右让位
  · 短句气泡不再无故折行（「小鱼在呢！」）：tuneBubbleMinWidth 按实际文本兜底，
    挂 TextWatcher 让流式 setText 也重算；长句仍受 82% 屏宽约束
  · 手机工具循环轮数不限（原 24，主人：不要限制她）；靠空转保护刹车（20 圈且 10 分钟无进展）
  · 版本号 1.1.27 / versionCode 65
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
APP = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = APP / "LocalChatActivity.java"
LOOP = APP / "net/ToolLoop.java"
GRADLE = ROOT / "app/build.gradle"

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


def strip_comments(t):
    t = re.sub(r"/\*[\s\S]*?\*/", "", t)
    t = re.sub(r"(?m)^[ \t]*//[^\n]*", "", t)
    return t


def biggest_body(text, name):
    """同名重载里挑函数体最长的那一个（addBubble 有几个转发壳）。"""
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
        depth = 0
        k = j
        while k < len(text):
            if text[k] == "{":
                depth += 1
            elif text[k] == "}":
                depth -= 1
                if depth == 0:
                    break
            k += 1
        body = text[j:k + 1]
        if len(body) > len(best):
            best = body
    return best


def body_of(src, name):
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized|volatile)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, src)
    if not m:
        return ""
    i = src.find("{", m.end())
    if i < 0:
        return ""
    depth = 0
    for j in range(i, len(src)):
        c = src[j]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
    return src[i:]


raw = SRC.read_text(encoding="utf-8")
src = strip_comments(raw)
loop = strip_comments(LOOP.read_text(encoding="utf-8"))
gradle = strip_comments(GRADLE.read_text(encoding="utf-8"))

print("== 一、输入行：输入框变高时 + / 发送 贴底不动 ==")
# 输入行必须是 FrameLayout（LinearLayout + weight 那套会随输入框变高把按钮顶上去）
ok("输入行 bar2 改成 FrameLayout",
   "android.widget.FrameLayout bar2 = new android.widget.FrameLayout(this);" in src,
   "输入行还是 LinearLayout（按钮会随输入框长高上移）")
ok("不再有 bar2.setGravity(Gravity.BOTTOM) 那条老写法",
   "bar2.setGravity(Gravity.BOTTOM);" not in src,
   "老写法残留（LinearLayout 时代的补丁）")
ok("+ 按钮 gravity = BOTTOM|START",
   re.search(r"plusParams\s*=\s*new android\.widget\.FrameLayout\.LayoutParams\([\s\S]{0,140}"
             r"Gravity\.BOTTOM \| Gravity\.START", src) is not None,
   "加号没有贴底")
ok("发送按钮 gravity = BOTTOM|END",
   re.search(r"sbp\s*=\s*new android\.widget\.FrameLayout\.LayoutParams\([\s\S]{0,140}"
             r"Gravity\.BOTTOM \| Gravity\.END", src) is not None,
   "发送按钮没有贴底")
ok("输入框 MATCH_PARENT 宽 + gravity BOTTOM（不再 width=0 weight=1）",
   re.search(r"inputParams\s*=\s*new android\.widget\.FrameLayout\.LayoutParams\(\s*"
             r"ViewGroup\.LayoutParams\.MATCH_PARENT,\s*ViewGroup\.LayoutParams\.WRAP_CONTENT,\s*"
             r"Gravity\.BOTTOM\s*\)", src) is not None
   and "bar2.addView(input, new LinearLayout.LayoutParams(0," not in src,
   "输入框还挂在 weight 里")
ok("按钮宽度变化时同步输入框左右让位（syncInputMargins + addOnLayoutChangeListener）",
   "syncInputMargins" in src
   and "plusBtn.addOnLayoutChangeListener(syncInputMargins);" in src
   and "sendBtn.addOnLayoutChangeListener(syncInputMargins);" in src
   and "flp.leftMargin = lw;" in src and "flp.rightMargin = rw;" in src,
   "字号变大后按钮会压到输入框上")
ok("左右让位有兜底初值（54dp / 74dp）",
   "inputParams.leftMargin = Ui.dp(this, 54);" in src
   and "inputParams.rightMargin = Ui.dp(this, 74);" in src,
   "首帧没有让位，会和按钮重叠")

print()
print("== 二、短句气泡不再无故折行 ==")
bubble = strip_comments(biggest_body(raw, "addBubble"))
tune = strip_comments(body_of(raw, "tuneBubbleMinWidth"))
ok("addBubble 不再只兜「小鱼？」三个字",
   'b.setMinWidth(Math.round(b.getPaint().measureText("小鱼？")))' not in bubble,
   "老兜底还在，5 个字的短句照样被折")
ok("addBubble 调用 tuneBubbleMinWidth(b, bubbleMax)",
   "tuneBubbleMinWidth(b, bubbleMax);" in bubble, "气泡宽度没有按实际文本兜底")
ok("气泡挂了 TextWatcher（流式 setText 后重算宽度）",
   "addTextChangedListener" in bubble and "tuneBubbleMinWidth(b, bubbleMax);" in bubble,
   "流式输出时宽度不重算")
ok("tuneBubbleMinWidth：单行放得下就顶到整句宽 + 余量",
   "Layout.getDesiredWidth" in tune and "b.setMinWidth(Math.max(floor, want));" in tune,
   "没有按实际文本算宽度")
ok("tuneBubbleMinWidth：含硬换行 / 超宽时退回 3 字兜底",
   "plain.indexOf('\\n') >= 0" in tune and "w > maxWidth - Ui.dp(this, 2)" in tune,
   "长句会被 minWidth 撑爆")
ok("有代码块的分段文本也走同一套兜底",
   "tuneBubbleMinWidth(tv, maxW);" in strip_comments(body_of(raw, "renderAssistantBody")),
   "代码段旁边的文字还是老毛病")
ok("长句仍受 82% 屏宽约束（check_ui115 C1 的前提没被破坏）",
   "b.setMaxWidth(bubbleMax);" in bubble
   and "bubbleMax = (int) (getResources().getDisplayMetrics().widthPixels * 0.82f);" in bubble,
   "气泡上限丢了")

print()
print("== 三、工具循环不再「干一段时间就自己停」 ==")
m = re.search(r"MAX_ROUNDS\s*=\s*(\d+)", loop)
ok("ToolLoop.MAX_ROUNDS = 0（不限轮；主人：不要限制她）",
   m is not None and int(m.group(1)) == 0, "还有固定轮数上限")
ok("不限轮的循环条件写对了（MAX_ROUNDS <= 0 || round < MAX_ROUNDS）",
   "MAX_ROUNDS <= 0 || round < MAX_ROUNDS" in loop, "轮数闸没真正放开")
ok("空转自动停已整道删掉（1.1.47 主人实测没空转却被误刹）",
   "IDLE_ROUNDS" not in loop and "IDLE_MS" not in loop
   and "idleRounds" not in loop and "判断是空转" not in loop,
   "按圈数 + 时间猜空转的自动停又回来了")
ok("只读催动手还在（只提醒，不断活）",
   "READ_ONLY_NUDGE_ROUNDS" in loop and "readOnlyRounds" in loop,
   "只读催动手被连带删了")
ok("撞轮数上限时仍明确交代（capNote：已到上限 / 回「继续」）",
   "capNote" in loop and "已经到上限" in loop,
   "撞顶还是静默收尾，看着像自己停了")
ok("单请求超时还在（180 秒）",
   "setReadTimeout(180000)" in loop,
   "单请求超时拆没了")
ok("重复守卫三规则 + 单轮调用额度已整道拆除（1.1.111 反向守）",
   "rgCheckBefore" not in loop and "rgNoteResult" not in loop
   and re.search(r"MAX_CALLS\s*=\s*\d+", loop) is None,
   "判空转的拦截又回潮了")

print()
print("== 四、版本号 1.1.27 / versionCode 65 ==")
_vm = re.search(r"versionName\s+'([\d.]+)'", gradle)
_cm = re.search(r"versionCode\s+(\d+)", gradle)
ok("versionName >= 1.1.27 且 versionCode >= 65（语义断言，升版不用改）",
   bool(_vm) and bool(_cm)
   and tuple(int(i) for i in _vm.group(1).split(".")) >= (1, 1, 27) and int(_cm.group(1)) >= 65,
   "版本号没升")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
