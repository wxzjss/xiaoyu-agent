package com.xiaoyu.agent.mobile.net;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;
import java.util.zip.InflaterInputStream;

/**
 * 【2026-11-23 新·手机版内置联网】
 *
 * 主人问：「为什么手机版的小鱼没有内置联网功能？」
 *
 * 查清了，原因不是「被裁掉」，而是**默认入口根本没有工具层**：
 * 手机版有两套界面 ——
 *   · MainActivity（WebView 套壳）：只有点「连接电脑」才进，工具是电脑端给的；
 *   · LocalChatActivity（原生手搓，0.9.52 起是默认入口）：直接打 /v1/chat/completions，
 *     请求体只有 {model, messages, stream} 三个字段，grep "tools" → 0 处。
 * 所以「数据留在手机」这个模式下，她连一个工具都没有，自然也不会联网。
 *
 * 这里给原生版补上最小可用的一套：
 *   · web_search —— 打百度/必应/搜狗/360 的搜索结果页，把标题/网址/摘要扒出来
 *   · fetch_url  —— 打开一个网页，剥掉标签，返回正文
 *
 * 为什么不用搜索引擎 API：桌面端（src/search.mjs）也是四个引擎并发扒 HTML，
 * 一个 key 都不要。手机端照抄这套判据，行为跟电脑上一模一样 ——
 * 主人在手机上问同一句话，得到的结果不会因为换了设备就变样。
 *
 * 为什么只在 Java 里重写一遍、不共用 JS：原生版没有 Node 运行时，
 * 也不该为了联网把整个 Node 塞进 APK（几十 MB）。这两个工具的逻辑够短，
 * 重写一遍比引运行时干净。
 */
public final class NetTools {

    private NetTools() {}

    /* ─────────────────────── 工具声明（发给模型） ─────────────────────── */

    /**
     * 给模型看的工具定义，形态照 OpenAI function calling。
     *
     * 描述文案直接从桌面端 src/tools.mjs 的 web_search / fetch_url 抄过来 ——
     * 那两句话是调过的：先说「什么时候该用」，再说「拿到什么」。
     * 自己另写一遍很容易写成「搜索网页」这种，模型就不太会用。
     */
    public static JSONArray toolDefinitions() {
        JSONArray tools = new JSONArray();
        try {
            tools.put(new JSONObject().put("type", "function").put("function",
                    new JSONObject()
                            .put("name", "web_search")
                            .put("description",
                                    "上网搜，拿回一串带编号的结果（标题、网址、摘要）。答案要看最新情况就先用它，"
                                            + "再拿 fetch_url 打开最合适的那条看细节。")
                            .put("parameters", new JSONObject()
                                    .put("type", "object")
                                    .put("properties", new JSONObject()
                                            .put("query", new JSONObject()
                                                    .put("type", "string")
                                                    .put("description", "搜索关键词"))
                                            .put("limit", new JSONObject()
                                                    .put("type", "integer")
                                                    .put("description", "要几条结果，默认 8，最多 20")))
                                    .put("required", new JSONArray().put("query")))));
            tools.put(new JSONObject().put("type", "function").put("function",
                    new JSONObject()
                            .put("name", "fetch_url")
                            .put("description",
                                    "打开一个网页，把正文抽出来给你看（去掉 HTML 标签，大约 6000 字以内）。"
                                            + "想读某篇文章、某个文档页就用它。")
                            .put("parameters", new JSONObject()
                                    .put("type", "object")
                                    .put("properties", new JSONObject()
                                            .put("url", new JSONObject()
                                                    .put("type", "string")
                                                    .put("description", "http(s) 网址")))
                                    .put("required", new JSONArray().put("url")))));
        } catch (Exception ignored) {
            // JSONObject 构造不会失败，这里只是不想让 throws 污染调用方
        }
        return tools;
    }

