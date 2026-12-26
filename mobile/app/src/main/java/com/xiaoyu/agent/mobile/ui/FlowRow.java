package com.xiaoyu.agent.mobile.ui;

import android.content.Context;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * 【1.1.30 加·主人要求「适配任意屏幕 · 按钮挤的要按钮自适应调整」】
 *
 * 手机版原先所有「一排按钮」都是 LinearLayout(HORIZONTAL)：屏幕够宽时一行排开，
 * 一旦屏幕窄 / 系统字号调大 / 一排三四个按钮，就只能互相挤：文字被截成
 * 「清空名…」「保…」，或者最后一个按钮被顶出屏幕外点不到。
 *
 * 这里写一个最简的流式布局（不引 AndroidX）：
 *   · 一行放得下 → 与原来的横排 LinearLayout 行为一致（对齐、padding 都不变）；
 *   · 一行放不下 → 自动换到下一行，每个按钮保持自己的自然宽度，不挤也不截；
 *   · 行内空间分配沿用 LinearLayout 的直觉：
 *       - width=0 + weight>0 的项按权重分走本行剩余宽度（Ui.flex 空档、等分按钮）；
 *       - 否则本行剩余空间按 lineGravity 对齐（默认 END，跟按钮行靠右一致）。
 *
 * 子项沿用 LinearLayout.LayoutParams：margin 照常生效，所以调用方只要把
 * `Ui.row(this)` 换成 `Ui.flowRow(this)`，其余 addView 代码一行都不用动。
 */
public class FlowRow extends ViewGroup {
    private int lineGravity = Gravity.END;
    private final int vGap;

    /* onMeasure 算好、onLayout 直接用，保证两次算出来的分行一致 */
    private int[] fChildW = new int[0];   // 子项最终测量宽（不含 margin）
    private int[] fChildH = new int[0];   // 子项最终测量高（不含 margin）
    private int[] fLineEnd = new int[0];  // 每行结束的子项下标（不含）
    private int[] fLineStart = new int[0];
    private int[] fLineW = new int[0];    // 每行内容宽度（含 margin、不含对齐偏移）
    private int[] fLineH = new int[0];
    private int fLineCount = 0;

    public FlowRow(Context c) {
        super(c);
        vGap = Ui.dp(c, 2);
    }

    /** 行内对齐：Gravity.START / END / CENTER_HORIZONTAL（默认 END，跟按钮行靠右一致） */
    public void setLineGravity(int g) {
        int horiz = g & Gravity.HORIZONTAL_GRAVITY_MASK;
        lineGravity = horiz == 0 ? Gravity.END : horiz;
        requestLayout();
    }

