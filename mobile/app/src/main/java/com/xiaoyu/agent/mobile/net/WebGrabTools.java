package com.xiaoyu.agent.mobile.net;

import android.content.Context;

import com.xiaoyu.agent.mobile.files.MobileFiles;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 【1.1.139 加·手机移植电脑版 fetch_txt / fetch_many】
 *
 * 电脑版 src/tools.mjs 里一直有 fetch_txt（抓网页剥纯文本存 dump/txt）和 fetch_many
 * （一次批量抓多个网址 / 从 urls.txt 读 / 顺着「下一页」翻几页）。手机原来只有
 * fetch_url（只回前 6000 字、不存盘），要留全文或批量翻页没法干。
 * 这里用手机现成的 NetTools 抓取+解码+剥标签，存进本会话工作目录的 dump/txt/
 * （MobileFiles 相对路径解析，每会话一份，互不干扰）。
 * 上限按手机收紧：一次最多 30 个网址、follow 最多 10 页。
 */
public final class WebGrabTools {

    private WebGrabTools() {
    }

    public static List<ToolRegistry.Tool> tools(final Context ctx) {
        List<ToolRegistry.Tool> out = new ArrayList<>();
        out.add(fetchTxtTool(ctx));
        out.add(fetchManyTool(ctx));
        return out;
    }

    private static final class Page {
        String url;
        String html;
        String title;
        String text;
    }

    /** 抓一页：二进制→按页面声明认编码→剥标签成纯文本→抽 <title>。 */
    private static Page grab(String url) throws Exception {
        if (url == null || !url.matches("(?i)^https?://.*")) throw new Exception("只支持 http(s) 网址");
        byte[] raw = NetTools.fetchBytes(url, null, 4 * 1024 * 1024);
        String html = NetTools.decode(raw);
        String text = NetTools.htmlToText(html);
        if (text == null || text.trim().isEmpty()) throw new Exception("这个网页没有可读正文");
        String title = "";
        Matcher tm = Pattern.compile("(?is)<title[^>]*>(.*?)</title>").matcher(html);
        if (tm.find()) {
            title = NetTools.htmlToText(tm.group(1)).replaceAll("\\s+", " ").trim();
        }
        Page p = new Page();
        p.url = url;
        p.html = html;
        p.title = title;
        p.text = text.trim();
        return p;
    }

    private static String cleanDir(String dir) {
        String d = (dir == null ? "" : dir.trim());
        if (d.isEmpty()) return "dump/txt";
        while (d.endsWith("/") || d.endsWith("\\")) d = d.substring(0, d.length() - 1);
        return d.isEmpty() ? "dump/txt" : d;
    }

    private static String safeName(Page p, int idx) {
        String base = (p.title == null || p.title.isEmpty()) ? hostOf(p.url) : p.title;
        base = base.replaceAll("[\\\\/:*?\"<>|\\s]+", "_").replaceAll("_+", "_");
        if (base.length() > 48) base = base.substring(0, 48);
        if (base.isEmpty()) base = "page";
        return base + "-" + Integer.toHexString((p.url + "#" + idx).hashCode()) + ".txt";
    }

    private static String hostOf(String url) {
        try {
            String h = new URI(url).getHost();
            return h == null ? "page" : h;
        } catch (Exception e) {
            return "page";
        }
    }

    /** 找「下一页」链接：<link rel=next> 或锚文本含 下一页/下页/next。 */
    private static String findNext(String html, String baseUrl) {
        if (html == null || html.isEmpty()) return null;
        String href = null;
        Matcher lm = Pattern.compile("(?is)<link[^>]+>").matcher(html);
        while (lm.find()) {
            String tag = lm.group();
            if (tag.toLowerCase(Locale.ROOT).matches(".*\\brel\\s*=\\s*[\"']?next\\b.*")) {
                Matcher hm = Pattern.compile("(?i)href\\s*=\\s*[\"']([^\"']+)[\"']").matcher(tag);
                if (hm.find()) { href = hm.group(1); break; }
            }
        }
        if (href == null) {
            Matcher am = Pattern.compile(
                    "(?is)<a[^>]+href\\s*=\\s*[\"']([^\"']+)[\"'][^>]*>(.{0,40}?)</a>").matcher(html);
            while (am.find()) {
                String label = NetTools.htmlToText(am.group(2)).trim();
                if (label.matches("^(下一页|下页|后一页|Next|next|›|»|>)$")) {
                    href = am.group(1);
                    break;
                }
            }
        }
        if (href == null) return null;
        try {
            String abs = new URI(baseUrl).resolve(href.trim()).toString();
            return abs.matches("(?i)^https?://.*") ? abs : null;
        } catch (Exception e) {
            return null;
        }
    }

    private static String savePage(Context ctx, Page p, String dir, int idx) throws Exception {
        String rel = cleanDir(dir) + "/" + safeName(p, idx);
        String wr = MobileFiles.writeBytes(ctx, rel, p.text.getBytes(StandardCharsets.UTF_8));
        if (wr == null || !wr.startsWith("存好了")) throw new Exception(wr == null ? "写文件失败" : wr);
        return rel;
    }

