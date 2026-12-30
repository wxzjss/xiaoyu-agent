package com.xiaoyu.agent.mobile.net;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 三协议适配层（2026-12-30 #775，与桌面端 src/api-protocol.mjs 同口径）。
 *
 * 内部 messages/tools 保持 Chat 形态不动；本类只做：
 *   ① 请求拼装：按协议转报文（Responses 的 input/function_call、Messages 的
 *      system/tool_use/tool_result）+ 统一 /v1 规范化（拼装层纠正、不改存的配置，
 *      如 https://wanzij.cc 缺 /v1 时不再落到站点 SPA 首页）；
 *   ② 流式事件归一：把三协议的上游增量归一成 Chat delta 的同一形状
 *      （content / reasoning_content / tool_calls 分片 / usage），ToolLoop 与
 *      无工具路径沿用现有解析，不新发明平行事件；
 *   ③ 切换判据与熔断账：首字前失败（连接失败/404/5xx/408/429/529/首字前断流）
 *      且已吐字数=0 时才许切备用协议；同模型同协议连续失败 3 次本进程降级直走备用。
 *      400/401/403 不切（发错/key 错，换协议多半一样错）。
 *
 * 实测矩阵（2026-12-30，wanzij.cc 上 astra 条目）：chat/responses/messages
 * 三协议无工具与带工具两轮全通（首字 1.3–2.3s、tool_calls 真触发）。
 */
public final class ApiProtocol {
    private ApiProtocol() {}

    public static final String CHAT = "chat";
    public static final String RESPONSES = "responses";
    public static final String MESSAGES = "messages";

    /** 熔断线：同模型同协议连续失败几次后本进程内降级（直走备用协议）。 */
    public static final int FAIL_DEGRADE_AT = 3;
    /** 请求级重试上限（连接错误 + 429/5xx），指数退避封顶——与桌面 NET_RETRY_MAX=5 对齐。 */
    public static final int NET_RETRY_MAX = 5;

    private static final java.util.Map<String, Integer> FAIL_STREAK = new java.util.concurrent.ConcurrentHashMap<>();

    /** 协议归一：认不出（空/老配置）一律落 chat。 */
    public static String norm(String v) {
        if (v == null) return CHAT;
        String s = v.trim().toLowerCase();
        return RESPONSES.equals(s) || MESSAGES.equals(s) ? s : CHAT;
    }

    /** 主协议（认不出落 chat）；备用协议认不出清空（不猜）。 */
    public static String normFallback(String v) {
        if (v == null) return "";
        String s = v.trim().toLowerCase();
        return CHAT.equals(s) || RESPONSES.equals(s) || MESSAGES.equals(s) ? s : "";
    }

    /**
     * 【2026-12-30 #778 主会话拍板①，与桌面 defaultFallbackProtocol 同口径】
     * 备用协议缺省映射：没显式填备用时按主协议给缺省备用（chat→responses、
     * responses→chat、messages→chat）。仅首字前失败才切、已吐字不切、400/401/403
     * 不切，切了也不通时最终错误照常冒泡，最坏多一次请求。调用方在读出/回落链末端
     * 用它补内存值，不回写已存的配置；显式值优先。
     */
    public static String defaultFallback(String protocol) {
        String p = norm(protocol);
        if (RESPONSES.equals(p)) return CHAT;
        if (MESSAGES.equals(p)) return CHAT;
        return RESPONSES; // chat 缺省备用 responses
    }

    /* ───────── baseURL 规范化（只拼装层、不改盘上配置） ───────── */

    /** 去尾斜杠 + 截掉已带的端点路径 + 保证 /v1 前缀（已有不重复加）。 */
    public static String v1Base(String base) {
        String b = base == null ? "" : base.trim();
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        for (String tail : new String[]{"/chat/completions", "/responses", "/messages"}) {
            if (b.endsWith(tail)) { b = b.substring(0, b.length() - tail.length()); break; }
        }
        while (b.endsWith("/")) b = b.substring(0, b.length() - 1);
        if (!b.endsWith("/v1")) b += "/v1";
        return b;
    }

