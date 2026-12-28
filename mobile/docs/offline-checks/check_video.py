# -*- coding: utf-8 -*-
"""
手机端「看视频」与 HLS 下载的静态哨兵（2026-12-23 1.1.10 加）。

主人问：她能看视频吗？能爬取网络上的视频吗？
本轮用纯 android.media API 实现（零第三方依赖、不引 ffmpeg）：
  video_info / video_sheet / video_frame / video_probe / download_hls

断言：
  A. 五个工具都在 VideoTools.java 里，且都有 define(...) 定义
  B. 零第三方依赖：不 import androidx / 不调 ffmpeg / 不 Runtime.exec
  C. video_sheet 走 grabFrame(API27+ getScaledFrameAtTime 降级) + Canvas 拼版 + JPEG 存文件区
  D. video_frame 走 getFrameAtTime OPTION_CLOSEST + crop 裁切 + 缩放
  E. video_probe 帧差/切点/冻结 + MediaExtractor+MediaCodec 解 PCM 算 dBFS 静音
  F. download_hls 支持 master 选码率 / AES-128 解密（PKCS5Padding + 序号 IV）/ EXT-X-MAP / 拒绝非 AES-128
  G. 接线：注册表注册（带授权回调）、系统提示写明看视频能力、ToolLoop 摘要、.ts MIME、download_file 遇到 .m3u8 自动转
  H. 没有为此新增任何危险权限
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
APP = HERE.parent.parent / "app/src/main"
VT_FILE = APP / "java/com/xiaoyu/agent/mobile/video/VideoTools.java"
SRC_FILE = APP / "java/com/xiaoyu/agent/mobile/LocalChatActivity.java"
MF_FILE = APP / "java/com/xiaoyu/agent/mobile/files/MobileFiles.java"
LOOP_FILE = APP / "java/com/xiaoyu/agent/mobile/net/ToolLoop.java"
MANIFEST = APP / "AndroidManifest.xml"


def strip_comments(text: str) -> str:
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    text = re.sub(r"//[^\n]*", "", text)
    return text


def body_of(text: str, name: str) -> str:
    pattern = (r"(?m)^[ \t]*(?:(?:public|private|protected|static|final|synchronized"
               r"|abstract|native)\s+)*(?:void|boolean|int|long|float|double|String|Bitmap|double\[\]|byte\[\]|File|[A-Z][\w.<>\[\],?]*)[ \t]+"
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


vt_raw = VT_FILE.read_text(encoding="utf-8")
vt = strip_comments(vt_raw)
src = strip_comments(SRC_FILE.read_text(encoding="utf-8"))
mf = strip_comments(MF_FILE.read_text(encoding="utf-8"))
loop = strip_comments(LOOP_FILE.read_text(encoding="utf-8"))
manifest = strip_comments(MANIFEST.read_text(encoding="utf-8"))
results = []


def check(tag, cond, ok_msg, bad_msg):
    results.append(bool(cond))
    print(("OK   " if cond else "FAIL ") + tag + " " + (ok_msg if cond else bad_msg))


# A. 五个工具齐全
for tool in ["video_info", "video_sheet", "video_frame", "video_probe", "download_hls"]:
    check("A:" + tool,
          re.search(r'name\(\)\s*\{\s*return\s*"' + tool + r'"', vt)
          and ('define("' + tool + '"') in vt,
          "工具 " + tool + " 在且已定义", "工具 " + tool + " 缺失")

# B. 零第三方依赖 / 不跑命令行（注释里会提到 ffmpeg，所以不能拿全文判断，只看 import 和 exec）
imports = "\n".join(l for l in vt_raw.splitlines() if l.startswith("import "))
check("B1", "androidx" not in imports and "bytedeco" not in imports and "com.arthenica" not in imports,
      "只 import android.* / java.* / javax.crypto / org.json（无第三方库）",
      "VideoTools 引了第三方库")
check("B2", "Runtime.getRuntime().exec" not in vt and "ProcessBuilder" not in vt,
      "不跑命令行 / 不调 ffmpeg 可执行文件", "VideoTools 在跑外部命令")

# C. video_sheet
sh = body_of(vt_raw, "sheet")
check("C1", "grabFrame" in sh and "Canvas" in sh and "JPEG" in sh,
      "video_sheet：抽帧 → Canvas 拼版 → JPEG", "video_sheet 没走抽帧拼版存图")
check("C2", 'new File(MobileFiles.root(ctx), "video")' in sh,
      "图版存进文件区 video/ 子目录", "图版没存文件区 video/")
df = body_of(vt_raw, "grabFrame")
check("C3", "getScaledFrameAtTime" in df and "SDK_INT >= 27" in df and "getFrameAtTime" in df,
      "取帧：API27+ 直接缩略，老系统降级原图再缩", "grabFrame 没做 API 降级")

# D. video_frame
fr = body_of(vt_raw, "frame")
check("D1", "getFrameAtTime" in fr and "OPTION_CLOSEST" in fr and "parseCrop" in fr and "createBitmap" in fr,
      "video_frame：精确取帧 + crop 裁切", "video_frame 缺取帧或裁切")
check("D2", "createScaledBitmap" in fr and "JPEG" in fr,
      "video_frame：缩放后存 JPEG", "video_frame 没缩放/存图")

# E. video_probe + 音频
pb = body_of(vt_raw, "probe")
check("E1", "lumaOf" in pb and "meanAbsDiff" in pb and "cutThr" in pb and "冻结" in vt_raw,
      "video_probe：帧差 → 切点 + 冻结段", "video_probe 缺帧差/切点/冻结")
au = body_of(vt_raw, "audioSilence")
check("E2", "MediaExtractor" in au and "MediaCodec" in au and "LITTLE_ENDIAN" in au and "log10" in au,
      "音频：MediaExtractor+MediaCodec 解 PCM，算 dBFS", "audioSilence 没走原生解 PCM")
check("E3", "固定" not in au and "SILENCE_DB" in au,
      "静音阈值用常量 -45 dBFS", "audioSilence 缺静音阈值常量")

# F. download_hls
hl = body_of(vt_raw, "downloadHls")
check("F1", "#EXT-X-STREAM-INF" in hl and "BANDWIDTH" in hl,
      "master 清单按 BANDWIDTH 选最高码率", "downloadHls 没处理 master 选码率")
check("F2", "AES-128" in hl and "decryptAes" in hl and "ivForSeq" in hl,
      "AES-128 解密（显式 IV 或分片序号 IV）", "downloadHls 没做 AES-128")
check("F3", "EXT-X-MAP" in hl and "EXT-X-KEY" in hl and "EXT-X-MEDIA-SEQUENCE" in hl,
      "解析 KEY / MAP / MEDIA-SEQUENCE", "downloadHls 解析不全")
dec = body_of(vt_raw, "decryptAes")
check("F4", "AES/CBC/PKCS5Padding" in dec and "SecretKeySpec" in dec and "IvParameterSpec" in dec,
      "解密用 javax.crypto AES/CBC/PKCS5Padding", "decryptAes 实现不对")
check("F5", "SAMPLE-AES" in hl and "只支持 AES-128" in hl,
      "非 AES-128 加密明确拒绝并说明", "downloadHls 没拒非 AES-128")
ivf = body_of(vt_raw, "ivForSeq")
check("F6", "seq" in ivf and ">>>=" in ivf and "byte[16]" in ivf,
      "序号 IV 按 HLS 规范大端 16 字节", "ivForSeq 不是大端序号")

# G. 接线
check("G1", "VideoTools.tools(this, this::askAllFilesAccessAndWait)" in src,
      "注册表挂了视频工具并传授权回调", "LocalChatActivity 没注册 VideoTools")
check("G2", "手机看视频能力" in src and "video_sheet" in src and "video_frame" in src,
      "系统提示写明了看视频能力与步骤", "系统提示没写视频能力")
check("G3", "看视频图版" in loop and "download_hls" in loop,
      "ToolLoop 过程行有视频工具人话摘要", "ToolLoop 摘要缺视频工具")
check("G4", 'case "ts": return "video/mp2t"' in src,
      ".ts 导出 MIME 为 video/mp2t", "mimeOfName 缺 .ts")
check("G5", "VideoTools.downloadHls(c, urlStr.trim(), pathArg, askAccess)" in mf and ".m3u8" in mf,
      "download_file 遇到 .m3u8 自动转 HLS 下载", "MobileFiles.download 没转 m3u8")

# H. 没有为此新增权限
check("H1", "READ_MEDIA_VIDEO" not in manifest and "READ_EXTERNAL_STORAGE" not in manifest,
      "看视频/下载没有新增媒体读取权限（平台 API 直接解文件）", "清单里多了读媒体权限")

failed = results.count(False)
print("结果: %d 过 / %d 败" % (len(results) - failed, failed))
sys.exit(1 if failed else 0)
