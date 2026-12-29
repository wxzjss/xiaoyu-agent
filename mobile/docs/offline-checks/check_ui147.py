#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui147.py — 1.1.93 手机版三修：DevKit ecj 补 rt.jar / 长会话滚动按离底距离还原 / 流式增量 append

主人三条原话：
  ① 手机版小鱼：「DevKit 跑 ecj 时缺 JDK bootclasspath。android.jar 不全，得随工具链带一份
     真正的 JDK rt.jar 启动时用 -bootclasspath rt.jar:android.jar 或把 rt.jar 加进 -cp。
     不要用 -Xbootclasspath 硬拼 core-oj.jar（缺 ICU abort）。只读 ecj.jar 那步保留。
     编译失败时把完整 stderr 打出来，别只给 134。」
  ② 「会话内容多了后一卡一卡，甚至一下子跳到很久远以前的消息位置去」——ScrollMark 存
     裸像素 scrollY，1.1.80 窗口化后坐标平移失效即跳错位。
  ③ 「AI 发长消息时全发完才分气泡……能不能发消息前决定好、发的过程中直接分？」——
     流式实时分气泡代码其实已在（renderLiveSeg/splitLive，按 [[气泡]] 标记切），
     但每个 tick 对已吐前缀全文 ChatMd.render+setText，长文 O(n²)，这是卡的元凶。

本版口径：
  ① DevKit：ASSET_FILES 含 rt.jar、VER=2；runInProcess 给 ecj 的 DexClassLoader 路径
     拼 rt.jar；子进程兜底 -cp 拼 rt.jar 且只读那步保留（readOnlyJar 不动）；
     进程内崩栈存根 crashedProcHint 拼到子进程输出头；fail() 注释纠偏（faile 拼写、
     「不截尾」改准口径）；类头注释来源补 rt.jar。
  ② ScrollMark 改存 gap + renderedStart；rememberScroll() 统一记；
     finishRender 用离底距离还原；版本哨兵随版（1.1.93 / versionCode 127 时绿）。
  ③ renderLiveSeg：纯追加且无代码围栏时走 append（增量尾巴），否则整段 setText；
     占位「思考中…」排除在 append 外；bubbleShown 存原文注释钉死。

取证口径同 check_ui146：strip_comments + body_of。版本断言按当前版（升 1.1.93 后跑绿）。
升版前跑本哨兵只红版本两条属正常（与 check_ui128 同口径）。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
DK = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "self", "DevKit.java")
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
G = os.path.join(BASE, "..", "..", "app", "build.gradle")
raw_dk = io.open(DK, encoding="utf-8").read()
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

dk = strip_comments(raw_dk)
act = strip_comments(raw)

# ── ① DevKit rt.jar ──────────────────────────────────────────────
ok("ASSET_FILES 含 rt.jar", '"android.jar", "ecj.jar", "d8.jar", "rt.jar"' in dk)
ok("VER bump 到 2", 'private static final String VER = "2";' in dk)

rip = body_of(dk, "private static Proc runInProcess(")
ok("runInProcess 函数体取到", len(rip) > 800)
ok("runInProcess ecj 拼 rt.jar 路径", 'MAIN_CLASS_ECJ' in rip or '"org.eclipse.jdt.internal.compiler.batch.Main".equals(mainClass)' in rip)
ok("runInProcess loadPath 拼 File.pathSeparator", "loadPath = rt.getAbsolutePath() + File.pathSeparator" in rip)
ok("runInProcess 崩栈存根写 crashedProcHint", "crashedProcHint = \"[进程内跑 ecj/d8 时崩了" in rip)
ok("runInProcess 非崩路径清存根", "crashedProcHint = null;" in rip)

rj = body_of(dk, "public static Proc runJava(")
ok("runJava 函数体取到", len(rj) > 800)
ok("runJava 子进程 -cp 拼 rt.jar", "readOnlyJar(c, rt).getAbsolutePath() + File.pathSeparator" in rj)
ok("runJava 只读那步保留（readOnlyJar 仍调用）", "File roJar = readOnlyJar(c, jar);" in rj)
ok("runJava 兜底结果拼进程内栈", "prependCrashHint(p2);" in rj and "prependCrashHint(p);" in rj)

