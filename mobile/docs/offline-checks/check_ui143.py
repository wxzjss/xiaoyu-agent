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
ok("捞图函数体取到", len(ib) > 200)
ok("捞图读存档 images[]", 'm.optJSONArray("images")' in ib)
ok("捞图取最后一张", "arr.optString(arr.length() - 1, \"\")" in ib)
ok("捞图经 imageFile 换绝对路径", "imageFile(name)" in ib and "return f.getAbsolutePath();" in ib)
ok("捞不到回空串", 'return "";' in ib)

sb = body_of(act, "private void startImageTurn(String userText, List<String> images)")
ok("startImageTurn 函数体取到", len(sb) > 1000)
ok("重试分支调 lastUserImagePath", "else if (userText == null)" in sb and "lastUserImagePath(target)" in sb)
ok("捞图在关键词兜底之前（存档图优先）", sb.find("lastUserImagePath(target)") >= 0 and sb.find("lastUserImagePath(target)") < sb.find("looksLikeEditPrompt(prompt)"))
ok("关键词兜底保留（纯文字那句回落）", sb.count("looksLikeEditPrompt(prompt)") >= 2)
ok("重试提示词仍取存档纯文字", "prompt = lastUserPlainText(target);" in sb)
ok("正常发送带图分支未动", "!keptNames.isEmpty()" in sb)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号 1.1.87", "versionName '1.1.87'" in gradle)
ok("手机 versionCode 113", "versionCode 113" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
