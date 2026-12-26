# -*- coding: utf-8 -*-
"""
1.1.31 哨兵（纯 Python 静态断言，不需要真机/模拟器）：

  主人：「小鱼Agent手机版的思考链怎么还是英文？就不能像电脑版一样吗？」

  根因：电脑版 src/persona.mjs 有 REASONING_LANGUAGE_RULE（【思考语言】思考过程
  必须用中文写），每次请求拼进 system；手机版从来没有这条。

  ① LocalChatActivity 新增 REASONING_LANGUAGE_RULE 常量（逐字对齐电脑版四句）；
  ② startTurn 里 `String sys = personaFor(activeSession);` 之后、`String systemContext = sys;`
     之前，把规则拼在 sys 最前（人设之前），且带 `!sys.contains("【思考语言】")` 防重复；
  ③ 子 Agent（net/SubAgentTool.java）的 systemPrompt 同样带上这段规则
     （同一模型，不带照样英文想）。

  防回归：三段全在，且位置顺序正确。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
SUB = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/net/SubAgentTool.java"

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


src_raw = SRC.read_text(encoding="utf-8")
src = strip_comments(src_raw)
sub = strip_comments(SUB.read_text(encoding="utf-8"))

# 电脑版原句（逐句对照，要求手机版一字不差）
RULE_SENTENCES = [
    "【思考语言】思考过程（reasoning / thinking）必须全部用中文写，不许出现英文段落。",
    "推理步骤、自问自答、中间判断、删改计划，一律中文。",
    "最终回答也用中文。",
    "例外：代码、命令行、路径、变量名、报错原文、专有名词照原样，不要翻译也不要音译。",
]

print("== 一、LocalChatActivity：思考语言规则常量 ==")
ok("存在 REASONING_LANGUAGE_RULE 常量",
   "private static final String REASONING_LANGUAGE_RULE =" in src,
   "常量缺失")
m = re.search(r"private static final String REASONING_LANGUAGE_RULE\s*=\s*(.*?);", src, re.S)
rule_body = m.group(1) if m else ""
ok("常量四句与电脑版 src/persona.mjs 逐字一致",
   all(s in rule_body for s in RULE_SENTENCES),
   "缺句：" + "、".join(s[:12] for s in RULE_SENTENCES if s not in rule_body))

print()
print("== 二、startTurn：规则拼在 system 最前 ==")
i_sys = src.find("String sys = personaFor(activeSession);")
i_rule = src.find('if (!sys.contains("【思考语言】")) sys = REASONING_LANGUAGE_RULE + "\\n\\n" + sys;')
i_ctx = src.find("String systemContext = sys;")
ok("在 `String sys = personaFor(activeSession);` 之后拼接规则",
   i_sys >= 0 and i_rule > i_sys, "没在 sys 生成后拼接")
ok("在 `String systemContext = sys;` 之前拼接（后续能力说明都挂在它后面）",
   i_rule >= 0 and i_ctx > i_rule, "拼接位置在 systemContext 之后，规则不会进请求")
ok("带 `!sys.contains(\"【思考语言】\")` 防重复（人设自带时不再叠一遍）",
   '!sys.contains("【思考语言】")' in src, "没有防重复判断")
ok("规则拼在 sys 最前（REASONING_LANGUAGE_RULE + \"\\n\\n\" + sys）",
   'REASONING_LANGUAGE_RULE + "\\n\\n" + sys' in src, "不是拼在人设前面")

print()
print("== 三、子 Agent（SubAgentTool）同样带思考语言规则 ==")
ok("SubAgentTool 也有 REASONING_LANGUAGE_RULE 常量（四句逐字一致）",
   "private static final String REASONING_LANGUAGE_RULE =" in sub
   and all(s in sub for s in RULE_SENTENCES),
   "子 Agent 没带规则，思考链仍会英文")
ok("systemPrompt 把规则拼在最前",
   'return REASONING_LANGUAGE_RULE + "\\n\\n"\n                + "你是小鱼（一个手机 AI 助手）派出的子 Agent' in sub,
   "systemPrompt 没拼规则")
ok("system 消息仍用 systemPrompt(job) 构造（没被绕开）",
   'msgs.put(new JSONObject().put("role", "system").put("content", systemPrompt(job)));' in sub,
   "子 Agent 的 system 注入点变了")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