ph = body_of(dk, "private static void prependCrashHint(Proc p)")
ok("prependCrashHint 函数体取到", len(ph) > 120)
ok("prependCrashHint 拼到输出头并清存根", "p.out = crashedProcHint + " in ph and "crashedProcHint = null;" in ph)

ok("fail() 注释纠偏在（不截尾改准口径）", "1.1.92 纠偏" in raw_dk and "p.out 原样输出不额外砍" in raw_dk)
ok("类头注释补 rt.jar 来源", "rt.jar：JDK 17 的 java.base 等模块类经 d8" in raw_dk)
ok("配方说明补 rt.jar 提示", "ecj 自己运行要的 JDK 类由随工具链的 rt.jar 补" in raw_dk)

# rt.jar 文件本体：存在、含 classes.dex 与 89 个 .rsc
import zipfile
rt_path = os.path.join(BASE, "..", "..", "app", "src", "main", "assets", "devkit", "rt.jar")
rt_ok = False
try:
    z = zipfile.ZipFile(rt_path)
    names = z.namelist()
    rt_ok = ("classes.dex" in names and len([n for n in names if n.endswith(".rsc")]) == 89
             and z.getinfo("classes.dex").file_size > 1000000)
except Exception:
    rt_ok = False
ok("assets/devkit/rt.jar 本体在（含 classes.dex + 89 个 .rsc）", rt_ok)

# ── ② ScrollMark 离底距离 ────────────────────────────────────────
sm = body_of(act, "private static final class ScrollMark")
ok("ScrollMark 函数体取到", len(sm) > 200)
ok("ScrollMark 存 gap 不存裸像素 y", "final int gap;" in sm and "final int renderedStart;" in sm and "final int y;" not in sm)

rs = body_of(act, "private void rememberScroll()")
ok("rememberScroll 函数体取到", len(rs) > 150)
ok("rememberScroll 算离底距离并带 renderedStart", "list.getHeight() - scroll.getHeight() - scroll.getScrollY()" in rs
   and "new ScrollMark(gap, activeSession.messages.length(), renderedStart)" in rs)
ok("两处旧裸像素记法都改走 rememberScroll", "new ScrollMark(scroll.getScrollY()" not in act)
ok("rememberScroll 调用点 ≥2", act.count("rememberScroll();") >= 2)

fr = body_of(act, "private void finishRender(int jumpTo, String hitQuery)")
ok("finishRender 函数体取到", len(fr) > 800)
ok("finishRender 按离底距离还原", "list.getHeight() - scroll.getHeight() - rememberedGap" in fr)
ok("finishRender 校验 renderedStart 一致才还原", "mark.renderedStart == renderedStart" in fr)
ok("finishRender 条数变了仍作废跳底", "mark.messageCount == activeSession.messages.length()" in fr)

# ── ③ 流式增量 append ────────────────────────────────────────────
rl = body_of(act, "private boolean renderLiveSeg(Turn turn, Seg cur)")
ok("renderLiveSeg 函数体取到", len(rl) > 1500)
ok("renderLiveSeg 走 append 增量", ".append(ChatMd.render(_add))" in rl)
ok("renderLiveSeg 纯追加前缀判据在", "_plainPart.startsWith(_plainPrev)" in rl)
ok("renderLiveSeg 代码围栏排除在 append 外", "!ChatMd.hasCode(_plainPart)" in rl)
ok("renderLiveSeg 占位排除在 append 外", '!"思考中…".equals(_prevShown)' in rl and "!WAIT_TEXT.equals(_prevShown)" in rl)
ok("renderLiveSeg 非 append 路退回整段 setText", "cur.bubbles.get(i).setText(ChatMd.render(_plainPart))" in rl)
ok("renderLiveSeg bubbleShown 存原文注释钉死", "bubbleShown 存的 _prevShown 是上次的 part 原文" in raw)

gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.94", "versionName '1.1.105'" in gradle)
ok("versionCode 131", "versionCode 131" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