    /** 完整端点 URL（按协议选路径；url 入参可已经是完整端点，这里统一按 base 处理）。 */
    public static String endpoint(String protocol, String base) {
        String p = norm(protocol);
        if (RESPONSES.equals(p)) return v1Base(base) + "/responses";
        if (MESSAGES.equals(p)) return v1Base(base) + "/messages";
        return v1Base(base) + "/chat/completions";
    }

    /* ───────── 请求体转换（内部 Chat 形态 → 目标协议） ───────── */

    private static String textOf(Object c) {
        if (c == null || c == JSONObject.NULL) return "";
        if (c instanceof String) return (String) c;
        if (c instanceof JSONArray) {
            StringBuilder sb = new StringBuilder();
            JSONArray a = (JSONArray) c;
            for (int i = 0; i < a.length(); i++) {
                Object p = a.opt(i);
                if (p instanceof String) sb.append((String) p);
                else if (p instanceof JSONObject) {
                    JSONObject o = (JSONObject) p;
                    String t = o.optString("text", "");
                    if (t.isEmpty()) t = o.optString("content", "");
                    sb.append(t);
                }
            }
            return sb.toString();
        }
        return String.valueOf(c);
    }

    /** Chat 工具定义 → Responses 扁平（无 function 包裹）。 */
    public static JSONArray toResponsesTools(JSONArray openaiTools) throws Exception {
        JSONArray out = new JSONArray();
        if (openaiTools == null) return out;
        for (int i = 0; i < openaiTools.length(); i++) {
            JSONObject t = openaiTools.optJSONObject(i);
            if (t == null) continue;
            JSONObject f = t.optJSONObject("function");
            if (f == null) f = t;
            out.put(new JSONObject()
                    .put("type", "function")
                    .put("name", f.optString("name", ""))
                    .put("description", f.optString("description", ""))
                    .put("parameters", f.has("parameters") && !f.isNull("parameters")
                            ? f.opt("parameters") : new JSONObject().put("type", "object").put("properties", new JSONObject())));
        }
        return out;
    }

    /** Chat 工具定义 → Anthropic Messages（input_schema）。 */
    public static JSONArray toMessagesTools(JSONArray openaiTools) throws Exception {
        JSONArray out = new JSONArray();
        if (openaiTools == null) return out;
        for (int i = 0; i < openaiTools.length(); i++) {
            JSONObject t = openaiTools.optJSONObject(i);
            if (t == null) continue;
            JSONObject f = t.optJSONObject("function");
            if (f == null) f = t;
            out.put(new JSONObject()
                    .put("name", f.optString("name", ""))
                    .put("description", f.optString("description", ""))
                    .put("input_schema", f.has("parameters") && !f.isNull("parameters")
                            ? f.opt("parameters") : new JSONObject().put("type", "object").put("properties", new JSONObject())));
        }
        return out;
    }

    /**
     * 内部 messages → Responses 的 input 数组：
     * system→developer；assistant 带 tool_calls → 一条条 function_call；
     * tool 结果 → function_call_output（call_id 对齐）。
     */
    public static JSONArray toResponsesInput(JSONArray messages) throws Exception {
        JSONArray out = new JSONArray();
        if (messages == null) return out;
        for (int i = 0; i < messages.length(); i++) {
            JSONObject m = messages.optJSONObject(i);
            if (m == null) continue;
            String role = m.optString("role", "");
            if ("tool".equals(role)) {
                out.put(new JSONObject()
                        .put("type", "function_call_output")
                        .put("call_id", m.optString("tool_call_id", m.optString("id", "")))
                        .put("output", textOf(m.opt("content"))));
                continue;
            }
            JSONArray tcs = m.optJSONArray("tool_calls");
            if (tcs != null && tcs.length() > 0) {
                String t = textOf(m.opt("content"));
                if (!t.isEmpty()) out.put(new JSONObject().put("role", "assistant").put("content", t));
                for (int k = 0; k < tcs.length(); k++) {
                    JSONObject tc = tcs.optJSONObject(k);
                    if (tc == null) continue;
                    JSONObject fn = tc.optJSONObject("function");
                    Object args = fn == null ? JSONObject.NULL : fn.opt("arguments");
                    out.put(new JSONObject()
                            .put("type", "function_call")
                            .put("call_id", tc.optString("id", ""))
                            .put("name", fn == null ? tc.optString("name", "") : fn.optString("name", ""))
                            .put("arguments", args instanceof String ? (String) args : (args == null || args == JSONObject.NULL ? "{}" : args.toString())));
                }
                continue;
            }
            out.put(new JSONObject()
                    .put("role", "system".equals(role) ? "developer" : role)
                    .put("content", m.has("content") && !m.isNull("content") ? m.opt("content") : ""));
        }
        return out;
    }

