# -*- coding: utf-8 -*-
"""
看图 / 文件预览 / 存相册 三项新交互的静态哨兵（2026-12-23 1.1.8 加）。

守的是一条容易「改了一半」的链路：
  A. 点聊天里的图 → 打开全屏查看器（不再是直接弹保存面板）；长按 → 弹菜单
  B. 全屏查看器：有缩放控件、挂到 root、返回键先收它
  C. 保存到相册：API29+ 走 MediaStore（Pictures/小鱼Agent，IS_PENDING），
     API≤28 才申请 WRITE_EXTERNAL_STORAGE，旧路用 MediaScanner 收进相册
  D. 文件区：点一下打开预览（不再直接导出），长按菜单里有「保存到手机本地」和「删除」
  E. 文件导出按扩展名定 MIME、写原始字节（不再写死 text/plain / 拒二进制）
断言一律先剥注释再看代码。
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = ROOT / "LocalChatActivity.java"
ZOOM = ROOT / "ZoomImageView.java"


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text: str, name: str) -> str:
    # 要求返回类型/修饰符打头，绝不能只凭「前面有个词」——否则 `else writeToGalleryQ(...)`
    # 这种调用点也会被当成定义（第一版就栽在 C2 上：抓到的是 saveImageToGallery 里那行调用）。
    pattern = (r"(?m)^[ \t]*(?:(?:public|private|protected|static|final|synchronized"
               r"|abstract|native)\s+)*(?:void|boolean|int|long|float|double|String|[A-Z][\w.<>\[\],?]*)[ \t]+"
               + re.escape(name) + r"[ \t]*\(")
    m = re.search(pattern, text)
    if not m:
        raise SystemExit("源码里找不到方法定义 " + name)
    i = m.end() - 1
    depth = 0
    while i < len(text):
        if text[i] == "(":
            depth += 1
        elif text[i] == ")":
            depth -= 1
            if depth == 0:
                break
        i += 1
    j = text.find("{", i)
    if j < 0:
        raise SystemExit("方法 " + name + " 没有函数体")
    depth = 0
    k = j
    while k < len(text):
        if text[k] == "{":
            depth += 1
        elif text[k] == "}":
            depth -= 1
            if depth == 0:
                return text[j + 1:k]
        k += 1
    raise SystemExit("方法 " + name + " 的大括号不配平")


raw = SRC.read_text(encoding="utf-8")
src = strip_comments(raw)
results = []


def check(tag, cond, ok_msg, bad_msg):
    results.append(bool(cond))
    print(("OK   " if cond else "FAIL ") + tag + " " + (ok_msg if cond else bad_msg))


# A. 气泡图片：点一下放大，长按弹菜单
bubble = body_of(raw, "addBubble") if False else raw
check("A1", re.search(r"iv\s*\.setOnClickListener\s*\(\s*v\s*->\s*openImageViewer\s*\(\s*imgPath", src),
      "图片气泡点一下进入全屏查看器", "图片气泡点一下没有调用 openImageViewer")
check("A2", re.search(r"showImageMenu\s*\(\s*imgPath\s*,\s*imgName\s*\)", src),
      "图片气泡长按会弹保存菜单", "图片气泡长按没有弹 showImageMenu")

# B. 查看器
viewer = body_of(raw, "openImageViewer")
check("B1", "ZoomImageView" in viewer and "loadImageInto" in viewer,
      "全屏查看器用 ZoomImageView 载入原图", "查看器没用缩放控件或没载图")
check("B2", re.search(r"root\s*\.\s*addView\s*\(\s*layer", viewer),
      "查看器挂在 root 上", "查看器没有挂到 root")
check("B3", ZOOM.is_file() and "ScaleGestureDetector" in strip_comments(ZOOM.read_text(encoding="utf-8"))
      and "onDoubleTap" in strip_comments(ZOOM.read_text(encoding="utf-8")),
      "缩放控件支持双指捏合 + 双击", "ZoomImageView 缺失或不支持缩放")
back = body_of(raw, "onBackPressed")
idx_viewer = back.find("viewerOpen")
idx_sheet = back.find("sheetOpen")
check("B4", idx_viewer >= 0 and idx_sheet >= 0 and idx_viewer < idx_sheet,
      "返回键先关查看器再关面板", "返回键顺序不对（查看器没优先收）")

# C. 保存到相册
gal = body_of(raw, "saveImageToGallery")
check("C1", "REQ_GALLERY_PERM" in gal and "WRITE_EXTERNAL_STORAGE" in gal,
      "旧系统才申请写外存权限", "保存到相册没有处理旧系统权限")
q = body_of(raw, "writeToGalleryQ")
check("C2", "MediaStore.Images.Media.RELATIVE_PATH" in q and "IS_PENDING" in q
      and "DIRECTORY_PICTURES" in q and "小鱼Agent" in q,
      "API29+ 走 MediaStore 写 Pictures/小鱼Agent", "MediaStore 分支不对")
legacy = body_of(raw, "writeToGalleryLegacy")
check("C3", "MediaScannerConnection.scanFile" in legacy and "DIRECTORY_PICTURES" in legacy,
      "API≤28 写公共目录并通知媒体扫描", "旧系统保存路径不对")
perm = body_of(raw, "onRequestPermissionsResult")
check("C4", "REQ_GALLERY_PERM" in perm,
      "权限回调里续上保存到相册", "onRequestPermissionsResult 没接 REQ_GALLERY_PERM")

# D. 文件区（【1.1.11 改】带两层重载：无参转给 showFileArea(java.io.File)，正文在带参那层）
#    直接用带参签名定位，案卷里既有目录下钻也有文件预览/长按菜单
_m = re.search(r"(?m)^[ \t]*private\s+void\s+showFileArea\s*\(\s*java\.io\.File", raw)
if not _m:
    raise SystemExit("源码里找不到 showFileArea(java.io.File dir)")
_i = raw.find("{", _m.end())
_d = 0
_k = _i
while _k < len(raw):
    if raw[_k] == "{":
        _d += 1
    elif raw[_k] == "}":
        _d -= 1
        if _d == 0:
            break
    _k += 1
fa = raw[_i + 1:_k]
check("D1", "openFilePreview(target)" in fa and "beginExportFromFiles(target.getName())" in fa,
      "文件行点一下打开预览，长按菜单里才有导出", "文件区点击/长按绑定不对")
check("D2", "保存到手机本地" in fa and "confirmDeleteFile" in fa,
      "长按菜单含保存到手机本地 + 删除", "长按菜单缺项")
check("D4", "showFileArea(target)" in fa and "返回上一级" in fa,
      "文件夹点进去逐层浏览，并有返回上一级", "文件夹点了进不去 / 没有返回上一级")
prev = body_of(raw, "openFilePreview")
check("D3", "readImportedAny(in, name, null, PREVIEW_TEXT_LIMIT)" in prev and "isImageFileName" in prev,
      "预览分流：图片进查看器、文本/PDF/Word 走提取", "文件预览分流不对")

# E. 导出按 MIME 写字节
exp = body_of(raw, "exportLocalFile")
check("E1", "mimeOfName(name)" in exp and "pendingExportFile" in exp and '"text/plain"' not in exp,
      "导出按扩展名定 MIME、流式拷文件", "导出还在写死 text/plain 或没接文件")
res = body_of(raw, "onActivityResult")
check("E2", "REQ_FILE_EXPORT" in res and "pendingExportFile" in res,
      "保存面板回来流式拷 pendingExportFile", "onActivityResult 没接 REQ_FILE_EXPORT")

# F. 聊天气泡 Markdown 加粗（1.1.10 修：**字** 之前原样打出星号）
md_file = ROOT / "ChatMd.java"
md_raw = md_file.read_text(encoding="utf-8")
# addBubble 有多个重载，body_of 抓到的是最上面那个转发壳；直接查真实 setText 行
check("F1", "b.setText(me || err ? content : ChatMd.render(content));" in raw,
      "气泡正文：助手消息过 ChatMd，用户/错误气泡原样", "addBubble 没接 Markdown 加粗渲染")
check("F2", "b.setText(me || err ? stripped : ChatMd.render(stripped));" in raw,
      "去图片占位符后的正文也过渲染", "stripped 分支没渲染")
# 【1.1.23 改】流式改成先过 BubbleSplit.stripForStream 再 ChatMd.render（把 [[气泡]] 标记换成换行）
# 【1.1.28 改】零宽字符：流式/恢复/收尾都先 ChatMd.stripInvisible 再 render；语义断言不锁字面
# 【1.1.76 改】收尾预渲染只放拆好的第一段（_firstSeg），不再把含 [[气泡]] 的全文 setText
# ↑ 进单个气泡——旧字面 ChatMd.render(_visReply) 会让含标记全文冻在屏上（流式大气泡）。
# 【1.1.106 修哨兵】tickTurn 差分渲染后 stripForStream 先落到 _plainPart/_plainPrev 变量再 render，
# 字面嵌套调用 ChatMd.render(BubbleSplit.stripForStream( 已不存在——断言改认「归一化后 render」
# 的等价语义：stripForStream(...) 赋值给变量、且该变量被 ChatMd.render( 消费。
check("F3", raw.count("ChatMd.render(") >= 4
      and (("ChatMd.render(BubbleSplit.stripForStream(" in raw)
           or ("BubbleSplit.stripForStream(part)" in raw and "ChatMd.render(_plainPart)" in raw
               and "BubbleSplit.stripForStream(_prevShown)" in raw and "ChatMd.render(_add)" in raw))
      and re.search(r"turn\.replyTarget\.substring\(0,\s*turn\.shownReply\)", raw) is not None
      and "ChatMd.render(turn.finalReply)" not in raw
      and "ChatMd.render(_visReply)" not in raw
      and "ChatMd.render(_firstSeg)" in raw
      and "splitSegments(_visReply)" in raw
      and "turn.finalReply" in raw,
      "流式更新与收尾都过渲染（流式不打星号、不露 [[气泡]] 标记；收尾只渲染第一段）", "流式/收尾路径漏了渲染")
check("F4", "StyleSpan" in md_raw and "Typeface.BOLD" in md_raw and "SpannableStringBuilder" in md_raw
      and "indexOf(\"**\", open + 2)" in md_raw,
      "ChatMd：成对 ** 转 StyleSpan(BOLD)，未配对原样保留（流式安全）", "ChatMd 实现不符")
check("F5", 'close == open + 2' in md_raw and 'startsWith(" ")' in md_raw,
      "**** 空内容 / 前导空格不吞星号", "ChatMd 边界处理缺失")

failed = results.count(False)
print("结果: %d 过 / %d 败" % (len(results) - failed, failed))
sys.exit(1 if failed else 0)
