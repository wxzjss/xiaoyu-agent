package com.xiaoyu.agent.mobile.net;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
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
 *   · 【1.1.111 删】原每轮调用上限 MAX_CALLS=8 已随重复守卫一并拆除——主人判定
 *     「额度」式拦截不可靠，正常工作被拦成「操作额度用光」；单轮不限调用数（串行执行照常）。
 *   · 工具结果截断到 {@link #TOOL_RESULT_LIMIT} 字 —— 一次 fetch 回来六千字，
 *     四五个堆进去，上下文立刻爆掉。
 *
 * 这个类不碰界面：正文怎么画由调用方在 {@link Progress} 里决定，
 * 工具执行到哪了由 {@link Listener#onTool} 通知（界面上画一行「正在搜：…」）。
 */
public final class ToolLoop {

    /**
     * 【2026-12-31 加·工作线程栈加大】主人真机实测：子 Agent 稳定报
     * StackOverflowError（ART 默认线程栈 ~1MB，被深调用链耗尽——OkHttp+JSON+工具循环
     * 叠起来很深）。子 Agent 线程与主轮线程一律用这个栈大小创建（虚拟预留，按需提交）。
     */
    public static final long WORK_STACK_BYTES = 32L * 1024L * 1024L;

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
    /* 【1.1.111 删·单轮调用额度 MAX_CALLS】原单轮最多 8 个、超额只回说明——主人判定
     * 「额度」式拦截不可靠（正常工作被拦成「操作额度用光」），双端整道拆除。 */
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

    /* ───────── 【1.1.111 删·重复守卫三规则 + 单轮调用额度】 ─────────
     * 主人原话：正常工作被 repeat-guard 三规则连环拦单次、转述成「操作额度用光」；
     * 判空转的标准不可靠，双端整道拆除：rgCheckBefore/rgNoteResult/参数归一/指纹/
     * Dice 全删，单轮 MAX_CALLS=8 上限一并删（不限轮 MAX_ROUNDS=0 照旧）。
     * 只留：① 只读催动手（READ_ONLY_NUDGE_ROUNDS=5，只提醒不拦工具、不停轮）；
     *      ② 写类工具集合 WRITE_TOOLS（催动手「有没有真进展」的判据，写类真成功才清零）。 */
    /** 写类工具：真跑完一笔且非失败 = 真进展（催动手清零判据；download/web 抓取是"拿数据"不算） */
    private static final java.util.Set<String> WRITE_TOOLS = new java.util.HashSet<>(java.util.Arrays.asList(
            "write_file", "delete_file", "move_file", "make_dir", "send_file",
            "make_pdf", "make_docx", "make_pptx", "make_xlsx",
            "run_command", "generate_image", "save_skill",
            "forge_tool", "drop_forged_tool",
            "devkit_new_project", "devkit_build_apk", "devkit_install_apk", "devkit_export_project",
            "send_notification"));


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
            String text;
            try {
                text = askOnce(round == 0, toolCalls, thought);
            } catch (StreamDroppedException drop) {
                /* 【#776·断流续写（对齐桌面 agent.mjs:2683 起）】
                 * 半截绝不丢：先把已收到的半截落进 messages，再追加一句一次性续写指令
                 * 让模型接着往下写；只有主人取消才停（取消在循环顶判）。
                 * 一个字节都没收到（noBytes）= 从没开始说话，续多少次都一样——
                 * 不进续写，按原异常往上抛（上层按连接错误收尾，气泡有错误说明可重试）。 */
                if (drop.noBytes || cancel.cancelled()) throw drop;
                String partial = drop.partialText == null ? "" : drop.partialText;
                if (!partial.trim().isEmpty()) {
                    messages.put(new JSONObject().put("role", "assistant").put("content", partial));
                }
                messages.put(new JSONObject().put("role", "user")
                        .put("content", "（上一个回复在中途断了，上面那句是已经写出的半截。不要重复已经写过的内容，从断开的地方接着往下写完。）"));
                /* 半截 tool_calls：桌面口径是交出去让 agent 逐条试解析。手机这边参数可能半截、
                 * 执行了会误事——不执行，只把「调用被掐断」记进历史让模型知情（正文半截已在上面保留）。 */
                if (drop.partialCalls != null && drop.partialCalls.length() > 0) {
                    messages.put(new JSONObject().put("role", "assistant")
                            .put("content", "（刚才的工具调用在参数写完前被断流掐断了，这次不执行那几个工具，请重新发出需要的调用。）"));
                }
                text = askOnce(round == 0, toolCalls, thought);
            }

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
            /* 【1.1.111 改·不再按正文字数判进展】旧判据「正文 >18 字」让开场白都算进展、催动手被绕过。
             * 进展只认一件事：这一圈有没有写类工具真成功（圈内累积 progressed）。 */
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

                executed++;

                if (listener != null) listener.onTool(name, summarize(name, rawArgs));
                String result = execute(name, rawArgs);
                /* 【1.1.111】写类真成功 = 真进展（催动手清零判据；原 rgNoteResult 记账口已随三规则拆除）。 */
                if (WRITE_TOOLS.contains(name) && !rgIsFailure(result)) progressed = true;
                /* 【1.1.97】看图工具的图数据：进模型上下文要转多模态数组（见 IMG_RESULT_PREFIX），
                 * 给界面只给人话预览——base64 几十万字画进灰字行会卡死列表。 */
                Object toolContent = imageToolContent(result);
                String shownResult = toolContent == null ? result
                        : "（图已附在下面给模型看，文件：" + imageToolPath(result) + "）";
                /* 【1.1.24 改】给界面带原始参数 + 结果（灰字点开能看内容；图结果只给预览口径） */
                if (listener != null) listener.onToolDetail(name, summarize(name, rawArgs), rawArgs, shownResult);

                /* 【工具后上下文实况·主人要求每次工具调用都知道】
                 * 本条工具结果末尾挂一行程序尾巴（不新加消息）：当前占用 / 模型窗口。
                 * 优先用上次请求已回来的真数 prompt_tokens；没有就用本地估算并明写「估」。
                 * 算的时候本条 toolMsg 还没入 messages，先按现有历史算，再一次性拼上这条结果，
                 * 误差只是一条固定开销，不影响判断。图片数组只往里加 text 段，不动图片段。 */
                String ctxTail = "";
                try {
                    int win = com.xiaoyu.agent.mobile.ContextMeter.windowOf(model);
                    if (win > 0) {
                        int used;
                        boolean real;
                        if (lastPromptTokens > 0) {
                            used = lastPromptTokens;
                            real = true;
                        } else {
                            used = com.xiaoyu.agent.mobile.ContextMeter.estimateTokens(messages);
                            real = false;
                        }
                        if (used > 0) {
                            boolean known = com.xiaoyu.agent.mobile.ContextMeter.windowKnown(model);
                            int pct = (int) Math.round(used * 100.0 / win);
                            /* 【#802·电量段】组装点在建 ToolLoop 前用 ContextMeter.setLiveBattery
                             * 填了现算电量（ThreadLocal，按线程隔离）；这里读出来拼同一行尾巴。
                             * 没填到（-1）标「电量未知」，绝不编数。 */
                            String batSeg;
                            try {
                                batSeg = com.xiaoyu.agent.mobile.ContextMeter.batterySeg(
                                        com.xiaoyu.agent.mobile.ContextMeter.liveBatteryPctForTail(),
                                        com.xiaoyu.agent.mobile.ContextMeter.liveBatteryKindForTail());
                            } catch (Exception ignored) {
                                batSeg = "电量未知";
                            }
                            ctxTail = "\n\n〔程序实况·工具后〕当前上下文约 "
                                    + com.xiaoyu.agent.mobile.ContextMeter.thousands(used) + " token"
                                    + (real ? "（真数：上次网关回执）" : "（本地估算）")
                                    + " / 模型窗口 " + com.xiaoyu.agent.mobile.ContextMeter.thousands(win) + " token"
                                    + (known ? "（官方标注）" : "（认不出，按兜底估，不是真值）")
                                    + "，已用约 " + pct + "%。 " + batSeg + "。";
                        }
                    }
                } catch (Exception ignored) {
                    ctxTail = "";
                }
                Object finalContent;
                if (toolContent == null) {
                    finalContent = result + ctxTail;
                } else if (toolContent instanceof JSONArray) {
                    try {
                        ((JSONArray) toolContent).put(new JSONObject().put("type", "text").put("text", ctxTail));
                    } catch (Exception ignored) {
                    }
                    finalContent = toolContent;
                } else {
                    finalContent = String.valueOf(toolContent) + ctxTail;
                }
                JSONObject toolMsg = new JSONObject()
                        .put("role", "tool")
                        .put("tool_call_id", id)
                        .put("content", finalContent);
                messages.put(toolMsg);
                lastToolMsg = toolMsg;
            }
            if (listener != null) listener.onRoundDone(round);

            /* 【1.1.47 删·空转自动停】以前这里按「连续 20 圈且 10 分钟没进展」返回一段
             * 「判断是空转，自动停在这儿了」——主人实测在干活也被误刹，整道闸删掉。
             * 这里只保留只读催动手的计数清零。 */
            /* 【1.1.111】进展在圈内累积：写类工具真跑成功（WRITE_TOOLS 且非失败）即算。
             * 只驱动只读催动手的清零/累加，不新增任何自动停闸（1.1.47 删旧闸的默认）。 */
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

    /**
     * 按当前协议拼请求体（内部 Chat 形态 → 目标协议）。
     * chat 缺省与原样逐字一致（含 stream_options）；responses 无 stream_options 且
     * 结构体无 temperature（带上会被硬拒，extraBody 里的同名字段在此跳过——与桌面端
     * buildProtoBody 同口径）；messages 必填 max_tokens、system 走顶层字段。
     * extraBody 的思考档位字段原样带上（仍由调用方算好，不在这里重判）。
     */
    private JSONObject buildBody(String proto) throws Exception {
        String p = ApiProtocol.norm(proto);
        JSONObject body;
        if (ApiProtocol.RESPONSES.equals(p)) {
            body = new JSONObject().put("model", model)
                    .put("input", ApiProtocol.toResponsesInput(messages))
                    .put("stream", true);
            if (enableTools) body.put("tools", ApiProtocol.toResponsesTools(allTools()));
        } else if (ApiProtocol.MESSAGES.equals(p)) {
            JSONObject mp = ApiProtocol.toMessagesPayload(messages);
            body = new JSONObject().put("model", model)
                    .put("messages", mp.optJSONArray("messages"))
                    .put("stream", true)
                    .put("max_tokens", 32768);
            if (mp.has("system")) body.put("system", mp.optString("system", ""));
            if (enableTools) body.put("tools", ApiProtocol.toMessagesTools(allTools()));
        } else {
            body = new JSONObject()
                    .put("model", model)
                    .put("messages", messages)
                    .put("stream", true)
                    .put("stream_options", new JSONObject().put("include_usage", true));
            if (enableTools) body.put("tools", allTools());
        }
        if (extraBody != null) {
            java.util.Iterator<String> keys = extraBody.keys();
            while (keys.hasNext()) {
                String k = keys.next();
                if (ApiProtocol.RESPONSES.equals(p) && "temperature".equals(k)) continue;
                if (ApiProtocol.MESSAGES.equals(p) && ("messages".equals(k) || "input".equals(k))) continue;
                body.put(k, extraBody.get(k));
            }
        }
        return body;
    }

    /**
     * 一次请求（带请求级重试 + 首字前协议切换，与桌面端 llm.mjs 同口径）：
     * 连带工具定义发出去，解析 SSE，把工具调用攒进 outCalls。
     *
     * 重试账：连接错误与 429/5xx 走指数退避最多 {@link ApiProtocol#NET_RETRY_MAX} 次
     * （429 带 Retry-After 就听它的、封顶 2 分钟），与切换共用同一本账——
     * 切换只许一次、不另叠无限循环。已吐字后的断流由 {@link StreamDroppedException}
     * 交给 run() 的续写循环，绝不在这里切换协议（防重复正文）。
     */
    private String askOnce(boolean firstRound, JSONArray outCalls, StringBuilder outThought) throws Exception {
        /* 熔断降级：本进程内主协议已连续失败到线、且配了备用 → 直接从备用协议起步 */
        String proto = protocol;
        if (fallbackProtocol != null && !fallbackProtocol.isEmpty()
                && !fallbackProtocol.equals(proto)
                && ApiProtocol.degraded(breakerId(), proto)) {
            proto = fallbackProtocol;
        }
        boolean switched = false;
        int retried = 0;
        for (int attempt = 0; attempt <= ApiProtocol.NET_RETRY_MAX + 1; attempt++) {
            if (cancel.cancelled()) throw new CancelledException();
            JSONObject body = buildBody(proto);
            HttpURLConnection c = null;
            try {
                c = (HttpURLConnection) new URL(ApiProtocol.endpoint(proto, url)).openConnection();
                connection = c;
                c.setRequestMethod("POST");
                c.setConnectTimeout(20000);
                c.setReadTimeout(180000);
                c.setInstanceFollowRedirects(false);
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
                if (ApiProtocol.MESSAGES.equals(proto)) {
                    c.setRequestProperty("x-api-key", key);
                    c.setRequestProperty("anthropic-version", "2023-06-01");
                } else {
                    c.setRequestProperty("Authorization", "Bearer " + key);
                }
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
                    long raMs = -1;
                    try {
                        String ra = c.getHeaderField("Retry-After");
                        if (ra != null) {
                            long sec = Long.parseLong(ra.trim());
                            if (sec > 0 && sec <= 120) raMs = sec * 1000L;
                        }
                    } catch (Exception ignored) { }
                    throw new HttpStatusException(code, brief, raMs);
                }
                String text = readStream(c.getInputStream(), outCalls, outThought, proto);
                ApiProtocol.noteOk(breakerId(), proto);
                return text;
            } catch (CancelledException | StreamDroppedException e) {
                /* 【#815】读流时 progress 为 null 已在交付点守卫（非流式整包 / 流式各一处），
                 * 子路传 null 不再 NPE 掐断整轮。 */
                /* 取消照抛；断流（已吐字或首字前两种形态都在 readStream 里分流）：
                 * 首字前且未吐字的由 readStream 转成 HttpStatusException(0) 走切换分支，
                 * 到这里的一律是真断流——交给 run() 续写循环，绝不切协议。 */
                throw e;
            } catch (HttpStatusException hs) {
                /* 首字前失败：先看备用协议（只许切一次），切了就换口径重发；没切通才落重试账。 */
                if (!switched && fallbackProtocol != null && !fallbackProtocol.isEmpty()
                        && !fallbackProtocol.equals(proto)
                        && ApiProtocol.shouldSwitch(0, hs.status, false, false)) {
                    int streak = ApiProtocol.noteFail(breakerId(), proto);
                    String from = proto;
                    proto = fallbackProtocol;
                    switched = true;
                    android.util.Log.w("ToolLoop", "协议切换：" + from + " 首字前 HTTP " + hs.status
                            + " → 备用 " + proto + "（熔断计数 " + streak + "/" + ApiProtocol.FAIL_DEGRADE_AT + "）");
                    continue;
                }
                if (hs.status == 0) {
                    /* readStream 首字前 premature close 转过来的 0 状态：语义同断流未吐字，
                     * 走 shouldSwitch 的 prematureClose 分支在上面已经判过；到这里说明
                     * 没配备用或已切过——包装成 StreamDropped 交 run()（noBytes=true 不续写）。 */
                    throw new StreamDroppedException("", true, new JSONArray(), hs);
                }
                if (ApiProtocol.isRetryableStatus(hs.status) && retried < ApiProtocol.NET_RETRY_MAX) {
                    retried++;
                    long waitMs = hs.retryAfterMs > 0 ? hs.retryAfterMs : ApiProtocol.retryBackoffMs(retried - 1);
                    android.util.Log.w("ToolLoop", "HTTP " + hs.status + "，重试等待后第 " + retried + " 次");
                    Thread.sleep(waitMs);
                    continue;
                }
                throw new Exception(hs.getMessage());
            } catch (IOException ioe) {
                if (cancel.cancelled()) throw new CancelledException();
                /* 连接期失败 = 首字前失败：先试切备用协议，再落连接重试账。 */
                if (!switched && fallbackProtocol != null && !fallbackProtocol.isEmpty()
                        && !fallbackProtocol.equals(proto)
                        && ApiProtocol.shouldSwitch(0, 0, true, false)) {
                    int streak = ApiProtocol.noteFail(breakerId(), proto);
                    String from = proto;
                    proto = fallbackProtocol;
                    switched = true;
                    android.util.Log.w("ToolLoop", "协议切换：" + from + " 连不上 → 备用 " + proto
                            + "（熔断计数 " + streak + "/" + ApiProtocol.FAIL_DEGRADE_AT + "）：" + ioe.getMessage());
                    continue;
                }
                if (retried < ApiProtocol.NET_RETRY_MAX && isRetryableConnectError(ioe)) {
                    retried++;
                    Thread.sleep(ApiProtocol.retryBackoffMs(retried - 1));
                    continue;
                }
                throw ioe;
            } finally {
                try {
                    if (c != null) c.disconnect();
                } catch (Exception ignored) {
                }
                connection = null;
            }
        }
        throw new Exception("请求重试次数用尽");
    }

    /** 连接错误是否值得重试（与桌面 isRetryableConnectError 同口径：网络层错误类）。 */
    private static boolean isRetryableConnectError(IOException e) {
        if (e == null) return false;
        if (e instanceof java.net.SocketTimeoutException || e instanceof java.net.ConnectException
                || e instanceof java.net.UnknownHostException || e instanceof java.net.SocketException) return true;
        String m = String.valueOf(e.getMessage());
        return m.contains("timed out") || m.contains("failed to connect")
                || m.contains("Unable to resolve host") || m.contains("Connection reset");
    }

    /**
     * 读流并解析（chat 原路径不变；responses/messages 先过 {@link ApiProtocol.StreamNorm}
     * 归一成 Chat delta 形状再走同一套交付管线）。
     *
     * 【#776】sawFinish 判定：没见过正规收尾（[DONE] / finish_reason / 对应协议的
     * completed/message_stop）就关流 = 静默断流——不再把半截当完整收工：
     *   · 一个字都没吐（content 与 calls 都空）→ HttpStatusException(0) 交 askOnce
     *     的切换分支（首字前 premature close，与桌面端 trySwitchProtocol 同口径）；
     *   · 已经吐过字 → {@link StreamDroppedException} 带半截正文交 run() 续写循环
     *     （半截 tool_calls 一并带走，但 run() 不执行半截调用，只把「被打断」记进历史）。
     * 读到一半抛 IOException 同理分流（socket 读错时 EOF 还没到）。
     */
    private String readStream(InputStream in, JSONArray outCalls, StringBuilder outThought, String proto) throws Exception {
        BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8));
        StringBuilder content = new StringBuilder();
        StringBuilder data = new StringBuilder();
        boolean sawFinish = false;
        boolean isChat = ApiProtocol.CHAT.equals(ApiProtocol.norm(proto));
        ApiProtocol.StreamNorm norm = isChat ? null : new ApiProtocol.StreamNorm(proto);

        /* 工具调用的参数是**分片**来的：第一片带 id/name，后面几十片只有 arguments 片段。
         * 所以按 index 攒起来，等 finish_reason 到了再拼成完整 JSON。 */
        java.util.TreeMap<Integer, JSONObject> calls = new java.util.TreeMap<>();

        String line;
        try {
            line = reader.readLine();
        } catch (IOException ioe) {
            if (cancel.cancelled()) throw new CancelledException();
            throw prematureDrop("", calls, ioe);
        }
        if (line != null && line.startsWith("\uFEFF")) line = line.substring(1);
        if (line != null && line.trim().startsWith("{")) {
            /* 不支持 stream 的网关会把整个 JSON 一次吐回来 —— 走非流式那条路 */
            StringBuilder json = new StringBuilder(line);
            try {
                while ((line = reader.readLine()) != null) json.append('\n').append(line);
            } catch (IOException ioe) {
                if (cancel.cancelled()) throw new CancelledException();
                throw prematureDrop("", calls, ioe);
            }
            JSONObject whole = new JSONObject(json.toString());
            /* 非流式整包：responses/messages 先归一成 Chat 形状再走下面同一段 */
            if (!isChat) whole = ApiProtocol.normalizeWholeNonStream(whole, proto);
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
                /* 【#815】progress 可为 null（子 Agent 老路传 null 只读末正文）；空守卫防该路 NPE 掐断整轮。
                 * 主路传的 progress 非 null，行为不变。 */
                if (!text.isEmpty() && progress != null) progress.onText(text);
                return text;
            }
            return "";
        }

        try {
            while (line != null) {
                if (cancel.cancelled()) throw new CancelledException();
                if (line.isEmpty()) {
                    if (data.length() > 0) {
                        String raw = data.toString().trim();
                        data.setLength(0);
                        if ("[DONE]".equals(raw)) { sawFinish = true; break; }
                        JSONObject event = new JSONObject(raw);
                        /* responses/messages：先归一成 Chat delta 形状（null = 本帧无可交付内容） */
                        if (norm != null) {
                            event = norm.feed(event);
                            if (norm.sawFinish()) sawFinish = true;
                            if (event == null) { /* 本帧无交付，继续读 */ }
                        }
                        if (event != null) {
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
                                    /* 【#815】progress 可为 null 时只攒 content 不抛（见非流式整包处同段注释） */
                                    if (progress != null) progress.onText(content);
                                }

                                JSONArray tc = delta == null ? null : delta.optJSONArray("tool_calls");
                                if (tc != null) collectCalls(tc, calls);

                                if (!textOf(choice, "finish_reason").isEmpty()) { sawFinish = true; break; }
                            }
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
        } catch (IOException ioe) {
            if (cancel.cancelled()) throw new CancelledException();
            throw prematureDrop(content.toString(), calls, ioe);
        }

        if (!sawFinish) {
            /* 静默断流（网关没发收尾就关了流）：半截绝不当完整收工（#776-A）。
             * 已吐字 → StreamDropped 交 run() 续写；一个字都没来 → 0 状态交切换分支。 */
            throw prematureDrop(content.toString(), calls, null);
        }

        /* 把分片拼回完整的 tool_calls：出门前统一 normalizeCall 归一
         * （JSON null / 字面 "null" 污染在这一关清掉，修不好丢弃——1.1.71）。 */
        for (JSONObject call : calls.values()) {
            if (normalizeCall(call)) outCalls.put(call);
        }
        return content.toString();
    }

    /**
     * 静默断流/读错的分流（与桌面端流收尾同口径）：
     * 已吐字（正文或工具分片非空）→ {@link StreamDroppedException}（带半截，交 run() 续写）；
     * 一个字都没来 → HttpStatusException(0)，由 askOnce 按「首字前 premature close」判切换。
     */
    private Exception prematureDrop(String partialText, java.util.TreeMap<Integer, JSONObject> calls, Throwable cause) throws Exception {
        JSONArray partialCalls = new JSONArray();
        for (JSONObject call : calls.values()) {
            /* 半截调用照常归一带走（run() 只记「被打断」、不执行——参数可能半截） */
            JSONObject copy = new JSONObject(call.toString());
            if (normalizeCall(copy)) partialCalls.put(copy);
        }
        boolean emitted = (partialText != null && !partialText.isEmpty()) || partialCalls.length() > 0;
        if (!emitted) {
            return new HttpStatusException(0,
                    "上游首字前断流" + (cause != null && cause.getMessage() != null ? "（" + cause.getMessage() + "）" : ""), -1);
        }
        return new StreamDroppedException(partialText, false, partialCalls, cause instanceof Exception ? (Exception) cause : null);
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

    /**
     * 【#775/#776·断流】流被上游掐断（premature close / socket 读错）时抛这个。
     * 与桌面端 streamDropped 同口径：partialText 是已收到的半截正文（绝不丢），
     * noBytes=true 表示一个字节都没收到（从没开始，不是断在半路）——
     * run() 的续写循环据此决定「接着往下写一次」还是按连接错误处理；
     * partialCalls 是同一轮已经攒齐的工具调用（可能半截，照桌面口径带截断标记交出）。
     */
    public static final class StreamDroppedException extends Exception {
        public final String partialText;
        public final boolean noBytes;
        public final JSONArray partialCalls;

        StreamDroppedException(String partialText, boolean noBytes, JSONArray partialCalls, Throwable cause) {
            super("流被中途掐断" + (cause != null && cause.getMessage() != null ? "（" + cause.getMessage() + "）" : ""), cause);
            this.partialText = partialText == null ? "" : partialText;
            this.noBytes = noBytes;
            this.partialCalls = partialCalls == null ? new JSONArray() : partialCalls;
        }
    }

    /** 【#775】HTTP 层失败（带状态码）：供 askOnce 的请求级重试与协议切换判状态用。 */
    private static final class HttpStatusException extends Exception {
        final int status;
        final long retryAfterMs;

        HttpStatusException(int status, String body, long retryAfterMs) {
            super("HTTP " + status + (body == null || body.isEmpty() ? "" : "：" + body.trim()));
            this.status = status;
            this.retryAfterMs = retryAfterMs;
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

    /* ─────────────── 【#775】协议（与桌面端同口径：缺省 chat、备用协议可空） ─────────────── */

    private String protocol = ApiProtocol.CHAT;
    private String fallbackProtocol = "";

    /** 这条模型用哪套 API 协议说话（chat/responses/messages，认不出落 chat）。 */
    public ToolLoop protocol(String value) {
        this.protocol = ApiProtocol.norm(value);
        return this;
    }

    /** 首字前失败时自动切到的备用协议（空 = 不切换，按原样报错）。 */
    public ToolLoop fallbackProtocol(String value) {
        this.fallbackProtocol = ApiProtocol.normFallback(value);
        return this;
    }

    public String protocol() { return protocol; }
    public String fallbackProtocol() { return fallbackProtocol; }

    /** 熔断账的键：优先模型配置 id（调用方给了就准），没有回落 url+model。 */
    private String breakerId() {
        return (modelId == null || modelId.isEmpty()) ? (url + "|" + model) : modelId;
    }

    private String modelId = "";

    /** 模型的配置 id（熔断按条目记，不按模型名猜；不给也行，回落 url+model）。 */
    public ToolLoop modelId(String value) {
        this.modelId = value == null ? "" : value;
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