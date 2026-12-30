package com.xiaoyu.agent.mobile.net;

import java.util.ArrayList;
import java.util.List;

/**
 * 【#815·手机子 Agent 柜子的数据台账（纯 Java，零 android 依赖，离机可测）】
 *
 * 桌面对照：桌面 WorkerCard 的 steps 台账独立于 wire（只给界面看，不喂模型）。
 * 手机这边同原则：本类只攒界面数据，进 {@code Seg.subCards} 与存档 {@code parts[].subs}，
 * 永远不进任何发给模型的 messages（LocalChatActivity 组装请求时只读 role+content）。
 *
 * 三类步进（kind 与桌面 WorkerCard 对齐）：
 *   · {@link #KIND_TEXT}    = "text"     子路说的话（正文增量合并成一步）；
 *   · {@link #KIND_THINK}   = "think"    子路的思考增量（上游真吐 reasoning 才有，
 *                                        没有就一条都不产生，绝不合成假步）；
 *   · {@link #KIND_TOOL}    = "toolstep" 工具调用一步（name / summary / args / result）。
 * 另有卡级状态字段（不在 steps 里）：running / done / failed / skipped，轮数与工具数现算。
 *
 * 线程：子路在子线程上 append，界面线程快照读。全部方法 synchronized，
 *       快照返回深拷贝（Step 是可变壳子，拷贝后界面改不到台账本体）。
 */
public final class SubSteps {

    public static final String KIND_TEXT = "text";
    public static final String KIND_THINK = "think";
    public static final String KIND_TOOL = "toolstep";

    public static final String ST_RUNNING = "running";
    public static final String ST_DONE = "done";
    public static final String ST_FAILED = "failed";
    public static final String ST_SKIPPED = "skipped";

    /**
     * 每张卡最多留的步数。子路不限轮（ToolLoop.MAX_ROUNDS=0），一个失控子路能刷出
     * 成千上万步；存档文件与回放都要吃这笔账。500 步足够回看全程，又给存档封顶：
     * 超限后只有 toolstep 还进（最多再放 {@link #TOOL_RESERVE} 步，工具步是干活证据），
     * text/think 增量不再新起步（已有步照常追加合并），卡上明写「步数已封顶（500）」不静默丢。
     * 绝对上限 MAX_STEPS+TOOL_RESERVE，防 toolstep 自己刷爆存档。
     */
    public static final int MAX_STEPS = 500;
    /** 封顶后额外给 toolstep 留的名额（总步数硬顶 500+100）。 */
    public static final int TOOL_RESERVE = 100;
    /** 单步正文/思考上限：流式 append 合并进同一步，防一条步涨成几 MB。 */
    public static final int MAX_STEP_CHARS = 20000;
    /** 工具步参数/结果上限：与 ToolLoop 回填模型的 TOOL_RESULT_LIMIT(4000) 同量级，
     *  参数给宽到 8000（参数原文是排查证据，截断要明写）。 */
    public static final int MAX_TOOL_ARG_CHARS = 8000;
    public static final int MAX_TOOL_RESULT_CHARS = 4000;

    /** 一步。toolstep 时 name/summary/args/result 有值；text/think 时只有 text。 */
    public static final class Step {
        public final String kind;
        public String text = "";
        public String name = "";
        public String summary = "";
        public String args = "";
        public String result = "";

        Step(String kind) {
            this.kind = kind;
        }

        Step copy() {
            Step c = new Step(kind);
            c.text = text;
            c.name = name;
            c.summary = summary;
            c.args = args;
            c.result = result;
            return c;
        }
    }

    private final String name;
    private final List<Step> steps = new ArrayList<>();
    private String status = ST_RUNNING;
    private int rounds = 0;
    private int toolCalls = 0;
    private boolean capped = false;
    /** （已废弃字段保留清零点：正文累积基线走 roundTextBase，这里只为对齐清零逻辑。） */
    private int textCursor = -1;
    /** 每轮的累积基线（已交付字数）；onRoundStart 时清掉，防上一轮尾巴被当增量重复交付。 */
    private int roundTextBase = 0;
    /** 上一步正文所属轮号（带轮号入口用，与 onRoundStart 双保险）。 */
    private int lastRoundSeen = -1;

    public SubSteps(String name) {
        this.name = name == null ? "" : name;
    }

    public synchronized String name() {
        return name;
    }

    public synchronized String status() {
        return status;
    }

    public synchronized int rounds() {
        return rounds;
    }

    public synchronized int toolCalls() {
        return toolCalls;
    }

    /** 步数（封顶后恒为 MAX_STEPS）。 */
    public synchronized int stepCount() {
        return steps.size();
    }

    public synchronized boolean capped() {
        return capped;
    }

