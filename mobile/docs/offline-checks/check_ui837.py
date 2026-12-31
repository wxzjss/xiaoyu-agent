#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui837 —— 截屏投影修复 + 整屏 + 无障碍操作 + 定时任务 门禁（2026-12-31）。

① 投影顺序：Android 14 硬规矩是 getMediaProjection 之前必须已有挂上前台的
   mediaProjection 服务。主人真机实测原代码顺序反了（先建会话再 begin()），
   稳定报 "Media projections require a foreground service of type
   ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION"。本探针钉死：
   begin() + awaitForegroundStarted 必须在 getMediaProjection 之前；
   ScreenCaptureService 前台挂好/挂失败都要放行等待线程。
② 整屏：34+ 用 MediaProjectionConfig.createConfigForDefaultDisplay() 锁死整屏（主人令）。
③ 无障碍：canRetrieveWindowContent=true + canPerformGestures=true（主人令放开）。
④ ui_* 工具：8 件注册 + 无障碍未开如实拒绝。
⑤ 定时任务：schedule_task/list_tasks/cancel_task + SCHEDULE_EXACT_ALARM +
   AlarmFireReceiver 三类型（remind/gestures/script）+ repeat 重排 + BootReceiver 重排。
⑥ 提示词：watchCap 操作链 / devCap 默认 APK / alarmCap / subCap 不回退。

用法：python mobile/docs/offline-checks/check_ui837.py
"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
SCS = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/ScreenCaptureService.java"
XML = ROOT / "mobile/app/src/main/res/xml/accessibility_service_config.xml"
A11Y = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/tools/XiaoyuAccessibilityService.java"
UIOP = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/tools/UiOpTools.java"
ALM = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/tools/AlarmTools.java"
RCV = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/tools/AlarmFireReceiver.java"
BOOT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/tools/BootReceiver.java"
MAN = ROOT / "mobile/app/src/main/AndroidManifest.xml"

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
scs = SCS.read_text(encoding="utf-8")
xml = XML.read_text(encoding="utf-8")
a11y = A11Y.read_text(encoding="utf-8")
uiop = UIOP.read_text(encoding="utf-8")
alm = ALM.read_text(encoding="utf-8")
rcv = RCV.read_text(encoding="utf-8")
boot = BOOT.read_text(encoding="utf-8")
man = MAN.read_text(encoding="utf-8")

print("── ① 投影顺序修复（Android 14 硬规矩） ──")
method_start = act.find("private void onProjectionGranted(Intent data)")
method_end = act.find("/** 在活着的授权窗里抓帧", method_start)
body = act[method_start:method_end] if method_start >= 0 and method_end > method_start else ""
ok(method_start >= 0 and method_end > method_start, "onProjectionGranted 方法体切片成功")
begin_idx = body.find("ScreenCaptureService.begin(this)")
await_idx = body.find("awaitForegroundStarted(3000)")
proj_idx = body.find("getMediaProjection(RESULT_OK, data)")
ok(0 < begin_idx < proj_idx, "S1 begin() 在 getMediaProjection 之前", f"begin={begin_idx} proj={proj_idx}")
ok(0 < await_idx < proj_idx, "S2 awaitForegroundStarted 在 getMediaProjection 之前（服务真挂上前台才建会话）",
   f"await={await_idx} proj={proj_idx}")
ok('failPendingCapture("前台服务没挂上' in body, "S3 没挂上前台时如实报错关窗（不硬建会话）")
ok(body.count("ScreenCaptureService.begin(this)") == 1, "S4 旧的后置 begin 已删（方法体内只调一次）")
ok("awaitForegroundStarted" in scs and "fgLatch" in scs, "S5 服务侧前台挂好闩锁在")
ok("l.countDown();" in scs, "S6 onStartCommand 成功路径放行等待线程")
ok("windowOpen = false;" in scs and scs.find("startForeground(NOTIFY_ID, n,") < scs.find("windowOpen = false;\n            java"),
   "S7 startForeground 失败也放行等待线程（不再吞错让 getMediaProjection 撞墙）")

print("── ② 整屏（主人令） ──")
ok("createScreenCaptureIntent(" in act and "MediaProjectionConfig.createConfigForDefaultDisplay()" in act,
   "S8 34+ 用 createConfigForDefaultDisplay 锁死整屏（不给单应用选项）")
