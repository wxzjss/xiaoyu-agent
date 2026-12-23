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
 *
 * 【1.1.16 修·主人报「双指放大缩小图片时图片会剧烈抖动」】
 *
 * 两个原因叠在一起：
 *   ① 双指捏合时 GestureDetector 也会把手指移动判成 onScroll，跟 onScale 同帧
 *      抢着改 translation，两个方向不一致就来回弹；
 *   ② 缩放固定绕图片中心（pivot 默认中心），双指捏合的中心点不在图片中心时，
 *      手指下面那一点在缩放过程中一直往中心漂，视觉上就是图在手指下剧烈乱窜。
 * 修法：
 *   · 双指以上期间屏蔽 onScroll 的拖动（交给 ScaleGestureDetector 独占）；
 *   · onScale 时按「当前捏合焦点」补偿 translation，让两指中间那一点留在原地；
 *   · 缩放结果仍走 clampPan 夹住，不会拖出屏幕。
 */
public class ZoomImageView extends ImageView {

    private static final float MAX_SCALE = 5f;
    private static final float DOUBLE_TAP_SCALE = 2.5f;

    private float scale = 1f;
    /** 当前按下的手指数（>1 = 正在捏合，拖动要让位） */
    private int activePointers = 0;
    private boolean scaling = false;
    private final ScaleGestureDetector scaleDetector;
    private final GestureDetector gestureDetector;

    public ZoomImageView(Context c) {
        super(c);
        setScaleType(ScaleType.FIT_CENTER);
        scaleDetector = new ScaleGestureDetector(c,
                new ScaleGestureDetector.SimpleOnScaleGestureListener() {
                    @Override
                    public boolean onScaleBegin(ScaleGestureDetector d) {
                        scaling = true;
                        return true;
                    }

                    @Override
                    public boolean onScale(ScaleGestureDetector d) {
                        float factor = d.getScaleFactor();
                        if (!Float.isFinite(factor) || factor <= 0f) return true;
                        float old = scale;
                        float target = Math.max(1f, Math.min(MAX_SCALE, old * factor));
                        float k = target / old;
                        /* 以捏合焦点为不动点补偿位移：pivot 仍是 View 中心，所以先把
                         * 焦点相对中心的屏幕偏移按 (1-k) 乘回去。 */
                        float cx = getWidth() / 2f;
                        float cy = getHeight() / 2f;
                        float tx = getTranslationX() + old * (1f - k) * (d.getFocusX() - cx);
                        float ty = getTranslationY() + old * (1f - k) * (d.getFocusY() - cy);
                        setTranslationX(tx);
                        setTranslationY(ty);
                        applyScale(target);
                        return true;
                    }

                    @Override
                    public void onScaleEnd(ScaleGestureDetector d) {
                        scaling = false;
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
                        /* 双指捏合期间不做拖动，否则两个手势同帧互抢 → 抖动 */
                        if (scaling || activePointers > 1
                                || (e2 != null && e2.getPointerCount() > 1)) return false;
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
        final int action = ev.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            activePointers = 1;
            scaling = false;
        } else if (action == MotionEvent.ACTION_POINTER_DOWN) {
            activePointers = ev.getPointerCount();
        } else if (action == MotionEvent.ACTION_POINTER_UP) {
            activePointers = Math.max(0, ev.getPointerCount() - 1);
        } else if (action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL) {
            activePointers = 0;
            scaling = false;
        }
        scaleDetector.onTouchEvent(ev);
        gestureDetector.onTouchEvent(ev);
        return true;
    }
}
