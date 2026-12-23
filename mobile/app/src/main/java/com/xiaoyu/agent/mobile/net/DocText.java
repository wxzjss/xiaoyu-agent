package com.xiaoyu.agent.mobile.net;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.zip.Inflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * 【2026-12-23 加·手机导入文件支持 Word / PDF】
 *
 * 手机版零第三方依赖（APK 只有 2 MB 上下），所以这里纯手写、只用 JDK 自带类：
 *   · DOCX：本质是 zip，取 word/document.xml，按 w:p / w:t 标签剥出正文文字；
 *   · PDF：扫描 stream 对象，对 /FlateDecode 的流用 Inflater 解压，
 *          再从内容流里抓 Tj / TJ 的字符串操作数。
 *
 * 能力边界要提前说清楚（失败时给中文原因，别装成功）：
 *   · 扫描件 PDF（整页是图片）提不出文字 —— 报「可能是扫描件」；
 *   · 加密 PDF、用了其它 Filter 的流没处理 —— 提不出就报错；
 *   · 老式二进制 .doc 不处理 —— 由上层报「请另存为 .docx 或 .txt」；
 *   · 字体子集编码的 PDF 可能提出来是乱码 —— 这是纯手写方案的天花板。
 *
 * 之所以放在 net 包且不引 Android 类：离机检查（offline-checks）能直接 javac 编译、
 * 用 CheckDocText 造一份真 docx / 真 pdf 喂进来真跑。
 */
public final class DocText {

    /** 单个 zip 条目（document.xml）读入上限，防 zip 炸弹。 */
    private static final int MAX_XML = 16 * 1024 * 1024;

    private DocText() {
    }

    /** 名字 / 魔数看起来是 PDF。 */
    public static boolean isPdf(byte[] data, String name) {
        if (name != null && name.toLowerCase(Locale.ROOT).endsWith(".pdf")) return true;
        return data != null && data.length >= 5
                && data[0] == '%' && data[1] == 'P' && data[2] == 'D' && data[3] == 'F';
    }

    /** 名字 / MIME 看起来是 Word 文档（.docx / .doc）。 */
    public static boolean isWord(String name, String mime) {
        String n = name == null ? "" : name.toLowerCase(Locale.ROOT);
        String m = mime == null ? "" : mime.toLowerCase(Locale.ROOT);
        return n.endsWith(".docx") || n.endsWith(".doc")
                || m.contains("wordprocessingml") || m.equals("application/msword");
    }

    /** 是否是 zip 容器（PK\\x03\\x04 等魔数）。 */
    public static boolean isZip(byte[] data) {
        if (data == null || data.length < 4) return false;
        return data[0] == 'P' && data[1] == 'K'
                && (data[2] == 3 || data[2] == 5 || data[2] == 7);
    }

    /* ───────────────────────── DOCX ───────────────────────── */

    /** 从 .docx 里提取正文纯文本（段落之间换行、单元格之间制表符）。 */
    public static String extractDocx(byte[] data) throws IOException {
        if (data == null || data.length == 0) throw new IOException("文件是空的");
        if (!isZip(data)) throw new IOException("这不是有效的 Word（.docx）文件");
        String xml = null;
        try (ZipInputStream zin = new ZipInputStream(new ByteArrayInputStream(data))) {
            ZipEntry e;
            while ((e = zin.getNextEntry()) != null) {
                if ("word/document.xml".equals(e.getName())) {
                    xml = readEntry(zin, MAX_XML);
                    break;
                }
            }
        } catch (IOException e) {
            throw new IOException("这个 Word 文件打不开（可能已损坏）");
        }
        if (xml == null) {
            throw new IOException("这个压缩包里没有 Word 正文（不是 .docx 文档）");
        }
        String text = docXmlToText(xml);
        if (text.trim().isEmpty()) throw new IOException("这份 Word 文档里没有正文文字");
        return text;
    }