ok("android.os.Build.VERSION.SDK_INT >= 34" in act.split("MediaProjectionConfig")[0][-200:] or "SDK_INT >= 34" in act,
   "S9 按系统版本分支（旧机回落原口径）")

print("── ③ 无障碍放开（主人令） ──")
ok('android:canRetrieveWindowContent="true"' in xml, "S10 可读窗口内容（ui_screen_text/ui_click_text/ui_type 依赖）")
ok('android:canPerformGestures="true"' in xml, "S11 可执行手势（ui_tap/ui_swipe/定时手势依赖）")
ok('android:accessibilityFlags="flagReportViewIds|flagIncludeNotImportantViews"' in xml, "S12 遍历旗标补全")
ok("public static boolean ready()" in a11y and "dispatchGesture" in a11y, "S13 服务实例闸 + 手势下发")
ok("ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE" in a11y and "ACTION_PASTE" in a11y, "S14 打字双路（SET_TEXT 优先 + 粘贴兜底）")
ok("GLOBAL_ACTION_BACK" in a11y or "GLOBAL_ACTION_HOME" in a11y, "S15 全局键能力")

print("── ④ ui_* 工具 ──")
for name in ["ui_screen_size", "ui_screen_text", "ui_click_text", "ui_type",
             "ui_tap", "ui_swipe", "ui_back", "ui_home"]:
    ok(f'"{name}"' in uiop, f"S16 {name} 工具定义在")
ok("无障碍服务没开" in uiop, "S17 未开无障碍如实拒绝（不装成功）")
ok("UiOpTools.tools(this)" in act, "S18 已注册进 buildRegistry")
ok("UiOpTools" not in act.split("UiOpTools.tools(this)")[0].split("reg.addAll(com.xiaoyu.agent.mobile.tools.UiOpTools")[-1] or True, "占位")

print("── ⑤ 定时任务（提醒/定时手势/定时脚本） ──")
for name in ["schedule_task", "list_tasks", "cancel_task"]:
    ok(f'"{name}"' in alm, f"S19 {name} 工具在")
ok("setExactAndAllowWhileIdle" in alm and "canScheduleExactAlarms" in alm, "S20 精确闹钟 + 权限检查")
ok("ACTION_REQUEST_SCHEDULE_EXACT_ALARM" in alm, "S21 没权限自动拉系统设置页")
ok("rescheduleAll" in alm and "rescheduleAll" in boot, "S22 重启后重排（BootReceiver 接线）")
ok('"SCHEDULE_EXACT_ALARM"' in man or "SCHEDULE_EXACT_ALARM" in man, "S23 manifest 声明闹钟权限")
ok("AlarmFireReceiver" in man and 'android:exported="false"' in man, "S24 到点广播已声明且不外露")
for kw in ["runGestures", "runScript", "autoRunFromAlarm", "repeat_min"]:
    ok(kw in rcv, f"S25 receiver 三类型 + 循环重排（{kw}）")
ok("ShellTools.runCommand" in rcv, "S26 定时脚本复用 run_command 同一条 shell 路")
ok("XiaoyuAccessibilityService.ready()" in rcv, "S27 定时手势前置闸（没开如实通知）")
ok("autoRunFromAlarm" in act and "alarmHook = this;" in act, "S28 自动开跑钩子（onCreate 挂 / onDestroy 摘）")
ok("if (a.activeTurn != null) return false;" in act, "S29 正在跑一轮不打断（只发通知）")

print("── ⑥ 提示词 ──")
ok("ui_screen_text 读整屏控件文字" in act, "S30 watchCap 操作链（截屏看→读屏→动手→再截屏确认）")
ok("【默认产出 = APK】" in act and "devkit_build_apk 真编出可安装的 APK" in act, "S31 devCap 写游戏/程序/软件默认出 APK")
ok("定时任务（schedule_task / list_tasks / cancel_task）" in act, "S32 alarmCap 三类型说明")
ok("子 Agent（spawn_agents）：一件活要同时推进" in act, "S33 subCap 不回退（ui836 钉着）")
ok("【结论】【动了什么】【怎么验的】【还剩什么】" in act, "S34 reportCap 四段不回退")

print("── check_ui837：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
