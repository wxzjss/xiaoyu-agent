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
     * 【2026-11-23 改·交给注册表】
     *
     * 原来是「自己拼一个 JSONArray 再塞进 ToolLoop」，加一个能力就要改 ToolLoop。
     * 现在返回的是注册表里的 Tool，由 {@link ToolRegistry#definitions()} 统一拼。
     *
     * 描述文案照抄桌面端 src/tools.mjs 的 web_search / fetch_url ——
     * 那两句话是调过的：先说「什么时候该用」，再说「拿到什么」。
     * 自己另写一遍很容易写成「搜索网页」这种，模型就不太会用。
     */
    public static ToolRegistry.Tool searchTool() {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "web_search";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("web_search",
                        "上网搜，拿回一串带编号的结果（标题、网址、摘要）。答案要看最新情况就先用它，"
                                + "再拿 fetch_url 打开最合适的那条看细节。",
                        ToolRegistry.props(
                                "query", ToolRegistry.str("搜索关键词"),
                                "limit", ToolRegistry.num("要几条结果，默认 8，最多 20")),
                        "query");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                return search(args.optString("query", "").trim(), args.optInt("limit", 8));
            }
        };
    }

    public static ToolRegistry.Tool fetchTool() {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "fetch_url";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("fetch_url",
                        "打开一个网页，把正文抽出来给你看（去掉 HTML 标签，大约 6000 字以内）。"
                                + "想读某篇文章、某个文档页就用它。",
                        ToolRegistry.props("url", ToolRegistry.str("http(s) 网址")),
                        "url");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                String url = args.optString("url", "").trim();
                if (!url.matches("(?i)^https?://.*")) return "失败：只支持 http(s) 网址";
                return fetchText(url);
            }
        };
    }

    /** 老接口保留：返回纯 JSONArray，给还在用它的人用。 */
    public static JSONArray toolDefinitions() {
        ToolRegistry reg = new ToolRegistry().add(searchTool()).add(fetchTool());
        return reg.definitions();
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

        /**
         * 【2026-11-23 改·国内外全引擎】
         *
         * 主人原话「必须让联网能力涵盖国内外所有引擎」。
         *
         * 实测（本机网络）：
         *   · 国内 baidu / sogou / 360 / shenma 纯 HTTP 能拿；
         *   · toutiao、google、duckduckgo、brave 的结果是 JS 渲染的，纯 HTTP 只能拿到空壳；
         *   · 大陆网络下这些站还经常整体不通。
         *
         * 所以：**定义全保留**（换个网络环境就能用），但**顺序按"实测能拿"排**，
         * 拿不到的自然被冷却，不拖累别的。真正要抓 JS 站时走内置浏览器（renderer）。
         */
        String[] order = zh
                ? new String[]{"baidu", "sogou", "360", "shenma", "bing", "toutiao", "duckduckgo", "google", "mojeek", "brave", "yandex", "ecosia"}
                : new String[]{"bing", "duckduckgo", "google", "mojeek", "brave", "yandex", "ecosia", "baidu", "sogou", "360", "shenma", "toutiao"};

        List<Result> got = new ArrayList<>();
        List<String> errors = new ArrayList<>();
        for (String engine : order) {
            if (got.size() >= want) break;
            /* 冷却中的引擎直接跳过：刚撞过墙，再撞也是撞 */
            if (cooling(engine)) continue;
            try {
                List<Result> rows = parseEngine(engine, query);
                if (rows.isEmpty()) {
                    errors.add(engine + ": 没解析出结果");
                    coolDown(engine);
                } else {
                    got.addAll(rows);
                }
            } catch (Exception e) {
                errors.add(engine + ": " + (e.getMessage() == null ? "出错" : e.getMessage()));
                coolDown(engine);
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
            /* 百度的结果块：<h3 class="t"><a href="...">标题</a> + 摘要 div */
            Matcher m = Pattern.compile(
                    "<h3[^>]*class=\"[^\"]*t[^\"]*\"[^>]*>\\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>",
                    Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                rows.add(new Result(m.group(2), m.group(1), nearbyText(page, m.end(), 400)));
            }
        } else if ("bing".equals(engine)) {
            page = get("https://www.bing.com/search?q=" + q + "&setlang=zh-CN&count=20",
                    "https://www.bing.com/");
            /* 必应：<li class="b_algo"><h2><a href="...">标题</a></h2><p>摘要</p> */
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
        } else if ("360".equals(engine)) {
            page = get("https://www.so.com/s?q=" + q, "https://www.so.com/");
            Matcher m = Pattern.compile(
                    "<h3[^>]*>\\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                rows.add(new Result(m.group(2), m.group(1), nearbyText(page, m.end(), 400)));
            }
        } else if ("duckduckgo".equals(engine)) {
            /* DDG 纯 HTML 版：锚点是 class="result__a"，真地址藏在 uddg= 参数里 */
            page = get("https://html.duckduckgo.com/html/?q=" + q, "https://duckduckgo.com/");
            Matcher m = Pattern.compile(
                    "<a[^>]*class=\"result__a\"[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>",
                    Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                String url = m.group(1);
                Matcher u = Pattern.compile("uddg=([^&]+)").matcher(url);
                if (u.find()) url = java.net.URLDecoder.decode(u.group(1), "UTF-8");
                if (!url.matches("(?i)^https?://.*")) continue;
                rows.add(new Result(m.group(2), url, ""));
            }
        } else if ("mojeek".equals(engine)) {
            page = get("https://www.mojeek.com/search?q=" + q, "https://www.mojeek.com/");
            Matcher m = Pattern.compile(
                    "<h2[^>]*>\\s*<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", Pattern.DOTALL).matcher(page);
            while (m.find() && rows.size() < 20) {
                rows.add(new Result(m.group(2), m.group(1), ""));
            }
        } else {
            /* 剩下这些统一走通用 h3 解析：
             * shenma / toutiao / google / brave / yandex / ecosia。
             *
             * 为什么不逐个写专用正则：Google 的 class 名是随机串，
             * Yandex/Brave 三天两头改版，专用正则活不过一个月。
             * 而「搜索结果 = 三级标题包链接」是所有引擎的共同点，用它最耐用。 */
            String url = engineUrl(engine, q);
            if (url == null) return rows;
            page = get(url, url);
            rows.addAll(parseGenericH3(page));
        }
        return rows;
    }

    /** 各引擎的搜索地址。放在一处，加引擎只改这张表。 */
    private static String engineUrl(String engine, String q) {
        switch (engine) {
            case "shenma": return "https://m.sm.cn/s?q=" + q;
            case "toutiao": return "https://so.toutiao.com/search?keyword=" + q;
            case "google": return "https://www.google.com/search?q=" + q + "&num=20";
            case "brave": return "https://search.brave.com/search?q=" + q;
            case "yandex": return "https://yandex.com/search/?text=" + q;
            case "ecosia": return "https://www.ecosia.org/search?q=" + q;
            default: return null;
        }
    }

    /**
     * 通用解析：抓页面上所有 h3 里的第一个外链。
     *
     * 「搜索结果 = 三级标题包链接」是各家的共同点，正文里极少用 h3，
     * 误抓概率低，改版也不容易失效 —— 这是覆盖长尾引擎最划算的做法。
     */
    private static List<Result> parseGenericH3(String page) {
        List<Result> rows = new ArrayList<>();
        if (page == null) return rows;
        Matcher m = Pattern.compile("<h3[^>]*>(.{0,600}?)</h3>", Pattern.DOTALL).matcher(page);
        while (m.find() && rows.size() < 20) {
            Matcher a = Pattern.compile("<a[^>]*href=\"([^\"]+)\"[^>]*>(.*?)</a>", Pattern.DOTALL)
                    .matcher(m.group(1));
            if (!a.find()) continue;
            String url = a.group(1).trim();
            /* Google 的 /url?q= 跳转链，解出真地址 */
            if (url.startsWith("/url?q=")) {
                try {
                    url = java.net.URLDecoder.decode(url.substring(7).split("&")[0], "UTF-8");
                } catch (Exception ignored) {
                    /* 解不开就原样留着，总比整条结果丢掉强 */
                }
            } else if (url.startsWith("/")) {
                continue;
            }
            if (!url.matches("(?i)^https?://.*")) continue;
            String title = stripTags(a.group(2)).trim();
            if (title.length() < 2) continue;
            rows.add(new Result(title, url, ""));
        }
        return rows;
    }

    /* ── 引擎冷却：撞过墙的 5 分钟内不再打，免得多打几次把 IP 打死 ── */
    private static final long COOLDOWN_MS = 5 * 60 * 1000L;
    private static final java.util.Map<String, Long> COOLDOWN =
            new java.util.concurrent.ConcurrentHashMap<>();

    private static boolean cooling(String engine) {
        Long until = COOLDOWN.get(engine);
        return until != null && until > System.currentTimeMillis();
    }

    private static void coolDown(String engine) {
        COOLDOWN.put(engine, System.currentTimeMillis() + COOLDOWN_MS);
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
     *
     * 【2026-11-23 改 public】自造工具（self/ToolForge）也要剥 HTML，
     * 它在另一个包里，包内可见拿不到。
     */
    public static String htmlToText(String html) {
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
        return decode(fetchBytes(url, referer, 4 * 1024 * 1024));
    }

    /**
     * 下载二进制（给内置浏览器下载文件用）。
     *
     * 单独开一个入口是因为「读网页」和「下文件」的上限差一个量级：
     * 网页 4MB 已经封顶，而一个视频/安装包动辄几十兆，用网页那套会把文件截断成半个。
     * 这里只负责拿字节，落盘交给 MobileFiles。
     */
    public static byte[] getBytes(String url, int maxBytes) throws Exception {
        return fetchBytes(url, null, maxBytes);
    }

    private static byte[] fetchBytes(String url, String referer, int maxBytes) throws Exception {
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
                /* 超过上限就停：调用方按自己的场景给额度（网页 4MB / 文件 64MB） */
                if (total > maxBytes) break;
            }
            in.close();
            return buf.toByteArray();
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