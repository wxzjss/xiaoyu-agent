package com.xiaoyu.agent.mobile;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 【1.1.25 加·会话上下文实况（纯 Java，零 android 依赖，离机可测）】
 *
 * 主人要求：会话里的 AI 要能看到本会话的【上下文长度 / 上下文总长度】：
 *   · 上下文总长度 = 这个模型**真实的**上下文窗口（token）。窗口表照抄桌面端
 *     src/rates.mjs 的 WINDOWS + RATES[*].win，匹配规则也一样（精确 → 不分大小写 → 最长键前缀/包含）。
 *     认不出来的模型按 FALLBACK_WINDOW(128000) 保守估，并明写「不是真值」—— 绝不拿估算冒充真数。
 *   · 上下文长度 = 本会话真实落盘、真正进上下文的消息量（条数 + 字数 + token 估算）；
 *     有网关回执（usage.prompt_tokens）时优先报真数，没有就明写「这是估的」。
 */
public final class ContextMeter {

    private ContextMeter() {
    }

    /** 认不出模型时的窗口（跟桌面端 FALLBACK_WINDOW 一致）：宁可保守，超了是真会 400 的 */
    public static final int FALLBACK_WINDOW = 128000;
    /** 每条消息的固定开销（照桌面端 PER_MESSAGE_OVERHEAD） */
    private static final int PER_MESSAGE_OVERHEAD = 4;
    /** 文字字符 → token 的系数（照桌面端：chars / 1.5 * 校准系数 1.6） */
    private static final double CHARS_PER_TOKEN = 1.5;
    private static final double CALIB = 1.6;
    /** 一张落盘图片的保守字符估计（照桌面端 IMAGE_ESTIMATE_CHARS） */
    private static final int IMAGE_ESTIMATE_CHARS = 10000;

    /* 模型 → 上下文窗口（token）。与桌面端 src/rates.mjs 的 RATES[*].win / WINDOWS 合并对齐（2026-12 核对）。 */
    private static final String[] W_KEYS = {
            "deepseek-flash", "deepseek-v4-pro", "deepseek-v4-flash", "deepseek-v4.1-flash",
            "deepseek-v4-pro-0813", "deepseek",
            "glm-5.3", "glm-5.2", "glm-5.3-flash", "glm-4.7", "glm-4.7-flash", "glm-4.5-air", "glm",
            "qwen3.8-max", "qwen3.7-max", "qwen3.7-plus", "qwen3.8-flash", "qwen-plus", "qwen",
            "kimi-k3", "kimi-k2.7-code", "kimi-k2.6", "kimi-k2.5", "kimi", "moonshot",
            "MiniMax-M3", "MiniMax-M2.7", "MiniMax-M2.5", "MiniMax",
            "gpt-5-mini", "gpt-5", "gpt-4.1-mini", "gpt-4.1", "gpt-4o-mini", "gpt-4o", "o4-mini", "gpt",
            "gpt-oss-120b",
            "claude-haiku-5-5", "claude-haiku-4-5", "claude-opus-5", "claude-opus-4-7", "claude-opus-4-6",
            "claude-opus-4-5", "claude-sonnet-5", "claude-sonnet-4-6", "claude-sonnet-4-5", "claude",
            "mistral-large-4", "mistral-large-3", "mistral-medium-3.5", "mistral-small", "devstral", "codestral",
            "llama-3.3-70b", "gpt-oss-20b",
            "grok-4.20", "grok-4.6", "grok-4.5", "grok-4.3", "grok-code-fast",
            "gemini-3.1-pro", "gemini-3-flash", "gemini",
            "ollama"
    };
    private static final int[] W_VALS = {
            1000000, 1000000, 1000000, 1000000,
            1000000, 1000000,
            1048576, 1048576, 1048576, 200000, 200000, 128000, 128000,
            991808, 991808, 991808, 991808, 129024, 128000,
            1048576, 262144, 262144, 262144, 128000, 128000,
            512000, 204800, 204800, 204800,
            272000, 272000, 1047576, 1047576, 128000, 128000, 200000, 128000,
            131072,
            1000000, 200000, 1000000, 1000000, 1000000,
            200000, 1000000, 1000000, 200000, 200000,
            1048576, 262144, 262144, 262144, 256000, 128000,
            131072, 131072,
            1000000, 500000, 500000, 1000000, 256000,
            1048576, 1048576, 1000000,
            32000
    };
    /** 按模型名长度降序的下标（长的键优先，免得 deepseek-v4-flash 抢在 deepseek-v4.1-flash 前面） */
    private static final int[] ORDER = orderByLenDesc();