    /**
     * 内部 messages → Anthropic Messages 的 {system, messages}：
     * system 合并进顶层 system 字段；assistant 带 tool_calls → tool_use 块；
     * tool 结果 → user 的 tool_result 块（tool_use_id 对齐）。
     */
    public static JSONObject toMessagesPayload(JSONArray messages) throws Exception {
        StringBuilder sys = new StringBuilder();
        JSONArray out = new JSONArray();
        if (messages != null) {
            for (int i = 0; i < messages.length(); i++) {
                JSONObject m = messages.optJSONObject(i);
                if (m == null) continue;
                String role = m.optString("role", "");
                if ("system".equals(role)) {
                    String t = textOf(m.opt("content"));
                    if (!t.isEmpty()) { if (sys.length() > 0) sys.append('\n'); sys.append(t); }
                    continue;
                }
                if ("tool".equals(role)) {
                    JSONArray blocks = new JSONArray();
                    blocks.put(new JSONObject()
                            .put("type", "tool_result")
                            .put("tool_use_id", m.optString("tool_call_id", m.optString("id", "")))
                            .put("content", textOf(m.opt("content"))));
                    out.put(new JSONObject().put("role", "user").put("content", blocks));
                    continue;
                }
                JSONArray tcs = m.optJSONArray("tool_calls");
                if (tcs != null && tcs.length() > 0) {
                    JSONArray blocks = new JSONArray();
                    String t = textOf(m.opt("content"));
                    if (!t.isEmpty()) blocks.put(new JSONObject().put("type", "text").put("text", t));
                    for (int k = 0; k < tcs.length(); k++) {
                        JSONObject tc = tcs.optJSONObject(k);
                        if (tc == null) continue;
                        JSONObject fn = tc.optJSONObject("function");
                        JSONObject input;
                        Object raw = fn == null ? null : fn.opt("arguments");
                        if (raw instanceof JSONObject) input = (JSONObject) raw;
                        else {
                            try { input = raw instanceof String && !((String) raw).trim().isEmpty()
                                    ? new JSONObject((String) raw) : new JSONObject(); }
                            catch (Exception e) { input = new JSONObject(); }
                        }
                        blocks.put(new JSONObject()
                                .put("type", "tool_use")
                                .put("id", tc.optString("id", ""))
                                .put("name", fn == null ? tc.optString("name", "") : fn.optString("name", ""))
                                .put("input", input));
                    }
                    out.put(new JSONObject().put("role", role).put("content", blocks));
                    continue;
                }
                out.put(new JSONObject().put("role", role)
                        .put("content", m.has("content") && !m.isNull("content") ? m.opt("content") : ""));
            }
        }
        JSONObject r = new JSONObject();
        if (sys.length() > 0) r.put("system", sys.toString());
        r.put("messages", out);
        return r;
    }

    /* ───────── 流式事件归一（上游 → Chat delta 同形状） ───────── */

    /**
     * 一个协议的流式状态机：喂一行解析好的上游事件 JSON，
     * 返回归一出的 Chat 形状事件 JSONObject（没有可交付的返回 null）：
     * {choices:[{delta:{content|reasoning_content|tool_calls:[分片]}}]} 或 {usage:{...}}。
     * sawFinish() 表示见过正规收尾（completed/message_stop/finish_reason）。
     * chat 协议不走本类（原 choices[].delta 解析）。
     */
    public static final class StreamNorm {
        private final String protocol;
        private boolean sawEnd = false;
        /* Responses function_call 按位置编号成 chat tool_calls 分片 index */
        private final java.util.Map<String, Integer> fcIndex = new java.util.HashMap<>();
        private int fcNext = 0;
        /* Messages tool_use 按 content block index 编号 */
        private final java.util.Map<Integer, Integer> tuIndex = new java.util.HashMap<>();

