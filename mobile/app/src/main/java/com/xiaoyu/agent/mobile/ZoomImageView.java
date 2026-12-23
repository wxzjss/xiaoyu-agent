package com.xiaoyu.agent.mobile;

import android.content.Context;
import android.graphics.drawable.Drawable;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.widget.ImageView;

/**
 * 【2026-12-23 1.1.8 加·全屏看图用的可缩放 ImageView】
 *
 * 为什么不引 PhotoView / Glide 那一套：这个工程一个第三方依赖都没加（APK 才 2.4 MB），
 * 而且那种库要拉 AndroidX，构建机不一定连得上 maven。
 *
 * 做法是直接改 View 自身的 scaleX/scaleY + translationX/translationY：
 *   · 双指捏合 → ScaleGestureDetector 改 scale（1 ~ 5 倍）
 *   · 双击 → 1 倍和 2.5 倍之间切换
 *   · 放大后单指拖动 → 按「放大出来的那圈余量」夹住，不会把图拖出屏幕找不回来
 * 比起自己维护 Matrix 少一大堆 fitCenter 的坐标换算，行为也可预期。
 */
public class ZoomImageView extends ImageView {

    private static final float MAX_SCALE = 5f;
    private static final float DOUBLE_TAP_SCALE = 2.5f;

    private float scale = 1f;
    private final ScaleGestureDetector scaleDetector;
    private final GestureDetector gestureDetector;

    public ZoomImageView(Context c) {
        super(c);
        setScaleType(ScaleType.FIT_CENTER);
        scaleDetector = new ScaleGestureDetector(c,
                new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                    @Override
                    public boolean onScale(ScaleGestureDetector d) {
                        applyScale(scale * d.getScaleFactor());
                        return true;
                    }
                });
        gestureDetector = new GestureDetector(c,
                new GestureDetector.SimpleOnGestureListener() {
                    @Override
                    public boolean onDoubleTap(MotionEvent e) {
                        if (scale > 1.05f) {
                            resetZoom();
                        } else {
                            applyScale(DOUBLE_TAP_SCALE);
                        }
                        return true;
                    }

                    @Override
                    public boolean onScroll(MotionEvent e1, MotionEvent e2, float dx, float dy) {
                        if (scale <= 1.01f) return false;
                        setTranslationX(getTranslationX() - dx);
                        setTranslationY(getTranslationY() - dy);
                        clampPan();
                        return true;
                    }
                });
    }

    /** 换图时把缩放/位移清回去（不然上一张放大过的状态会带到下一张上）。 */
    @Override
    public void setImageDrawable(Drawable drawable) {
        super.setImageDrawable(drawable);
        resetZoom();
    }

    private void resetZoom() {
        scale = 1f;
        setScaleX(1f);
        setScaleY(1f);
        setTranslationX(0f);
        setTranslationY(0f);
    }

    private void applyScale(float target) {
        scale = Math.max(1f, Math.min(MAX_SCALE, target));
        setScaleX(scale);
        setScaleY(scale);
        if (scale <= 1.01f) {
            setTranslationX(0f);
            setTranslationY(0f);
        } else {
            clampPan();
        }
    }

    /** 放大后能拖动的最大距离 = (视图尺寸 × 放大倍数 - 视图尺寸) / 2。 */
    private void clampPan() {
        float maxX = Math.max(0f, (getWidth() * (scale - 1f)) / 2f);
        float maxY = Math.max(0f, (getHeight() * (scale - 1f)) / 2f);
        float tx = Math.max(-maxX, Math.min(maxX, getTranslationX()));
        float ty = Math.max(-maxY, Math.min(maxY, getTranslationY()));
        setTranslationX(tx);
        setTranslationY(ty);
    }

    @Override
    public boolean onTouchEvent(MotionEvent ev) {
        scaleDetector.onTouchEvent(ev);
        gestureDetector.onTouchEvent(ev);
        return true;
    }
}
