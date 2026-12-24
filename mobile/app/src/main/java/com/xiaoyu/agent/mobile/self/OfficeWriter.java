package com.xiaoyu.agent.mobile.self;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * 【1.1.20 加·手机端 Office 文档写出（DOCX / PPTX / XLSX）】
 *
 * 以前手机端小鱼只会说「.pptx 是个 zip，小鱼写不了二进制 zip」——那是错的：
 * java.util.zip 就在系统里，OOXML（docx/pptx/xlsx）本来就是「一堆 XML + zip 包」。
 * 所以这里纯手写最小可用的 OOXML 生成器，零第三方依赖：
 *
 *   · writeDocx：Markdown 子集 → Word 文档（标题/段落/列表/代码块/表格/分页）
 *   · writePptx：slides（标题 + 要点）→ 16:9 演示文稿（Office 主题）
 *   · writeXlsx：多个工作表（二维字符串表）→ Excel 工作簿（inlineStr）
 *
 * 为什么 markdown 而不是直接拼 XML：模型最会写 Markdown，让它写 md、这里转，
 * 比让它手写几千字 XML 稳得多。PDF 在 OfficeTools 里另走 android.graphics.pdf。
 *
 * 纯 Java 不 import android.*：离机哨兵可以 javac 直接编、用临时文件真跑生成，
 * 再拿 Python zipfile + xml.etree 验包结构和 XML 是否合法。
 */
public final class OfficeWriter {

    private OfficeWriter() {
    }

    /* ─────────────────────── 数据结构 ─────────────────────── */

    public static final int B_PARA = 0;
    public static final int B_H1 = 1;
    public static final int B_H2 = 2;
    public static final int B_H3 = 3;
    public static final int B_BULLET = 4;
    public static final int B_NUM = 5;
    public static final int B_CODE = 6;
    public static final int B_TABLE = 7;
    public static final int B_HR = 8;

    /** 一个内容块。 */
    public static final class Block {
        public int type = B_PARA;
        public String text = "";
        public List<String> lines = new ArrayList<>();
        public List<String[]> rows = new ArrayList<>();
        public String lang = "";
    }

    /** 一页幻灯片。 */
    public static final class Slide {
        public String title = "";
        public List<String> bullets = new ArrayList<>();

        /** 这一页要嵌进去的图片文件路径（可选，1 张或多张；不存在/格式不识别的会被跳过）。 */
        public java.util.List<String> images = new ArrayList<>();

        public Slide() {
        }

        public Slide(String title, List<String> bullets) {
            this.title = title == null ? "" : title;
            if (bullets != null) this.bullets.addAll(bullets);
        }
    }

    /** 一张已经读进内存、算好像素尺寸的幻灯片图片（内部用）。 */
    private static final class SlideImg {
        final String rid;
        final int pxW;
        final int pxH;

        SlideImg(String rid, int pxW, int pxH) {
            this.rid = rid;
            this.pxW = pxW;
            this.pxH = pxH;
        }
    }

    /** 一个工作表。 */
    public static final class Sheet {
        public String name = "Sheet1";
        public List<List<String>> rows = new ArrayList<>();

        public Sheet() {
        }

        public Sheet(String name, List<List<String>> rows) {
            this.name = name == null ? "Sheet1" : name;
            if (rows != null) this.rows.addAll(rows);
        }
    }

    /* ─────────────────────── Markdown 解析 ─────────────────────── */

