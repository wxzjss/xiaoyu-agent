# -*- coding: utf-8 -*-
"""
1.1.23 哨兵：分气泡由她决定（[[气泡]]）+ 图片/文件各自独立气泡 + 停止/清后台不再失忆。

真跑部分：
  - javac 编译 BubbleSplit.java（纯 Java 零 android 依赖）+ 临时测试类，
    真跑标记切分（单段/换行标记/行内标记/连续标记/首尾标记/空内容/null）与流式去标记。
静态部分：
  - render：一条消息拆多个气泡（renderMessageBubbles：图片→addImageBubble、正文按段→addBubble、文件→addFileBubble）；
  - 流式 tickTurn 用 BubbleSplit.stripForStream；completeTurn 收尾统一重画；
  - systemContext 说话节奏：日常每段≤15字且分气泡、工作/汇报自由决定；
  - 持久化：Turn.producedFiles / appendAssistantReply 存 files / saveSentFileToDownloads 记录；
  - 失忆修复：stopTurn 存已说部分；草稿 write/clear/recover 与启动恢复；finishTurn/失败/回接清草稿。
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

    print("== 一、分气泡由她决定（[[气泡]] 标记） ==")
    ok("BubbleSplit.java 存在且纯 Java 无 android 依赖",
       SPLIT.is_file() and "import android" not in SPLIT.read_text(encoding="utf-8"))
    ok("LocalChatActivity 的 splitSegments 委托给 BubbleSplit.split",
       re.search(r"return\s+BubbleSplit\.split\([^;]*\bcontent\b[^;]*\);", src) is not None
       or "return BubbleSplit.split(content);" in src)
    ok("不再按空行自动拆段（render 走 renderMessageBubbles）",
       "renderMessageBubbles(role, content, i, hit, imgNames, fileArr)" in src)
    rmb = body_of(src, "renderMessageBubbles")
    ok("renderMessageBubbles：每图一个图片气泡、每段一个文字气泡、每文件一个文件气泡",
       "addImageBubble(" in rmb and "splitSegments(shownContent)" in rmb and "addBubble(role, seg, msgIndex, hit, null)" in rmb
       and "addFileBubble(" in rmb)
    ok("renderMessageBubbles：带图消息先剥掉末尾 [图片] 占位符再分段（1.1.24）",
       'String shownContent = content;' in rmb and 'imageNames != null && !imageNames.isEmpty()' in rmb
       and 'replaceAll("\\\\n?\\\\[图片(?: ×\\\\d+)?\\\\]\\\\s*$", "")' in rmb)
    ok("addImageBubble / addFileBubble 存在",
       "private void addImageBubble(" in src and "private TextView addFileBubble(" in src
       and "📄 " in src and "已存到 " in src)
    ok("流式阶段把 [[气泡]] 标记换成换行显示（1.1.24 起在 renderLiveSeg）",
       "BubbleSplit.stripForStream(" in body_of(src, "renderLiveSeg"))
    ct = body_of(src, "completeTurn")
    ok("收尾统一重画并记录尾气泡",
       ("render();" in ct or "renderForceFull();" in ct) and "turn.bubble = renderTailBubble;" in ct
       and "scrollToBottomNext = true;" in ct and "pinToBottomFor(2500);" in ct)

    print("== 二、说话节奏指令（日常≤15字分气泡 / 工作自由） ==")
    ok("systemContext 注入 bubbleCap",
       "String bubbleCap" in src and "+ bubbleCap;" in src)
    ok("bubbleCap 要求日常聊天每段不超过 15 字且分气泡",
       "日常闲聊时：每段话不超过 15 个字，而且要把话拆成多个气泡来发" in raw)
    ok("bubbleCap 说明 [[气泡]] 标记用途",
       "写 [[气泡]] 就是把话切成两个独立的聊天气泡显示" in raw)
    ok("bubbleCap 工作/汇报/回答提问时禁止一连串简短气泡（#835 收紧）",
       "干活/汇报/技术回答/回答主人的问题时：不受 15 字限制，但不要发一连串简短气泡——把内容整合成完整、连贯的一条消息说清楚" in raw)

    print("== 三、文件气泡与落盘 ==")
    ok("Turn 有 producedFiles（并发安全）",
       "final List<JSONObject> producedFiles = new java.util.concurrent.CopyOnWriteArrayList<>();" in src)
    ok("saveSentFileToDownloads 记录文件 + 刷新草稿",
       "recordProducedFile(src, where);" in src and "writeTurnDraft(t);" in body_of(src, "recordProducedFile"))
    aar = body_of(src, "appendAssistantReply")
    ok("appendAssistantReply 把 files 写进存档", 'keep.put("files", fs);' in aar and "turn.producedFiles" in aar)
    ok("filesOf 读存档 files 数组", "private static JSONArray filesOf(" in src and 'm.optJSONArray("files")' in src)

    print("== 四、停止 / 清后台不再失忆 ==")
    st = body_of(src, "stopTurn")
    ok("点停止：把已说出的部分 append 进历史并保存 + 重画",
       "appendAssistantReply(turn.session," in st and "save();" in st and "render();" in st
       and st.find("appendAssistantReply") < st.find("clearDraft();"))
    ok("草稿文件 chat-draft.json 与单线程顺序写", 'new java.io.File(getFilesDir(), "chat-draft.json")' in src
       and "DRAFT_WRITER.execute(" in src)
    wt = body_of(src, "writeTurnDraft")
    ok("writeTurnDraft 写 sessionId/text/reasoning/images/files",
       'data.put("sessionId"' in wt and 'data.put("text"' in wt and 'data.put("reasoning"' in wt
       and 'data.put("images"' in wt and 'data.put("files"' in wt)
    tt = body_of(src, "tickTurn")
    ok("tickTurn 节流写草稿（~800ms）", "writeTurnDraft(turn);" in tt and "800L" in tt and "lastDraftSave" in tt)
    ok("finishTurn 落盘后清草稿", "clearDraft();" in body_of(src, "finishTurn"))
    ok("finalizeFailedTurn 清草稿", "clearDraft();" in body_of(src, "finalizeFailedTurn"))
    ok("attachLiveTurn 补记后清草稿", "clearDraft();" in body_of(src, "attachLiveTurn"))
    ok("stopTurn 清草稿", "clearDraft();" in st)
    rd = body_of(src, "recoverDraft")
    ok("recoverDraft：无在途回合才恢复、只恢复末条是 user 的会话、带 interrupted 标记",
       "if (sLiveTurn != null) return;" in rd and '"user".equals(last.optString("role"))' in rd
       and 'keep.put("interrupted", true);' in rd and "save();" in rd)
    ok("loadHistory 调 recoverDraft，onCreate 提示已恢复",
       "recoverDraft();" in body_of(src, "loadHistory") and "draftRecovered" in src
       and "上次没说完的回复已保留在聊天里" in raw)
    _g = GRADLE.read_text(encoding="utf-8")
    def _ver(x):
        return tuple(int(i) for i in x.split("."))
    _vm = re.search(r"versionName\s+'([\d.]+)'", _g)
    _cm = re.search(r"versionCode\s+(\d+)", _g)
    ok("版本号不低于 1.1.27 / versionCode 65（语义断言，升版不用改）",
       bool(_vm) and bool(_cm) and _ver(_vm.group(1)) >= (1, 1, 27) and int(_cm.group(1)) >= 65,
       "版本号回退了")

    print("== 五、真跑 BubbleSplit（javac + java） ==")
    java_home = os.environ.get("JAVA_HOME", r"D:/jdk21/jdk-21.0.12.1+1")
    javac = Path(java_home) / "bin/javac.exe" if os.name == "nt" else Path(java_home) / "bin/javac"
    if not javac.is_file():
        javac = Path(java_home) / "bin/javac"
    java = javac.with_name("java.exe" if os.name == "nt" else "java")
    if not (javac.is_file() and java.is_file()):
        ok("能找到 javac/java", False, str(javac))
    else:
        tmp = Path(tempfile.mkdtemp(prefix="bschk"))
        try:
            t = tmp / "TestBubbleSplit.java"
            t.write_text(
                "import com.xiaoyu.agent.mobile.BubbleSplit;\n"
                "import java.util.*;\n"
                "public class TestBubbleSplit {\n"
                "  static int fail = 0;\n"
                "  static void eq(String name, Object got, Object want) {\n"
                "    if (!String.valueOf(got).equals(String.valueOf(want))) {\n"
                "      fail++; System.out.println(\"BAD \" + name + \" got=\" + got + \" want=\" + want);\n"
                "    }\n"
                "  }\n"
                "  public static void main(String[] a) {\n"
                "    eq(\"single\", BubbleSplit.split(\"今天想吃米饭\"), \"[今天想吃米饭]\");\n"
                "    eq(\"none\", BubbleSplit.split(\"\"), \"[]\");\n"
                "    eq(\"null\", BubbleSplit.split(null), \"[]\");\n"
                "    eq(\"blank\", BubbleSplit.split(\"  \\n\\t \"), \"[]\");\n"
                "    eq(\"two\", BubbleSplit.split(\"主人～(≧▽≦)\\n[[气泡]]\\n今天想吃米饭…\"), \"[主人～(≧▽≦), 今天想吃米饭…]\");\n"
                "    eq(\"inline\", BubbleSplit.split(\"a[[气泡]]b[[气泡]]c\"), \"[a, b, c]\");\n"
                "    eq(\"consecutive\", BubbleSplit.split(\"a[[气泡]][[气泡]]b\"), \"[a, b]\");\n"
                "    eq(\"edges\", BubbleSplit.split(\"[[气泡]]a[[气泡]]\"), \"[a]\");\n"
                "    eq(\"multi-line-kept\", BubbleSplit.split(\"- 一\\n- 二[[气泡]]正文\\n第二行\"), \"[- 一\\n- 二, 正文\\n第二行]\");\n"
                "    eq(\"code-kept\", BubbleSplit.split(\"看代码：\\n```\\na\\n\\nb\\n```[[气泡]]好的\"), \"[看代码：\\n```\\na\\n\\nb\\n```, 好的]\");\n"
                "    eq(\"stream\", BubbleSplit.stripForStream(\"a[[气泡]]b\"), \"a\\nb\");\n"
                "    eq(\"stream-null\", BubbleSplit.stripForStream(null), \"\");\n"
                "    eq(\"mark\", BubbleSplit.MARK, \"[[气泡]]\");\n"
                "    System.out.println(\"FAILS=\" + fail);\n"
                "  }\n"
                "}\n", encoding="utf-8")
            cls = tmp / "cls"
            cls.mkdir()
            r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls), str(SPLIT), str(t)],
                               capture_output=True, text=True)
            ok("BubbleSplit.java 编译通过", r.returncode == 0, (r.stderr or "")[-400:])
            if r.returncode == 0:
                r2 = subprocess.run([str(java), "-cp", str(cls), "TestBubbleSplit"],
                                    capture_output=True, text=True)
                out = (r2.stdout or "") + (r2.stderr or "")
                ok("BubbleSplit 真跑 13 个切分用例全过", r2.returncode == 0 and "FAILS=0" in out, out[-400:])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
