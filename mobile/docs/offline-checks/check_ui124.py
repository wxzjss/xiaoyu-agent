# -*- coding: utf-8 -*-
"""
1.1.24 哨兵：
  · 工具灰字点击展开（onToolDetail / Seg.tools / syncToolLines / buildToolRow / 历史重放）
  · 敷衍闸（ReplyGate + shouldRetryFiller + 重问一次）
  · 流式实时分气泡（BubbleSplit.splitLive + renderLiveSeg）
  · 按段渲染（Seg / Turn.segs / uiSeg / 每段各自思考框与工具区 / parts 存档与重放）
  · 带图消息正文不再露出「[图片]」占位符

真跑部分：javac 编译 ReplyGate.java + BubbleSplit.java + 临时测试类，
  真跑敷衍判定、点名判定、纠正提示、splitLive / stripForStream 半截标记用例。
静态部分：LocalChatActivity / ToolLoop 的关键接线。
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
APP = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = APP / "LocalChatActivity.java"
SPLIT = APP / "BubbleSplit.java"
GATE = APP / "ReplyGate.java"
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
    loop_raw = LOOP.read_text(encoding="utf-8")
    loop_src = re.sub(r"/\*.*?\*/", "", loop_raw, flags=re.S)
    loop_src = re.sub(r"//[^\n]*", "", loop_src)

    print("== 一、工具灰字可点击展开（#366） ==")
    ok("ToolLoop.Listener 有 onToolDetail 默认回调（默认转调 onToolResult）",
       "default void onToolDetail(String name, String summary, String args, String result)" in loop_src
       and "onToolDetail(name, summarize(name, rawArgs), rawArgs, result)" in body_of(loop_src, "run"))
    ok("ToolLoop 有 onRoundStart / onRoundDone / currentRound",
       "default void onRoundStart(int round)" in loop_src
       and "listener.onRoundStart(round);" in body_of(loop_src, "run")
       and "listener.onRoundDone(round);" in body_of(loop_src, "run")
       and "public int currentRound()" in loop_src)
    ok("Seg 有 tools（并发安全）与 toolPending",
       "final List<JSONObject> tools = new java.util.concurrent.CopyOnWriteArrayList<>();" in src
       and "volatile String toolPending" in src)
    run_turn = body_of(src, "runTurn")
    ok("runTurn 的 onToolDetail 把 {name,summary,args,result} 存进 seg.tools",
       "onToolDetail(String name, String summary, String args, String result)" in run_turn
       and "seg.tools.add(" in run_turn and '"name"' in run_turn and '"args"' in run_turn
       and '"result"' in run_turn)
    ok("runTurn 的 onRoundStart 从第二圈起开新段",
       "onRoundStart(int round)" in run_turn and "if (round > 0) turn.beginSeg();" in run_turn)
    sync = body_of(src, "syncToolLines")
    ok("syncToolLines：按段把新工具追加成可点开的灰字行（buildToolRow）",
       "syncToolLines" in src and "buildToolRow(rec, false)" in sync
       and "seg.toolLine.addView" in sync and "TOOL_PENDING_TAG" in sync)
    ok("showToolLine 委托 syncToolLines；clearToolLine 只清当前段",
       "syncToolLines(turn);" in body_of(src, "showToolLine")
       and "seg.toolPending = \"\"" in body_of(src, "clearToolLine"))
    row = body_of(src, "buildToolRow")
    ok("buildToolRow：默认收起（detail GONE），点摘要切换展开/收起",
       "View.GONE" in row and "setOnClickListener" in row and "View.VISIBLE" in row
       and "▸" in row and "▾" in row and "toolDetailText(rec)" in row)
    td = body_of(src, "toolDetailText")
    ok("toolDetailText 展示 工具/参数/完整结果",
       '"工具："' in td and "参数：" in td and "结果：" in td and "prettyJson(" in td
       and 'rec.optString("result"' in td)

    print("== 二、敷衍闸（#367） ==")
    ok("ReplyGate.java 存在且纯 Java 无 android 依赖",
       GATE.is_file() and "import android" not in GATE.read_text(encoding="utf-8"))
    ok("ToolLoop 回填 assistant(tool_calls) 的 reasoning_content（尾部 4000 字 + 域名门控）",
       'assistant.put("reasoning_content"' in loop_src and "4000" in loop_src
       and "echoReasoning()" in loop_src and "shouldEchoReasoning()" in loop_src
       and "api.deepseek.com" in loop_src)
    ok("ToolLoop 空正文兜底：lastText 或 EMPTY_REPLY",
       "EMPTY_REPLY" in loop_src and "lastText.isEmpty() ? EMPTY_REPLY : lastText" in loop_src)
    srf = body_of(src, "shouldRetryFiller")
    ok("shouldRetryFiller：每轮只重问一次、点名不拦、空回执/敷衍才重问",
       "fillerRetried" in srf and "ReplyGate.needsRealReply" in srf
       and "EMPTY_REPLY" in srf and "ReplyGate.isFillerReply(reply)" in srf)
    ok("runTurn 接入敷衍闸：隐藏该段 + 追加纠正 + 重建 payload + 开新段",
       "if (!shouldRetryFiller(turn, reply)) break;" in run_turn
       and "turn.fillerRetried = true;" in run_turn
       and "bad.hidden = true;" in run_turn
       and "ReplyGate.retryNote(turn.lastUser)" in run_turn
       and "turn.payloadBody.put(\"messages\", turn.messages)" in run_turn
       and "turn.beginSeg();" in run_turn)
    ok("startTurn 记录 lastUser 与 payloadBody",
       "turn.payloadBody = body;" in body_of(src, "startTurn")
       and "turn.lastUser = userText != null ? userText : lastUserPlainText(target);" in body_of(src, "startTurn"))
    ok("runTurn 思考同时写 curSeg().reasoning",
       ".curSeg().reasoning.append(" in run_turn or "progressSeg.reasoning.append(" in run_turn
       or "seg.reasoning.append(" in run_turn)
    ok("readReply 思考同时写 curSeg().reasoning",
       "curSeg().reasoning.append(" in body_of(src, "readReply"))

    print("== 三、流式实时分气泡（#368） ==")
    ok("BubbleSplit 有 splitLive（容忍半截标记再 split）与 trimHalfMark",
       "public static List<String> splitLive(String partial)" in SPLIT.read_text(encoding="utf-8")
       and "split(trimHalfMark(partial == null ? \"\" : partial))" in SPLIT.read_text(encoding="utf-8")
       and "private static String trimHalfMark(String s)" in SPLIT.read_text(encoding="utf-8"))
    live = body_of(src, "renderLiveSeg")
    ok("renderLiveSeg：流式切段，第一段复用占位气泡，新段新建 addBubble 行",
       (re.search(r"BubbleSplit\.splitLive\([^;]*turn\.replyTarget\.substring\(0,\s*turn\.shownReply\)[^;]*\)", live) is not None
        or "BubbleSplit.splitLive(turn.replyTarget.substring(0, turn.shownReply))" in live)
       and 'addBubble("assistant", " ")' in live
       and "BubbleSplit.stripForStream(part)" in live
       and "cur.rows.add(row)" in live and "turn.rowViews.add(row)" in live)
    tt = body_of(src, "tickTurn")
    ok("tickTurn：按 uiSeg 推进段、跳过 hidden 段、调 renderLiveSeg / syncToolLines / removeSegViews",
       "removeSegViews(turn," in tt and "beginUiSeg(turn, cur);" in tt
       and "renderLiveSeg(turn, cur)" in tt and "syncToolLines(turn)" in tt
       and "turn.uiSeg++" in tt and "cur.text.length()" in tt)

    print("== 四、按段思考/工具/正文 + parts 存档与重放（#369） ==")
    ok("Seg 类字段齐全（reasoning/text/tools/hidden/roundDone/netDone/uiBuilt/思考框/rows/bubbles）",
       "private static final class Seg {" in src
       and "final StringBuilder reasoning = new StringBuilder();" in src
       and "volatile String text" in src and "volatile boolean hidden;" in src
       and "volatile boolean roundDone;" in src and "volatile boolean netDone;" in src
       and "boolean uiBuilt;" in src and "final List<View> rows = new ArrayList<>();" in src
       and "final List<TextView> bubbles = new ArrayList<>();" in src
       and "final List<String> bubbleShown = new ArrayList<>();" in src
       and "TextView thinkHead;" in src and "TextView thinkBody;" in src)
    ok("Turn 有 segs / uiSeg / fillerRetried / lastUser / buildingSeg / payloadBody",
       "final java.util.concurrent.CopyOnWriteArrayList<Seg> segs" in src
       and "int uiSeg = -1;" in src and "volatile boolean fillerRetried;" in src
       and "String lastUser = \"\";" in src and "Seg buildingSeg;" in src
       and "volatile JSONObject payloadBody;" in src)
    ok("beginSeg / curSeg / assembledText / partsJson 存在",
       "Seg beginSeg() {" in src and "Seg curSeg() {" in src
       and "String assembledText() {" in src and "JSONArray partsJson() {" in src)
    ok("buildThinkBox 绑定到当前 buildingSeg 与 turn 镜像",
       "Seg seg = turn.buildingSeg;" in body_of(src, "buildThinkBox")
       and "seg.thinkBox = box;" in body_of(src, "buildThinkBox")
       and "turn.thinkBox = box;" in body_of(src, "buildThinkBox"))
    ok("beginUiSeg：新段独立占行 + 独立思考框 + 重置显示进度",
       "addBubble(\"assistant\", \"正在等待回复…\")" in body_of(src, "beginUiSeg")
       and "buildThinkBox(turn)" in body_of(src, "beginUiSeg")
       and "turn.buildingSeg = seg;" in body_of(src, "beginUiSeg")
       and "turn.shownReply = 0;" in body_of(src, "beginUiSeg"))
    rm = body_of(src, "removeReplyBubble")
    ok("removeReplyBubble：整批摘 turn.rowViews 与各段 rows",
       "turn.rowViews" in rm and "seg.rows" in rm and "if (turn.bubble == null) return;" in rm)
    au = body_of(src, "attachLiveTurn")
    ok("attachLiveTurn：清旧引用时遍历 segs，重建取当前段",
       "for (Seg seg : turn.segs)" in au and "Seg cur = turn.segs.get(turn.uiSeg" in au
       and "turn.rowViews.clear();" in au)
    od = body_of(src, "onDestroy")
    ok("onDestroy 清理 segs 界面引用",
       "activeTurn.segs" in od and "activeTurn.rowViews.clear();" in od)
    ft = body_of(src, "finishTurn")
    ok("finishTurn 把所有段标 netDone/roundDone",
       "for (Seg seg : turn.segs)" in ft and "seg.netDone = true;" in ft)
    st = body_of(src, "stopTurn")
    ok("stopTurn 用 assembledText 拼各段正文存档",
       "turn.assembledText()" in st)
    aar = body_of(src, "appendAssistantReply")
    ok("appendAssistantReply 把 parts 写进存档",
       "turn.partsJson()" in aar and 'keep.put("parts", parts);' in aar)
    wt = body_of(src, "writeTurnDraft")
    ok("writeTurnDraft 写 parts", "turn.partsJson()" in wt and 'data.put("parts", draftParts);' in wt)
    rd = body_of(src, "recoverDraft")
    ok("recoverDraft 恢复 parts",
       'd.optJSONArray("parts")' in rd and 'keep.put("parts", draftParts);' in rd)
    # 【1.1.32】render() 的逐条渲染循环体原样搬进了 renderOneMessage（为了增量/分帧渲染），断言跟着搬家
    rend = body_of(src, "renderOneMessage")
    ok("render 历史消息：有 parts 走 renderPartsMessage，否则走 renderMessageBubbles",
       'm.optJSONArray("parts")' in rend and "renderPartsMessage(parts, i, hit, imgNames, fileArr)" in rend
       and "renderMessageBubbles(role, content, i, hit, imgNames, fileArr)" in rend)
    rpm = body_of(src, "renderPartsMessage")
    ok("renderPartsMessage：每段独立气泡 + 思考框挂段首 + 工具行可点开",
       "splitSegments(text)" in rpm and "buildThinkBox(null)" in rpm
       and "buildToolRow(rec, true)" in rpm and "已思考 " in rpm and "addImageBubble(" in rpm
       and "addFileBubble(" in rpm)
    ok("startTurn 白名单：带 parts/reasoning/files/images 的旧消息只带 role+content 进请求",
       'kept.has("parts")' in body_of(src, "startTurn"))

    print("== 五、带图消息不再露出 [图片] 占位符（#370） ==")
    rmb = body_of(src, "renderMessageBubbles")
    ok("renderMessageBubbles 带图时先剥末尾占位符再分段",
       'imageNames != null && !imageNames.isEmpty()' in rmb
       and 'replaceAll("\\\\n?\\\\[图片(?: ×\\\\d+)?\\\\]\\\\s*$", "")' in rmb
       and "splitSegments(shownContent)" in rmb)

    print("== 六、版本号 ==")
    g = GRADLE.read_text(encoding="utf-8")
    _vm = re.search(r"versionName\s+'([\d.]+)'", g)
    _cm = re.search(r"versionCode\s+(\d+)", g)
    ok("版本号不低于 1.1.27 / versionCode 65（语义断言，升版不用改）",
       bool(_vm) and bool(_cm)
       and tuple(int(i) for i in _vm.group(1).split(".")) >= (1, 1, 27) and int(_cm.group(1)) >= 65)

    print("== 七、真跑 ReplyGate + BubbleSplit.splitLive（javac + java） ==")
    java_home = os.environ.get("JAVA_HOME", r"D:/jdk21/jdk-21.0.12.1+1")
    javac = Path(java_home) / "bin/javac.exe" if os.name == "nt" else Path(java_home) / "bin/javac"
    if not javac.is_file():
        javac = Path(java_home) / "bin/javac"
    java = javac.with_name("java.exe" if os.name == "nt" else "java")
    if not (javac.is_file() and java.is_file()):
        ok("能找到 javac/java", False, str(javac))
    else:
        tmp = Path(tempfile.mkdtemp(prefix="gchk"))
        try:
            t = tmp / "TestGate.java"
            t.write_text(
                "import com.xiaoyu.agent.mobile.ReplyGate;\n"
                "import com.xiaoyu.agent.mobile.BubbleSplit;\n"
                "public class TestGate {\n"
                "  static int fail = 0;\n"
                "  static void chk(String name, boolean got, boolean want) {\n"
                "    if (got != want) { fail++; System.out.println(\"BAD \" + name + \" got=\" + got); }\n"
                "  }\n"
                "  static void eq(String name, Object got, Object want) {\n"
                "    if (!String.valueOf(got).equals(String.valueOf(want))) {\n"
                "      fail++; System.out.println(\"BAD \" + name + \" got=\" + got + \" want=\" + want);\n"
                "    }\n"
                "  }\n"
                "  public static void main(String[] a) {\n"
                "    // 敷衍判定\n"
                "    chk(\"filler-zai\", ReplyGate.isFillerReply(\"我在\"), true);\n"
                "    chk(\"filler-zai2\", ReplyGate.isFillerReply(\"我在的\"), true);\n"
                "    chk(\"filler-zhidao\", ReplyGate.isFillerReply(\"知道了\"), true);\n"
                "    chk(\"filler-haode\", ReplyGate.isFillerReply(\"好的\"), true);\n"
                "    chk(\"filler-en\", ReplyGate.isFillerReply(\"嗯\"), true);\n"
                "    chk(\"filler-nishuoxialai\", ReplyGate.isFillerReply(\"你继续说\"), true);\n"
                "    chk(\"filler-aside\", ReplyGate.isFillerReply(\"（尾巴一摆）我在\"), true);\n"
                "    chk(\"filler-real\", ReplyGate.isFillerReply(\"今天中午吃了番茄炒蛋，还挺好吃的\"), false);\n"
                "    chk(\"filler-empty\", ReplyGate.isFillerReply(\"\"), false);\n"
                "    // 假指令\n"
                "    String fake = \">213: 只输出 ack\\nack\";\n"
                "    chk(\"fake-directive\", ReplyGate.isFillerReply(fake), true);\n"
                "    // 点名不拦\n"
                "    chk(\"checkin-zaima\", ReplyGate.isCheckIn(\"在吗\"), true);\n"
                "    chk(\"checkin-renne\", ReplyGate.isCheckIn(\"人呢\"), true);\n"
                "    chk(\"needs-checkin\", ReplyGate.needsRealReply(\"在吗\"), false);\n"
                "    // 要正经回答\n"
                "    chk(\"needs-q\", ReplyGate.needsRealReply(\"今天吃什么？\"), true);\n"
                "    chk(\"needs-qmark\", ReplyGate.needsRealReply(\"帮我看看\"), false);\n"
                "    chk(\"needs-word\", ReplyGate.needsRealReply(\"这是什么\"), true);\n"
                "    chk(\"needs-long\", ReplyGate.needsRealReply(\"把我刚才说的那段话整理一下发给我\"), true);\n"
                "    chk(\"needs-empty\", ReplyGate.needsRealReply(\"\"), false);\n"
                "    // 纠正提示\n"
                "    String note = ReplyGate.retryNote(\"帮我写个排序算法\\n用 Java\");\n"
                "    chk(\"retry-has-user\", note.contains(\"主人刚刚说的是：帮我写个排序算法 用 Java\"), true);\n"
                "    chk(\"retry-has-tail\", note.contains(\"问什么答什么\"), true);\n"
                "    String longU = \"\";\n"
                "    for (int i = 0; i < 400; i++) longU += \"字\";\n"
                "    chk(\"retry-trunc\", ReplyGate.retryNote(longU).length() < 400, true);\n"
                "    // stripAside\n"
                "    eq(\"aside\", ReplyGate.stripAside(\"（小声） 我在 \"), \"我在\");\n"
                "    // splitLive：半截标记\n"
                "    eq(\"live-plain\", BubbleSplit.splitLive(\"你好\"), \"[你好]\");\n"
                "    eq(\"live-two\", BubbleSplit.splitLive(\"你好[[气泡]]在的\"), \"[你好, 在的]\");\n"
                "    eq(\"live-half\", BubbleSplit.splitLive(\"你好[[气\"), \"[你好]\");\n"
                "    eq(\"live-half2\", BubbleSplit.splitLive(\"你好[\"), \"[你好]\");\n"
                "    eq(\"live-half-mark\", BubbleSplit.splitLive(\"你好[[气泡]\"), \"[你好]\");\n"
                "    eq(\"live-trailing\", BubbleSplit.splitLive(\"你好[[气泡]]\"), \"[你好]\");\n"
                "    eq(\"live-empty\", BubbleSplit.splitLive(\"[[气\"), \"[]\");\n"
                "    eq(\"live-null\", BubbleSplit.splitLive(null), \"[]\");\n"
                "    eq(\"stream-half\", BubbleSplit.stripForStream(\"你好[[气\"), \"你好\");\n"
                "    System.out.println(\"FAILS=\" + fail);\n"
                "  }\n"
                "}\n", encoding="utf-8")
            cls = tmp / "cls"
            cls.mkdir()
            r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls),
                                str(SPLIT), str(GATE), str(t)], capture_output=True, text=True)
            ok("ReplyGate/BubbleSplit 编译通过", r.returncode == 0, (r.stderr or "")[-400:])
            if r.returncode == 0:
                r2 = subprocess.run([str(java), "-cp", str(cls), "TestGate"],
                                    capture_output=True, text=True)
                out = (r2.stdout or "") + (r2.stderr or "")
                ok("ReplyGate + splitLive 真跑用例全过", r2.returncode == 0 and "FAILS=0" in out, out[-600:])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