    /**
     * 解析 Markdown 子集：
     *   `# / ## / ###` 标题；`- ` / `* ` 无序列表；`1. ` 有序列表；``` 代码块；
     *   `| a | b |` 表格（第二行是 |---| 分隔）；`---` 分页；其余为普通段落（空行分段）。
     */
    public static List<Block> parseMarkdown(String md) {
        List<Block> out = new ArrayList<>();
        if (md == null) return out;
        String[] lines = md.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1);
        int i = 0;
        StringBuilder para = new StringBuilder();
        while (i < lines.length) {
            String raw = lines[i];
            String line = raw.trim();

            /* 代码块 ``` */
            if (line.startsWith("```")) {
                flushPara(out, para);
                Block b = new Block();
                b.type = B_CODE;
                b.lang = line.substring(3).trim();
                i++;
                while (i < lines.length && !lines[i].trim().startsWith("```")) {
                    b.lines.add(lines[i]);
                    i++;
                }
                if (i < lines.length) i++; // 跳过结束 ```
                out.add(b);
                continue;
            }

            /* 空行：结束段落 */
            if (line.isEmpty()) {
                flushPara(out, para);
                i++;
                continue;
            }

            /* 分页线 --- 或 *** */
            if (line.matches("-{3,}") || line.matches("\\*{3,}") || line.matches("_{3,}")) {
                flushPara(out, para);
                Block b = new Block();
                b.type = B_HR;
                out.add(b);
                i++;
                continue;
            }

            /* 表格：连续以 | 开头的行 */
            if (line.startsWith("|") && line.length() > 1) {
                flushPara(out, para);
                List<String> tl = new ArrayList<>();
                while (i < lines.length && lines[i].trim().startsWith("|")) {
                    tl.add(lines[i].trim());
                    i++;
                }
                Block b = new Block();
                b.type = B_TABLE;
                for (int k = 0; k < tl.size(); k++) {
                    String rowLine = tl.get(k);
                    if (k == 1 && rowLine.matches("\\|?[\\s:|-]+\\|?")) continue; // 分隔行
                    b.rows.add(splitTableRow(rowLine));
                }
                if (!b.rows.isEmpty()) out.add(b);
                continue;
            }

            /* 标题 */
            if (line.startsWith("### ")) {
                flushPara(out, para);
                out.add(textBlock(B_H3, inline(line.substring(4))));
                i++;
                continue;
            }
            if (line.startsWith("## ")) {
                flushPara(out, para);
                out.add(textBlock(B_H2, inline(line.substring(3))));
                i++;
                continue;
            }
            if (line.startsWith("# ")) {
                flushPara(out, para);
                out.add(textBlock(B_H1, inline(line.substring(2))));
                i++;
                continue;
            }

            /* 无序列表 */
            if (line.startsWith("- ") || line.startsWith("* ") || line.startsWith("+ ")) {
                flushPara(out, para);
                out.add(textBlock(B_BULLET, inline(line.substring(2))));
                i++;
                continue;
            }

            /* 有序列表 */
            if (line.matches("^\\d+[.)]\\s+.*")) {
                flushPara(out, para);
                int sp = line.indexOf(' ');
                String rest = sp > 0 ? line.substring(sp + 1) : line;
                out.add(textBlock(B_NUM, inline(rest)));
                i++;
                continue;
            }

            /* 引用块 > 当普通段落 */
            if (line.startsWith("> ")) line = line.substring(2);

            if (para.length() > 0) para.append('\n');
            para.append(line);
            i++;
        }
        flushPara(out, para);
        return out;
    }

    private static Block textBlock(int type, String text) {
        Block b = new Block();
        b.type = type;
        b.text = text;
        return b;
    }

    private static void flushPara(List<Block> out, StringBuilder para) {
        if (para.length() == 0) return;
        String t = para.toString().trim();
        para.setLength(0);
        if (t.isEmpty()) return;
        Block b = new Block();
        b.type = B_PARA;
        b.text = t;
        out.add(b);
    }

    private static String[] splitTableRow(String line) {
        String s = line.trim();
        if (s.startsWith("|")) s = s.substring(1);
        if (s.endsWith("|")) s = s.substring(0, s.length() - 1);
        String[] parts = s.split("\\|", -1);
        String[] cells = new String[parts.length];
        for (int i = 0; i < parts.length; i++) cells[i] = inline(parts[i].trim());
        return cells;
    }

    /** 行内格式去掉标记：**粗体**、`代码`、[文字](链接) → 文字(链接)。 */
    static String inline(String s) {
        if (s == null) return "";
        s = s.replace("**", "").replace("__", "");
        s = s.replace("`", "");
        // [text](url) -> text（url）
        StringBuilder sb = new StringBuilder();
        int i = 0;
        while (i < s.length()) {
            char c = s.charAt(i);
            if (c == '[') {
                int close = s.indexOf(']', i);
                if (close > 0 && close + 1 < s.length() && s.charAt(close + 1) == '(') {
                    int rp = s.indexOf(')', close + 2);
                    if (rp > 0) {
                        String text = s.substring(i + 1, close);
                        String url = s.substring(close + 2, rp);
                        sb.append(text);
                        if (!url.isEmpty() && !url.equals(text)) sb.append("（").append(url).append("）");
                        i = rp + 1;
                        continue;
                    }
                }
            }
            sb.append(c);
            i++;
        }
        return sb.toString();
    }

    /** Markdown → 幻灯片：`# 标题` 开新一页，`- ` 要点，其余非空行也当要点。 */
    public static List<Slide> slidesFromMarkdown(String md, String fallbackTitle) {
        List<Slide> out = new ArrayList<>();
        if (md == null) md = "";
        String[] lines = md.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1);
        Slide cur = null;
        for (String raw : lines) {
            String line = raw.trim();
            if (line.isEmpty()) continue;
            if (line.startsWith("# ") || line.startsWith("## ") || line.matches("^第[一二三四五六七八九十\\d]+页.*")) {
                String t = line.startsWith("#") ? line.replaceFirst("^#+\\s*", "") : line;
                cur = new Slide(inline(t), null);
                out.add(cur);
                continue;
            }
            if (line.startsWith("---") || line.startsWith("***")) {
                cur = null;
                continue;
            }
            if (cur == null) {
                cur = new Slide(out.isEmpty() ? (fallbackTitle == null ? "" : fallbackTitle) : ("第 " + (out.size() + 1) + " 页"), null);
                out.add(cur);
            }
            String t = line.replaceFirst("^[-*+]\\s+", "").replaceFirst("^\\d+[.)]\\s+", "");
            cur.bullets.add(inline(t));
        }
        if (out.isEmpty()) out.add(new Slide(fallbackTitle == null ? "" : fallbackTitle, null));
        return out;
    }

    /* ─────────────────────── 公共小工具 ─────────────────────── */

    static String esc(String s) {
        if (s == null) return "";
        StringBuilder sb = new StringBuilder(s.length() + 16);
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            switch (c) {
                case '&': sb.append("&amp;"); break;
                case '<': sb.append("&lt;"); break;
                case '>': sb.append("&gt;"); break;
                case '"': sb.append("&quot;"); break;
                case '\'': sb.append("&apos;"); break;
                default:
                    // XML 1.0 不允许的控制字符一律去掉，否则 Word/WPS 会报文件损坏
                    if (c == '\t' || c == '\n' || c == '\r' || c >= 0x20) sb.append(c);
            }
        }
        return sb.toString();
    }

    private static String nowIso() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.ROOT);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    private static byte[] utf8(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    private static void zipTo(File out, Map<String, byte[]> entries) throws IOException {
        File parent = out.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        try (ZipOutputStream zos = new ZipOutputStream(new FileOutputStream(out))) {
            for (Map.Entry<String, byte[]> e : entries.entrySet()) {
                ZipEntry ze = new ZipEntry(e.getKey());
                ze.setTime(0L);
                zos.putNextEntry(ze);
                zos.write(e.getValue());
                zos.closeEntry();
            }
        }
    }

    private static String coreXml(String title) {
        String t = esc(title == null ? "" : title);
        String now = nowIso();
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<cp:coreProperties xmlns:cp=\"http://schemas.openxmlformats.org/package/2006/metadata/core-properties\""
                + " xmlns:dc=\"http://purl.org/dc/elements/1.1/\" xmlns:dcterms=\"http://purl.org/dc/terms/\""
                + " xmlns:dcmitype=\"http://purl.org/dc/dcmitype/\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\">"
                + "<dc:title>" + t + "</dc:title><dc:creator>Xiaoyu Agent</dc:creator>"
                + "<cp:lastModifiedBy>Xiaoyu Agent</cp:lastModifiedBy>"
                + "<dcterms:created xsi:type=\"dcterms:W3CDTF\">" + now + "</dcterms:created>"
                + "<dcterms:modified xsi:type=\"dcterms:W3CDTF\">" + now + "</dcterms:modified>"
                + "</cp:coreProperties>";
    }

    private static String appXml() {
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Properties xmlns=\"http://schemas.openxmlformats.org/officeDocument/2006/extended-properties\""
                + " xmlns:vt=\"http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes\">"
                + "<Application>Xiaoyu Agent Mobile</Application></Properties>";
    }

    private static String rootRels(String mainPart, String mainType) {
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + "<Relationship Id=\"rId1\" Type=\"" + mainType + "\" Target=\"" + mainPart + "\"/>"
                + "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties\" Target=\"docProps/core.xml\"/>"
                + "<Relationship Id=\"rId3\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties\" Target=\"docProps/app.xml\"/>"
                + "</Relationships>";
    }

    /* ─────────────────────── DOCX ─────────────────────── */

    public static void writeDocx(File out, String title, String markdown) throws IOException {
        List<Block> blocks = parseMarkdown(markdown);
        StringBuilder body = new StringBuilder();

        if (title != null && !title.trim().isEmpty()) {
            body.append("<w:p><w:pPr><w:pStyle w:val=\"Title\"/></w:pPr><w:r><w:t xml:space=\"preserve\">")
                    .append(esc(title.trim())).append("</w:t></w:r></w:p>");
        }
        for (Block b : blocks) {
            switch (b.type) {
                case B_H1:
                    docxPara(body, "Heading1", b.text, false);
                    break;
                case B_H2:
                    docxPara(body, "Heading2", b.text, false);
                    break;
                case B_H3:
                    docxPara(body, "Heading3", b.text, false);
                    break;
                case B_BULLET:
                    docxList(body, "• " + b.text);
                    break;
                case B_NUM:
                    docxList(body, "• " + b.text);
                    break;
                case B_CODE:
                    for (String ln : b.lines) {
                        docxCode(body, ln);
                    }
                    break;
                case B_HR:
                    body.append("<w:p><w:r><w:br w:type=\"page\"/></w:r></w:p>");
                    break;
                case B_TABLE:
                    docxTable(body, b.rows);
                    break;
                default:
                    String[] paras = b.text.split("\n");
                    for (String p : paras) docxPara(body, null, p, false);
            }
        }

        String doc = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\""
                + " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">"
                + "<w:body>" + body
                + "<w:sectPr><w:pgSz w:w=\"11906\" w:h=\"16838\"/>"
                + "<w:pgMar w:top=\"1440\" w:right=\"1440\" w:bottom=\"1440\" w:left=\"1440\" w:header=\"708\" w:footer=\"708\" w:gutter=\"0\"/>"
                + "</w:sectPr></w:body></w:document>";

        String contentTypes = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                + "<Override PartName=\"/word/document.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml\"/>"
                + "<Override PartName=\"/word/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml\"/>"
                + "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/>"
                + "<Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/>"
                + "</Types>";

        String wordRels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>"
                + "</Relationships>";

        Map<String, byte[]> z = new LinkedHashMap<>();
        z.put("[Content_Types].xml", utf8(contentTypes));
        z.put("_rels/.rels", utf8(rootRels("word/document.xml",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument")));
        z.put("word/document.xml", utf8(doc));
        z.put("word/styles.xml", utf8(docxStyles()));
        z.put("word/_rels/document.xml.rels", utf8(wordRels));
        z.put("docProps/core.xml", utf8(coreXml(title)));
        z.put("docProps/app.xml", utf8(appXml()));
        zipTo(out, z);
    }

    private static void docxPara(StringBuilder sb, String style, String text, boolean bold) {
        sb.append("<w:p>");
        if (style != null) sb.append("<w:pPr><w:pStyle w:val=\"").append(style).append("\"/></w:pPr>");
        sb.append("<w:r>");
        if (bold) sb.append("<w:rPr><w:b/></w:rPr>");
        for (int i = 0; i < text.length(); i++) {
            if (i > 0 && text.charAt(i - 1) == '\n') sb.append("<w:br/>");
        }
        sb.append("<w:t xml:space=\"preserve\">").append(esc(text.replace("\n", "\n"))).append("</w:t></w:r></w:p>");
    }

    private static void docxList(StringBuilder sb, String text) {
        sb.append("<w:p><w:pPr><w:ind w:left=\"420\" w:hanging=\"240\"/></w:pPr>")
                .append("<w:r><w:t xml:space=\"preserve\">").append(esc(text)).append("</w:t></w:r></w:p>");
    }

    private static void docxCode(StringBuilder sb, String line) {
        sb.append("<w:p><w:pPr><w:spacing w:after=\"0\"/><w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"F2F2F2\"/>")
                .append("<w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/><w:sz w:val=\"18\"/></w:rPr></w:pPr>")
                .append("<w:r><w:rPr><w:rFonts w:ascii=\"Consolas\" w:hAnsi=\"Consolas\"/><w:sz w:val=\"18\"/></w:rPr>")
                .append("<w:t xml:space=\"preserve\">").append(esc(line.isEmpty() ? " " : line)).append("</w:t></w:r></w:p>");
    }

    private static void docxTable(StringBuilder sb, List<String[]> rows) {
        if (rows.isEmpty()) return;
        int cols = 0;
        for (String[] r : rows) cols = Math.max(cols, r.length);
        if (cols == 0) return;
        sb.append("<w:tbl><w:tblPr><w:tblW w:w=\"0\" w:type=\"auto\"/><w:tblBorders>");
        for (String side : new String[]{"top", "left", "bottom", "right", "insideH", "insideV"}) {
            sb.append("<w:").append(side).append(" w:val=\"single\" w:sz=\"4\" w:space=\"0\" w:color=\"999999\"/>");
        }
        sb.append("</w:tblBorders></w:tblPr>");
        for (int r = 0; r < rows.size(); r++) {
            String[] row = rows.get(r);
            sb.append("<w:tr>");
            if (r == 0) sb.append("<w:trPr><w:tblHeader/></w:trPr>");
            for (int c = 0; c < cols; c++) {
                String cell = c < row.length ? row[c] : "";
                sb.append("<w:tc><w:tcPr><w:tcW w:w=\"0\" w:type=\"auto\"/>");
                if (r == 0) sb.append("<w:shd w:val=\"clear\" w:color=\"auto\" w:fill=\"E8EEF7\"/>");
                sb.append("</w:tcPr><w:p><w:r>");
                if (r == 0) sb.append("<w:rPr><w:b/></w:rPr>");
                sb.append("<w:t xml:space=\"preserve\">").append(esc(cell)).append("</w:t></w:r></w:p></w:tc>");
            }
            sb.append("</w:tr>");
        }
        sb.append("</w:tbl><w:p/>");
    }

    private static String docxStyles() {
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<w:styles xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">"
                + "<w:docDefaults><w:rPrDefault><w:rPr>"
                + "<w:rFonts w:ascii=\"Calibri\" w:hAnsi=\"Calibri\" w:eastAsia=\"Microsoft YaHei\" w:cs=\"Times New Roman\"/>"
                + "<w:sz w:val=\"22\"/><w:szCs w:val=\"22\"/>"
                + "</w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after=\"120\" w:line=\"300\" w:lineRule=\"auto\"/></w:pPr></w:pPrDefault></w:docDefaults>"
                + "<w:style w:type=\"paragraph\" w:default=\"1\" w:styleId=\"Normal\"><w:name w:val=\"Normal\"/><w:qFormat/></w:style>"
                + "<w:style w:type=\"paragraph\" w:styleId=\"Title\"><w:name w:val=\"Title\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>"
                + "<w:pPr><w:jc w:val=\"center\"/><w:spacing w:before=\"240\" w:after=\"240\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"44\"/><w:szCs w:val=\"44\"/></w:rPr></w:style>"
                + "<w:style w:type=\"paragraph\" w:styleId=\"Heading1\"><w:name w:val=\"heading 1\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>"
                + "<w:pPr><w:keepNext/><w:spacing w:before=\"240\" w:after=\"120\"/><w:outlineLvl w:val=\"0\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"36\"/><w:szCs w:val=\"36\"/></w:rPr></w:style>"
                + "<w:style w:type=\"paragraph\" w:styleId=\"Heading2\"><w:name w:val=\"heading 2\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>"
                + "<w:pPr><w:keepNext/><w:spacing w:before=\"180\" w:after=\"80\"/><w:outlineLvl w:val=\"1\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"30\"/><w:szCs w:val=\"30\"/></w:rPr></w:style>"
                + "<w:style w:type=\"paragraph\" w:styleId=\"Heading3\"><w:name w:val=\"heading 3\"/><w:basedOn w:val=\"Normal\"/><w:next w:val=\"Normal\"/><w:qFormat/>"
                + "<w:pPr><w:keepNext/><w:spacing w:before=\"120\" w:after=\"60\"/><w:outlineLvl w:val=\"2\"/></w:pPr><w:rPr><w:b/><w:sz w:val=\"26\"/><w:szCs w:val=\"26\"/></w:rPr></w:style>"
                + "</w:styles>";
    }

    /* ─────────────────────── PPTX ─────────────────────── */

    public static void writePptx(File out, String docTitle, List<Slide> slides) throws IOException {
        if (slides == null) slides = new ArrayList<>();
        if (slides.isEmpty()) slides.add(new Slide(docTitle == null ? "" : docTitle, null));

        /* 16:9：12192000 x 6858000 EMU */
        final long W = 12192000L, H = 6858000L;
        int n = slides.size();

        StringBuilder sldIds = new StringBuilder();
        StringBuilder presRels = new StringBuilder();
        StringBuilder ctOverrides = new StringBuilder();
        for (int i = 0; i < n; i++) {
            sldIds.append("<p:sldId id=\"").append(256 + i).append("\" r:id=\"rId").append(i + 2).append("\"/>");
            presRels.append("<Relationship Id=\"rId").append(i + 2)
                    .append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide\" Target=\"slides/slide")
                    .append(i + 1).append(".xml\"/>");
            ctOverrides.append("<Override PartName=\"/ppt/slides/slide").append(i + 1)
                    .append(".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slide+xml\"/>");
        }
        int ridAfterSlides = n + 2;

        String presentation = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<p:presentation xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\""
                + " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\""
                + " xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\" saveSubsetFonts=\"1\">"
                + "<p:sldMasterIdLst><p:sldMasterId id=\"2147483648\" r:id=\"rId1\"/></p:sldMasterIdLst>"
                + "<p:sldIdLst>" + sldIds + "</p:sldIdLst>"
                + "<p:sldSz cx=\"" + W + "\" cy=\"" + H + "\"/>"
                + "<p:notesSz cx=\"6858000\" cy=\"9144000\"/>"
                + "<p:defaultTextStyle><a:defPPr><a:defRPr lang=\"zh-CN\"/></a:defPPr>"
                + "<a:lvl1pPr marL=\"0\" algn=\"l\" defTabSz=\"914400\" rtl=\"0\" eaLnBrk=\"1\" latinLnBrk=\"0\" hangingPunct=\"1\">"
                + "<a:defRPr sz=\"1800\" kern=\"1200\"><a:solidFill><a:schemeClr val=\"tx1\"/></a:solidFill>"
                + "<a:latin typeface=\"+mn-lt\"/><a:ea typeface=\"+mn-ea\"/><a:cs typeface=\"+mn-cs\"/></a:defRPr></a:lvl1pPr>"
                + "</p:defaultTextStyle></p:presentation>";

        String presentationRels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster\" Target=\"slideMasters/slideMaster1.xml\"/>"
                + presRels
                + "<Relationship Id=\"rId" + ridAfterSlides + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/presProps\" Target=\"presProps.xml\"/>"
                + "<Relationship Id=\"rId" + (ridAfterSlides + 1) + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/viewProps\" Target=\"viewProps.xml\"/>"
                + "<Relationship Id=\"rId" + (ridAfterSlides + 2) + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme\" Target=\"theme/theme1.xml\"/>"
                + "<Relationship Id=\"rId" + (ridAfterSlides + 3) + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/tableStyles\" Target=\"tableStyles.xml\"/>"
                + "</Relationships>";

        String contentTypes = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                + "<Default Extension=\"png\" ContentType=\"image/png\"/>"
                + "<Default Extension=\"jpeg\" ContentType=\"image/jpeg\"/>"
                + "<Default Extension=\"jpg\" ContentType=\"image/jpeg\"/>"
                + "<Default Extension=\"gif\" ContentType=\"image/gif\"/>"
                + "<Default Extension=\"bmp\" ContentType=\"image/bmp\"/>"
                + "<Override PartName=\"/ppt/presentation.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml\"/>"
                + "<Override PartName=\"/ppt/slideMasters/slideMaster1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml\"/>"
                + "<Override PartName=\"/ppt/slideLayouts/slideLayout1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml\"/>"
                + "<Override PartName=\"/ppt/theme/theme1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.theme+xml\"/>"
                + ctOverrides
                + "<Override PartName=\"/ppt/presProps.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.presProps+xml\"/>"
                + "<Override PartName=\"/ppt/viewProps.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.viewProps+xml\"/>"
                + "<Override PartName=\"/ppt/tableStyles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.presentationml.tableStyles+xml\"/>"
                + "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/>"
                + "<Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/>"
                + "</Types>";

        String slideMaster = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<p:sldMaster xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\""
                + " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\""
                + " xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\">"
                + "<p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val=\"FFFFFF\"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"
                + "<p:spTree>"
                + "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>"
                + "<p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>"
                + "</p:spTree></p:cSld>"
                + "<p:clrMap bg1=\"lt1\" tx1=\"dk1\" bg2=\"lt2\" tx2=\"dk2\" accent1=\"accent1\" accent2=\"accent2\""
                + " accent3=\"accent3\" accent4=\"accent4\" accent5=\"accent5\" accent6=\"accent6\" hlink=\"hlink\" folHlink=\"folHlink\"/>"
                + "<p:sldLayoutIdLst><p:sldLayoutId id=\"2147483649\" r:id=\"rId1\"/></p:sldLayoutIdLst>"
                + "</p:sldMaster>";

        String slideMasterRels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout\" Target=\"../slideLayouts/slideLayout1.xml\"/>"
                + "<Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme\" Target=\"../theme/theme1.xml\"/>"
                + "</Relationships>";

        String slideLayout = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<p:sldLayout xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\""
                + " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\""
                + " xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\" type=\"blank\" preserve=\"1\">"
                + "<p:cSld name=\"Blank\"><p:spTree>"
                + "<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>"
                + "<p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>"
                + "</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>";

        String slideLayoutRels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster\" Target=\"../slideMasters/slideMaster1.xml\"/>"
                + "</Relationships>";

        String presProps = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<p:presentationPr xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\""
                + " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\""
                + " xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"/>";

        String viewProps = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<p:viewPr xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\""
                + " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\""
                + " xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\">"
                + "<p:normViewPr><p:guideLst/></p:normViewPr></p:viewPr>";

        String tableStyles = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<a:tblStyleLst xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" def=\"{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}\"/>";

        String slideRels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + "<Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout\" Target=\"../slideLayouts/slideLayout1.xml\"/>"
                + "</Relationships>";

        Map<String, byte[]> z = new LinkedHashMap<>();
        z.put("[Content_Types].xml", utf8(contentTypes));
        z.put("_rels/.rels", utf8(rootRels("ppt/presentation.xml",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument")));
        z.put("docProps/core.xml", utf8(coreXml(docTitle)));
        z.put("docProps/app.xml", utf8(appXml()));
        z.put("ppt/presentation.xml", utf8(presentation));
        z.put("ppt/_rels/presentation.xml.rels", utf8(presentationRels));
        z.put("ppt/slideMasters/slideMaster1.xml", utf8(slideMaster));
        z.put("ppt/slideMasters/_rels/slideMaster1.xml.rels", utf8(slideMasterRels));
        z.put("ppt/slideLayouts/slideLayout1.xml", utf8(slideLayout));
        z.put("ppt/slideLayouts/_rels/slideLayout1.xml.rels", utf8(slideLayoutRels));
        z.put("ppt/theme/theme1.xml", utf8(themeXml()));
        z.put("ppt/presProps.xml", utf8(presProps));
        z.put("ppt/viewProps.xml", utf8(viewProps));
        z.put("ppt/tableStyles.xml", utf8(tableStyles));

        /* 【1.1.21 加·幻灯片嵌图】每页的 images 读进 ppt/media/，建立 slide 的图片关系，
         * 再交给 slideXml 画 <p:pic>（等比缩放，不会变形）。 */
        int mediaSeq = 0;
        for (int i = 0; i < n; i++) {
            Slide sl = slides.get(i);
            List<SlideImg> simgs = new ArrayList<>();
            StringBuilder rels = new StringBuilder();
            if (sl.images != null) {
                for (String p : sl.images) {
                    if (p == null || p.trim().isEmpty()) continue;
                    File f = new File(p.trim());
                    if (!f.isFile() || f.length() <= 0 || f.length() > 20L * 1024 * 1024) continue;
                    String ext = extOf(f.getName());
                    if (!(ext.equals("png") || ext.equals("jpeg") || ext.equals("jpg")
                            || ext.equals("gif") || ext.equals("bmp"))) continue;
                    byte[] data;
                    try {
                        data = readAll(f);
                    } catch (Exception e) {
                        continue;
                    }
                    int[] wh = imageSize(data, ext);
                    if (wh == null || wh[0] <= 0 || wh[1] <= 0) continue;
                    mediaSeq++;
                    String mediaName = "image" + mediaSeq + "." + ext;
                    z.put("ppt/media/" + mediaName, data);
                    String rid = "rId" + (2 + simgs.size());
                    rels.append("<Relationship Id=\"").append(rid)
                            .append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/image\" Target=\"../media/")
                            .append(mediaName).append("\"/>");
                    simgs.add(new SlideImg(rid, wh[0], wh[1]));
                }
            }
            z.put("ppt/slides/slide" + (i + 1) + ".xml", utf8(slideXml(sl, W, H, i == 0, simgs)));
            z.put("ppt/slides/_rels/slide" + (i + 1) + ".xml.rels", utf8(
                    slideRels.replace("</Relationships>", rels + "</Relationships>")));
        }
        zipTo(out, z);
    }

    private static String extOf(String name) {
        int dot = name == null ? -1 : name.lastIndexOf('.');
        return dot < 0 ? "" : name.substring(dot + 1).toLowerCase(Locale.ROOT);
    }

    private static byte[] readAll(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            return bos.toByteArray();
        }
    }

    /** 读图片像素尺寸：PNG / JPEG / GIF / BMP；读不出返回 null（该图跳过，不破坏整份 pptx）。 */
    private static int[] imageSize(byte[] b, String ext) {
        try {
            if ("png".equals(ext)) {
                if (b.length < 24) return null;
                if ((b[0] & 0xff) != 0x89 || b[1] != 'P' || b[2] != 'N' || b[3] != 'G') return null;
                return new int[]{be32(b, 16), be32(b, 20)};
            }
            if ("gif".equals(ext)) {
                if (b.length < 10) return null;
                if (b[0] != 'G' || b[1] != 'I' || b[2] != 'F') return null;
                return new int[]{le16(b, 6), le16(b, 8)};
            }
            if ("bmp".equals(ext)) {
                if (b.length < 26) return null;
                if (b[0] != 'B' || b[1] != 'M') return null;
                return new int[]{le32(b, 18), Math.abs(le32(b, 22))};
            }
            if ("jpg".equals(ext) || "jpeg".equals(ext)) {
                if (b.length < 4 || (b[0] & 0xff) != 0xFF || (b[1] & 0xff) != 0xD8) return null;
                int i = 2;
                while (i + 9 < b.length) {
                    if ((b[i] & 0xff) != 0xFF) {
                        i++;
                        continue;
                    }
                    int m = b[i + 1] & 0xff;
                    if (m == 0xD8 || m == 0x01 || (m >= 0xD0 && m <= 0xD7)) {
                        i += 2;
                        continue;
                    }
                    if (m == 0xD9 || m == 0xDA) break;
                    int len = ((b[i + 2] & 0xff) << 8) | (b[i + 3] & 0xff);
                    if (len < 2) break;
                    /* SOF0..SOF3, SOF5..SOF7, SOF9..SOF11, SOF13..SOF15 */
                    if ((m >= 0xC0 && m <= 0xC3) || (m >= 0xC5 && m <= 0xC7)
                            || (m >= 0xC9 && m <= 0xCB) || (m >= 0xCD && m <= 0xCF)) {
                        int h = ((b[i + 5] & 0xff) << 8) | (b[i + 6] & 0xff);
                        int w = ((b[i + 7] & 0xff) << 8) | (b[i + 8] & 0xff);
                        return new int[]{w, h};
                    }
                    i += 2 + len;
                }
                return null;
            }
        } catch (Exception ignored) {
        }
        return null;
    }

    private static int be32(byte[] b, int off) {
        return ((b[off] & 0xff) << 24) | ((b[off + 1] & 0xff) << 16)
                | ((b[off + 2] & 0xff) << 8) | (b[off + 3] & 0xff);
    }

    private static int le16(byte[] b, int off) {
        return (b[off] & 0xff) | ((b[off + 1] & 0xff) << 8);
    }

    private static int le32(byte[] b, int off) {
        return (b[off] & 0xff) | ((b[off + 1] & 0xff) << 8)
                | ((b[off + 2] & 0xff) << 16) | ((b[off + 3] & 0xff) << 24);
    }

    private static String slideXml(Slide s, long W, long H, boolean cover, List<SlideImg> imgs) {
        StringBuilder sb = new StringBuilder();
        sb.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n");
        sb.append("<p:sld xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\"");
        sb.append(" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"");
        sb.append(" xmlns:p=\"http://schemas.openxmlformats.org/presentationml/2006/main\"><p:cSld><p:spTree>");
        sb.append("<p:nvGrpSpPr><p:cNvPr id=\"1\" name=\"\"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>");
        sb.append("<p:grpSpPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"0\" cy=\"0\"/><a:chOff x=\"0\" y=\"0\"/><a:chExt cx=\"0\" cy=\"0\"/></a:xfrm></p:grpSpPr>");

        /* 顶部装饰条（封面蓝色，内页深灰） */
        sb.append("<p:sp><p:nvSpPr><p:cNvPr id=\"2\" name=\"Bar\"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>")
                .append("<p:spPr><a:xfrm><a:off x=\"0\" y=\"0\"/><a:ext cx=\"").append(W).append("\" cy=\"152400\"/></a:xfrm>")
                .append("<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom><a:solidFill><a:srgbClr val=\"")
                .append(cover ? "2563EB" : "0F172A").append("\"/></a:solidFill><a:ln><a:noFill/></a:ln></p:spPr></p:sp>");

        /* 标题 */
        long titleY = cover ? 2050000L : 457200L;
        long titleH = 1325563L;
        sb.append("<p:sp><p:nvSpPr><p:cNvPr id=\"3\" name=\"Title\"/>")
                .append("<p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"title\"/></p:nvPr></p:nvSpPr>")
                .append("<p:spPr><a:xfrm><a:off x=\"838200\" y=\"").append(titleY).append("\"/><a:ext cx=\"10515600\" cy=\"").append(titleH).append("\"/></a:xfrm>")
                .append("<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr>")
                .append("<p:txBody><a:bodyPr wrap=\"square\" lIns=\"91440\" tIns=\"45720\" rIns=\"91440\" bIns=\"45720\"><a:normAutofit/></a:bodyPr><a:lstStyle/>")
                .append("<a:p><a:r><a:rPr lang=\"zh-CN\" altLang=\"en-US\" sz=\"").append(cover ? "4400" : "3200").append("\" b=\"1\">")
                .append("<a:solidFill><a:srgbClr val=\"").append(cover ? "0F172A" : "0F172A").append("\"/></a:solidFill>")
                .append("<a:latin typeface=\"Microsoft YaHei\"/><a:ea typeface=\"Microsoft YaHei\"/></a:rPr>")
                .append("<a:t>").append(esc(s.title)).append("</a:t></a:r></a:p></p:txBody></p:sp>");

        /* 正文要点 */
        boolean hasImg = imgs != null && !imgs.isEmpty();
        long bodyW = hasImg ? 5300000L : 10515600L;
        if (!s.bullets.isEmpty()) {
            long bodyY = cover ? 3500000L : 1800000L;
            long bodyH = H - bodyY - 500000L;
            sb.append("<p:sp><p:nvSpPr><p:cNvPr id=\"4\" name=\"Body\"/>")
                    .append("<p:cNvSpPr><a:spLocks noGrp=\"1\"/></p:cNvSpPr><p:nvPr><p:ph type=\"body\" idx=\"1\"/></p:nvPr></p:nvSpPr>")
                    .append("<p:spPr><a:xfrm><a:off x=\"838200\" y=\"").append(bodyY).append("\"/><a:ext cx=\"").append(bodyW).append("\" cy=\"").append(bodyH).append("\"/></a:xfrm>")
                    .append("<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr>")
                    .append("<p:txBody><a:bodyPr wrap=\"square\" lIns=\"91440\" tIns=\"45720\" rIns=\"91440\" bIns=\"45720\"><a:normAutofit/></a:bodyPr><a:lstStyle/>");
            for (String b : s.bullets) {
                String t = b == null ? "" : b;
                boolean sub = t.startsWith("  ") || t.startsWith("\t");
                String text = t.trim();
                /* 二级要点：用 > 开头表示缩进一层 */
                if (text.startsWith(">")) {
                    sub = true;
                    text = text.substring(1).trim();
                }
                sb.append("<a:p><a:pPr marL=\"").append(sub ? 571500 : 285750)
                        .append("\" lvl=\"").append(sub ? 1 : 0).append("\"><a:spcBef><a:spcPts val=\"600\"/></a:spcBef>")
                        .append("<a:buFont typeface=\"Arial\"/><a:buChar char=\"•\"/></a:pPr>")
                        .append("<a:r><a:rPr lang=\"zh-CN\" altLang=\"en-US\" sz=\"").append(sub ? "1800" : "2200").append("\" dirty=\"0\">")
                        .append("<a:solidFill><a:srgbClr val=\"1F2937\"/></a:solidFill>")
                        .append("<a:latin typeface=\"Microsoft YaHei\"/><a:ea typeface=\"Microsoft YaHei\"/></a:rPr>")
                        .append("<a:t>").append(esc(text)).append("</a:t></a:r></a:p>");
            }
            sb.append("</p:txBody></p:sp>");
        }
        /**
         * 【1.1.21 加·真正的图文并排】有图片就往页面里放 <p:pic>（不是只写「配图说明」）：
         *   · 有要点的页：要点在左半，图片在右半；
         *   · 没要点的页：图片占满标题下面整块，多张图按网格排，每张等比缩放、居中。
         */
        if (hasImg) {
            boolean side = !s.bullets.isEmpty();
            long areaX = side ? 6450000L : 838200L;
            long areaW = side ? 5320000L : 10515600L;
            long areaY = cover ? 3500000L : 1800000L;
            long areaH = H - areaY - 480000L;
            if (areaH < 800000L) areaH = 800000L;
            int cnt = imgs.size();
            int cols = side ? 1 : (cnt <= 1 ? 1 : (cnt <= 4 ? 2 : 3));
            int rows = (cnt + cols - 1) / cols;
            long gap = 120000L;
            long cellW = (areaW - gap * (cols - 1)) / cols;
            long cellH = (areaH - gap * (rows - 1)) / rows;
            for (int k = 0; k < cnt; k++) {
                SlideImg im = imgs.get(k);
                int r = k / cols;
                int c = k % cols;
                long cx0 = areaX + c * (cellW + gap);
                long cy0 = areaY + r * (cellH + gap);
                double ar = (double) im.pxW / (double) im.pxH;
                long cw;
                long ch;
                if ((double) cellW / (double) cellH > ar) {
                    ch = cellH;
                    cw = (long) (cellH * ar);
                } else {
                    cw = cellW;
                    ch = (long) (cellW / ar);
                }
                long ox = cx0 + (cellW - cw) / 2;
                long oy = cy0 + (cellH - ch) / 2;
                sb.append("<p:pic><p:nvPicPr><p:cNvPr id=\"").append(10 + k)
                        .append("\" name=\"Picture ").append(10 + k).append("\"/>")
                        .append("<p:cNvPicPr><a:picLocks noChangeAspect=\"1\"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>")
                        .append("<p:blipFill><a:blip r:embed=\"").append(im.rid)
                        .append("\"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>")
                        .append("<p:spPr><a:xfrm><a:off x=\"").append(ox).append("\" y=\"").append(oy)
                        .append("\"/><a:ext cx=\"").append(cw).append("\" cy=\"").append(ch).append("\"/></a:xfrm>")
                        .append("<a:prstGeom prst=\"rect\"><a:avLst/></a:prstGeom></p:spPr></p:pic>");
            }
        }
        sb.append("</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>");
        return sb.toString();
    }

    private static String themeXml() {
        String accents = "4472C4 ED7D31 A5A5A5 FFC000 5B9BD5 70AD47";
        StringBuilder acc = new StringBuilder();
        String[] names = {"accent1", "accent2", "accent3", "accent4", "accent5", "accent6"};
        String[] vals = accents.split(" ");
        for (int i = 0; i < names.length; i++) {
            acc.append("<a:").append(names[i]).append("><a:srgbClr val=\"").append(vals[i]).append("\"/></a:").append(names[i]).append(">");
        }
        return "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<a:theme xmlns:a=\"http://schemas.openxmlformats.org/drawingml/2006/main\" name=\"Office Theme\"><a:themeElements>"
                + "<a:clrScheme name=\"Office\">"
                + "<a:dk1><a:sysClr val=\"windowText\" lastClr=\"000000\"/></a:dk1>"
                + "<a:lt1><a:sysClr val=\"window\" lastClr=\"FFFFFF\"/></a:lt1>"
                + "<a:dk2><a:srgbClr val=\"44546A\"/></a:dk2><a:lt2><a:srgbClr val=\"E7E6E6\"/></a:lt2>"
                + acc
                + "<a:hlink><a:srgbClr val=\"0563C1\"/></a:hlink><a:folHlink><a:srgbClr val=\"954F72\"/></a:folHlink>"
                + "</a:clrScheme>"
                + "<a:fontScheme name=\"Office\">"
                + "<a:majorFont><a:latin typeface=\"Calibri Light\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:majorFont>"
                + "<a:minorFont><a:latin typeface=\"Calibri\"/><a:ea typeface=\"\"/><a:cs typeface=\"\"/></a:minorFont>"
                + "</a:fontScheme>"
                + "<a:fmtScheme name=\"Office\">"
                + "<a:fillStyleLst><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:fillStyleLst>"
                + "<a:lnStyleLst>"
                + "<a:ln w=\"9525\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/></a:ln>"
                + "<a:ln w=\"25400\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/></a:ln>"
                + "<a:ln w=\"38100\" cap=\"flat\" cmpd=\"sng\" algn=\"ctr\"><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:prstDash val=\"solid\"/></a:ln>"
                + "</a:lnStyleLst>"
                + "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>"
                + "<a:bgFillStyleLst><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill><a:solidFill><a:schemeClr val=\"phClr\"/></a:solidFill></a:bgFillStyleLst>"
                + "</a:fmtScheme></a:themeElements>"
                + "<a:objectDefaults/><a:extraClrSchemeLst/></a:theme>";
    }

    /* ─────────────────────── XLSX ─────────────────────── */

    public static void writeXlsx(File out, List<Sheet> sheets) throws IOException {
        if (sheets == null) sheets = new ArrayList<>();
        if (sheets.isEmpty()) sheets.add(new Sheet());

        StringBuilder pres = new StringBuilder();
        StringBuilder wbRels = new StringBuilder();
        StringBuilder ctOver = new StringBuilder();
        String[] chars = {"A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z"};

        Map<String, byte[]> z = new LinkedHashMap<>();
        for (int si = 0; si < sheets.size(); si++) {
            Sheet sh = sheets.get(si);
            String name = (sh.name == null || sh.name.trim().isEmpty()) ? ("Sheet" + (si + 1)) : sh.name.trim();
            // Excel 工作表名不能含 []:*?/\，且最长 31 字
            name = name.replaceAll("[\\\\/\\[\\]:*?]", "_");
            if (name.length() > 31) name = name.substring(0, 31);
            if (name.isEmpty()) name = "Sheet" + (si + 1);

            pres.append("<sheet name=\"").append(esc(name)).append("\" sheetId=\"").append(si + 1)
                    .append("\" r:id=\"rId").append(si + 1).append("\"/>");
            wbRels.append("<Relationship Id=\"rId").append(si + 1)
                    .append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet")
                    .append(si + 1).append(".xml\"/>");
            ctOver.append("<Override PartName=\"/xl/worksheets/sheet").append(si + 1)
                    .append(".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");

            StringBuilder sd = new StringBuilder();
            for (int r = 0; r < sh.rows.size(); r++) {
                List<String> row = sh.rows.get(r);
                if (row == null) continue;
                sd.append("<row r=\"").append(r + 1).append("\">");
                for (int c = 0; c < row.size(); c++) {
                    String v = row.get(c);
                    if (v == null) continue;
                    sd.append("<c r=\"").append(colName(c, chars)).append(r + 1)
                            .append("\" t=\"inlineStr\"><is><t xml:space=\"preserve\">")
                            .append(esc(v)).append("</t></is></c>");
                }
                sd.append("</row>");
            }
            String sheetXml = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                    + "<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
                    + "<sheetData>" + sd + "</sheetData></worksheet>";
            z.put("xl/worksheets/sheet" + (si + 1) + ".xml", utf8(sheetXml));
        }
        int n = sheets.size();
        int styleRid = n + 1;

        String workbook = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\""
                + " xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\">"
                + "<sheets>" + pres + "</sheets></workbook>";
        String workbookRels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">"
                + wbRels
                + "<Relationship Id=\"rId" + styleRid + "\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>"
                + "</Relationships>";
        String contentTypes = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">"
                + "<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>"
                + "<Default Extension=\"xml\" ContentType=\"application/xml\"/>"
                + "<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>"
                + ctOver
                + "<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>"
                + "<Override PartName=\"/docProps/core.xml\" ContentType=\"application/vnd.openxmlformats-package.core-properties+xml\"/>"
                + "<Override PartName=\"/docProps/app.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.extended-properties+xml\"/>"
                + "</Types>";
        String styles = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>\n"
                + "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
                + "<fonts count=\"1\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts>"
                + "<fills count=\"2\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill></fills>"
                + "<borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders>"
                + "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>"
                + "<cellXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/></cellXfs>"
                + "</styleSheet>";

        Map<String, byte[]> all = new LinkedHashMap<>();
        all.put("[Content_Types].xml", utf8(contentTypes));
        all.put("_rels/.rels", utf8(rootRels("xl/workbook.xml",
                "http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument")));
        all.put("docProps/core.xml", utf8(coreXml(null)));
        all.put("docProps/app.xml", utf8(appXml()));
        all.put("xl/workbook.xml", utf8(workbook));
        all.put("xl/_rels/workbook.xml.rels", utf8(workbookRels));
        all.put("xl/styles.xml", utf8(styles));
        all.putAll(z);
        zipTo(out, all);
    }

    private static String colName(int c, String[] chars) {
        if (c < 26) return chars[c];
        return chars[(c / 26) - 1] + chars[c % 26];
    }
}