    /** 执行一个工具调用，返回要回填给模型的字符串。异常一律转成「失败：…」，别让整轮对话挂掉。 */
    public static String run(String name, JSONObject args) {
        try {
            if ("web_search".equals(name)) {
                return search(args.optString("query", "").trim(), args.optInt("limit", 8));
            }
            if ("fetch_url".equals(name)) {
                String url = args.optString("url", "").trim();
                if (!url.matches("(?i)^https?://.*")) return "失败：只支持 http(s) 网址";
                return fetchText(url);
            }
            return "失败：没有这个工具（" + name + "）";
        } catch (Exception e) {
            String msg = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
            return "失败：" + msg;
        }
    }

    /* ─────────────────────────── 搜索 ─────────────────────────── */

    /**
     * 【判据照抄桌面端】中文查询百度/搜狗/360 先上，英文查询必应打头。
     *
     * 理由在 src/search.mjs 里写着：中文长尾词上必应召回很差（搜「深度求值」它拆成
     * 「深度」+「求值」，第一条给的是 deepin 那个 Linux 发行版）。手机端没必要
     * 自己再踩一遍这个坑。
     */
    private static String search(String query, int limit) throws Exception {
        if (query.isEmpty()) return "失败：搜索词是空的";
        int want = Math.max(1, Math.min(20, limit));
        boolean zh = query.matches(".*[\\u4e00-\\u9fff].*");
        String[] order = zh
                ? new String[]{"baidu", "sogou", "360", "bing"}
                : new String[]{"bing", "baidu", "sogou", "360"};

        List<Result> got = new ArrayList<>();
        List<String> errors = new ArrayList<>();
        for (String engine : order) {
            if (got.size() >= want) break;
            try {
                List<Result> rows = parseEngine(engine, query);
                if (rows.isEmpty()) {
                    errors.add(engine + ": 没解析出结果");
                } else {
                    got.addAll(rows);
                }
            } catch (Exception e) {
                errors.add(engine + ": " + (e.getMessage() == null ? "出错" : e.getMessage()));
            }
        }
        if (got.isEmpty()) return "失败：搜索失败（" + join(errors, "；") + "）";

        /* 去重：四个引擎经常给同一条（尤其大站首页），按网址归一化后只留第一份 */
        Set<String> seen = new LinkedHashSet<>();
        StringBuilder out = new StringBuilder();
        int n = 0;
        for (Result r : got) {
            String key = normalizeUrl(r.url);
            if (!seen.add(key)) continue;
            n++;
            out.append(n).append(". ").append(r.title.isEmpty() ? "(无标题)" : r.title).append('\n')
                    .append("   ").append(r.url).append('\n');
            if (!r.snippet.isEmpty()) out.append("   ").append(r.snippet).append('\n');
            if (n >= want) break;
        }
        if (n == 0) return "失败：搜到的结果全是重复的，换个词试试";
        return out.toString().trim();
    }

    private static final class Result {
        final String title;
        final String url;
        final String snippet;

        Result(String title, String url, String snippet) {
            this.title = stripTags(title).trim();
            this.url = url.trim();
            this.snippet = stripTags(snippet).trim();
        }
    }

    private static List<Result> parseEngine(String engine, String query) throws Exception {
        String q = URLEncoder.encode(query, "UTF-8");
        String page;
        List<Result> rows = new ArrayList<>();
        if ("baidu".equals(engine)) {
            page = get("https://www.baidu.com/s?wd=" + q, "https://www.baidu.com/");
            /* 百度的结果块：<h3 class="t"><a href="…">标题</a></h3> + 摘要 div */
            Matcher m = Pattern.compile(
                    "<h3[^>]*class=\"[^\"]*t[^\"]*\"[^>]*>\\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>",
                    Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                rows.add(new Result(m.group(2), m.group(1), nearbyText(page, m.end(), 400)));
            }
        } else if ("bing".equals(engine)) {
            page = get("https://www.bing.com/search?q=" + q + "&setlang=zh-CN&count=20",
                    "https://www.bing.com/");
            /* 必应：<li class="b_algo"><h2><a href="…">标题</a></h2><p>摘要</p> */
            Matcher m = Pattern.compile(
                    "<li[^>]*class=\"[^\"]*b_algo[^\"]*\"[^>]*>.*?<h2[^>]*>\\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>",
                    Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                rows.add(new Result(m.group(2), m.group(1), nearbyText(page, m.end(), 600)));
            }
        } else if ("sogou".equals(engine)) {
            page = get("https://www.sogou.com/web?query=" + q, "https://www.sogou.com/");
            Matcher m = Pattern.compile(
                    "<h3[^>]*>\\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                rows.add(new Result(m.group(2), m.group(1), nearbyText(page, m.end(), 400)));
            }
        } else {
            page = get("https://www.so.com/s?q=" + q, "https://www.so.com/");
            Matcher m = Pattern.compile(
                    "<h3[^>]*>\\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                rows.add(new Result(m.group(2), m.group(1), nearbyText(page, m.end(), 400)));
            }
        }
        return rows;
    }

