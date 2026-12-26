# -*- coding: utf-8 -*-
"""
1.1.30 哨兵（纯 Python 静态断言，不需要真机/模拟器）：

  主人：「适配任意屏幕 = 按钮挤，要求按钮自适应调整」。
  手机版原先所有一排按钮都是 LinearLayout(HORIZONTAL)（Ui.row），窄屏 / 大字号 /
  按钮多时只能互相挤、文字截断或被顶出屏幕。

  ① 新增 ui/FlowRow.java：会换行的流式布局 ViewGroup
     - onMeasure 贪心分行：lineW > 0 且 lineW + 子宽 > avail → 换行；
     - 支持 weight（Ui.flex 空档、左标题）与 lineGravity 行内对齐；
     - 用 fChildW/fLineEnd 缓存 measure 结果，onLayout 直接复用（两次分行一致）。
  ② Ui.java 新增 flowRow(c) / flowRow(c, lineGravity) 工厂，默认 END 对齐。
  ③ LocalChatActivity：
     - 导入 FlowRow；对话框底栏 / 抽屉底栏 / 顶栏 modelBar / 头部 head /
       导入导出 io / 多选底栏 全部改用 Ui.flowRow（不再有 `LinearLayout buttons = Ui.row(this)`）；
     - FlowRow 数量 >= 14；
     - 输入行原有的 syncInputMargins 自适应保留（check_ui127 会再验）。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
UI = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/ui/Ui.java"
FLOW = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/ui/FlowRow.java"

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


src = strip_comments(SRC.read_text(encoding="utf-8"))
ui = strip_comments(UI.read_text(encoding="utf-8"))
flow = strip_comments(FLOW.read_text(encoding="utf-8")) if FLOW.exists() else ""

print("== 一、FlowRow 流式布局（按钮挤了自动换行） ==")
ok("ui/FlowRow.java 存在且继承 ViewGroup", flow.startswith("package com.xiaoyu.agent.mobile.ui;")
   and "class FlowRow extends ViewGroup" in flow, "FlowRow.java 缺失或没继承 ViewGroup")
ok("onMeasure 贪心分行：lineW > 0 && lineW + cw > avail → break",
   "if (lineW > 0 && lineW + cw > avail) break;" in flow,
   "没有按可用宽度分行（窄屏不会换行）")
ok("支持 MarginLayoutParams（LinearLayout.LayoutParams 直接可用，margin 生效）",
   "generateLayoutParams(LayoutParams p)" in flow
   and "new LinearLayout.LayoutParams((LinearLayout.LayoutParams) p)" in flow,
   "不接受 LinearLayout.LayoutParams，Ui.lp/Ui.lpMT 传不进去")
ok("支持 weight 项分配行内剩余宽度（Ui.flex 空档 / 等分按钮）",
   "float w = weightOf(ch);" in flow and "int share = (int) (rem * (w / tw));" in flow
   and "fChildW[k] = fChildW[k] + share;" in flow,
   "权重项不分配剩余宽度，Ui.flex 顶不住右边")
ok("onMeasure 缓存分行结果（fChildW/fLineStart/fLineEnd/fLineW/fLineH/fLineCount），onLayout 复用",
   all(x in flow for x in ("fChildW", "fLineStart", "fLineEnd", "fLineW", "fLineH", "fLineCount"))
   and "for (int li = 0; li < fLineCount; li++)" in flow,
   "onLayout 重新分行，可能和 measure 不一致")
ok("行内对齐受 lineGravity 控制（默认 END：按钮行靠右；START/CENTER_HORIZONTAL 可选）",
   "private int lineGravity = Gravity.END;" in flow
   and "public void setLineGravity(int g)" in flow
   and "if (lineGravity == Gravity.END) x += rem;" in flow,
   "对齐写死，左对齐的标题行会被推到右边")
ok("不依赖 AndroidX（只有 android.* 导入）",
   "import androidx" not in flow and "import android." in flow,
   "引了 AndroidX")

print()
print("== 二、Ui.flowRow 工厂 ==")
ok("Ui.flowRow(Context) 返回 FlowRow（默认 END 对齐）",
   "public static FlowRow flowRow(Context c) {" in ui
   and "return new FlowRow(c);" in ui, "没有 Ui.flowRow(c) 工厂")
ok("Ui.flowRow(Context, int lineGravity) 可指定对齐",
   "public static FlowRow flowRow(Context c, int lineGravity) {" in ui
   and "f.setLineGravity(lineGravity);" in ui, "没有带对齐参数的 flowRow")
ok("Ui.row 保留（气泡行、会话行等不该换行的地方没动）",
   "public static LinearLayout row(Context c) {" in ui and "setOrientation(LinearLayout.HORIZONTAL);" in ui,
   "Ui.row 被删或改了")

print()
print("== 三、LocalChatActivity 改用 FlowRow ==")
ok("导入 com.xiaoyu.agent.mobile.ui.FlowRow",
   "import com.xiaoyu.agent.mobile.ui.FlowRow;" in src, "没导入 FlowRow")
ok("对话框底栏不再用 `LinearLayout buttons = Ui.row(this)`",
   "LinearLayout buttons = Ui.row(this);" not in src,
   "还有对话框按钮行是固定横排（会挤）")
ok("对话框底栏 / 抽屉底栏/头部 / 多选底栏 / 导入导出行 ≥ 14 处 Ui.flowRow",
   src.count("Ui.flowRow(this") >= 14,
   "只换了 %d 处，按钮行没换全" % src.count("Ui.flowRow(this"))
ok("确认对话框（confirm）的按钮行 = FlowRow",
   "FlowRow buttons = Ui.flowRow(this);\n        buttons.setPadding(0, Ui.dp(this, 14), 0, 0);" in src,
   "confirm 按钮行仍是 Ui.row")
ok("重命名 / 会话模型 / 记忆 / 设置 / 人设 / 外观 / 草稿 等面板按钮行 = FlowRow",
   src.count("FlowRow buttons = Ui.flowRow(this);") >= 9,
   "面板按钮行只换了 %d 处" % src.count("FlowRow buttons = Ui.flowRow(this);"))
ok("顶栏 bar / modelBar 改用 FlowRow（窄屏 模型/思考 不再互相挤）",
   "FlowRow bar = Ui.flowRow(this, Gravity.START);" in src
   and "FlowRow modelBar = Ui.flowRow(this);" in src,
   "顶栏仍固定横排")
ok("抽屉 selectFooter / 底部 设置·连接电脑 行 = FlowRow",
   "FlowRow foot = Ui.flowRow(this);" in src
   and "FlowRow row = Ui.flowRow(this);\n        Button settings = compactButton(\"设置\");" in src,
   "抽屉底栏仍固定横排")
ok("modelBtn/thinkingBtn 的胶囊底色断言未破（仍 Ui.roundStroke(Ui.fieldSolid())",
   "modelBtn.setBackground(Ui.roundStroke(Ui.fieldSolid()" in src
   and "thinkingBtn.setBackground(Ui.roundStroke(Ui.fieldSolid()" in src,
   "check_ui117 G2/G3 会红")
ok("输入行 syncInputMargins 自适应保留（+ / 发送 宽度变化时同步输入框左右让位）",
   "syncInputMargins" in src
   and "plusBtn.addOnLayoutChangeListener(syncInputMargins);" in src
   and "sendBtn.addOnLayoutChangeListener(syncInputMargins);" in src,
   "输入行自适应丢了")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
