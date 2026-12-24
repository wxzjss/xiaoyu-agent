package com.xiaoyu.agent.mobile.self;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.graphics.pdf.PdfDocument;

import com.xiaoyu.agent.mobile.self.OfficeWriter.Block;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;

/**
 * 【1.1.20 加·手机端 PDF 生成（中文支持）】
 *
 * 用系统自带的 android.graphics.pdf.PdfDocument 直接画到画布上再存成 PDF：
 * 这是系统级排版引擎，中文用的是手机自带字体，不会出现「手写 PDF 中文字体缺失变乱码」。
 * （之前小鱼说 PDF 做不了可靠的中文，就是卡在字体上；这条彻底绕过去了。）
 *
 * 输入还是 Markdown 子集（复用 OfficeWriter.parseMarkdown 的块结构）：
 * 标题 / 段落 / 列表 / 代码块 / 表格 / 分页线 ---；A4 595x842pt，带页边距和页码。
 *
 * 依赖 android.graphics，不能离机跑（PDF 文件由哨兵在真机侧验证；离机只验源码接线）。
 */
public final class PdfMaker {

    private static final int PAGE_W = 595;
    private static final int PAGE_H = 842;
    private static final int MARGIN_X = 50;
    private static final int MARGIN_TOP = 56;
    private static final int MARGIN_BOTTOM = 56;
    private static final int CONTENT_W = PAGE_W - MARGIN_X * 2;

    private PdfMaker() {
    }

    /**
     * 把 Markdown 子集渲染成 A4 PDF。
     */
    public static void writePdf(File out, String title, String markdown) throws IOException {
        List<Block> blocks = OfficeWriter.parseMarkdown(markdown == null ? "" : markdown);
        if (title != null && !title.trim().isEmpty()) {
            Block b = new Block();
            b.type = OfficeWriter.B_H1;
            b.text = title.trim();
            blocks.add(0, b);
        }

        Paint body = new Paint(Paint.ANTI_ALIAS_FLAG);
        body.setColor(Color.rgb(0x1F, 0x29, 0x37));
        body.setTextSize(11f);
        body.setTypeface(Typeface.DEFAULT);

        Paint h1 = new Paint(Paint.ANTI_ALIAS_FLAG);
        h1.setColor(Color.rgb(0x0F, 0x17, 0x2A));
        h1.setTextSize(20f);
        h1.setTypeface(Typeface.DEFAULT_BOLD);

        Paint h2 = new Paint(Paint.ANTI_ALIAS_FLAG);
        h2.setColor(Color.rgb(0x0F, 0x17, 0x2A));
        h2.setTextSize(15f);
        h2.setTypeface(Typeface.DEFAULT_BOLD);

        Paint h3 = new Paint(Paint.ANTI_ALIAS_FLAG);
        h3.setColor(Color.rgb(0x11, 0x18, 0x27));
        h3.setTextSize(12.5f);
        h3.setTypeface(Typeface.DEFAULT_BOLD);

        Paint code = new Paint(Paint.ANTI_ALIAS_FLAG);
        code.setColor(Color.rgb(0x33, 0x33, 0x33));
        code.setTextSize(9.5f);
        code.setTypeface(Typeface.MONOSPACE);

        Paint small = new Paint(Paint.ANTI_ALIAS_FLAG);
        small.setColor(Color.rgb(0x66, 0x70, 0x85));
        small.setTextSize(9f);

        Paint line = new Paint();
        line.setColor(Color.rgb(0xD0, 0xD7, 0xE2));
        line.setStrokeWidth(0.6f);

        Paint codeBg = new Paint();
        codeBg.setColor(Color.rgb(0xF3, 0xF4, 0xF6));

        Paint headerBg = new Paint();
        headerBg.setColor(Color.rgb(0xE8, 0xEE, 0xF7));

        PdfDocument pdf = new PdfDocument();
        Canvas canvas = null;
        int pageNo = 0;
        float y = MARGIN_TOP;
        float bottomY = PAGE_H - MARGIN_BOTTOM;
        float lineH;

        /* 简化控制流：用一个「先开页，溢出就换页」的循环 */
        int startPage = 1;
        PdfDocument.Page page = pdf.startPage(new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, startPage).create());
        canvas = page.getCanvas();
        canvas.drawColor(Color.WHITE);
        pageNo = startPage;

