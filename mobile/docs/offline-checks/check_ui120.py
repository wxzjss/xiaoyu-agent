# -*- coding: utf-8 -*-
"""
1.1.21 哨兵：发送文件不再弹保存面板（直存 下载/小鱼Agent/）+ 工作目录按会话隔离 +
             让她自己收拾临时文件 + 发图后正文贴底修复 + PPT 真正嵌图。

真跑部分：
  - 造两张真 PNG；javac 编译 OfficeWriter + 临时 TestPptx.java；
  - 生成带图 pptx（要点+图并排 / 纯图页 2 张 / 无图 markdown 页）；
  - Python zipfile + xml.etree 校验：ppt/media/imageN.png 存在、slide rels 里的 image 关系、
    slide XML 的 <p:pic> r:embed 与 rels 对得上、所有 XML 合法、Content_Types 有 png default。
静态部分：
  - MobileFiles：按会话目录 sessions/<id>/、enterSession/leaveSession/setSession、老文件迁移；
  - LocalChatActivity：runTurn 里进会话作用域、render 设界面会话、直存 MediaStore 逻辑、
    fileCap 自清理说明、pinToBottomFor / dispatchTouchEvent 触摸序号；
  - SelTextView：UP/CANCEL 也放还拦截权；
  - OfficeTools：make_pptx 的 images/image 字段 + chat-images 裸名解析。
"""
import os
import re
import shutil
import struct
import subprocess
import sys
import tempfile
import zipfile
import zlib
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC_DIR = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = SRC_DIR / "LocalChatActivity.java"
MF = SRC_DIR / "files/MobileFiles.java"
SEL = SRC_DIR / "SelTextView.java"
WRITER = SRC_DIR / "self/OfficeWriter.java"
TOOLS = SRC_DIR / "self/OfficeTools.java"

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


def text(p):
    return p.read_text(encoding="utf-8")


def strip_comments(t):
    t = re.sub(r"/\*.*?\*/", "", t, flags=re.S)
    t = re.sub(r"//[^\n]*", "", t)
    return t


def body_of(src, name):
    """只认方法定义（行首是修饰符/返回类型 + 方法名 + (），不认调用点。"""
    pat = (r"(?m)^[ \t]*(?:(?:private|public|protected|static|final|synchronized)\s+)+"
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


def make_png(w, h, path):
    raw = b"".join(b"\x00" + b"\x40\x70\xc0" * w for _ in range(h))

    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)
    data = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
    Path(path).write_bytes(data)


