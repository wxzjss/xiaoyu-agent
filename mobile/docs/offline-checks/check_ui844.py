#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui844 —— 启动手机版默认进一个新会话（2027-01-01）。"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"

_pass = 0
_fail = 0


def ok(cond, name, extra=""):
    global _pass, _fail
    if cond:
        _pass += 1; print("  [ok] " + name)
    else:
        _fail += 1; print("  [!!] " + name + ((" —— " + str(extra)[:160]) if extra else ""))


a = ACT.read_text(encoding="utf-8")
lh = a[a.find("private void loadHistory()"):]
lh = lh[:12000]
ok("启动小鱼Agent手机版时默认进一个新会话" in a, "S1 注释标明主人令")
ok("activeSession = selected != null ? selected : loaded.get(0);" not in a, "S2 不再自动打开上次会话")
ok("Session fresh = (selected != null && isBlankDraft(selected)) ? selected : null;" in lh,
   "S3 上次是空会话则复用（不堆空壳）")
ok("fresh = new Session(UUID.randomUUID().toString(), new JSONArray());" in lh, "S4 否则新建空白会话")
ok("activeSession = fresh;" in lh, "S5 启动选中新会话")
ok("fresh.updatedAt = System.currentTimeMillis();" in lh, "S6 新会话 updatedAt 置新（排列表最前）")
ok("sessions.addAll(loaded);" in lh, "S7 旧会话照常保留可切回")

print("── check_ui844：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
