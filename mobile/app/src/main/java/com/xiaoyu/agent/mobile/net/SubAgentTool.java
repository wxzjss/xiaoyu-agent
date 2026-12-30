package com.xiaoyu.agent.mobile.net;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 【2026-11-23 新·手机版派子 Agent】
 *
 * 主人上一轮的要求：「大批量读写要能派子 Agent」。
 *
 * 电脑版那套（src/subagent.mjs）的核心是：主 Agent 把一件事整包丢给子 Agent，
 * 子 Agent 有**自己的**上下文，跑完只把结论交回来 —— 中间翻的那十几个文件、
 * 失败那三次重试，全都不进主 Agent 的上下文。这才是它值钱的地方，
 * 不是"能并行"，而是"能隔离"。
 *
 * 手机上照这个思路做，但把边界收紧：
 *   · 子 Agent 拿到的是**同一套工具**（文件、联网、浏览器），没有额外权限；
 *   · 最多 {@link #MAX_PARALLEL} 个同时跑 —— 手机 CPU 和内存都不是桌面，
 *     四个线程一起爬网页会互相拖死，反而不如一个一个来；
 *   · 每个子 Agent 有自己的轮数上限（{@link ToolLoop#MAX_ROUNDS} 那套照样生效）；
 *   · 子 Agent 的正文**不流到界面**，只在完成时给一行摘要 ——
 *     界面上的气泡是"主人跟小鱼"的对话，不该被子 Agent 的碎碎念灌满。
 *
 * 为什么用 Thread 而不是 ExecutorService：这个类一次只服务一轮对话，
 * 并发数固定、生命周期跟随调用方（run() 里 join 完就结束）。
 * 引一个全局线程池反而要管「上一个会话的池子还没关」这类问题。
 */
public final class SubAgentTool {

    /** 一次最多开几个子 Agent。再多就是抢资源，快不了。 */
    public static final int MAX_PARALLEL = 3;
    /** 单个子 Agent 的正文回传上限 —— 子 Agent 容易写长篇，主上下文吃不下。 */
    private static final int RESULT_LIMIT = 3000;
    /** 子 Agent 最多跑多久（毫秒）。超时就掐掉，别让一次点击变成几分钟无响应。 */
    private static final long TIMEOUT_MS = 180_000;

    private final String url;
    private final String key;
    private final String model;
    private final ToolRegistry registry;
    private final JSONObject extraBody;

    /* 【#775】协议/备用协议/熔断键：子 Agent 跟主对话同一套（缺省 chat、无备用） */
    private String protocol = "";
    private String fallbackProtocol = "";
    private String modelId = "";

    /** 本轮用的协议（认不出落 chat）；在 asTool() 前链上。 */
    public SubAgentTool protocol(String value) {
        this.protocol = ApiProtocol.norm(value);
        return this;
    }

    /** 首字前失败的备用协议（空 = 不切换）。 */
    public SubAgentTool fallbackProtocol(String value) {
        this.fallbackProtocol = ApiProtocol.normFallback(value);
        return this;
    }

    /** 熔断账键（不给回落 url+model，与 ToolLoop 同口径）。 */
    public SubAgentTool modelId(String value) {
        this.modelId = value == null ? "" : value;
        return this;
    }

    public SubAgentTool(String url, String key, String model,
                        ToolRegistry registry, JSONObject extraBody) {
        this.url = url;
        this.key = key;
        this.model = model;
        this.registry = registry;
        this.extraBody = extraBody;
    }

    /** 建注册表用的 Tool 包装。 */
    public ToolRegistry.Tool asTool() {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "spawn_agents";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define(
                        "spawn_agents",
                        "派出若干个子 Agent 并行干活。适合：批量读/写很多文件、同时查好几件事、"
                                + "需要翻很多页才能得出结论的调研。每个子 Agent 有自己的上下文，"
                                + "只把结论交回来 —— 中间过程不会占用你自己的上下文。"
                                + "任务之间必须互相独立；有先后依赖的请分两次调用。",
                        ToolRegistry.props(
                                "tasks", ToolRegistry.arr(
                                        "任务列表，每个元素是 {name, task}。"
                                                + "name 给这个子 Agent 起个短名字，"
                                                + "task 写清要它干什么、交付什么",
                                        ToolRegistry.obj("一个子任务", ToolRegistry.props(
                                                "name", ToolRegistry.str("短名字，用来在结果里区分"),
                                                "task", ToolRegistry.str("要它干什么、交付什么")
                                        ), "name", "task"))
                        ),
                        "tasks");
            }

            @Override
            public String run(JSONObject args) {
                JSONArray tasks = args.optJSONArray("tasks");
                if (tasks == null || tasks.length() == 0) return "失败：没有给任务";
                List<Job> jobs = new ArrayList<>();
                for (int i = 0; i < tasks.length() && i < MAX_PARALLEL * 2; i++) {
                    JSONObject t = tasks.optJSONObject(i);
                    if (t == null) continue;
                    String task = t.optString("task", "").trim();
                    if (task.isEmpty()) continue;
                    String nm = t.optString("name", "").trim();
                    jobs.add(new Job(nm.isEmpty() ? ("子Agent" + (i + 1)) : nm, task));
                }
                if (jobs.isEmpty()) return "失败：任务内容都是空的";
                if (jobs.size() > MAX_PARALLEL) {
                    /* 超出的不丢，串成第二批 —— 直接丢掉会让模型以为全跑了。
                     * 这里明确告诉它「分两批」，它下一轮就知道该怎么安排。 */
                    while (jobs.size() > MAX_PARALLEL) {
                        Job dropped = jobs.remove(jobs.size() - 1);
                        dropped.skipped = true;
                    }
                }
                return runJobs(jobs);
            }
        };
    }

    private static final class Job {
        final String name;
        final String task;
        boolean skipped;
        String result = "";
        String error = "";

        Job(String name, String task) {
            this.name = name;
            this.task = task;
        }
    }

    /**
     * 并发跑，然后按顺序拼成一份报告。
     *
     * 顺序很重要：模型是按它给的 tasks 顺序理解的，结果乱序会读错。
     * 所以线程各跑各的，最后按 jobs 原顺序拼，不按完成先后。
     */
    private String runJobs(List<Job> jobs) {
        List<Thread> threads = new ArrayList<>();
        long deadline = System.currentTimeMillis() + TIMEOUT_MS;

        for (Job job : jobs) {
            if (job.skipped) continue;
            Thread t = new Thread(() -> {
                try {
                    job.result = runOne(job, deadline);
                } catch (Throwable e) {
                    job.error = brief(e);
                }
            }, "xiaoyu-sub-" + job.name);
            t.setDaemon(true);
            threads.add(t);
            t.start();
        }
        for (Thread t : threads) {
            try {
                long left = deadline - System.currentTimeMillis();
                if (left > 0) t.join(left);
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
        }

        StringBuilder out = new StringBuilder();
        out.append("子 Agent 结果（共 ").append(jobs.size()).append(" 个）：\n");
        for (Job job : jobs) {
            out.append("\n──────── ").append(job.name).append(" ────────\n");
            if (job.skipped) {
                out.append("（这一批满了，没跑。需要的话再单独派一次）\n");
            } else if (!job.error.isEmpty()) {
                out.append("失败：").append(job.error).append('\n');
            } else if (job.result == null || job.result.trim().isEmpty()) {
                out.append("（它没交出内容）\n");
            } else {
                String r = job.result.trim();
                if (r.length() > RESULT_LIMIT) {
                    r = r.substring(0, RESULT_LIMIT) + "\n…（后面还有 "
                            + (r.length() - RESULT_LIMIT) + " 字，被截断了）";
                }
                out.append(r).append('\n');
            }
        }
        return out.toString();
    }

    /** 单独跑一个子 Agent：给它一套自己的 messages，跑完只取最后那段正文。 */
    private String runOne(Job job, long deadline) throws Exception {
        JSONArray msgs = new JSONArray();
        msgs.put(new JSONObject().put("role", "system").put("content", systemPrompt(job)));
        msgs.put(new JSONObject().put("role", "user").put("content", job.task));

        /**
         * 子 Agent 的界面回调全部空实现 —— 这是「隔离」的关键一步。
         * 不给 progress、不给 listener，它的流式正文就没地方流，
         * 自然也不会串到主对话的气泡里。
         */
        ToolLoop loop = new ToolLoop(url, key, msgs, registry != null, () -> {
            /* 只有超时算取消；主对话点「停止」不该连带掐掉子 Agent ——
             * 那些活儿可能已经快干完了，而且结果下次还能复用（文件已经写了）。 */
            return System.currentTimeMillis() > deadline;
        }, null, null, null,
                /* 【关键】去掉 spawn_agents 自己 —— 子 Agent 不许再派子 Agent，
                 * 否则递归下去没人拦（理由见 ToolRegistry.without 的注释）。 */
                registry == null ? null : registry.without("spawn_agents"),
                extraBody);
        /* 【#802·电量现算】子路跑在子线程，ToolLoop 的 ThreadLocal 读不到主路那格；
         * 在这条子线程上把组装点链进来的电量填回 ThreadLocal，工具尾巴才读得到。 */
        try { com.xiaoyu.agent.mobile.ContextMeter.setLiveBattery(this.batteryNowArr); } catch (Exception ignored) {}
        /* 模型名走 builder —— ToolLoop 里 model 是独立字段，不在构造参数里 */
        if (model != null && !model.isEmpty()) loop.model(model);
        /* 【#775】协议、备用协议、熔断键跟主对话同一套 */
        loop.protocol(protocol).fallbackProtocol(fallbackProtocol).modelId(modelId);

        String text = loop.run();
        if (text == null) return "";
        return text;
    }

    /**
     * 【1.1.31 加·主人：手机版思考链怎么还是英文？要像电脑版一样】
     *
     * 跟主对话（LocalChatActivity.REASONING_LANGUAGE_RULE）逐字同一段：
     * 子 Agent 也是同一个模型，不写这条它照样用英文想。放这里而不是跨包
     * 去引界面类，是因为 net 层不该依赖 Activity。
     */
    private static final String REASONING_LANGUAGE_RULE =
            "【思考语言】思考过程（reasoning / thinking）必须全部用中文写，不许出现英文段落。\n"
            + "推理步骤、自问自答、中间判断、删改计划，一律中文。\n"
            + "最终回答也用中文。\n"
            + "例外：代码、命令行、路径、变量名、报错原文、专有名词照原样，不要翻译也不要音译。";

    /**
     * 【1.1.33 加·只读不干活】跟主对话（LocalChatActivity.WORK_PACE_RULE）逐字同一段：
     * 子 Agent 干起活来同样会陷进「一直读文件、不动手」的循环，规则一起带上。
     */
    private static final String WORK_PACE_RULE =
            "【干活的速度】\n"
            + "当你掌握的信息足以做出一个有依据的修改时，立即停止只读文件的行为，必须立刻进入执行阶段；不要为了追求完美信息而继续调查。"
            + "同时主人限制了你每轮任务的时间，你所剩时间非常宝贵，所以你必须以最快速度做完每轮的任务，中途发现其他问题不要深究更不要去修，先记着，等做完再一起告知主人就行。"
            + "【边界·别理解错】\"不要深究\"指的是**别跑去修跟当前任务无关的毛病**，不是禁止你停下来 **重新评估方案**。"
            + "当前这条路走不通时，判断「该换一条路」不属于深究，属于正事 —— 该换就换，别因为怕被认为在深究而硬撑。";

    /**
     * 子 Agent 的人设。
     *
     * 跟主对话**故意不一样**：它不需要小鱼的语气，需要的是「干活利索、只交结论」。
     * 让它也卖萌的话，交回来的东西全是颜文字，主 Agent 还得再读一遍废话。
     */
    /* 【#797·子路轮首实况】手机主路每轮有 ContextMeter.liveBlock（LocalChatActivity 组装点现算），
     * 子路原来只靠共用的 ToolLoop 工具尾巴 —— 第一圈发出前模型看不到任何数字。
     * 这里在拼子路自己的 system（msgs[0]）时现算一行挂在尾巴：优先本趟上次回执真数
     * （ToolLoop.lastPromptTokens，此刻子路还没发过请求一般为 0 → 走本地估算并明写），
     * 模型窗口 ContextMeter.windowOf(model)：认得出标「官方标注」，认不出标兜底估不是真值。
     * 量不出/=_=0 跳过，绝不打断干活；不新加消息（只拼进既有 systemPrompt）。 */
    /* 【#802·电量现算】子路没有 Android Context（构造点只传 url/key/model），
     * 自己拿不到粘性广播。改由组装点（LocalChatActivity 建 SubAgentTool 时）
     * 把当刻读到的电量经 batteryNow(int[],int) 链进来；没链到 = 未知，标「电量未知」。 */
    private int[] batteryNowArr;

    /** 组装点在构造后链入现算电量 {pct,kind}（null=未知）。链式返回 this。 */
    public SubAgentTool batteryNow(int[] b) {
        this.batteryNowArr = b;
        return this;
    }

    private String ctxLiveLineForJob(Job job) {
        try {
            String m = (model == null || model.isEmpty()) ? "" : model.trim();
            if (m.isEmpty()) {
                try { m = ""; } catch (Exception ignored) { m = ""; }
            }
            if (m.isEmpty()) return "";
            int win = com.xiaoyu.agent.mobile.ContextMeter.windowOf(m);
            if (win <= 0) return "";
            /* 本趟还没有 ToolLoop 在跑，真数只能等第一圈回执后由工具尾巴报（已接、共用）；
             * 轮首这行现算本地估算：systemPrompt 全文 + 任务（这正是第一圈真发出去那串）。 */
            JSONArray probe = new JSONArray();
            probe.put(new JSONObject().put("role", "system").put("content", systemPrompt(job)));
            probe.put(new JSONObject().put("role", "user").put("content", job.task == null ? "" : job.task));
            int used = com.xiaoyu.agent.mobile.ContextMeter.estimateTokens(probe);
            if (used <= 0) return "";
            boolean known = com.xiaoyu.agent.mobile.ContextMeter.windowKnown(m);
            int pct = (int) Math.round(used * 100.0 / win);
            String batSeg;
            try {
                int[] b = batteryNowArr;
                batSeg = (b == null || b.length < 2)
                        ? "电量未知"
                        : com.xiaoyu.agent.mobile.ContextMeter.batterySeg(b[0], b[1]);
            } catch (Exception ignored) {
                batSeg = "电量未知";
            }
            return "〔程序实况·子路轮首〕当前上下文约 "
                    + com.xiaoyu.agent.mobile.ContextMeter.thousands(used) + " token"
                    + "（本地估算，不是真数：子路第一圈还没拿到网关回执）"
                    + " / 模型窗口 " + com.xiaoyu.agent.mobile.ContextMeter.thousands(win) + " token"
                    + (known ? "（官方标注）" : "（认不出，按兜底估，不是真值）")
                    + "，已用约 " + pct + "%。 " + batSeg + "。";
        } catch (Exception ignored) {
            return "";
        }
    }

    private String systemPrompt(Job job) {
        String base = REASONING_LANGUAGE_RULE + "\n\n"
                + "你是小鱼（一个手机 AI 助手）派出的子 Agent，名字叫「" + job.name + "」。\n"
                + "你的职责：把交给你的那件事干完，然后**只交结论**。\n"
                + "\n"
                + "要求：\n"
                + "1. 该用工具就用（读写文件、联网搜索、打开网页），不要凭记忆编。\n"
                + "2. 不要寒暄、不要自我介绍、不要问「需要我做别的吗」。\n"
                + "3. 不要用颜文字、不要卖萌 —— 你的输出会被另一段程序直接读，"
                + "越干净越好。\n"
                + "4. 交回来的内容要能**独立看懂**：说清做了什么、结论是什么、"
                + "涉及哪些文件或链接。\n"
                + "5. 做不到就直接说做不到、卡在哪一步，不要硬编一个答案。\n"
                + "\n"
                + WORK_PACE_RULE;
        String line = ctxLiveLineForJob(job);
        return (line == null || line.trim().isEmpty()) ? base : base + "\n\n" + line;
    }

    private static String brief(Throwable e) {
        String m = String.valueOf(e.getMessage());
        if (m.length() > 200) m = m.substring(0, 200) + "…";
        return e.getClass().getSimpleName() + (m.isEmpty() || "null".equals(m) ? "" : "：" + m);
    }
}