        public StreamNorm(String protocol) { this.protocol = norm(protocol); }
        public boolean sawFinish() { return sawEnd; }

        private static JSONObject deltaEvent(JSONObject delta) throws Exception {
            return new JSONObject().put("choices", new JSONArray()
                    .put(new JSONObject().put("delta", delta)));
        }

        public JSONObject feed(JSONObject e) throws Exception {
            if (e == null) return null;
            if (RESPONSES.equals(protocol)) return feedResponses(e);
            if (MESSAGES.equals(protocol)) return feedMessages(e);
            return null;
        }

        private JSONObject feedResponses(JSONObject e) throws Exception {
            String t = e.optString("type", "");
            if ("response.output_text.delta".equals(t)) {
                String d = e.optString("delta", "");
                if (d.isEmpty()) return null;
                return deltaEvent(new JSONObject().put("content", d));
            }
            if ("response.reasoning.delta".equals(t) || "response.reasoning_summary_text.delta".equals(t)) {
                String d = e.optString("delta", "");
                if (d.isEmpty()) return null;
                return deltaEvent(new JSONObject().put("reasoning_content", d));
            }
            if ("response.output_item.added".equals(t) || "response.output_item.done".equals(t)) {
                JSONObject item = e.optJSONObject("item");
                if (item == null || !"function_call".equals(item.optString("type", ""))) return null;
                String key = item.optString("id", item.optString("call_id", ""));
                Integer idx = fcIndex.get(key);
                if (idx == null) { idx = fcNext++; fcIndex.put(key, idx); }
                JSONObject shard = new JSONObject().put("index", idx);
                if ("response.output_item.added".equals(t)) {
                    shard.put("id", item.optString("call_id", key))
                            .put("type", "function")
                            .put("function", new JSONObject()
                                    .put("name", item.optString("name", ""))
                                    .put("arguments", item.optString("arguments", "")));
                } else {
                    /* done 时补完整 arguments（此前为空才补；分片已拼就不重复补尾） */
                    String args = item.optString("arguments", "");
                    if (!args.isEmpty()) shard.put("function", new JSONObject().put("arguments", ""));
                }
                return deltaEvent(new JSONObject().put("tool_calls", new JSONArray().put(shard)));
            }
            if ("response.function_call_arguments.delta".equals(t)) {
                String d = e.optString("delta", "");
                if (d.isEmpty()) return null;
                String key = e.optString("item_id", e.optString("call_id", ""));
                Integer idx = fcIndex.get(key);
                if (idx == null) { idx = fcNext++; fcIndex.put(key, idx); }
                JSONObject shard = new JSONObject().put("index", idx)
                        .put("function", new JSONObject().put("arguments", d));
                return deltaEvent(new JSONObject().put("tool_calls", new JSONArray().put(shard)));
            }
            if ("response.completed".equals(t) || "response.incomplete".equals(t)) {
                sawEnd = true;
                JSONObject resp = e.optJSONObject("response");
                JSONObject u = resp == null ? null : resp.optJSONObject("usage");
                if (u != null) return usageEvent(u);
                return null;
            }
            if ("response.failed".equals(t)) {
                sawEnd = true;
                JSONObject resp = e.optJSONObject("response");
                JSONObject u = resp == null ? null : resp.optJSONObject("usage");
                return new JSONObject().put("choices", new JSONArray()
                        .put(new JSONObject().put("delta", new JSONObject()).put("finish_reason", "length")))
                        .put("usage", u == null ? JSONObject.NULL : usageOf(u));
            }
            return null;
        }

