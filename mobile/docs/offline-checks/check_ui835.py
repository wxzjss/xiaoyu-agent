# -*- coding: utf-8 -*-
"""
#835 哨兵：手机汇报气泡两件事（主人令）。

① 提示词收紧（LocalChatActivity.systemContext）：
   - 日常闲聊前提仍在：日常闲聊时每段 ≤15 字并拆多个气泡（只撒娇/问候/随口聊才这样）；
   - 干活/汇报/技术回答/回答主人提问时：**不要发一连串简短气泡**，整合成完整、连贯的一条消息说清楚；
   - reportCap 同步改为「用一条完整消息说清楚，别用 [[气泡]] 拆成一串短气泡」。
② 气泡逐条冒出的最短间隔（BubblePace.java 纯 Java 真跑 + LocalChatActivity 接线静态断言）：
   - 相邻新气泡露面至少隔 GAP_MS(420ms)；沉默够久后立刻出现（不拖沓）；同一拍连冒多个按间距排队；
   - renderLiveSeg 没到节拍先不建新气泡、bubbleHeld 标记押后；
   - tickTurn 的 curDrained / _drainedNow / replyDrained 都等 !cur.bubbleHeld（不许提前切段/收尾把押后的气泡甩掉）。
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent  # mobile/
APP = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = APP / "LocalChatActivity.java"
PACE = APP / "BubblePace.java"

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


def body_of(src, name):
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, src)
    if not m:
        return ""
    i = src.find("{", m.end())
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(src):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
        j += 1
    return src[i:]


def main():
    raw = SRC.read_text(encoding="utf-8")
    src = re.sub(r"/\*.*?\*/", "", raw, flags=re.S)
    src = re.sub(r"//[^\n]*", "", src)

    print("== 一、提示词收紧（日常闲聊 ≤15 字分气泡；工作/汇报/提问不许连串短气泡） ==")
    ok("systemContext 仍注入 bubbleCap 与 reportCap",
       "String bubbleCap" in src and "+ bubbleCap;" in src
       and "String reportCap" in src and "+ reportCap;" in src)
    ok("日常闲聊前提仍在：每段 ≤15 字且拆多个气泡",
       "日常闲聊时：每段话不超过 15 个字，而且要把话拆成多个气泡来发" in raw
       and "只有撒娇、问候、随口聊几句这种闲聊才这样" in raw)
    ok("工作/汇报/技术回答/回答提问：明确禁止一连串简短气泡",
       "干活/汇报/技术回答/回答主人的问题时：不受 15 字限制，但不要发一连串简短气泡——把内容整合成完整、连贯的一条消息说清楚" in raw)
    ok("汇报要求一条说全 + 禁止用 [[气泡]] 切一串短句刷屏",
       "汇报就把做了什么、结果怎么样、文件存哪了一条说全" in raw
       and "别用 [[气泡]] 把汇报切成一串小短句刷屏" in raw
       and "确实要分层时最多偶尔用一两次 [[气泡]]" in raw)
    ok("reportCap 同步：用一条完整消息说清、别拆一串短气泡",
       "用一条完整消息说清楚，别用 [[气泡]] 拆成一串短气泡" in raw)
    ok("旧的「工作/汇报分不分由你自己决定」口子已不存在",
       "分不分多个气泡由你自己决定" not in raw and "分不分气泡你自己决定" not in raw)

    print("== 二、BubblePace 纯 Java + 界面接线 ==")
    ok("BubblePace.java 存在、纯 Java 零 android 依赖",
       PACE.is_file() and "android." not in PACE.read_text(encoding="utf-8"))
    psrc = PACE.read_text(encoding="utf-8")
    ok("BubblePace：GAP_MS=420、canReveal/afterReveal/planDelays 口径在",
       "GAP_MS = 420L" in psrc and "public static boolean canReveal(long now, long nextRevealAt)" in psrc
       and "public static long afterReveal(long now)" in psrc
       and "public static long[] planDelays(long now, long nextRevealAt, int count)" in psrc)
    ok("Seg 有 nextBubbleRevealAt 与 bubbleHeld 字段",
       "long nextBubbleRevealAt;" in src and "boolean bubbleHeld;" in src)
    live = body_of(src, "renderLiveSeg")
    ok("renderLiveSeg：新气泡按 BubblePace 节拍 gate（没到节拍先不建并记 _held）",
       "BubblePace.canReveal(_now, cur.nextBubbleRevealAt)" in live
       and "_held = true; break;" in live
       and "BubblePace.afterReveal(_now)" in live
       and "cur.bubbleHeld = _held;" in live)
    ok("renderLiveSeg：节拍检查在 addBubble 之前（先判能不能露再建）",
       live.find("BubblePace.canReveal") >= 0
       and live.find("BubblePace.canReveal") < live.find('addBubble("assistant", " ")'))
    ok("renderLiveSeg：parts 为空时清 bubbleHeld",
       "cur.bubbleHeld = false;" in live)
    tt = body_of(src, "tickTurn")
    ok("tickTurn：切段 curDrained 等 !cur.bubbleHeld",
       "boolean curDrained = turn.shownReply >= cur.text.length() && !cur.bubbleHeld" in tt)
    ok("tickTurn：段末等待 _drainedNow 等 !cur.bubbleHeld",
       "boolean _drainedNow = turn.shownReply >= cur.text.length() && !cur.bubbleHeld" in tt)
    ok("tickTurn：收尾 replyDrained 等 !cur.bubbleHeld（押后的气泡落位才收尾）",
       "boolean replyDrained = turn.shownReply >= cur.text.length() && !cur.bubbleHeld;" in tt)

    print("== 三、真跑 BubblePace（javac + java） ==")
    java_home = os.environ.get("JAVA_HOME", r"D:/jdk21/jdk-21.0.12.1+1")
    javac = Path(java_home) / ("bin/javac.exe" if os.name == "nt" else "bin/javac")
    if not javac.is_file():
        javac = Path(java_home) / "bin/javac"
    java = javac.with_name("java.exe" if os.name == "nt" else "java")
    if not (javac.is_file() and java.is_file()):
        ok("能找到 javac/java", False, str(javac))
    else:
        tmp = Path(tempfile.mkdtemp(prefix="xy835-"))
        try:
            cls = tmp / "cls"
            cls.mkdir()
            t = tmp / "TestBubblePace.java"
            t.write_text(
                "import com.xiaoyu.agent.mobile.BubblePace;\n"
                "public class TestBubblePace {\n"
                "  static int fails = 0;\n"
                "  static void eq(String name, long got, long want) {\n"
                "    if (got != want) { fails++; System.out.println(\"FAIL \" + name + \" got=\" + got + \" want=\" + want); }\n"
                "  }\n"
                "  static void arrEq(String name, long[] got, long[] want) {\n"
                "    if (got.length != want.length) { fails++; System.out.println(\"FAIL \" + name + \" len\"); return; }\n"
                "    for (int i = 0; i < want.length; i++) eq(name + \"[\" + i + \"]\", got[i], want[i]);\n"
                "  }\n"
                "  public static void main(String[] a) {\n"
                "    eq(\"GAP\", BubblePace.GAP_MS, 420);\n"
                "    boolean c1 = BubblePace.canReveal(1000, 0);\n"
                "    if (!c1) { fails++; System.out.println(\"FAIL canReveal first\"); }\n"
                "    eq(\"afterReveal\", BubblePace.afterReveal(1000), 1420);\n"
                "    boolean c2 = BubblePace.canReveal(1419, 1420);\n"
                "    if (c2) { fails++; System.out.println(\"FAIL 1419 should be held\"); }\n"
                "    boolean c3 = BubblePace.canReveal(1420, 1420);\n"
                "    if (!c3) { fails++; System.out.println(\"FAIL 1420 should reveal\"); }\n"
                "    boolean c4 = BubblePace.canReveal(5000, 4600);\n"
                "    if (!c4) { fails++; System.out.println(\"FAIL quiet should reveal at once\"); }\n"
                "    arrEq(\"burst4\", BubblePace.planDelays(1000, 0, 4), new long[]{0, 420, 840, 1260});\n"
                "    arrEq(\"queued3\", BubblePace.planDelays(1000, 1600, 3), new long[]{600, 1020, 1440});\n"
                "    arrEq(\"quiet2\", BubblePace.planDelays(9000, 6000, 2), new long[]{0, 420});\n"
                "    eq(\"empty\", BubblePace.planDelays(1000, 0, 0).length, 0);\n"
                "    System.out.println(\"FAILS=\" + fails);\n"
                "    if (fails != 0) System.exit(1);\n"
                "  }\n"
                "}\n", encoding="utf-8")
            r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls), str(PACE), str(t)],
                               capture_output=True, text=True, errors="replace")
            ok("BubblePace.java 编译通过", r.returncode == 0, (r.stderr or "")[-400:])
            if r.returncode == 0:
                r2 = subprocess.run([str(java), "-cp", str(cls), "TestBubblePace"],
                                    capture_output=True, text=True, errors="replace")
                out = (r2.stdout or "") + (r2.stderr or "")
                ok("BubblePace 真跑：间隔 420ms / 沉默立刻 / 连冒排队 / 空计划 全过",
                   r2.returncode == 0 and "FAILS=0" in out, out[-400:])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
