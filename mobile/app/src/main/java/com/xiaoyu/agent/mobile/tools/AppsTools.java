package com.xiaoyu.agent.mobile.tools;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.Icon;
import android.os.Build;

import org.json.JSONObject;

import java.text.Collator;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * 【手机应用工具】盘点手机上装了哪些应用、打开某个应用、给应用在桌面建快捷方式。
 *
 * 写法对齐 life/LifeTools 的形制（static tools(ctx) + ToolSpec 匿名类）。
 *
 * 边界写死在工具说明里（别让模型误以为能静默操作桌面）：
 *   · 列应用靠 Manifest 的 QUERY_ALL_PACKAGES（Android 11+ 不声明就只看得见自己）；
 *   · 打开应用走系统启动 Intent，失败只回人话，不硬闯；
 *   · 桌面快捷方式走 ShortcutManager.requestPinShortcut —— 系统必然弹确认框请主人
 *     点「添加」，代码不能静默放图标；是否真放上以后台回执广播为准，没等到回执
 *     就如实说「还没确认」，绝不谎称已放好；
 *   · 普通权限**不能**静默移动/隐藏/删除系统桌面上已有的图标，那要设备管理员
 *     或系统签名权限，本工具做不到，说明里写明。
 */
public final class AppsTools {

    /** list_apps 一次最多回多少条（超了截断并写明总数，防爆上下文）。 */
    private static final int MAX_LIST = 200;
    /** 建桌面快捷方式等系统确认框回执的最长等待。 */
    private static final int SHORTCUT_WAIT_SEC = 60;

    private AppsTools() {
    }

    /* ─────────────────────── 工具声明 ─────────────────────── */

    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(final Context ctx) {
        List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new ToolSpec() {
            public String name() { return "list_apps"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("list_apps",
                        "盘点这台手机上装了哪些能打开的应用：名字 + 包名，按名字排序，一次最多列 "
                                + MAX_LIST + " 个（超了会写明总数并截断）。"
                                + "可选 universe 传 q=关键词，只列名字或包名里含这个词的应用（如 q=微信）。"
                                + "主人问「我手机上装了什么/有没有XX应用」或要打开某个应用前先拿包名时用它。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "q", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：关键词过滤，如 微信 / com.tencent；留空=全部")),
                        new String[0]);
            }

            public String run(JSONObject args) {
                String q = args == null ? "" : args.optString("q", "").trim();
                return listApps(ctx, q);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "open_app"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("open_app",
                        "打开手机上的某个应用，把它切到前台。"
                                + "package_name 一般填包名（先用 list_apps 拿）；填应用名字也认——名字唯一命中就打开，"
                                + "撞名会把候选列出来让你再挑。打不开（没装/没入口）会回人话原因，别假装打开了。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "package_name", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "包名（如 com.tencent.mm）或应用名（如 微信）")),
                        "package_name");
            }

            public String run(JSONObject args) {
                String target = args == null ? "" : args.optString("package_name", "").trim();
                if (target.isEmpty()) return "失败：open_app 没给 package_name——先用 list_apps 看看包名再调。";
                return openApp(ctx, target);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "create_home_shortcut"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("create_home_shortcut",
                        "在手机桌面上给某个应用建一个快捷方式图标。"
                                + "系统会弹确认框请主人点「添加」——代码不能静默放图标，必须主人亲手确认位置；"
                                + "等回执确认真放上了才回成功，没等到就如实说还没确认，绝不谎称已放好。"
                                + "边界：普通权限不能静默移动/隐藏/删除桌面上已有的图标（那要设备管理员或系统签名权限），"
                                + "所以这里只能「新增一个快捷方式」，摆不平已有图标，也藏不掉图标。"
                                + "package_name 填包名（先用 list_apps 拿）；label 可选，不填用应用自己的名字。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "package_name", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "要建快捷方式的应用包名，如 com.tencent.mm"),
                                "label", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：快捷方式上显示的名字；不填用应用名")),
                        "package_name");
            }