        /* 用数组包着，方便在下面各处换页 */
        final PdfDocument fpdf = pdf;
        /* 由于 Java 闭包不方便改局部，这里手动展开：每次需要换页就调用 helper */

        try {
            boolean firstBlock = true;
            for (Block b : blocks) {
                /* 各类块先估算高度、不够就换页 */
                if (b.type == OfficeWriter.B_HR) {
                    /* 分页线：强制换页 */
                    drawFooter(canvas, small, pageNo, canvas.getWidth(), PAGE_H);
                    fpdf.finishPage(page);
                    pageNo++;
                    page = fpdf.startPage(new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNo).create());
                    canvas = page.getCanvas();
                    y = MARGIN_TOP;
                    continue;
                }

                if (b.type == OfficeWriter.B_TABLE) {
                    int cols = 0;
                    for (String[] r : b.rows) cols = Math.max(cols, r.length);
                    if (cols == 0 || b.rows.isEmpty()) continue;
                    float colW = CONTENT_W / cols;
                    float rowH = 20f;
                    for (int r = 0; r < b.rows.size(); r++) {
                        String[] row = b.rows.get(r);
                        /* 行内的单元格要能换行：先算这一行最大几行文字 */
                        int maxLines = 1;
                        float[] wrapW = new float[cols];
                        for (int c = 0; c < cols; c++) {
                            String cell = c < row.length ? row[c] : "";
                            Paint p = r == 0 ? h3 : body;
                            float size = r == 0 ? 10f : 10f;
                            p.setTextSize(size);
                            wrapW[c] = (int) Math.ceil(wrapLines(cell, p, colW - 8).size());
                            maxLines = Math.max(maxLines, (int) wrapW[c]);
                        }
                        float thisH = maxLines * 13f + 10f;
                        if (y + thisH > bottomY) {
                            drawFooter(canvas, small, pageNo, canvas.getWidth(), PAGE_H);
                            fpdf.finishPage(page);
                            pageNo++;
                            page = fpdf.startPage(new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNo).create());
                            canvas = page.getCanvas();
                            y = MARGIN_TOP;
                        }
                        if (r == 0) {
                            canvas.drawRect(MARGIN_X, y, MARGIN_X + CONTENT_W, y + thisH, headerBg);
                        }
                        canvas.drawLine(MARGIN_X, y, MARGIN_X + CONTENT_W, y, line);
                        for (int c = 0; c < cols; c++) {
                            String cell = c < row.length ? row[c] : "";
                            Paint p = r == 0 ? h3 : body;
                            p.setTextSize(10f);
                            List<String> ls = wrapLines(cell, p, colW - 8);
                            float ty = y + 13f;
                            for (String l : ls) {
                                canvas.drawText(l, MARGIN_X + c * colW + 4, ty, p);
                                ty += 13f;
                            }
                            if (c > 0) canvas.drawLine(MARGIN_X + c * colW, y, MARGIN_X + c * colW, y + thisH, line);
                        }
                        canvas.drawLine(MARGIN_X, y + thisH, MARGIN_X + CONTENT_W, y + thisH, line);
                        y += thisH;
                    }
                    y += 10f;
                    continue;
                }