    /** 本卡有没有真思考步（无 = 上游没吐 reasoning，界面据此明说「本轮无思考内容」）。 */
    public synchronized boolean hasThink() {
        for (Step s : steps) {
            if (KIND_THINK.equals(s.kind) && s.text.trim().length() > 0) return true;
        }
        return false;
    }

    /** 有没有真正文步（探针/界面自检用：text 步必须来自子路真交付的累积正文）。 */
    public synchronized boolean hasText() {
        for (Step s : steps) {
            if (KIND_TEXT.equals(s.kind) && s.text.trim().length() > 0) return true;
        }
        return false;
    }

    /** 指定 kind 的步数（探针断言用）。 */
    public synchronized int countKind(String kind) {
        int n = 0;
        for (Step s : steps) {
            if (kind != null && kind.equals(s.kind)) n++;
        }
        return n;
    }

    /** 下一步能不能新建（封顶后 text/think 不新建；toolstep 再放 TOOL_RESERVE 步后硬顶）。 */
    private boolean canNewStep(boolean isTool) {
        if (steps.size() < MAX_STEPS) return true;
        capped = true;
        return isTool && steps.size() < MAX_STEPS + TOOL_RESERVE;
    }

    private Step lastOf(String kind) {
        if (steps.isEmpty()) return null;
        Step last = steps.get(steps.size() - 1);
        return kind.equals(last.kind) ? last : null;
    }

    /**
     * 正文增量：ToolLoop.Progress 给的是**累积全文**（每轮从空累积），这里按基线切增量，
     * 合并进最后一个 text 步（跨轮同一步：轮与轮之间靠 toolstep/think 步分隔，
     * 同一轮连续正文自然合并成一步）。增量为空/纯空白不产生步（防空步刷屏，
     * 也防基线错位时把旧正文整段重交付）。
     *
     * 跨轮串话防线：第二轮 ToolLoop 的累积全文从空涨起，若第一轮基线没被清掉，
     * 第二轮开头的短正文（如「好的。」）会被基线挡住整段吞掉（探针 round2 断言钉住）。
     * {@link #onRoundStart} 已清基线；这里再加一道：累计长度比基线还短 = 换了新一轮没通知
     * （异常路径），清基线从头交付这段新增，避免静默丢字。
     */
    public synchronized void onTextCumulative(CharSequence cumulative) {
        if (cumulative == null) return;
        String full = cumulative.toString();
        if (full.length() < roundTextBase) roundTextBase = 0; /* 异常缩水：当整段重置，只交付新增尾巴前先对齐 */
        if (full.length() <= roundTextBase) return;
        String delta = full.substring(roundTextBase);
        roundTextBase = full.length();
        appendDelta(KIND_TEXT, delta);
    }

    /**
     * 带轮号的正文入口（SubAgentTool 用它）：轮号变了先清基线再交付，
     * 双保险防 onRoundStart 没响时跨轮正文被吞/被重复交付。
     */
    public synchronized void onTextCumulativeForRound(int round, CharSequence cumulative) {
        if (round != lastRoundSeen) {
            lastRoundSeen = round;
            roundTextBase = 0;
        }
        onTextCumulative(cumulative);
    }

    /** 思考增量：ToolLoop.Thinking 给的就是增量片段，直接合并进最后一个 think 步。
     *  空/纯空白片段不产生步（上游没吐 reasoning 时本类一条 think 步都不会有）。 */
    public synchronized void onThinkDelta(String delta) {
        if (delta == null || delta.isEmpty()) return;
        appendDelta(KIND_THINK, delta);
    }

    /** 调用方必须已持本对象锁（onTextCumulative/onThinkDelta 都是 synchronized）。 */
    private void appendDelta(String kind, String delta) {
        if (delta == null || delta.trim().isEmpty()) return;
        Step last = lastOf(kind);
        if (last == null) {
            if (!canNewStep(false)) return;
            last = new Step(kind);
            steps.add(last);
        }
        if (last.text.length() < MAX_STEP_CHARS) {
            int room = MAX_STEP_CHARS - last.text.length();
            last.text += delta.length() > room ? delta.substring(0, room) : delta;
        }
    }

    /** 工具开始步：只占位（记 name/summary，结果回来时 {@link #onToolResult} 补进同一步），
     * 不计数——计数纪律在 onToolResult（wasEmpty 判新计一次），占位+补结果只算一个工具。 */
    public synchronized void onToolStart(String name, String summary) {
        openToolStep(name, summary, "", "");
    }

