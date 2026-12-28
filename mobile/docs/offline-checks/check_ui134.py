# -*- coding: utf-8 -*-
"""
1.1.33 哨兵（纯 Python 静态断言，不需要真机/模拟器）：

  主人：「为什么小鱼Agent一直读文件，看文件，不动手？」

  根因（手机版）：
    ① net/ToolLoop.execute() 把所有工具结果截到 TOOL_RESULT_LIMIT=4000 字，而
       files/MobileFiles.chunk() 写在**末尾**的「……后面还有 N 字，用 offset=end 继续读」
       正好被切掉 —— 模型只看到「...[结果太长，已截断]」，不知道还剩多少、也不知道
       下次从哪读，只能从头再读或瞎换 offset，于是一直读文件、不动手。
    ② 手机版 system 没有电脑版 src/persona.mjs 的【干活的速度】（信息够了就立刻
       停止只读、进入执行阶段）。
    ③ 连着几圈只读不写时没有任何「该动手了」的提示。

  这个哨兵钉住修复：
    一、ToolLoop：read_file 的 limit 先夹到 READ_PASS_LIMIT（整段含续读提示不被截断）；
        截断说明改成能指导下一步（别原样再调一次）；
        连着 READ_ONLY_NUDGE_ROUNDS 圈只读不写在最后一条工具结果后催「该动手了」。
    二、LocalChatActivity：WORK_PACE_RULE 常量与电脑版逐字一致，拼在 sys 最前且防重复。
    三、SubAgentTool：同一段规则也带上。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = ROOT / "LocalChatActivity.java"
SUB = ROOT / "net/SubAgentTool.java"
LOOP = ROOT / "net/ToolLoop.java"
PERSONA = HERE.parent.parent.parent / "src/persona.mjs"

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


def body_of(text, sig):
    """从 sig 起按花括号配平截出方法体。"""
    i = text.find(sig)
    if i < 0:
        return ""
    j = text.find("{", i)
    if j < 0:
        return ""
    depth = 0
    k = j
    while k < len(text):
        ch = text[k]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[j:k + 1]
        k += 1
    return text[j:]


src = strip_comments(SRC.read_text(encoding="utf-8"))
sub = strip_comments(SUB.read_text(encoding="utf-8"))
loop = strip_comments(LOOP.read_text(encoding="utf-8"))

# 电脑版原句（要求手机版一字不差）
PACE_SENTENCES = [
    "【干活的速度】",
    "当你掌握的信息足以做出一个有依据的修改时，立即停止只读文件的行为，必须立刻进入执行阶段；不要为了追求完美信息而继续调查。",
    "同时主人限制了你每轮任务的时间，你所剩时间非常宝贵，所以你必须以最快速度做完每轮的任务，"
    "中途发现其他问题不要深究更不要去修，先记着，等做完再一起告知主人就行。",
    "指的是**别跑去修跟当前任务无关的毛病**，不是禁止你停下来 **重新评估方案**。",
    "当前这条路走不通时，判断「该换一条路」不属于深究，属于正事 —— 该换就换，别因为怕被认为在深究而硬撑。",
]

print("== 一、ToolLoop：read_file 不被截断掉续读提示 ==")
m = re.search(r"private static final int READ_PASS_LIMIT\s*=\s*(\d+);", loop)
ok("存在 READ_PASS_LIMIT 常量", m is not None, "常量缺失")
m2 = re.search(r"private static final int TOOL_RESULT_LIMIT\s*=\s*(\d+);", loop)
ok("READ_PASS_LIMIT 小于 TOOL_RESULT_LIMIT（留出标题/续读提示余量）",
   bool(m and m2) and int(m.group(1)) + 500 <= int(m2.group(1)),
   "两个常量缺失或余量不够")
ex = body_of(loop, "private String execute(String name, String rawArgs)")
i_clamp = ex.find('if ("read_file".equals(name))')
i_run = ex.find("result = tool.run(args);")
ok("execute() 里对 read_file 先夹 limit 再调工具",
   i_clamp >= 0 and i_run > i_clamp
   and "args.put(\"limit\", Math.max(1, Math.min(READ_PASS_LIMIT, want)));" in ex,
   "read_file 的 limit 没被夹住，续读提示仍会被切掉")
ok("截断说明不再只是「已截断」，要告诉模型别原样重试",
   "别原样再调一次同一个工具" in loop and "缩小范围" in loop,
   "截断提示仍是旧文案")

print()
print("== 二、ToolLoop：连着只读不写时催「该动手了」 ==")
ok("存在 READ_ONLY_NUDGE_ROUNDS 常量",
   re.search(r"private static final int READ_ONLY_NUDGE_ROUNDS\s*=\s*\d+;", loop) is not None,
   "常量缺失")
run = body_of(loop, "public String run()")
# 【1.1.76】只读计数改成 else-if 累加（进展=水位推进时清零，否则 executed>0 累加）——
# 旧字面 "if (executed > 0) readOnlyRounds++;" 已随结构改成下面的 else-if 形式。
ok("run() 统计连续只读圈数 readOnlyRounds",
   "int readOnlyRounds = 0;" in run and "} else if (executed > 0) {" in run and "readOnlyRounds++;" in run,
   "没统计只读圈数")
ok("有进展时 readOnlyRounds 清零",
   "readOnlyRounds = 0;" in body_of(run, "if (progressed)"),
   "写成功/说了正文后没清零")
ok("连续只读达到阈值时往最后一条工具结果后追加程序提示",
   "lastToolMsg.put(\"content\", prev + \"\\n\\n（程序提示：已经连着 \"" in run
   and "圈只在读文件/查资料，还没动手改任何东西" in run,
   "没有催动手提示")
ok("提示挂在工具结果上（不是另起 user 消息冒充主人）",
   "lastToolMsg = toolMsg;" in run and "messages.put(toolMsg);" in run,
   "没记最后一条 tool 消息")

print()
print("== 三、LocalChatActivity：电脑版同款【干活的速度】 ==")
ok("存在 WORK_PACE_RULE 常量",
   "private static final String WORK_PACE_RULE =" in src, "常量缺失")
mp = re.search(r"private static final String WORK_PACE_RULE\s*=\s*(.*?);", src, re.S)
pace_body = mp.group(1) if mp else ""
ok("常量与电脑版 src/persona.mjs 逐句一致",
   all(s in pace_body for s in PACE_SENTENCES),
   "缺句：" + "、".join(s[:12] for s in PACE_SENTENCES if s not in pace_body))
if PERSONA.exists():
    persona = PERSONA.read_text(encoding="utf-8")
    ok("电脑版 persona.mjs 仍是同一段原文（两边没漂）",
       all(s in persona for s in PACE_SENTENCES[1:]),
       "电脑版原文变了，手机版要同步")
st = body_of(src, "private void startTurn(String userText, List<String> images)")
i_sys = st.find("String sys = personaFor(activeSession);")
i_reason = st.find('if (!sys.contains("【思考语言】")) sys = REASONING_LANGUAGE_RULE + "\\n\\n" + sys;')
i_pace = st.find('if (!sys.contains("【干活的速度】")) sys = WORK_PACE_RULE + "\\n\\n" + sys;')
i_ctx = st.find("String systemContext = sys;")
ok("startTurn：拼在 sys 生成之后、思考语言规则之后",
   i_sys >= 0 and i_reason > i_sys and i_pace > i_reason, "拼接位置不对")
ok("startTurn：在 `String systemContext = sys;` 之前拼接（每次请求都带）",
   i_pace >= 0 and i_ctx > i_pace, "拼在 systemContext 之后，规则不会进请求")
ok("带 `!sys.contains(\"【干活的速度】\")` 防重复",
   '!sys.contains("【干活的速度】")' in src, "没有防重复判断")

print()
print("== 四、子 Agent（SubAgentTool）同样带【干活的速度】 ==")
ok("SubAgentTool 也有 WORK_PACE_RULE 常量（逐句一致）",
   "private static final String WORK_PACE_RULE =" in sub
   and all(s in sub for s in PACE_SENTENCES),
   "子 Agent 没带规则")
sp = body_of(sub, "private String systemPrompt(Job job)")
ok("systemPrompt 把 WORK_PACE_RULE 拼进去",
   "+ WORK_PACE_RULE;" in sp, "systemPrompt 没拼规则")
ok("system 消息仍用 systemPrompt(job) 构造（没被绕开）",
   'msgs.put(new JSONObject().put("role", "system").put("content", systemPrompt(job)));' in sub,
   "子 Agent 的 system 注入点变了")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
