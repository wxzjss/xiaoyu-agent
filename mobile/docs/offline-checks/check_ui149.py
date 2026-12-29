#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui149.py — 1.1.98 手机版静默更新弹窗修复

主人原话：「1.1.93 启动时没有自动弹出弹窗提示更新，但手动点检查更新是有检查出新版本的，
不知道 1.1.94 是不是也一样」；追问「下载更新是走的快速的渠道吗？比如说国内镜像还是其他什么渠道」。

取证（LocalChatActivity.java + net/Updater.java）：
  · 静默检查只在 onCreate postDelayed 2500ms 触发一次，暖启动切回不触发；
  · 静默路先 u.download() 下完整包再弹窗，慢/失败/被回收全吞异常（catch Throwable ignored）；
  · 静默路不设 updateBusy，与手动 checkUpdateManually 互抢；
  · 检查以前只查 api.github.com 直连、无渠道兜底（墙了就失败）；
    本版双端同步多渠道：直连API → gh-proxy API → gh-proxy 网页 → ghproxy.net 网页 →
    GitHub 网页兜底（2026-12-29 本机 curl 实测可用性：直连 0.66s、gh-proxy API 0.79s 均 200，
    网页口 200；ghfast.top 的 API/网页实测 DNS 解析失败 exit 6，不列进检查表，
    它在下载表里保留原位）。下载仍走镜像轮换 ghfast.top → gh-proxy.com →
    ghproxy.net → GitHub 直连（Updater.MIRROR_PREFIX，顺序照抄电脑端实测排序）。

本版口径：
  · checkUpdateSilently 加节流戳 K_UPD_CHECKED_AT（两小时）+ 占 updateBusy；
  · 查到新版立刻弹窗：已下好（existingApk 验过）直接 install，没下好接 checkUpdateManually 下载流；
  · onResume 末尾也 postDelayed 触发一次静默检查（节流挡住狂查）；
  · Updater 镜像顺序与检查直连口径不变（本版不改 Updater.java）；
  · 版本哨兵随版（1.1.101 / versionCode 127 时绿）。

取证口径同 check_ui148：strip_comments + body_of。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
UPD = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "net", "Updater.java")
G = os.path.join(BASE, "..", "..", "app", "build.gradle")
raw = io.open(SRC, encoding="utf-8").read()
upd = io.open(UPD, encoding="utf-8").read()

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

act = strip_comments(raw)

# ── 节流常量 ──────────────────────────────────────────────────────
ok("节流键 K_UPD_CHECKED_AT 在", 'K_UPD_CHECKED_AT = "updCheckedAt"' in act)
ok("节流窗 UPD_CHECK_GAP_MS 两小时", "UPD_CHECK_GAP_MS = 2L * 3600L * 1000L" in act)

# ── 静默检查函数体 ────────────────────────────────────────────────
cs = body_of(act, "private void checkUpdateSilently()")
ok("checkUpdateSilently 函数体取到", len(cs) > 600)
ok("节流：读戳未满窗直接 return", "sp.getLong(K_UPD_CHECKED_AT" in cs and "UPD_CHECK_GAP_MS" in cs)
ok("节流：拿到版本号才打戳（1.1.107：查前打戳会烧窗）", "putLong(K_UPD_CHECKED_AT" in cs and cs.index('finfo.remoteVersion == null') < cs.index("putLong(K_UPD_CHECKED_AT") and "remoteVersion.isEmpty()" in cs)
ok("占闸 updateBusy=true", "updateBusy = true;" in cs)
ok("无更新/异常都还闸（1.1.107：回调开头统一还闸）", cs.count("updateBusy = false") >= 1)
ok("弹窗前先还闸（post 回调第一句还闸再弹窗）", re.search(r"updateBusy = false;.*?if \(destroyed\) return;", cs, re.S) is not None)
ok("已下好走 existingApk 验包", "existingApk(finfo.remoteVersion)" in cs)
ok("未下好接手动下载流", "checkUpdateManually();" in cs)
ok("已下好直接 install", "u2.install(ready)" in cs)
ok("旧口径已删：静默路不再直接 download", "u.download(info" not in cs)

# ── 触发点：冷启动 + 回前台各一 ──────────────────────────────────
ok("onCreate 冷启动触发仍在", act.count("postDelayed(this::checkUpdateSilently, 2500)") >= 1)
rs = body_of(act, "protected void onResume()")
ok("onResume 函数体取到", len(rs) > 600)
ok("onResume 回前台也触发静默检查", "postDelayed(this::checkUpdateSilently, 2500)" in rs)

# ── Updater 口径：下载镜像表 + 检查多渠道 ─────────────────────────
ok("检查走 api.github.com", "https://api.github.com/repos/" in upd)
mi = upd.find("MIRROR_PREFIX")
ok("镜像表取到", mi >= 0)
tail = upd[mi:mi + 400] if mi >= 0 else ""
ok("下载镜像顺序 ghfast→gh-proxy→ghproxy→直连", '"https://ghfast.top/"' in tail and '"https://gh-proxy.com/"' in tail and '"https://ghproxy.net/"' in tail)
ci = upd.find("CHECK_CHANNELS")
ok("检查渠道表在", ci >= 0)
ctail = upd[ci:ci + 1200] if ci >= 0 else ""
ok("检查渠道含直连API(api)", '"api"' in ctail)
ok("检查渠道含 gh-proxy API", "gh-proxy.com/https://api.github.com" in ctail)
ok("检查渠道含 gh-proxy 网页", "gh-proxy.com/https://github.com" in ctail and "releases/latest" in ctail)
ok("检查渠道含 ghproxy.net 网页", "ghproxy.net/https://github.com" in ctail)
ok("检查渠道含 GitHub 网页兜底", "https://github.com/" in ctail)
chk = body_of(upd, "public Info check()")
ok("check() 函数体取到", len(chk) > 800)
ok("check 按速度排序遍历渠道（1.1.111）", "orderedChannels()" in chk and "chanKey(ch)" in chk)
ok("check 网页渠道走 fetchVersionTag 抠 tag", "fetchVersionTag(ch)" in chk)
ok("check 问到即停（1.1.111：不再问完所有渠道）", "break;" in chk and "chanOk(chanKey(ch)" in chk)
ok("check 全挂才报检查失败且拼各渠道错因", "所有渠道都没查到" in chk and "errs.append" in chk)
ft = body_of(upd, "private static String fetchVersionTag")
ok("fetchVersionTag 函数体取到", len(ft) > 400)
ok("fetchVersionTag 只读终点URL抠/tag/", "/tag/" in ft and "getURL()" in ft)

# ── 版本哨兵 ──────────────────────────────────────────────────────
gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.101", "versionName '1.1.111'" in gradle)
ok("versionCode 137", "versionCode 137" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
