# -*- coding: utf-8 -*-
"""
全盘文件访问改造的静态哨兵（2026-12-23 1.1.9 加）。

主人插话要求：她能清理/整理/下载/查找手机文件并发给我；不设大小限制；
需要权限时弹窗让主人给；能自由浏览手机上的文件。

断言：
  A. 清单：MANAGE_EXTERNAL_STORAGE、requestLegacyExternalStorage、WRITE_EXTERNAL_STORAGE maxSdk=29
  B. 权限判定：API30+ 用 isExternalStorageManager，旧系统看 WRITE_EXTERNAL_STORAGE
  C. 解析：绝对路径走 hasAllFilesAccess 闸门，/sdcard 归一，系统禁区挡住
  D. 工具齐：list/search/read/write/delete/move/make_dir/download/send 九个都在
  E. 下载是流式写盘（没有 64MB/上限判断）；read_file 支持 offset 分块
  F. 界面：弹窗去系统「所有文件访问权限」页；旧系统拉起运行时权限；注册工具时把弹窗回调传进去
  G. 大小上限清掉了：MobileFiles 里不再有「超过 8 MB / 最多写 4 MB / 最多存 64 MB」这类硬拒
  H. Activity 导出文件不再有 64MB 上限（流式拷贝）
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent / "app/src/main"
SRC = APP / "java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
MF = APP / "java/com/xiaoyu/agent/mobile/files/MobileFiles.java"
MANIFEST = APP / "AndroidManifest.xml"


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text: str, name: str) -> str:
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
mf_raw = MF.read_text(encoding="utf-8")
mf = strip_comments(mf_raw)
manifest = MANIFEST.read_text(encoding="utf-8")
results = []


def check(tag, cond, ok_msg, bad_msg):
    results.append(bool(cond))
    print(("OK   " if cond else "FAIL ") + tag + " " + (ok_msg if cond else bad_msg))


# A. 清单
check("A1", "MANAGE_EXTERNAL_STORAGE" in strip_comments(manifest),
      "清单声明 MANAGE_EXTERNAL_STORAGE", "清单缺 MANAGE_EXTERNAL_STORAGE")
check("A2", 'requestLegacyExternalStorage="true"' in manifest,
      "清单开 requestLegacyExternalStorage（Android 10 及以下）", "清单缺 requestLegacyExternalStorage")
check("A3", re.search(r'WRITE_EXTERNAL_STORAGE"\s*\n?\s*android:maxSdkVersion="29"', manifest)
      or re.search(r'maxSdkVersion="29"', manifest),
      "WRITE_EXTERNAL_STORAGE 覆盖到 API 29", "WRITE_EXTERNAL_STORAGE 的 maxSdkVersion 没改到 29")

# B. 权限判定
access = body_of(mf_raw, "hasAllFilesAccess")
check("B1", "isExternalStorageManager" in access and "WRITE_EXTERNAL_STORAGE" in access,
      "权限判定：API30+ 看 isExternalStorageManager，旧系统看写外存权限", "hasAllFilesAccess 判定不全")

# C. 路径解析
res = body_of(mf_raw, "resolve")
check("C1", "startsWith(\"/\")" in res and "hasAllFilesAccess(c)" in res,
      "绝对路径必须过全盘权限闸门", "resolve 里绝对路径没挡权限")
check("C2", "/sdcard" in res and "isForbiddenPath" in res,
      "/sdcard 归一 + 系统禁区拦截", "resolve 缺 /sdcard 归一或禁区拦截")

# D. 工具齐全
for tool in ["list_files", "search_files", "read_file", "write_file", "delete_file",
             "move_file", "make_dir", "download_file", "send_file"]:
    check("D:" + tool, re.search(r'name\(\)\s*\{\s*return\s*"' + tool + r'"', mf),
          "工具 " + tool + " 在", "工具 " + tool + " 缺失")

# E. 下载流式 / 读分块
dl = body_of(mf_raw, "download")
check("E1", "FileOutputStream" in dl and "64 * 1024" in dl and "最多" not in dl and "MB" not in re.sub(r'\\\\d+ MB', '', dl).split("human")[0] if "human" in dl else False,
      "下载流式写盘", "下载不是流式或还有大小上限判断")
rd = body_of(mf_raw, "read")
check("E2", "offset" in rd and "limitChars" in rd and "InputStreamReader" in rd,
      "read_file 按 offset 分块流式读", "read_file 没做分块")

# F. 界面弹窗
# 【1.1.72 改】工具路走等结果版；body_of 截的是 askAllFilesAccessAndWait 本体
ask = body_of(raw, "askAllFilesAccessAndWait")
check("F1", "ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION" in body_of(raw, "showFilesAccessDialog")
      and "WRITE_EXTERNAL_STORAGE" in ask and "REQ_STORAGE_PERM" in ask
      and "releasePendingPerm" in body_of(raw, "showFilesAccessDialog"),
      "工具路等结果 + 弹窗去系统所有文件访问页 + 旧系统运行时权限",
      "askAllFilesAccessAndWait/showFilesAccessDialog 实现不全")
check("F2", "MobileFiles.tools(this, this::askAllFilesAccessAndWait)" in src,
      "注册文件工具时传入了授权弹窗回调", "tools 没传 askAllFilesAccess")
check("F3", "REQ_STORAGE_PERM" in body_of(raw, "onRequestPermissionsResult"),
      "权限回调接住 REQ_STORAGE_PERM", "onRequestPermissionsResult 没接 REQ_STORAGE_PERM")
# 【1.1.11 改】showFileArea 已拆两层重载，直接查关键片段（入口仍在文件区面板里）
check("F4", "开启「所有文件访问权限」" in raw and "hasAllFilesAccess(this)" in raw
      and "grant.setOnClickListener(v -> askAllFilesAccess())" in raw,
      "文件区面板有授权入口", "文件区没有授权入口")

# G. 大小上限清掉
for bad in ["超过 8 MB 就不读了", "单次最多写 4 MB", "单次最多存 64 MB", "MAX_READ", "MAX_WRITE", "MAX_DOWNLOAD"]:
    check("G:" + bad, bad not in mf, "MobileFiles 已去掉 " + bad, "MobileFiles 还留着 " + bad)

# H. Activity 导出流式
exp = body_of(raw, "exportLocalFile")
check("H1", "readAllBytes" not in exp and "1024 * 1024" not in exp and "pendingExportFile" in exp,
      "导出文件不再整读进内存、无 64MB 上限", "exportLocalFile 还整读或限 64MB")

failed = results.count(False)
print("结果: %d 过 / %d 败" % (len(results) - failed, failed))
sys.exit(1 if failed else 0)
