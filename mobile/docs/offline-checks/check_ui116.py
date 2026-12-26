# -*- coding: utf-8 -*-
"""
1.1.16 哨兵：会话人设面板留白 / 回复中加号与侧边栏可点 / 全局模型设置分页 /
发消息滚回旧位置 / 双指缩放抖动。

主人原话：
  1) 「会话界面的加号里的人设页里的输入框下面有那么大一块未填充区域？」
  2) 「它在发消息过程中，为什么我点不动加号，也点不动左上角侧边栏按钮？」
  3) 「为什么会话里打开模型设置界面，切换生图模型，设置页里的模型设置打开后也是
      显示的生图模型页？」
  4) 「我发送消息，上下文会滚到以前消息位置？」
  5) 「双指放大缩小图片时，图片会剧烈抖动」
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC_DIR = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = SRC_DIR / "LocalChatActivity.java"
ZOOM = SRC_DIR / "ZoomImageView.java"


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
zoom = strip_comments(ZOOM.read_text(encoding="utf-8")) if ZOOM.is_file() else ""

# ── A. 人设面板：框按内容收，不再留一大块空 ──
persona = strip_comments(body_of(raw, "showPersonaSheet"))
global_p = strip_comments(body_of(raw, "showGlobalPersonaSheet"))
for tag, body, name in (("A1", persona, "会话人设"), ("A2", global_p, "设置页全局人设")):
    check(tag, "AT_MOST" in body and "WRAP_CONTENT" in body
          and "ViewGroup.LayoutParams.WRAP_CONTENT, maxH);" not in body
          and "box.setBackgroundColor(Ui.BG);" not in body,
          name + "框用 WRAP_CONTENT + onMeasure 上限 42% 屏高（内容少时不留空）",
          name + "框仍是写死 42% 高度/带深色底")

# ── B. 回复中加号 / 侧边栏可点 ──
busy = strip_comments(body_of(raw, "setBusy"))
check("B1", "drawerBtn.setEnabled(true);" in busy and "drawerBtn.setEnabled(!busy)" not in busy,
      "setBusy 不再禁用侧边栏按钮", "侧边栏按钮仍被 busy 禁用")
plus = strip_comments(body_of(raw, "openPlusSheet"))
check("B2", "activeTurn != null" not in plus,
      "openPlusSheet 回复中照常打开面板（不再整颗加号 toast 返回）",
      "openPlusSheet 仍在 activeTurn 时早退")
pick = strip_comments(body_of(raw, "pickImage"))
shot = strip_comments(body_of(raw, "takePhoto"))
check("B3", "activeTurn != null" in pick and "activeTurn != null" in shot
      and "等这一轮说完再操作" in pick and "等这一轮说完再操作" in shot,
      "相册/拍照在回复中给明确提示（不会破坏在途气泡）", "相册/拍照没拦在途回合")
sel = strip_comments(body_of(raw, "selectSession"))
check("B4", "session != activeSession && activeTurn != null" in sel
      and "等这一轮说完再切会话" in sel,
      "回复中切会话被拦住并提示（不丢在途回复）", "selectSession 未拦在途切会话")
check("B5", "session != activeSession && activeTurn != null" in src
      and src.count("等这一轮说完再切会话") >= 2,
      "侧边栏会话行点击同样拦截并留在抽屉里", "会话行点击未拦在途切换")
msm = strip_comments(body_of(raw, "showSessionModel"))
mst = strip_comments(body_of(raw, "showSessionThinking"))
check("B6", "等这一轮说完再操作" in msm and "等这一轮说完再操作" in mst,
      "顶栏模型/思考设置在回复中给提示而非静默无反应", "模型/思考设置仍静默 return")

# ── C. 设置 → 模型设置是全局默认，默认打开语言模型页 ──
settings = strip_comments(body_of(raw, "showSettings"))
check("C1", "final boolean[] showImg = {false};" in settings
      and "final boolean[] showImg = {isImageSession(activeSession)};" not in settings,
      "设置页模型设置固定从「语言模型」页打开，不跟随当前会话类型",
      "设置页模型设置仍按会话类型选初始分页")

# ── D. 发送消息不再滚回旧位置 ──
check("D1", "private boolean isNearBottom()" in src and "private int bottomGap()" in src
      and "bottomGap() <= 120" in src,
      "新增 bottomGap/isNearBottom（120px 容差）", "缺少带容差的贴底判断")
tick = strip_comments(body_of(raw, "tickTurn"))
check("D2", "boolean atBottom = isNearBottom();" in tick
      or "boolean atBottom = stickBottom || isNearBottom();" in tick,
      "吐字循环用容差判贴底（1.1.29 起叠加 stickBottom 粘性标记），不会因一帧长高误判离开底部",
      "tickTurn 仍是严格 canScrollVertically")
follow = strip_comments(body_of(raw, "followBottom"))
check("D3", "int oldH = Math.max(0, ob - ot);" in follow
      and "oldH - scroll.getHeight() - scroll.getScrollY() <= 120" in follow
      and "list.getHeight() - scroll.getHeight() - scroll.getScrollY() > 120" not in follow,
      "followBottom 用长高前的旧高度判断主人是否离开底部（长高 >120px 不再自摘监听）",
      "followBottom 仍拿新高度判离开，长回复会中途停止跟随")
ct = strip_comments(body_of(raw, "completeTurn"))
fit = strip_comments(body_of(raw, "finishImageTurn"))
check("D4", "scrollToBottomNext = true;" in ct and ct.count("scrollToBottomNext = true;") >= 1
      and "scrollToBottomNext = true;" in fit,
      "出图收尾重画前强制滚到底（不读 scrollMemory 旧坐标）", "出图重画仍可能回到旧滚动位置")
bubble = strip_comments(raw)
check("D5", "offsetInList(box) - Ui.dp(this, 60)" in src
      and "box.getTop() - Ui.dp(this, 60)" not in src,
      "折叠「收起」改用 offsetInList（不再用局部坐标把画面拽回列表顶部）",
      "折叠收起仍用 box.getTop() 局部坐标")

# ── E. 双指缩放不抖 ──
check("E1", "e2.getPointerCount() > 1" in zoom and "activePointers > 1" in zoom
      and "scaling" in zoom,
      "双指捏合期间屏蔽 onScroll 拖动（不再与 onScale 同帧互抢）", "捏合期间仍会触发拖动")
check("E2", "setScaleType(ScaleType.MATRIX)" in zoom
      and "setImageMatrix(matrix)" in zoom
      and "setScaleX(" not in zoom and "setScaleY(" not in zoom
      and "setTranslationX(" not in zoom and "setTranslationY(" not in zoom,
      "改用 ImageView 原生图像矩阵（MATRIX + setImageMatrix），View 本身不再变形（触摸坐标不再被反变换）",
      "仍在用 View 的 scaleX/translation 做缩放，触摸坐标会被反变换导致抖动")
check("E3", "matrix.postScale(k, k, d.getFocusX(), d.getFocusY())" in zoom
      and "matrix.postTranslate(dx, dy)" in zoom and "fixBounds()" in zoom,
      "onScale 以捏合焦点为不动点 postScale，拖动走 postTranslate 并由 fixBounds 夹在视口内",
      "缩放焦点/边界约束不完整")
check("E4", "onScaleBegin" in zoom and "onScaleEnd" in zoom
      and "Float.isFinite(factor)" in zoom and "ACTION_POINTER_DOWN" in zoom
      and "onDown(MotionEvent e)" in zoom,
      "缩放开始/结束、多指计数、onDown 都有状态跟踪，非法 scaleFactor 被忽略", "缩放状态跟踪不完整")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
