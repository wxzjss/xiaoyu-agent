#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# check_ui150.py — 已退役说明（原独立底行哨兵，1.1.98 起口径已改）
# 1.1.96 的独立底行（showWaitRow/pinWaitRowIfNeeded）已整套删除；现行口径见 check_ui152：
# 等待字画进占位气泡、首字替换、段完起尾巴气泡。本文件只守门旧底行下线 + 版本随版。
import io, re, sys, os
BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
G = os.path.join(BASE, "..", "..", "app", "build.gradle")
raw = io.open(SRC, encoding="utf-8").read()
def strip_comments(s):
    s = re.sub(r"/\*.*?\*/", "", s, flags=re.S)
    s = re.sub(r"//.*", "", s)
    return s
fails = []
def ok(label, cond):
    print(("OK   " if cond else "NG   ") + label)
    if not cond: fails.append(label)
act = strip_comments(raw)
ok("旧独立底行已下线：无 View waitRow; 字段", "View waitRow;" not in act)
ok("旧独立底行已下线：无 showWaitRow 方法定义", "private void showWaitRow" not in act)
ok("旧独立底行已下线：无 pinWaitRowIfNeeded 方法定义", "private void pinWaitRowIfNeeded" not in act)
ok("旧独立底行已下线：tickTurn 不再调 pin", "pinWaitRowIfNeeded(turn);" not in act)
ok("新口径：段末等待气泡 showSegWaitBubble 在册", "private boolean showSegWaitBubble(Turn turn, Seg seg)" in act)
ok("新口径：占位气泡初值 WAIT_TEXT 在册", 'addBubble("assistant", WAIT_TEXT)' in act)
gradle = io.open(G, encoding="utf-8").read()
ok("版本号 1.1.104", "versionName '1.1." + "104'" in gradle)
ok("versionCode 130", "versionCode 130" in gradle)
print()
if fails:
    print("FAIL %d 条" % len(fails)); sys.exit(1)
print("PASS（退役守门）")
