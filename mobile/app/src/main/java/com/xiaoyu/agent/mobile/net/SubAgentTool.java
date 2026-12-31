package com.xiaoyu.agent.mobile.net;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;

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
 *   · 【#815 改】子 Agent 的过程进**子 Agent 卡**（界面数据，不进主气泡正文）：
 *     说的话 / 思考 / 工具调用三类步进实时追加到卡里，卡留在那一轮的存档里能回看；
 *     但卡数据只进界面存档（parts[].subs），不进喂模型的历史——隔离的本意（不占主上下文）
 *     一字没变，只是从「界面完全看不见」改成「看得见但不串进对话正文」。
 *
 * 为什么用 Thread 而不是 ExecutorService：这个类一次只服务一轮对话，
 * 并发数固定、生命周期跟随调用方（run() 里 join 完就结束）。
 * 引一个全局线程池反而要管「上一个会话的池子还没关」这类问题。
 */
public final class SubAgentTool {

    /** 一批最多同时开几个子 Agent（#834：超出的不丢弃，按批串行接着跑）。 */
    public static final int MAX_PARALLEL = 3;
    /** 单次调用任务总数安全上限：超出明确报错不静默截断（最多 8 批、24 个）。 */
    public static final int MAX_TASKS_PER_CALL = 24;
    /** 单个子 Agent 的正文回传上限 —— 子 Agent 容易写长篇，主上下文吃不下。 */
    private static final int RESULT_LIMIT = 3000;
    /** 每一批子 Agent 最多跑多久（毫秒）。超时真取消：掐连接 + cancel 标志 + interrupt。 */
    private static final long TIMEOUT_MS = 180_000;
    /** 超时取消后的短宽限（毫秒）：等子线程响应取消收尾，不等不可中断的慢工具无限挂。 */
    private static final long CANCEL_GRACE_MS = 3_000L;

    private final String url;
    private final String key;
    private final String model;
    private final ToolRegistry registry;
    private final JSONObject extraBody;

    /* 【#775】协议/备用协议/熔断键：子 Agent 跟主对话同一套（缺省 chat、无备用） */
    private String protocol = "";
    private String fallbackProtocol = "";
    private String modelId = "";

    /* 【#815】子 Agent 柜子的界面回调口（可选，不挂 = 老路：三路回调全空、只回末正文）。
     * 组装点（LocalChatActivity 建本工具时）把当轮 Turn 的子卡台账挂进来；
     * runJobs 的每个子线程各开一张卡，把子路三类增量实时喂给 onSubStep，
     * 界面侧据此把卡追加到当前 Seg 并刷新。回调在子线程触发，实现方只能往线程安全
     * 的数据结构写，不能直接碰 View（界面刷新走 postPump）。 */
    public interface SubListener {
        /** 一张子卡开了（job 已建好、线程还没跑）：界面先把卡挂上。 */
        void onSubStart(String cardKey, SubSteps book);
        /** 子路有新步进或状态变了（正文/思考/工具/轮次任何一路）。 */
        void onSubStep(String cardKey, SubSteps book);
        /** 子路跑完（done/failed/skipped 落定）。 */
        void onSubDone(String cardKey, SubSteps book);
    }

    private SubListener subListener;

