# -*- coding: utf-8 -*-
"""
1.1.141 哨兵：手机版「运行中（activeTurn != null）点不开的按钮」全量审计后的口径。

主人原话：「把小鱼Agent手机版所有的运行中不能点开的按钮都看一下，是否真的有必要？」

审计结论：
  · 本轮 url / body 在发送时已固化（new Turn 拍好），改会话 override（模型/思考档位）、
    人设、语音档、设置、加号面板里这些只在「下一句」生效的东西，不需要把按钮在忙时锁死；
    相册/拍照选完只挂 pendingImages（轮末由 endLiveTurn 自动发）；导入文件只插草稿。
    → 统一放开（1.1.141）。
  · 单活引擎（一个 activeTurn 绑定当前会话/界面）下，会动运行中历史或会话绑定的动作仍然必须拦：
    切会话 / 新建会话 / 删会话·清空 / 删消息 / 重生成 / 录音 / 重试。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
SRC = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"

passed = 0
failed = 0


def check(tag, cond, desc):
    global passed, failed
    if cond:
        passed += 1
        print("OK   " + tag + " " + desc)
    else:
        failed += 1
        print("FAIL " + tag + " " + desc)


raw = SRC.read_text(encoding="utf-8")


def strip_comments(t):
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    t = re.sub(r"//[^\n]*", "", t)
    return t


def body_of(text, name):
    m = re.search(r"(?m)^[ \t]*(?:private|public|protected|static|final|synchronized"
                  r"|abstract|native|[ \t])*[\w\.<>\[\],\?]+[ \t]+" + re.escape(name) + r"[ \t]*\(", text)
    if not m:
        raise SystemExit("找不到方法 " + name)
    i = text.index("(", m.end() - 1)
    depth = 0
    while i < len(text):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                break
        i += 1
    j = text.index("{", i)
    depth = 0
    k = j
    while k < len(text):
        if text[k] == "{":
            depth += 1
        elif text[k] == "}":
            depth -= 1
            if depth == 0:
                return text[j + 1:k]
        k += 1
    raise SystemExit("方法大括号不配平 " + name)


src = strip_comments(raw)

# ── A. 已放开：不该再有 activeTurn 忙时闸 ──
busy = strip_comments(body_of(raw, "setBusy"))
check("A1", "modelBtn.setEnabled(true);" in busy and "modelBtn.setEnabled(!busy)" not in busy,
      "顶栏模型按钮不再跟 busy 一起禁用")

unlocked = [
    ("showSelfMade", "她的本事面板"),
    ("showPersonaSheet", "会话人设"),
    ("showGlobalPersonaSheet", "全局人设"),
    ("showVoiceSheet", "语音档位"),
    ("showSessionModel", "会话模型选择"),
    ("pickImage", "相册选图"),
    ("takePhoto", "拍照"),
    ("showSettings", "设置"),
    ("showDefaultThinkingSheet", "全局默认思考档位"),
    ("pickTextDocument", "导入文件"),
    ("pickMemoryFile", "记忆导入"),
    ("previewImportedText", "导入预览/插入草稿"),
]
for name, label in unlocked:
    b = strip_comments(body_of(raw, name))
    check("A-" + name, "activeTurn" not in b, label + "：忙时不再拦截（" + name + " 内无 activeTurn）")

# 思考档位/会话模型 override 的具体子闸（方法体内的 lambda 分支也在 body 里）
st = strip_comments(body_of(raw, "showSessionThinking"))
check("A-think-apply", "activeTurn != null || activeSession != sess" not in st
      and "if (activeSession != sess) return;" in st,
      "思考档位面板选中后能落 override（不再被 activeTurn 吞掉）")
check("A-think-repaint", "activeTurn != null" not in st, "思考档位面板探完重画不被 activeTurn 挡")
sm = strip_comments(body_of(raw, "setSessionModel"))
check("A-model-apply", "if (activeSession != target) return;" in sm and "activeTurn" not in sm,
      "会话模型 override 落盘不再被 activeTurn 挡（保留会话归属校验）")

# ── B. 必须保留：单活引擎/动运行中历史的仍拦 ──
kept = [
    ("selectSession", "切会话"),
    ("newSession", "新建会话"),
    ("clearSession", "清空会话"),
    ("deleteMessage", "删单条消息"),
    ("regenerate", "重新生成"),
    ("beginRecording", "录音"),
    ("retryLast", "重试"),
]
for name, label in kept:
    b = strip_comments(body_of(raw, name))
    check("B-" + name, "activeTurn" in b, label + "：忙时仍拦（单活引擎/改运行中历史）")

check("B-switch", src.count("等这一轮说完再切会话") >= 2
      and "session != activeSession && activeTurn != null" in src,
      "侧边栏/选会话的切会话仍拦并提示")

print("\n结果：%d 过 / %d 败" % (passed, failed))
sys.exit(1 if failed else 0)