    @Override
    protected LayoutParams generateDefaultLayoutParams() {
        return new LinearLayout.LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT);
    }

    @Override
    protected boolean checkLayoutParams(LayoutParams p) {
        return p instanceof MarginLayoutParams;
    }

    @Override
    protected LayoutParams generateLayoutParams(LayoutParams p) {
        if (p instanceof LinearLayout.LayoutParams) return new LinearLayout.LayoutParams((LinearLayout.LayoutParams) p);
        if (p instanceof MarginLayoutParams) return new MarginLayoutParams((MarginLayoutParams) p);
        return new MarginLayoutParams(p);
    }

    private static MarginLayoutParams mlp(View v) {
        LayoutParams p = v.getLayoutParams();
        if (p instanceof MarginLayoutParams) return (MarginLayoutParams) p;
        return new MarginLayoutParams(new LayoutParams(LayoutParams.WRAP_CONTENT, LayoutParams.WRAP_CONTENT));
    }

    private static float weightOf(View v) {
        LayoutParams p = v.getLayoutParams();
        if (p instanceof LinearLayout.LayoutParams) return ((LinearLayout.LayoutParams) p).weight;
        return 0f;
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        final int widthMode = MeasureSpec.getMode(widthMeasureSpec);
        final int widthSize = MeasureSpec.getSize(widthMeasureSpec);
        final int avail = widthMode == MeasureSpec.UNSPECIFIED
                ? Integer.MAX_VALUE : Math.max(0, widthSize - getPaddingLeft() - getPaddingRight());
        final int n = getChildCount();

        if (fChildW.length < n) {
            fChildW = new int[n];
            fChildH = new int[n];
            fLineStart = new int[n + 1];
            fLineEnd = new int[n + 1];
            fLineW = new int[n + 1];
            fLineH = new int[n + 1];
        }

        // 第一遍：自然尺寸。权重项（width=0, weight>0）也先按内容量一个自然宽，
        // 这样它换行时不会挤成 0，也不会把整行顶爆。
        for (int i = 0; i < n; i++) {
            View ch = getChildAt(i);
            if (ch.getVisibility() == View.GONE) { fChildW[i] = 0; fChildH[i] = 0; continue; }
            MarginLayoutParams lp = mlp(ch);
            int maxW = Math.max(0, avail - lp.leftMargin - lp.rightMargin);
            int cw;
            if (lp.width > 0) {
                cw = MeasureSpec.makeMeasureSpec(lp.width, MeasureSpec.EXACTLY);
            } else if (weightOf(ch) > 0 && ch.getClass() == View.class) {
                // Ui.flex 这种纯空档：自然宽 0，剩余宽度在下面按权重分给它当占位
                cw = MeasureSpec.makeMeasureSpec(0, MeasureSpec.EXACTLY);
            } else {
                cw = MeasureSpec.makeMeasureSpec(maxW, MeasureSpec.AT_MOST);
            }
            ch.measure(cw, MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
            fChildW[i] = ch.getMeasuredWidth();
            fChildH[i] = ch.getMeasuredHeight();
        }

        // 第二遍：贪心分行
        fLineCount = 0;
        int totalW = 0;
        int totalH = getPaddingTop() + getPaddingBottom();
        int i = 0;
        while (i < n) {
            while (i < n && getChildAt(i).getVisibility() == View.GONE) i++;
            if (i >= n) break;
            int start = i;
            int lineW = 0;
            while (i < n) {
                View ch = getChildAt(i);
                if (ch.getVisibility() == View.GONE) { i++; continue; }
                MarginLayoutParams lp = mlp(ch);
                int cw = fChildW[i] + lp.leftMargin + lp.rightMargin;
                if (lineW > 0 && lineW + cw > avail) break;
                lineW += cw;
                i++;
            }
            fLineStart[fLineCount] = start;
            fLineEnd[fLineCount] = i;

            // 本行权重分配剩余宽度
            float tw = 0f;
            for (int k = start; k < i; k++) {
                View ch = getChildAt(k);
                if (ch.getVisibility() == View.GONE) continue;
                MarginLayoutParams lp = mlp(ch);
                float w = weightOf(ch);
                if (lp.width == 0 && w > 0) tw += w;
            }
            int rem = avail == Integer.MAX_VALUE ? 0 : Math.max(0, avail - lineW);
            if (tw > 0f && rem > 0) {
                for (int k = start; k < i; k++) {
                    View ch = getChildAt(k);
                    if (ch.getVisibility() == View.GONE) continue;
                    MarginLayoutParams lp = mlp(ch);
                    float w = weightOf(ch);
                    if (lp.width != 0 || w <= 0) continue;
                    int share = (int) (rem * (w / tw));
                    if (ch.getClass() == View.class) {
                        fChildW[k] = fChildW[k] + share;   // 空档只占位，不画东西
                    } else {
                        int nw = fChildW[k] + share;
                        ch.measure(MeasureSpec.makeMeasureSpec(nw, MeasureSpec.EXACTLY),
                                MeasureSpec.makeMeasureSpec(0, MeasureSpec.UNSPECIFIED));
                        fChildW[k] = ch.getMeasuredWidth();
                        fChildH[k] = ch.getMeasuredHeight();
                    }
                    lineW += share;
                }
            }
            int lineH = 0;
            for (int k = start; k < i; k++) {
                View ch = getChildAt(k);
                if (ch.getVisibility() == View.GONE) continue;
                MarginLayoutParams lp = mlp(ch);
                lineH = Math.max(lineH, fChildH[k] + lp.topMargin + lp.bottomMargin);
            }
            fLineW[fLineCount] = lineW;
            fLineH[fLineCount] = lineH;
            totalW = Math.max(totalW, lineW);
            totalH += (fLineCount > 0 ? vGap : 0) + lineH;
            fLineCount++;
        }

        int finalW;
        if (widthMode == MeasureSpec.EXACTLY) finalW = widthSize;
        else if (widthMode == MeasureSpec.AT_MOST) finalW = Math.min(widthSize, totalW + getPaddingLeft() + getPaddingRight());
        else finalW = totalW + getPaddingLeft() + getPaddingRight();
        int finalH = MeasureSpec.getMode(heightMeasureSpec) == MeasureSpec.EXACTLY
                ? MeasureSpec.getSize(heightMeasureSpec) : totalH;
        setMeasuredDimension(finalW, finalH);
    }

    @Override
    protected void onLayout(boolean changed, int l, int t, int r, int b) {
        final int avail = Math.max(0, getWidth() - getPaddingLeft() - getPaddingRight());
        int y = getPaddingTop();
        for (int li = 0; li < fLineCount; li++) {
            int start = fLineStart[li];
            int end = fLineEnd[li];
            int lineW = fLineW[li];
            int lineH = fLineH[li];
            int rem = Math.max(0, avail - lineW);
            int x = getPaddingLeft();
            if (rem > 0) {
                if (lineGravity == Gravity.END) x += rem;
                else if (lineGravity == Gravity.CENTER_HORIZONTAL) x += rem / 2;
            }
            for (int k = start; k < end; k++) {
                View ch = getChildAt(k);
                if (ch.getVisibility() == View.GONE) continue;
                MarginLayoutParams lp = mlp(ch);
                int top = y + lp.topMargin + Math.max(0,
                        (lineH - fChildH[k] - lp.topMargin - lp.bottomMargin) / 2);
                int left = x + lp.leftMargin;
                ch.layout(left, top, left + fChildW[k], top + fChildH[k]);
                x = left + fChildW[k] + lp.rightMargin;
            }
            y += lineH + vGap;
        }
    }
}