def main():
    print("== 一、工作目录按会话隔离 ==")
    mf = strip_comments(text(MF))
    ok("MobileFiles 有会话作用域（ThreadLocal + 界面会话）",
       "ThreadLocal<String>" in mf and "public static void enterSession(" in mf
       and "public static void leaveSession(" in mf and "public static void setSession(" in mf)
    ok("会话目录是 sessions/<会话号>/", '"sessions"' in mf and "sessionRoot(" in mf)
    ok("root() 跟随当前会话", "return sessionRoot(c, currentSession());" in mf)
    ok("老文件区文件迁移进第一个会话（不丢旧文件）", "adoptLegacyFiles(" in mf and "renameTo(" in mf)
    act = strip_comments(text(SRC))
    rts = body_of(act, "runTurnInSession")
    ok("回合进入会话作用域并在 finally 退出",
       "MobileFiles.enterSession(" in rts and "finally" in rts
       and "MobileFiles.leaveSession();" in rts and "runTurn(turn);" in rts)
    ok("回合线程走 runTurnInSession（不是裸 runTurn）",
       "new Thread(() -> runTurnInSession(turn)" in act)
    rend = body_of(act, "render")
    ok("render() 把界面会话同步给 MobileFiles",
       "MobileFiles.setSession(" in rend and "activeSession.id" in rend)

    print("== 二、send_file 直存 下载/小鱼Agent/ ==")
    ws = body_of(act, "copyToPublicDownloads")
    ok("Android 10+ 走 MediaStore.Downloads + RELATIVE_PATH",
       "MediaStore.Downloads.EXTERNAL_CONTENT_URI" in ws and "RELATIVE_PATH" in ws
       and "IS_PENDING" in ws)
    ok("存到 下载/小鱼Agent/", 'DIRECTORY_DOWNLOADS + "/" + sub' in ws and '"小鱼Agent"' in ws)
    ok("Android 9 及以下直接写公共下载目录 + 扫描",
       "getExternalStoragePublicDirectory" in ws and "MediaScannerConnection.scanFile" in ws)
    ok("同名文件自动改名不覆盖", "uniqueDownloadFile(" in ws)
    wrap = body_of(act, "wrapSendFile")
    ok("send_file 成功路径直接落盘（不再弹保存面板）",
       "saveSentFileToDownloads(" in wrap and "copyToPublicDownloads" not in wrap)
    ok("落盘失败才回退旧保存面板", wrap.count("beginExportFromFiles(p)") >= 1
       and wrap.count("beginImageExportByName(imgName)") >= 1)
    ok("给模型的结果写明已保存路径", "已保存到手机「" in act and "主人不用再手动点保存" in act)

    print("== 三、临时文件让她自己收 ==")
    ok("fileCap 教她自己清理临时文件、保留有用的",
       "临时文件自己收拾" in act and "delete_file 删掉" in act and "只保留有用的成品" in act)
    ok("fileCap 说明 send_file 直存与工作目录按会话",
       "下载/小鱼Agent/" in act and "本会话自己的工作目录" in act)
    ot = strip_comments(text(TOOLS))
    ok("Office 配方也提醒清临时稿、保留成品",
       "临时文件/草稿" in ot and "delete_file 清掉" in ot)

    print("== 四、发图后正文贴底修复 + 触摸 ==")
    ok("新增触摸序号 + dispatchTouchEvent", "private int touchSeq" in act
       and "dispatchTouchEvent(android.view.MotionEvent ev)" in act)
    ok("pinToBottomFor：高度变化持续贴底、主人一碰就停",
       "private void pinToBottomFor(" in act and "touchSeq != seq" in act and "list.removeOnLayoutChangeListener" in act)
    stb = body_of(act, "scrollToBottomReliably")
    ok("scrollToBottomReliably 里挂上短窗口贴底", "pinToBottomFor(900);" in stb)
    ct = body_of(act, "completeTurn")
    ok("带图回复重画后贴底窗口加长到 2.5 秒", "pinToBottomFor(2500);" in ct)
    sel = strip_comments(text(SEL))
    ok("SelTextView 在 DOWN/MOVE/UP/CANCEL 都放还拦截权",
       "ACTION_UP" in sel and "ACTION_CANCEL" in sel and "requestDisallowInterceptTouchEvent(disallow)" in sel)

    print("== 五、PPT 真正嵌图（真跑生成 + 包校验） ==")
    wr = strip_comments(text(WRITER))
    ok("Slide 支持 images 列表", "List<String> images" in wr or "java.util.List<String> images" in wr)
    ok("写 ppt/media/ 媒体 + slide 图片关系", 'z.put("ppt/media/" + mediaName, data)' in wr
       and "relationships/image" in text(WRITER))
    ok("slideXml 画 <p:pic> 等比缩放", "<p:pic>" in wr and "r:embed=" in wr and "noChangeAspect" in wr)
    ok("图片尺寸解析 PNG/JPEG/GIF/BMP", "imageSize(" in wr and "png" in wr and "jpeg" in wr)
    ok("make_pptx 接受 images / image 并解析生图裸文件名",
       '"images"' in ot and '"image"' in ot and "chat-images" in ot and "resolveImage(" in ot)

    java_home = os.environ.get("JAVA_HOME", r"D:/jdk21/jdk-21.0.12.1+1")
    javac = Path(java_home) / "bin/javac.exe" if os.name == "nt" else Path(java_home) / "bin/javac"
    if not javac.is_file():
        javac = Path(java_home) / "bin/javac"
    java = javac.with_name("java.exe" if os.name == "nt" else "java")
    if not (javac.is_file() and java.is_file()):
        ok("能找到 javac/java", False, str(javac))
    else:
        tmp = Path(tempfile.mkdtemp(prefix="pptchk"))
        try:
            p1 = tmp / "pic1.png"
            p2 = tmp / "pic2.png"
            make_png(160, 90, p1)
            make_png(90, 160, p2)
            test_src = tmp / "TestPptx.java"
            test_src.write_text(
                "import com.xiaoyu.agent.mobile.self.OfficeWriter;\n"
                "import java.io.File;\n"
                "import java.util.*;\n"
                "public class TestPptx {\n"
                "  public static void main(String[] a) throws Exception {\n"
                "    File dir = new File(a[0]);\n"
                "    List<OfficeWriter.Slide> ss = new ArrayList<>();\n"
                "    OfficeWriter.Slide s1 = new OfficeWriter.Slide(\"鲸鱼娘\", Arrays.asList(\"海边日落\", \"> 浅海\"));\n"
                "    s1.images.add(a[1]);\n"
                "    ss.add(s1);\n"
                "    OfficeWriter.Slide s2 = new OfficeWriter.Slide(\"图集\", null);\n"
                "    s2.images.add(a[1]);\n"
                "    s2.images.add(a[2]);\n"
                "    ss.add(s2);\n"
                "    OfficeWriter.Slide s3 = new OfficeWriter.Slide(\"纯文字\", Arrays.asList(\"只有要点\"));\n"
                "    ss.add(s3);\n"
                "    OfficeWriter.writePptx(new File(dir, \"g.pptx\"), \"深海奇遇记\", ss);\n"
                "  }\n"
                "}\n", encoding="utf-8")
            cls = tmp / "cls"
            cls.mkdir()
            r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls),
                                str(WRITER), str(test_src)], capture_output=True, text=True)
            ok("OfficeWriter.java 编译通过", r.returncode == 0, (r.stderr or "")[-400:])
            if r.returncode == 0:
                out = tmp / "out"
                out.mkdir()
                r2 = subprocess.run([str(java), "-cp", str(cls), "TestPptx", str(out), str(p1), str(p2)],
                                    capture_output=True, text=True)
                ok("生成带图 pptx 成功", r2.returncode == 0 and (out / "g.pptx").is_file(),
                   (r2.stderr or "")[-400:])
                g = out / "g.pptx"
                if g.is_file():
                    z = zipfile.ZipFile(g)
                    names = z.namelist()
                    ok("ppt/media 里有 3 张图（image1..3.png）",
                       all(("ppt/media/image%d.png" % i) in names for i in (1, 2, 3)),
                       str([n for n in names if "media" in n]))
                    bad = []
                    for n in names:
                        if n.endswith(".xml") or n.endswith(".rels"):
                            try:
                                ET.fromstring(z.read(n))
                            except Exception as e:  # noqa: BLE001
                                bad.append((n, str(e)))
                    ok("全部 XML 合法", not bad, str(bad[:3]))
                    ct_xml = z.read("[Content_Types].xml").decode("utf-8", "ignore")
                    ok("Content_Types 声明 png/jpeg", 'Extension="png"' in ct_xml and 'Extension="jpeg"' in ct_xml)
                    s1x = z.read("ppt/slides/slide1.xml").decode("utf-8", "ignore")
                    s2x = z.read("ppt/slides/slide2.xml").decode("utf-8", "ignore")
                    s3x = z.read("ppt/slides/slide3.xml").decode("utf-8", "ignore")
                    ok("有要点的页嵌了 1 张图且要点还在",
                       s1x.count("<p:pic>") == 1 and "r:embed=" in s1x and "鲸鱼娘" in s1x and "海边日落" in s1x)
                    ok("纯图页嵌了 2 张图", s2x.count("<p:pic>") == 2 and "r:embed=" in s2x)
                    ok("纯文字页不带图", "<p:pic>" not in s3x and "只有要点" in s3x)
                    r1 = z.read("ppt/slides/_rels/slide1.xml.rels").decode("utf-8", "ignore")
                    r2x = z.read("ppt/slides/_rels/slide2.xml.rels").decode("utf-8", "ignore")
                    ok("slide1 rels：slideLayout + 1 个 image 关系，靶向 media 存在",
                       r1.count("relationships/image") == 1 and "../media/image1.png" in r1
                       and "rId2" in r1 and "slideLayout" in r1)
                    ok("slide2 rels：2 个 image 关系", r2x.count("relationships/image") == 2
                       and "../media/image2.png" in r2x and "../media/image3.png" in r2x)
                    ok("slide1 的 r:embed 指向 rId2（与 rels 对齐）", 'r:embed="rId2"' in s1x)
                    # 尺寸等比：160x90 的图在右半边 cell 内宽高比约 16:9
                    m = re.search(r'<p:pic>.*?<a:ext cx="(\d+)" cy="(\d+)"/>', s1x, re.S)
                    if m and int(m.group(2)) > 0:
                        ratio = int(m.group(1)) / int(m.group(2))
                        ok("图片按 16:9 等比缩放不变形（±0.03）", abs(ratio - 16.0 / 9.0) < 0.03, str(ratio))
                    else:
                        ok("能读到 <p:pic> 的 cx/cy", False)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