                if (b.type == OfficeWriter.B_CODE) {
                    Paint p = code;
                    p.setTextSize(9.5f);
                    float lh = 13f;
                    float padY = 8f;
                    float codeW = CONTENT_W - 16f;
                    /* 逐行，太长折行 */
                    List<String> lines = new ArrayList<>();
                    for (String ln : b.lines) {
                        String t = ln == null ? "" : ln.replace("\t", "    ");
                        lines.addAll(wrapLines(t, p, codeW));
                    }
                    if (lines.isEmpty()) continue;
                    for (int i = 0; i < lines.size(); i++) {
                        if (y + lh + padY > bottomY) {
                            drawFooter(canvas, small, pageNo, canvas.getWidth(), PAGE_H);
                            fpdf.finishPage(page);
                            pageNo++;
                            page = fpdf.startPage(new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNo).create());
                            canvas = page.getCanvas();
                            y = MARGIN_TOP;
                        }
                        if (i == 0) {
                            canvas.drawRect(MARGIN_X, y, MARGIN_X + CONTENT_W, y + lh + padY * 2, codeBg);
                            y += padY;
                        }
                        canvas.drawText(lines.get(i), MARGIN_X + 8, y + 10f, p);
                        y += lh;
                        if (i == lines.size() - 1) y += padY;
                    }
                    y += 6f;
                    continue;
                }

                if (b.type == OfficeWriter.B_BULLET || b.type == OfficeWriter.B_NUM) {
                    Paint p = body;
                    p.setTextSize(11f);
                    List<String> ls = wrapLines(b.text, p, CONTENT_W - 18);
                    for (String l : ls) {
                        if (y + 16f > bottomY) {
                            drawFooter(canvas, small, pageNo, canvas.getWidth(), PAGE_H);
                            fpdf.finishPage(page);
                            pageNo++;
                            page = fpdf.startPage(new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNo).create());
                            canvas = page.getCanvas();
                            y = MARGIN_TOP;
                        }
                        canvas.drawText("• " + l, MARGIN_X + 12, y + 11f, p);
                        y += 16f;
                    }
                    continue;
                }

                /* 标题 / 段落 */
                Paint p;
                float sz, lh, gapBefore, gapAfter;
                if (b.type == OfficeWriter.B_H1) {
                    p = h1; sz = 20f; lh = 26f; gapBefore = 8f; gapAfter = 10f;
                } else if (b.type == OfficeWriter.B_H2) {
                    p = h2; sz = 15f; lh = 20f; gapBefore = 10f; gapAfter = 6f;
                } else if (b.type == OfficeWriter.B_H3) {
                    p = h3; sz = 12.5f; lh = 17f; gapBefore = 8f; gapAfter = 4f;
                } else {
                    p = body; sz = 11f; lh = 17f; gapBefore = 0f; gapAfter = 6f;
                }
                p.setTextSize(sz);
                String[] paragraphs = b.text.split("\n");
                for (int pi = 0; pi < paragraphs.length; pi++) {
                    List<String> ls = wrapLines(paragraphs[pi], p, CONTENT_W);
                    if (ls.isEmpty()) {
                        y += lh * 0.6f;
                        continue;
                    }
                    if (y + gapBefore + lh > bottomY) {
                        drawFooter(canvas, small, pageNo, canvas.getWidth(), PAGE_H);
                        fpdf.finishPage(page);
                        pageNo++;
                        page = fpdf.startPage(new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNo).create());
                        canvas = page.getCanvas();
                        y = MARGIN_TOP;
                    }
                    y += gapBefore;
                    for (String l : ls) {
                        if (y + lh > bottomY) {
                            drawFooter(canvas, small, pageNo, canvas.getWidth(), PAGE_H);
                            fpdf.finishPage(page);
                            pageNo++;
                            page = fpdf.startPage(new PdfDocument.PageInfo.Builder(PAGE_W, PAGE_H, pageNo).create());
                            canvas = page.getCanvas();
                            y = MARGIN_TOP;
                        }
                        canvas.drawText(l, MARGIN_X, y + sz, p);
                        y += lh;
                    }
                    y += gapAfter;
                }
            }
            drawFooter(canvas, small, pageNo, canvas.getWidth(), PAGE_H);
            pdf.finishPage(page);
        } finally {
            /* finished pages already handed to pdf */
        }

        File parent = out.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        try (FileOutputStream fos = new FileOutputStream(out)) {
            pdf.writeTo(fos);
        } finally {
            pdf.close();
        }
    }

    private static void drawFooter(Canvas canvas, Paint small, int pageNo, int pageW, int pageH) {
        String s = "第 " + pageNo + " 页";
        float w = small.measureText(s);
        canvas.drawText(s, (pageW - w) / 2f, pageH - 28f, small);
    }

    /**
     * 按宽度折行：先按 \n 切，再逐段用 breakText 切。
     * 中文没有空格，breakText 按宽度能直接切在任意字上，正合适。
     */
    static List<String> wrapLines(String text, Paint paint, float maxW) {
        List<String> out = new ArrayList<>();
        if (text == null) return out;
        if (text.isEmpty()) {
            out.add("");
            return out;
        }
        float w = Math.max(20f, maxW);
        for (String seg : text.split("\n", -1)) {
            if (seg.isEmpty()) {
                out.add("");
                continue;
            }
            String rest = seg;
            while (!rest.isEmpty()) {
                int cnt = paint.breakText(rest, true, w, null);
                if (cnt <= 0) cnt = 1;
                if (cnt > rest.length()) cnt = rest.length();
                out.add(rest.substring(0, cnt));
                rest = rest.substring(cnt);
            }
        }
        return out;
    }
}
