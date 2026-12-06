package com.xiaoyu.agent.mobile.self;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/**
 * 【2026-11-23 新·她给自己造工具】
 *
 * 上一份 {@link SkillBook} 解决「知道怎么做」，这一份解决「能做一件新事」。
 *
 * ── 为什么是「声明式」而不是「写代码」 ──
 *
 * 手机上没法动态跑她写的 Java：Android 跑的是编进 APK 的 dex，想热加载代码
 * 只有 DexClassLoader + 外挂 dex 那一套（要额外构建链路 + 签名校验），
 * 这个壳不该背那个风险。JS 也不行 —— 原生版故意没塞 JS 引擎（几十 MB）。
 *
 * 但"新能力"的绝大多数需求其实是同一个形状：
 *   **打一个 HTTP 接口，把返回里的某个字段取出来**。
 * 查天气、查汇率、查快递、查某个站的榜单、往自己的 webhook 推一条消息……
 * 全是这个形状。所以与其让她写代码，不如让她**写一份描述**：
 *   · 打到哪个地址（可以用 {参数名} 占位）
 *   · 用什么方法、带什么头
 *   · 返回怎么取（JSON 路径 / 正则 / 原文前 N 字）
 * 这份描述是一份 JSON，我们在运行时把它变成真工具挂进注册表 ——
 * 对模型来说，它跟内置的 web_search 没有任何区别。
 *
 * ── 为什么这样就不会被更新覆盖 ──
 *
 * 描述存在 <files>/xiaoyu-tools/tools.json，应用私有目录。
 * APK 覆盖安装只替换 APK 里的 classes.dex / res / assets，私有目录原样保留 ——
 * 这是 Android 的平台保证（跟 SharedPreferences 一个待遇），不是我们猜的。
 * 所以只要不把她的工具写进 assets，新版本一定冲不掉。
 *
 * ── 自制边界（很重要，别为了"能干"把闸拆了）──
 *
 *   · 只许 http / https，其它 scheme 一律拒（file:// 会读到私有文件）；
 *   · 只许 GET / POST，不许自定义任意方法（PUT/DELETE 打到别人接口上是破坏）；
 *   · 响应上限 256 KB、超时 15/25 秒 —— 一个坏接口不该把整轮对话拖死；
 *   · 结果再截到 6000 字（跟 fetch_url 一致，模型读不完那么多）；
 *   · **不做本地文件读写、不做 shell** —— 那些内置工具已经有了，
 *     让她自造一个能读私有目录的东西，等于绕过 resolve() 那道墙。
 */
public final class ToolForge {

    private static final String DIR = "xiaoyu-tools";
    private static final String FILE = "tools.json";

    /** 一次调用最多带这么多自定义工具 —— 描述是她自己写的，防它写疯。 */
    private static final int MAX_TOOLS = 24;
    /** 响应上限。超过就截断，别让一个接口把内存吃光。 */
    private static final int MAX_RESPONSE = 256 * 1024;
    /** 回填给模型的上限，跟 fetch_url 对齐。 */
    private static final int MAX_RESULT = 6000;

    private ToolForge() {
    }

    public static File file(Context c) {
        File d = new File(c.getFilesDir(), DIR);
        if (!d.exists() && !d.mkdirs()) return new File(c.getFilesDir(), FILE);
        return new File(d, FILE);
    }

    /* ─────────────────────── 存取 ─────────────────────── */

    public static JSONArray load(Context c) {
        File f = file(c);
        if (!f.isFile()) return new JSONArray();
        try {
            String raw = readText(f);
            if (raw.trim().isEmpty()) return new JSONArray();
            return new JSONArray(raw);
        } catch (Exception e) {
            /* 文件被写坏了：宁可当作"没有自造工具"，也不能让整轮对话起不来。
             * 坏文件不删 —— 主人可能想自己去看看到底哪一步写崩了。 */
            return new JSONArray();
        }
    }

