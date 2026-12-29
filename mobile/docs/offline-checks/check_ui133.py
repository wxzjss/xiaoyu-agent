# -*- coding: utf-8 -*-
"""
1.1.32 哨兵（纯 Python 静态断言，不需要真机/模拟器）：

  主人：
    ①「点左上角 ≡ 开侧边栏、点 + 开面板没有动画 —— 所有点击后展开新界面的按钮都要展开过程动画」
    ②「输入内容点发送卡顿一下才显示」
    ③「做过 Agent 任务的会话点开会卡一小顿，能否根治」
    ④ 截图：手机端 DevKit 的 ecj 编译器一启动就 SIGABRT(exit=134)，要根治这类问题

  ① 动画：showOverlay / showSheetLayer 挂 animateLayerIn（左滑入 / 底部升起 / 居中放大），
     closeOverlay / closeSheet 走 animateLayerOut（反向 + 动画完再摘）；看图/预览层 animateViewerIn。
  ② 发送增量渲染：render() 里 appendOnly 分支只画最后一条（renderOneMessage），不再整列重建。
  ③ 会话打开分帧渲染：超过 RENDER_CHUNK_MIN 条走 renderChunk 每帧 RENDER_CHUNK 条，
     renderGen 代际作废旧分帧，finishRender 落位；completeTurn 等尾气泡走 pendingTailTurn。
  ④ DevKit：runJava 先走进程内 runInProcess（DexClassLoader 装 dex、ecj 调 Main.compile、d8 调 main、
     System.out/err 重定向），载不进来才退回 dalvikvm/app_process 兜底。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
ACT = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
DEVKIT = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile/self/DevKit.java"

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


def body_of(raw, sig):
    i = raw.find(sig)
    if i < 0:
        return ""
    j = raw.find("{", i)
    if j < 0:
        return ""
    depth = 0
    k = j
    n = len(raw)
    while k < n:
        c = raw[k]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                return raw[j:k + 1]
        k += 1
    return ""


raw = ACT.read_text(encoding="utf-8")
src = strip_comments(raw)
dk = strip_comments(DEVKIT.read_text(encoding="utf-8"))

print("== 一、弹层展开/收起动画（侧边栏 / 底部 sheet / 居中卡片 / 看图预览） ==")
show_ov = body_of(src, "private void showOverlay(")
ok("侧边栏打开挂 animateLayerIn（side=true）",
   "animateLayerIn(card, mask, bottom, true);" in show_ov,
   "showOverlay 还是直接出现，没有动画")
show_sh = body_of(src, "private void showSheetLayer(")
ok("临时面板（加号/设置/人设…）打开挂 animateLayerIn 并记 sheetBottom",
   "animateLayerIn(card, mask, bottom, false);" in show_sh and "sheetBottom = bottom;" in show_sh,
   "showSheetLayer 没有展开动画")
anim_in = body_of(src, "private void animateLayerIn(")
ok("animateLayerIn 三种形态齐全：侧滑 translationX / 底部 translationY / 居中 alpha+scale",
   "card.setTranslationX(from);" in anim_in and "card.animate().translationX(0f)" in anim_in
   and "card.setTranslationY(getResources().getDisplayMetrics().heightPixels);" in anim_in
   and "card.animate().translationY(0f)" in anim_in
   and "card.setScaleX(0.92f);" in anim_in and "card.animate().alpha(1f).scaleX(1f).scaleY(1f)" in anim_in,
   "展开动画缺形态")
ok("遮罩淡入（alpha 0 → 1）",
   "mask.setAlpha(0f);" in anim_in and "mask.animate().alpha(1f)" in anim_in,
   "遮罩没有淡入")
anim_out = body_of(src, "private void animateLayerOut(")
ok("animateLayerOut：反向位移 + withEndAction 里 removeLayerSafely（动画完再摘）",
   "withEndAction(" in anim_out and "removeLayerSafely(layer);" in anim_out
   and "a.translationX(to);" in anim_out and "a.translationY(" in anim_out
   and "a.alpha(0f).scaleX(0.94f)" in anim_out,
   "收起没有反向动画")
ok("closeSheet 走 animateLayerOut（不再直接 removeView 闪没）",
   "animateLayerOut(old, card, mask, sheetBottom, false);" in body_of(src, "private void closeSheet("),
   "closeSheet 还是直接摘")
ok("closeOverlay 走 animateLayerOut（侧边栏向左滑出）",
   "animateLayerOut(old, card, mask, false, true);" in body_of(src, "private void closeOverlay("),
   "closeOverlay 还是直接摘")
ok("看图 / 文本预览 / SVG 预览 3 处都 animateViewerIn（淡入）",
   src.count("animateViewerIn(layer);") == 3 and "private void animateViewerIn(View layer)" in src,
   "viewer 只有 %d 处淡入" % src.count("animateViewerIn(layer);"))

print()
print("== 二、发送增量渲染（点发送不再卡一下） ==")
rend = body_of(src, "private void render()")
ok("render() 有 appendOnly 判定：同会话 + 只多最后一条 + 无搜索跳转 + 无未完成分帧",
   "boolean appendOnly = !renderForceFull && jumpTo < 0 && renderedSessionId != null" in rend
   and "renderedSessionId.equals(activeSession.id)" in rend
   and "renderedCount > 0 && renderedCount == msgs.length() - 1" in rend
   and "&& list.getChildCount() > 0 && !renderChunkPending;" in rend,
   "没有增量渲染判定")
ok("appendOnly 分支只画最后一条（renderOneMessage(msgs.length() - 1, -1, \"\")）",
   'renderOneMessage(msgs.length() - 1, -1, "");' in rend and "renderedCount = msgs.length();" in rend,
   "增量分支没只画一条")
ok("renderOneMessage 承载原来逐条渲染循环体（parts 分支等都在）",
   "private void renderOneMessage(int i, int jumpTo, String hitQuery)" in src
   and 'm.optJSONArray("parts")' in body_of(src, "private void renderOneMessage(")
   and "renderPartsMessage(parts, i, hit, imgNames, fileArr)" in body_of(src, "private void renderOneMessage("),
   "逐条渲染搬家不完整")
ok("渲染记账字段齐全（renderedSessionId/renderedCount/renderGen/renderChunkPending）",
   all(x in src for x in ("private String renderedSessionId;", "private int renderedCount = -1;",
                          "private int renderGen = 0;", "private boolean renderChunkPending = false;")),
   "缺渲染记账字段")
ok("startTurn 仍是先 render() 再挂占位气泡（原顺序约束没破；1.1.98 起初值留空，等待走独立行）",
   body_of(src, "private void startTurn(").find("render();") >= 0
   and body_of(src, "private void startTurn(").find('turn.bubble = addBubble("assistant", WAIT_TEXT);')
   > body_of(src, "private void startTurn(").find("render();"))

print()
print("== 三、会话打开分帧渲染（做过 Agent 任务的会话不再卡一小顿） ==")
# 【1.1.80 改·窗口化】长会话首屏从 winStart 起分帧（短长会话 winStart=0 退回原样），断言跟到新口径
ok("超过 RENDER_CHUNK_MIN 条走 renderChunk（每帧 RENDER_CHUNK 条）",
   "private static final int RENDER_CHUNK_MIN = 24;" in src
   and "private static final int RENDER_CHUNK = 8;" in src
   and "if (msgs.length() > RENDER_CHUNK_MIN) {" in rend
   and "renderChunk(gen, msgs, winStart, Math.min(winStart + RENDER_CHUNK, msgs.length()), jumpTo, hitQuery);" in rend,
   "没有分帧渲染分支")
rc = body_of(src, "private void renderChunk(")
ok("renderChunk 每帧画一段、postOnAnimation 排下一帧、代际作废",
   "if (gen != renderGen) return;" in rc and "list.postOnAnimation(" in rc
   and "renderChunk(gen, msgs, end, Math.min(end + RENDER_CHUNK, msgs.length()), jumpTo, hitQuery);" in rc
   and "renderedCount = end;" in rc,
   "分帧调度不对")
ok("最后一帧 renderChunkPending=false 后 finishRender 落位（标题/滚动/↓最新）",
   "renderChunkPending = false;" in rc and "finishRender(jumpTo, hitQuery);" in rc
   and "updateHeader();" in body_of(src, "private void finishRender(")
   and "updateJumpBottom();" in body_of(src, "private void finishRender("),
   "分帧收尾没落位")
ok("completeTurn 分帧未画完时把尾气泡延后（pendingTailTurn / settlePendingTail）",
   "if (renderChunkPending) {" in body_of(src, "private void completeTurn(")
   and "pendingTailTurn = turn;" in body_of(src, "private void completeTurn(")
   and "private void settlePendingTail()" in src
   and "t.bubble = renderTailBubble;" in body_of(src, "private void settlePendingTail("),
   "分帧时 completeTurn 的 turn.bubble 会拿到空值")

print()
print("== 四、DevKit：ecj/d8 改进程内跑，根治 dalvikvm 启动 SIGABRT ==")
run_java = body_of(dk, "public static Proc runJava(")
ok("runJava 先走 runInProcess，载不进来才退回 dalvikvm",
   "Proc inProc = runInProcess(c, jar, mainClass, args, timeoutMs);" in run_java
   and "if (inProc != null) return inProc;" in run_java
   and "/system/bin/dalvikvm" in dk,
   "没有进程内优先 / 兜底被删")
rip = body_of(dk, "private static Proc runInProcess(")
ok("runInProcess 用 DexClassLoader 装 jar 里的 classes.dex（不依赖外部 dalvikvm 进程）",
   "dalvik.system.DexClassLoader" in rip
   and "jar.getAbsolutePath(), opt.getAbsolutePath(), null, DevKit.class.getClassLoader()" in rip
   and "cl.loadClass(mainClass)" in rip,
   "没有进程内加载")
ok("ecj 走 Main(pw, pw, false, ...) + compile(argv)，不让它 System.exit",
   "Boolean.FALSE" in rip and 'cls.getMethod("compile", String[].class)' in rip
   and 'cls.getMethod("compile", String[].class).invoke(main, (Object) argv)' in rip,
   "ecj 反射调用不对")
ok("d8 走 D8.main(argv)（build-tools 的 d8.jar 里没有 System.exit 调用）",
   'cls.getMethod("main", String[].class).invoke(null, (Object) argv);' in rip,
   "d8 反射调用不对")
ok("输出重定向到内存缓冲（System.setOut/setErr），超时由线程 join 控制",
   "System.setOut(ps);" in rip and "System.setErr(ps);" in rip
   and "worker.join(Math.max(5000, timeoutMs));" in rip
   and "boolean timedOut = worker.isAlive();" in rip,
   "输出/超时没接管")
ok("进程内一调就抛链接/反射异常时返回 null 交 dalvikvm 兜底（不判死刑）",
   "if (crashed[0] && !timedOut) {" in rip and "return null;" in rip,
   "没有兜底出口")
ok("DevKit 仍不用 Runtime.getRuntime（check_ui118 约束）",
   "Runtime.getRuntime" not in dk, "引了 Runtime.getRuntime")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
