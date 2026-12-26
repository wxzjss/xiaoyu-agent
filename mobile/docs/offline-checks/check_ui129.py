# -*- coding: utf-8 -*-
"""
1.1.29 哨兵：手机版四个界面问题的修法（只做纯 Python 静态断言，不需要真机/模拟器/编译）：

  ① 工具展开后点内容要两下才闭合
     buildToolRow：detail 仍是 Ui.selectable（SelTextView，textIsSelectable=true，
     第一次点只聚焦、走不到 OnClickListener）；改成给 detail 挂 OnTouchListener 自判 tap：
     DOWN 记位置/时刻，UP 时位移 ≤ touchSlop 且短于 longPressTimeout、且当前展开、
     且 !detail.hasSelection() → toggle 收起；返回 false 不消费（长按选字不受影响）；
     删掉 detail.setOnClickListener 防双触发；空处兜底 sc.setOnClickListener 仍在。

  ② 工作中切深浅色，本轮气泡全消失
     showLook 保存分支：wantDark != hadDark 且 activeTurn != null 时只存盘 + 置
     pendingRelaunch + Toast 提示并关面板，不当场 recreate（不会让 attachLiveTurn
     只接回最后一段）；pendingRelaunch 在 completeTurn / finalizeFailedTurn 收尾时
     被消费（endLiveTurn 之后才 recreate），空闲时仍立即 recreate。

  ③ 思考链流式时上滑看历史，再滑回底部不自动跟随
     字段 stickBottom；scroll 的 OnScrollChangeListener 按 bottomGap() ≤ 24dp 重算粘性，
     回底且 activeTurn 未取消就续 followBottom；tickTurn 用 stickBottom || isNearBottom()；
     followBottom 自摘分支清 stickBottom；scrollToBottomReliably / startTurn 重新置真。

  ④ 右下角「↓ 最新」跳底按钮
     scroll 外包 messageWrap（FrameLayout），jumpBottom 浮在 END|BOTTOM + 14dp 边距，
     page 仍只放 messageWrap（不再直接 addView(scroll)）；updateJumpBottom 按
     bottomGap() > max(180dp, scroll.getHeight()/3) 显隐；滚动监听 / render / followBottom 里调；
     点击：stickBottom=true + followBottom(activeTurn) + smoothScrollTo(0, list.getHeight()-scroll.getHeight()) + updateJumpBottom()。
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
    """取方法体（大括号配平）。text 应已剥注释。"""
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


def main():
    raw = SRC.read_text(encoding="utf-8")
    src = strip_comments(raw)

    if not src:
        print("FAIL 读不到 LocalChatActivity.java")
        sys.exit(1)

    # ── 一、工具详情：点内容一下即闭合 ──
    print("== 一、工具详情点内容一下即闭合（OnTouchListener 自判 tap） ==")
    row = body_of(src, "buildToolRow")
    # 【1.1.29 改·切会话卡顿】detail 改成空壳，首次展开才 setText(toolDetailText(rec))。
    # 仍用 Ui.selectable（长按选字不丢），"工具：/参数：/结果：" 文案断言在 check_ui124。
    ok("buildToolRow：detail 仍用 Ui.selectable（长按选字不丢），详情首展开才懒生成",
       'Ui.selectable(this, "", 12f, Ui.DIM, false)' in row
       and "detailFilled[0] = true;" in row
       and "detail.setText(toolDetailText(rec));" in row
       and 'if (open[0] && !detailFilled[0])' in row)
    ok("buildToolRow：detail 挂 OnTouchListener 自判 tap（DOWN 记位、UP 比 slop/长按时长/选中态）",
       "detail.setOnTouchListener(new View.OnTouchListener()" in row
       and "android.view.MotionEvent.ACTION_DOWN" in row
       and "android.view.MotionEvent.ACTION_UP" in row
       and "getScaledTouchSlop()" in row and "getLongPressTimeout()" in row
       and "open[0] && !detail.hasSelection()" in row
       and "dx <= tapSlop && dy <= tapSlop && held < tapLongPressMs" in row
       and "toggle.run();" in row,
       "detail 的 tap 判定不全")
    ok("buildToolRow：touch 监听返回 false 不消费事件（长按/滚动照旧）",
       "return false;" in row)
    ok("buildToolRow：detail 不再挂 OnClickListener（防双触发），只留 head + 空处兜底",
       "detail.setOnClickListener(v ->" not in row
       and "head.setOnClickListener(v -> toggle.run());" in row
       and "sc.setOnClickListener(v ->" in row)

    # ── 二、深浅色延迟到本轮结束再重建 ──
    print("== 二、回复途中切深浅色：pendingRelaunch 延迟重建 ==")
    ok("字段 pendingRelaunch 存在（默认 false）",
       "private boolean pendingRelaunch = false;" in src)
    look = body_of(src, "showLook")
    i_branch = look.find("if (wantDark != hadDark)")
    i_active = look.find("if (activeTurn != null)", i_branch if i_branch >= 0 else 0)
    i_pend = look.find("pendingRelaunch = true;")
    i_apply = look.find("Ui.applyTheme(wantDark);", i_branch if i_branch >= 0 else 0)
    i_rec = look.find("recreate();", i_branch if i_branch >= 0 else 0)
    ok("showLook：wantDark != hadDark 分支里，先判 activeTurn != null → 置 pendingRelaunch + 提示 + 关面板",
       i_branch >= 0 and i_active > i_branch and i_pend > i_active
       and "自动切换深浅色" in look and "closeSheet();" in look,
       "showLook 没有「在途回合时延迟重建」的分支")
    ok("showLook：延迟分支在 Ui.applyTheme/recreate 之前 return（不当场重建），空闲分支仍立即重建",
       i_pend > 0 and i_apply > i_pend and i_rec > i_apply
       and look.rfind("return;") > i_pend, "顺序不对：延迟分支可能仍会当场 recreate")
    ct = body_of(src, "completeTurn")
    i_ct_end = ct.find("endLiveTurn(turn);")
    i_ct_p = ct.find("if (pendingRelaunch)")
    i_ct_r = ct.find("recreate();", i_ct_p if i_ct_p >= 0 else 0)
    i_ct_f = ct.find("pendingRelaunch = false;", i_ct_p if i_ct_p >= 0 else 0)
    ok("completeTurn：收尾（endLiveTurn 之后）消费 pendingRelaunch → 清标记 + recreate + return",
       i_ct_end >= 0 and i_ct_p > i_ct_end and i_ct_f > i_ct_p and i_ct_r > i_ct_f
       and "return;" in ct[i_ct_r:i_ct_r + 80],
       "completeTurn 没消费 pendingRelaunch 或顺序不对")
    ft = body_of(src, "finalizeFailedTurn")
    i_ft_end = ft.find("endLiveTurn(turn);")
    i_ft_p = ft.find("if (pendingRelaunch)")
    i_ft_f = ft.find("pendingRelaunch = false;", i_ft_p if i_ft_p >= 0 else 0)
    i_ft_r = ft.find("recreate();", i_ft_p if i_ft_p >= 0 else 0)
    ok("finalizeFailedTurn：同样在 endLiveTurn 之后消费 pendingRelaunch（先 Toast 原因再重建）",
       i_ft_end >= 0 and i_ft_p > i_ft_end and i_ft_f > i_ft_p and i_ft_r > i_ft_f
       and "Toast.makeText" in ft[i_ft_p:i_ft_r] and "return;" in ft[i_ft_r:i_ft_r + 80],
       "finalizeFailedTurn 没消费 pendingRelaunch 或顺序不对")

    # ── 三、粘性贴底 ──
    print("== 三、stickBottom 粘性贴底（回到底部就继续跟随） ==")
    ok("字段 stickBottom 存在（默认 true）", "private boolean stickBottom = true;" in src)
    bu = body_of(src, "buildUi")
    ok("buildUi：scroll 挂 OnScrollChangeListener，按 bottomGap() ≤ 24dp 重算 stickBottom",
       "scroll.setOnScrollChangeListener(new View.OnScrollChangeListener()" in bu
       and "stickBottom = bottomGap() <= Ui.dp(LocalChatActivity.this, 24);" in bu,
       "缺滚动监听或粘性重算")
    ok("buildUi：回到底部且 activeTurn 未取消 → 续 followBottom + updateJumpBottom",
       "if (stickBottom && activeTurn != null && !activeTurn.cancelled) followBottom(activeTurn);" in bu
       and "updateJumpBottom();" in bu)
    tick = body_of(src, "tickTurn")
    ok("tickTurn：boolean atBottom = stickBottom || isNearBottom();",
       "boolean atBottom = stickBottom || isNearBottom();" in tick,
       "tickTurn 还没叠加 stickBottom")
    fb = body_of(src, "followBottom")
    i_self = fb.find("if (!wasNearBottom)")
    i_clear = fb.find("stickBottom = false;")
    i_next = fb.find("if (!isCurrentTurn(turn))", i_self if i_self >= 0 else 0)
    ok("followBottom：自摘分支里清 stickBottom = false（主人上滑后不抢滚动）",
       i_self >= 0 and i_clear > i_self and i_next > i_clear,
       "followBottom 自摘分支没清 stickBottom")
    ok("followBottom：旧高度判据仍在（1.1.16 约束没破）",
       "int oldH = Math.max(0, ob - ot);" in fb
       and "oldH - scroll.getHeight() - scroll.getScrollY() <= 120" in fb)
    ok("scrollToBottomReliably：程序回底时重新置 stickBottom = true",
       "stickBottom = true;" in body_of(src, "scrollToBottomReliably"))
    st = body_of(src, "startTurn")
    ok("startTurn：新一轮开始（render 之前）置 stickBottom = true",
       "stickBottom = true;" in st and st.find("stickBottom = true;") < st.find("render();"),
       "startTurn 没重置粘性贴底")

    # ── 四、右下角「↓ 最新」 ──
    print("== 四、右下角「↓ 最新」跳底按钮 ==")
    ok("字段 messageWrap / jumpBottom 存在",
       "private FrameLayout messageWrap;" in src and "private TextView jumpBottom;" in src)
    ok("buildUi：scroll 包进 messageWrap，page 只加 messageWrap（不再直接 page.addView(scroll）",
       "messageWrap = new FrameLayout(this);" in bu
       and "messageWrap.addView(scroll, new FrameLayout.LayoutParams(" in bu
       and "page.addView(messageWrap, new LinearLayout.LayoutParams(" in bu
       and "page.addView(scroll" not in bu,
       "messageWrap 结构不对")
    ok("buildUi：jumpBottom 样式（↓ 最新 / 13sp ACCENT 粗 / roundStroke 999 / 14,9 内边距 / elevation 4dp / minHeight 44dp / 初始 GONE）",
       'Ui.text(this, "↓ 最新", 13f, Ui.ACCENT, true)' in bu
       and "Ui.roundStroke(Ui.fieldSolid(), Ui.LINE, 999, this)" in bu
       and "jumpBottom.setPadding(Ui.dp(this, 14), Ui.dp(this, 9), Ui.dp(this, 14), Ui.dp(this, 9));" in bu
       and "jumpBottom.setElevation(Ui.dp(this, 4));" in bu
       and "jumpBottom.setMinHeight(Ui.dp(this, 44));" in bu
       and "jumpBottom.setVisibility(View.GONE);" in bu)
    ok("buildUi：jumpBottom 以 Gravity.END | Gravity.BOTTOM + 14dp 边距浮在 messageWrap 上",
       "Gravity.END | Gravity.BOTTOM" in bu and "jlp.setMargins(jm, 0, jm, jm);" in bu
       and "int jm = Ui.dp(this, 14);" in bu and "messageWrap.addView(jumpBottom, jlp);" in bu)
    ok("buildUi：page.addView(messageWrap, MATCH_PARENT, 0, weight 1f)",
       re.search(r"page\.addView\(messageWrap,\s*new LinearLayout\.LayoutParams\(\s*"
                 r"ViewGroup\.LayoutParams\.MATCH_PARENT,\s*0,\s*1f\)\)", bu) is not None)
    uj = body_of(src, "updateJumpBottom")
    ok("updateJumpBottom：gap > max(180dp, scroll.getHeight()/3) 才 VISIBLE，否则 GONE",
       "Ui.dp(this, 180)" in uj and "scroll.getHeight() / 3" in uj
       and "gap > Math.max(Ui.dp(this, 180), scroll.getHeight() / 3)" in uj
       and "View.VISIBLE" in uj and "View.GONE" in uj)
    jb = bu[bu.find("jumpBottom.setOnClickListener"):]
    jb = jb[:jb.find("});") + 3] if jb.find("});") >= 0 else ""
    ok("jumpBottom 点击：stickBottom=true + followBottom(activeTurn) + smoothScrollTo(0, list.getHeight()-scroll.getHeight()) + updateJumpBottom()",
       "jumpBottom.setOnClickListener(v -> {" in jb
       and "stickBottom = true;" in jb
       and "if (activeTurn != null) followBottom(activeTurn);" in jb
       and "scroll.smoothScrollTo(0, Math.max(0, list.getHeight() - scroll.getHeight()));" in jb
       and "updateJumpBottom();" in jb,
       "点击处理不全")
    sb = bu[bu.find("scroll.setOnScrollChangeListener"):]
    sb = sb[:sb.find("});") + 3] if sb.find("});") >= 0 else ""
    ok("滚动监听里调用 updateJumpBottom()（上滑露按钮、回底收起）",
       "updateJumpBottom();" in sb)
    # 【1.1.32】render() 落位收尾搬进 finishRender（增量/分帧渲染共用），断言跟着搬家
    ok("render 落位后 / followBottom 贴底后也刷新按钮显隐",
       "updateJumpBottom();" in body_of(src, "finishRender")
       and "finishRender(" in body_of(src, "render")
       and "updateJumpBottom();" in body_of(src, "followBottom"))

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
