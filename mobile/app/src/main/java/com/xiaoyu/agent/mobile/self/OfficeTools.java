package com.xiaoyu.agent.mobile.self;

import android.content.Context;

import com.xiaoyu.agent.mobile.files.MobileFiles;
import com.xiaoyu.agent.mobile.net.ToolRegistry;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/**
 * 【1.1.20 加·手机端 Office 工具】
 *
 * 主人截图里小鱼说「PPTX 写不了二进制 zip、中文 PDF 做不了」——这是能力缺口，
 * 不是事实。这组工具把缺口补上：
 *
 *   make_pdf   Markdown 子集 → A4 PDF（系统 PdfDocument，中文用手机字体，不靠嵌字体）
 *   make_docx  Markdown 子集 → Word 文档
 *   make_pptx  幻灯片列表（或 Markdown）→ 16:9 演示文稿
 *   make_xlsx  多工作表二维表 → Excel 工作簿
 *
 * 产物写到文件区（或绝对路径，需所有文件权限），落地后告诉模型路径，
 * 让她用 send_file 发给主人。put 到文件区的文档也能被 read_file 读回正文
 * （docx 走 DocText；xlsx/pptx 是 zip，不在 read_file 里做正文提取——按需再说）。
 */
public final class OfficeTools {

    private OfficeTools() {
    }