    private static int[] orderByLenDesc() {
        Integer[] idx = new Integer[W_KEYS.length];
        for (int i = 0; i < idx.length; i++) idx[i] = i;
        java.util.Arrays.sort(idx, (a, b) -> W_KEYS[b].length() - W_KEYS[a].length());
        int[] out = new int[idx.length];
        for (int i = 0; i < idx.length; i++) out[i] = idx[i];
        return out;
    }

    /** 精确/不分大小写/最长键前缀或包含，三档都认不出来返回 0。 */
    private static int lookup(String model) {
        if (model == null) return 0;
        String key = model.trim();
        if (key.isEmpty()) return 0;
        String lower = key.toLowerCase(java.util.Locale.ROOT);
        for (int i = 0; i < W_KEYS.length; i++) {
            if (W_KEYS[i].equalsIgnoreCase(key)) return W_VALS[i];
        }
        for (int i = 0; i < ORDER.length; i++) {
            String lk = W_KEYS[ORDER[i]].toLowerCase(java.util.Locale.ROOT);
            if (lower.startsWith(lk) || lower.contains(lk)) return W_VALS[ORDER[i]];
        }
        return 0;
    }

    /** 这个模型的上下文总长度（真实窗口，token）；认不出来回落 128000。 */
    public static int windowOf(String model) {
        int w = lookup(model);
        return w > 0 ? w : FALLBACK_WINDOW;
    }

    /** 这个模型的窗口是不是「真标注的」（认不出来的是兜底 128000，不是真值）。 */
    public static boolean windowKnown(String model) {
        return lookup(model) > 0;
    }

    /** 一组要发出去的消息的本地 token 估算（阈值口径同桌面端 estimateTokens）。 */
    public static int estimateTokens(JSONArray messages) {
        long total = estimateRaw(messages);
        return (int) Math.min(Integer.MAX_VALUE, total);
    }

    private static long estimateRaw(JSONArray messages) {
        if (messages == null) return 0;
        long total = 0;
        for (int i = 0; i < messages.length(); i++) {
            JSONObject m = messages.optJSONObject(i);
            if (m == null) continue;
            total += PER_MESSAGE_OVERHEAD;
            long textChars = 0;
            long imageChars = 0;
            Object raw = m.opt("content");
            if (raw instanceof JSONArray) {
                JSONArray arr = (JSONArray) raw;
                for (int k = 0; k < arr.length(); k++) {
                    Object p = arr.opt(k);
                    if (!(p instanceof JSONObject)) continue;
                    JSONObject po = (JSONObject) p;
                    String txt = po.optString("text", "");
                    if (!txt.isEmpty()) {
                        textChars += txt.length();
                        continue;
                    }
                    if ("image_url".equals(po.optString("type", ""))) imageChars += IMAGE_ESTIMATE_CHARS;
                }
            } else if (raw instanceof String) {
                textChars += ((String) raw).length();
            }
            if (textChars > 0) total += (long) Math.ceil((textChars / CHARS_PER_TOKEN) * CALIB);
            if (imageChars > 0) total += (long) Math.ceil(imageChars / CHARS_PER_TOKEN);
            JSONArray tcs = m.optJSONArray("tool_calls");
            if (tcs != null) {
                long callChars = 0;
                for (int k = 0; k < tcs.length(); k++) {
                    JSONObject tc = tcs.optJSONObject(k);
                    if (tc == null) continue;
                    JSONObject fn = tc.optJSONObject("function");
                    if (fn == null) continue;
                    callChars += fn.optString("name", "").length();
                    callChars += fn.optString("arguments", "").length();
                }
                if (callChars > 0) total += (long) Math.ceil((callChars / CHARS_PER_TOKEN) * CALIB);
            }
            JSONArray imgs = m.optJSONArray("images");
            if (imgs != null && imgs.length() > 0) {
                total += (long) Math.ceil((long) imgs.length() * IMAGE_ESTIMATE_CHARS / CHARS_PER_TOKEN);
            }
        }
        return total;
    }

    /** 一组消息的纯文字量（含工具名/参数，不含图片占位）——给「多少字」用。 */
    public static long charCount(JSONArray messages) {
        if (messages == null) return 0;
        long chars = 0;
        for (int i = 0; i < messages.length(); i++) {
            JSONObject m = messages.optJSONObject(i);
            if (m == null) continue;
            Object raw = m.opt("content");
            if (raw instanceof JSONArray) {
                JSONArray arr = (JSONArray) raw;
                for (int k = 0; k < arr.length(); k++) {
                    Object p = arr.opt(k);
                    if (p instanceof JSONObject) {
                        String txt = ((JSONObject) p).optString("text", "");
                        if (!txt.isEmpty()) chars += txt.length();
                    }
                }
            } else if (raw instanceof String) {
                chars += ((String) raw).length();
            }
            JSONArray tcs = m.optJSONArray("tool_calls");
            if (tcs != null) {
                for (int k = 0; k < tcs.length(); k++) {
                    JSONObject tc = tcs.optJSONObject(k);
                    if (tc == null) continue;
                    JSONObject fn = tc.optJSONObject("function");
                    if (fn == null) continue;
                    chars += fn.optString("name", "").length();
                    chars += fn.optString("arguments", "").length();
                }
            }
        }
        return chars;
    }