    /** 挂界面回调（链式）。不挂时 runJobs 走老路（null 回调），行为与改前逐字一致。 */
    public SubAgentTool subListener(SubListener listener) {
        this.subListener = listener;
        return this;
    }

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
                        "派出若干个子 Agent **并行**干活（同时跑，不是一个一个排队）。"
                                + "\n\n【什么时候该派】一件活要读 5 个以上文件、跨很多目录排查、几件事互不依赖、"
                                + "要翻很多页才能下结论、预计要跑很久——就拆给子 Agent，你只收结论，自己不读原文；"
                                + "一步就能做完的自己动手。几件事互不依赖就一次全派出去，别一件件排队。"
                                + "\n\n【派活四要素】每件 task 写清：要它做什么、什么算做成了（能一眼验的条件）、"
                                + "在哪儿干（哪个目录/文件）、不许碰什么；任务之间必须互相独立，有先后依赖的分两次调用。"
                                + "\n\n【给名字】每个子 Agent 取个「xx鱼」式短名（检查鱼、回归鱼、清账鱼），结果里好认。"
                                + "\n\n【回来要核】结论不等于事实——拿只读工具抽查核验再收；哪件没干对，把要求改清楚重派一件。"
                                + "每批最多同时跑 3 个，超出的自动分批接着跑、不会丢（单次最多 24 个）。"
                                + "每个子 Agent 有自己的上下文，只把结论交回来——中间过程不占你的上下文。"
                                + "子 Agent 不能再派子 Agent；主人停止时它们会一起停。",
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
                if (tasks == null || tasks.length() == 0) return "失败：没有给任务（tasks 为空）";
                if (tasks.length() > MAX_TASKS_PER_CALL) {
                    return "失败：一次最多派 " + MAX_TASKS_PER_CALL + " 个子任务（本次给了 "
                            + tasks.length() + " 个），一个都没跑；请拆成多次调用";
                }
                List<Job> jobs = new ArrayList<>();
                int valid = 0;
                for (int i = 0; i < tasks.length(); i++) {
                    JSONObject t = tasks.optJSONObject(i);
                    String nm = t == null ? "" : t.optString("name", "").trim();
                    String task = t == null ? "" : t.optString("task", "").trim();
                    Job job = new Job(nm.isEmpty() ? ("子Agent" + (i + 1)) : nm, task);
                    job.index = jobs.size();
                    if (t == null) {
                        job.skipped = true;
                        job.skipReason = "（第 " + (i + 1) + " 项不是对象，未执行）";
                    } else if (task.isEmpty()) {
                        job.skipped = true;
                        job.skipReason = "（task 为空，未执行）";
                    } else {
                        valid++;
                    }
                    jobs.add(job);
                }
                if (valid == 0) return "失败：任务内容都是空的（没有任何合法 task）";
                return runJobs(jobs, TIMEOUT_MS);
            }
        };
    }

    static final class Job {
        final String name;
        final String task;
        int index = -1; /* 全局输入序号（跨批唯一，供子卡 cardKey 与线程名用） */
        boolean skipped;
        String skipReason = "";
        volatile boolean timedOut;
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        volatile ToolLoop loop; /* 本 job 独享的 ToolLoop 实例（runOne 内每 job 新建，不共享） */
        volatile String result = "";
        volatile String error = "";
        final AtomicBoolean doneNotified = new AtomicBoolean(false);
        /* 【#815】本 job 的子卡台账（挂了 subListener 才建；没挂恒 null，老路不受影响） */
        volatile SubSteps book;
        String cardKey = "";

        Job(String name, String task) {
            this.name = name;
            this.task = task;
        }
    }

    /**
     * 【#834】按 MAX_PARALLEL 分批跑：一批全部 join（或超时取消收尾）后再开下一批，
     * 所有合法任务都真实执行，不再只跑前 3 个就静默丢弃。
     * 结果始终按 jobs（即输入 tasks）原顺序拼装，不按完成先后或批次乱序。
     */
    private String runJobs(List<Job> jobs) {
        return runJobs(jobs, TIMEOUT_MS);
    }

    /** 与上同，允许离线探针以短 timeoutMs 真跑超时取消分支（包级可见）。 */
    String runJobs(List<Job> jobs, long timeoutMs) {
        long token = System.currentTimeMillis();
        for (int from = 0; from < jobs.size(); from += MAX_PARALLEL) {
            int to = Math.min(from + MAX_PARALLEL, jobs.size());
            runBatch(new ArrayList<>(jobs.subList(from, to)), timeoutMs, token);
        }

        int ran = 0;
        for (Job job : jobs) if (!job.skipped) ran++;
        StringBuilder out = new StringBuilder();
        out.append("子 Agent 结果（共 ").append(ran).append(" 个");
        if (ran < jobs.size()) out.append("，另有 ").append(jobs.size() - ran).append(" 项无效未跑");
        out.append("）：\n");
        for (Job job : jobs) {
            out.append("\n──────── ").append(job.name).append(" ────────\n");
            if (job.skipped) {
                out.append(job.skipReason == null || job.skipReason.isEmpty()
                        ? "（未执行）\n" : job.skipReason + "\n");
            } else if (job.timedOut || job.cancelled.get()) {
                out.append("超时取消：超过 ").append((timeoutMs + 999) / 1000)
                        .append(" 秒未跑完，已中断子任务与当前模型请求（未跑完部分不会继续执行）\n");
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

    /** 跑一批（最多 MAX_PARALLEL 个）并等这批落定；超时任务真取消，卡状态落 failed。 */
    private void runBatch(List<Job> batch, long timeoutMs, long token) {
        List<Thread> threads = new ArrayList<>();
        List<Job> started = new ArrayList<>();
        long deadline = System.currentTimeMillis() + timeoutMs;

        /* 【#815】挂了界面回调就给每个 job 开一张子卡台账并先通知界面挂卡。
         * cardKey 用全局 job.index（跨批唯一）+ 本轮 token，第二批绝不会覆盖第一批卡。 */
        for (Job job : batch) {
            if (subListener == null) continue;
            job.book = new SubSteps(job.name);
            job.cardKey = "call-" + token + "-" + job.index + "-" + job.name;
            if (job.skipped) {
                job.book.markSkipped();
            }
            try {
                subListener.onSubStart(job.cardKey, job.book);
            } catch (Throwable ignored) {
            }
        }

        for (final Job job : batch) {
            if (job.skipped) continue;
            /* 【2026-12-31 修·StackOverflowError】主人真机实测：子 Agent 无论几个全报
             * "StackOverflowError：stack size 1037KB"——ART 默认线程栈 ~1MB 被深调用链耗尽，
             * 与任务复杂度无关。改用四参构造给子路线程 32MB 栈（虚拟预留，按需提交）。 */
            Thread t = new Thread(null, () -> {
                try {
                    job.result = runOne(job, deadline);
                } catch (Throwable e) {
                    job.error = brief(e);
                } finally {
                    settleCard(job);
                }
            }, "xiaoyu-sub-" + job.index + "-" + job.name, ToolLoop.WORK_STACK_BYTES);
            t.setDaemon(true);
            threads.add(t);
            started.add(job);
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

        /* 【#834】超时真取消：先置每 job 独享的 cancel 标志（ToolLoop 循环头、每个工具前、
         * 每次 HTTP 尝试前、读流每行都会查它），再调本 job 独享 ToolLoop.disconnect()
         * 掐断阻塞中的 HTTP 流，并 interrupt 子线程。绝不只 join 完让子线程继续烧 token/改文件。 */
        long graceEnd = System.currentTimeMillis() + CANCEL_GRACE_MS;
        for (int i = 0; i < threads.size(); i++) {
            Thread t = threads.get(i);
            if (!t.isAlive()) continue;
            Job job = started.get(i);
            job.timedOut = true;
            job.cancelled.set(true);
            disconnectJob(job);
            t.interrupt();
        }
        for (int i = 0; i < threads.size(); i++) {
            Thread t = threads.get(i);
            Job job = started.get(i);
            if (!job.timedOut) continue;
            while (t.isAlive() && System.currentTimeMillis() < graceEnd) {
                disconnectJob(job); /* 防 openConnection 刚赋值前的竞态漏断 */
                try {
                    t.join(50L);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                }
            }
            if (t.isAlive()) t.interrupt();
            settleCard(job); /* 卡立即落 failed（doneNotified 原子闸防与子线程重复 onSubDone） */
        }
    }

    private static void disconnectJob(Job job) {
        try {
            ToolLoop l = job.loop;
            if (l != null) l.disconnect();
        } catch (Throwable ignored) {
        }
    }

    /** 【#815】子卡落定 done/failed；超时取消恒落 failed，绝不显示「已完成」骗人。 */
    private void settleCard(Job job) {
        if (subListener == null || job.book == null) return;
        if (job.timedOut || job.cancelled.get() || !job.error.isEmpty()) job.book.fail();
        else if (SubSteps.ST_RUNNING.equals(job.book.status())) job.book.finish(SubSteps.ST_DONE);
        if (job.doneNotified.compareAndSet(false, true)) {
            try {
                subListener.onSubDone(job.cardKey, job.book);
            } catch (Throwable ignored) {
            }
        }
    }

    /** 单独跑一个子 Agent：给它一套自己的 messages，跑完只取最后那段正文。 */
    private String runOne(Job job, long deadline) throws Exception {
        JSONArray msgs = new JSONArray();
        msgs.put(new JSONObject().put("role", "system").put("content", systemPrompt(job)));
        msgs.put(new JSONObject().put("role", "user").put("content", job.task));

        /**
         * 【#815 改】子 Agent 的界面回调不再全 null——三路增量（正文/思考/工具）喂进本卡台账
         * （job.book），界面侧把台账画成可展开子 Agent 卡。没挂 subListener（老调用方）
         * 就回到改前老路：三路仍传 null，只取 run() 末正文，隔离语义不变。
         * 隔离的另一半不变：子路调的工具里没有 spawn_agents（下面 registry.without），
         * 且卡数据只进界面存档不进喂模型的历史（LocalChatActivity 组装请求只读 role+content）。
         *
         * 思考一类的已知卡点：ToolLoop.Thinking 只在上游流式帧里真带 reasoning_content
         * 时才被调用（readStream 两处交付点）；上游不吐 reasoning 时 thinking 永远不响，
         * 卡里一条 think 步都不会有——界面据 hasThink() 明说「本轮无思考内容」，
         * 绝不拿 ToolLoop 回填模型的 reasoning_content（ToolLoop.java:377）冒充界面思考链。
         */
        final SubSteps book = (subListener != null) ? job.book : null;
        final ToolLoop.Progress subProgress = book == null ? null : text -> {
            /* Progress 给的是累积全文；SubSteps 按轮基线切增量合并进 text 步 */
            book.onTextCumulative(text);
            notifySubStep(job);
        };
        final ToolLoop.Thinking subThinking = book == null ? null : delta -> {
            book.onThinkDelta(delta);
            notifySubStep(job);
        };
        final ToolLoop.Listener subListenerForLoop = book == null ? null : new ToolLoop.Listener() {
            @Override
            public void onTool(String name, String summary) {
                /* 只占位不计数（计数在 onToolDetail 完成时做，防双路报两次数两遍） */
                book.onToolStart(name, summary);
                notifySubStep(job);
            }

            @Override
            public void onToolResult(String name, String result) {
                /* 老 result-only 回调兜底：主路只挂 onToolDetail 这一路，这里不会被单独调；
                 * 万一哪天上游改走这路，参数留空、结果照样进卡（不丢步） */
                book.onToolResult(name, "", "", result);
                notifySubStep(job);
            }

            @Override
            public void onToolDetail(String name, String summary, String args, String result) {
                book.onToolResult(name, summary, args, result);
                notifySubStep(job);
            }

            @Override
            public void onRoundDone(int round) {
                book.onRoundDone(round);
                notifySubStep(job);
            }

            @Override
            public void onRoundStart(int round) {
                book.onRoundStart(round);
                notifySubStep(job);
            }

            @Override
            public void onSendFile(String path) {
                /* 子路 send_file 的保存面板归主路界面管；子卡里不画文件导出，静默即可 */
            }
        };
        ToolLoop loop = new ToolLoop(url, key, msgs, registry != null, () -> {
            /* 【#834】每 job 独享 cancel 标志：超时一到主控线程置位即真停本 job；
             * 兄弟 job 与主对话各有独立 cancel，互不误伤。 */
            return job.cancelled.get() || System.currentTimeMillis() > deadline;
        }, subProgress, subThinking, subListenerForLoop,
                /* 【关键】去掉 spawn_agents 自己 —— 子 Agent 不许再派子 Agent，
                 * 否则递归下去没人拦（理由见 ToolRegistry.without 的注释）。 */
                registry == null ? null : registry.without("spawn_agents"),
                extraBody);
        job.loop = loop;
        /* 【#802·电量现算】子路跑在子线程，ToolLoop 的 ThreadLocal 读不到主路那格；
         * 在这条子线程上把组装点链进来的电量填回 ThreadLocal，工具尾巴才读得到。 */
        try { com.xiaoyu.agent.mobile.ContextMeter.setLiveBattery(this.batteryNowArr); } catch (Exception ignored) {}
        /* 模型名走 builder —— ToolLoop 里 model 是独立字段，不在构造参数里 */
        if (model != null && !model.isEmpty()) loop.model(model);
        /* 【#775】协议、备用协议、熔断键跟主对话同一套 */
        loop.protocol(protocol).fallbackProtocol(fallbackProtocol).modelId(modelId);

        String text = job.cancelled.get() ? "" : loop.run();
        if (text == null) return "";
        return text;
    }

    /** 子路有新步进时通知界面（挂了回调且有卡才发；实现方只许写线程安全数据结构）。 */
    private void notifySubStep(Job job) {
        if (subListener == null || job == null || job.book == null) return;
        try {
            subListener.onSubStep(job.cardKey, job.book);
        } catch (Throwable ignored) {
        }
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
