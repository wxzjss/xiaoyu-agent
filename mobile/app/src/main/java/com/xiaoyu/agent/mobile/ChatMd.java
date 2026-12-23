package com.xiaoyu.agent.mobile;

import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.graphics.Typeface;

/**
 * 【2026-12-23 1.1.10 加·聊天气泡里的加粗】
 *
 * 主人反馈：她某个字想加粗，输出的是带 ** 的原文 —— 气泡直接 setText(content)，
 * 没做任何 Markdown 渲染，`**重要**` 就原样显示成「**重要**」。
 *
 * 这里只做一件事：把成对的 `**文字**` 变成真·加粗，并吃掉那两对星号。
 * 不引 Markdown 库（保持零依赖、APK 不膨胀）；斜体/标题/列表/代码块等暂时不动，
 * 因为主人这次只点了「加粗」这一种，别的等真需要再加。
 *
 * 细节：
 *   · `****`（空内容）、`** 前导空格**` 这种不规范的，原样保留星号，不猜；
 *   · 流式输出时半截 `**重` 还没等到收尾星号 → 先原样显示，下一个字到了自动变粗；
 *   · 返回 CharSequence：TextView.setText 直接吃 Spannable，复制/搜索仍拿原文。
 */
final class ChatMd {

    private ChatMd() {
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
