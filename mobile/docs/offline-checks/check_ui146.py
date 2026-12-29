#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui146.py — 1.1.90 手机版插话对齐电脑版（步骤边界 drain，不 abort）

主人反馈「手机版好像还是不能像电脑版那样可以插话」。取证（改前）：
  · 发送按钮忙时只有停止（1417 行 activeTurn != null → stopTurn），
    send() 首行 busy 直接 return，【输入框的话无处可去】；
  · ToolLoop 全文无信箱口，run() 每圈只在开头问取消，没有步骤边界取话；
  · 电脑版样板：agent.mjs:2271 每圈请求模型之前 drainSteps →
    appendInboxMessage（4228 行 _steer/_atChars/at），2926 行收尾兜底。

本版口径：
  ① ToolLoop.SteerProvider/SteerItem + steer() 挂接口在（可为 null 老行为）；
  ② run() 每圈在 askOnce 之前 drainSteerIntoMessages，字段 _steer/_atChars/at，
     同条（at+正文）判重不推第二份；
  ③ 结论圈兜底：收流后还有插话 → 结论记一份进 messages、continue 下一圈；
  ④ LocalChatActivity：Turn.steerInbox（CopyOnWrite）+ steerConsumed，
     发送按钮忙时 queueSteerIfDraft 分流（有草稿入箱、空草稿走停止，生图轮不接），
     send() 忙时同样分流，runTurn 挂 .steer(...)，子 Agent 不挂；
  ⑤ appendSteerArchive 三路共用幂等：正常收尾（appendAssistantReply 内）、
     失败收尾（finalizeFailedTurn）、停止且无回复时（stopTurn else 分支）；
  ⑥ 版本哨兵 随当前版（1.1.93 / versionCode 127）。

取证口径同 check_ui137/138/141/143/144：strip_comments + body_of。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
LOOP = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "net", "ToolLoop.java")
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
raw_loop = io.open(LOOP, encoding="utf-8").read()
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

loop = strip_comments(raw_loop)
act = strip_comments(raw)

ok("SteerProvider 接口在", "public interface SteerProvider" in loop)
ok("SteerItem 类在", "public static final class SteerItem" in loop)
sb = body_of(loop, "public ToolLoop steer(SteerProvider provider)")
ok("steer() 挂接口真赋值", len(sb) > 60 and "this.steerProvider = provider;" in sb)

runb = body_of(loop, "public String run() throws Exception")
ok("run() 函数体取到", len(runb) > 2000)
ok("run() 每圈 askOnce 前 drain", "drainSteerIntoMessages();" in runb
   and runb.find("drainSteerIntoMessages();") < runb.find("askOnce(round == 0"))
ok("结论圈兜底 drain 在", "java.util.List<SteerItem> late = drainSteerIntoMessages();" in runb)
ok("兜底命中后 continue 下一圈", "if (late != null && !late.isEmpty() && canContinue" in runb
   and "\n                    continue;" in runb)
ok("兜底结论先记一份进 messages", 'messages.put(new JSONObject()' in runb and '.put("content", text));' in runb)

db = body_of(loop, "private java.util.List<SteerItem> drainSteerIntoMessages()")
ok("drainSteerIntoMessages 函数体取到", len(db) > 500)
ok("drain 推 user 消息带 _steer/_atChars/at", '.put("role", "user")' in db
   and '.put("_steer", true)' in db and '.put("at", it.at)' in db
   and 'msg.put("_atChars", it.atChars)' in db)
ok("drain 同条判重（at+正文）", 'm.optBoolean("_steer", false)' in db
   and 'm.optLong("at", 0L) == it.at' in db and "it.text.equals(m.optString(\"content\", \"\"))" in db)
ok("drain 没挂接口返回空表", "if (steerProvider == null) return out;" in db)

ok("Turn.steerInbox 是 CopyOnWrite", "CopyOnWriteArrayList<com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem>" in act
   and "steerInbox = new java.util.concurrent.CopyOnWriteArrayList<>()" in act)
ok("Turn.steerConsumed/steerAppended 在", "steerConsumed" in act and "boolean steerAppended = false;" in act)

qb = body_of(act, "private boolean queueSteerIfDraft()")
ok("queueSteerIfDraft 函数体取到", len(qb) > 300)
ok("queueSteerIfDraft 空草稿返回 false", "if (text.isEmpty()) return false;" in qb)
ok("queueSteerIfDraft 生图轮不接", "turn.imageTurn" in qb)
ok("queueSteerIfDraft 入箱带 atChars", "turn.steerInbox.add(new com.xiaoyu.agent.mobile.net.ToolLoop.SteerItem(text, at, atChars));" in qb)

btn = body_of(act, "sendBtn.setOnClickListener(v -> {")
ok("发送按钮忙时分流在", "queueSteerIfDraft()" in btn and "stopTurn();" in btn)

sendb = body_of(act, "private void send()")
ok("send() 忙时分流插话", "queueSteerIfDraft();" in sendb and "return;" in sendb)

ok("runTurn 挂 .steer 信箱", ".steer(() -> drainSteerInbox(turn));" in act)

ab = body_of(act, "private static void appendSteerArchive(Session session, Turn turn)")
ok("appendSteerArchive 函数体取到", len(ab) > 400)
ok("appendSteerArchive 幂等只写一次", "turn.steerAppended" in ab)
ok("appendSteerArchive 落 _steer 消息", '.put("_steer", true)' in ab and 'session.messages.put(msg);' in ab)
ok("appendSteerArchive 同条判重", 'm.optBoolean("_steer", false)' in ab and "it.text.equals(flatText(m.opt(\"content\")))" in ab)

aar = body_of(act, "private static void appendAssistantReply(Session session, Turn turn, String reply)")
ok("正常收尾经 appendAssistantReply 落插话", "appendSteerArchive(session, turn);" in aar)

ffb = body_of(act, "private void finalizeFailedTurn(Turn turn, String error)")
ok("失败收尾补写插话", "appendSteerArchive(turn.session, turn);" in ffb)

stb = body_of(act, "private void stopTurn()")
ok("停止无回复时补写插话", "} else {" in stb and "appendSteerArchive(turn.session, turn);" in stb)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号 1.1.94", "versionName '1.1.111'" in gradle)
ok("手机 versionCode 127", "versionCode 137" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