    /** 千分位整数（1000000 → 1,000,000）。 */
    public static String thousands(long n) {
        boolean neg = n < 0;
        String s = String.valueOf(Math.abs(n));
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            if (i > 0 && (s.length() - i) % 3 == 0) sb.append(',');
            sb.append(s.charAt(i));
        }
        return neg ? "-" + sb : sb.toString();
    }

    private static String hhmm(long at) {
        if (at <= 0) return "";
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(at);
        return String.format(java.util.Locale.ROOT, "%02d:%02d:%02d",
                c.get(java.util.Calendar.HOUR_OF_DAY), c.get(java.util.Calendar.MINUTE),
                c.get(java.util.Calendar.SECOND));
    }

    /**
     * 拼「上下文实况」这一段（每轮自动刷新，塞进 systemContext 最末尾给 AI 自己看）。
     *
     * @param model          本会话当前模型名
     * @param totalMessages  本会话真实落盘的消息总条数（session.messages.length）
     * @param sentMessages   这次请求实际带上的历史条数
     * @param digestCount    已压进摘要、不再逐条发送的条数
     * @param digestChars    压缩摘要的字数
     * @param payloadMessages 这次真正要发出去的整串消息（含 system），用来本地估算
     * @param realPromptTokens 上一次网关回执的真实 prompt_tokens（0 = 还没有）
     * @param realAt         那个真数是什么时候拿到的（毫秒）
     * @param now            现在（毫秒）
     */
    public static String liveBlock(String model, int totalMessages, int sentMessages, int digestCount,
                                   int digestChars, JSONArray payloadMessages,
                                   int realPromptTokens, long realAt, long now) {
        int win = windowOf(model);
        boolean known = windowKnown(model);
        int est = estimateTokens(payloadMessages);
        long chars = charCount(payloadMessages);
        StringBuilder sb = new StringBuilder();
        sb.append("【上下文实况 · 每轮自动刷新，只给你自己看，界面上不显示】\n");
        sb.append("· 上下文长度（本会话真实落盘的消息）：共 ").append(totalMessages).append(" 条，其中这次请求带进上下文 ")
                .append(sentMessages).append(" 条");
        if (digestCount > 0) {
            sb.append("（前 ").append(digestCount).append(" 条已压进摘要，摘要 ").append(digestChars).append(" 字不再逐条发送）");
        }
        sb.append("；这次请求整串（含人设/系统提示/记忆）共约 ").append(chars).append(" 字 ≈ ")
                .append(thousands(est)).append(" token（本地估算）\n");
        if (realPromptTokens > 0) {
            sb.append("· 上次请求网关回报的真实 prompt_tokens：").append(thousands(realPromptTokens)).append(" token")
                    .append(realAt > 0 ? "（" + hhmm(realAt) + " 拿到，这是真数）" : "（这是真数）").append("\n");
        } else {
            sb.append("· 上次请求网关回报的真实 prompt_tokens：还没有（这一轮还没拿到网关回执，用上面那个本地估算）\n");
        }
        sb.append("· 上下文总长度（这个模型的真实上下文窗口）：").append(thousands(win)).append(" token");
        if (known) {
            sb.append("（").append(model == null ? "" : model).append("，官方标注）\n");
        } else {
            sb.append("（").append(model == null ? "" : model).append(" 认不出来，按 ")
                    .append(thousands(FALLBACK_WINDOW)).append(" 保守估 —— 这个窗口不是真值，别当真）\n");
        }
        long used = realPromptTokens > 0 ? realPromptTokens : est;
        int pct = win > 0 ? (int) Math.round(used * 100.0 / win) : 0;
        sb.append("· 已用占窗口：约 ").append(pct).append("%（已用 ").append(thousands(used))
                .append(" / 总长 ").append(thousands(win)).append("）\n");
        sb.append("· 这些数只给你自己判断用：平时别念出来，也别跟主人说「token」「上下文长度」这类词 —— ")
                .append("只有真的快满了（比如已用超过 70%）才用大白话提一句（「我这边记忆快装满了」）。\n");
        return sb.toString();
    }
}
