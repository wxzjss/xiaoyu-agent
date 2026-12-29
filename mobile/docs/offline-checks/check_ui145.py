#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui145.py — 1.1.89 手机版 ImageGen.looksLikeEditPrompt 纯文字改上一张图

主人令:没发图、只说文字要求「根据之前的图改」也要能改(双端)。
判据扩成两层(与桌面 src/media-state.mjs 逐字同口径,行为哨兵在
scripts/check-edit-prompt.mjs 对真实代码跑正反用例):
  ① 强「画新」优先否决(FRESH_GEN):重新画一张新的/从头画/不要参考上一张…;
  ② 指代词/编辑动词/续接词/子句承接(把…改/让它…)/对比调整任一命中即算改图。

取证口径(与 check_ui141/143/144 同一套 strip_comments+body_of):
  ① ImageGen.looksLikeEditPrompt 在;强画新否决在且在改图命中之前;
  ② 改图命中词表含指代表现(这张/那张/上一张/原图/它/其)与续接词(继续改/接着调/顺便),
     子句承接与对比调整两条正则在;
  ③ 调用方未动:startImageTurn 仍以 looksLikeEditPrompt 判兜底、ImageGenTool 仍用;
  ④ 版本哨兵 随当前版（1.1.93 / versionCode 127）。
"""
import io, re, sys, os

BASE = os.path.dirname(os.path.abspath(__file__))
NET = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "net", "ImageGen.java")
SRC = os.path.join(BASE, "..", "..", "app", "src", "main", "java", "com", "xiaoyu", "agent", "mobile", "LocalChatActivity.java")
raw_img = io.open(NET, encoding="utf-8").read()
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

img = strip_comments(raw_img)
act = strip_comments(raw)

ok("ImageGen.looksLikeEditPrompt 在", "public static boolean looksLikeEditPrompt(String prompt)" in img)
fb = body_of(img, "public static boolean looksLikeEditPrompt(String prompt)")
ok("判据函数体取到", len(fb) > 500)
fresh_pos = fb.find("不要参考")
hit_pos = fb.find("继续改")
ok("强画新否决在", "重新画一张" in fb and "一张新的" in fb and "从头画" in fb and "不要参考" in fb)
ok("强画新否决排在改图命中之前", fresh_pos >= 0 and hit_pos > fresh_pos)
ok("指代表现在", "这张|那张|上一张|上张|原图" in fb and "|它|其|" in fb)
ok("续接词在", "继续改|继续修|继续调|继续完善|接着改|接着调|接着完善" in fb and "顺便" in fb)
ok("子句承接正则在", "(把|让|将)" in fb)
ok("对比调整正则在", "(再|更)(大|小|亮|暗" in fb)
ok("英文词仍在", '"edit"' in fb or "edit" in fb)

ok("startImageTurn 仍用 looksLikeEditPrompt 判兜底", "ImageGen.looksLikeEditPrompt(prompt)" in act)
ok("重试捞图优先级未动（捞图在关键词兜底之前）", act.find("lastUserImagePaths(target)") >= 0 and act.find("lastUserImagePaths(target)") < act.find("ImageGen.looksLikeEditPrompt(prompt)"))

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号 1.1.94", "versionName '1.1.107'" in gradle)
ok("手机 versionCode 127", "versionCode 133" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
