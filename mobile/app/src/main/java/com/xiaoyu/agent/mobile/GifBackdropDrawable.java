package com.xiaoyu.agent.mobile;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.ColorFilter;
import android.graphics.Movie;
import android.graphics.PixelFormat;
import android.graphics.drawable.Drawable;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.io.File;
import java.io.FileInputStream;

/**
 * 【2026-11-23 新·动图背景】
 *
 * 主人问「为什么动图背景不能播放」。原因是老代码用 BitmapFactory.decodeFile
 * 解背景 —— 它永远只返回**第一帧**，GIF / 动图 WebP 摆上去就是一张定格图。
 *
 * 这里补两条路：
 *   · GIF   → android.graphics.Movie（系统自带，逐帧解，不引第三方库）
 *   · WebP  → ImageDecoder（API 28+，系统自带 AnimatedImageDrawable）
 *
 * 为什么不用 AnimationDrawable：它要求把所有帧都先解成 Bitmap 塞进列表，
 * 一张 720 宽、200 帧的 GIF 就是几百兆堆内存，手机上必 OOM。
 * 逐帧解只保留当前一帧，内存恒定，代价是每帧要解一次（60fps 的图会有点 CPU）。
 *
 * 什么时候停：背景被换掉、Activity 销毁时必须停掉计时器，
 * 否则它会在后台一直刷帧 —— 一晚上就是一块电。所以统一走 {@link SelfTicking}。
 */
interface SelfTicking {
    /** 停掉刷新循环。可重复调用。 */
    void stopTicking();
}

/**
 * GIF 背景。用 Movie 逐帧解。
 *
 * 为什么用 Movie 而不是 ImageDecoder：Movie 从 API 1 就有，覆盖全部机型；
 * 而且它不用把整份数据解成一堆 Bitmap，setTime 之后自己挑那一帧画。
 */
class GifBackdropDrawable extends Drawable implements SelfTicking {

    private static final int FRAME_MS = 40;      // 25fps 的刷新节拍，够顺滑又不烧电

    private final Movie movie;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final long born = SystemClock.uptimeMillis();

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

    private GifBackdropDrawable(Movie movie) {
        this.movie = movie;
    }

    /**
     * 从文件建一个。解不出来返回 null —— 调用方会退回静态首帧，不算白选。
     */
    static GifBackdropDrawable create(File f) {
        FileInputStream in = null;
        try {
            in = new FileInputStream(f);
            Movie m = Movie.decodeStream(in);
            if (m == null) return null;
            return new GifBackdropDrawable(m);
        } catch (Throwable e) {
            return null;
        } finally {
            if (in != null) {
                try {
                    in.close();
                } catch (Throwable ignored) {
                }
            }
        }
    }

    @Override
    public void draw(Canvas canvas) {
        if (!ticking && !stopped) {
            ticking = true;
            ui.post(tick);
        }
        int w = movie.width();
        int h = movie.height();
        if (w <= 0 || h <= 0) return;

        /* 等比铺满（等价 CENTER_CROP）：取两个方向里更大的那个缩放比，
         * 保证短边也盖满，多出来的部分自然溢出边界被裁掉。 */
        int cw = canvas.getWidth();
        int ch = canvas.getHeight();
        if (cw <= 0 || ch <= 0) return;
        float scale = Math.max((float) cw / w, (float) ch / h);

        int dur = movie.duration();
        if (dur <= 0) dur = 1000;
        int pos = (int) ((SystemClock.uptimeMillis() - born) % dur);
        movie.setTime(pos);

        canvas.save();
        canvas.translate((cw - w * scale) / 2f, (ch - h * scale) / 2f);
        canvas.scale(scale, scale);
        movie.draw(canvas, 0, 0);
        canvas.restore();
    }

    @Override
    public void setAlpha(int alpha) {
    }

    @Override
    public void setColorFilter(ColorFilter cf) {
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
    }
}
