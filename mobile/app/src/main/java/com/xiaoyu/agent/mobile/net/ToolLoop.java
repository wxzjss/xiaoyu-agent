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

    /**
     * 最多几轮「调用工具 → 再问」；0 = 不限轮。
     *
     * 【1.1.29 改·主人：不要限制她】原来是 6 → 24 轮，结果还是「干一会儿就自己停了」。
     * 桌面端本来就不限轮（MAX_ROUNDS=unlimited），手机这边对齐：**不限轮数**。
     * 死循环不靠死轮数刹，也不搞「圈数 + 时间猜空转」：2026-12-27 主人实测没空转却被
     * 先前的 20 圈 / 10 分钟闸误刹，把整道空转闸删了。只留只读提醒（READ_ONLY_NUDGE_ROUNDS）
     * ——只提醒不断活。
     */
    private static final int MAX_ROUNDS = 0;
    /** 单轮最多执行几个工具调用（超额的只回一条说明，不执行） */
    private static final int MAX_CALLS = 8;
    /** 单个工具结果回填给模型时的字数上限 */
    private static final int TOOL_RESULT_LIMIT = 4000;
    /**
     * 【1.1.97 加·看图工具的多模态回填口】
     *
     * 工具回字符串时只有纯文字能进上下文；`look_at_image` 要把图本身带回去，
     * 只能让工具结果带一个机器前缀：`@@XYIMG@@<mime>\n<base64>`。组 tool 消息时
     * （run 里 execute 之后）认到这个前缀就转成 OpenAI 多模态内容数组
     * （text + image_url/data URL），图不走 4000 字截断；界面行只给人话预览，
     * 绝不把几十万字的 base64 画到灰字行上。
     */
    public static final String IMG_RESULT_PREFIX = "@@XYIMG@@";
    /**
     * 【1.1.33 加·「一直读文件、不动手」】
     *
     * read_file 默认一次给 200000 字，但 {@link #execute} 统一在 4000 字处截断，
     * 而 files/MobileFiles.chunk() 写在**末尾**的「……后面还有 N 字，用 offset=end 继续读」
     * 正好被切掉 —— 模型只看到「...[结果太长，已截断]」：既不知道还剩多少，也不知道
     * 下次从哪读，只能从头再读或瞎换 offset，于是一直读文件、不动手。
     * 现在调 read_file 前把 limit 夹到本上限（给标题/续读提示留出余量），返回的那段
     * 正好完整落在 TOOL_RESULT_LIMIT 以内：不触发截断，续读提示里的 offset 也正好是
     * 「模型真正没看过」的位置。
     */
    private static final int READ_PASS_LIMIT = 3400;
    /** 连着这么多圈只在读/看（没写没改）就催一次「该动手了」（对齐电脑版「别拿调查替代行动」） */
    private static final int READ_ONLY_NUDGE_ROUNDS = 5;

    /* ───────── 【1.1.75 加·重复守卫三规则（电脑版 1.1.69/1.1.74 同款移植）】 ─────────
     * 此前手机版只有上面那条「连读 5 轮催动手」——只提醒、永不拦，整轮不限轮，
     * 同参重读 / 状态没变反复拿同一份结果 / 失败改一点点再磨，全没人拦（会空转）。
     * 现在照电脑版 harness/repeat-guard.mjs 的单本账 + 三规则口径移植（账本跟
     * 本次 run() 走、不落盘——手机版进程一次一轮，ToolLoop 实例即一轮）：
     *   ① 同参重复：本次 参数key 自上次状态变更以来已执行 ≥2 次（第 3 次）→ 拦这一次；
     *      写类工具同 key 全轨迹 ≥2 次 → 拦（同一目标同一内容反复写）。
     *   ② 状态无变化：同工具轨迹尾部最近 3 笔结果指纹全同、全有值、且全在上次
     *      状态变更之后 → 第 4 次拦。
     *   ③ 失败近似磨：同工具自上次状态变更以来连续 ≥2 笔失败，且本次参数与最近
     *      一笔失败高度相似（bigram Dice ≥0.86）→ 拦。
     * 统一动作：只拦这一次（不执行、合成配对 BLOCKED 结果回填）、整轮继续，永不
     * 自动停轮。被拦那次没真跑，不记账。例外只留 watch 型等待工具（手机版没有
     * watch_worker 等价物——子 Agent 等回执走 SubAgentTool 的同步/回调，不是本循环
     * 的工具调用——所以手机版不设例外）。 */
    /** 规则一：同 key 已执行几次才拦本次（2 = 第 3 次拦；电脑版 SAME_KEY_LIMIT 同值） */
    private static final int RG_SAME_KEY_LIMIT = 2;
    /** 规则二：轨迹尾部同指纹几笔才拦本次（3 = 第 4 次拦；SAME_FP_STREAK 同值） */
    private static final int RG_SAME_FP_STREAK = 3;
    /** 规则三：失败近似磨的相似度门槛（NEAR_RATIO 同值 0.86） */
    private static final double RG_NEAR_RATIO = 0.86;
    /** 轨迹最多记几笔（与电脑版 TRAJ_MAX=40 同口径，够三规则判定） */
    private static final int RG_TRAJ_MAX = 40;
    /** 写类工具：真跑完一笔即状态变更（手机版全集核对：写/删/移/建目录/发文件/造文件/跑命令/生图/
     *  存技能/造工具/装APK/下文件；download_file/web 抓取是"拿数据"不算状态变更，归只读侧） */
    private static final java.util.Set<String> RG_WRITE_TOOLS = new java.util.HashSet<>(java.util.Arrays.asList(
            "write_file", "delete_file", "move_file", "make_dir", "send_file",
            "make_pdf", "make_docx", "make_pptx", "make_xlsx",
            "run_command", "generate_image", "save_skill",
            "forge_tool", "drop_forged_tool",
            "devkit_new_project", "devkit_build_apk", "devkit_install_apk", "devkit_export_project",
            "send_notification"));

    /** 一本账的一行：工具名 + 参数 key + 结果指纹 + 成败 + 状态水位。 */
    private static final class RgCall {
        final String tool; final String key; final String fp; final boolean ok; final int stateSeq;
        RgCall(String tool, String key, String fp, boolean ok, int stateSeq) {
            this.tool = tool; this.key = key; this.fp = fp; this.ok = ok; this.stateSeq = stateSeq;
        }
    }

    /** 本轮（run()）的轨迹 + 状态水位。实例级：一轮一个 ToolLoop、一本账，不跨轮记。 */
    private final java.util.List<RgCall> rgCalls = new java.util.ArrayList<>();
    private int rgStateSeq = 0;

    /** 写类工具真跑完推进水位——「有没有真进展」只看它，不看相邻性（夹别的工具不解冻）。 */
    private boolean rgIsStateChange(String name) {
        return RG_WRITE_TOOLS.contains(name);
    }

    /** 参数归一成可比对字符串：能解析 JSON 就深排序后取（键序不同内容相同必须同 key）；解析不了退回原文。 */
    private static String rgKey(String name, String rawArgs) {
        String a = rawArgs == null ? "{}" : rawArgs;
        try {
            Object v = new JSONObject(a);
            a = rgDeepSort(v);
        } catch (Exception ignored) {
            a = a.trim();
        }
        return name + "\u0000" + a;
    }

    private static String rgDeepSort(Object v) throws Exception {
        if (v instanceof JSONObject) {
            JSONObject o = (JSONObject) v;
            java.util.List<String> keys = new java.util.ArrayList<>();
            java.util.Iterator<String> it = o.keys();
            while (it.hasNext()) keys.add(it.next());
            java.util.Collections.sort(keys);
            StringBuilder sb = new StringBuilder("{");
            boolean first = true;
            for (String k : keys) {
                if (!first) sb.append(',');
                first = false;
                sb.append(JSONObject.quote(k)).append(':').append(rgDeepSort(o.opt(k)));
            }
            return sb.append('}').toString();
        }
        if (v instanceof JSONArray) {
            JSONArray arr = (JSONArray) v;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < arr.length(); i++) {
                if (i > 0) sb.append(',');
                sb.append(rgDeepSort(arr.opt(i)));
            }
            return sb.append(']').toString();
        }
        if (v == null || v == JSONObject.NULL) return "null";
        if (v instanceof String) return JSONObject.quote((String) v);
        return String.valueOf(v);
    }

    /** 结果指纹：归一空白后 sha256 前 16 hex（与电脑版 resultFingerprint 同长度口径）。空结果 → 空串（规则二不认）。 */
    private static String rgFingerprint(String output) {
        if (output == null) return "";
        String t = output.replaceAll("\\s+", " ").trim();
        if (t.isEmpty()) return "";
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-256");
            byte[] d = md.digest(t.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder(16);
            for (int i = 0; i < 8; i++) sb.append(String.format("%02x", d[i] & 0xff));
            return sb.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** bigram Dice（与电脑版 diceSimilarity 同算法）：短串退回逐字。 */
    private static double rgDice(String a, String b) {
        if (a == null) a = ""; if (b == null) b = "";
        if (a.length() < 2 || b.length() < 2) {
            if (a.isEmpty() && b.isEmpty()) return 1.0;
            return a.equals(b) ? 1.0 : 0.0;
        }
        java.util.Map<String, Integer> ca = new java.util.HashMap<>(), cb = new java.util.HashMap<>();
        for (int i = 0; i + 1 < a.length(); i++) ca.merge(a.substring(i, i + 2), 1, Integer::sum);
        for (int i = 0; i + 1 < b.length(); i++) cb.merge(b.substring(i, i + 2), 1, Integer::sum);
        int inter = 0;
        for (java.util.Map.Entry<String, Integer> e : ca.entrySet()) {
            Integer n = cb.get(e.getKey());
            if (n != null) inter += Math.min(e.getValue(), n);
        }
        return (2.0 * inter) / (ca.size() + cb.size());
    }

    /** 参数摘要（拦截理由里看，限长防整条命令塞爆）。 */
    private static String rgArgPreview(String rawArgs) {
        String a = rawArgs == null ? "" : rawArgs.replaceAll("\\s+", " ").trim();
        return a.length() > 200 ? a.substring(0, 200) + "…" : a;
    }

    /**
     * 【执行前判定】这次调用跑还是拦。只查账本、不记账。
     * @return 命中时的拦截理由（blockReason）；不命中返回 null。
     */
    private String rgCheckBefore(String name, String rawArgs) {
        /* 【1.1.108】截屏等授权/定帧序列：同参可能是新画面，不按死循环拦（见类头注释） */
        if ("screen_capture".equals(name)) return null;
        try {
            if (name == null || name.isEmpty() || rgCalls.isEmpty()) return null;
            String key = rgKey(name, rawArgs);
            boolean isWrite = RG_WRITE_TOOLS.contains(name);

            /* 规则一计数：普通工具按「自上次状态变更以来」（stateSeq 与当前相同那段倒数，断点即停）；
             * 写类按 key 全轨迹计数（写动作自推进水位，按当前水位倒数只数到自己，会漏拦同内容反复写）。 */
            int sameKey = 0;
            for (int i = rgCalls.size() - 1; i >= 0; i--) {
                RgCall c = rgCalls.get(i);
                if (c.key.equals(key)) sameKey++;
                if (!isWrite && c.stateSeq != rgStateSeq) break;
            }
            if (sameKey >= RG_SAME_KEY_LIMIT) {
                int count = sameKey + 1;
                if (isWrite) {
                    return "这一次没执行：同参数的「" + name + "」已经写过第 " + count + " 次了"
                            + "（同一目标、同一内容反复写）。换个目标、换内容，或者先去读回核对再决定下一步。参数：" + rgArgPreview(rawArgs);
                }
                return "这一次没执行：你已经用完全相同的参数调「" + name + "」第 " + count + " 次了"
                        + "（期间没有任何状态变更）。手上那几份结果够用就往下做事；"
                        + "不够用就换个角度/换参数/换工具，别再原样重发。参数：" + rgArgPreview(rawArgs);
            }

            /* 规则二：状态无变化——同工具轨迹尾部最近 3 笔同指纹、全有值、全在当前水位 → 第 4 次拦。 */
            java.util.List<RgCall> traj = new java.util.ArrayList<>();
            for (int i = rgCalls.size() - 1; i >= 0 && traj.size() < RG_SAME_FP_STREAK; i--) {
                RgCall c = rgCalls.get(i);
                if (!c.tool.equals(name)) continue;
                if (c.stateSeq != rgStateSeq) break;
                if (c.fp.isEmpty()) break;
                traj.add(c);
            }
            if (traj.size() >= RG_SAME_FP_STREAK) {
                String fp0 = traj.get(0).fp;
                boolean allSame = true;
                for (RgCall c : traj) if (!c.fp.equals(fp0)) { allSame = false; break; }
                if (allSame) {
                    return "这一次没执行：你连着 " + RG_SAME_FP_STREAK + " 次用「" + name + "」拿到了几乎一样的结果"
                            + "，且期间状态零变化（没有写文件、没有改任何状态）。换工具、换参数、换角度，或者先去做别的一步，别再拿同一批结果了。";
                }
            }

            /* 规则三：失败近似磨——同工具当前水位内连续 ≥2 笔失败，且本次参数与最近一笔失败相似度 ≥0.86。 */
            int failStreak = 0;
            String lastFailArgs = null;
            for (int i = rgCalls.size() - 1; i >= 0; i--) {
                RgCall c = rgCalls.get(i);
                if (!c.tool.equals(name)) continue;
                if (c.stateSeq != rgStateSeq) break;
                if (c.ok) break;
                failStreak++;
                if (lastFailArgs == null) {
                    int cut = c.key.indexOf('\u0000');
                    lastFailArgs = cut >= 0 ? c.key.substring(cut + 1) : c.key;
                }
            }
            if (failStreak >= RG_SAME_KEY_LIMIT && lastFailArgs != null) {
                String curArgs = key.substring(key.indexOf('\u0000') + 1);
                double r = rgDice(lastFailArgs, curArgs);
                if (r >= RG_NEAR_RATIO) {
                    return "这一次没执行：你已经连着 " + failStreak + " 次失败后改一点点参数再试「" + name + "」"
                            + "（与上次参数相似度 " + Math.round(r * 100) + "%）。别再磨了：要么换工具，要么换思路，"
                            + "要么说清卡在哪走替代路径。参数：" + rgArgPreview(rawArgs);
                }
            }
            return null;
        } catch (Exception e) {
            return null; /* 守卫自己出问题，绝不能连累干活 */
        }
    }

    /** 【跑完记一笔】唯一的记账口：写类先推进水位再记；最多留最近 RG_TRAJ_MAX 笔。被拦那次不调这里。
     * 【1.1.76 改】只有真成功了才推进水位：失败的构建/命令没改任何状态，
     * 若也推进，三规则的「自上次状态变更以来」计数会被每次失败清零——
     * 反复失败重试永远攒不满拦截阈值（截图 ecj 死循环的直接通道）。 */
    private void rgNoteResult(String name, String rawArgs, String output, boolean ok) {
        try {
            if (ok && rgIsStateChange(name)) rgStateSeq++;
            rgCalls.add(new RgCall(name, rgKey(name, rawArgs), rgFingerprint(output), ok, rgStateSeq));
            while (rgCalls.size() > RG_TRAJ_MAX) rgCalls.remove(0);
        } catch (Exception ignored) {
            /* 记账失败绝不连累干活 */
        }
    }

    /** 工具结果失败吗（与上面 execute 的「失败：」前缀对齐：结果以失败开头算失败）。 */
    private static boolean rgIsFailure(String result) {
        if (result == null) return true;
        String t = result.trim();
        return t.startsWith("失败");
    }
    /** 模型只思考不吐正文时的兜底回复（不是最终答案，调用方会再问一次） */
    public static final String EMPTY_REPLY = "（模型这次只想了想，没有说出回复。可以再发一次试试。）";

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

        /**
         * 【1.1.24 加·灰字点开能看完整内容】带原始参数的工具结束事件。
         * 默认转调老的 preview 版本，子 Agent 那条老实现不用改。
         */
        default void onToolDetail(String name, String summary, String args, String result) {
            onToolResult(name, result);
        }

        /** 这一轮结束了（可能后面还有下一轮） */
        void onRoundDone(int round);

        /**
         * 【1.1.24 加·思考/工具按段绑定】新一轮请求开始了。
         * round == 0 表示一次新的对话请求（首次、或者敷衍重问），>0 表示工具循环的下一轮。
         * 界面按它切「段」：每轮各自有思考框、工具行、正文气泡，不再全堆在第一条上。
         */
        default void onRoundStart(int round) {
        }

        /**
         * 【1.1.25 加·上下文长度真数】网关回执里的 usage（prompt_tokens 等）—— 每轮请求都会回报。
         * 默认空实现，老调用方不用改。
         */
        default void onUsage(int promptTokens, int completionTokens, int totalTokens) {
        }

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

    /**
     * 【1.1.90 加·插话信箱口（对齐电脑版 drainSteps）】
     *
     * 主人在一轮还没跑完时又发了一句话，这句话先躺在界面层的信箱里；
     * run() 每圈请求模型**之前**调 drainSteer() 把信箱取空，逐条 appendInbox 进
     * messages（role=user，带 _steer:true 与 _atChars），模型下一步就看得到——
     * 不 abort 当前轮、不打断正在跑的工具，跟电脑版 agent.mjs:2271 同一口径。
     * 返回 null / 空列表 = 这圈没有插话（老调用方不用接，随便传 null）。
     */
    public interface SteerProvider {
        java.util.List<SteerItem> drainSteer();
    }

    /** 一条插话：正文 + 入队时刻 + 入队那一刻她当前段已吐字数（界面劈段/排序用）。 */
    public static final class SteerItem {
        public final String text;
        public final long at;
        public final int atChars;
        public SteerItem(String text, long at, int atChars) {
            this.text = text == null ? "" : text;
            this.at = at;
            this.atChars = atChars;
        }
    }

    private final String url;
    private final String key;
    private final JSONArray messages;
    private final boolean enableTools;
    private final CancelCheck cancel;
    private final Progress progress;
    private final Thinking thinking;
    private final Listener listener;
    /**
     * 【1.1.24 加·思考/工具按段绑定】当前是第几轮（0 = 首次请求；工具循环每转一圈 +1；
     * 敷衍重问会开新的一次 run，从 0 重新数）。界面层靠 onRoundStart 回调切「段」。
     */
    private int round = 0;
    /** 【1.1.25 加】上一轮请求网关回执的真实 prompt_tokens（0 = 还没拿到） */
    private int lastPromptTokens = 0;

    /** 【1.1.25 加】上一次请求网关回报的真实 prompt_tokens（0 = 这一轮还没拿到回执）。 */
    public int lastPromptTokens() {
        return lastPromptTokens;
    }

    /** 当前轮次（界面层分段/绑定思考与工具用）。 */
    public int currentRound() {
        return round;
    }
    /** 所有可用工具。为 null 就只给联网那两件（老行为）。 */
    private final ToolRegistry registry;
    /** 【1.1.90】插话信箱口（可为 null = 不接插话，老调用方不变；构造后经 steer() 挂） */
    private SteerProvider steerProvider;

    /** 【1.1.90】给主对话那条 ToolLoop 挂插话信箱（子 Agent 不挂，步数短、插话只对主人轮生效）。 */
    public ToolLoop steer(SteerProvider provider) {
        this.steerProvider = provider;
        return this;
    }

    /**
     * 【2026-11-23 改造】原来的 FileExecutor 接口已经由 {@link ToolRegistry} 取代。
     *
     * 保留这个类型名只是为了少改调用方；它现在是「一堆 Tool」的容器，
     * 加浏览器/视频/子 Agent 只要往注册表里 add，循环本身不用动。
     */
    @Deprecated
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
        this(url, key, messages, enableTools, cancel, progress, thinking, listener, (ToolRegistry) null);
    }

    public ToolLoop(String url, String key, JSONArray messages, boolean enableTools,
                    CancelCheck cancel, Progress progress, Thinking thinking, Listener listener,
                    ToolRegistry registry) {
        this(url, key, messages, enableTools, cancel, progress, thinking, listener, registry, null);
    }

    /**
     * 【2026-11-23 加】带 extraBody 的版本 —— 给子 Agent 用。
     *
     * 子 Agent 是**另一条独立的请求链**，主对话的 thinking 档位得跟着它一起走：
     * 主对话选了「关」，子 Agent 也不该偷偷开思考（既慢又烧 token）。
     * 所以把主对话那份 extraBody 原样传进来，每轮都带上。
     */
    public ToolLoop(String url, String key, JSONArray messages, boolean enableTools,
                    CancelCheck cancel, Progress progress, Thinking thinking, Listener listener,
                    ToolRegistry registry, JSONObject extraBody) {
        this.url = url;
        this.key = key;
        this.messages = messages;
        this.enableTools = enableTools;
        this.cancel = cancel;
        this.progress = progress;
        this.thinking = thinking;
        this.listener = listener;
        this.registry = registry;
        this.extraBody = extraBody;
    }

    /**
     * 跑完整套循环，返回最终的助手正文。
     *
     * @throws Exception 网络错、接口报错、取消 —— 都往上抛，由调用方决定怎么显示
     */
    public String run() throws Exception {
        String lastText = "";
        /* 【1.1.33 加·只读不干活】连着几圈只在读/看、没写没改的计数（有进展就清零） */
        int readOnlyRounds = 0; // 1.1.47：空转闸已删，只留只读催动手
        for (int round = 0; MAX_ROUNDS <= 0 || round < MAX_ROUNDS; round++) {
            if (cancel.cancelled()) throw new CancelledException();
            this.round = round;
            if (listener != null) listener.onRoundStart(round);

            /* 【1.1.90 加·插话在步骤边界入对话（对齐电脑版 agent.mjs:2271）】
             * 一轮还没跑完、主人又发来一句话：那句话必须在**请求模型之前**接进
             * messages，模型这一圈就看得到，且不 abort、不打断正在跑的工具。
             * 取早了要多等一圈，取晚了永远晚一步 —— 位置钉死在 askOnce 之前。
             * 字段口径同桌面 appendInboxMessage：role=user + _steer:true + _atChars + at。 */
            drainSteerIntoMessages();

            JSONArray toolCalls = new JSONArray();
            StringBuilder thought = new StringBuilder();
            String text = askOnce(round == 0, toolCalls, thought);

            if (toolCalls.length() == 0) {
                /* 没有工具调用 = 这轮就是结论。 */
                if (listener != null) listener.onRoundDone(round);

                /* 【1.1.90 加·收尾兜底（对齐电脑版 agent.mjs:2926）】
                 * 最后一圈流式期间主人插的话又落在信箱里了：run() 里没有下一圈可
                 * drain。桌面端这时候把当前结论先落进历史、把插话接上、continue 进
                 * 下一圈让她接着答。手机版同法：先把这段结论记进 messages（只记
                 * 一份，落盘不在此重复），插话接上后继续循环；只有信箱无话才真收尾。 */
                java.util.List<SteerItem> late = drainSteerIntoMessages();
                boolean canContinue = MAX_ROUNDS <= 0 || round + 1 < MAX_ROUNDS;
                if (late != null && !late.isEmpty() && canContinue && !cancel.cancelled()) {
                    if (text != null && !text.trim().isEmpty()) {
                        messages.put(new JSONObject()
                                .put("role", "assistant")
                                .put("content", text));
                    }
                    continue;
                }
                /**
                 * 【1.1.24 修·空回复别把气泡停成空白】
                 * 模型偶尔会只吐思考不吐正文（content 全空）。老代码直接 return ""，
                 * 界面就挂在一个空气泡上、看上去像「说完知道了然后自己停了」。
                 * 空的话：有上一段过程正文就用它兜底；连过程正文都没有就给一句人话，
                 * 再交给调用方的敷衍重问闸门决定要不要再问一次。
                 */
                if (text == null || text.trim().isEmpty()) {
                    return lastText.isEmpty() ? EMPTY_REPLY : lastText;
                }
                return text;
            }

            if (!text.isEmpty()) lastText = text;

            /* 把「模型要调工具」这一步记进对话 —— OpenAI 协议要求 tool 结果之前
             * 必须先有一条带 tool_calls 的 assistant 消息，否则下一轮直接 400。 */
            JSONObject assistant = new JSONObject()
                    .put("role", "assistant")
                    .put("content", text.isEmpty() ? JSONObject.NULL : text)
                    .put("tool_calls", toolCalls);
            /**
             * 【1.1.24 修·「知道了」后又思考一大串然后停】
             *
             * 关键的 assistant(tool_calls) 消息回填时没带上这一轮的思考（reasoning_content），
             * 模型下一轮根本看不到自己上一轮想过什么 —— 它只能从头再想一遍（「又思考一大段」），
             * 还经常想到一半就把话收了。桌面端（src/agent.mjs / src/llm.mjs）早就在做这件事，
             * 还带一道域名门控（官方 api.deepseek.com 不回传，可用环境变量关掉）。
             * 这里照桌面端一条条对上：尾部 4000 字、只有允许的域名才挂。
             */
            if (thought.length() > 0 && shouldEchoReasoning()) {
                String tn = thought.toString();
                assistant.put("reasoning_content", tn.length() > 4000 ? tn.substring(tn.length() - 4000) : tn);
            }
            messages.put(assistant);

            int executed = 0;
            /* 【1.1.76 改·不再按正文字数判进展】旧判据「正文 >18 字」让每轮开场白
             * (30 来字)都算进展、只读计数永远清零，催动手被绕过。进展只认一件事：
             * 这一圈状态水位有没有真推进（写类工具真成功）。字数与开场自述无关。 */
            int seqBeforeRound = rgStateSeq;
            boolean progressed = false;
            JSONObject lastToolMsg = null;
            for (int i = 0; i < toolCalls.length(); i++) {
                if (cancel.cancelled()) throw new CancelledException();
                JSONObject call = toolCalls.optJSONObject(i);
                if (call == null) continue;
                String id = optStringOr(call, "id", "call_" + i);
                JSONObject fn = call.optJSONObject("function");
                String name = fn == null ? "" : optStringOr(fn, "name", "");
                String rawArgs = fn == null ? "{}" : optStringOr(fn, "arguments", "{}");

                if (executed >= MAX_CALLS) {
                    /* 超额的调用也得各回一条 tool 消息，不然协议上数量对不上 */
                    messages.put(new JSONObject()
                            .put("role", "tool")
                            .put("tool_call_id", id)
                            .put("content", "失败：这一轮工具调用太多了，只执行了前 " + MAX_CALLS + " 个"));
                    continue;
                }
                /* 【1.1.75】重复守卫三规则（电脑版同款）：同参第 3 次 / 状态没变第 4 次 /
                 * 失败近似磨 → 只拦这一次、不执行、合成配对 BLOCKED 结果回填，整轮继续。
                 * 被拦那次没真跑，不记账；界面行照常画（onToolDetail），result 就是拦截理由。 */
                String rgBlock = rgCheckBefore(name, rawArgs);
                if (rgBlock != null) {
                    String blockedResult = "Tool call blocked by PreToolUse hook: " + rgBlock;
                    if (listener != null) {
                        listener.onTool(name, summarize(name, rawArgs));
                        listener.onToolDetail(name, summarize(name, rawArgs), rawArgs, blockedResult);
                    }
                    JSONObject bMsg = new JSONObject()
                            .put("role", "tool")
                            .put("tool_call_id", id)
                            .put("content", blockedResult);
                    messages.put(bMsg);
                    lastToolMsg = bMsg;
                    continue;
                }
                executed++;

                if (listener != null) listener.onTool(name, summarize(name, rawArgs));
                String result = execute(name, rawArgs);
                /* 【1.1.75】真跑完记一笔（唯一记账口）：指纹/成败/状态水位全靠它判下一次。 */
                rgNoteResult(name, rawArgs, result, !rgIsFailure(result));
                /* 【1.1.97】看图工具的图数据：进模型上下文要转多模态数组（见 IMG_RESULT_PREFIX），
                 * 给界面只给人话预览——base64 几十万字画进灰字行会卡死列表。 */
                Object toolContent = imageToolContent(result);
                String shownResult = toolContent == null ? result
                        : "（图已附在下面给模型看，文件：" + imageToolPath(result) + "）";
                /* 【1.1.24 改】给界面带原始参数 + 结果（灰字点开能看内容；图结果只给预览口径） */
                if (listener != null) listener.onToolDetail(name, summarize(name, rawArgs), rawArgs, shownResult);

                JSONObject toolMsg = new JSONObject()
                        .put("role", "tool")
                        .put("tool_call_id", id)
                        .put("content", toolContent == null ? result : toolContent);
                messages.put(toolMsg);
                lastToolMsg = toolMsg;
            }
            if (listener != null) listener.onRoundDone(round);

            /* 【1.1.47 删·空转自动停】以前这里按「连续 20 圈且 10 分钟没进展」返回一段
             * 「判断是空转，自动停在这儿了」——主人实测在干活也被误刹，整道闸删掉。
             * 这里只保留只读催动手的计数清零。 */
            /* 【1.1.76】进展 = 水位推进（写类真成功），字数不算——只驱动只读催动手
             * 的清零/累加，不新增任何自动停闸（1.1.47 删旧闸的默认：防空转靠三规则
             * 那一次拦、靠主人随时按停止，不设「转满 N 圈就停」）。 */
            progressed = rgStateSeq > seqBeforeRound;
            if (progressed) {
                readOnlyRounds = 0;
            } else if (executed > 0) {
                readOnlyRounds++;
            }
            /**
             * 【1.1.33 加·只读不干活】连着几圈都在读/看、一条都没写，就在最后一条工具结果
             * 后面加一句程序提示催动手。模型常陷在「再看一点就动手」里，一圈读一个文件，
             * 读到最后什么也没改。跟电脑版「别拿调查替代行动」同一口径，只提醒不代劳。
             */
            /* 【1.1.97】最后一笔是多模态数组（look_at_image）时别往里拼字符串提示——
             * content 是数组，optString 会把整段图数据 JSON 化塞进上下文。 */
            if (!progressed && executed > 0 && lastToolMsg != null
                    && lastToolMsg.opt("content") instanceof String
                    && readOnlyRounds >= READ_ONLY_NUDGE_ROUNDS
                    && readOnlyRounds % READ_ONLY_NUDGE_ROUNDS == 0) {
                String prev = lastToolMsg.optString("content", "");
                lastToolMsg.put("content", prev + "\n\n（程序提示：已经连着 " + readOnlyRounds
                        + " 圈只在读文件/查资料，还没动手改任何东西。信息够做有依据的修改了就立刻停手开始写/改，"
                        + "别再为了看全重复读同一个文件；剩下的边做边看。）");
            }
        }
        /**
         * 轮数上限（只有把 MAX_ROUNDS 改回正数才会走到这儿）—— 把手上最后一段话交出去，
         * 并**明说**是撞了轮数上限，不能静默收尾（主人会以为「干一半自己停了」）。
         */
        String capNote = "（这一轮工具调用已经到上限 " + MAX_ROUNDS + " 轮，先停在这里。"
                + "要我接着做就回一句「继续」。）";
        return lastText.isEmpty() ? capNote : lastText + "\n\n" + capNote;
    }

    /**
     * 【1.1.90 加·把信箱取空并逐条推进 messages】
     *
     * 返回本次真正推进了的插话条目（调用方判定「已消费」用）；信箱口没挂或
     * 信箱为空返回空表。条目离开信箱后由界面侧负责落盘（见 appendSteerArchive），
     * 所以**被调过一次就算它已消费**，万一后面抛错/被停，落盘侧仍会把它写进历史，
     * 不会下一轮再喂一遍。
     */
    private java.util.List<SteerItem> drainSteerIntoMessages() {
        java.util.List<SteerItem> out = new java.util.ArrayList<>();
        if (steerProvider == null) return out;
        java.util.List<SteerItem> taken;
        try {
            taken = steerProvider.drainSteer();
        } catch (Exception ignored) {
            return out;
        }
        if (taken == null) return out;
        for (SteerItem it : taken) {
            if (it == null || it.text == null || it.text.trim().isEmpty()) continue;
            /* 同桌面 appendInboxMessage 的判重：同一条（at+正文）已在本轮 messages
             * 里，不再推第二份（防界面兜底与信箱双路把同一句喂模型两次）。 */
            boolean dup = false;
            for (int i = 0; i < messages.length(); i++) {
                JSONObject m = messages.optJSONObject(i);
                if (m == null) continue;
                if (m.optBoolean("_steer", false)
                        && m.optLong("at", 0L) == it.at
                        && it.text.equals(m.optString("content", ""))) {
                    dup = true;
                    break;
                }
            }
            if (dup) continue;
            JSONObject msg;
            try {
                msg = new JSONObject()
                        .put("role", "user")
                        .put("content", it.text)
                        .put("_steer", true)
                        .put("at", it.at);
                if (it.atChars >= 0) msg.put("_atChars", it.atChars);
            } catch (org.json.JSONException e) {
                continue;
            }
            messages.put(msg);
            out.add(it);
        }
        return out;
    }

    /**
     * 【1.1.24 加】思考链要不要随 assistant(tool_calls) 回传给模型。
     * 与桌面端 src/llm.mjs echoReasoningAllowed 同一口径：
     *   · 官方 api.deepseek.com 不回传（官方不建议往请求里塞 reasoning_content）；
     *   · 环境变量 XY_ECHO_REASONING=0 可关掉。
     */
    static boolean echoReasoning() {
        String env = System.getenv("XY_ECHO_REASONING");
        if (env != null && "0".equals(env.trim())) return false;
        return true;
    }

    /** 请求体里要不要回传 reasoning_content：先看开关，再看是不是官方 DeepSeek 域名。 */
    private boolean shouldEchoReasoning() {
        if (!echoReasoning()) return false;
        try {
            String host = new URL(url == null ? "" : url).getHost();
            if (host != null && (host.equals("api.deepseek.com") || host.endsWith(".api.deepseek.com"))) {
                return false;
            }
        } catch (Exception ignored) {
        }
        return true;
    }

    /** 把注册表里的工具拼成 tools 数组发给模型。 */
    private JSONArray allTools() {
        if (registry != null) return registry.definitions();
        /* 没注册表时退回老行为：只给联网两件 */
        return NetTools.toolDefinitions();
    }

    /** 一次请求：连带工具定义发出去，解析 SSE，把工具调用攒进 outCalls。 */
    private String askOnce(boolean firstRound, JSONArray outCalls, StringBuilder outThought) throws Exception {
        JSONObject body = new JSONObject()
                .put("model", model)
                .put("messages", messages)
                .put("stream", true)
                .put("stream_options", new JSONObject().put("include_usage", true));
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
            return readStream(c.getInputStream(), outCalls, outThought);
        } finally {
            try {
                c.disconnect();
            } catch (Exception ignored) {
            }
            connection = null;
        }
    }

    private String readStream(InputStream in, JSONArray outCalls, StringBuilder outThought) throws Exception {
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
            reportUsage(whole);
            JSONObject choice = firstChoice(whole);
            if (choice != null) {
                JSONObject msg = choice.optJSONObject("message");
                String text = msg == null ? "" : textOf(msg, "content");
                String thought = msg == null ? "" : textOf(msg, "reasoning_content");
                if (!thought.isEmpty()) {
                    if (outThought != null) outThought.append(thought);
                    if (thinking != null) thinking.onThought(thought);
                }
                JSONArray tc = msg == null ? null : msg.optJSONArray("tool_calls");
                if (tc != null) for (int i = 0; i < tc.length(); i++) {
                    JSONObject c = tc.optJSONObject(i);
                    /* 非流式整包同样可能带 JSON null 字段——入 outCalls 前归一（1.1.71） */
                    if (c != null && normalizeCall(c)) outCalls.put(c);
                }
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
                    reportUsage(event);
                    JSONObject choice = firstChoice(event);
                    if (choice != null) {
                        JSONObject delta = choice.optJSONObject("delta");
                        String thought = textOf(delta, "reasoning_content");
                        if (!thought.isEmpty()) {
                            if (outThought != null) outThought.append(thought);
                            if (thinking != null) thinking.onThought(thought);
                        }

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

        /* 把分片拼回完整的 tool_calls：出门前统一 normalizeCall 归一
         * （JSON null / 字面 "null" 污染在这一关清掉，修不好丢弃——1.1.71）。 */
        for (JSONObject call : calls.values()) {
            if (normalizeCall(call)) outCalls.put(call);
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
                        .put("id", optStringOr(shard, "id", "call_" + index))
                        .put("type", "function")
                        .put("function", new JSONObject().put("name", "").put("arguments", ""));
                acc.put(index, target);
            }
            String id = optStringOr(shard, "id", "");
            if (!id.isEmpty()) target.put("id", id);
            JSONObject fnShard = shard.optJSONObject("function");
            if (fnShard == null) continue;
            JSONObject fn = target.getJSONObject("function");
            String name = optStringOr(fnShard, "name", "");
            /* 空名和字面 "null" 都不覆盖已有真名（见 optStringOr 注释，1.1.71） */
            if (!name.isEmpty() && !"null".equals(name)) fn.put("name", name);
            String args = optStringOr(fnShard, "arguments", "");
            if (!args.isEmpty()) fn.put("arguments", optStringOr(fn, "arguments", "") + args);
        }
    }

    /**
     * 【1.1.25 加】读网关回执的 usage（流式最后一帧 / 非流式响应体里都有）。
     * 拿到了先存到 lastPromptTokens，再通知界面/调用方。
     */
    private void reportUsage(JSONObject event) {
        if (event == null) return;
        JSONObject u = event.optJSONObject("usage");
        if (u == null) return;
        int pt = u.optInt("prompt_tokens", 0);
        int ct = u.optInt("completion_tokens", 0);
        int tt = u.optInt("total_tokens", 0);
        if (pt <= 0 && ct <= 0 && tt <= 0) return;
        if (pt > 0) lastPromptTokens = pt;
        if (listener != null) {
            try {
                listener.onUsage(pt, ct, tt);
            } catch (Exception ignored) {
            }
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

    /**
     * 【1.1.71 修·JSON null 读成字符串 "null"】
     * Android JSONObject.optString(key, fallback) 在值是 JSONObject.NULL 时返回
     * 字面量 "null"（不是 fallback、也不是 Java null）。流式 tool_calls 里后续分片
     * 常把 name/arguments/id 写成 JSON null，于是真工具名被 "null" 盖掉、参数被
     * 拼成以 null 开头的坏 JSON，界面显示「工具：null / 没有这个工具(null)」。
     * 这里统一归一：非 String、JSONObject.NULL、字面 "null" 一律当作没有该字段。
     */
    private static String optStringOr(JSONObject o, String field, String fallback) {
        if (o == null) return fallback == null ? "" : fallback;
        Object v = o.opt(field);
        if (!(v instanceof String)) return fallback == null ? "" : fallback;
        String s = (String) v;
        if ("null".equals(s)) return fallback == null ? "" : fallback;
        return s;
    }

    /**
     * 【1.1.97】把带 {@link #IMG_RESULT_PREFIX} 的工具结果转成多模态内容数组：
     * 前缀后首行是 mime（可带 `\t文件名` 尾巴，预览用人话时用），其余是 base64。
     * 不是图结果、或图数据解不出来 → 返回 null（调用方按原字符串回填）。
     * 拼法跟内容拼装同口径：[{type:text,text:说明},{type:image_url,image_url:{url:data URL}}]
     * —— 不少中转站只认这个形状（这正是带图消息 contentOf 的同款形状）。
     */
    private static Object imageToolContent(String result) {
        try {
            if (result == null || !result.startsWith(IMG_RESULT_PREFIX)) return null;
            String rest = result.substring(IMG_RESULT_PREFIX.length());
            int nl = rest.indexOf('\n');
            if (nl < 0) return null;
            String mime = rest.substring(0, nl).trim();
            int tab = mime.indexOf('\t');
            if (tab >= 0) mime = mime.substring(0, tab).trim();
            String b64 = rest.substring(nl + 1).replaceAll("\\s+", "");
            if (mime.isEmpty() || b64.isEmpty()) return null;
            JSONArray parts = new JSONArray();
            parts.put(new JSONObject().put("type", "text")
                    .put("text", "这是你要看的那张图（附在下面）。看完结合它回答，看不到就直说看不到，别瞎猜图里是什么。"));
            parts.put(new JSONObject().put("type", "image_url")
                    .put("image_url", new JSONObject().put("url", "data:" + mime + ";base64," + b64)));
            return parts;
        } catch (Exception e) {
            return null;
        }
    }

    /** 【1.1.97】图结果里记的文件名（mime 行 `\t` 后的尾巴），界面预览文案用人话时用；没有给空。 */
    private static String imageToolPath(String result) {
        try {
            if (result == null || !result.startsWith(IMG_RESULT_PREFIX)) return "";
            String rest = result.substring(IMG_RESULT_PREFIX.length());
            int nl = rest.indexOf('\n');
            if (nl < 0) return "";
            String head = rest.substring(0, nl);
            int tab = head.indexOf('\t');
            return tab >= 0 ? head.substring(tab + 1).trim() : "";
        } catch (Exception e) {
            return "";
        }
    }

    /** 去掉被 JSON null 分片拼到参数开头的字面 "null" 段（只剥头部，不动参数正文里合法的 null 值）。 */
    private static String stripNullPrefix(String s) {
        if (s == null) return "{}";
        String t = s;
        while (t.startsWith("null")) t = t.substring(4);
        String trimmed = t.trim();
        return trimmed.isEmpty() ? "{}" : t;
    }

    /**
     * 【1.1.71】把一条完整 tool_call 归一：id/function.name/function.arguments
     * 里的 JSON null 与字面 "null" 全部清掉。返回 true 表示这条归一后可用
     * （function.name 是非空真名）；false 表示丢弃（不许再往执行段/界面送
     * 「工具：null」）。流式拼分片出门前与非流式整包入 outCalls 前各走一遍。
     */
    private static boolean normalizeCall(JSONObject call) {
        try {
            JSONObject fn = call.optJSONObject("function");
            if (fn == null) return false;
            String name = optStringOr(fn, "name", "");
            if (name.isEmpty() || "null".equals(name)) return false;
            fn.put("name", name);
            fn.put("arguments", stripNullPrefix(optStringOr(fn, "arguments", "{}")));
            String id = optStringOr(call, "id", "");
            if (!id.isEmpty()) call.put("id", id);
            return true;
        } catch (Exception e) {
            return false;
        }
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
        ToolRegistry.Tool tool = registry == null ? null : registry.find(name);
        if (tool != null) {
            try {
                /* 【1.1.33 加】read_file 的 limit 先夹到 READ_PASS_LIMIT，保证整段（含末尾续读提示）不被下面截断 */
                if ("read_file".equals(name)) {
                    long want = args.optLong("limit", READ_PASS_LIMIT);
                    args.put("limit", Math.max(1, Math.min(READ_PASS_LIMIT, want)));
                }
                result = tool.run(args);
            } catch (Exception e) {
                /* 工具自己抛了 —— 别让整轮对话挂掉，把它当成一次工具失败回填 */
                String msg = e.getMessage();
                result = "失败：" + (msg == null || msg.isEmpty() ? e.getClass().getSimpleName() : msg);
            }
            if (result == null) result = "（这个工具没有返回内容）";
        } else if ("web_search".equals(name) || "fetch_url".equals(name)) {
            result = NetTools.run(name, args);
        } else {
            result = "失败：没有这个工具（" + name + "）";
        }
        /* 【1.1.97】图数据走多模态回填（IMG_RESULT_PREFIX），不进下面的头尾截断——
         * 一截断 base64 就废了，图看不到、说明文字也跟着残。 */
        if (result.startsWith(IMG_RESULT_PREFIX)) return result;
        if (result.length() > TOOL_RESULT_LIMIT) {
            /* 【1.1.76 改·头尾各留一半，不再只留头】旧版只留头部 4000 字：
             * 1.1.47 起 DevKit 失败给完整输出（头是流程日志、ecj 报错在尾巴），
             * 头截断正好把真正的报错切掉——她只看到「卡在 ecj」又换探针死循环。
             * 改成头 1900 + 尾 1900（中间 200 字留给截断说明，合计仍约上限）：
             * 头看清做到哪一步，尾看清报错原文。read_file 已被 READ_PASS_LIMIT 夹住，
             * 续读提示在尾巴，头尾截断后尾巴仍在、offset 不丢。 */
            int cutChars = result.length() - TOOL_RESULT_LIMIT;
            int headLen = TOOL_RESULT_LIMIT / 2 - 100;
            int tailLen = TOOL_RESULT_LIMIT / 2 - 100;
            result = result.substring(0, headLen)
                    + "\n...[中间 " + cutChars + " 字已省略，未进上下文。别原样再调一次同一个工具；"
                    + "要看中间那段就缩小范围（加过滤条件，或用 offset/limit 只取需要的那段）；报错原文在下面尾巴里。]\n...[尾巴开始]\n"
                    + result.substring(result.length() - tailLen);
        }
        return result;
    }

    /**
     * 【2026-12-27 按主人要求：工具调用显示名全中文化】
     *
     * 兜底显示名：以前 summarize 表外直接 return name，界面露英文原名
     * （run_command / devkit_build_apk 等一批）。现在表外也翻：
     *   · mcp__<server>__<tool> 形状 → 「用外部工具 · 服务 · 功能（外部）」中文框架
     *     （服务名当专有名词保留，如 blender）；
     *   · 其它未知工具 → 下划线/驼峰摊开念（make_pdf → make pdf），
     *     好歹不带下划线；真要杜绝露英文靠注册时补 summarize 分支 + 离线哨兵守着。
     * LocalChatActivity 的工具行标题走这里出来的 summary，历史回放同样过这里。
     */
    public static String toolCnName(String name) {
        String n = name == null ? "" : name.trim();
        if (n.isEmpty()) return "工具";
        if (n.regionMatches(true, 0, "mcp__", 0, 5)) {
            String rest = n.substring(5);
            int cut = rest.indexOf("__");
            if (cut > 0) {
                String srv = rest.substring(0, cut).replace('_', ' ').trim();
                String fn = prettifyToolWord(rest.substring(cut + 2));
                boolean needTag = false;
                for (String w : fn.split(" ")) {
                    boolean ascii = true;
                    for (int i = 0; i < w.length(); i++) {
                        char c = w.charAt(i);
                        if (c < 'a' || c > 'z') { ascii = false; break; }
                    }
                    if (ascii && w.length() >= 3) { needTag = true; break; }
                }
                if (needTag) fn += "（外部）";
                return "用外部工具 · " + (srv.isEmpty() ? "外部服务" : srv) + " · " + (fn.isEmpty() ? "工具" : fn);
            }
        }
        return prettifyToolWord(n);
    }

    /** 下划线换空格 + 驼峰拆词，全小写摊开念：create_cube → create cube，getUserInfo → get user info。 */
    private static String prettifyToolWord(String s) {
        String t = s == null ? "" : s.replace('_', ' ');
        t = t.replaceAll("([a-z0-9])([A-Z])", "$1 $2").replaceAll("([A-Z]+)([A-Z][a-z])", "$1 $2");
        return t.replaceAll("\\s+", " ").trim().toLowerCase(java.util.Locale.ROOT);
    }

    /** 界面上那行「正在用…」，用人话描述比直接把 JSON 丢出去好读。 */
    private static String summarize(String name, String rawArgs) {
        try {
            JSONObject args = new JSONObject(rawArgs);
            if ("web_search".equals(name)) return "搜：" + args.optString("query", "");
            if ("fetch_url".equals(name)) return "看：" + args.optString("url", "");
            if ("browser_open".equals(name)) return "开网页：" + args.optString("url", "");
            if ("browser_js".equals(name)) return "在页面里跑代码";
            if ("browser_click".equals(name)) return "点：" + args.optString("selector", "");
            if ("browser_type".equals(name)) return "填：" + args.optString("selector", "");
            if ("browser_scroll".equals(name)) return "滚动页面";
            if ("browser_videos".equals(name)) return "找页面上的视频";
            if ("browser_screenshot".equals(name)) return "看一眼页面";
            if ("browser_download".equals(name)) return "下载：" + args.optString("url", "");
            if ("browser_frames".equals(name)) return "看网页框架";
            if ("browser_read".equals(name)) return "读网页文字";
            if ("browser_state".equals(name)) return "看浏览器状态";
            if ("browser_wait".equals(name)) return "等网页就绪";
            if ("run_command".equals(name)) {
                String cmd = args.optString("command", args.optString("cmd", "")).trim();
                if (cmd.length() > 20) cmd = cmd.substring(0, 20) + "…";
                return cmd.isEmpty() ? "跑命令" : "跑命令：" + cmd;
            }
            if ("list_files".equals(name)) return "看文件：" + args.optString("path", "我的文件区");
            if ("search_files".equals(name)) return "找文件：" + args.optString("query", "");
            if ("read_file".equals(name)) return "读：" + args.optString("path", "");
            if ("look_at_image".equals(name)) return "看图：" + args.optString("path", args.optString("name", "（没给路径）"));
            /* 【1.1.106 顺手修】retrieve_old 以前没进这张表，界面露英文原名；
             * check_ui136 哨兵扫注册名单对表正是为堵这个漏口补上。 */
            if ("send_notification".equals(name)) {
                String ti = args.optString("title", "").trim();
                return "给主人发通知" + (ti.isEmpty() ? "" : "：" + ti);
            }
            if ("screen_capture".equals(name)) {
                String md = args.optString("mode", "auto").trim();
                if ("semi".equals(md)) return "截屏（半自动）";
                if ("live".equals(md)) return "实时看着屏幕（定帧）";
                return "截屏（全自动）";
            }
            if ("retrieve_old".equals(name)) {
                String q = args.optString("query", args.optString("q", "")).trim();
                return "翻旧记录" + (q.isEmpty() ? "" : "：" + q);
            }
            if ("write_file".equals(name)) return "写：" + args.optString("path", "");
            if ("delete_file".equals(name)) return "删：" + args.optString("path", "");
            if ("move_file".equals(name)) return "移动：" + args.optString("src", "");
            if ("make_dir".equals(name)) return "建文件夹：" + args.optString("path", "");
            if ("download_file".equals(name)) return "下载：" + args.optString("url", "");
            if ("send_file".equals(name)) return "发给主人：" + args.optString("path", "");
            if ("video_info".equals(name)) return "看视频信息：" + args.optString("path", "");
            if ("video_sheet".equals(name)) return "看视频图版：" + args.optString("path", "");
            if ("video_frame".equals(name)) return "看视频画面：" + args.optString("path", "") + " @" + args.optString("time", "") + "s";
            if ("video_probe".equals(name)) return "量视频时间轴：" + args.optString("path", "");
            if ("download_hls".equals(name)) return "下载视频流：" + args.optString("url", "");
            if ("get_time".equals(name)) return "看现在几点";
            if ("get_weather".equals(name)) {
                String wc = args.optString("city", "").trim();
                return "查天气：" + (wc.isEmpty() ? "按当前定位" : wc);
            }
            if ("get_location".equals(name)) return "看主人在哪";
            if ("generate_image".equals(name)) {
                String p = args.optString("prompt", "").trim();
                if (p.length() > 20) p = p.substring(0, 20) + "…";
                return "画图：" + p;
            }
            if ("devkit_status".equals(name)) return "看造包工具状态";
            if ("devkit_new_project".equals(name)) return "新建工程：" + args.optString("name", args.optString("project", ""));
            if ("devkit_build_apk".equals(name)) return "打 APK：" + args.optString("project", "");
            if ("devkit_install_apk".equals(name)) return "装 APK：" + args.optString("project", "");
            if ("devkit_export_project".equals(name)) return "导出工程：" + args.optString("project", "");
            if ("make_docx".equals(name)) return "做 Word 文档";
            if ("make_pdf".equals(name)) return "做 PDF";
            if ("make_pptx".equals(name)) return "做幻灯片";
            if ("make_xlsx".equals(name)) return "做表格";
            if ("use_skill".equals(name)) return "翻自己的本事：" + args.optString("name", "");
            if ("save_skill".equals(name)) {
                String nm = args.optString("name", "").trim();
                return "记下一套做法" + (nm.isEmpty() ? "" : "：" + nm);
            }
            if ("list_skills".equals(name)) return "看看自己会些什么";
            if ("forge_tool".equals(name)) {
                String nm = args.optString("name", "").trim();
                return "给自己造工具" + (nm.isEmpty() ? "" : "：" + nm);
            }
            if ("list_forged_tools".equals(name)) return "看看自己造过哪些工具";
            if ("drop_forged_tool".equals(name)) return "删掉自造工具：" + args.optString("name", "");
            if ("spawn_agents".equals(name)) {
                org.json.JSONArray list = args.optJSONArray("tasks");
                int n = list == null ? 0 : list.length();
                if (n <= 0) return "派子 Agent";
                if (n == 1) {
                    JSONObject one = list.optJSONObject(0);
                    String t = one == null ? "" : one.optString("task", "");
                    if (t.length() > 24) t = t.substring(0, 24) + "…";
                    return "派子 Agent：" + t;
                }
                return "派 " + n + " 个子 Agent 并行干活";
            }
        } catch (Exception ignored) {
        }
        /* 【2026-12-27】表外兜底绝不再把英文原名甩到界面上（见 toolCnName）。 */
        return toolCnName(name);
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