    private static ToolRegistry.Tool fetchTxtTool(final Context ctx) {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "fetch_txt";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("fetch_txt",
                        "抓一个网页、剥成纯文本存进本会话工作目录的 dump/txt/ 下（编码自动识别，中文页不乱码）。"
                                + "返回存到哪、多少字、标题。想把长文/整篇资料留在盘上慢慢读就用它——"
                                + "fetch_url 只回前 6000 字、不存盘；只扫一眼用 fetch_url，要留全文/超过 6000 字用 fetch_txt。",
                        ToolRegistry.props("url", ToolRegistry.str("http(s) 网址")),
                        "url");
            }

            @Override
            public String run(JSONObject args) {
                String url = args == null ? "" : args.optString("url", "").trim();
                try {
                    Page p = grab(url);
                    String rel = savePage(ctx, p, null, 0);
                    return "存好了：" + rel + "（" + p.text.length() + " 字"
                            + (p.title.isEmpty() ? "" : "，标题「" + p.title + "」") + "）。"
                            + "要读全文用 read_file 读这个路径；要交给主人就 send_file。";
                } catch (Throwable t) {
                    String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
                    return "失败：抓取没成（" + msg + "）";
                }
            }
        };
    }

    private static ToolRegistry.Tool fetchManyTool(final Context ctx) {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "fetch_many";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("fetch_many",
                        "一次批量抓很多个网页（编码自动识别，跟 fetch_txt 一样）：给一串网址（urls），"
                                + "或给一个 txt 文件路径（file，一行一个网址），每页各存成一个 txt 放在 dump/txt/ 下"
                                + "（可用 dir 改目录）。follow 是每个起始网址顺着「下一页」往下翻几次（0=不翻，最多 10）。"
                                + "返回每个网址成功/失败、存到哪、字数、标题。要抓三个以上页面就用它，别用 fetch_txt 一个个循环。"
                                + "一次最多 30 个网址。",
                        ToolRegistry.props(
                                "urls", ToolRegistry.str("要抓的 http(s) 网址列表"),
                                "file", ToolRegistry.str("也可以给一个 txt 路径，里面一行一个网址（工作目录相对路径或绝对路径）"),
                                "dir", ToolRegistry.str("存到哪个目录（相对本会话工作目录，默认 dump/txt）"),
                                "follow", ToolRegistry.num("每个起始网址顺着「下一页」往下翻几次，0=不翻，最多 10")),
                        (String[]) null);
            }

            @Override
            public String run(JSONObject args) {
                try {
                    List<String> list = new ArrayList<>();
                    if (args != null) {
                        Object u = args.opt("urls");
                        if (u instanceof JSONArray) {
                            JSONArray arr = (JSONArray) u;
                            for (int i = 0; i < arr.length(); i++) {
                                String x = arr.optString(i, "").trim();
                                if (!x.isEmpty()) list.add(x);
                            }
                        } else if (u instanceof String) {
                            list.add(((String) u).trim());
                        }
                        String file = args.optString("file", "").trim();
                        if (!file.isEmpty()) {
                            File f = MobileFiles.resolve(ctx, file);
                            if (f == null || !f.isFile()) return "失败：找不到网址清单文件「" + file + "」";
                            String raw = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
                            if (raw.startsWith("\uFEFF")) raw = raw.substring(1);
                            for (String line : raw.split("\\r?\\n")) {
                                String x = line.trim();
                                if (!x.isEmpty()) list.add(x);
                            }
                        }
                    }
                    List<String> urls = new ArrayList<>();
                    for (String x : list) if (x.matches("(?i)^https?://.*")) urls.add(x);
                    if (urls.isEmpty()) return "失败：没给可用的 http(s) 网址（urls 或 file 都得有）";
                    if (urls.size() > 30) return "失败：一次最多 30 个网址（收到 " + urls.size() + " 个），分批抓";
                    String dir = args == null ? "" : args.optString("dir", "");
                    int follow = Math.max(0, Math.min(10, args == null ? 0 : args.optInt("follow", 0)));

                    List<String> okLines = new ArrayList<>();
                    List<String> badLines = new ArrayList<>();
                    int idx = 0;
                    for (String start : urls) {
                        String cur = start;
                        Set<String> seen = new HashSet<>();
                        for (int step = 0; step <= follow; step++) {
                            if (cur == null || cur.isEmpty() || !seen.add(cur)) break;
                            try {
                                Page p = grab(cur);
                                String rel = savePage(ctx, p, dir, idx++);
                                okLines.add("OK  " + cur + " -> " + rel + "  (" + p.text.length() + " 字"
                                        + (p.title.isEmpty() ? "" : "，" + p.title) + ")");
                                if (step < follow) cur = findNext(p.html, cur);
                                else break;
                            } catch (Throwable t) {
                                String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
                                badLines.add("FAIL " + cur + "  " + msg);
                                break;
                            }
                        }
                    }
                    StringBuilder sb = new StringBuilder();
                    sb.append("存到 ").append(cleanDir(dir)).append("（本会话工作目录下）\n");
                    sb.append("成功 ").append(okLines.size()).append(" 页 / 失败 ").append(badLines.size()).append(" 页\n");
                    for (String s : okLines) sb.append(s).append('\n');
                    for (String s : badLines) sb.append(s).append('\n');
                    String out = sb.toString().trim();
                    if (out.length() > 6000) out = out.substring(0, 6000) + "\n...[已截断]";
                    return out;
                } catch (Throwable t) {
                    String msg = t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage();
                    return "失败：批量抓取出错（" + msg + "）";
                }
            }
        };
    }
}
