package com.xiaoyu.agent.mobile;

/**
 * 【#835 加·聊天气泡逐条冒出的最短间隔（纯 Java，零 android 依赖，离机可测）】
 *
 * 主人反馈：汇报时她会发一连串简短气泡，「一次性全冒出来」没节奏。
 * 约定：除本段第一条外，相邻两个新气泡的露面时间至少间隔 {@link #GAP_MS} 毫秒；
 * 沉默超过间隔后下一个气泡立刻出现（不拖沓）；同一拍连冒多个也自动按间距排队。
 * 界面侧（LocalChatActivity.renderLiveSeg）用 canReveal/afterReveal 同一口径：
 * 没到节拍就先不建那个新气泡，下一拍（33ms 后）再补，避免连串气泡同一帧刷出。
 */
public final class BubblePace {

    /** 相邻两个新气泡的最短露面间隔（毫秒）。 */
    public static final long GAP_MS = 420L;

    private BubblePace() {
    }

    /**
     * 现在（now）能不能让下一个新气泡露面。
     * @param now 当前 uptimeMillis
     * @param nextRevealAt 上一次排好的「下一个气泡最早可露面时刻」（0 = 还没排过，随时可露）
     */
    public static boolean canReveal(long now, long nextRevealAt) {
        return now >= nextRevealAt;
    }

    /** 某气泡在 now 这一刻露面后，下一个气泡最早可露面的时刻。 */
    public static long afterReveal(long now) {
        return now + GAP_MS;
    }

    /**
     * 纯算法规划：当前 now、排期 nextRevealAt，同一拍要排队露面 count 个新气泡时，
     * 第 i 个（0-based）气泡各自的延迟（毫秒）。给离线哨兵真跑用；
     * 界面侧逐拍补建的口径（canReveal/afterReveal）与它严格一致。
     */
    public static long[] planDelays(long now, long nextRevealAt, int count) {
        long[] out = new long[Math.max(0, count)];
        long cursor = Math.max(now, nextRevealAt);
        for (int i = 0; i < out.length; i++) {
            out[i] = cursor - now;
            cursor += GAP_MS;
        }
        return out;
    }
}
