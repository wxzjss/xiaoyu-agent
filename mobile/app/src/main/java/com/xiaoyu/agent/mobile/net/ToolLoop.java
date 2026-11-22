package com.xiaoyu.agent.mobile.net;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 【2026-11-23 新·原生版的工具循环】
 *
 * 桌面端是「模型说要调工具 → 主机执行 → 把结果塞回去 → 再问一轮」这套循环，
 * 由 src/server.mjs 管着。原生版以前完全没有这一层（请求体里连 tools 字段都没有），
 * 所以她不知道有联网这回事。这里补一个最小的循环，只做一件事：
 *
 *   while (还能再来一轮) {
 *     发请求（带 tools + stream）
 *     边收边把正文吐给界面（跟原来一样是流式）
 *     收完看有没有 tool_calls：
 *       没有 → 结束，这就是最终回复
 *       有   → 本地执行（NetTools），把 assistant.tool_calls + tool 结果追加进 messages，再来一轮
 *   }
 *
 * 几个刻意的限制：
 *   · 最多 {@link #MAX_ROUNDS} 轮 —— 模型有时会陷入「搜了还想再搜」的死循环，
 *     不设上限就是无限烧钱；到顶了就把最后一轮的话当结论交出去。
 *   · 每轮的工具调用最多 {@link #MAX_CALLS} 个 —— 有模型一口气吐十几个并行调用，
 *     手机上串行执行会卡很久，多出来的直接忽略并告诉它「太多了」。
 *   · 工具结果截断到 {@link #TOOL_RESULT_LIMIT} 字 —— 一次 fetch 回来六千字，
 *     四五个堆进去，上下文立刻爆掉。
 *
 * 这个类不碰界面：正文怎么画由调用方在 {@link Progress} 里决定，
 * 工具执行到哪了由 {@link Listener#onTool} 通知（界面上画一行「正在搜：…」）。
 */
public final class ToolLoop {

    /** 最多几轮「调用工具 → 再问」。三条足够走完「搜索 → 打开 → 回答」。 */
    private static final int MAX_ROUNDS = 6;
    /** 单轮最多执行几个工具调用 */
    private static final int MAX_CALLS = 3;
    /** 单个工具结果回填给模型时的字数上限 */
    private static final int TOOL_RESULT_LIMIT = 4000;

    /** 流式正文回调。跟原来 askModel 的 Consumer<CharSequence> 同一个语义：给的是**累积全文**。 */
    public interface Progress {
        void onText(CharSequence text);
    }

    /** 思考链回调。给的是**增量片段**，由调用方自己 append。 */
    public interface Thinking {
        void onThought(String delta);
    }

    /** 工具事件，界面上用来画过程。 */
    public interface Listener {
        /** 模型要求调用某个工具（还没执行） */
        void onTool(String name, String summary);

        /** 工具执行完了，result 是回填给模型的那段（已经截断） */
        void onToolResult(String name, String result);

        /** 这一轮结束了（可能后面还有下一轮） */
        void onRoundDone(int round);

        /**
         * 【2026-11-23 加】她写好一个文件、要交给主人。
         *
         * 为什么不在 ToolLoop 里直接导：导出必须走系统的「保存到…」面板，
         * 那是 Activity 才能干的事。所以这里只把路径抛上去，界面弹面板。
         */
        void onSendFile(String path);
    }

    /** 调用方要能随时取消（点了「停止」） */
    public interface CancelCheck {
        boolean cancelled();
    }

    private final String url;
    private final String key;
    private final JSONArray messages;
    private final boolean enableTools;
    private final CancelCheck cancel;
    private final Progress progress;
    private final Thinking thinking;
    private final Listener listener;
    /** 手机文件区的执行器。为 null 就不给文件工具（比如没传进来）。 */
    private final FileExecutor files;

    /**
     * 【2026-11-23 加】文件工具的执行入口。
     *
     * 抽成接口是为了让这个类不直接依赖 android.content.Context ——
     * 它现在只做协议和循环，具体「怎么读那个文件」交给调用方。
     */
    public interface FileExecutor {
        /** 文件工具的完整定义（list_files / read_file / write_file …） */
        JSONArray definitions();

        /** 执行一个文件工具，返回回填给模型的字符串 */
        String run(String name, JSONObject args);
    }

    /**
     * @param messages    已经组装好的 messages（含 system / 历史 / 本次用户消息），会**原地追加**
     * @param enableTools false = 完全按老样子发（不带 tools），用于「模型不支持工具」的兜底
     */
    public ToolLoop(String url, String key, JSONArray messages, boolean enableTools,
                    CancelCheck cancel, Progress progress, Thinking thinking, Listener listener) {
        this(url, key, messages, enableTools, cancel, progress, thinking, listener, null);
    }

    public ToolLoop(String url, String key, JSONArray messages, boolean enableTools,
                    CancelCheck cancel, Progress progress, Thinking thinking, Listener listener,
                    FileExecutor files) {
        this.url = url;
        this.key = key;
        this.messages = messages;
        this.enableTools = enableTools;
        this.cancel = cancel;
        this.progress = progress;
        this.thinking = thinking;
        this.listener = listener;
        this.files = files;
    }

    /**
     * 跑完整套循环，返回最终的助手正文。
     *
     * @throws Exception 网络错、接口报错、取消 —— 都往上抛，由调用方决定怎么显示
     */
    public String run() throws Exception {
        String lastText = "";
        for (int round = 0; round < MAX_ROUNDS; round++) {
            if (cancel.cancelled()) throw new CancelledException();

            JSONArray toolCalls = new JSONArray();
            String text = askOnce(round == 0, toolCalls);

            if (toolCalls.length() == 0) {
                /* 没有工具调用 = 这轮就是结论。 */
                if (listener != null) listener.onRoundDone(round);
                return text;
            }

            if (!text.isEmpty()) lastText = text;

            /* 把「模型要调工具」这一步记进对话 —— OpenAI 协议要求 tool 结果之前
             * 必须先有一条带 tool_calls 的 assistant 消息，否则下一轮直接 400。 */
            JSONObject assistant = new JSONObject()
                    .put("role", "assistant")
                    .put("content", text.isEmpty() ? JSONObject.NULL : text)
                    .put("tool_calls", toolCalls);
            messages.put(assistant);

            int executed = 0;
            for (int i = 0; i < toolCalls.length(); i++) {
                if (cancel.cancelled()) throw new CancelledException();
                JSONObject call = toolCalls.optJSONObject(i);
                if (call == null) continue;
                String id = call.optString("id", "call_" + i);
                JSONObject fn = call.optJSONObject("function");
                String name = fn == null ? "" : fn.optString("name", "");
                String rawArgs = fn == null ? "{}" : fn.optString("arguments", "{}");

                if (executed >= MAX_CALLS) {
                    /* 超额的调用也得各回一条 tool 消息，不然协议上数量对不上 */
                    messages.put(new JSONObject()
                            .put("role", "tool")
                            .put("tool_call_id", id)
                            .put("content", "失败：这一轮工具调用太多了，只执行了前 " + MAX_CALLS + " 个"));
                    continue;
                }
                executed++;

                if (listener != null) listener.onTool(name, summarize(name, rawArgs));
                String result = execute(name, rawArgs);
                if (listener != null) listener.onToolResult(name, preview(result));

                messages.put(new JSONObject()
                        .put("role", "tool")
                        .put("tool_call_id", id)
                        .put("content", result));
            }
            if (listener != null) listener.onRoundDone(round);
        }
        /**
         * 轮数用完了还在想调工具 —— 把手上最后一段话当结论交出去，
         * 总比抛个错让主人什么都看不到强。空的话给一句解释。
         */
        return lastText.isEmpty()
                ? "（工具调用轮数已经用完，这一轮没能得出结论。要不要把问题拆小一点再问一次？）"
                : lastText;
    }

    /** 把联网工具和文件工具拼成一张表发给模型。 */
    private JSONArray allTools() {
        JSONArray tools = NetTools.toolDefinitions();
        if (files != null) {
            JSONArray more = files.definitions();
            if (more != null) for (int i = 0; i < more.length(); i++) tools.put(more.optJSONObject(i));
        }
        return tools;
    }

    /** 一次请求：连带工具定义发出去，解析 SSE，把工具调用攒进 outCalls。 */
    private String askOnce(boolean firstRound, JSONArray outCalls) throws Exception {
        JSONObject body = new JSONObject()
                .put("model", model)
                .put("messages", messages)
                .put("stream", true);
        if (enableTools) body.put("tools", allTools());
        if (extraBody != null) {
            /* 调用方塞进来的额外字段（思考档位等）原样带上 —— 不在这里重新实现一遍，
             * 免得两边对 thinking / reasoning_effort 的判断漂移。 */
            java.util.Iterator<String> keys = extraBody.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                body.put(k, extraBody.get(k));
            }
        }

        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        connection = c;
        try {
            c.setRequestMethod("POST");
            c.setConnectTimeout(20000);
            c.setReadTimeout(180000);
            c.setInstanceFollowRedirects(false);
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("Authorization", "Bearer " + key);
            c.setRequestProperty("Accept", "text/event-stream, application/json");

            byte[] payload = body.toString().getBytes(StandardCharsets.UTF_8);
            c.setFixedLengthStreamingMode(payload.length);
            try (OutputStream os = c.getOutputStream()) {
                os.write(payload);
            }

            int code = c.getResponseCode();
            if (code < 200 || code >= 300) {
                String brief = "";
                InputStream err = c.getErrorStream();
                if (err != null) {
                    try (InputStreamReader r = new InputStreamReader(err, StandardCharsets.UTF_8)) {
                        char[] buf = new char[300];
                        int n = r.read(buf);
                        if (n > 0) brief = new String(buf, 0, n);
                    }
                }
                throw new Exception("HTTP " + code + (brief.isEmpty() ? "" : "：" + brief.trim()));
            }
            return readStream(c.getInputStream(), outCalls);
        } finally {
            try {
                c.disconnect();
            } catch (Exception ignored) {
            }
            connection = null;
        }
    }

    private String readStream(InputStream in, JSONArray outCalls) throws Exception {
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder content = new StringBuilder();
        StringBuilder data = new StringBuilder();

        /* 工具调用的参数是**分片**来的：第一片带 id/name，后面几十片只有 arguments 片段。
         * 所以按 index 攒起来，等 finish_reason 到了再拼成完整 JSON。 */
        java.util.TreeMap<Integer, JSONObject> calls = new java.util.TreeMap<>();

        String line = reader.readLine();
        if (line != null && line.startsWith("\uFEFF")) line = line.substring(1);
        if (line != null && line.trim().startsWith("{")) {
            /* 不支持 stream 的网关会把整个 JSON 一次吐回来 —— 走非流式那条路 */
            StringBuilder json = new StringBuilder(line);
            while ((line = reader.readLine()) != null) json.append('\n').append(line);
            JSONObject whole = new JSONObject(json.toString());
            JSONObject choice = firstChoice(whole);
            if (choice != null) {
                JSONObject msg = choice.optJSONObject("message");
                String text = msg == null ? "" : textOf(msg, "content");
                JSONArray tc = msg == null ? null : msg.optJSONArray("tool_calls");
                if (tc != null) for (int i = 0; i < tc.length(); i++) outCalls.put(tc.optJSONObject(i));
                if (!text.isEmpty()) progress.onText(text);
                return text;
            }
            return "";
        }

        while (line != null) {
            if (cancel.cancelled()) throw new CancelledException();
            if (line.isEmpty()) {
                if (data.length() > 0) {
                    String raw = data.toString().trim();
                    data.setLength(0);
                    if ("[DONE]".equals(raw)) break;
                    JSONObject event = new JSONObject(raw);
                    JSONObject choice = firstChoice(event);
                    if (choice != null) {
                        JSONObject delta = choice.optJSONObject("delta");
                        String thought = textOf(delta, "reasoning_content");
                        if (!thought.isEmpty() && thinking != null) thinking.onThought(thought);

                        String part = textOf(delta, "content");
                        if (!part.isEmpty()) {
                            content.append(part);
                            progress.onText(content);
                        }

                        JSONArray tc = delta == null ? null : delta.optJSONArray("tool_calls");
                        if (tc != null) collectCalls(tc, calls);

                        if (!textOf(choice, "finish_reason").isEmpty()) break;
                    }
                }
            } else if (line.startsWith("data:")) {
                String value = line.substring(5);
                if (value.startsWith(" ")) value = value.substring(1);
                data.append(value).append('\n');
            } else if (line.equals("data")) {
                /* 有的网关把空 data 写成一个孤零零的 "data" */
                data.append('\n');
            }
            line = reader.readLine();
        }

        /* 把分片拼回完整的 tool_calls */
        for (JSONObject call : calls.values()) {
            if (call.optJSONObject("function") != null
                    && !call.optJSONObject("function").optString("name").isEmpty()) {
                outCalls.put(call);
            }
        }
        return content.toString();
    }

    /**
     * 攒分片。
     *
     * OpenAI 的流式 tool_calls 长这样（按 index 分片）：
     *   {"index":0,"id":"call_x","function":{"name":"web_search","arguments":""}}
     *   {"index":0,"function":{"arguments":"{\"que"}}
     *   {"index":0,"function":{"arguments":"ry\":\"…\"}"}}
     * 所以不能「遇到一个就新建」，得按 index 找已有的往 arguments 上追加。
     */
    private static void collectCalls(JSONArray shards, java.util.TreeMap<Integer, JSONObject> acc)
            throws Exception {
        for (int i = 0; i < shards.length(); i++) {
            JSONObject shard = shards.optJSONObject(i);
            if (shard == null) continue;
            int index = shard.optInt("index", acc.size());
            JSONObject target = acc.get(index);
            if (target == null) {
                target = new JSONObject().put("index", index)
                        .put("id", shard.optString("id", "call_" + index))
                        .put("type", "function")
                        .put("function", new JSONObject().put("name", "").put("arguments", ""));
                acc.put(index, target);
            }
            String id = shard.optString("id", "");
            if (!id.isEmpty()) target.put("id", id);
            JSONObject fnShard = shard.optJSONObject("function");
            if (fnShard == null) continue;
            JSONObject fn = target.getJSONObject("function");
            String name = fnShard.optString("name", "");
            if (!name.isEmpty()) fn.put("name", name);
            String args = fnShard.optString("arguments", "");
            if (!args.isEmpty()) fn.put("arguments", fn.optString("arguments", "") + args);
        }
    }

    private static JSONObject firstChoice(JSONObject event) throws Exception {
        Object error = event.opt("error");
        if (error != null && error != JSONObject.NULL) {
            String msg = error instanceof JSONObject
                    ? ((JSONObject) error).optString("message", "") : String.valueOf(error);
            throw new Exception(msg.isEmpty() ? "模型接口返回了错误" : msg);
        }
        JSONArray choices = event.optJSONArray("choices");
        return choices == null ? null : choices.optJSONObject(0);
    }

    private static String textOf(JSONObject o, String field) {
        if (o == null) return "";
        Object v = o.opt(field);
        return v instanceof String ? (String) v : "";
    }

    /* ─────────────── 工具执行 ─────────────── */

    private String execute(String name, String rawArgs) {
        JSONObject args;
        try {
            args = rawArgs == null || rawArgs.trim().isEmpty() ? new JSONObject() : new JSONObject(rawArgs);
        } catch (Exception e) {
            /* 参数被模型写坏了（少个引号之类）时，别让它算成「工具不存在」 */
            return "失败：工具参数不是合法 JSON（" + rawArgs + "）";
        }
        String result;
        if ("web_search".equals(name) || "fetch_url".equals(name)) {
            result = NetTools.run(name, args);
        } else if (files != null) {
            result = files.run(name, args);
        } else {
            result = "失败：没有这个工具（" + name + "）";
        }
        if (result.length() > TOOL_RESULT_LIMIT) {
            result = result.substring(0, TOOL_RESULT_LIMIT) + "\n...[结果太长，已截断]";
        }
        return result;
    }

    /** 界面上那行「正在用…」，用人话描述比直接把 JSON 丢出去好读。 */
    private static String summarize(String name, String rawArgs) {
        try {
            JSONObject args = new JSONObject(rawArgs);
            if ("web_search".equals(name)) return "搜：" + args.optString("query", "");
            if ("fetch_url".equals(name)) return "看：" + args.optString("url", "");
        } catch (Exception ignored) {
        }
        return name;
    }

    private static String preview(String result) {
        String one = result.replaceAll("\\s+", " ").trim();
        if (one.startsWith("失败")) return one;
        return "拿到 " + result.length() + " 字";
    }

    /** 点了「停止」时抛这个，调用方按「取消」处理（不显示成错误）。 */
    public static final class CancelledException extends Exception {
        CancelledException() {
            super("请求已取消");
        }
    }

    /* ─────────────── 可注入的字段 ─────────────── */

    private String model = "";
    private JSONObject extraBody;
    private volatile HttpURLConnection connection;

    public ToolLoop model(String value) {
        this.model = value == null ? "" : value;
        return this;
    }

    /** 额外请求字段（thinking / reasoning_effort），由调用方算好塞进来。 */
    public ToolLoop extra(JSONObject value) {
        this.extraBody = value;
        return this;
    }

    /** 取消时由调用方调，断开连接让阻塞的 read 立刻醒。 */
    public void disconnect() {
        HttpURLConnection c = connection;
        if (c != null) {
            try {
                c.disconnect();
            } catch (Exception ignored) {
            }
        }
    }
}