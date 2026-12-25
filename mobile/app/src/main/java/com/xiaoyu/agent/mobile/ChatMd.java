package com.xiaoyu.agent.mobile;

import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.graphics.Typeface;

import java.util.ArrayList;
import java.util.List;

/**
 * 【2026-12-23 1.1.10 加·聊天气泡里的加粗】
 *
 * 主人反馈：她某个字想加粗，输出的是带 ** 的原文 —— 气泡直接 setText(content)，
 * 没做任何 Markdown 渲染，`**重要**` 就原样显示成「**重要**」。
 *
 * 这里只做一件事：把成对的 `**文字**` 变成真·加粗，并吃掉那两对星号。
 * 不引 Markdown 库（保持零依赖、APK 不膨胀）；斜体/标题/列表等暂时不动。
 *
 * 细节：
 *   · `****`（空内容）、`** 前导空格**` 这种不规范的，原样保留星号，不猜；
 *   · 流式输出时半截 `**重` 还没等到收尾星号 → 先原样显示，下一个字到了自动变粗；
 *   · 返回 CharSequence：TextView.setText 直接吃 Spannable，复制/搜索仍拿原文。
 *
 * 【1.1.11 加】parse()：按 ``` 围栏切成「文字段 / 代码段」，给聊天气泡里的代码框用；
 * 围栏内的 `**` 不再当加粗处理（代码原样）。
 */
final class ChatMd {

    private ChatMd() {
    }

    /** 一段内容：code=false 是正文，code=true 是围栏代码（lang 可为空）。 */
    static final class Block {
        final boolean code;
        final String lang;
        final String text;

        Block(boolean code, String lang, String text) {
            this.code = code;
            this.lang = lang;
            this.text = text;
        }
    }

    /**
     * 把回复切成若干段。没有围栏时返回只含一段正文的列表（调用方据此走老路径）。
     * 未闭合的围栏（流式半截）把剩下的都当代码段，免得 ``` 本体露出来。
     */
    static List<Block> parse(String src) {
        List<Block> out = new ArrayList<>();
        if (src == null) return out;
        if (src.indexOf("```") < 0) {
            out.add(new Block(false, "", src));
            return out;
        }
        String[] lines = src.split("\n", -1);
        StringBuilder text = new StringBuilder();
        int i = 0;
        while (i < lines.length) {
            String ln = lines[i];
            String t = ln.trim();
            if (t.startsWith("```")) {
                if (text.length() > 0) {
                    out.add(new Block(false, "", text.toString()));
                    text.setLength(0);
                }
                String lang = t.substring(3).trim();
                if (lang.indexOf(' ') > 0) lang = lang.substring(0, lang.indexOf(' '));
                StringBuilder code = new StringBuilder();
                i++;
                while (i < lines.length) {
                    String cl = lines[i];
                    if (cl.trim().startsWith("```")) { i++; break; }
                    if (code.length() > 0) code.append('\n');
                    code.append(cl);
                    i++;
                }
                out.add(new Block(true, lang, code.toString()));
                continue;
            }
            text.append(ln);
            if (i < lines.length - 1) text.append('\n');
            i++;
        }
        if (text.length() > 0) out.add(new Block(false, "", text.toString()));
        return out;
    }

    static boolean hasCode(String src) {
        return src != null && src.indexOf("```") >= 0;
    }

    /**
     * 【1.1.28 加·零宽字符当正文 = 空白气泡】
     *
     * 主人报：手机版点一下「正在等待回复…」气泡后，气泡变空白、之后回复也全空白；
     * 电脑版「小鲸鱼」会话同样有一堆空气泡。查实是同一个根因：模型调工具前会吐一个
     * U+200B（零宽空格）当「这圈不说话」的占位正文，`trim()` 不删它 → 前端当「有字」
     * 建出气泡壳，字却一个都看不见（电脑版全盘 7 个会话 125 条）。
     *
     * 剥掉零宽/不可见字符（U+200B/200C/200D/2060/FEFF）后再判有没有字。
     * 只用于「显示/判空」，不改存档原文（复制、发给模型仍是原文）。
     */
    static String stripInvisible(String s) {
        if (s == null) return "";
        return s.replaceAll("[\u200b\u200c\u200d\u2060\ufeff]", "");
    }

    /** 剥掉零宽/不可见字符后是不是一个字都不剩（含纯空白）。 */
    static boolean isInvisibleOnly(String s) {
        return stripInvisible(s).trim().isEmpty();
    }

    static CharSequence render(String src) {
        if (src == null || src.indexOf("**") < 0) return src;
        SpannableStringBuilder out = new SpannableStringBuilder();
        int i = 0;
        int n = src.length();
        while (i < n) {
            int open = src.indexOf("**", i);
            if (open < 0) {
                out.append(src, i, n);
                break;
            }
            int close = src.indexOf("**", open + 2);
            if (close < 0) {
                // 还没收尾（流式永远会有这一瞬间）或本来就不成对：原样显示
                out.append(src, i, n);
                break;
            }
            if (close == open + 2) {
                // `****` 空内容：按字面量留四个星号，不吞
                out.append(src, i, open + 4);
                i = open + 4;
                continue;
            }
            String inner = src.substring(open + 2, close);
            if (inner.startsWith(" ") || inner.endsWith(" ") || inner.startsWith("\n") || inner.endsWith("\n")) {
                // `** 空格开头**` 不符合 Markdown 加粗规则，当普通文字
                out.append(src, i, close + 2);
                i = close + 2;
                continue;
            }
            out.append(src, i, open);
            int start = out.length();
            out.append(inner);
            out.setSpan(new StyleSpan(Typeface.BOLD), start, out.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            i = close + 2;
        }
        return out;
    }
}
