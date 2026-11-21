package com.xiaoyu.agent.mobile.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.text.InputType;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * 所有界面都是手搓的 —— 不引 AndroidX、不写 XML 布局，
 * 因为这台机器上 gradle 拉依赖不一定通，纯 SDK 的 View 写死了就能编。
 */
public final class Ui {
    private Ui() {}

    public static final int BG = 0xFFF9FAFC;
    public static final int PANEL = 0xFFFFFFFF;
    public static final int LINE = 0xFFE5EAF0;
    public static final int TEXT = 0xFF202A36;
    public static final int DIM = 0xFF687789;
    public static final int ACCENT = 0xFF46A9F5;
    public static final int RED = 0xFFE2564A;
    private static final int GRID = 0xFFF0F3F6;

    /**
     * 底色（带透明度）。BG 是不透明的，压在视频背景上会把画面全糊掉，
     * 所以铺在背景上的那几层得用这个 —— 0xC4 ≈ 77%，字还看得清，画面也透得出来。
     * 外观面板里那个「背景暗度」滑杆调的就是这最后一个字节。
     */
    public static int bgAlpha(int alpha0to100) {
        int a = Math.max(0, Math.min(100, alpha0to100));
        int byteA = Math.round(a * 255f / 100f);
        return (byteA << 24) | (BG & 0x00FFFFFF);
    }

    /** 面板色（带透明度），道理同 bgAlpha */
    public static int panelAlpha(int alpha0to100) {
        int a = Math.max(0, Math.min(100, alpha0to100));
        int byteA = Math.round(a * 255f / 100f);
        return (byteA << 24) | (PANEL & 0x00FFFFFF);
    }

    public static Drawable patternedBackground(Context c) {
        return new Drawable() {
            private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            @Override public void draw(Canvas canvas) {
                android.graphics.Rect b = getBounds();
                canvas.drawColor(BG);
                paint.setColor(GRID);
                paint.setStrokeWidth(dp(c, 1));
                float step = dp(c, 42);
                float extent = b.width() + b.height();
                for (float x = -extent; x < extent; x += step) {
                    Path path = new Path();
                    path.moveTo(x, 0); path.lineTo(x + extent, extent);
                    canvas.drawPath(path, paint);
                    Path reverse = new Path();
                    reverse.moveTo(x, extent); reverse.lineTo(x + extent, 0);
                    canvas.drawPath(reverse, paint);
                }
            }
            @Override public void setAlpha(int alpha) {}
            @Override public void setColorFilter(android.graphics.ColorFilter filter) {}
            @Override public int getOpacity() { return android.graphics.PixelFormat.OPAQUE; }
        };
    }

    public static int dp(Context c, float v) {
        return (int) (v * c.getResources().getDisplayMetrics().density + 0.5f);
    }

    public static GradientDrawable round(int color, float radiusDp, Context c) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        d.setCornerRadius(dp(c, radiusDp));
        return d;
    }

    public static GradientDrawable roundStroke(int color, int strokeColor, float radiusDp, Context c) {
        GradientDrawable d = round(color, radiusDp, c);
        d.setStroke(dp(c, 1), strokeColor);
        return d;
    }

    /**
     * 【0.9.52 加】只圆上面两个角 —— 底部弹出的面板用。
     * 底边贴着屏幕，圆了反而露出背景，看着像没铺满。
     */
    public static GradientDrawable roundTop(int color, float radiusDp, Context c) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color);
        float r = dp(c, radiusDp);
        d.setCornerRadii(new float[]{r, r, r, r, 0, 0, 0, 0});
        return d;
    }

    public static TextView text(Context c, String s, float sp, int color, boolean bold) {
        TextView t = new TextView(c);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return t;
    }

    public static Button button(Context c, String label, boolean primary) {
        Button b = new Button(c);
        b.setText(label);
        b.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        b.setAllCaps(false);
        b.setTextColor(primary ? 0xFFffffff : TEXT);
        b.setBackground(primary ? round(ACCENT, 10, c) : roundStroke(PANEL, LINE, 10, c));
        int px = dp(c, 14);
        b.setPadding(px, dp(c, 10), px, dp(c, 10));
        b.setMinHeight(dp(c, 46));
        return b;
    }

    public static EditText input(Context c, String hint, boolean mono) {
        EditText e = new EditText(c);
        e.setHint(hint);
        e.setHintTextColor(DIM);
        e.setTextColor(TEXT);
        e.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        e.setBackground(roundStroke(PANEL, LINE, 10, c));
        int px = dp(c, 12);
        e.setPadding(px, dp(c, 10), px, dp(c, 10));
        e.setSingleLine(true);
        e.setImeOptions(EditorInfo.IME_ACTION_DONE);
        e.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        if (mono) e.setTypeface(Typeface.MONOSPACE);
        return e;
    }

    /** 竖着的普通容器 */
    public static LinearLayout column(Context c, int padDp) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.VERTICAL);
        int p = dp(c, padDp);
        l.setPadding(p, p, p, p);
        return l;
    }

    /** 横排、居中的一行按钮 */
    public static LinearLayout row(Context c) {
        LinearLayout l = new LinearLayout(c);
        l.setOrientation(LinearLayout.HORIZONTAL);
        l.setGravity(Gravity.CENTER_VERTICAL);
        return l;
    }

    public static LinearLayout.LayoutParams lp(int w, int h, int weight) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.weight = weight;
        return p;
    }

    public static LinearLayout.LayoutParams lpMT(int w, int h, int topDp, Context c) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h);
        p.topMargin = dp(c, topDp);
        return p;
    }

    public static View spacer(Context c, int h) {
        View v = new View(c);
        v.setLayoutParams(new LinearLayout.LayoutParams(1, dp(c, h)));
        return v;
    }

    public static View divider(Context c) {
        View v = new View(c);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, Math.max(1, dp(c, 1)));
        p.topMargin = dp(c, 12);
        p.bottomMargin = dp(c, 12);
        v.setLayoutParams(p);
        v.setBackgroundColor(LINE);
        return v;
    }

    /** 把内容装进可滚动的 FrameLayout，外面套顶部/底部内边距 */
    public static ScrollView scroll(Context c, View child, boolean bottomPad) {
        ScrollView s = new ScrollView(c);
        s.setFillViewport(true);
        s.setBackground(patternedBackground(c));
        FrameLayout wrap = new FrameLayout(c);
        int p = dp(c, 22);
        wrap.setPadding(p, dp(c, 40), p, bottomPad ? dp(c, 120) : p);
        wrap.addView(child, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        s.addView(wrap, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return s;
    }
}
