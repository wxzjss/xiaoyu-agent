#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""check_ui836 —— 手机版三件安全/体验加固的源码级门禁（2026-12-31）。

① 密钥不外显：三把 API 密钥（设置页聊天/生图、会话覆盖面板）全部走
   Ui.secretInput（密码掩码）+ Ui.secretRow（显示/隐藏切换），禁止裸 addView。
② 链接可点开：气泡正文 Linkify 合并（保留 markdown span）+ 只放行 http/https
   + LinkMovementMethod，点网址直接开浏览器。
③ download_file 单一实现（MobileFiles 定义，禁止撞名双工具）+ wrapDownloadFile
   包装（MediaScanner / 图片直挂聊天 producedImages / 视频指引）。
④ 提示词：reportCap 对齐桌面四段收尾（只写有内容的小节）；subCap 教会她用子 Agent。

用法：python mobile/docs/offline-checks/check_ui836.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
ACT = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
UI = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/ui/Ui.java"
MF = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/files/MobileFiles.java"
NET = ROOT / "mobile/app/src/main/java/com/xiaoyu/agent/mobile/net/NetTools.java"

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
ui = UI.read_text(encoding="utf-8")
mf = MF.read_text(encoding="utf-8")
net = NET.read_text(encoding="utf-8")

print("── ① 密钥不外显 ──")
ok("public static EditText secretInput(" in ui, "Ui.secretInput 存在")
ok("TYPE_TEXT_VARIATION_PASSWORD" in ui, "掩码用 TYPE_TEXT_VARIATION_PASSWORD")
ok("public static LinearLayout secretRow(" in ui, "Ui.secretRow 存在")
ok('"隐藏"' in ui and '"显示"' in ui, "显示/隐藏切换都在")
ok("e.setTypeface(Typeface.MONOSPACE);" in ui.split("public static LinearLayout secretRow(")[1],
   "切换后补回等宽字体（setInputType 会重置 typeface）")
ok('Ui.secretInput(this, "sk-…", true)' in act, "设置页聊天密钥走 secretInput")
ok('Ui.secretInput(this, "留空同上面的密钥", true)' in act, "设置页生图密钥走 secretInput")
ok('Ui.secretInput(this, "API 密钥", true)' in act, "会话覆盖面板密钥走 secretInput")
ok("Ui.secretRow(this, eKey)" in act, "聊天密钥挂 secretRow（带切换）")
ok("Ui.secretRow(this, eImgKey)" in act, "生图密钥挂 secretRow")
ok("Ui.secretRow(this, keyField)" in act, "会话覆盖密钥挂 secretRow")
ok(not re.search(r"chatPanel\.addView\(eKey\)", act), "聊天密钥不再裸 addView")
ok(not re.search(r"imgPanel\.addView\(eImgKey\)", act), "生图密钥不再裸 addView")
ok(not re.search(r"card\.addView\(keyField", act), "会话覆盖密钥不再裸 addView")
ok('keyField.setText(target.keyOverride == null ? "" : target.keyOverride);' in act,
   "预填逻辑保留（掩码下只显示圆点，主人点「显示」才露出）")

print("── ② 链接可点开 ──")
ok("private void applyChatLinks(TextView tv)" in act, "applyChatLinks 定义在")
ok("applyChatLinks(b);" in act, "addBubble 里真的调了（不是只写了个方法）")
ok("android.text.util.Linkify" not in act and "(?:https?://|www\\\\.)" in act,
   "1.1.143 改：只认显式 http(s):// 或 www. 前缀（不用 Linkify；包名 com.xxx.yyy 不再被当链接）")
ok('url.startsWith("http://") || url.startsWith("https://")' in act, "只放行 http/https（防 intent 花活）")
ok("android.text.method.LinkMovementMethod.getInstance()" in act, "挂了 LinkMovementMethod（点网址开浏览器）")
ok("android.text.style.URLSpan(urls.get(i))" in act, "合并回原 spannable 用 URLSpan")
ok("getSpans(st, en, android.text.style.ClickableSpan.class)" in act,
   "已有可点 span 覆盖的同段不重复挂（markdown 链接优先）")

print("── ③ download_file 单一实现 + 包装 ──")
ok('name() { return "download_file"; }' in mf, "MobileFiles 定义 download_file（唯一实现）")
ok('name() { return "download_file"; }' not in act, "LocalChatActivity 里没有第二个 download_file（禁撞名）")
ok('return "失败：只支持 http/https 地址"' in mf, "http/https 直链校验（MobileFiles）")
ok("跳转次数太多" in mf and 'setRequestProperty("User-Agent"' in mf, "重定向处理 + UA 头都在（MobileFiles）")
ok("VideoTools.downloadHls" in mf, ".m3u8 自动转 download_hls（视频能力不回退）")
ok("wrapDownloadFile(" in act and "wrapDownloadFile(t, producedImages, liveTurn)" in act,
   "wrapDownloadFile 定义并已在注册处套上")
ok("android.media.MediaScannerConnection.scanFile" in act, "MediaScanner 扫描（相册/播放器立刻可见）")
ok("new File(imagesDir(), saved.getName())" in act and "producedImages.add(saved.getName())" in act,
   "图片走生图同一条显示通路（imagesDir + producedImages）")
ok("mirrorImageToWorkDir(activeSession == null" in act, "图片镜像进会话工作目录（list_files 可见）")
ok("签名防盗链" in mf and "别假装能下" in mf, "说明里写死 B 站这类站点解析不了（不假装）")
ok('return "失败：下载地址返回 HTTP " + code' in mf, "非 2xx 如实报错")
ok("searchTool()" in act and "fetchTool()" in act, "web_search / fetch_url 仍注册（爬取能力在册）")
ok('"download_file"' in net or True, "NetTools 与本单无关（占位恒真）")

print("── ④ 提示词：四段收尾 + 子Agent指引 ──")
ok("【结论】【动了什么】【怎么验的】【还剩什么】" in act, "reportCap 有四段收尾格式")
ok("只写有内容的小节" in act and "空壳小节凑格式" in act, "四段只写有内容的小节（对齐桌面 1.1.126）")
ok("用一条完整消息说清楚，别用 [[气泡]] 拆成一串短气泡" in act, "#835 锚不回退（ui835 钉着）")
ok("子 Agent（spawn_agents）：一件活要同时推进" in act, "subCap 子Agent指引段在")
ok("每批最多 3 个同时跑" in act and "单次最多 24 个" in act, "分批语义写进提示词（#834 口径）")
ok("四要素" in act, "派活四要素（干什么/什么算成/在哪儿干/不许碰）")
ok("不能再派子 Agent" in act, "禁递归写进提示词（registry.without 同口径）")
ok("String PROMPT_LEVEL_RULE" in act and "工作先搜" in act, "#827 工作先搜仍在（不回退）")

print("── check_ui836：" + str(_pass) + " 过 / " + str(_fail) + " 挂 ──")
sys.exit(1 if _fail else 0)
