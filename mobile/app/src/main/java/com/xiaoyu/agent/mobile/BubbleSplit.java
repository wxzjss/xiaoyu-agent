package com.xiaoyu.agent.mobile;

import java.util.ArrayList;
import java.util.List;

/**
 * 【1.1.23 加·聊天气泡切分（纯 Java，零 android 依赖，离机可测）】
 *
 * 主人要求（#835 收紧）：日常闲聊分气泡、每段不超过 15 字；
 * 干活/汇报/回答主人提问时 **不要** 发一连串简短气泡（整合成一条完整消息，最多偶尔分一两次）。
 * 约定：她在正文里写 {@code [[气泡]]}
 * 就是把话切成两个独立的聊天气泡，标记本身不给主人看到。
 *
 * 规则：
 *   · 没写标记 → 整段就是一个气泡（老消息行为不变）；
 *   · 按标记切开，每段 trim 后非空才成一个气泡（连续两个标记/首尾标记不产生空气泡）；
 *   · 标记标记单独一行或跟文字同一行都认（直接按子串切，不依赖换行）。
 *
 * 流式显示时还没拆气泡（一个气泡在长字）：用 {@link #stripForStream(String)}
 * 把标记换成换行，别让 [[气泡]] 这几个字直接露在屏幕上；收尾重画时再真正拆分。
 */
public final class BubbleSplit {

    /** 她用来切分聊天气泡的标记。 */
    public static final String MARK = "[[气泡]]";

    private BubbleSplit() {
    }

    /** 把一条消息的正文按 [[气泡]] 切成若干段（每段对应一个独立气泡文本）。 */
    public static List<String> split(String content) {
        List<String> out = new ArrayList<>();
        if (content == null) return out;
        String s = content.trim();
        if (s.isEmpty()) return out;
        if (!content.contains(MARK)) {
            out.add(s);
            return out;
        }
        int from = 0;
        int idx;
        while ((idx = content.indexOf(MARK, from)) >= 0) {
            String seg = content.substring(from, idx).trim();
            if (!seg.isEmpty()) out.add(seg);
            from = idx + MARK.length();
        }
        String tail = content.substring(from).trim();
        if (!tail.isEmpty()) out.add(tail);
        return out;
    }

    /**
     * 流式阶段显示用：把标记换成换行，标记本体不露出来。
     * 末尾如果只收到半个标记（「[[气」这种），也先藏起来别露给主人。
     */
    public static String stripForStream(String partial) {
        if (partial == null) return "";
        return trimHalfMark(partial).replace(MARK, "\n");
    }

    /**
     * 【1.1.24 加·流式实时分气泡】流式期间的当前前缀切段：
     * 先藏掉末尾没写完的半个标记，再按完整标记切成若干段（每段对应一个气泡）。
     * 与 {@link #split(String)} 的区别只在于容忍半截标记。
     */
    public static List<String> splitLive(String partial) {
        return split(trimHalfMark(partial == null ? "" : partial));
    }

    /** 末尾若是标记的前缀（1..len-1 个字符）就砍掉。 */
    private static String trimHalfMark(String s) {
        for (int k = Math.min(MARK.length() - 1, s.length()); k >= 1; k--) {
            if (s.endsWith(MARK.substring(0, k))) return s.substring(0, s.length() - k);
        }
        return s;
    }
}
