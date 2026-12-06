package com.xiaoyu.agent.mobile.voice;

import android.content.Context;
import android.graphics.Typeface;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import com.xiaoyu.agent.mobile.ui.Ui;

import java.io.File;

/**
 * 【2026-11-23 新·语音气泡】
 *
 * 语音消息在聊天里长什么样：一条「▶ 3″」的横条，点一下开播、再点一下停。
 * 跟微信的取舍一致 —— 不画波形。波形要真的采样音频，一边录一边算振幅，
 * 存出来还得占存档空间；聊天语音看的是「多长」和「谁说的」，
 * 图案再花也只是装饰。所以这里只给：播放图标 + 时长 + 满宽进度条底。
 *
 * 进度怎么做：不引 MediaPlayer.getCurrentPosition 定时轮询（要挂 Handler，
 * 还要管气泡被回收），改成播放时给一条**宽度动画**的底线 ——
 * MediaPlayer 那边只在结束时回调一次。这样既能看到「在放」，
 * 又不会为了一个 3 秒的语音挂十几个定时器。
 */
public final class VoiceBubble {

    private VoiceBubble() {
    }

    /**
     * 造一条语音气泡的内容。
     *
     * @param path     音频绝对路径
     * @param fromMe   true = 主人自己发的（配色走气泡的白字）
     * @param durationMs 时长；<=0 时现场读一次
     */
    public static View create(Context c, String path, boolean fromMe, int durationMs) {
        File f = path == null ? null : new File(path);
        int ms = durationMs > 0 ? durationMs : VoiceRecorder.durationMs(f);
        String label = ms > 0 ? fmt(ms) : "语音";

        LinearLayout wrap = new LinearLayout(c);
        wrap.setOrientation(LinearLayout.VERTICAL);

        LinearLayout row = new LinearLayout(c);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER_VERTICAL);

        TextView icon = Ui.text(c, "▶", 15, fromMe ? 0xFFFFFFFF : Ui.ACCENT, true);
        icon.setWidth(Ui.dp(c, 22));
        row.addView(icon);

        /**
         * 宽度随时长变长 —— 一眼能看出 2 秒和 30 秒的差别，
         * 但封顶 190dp，不然一条 60 秒的语音会横贯整屏。
         */
        int secs = Math.max(1, ms / 1000);
        int wDp = Math.min(190, 74 + secs * 5);
        View bar = new View(c);
        LinearLayout.LayoutParams barLp = new LinearLayout.LayoutParams(
                Ui.dp(c, wDp), Ui.dp(c, 3));
        barLp.leftMargin = Ui.dp(c, 4);
        barLp.rightMargin = Ui.dp(c, 10);
        bar.setLayoutParams(barLp);
        bar.setBackgroundColor(fromMe ? 0x66FFFFFF : 0x33000000);
        row.addView(bar);

        TextView time = Ui.text(c, label, 13, fromMe ? 0xF2FFFFFF : Ui.TEXT, false);
        row.addView(time);

        wrap.addView(row);

        final boolean[] live = {false};
        final Runnable[] reset = new Runnable[1];

        View.OnClickListener click = v -> {
            String now = VoiceRecorder.playingPath();
            if (now != null && now.equals(path)) {
                VoiceRecorder.stopPlayback();
                live[0] = false;
                icon.setText("▶");
                bar.setBackgroundColor(fromMe ? 0x66FFFFFF : 0x33000000);
                return;
            }
            String err = VoiceRecorder.play(f, () -> {
                live[0] = false;
                icon.setText("▶");
                bar.setBackgroundColor(fromMe ? 0x66FFFFFF : 0x33000000);
            });
            if (err != null) {
                icon.setText("!");
                return;
            }
            live[0] = true;
            icon.setText("❚❚");
            bar.setBackgroundColor(fromMe ? 0xCCFFFFFF : Ui.ACCENT);
        };

        wrap.setOnClickListener(click);
        row.setOnClickListener(click);
        icon.setOnClickListener(click);
        time.setOnClickListener(click);
        bar.setOnClickListener(click);

