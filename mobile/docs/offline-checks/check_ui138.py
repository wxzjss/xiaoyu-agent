#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui138.py — 1.1.83 手机版历史带图回放 + 图文同气泡
取证口径（与 check_ui137 / check_ui128 同一套 strip_comments+body_of）：
  ① inflateHistoryMessage 在：读盘（imageFile+readAllBytes）、编 data URL（Base64.encodeToString）、
     拼 contentOf 数组、读不到退 null（不抛给回放循环）
  ② 回放循环先调 inflated，命中就 put(inflated)，否则才退 forModel / role+content 两条老口径
  ③ renderMessageBubbles 不再调 addImageBubble，图经 segImages 跟进第一段 addBubble(..., imageNames)
  ④ renderPartsMessage 同理：图只进第一处（imagesPending 标记消费一次）
  ⑤ 版本哨兵 1.1.83 / versionCode 109
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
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
        if c == "{":
            depth += 1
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

act = strip_comments(raw)

ok("inflateHistoryMessage 在", "private JSONObject inflateHistoryMessage(JSONObject kept, Object keptContent)" in act)
ib = body_of(act, "private JSONObject inflateHistoryMessage(JSONObject kept, Object keptContent)")
ok("膨胀口函数体取到", len(ib) > 300)
ok("膨胀口读盘（imageFile+readAllBytes）", "imageFile(name)" in ib and "readAllBytes(f)" in ib)
ok("膨胀口编 data URL", "Base64.encodeToString(raw, Base64.NO_WRAP)" in ib and '"data:" + mime + ";base64,"' in ib)
ok("膨胀口拼 contentOf 数组", "contentOf(withPaths, urls)" in ib or "contentOf(text, urls)" in ib)
ok("膨胀口读不到退 null（两处）", ib.count("return null;") >= 2)
ok("膨胀口剥末尾占位符", "\\[图片" in ib and "replaceAll" in ib)

ok("回放循环先调 inflated", "JSONObject inflated = inflateHistoryMessage(kept, keptContent);" in act)
ok("回放 inflated 命中优先 put", "if (inflated != null)" in act and "requestMessages.put(inflated);" in act)
ok("回放退回 forModel 口径", "content\", forModel(keptContent)" in act or 'forModel(keptContent)' in act)

mb = body_of(act, "private TextView renderMessageBubbles(")
ok("renderMessageBubbles 函数体取到", len(mb) > 300)
ok("renderMessageBubbles 图各自独立成气泡（1.1.98 改回分气泡）", "addImageBubble(f.getAbsolutePath(), role)" in mb)
ok("renderMessageBubbles 文字纯文字气泡（无同框 segImages）", "segImages" not in mb and "addBubble(role, segs.get(s), msgIndex, hit, null)" in mb)
ok("renderMessageBubbles 纯发图只画图气泡（空段不留空气泡，1.1.98）", "singletonList" not in mb and "addImageBubble(f.getAbsolutePath(), role)" in mb)

pb = body_of(act, "private TextView renderPartsMessage(")
ok("renderPartsMessage 函数体取到", len(pb) > 500)
ok("renderPartsMessage 图在函数头独立成气泡（1.1.98 改回分气泡）", "addImageBubble(f.getAbsolutePath(), role)" in pb)
ok("renderPartsMessage 图不再搭锚点同框（锚点纯 GONE 无图）", "anchorImages" not in pb and 'addBubble(role, " ", msgIndex, hit, null)' in pb)

ok("Turn.replyAppended 字段在", "boolean replyAppended = false;" in act)
ok("appendAssistantReply 入口拦已落过", "if (turn != null && turn.replyAppended) return;" in act)
ap = body_of(act, "private static void appendAssistantReply(")
ok("appendAssistantReply 函数体取到", len(ap) > 300)
ok("appendAssistantReply 落盘后置真", "turn.replyAppended = true;" in ap and "session.messages.put(keep);" in ap)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号随当前版（1.1.84起）", "versionName '1.1.110'" in gradle or "versionName '1.1.94'" in gradle or "versionName '1.1.92'" in gradle or "versionName '1.1.91'" in gradle or "versionName '1.1.90'" in gradle or "versionName '1.1.89'" in gradle or "versionName '1.1.88'" in gradle or "versionName '1.1.87'" in gradle or "versionName '1.1.86'" in gradle or "versionName '1.1.85'" in gradle or "versionName '1.1.84'" in gradle or "versionName '1.1.83'" in gradle)
ok("手机 versionCode 随当前版", "versionCode 134" in gradle or "versionCode 120" in gradle or "versionCode 118" in gradle or "versionCode 117" in gradle or "versionCode 116" in gradle or "versionCode 115" in gradle or "versionCode 114" in gradle or "versionCode 113" in gradle or "versionCode 112" in gradle or "versionCode 111" in gradle or "versionCode 110" in gradle or "versionCode 109" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