    public static List<ToolRegistry.Tool> tools(final Context ctx) {
        List<ToolRegistry.Tool> out = new ArrayList<>();

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "make_pdf";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("make_pdf",
                        "把 Markdown 排成一份 A4 PDF 文件（系统排版引擎，支持中文，不用嵌字体）。"
                                + "支持：# / ## / ### 标题、普通段落、- 无序列表、1. 有序列表、``` 代码块、"
                                + "| a | b | 表格、--- 强制分页。生成后返回文件路径，再用 send_file 发给主人。"
                                + "path 可写文件区相对路径（如 reports/周报.pdf）或绝对路径（需所有文件权限）。",
                        ToolRegistry.props(
                                "path", ToolRegistry.str("输出 PDF 路径，如 reports/周报.pdf"),
                                "markdown", ToolRegistry.str("正文内容（Markdown 文本）"),
                                "title", ToolRegistry.str("可选：文档标题（会作为大标题排在最前）")),
                        "path", "markdown");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                String md = args.optString("markdown", "");
                String title = args.optString("title", "");
                if (path.trim().isEmpty()) return "失败：没给输出路径（比如 reports/周报.pdf）";
                if (!path.toLowerCase().endsWith(".pdf")) path = path + ".pdf";
                File f = resolveOut(ctx, path);
                if (f == null) return "失败：路径不合法（用相对路径写文件区，或先拿到所有文件权限再用绝对路径）";
                if (md.trim().isEmpty()) return "失败：markdown 内容是空的";
                PdfMaker.writePdf(f, title, md);
                return "排好了 PDF：" + f.getAbsolutePath() + "（" + DevKit.human(f.length()) + "）。用 send_file 发给主人。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "make_docx";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("make_docx",
                        "把 Markdown 生成一份真正的 Word 文档（.docx，OOXML 最小包，Word/WPS 都能打开）。"
                                + "支持标题/段落/列表/代码块/表格/--- 分页。生成后返回路径，用 send_file 发给主人。",
                        ToolRegistry.props(
                                "path", ToolRegistry.str("输出 docx 路径，如 docs/方案.docx"),
                                "markdown", ToolRegistry.str("正文内容（Markdown 文本）"),
                                "title", ToolRegistry.str("可选：文档标题")),
                        "path", "markdown");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                String md = args.optString("markdown", "");
                String title = args.optString("title", "");
                if (path.trim().isEmpty()) return "失败：没给输出路径（比如 docs/方案.docx）";
                if (!path.toLowerCase().endsWith(".docx")) path = path + ".docx";
                File f = resolveOut(ctx, path);
                if (f == null) return "失败：路径不合法";
                if (md.trim().isEmpty()) return "失败：markdown 内容是空的";
                OfficeWriter.writeDocx(f, title, md);
                return "写好了 Word：" + f.getAbsolutePath() + "（" + DevKit.human(f.length()) + "）。用 send_file 发给主人。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "make_pptx";
            }

            @Override
            public JSONObject definition() {
                JSONObject slideSchema = ToolRegistry.obj("一页幻灯片",
                        ToolRegistry.props(
                                "title", ToolRegistry.str("页标题"),
                                "bullets", ToolRegistry.arr("要点列表", ToolRegistry.str("一条要点")),
                                "images", ToolRegistry.arr("可选：这一页要嵌的图片（文件路径，或聊天图片的裸文件名）",
                                        ToolRegistry.str("图片路径，如 gen-xxx.png 或 pics/封面.png")),
                                "image", ToolRegistry.str("可选：只嵌一张图时的简写，等同 images:[这一张]")),
                        "title");
                return ToolRegistry.define("make_pptx",
                        "生成一份真正的 PowerPoint 演示文稿（.pptx，16:9，Word/WPS/PowerPoint 都能打开）。"
                                + "两种用法任选：① 传 slides 数组（每项 {title, bullets:[...], images:[...]}）；"
                                + "② 传 markdown（# 开头的一级标题会开新一页，- 开头的是要点）。"
                                + "每页可带 images（1 张或多张图片路径，也可以写 generate_image 生成的裸文件名）："
                                + "会真正嵌进 pptx 并等比缩放——有要点的页图片在右半边，没要点的页大图铺满；"
                                + "所以「图文并排」的 PPT 直接用一个工具就能做，不用把图另外发。"
                                + "生成后返回路径，用 send_file 发给主人。",
                        ToolRegistry.props(
                                "path", ToolRegistry.str("输出 pptx 路径，如 slides/汇报.pptx"),
                                "slides", ToolRegistry.arr("幻灯片数组", slideSchema),
                                "markdown", ToolRegistry.str("或用 Markdown 写幻灯片：# 每页标题，- 要点"),
                                "title", ToolRegistry.str("可选：演示文稿标题")),
                        "path");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                if (path.trim().isEmpty()) return "失败：没给输出路径（比如 slides/汇报.pptx）";
                if (!path.toLowerCase().endsWith(".pptx")) path = path + ".pptx";
                File f = resolveOut(ctx, path);
                if (f == null) return "失败：路径不合法";
                String title = args.optString("title", "");

                List<OfficeWriter.Slide> slides = new ArrayList<>();
                int embedded = 0;
                JSONArray arr = args.optJSONArray("slides");
                if (arr != null && arr.length() > 0) {
                    for (int i = 0; i < arr.length(); i++) {
                        Object o = arr.opt(i);
                        if (o instanceof String) {
                            slides.add(new OfficeWriter.Slide((String) o, null));
                            continue;
                        }
                        if (!(o instanceof JSONObject)) continue;
                        JSONObject so = (JSONObject) o;
                        String st = so.optString("title", "");
                        List<String> bullets = new ArrayList<>();
                        JSONArray ba = so.optJSONArray("bullets");
                        if (ba != null) {
                            for (int k = 0; k < ba.length(); k++) {
                                String v = String.valueOf(ba.opt(k));
                                if (v != null && !v.trim().isEmpty()) bullets.add(v);
                            }
                        }
                        OfficeWriter.Slide sd = new OfficeWriter.Slide(st, bullets);
                        /* 【1.1.21 加】每页可嵌图：images 数组，或单张的 image 简写 */
                        JSONArray ia = so.optJSONArray("images");
                        if (ia != null) {
                            for (int k = 0; k < ia.length(); k++) {
                                File img = resolveImage(ctx, String.valueOf(ia.opt(k)));
                                if (img != null) {
                                    sd.images.add(img.getAbsolutePath());
                                    embedded++;
                                }
                            }
                        }
                        if (sd.images.isEmpty()) {
                            File img = resolveImage(ctx, so.optString("image", ""));
                            if (img != null) {
                                sd.images.add(img.getAbsolutePath());
                                embedded++;
                            }
                        }
                        slides.add(sd);
                    }
                }
                if (slides.isEmpty()) {
                    String md = args.optString("markdown", "");
                    if (md.trim().isEmpty()) {
                        return "失败：slides 和 markdown 至少要给一个（比如 slides=[{title:'封面',bullets:['要点']}]）。";
                    }
                    slides = OfficeWriter.slidesFromMarkdown(md, title);
                }
                OfficeWriter.writePptx(f, title, slides);
                return "做好了 PPT：" + f.getAbsolutePath() + "（" + slides.size() + " 页"
                        + (embedded > 0 ? "，嵌入了 " + embedded + " 张图" : "")
                        + "，" + DevKit.human(f.length())
                        + "）。用 send_file 发给主人。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "make_xlsx";
            }

            @Override
            public JSONObject definition() {
                JSONObject sheetSchema = ToolRegistry.obj("一个工作表",
                        ToolRegistry.props(
                                "name", ToolRegistry.str("工作表名"),
                                "rows", ToolRegistry.arr("行数组，每行是字符串数组",
                                        ToolRegistry.arr("一行", ToolRegistry.str("单元格文字")))),
                        "name", "rows");
                return ToolRegistry.define("make_xlsx",
                        "生成一份真正的 Excel 工作簿（.xlsx，可多工作表，单元格按文本写入）。"
                                + "rows 是二维数组：第一行通常是表头，每行是字符串数组。"
                                + "生成后返回路径，用 send_file 发给主人。",
                        ToolRegistry.props(
                                "path", ToolRegistry.str("输出 xlsx 路径，如 tables/统计.xlsx"),
                                "sheets", ToolRegistry.arr("工作表数组，每项 {name, rows:[[...],...]}", sheetSchema)),
                        "path", "sheets");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                if (path.trim().isEmpty()) return "失败：没给输出路径（比如 tables/统计.xlsx）";
                if (!path.toLowerCase().endsWith(".xlsx")) path = path + ".xlsx";
                File f = resolveOut(ctx, path);
                if (f == null) return "失败：路径不合法";
                JSONArray arr = args.optJSONArray("sheets");
                if (arr == null || arr.length() == 0) {
                    return "失败：sheets 是空的，至少要有一个工作表（比如 sheets=[{name:'Sheet1', rows:[['名称','数量'],['苹果','3']]}]）。";
                }
                List<OfficeWriter.Sheet> sheets = new ArrayList<>();
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject so = arr.optJSONObject(i);
                    if (so == null) continue;
                    String name = so.optString("name", "Sheet" + (i + 1));
                    List<List<String>> rows = new ArrayList<>();
                    JSONArray ra = so.optJSONArray("rows");
                    if (ra != null) {
                        for (int r = 0; r < ra.length(); r++) {
                            Object rowObj = ra.opt(r);
                            List<String> row = new ArrayList<>();
                            if (rowObj instanceof JSONArray) {
                                JSONArray rj = (JSONArray) rowObj;
                                for (int c = 0; c < rj.length(); c++) {
                                    Object cv = rj.opt(c);
                                    row.add(cv == null ? "" : String.valueOf(cv));
                                }
                            } else if (rowObj instanceof JSONObject) {
                                /* 也容忍对象形式 {"列名":"值"}：按插入顺序取值 */
                                JSONObject rj = (JSONObject) rowObj;
                                java.util.Iterator<String> it = rj.keys();
                                while (it.hasNext()) {
                                    Object cv = rj.opt(it.next());
                                    row.add(cv == null ? "" : String.valueOf(cv));
                                }
                            }
                            rows.add(row);
                        }
                    }
                    sheets.add(new OfficeWriter.Sheet(name, rows));
                }
                if (sheets.isEmpty()) return "失败：sheets 里没有解析出任何工作表（每项要有 name 和 rows）。";
                OfficeWriter.writeXlsx(f, sheets);
                return "做好了 Excel：" + f.getAbsolutePath() + "（" + sheets.size() + " 个工作表，" + DevKit.human(f.length())
                        + "）。用 send_file 发给主人。";
            }
        });

        return out;
    }

    /**
     * 【1.1.21 加】把幻灯片里写的图片路径解析成真实文件：
     *   · 文件区相对路径 / 绝对路径（需全文件权限）→ MobileFiles.resolve；
     *   · 聊天图片的裸文件名（generate_image 画出来的 gen-xxx.png）→ files/chat-images/<名字>。
     * 认不到就返回 null（这张图跳过，不算失败）。
     */
    private static File resolveImage(Context c, String p) {
        if (p == null) return null;
        String s = p.trim();
        if (s.isEmpty()) return null;
        File f = MobileFiles.resolve(c, s);
        if (f != null && f.isFile()) return f;
        if (!s.contains("/") && !s.contains("\\") && !s.contains("..")) {
            File chat = new File(new File(c.getFilesDir(), "chat-images"), s);
            if (chat.isFile()) return chat;
        }
        return null;
    }

    /** 输出路径解析：和 MobileFiles 同一条规则（相对 → 文件区；绝对 → 需所有文件权限）。 */
    private static File resolveOut(Context c, String path) {
        File f = MobileFiles.resolve(c, path);
        if (f == null) return null;
        File parent = f.getParentFile();
        if (parent != null && !parent.exists()) parent.mkdirs();
        return f;
    }

    /* ─────────────────────── 配方技能 ─────────────────────── */

    private static final String RECIPE_DIR = "office-docs";

    /**
     * 【1.1.20】把「手机端 Office 文档配方」写进技能本（只在不存在时写）。
     * 主人要 PDF / Word / PPT / Excel 时，小鱼用 make_* 工具真做文件，别再回「做不了」。
     */
    public static void seedRecipe(Context c) {
        try {
            File d = new File(SkillBook.dir(c), RECIPE_DIR);
            File f = new File(d, "SKILL.md");
            if (f.isFile() && f.length() > 100) return;
            String body = "## 什么时候用\n"
                    + "主人要一份 PDF / Word(.docx) / PPT(.pptx) / Excel(.xlsx)，或者要「把这段内容排成文件」时，"
                    + "**不要**说做不了——手机端有四个 make_* 工具，能真生成文件，再用 send_file 发出去。\n\n"
                    + "## 工具\n"
                    + "- `make_pdf(path, markdown, title?)`：Markdown → A4 PDF（系统 PdfDocument 排版，中文正常显示，不用嵌字体）。\n"
                    + "- `make_docx(path, markdown, title?)`：Markdown → Word 文档（OOXML 最小包，Word/WPS 能打开）。\n"
                    + "- `make_pptx(path, slides|markdown, title?)`：幻灯片 → 16:9 PowerPoint。\n"
                    + "- `make_xlsx(path, sheets)`：多工作表二维表 → Excel 工作簿。\n\n"
                    + "path 写文件区相对路径（如 `reports/周报.pdf`、`slides/汇报.pptx`），扩展名可省略会自动补；"
                    + "也可以写绝对路径，但需要「所有文件访问」权限。生成后返回绝对路径，接着调 `send_file(路径)` 发给主人。\n\n"
                    + "## Markdown 子集（make_pdf / make_docx 通用）\n"
                    + "- `#` 一级标题、`##` 二级、`###` 三级\n"
                    + "- 普通段落（空行分段）\n"
                    + "- `- 条目` / `* 条目` 无序列表；`1. 条目` 有序列表\n"
                    + "- 三个反引号包起来的代码块\n"
                    + "- 表格：`| 列1 | 列2 |` 行，第二行用 `|---|---|` 分隔表头\n"
                    + "- 单独一行 `---` 强制分页（PDF 换页 / Word 插入分页符）\n"
                    + "- 行内 `**加粗**`、反引号会被清掉成纯文本；`[文字](链接)` 会写成 `文字（链接）`\n\n"
                    + "## PPT 两种写法\n"
                    + "1) 传 `slides` 数组，每项 `{title, bullets:[...], images:[...]}`；bullets 里以 `>` 开头或前面加空格的条目算二级要点。\n"
                    + "   images 是图片路径（文件区相对路径/绝对路径）或聊天生图的裸文件名（如 gen-xxx.png）；\n"
                    + "   会把图真正嵌进幻灯片并等比缩放：有要点的页图在右半边，没要点的页图铺满标题下面。\n"
                    + "2) 传 `markdown`：`# 标题` 开新一页，`- 要点` 作为该页 bullet，`---` 结束当前页。\n"
                    + "一页不要塞太满（建议 ≤ 6 条要点、每条 ≤ 30 字），多了就拆页。要做图文并排就把图放进对应页的 images，\n"
                    + "**不要**把图单独发给主人再配文字，也不要说「只能排文字」。\n\n"
                    + "## Excel 写法\n"
                    + "`sheets=[{name:'Sheet1', rows:[['名称','数量'],['苹果','3'],['香蕉','5']]}]`，可传多个工作表；"
                    + "第一行通常是表头，单元格统一按文本写入（数字也以文本存，若主人要公式可先说明）。\n\n"
                    + "## 约定\n"
                    + "- 先想清楚结构再一次写好正文，别把整篇文章塞进一个 bullet。\n"
                    + "- 文件名用中文没问题（`周报.pdf`），别带 `:` `*` `?` `<` `>` `|` 这类非法字符。\n"
                    + "- 生成后用 send_file 把文件发给主人：文件会直接存进手机「下载/小鱼Agent/」，"
                    + "回复里告诉主人「已保存到 下载/小鱼Agent/文件名」即可。\n"
                    + "- 生成过程中用不上的临时文件/草稿（比如中间版本的 md、试排的废稿）用 delete_file 清掉，成品保留。\n"
                    + "- 做不了的情况只有：路径不合法（没权限写绝对路径）、内容为空、参数形状不对——报错信息里会写清楚，照提示改。\n\n"
                    + "## 例子\n"
                    + "```\n"
                    + "make_pdf(path=\"reports/周报.pdf\", title=\"本周周报\", markdown=\"# 本周完成\\n- 事项A\\n- 事项B\\n\\n| 项目 | 进度 |\\n|---|---|\\n| A | 完成 |\")\n"
                    + "send_file(path=\"reports/周报.pdf\")\n"
                    + "```\n";
            SkillBook.save(c, RECIPE_DIR, "写 PDF / Word / PPT / Excel（手机端）",
                    "手机本地真生成 PDF、docx、pptx、xlsx 文件并发给主人",
                    "主人要文档/表格/演示文稿/PDF 时，用 make_pdf/make_docx/make_pptx/make_xlsx 做出来",
                    body);
        } catch (Throwable ignored) {
            /* 配方写不进去不影响工具本身 */
        }
    }
}