        wrap.setContentDescription("语音消息，" + label + "，点一下播放");
        return wrap;
    }

    /** 3″ / 12″ / 1′05″ */
    public static String fmt(int ms) {
        int s = Math.max(1, Math.round(ms / 1000f));
        if (s < 60) return s + "″";
        int m = s / 60;
        int r = s % 60;
        return m + "′" + (r < 10 ? "0" : "") + r + "″";
    }

    /**
     * 【录音浮层】
     *
     * 按住说话时盖在屏幕中间的一块：一个大圆 + 计时 + 「上滑取消」提示。
     * 为什么要浮层而不只是变按钮文字：手指按在屏幕下方，浮层在中间，
     * 眼睛不用往手指那儿看；而且浮层能显示「松手取消」的状态色。
     */
    public static final class Overlay {
        public final FrameLayout root;
        public final TextView time;
        public final TextView hint;
        public final View dot;

        public Overlay(Context c) {
            root = new FrameLayout(c);
            root.setBackgroundColor(0x88000000);
            root.setVisibility(View.GONE);

            LinearLayout card = new LinearLayout(c);
            card.setOrientation(LinearLayout.VERTICAL);
            card.setGravity(Gravity.CENTER);
            int p = Ui.dp(c, 22);
            card.setPadding(p, p, p, p);
            card.setBackground(Ui.round(0xE61E2228, 18, c));

            dot = new View(c);
            LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(
                    Ui.dp(c, 54), Ui.dp(c, 54));
            dot.setLayoutParams(dotLp);
            dot.setBackground(Ui.round(Ui.ACCENT, 27, c));
            card.addView(dot);

            time = Ui.text(c, "0.0″", 20, 0xFFF2F6FA, true);
            time.setTypeface(Typeface.MONOSPACE, Typeface.BOLD);
            time.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
            LinearLayout.LayoutParams tLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            tLp.topMargin = Ui.dp(c, 14);
            card.addView(time, tLp);

            hint = Ui.text(c, "松手发送 · 上滑取消", 12.5f, 0xFF9AA6B5, false);
            LinearLayout.LayoutParams hLp = new LinearLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            hLp.topMargin = Ui.dp(c, 6);
            card.addView(hint, hLp);

            FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(
                    ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
            cardLp.gravity = Gravity.CENTER;
            root.addView(card, cardLp);

            // 浮层自己不收触摸 —— 手指是按在下面的按钮上的，事件必须穿过去
            root.setClickable(false);
            root.setFocusable(false);
            card.setClickable(false);
            card.setFocusable(false);
        }

        public void show() {
            root.setVisibility(View.VISIBLE);
            setCancelHint(false);
        }

        public void hide() {
            root.setVisibility(View.GONE);
        }

        public void setElapsed(int ms) {
            time.setText(String.format(java.util.Locale.US, "%.1f″", ms / 1000f));
        }

        /** 手指上滑到取消区时把提示换成红色，给明确反馈。 */
        public void setCancelHint(boolean cancel) {
            if (cancel) {
                hint.setText("松开手指，取消发送");
                hint.setTextColor(0xFFFF7B72);
                dot.setBackground(Ui.round(Ui.RED, 27, root.getContext()));
            } else {
                hint.setText("松手发送 · 上滑取消");
                hint.setTextColor(0xFF9AA6B5);
                dot.setBackground(Ui.round(Ui.ACCENT, 27, root.getContext()));
            }
        }
    }

    /**
     * 「录音按钮」的触摸判定。
     *
     * 抽成一个方法是因为判定逻辑有三处：
     * 按下、移动、抬起。三处要共用同一个阈值和同一套状态，
     * 写在 Activity 里必然会散开，回头改阈值要改三遍。
     */
    public static final class Press {
        /** 上滑超过这个距离（dp）算「要取消」。 */
        public static final int CANCEL_SLOP_DP = 60;

        private float downY;
        private boolean active;
        private boolean cancel;

        public void down(float y) {
            downY = y;
            active = true;
            cancel = false;
        }

        /** 返回 true 表示当前处于「会取消」状态。 */
        public boolean move(float y, Context c) {
            if (!active) return false;
            cancel = (downY - y) > Ui.dp(c, CANCEL_SLOP_DP);
            return cancel;
        }

        public boolean isCancel() {
            return cancel;
        }

        public boolean isActive() {
            return active;
        }

        public void up() {
            active = false;
        }

        public void reset() {
            active = false;
            cancel = false;
        }
    }

    /**
     * 给按钮装一套「按住说话」的手势。
     *
     * 【为什么不用 setOnLongClickListener】
     *
     * 那个回调只在**长按触发那一刻**来一次，松手时没有事件，
     * 也就没法做「松手发送 / 上滑取消」。必须自己吃 touch。
     *
     * 返回 false 让按钮仍然能收到点击（短按 = 提示怎么用）。
     */
    public interface PressHandler {
        void onPressStart();

        void onPressMove(boolean willCancel);

        void onPressEnd(boolean cancelled);
    }

    public static void attachPress(Context c, View btn, PressHandler h) {
        Press press = new Press();
        btn.setOnTouchListener((v, e) -> {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    press.down(e.getRawY());
                    v.setPressed(true);
                    if (h != null) h.onPressStart();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    if (!press.isActive()) return true;
                    boolean willCancel = press.move(e.getRawY(), c);
                    if (h != null) h.onPressMove(willCancel);
                    return true;
                case MotionEvent.ACTION_UP:
                    v.setPressed(false);
                    if (!press.isActive()) {
                        // 极快的点一下：没进过 DOWN 就 UP 了，当点击处理
                        press.reset();
                        return false;
                    }
                    boolean cancelled = press.isCancel();
                    press.up();
                    press.reset();
                    if (h != null) h.onPressEnd(cancelled);
                    return true;
                case MotionEvent.ACTION_CANCEL:
                    v.setPressed(false);
                    press.up();
                    press.reset();
                    if (h != null) h.onPressEnd(true);
                    return true;
                default:
                    return true;
            }
        });
    }
}