    private static void store(Context c, JSONArray arr) throws Exception {
        try (FileOutputStream out = new FileOutputStream(file(c))) {
            out.write(arr.toString(2).getBytes(StandardCharsets.UTF_8));
        }
    }

    /**
     * 登记一个新工具（同名覆盖）。
     *
     * 校验做在**写之前**，而且把每个拒绝理由说清楚 —— 她下次才知道该怎么改。
     * 不校验就写进去的结果是：索引里有个工具，一调就失败，她还不知道为什么。
     */
    public static String save(Context c, JSONObject spec) {
        if (spec == null) return "失败：没有给工具定义";
        String name = spec.optString("name", "").trim();
        if (!name.matches("[a-z][a-z0-9_]{2,39}")) {
            return "失败：工具名只能小写字母开头、小写字母数字下划线，3~40 位，"
                    + "比如 get_weather。中文名请写进 description。";
        }
        /* 不许跟内置的撞名：撞了之后注册表里会有两个同名工具，
         * 模型看不出来、执行时先命中的是内置那个 —— 她会以为自己的工具没生效。 */
        if (isBuiltinName(name)) {
            return "失败：" + name + " 是内置工具的名字，换一个（加个前缀比如 my_" + name + "）";
        }
        String desc = spec.optString("description", "").trim();
        if (desc.isEmpty()) return "失败：缺 description —— 没这句她不知道该在什么时候用它";

        JSONObject req = spec.optJSONObject("request");
        if (req == null) return "失败：缺 request（要打到哪儿）";
        String url = req.optString("url", "").trim();
        if (!url.matches("(?i)^https?://.+")) {
            return "失败：url 必须是 http(s) 地址。本地文件、file:// 一律不接。";
        }
        String method = req.optString("method", "GET").trim().toUpperCase(Locale.ROOT);
        if (!"GET".equals(method) && !"POST".equals(method)) {
            return "失败：只支持 GET 和 POST";
        }

        JSONArray existing = load(c);
        JSONArray next = new JSONArray();
        boolean replaced = false;
        for (int i = 0; i < existing.length(); i++) {
            JSONObject o = existing.optJSONObject(i);
            if (o == null) continue;
            if (name.equals(o.optString("name"))) {
                next.put(spec);
                replaced = true;
            } else {
                next.put(o);
            }
        }
        if (!replaced) {
            if (next.length() >= MAX_TOOLS) {
                return "失败：自造工具已经有 " + next.length() + " 个了（上限 " + MAX_TOOLS
                        + "）。先删几个用不上的再加。";
            }
            next.put(spec);
        }
        try {
            store(c, next);
        } catch (Exception e) {
            return "失败：写不进去（" + brief(e) + "）";
        }
        return (replaced ? "改好了：" : "造好了新工具：") + name
                + "。这套定义存在应用私有目录里，**更新 App 不会被覆盖**。"
                + "下一轮对话起它就在你的工具列表里，跟内置的一样直接用。";
    }

    public static String remove(Context c, String name) {
        String want = name == null ? "" : name.trim();
        if (want.isEmpty()) return "失败：没给工具名";
        JSONArray existing = load(c);
        JSONArray next = new JSONArray();
        boolean hit = false;
        for (int i = 0; i < existing.length(); i++) {
            JSONObject o = existing.optJSONObject(i);
            if (o == null) continue;
            if (want.equals(o.optString("name"))) {
                hit = true;
            } else {
                next.put(o);
            }
        }
        if (!hit) return "失败：没有这个自造工具：" + want;
        try {
            store(c, next);
        } catch (Exception e) {
            return "失败：写不进去（" + brief(e) + "）";
        }
        return "删掉了自造工具：" + want;
    }

    /* ─────────────────────── 变成真工具 ─────────────────────── */

