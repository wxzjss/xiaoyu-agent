package com.xiaoyu.agent.mobile.tools;

import android.content.Context;

import com.xiaoyu.agent.mobile.net.ToolRegistry;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * 【2026-12-31 加·屏幕操作工具（ui_*）】
 *
 * 主人令：「解决这个问题」——她之前只会看（截图）不会动（点/滑/打字），
 * 也没有"读屏幕文字"的通道。这一套走无障碍服务（XiaoyuAccessibilityService，
 * canRetrieveWindowContent + canPerformGestures，主人亲手在系统页开启才生效）：
 *   · ui_screen_size  真实分辨率（截图被缩到长边 ≤1280，点坐标前先拿它换算）
 *   · ui_screen_text  读整屏控件文字（带可点标记、中心坐标、bounds、clickable/scrollable、类名）
 *   · ui_dump_tree    完整控件树（层级缩进 + bounds/text/desc/id/clickable/scrollable）
 *   · ui_click_text   按文字找控件并点它（优先无障碍 ACTION_CLICK，沿父链找可点容器；不行才退回坐标）
 *   · ui_type         往当前焦点输入框打字（SET_TEXT 优先，剪贴板粘贴兜底）
 *   · ui_tap / ui_swipe  真实像素坐标代点/滑动
 *   · ui_back / ui_home  全局键
 * 无障碍没开时全部如实拒绝并给引导，绝不静默装成功。
 */
public final class UiOpTools {

    private UiOpTools() {}

    private static final String NO_A11Y =
            "失败：无障碍服务没开（或还没连上）。去设置页点「去开无障碍」，"
                    + "在系统设置里打开小鱼Agent 的无障碍开关，回来再调一次。";