    /** 从某个位置往后取一段，剥成纯文本当摘要。取一小段就够，全页正文当摘要没意义。 */
    private static String nearbyText(String page, int from, int span) {
        int end = Math.min(page.length(), from + span);
        String chunk = page.substring(Math.min(from, page.length()), end);
        /* 摘要里要是有下一个结果块的标题就砍掉，别把别人的标题当摘要 */
        int cut = chunk.indexOf("<h3");
        if (cut > 0) chunk = chunk.substring(0, cut);
        String text = stripTags(chunk).replaceAll("\\s+", " ").trim();
        return text.length() > 220 ? text.substring(0, 220) + "…" : text;
    }

    /* ─────────────────────── 抓网页正文 ─────────────────────── */

    private static String fetchText(String url) throws Exception {
        String html = get(url, null);
        String text = htmlToText(html);
        if (text.isEmpty()) return "失败：这个网页没有可读正文";
        /* 6000 字上限跟桌面端一致：再长模型也读不完，还白烧 token */
        return text.length() > 6000 ? text.substring(0, 6000) + "\n...[已截断]" : text;
    }

    /**
     * 剥 HTML。
     *
     * 比桌面端 src/html.mjs 那套糙，但手机上没有 DOM 解析器可用，纯正则也只能这样。
     * 顺序很重要：先砍 script/style（不然里面的代码会当正文），再换块级标签成换行，
     * 最后才去掉剩下的尖括号 —— 反过来的话 script 里的代码已经混进正文了。
     */
    static String htmlToText(String html) {
        if (html == null) return "";
        String s = html;
        s = s.replaceAll("(?is)<script[^>]*>.*?</script>", " ");
        s = s.replaceAll("(?is)<style[^>]*>.*?</style>", " ");
        s = s.replaceAll("(?is)<noscript[^>]*>.*?</noscript>", " ");
        s = s.replaceAll("(?is)<!--.*?-->", " ");
        s = s.replaceAll("(?i)<br\\s*/?>", "\n");
        s = s.replaceAll("(?i)</(p|div|li|tr|h[1-6]|section|article|header|footer|blockquote)>", "\n");
        s = s.replaceAll("(?i)<(p|div|li|tr|h[1-6]|section|article|header|footer|blockquote)[^>]*>", "\n");
        s = stripTags(s);
        s = unescape(s);
        /* 连续空行压成一个，行首行尾空格去掉 —— 不然正文里全是空洞，模型读着费劲 */
        s = s.replaceAll("[ \\t\\x0B\\f\\r]+", " ");
        s = s.replaceAll(" *\\n *", "\n");
        s = s.replaceAll("\\n{3,}", "\n\n");
        return s.trim();
    }

    static String stripTags(String s) {
        if (s == null) return "";
        return s.replaceAll("(?s)<[^>]*>", " ");
    }

    private static String unescape(String s) {
        return s.replace("&nbsp;", " ")
                .replace("&lt;", "<")
                .replace("&gt;", ">")
                .replace("&quot;", "\"")
                .replace("&#39;", "'")
                .replace("&apos;", "'")
                .replace("&amp;", "&");
    }

