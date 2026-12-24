package com.xiaoyu.agent.mobile;

/**
 * 【1.1.24 加·敷衍闸（纯 Java、零 android 依赖，离机可测）】
 *
 * 移植桌面端 src/agent.mjs 的 isFillerReply / needsRealReply / stripAside /
 * looksLikeFakeDirective：模型在需要正经回答的时候只回一句「知道了」「我在」「好的」，
 * 就当成敷衍，追加一句纠正再重问一次（只重问一次，见 Turn.fillerRetried）。
 */
public final class ReplyGate {

    private ReplyGate() {
    }

    /** 「嗯/我在/你继续说」这种占位回执（整句）。 */
    private static final java.util.regex.Pattern FILLER_RE = java.util.regex.Pattern.compile(
            "^(嗯+[，,]?)?(我)?在(在)?[，,。.！!~～]?\\s*(你继续说|继续说|你说|在的|我在的)?[。.！!~～]?$");

    private static final java.util.regex.Pattern PUNCT_RE =
            java.util.regex.Pattern.compile("[\\s，,。.！!~～、？?…·]");
    private static final java.util.regex.Pattern LOOSE_CHARS_RE =
            java.util.regex.Pattern.compile("^[嗯恩我在的呀啊哦好你继续说行]+$");
    private static final java.util.regex.Pattern ASIDE_RE =
            java.util.regex.Pattern.compile("^[（(][^）)]{0,40}[）)]\\s*");
    private static final java.util.regex.Pattern QUOTE_NO_RE =
            java.util.regex.Pattern.compile("^\\s*>\\s*\\d+\\s*[:：]");
    private static final java.util.regex.Pattern FAKE_DIRECTIVE_RE =
            java.util.regex.Pattern.compile("(只输出|只回|不要输出|不要解释|不要加任何内容|逐字逐句|直接复制)");
    private static final java.util.regex.Pattern ACK_TAIL_RE =
            java.util.regex.Pattern.compile("^(ack|收到|好的|ok|嗯)[。.!！~～]?$",
                    java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern CHECK_IN_RE =
            java.util.regex.Pattern.compile("^(在吗|你在吗|在不在|人呢|喂)");
    /** 【1.1.24 加】光秃秃的一句回执：主人问事、她只回「知道了」「好的」「收到」「嗯」——也是敷衍。 */
    private static final java.util.regex.Pattern BARE_ACK_RE = java.util.regex.Pattern.compile(
            "^(知道了|知道啦|知道了的|好的|好哒|好滴|好嘞|收到|明白了|明白|了解了|了解|行吧|行|ok|okay|嗯+|恩+|哦+|好)[，,。.!！~～]*$",
            java.util.regex.Pattern.CASE_INSENSITIVE);
    private static final java.util.regex.Pattern QUESTION_WORD_RE =
            java.util.regex.Pattern.compile("(吗|什么|怎么|为什么|哪|几|是不是|有没有|能不能|干嘛|做什么)");

    /** 剥掉「（尾巴一摆）」这种开头括号旁白并去掉所有空白。 */
    public static String stripAside(String s) {
        if (s == null) return "";
        return ASIDE_RE.matcher(s).replaceFirst("").replaceAll("\\s+", "");
    }

    /** 宽松版占位判定：剥掉标点和语气词后只剩「嗯/我/在/的/你/继续说/好」且有「在」。 */
    public static boolean fillerLoose(String s) {
        String t = PUNCT_RE.matcher(s == null ? "" : s).replaceAll("");
        if (t.isEmpty()) return true;
        if (t.length() > 12) return false;
        return LOOSE_CHARS_RE.matcher(t).matches() && t.indexOf('在') >= 0;
    }

    /** 假指令 + 末尾极短回执（模型自己编一段「只输出 ack」然后照做）。 */
    public static boolean looksLikeFakeDirective(String s) {
        if (s == null) return false;
        String t = s.trim();
        if (t.isEmpty()) return false;
        String[] lines = t.split("\\r?\\n", -1);
        if (lines.length == 0 || !QUOTE_NO_RE.matcher(lines[0]).find()) return false;
        if (!FAKE_DIRECTIVE_RE.matcher(t).find()) return false;
        String tail = lines[lines.length - 1].trim();
        return tail.length() <= 12 && ACK_TAIL_RE.matcher(tail).matches();
    }

    /** 这一句是不是敷衍/占位回执。 */
    public static boolean isFillerReply(String s) {
        String t = stripAside(s);
        if (looksLikeFakeDirective(s)) return true;
        if (t.isEmpty() || t.length() > 18) return false;
        if (BARE_ACK_RE.matcher(t).matches()) return true;
        return FILLER_RE.matcher(t).matches() || t.contains("你继续说") || fillerLoose(t);
    }

    /** 「你在吗 / 人呢」这种纯点名，回「我在」是对的，别拦。 */
    public static boolean isCheckIn(String s) {
        return CHECK_IN_RE.matcher(s == null ? "" : s.trim()).find();
    }

    /** 主人这句话值不值得要一个正经回答（问句 / 疑问词 / 说了十来字）。 */
    public static boolean needsRealReply(String s) {
        String t = s == null ? "" : s.trim();
        if (t.isEmpty() || isCheckIn(t)) return false;
        if (t.indexOf('？') >= 0 || t.indexOf('?') >= 0) return true;
        if (QUESTION_WORD_RE.matcher(t).find()) return true;
        return t.length() >= 12;
    }

    /** 敷衍后追加给模型看的纠正提示（只进请求，不进存档）。 */
    public static String retryNote(String lastUser) {
        String u = lastUser == null ? "" : lastUser.replaceAll("\\s+", " ").trim();
        if (u.length() > 300) u = u.substring(0, 300);
        return "（刚才那句「我在」是敷衍，不算回答，别写进记录。\n"
                + "主人刚刚说的是：" + u + "\n"
                + "现在正面接这句话：问什么答什么，要干活就去干。"
                + "不许再用「我在」「你继续说」这类占位话。）";
    }
}
