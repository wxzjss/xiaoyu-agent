#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui843 —— 手机 say 发语音→语音气泡（不是 mp3 文件）（2027-01-01）。"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
SAY = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/voice/SayTool.java"

_pass = 0
_fail = 0


def ok(cond, name, extra=""):
    global _pass, _fail
    if cond:
        _pass += 1; print("  [ok] " + name)
    else:
        _fail += 1; print("  [!!] " + name + ((" —— " + str(extra)[:160]) if extra else ""))


ok(SAY.is_file(), "S1 SayTool.java 存在")
say = SAY.read_text(encoding="utf-8") if SAY.is_file() else ""
a = ACT.read_text(encoding="utf-8")

ok('return "say";' in say, "S2 工具名是 say")
ok("EdgeTts.synthesize(" in say and "VoiceStore.newSpeech(" in say, "S3 SayTool 用 EdgeTts 合成并写进 VoiceStore")
ok("host.onVoiceMade(" in say, "S4 合成后回调 onVoiceMade 挂进本轮")
ok("语音气泡" in say and "不要用 send_file 发" in say, "S5 工具说明写明语音气泡、禁止 send_file 发 mp3")
ok('ToolRegistry.define("say"' in say and '"text"' in say, "S6 参数定义 text/voice")

ok("new com.xiaoyu.agent.mobile.voice.SayTool(this," in a, "S7 Activity 注册 SayTool 进注册表")
ok("K_TTS_VOICE, com.xiaoyu.agent.mobile.net.EdgeTts.DEFAULT_VOICE" in a, "S8 默认嗓子读设置里选好的那档")
ok("private void onVoiceMade(String fileName, int durationMs, Turn liveTurn)" in a
   and "liveTurn.producedVoices.add(vo);" in a and "liveTurn.curSeg().voices.add(vo);" in a,
   "S9 onVoiceMade 记进本轮与当前段")
ok("final List<JSONObject> producedVoices" in a, "S10 Turn.producedVoices 存在")
ok(re.search(r"Seg|final List<JSONObject> voices = new java\.util\.concurrent\.CopyOnWriteArrayList<>\(\);", a)
   is not None and "int drawVoices = 0;" in a, "S11 Seg.voices/drawVoices 存在")
ok('p.put("voices", va);' in a, "S12 partsJson 按段存 voices")
ok("while (seg.drawVoices < seg.voices.size())" in a and "addVoiceBubble(vo, \"assistant\")" in a,
   "S13 干活中实时画语音气泡")
ok("private View addVoiceBubble(JSONObject vo, String role)" in a
   and "com.xiaoyu.agent.mobile.voice.VoiceBubble.create(" in a, "S14 addVoiceBubble 用 VoiceBubble 语音条")
ok('JSONArray pVoices = part.optJSONArray("voices");' in a and "addVoiceBubble(vo, role);" in a,
   "S15 历史重放按段落画语音气泡")
ok("发语音（say）" in a and "不要用 send_file 发 .mp3/.m4a 音频文件冒充语音" in a,
   "S16 提示词 voiceCap 写明用 say、禁止发 mp3 文件")
ok("图片、文件和语音气泡会自动各自成气泡" in a, "S17 气泡说明提到语音气泡")
ok(len(re.findall(r"seg\.drawVoices = 0;", a)) >= 3, "S18 drawVoices 三处重置齐（重画/清场/清段）")

gc = a[a.find("private void gcVoiceFiles()"):a.find("private void gcVoiceFiles()") + 1500]
ok('m.optJSONArray("parts")' in gc and 'optJSONArray("voices")' in gc and 'keep.add(' in gc, "S19 gcVoiceFiles 收集 parts.voices（删会话不误删别会话语音）")
ok("boolean _hasVoice = false;" in a, "S20 只有语音没文字的消息重载不跳过")
print("── check_ui843：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
