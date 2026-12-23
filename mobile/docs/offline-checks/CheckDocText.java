import com.xiaoyu.agent.mobile.net.DocText;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.zip.Deflater;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

/**
 * 离机真跑 DocText（DOCX / PDF 文本提取）。
 * 不用外部夹具：测试自己在内存里造一份真 zip（docx）和一份真 FlateDecode PDF。
 */
class CheckDocText {

    public static void main(String[] args) throws Exception {
        int pass = 0;

        // ① DOCX：两段 + 制表符 + XML 实体
        byte[] docx = makeDocx(
                "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                        + "<w:document xmlns:w=\"http://schemas.openxmlformats.org/wordprocessingml/2006/main\">"
                        + "<w:body>"
                        + "<w:p><w:r><w:t>第一段 Hello</w:t></w:r><w:r><w:tab/><w:t>tab后</w:t></w:r></w:p>"
                        + "<w:p><w:r><w:t xml:space=\"preserve\">A &amp; B &lt;C&gt; 第二段</w:t></w:r></w:p>"
                        + "</w:body></w:document>");
        String dx = DocText.extractDocx(docx);
        assertTrue(dx.contains("第一段 Hello"), "docx 第一段缺失：" + dx);
        assertTrue(dx.contains("tab后"), "docx 制表符后的字缺失：" + dx);
        assertTrue(dx.contains("A & B <C> 第二段"), "docx 实体没还原：" + dx);
        assertTrue(dx.indexOf("第一段") < dx.indexOf("第二段"), "docx 段落顺序不对：" + dx);
        pass++;

        // ② 非 docx 的 zip 要报错而不是乱吐
        ByteArrayOutputStream z = new ByteArrayOutputStream();
        try (ZipOutputStream zo = new ZipOutputStream(z)) {
            zo.putNextEntry(new ZipEntry("readme.txt"));
            zo.write("hi".getBytes(StandardCharsets.UTF_8));
            zo.closeEntry();
        }
        try {
            DocText.extractDocx(z.toByteArray());
            throw new AssertionError("普通 zip 被当成 docx 接受了");
        } catch (IOException e) {
            assertTrue(e.getMessage().contains("Word") || e.getMessage().contains("压缩包"), "zip 报错文案不对：" + e.getMessage());
        }
        pass++;

        // ③ PDF：FlateDecode 流 + Tj
        String content = "BT /F1 12 Tf 72 720 Td (Hello Xiaoyu PDF) Tj 0 -14 Td [(Line) -20 (Two)] TJ ET";
        byte[] pdf = makePdf(content, true);
        String pt = DocText.extractPdf(pdf);
        assertTrue(pt.contains("Hello Xiaoyu PDF"), "pdf 第一段缺失：" + pt);
        assertTrue(pt.contains("LineTwo"), "pdf TJ 数组拼接不对：" + pt);
        pass++;

        // ④ PDF：未压缩流也能读
        byte[] pdf2 = makePdf("BT (Plain stream) Tj ET", false);
        assertTrue(DocText.extractPdf(pdf2).contains("Plain stream"), "未压缩 pdf 流没读出来");
        pass++;

        // ⑤ PDF：空白（扫描件那种只有图、没文字）要报中文原因
        byte[] pdf3 = makePdf("", true);
        try {
            DocText.extractPdf(pdf3);
            throw new AssertionError("空 PDF 没报错");
        } catch (IOException e) {
            assertTrue(e.getMessage().contains("没提取到文字"), "空 pdf 文案不对：" + e.getMessage());
        }
        pass++;

        System.out.println("结果：" + pass + " 过 / 0 败");
    }

    private static void assertTrue(boolean ok, String msg) {
        if (!ok) throw new AssertionError(msg);
    }

    private static byte[] makeDocx(String documentXml) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zo = new ZipOutputStream(out)) {
            zo.putNextEntry(new ZipEntry("word/document.xml"));
            zo.write(documentXml.getBytes(StandardCharsets.UTF_8));
            zo.closeEntry();
        }
        return out.toByteArray();
    }

    /** 造一份最小可用的 PDF（一页 + 一个内容流），flate=true 时流用 FlateDecode 压。 */
    private static byte[] makePdf(String content, boolean flate) throws Exception {
        byte[] body = content.getBytes(StandardCharsets.ISO_8859_1);
        byte[] stream = body;
        String filter = "";
        if (flate) {
            Deflater def = new Deflater();
            def.setInput(body);
            def.finish();
            ByteArrayOutputStream c = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            while (!def.finished()) {
                int n = def.deflate(buf);
                c.write(buf, 0, n);
            }
            def.end();
            stream = c.toByteArray();
            filter = " /Filter /FlateDecode";
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        out.write("%PDF-1.4\n".getBytes(StandardCharsets.ISO_8859_1));
        out.write("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n".getBytes(StandardCharsets.ISO_8859_1));
        out.write("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n".getBytes(StandardCharsets.ISO_8859_1));
        out.write("3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n".getBytes(StandardCharsets.ISO_8859_1));
        out.write(("4 0 obj\n<< /Length " + stream.length + filter + " >>\nstream\n").getBytes(StandardCharsets.ISO_8859_1));
        out.write(stream);
        out.write("\nendstream\nendobj\n".getBytes(StandardCharsets.ISO_8859_1));
        out.write("trailer\n<< /Root 1 0 R >>\n%%EOF\n".getBytes(StandardCharsets.ISO_8859_1));
        return out.toByteArray();
    }
}