    private static String readEntry(InputStream in, int limit) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) {
            if (out.size() + n > limit) throw new IOException("文档正文太大，超过 " + (limit / 1048576) + " MB");
            out.write(buf, 0, n);
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    /** 剥 word/document.xml 的标签取文字（不引 XML 解析器，够用且不怕命名空间）。 */
    public static String docXmlToText(String xml) {
        StringBuilder out = new StringBuilder();
        boolean inText = false;
        int i = 0, n = xml.length();
        while (i < n) {
            char c = xml.charAt(i);
            if (c == '<') {
                int e = xml.indexOf('>', i);
                if (e < 0) break;
                String tag = xml.substring(i + 1, e).trim();
                boolean closing = tag.startsWith("/");
                if (closing) tag = tag.substring(1);
                boolean selfClose = tag.endsWith("/");
                if (selfClose) tag = tag.substring(0, tag.length() - 1);
                int sp = 0;
                while (sp < tag.length() && !Character.isWhitespace(tag.charAt(sp))) sp++;
                String name = tag.substring(0, sp);
                if (name.equals("w:t")) {
                    inText = !closing && !selfClose;
                } else if (name.equals("w:tab")) {
                    out.append('\t');
                } else if (name.equals("w:br") || name.equals("w:cr")) {
                    out.append('\n');
                } else if (closing && (name.equals("w:p") || name.equals("w:tr"))) {
                    out.append('\n');
                } else if (closing && name.equals("w:tc")) {
                    out.append('\t');
                }
                i = e + 1;
            } else if (inText) {
                int next = xml.indexOf('<', i);
                if (next < 0) next = n;
                out.append(xmlUnescape(xml.substring(i, next)));
                i = next;
            } else {
                i++;
            }
        }
        return tidy(out.toString());
    }

    private static String xmlUnescape(String s) {
        if (s.indexOf('&') < 0) return s;
        StringBuilder b = new StringBuilder(s.length());
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c != '&') {
                b.append(c);
                continue;
            }
            int semi = s.indexOf(';', i);
            if (semi < 0 || semi - i > 10) {
                b.append(c);
                continue;
            }
            String ent = s.substring(i + 1, semi);
            if (ent.equals("amp")) b.append('&');
            else if (ent.equals("lt")) b.append('<');
            else if (ent.equals("gt")) b.append('>');
            else if (ent.equals("quot")) b.append('"');
            else if (ent.equals("apos")) b.append('\'');
            else if (ent.startsWith("#x") || ent.startsWith("#X")) {
                try {
                    b.append((char) Integer.parseInt(ent.substring(2), 16));
                } catch (Exception e) {
                    b.append('&').append(ent).append(';');
                }
            } else if (ent.startsWith("#")) {
                try {
                    b.append((char) Integer.parseInt(ent.substring(1)));
                } catch (Exception e) {
                    b.append('&').append(ent).append(';');
                }
            } else {
                b.append('&').append(ent).append(';');
            }
            i = semi;
        }
        return b.toString();
    }

    /* ───────────────────────── PDF ───────────────────────── */

    /** 从 PDF 里提取能抓到的文字（Tj / TJ 字符串操作数）。 */
    public static String extractPdf(byte[] data) throws IOException {
        if (data == null || data.length < 8) throw new IOException("文件是空的");
        if (!isPdf(data, "")) throw new IOException("这不是有效的 PDF 文件");
        String raw = new String(data, StandardCharsets.ISO_8859_1);
        StringBuilder out = new StringBuilder();
        int pos = 0;
        while (true) {
            int s = raw.indexOf("stream", pos);
            if (s < 0) break;
            // 「endstream」里也含 stream —— 跳过
            if (s >= 3 && raw.startsWith("end", s - 3)) {
                pos = s + 6;
                continue;
            }
            int start = s + 6;
            if (start < raw.length() && raw.charAt(start) == '\r') start++;
            if (start < raw.length() && raw.charAt(start) == '\n') start++;
            int e = raw.indexOf("endstream", start);
            if (e < 0) break;
            int dictStart = raw.lastIndexOf("<<", s);
            String dict = dictStart >= 0 ? raw.substring(dictStart, s) : "";
            boolean flate = dict.contains("/FlateDecode");
            boolean otherFilter = dict.contains("/Filter") && !flate;

            String content = null;
            if (flate) {
                byte[] chunk = java.util.Arrays.copyOfRange(data, start, e);
                content = inflateText(chunk);
            } else if (!otherFilter) {
                content = new String(data, start, e - start, StandardCharsets.ISO_8859_1);
            }
            if (content != null && (content.contains("Tj") || content.contains("TJ"))) {
                extractPdfOps(content, out);
            }
            pos = e + 9;
        }
        String text = tidy(out.toString());
        if (text.isEmpty()) {
            throw new IOException("这份 PDF 里没提取到文字（可能是扫描件、加密或用了不支持的编码）");
        }
        return text;
    }

    private static String inflateText(byte[] chunk) {
        byte[] plain = inflate(chunk, false);
        if (plain == null) plain = inflate(chunk, true);   // 有的 PDF 用裸 deflate
        if (plain == null) return null;
        return new String(plain, StandardCharsets.ISO_8859_1);
    }

    private static byte[] inflate(byte[] chunk, boolean nowrap) {
        Inflater inf = new Inflater(nowrap);
        try {
            inf.setInput(chunk);
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            while (!inf.finished()) {
                int n = inf.inflate(buf);
                if (n <= 0) {
                    if (inf.needsInput() || inf.needsDictionary()) break;
                    break;
                }
                if (out.size() + n > 32 * 1024 * 1024) break;
                out.write(buf, 0, n);
            }
            if (out.size() == 0) return null;
            return out.toByteArray();
        } catch (Exception e) {
            return null;
        } finally {
            inf.end();
        }
    }

    /** 扫内容流里的字符串字面量（括号里的），遇到 Tj/TJ/'/" 就给结果。 */
    private static void extractPdfOps(String content, StringBuilder out) {
        int i = 0, n = content.length();
        StringBuilder pending = new StringBuilder();
        while (i < n) {
            char c = content.charAt(i);
            if (c == '(') {
                StringBuilder lit = new StringBuilder();
                i = readPdfLiteral(content, i + 1, lit);
                pending.append(lit);
            } else if (c == '[' || c == ']' || Character.isWhitespace(c)) {
                i++;
            } else if (c == 'T' && i + 1 < n && (content.charAt(i + 1) == 'j' || content.charAt(i + 1) == 'J')) {
                out.append(pending);
                pending.setLength(0);
                boolean tj = content.charAt(i + 1) == 'j';
                // TJ 里各段之间按文献习惯不补空格，整段结束补个空格
                out.append(tj ? ' ' : ' ');
                i += 2;
            } else if (c == '\'' || c == '"') {
                out.append(pending);
                pending.setLength(0);
                out.append(' ');
                i++;
            } else if (c == 'T' && i + 1 < n && (content.charAt(i + 1) == '*' || content.charAt(i + 1) == 'd')) {
                out.append('\n');
                i += 2;
            } else {
                // 碰到别的操作符或数字，先把攒着的字串记上（只认恰好挂在 Tj/TJ 前面的）
                if (!pending.toString().trim().isEmpty()
                        && (c == 'E' || c == 'S' || c == 'B')) {
                    out.append(pending);
                    pending.setLength(0);
                }
                i++;
            }
        }
    }

    /** 读一个 PDF 字面量字符串（处理转义与嵌套括号），返回结束后的下标。 */
    private static int readPdfLiteral(String s, int start, StringBuilder out) {
        int depth = 1;
        int i = start;
        int n = s.length();
        while (i < n) {
            char c = s.charAt(i);
            if (c == '\\' && i + 1 < n) {
                char d = s.charAt(i + 1);
                switch (d) {
                    case 'n': out.append('\n'); i += 2; break;
                    case 'r': out.append('\r'); i += 2; break;
                    case 't': out.append('\t'); i += 2; break;
                    case 'b': out.append('\b'); i += 2; break;
                    case 'f': out.append('\f'); i += 2; break;
                    case '(': out.append('('); i += 2; break;
                    case ')': out.append(')'); i += 2; break;
                    case '\\': out.append('\\'); i += 2; break;
                    case '\r': i += 2; if (i < n && s.charAt(i) == '\n') i++; break;
                    case '\n': i += 2; break;
                    default:
                        if (d >= '0' && d <= '7') {
                            int val = 0, k = 0;
                            while (k < 3 && i + 1 < n) {
                                char oct = s.charAt(i + 1);
                                if (oct < '0' || oct > '7') break;
                                val = val * 8 + (oct - '0');
                                i++;
                                k++;
                            }
                            out.append((char) val);
                            i++;
                        } else {
                            out.append(d);
                            i += 2;
                        }
                        break;
                }
            } else if (c == '\\' /* 末尾反斜杠 */) {
                i++;
            } else if (c == '(') {
                depth++;
                out.append(c);
                i++;
            } else if (c == ')') {
                depth--;
                if (depth == 0) return i + 1;
                out.append(c);
                i++;
            } else {
                out.append(c);
                i++;
            }
        }
        return i;
    }

    /* ───────────────────────── 清理 ───────────────────────── */

    /** 统一整理空白：行内多空格压一个、段尾去尾空格、连续空行压一行。 */
    private static String tidy(String s) {
        if (s == null) return "";
        String text = s.replace("\r\n", "\n").replace('\r', '\n');
        text = text.replaceAll("[ \\t\\u0000]+", " ");
        text = text.replaceAll(" *\\n *", "\n");
        text = text.replaceAll("\\n{3,}", "\n\n");
        return text.trim();
    }
}
