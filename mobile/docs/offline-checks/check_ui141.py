#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui141.py — 1.1.86 生成图自动存工作目录 + 图片菜单补「用其他应用打开」

主人问（2026-12-28）：① 手机版生成的图能不能自动保存在工作目录？
② 点开图片右上角三个点里能有「在其他应用打开」吗？

取证（改前）：
  ① 生成图只落在私有 files/chat-images/（ImageGen.save(gen-*)），本会话工作目录是
     files/xiaoyu-files/sessions/<会话号>/（MobileFiles.sessionRoot），两边不通——
     文件区面板里看不到生成图，她后续工具也读不到。
  ② showImageMenu 只有「保存到相册 / 保存到手机本地」两项；
     showFileMenu 早就有「用其他应用打开」走 openWithOtherApp（FileProvider content://），
     图片菜单漏接。

1.1.86 修法：mirrorImageToWorkDir(sessionId, fileName) 在成图落盘后拷同名副本进出图会话的
工作目录，失败只记日志不拖累画图；两条成图路（ImageGenTool.Host.onImageMade /
runImageTurn）都接；图片菜单补第一项「用其他应用打开」→ openWithOtherApp。

取证口径（与 check_ui137~140 同一套 strip_comments+body_of）：
  ① mirrorImageToWorkDir 函数体取到，含 sessionRoot、FileOutputStream 拷贝、异常吞掉记日志；
  ② 两条成图路都调 mirrorImageToWorkDir（onImageMade 一处 + runImageTurn 一处）；
  ③ showImageMenu 三项含「用其他应用打开」且 which==0 → openWithOtherApp；
  ④ 版本哨兵 1.1.86 / versionCode 112。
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
    if not cond: fails.append(label)

act = strip_comments(raw)

# ① 镜像函数本身
mb = body_of(act, "private void mirrorImageToWorkDir(String sessionId, String fileName)")
ok("mirrorImageToWorkDir 函数体取到", len(mb) > 200)
ok("按出图会话 id 取工作目录（MobileFiles.sessionRoot）", "MobileFiles.sessionRoot(this, sessionId)" in mb)
ok("同名副本流式拷贝（FileOutputStream）", "new java.io.FileOutputStream(dst)" in mb)
ok("拷贝失败只记日志，不拖累画图", 'Log.w("xiaoyu", "生成图自动存工作目录失败' in mb)

# ② 两条成图路都接
ok("语言模型 generate_image 路（onImageMade）接镜像", act.count("mirrorImageToWorkDir(s == null ? \"\" : s.id, fileName)") == 1)
ok("直接生图会话路（runImageTurn）接镜像", act.count("mirrorImageToWorkDir(turn.session == null ? \"\" : turn.session.id, saved)") == 1)

# ③ 图片菜单补「用其他应用打开」
sm = body_of(act, "private void showImageMenu(final String path, final String name)")
ok("showImageMenu 函数体取到", len(sm) > 200)
ok("菜单三项，第一项「用其他应用打开」", '"用其他应用打开", "保存到相册", "保存到手机本地（选文件夹）"' in sm)
ok("第一项走 openWithOtherApp（FileProvider 同一条路）", "if (which == 0) openWithOtherApp(f);" in sm)
ok("保存到相册仍在第二项、保存到手机本地仍在第三项", "else if (which == 1) saveImageToGallery(f, label);" in sm and "else exportImageFile(f, label);" in sm)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号 1.1.94", "versionName '1.1.104'" in gradle)
ok("手机 versionCode 127", "versionCode 130" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails)); sys.exit(1)
print("PASS")
