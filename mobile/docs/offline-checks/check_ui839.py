#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui839 —— 手机版档位表同步 + 防息屏 门禁（2027-01-01）。

① 手机 knownThinkingLevels 同步桌面 1.1.130 官方表：
   · deepseek-v4 / v4.1 / v4-pro / v4-flash → OFF/LOW/HIGH/MAX（含「最高」——主人实测
     手机版 deepseek-v4.1-flash-1214 没有最高档，根因是这行没同步、落回不含 max 的保底）；
   · gpt-6.2-sol/astra → LOW..MAX（无关）；gpt-6.1-terra / gpt-6-luna → 含关全档；
   · glm-5.3/5.4 → LOW/HIGH/MAX；kimi-k3 系 → LOW/HIGH/MAX；minimax-m4/m3 → LOW..MAX。
② 防息屏（主人令「阻止息屏」）：
   · 跑轮期间 FLAG_KEEP_SCREEN_ON（setBusy busy 加、空闲清）；
   · TurnService PARTIAL_WAKE_LOCK 时限 10→30 分钟 + WifiLock 防息屏降频断流 + onDestroy 释放。

用法：python mobile/docs/offline-checks/check_ui839.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
TURN = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/TurnService.java"

_pass = 0
_fail = 0


def ok(cond, name, extra=""):
    global _pass, _fail
    if cond:
        _pass += 1
        print("  [ok] " + name)
    else:
        _fail += 1
        print("  [!!] " + name + ((" —— " + str(extra)[:200]) if extra else ""))


act = ACT.read_text(encoding="utf-8")
turn = TURN.read_text(encoding="utf-8")

print("── ① 手机档位表同步（deepseek-v4 补上最高档） ──")
ok('id.equals("deepseek-v4") || id.startsWith("deepseek-v4.")' in act, "S1 deepseek-v4 家族表行在")
ok("ThinkingLevel.OFF, ThinkingLevel.LOW,\n                    ThinkingLevel.HIGH, ThinkingLevel.MAX};" in act,
   "S2 deepseek-v4 = OFF/LOW/HIGH/MAX（含 MAX，无 medium）")
ok('id.equals("gpt-6.2-sol")' in act and 'id.equals("gpt-6.2-astra")' in act, "S3 gpt-6.2 家族表行在")
ok('id.equals("gpt-6.1-terra")' in act and 'id.equals("gpt-6-luna")' in act, "S4 terra/luna 表行在")
ok('id.equals("glm-5.3")' in act and 'id.equals("glm-5.2")' in act, "S5 GLM 表行在")
ok('id.startsWith("kimi-k3")' in act and 'id.equals("kimi-k2.7-code")' in act, "S6 Kimi 表行在")
ok('id.equals("minimax-m4")' in act and 'id.equals("minimax-m3")' in act, "S7 MiniMax 表行在")
ok("GENERIC(ThinkingLevel.OFF, ThinkingLevel.LOW, ThinkingLevel.MEDIUM, ThinkingLevel.HIGH,\n                ThinkingLevel.ULTRA)" in act,
   "S8 保底集仍不含 max（与桌面 1.1.92 收窄同口径，不误列）")

print("── ② 防息屏 ──")
ok("FLAG_KEEP_SCREEN_ON" in act and act.count("FLAG_KEEP_SCREEN_ON") >= 2, "S9 跑轮亮屏：add/clear 都在")
busy_sec = act[act.find("private void setBusy(boolean busy)"):act.find("private void setBusy(boolean busy)") + 1200]
ok("if (busy) {" in busy_sec and "addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)" in busy_sec,
   "S10 setBusy(busy) 时加亮屏标志")
ok("WAKE_TIMEOUT_MS = 30 * 60 * 1000L" in turn, "S11 wake 时限抬到 30 分钟")
ok("WifiLock" in turn and "WIFI_MODE_FULL_HIGH_PERF" in turn, "S12 WifiLock 防息屏断 Wi-Fi")
ok("wifiLock.isHeld()) wifiLock.release()" in turn, "S13 onDestroy 释放 wifiLock")

print("── check_ui839：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