        private JSONObject feedMessages(JSONObject e) throws Exception {
            String t = e.optString("type", "");
            if ("content_block_start".equals(t)) {
                JSONObject cb = e.optJSONObject("content_block");
                if (cb == null || !"tool_use".equals(cb.optString("type", ""))) return null;
                int bidx = e.optInt("index", 0);
                Integer idx = tuIndex.get(bidx);
                if (idx == null) { idx = tuIndex.size(); tuIndex.put(bidx, idx); }
                JSONObject shard = new JSONObject().put("index", idx)
                        .put("id", cb.optString("id", ""))
                        .put("type", "function")
                        .put("function", new JSONObject().put("name", cb.optString("name", "")).put("arguments", ""));
                return deltaEvent(new JSONObject().put("tool_calls", new JSONArray().put(shard)));
            }
            if ("content_block_delta".equals(t)) {
                JSONObject d = e.optJSONObject("delta");
                if (d == null) return null;
                String dt = d.optString("type", "");
                if ("text_delta".equals(dt)) {
                    String txt = d.optString("text", "");
                    if (txt.isEmpty()) return null;
                    return deltaEvent(new JSONObject().put("content", txt));
                }
                if ("thinking_delta".equals(dt)) {
                    String th = d.optString("thinking", "");
                    if (th.isEmpty()) return null;
                    return deltaEvent(new JSONObject().put("reasoning_content", th));
                }
                if ("input_json_delta".equals(dt)) {
                    String pj = d.optString("partial_json", "");
                    if (pj.isEmpty()) return null;
                    int bidx = e.optInt("index", 0);
                    Integer idx = tuIndex.get(bidx);
                    if (idx == null) { idx = tuIndex.size(); tuIndex.put(bidx, idx); }
                    JSONObject shard = new JSONObject().put("index", idx)
                            .put("function", new JSONObject().put("arguments", pj));
                    return deltaEvent(new JSONObject().put("tool_calls", new JSONArray().put(shard)));
                }
                return null;
            }
            if ("message_delta".equals(t)) {
                JSONObject u = e.optJSONObject("usage");
                JSONObject out = new JSONObject();
                if (u != null) out.put("usage", usageOf(u));
                String reason = "";
                JSONObject dd = e.optJSONObject("delta");
                if (dd != null) reason = dd.optString("stop_reason", "");
                JSONObject choice = new JSONObject().put("delta", new JSONObject());
                if ("max_tokens".equals(reason)) choice.put("finish_reason", "length");
                else if ("tool_use".equals(reason)) choice.put("finish_reason", "tool_calls");
                out.put("choices", new JSONArray().put(choice));
                return out;
            }
            if ("message_stop".equals(t)) { sawEnd = true; return null; }
            return null;
        }

        /** Responses/Messages 的 input/output_tokens → prompt/completion/total（只认这套的界面不改）。 */
        static JSONObject usageOf(JSONObject u) throws Exception {
            int pt = u.optInt("input_tokens", u.optInt("prompt_tokens", 0));
            int ct = u.optInt("output_tokens", u.optInt("completion_tokens", 0));
            int tt = u.optInt("total_tokens", pt + ct);
            return new JSONObject().put("prompt_tokens", pt).put("completion_tokens", ct).put("total_tokens", tt);
        }

        private static JSONObject usageEvent(JSONObject u) throws Exception {
            return new JSONObject().put("usage", usageOf(u));
        }
    }

    /* ───────── 非流式整包归一（无工具路径不支持流的网关） ───────── */

