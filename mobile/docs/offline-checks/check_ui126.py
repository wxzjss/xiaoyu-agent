# -*- coding: utf-8 -*-
"""
1.1.26 哨兵（2026-12-25）：
  · 手机版发图不限制张数：addPendingImage 里不再有「>= 4 / 一次最多带 4 张图」闸门；
    缩略图条包进横向滚动（attachScroll），一次勾几十张不会撑爆输入区；增量追加不重复解码
  · 发来的文件点一下直接看：addFileBubble 点击不在只弹 Toast，走 openProducedFile →
    resolveProducedFile（公共下载/小鱼Agent + MediaStore 兜底）→ openFilePreview
  · SVG 渲染：isSvgFileName + openSvgPreview（离线 WebView、JS 关、base64 data URL <img>），
    mimeOfName 认 .svg，closeViewer 记得 destroy WebView
  · 预览页 ⋮ 新增「用其他应用打开」（LocalFileProvider 的 share 段）
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
APP = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = APP / "LocalChatActivity.java"
PROV = APP / "LocalFileProvider.java"

passed = 0
failed = 0


def ok(name, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print("  PASS  " + name)
    else:
        failed += 1
        print("  FAIL  " + name + ("  :: " + detail if detail else ""))


def body_of(src, name):
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized|volatile)\s+)+"
           r"[\w\.<>\[\], ]+[ \t]+" + re.escape(name) + r"\s*\(")
    m = re.search(pat, src)
    if not m:
        return ""
    i = src.find("{", m.end())
    if i < 0:
        return ""
    depth = 0
    j = i
    while j < len(src):
        if src[j] == "{":
            depth += 1
        elif src[j] == "}":
            depth -= 1
            if depth == 0:
                return src[i:j + 1]
        j += 1
    return src[i:]


def main():
    raw = SRC.read_text(encoding="utf-8")
    src = re.sub(r"/\*.*?\*/", "", raw, flags=re.S)
    src = re.sub(r"//[^\n]*", "", src)
    prov_raw = PROV.read_text(encoding="utf-8")

    print("== 一、手机版发图不限制张数 ==")
    ok("不再有「一次最多带 4 张图」的 Toast", "一次最多带 4 张图" not in src)
    ok("addPendingImage 里不再按张数拦（没有 pendingImages.size() >= N）",
       not re.search(r"pendingImages\s*\.\s*size\s*\(\s*\)\s*>=\s*\d+", src))
    add = body_of(src, "addPendingImage")
    ok("addPendingImage 直接收进 pendingImages（无 return 丢弃分支）",
       "pendingImages.add(file.getAbsolutePath())" in add and "最多" not in add)
    ok("addPendingImage 走增量追加 appendAttachCell", "appendAttachCell(" in add)
    ok("缩略图条包进横向滚动 attachScroll（再多也能滑）",
       "attachScroll" in src and "attachScroll.addView(attachStrip" in src
       and "attachScroll.setVisibility" in src)
    strip = body_of(src, "refreshAttachStrip")
    ok("refreshAttachStrip 同时控制 scroll 显隐、空则不建 cell",
       "attachScroll.setVisibility" in strip and "attachStrip.removeAllViews()" in strip)

    print("== 二、文件气泡点一下直接打开看 ==")
    fb = body_of(src, "addFileBubble")
    ok("addFileBubble 点击走 openProducedFile（不再只弹 Toast 报路径）",
       "openProducedFile(name, where)" in fb and "文件在：" not in fb
       and "Toast.makeText" not in fb)
    op = body_of(src, "openProducedFile")
    ok("openProducedFile：后台定位 → 主线程 openFilePreview",
       "resolveProducedFile(name, where)" in op and "openFilePreview(f)" in op
       and "new Thread" in op)
    rp = body_of(src, "resolveProducedFile")
    ok("resolveProducedFile：绝对路径 + 公共下载目录 + 下载/小鱼Agent 兜底",
       "w.startsWith(\"/\")" in rp
       and "Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS)" in rp
       and "\"小鱼Agent\"" in rp and "下载/" in rp)
    ok("resolveProducedFile：分区存储下查 MediaStore.Downloads 拷到 cacheDir/preview",
       "MediaStore.Downloads.EXTERNAL_CONTENT_URI" in rp
       and "RELATIVE_PATH" in rp and "getCacheDir()" in rp
       and "openInputStream(hit)" in rp)
    ok("findProducesFiles 不吞缺文件：找不到给提示而不是静默",
       "找不到这个文件了" in op)

    print("== 三、SVG 图片直接渲染看 ==")
    prev = body_of(src, "openFilePreview")
    ok("openFilePreview：位图 → openImageViewer，SVG → openSvgPreview（在文本提取之前）",
       "isImageFileName(name)" in prev and "isSvgFileName(name)" in prev
       and "openSvgPreview(f, name)" in prev
       and prev.find("openSvgPreview(f, name)") < prev.find("readImportedAny"))
    ok("isSvgFileName 单独识别 .svg（不进 isImageFileName，位图路径不会拿到空图）",
       "isSvgFileName" in src
       and re.search(r"isSvgFileName\s*\(String name\).*?endsWith\(\"\.svg\"\)", src, re.S) is not None
       and "endsWith(\".svg\")" not in body_of(src, "isImageFileName"))
    ok("mimeOfName：.svg → image/svg+xml", 'case "svg": return "image/svg+xml";' in src)
    svg = body_of(src, "openSvgPreview")
    ok("openSvgPreview：离线 WebView、关 JS、禁文件/内容访问",
       "android.webkit.WebView" in svg and "setJavaScriptEnabled(false)" in svg
       and "setAllowFileAccess(false)" in svg and "setAllowContentAccess(false)" in svg)
    ok("openSvgPreview：base64 data URL 塞进 <img>，loadDataWithBaseURL 渲染",
       "data:image/svg+xml;base64," in svg and "loadDataWithBaseURL" in svg
       and "Base64.encodeToString" in svg and "Base64.NO_WRAP" in svg)
    ok("openSvgPreview：关闭/切换时销毁 WebView（closeViewer 里 viewerWeb.destroy）",
       "viewerWeb = web" in svg
       and "viewerWeb.stopLoading()" in body_of(src, "closeViewer")
       and "viewerWeb.destroy()" in body_of(src, "closeViewer"))

    print("== 四、预览页「用其他应用打开」兜底 ==")
    fm = body_of(src, "showFileMenu")
    ok("showFileMenu 菜单含「用其他应用打开」+ 仍保留保存到本地",
       "用其他应用打开" in fm and "openWithOtherApp(f)" in fm and "exportLocalFile(f)" in fm)
    oo = body_of(src, "openWithOtherApp")
    ok("openWithOtherApp：拷到 shareDir → content:// + FLAG_GRANT_READ_URI_PERMISSION → ACTION_VIEW",
       "LocalFileProvider.shareDir(this)" in oo
       and "LocalFileProvider.uriForShare(target)" in oo
       and "Intent.ACTION_VIEW" in oo
       and "FLAG_GRANT_READ_URI_PERMISSION" in oo
       and "Intent.createChooser" in oo)
    ok("LocalFileProvider：新增 share 段（shareDir/uriForShare/resolve 白名单）",
       "shareDir" in prov_raw and "uriForShare" in prov_raw
       and '"share".equals(segs.get(0))' in prov_raw)
    ok("预览失败文案提示可走「用其他应用打开」",
       "用其他应用打开" in prev)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