    /**
     * 工具完成步（{@code onToolDetail} 这一路调）：补进进行中步或新建一步（参数/结果齐全）。
     *
     * 计数纪律（防双路重复报两次数两遍）：计数只在「这一步是这次调用新起的」时 +1：
     *   · 匹配到 onToolStart 占好的进行中步 -> 该步还没计过数，这次完成 +1；
     *   · 没匹配到、直接新建 -> +1（这路在串行下等价于一次真调用）；
     *   · 匹配到但步上已有结果（老 result-only 路迟到，或界面已刷过同名完成事件）-> 不再 +1。
     * onToolStart 只占位不计数；老的 onToolResult 回调在现接线里只作兜底，
     * LocalChatActivity 只挂 onToolDetail，所以一工具一数。
     * 注意：toolstep 步本身带下划线时（如 run_command），findOpenTool 的同名匹配照样成立。
     */
    public synchronized void onToolResult(String name, String summary, String args, String result) {
        int idx = findOpenTool(name, summary, args);
        boolean freshCount;
        if (idx < 0) {
            idx = openToolStep(name, summary, args, result);
            freshCount = idx >= 0;
        } else {
            Step s = steps.get(idx);
            boolean wasEmpty = (s.result == null || s.result.isEmpty());
            if ((s.args == null || s.args.isEmpty()) && args != null && !args.isEmpty()) {
                s.args = clip(args, MAX_TOOL_ARG_CHARS);
            }
            if (wasEmpty && result != null && !result.isEmpty()) {
                s.result = clip(result, MAX_TOOL_RESULT_CHARS);
            }
            freshCount = wasEmpty;
        }
        if (freshCount) toolCalls++;
    }

    /**
     * 进行中的工具步：最后一个 toolstep（ToolLoop 串行执行工具，一轮内工具依次
     * onTool -> execute -> onToolDetail，任一时刻最多一个进行中）。
     * 找法：最后一个 toolstep 且 result 还空就认它；同名再对一遍名（防并发下错配）。
     */
    private int openToolIndex() {
        for (int i = steps.size() - 1; i >= 0; i--) {
            Step s = steps.get(i);
            if (KIND_TOOL.equals(s.kind)) {
                return (s.result == null || s.result.isEmpty()) ? i : -1;
            }
        }
        return -1;
    }

    /**
     * 完成回调匹配进行中步：同名即认（同轮同名串行时按序补，不拆开查参数）；
     * 名都空（老 result-only 路）也认最后一个进行中步；对不上就新建一步——
     * 串行下这意味着多了一个工具调用，计数跟着 +1，所以计数只在「真新建或本次
     * 完成了一个此前未计数的步」时加，由 {@link #onToolResult} 的 matched 标记控制。
     */
    private int findOpenTool(String name, String summary, String args) {
        int i = openToolIndex();
        if (i < 0) return -1;
        Step s = steps.get(i);
        if (name != null && !name.isEmpty() && name.equals(s.name)) return i;
        if ((name == null || name.isEmpty()) && (summary == null || summary.isEmpty())) return i;
        return -1;
    }

    private int openToolStep(String name, String summary, String args, String result) {
        if (!canNewStep(true)) return -1;
        Step s = new Step(KIND_TOOL);
        s.name = name == null ? "" : name;
        s.summary = summary == null ? "" : summary;
        s.args = clip(args == null ? "" : args, MAX_TOOL_ARG_CHARS);
        s.result = clip(result == null ? "" : result, MAX_TOOL_RESULT_CHARS);
        steps.add(s);
        return steps.size() - 1;
    }

    /**
     * 新一轮开始：轮数按 round+1 记（可回落——敷衍重问会从 0 重数整轮，见 Turn beginSeg），
     * 正文累积基线清零（下一轮的累积全文从空涨起，基线回落防上一轮尾巴被当增量重交付）。
     */
    public synchronized void onRoundStart(int round) {
        rounds = round + 1;
        roundTextBase = 0;
        textCursor = -1;
    }

    public synchronized void onRoundDone(int round) {
        rounds = Math.max(rounds, round + 1);
    }

    public synchronized void finish(String status) {
        if (status != null && !status.isEmpty()) this.status = status;
        else this.status = ST_DONE;
    }

    public synchronized void fail() {
        this.status = ST_FAILED;
    }

    public synchronized void markSkipped() {
        this.status = ST_SKIPPED;
    }

    /** 步进快照（深拷贝）。 */
    public synchronized List<Step> snapshot() {
        List<Step> out = new ArrayList<>(steps.size());
        for (Step s : steps) out.add(s.copy());
        return out;
    }

    /** 当前打开中的工具步下标（界面用来决定补结果时刷新哪一行），无 = -1。 */
    public synchronized int openToolIndexNow() {
        return openToolIndex();
    }

    static String clip(String s, int max) {
        if (s == null) return "";
        if (s.length() <= max) return s;
        return s.substring(0, max) + "\n…（这段太长，已截断 " + (s.length() - max) + " 字）";
    }
}