    /**
     * 读一次定义，把每条变成一个注册表能用的 Tool。
     *
     * 每次发消息前重建注册表时会调它 —— 她刚写完工具、下一句话就能用，
     * 不用重启 App。代价只是读一个小 JSON 文件。
     */
    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(Context c) {
        List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> out = new ArrayList<>();
        JSONArray arr = load(c);
        for (int i = 0; i < arr.length(); i++) {
            final JSONObject spec = arr.optJSONObject(i);
            if (spec == null) continue;
            final String name = spec.optString("name", "").trim();
            if (name.isEmpty()) continue;
            out.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
                @Override
                public String name() {
                    return name;
                }

                @Override
                public JSONObject definition() {
                    return definitionOf(spec);
                }

                @Override
                public String run(JSONObject args) {
                    return invoke(spec, args);
                }
            });
        }
        return out;
    }

    /**
     * 拼成发给模型的 function 定义。
     *
     * params 写成 [{name, type, description, required}] 这种扁平数组，
     * 而不是让她直接写 JSON Schema —— 后者她很容易写出半截，
     * 而这里我们自己拼，拼错了至少结构是对的。
     */
    private static JSONObject definitionOf(JSONObject spec) {
        JSONObject props = new JSONObject();
        JSONArray required = new JSONArray();
        JSONArray params = spec.optJSONArray("params");
        if (params != null) {
            for (int i = 0; i < params.length(); i++) {
                JSONObject p = params.optJSONObject(i);
                if (p == null) continue;
                String pn = p.optString("name", "").trim();
                if (pn.isEmpty()) continue;
                String type = p.optString("type", "string").trim();
                String pd = p.optString("description", "").trim();
                try {
                    if ("number".equals(type) || "integer".equals(type)) {
                        props.put(pn, new JSONObject().put("type", "number")
                                .put("description", pd));
                    } else if ("boolean".equals(type)) {
                        props.put(pn, new JSONObject().put("type", "boolean")
                                .put("description", pd));
                    } else {
                        props.put(pn, new JSONObject().put("type", "string")
                                .put("description", pd));
                    }
                    if (p.optBoolean("required", false)) required.put(pn);
                } catch (Exception ignored) {
                }
            }
        }
        String desc = spec.optString("description", "");
        String note = spec.optString("note", "").trim();
        if (!note.isEmpty()) desc = desc + "\n" + note;
        return com.xiaoyu.agent.mobile.net.ToolRegistry.define(
                spec.optString("name", "self_made"), desc, props,
                toArray(required));
    }

    private static String[] toArray(JSONArray arr) {
        String[] out = new String[arr.length()];
        for (int i = 0; i < arr.length(); i++) out[i] = arr.optString(i, "");
        return out;
    }

    /* ─────────────────────── 执行 ─────────────────────── */

    private static String invoke(JSONObject spec, JSONObject args) {
        String name = spec.optString("name", "?");
        try {
            JSONObject req = spec.optJSONObject("request");
            if (req == null) return "失败：" + name + " 的定义坏了（缺 request）";
            String method = req.optString("method", "GET").trim().toUpperCase(Locale.ROOT);
            String url = fill(req.optString("url", ""), args);
            if (!url.matches("(?i)^https?://.+")) {
                return "失败：拼出来的地址不是 http(s)：" + url;
            }

            String body = "";
            if ("POST".equals(method)) {
                String tpl = req.optString("body", "");
                /* body 里的占位符按**原文**填：JSON body 里编码过的内容接口会拒掉。
                 * 而 URL 里的占位符必须编码 —— 查询词带空格/中文/& 不编码就拼歪了。
                 * 所以这两个 fill 的 encode 参数不同，别合并。 */
                body = tpl.isEmpty() ? args.toString() : fillRaw(tpl, args);
            }

            String raw = http(method, url, body, req.optJSONObject("headers"));
            String picked = pick(raw, spec.optJSONObject("extract"));

            if (picked.length() > MAX_RESULT) {
                picked = picked.substring(0, MAX_RESULT) + "\n...[结果太长，已截断]";
            }
            return picked.trim().isEmpty() ? "（接口返回了空内容）" : picked;
        } catch (Exception e) {
            return "失败：" + brief(e);
        }
    }

    /**
     * 把 {参数} 填进模板。
     *
     * 填进去的值要 URL 编码 —— 她写的模板可能是 `?q={query}`，
     * 查询词里带空格/中文/& 的时候不编码，请求直接拼歪。
     * 但**模板里 {x} 出现在 body 里时不该编码**（JSON body 要原文）。
     * 判据：看这个占位符前后的字符在不在 URL 的查询/路径里 —— 太玄。
     * 稳妥做法：URL 整体填完后校验一遍，body 原样填。所以这里给两个模式。
     */
    private static String fill(String tpl, JSONObject args) {
        return fill(tpl, args, true);
    }

    private static String fill(String tpl, JSONObject args, boolean encode) {
        if (tpl == null || tpl.isEmpty()) return "";
        Matcher m = Pattern.compile("\\{(\\w+)\\}").matcher(tpl);
        StringBuffer sb = new StringBuffer();
        while (m.find()) {
            String key = m.group(1);
            String val = args == null ? "" : args.optString(key, "");
            if (encode) {
                try {
                    val = URLEncoder.encode(val, "UTF-8");
                } catch (Exception ignored) {
                }
            }
            m.appendReplacement(sb, Matcher.quoteReplacement(val));
        }
        m.appendTail(sb);
        return sb.toString();
    }

    /** body 里的占位符按原文填（JSON 里编码过的内容会被接口拒掉）。 */
    private static String fillRaw(String tpl, JSONObject args) {
        return fill(tpl, args, false);
    }

    private static String http(String method, String url, String body,
                               JSONObject headers) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod(method);
            c.setConnectTimeout(15000);
            c.setReadTimeout(25000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent",
                    "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 "
                            + "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36");
            c.setRequestProperty("Accept", "application/json,text/html;q=0.9,*/*;q=0.8");
            c.setRequestProperty("Accept-Encoding", "gzip");
            if (headers != null) {
                java.util.Iterator<String> it = headers.keys();
                while (it.hasNext()) {
                    String k = it.next();
                    String v = headers.optString(k, "");
                    if (k == null || k.isEmpty()) continue;
                    c.setRequestProperty(k, v);
                }
            }
            if ("POST".equals(method)) {
                c.setDoOutput(true);
                if (c.getRequestProperty("Content-Type") == null) {
                    c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                }
                byte[] bytes = body == null ? new byte[0] : body.getBytes(StandardCharsets.UTF_8);
                try (java.io.OutputStream os = c.getOutputStream()) {
                    os.write(bytes);
                }
            }

            int code = c.getResponseCode();
            InputStream in = (code >= 200 && code < 300) ? c.getInputStream() : c.getErrorStream();
            if (in == null) throw new Exception("HTTP " + code + "（没有返回内容）");
            String enc = String.valueOf(c.getContentEncoding()).toLowerCase(Locale.ROOT);
            if (enc.contains("gzip")) in = new GZIPInputStream(in);

            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[8192];
            int n, total = 0;
            while ((n = in.read(chunk)) > 0) {
                buf.write(chunk, 0, n);
                total += n;
                if (total > MAX_RESPONSE) break;
            }
            in.close();
            String text = new String(buf.toByteArray(), StandardCharsets.UTF_8);
            if (code < 200 || code >= 300) {
                String head = text.length() > 300 ? text.substring(0, 300) + "…" : text;
                throw new Exception("HTTP " + code + "：" + head.replaceAll("\\s+", " ").trim());
            }
            return text;
        } finally {
            c.disconnect();
        }
    }

    /**
     * 从返回里取出她要的那块。
     *
     * extract 三种写法，按顺序试：
     *   {"json": "data.list"}      —— 按点走 JSON（数组用数字下标）
     *   {"regex": "温度(\\d+)"}     —— 正则第一组
     *   {"none": true}              —— 原样返回（HTML 之类的，会先剥标签）
     * 都没写 / 都没命中 → 原样返回。宁可给她全文，也别让她拿到一句"取不到"。
     */
    private static String pick(String raw, JSONObject extract) {
        if (raw == null) return "";
        if (extract == null) return com.xiaoyu.agent.mobile.net.NetTools.htmlToText(raw);

        String jsonPath = extract.optString("json", "").trim();
        if (!jsonPath.isEmpty()) {
            try {
                Object cur = new JSONTok(raw).parse();
                for (String seg : jsonPath.split("\\.")) {
                    if (seg.isEmpty()) continue;
                    if (cur instanceof JSONObject) {
                        cur = ((JSONObject) cur).opt(seg);
                    } else if (cur instanceof JSONArray) {
                        int idx = Integer.parseInt(seg);
                        cur = ((JSONArray) cur).opt(idx);
                    } else {
                        cur = null;
                    }
                    if (cur == null) break;
                }
                if (cur != null) {
                    if (cur instanceof String) return (String) cur;
                    return String.valueOf(cur);
                }
            } catch (Exception ignored) {
                /* 走不通就往下试正则 —— 不能因为一条路径写错就整条报废 */
            }
        }

        String regex = extract.optString("regex", "").trim();
        if (!regex.isEmpty()) {
            try {
                Matcher m = Pattern.compile(regex, Pattern.DOTALL).matcher(raw);
                if (m.find()) {
                    return m.groupCount() >= 1 ? m.group(1) : m.group();
                }
            } catch (Exception ignored) {
            }
        }

        String html = com.xiaoyu.agent.mobile.net.NetTools.htmlToText(raw);
        return html.isEmpty() ? raw : html;
    }

    /** 把字符串解成 JSON 值再走路径；解不出来就抛，让上层退回正则。 */
    private static final class JSONTok extends org.json.JSONTokener {
        JSONTok(String s) {
            super(s);
        }

        Object parse() {
            try {
                return nextValue();
            } catch (Exception e) {
                return null;
            }
        }
    }

    /* ─────────────────────── 工具声明（给她用） ─────────────────────── */

    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> forgeTools(final Context ctx) {
        List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new Spec() {
            public String name() { return "forge_tool"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("forge_tool",
                        "给自己造一个新工具 —— 一个能打到某个网络接口、把结果取回来的能力。\n"
                                + "什么时候该用：你需要反复查某个站/某个接口的数据，而手头的工具都不顺；"
                                + "或者主人让你「以后都能查 XX」。\n"
                                + "只支持 HTTP/HTTPS 的 GET 和 POST。查天气、汇率、快递、榜单、"
                                + "往自己的 webhook 推消息 —— 都是这个形状。\n"
                                + "造好的工具存在应用私有目录，**更新 App 不会被覆盖**；造完下一轮就能用。\n"
                                + "不要用它做本地文件读写或跑命令 —— 那些内置工具已经有了。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "name", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "工具名：小写字母开头，只含小写字母数字下划线，如 get_weather"),
                                "description", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "一句话说清它能干什么、什么时候用（必填）"),
                                "request", com.xiaoyu.agent.mobile.net.ToolRegistry.obj(
                                        "怎么打这个接口",
                                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                                "url", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                                        "地址，可以用 {参数名} 占位，"
                                                                + "如 https://api.x.com/q?city={city}"),
                                                "method", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                                        "GET 或 POST，默认 GET"),
                                                "headers", com.xiaoyu.agent.mobile.net.ToolRegistry.obj(
                                                        "要带的请求头，键值对（可选）", null),
                                                "body", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                                        "POST 的请求体模板，可以用 {参数名}（可选）")),
                                        "url"),
                                "params", com.xiaoyu.agent.mobile.net.ToolRegistry.arr(
                                        "这个工具要哪些参数，每个元素 {name, type, description, required}",
                                        com.xiaoyu.agent.mobile.net.ToolRegistry.obj(
                                                "一个参数",
                                                com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                                        "name", com.xiaoyu.agent.mobile.net.ToolRegistry.str("参数名"),
                                                        "type", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                                                "string / number / boolean，默认 string"),
                                                        "description", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                                                "这个参数是什么意思"),
                                                        "required", com.xiaoyu.agent.mobile.net.ToolRegistry.bool(
                                                                "是不是必填")),
                                                "name")),
                                "extract", com.xiaoyu.agent.mobile.net.ToolRegistry.obj(
                                        "从返回里取哪一块（可选，不写就返回正文）",
                                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                                "json", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                                        "JSON 路径，如 data.list.0.name"),
                                                "regex", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                                        "正则，取第一个括号组"))),
                                "note", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "额外提醒（可选），会拼在描述后面")),
                        "name", "description", "request");
            }

            public String run(JSONObject args) {
                return save(ctx, args);
            }
        });

        list.add(new Spec() {
            public String name() { return "list_forged_tools"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("list_forged_tools",
                        "看看你自己造过哪些工具（名字、干什么用、打到哪儿）。想不起来有哪些时用。",
                        new JSONObject());
            }

            public String run(JSONObject args) {
                JSONArray arr = load(ctx);
                if (arr.length() == 0) {
                    return "你还没给自己造过工具。需要反复查某个接口的时候，用 forge_tool 造一个。";
                }
                StringBuilder sb = new StringBuilder("你自造的工具：\n");
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    JSONObject req = o.optJSONObject("request");
                    sb.append("- ").append(o.optString("name")).append("：")
                            .append(o.optString("description", "")).append('\n');
                    if (req != null) {
                        sb.append("   ").append(req.optString("method", "GET")).append(' ')
                                .append(req.optString("url", "")).append('\n');
                    }
                }
                return sb.toString().trim();
            }
        });

        list.add(new Spec() {
            public String name() { return "drop_forged_tool"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("drop_forged_tool",
                        "删掉一个你自己造的工具（造错了、接口废了、或者主人让你去掉时用）。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "name", com.xiaoyu.agent.mobile.net.ToolRegistry.str("工具名")),
                        "name");
            }

            public String run(JSONObject args) {
                return remove(ctx, args.optString("name", ""));
            }
        });

        return list;
    }

    private abstract static class Spec
            implements com.xiaoyu.agent.mobile.net.ToolRegistry.Tool {
    }

    /* ─────────────────────── 杂项 ─────────────────────── */

    /**
     * 内置工具名清单 —— 自造工具不许撞。
     *
     * 硬编码而不是问注册表：注册表在造工具那一刻已经带着这个人的自造工具了，
     * 问它等于"允许跟已有的撞"。而这份清单是稳定的，写死最准。
     */
    private static boolean isBuiltinName(String name) {
        switch (name) {
            case "web_search":
            case "fetch_url":
            case "list_files":
            case "read_file":
            case "write_file":
            case "delete_file":
            case "send_file":
            case "spawn_agents":
            case "use_skill":
            case "save_skill":
            case "list_skills":
            case "forge_tool":
            case "list_forged_tools":
            case "drop_forged_tool":
                return true;
            default:
                /* browser_* 一整族 */
                return name.startsWith("browser_");
        }
    }

    private static String readText(File f) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = new FileInputStream(f)) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
        }
        String s = new String(buf.toByteArray(), StandardCharsets.UTF_8);
        return s.startsWith("\uFEFF") ? s.substring(1) : s;
    }

    private static String brief(Throwable e) {
        if (e == null) return "未知原因";
        String m = e.getMessage();
        if (m == null || m.isEmpty()) return e.getClass().getSimpleName();
        return m.length() > 160 ? m.substring(0, 160) + "…" : m;
    }
}
