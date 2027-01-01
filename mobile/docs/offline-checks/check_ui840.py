#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui840 —— 截屏授权框后台死等修复 + 提示词口径（2027-01-01）。

主人实测：她切到微信后要弹截屏授权框 → 小鱼在后台，安卓拦后台起 Activity →
工具线程死等 120 秒 → 像挂了。
修：requestProjectionAndWait 入口先查 TurnService.isForeground()，不在前台立刻秒回
人话（别再等）；watchCap 教「切走前先在前台截一张建授权窗（30 分钟复用）」。
"""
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
        _fail += 1; print("  [!!] " + name + ((" —— " + str(extra)[:180]) if extra else ""))


act = ACT.read_text(encoding="utf-8")
fn = act.find("private String requestProjectionAndWait(String mode, int frames, int intervalMs)")
head = act[fn:fn + 1600]
ok(fn > 0, "S1 requestProjectionAndWait 定位成功")
ok("TurnService.isForeground()" in head, "S2 入口先查前台标记")
ok("截屏授权框只能在小鱼界面前台弹出" in head, "S3 秒回人话（说明后台被拦、别死等）")
ok("先把我切回前台再调一次 screen_capture" in head, "S4 给出可行动指引（切回前台/先建授权窗）")
ok("切走之前先在小鱼前台截一张" in head, "S5 指引切走前先建授权窗")
ok("截屏授权框只能在小鱼界面前台弹出" in act.split("帮主人玩游戏/操作别的 App 的循环")[1][:600],
   "S6 watchCap 提示词同步口径")
fn2 = act.find("private void finishProjectionGranted(")
seg = act[fn:fn2] if fn2 > fn else ""
ok("new Thread(" in seg and seg.find("new Thread(") < seg.find("awaitForegroundStarted(3000)"),
   "S7 awaitForegroundStarted 在工作线程里（不在主线程死等）")
ok("ui.post(() -> {" in seg and "finishProjectionGranted(mpm, fData, mode)" in seg,
   "S8 挂好后再回主线程建会话（finishProjectionGranted）")
ok(fn2 > 0 and "getMediaProjection(RESULT_OK, data)" in act[fn2:fn2 + 1500], "S9 建会话主体移到 finishProjectionGranted")
ok("读屏优先·能读就不截" in act and "不要截屏" in act, "S10 提示词：读屏优先，能读就不截")
print("── check_ui840：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
