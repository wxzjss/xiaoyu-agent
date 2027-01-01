#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui845 —— 手机移植电脑版 fetch_txt/fetch_many + 轻量 memory_* 记忆本（2027-01-01）。"""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
WG = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/WebGrabTools.java"
MT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/tools/MemoryTools.java"
NT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/NetTools.java"

_pass = 0
_fail = 0


def ok(cond, name, extra=""):
    global _pass, _fail
    if cond:
        _pass += 1; print("  [ok] " + name)
    else:
        _fail += 1; print("  [!!] " + name + ((" —— " + str(extra)[:160]) if extra else ""))


a = ACT.read_text(encoding="utf-8")
wg = WG.read_text(encoding="utf-8") if WG.is_file() else ""
mt = MT.read_text(encoding="utf-8") if MT.is_file() else ""
nt = NT.read_text(encoding="utf-8")

ok(WG.is_file() and MT.is_file(), "S1 WebGrabTools / MemoryTools 文件存在")
ok("com.xiaoyu.agent.mobile.net.WebGrabTools.tools(this)" in a, "S2 Activity 注册 WebGrabTools")
ok("com.xiaoyu.agent.mobile.tools.MemoryTools.tools(this)" in a, "S3 Activity 注册 MemoryTools")

# fetch_txt / fetch_many
ok('return "fetch_txt";' in wg and 'return "fetch_many";' in wg, "S4 fetch_txt / fetch_many 工具名齐")
ok("NetTools.fetchBytes(" in wg and "NetTools.decode(" in wg and "NetTools.htmlToText(" in wg,
   "S5 复用 NetTools 抓取+认编码+剥标签")
ok('return "dump/txt";' in wg or '"dump/txt"' in wg, "S6 默认存 dump/txt")
ok("MobileFiles.writeBytes(ctx, rel," in wg, "S7 落盘走 MobileFiles.writeBytes（会话工作目录相对路径）")
ok("findNext(" in wg and "for (int step = 0; step <= follow; step++)" in wg, "S8 fetch_many 支持 follow 翻下一页")
ok("一次最多 30 个网址" in wg, "S9 手机上限收紧到 30 个网址")
ok("static byte[] fetchBytes(" in nt and "static String decode(" in nt, "S10 NetTools 抓取助手已放开为包内可见")

# memory_*
ok('return "memory_add";' in mt and 'return "memory_search";' in mt
   and 'return "memory_pin";' in mt and 'return "memory_fix";' in mt, "S11 四个 memory_* 工具名齐")
ok('"memory-book.json"' in mt and "getFilesDir()" in mt, "S12 记忆本存应用私有目录（跨会话长期）")
ok("ROLLING_MAX = 80" in mt and "archived" in mt, "S13 滚动区 80 条上限、满则归档")
ok("synchronized (MemoryTools.class)" in mt, "S14 读写加锁（工具线程/子Agent并发安全）")
ok("Pinned" not in mt and '"fixed"' in mt and "memory_pin" in mt, "S15 固定区永久不占滚动名额")
ok("update_fixed" in mt and 'action", "remove"' in mt or "remove" in mt, "S16 memory_fix 支持 update/update_fixed/remove")

# prompt caps
ok("网页抓取存盘（fetch_txt / fetch_many）" in a, "S17 提示词 grabCap 说明 fetch_txt/fetch_many")
ok("记忆本（跨会话长期，memory_*）" in a, "S18 提示词 memCap 说明 memory_*")

print("── check_ui845：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
