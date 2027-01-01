# -*- coding: utf-8 -*-
"""
1.1.141 哨兵：手机版小鱼报的截屏彻底用不了 + 无障碍点击/读屏增强。

现场（手机版小鱼原话）：
  screen_capture auto/semi 每次必现「截屏建会话失败：Must register a callback before
  starting capture, to manage resources in response to MediaProjection states.」
  → Android 14+ 要求 getMediaProjection() 之后、createVirtualDisplay() 之前必须
    mediaProjection.registerCallback(callback, handler)。

守这些：
  A1 registerCallback 在 finishProjectionGranted 里出现在 createVirtualDisplay 之前；
  A2 关窗 closeCaptureWindow 有 unregisterCallback 再 stop；
  A3 clickNode 走 ACTION_CLICK 优先（clickableOf 沿父链），不成才退回手势点中心；
  A4 ui_click_text 改调 clickNode（不再直接 clickCenter）；
  A5 findByText 不再要求节点自身 isClickable；
  A6 ui_screen_text 每行带 bounds + clickable/scrollable + 类名；
  A7 ui_dump_tree 工具存在并输出层级树（bounds/text/desc/id）；
  A8 ui_type 支持 target（先点中再输，typeInto）；
  A9 提示词提及 ui_dump_tree 与 ui_type target。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC_DIR = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
ACT = SRC_DIR / "LocalChatActivity.java"
A11Y = SRC_DIR / "tools/XiaoyuAccessibilityService.java"
TOOLS = SRC_DIR / "tools/UiOpTools.java"

passed = 0
failed = 0


def check(tag, cond, desc):
    global passed, failed
    if cond:
        passed += 1
        print("OK   " + tag + " " + desc)
    else:
        failed += 1
        print("FAIL " + tag + " " + desc)


def strip_comments(t):
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    t = re.sub(r"//[^\n]*", "", t)
    return t


def body_of(text, name):
    m = re.search(r"(?m)^[ \t]*(?:private|public|protected|static|final|synchronized|abstract|native|[ \t])*"
                  r"[\w\.<>\[\],\?]+[ \t]+" + re.escape(name) + r"[ \t]*\(", text)
    if not m:
        raise SystemExit("找不到方法 " + name)
    i = text.index("(", m.end() - 1)
    depth = 0
    while i < len(text):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                break
        i += 1
    j = text.index("{", i)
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
    raise SystemExit("大括号不配平 " + name)


raw_act = ACT.read_text(encoding="utf-8")
raw_a11y = A11Y.read_text(encoding="utf-8")
raw_tools = TOOLS.read_text(encoding="utf-8")
src_act = strip_comments(raw_act)
src_a11y = strip_comments(raw_a11y)
src_tools = strip_comments(raw_tools)

# ── A1 截屏：registerCallback 必须在 createVirtualDisplay 之前 ──
fp = strip_comments(body_of(raw_act, "finishProjectionGranted"))
i_reg = fp.find("registerCallback(")
i_cre = fp.find("createVirtualDisplay(")
check("A1", i_reg >= 0 and i_cre >= 0 and i_reg < i_cre,
      "finishProjectionGranted 里 registerCallback 在 createVirtualDisplay 之前（Android 14 强制顺序）")

# ── A2 关窗 unregisterCallback ──
cw = strip_comments(body_of(raw_act, "closeCaptureWindow"))
i_un = cw.find("unregisterCallback(")
i_stop = cw.find("projection.stop()")
check("A2", i_un >= 0 and i_un < i_stop,
      "closeCaptureWindow 先 unregisterCallback 再 stop()")

# ── A3 clickNode：ACTION_CLICK 优先 + clickableOf 沿父链 ──
cn = strip_comments(body_of(raw_a11y, "clickNode"))
i_act = cn.find("performAction(AccessibilityNodeInfo.ACTION_CLICK)")
i_center = cn.find("clickCenter(")
check("A3", i_act >= 0 and i_center > i_act and "clickableOf(" in cn,
      "clickNode 优先 ACTION_CLICK（沿父链找可点容器），不成才退回手势点中心")

co = strip_comments(body_of(raw_a11y, "clickableOf"))
check("A3b", "isClickable()" in co and "getParent()" in co and "depth <" in co,
      "clickableOf 沿父链逐层找 isClickable（有深度上限）")

# ── A4 ui_click_text 改调 clickNode ──
ut = strip_comments(raw_tools)
check("A4", "s.clickNode(n)" in ut and "s.clickCenter(n)" not in ut,
      "ui_click_text 走 clickNode（不再无条件坐标代点）")

# ── A5 findByText 不再要求节点自身 isClickable ──
fb = strip_comments(body_of(raw_a11y, "findByText"))
check("A5", "if (hitExact) return n;" in fb and "n.isClickable() && (hitExact" not in fb,
      "findByText 不要求节点自身 isClickable（微信文字节点不可点也能找到）")

# ── A6 screenText 输出 bounds/clickable/scrollable/类名 ──
st = strip_comments(body_of(raw_a11y, "screenText"))
check("A6", "bounds=[" in st and "clickable=" in st and "scrollable=" in st
      and "simpleClass(n)" in st,
      "ui_screen_text 每行带 bounds + clickable/scrollable + 类名")

# ── A7 ui_dump_tree ──
dt = strip_comments(body_of(raw_a11y, "dumpTree"))
check("A7", "getViewIdResourceName()" in dt and "bounds=[" in dt and 'text=\\"' in dt
      and 'desc=\\"' in dt and "clickable=" in dt and "scrollable=" in dt
      and "depth + 1" in dt,
      "dumpTree 输出层级树（缩进+bounds+text/desc/id+clickable/scrollable）")
check("A7b", '"ui_dump_tree"' in src_tools and "s.dumpTree(" in src_tools
      and "ui_screen_text 读整屏控件文字" in src_act,
      "ui_dump_tree 工具已注册 + 提示词提及")

# ── A8 ui_type target ──
check("A8", '"target", ToolRegistry.str(' in ut and "s.typeInto(" in ut,
      "ui_type 支持 target 参数并路由到 typeInto")
ti = strip_comments(body_of(raw_a11y, "typeInto"))
i_click = ti.find("clickNode(t)")
i_sleep = ti.find("Thread.sleep(")
i_type = ti.find("typeText(")
check("A8b", i_click >= 0 and i_sleep > i_click and i_type > i_sleep,
      "typeInto：先点中目标 → 等焦点(350ms) → 再 typeText")
check("A9", "ui_dump_tree" in raw_act and "传 target 就先点中那个控件再输" in raw_act,
      "提示词教了 ui_dump_tree 与 ui_type target")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