    public static List<ToolRegistry.Tool> tools(final Context ctx) {
        List<ToolRegistry.Tool> out = new ArrayList<>();

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_screen_size"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_screen_size",
                        "拿手机屏幕的**真实像素分辨率**（宽×高）。截图为了省 token 被缩到长边 ≤1280，"
                                + "你在图上看出来的坐标不是真实坐标——先用这个换算比例，再用 ui_tap/ui_swipe。",
                        ToolRegistry.props(), new String[0]);
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                android.util.DisplayMetrics dm = ctx.getResources().getDisplayMetrics();
                return "真实分辨率：" + dm.widthPixels + " × " + dm.heightPixels
                        + "（密度 " + dm.densityDpi + " dpi）。"
                        + "截图长边被缩到 ≤1280：换算比例 = 真实长边 / 截图长边，图上坐标 × 比例就是真实坐标。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_screen_text"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_screen_text",
                        "读**当前屏幕**上的控件文字（无障碍控件树，不是 OCR）：每行一条，"
                                + "带 [可点] 标记、中心坐标、bounds=[左,上][右,下]、clickable/scrollable 布尔、类名。"
                                + "想找按钮/入口/确认该点哪，先读这个，再 ui_click_text 按文字点，或 ui_tap 按坐标点。"
                                + "bounds 比中心坐标可靠时（容器很大/http节点），模型可自己按 bounds 算点哪；"
                                + "要看父子包含关系用 ui_dump_tree。需要无障碍。",
                        ToolRegistry.props(
                                "max_chars", ToolRegistry.num("最多返回多少字（默认 4000）")),
                        new String[0]);
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                XiaoyuAccessibilityService s = XiaoyuAccessibilityService.inst();
                int cap = Math.max(500, Math.min(12000, (int) (args == null ? 4000 : args.optLong("max_chars", 4000))));
                String t = s.screenText(cap);
                return t.isEmpty() ? "失败：读不到当前窗口内容（可能是锁屏或系统限制页）。" : t;
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_dump_tree"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_dump_tree",
                        "输出当前屏幕**完整控件树**（层级缩进）：类名、text/desc、resource-id、"
                                + "bounds、clickable/scrollable/editable 布尔。ui_screen_text 是扁平列表，"
                                + "看不出父子包含关系时用这个分析界面结构（哪个容器才是真可点区域）。需要无障碍。",
                        ToolRegistry.props(
                                "max_chars", ToolRegistry.num("最多返回多少字（默认 6000）")),
                        new String[0]);
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                XiaoyuAccessibilityService s = XiaoyuAccessibilityService.inst();
                int cap = Math.max(500, Math.min(16000, (int) (args == null ? 6000 : args.optLong("max_chars", 6000))));
                String t = s.dumpTree(cap);
                return t.isEmpty() ? "失败：读不到当前窗口内容（可能是锁屏或系统限制页）。" : t;
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_click_text"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_click_text",
                        "按**文字**找屏幕上的控件并点它（先找完全相等，没有再找包含）。"
                                + "优先用无障碍动作 ACTION_CLICK（沿父链找可点容器，不依赖坐标换算，最准）；"
                                + "动作不成才退回按节点 bounds 中心发手势点。"
                                + "比如点「妹妹」进聊天、点「发送」。先 ui_screen_text 确认文字存在。需要无障碍。",
                        ToolRegistry.props(
                                "text", ToolRegistry.str("要点的控件文字（如：妹妹 / 发送 / 确定）")),
                        "text");
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                String text = args == null ? "" : args.optString("text", "").trim();
                if (text.isEmpty()) return "失败：ui_click_text 没给 text。";
                XiaoyuAccessibilityService s = XiaoyuAccessibilityService.inst();
                android.view.accessibility.AccessibilityNodeInfo n = s.findByText(text);
                if (n == null) return "失败：屏幕上没找到文字含「" + text + "」的控件——"
                        + "先用 ui_screen_text 看现在屏幕上到底有什么。";
                String how = s.clickNode(n);
                return how != null
                        ? "已点「" + text + "」（" + how + "）。想确认结果再用 ui_screen_text 读一眼或截屏。"
                        : "失败：找到控件但点没生效（可能不在屏幕可视区）——用 ui_screen_text 核对后再试。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_type"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_type",
                        "往**输入框**打字（微信/短信/搜索框都试）。append=false（默认）整段替换，"
                                + "true 在原内容后追加。传了 target 就先找到并点中那个控件（让它拿到焦点），"
                                + "等焦点落进去再输入——微信搜索框这类点了不一定抢焦点的更稳；"
                                + "不传 target 则要求焦点已在输入框里（先 ui_click_text 点一下）。需要无障碍。",
                        ToolRegistry.props(
                                "text", ToolRegistry.str("要输入的文字"),
                                "append", ToolRegistry.str("true=追加在原内容后；默认 false=整段替换"),
                                "target", ToolRegistry.str("可选：目标控件文字（如「搜索」）；给了先点中它再输入")),
                        "text");
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                String text = args == null ? "" : args.optString("text", "");
                if (text.isEmpty()) return "失败：ui_type 没给 text。";
                boolean append = "true".equalsIgnoreCase(args == null ? "" : args.optString("append", "false").trim());
                String target = args == null ? "" : args.optString("target", "").trim();
                XiaoyuAccessibilityService s = XiaoyuAccessibilityService.inst();
                String r = target.isEmpty() ? s.typeText(text, append) : s.typeInto(target, text, append);
                if (r == null) return "失败：当前焦点不在输入框上——先用 ui_click_text 点一下输入框再打字。";
                if (r.startsWith("失败：")) return r;
                return r + "发送要自己点（ui_click_text「发送」或 ui_tap 发送键坐标），别替主人决定发出去。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_tap"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_tap",
                        "按**真实像素坐标**点一下屏幕。坐标先用 ui_screen_size 换算（截图是缩放过的）。需要无障碍。",
                        ToolRegistry.props(
                                "x", ToolRegistry.num("真实像素 X"),
                                "y", ToolRegistry.num("真实像素 Y")),
                        "x", "y");
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                int x = (int) (args == null ? -1 : args.optLong("x", -1));
                int y = (int) (args == null ? -1 : args.optLong("y", -1));
                if (x < 0 || y < 0) return "失败：ui_tap 没给合法 x/y。";
                boolean ok = XiaoyuAccessibilityService.inst().tap(x, y);
                return ok ? "已在 (" + x + "," + y + ") 点了一下。想确认结果再截屏看。"
                        : "失败：手势下发没成（无障碍服务可能被系统打断）——稍等再试。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_swipe"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_swipe",
                        "从 (x1,y1) 滑到 (x2,y2)（真实像素坐标，时长 ms 可选默认 400）。上下滑列表、左右翻页。需要无障碍。",
                        ToolRegistry.props(
                                "x1", ToolRegistry.num("起点 X"), "y1", ToolRegistry.num("起点 Y"),
                                "x2", ToolRegistry.num("终点 X"), "y2", ToolRegistry.num("终点 Y"),
                                "ms", ToolRegistry.num("时长毫秒（可选，默认 400，范围 120~2000）")),
                        "x1", "y1", "x2", "y2");
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                int x1 = (int) (args == null ? -1 : args.optLong("x1", -1));
                int y1 = (int) (args == null ? -1 : args.optLong("y1", -1));
                int x2 = (int) (args == null ? -1 : args.optLong("x2", -1));
                int y2 = (int) (args == null ? -1 : args.optLong("y2", -1));
                int ms = (int) (args == null ? 400 : args.optLong("ms", 400));
                if (x1 < 0 || y1 < 0 || x2 < 0 || y2 < 0) return "失败：ui_swipe 没给合法坐标。";
                boolean ok = XiaoyuAccessibilityService.inst().swipe(x1, y1, x2, y2, ms);
                return ok ? "已从 (" + x1 + "," + y1 + ") 滑到 (" + x2 + "," + y2 + ")。" : "失败：手势下发没成，稍等再试。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_back"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_back",
                        "按一次系统返回键（无障碍全局动作）。需要无障碍。",
                        ToolRegistry.props(), new String[0]);
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                boolean ok = XiaoyuAccessibilityService.inst().global(AccessibilityServiceCompat.GLOBAL_BACK);
                return ok ? "已按返回键。" : "失败：全局动作没成。";
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "ui_home"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("ui_home",
                        "按一次系统主屏键（回到桌面）。需要无障碍。",
                        ToolRegistry.props(), new String[0]);
            }
            @Override public String run(JSONObject args) {
                if (!XiaoyuAccessibilityService.ready()) return NO_A11Y;
                boolean ok = XiaoyuAccessibilityService.inst().global(AccessibilityServiceCompat.GLOBAL_HOME);
                return ok ? "已回主屏。" : "失败：全局动作没成。";
            }
        });

        return out;
    }

    /** 全局动作常量集中处（避免在匿名类里写魔数）。 */
    private static final class AccessibilityServiceCompat {
        static final int GLOBAL_BACK = android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK;
        static final int GLOBAL_HOME = android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME;
    }
}
