package com.xiaoyu.agent.mobile;

import android.content.Context;
import android.view.MotionEvent;
import android.view.ViewParent;
import android.widget.TextView;

/**
 * 【1.1.15 加·修主人报「她发一张图后说的话显示不全，很艰难才滑动看到下面的话」】
 *
 * 气泡正文一直是 `setTextIsSelectable(true)`（能长按选字、复制）。可 TextView 在
 * 可选中态下，手指一落到文字上就会对父容器 `requestDisallowInterceptTouchEvent(true)`
 * —— 等于把竖向滚动的拦截权从外层 ScrollView 手里抢走：**手指按在文字上拖，字被选中 /
 * 滚不动**，只能找图片或气泡缝隙当「把手」才能往上滑，所以「很艰难才滑得动」。
 *
 * 这里在 super 处理完之后立刻把拦截权还给父容器：竖向拖动交给 ScrollView 接管滚动；
 * 长按不动（没有 MOVE 越界）照样选词、弹复制菜单，双击也照样选词，选字能力不丢。
 *
 * 凡是「放在可滚动容器里的可选中文本」都该用它（气泡、代码段、代码框、思考正文、
 * 看图/读文件的全屏正文、错误气泡、导入预览……）。
 */
public final class SelTextView extends TextView {

    /** 【1.1.101】内层嵌套滚动模式（工具详情小窗 / 代码框内层）：true 时竖向拦截权先归
     *  最近的内层 ScrollView（见 innerScrollOf），内层滚到底/到顶才放行给外层 ——
     *  修主人报「手指放进工具详情里滑，里面不动、整个聊天列表跟着滑」。
     * 默认 false：老用法（聊天正文）拦截权无条件归外层，不受影响。 */
    public boolean innerMode;

    public SelTextView(Context c) {
        super(c);
        setTextIsSelectable(true);
    }

    /** 【1.1.101】沿父链找最近的 ScrollView（详情小窗 / 代码框内层比聊天大列表近）。 */
    private android.widget.ScrollView innerScrollOf() {
        android.view.ViewParent p = getParent();
        while (p instanceof android.view.View) {
            if (p instanceof android.widget.ScrollView) return (android.widget.ScrollView) p;
            p = p.getParent();
        }
        return null;
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        boolean r = super.onTouchEvent(e);
        final int a = e.getActionMasked();
        if (a == MotionEvent.ACTION_DOWN || a == MotionEvent.ACTION_MOVE
                || a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) {
            /* 【1.1.101 改】内层模式：先把拦截权钉给最近的内层 ScrollView；
             * 内层竖向还能滚（内容比窗高）就保持 true 让它先滚，滚到底/到顶
             * （canScrollVertically 判不出方向时按内容是否超窗兜底）才还给外层。
             * 没进内层模式：仍是老口径——无条件还给父容器，长按不动照样选字。 */
            boolean disallow = false;
            if (innerMode) {
                android.widget.ScrollView inner = innerScrollOf();
                if (inner != null && inner.getChildCount() > 0) {
                    android.view.View child = inner.getChildAt(0);
                    boolean canIn = inner.canScrollVertically(1) || inner.canScrollVertically(-1);
                    if (!canIn && child != null) {
                        canIn = child.getHeight() > inner.getHeight();
                    }
                    disallow = canIn;
                }
            }
            /* 父链逐级 requestDisallowInterceptTouchEvent(false) 会一路放行到大列表；
             * 内层钉住时先钉最内层那一层（ScrollView 收到 true 就先滚）、
             * 不许随后的 false 把它顶掉（TextView 自己抢拦截是系统行为，这里只记账）。 */
            ViewParent p = getParent();
            if (p != null) p.requestDisallowInterceptTouchEvent(disallow);
            if (disallow && p != null) p.requestDisallowInterceptTouchEvent(true);
        }
        return r;
    }
}
