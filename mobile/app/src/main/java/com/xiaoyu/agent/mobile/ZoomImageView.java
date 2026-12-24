package com.xiaoyu.agent.mobile;

import android.content.Context;
import android.graphics.Matrix;
import android.graphics.RectF;
import android.graphics.drawable.Drawable;
import android.view.GestureDetector;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.widget.ImageView;

/**
 * 【2026-12-23 1.1.8 加·全屏看图用的可缩放 ImageView】
 *
 * 【1.1.16 重写·主人反馈「双指放大缩小还是会抖动，且不流畅，难道就没有原生的方式吗」】
 *
 * 上一版用 View 自身的 scaleX/scaleY + translationX/Y 做缩放 —— 这是抖动的根：
 * 一旦给 View 设了 scale/translation，系统会把触摸事件**反变换**到 View 的局部坐标系
 * 再交给 onTouchEvent，于是 ScaleGestureDetector 拿到的焦点/span 会随着我们自己刚改的
 * scale 一起变。缩放越大，手指移动被换算成的局部位移越小 → 下一帧算出的 scaleFactor
 * 又不一样 → 来回振荡，越捏越抖。
 *
 * 这次换成 Android 原生 ImageView 的标准做法：View 本身不动，所有变换都放进
 * ImageView 自己的图像矩阵（setScaleType(MATRIX) + setImageMatrix）——
 *   · 触摸坐标系始终是屏幕坐标，ScaleGestureDetector 的焦点稳定，不再有反馈振荡；
 *   · 捏合时 matrix.postScale(k, k, focusX, focusY) 直接以两指中点为不动点缩放；
 *   · 双击在 1x 与 2.5x 之间以点按位置为焦点切换；
 *   · 放大后单指拖动走 matrix.postTranslate，再用 fixBounds 夹在视口内（图比屏小时居中）。
 * 不再依赖任何第三方库。
 */
public class ZoomImageView extends ImageView {

    private static final float MAX_SCALE = 5f;
    private static final float DOUBLE_TAP_SCALE = 2.5f;

    private final Matrix matrix = new Matrix();
    private final Matrix baseMatrix = new Matrix();
    private final RectF viewRect = new RectF();
    private final RectF drawableRect = new RectF();
    private final RectF mapped = new RectF();

    /** 相对「适配屏幕」时的放大倍数（1 = 完整显示） */
    private float scale = 1f;
    /** 当前按下的手指数（>1 = 捏合中，拖动让位） */
    private int activePointers = 0;
    private boolean scaling = false;

    private final ScaleGestureDetector scaleDetector;
    private final GestureDetector gestureDetector;

    public ZoomImageView(Context c) {
        super(c);
        /* 关键：用图像矩阵变换，而不是 View 的 scaleX/scaleY */
        setScaleType(ScaleType.MATRIX);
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
                        float target = clamp(scale * factor);
                        float k = target / scale;
                        if (k == 1f || !Float.isFinite(k)) return true;
                        matrix.postScale(k, k, d.getFocusX(), d.getFocusY());
                        scale = target;
                        fixBounds();
                        setImageMatrix(matrix);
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
                    public boolean onDown(MotionEvent e) {
                        return true;
                    }

                    @Override
                    public boolean onDoubleTap(MotionEvent e) {
                        if (scale > 1.05f) {
                            resetToFit();
                        } else {
                            zoomTo(DOUBLE_TAP_SCALE, e.getX(), e.getY());
                        }
                        return true;
                    }

                    @Override
                    public boolean onScroll(MotionEvent e1, MotionEvent e2, float dx, float dy) {
                        /* 捏合期间不做拖动，避免与 onScale 同帧互抢 */
                        if (scaling || activePointers > 1
                                || (e2 != null && e2.getPointerCount() > 1)) return false;
                        if (scale <= 1.01f) return false;
                        matrix.postTranslate(-dx, -dy);
                        fixBounds();
                        setImageMatrix(matrix);
                        return true;
                    }
                });
    }

    private static float clamp(float s) {
        return Math.max(1f, Math.min(MAX_SCALE, s));
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        configureBounds();
    }

    @Override
    public void setImageDrawable(Drawable drawable) {
        super.setImageDrawable(drawable);
        if (getWidth() > 0 && getHeight() > 0) configureBounds();
    }

    /** 按当前 Drawable 尺寸算「适配视口居中」的基准矩阵，并复位到 1x。 */
    private void configureBounds() {
        Drawable d = getDrawable();
        int vw = getWidth();
        int vh = getHeight();
        if (d == null || vw <= 0 || vh <= 0) return;
        int dw = d.getIntrinsicWidth();
        int dh = d.getIntrinsicHeight();
        if (dw <= 0 || dh <= 0) return;
        viewRect.set(0, 0, vw, vh);
        drawableRect.set(0, 0, dw, dh);
        float fit = Math.min((float) vw / dw, (float) vh / dh);
        baseMatrix.reset();
        baseMatrix.setScale(fit, fit);
        baseMatrix.postTranslate((vw - dw * fit) / 2f, (vh - dh * fit) / 2f);
        resetToFit();
    }

    private void resetToFit() {
        matrix.set(baseMatrix);
        scale = 1f;
        setImageMatrix(matrix);
    }

    /** 以视口内 (fx, fy) 为不动点放大到 target 倍。 */
    private void zoomTo(float target, float fx, float fy) {
        float clampTarget = clamp(target);
        float k = clampTarget / scale;
        if (k == 1f || !Float.isFinite(k)) return;
        matrix.postScale(k, k, fx, fy);
        scale = clampTarget;
        fixBounds();
        setImageMatrix(matrix);
    }

    /** 把图夹在视口内：图比视口小就居中，比视口大就不允许露出空白边。 */
    private void fixBounds() {
        mapped.set(drawableRect);
        matrix.mapRect(mapped);
        float vw = getWidth();
        float vh = getHeight();
        float dx = 0f;
        float dy = 0f;
        if (mapped.width() <= vw) {
            dx = (vw - mapped.width()) / 2f - mapped.left;
        } else if (mapped.left > 0f) {
            dx = -mapped.left;
        } else if (mapped.right < vw) {
            dx = vw - mapped.right;
        }
        if (mapped.height() <= vh) {
            dy = (vh - mapped.height()) / 2f - mapped.top;
        } else if (mapped.top > 0f) {
            dy = -mapped.top;
        } else if (mapped.bottom < vh) {
            dy = vh - mapped.bottom;
        }
        if (dx != 0f || dy != 0f) matrix.postTranslate(dx, dy);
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
