#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
check_ui144.py — 1.1.88 手机版生图多图参考对齐电脑版

主人问「带多张图呢」→ 令「改」。取证（改前）：
  · ImageGen.edit 只有单张签名、multipart 单个 image 字段；
  · startImageTurn 正常发送只取 keptNames 最后一张，重试捞图
    （lastUserImagePath）也只取存档 images[] 最后一张；
  · 存档 images[] 本来全量存着，只是生图这条路没用全。
电脑版 1.1.81 已定口径：/images/edits 支持 1~16 张，字段 image/image[]
（单张 image、多张 image[]，本机 A6 双图实测 200），顺序即发送顺序。

取证口径（与 check_ui137/138/141/143 同一套 strip_comments+body_of）：
  ① ImageGen.MAX_REF_IMAGES = 16 在；
  ② ImageGen.editMulti 在：空图抛错、count 取 min(上限)、
     单张字段 image、多张字段 image[]、逐张写 part 保顺序；
  ③ edit 单张签名保留且委托 editMulti（generate_image 单图路不动）；
  ④ startImageTurn：正常发送 keptNames 全量进 refPaths（截断 16）、
     重试调 lastUserImagePaths 全量、占位气泡按 refPaths 空判；
  ⑤ lastUserImagePaths 在：读存档 images[] 全量、截断 16、imageFile 换路径；
     lastUserImagePath 单数版仍在（委托全量取最后一张，兼容旧哨兵）；
  ⑥ runImageTurn 收 List<String> 并调 editMulti；Turn.imageRefPath 是 List；
  ⑦ 版本哨兵 1.1.88 / versionCode 114。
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

ok("ImageGen.MAX_REF_IMAGES=16 在", "public static final int MAX_REF_IMAGES = 16;" in img)

mb = body_of(img, "public static byte[] editMulti(")
ok("editMulti 函数体取到", len(mb) > 600)
ok("editMulti 空图抛错", "images.isEmpty()" in mb and "IllegalArgumentException" in mb)
ok("editMulti 上限截断", "Math.min(images.size(), MAX_REF_IMAGES)" in mb)
ok("editMulti 单张字段 image", 'count > 1 ? "image[]" : "image"' in mb)
ok("editMulti 逐张 part 保顺序", "for (int i = 0; i < count; i++)" in mb and "images.get(i)" in mb)

eb = body_of(img, "public static byte[] edit(String base, String key, String model, String prompt,")
ok("edit 单张签名保留且委托 editMulti", len(eb) > 200 and "return editMulti(base, key, model, prompt, imgs, names);" in eb)

sb = body_of(act, "private void startImageTurn(String userText, List<String> images)")
ok("startImageTurn 函数体取到", len(sb) > 1000)
ok("正常发送 keptNames 全量进 refPaths（截断16）", "Math.min(keptNames.size()," in sb and "com.xiaoyu.agent.mobile.net.ImageGen.MAX_REF_IMAGES);" in sb)
ok("重试调 lastUserImagePaths 全量", "lastUserImagePaths(target)" in sb)
ok("占位气泡按 refPaths 空判", "refPaths.isEmpty() ? \"正在画图…\" : \"正在改图…\"" in sb)
ok("lastImage 仍记最后一张（续改语义不变）", "target.lastImage = newest;" in sb)

pb = body_of(act, "private List<String> lastUserImagePaths(Session session)")
ok("lastUserImagePaths 函数体取到", len(pb) > 300)
ok("捞图读存档 images[] 全量", 'm.optJSONArray("images")' in pb)
ok("捞图截断 16 保顺序", "Math.min(arr.length()," in pb and "arr.optString(k, \"\")" in pb)
ok("捞图经 imageFile 换路径", "imageFile(name)" in pb and "out.add(f.getAbsolutePath())" in pb)

sp = body_of(act, "private String lastUserImagePath(Session session)")
ok("lastUserImagePath 单数版保留（委托全量）", len(sp) > 80 and "lastUserImagePaths(session)" in sp)

rb = body_of(act, "private void runImageTurn(")
ok("runImageTurn 收 List<String> refPaths", "private void runImageTurn(Turn turn, String prompt, String model, String base, String key, List<String> refPaths)" in act)
ok("runImageTurn 调 editMulti", "ImageGen.editMulti(" in rb and "readAllBytes(rf)" in rb)
ok("Turn.imageRefPath 是 List", "List<String> imageRefPath = new ArrayList<>();" in act)

gradle = io.open(os.path.join(BASE, "..", "..", "app", "build.gradle"), encoding="utf-8").read()
ok("手机版本号 1.1.94", "versionName '1.1.100'" in gradle)
ok("手机 versionCode 126", "versionCode 126" in gradle)

print()
if fails:
    print("FAIL %d 条" % len(fails))
    sys.exit(1)
print("PASS")
