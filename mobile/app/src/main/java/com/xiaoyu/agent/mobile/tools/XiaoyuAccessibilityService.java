package com.xiaoyu.agent.mobile.tools;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.graphics.Path;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

import java.util.ArrayDeque;
import java.util.Deque;

/**
 * 【无障碍服务·2026-12-31 放开为操作能力】
 *
 * 原来是最小骨架（canRetrieveWindowContent=false，只留状态位）。主人 2026-12-31 指令：
 * 「解决这个问题」（截屏没配好 + 没有"点屏幕、往输入框打字"的操作工具）
 * + 「让她默认可以看见整个屏幕」+ 「定时手势」——放开为三类能力，经 ui_* 工具
 * 与定时任务显式调用：
 *   ① 读屏：canRetrieveWindowContent=true → ui_screen_text（读控件树文字）、
 *      ui_click_text（按文字找控件再点它）、ui_type（往焦点输入框打字）；
 *   ② 手势：canPerformGestures=true → ui_tap / ui_swipe（坐标代点，配合整屏截屏用），
 *      定时任务（AlarmTools）到点也经这里执行手势脚本；
 *   ③ 全局键：ui_back / ui_home。
 * 红线不变：高权限一律主人亲手在系统页开启才生效，关掉即失能（ready() 兜底）；
 * 只在模型显式调 ui_* 工具或定时任务到点时读屏/做手势，事件回调仍然只收不记。
 */
public final class XiaoyuAccessibilityService extends AccessibilityService {

    /** 服务已连上（系统真正绑定后才为 true；进程被杀后回落 false）。 */
    private static volatile boolean connected;
    /** 当前服务实例（手势/读屏/找控件都经它下发；未连上时为 null，工具侧如实拒）。 */
    private static volatile XiaoyuAccessibilityService instance;

    public static boolean isConnected() { return connected; }

    /** 服务可用（已连上且有实例）——ui_* 工具与定时手势统一前置闸。 */
    public static boolean ready() {
        XiaoyuAccessibilityService s = instance;
        return connected && s != null;
    }

    /** 当前实例（同包 UiOpTools/AlarmFireReceiver 用；未连上为 null）。 */
    static XiaoyuAccessibilityService inst() { return instance; }

    /* ─────────────────────── 生命周期 ─────────────────────── */

    @Override
    public void onServiceConnected() {
        super.onServiceConnected();
        connected = true;
        instance = this;
    }

    @Override
    public void onAccessibilityEvent(AccessibilityEvent event) {
        // 只收不处理：绝不后台自动记录屏幕内容；读屏只发生在 ui_* 工具被调用的那一刻。
    }

    @Override
    public void onInterrupt() {
        // 系统打断时不做任何动作；状态位在 onUnbind / onDestroy 收回。
    }

    @Override
    public boolean onUnbind(android.content.Intent intent) {
        connected = false;
        if (instance == this) instance = null;
        return super.onUnbind(intent);
    }

    @Override
    public void onDestroy() {
        connected = false;
        if (instance == this) instance = null;
        super.onDestroy();
    }

    /* ─────────────────────── ① 手势（代点/滑动/全局键） ─────────────────────── */

    /** 点一下屏幕坐标（真实像素坐标，不是截图缩放后的）。60ms 短按。 */
    public boolean tap(int x, int y) {
        XiaoyuAccessibilityService s = inst();
        if (s == null) return false;
        Path p = new Path();
        p.moveTo(x, y);
        p.lineTo(x, y);
        GestureDescription.Builder b = new GestureDescription.Builder();
        b.addStroke(new GestureDescription.StrokeDescription(p, 0, 60));
        return s.dispatchGesture(b.build(), null, null);
    }

    /** 从 (x1,y1) 滑到 (x2,y2)，时长 ms 夹在 120~2000。 */
    public boolean swipe(int x1, int y1, int x2, int y2, int ms) {
        XiaoyuAccessibilityService s = inst();
        if (s == null) return false;
        int dur = Math.max(120, Math.min(2000, ms <= 0 ? 400 : ms));
        Path p = new Path();
        p.moveTo(x1, y1);
        p.lineTo(x2, y2);
        GestureDescription.Builder b = new GestureDescription.Builder();
        b.addStroke(new GestureDescription.StrokeDescription(p, 0, dur));
        return s.dispatchGesture(b.build(), null, null);
    }

    /** 全局键：GLOBAL_ACTION_BACK(1) / GLOBAL_ACTION_HOME(2) 等（AccessibilityService.GLOBAL_ACTION_*）。 */
    public boolean global(int action) {
        XiaoyuAccessibilityService s = inst();
        return s != null && s.performGlobalAction(action);
    }

    /* ─────────────────────── ② 读屏 ─────────────────────── */

    /** 当前窗口包名（主人现在开的是哪个 App）；拿不到给空串。 */
    public String activePackage() {
        XiaoyuAccessibilityService s = inst();
        if (s == null) return "";
        AccessibilityNodeInfo r = s.getRootInActiveWindow();
        CharSequence pn = r == null ? null : r.getPackageName();
        return pn == null ? "" : pn.toString();
    }

