# -*- coding: utf-8 -*-
"""
1.1.20 哨兵：手机端 Office 文档生成（PDF / DOCX / PPTX / XLSX）。

真跑部分（离机就能验）：
  - javac 编译 OfficeWriter.java（纯 Java、零 android.* 依赖）+ 临时 TestOffice.java
  - 真跑生成 t.docx / t.pptx / t.xlsx / m.pptx（含中文、表格、分页、Markdown 幻灯片）
  - 用 Python zipfile + xml.etree 校验：必需部件齐全、全部 XML 合法、中文内容进包、
    Markdown 幻灯片切页正确
静态部分（源码哨兵）：
  - LocalChatActivity 挂 OfficeTools.tools / officeCap / OfficeTools.seedRecipe
  - OfficeTools 四个工具名、参数、配方 ID office-docs
  - PdfMaker 用系统 PdfDocument + Typeface + breakText（中文不靠嵌字体）、A4 尺寸
    （PDF 依赖 android.graphics，离机不能真跑，只验源码接线）
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
SRC_DIR = ROOT / "app/src/main/java/com/xiaoyu/agent/mobile"
SRC = SRC_DIR / "LocalChatActivity.java"
WRITER = SRC_DIR / "self/OfficeWriter.java"
PDFMAKER = SRC_DIR / "self/PdfMaker.java"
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


def check_pkg(path, required):
    """返回 (names, bad_xml)；校验必需部件存在 + 所有 xml/rels 合法。"""
    z = zipfile.ZipFile(path)
    names = z.namelist()
    missing = [r for r in required if r not in names]
    bad = []
    for n in names:
        if n.endswith(".xml") or n.endswith(".rels"):
            try:
                ET.fromstring(z.read(n))
            except Exception as e:  # noqa: BLE001
                bad.append((n, str(e)))
    return z, names, missing, bad


def main():
    print("== 一、静态接线 ==")
    act = strip_comments(text(SRC))
    ok("LocalChatActivity 注册 OfficeTools.tools", "OfficeTools.tools(this)" in act)
    ok("LocalChatActivity 注入 officeCap 能力说明", "String officeCap" in act and "officeCap" in act)
    ok("officeCap 里点名四个工具",
       all(k in act for k in ("make_pdf", "make_docx", "make_pptx", "make_xlsx")))
    ok("onCreate 播种 OfficeTools 配方技能", "OfficeTools.seedRecipe(this)" in act)

    tools = strip_comments(text(TOOLS))
    for tn in ("make_pdf", "make_docx", "make_pptx", "make_xlsx"):
        ok("OfficeTools 定义工具 " + tn, ('return "%s"' % tn) in tools)
    ok("OfficeTools 复用 MobileFiles.resolve 解析输出路径", "MobileFiles.resolve(c, path)" in tools)
    ok("OfficeTools 自动补扩展名", '.endsWith(".pdf")' in tools and '.endsWith(".docx")' in tools
       and '.endsWith(".pptx")' in tools and '.endsWith(".xlsx")' in tools)
    ok("OfficeTools 配方 ID = office-docs 且写 SkillBook",
       'RECIPE_DIR = "office-docs"' in tools and "SkillBook.save(" in tools)
    ok("OfficeTools 调三个生成器 + PdfMaker",
       "OfficeWriter.writeDocx(" in tools and "OfficeWriter.writePptx(" in tools
       and "OfficeWriter.writeXlsx(" in tools and "PdfMaker.writePdf(" in tools)
    ok("OfficeTools 结果提示 send_file", "send_file" in tools)

    writer = strip_comments(text(WRITER))
    ok("OfficeWriter 不依赖 android.*", "import android" not in writer)
    ok("OfficeWriter 实现 docx/pptx/xlsx 写出",
       "writeDocx(" in writer and "writePptx(" in writer and "writeXlsx(" in writer)
    ok("OfficeWriter 有 Markdown 解析与幻灯片切页",
       "parseMarkdown(" in writer and "slidesFromMarkdown(" in writer)
    ok("OfficeWriter 生成 OOXML 必备部件",
       "word/document.xml" in writer and "ppt/presentation.xml" in writer and "xl/workbook.xml" in writer)

    pdf = strip_comments(text(PDFMAKER))
    ok("PdfMaker 使用系统 android.graphics.pdf.PdfDocument",
       "import android.graphics.pdf.PdfDocument" in pdf and "pdf.startPage(" in pdf)
    ok("PdfMaker 用系统字体（不嵌字体）", "Typeface.DEFAULT" in pdf and "Typeface.MONOSPACE" in pdf)
    ok("PdfMaker 用 breakText 按宽度折行", "breakText(" in pdf)
    ok("PdfMaker 页面为 A4（595x842）", "PAGE_W = 595" in pdf and "PAGE_H = 842" in pdf)
    ok("PdfMaker 复用 OfficeWriter.parseMarkdown", "OfficeWriter.parseMarkdown(" in pdf)
    ok("PdfMaker 画出页码", '"第 "' in pdf and '" 页"' in pdf)

    print("== 二、真跑 OfficeWriter（生成 + 包校验） ==")
    java_home = os.environ.get("JAVA_HOME", r"D:/jdk21/jdk-21.0.12.1+1")
    javac = Path(java_home) / "bin/javac.exe" if os.name == "nt" else Path(java_home) / "bin/javac"
    if not javac.is_file():
        javac = Path(java_home) / "bin/javac"
    java = javac.with_name("java.exe" if os.name == "nt" else "java")
    if not (javac.is_file() and java.is_file()):
        ok("能找到 javac/java", False, str(javac))
    else:
        tmp = Path(tempfile.mkdtemp(prefix="owchk"))
        try:
            test_src = tmp / "TestOffice.java"
            test_src.write_text(
                "import com.xiaoyu.agent.mobile.self.OfficeWriter;\n"
                "import java.io.File;\n"
                "import java.util.*;\n"
                "public class TestOffice {\n"
                "  public static void main(String[] a) throws Exception {\n"
                "    File dir = new File(a[0]);\n"
                "    String md = \"# 季度总结\\n\\n这是正文段落，含**加粗**与中文。\\n\\n## 数据\\n\\n\"\n"
                "        + \"| 项目 | 数量 |\\n|---|---|\\n| 苹果 | 3 |\\n| 香蕉 | 5 |\\n\\n\"\n"
                "        + \"- 要点一\\n- 要点二\\n\\n1. 第一\\n2. 第二\\n\\n\"\n"
                "        + \"```java\\nint x = 1;\\n```\\n\\n---\\n\\n## 第二页\\n\\n- 末条\\n\";\n"
                "    OfficeWriter.writeDocx(new File(dir, \"t.docx\"), \"测试文档\", md);\n"
                "    List<OfficeWriter.Slide> slides = new ArrayList<>();\n"
                "    slides.add(new OfficeWriter.Slide(\"封面标题\", Arrays.asList(\"副标题要点\", \"> 二级要点\")));\n"
                "    slides.add(new OfficeWriter.Slide(\"第二页\", Arrays.asList(\"甲\", \"乙\")));\n"
                "    OfficeWriter.writePptx(new File(dir, \"t.pptx\"), \"演示\", slides);\n"
                "    List<OfficeWriter.Sheet> sheets = new ArrayList<>();\n"
                "    sheets.add(new OfficeWriter.Sheet(\"销售表\", Arrays.asList(\n"
                "        Arrays.asList(\"名称\", \"数量\"), Arrays.asList(\"苹果\", \"3\"))));\n"
                "    sheets.add(new OfficeWriter.Sheet(\"汇总\", Arrays.asList(Arrays.asList(\"合计\", \"8\"))));\n"
                "    OfficeWriter.writeXlsx(new File(dir, \"t.xlsx\"), sheets);\n"
                "    List<OfficeWriter.Slide> s2 = OfficeWriter.slidesFromMarkdown(\n"
                "        \"# 一\\n- a\\n- b\\n---\\n# 二\\n- c\\n\", \"备\");\n"
                "    OfficeWriter.writePptx(new File(dir, \"m.pptx\"), \"MD\", s2);\n"
                "    List<OfficeWriter.Block> bs = OfficeWriter.parseMarkdown(\n"
                "        \"# H\\n| a | b |\\n|---|---|\\n| 1 | 2 |\\n---\\n- x\\n\");\n"
                "    System.out.println(\"slidesCount=\" + s2.size());\n"
                "    int table = 0, hr = 0, bullet = 0;\n"
                "    for (OfficeWriter.Block b : bs) {\n"
                "      if (b.type == OfficeWriter.B_TABLE) table++;\n"
                "      if (b.type == OfficeWriter.B_HR) hr++;\n"
                "      if (b.type == OfficeWriter.B_BULLET) bullet++;\n"
                "    }\n"
                "    System.out.println(\"blocks table=\" + table + \" hr=\" + hr + \" bullet=\" + bullet);\n"
                "  }\n"
                "}\n", encoding="utf-8")
            cls = tmp / "cls"
            cls.mkdir()
            r = subprocess.run([str(javac), "-encoding", "UTF-8", "-d", str(cls),
                                str(WRITER), str(test_src)],
                               capture_output=True, text=True)
            ok("OfficeWriter.java 用 javac 编译通过", r.returncode == 0, (r.stderr or "")[-400:])
            if r.returncode == 0:
                out = tmp / "out"
                out.mkdir()
                r2 = subprocess.run([str(java), "-cp", str(cls), "TestOffice", str(out)],
                                    capture_output=True, text=True)
                ok("生成器真跑退出码 0", r2.returncode == 0, (r2.stderr or "")[-400:])
                so = r2.stdout or ""
                ok("Markdown 幻灯片切成 2 页", "slidesCount=2" in so, so[-200:])
                ok("parseMarkdown 识别表格/分页/列表",
                   "table=1 hr=1 bullet=1" in so, so[-200:])

                docx = out / "t.docx"
                pptx = out / "t.pptx"
                xlsx = out / "t.xlsx"
                mpptx = out / "m.pptx"
                ok("四个文件都产出且非空",
                   all(p.is_file() and p.stat().st_size > 500 for p in (docx, pptx, xlsx, mpptx)),
                   str([(p.name, p.stat().st_size if p.is_file() else -1) for p in (docx, pptx, xlsx, mpptx)]))

                # DOCX
                if docx.is_file():
                    z, names, missing, bad = check_pkg(docx, [
                        "[Content_Types].xml", "_rels/.rels", "word/document.xml",
                        "word/styles.xml", "word/_rels/document.xml.rels",
                        "docProps/core.xml", "docProps/app.xml"])
                    ok("docx 必需部件齐全", not missing, str(missing))
                    ok("docx 全部 XML 合法", not bad, str(bad[:3]))
                    doc_xml = z.read("word/document.xml").decode("utf-8", "ignore")
                    ok("docx 正文含标题/中文/表格内容",
                       "测试文档" in doc_xml and "季度总结" in doc_xml
                       and "苹果" in doc_xml and "第二页" in doc_xml)
                    ok("docx 分页线生成分页符", 'w:type="page"' in doc_xml)
                    ok("docx 表格存在", "<w:tbl>" in doc_xml and "<w:tr" in doc_xml)

                # PPTX
                if pptx.is_file():
                    z, names, missing, bad = check_pkg(pptx, [
                        "[Content_Types].xml", "_rels/.rels", "ppt/presentation.xml",
                        "ppt/_rels/presentation.xml.rels", "ppt/slideMasters/slideMaster1.xml",
                        "ppt/slideLayouts/slideLayout1.xml", "ppt/theme/theme1.xml",
                        "ppt/slides/slide1.xml", "ppt/slides/slide2.xml"])
                    ok("pptx 必需部件齐全", not missing, str(missing))
                    ok("pptx 全部 XML 合法", not bad, str(bad[:3]))
                    pres = z.read("ppt/presentation.xml").decode("utf-8", "ignore")
                    ok("pptx 16:9 尺寸", "12192000" in pres and "6858000" in pres)
                    s1 = z.read("ppt/slides/slide1.xml").decode("utf-8", "ignore")
                    s2x = z.read("ppt/slides/slide2.xml").decode("utf-8", "ignore")
                    ok("pptx 第 1 页含封面标题与要点", "封面标题" in s1 and "副标题要点" in s1)
                    ok("pptx 第 2 页含内容", "第二页" in s2x and "甲" in s2x)

                # XLSX
                if xlsx.is_file():
                    z, names, missing, bad = check_pkg(xlsx, [
                        "[Content_Types].xml", "_rels/.rels", "xl/workbook.xml",
                        "xl/_rels/workbook.xml.rels", "xl/styles.xml",
                        "xl/worksheets/sheet1.xml", "xl/worksheets/sheet2.xml"])
                    ok("xlsx 必需部件齐全", not missing, str(missing))
                    ok("xlsx 全部 XML 合法", not bad, str(bad[:3]))
                    wb = z.read("xl/workbook.xml").decode("utf-8", "ignore")
                    sh1 = z.read("xl/worksheets/sheet1.xml").decode("utf-8", "ignore")
                    ok("xlsx 两个工作表名都在", "销售表" in wb and "汇总" in wb)
                    ok("xlsx 单元格含中文与数值文本", "苹果" in sh1 and "数量" in sh1
                       and 't="inlineStr"' in sh1)

                # Markdown 幻灯片
                if mpptx.is_file():
                    z, names, missing, bad = check_pkg(mpptx, [
                        "ppt/slides/slide1.xml", "ppt/slides/slide2.xml"])
                    ok("Markdown 切出的 pptx 两页 XML 合法", not missing and not bad, str(missing or bad[:2]))
                    ms1 = z.read("ppt/slides/slide1.xml").decode("utf-8", "ignore")
                    ms2 = z.read("ppt/slides/slide2.xml").decode("utf-8", "ignore")
                    ok("Markdown 幻灯片内容正确", "一" in ms1 and "b" in ms1 and "二" in ms2 and "c" in ms2)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)

    print()
    print("passed=%d failed=%d" % (passed, failed))
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