    /** Responses 非流式整包 → Chat 形状 {choices:[{message:{content,tool_calls?}}],usage}；抠不到回空形状。 */
    public static JSONObject normalizeWholeNonStream(JSONObject whole, String protocol) throws Exception {
        String p = norm(protocol);
        JSONObject msg = new JSONObject().put("role", "assistant").put("content", "");
        JSONArray calls = new JSONArray();
        if (RESPONSES.equals(p)) {
            JSONArray items = whole == null ? null : whole.optJSONArray("output");
            if (items != null) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < items.length(); i++) {
                    JSONObject it = items.optJSONObject(i);
                    if (it == null) continue;
                    if ("message".equals(it.optString("type", ""))) {
                        JSONArray cs = it.optJSONArray("content");
                        if (cs != null) for (int k = 0; k < cs.length(); k++) {
                            JSONObject c = cs.optJSONObject(k);
                            if (c != null && "output_text".equals(c.optString("type", ""))) sb.append(c.optString("text", ""));
                        }
                    } else if ("function_call".equals(it.optString("type", ""))) {
                        calls.put(new JSONObject().put("id", it.optString("call_id", it.optString("id", "")))
                                .put("type", "function")
                                .put("function", new JSONObject().put("name", it.optString("name", ""))
                                        .put("arguments", it.optString("arguments", "{}"))));
                    }
                }
                msg.put("content", sb.toString());
            }
        } else if (MESSAGES.equals(p)) {
            JSONArray blocks = whole == null ? null : whole.optJSONArray("content");
            if (blocks != null) {
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < blocks.length(); i++) {
                    JSONObject b = blocks.optJSONObject(i);
                    if (b == null) continue;
                    if ("text".equals(b.optString("type", ""))) sb.append(b.optString("text", ""));
                    else if ("tool_use".equals(b.optString("type", ""))) {
                        Object inp = b.opt("input");
                        calls.put(new JSONObject().put("id", b.optString("id", ""))
                                .put("type", "function")
                                .put("function", new JSONObject().put("name", b.optString("name", ""))
                                        .put("arguments", inp == null || inp == JSONObject.NULL ? "{}" : inp.toString())));
                    }
                }
                msg.put("content", sb.toString());
            }
        }
        if (calls.length() > 0) msg.put("tool_calls", calls);
        JSONObject choice = new JSONObject().put("message", msg);
        JSONObject out = new JSONObject().put("choices", new JSONArray().put(choice));
        JSONObject u = whole == null ? null : whole.optJSONObject("usage");
        if (u != null) out.put("usage", usageOf(u));
        return out;
    }

    /** usage 归一转发（实现在 StreamNorm.usageOf，同一处口径不另抄一份）。 */
    static JSONObject usageOf(JSONObject u) throws Exception { return StreamNorm.usageOf(u); }

    /* ───────── 切换判据与熔断（唯一口径，与桌面端 shouldSwitchProtocol 同步） ───────── */

    /**
     * 首字前失败才许切换：已吐字（emitted>0）绝不切（防重复正文）；
     * 连接失败/首字前断流可切；HTTP 只有 404、5xx 与 408/409/425/429/529 可切，
     * 400/401/403 不切（发错/key 错，换协议多半一样错，别掩盖真错）。
     */
    public static boolean shouldSwitch(int emitted, int httpStatus, boolean connectFailed, boolean prematureClose) {
        if (emitted > 0) return false;
        if (connectFailed || prematureClose) return true;
        if (httpStatus == 404) return true;
        if (httpStatus >= 500) return true;
        return httpStatus == 408 || httpStatus == 409 || httpStatus == 425 || httpStatus == 429 || httpStatus == 529;
    }

    /** HTTP 状态是否可请求级重试（连接错误另算）：429/5xx/408/409/425/529，与桌面 isRetryableStatus 同口径。 */
    public static boolean isRetryableStatus(int status) {
        if (status >= 500) return true;
        return status == 408 || status == 409 || status == 425 || status == 429 || status == 529;
    }

    /** 请求级重试退避（毫秒）：1s 起、指数翻倍、封顶 30s、±20% 抖动，与桌面 retryBackoffMs 同口径。 */
    public static long retryBackoffMs(int attempt) {
        long base = 1000L << Math.min(Math.max(attempt, 0), 5);
        if (base > 30000L) base = 30000L;
        double jitter = 0.8 + Math.random() * 0.4;
        return Math.max(200L, (long) (base * jitter));
    }

    public static String breakerKey(String modelIdOrBase, String protocol) {
        String id = modelIdOrBase == null ? "" : modelIdOrBase.trim();
        return id + "|" + norm(protocol);
    }

    /** 记一次失败（返回连续失败次数）；成功清零。 */
    public static int noteFail(String modelIdOrBase, String protocol) {
        final int[] n = {0};
        FAIL_STREAK.compute(breakerKey(modelIdOrBase, protocol), (k, v) -> { n[0] = (v == null ? 0 : v) + 1; return n[0]; });
        return n[0];
    }

    public static void noteOk(String modelIdOrBase, String protocol) {
        FAIL_STREAK.remove(breakerKey(modelIdOrBase, protocol));
    }

    /** 本进程内该协议是否已连续失败到降级线（后续请求直走已定的备用协议）。 */
    public static boolean degraded(String modelIdOrBase, String protocol) {
        Integer n = FAIL_STREAK.get(breakerKey(modelIdOrBase, protocol));
        return n != null && n >= FAIL_DEGRADE_AT;
    }
}
