#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui838 —— 手机版子Agent可用性 + 插话跑位 + 断流丢失 + 自改APK 门禁（2027-01-01）。

① 子路线程栈：主人实测子 Agent 全部报 StackOverflowError（ART 默认栈 ~1MB）——
   子路线程与主轮线程一律用 ToolLoop.WORK_STACK_BYTES(32MB) 四参构造创建。
② 插话跑位：插话是回复生成期间被消费的，存档顺序必须先插话后回复
   （原代码先落回复再落插话，插话气泡跑到最新位置）。
③ 断流/失败丢失：失败收尾的 half 用全量口径（含隐藏段）——主人实测长串多气泡
   回复断流后全部消失只剩重试气泡（隐藏段被 assembledText 可见口径跳过 → half 空
   → keepHalf=false → 气泡整批摘）。
④ 派活提示词对齐电脑版：该派就派门槛 + 四要素 + 取名 + 回来核验。
⑤ 自改 APK：self_apk_extract/self_apk_repack（zip 层）注册，dex 红线写死。

用法：python mobile/docs/offline-checks/check_ui838.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
LOOP = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ToolLoop.java"
SUB = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/SubAgentTool.java"
SELF = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/self/SelfApkTools.java"

_pass = 0
_fail = 0


def ok(cond, name, extra=""):
    global _pass, _fail
    if cond:
        _pass += 1
        print("  [ok] " + name)
    else:
        _fail += 1
        print("  [!!] " + name + ((" —— " + str(extra)[:220]) if extra else ""))


act = ACT.read_text(encoding="utf-8")
loop = LOOP.read_text(encoding="utf-8")
sub = SUB.read_text(encoding="utf-8")
selfapk = SELF.read_text(encoding="utf-8")

print("── ① 子路线程栈（StackOverflowError 根治） ──")
ok("WORK_STACK_BYTES" in loop and "32L * 1024L * 1024L" in loop, "S1 ToolLoop.WORK_STACK_BYTES=32MB 常量在")
ok('new Thread(null, () -> {\n                    job.result = runOne(job, deadline);' in sub
   or re.search(r"new Thread\(null, \(\) -> \{[\s\S]{0,200}runOne\(job, deadline\)", sub) is not None,
   "S2 子路线程用四参构造（带栈大小）")
ok("ToolLoop.WORK_STACK_BYTES" in sub, "S3 子路线程引用共享栈常量")
ok('new Thread(null, () -> runTurnInSession(turn), "local-chat",' in act,
   "S4 主轮线程同口径大栈（防同样溢出）")

print("── ② 插话不再跑位 ──")
m_start = act.find("private static void appendAssistantReply(Session session, Turn turn, String reply)")
m_end = act.find("/** 【1.1.13 抽】失败收尾", m_start)
body = act[m_start:m_end] if m_start >= 0 and m_end > m_start else ""
ok(body != "", "S5 appendAssistantReply 切片成功")
steer_idx = body.find("appendSteerArchive(session, turn);")
put_idx = body.find("session.messages.put(keep);")
ok(0 < steer_idx < put_idx, "S6 先落插话再落回复（插话在存档里位于回复之前）",
   f"steer={steer_idx} put={put_idx}")

print("── ③ 断流/失败不丢内容 ──")
ok("String assembledText(boolean includeHidden)" in act, "S7 assembledText 全量口径变体在")
ok('String half = turn.assembledText(true);' in act, "S8 失败收尾 half 用全量口径（隐藏段不丢）")
ok('String partial = turn.assembledText(true);' in act, "S9 停止收尾 partial 同口径")
ok("_failParts != null && _failParts.length() > 0" in act,
   "S10 正文空但段里有思考/工具/子卡痕迹也落盘（过程不蒸发）")
ok("if (s.hidden && !includeHidden) continue;" in act, "S11 正常收尾展示口径不变（默认仍跳过隐藏段）")

print("── ④ 派活提示词对齐电脑版 ──")
ok("【什么时候该派】" in sub and "你只收结论，自己不读原文" in sub, "S12 spawn_agents 描述带该派就派门槛")
ok("【派活四要素】" in sub and "不许碰什么" in sub, "S13 四要素在工具描述里")
ok("【给名字】" in sub and "xx鱼" in sub, "S14 取名惯例（xx鱼）在工具描述里")
ok("【回来要核】" in sub and "抽查核验" in sub, "S15 回来核验口径")
ok("【该派就派】要读 5 个以上文件的排查" in act, "S16 subCap 该派就派门槛（对齐电脑版存活门槛）")
ok("【取名】每个子 Agent 取个「xx鱼」式短名" in act, "S17 subCap 取名惯例")
ok("【别过度】一步能完、或几步强依赖顺序的活，自己干更快" in act, "S18 防滥用口径保留")

print("── ⑤ 自改 APK（zip 层） ──")
ok('"self_apk_extract"' in selfapk and '"self_apk_repack"' in selfapk, "S19 两件工具在")
ok("ApkSigner.signV2" in selfapk and "debug.key.der" in selfapk, "S20 v2 签名复用内置同证书（可覆盖装）")
ok("verifyBuiltApk" in selfapk, "S21 封口自检（装不上不交付）")
ok("dex（代码）" in selfapk and ("改不了" in selfapk or "不在此列" in selfapk), "S22 dex 红线写死（不假装能改代码）")
ok("SelfApkTools.tools(this)" in act, "S23 已注册进 buildRegistry")
ok("self_apk_extract 提取" in act, "S24 devCap 改自己口径在")

print("── check_ui838：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
