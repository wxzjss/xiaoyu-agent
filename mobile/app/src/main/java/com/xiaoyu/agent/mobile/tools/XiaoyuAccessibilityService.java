package com.xiaoyu.agent.mobile.tools;

import android.accessibilityservice.AccessibilityService;
import android.view.accessibility.AccessibilityEvent;

/**
 * 【无障碍服务·最小骨架】
 *
 * 声明在 res/xml/accessibility_service_config.xml，canRetrieveWindowContent=false：
 * 不读窗口内容、不偷看屏幕文字，只维护一个静态「是否已连上」状态位，
 * 供设置页状态行和 check_system_perms 工具回读。事件回调直接放行，不记录、不上报。
 *
 * 高权限一律主人手动在系统页开启；本类不尝试任何静默开启或代点。
 */
public final class XiaoyuAccessibilityService extends AccessibilityService {

    /** 服务已连上（系统真正绑定后才为 true；进程被杀后回落 false）。 */
    private static volatile boolean connected;

    public static boolean isConnected() { return connected; }

    @Override
    public void onServiceConnected() {
        super.onServiceConnected();
        connected = true;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // 最小骨架：只收事件不处理。绝不读取 event 文本（canRetrieveWindowContent=false 也读不到）。
    }

    @Override
    public void onInterrupt() {
        // 系统打断（如服务被停用）时不做任何动作，状态位在 onUnbind / onDestroy 收回。
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        connected = false;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        connected = false;
        super.onDestroy();
    }
}