            public String run(JSONObject args) {
                String pkg = args == null ? "" : args.optString("package_name", "").trim();
                String label = args == null ? "" : args.optString("label", "").trim();
                if (pkg.isEmpty()) return "失败：create_home_shortcut 没给 package_name——先用 list_apps 看看包名再调。";
                return createHomeShortcut(ctx, pkg, label);
            }
        });

        return list;
    }

    private abstract static class ToolSpec
            implements com.xiaoyu.agent.mobile.net.ToolRegistry.Tool {
    }

    /* ─────────────────────── list_apps ─────────────────────── */

    /** 一个可打开的应用（名字 + 包名），给 list_apps / open_app 共用。 */
    private static final class AppItem {
        final String label;
        final String pkg;
        AppItem(String label, String pkg) { this.label = label; this.pkg = pkg; }
    }

    /** 所有带桌面入口（MAIN + LAUNCHER）的应用：按包名去重、按名字（中文 collator）排序。 */
    private static List<AppItem> launchableApps(Context ctx) {
        List<AppItem> out = new ArrayList<>();
        try {
            PackageManager pm = ctx.getPackageManager();
            Intent intent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER);
            List<ResolveInfo> ris = pm.queryIntentActivities(intent, 0);
            if (ris == null) return out;
            Set<String> seen = new HashSet<>();
            for (ResolveInfo ri : ris) {
                if (ri.activityInfo == null) continue;
                String pkg = ri.activityInfo.packageName;
                if (pkg == null || pkg.isEmpty() || !seen.add(pkg)) continue;
                String label = "";
                try {
                    CharSequence cs = ri.loadLabel(pm);
                    label = cs == null ? "" : cs.toString().trim();
                } catch (Throwable ignored) {}
                if (label.isEmpty()) label = pkg;
                out.add(new AppItem(label, pkg));
            }
            final Collator collator = Collator.getInstance(Locale.CHINA);
            Collections.sort(out, new Comparator<AppItem>() {
                @Override public int compare(AppItem a, AppItem b) {
                    int c = collator.compare(a.label, b.label);
                    return c != 0 ? c : a.pkg.compareTo(b.pkg);
                }
            });
        } catch (Throwable e) {
            /* 查不到就回空表，上层写明原因；不抛 */
        }
        return out;
    }

    private static String listApps(Context ctx, String q) {
        List<AppItem> all = launchableApps(ctx);
        if (all.isEmpty()) {
            return "失败：没列出任何可打开的应用（这台手机的桌面入口列表是空的，或者系统不让查）。"
                    + "别猜主人装了什么，如实告诉主人这次没盘到。";
        }
        String needle = q == null ? "" : q.toLowerCase(Locale.CHINA);
        List<AppItem> hit = new ArrayList<>();
        for (AppItem a : all) {
            if (needle.isEmpty()
                    || a.label.toLowerCase(Locale.CHINA).contains(needle)
                    || a.pkg.toLowerCase(Locale.CHINA).contains(needle)) {
                hit.add(a);
            }
        }
        if (hit.isEmpty()) {
            return "没找到含「" + q + "」的应用（共 " + all.size() + " 个可打开的应用）。"
                    + "换个词再试，或者不带 q 看全表。";
        }
        int show = Math.min(hit.size(), MAX_LIST);
        StringBuilder sb = new StringBuilder();
        sb.append("手机上能打开的应用共 ").append(hit.size()).append(" 个")
                .append(needle.isEmpty() ? "" : "（按「" + q + "」过滤后）")
                .append("，按名字排序：\n");
        for (int i = 0; i < show; i++) {
            AppItem a = hit.get(i);
            sb.append(a.label).append("（").append(a.pkg).append("）");
            if (i + 1 < show) sb.append("；");
        }
        if (hit.size() > show) {
            sb.append("\n（只列前 ").append(show).append(" 个，全表 ").append(hit.size())
                    .append(" 个；带 q 关键词能缩小范围再看。）");
        }
        return sb.toString();
    }

    /* ─────────────────────── open_app ─────────────────────── */

    private static String openApp(Context ctx, String target) {
        PackageManager pm = ctx.getPackageManager();
        // 1) 直接当包名：getLaunchIntentForPackage 能拿到入口就打开
        Intent launch = null;
        try { launch = pm.getLaunchIntentForPackage(target); } catch (Throwable ignored) {}
        String pkg = target;
        String label = target;
        if (launch == null) {
            // 2) 当应用名找：唯一命中才开，撞名列候选
            List<AppItem> byName = new ArrayList<>();
            for (AppItem a : launchableApps(ctx)) {
                if (a.label.equals(target) || a.label.equalsIgnoreCase(target)) byName.add(a);
            }
            if (byName.isEmpty()) {
                for (AppItem a : launchableApps(ctx)) {
                    if (a.label.toLowerCase(Locale.CHINA).contains(target.toLowerCase(Locale.CHINA))) byName.add(a);
                }
            }
            if (byName.isEmpty()) {
                return "失败：找不到「" + target + "」这个应用（"
                        + "按包名和按名字都没命中带桌面入口的应用）。"
                        + "先用 list_apps 确认它在不在、包名是什么，再打开。";
            }
            if (byName.size() > 1) {
                StringBuilder cand = new StringBuilder("找到好几个都沾边，先挑一个明确的再调 open_app：");
                for (AppItem a : byName) cand.append("\n· ").append(a.label).append("（").append(a.pkg).append("）");
                return cand.toString();
            }
            pkg = byName.get(0).pkg;
            label = byName.get(0).label;
            try { launch = pm.getLaunchIntentForPackage(pkg); } catch (Throwable ignored) {}
            if (launch == null) {
                return "失败：「" + label + "」在列表里，但系统没给它桌面启动入口，打不开。"
                        + "如实告诉主人一声，别假装打开了。";
            }
        } else {
            try {
                CharSequence cs = pm.getApplicationLabel(pm.getApplicationInfo(target, 0));
                if (cs != null) label = cs.toString();
            } catch (Throwable ignored) {}
        }
        try {
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(launch);
        } catch (Throwable e) {
            return "失败：想打开「" + label + "（" + pkg + "）」但系统拦下了（"
                    + (e.getMessage() == null ? e.toString() : e.getMessage()) + "）。"
                    + "如实告诉主人这次没打开，别假装。";
        }
        return "已打开「" + label + "（" + pkg + "）」，它现在切到前台了。";
    }

    /* ─────────────────────── create_home_shortcut ─────────────────────── */

    private static String createHomeShortcut(final Context ctx, final String pkg, String labelArg) {
        if (Build.VERSION.SDK_INT < 26) {
            return "失败：这台手机系统版本太老（Android 8 以下），没有这种桌面快捷方式的官方入口。"
                    + "请主人手动操作：回桌面找到这个应用，长按图标一般能选「添加快捷方式」。";
        }
        final PackageManager pm = ctx.getPackageManager();
        Intent launch;
        try {
            launch = pm.getLaunchIntentForPackage(pkg);
        } catch (Throwable e) {
            launch = null;
        }
        if (launch == null) {
            return "失败：「" + pkg + "」没有可打开的应用入口（包名写错了、没装、或这个应用没有桌面图标），"
                    + "快捷方式建不了。先用 list_apps 确认包名再调。";
        }
        ShortcutManager sm;
        try {
            sm = (ShortcutManager) ctx.getSystemService(Context.SHORTCUT_SERVICE);
        } catch (Throwable e) {
            sm = null;
        }
        if (sm == null) {
            return "失败：这台手机没有 ShortcutManager，建不了桌面快捷方式。如实告诉主人一声。";
        }
        boolean supported;
        try { supported = sm.isRequestPinShortcutSupported(); } catch (Throwable e) { supported = false; }
        if (!supported) {
            return "失败：这台手机的桌面不支持「请求添加快捷方式」（多半是厂商桌面把这个开关关了）。"
                    + "请主人手动添加：桌面上找到这个应用的图标，长按看有没有「添加快捷方式」。";
        }
        String label = labelArg;
        if (label == null || label.trim().isEmpty()) {
            label = appLabel(ctx, pkg);
        }
        final String shortcutId = "app-" + pkg;
        // 已经放过就别重复弹框
        try {
            List<ShortcutInfo> pinned = sm.getPinnedShortcuts();
            if (pinned != null) {
                for (ShortcutInfo si : pinned) {
                    if (shortcutId.equals(si.getId())) {
                        return "桌面上已经有「" + label + "」的快捷方式了，不用再放一个。";
                    }
                }
            }
        } catch (Throwable ignored) {}

        Icon icon = appIcon(ctx, pkg);
        Intent intent = new Intent(launch);
        intent.setAction(Intent.ACTION_MAIN);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        ShortcutInfo info = new ShortcutInfo.Builder(ctx, shortcutId)
                .setShortLabel(label)
                .setLongLabel(label)
                .setIcon(icon)
                .setIntent(intent)
                .build();

        // 回执广播：系统弹确认框、主人点了「添加」之后才发这个回调；以此为准，不抢先报成功。
        final String action = "com.xiaoyu.agent.mobile.PIN_SHORTCUT_RESULT." + pkg;
        final CountDownLatch latch = new CountDownLatch(1);
        final boolean[] got = {false};
        BroadcastReceiver receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                if (i != null && shortcutId.equals(i.getStringExtra("xiaoyu_shortcut_id"))) {
                    got[0] = true;
                }
                latch.countDown();
            }
        };
        IntentFilter filter = new IntentFilter(action);
        try {
            if (Build.VERSION.SDK_INT >= 33) {
                ctx.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                ctx.registerReceiver(receiver, filter);
            }
        } catch (Throwable e) {
            return "失败：快捷方式回执没挂上（" + (e.getMessage() == null ? e.toString() : e.getMessage())
                    + "），这次不建了——建了也确认不了到底放没放上。";
        }
        try {
            Intent cb = new Intent(action);
            cb.setPackage(ctx.getPackageName());
            cb.putExtra("xiaoyu_shortcut_id", shortcutId);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent callbackPi = PendingIntent.getBroadcast(ctx, shortcutId.hashCode(), cb, piFlags);
            boolean requested;
            try {
                requested = sm.requestPinShortcut(info, callbackPi.getIntentSender());
            } catch (Throwable e) {
                return "失败：建快捷方式的请求被系统拒了（" + (e.getMessage() == null ? e.toString() : e.getMessage())
                        + "）。如实告诉主人卡在哪，别当已放好。";
            }
            if (!requested) {
                return "失败：系统没接受这个建快捷方式的请求（当前桌面可能不允许，或上一个确认框还没处理完）。"
                        + "如实告诉主人卡点，别当已放好。";
            }
            boolean finished;
            try {
                finished = latch.await(SHORTCUT_WAIT_SEC, TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                finished = false;
            }
            if (!finished) {
                return "已弹出系统确认框，但 " + SHORTCUT_WAIT_SEC + " 秒内没等到放好的回执——"
                        + "可能主人还没点「添加」、或桌面没真正放上，别当已经放好。"
                        + "请主人看一眼桌面确认，并告诉主人等他确认后再说。";
            }
            if (!got[0]) {
                return "系统回了一个结果，但不是「" + label + "」这个快捷方式的回执，没法确认放上没有。"
                        + "请主人看一眼桌面再下结论。";
            }
            return "桌面快捷方式「" + label + "」已放好（系统回执确认过）。位置由主人在确认框里定的。";
        } finally {
            try { ctx.unregisterReceiver(receiver); } catch (Throwable ignored) {}
        }
    }

    private static String appLabel(Context ctx, String pkg) {
        try {
            PackageManager pm = ctx.getPackageManager();
            CharSequence cs = pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0));
            if (cs != null && !cs.toString().trim().isEmpty()) return cs.toString().trim();
        } catch (Throwable ignored) {}
        return pkg;
    }

    /** 目标应用图标：能拿到 drawable 就栅格成 bitmap；不行就用包名图标兜底。 */
    private static Icon appIcon(Context ctx, String pkg) {
        try {
            Drawable d = ctx.getPackageManager().getApplicationIcon(pkg);
            if (d != null) {
                int w = d.getIntrinsicWidth() > 0 ? d.getIntrinsicWidth() : 192;
                int h = d.getIntrinsicHeight() > 0 ? d.getIntrinsicHeight() : 192;
                Bitmap bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888);
                Canvas canvas = new Canvas(bmp);
                d.setBounds(0, 0, w, h);
                d.draw(canvas);
                return Icon.createWithBitmap(bmp);
            }
        } catch (Throwable ignored) {}
        try {
            return Icon.createWithResource(ctx, ctx.getApplicationInfo().icon);
        } catch (Throwable ignored) {}
        return Icon.createWithResource(ctx, ctx.getApplicationInfo().icon);
    }
}