    /* ─────────────────────────── HTTP ─────────────────────────── */

    /**
     * 带浏览器 UA 的 GET，自动解 gzip/deflate。
     *
     * UA 必须像真浏览器：百度/搜狗对「不认识的东西」直接给一个 1.4KB 的空壳页，
     * 状态码还是 200 —— 不解压也看不出来，只是解析出 0 条结果。
     *
     * 这里特意用 ASCII 纯英文 UA。桌面端踩过一个坑：UA 里塞中文会抛
     * 「Cannot convert argument to a ByteString」，而且是建请求阶段就抛，
     * 表现为「所有网址都打不开」。
     */
    private static String get(String url, String referer) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("GET");
            c.setConnectTimeout(15000);
            c.setReadTimeout(25000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent",
                    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 "
                            + "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
            c.setRequestProperty("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8");
            c.setRequestProperty("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.6");
            c.setRequestProperty("Accept-Encoding", "gzip, deflate");
            if (referer != null) c.setRequestProperty("Referer", referer);

            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);

            InputStream in = c.getInputStream();
            String enc = String.valueOf(c.getContentEncoding()).toLowerCase(Locale.ROOT);
            if (enc.contains("gzip")) in = new GZIPInputStream(in);
            else if (enc.contains("deflate")) in = new InflaterInputStream(in);

            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n;
            int total = 0;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
                total += n;
                /* 上限 4MB：再大的页面也不是「文章」，多半是视频页或者压缩包 */
                if (total > 4 * 1024 * 1024) break;
            }
            in.close();
            return decode(buf.toByteArray());
        } finally {
            c.disconnect();
        }
    }

    /**
     * 认编码。
     *
     * 不少中文站点还是 GBK/GB2312 的（尤其搜索结果的跳转中转页），一律按 UTF-8 解会乱码。
     * 这里先看 BOM，再看页面自己声明的 charset，最后按「UTF-8 解出来有没有替换符」兜底。
     */
    private static String decode(byte[] bytes) {
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xEF && (bytes[1] & 0xFF) == 0xBB
                && (bytes[2] & 0xFF) == 0xBF) {
            return new String(bytes, 3, bytes.length - 3, StandardCharsets.UTF_8);
        }
        String head = new String(bytes, 0, Math.min(bytes.length, 2048), StandardCharsets.ISO_8859_1);
        String charset = "utf-8";
        Matcher m = Pattern.compile("(?i)charset\\s*=\\s*[\"']?([\\w\\-]+)").matcher(head);
        if (m.find()) {
            String found = m.group(1).toLowerCase(Locale.ROOT);
            if (found.equals("gb2312") || found.equals("gbk") || found.equals("gb18030")) found = "gb18030";
            if (found.equals("big5")) found = "big5";
            if (found.equals("utf8")) found = "utf-8";
            charset = found;
        }
        try {
            String byDeclared = new String(bytes, charset);
            /* 声明是 utf-8 但解出一堆替换符 → 说明它其实不是 utf-8，退回 gb18030 再试 */
            if ("utf-8".equals(charset) && byDeclared.indexOf('\uFFFD') >= 0) {
                String gbk = new String(bytes, "gb18030");
                if (gbk.indexOf('\uFFFD') < 0) return gbk;
            }
            return byDeclared;
        } catch (Exception e) {
            return new String(bytes, StandardCharsets.UTF_8);
        }
    }

    /** 搜索结果的跳转链接归一化：百度/搜狗的 /link?url=… 去掉查询串再比，才能真去重。 */
    private static String normalizeUrl(String url) {
        String u = url.replaceAll("#.*$", "");
        int q = u.indexOf('?');
        return q > 0 ? u.substring(0, q) : u;
    }

    private static String join(List<String> parts, String sep) {
        StringBuilder b = new StringBuilder();
        for (String p : parts) {
            if (b.length() > 0) b.append(sep);
            b.append(p);
        }
        return b.toString();
    }
}