    /**
     * 收集屏幕可见文字：BFS 遍历控件树（限节点 500），每行一条：
     *   [可点] 文字或描述 (中心坐标x,y)
     * 非可点的普通文字直接给文字。out 封顶 maxChars，超出标「（已截断）」。
     */
    public String screenText(int maxChars) {
        XiaoyuAccessibilityService s = inst();
        if (s == null) return "";
        AccessibilityNodeInfo root = s.getRootInActiveWindow();
        if (root == null) return "";
        StringBuilder out = new StringBuilder();
        CharSequence pn = root.getPackageName();
        if (pn != null) out.append("当前屏幕：").append(pn).append("\n");
        Deque<AccessibilityNodeInfo> q = new ArrayDeque<>();
        q.add(root);
        int seen = 0;
        while (!q.isEmpty() && seen < 500 && out.length() < maxChars) {
            seen++;
            AccessibilityNodeInfo n = q.poll();
            if (n == null) continue;
            CharSequence t = n.getText();
            CharSequence d = n.getContentDescription();
            String body = (t == null || t.length() == 0) ? (d == null ? "" : d.toString()) : t.toString();
            if (!body.trim().isEmpty()) {
                Rect b = new Rect();
                n.getBoundsInScreen(b);
                String center = b.isEmpty() ? "" : " (" + b.centerX() + "," + b.centerY() + ")";
                out.append(n.isClickable() ? "[可点] " : "").append(body.trim()).append(center).append("\n");
            }
            for (int i = 0; i < n.getChildCount() && seen < 500; i++) {
                AccessibilityNodeInfo c = n.getChild(i);
                if (c != null) q.add(c);
            }
        }
        String res = out.toString();
        if (out.length() >= maxChars) {
            res += "（已截断——要看的部分不在前面就再调一次，或用 ui_click_text 直接点目标）";
        }
        return res;
    }

    /**
     * 按文字找可点节点（text 或 contentDescription）：先找**完整相等**，没有再找**包含**
     * （loose 只记第一个，完整命中优先返回）。
     */
    public AccessibilityNodeInfo findByText(String contains) {
        XiaoyuAccessibilityService s = inst();
        if (s == null || contains == null || contains.trim().isEmpty()) return null;
        AccessibilityNodeInfo root = s.getRootInActiveWindow();
        if (root == null) return null;
        AccessibilityNodeInfo loose = null;
        Deque<AccessibilityNodeInfo> q = new ArrayDeque<>();
        q.add(root);
        int seen = 0;
        while (!q.isEmpty() && seen < 600) {
            seen++;
            AccessibilityNodeInfo n = q.poll();
            if (n == null) continue;
            CharSequence t = n.getText();
            CharSequence d = n.getContentDescription();
            String a = t == null ? "" : t.toString().trim();
            String b = d == null ? "" : d.toString().trim();
            boolean hitExact = (!a.isEmpty() && a.equals(contains)) || (!b.isEmpty() && b.equals(contains));
            boolean hitLoose = a.contains(contains) || b.contains(contains);
            if (n.isClickable() && (hitExact || (hitLoose && loose == null))) {
                if (hitExact) return n;
                loose = n;
            }
            for (int i = 0; i < n.getChildCount(); i++) {
                AccessibilityNodeInfo c = n.getChild(i);
                if (c != null) q.add(c);
            }
        }
        return loose;
    }

    /** 点节点中心（无障碍手势代点，不依赖该节点自己响应 ACTION_CLICK）。 */
    public boolean clickCenter(AccessibilityNodeInfo n) {
        if (n == null) return false;
        Rect b = new Rect();
        n.getBoundsInScreen(b);
        if (b.isEmpty()) return false;
        return tap(b.centerX(), b.centerY());
    }

    /* ─────────────────────── ③ 打字 ─────────────────────── */

    /**
     * 往**当前焦点输入框**打字。append=true 在原内容后追加，false 整段替换。
     * 优先 ACTION_SET_TEXT（无障碍标准写法）；节点不支持就剪贴板 + ACTION_PASTE 兜底
     * （微信这类自定义输入框可能不认 SET_TEXT）。返回 null 表示焦点不对（工具侧给人话错因）。
     */
    public String typeText(String text, boolean append) {
        XiaoyuAccessibilityService s = inst();
        if (s == null) return null;
        AccessibilityNodeInfo root = s.getRootInActiveWindow();
        if (root == null) return null;
        AccessibilityNodeInfo focus = root.findFocus(AccessibilityNodeInfo.FOCUS_INPUT);
        if (focus == null || !focus.isEditable()) focus = firstEditable(root, 0);
        if (focus == null || !focus.isEditable()) return null;
        String finalText = text;
        if (append) {
            CharSequence cur = focus.getText();
            finalText = (cur == null ? "" : cur.toString()) + text;
        }
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, finalText);
        if (focus.getActionList().contains(AccessibilityNodeInfo.ACTION_SET_TEXT)) {
            boolean ok = focus.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
            return ok ? "已用无障碍 SET_TEXT 写入输入框（" + (append ? "追加" : "替换") + "）。" : null;
        }
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm == null) return null;
            cm.setPrimaryClip(ClipData.newPlainText("xiaoyu", finalText));
            boolean ok = focus.performAction(AccessibilityNodeInfo.ACTION_PASTE);
            return ok ? "已用剪贴板粘贴进输入框（该输入框不支持 SET_TEXT，走了粘贴）。" : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** 找第一个可编辑节点（限深 20）。 */
    private AccessibilityNodeInfo firstEditable(AccessibilityNodeInfo root, int depth) {
        if (root == null || depth > 20) return null;
        if (root.isEditable()) return root;
        for (int i = 0; i < root.getChildCount(); i++) {
            AccessibilityNodeInfo c = root.getChild(i);
            if (c == null) continue;
            AccessibilityNodeInfo hit = firstEditable(c, depth + 1);
            if (hit != null) return hit;
        }
        return null;
    }
}
