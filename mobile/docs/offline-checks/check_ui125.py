# -*- coding: utf-8 -*-
"""
1.1.25 哨兵：
  · 工具详情：展开后内容装进限高框（42% 屏高）可上下滑，点内容本身也能收起
  · 新气泡出现时清掉上一气泡残留的「正在等待回复…」/「思考中…」
  · 做完工作后必须汇报（reportCap 提示段）
  · 会话里的 AI 能看到【上下文长度 / 上下文总长度】：
      ContextMeter 窗口表（对照桌面 src/rates.mjs）+ token 估算 + liveBlock；
      ToolLoop 发 include_usage、收 usage 回执 → onUsage → Turn/Session.lastPromptTokens
  · 真跑：javac 编译 org/json 桩 + ContextMeter.java + 临时测试类，跑到具体数值
"""
import json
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
LOOP = APP / "net/ToolLoop.java"
METER = APP / "ContextMeter.java"
GRADLE = ROOT / "app/build.gradle"
STUB = HERE / "org/json"
RATES = ROOT.parent / "src/rates.mjs"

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
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized|volatile)\s+)+"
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
    meter_raw = METER.read_text(encoding="utf-8")
    meter_src = re.sub(r"/\*.*?\*/", "", meter_raw, flags=re.S)
    meter_src = re.sub(r"//[^\n]*", "", meter_src)

    print("== 一、工具详情：框里限高可滑、点内容可收起 ==")
    row = body_of(src, "buildToolRow")
    ok("buildToolRow：detail 仍在（selectable 12sp）+ 圆角底框", "toolDetailText(rec)" in row
       and "Ui.round(Ui.chipBg(), 8, this)" in row)
    ok("buildToolRow：外包限高 ScrollView（AT_MOST + 42% 屏高）",
       "new ScrollView(this)" in row and "View.MeasureSpec.AT_MOST" in row and "0.42f" in row)
    ok("buildToolRow：框内可上下滑（竖向滚动条 + fillViewport=false + 不截断全文）",
       "sc.setVerticalScrollBarEnabled(true)" in row and "setFillViewport(false)" in row
       and "MATCH_PARENT" in row and "WRAP_CONTENT" in row)
    ok("buildToolRow：点头那一行可切换 ▸/▾", "head.setOnClickListener(v -> toggle.run());" in row
       and '" ▾"' in row and '" ▸"' in row)
    ok("buildToolRow：点内容本身一下即闭合（detail 自己判 tap：位移 ≤ slop、没到长按、没选中字；空处兜底 + 无障碍说明）",
       "detail.setOnTouchListener(new View.OnTouchListener()" in row
       and "android.view.MotionEvent.ACTION_DOWN" in row
       and "android.view.MotionEvent.ACTION_UP" in row
       and "open[0] && !detail.hasSelection()" in row
       and "dx <= tapSlop && dy <= tapSlop && held < tapLongPressMs" in row
       and "toggle.run();" in row and "return false;" in row
       and "getScaledTouchSlop()" in row and "getLongPressTimeout()" in row
       and "detail.setOnClickListener(v ->" not in row
       and "sc.setOnClickListener(v ->" in row
       and "点一下收起这个工具的详细内容" in row)

    print("== 二、新气泡出现时清掉上一气泡的「正在等待回复…」 ==")
    ok("WAIT_TEXT 常量就是「正在等待回复…」（\\u6b63\\u5728\\u7b49\\u5f85\\u56de\\u590d\\u2026）",
       'private static final String WAIT_TEXT = "\\u6b63\\u5728\\u7b49\\u5f85\\u56de\\u590d\\u2026";' in src)
    cw = body_of(src, "clearWaitingPlaceholder")
    ok("clearWaitingPlaceholder：认 WAIT_TEXT 与「思考中…」，置空 + GONE + 记账 bubbleShown",
       "WAIT_TEXT.equals(t)" in cw and "\\u601d\\u8003\\u4e2d\\u2026" in cw
       and 'setText("")' in cw and "View.GONE" in cw and "bubbleShown.set(i" in cw)
    cws = body_of(src, "clearWaitingPlaceholders")
    ok("clearWaitingPlaceholders 遍历 turn.segs", "for (Seg seg : turn.segs) clearWaitingPlaceholder(seg);" in cws)
    bu = body_of(src, "beginUiSeg")
    ok("beginUiSeg：建占位气泡前先清（原 addBubble 字面仍在）",
       "clearWaitingPlaceholders(turn);" in bu
       and 'addBubble("assistant", "正在等待回复…")' in bu
       and bu.index("clearWaitingPlaceholders(turn);") < bu.index('addBubble("assistant", "正在等待回复…")'))
    rl = body_of(src, "renderLiveSeg")
    ok("renderLiveSeg：新气泡（i>0）出现前清上一个的占位",
       "if (i > 0) clearWaitingPlaceholder(cur);" in rl)
    ok("renderLiveSeg：被隐藏的占位气泡重新写词前恢复 VISIBLE",
       "setVisibility(View.VISIBLE)" in rl and "cur.bubbles.get(i).setText(" in rl)
    sl = body_of(src, "syncToolLines")
    ok("syncToolLines：工具行出现时也清占位", "clearWaitingPlaceholder(seg);" in sl)

    print("== 三、做完工作后必须汇报 ==")
    ok("startTurn 里有 reportCap 提示段并拼进 systemContext",
       "String reportCap = \"做完工作后汇报（重要）：" in src
       and "systemContext += (systemContext.isEmpty() ? \"\" : \"\\n\\n\") + reportCap;" in src)
    ok("reportCap 要求：调过工具/多步操作必须汇报、失败如实说、不许裸回执收尾",
       "调用了工具" in src and "主动向主人汇报" in src
       and "如实说清楚" in src and "裸回执" in src)

    print("== 四、AI 能看到【上下文长度 / 上下文总长度】 ==")
    ok("ContextMeter.java 存在且纯 Java（无 android import）",
       METER.is_file() and "import android" not in meter_raw)
    ok("ContextMeter：窗口表 FALLBACK_WINDOW=128000 + 最长键优先查找",
       "FALLBACK_WINDOW = 128000" in meter_src and "W_KEYS[b].length() - W_KEYS[a].length()" in meter_src
       and "startsWith(lk) || lower.contains(lk)" in meter_src)
    ok("ContextMeter：liveBlock 同时给出「上下文长度」与「上下文总长度」，并区分真数/估算/不是真值",
       "【上下文实况" in meter_raw and "上下文长度（本会话真实落盘的消息）" in meter_raw
       and "上下文总长度（这个模型的真实上下文窗口）" in meter_raw
       and "这是真数" in meter_raw and "本地估算" in meter_raw
       and "不是真值，别当真" in meter_raw and "官方标注" in meter_raw)
    st = body_of(src, "startTurn")
    ok("startTurn：每轮用本会话落盘条数 + 本次请求整串 + 网关真数调用 ContextMeter.liveBlock",
       "ContextMeter.liveBlock(model, target.messages.length()," in st
       and "target.lastPromptTokens" in st and "target.lastPromptAt" in st
       and "requestMessages.length(), target.digestCount," in st)
    ok("startTurn：上下文实况拼在 system 消息最末尾（没有 system 时补一条 role=system）",
       'sysMsg.put("content", systemContext + (systemContext.isEmpty() ? "" : "\\n\\n") + ctxText);' in st
       and 'requestMessages.put(0, new JSONObject().put("role", "system").put("content", ctxText));' in st)
    ok("Session 有 lastPromptTokens / lastPromptAt，并在 save/load 里持久化",
       "int lastPromptTokens = 0;" in src and "long lastPromptAt = 0L;" in src
       and 'entry.put("lastPromptTokens"' in src and 'entry.put("lastPromptAt"' in src
       and 'entry.optInt("lastPromptTokens"' in src and 'entry.optLong("lastPromptAt"' in src)
    ok("清空/重来/删回 时把真数也归零（不会拿旧会话的真数充数）",
       src.count("session.lastPromptTokens = 0;") + src.count("activeSession.lastPromptTokens = 0;") >= 3)
    ok("Turn.usagePromptTokens + Listener.onUsage 写入",
       "volatile int usagePromptTokens = 0;" in src
       and "public void onUsage(int promptTokens, int completionTokens, int totalTokens)" in src
       and "turn.usagePromptTokens = promptTokens;" in src)
    ok("runTurn 拿到真数后落进 session 并 save",
       "if (turn.usagePromptTokens > 0 && turn.session != null)" in src
       and "turn.session.lastPromptTokens = turn.usagePromptTokens;" in src
       and "turn.session.lastPromptAt = System.currentTimeMillis();" in src)
    rt = body_of(src, "runTurn")
    ok("runTurn 里 save() 回主线程调（后台线程不能碰 sessions/Toast）",
       "startTurn 里的 save()" not in rt and "host.save();" in rt
       and "MAIN.post(() ->" in rt)
    ok("无工具直连那条路（askModel/readReply）也带 include_usage 并收 usage 真数",
       '.put("stream_options", new JSONObject().put("include_usage", true));' in st
       and "reportUsageFrom(turn, whole);" in src and "reportUsageFrom(turn, evt);" in src
       and 'int pt = usage.optInt("prompt_tokens", 0);' in src)
    ok("ToolLoop.Listener 有默认 onUsage 回调",
       "default void onUsage(int promptTokens, int completionTokens, int totalTokens)" in loop_src)
    ok("ToolLoop 请求体要 include_usage（否则流式不回 usage）",
       '.put("stream_options", new JSONObject().put("include_usage", true))' in loop_src)
    ok("ToolLoop 流式与非流式两条路都调 reportUsage",
       "reportUsage(whole);" in loop_src and "reportUsage(event);" in loop_src
       and "private void reportUsage(JSONObject event)" in loop_src
       and "listener.onUsage(pt, ct, tt);" in loop_src)
    ok("ToolLoop 有 lastPromptTokens 记账",
       "private int lastPromptTokens = 0;" in loop_src and "public int lastPromptTokens()" in loop_src)

    print("== 五、版本号 1.1.27 / versionCode 65 ==")
    g = GRADLE.read_text(encoding="utf-8")
    _vm = re.search(r"versionName\s+'([\d.]+)'", g)
    _cm = re.search(r"versionCode\s+(\d+)", g)
    ok("版本号不低于 1.1.27 / versionCode 65（语义断言，升版不用改）",
       bool(_vm) and bool(_cm)
       and tuple(int(i) for i in _vm.group(1).split(".")) >= (1, 1, 27) and int(_cm.group(1)) >= 65)

    print("== 六、真跑 ContextMeter（javac + java） ==")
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
            t = tmp / "TestMeter.java"
            t.write_text(
                "import com.xiaoyu.agent.mobile.ContextMeter;\n"
                "import org.json.JSONArray;\n"
                "import org.json.JSONObject;\n"
                "public class TestMeter {\n"
                "  static int fail = 0;\n"
                "  static void chk(String n, boolean c, String got) {\n"
                "    if (!c) { fail++; System.out.println(\"FAIL \" + n + \" got=\" + got); }\n"
                "  }\n"
                "  static void eqi(String n, int got, int want) { chk(n, got == want, String.valueOf(got)); }\n"
                "  static void eqs(String n, String got, String want) { chk(n, want.equals(got), String.valueOf(got)); }\n"
                "  public static void main(String[] a) throws Exception {\n"
                "    eqi(\"win-deepseek-flash\", ContextMeter.windowOf(\"deepseek-flash\"), 1000000);\n"
                "    eqi(\"win-deepseek-v4.1-flash-longest\", ContextMeter.windowOf(\"deepseek-v4.1-flash\"), 1000000);\n"
                "    eqi(\"win-deepseek-v4-flash\", ContextMeter.windowOf(\"deepseek-v4-flash\"), 1000000);\n"
                "    eqi(\"win-kimi\", ContextMeter.windowOf(\"kimi\"), 128000);\n"
                "    eqi(\"win-kimi-k3\", ContextMeter.windowOf(\"kimi-k3\"), 1048576);\n"
                "    eqi(\"win-kimi-k2.7-code\", ContextMeter.windowOf(\"kimi-k2.7-code\"), 262144);\n"
                "    eqi(\"win-glm-5.3-flash\", ContextMeter.windowOf(\"glm-5.3-flash\"), 1048576);\n"
                "    eqi(\"win-glm-4.5-air\", ContextMeter.windowOf(\"glm-4.5-air\"), 128000);\n"
                "    eqi(\"win-qwen-plus\", ContextMeter.windowOf(\"qwen-plus\"), 129024);\n"
                "    eqi(\"win-gemini-3.1-pro\", ContextMeter.windowOf(\"gemini-3.1-pro\"), 1048576);\n"
                "    eqi(\"win-gemini\", ContextMeter.windowOf(\"gemini\"), 1000000);\n"
                "    eqi(\"win-claude-opus-5\", ContextMeter.windowOf(\"claude-opus-5\"), 1000000);\n"
                "    eqi(\"win-claude-opus-4-5\", ContextMeter.windowOf(\"claude-opus-4-5\"), 200000);\n"
                "    eqi(\"win-claude\", ContextMeter.windowOf(\"claude\"), 200000);\n"
                "    eqi(\"win-gpt-5-mini\", ContextMeter.windowOf(\"gpt-5-mini\"), 272000);\n"
                "    eqi(\"win-gpt-4.1-mini\", ContextMeter.windowOf(\"gpt-4.1-mini\"), 1047576);\n"
                "    eqi(\"win-gpt-4o-mini\", ContextMeter.windowOf(\"gpt-4o-mini\"), 128000);\n"
                "    eqi(\"win-o4-mini\", ContextMeter.windowOf(\"o4-mini\"), 200000);\n"
                "    eqi(\"win-gpt-oss-120b\", ContextMeter.windowOf(\"gpt-oss-120b\"), 131072);\n"
                "    eqi(\"win-GPT-5-mini-case\", ContextMeter.windowOf(\"GPT-5-mini\"), 272000);\n"
                "    eqi(\"win-deepseek\", ContextMeter.windowOf(\"deepseek\"), 1000000);\n"
                "    eqi(\"win-llama-3.3-70b\", ContextMeter.windowOf(\"llama-3.3-70b\"), 131072);\n"
                "    eqi(\"win-grok-4.6\", ContextMeter.windowOf(\"grok-4.6\"), 500000);\n"
                "    eqi(\"win-mistral-large-4\", ContextMeter.windowOf(\"mistral-large-4\"), 1048576);\n"
                "    eqi(\"win-ollama\", ContextMeter.windowOf(\"ollama\"), 32000);\n"
                "    eqi(\"win-minimax\", ContextMeter.windowOf(\"MiniMax\"), 204800);\n"
                "    eqi(\"win-minimax-m3\", ContextMeter.windowOf(\"MiniMax-M3\"), 512000);\n"
                "    eqi(\"win-unknown-fallback\", ContextMeter.windowOf(\"totally-unknown-model-xyz\"), 128000);\n"
                "    chk(\"known-true\", ContextMeter.windowKnown(\"deepseek-v4.1-flash\"), \"\");\n"
                "    chk(\"known-false\", !ContextMeter.windowKnown(\"totally-unknown-model-xyz\"), \"\");\n"
                "    eqs(\"thousands-1\", ContextMeter.thousands(1000000), \"1,000,000\");\n"
                "    eqs(\"thousands-2\", ContextMeter.thousands(128000), \"128,000\");\n"
                "    eqs(\"thousands-3\", ContextMeter.thousands(0), \"0\");\n"
                "    eqs(\"thousands-4\", ContextMeter.thousands(991808), \"991,808\");\n"
                "    JSONArray msgs = new JSONArray();\n"
                "    msgs.put(new JSONObject().put(\"role\", \"system\").put(\"content\", \"0123456789\"));\n"
                "    msgs.put(new JSONObject().put(\"role\", \"user\").put(\"content\", \"0123456789\"));\n"
                "    eqi(\"chars\", (int) ContextMeter.charCount(msgs), 20);\n"
                "    // 20 字 → 20/1.5*1.6 = 21.33 → 22；+2 条*4 = 30\n"
                "    eqi(\"est\", ContextMeter.estimateTokens(msgs), 30);\n"
                "    JSONArray arr = new JSONArray();\n"
                "    JSONArray parts = new JSONArray();\n"
                "    parts.put(new JSONObject().put(\"type\", \"text\").put(\"text\", \"1234567890\"));\n"
                "    parts.put(new JSONObject().put(\"type\", \"image_url\").put(\"image_url\", new JSONObject()));\n"
                "    arr.put(new JSONObject().put(\"role\", \"user\").put(\"content\", parts));\n"
                "    // 10 字 → 11，图 10000/1.5 → 6667，+4 = 6682\n"
                "    eqi(\"est-img\", ContextMeter.estimateTokens(arr), 4 + 11 + 6667);\n"
                "    JSONArray tc = new JSONArray();\n"
                "    tc.put(new JSONObject().put(\"function\", new JSONObject().put(\"name\", \"ab\").put(\"arguments\", \"0123456789\")));\n"
                "    JSONArray tmsgs = new JSONArray();\n"
                "    tmsgs.put(new JSONObject().put(\"role\", \"assistant\").put(\"content\", \"\").put(\"tool_calls\", tc));\n"
                "    eqi(\"est-tool\", ContextMeter.estimateTokens(tmsgs), 4 + 13);\n"
                "    // liveBlock：有真数 / 无真数 / 认得出 / 认不出\n"
                "    String b1 = ContextMeter.liveBlock(\"deepseek-v4.1-flash\", 12, 10, 2, 300, msgs, 5000, 1700000000000L, 1700000001000L);\n"
                "    chk(\"bl1-ctx-len\", b1.contains(\"上下文长度（本会话真实落盘的消息）：共 12 条，其中这次请求带进上下文 10 条\"), b1);\n"
                "    chk(\"bl1-digest\", b1.contains(\"前 2 条已压进摘要，摘要 300 字\"), b1);\n"
                "    chk(\"bl1-real\", b1.contains(\"真实 prompt_tokens：5,000 token\") && b1.contains(\"这是真数\"), b1);\n"
                "    chk(\"bl1-win\", b1.contains(\"上下文总长度（这个模型的真实上下文窗口）：1,000,000 token\") && b1.contains(\"官方标注\"), b1);\n"
                "    chk(\"bl1-pct\", b1.contains(\"已用占窗口：约 1%（已用 5,000 / 总长 1,000,000）\"), b1);\n"
                "    String b2 = ContextMeter.liveBlock(\"totally-unknown-xyz\", 2, 2, 0, 0, msgs, 0, 0L, 1700000001000L);\n"
                "    chk(\"bl2-no-real\", b2.contains(\"还没有\") && b2.contains(\"本地估算\"), b2);\n"
                "    chk(\"bl2-unknown\", b2.contains(\"认不出来\") && b2.contains(\"不是真值，别当真\") && b2.contains(\"128,000\"), b2);\n"
                "    chk(\"bl2-no-digest\", !b2.contains(\"已压进摘要\"), b2);\n"
                "    System.out.println(\"FAILS=\" + fail);\n"
                "  }\n"
                "}\n", encoding="utf-8")
            cls = tmp / "cls"
            cls.mkdir()
            r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls),
                                str(STUB / "JSONObject.java"), str(STUB / "JSONArray.java"),
                                str(STUB / "JSONTokener.java"), str(STUB / "JSONException.java"),
                                str(METER), str(t)], capture_output=True, text=True)
            ok("ContextMeter 编译通过", r.returncode == 0, (r.stderr or "")[-500:])
            if r.returncode == 0:
                r2 = subprocess.run([str(java), "-cp", str(cls), "TestMeter"],
                                    capture_output=True, text=True)
                out = (r2.stdout or "") + (r2.stderr or "")
                ok("ContextMeter 真跑用例全过（窗口/估算/liveBlock）",
                   r2.returncode == 0 and "FAILS=0" in out, out[-800:])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print("== 七、窗口表与桌面端 src/rates.mjs 逐条一致 ==")
    if not RATES.is_file():
        print("  SKIP  桌面 src/rates.mjs 不在（未找到）")
    else:
        rsrc = RATES.read_text(encoding="utf-8")
        # 桌面口径：rateOf(key).win 优先，其次 WINDOWS，再次 FALLBACK 前缀匹配
        desk = {}
        m2 = re.search(r"RATES\s*=\s*\{(.*)\};", rsrc, flags=re.S)
        if m2:
            for mm in re.finditer(r"['\"]?([A-Za-z0-9_.\-]+)['\"]?\s*:\s*\{([^{}]*)\}", m2.group(1)):
                wm = re.search(r"\bwin\s*:\s*(\d+)", mm.group(2))
                if wm:
                    desk.setdefault(mm.group(1), int(wm.group(1)))
        m = re.search(r"WINDOWS\s*=\s*\{(.*?)\};", rsrc, flags=re.S)
        if m:
            for k, v in re.findall(r"['\"]?([A-Za-z0-9_.\-]+)['\"]?\s*:\s*(\d+)", m.group(1)):
                desk.setdefault(k, int(v))
        keys = re.search(r"W_KEYS\s*=\s*\{(.*?)\};", meter_raw, flags=re.S)
        vals = re.search(r"W_VALS\s*=\s*\{(.*?)\};", meter_raw, flags=re.S)
        mk = re.findall(r'"([^"]+)"', keys.group(1)) if keys else []
        mv = [int(x) for x in re.findall(r"\d+", vals.group(1))] if vals else []
        ok("窗口表键值条数一致（%d 键 / %d 值）" % (len(mk), len(mv)), len(mk) == len(mv) and len(mk) > 40)
        mm = {k: (mv[i], desk.get(k)) for i, k in enumerate(mk) if i < len(mv) and k in desk and mv[i] != desk[k]}
        miss = [k for k in desk if k not in mk]
        ok("窗口表每个键都与桌面端 RATES[*].win 数值一致（mismatch=%d）" % len(mm), not mm, str(mm)[:300])
        ok("桌面端有的模型键手机端全都有（missing=%d）" % len(miss), not miss, str(miss)[:300])

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
