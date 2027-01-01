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
                /* 【2027-01-01 加·点得准】节点坐标不可靠时，模型要能看 bounds + 可点/可滚 + 类名，
                 * 自己判断哪个才是真可点区域，再用 ui_tap 按 bounds 中心点。 */
                out.append(n.isClickable() ? "[可点] " : "").append(clip(body.trim(), 120)).append(center)
                        .append(" | ").append(simpleClass(n))
                        .append(" | clickable=").append(n.isClickable())
                        .append(" scrollable=").append(n.isScrollable())
                        .append(" | bounds=[").append(b.left).append(",").append(b.top)
                        .append("][").append(b.right).append(",").append(b.bottom).append("]\n");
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
            /* 【2027-01-01 改·微信点得准】不再要求匹配节点自己 isClickable —— 微信里文字节点
             * 本身通常不可点，clickable 挂在父/祖父容器上（以前直接找不到/点偏）。先按文字找到
             * 节点，点击时再沿父链找可点容器（clickableOf）；找不到才退回按 bounds 中心发手势。 */
            if (hitExact) return n;
            if (hitLoose && loose == null) loose = n;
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

    /** 【2027-01-01 加】自己或父链上找可点击节点（最多 8 层；微信文字节点常不可点、容器可点）。 */
    public AccessibilityNodeInfo clickableOf(AccessibilityNodeInfo n) {
        AccessibilityNodeInfo cur = n;
        int depth = 0;
        while (cur != null && depth < 8) {
            if (cur.isClickable()) return cur;
            AccessibilityNodeInfo p = cur.getParent();
            if (p == null) break;
            cur = p;
            depth++;
        }
        return null;
    }

    /**
     * 【2027-01-01 加·ACTION_CLICK 优先】点一个节点：
     *   ① 沿父链找到 clickable 节点 → performAction(ACTION_CLICK)（不依赖坐标换算，最准）；
     *   ② 不成 → 按可点节点（没有就自己）的 bounds 中心发无障碍手势点。
     * 返回 null = 两种都失败；否则返回用了哪种方式（工具原样回给模型）。
     */
    public String clickNode(AccessibilityNodeInfo n) {
        if (n == null) return null;
        AccessibilityNodeInfo c = clickableOf(n);
        if (c != null) {
            try {
                if (c.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                    return "无障碍动作 ACTION_CLICK" + (c == n ? "" : "（沿父链找到可点容器）");
                }
            } catch (Throwable ignored) {
            }
        }
        AccessibilityNodeInfo geo = c != null ? c : n;
        if (clickCenter(geo)) return "无障碍手势点中心" + (c == null ? "（未找到可点祖先，退回按坐标）" : "");
        return null;
    }

    /** 类名去包名（android.widget.TextView → TextView；少占字数、好读）。 */
    private static String simpleClass(AccessibilityNodeInfo n) {
        CharSequence cn = n == null ? null : n.getClassName();
        String s = cn == null ? "" : cn.toString();
        int i = s.lastIndexOf('.');
        return i >= 0 ? s.substring(i + 1) : s;
    }

    /** 截断过长文本（单条正文/描述最多 120 字）。 */
    private static String clip(String s, int max) {
        String t = s == null ? "" : s;
        return t.length() <= max ? t : t.substring(0, max) + "…";
    }

    /**
     * 【2027-01-01 加·完整节点树】按层级缩进输出当前窗口控件树：
     *   [深度] 类名 text="..." desc="..." id=... bounds=[l,t][r,b] clickable=... scrollable=... editable=...
     * 与 screenText 的扁平列表互补：看父子包含关系、哪个容器才是真可点区域时用。
     */
    public String dumpTree(int maxChars) {
        XiaoyuAccessibilityService s = inst();
        if (s == null) return "";
        AccessibilityNodeInfo root = s.getRootInActiveWindow();
        if (root == null) return "";
        StringBuilder out = new StringBuilder();
        CharSequence pn = root.getPackageName();
        if (pn != null) out.append("当前屏幕：").append(pn).append("（控件树，缩进=层级）\n");
        Deque<Object[]> stack = new ArrayDeque<>();
        stack.push(new Object[]{root, 0});
        int seen = 0;
        while (!stack.isEmpty() && seen < 400 && out.length() < maxChars) {
            Object[] it = stack.pop();
            AccessibilityNodeInfo n = (AccessibilityNodeInfo) it[0];
            int depth = (Integer) it[1];
            if (n == null) continue;
            seen++;
            Rect b = new Rect();
            n.getBoundsInScreen(b);
            StringBuilder line = new StringBuilder();
            for (int k = 0; k < Math.min(depth, 12); k++) line.append("  ");
            line.append("[").append(depth).append("] ").append(simpleClass(n));
            CharSequence t = n.getText();
            if (t != null && t.length() > 0) line.append(" text=\"").append(clip(t.toString().replace("\n", " "), 80)).append("\"");
            CharSequence d = n.getContentDescription();
            if (d != null && d.length() > 0) line.append(" desc=\"").append(clip(d.toString().replace("\n", " "), 80)).append("\"");
            String vid = n.getViewIdResourceName();
            if (vid != null && !vid.isEmpty()) line.append(" id=").append(vid);
            line.append(" bounds=[").append(b.left).append(",").append(b.top).append("][")
                    .append(b.right).append(",").append(b.bottom).append("]")
                    .append(" clickable=").append(n.isClickable())
                    .append(" scrollable=").append(n.isScrollable())
                    .append(" editable=").append(n.isEditable());
            out.append(line).append("\n");
            for (int i = n.getChildCount() - 1; i >= 0; i--) {
                AccessibilityNodeInfo c = n.getChild(i);
                if (c != null) stack.push(new Object[]{c, depth + 1});
            }
        }
        String res = out.toString();
        if (seen >= 400 || out.length() >= maxChars) {
            res += "（已截断——节点/字数到上限；要看更深处可先用 ui_screen_text 或缩小范围）";
        }
        return res;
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

    /**
     * 【2027-01-01 加·先点中目标再输入】ui_type 传了 target 时走这里：
     * 找目标控件 → 优先 ACTION_CLICK（否则手势点中心）→ 等 350ms 让焦点落进去 →
     * 再往焦点输入框 SET_TEXT（失败再剪贴板粘贴）。
     */
    public String typeInto(String targetText, String text, boolean append) {
        XiaoyuAccessibilityService s = inst();
        if (s == null) return "失败：无障碍服务没连上。";
        String target = targetText == null ? "" : targetText.trim();
        if (!target.isEmpty()) {
            AccessibilityNodeInfo t = findByText(target);
            if (t == null) return "失败：屏幕上没找到控件「" + target + "」——先用 ui_screen_text 看现在屏上有什么。";
            String how = clickNode(t);
            if (how == null) return "失败：找到「" + target + "」但点不动（动作和坐标都没生效），先用 ui_screen_text 核对位置。";
            try { Thread.sleep(350); } catch (InterruptedException ignored) {}
        }
        String r = typeText(text, append);
        return r == null ? "失败：当前焦点不在输入框上——先用 ui_click_text 点一下输入框再打字。" : r;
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
