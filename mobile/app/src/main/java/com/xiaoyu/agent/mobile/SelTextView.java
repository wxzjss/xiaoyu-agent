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

    public SelTextView(Context c) {
        super(c);
        setTextIsSelectable(true);
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        boolean r = super.onTouchEvent(e);
        final int a = e.getActionMasked();
        /* 【1.1.21 补】所有动作（含 UP / CANCEL）处理完都把拦截权还给父容器：
         * 某些系统版本上 TextView 会在 MOVE 或 UP 时再次抢回去，只让 DOWN/MOVE 放行不够；
         * 长按不动照样能选字/弹菜单，竖向拖动一律归外层 ScrollView 滚动。 */
        if (a == MotionEvent.ACTION_DOWN || a == MotionEvent.ACTION_MOVE
                || a == MotionEvent.ACTION_UP || a == MotionEvent.ACTION_CANCEL) {
            ViewParent p = getParent();
            if (p != null) p.requestDisallowInterceptTouchEvent(false);
        }
        return r;
    }
}
