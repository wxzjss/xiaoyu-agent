package com.xiaoyu.agent.mobile;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.io.File;

/**
 * 【2026-11-23 新·动图 WebP 背景】
 *
 * 跟 {@link GifBackdropDrawable} 分工：
 *   · GIF  走 Movie（全版本可用）
 *   · 动图 WebP 走 ImageDecoder（API 28+），系统自带 AnimatedImageDrawable
 *
 * 为什么不两种都走 ImageDecoder：ImageDecoder 是 API 28 才有的，
 * 而 Android 7/8/9 上还有不少机器在用（主人的备用机也未必是新的）。
 * 所以能用新的就用新的，不能用就由调用方退回静态首帧 —— 有图总比空着强。
 *
 * 为什么不两种都走 Movie：Movie 只认 GIF，WebP 给它是一张也解不出来。
 */
class WebpBackdropDrawable extends Drawable implements SelfTicking {

    private static final int FRAME_MS = 40;

    private final android.graphics.drawable.Drawable inner;
    private final Handler ui = new Handler(Looper.getMainLooper());

    private boolean ticking;
    private boolean stopped;

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            if (stopped) return;
            invalidateSelf();
            ui.postDelayed(this, FRAME_MS);
        }
    };

    private WebpBackdropDrawable(android.graphics.drawable.Drawable inner) {
        this.inner = inner;
    }

    /**
     * 建一个。解不出来 / 系统太老 / 不是动图 → 返回 null，调用方退回静态首帧。
     */
    static WebpBackdropDrawable create(File f) {
        if (Build.VERSION.SDK_INT < 28) return null;
        try {
            android.graphics.ImageDecoder.Source src =
                    android.graphics.ImageDecoder.createSource(f);
            android.graphics.drawable.Drawable d = android.graphics.ImageDecoder.decodeDrawable(
                    src, new android.graphics.ImageDecoder.OnHeaderDecodedListener() {
                        @Override
                        public void onHeaderDecoded(android.graphics.ImageDecoder decoder,
                                                    android.graphics.ImageDecoder.ImageInfo info,
                                                    android.graphics.ImageDecoder.Source source) {
                            /* 缩到屏幕量级就够当背景了 —— 原图 4K 全解进来是几百兆 */
                            android.util.Size size = info.getSize();
                            if (size.getWidth() > 1440) {
                                int h = size.getHeight() * 1440 / size.getWidth();
                                decoder.setTargetSize(1440, h);
                            }
                        }
                    });
            if (d == null) return null;
            /* 只有 AnimatedImageDrawable 才值得开刷新节拍，静态 WebP 直接当图用 */
            if (!(d instanceof android.graphics.drawable.AnimatedImageDrawable)) return null;
            WebpBackdropDrawable wrapper = new WebpBackdropDrawable(d);
            try {
                ((android.graphics.drawable.AnimatedImageDrawable) d).setRepeatCount(
                        android.graphics.drawable.AnimatedImageDrawable.REPEAT_INFINITE);
                ((android.graphics.drawable.AnimatedImageDrawable) d).start();
            } catch (Throwable ignored) {
            }
            return wrapper;
        } catch (Throwable e) {
            return null;
        }
    }

    @Override
    public void draw(Canvas canvas) {
        if (!ticking && !stopped) {
            ticking = true;
            ui.post(tick);
        }
        /* 内层 Drawable 自己管帧，这里只管把它的边界撑成整块画布 */
        inner.setBounds(0, 0, canvas.getWidth(), canvas.getHeight());
        inner.draw(canvas);
    }

    @Override
    public void setAlpha(int alpha) {
        inner.setAlpha(alpha);
    }

    @Override
    public void setColorFilter(ColorFilter cf) {
        inner.setColorFilter(cf);
    }

    @Override
    public int getOpacity() {
        return PixelFormat.TRANSLUCENT;
    }

    @Override
    public void stopTicking() {
        stopped = true;
        ticking = false;
        ui.removeCallbacks(tick);
        try {
            if (inner instanceof android.graphics.drawable.AnimatedImageDrawable) {
                ((android.graphics.drawable.AnimatedImageDrawable) inner).stop();
            }
        } catch (Throwable ignored) {
        }
    }
}
