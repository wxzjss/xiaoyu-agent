#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui143.py — 1.1.87 手机版生图重试丢参考图修复

主人报：连图带文字发给生图模型，失败点「重试」后出的图不是参考图要求的。
取证：retryLast → startTurn(null, null) → startImageTurn else 分支：
  ① prompt = lastUserPlainText(target) 只取纯文字并剥 [图片] 占位；
  ② keptNames 空 → 「主人这次带来的图」分支（9913 行一带）走不到；
  ③ 只剩 looksLikeEditPrompt 关键词兜底拿 lastImage（最近一张图），
     不带关键词纯文字重画、带了可能拿错图冒充。
而主人第一次发的图一直存着：发送时落盘 chat-images/ 并把裸名记进存档
用户消息 images[]（9756/9913 行一带落盘处）。

取证口径（与 check_ui137/138 同一套 strip_comments+body_of）：
  ① lastUserImagePath 在：倒序找带 images[] 的用户消息、取最后一张、
     经 imageFile 换绝对路径；
  ② startImageTurn 重试分支（userText == null）调 lastUserImagePath 且
     排在 looksLikeEditPrompt 关键词兜底之前；
  ③ 关键词兜底分支保留（存档没带图才回落）；
  ④ 版本哨兵 1.1.87 / versionCode 113。

【1.1.88 翻转注记】主人令多图全量：捞图主口径升级为 lastUserImagePaths
（全量、截断 16，见 check_ui144）；单数版 lastUserImagePath 保留为
委托薄封装（取全量最后一张）。本文件随之改守：单数版仍在且委托全量、
重试分支调复数全量版且仍排在关键词兜底之前、版本随当前版。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
raw = io.open(SRC, encoding="utf-8").read()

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

ok("lastUserImagePath 在", "private String lastUserImagePath(Session session)" in act)
ib = body_of(act, "private String lastUserImagePath(Session session)")
ok("捞图单数版函数体取到", len(ib) > 80)
ok("捞图单数版委托全量版", "lastUserImagePaths(session)" in ib)
ok("捞图全量版在（1.1.88 主口径）", "private List<String> lastUserImagePaths(Session session)" in act)
fb = body_of(act, "private List<String> lastUserImagePaths(Session session)")
ok("全量版读存档 images[]", 'm.optJSONArray("images")' in fb)
ok("全量版经 imageFile 换路径", "imageFile(name)" in fb and "out.add(f.getAbsolutePath())" in fb)

sb = body_of(act, "private void startImageTurn(String userText, List<String> images)")
ok("startImageTurn 函数体取到", len(sb) > 1000)
ok("重试分支调全量捞图", "else if (userText == null)" in sb and "lastUserImagePaths(target)" in sb)
ok("捞图在关键词兜底之前（存档图优先）", sb.find("lastUserImagePaths(target)") >= 0 and sb.find("lastUserImagePaths(target)") < sb.find("looksLikeEditPrompt(prompt)"))
ok("关键词兜底保留（纯文字那句回落）", sb.count("looksLikeEditPrompt(prompt)") >= 2)
ok("重试提示词仍取存档纯文字", "prompt = lastUserPlainText(target);" in sb)
ok("正常发送带图分支未动", "!keptNames.isEmpty()" in sb)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号随当前版（1.1.94）", "versionName '1.1.111'" in gradle or "versionName '1.1.94'" in gradle or "versionName '1.1.92'" in gradle or "versionName '1.1.91'" in gradle or "versionName '1.1.90'" in gradle or "versionName '1.1.89'" in gradle or "versionName '1.1.88'" in gradle or "versionName '1.1.87'" in gradle)
ok("手机 versionCode 随当前版", "versionCode 137" in gradle or "versionCode 120" in gradle or "versionCode 118" in gradle or "versionCode 117" in gradle or "versionCode 116" in gradle or "versionCode 115" in gradle or "versionCode 114" in gradle or "versionCode 113" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
