package com.xiaoyu.agent.mobile.tools;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import com.xiaoyu.agent.mobile.net.ToolRegistry;
import com.xiaoyu.agent.mobile.net.TurnService;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * 【2026-12-31 加·定时任务（主人令：定时任务 + 闹钟权限 + 定时手势 + 定时脚本）】
 *
 * 三类任务，到点由 {@link AlarmFireReceiver} 真执行：
 *   · remind   到点提醒 + 界面活着自动把任务文本当主人消息发进会话开跑；
 *   · gestures 到点自动执行手势脚本（tap/swipe/text/back/home/wait，经无障碍）——签到、
 *              定期收菜、定时点按钮这类"到点替我动一下"的活；
 *   · script   到点真跑一条 shell 命令（复用 ShellTools.runCommand，App 自身沙箱 uid）。
 * 可带 repeat_min 每隔 N 分钟循环：到点自动排下一轮（fire 时重排，不丢拍）。
 *
 * 权限与可靠性：
 *   · SCHEDULE_EXACT_ALARM（manifest 已声明）：31+ 没有「闹钟和提醒」权限时 schedule_task
 *     会拉系统设置页并如实拒绝，不静默降级成不精确闹钟；
 *   · setExactAndAllowWhileIdle + RTC_WAKEUP：省电模式也能准点；
 *   · 任务清单落盘 filesDir/alarm-tasks.json，重启后 BootReceiver → rescheduleAll 重排；
 *   · 上限 32 个任务（防模型刷屏式注册）。
 */
public final class AlarmTools {

    private AlarmTools() {}

    public static final String ACTION_FIRE = "com.xiaoyu.agent.mobile.ALARM_FIRE";
    public static final String EXTRA_ID = "id";
    private static final String FILE = "alarm-tasks.json";
    private static final int MAX_TASKS = 32;
    private static final long MAX_AHEAD_MS = 30L * 24L * 60L * 60L * 1000L; // 最多定 30 天后

    /* ─────────────────────── 工具 ─────────────────────── */

    public static String schedule(final Context ctx, org.json.JSONObject args) {
        try {
            if (args == null) return "失败：schedule_task 没给参数。";
            long now = System.currentTimeMillis();
            long at = args.optLong("at", 0);
            long delayMin = args.optLong("delay_min", 0);
            if (at <= 0 && delayMin > 0) at = now + delayMin * 60_000L;
            if (at <= 0) return "失败：schedule_task 要么给 at（绝对时间毫秒）要么给 delay_min（几分钟后）。";
            if (at < now) return "失败：at 在过去（" + at + " < 现在 " + now + "），不排。";
            if (at - now > MAX_AHEAD_MS) return "失败：最多定到 30 天以后，别定太远。";
            if (!canExact(ctx)) {
                try {
                    ctx.startActivity(new android.content.Intent(
                            android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            android.net.Uri.parse("package:" + ctx.getPackageName()))
                            .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
                } catch (Throwable ignored) {
                    try {
                        ctx.startActivity(new android.content.Intent(
                                android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM)
                                .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK));
                    } catch (Throwable ignored2) {}
                }
                return "失败：还没有「闹钟和提醒」权限（精确闹钟不给就定不准）。"
                        + "已经帮你打开系统设置页——请把「允许设提醒和闹钟」打开，回来再调一次。";
            }

            String type = args.optString("type", "remind").trim();
            if (type.isEmpty()) type = "remind";
            if (!"remind".equals(type) && !"gestures".equals(type) && !"script".equals(type)) {
                return "失败：type 只认 remind（到点提醒/自动开跑）/ gestures（定时手势）/ script（定时脚本）。";
            }
            String label = args.optString("label", "").trim();
            String text = args.optString("text", "").trim();
            org.json.JSONArray gestures = args.optJSONArray("gestures");
            String command = args.optString("command", "").trim();
            String cwd = args.optString("cwd", "").trim();
            long timeoutMs = Math.max(1000, Math.min(600_000, args.optLong("timeout_ms", 60_000)));
            long repeatMin = Math.max(0, Math.min(1440, args.optLong("repeat_min", 0)));

            if ("remind".equals(type) && text.isEmpty()) {
                return "失败：remind 任务要给 text（到点提醒/自动开跑的那句话）。";
            }
            if ("gestures".equals(type)) {
                if (gestures == null || gestures.length() == 0) {
                    return "失败：gestures 任务要给手势步骤数组 gestures，如："
                            + "[{\"t\":\"tap\",\"x\":540,\"y\":1900},{\"t\":\"wait\",\"ms\":800},"
                            + "{\"t\":\"swipe\",\"x1\":540,\"y1\":1600,\"x2\":540,\"y2\":600,\"ms\":400}]"
                            + "，t 可选 tap/swipe/text/back/home/wait。";
                }
                for (int i = 0; i < gestures.length(); i++) {
                    JSONObject st = gestures.optJSONObject(i);
                    if (st == null) return "失败：gestures 第 " + (i + 1) + " 步不是对象。";
                    String t = st.optString("t", "");
                    if (!"tap".equals(t) && !"swipe".equals(t) && !"text".equals(t)
                            && !"back".equals(t) && !"home".equals(t) && !"wait".equals(t)) {
                        return "失败：gestures 第 " + (i + 1) + " 步 t 只认 tap/swipe/text/back/home/wait。";
                    }
                }
            }
            if ("script".equals(type) && command.isEmpty()) {
                return "失败：script 任务要给 command（到点跑的 shell 命令，App 自身沙箱 uid）。";
            }

            JSONArray tasks = load(ctx);
            if (tasks.length() >= MAX_TASKS) {
                return "失败：定时任务已有 " + tasks.length() + " 个（上限 " + MAX_TASKS
                        + "）——先用 cancel_task 清掉不要的再排。";
            }
            String id = "a" + Long.toString(now, 36) + (int) (Math.random() * 900 + 100);
            JSONObject t = new JSONObject();
            t.put("id", id);
            t.put("at", at);
            t.put("type", type);
            if (!label.isEmpty()) t.put("label", label);
            if (!text.isEmpty()) t.put("text", text);
            if (gestures != null) t.put("gestures", gestures);
            if (!command.isEmpty()) t.put("command", command);
            if (!cwd.isEmpty()) t.put("cwd", cwd);
            if ("script".equals(type)) t.put("timeout_ms", timeoutMs);
            if (repeatMin > 0) t.put("repeat_min", repeatMin);
            t.put("created", now);
            tasks.put(t);
            save(ctx, tasks);
            scheduleAlarm(ctx, id, at);
            String when = new java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.CHINA)
                    .format(new java.util.Date(at));
            return "已排上：" + (label.isEmpty() ? id : label) + "（" + type + "）· " + when
                    + (repeatMin > 0 ? "，之后每 " + repeatMin + " 分钟循环" : "")
                    + "。id=" + id + "（取消用 cancel_task）。到点用 list_tasks 核对。";
        } catch (Throwable t) {
            return "失败：schedule_task 出错（" + String.valueOf(t) + "）。";
        }
    }

    public static String list(final Context ctx) {
        try {
            JSONArray tasks = load(ctx);
            if (tasks.length() == 0) return "现在没有定时任务。";
            StringBuilder sb = new StringBuilder("定时任务 ").append(tasks.length()).append(" 个：\n");
            java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.CHINA);
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                sb.append("· ").append(f.format(new java.util.Date(t.optLong("at")))).append("  ")
                        .append(t.optString("type")).append("  ")
                        .append(t.optString("label", t.optString("text", t.optString("command", "")))
                                .replace("\n", " ").trim());
                if (t.optLong("repeat_min", 0) > 0) sb.append("  [每 ").append(t.optLong("repeat_min")).append(" 分钟]");
                sb.append("  id=").append(t.optString("id")).append("\n");
            }
            return sb.toString();
        } catch (Throwable t) {
            return "失败：list_tasks 出错（" + String.valueOf(t) + "）。";
        }
    }

    public static String cancel(final Context ctx, String id) {
        try {
            JSONArray tasks = load(ctx);
            JSONArray out = new JSONArray();
            boolean hit = false;
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t != null && id.equals(t.optString("id"))) { hit = true; continue; }
                if (t != null) out.put(t);
            }
            if (!hit) return "失败：没有 id=" + id + " 的定时任务（用 list_tasks 核对）。";
            save(ctx, out);
            cancelAlarm(ctx, id);
            return "已取消 id=" + id + "。";
        } catch (Throwable t) {
            return "失败：cancel_task 出错（" + String.valueOf(t) + "）。";
        }
    }

    /* ─────────────────────── 到点执行（AlarmFireReceiver 调） ─────────────────────── */

    /** 返回 true=任务仍保留（循环任务已排下一轮）；false=一次性任务已移除。 */
    public static boolean fire(Context ctx, String id) {
        JSONObject task = null;
        JSONArray rest = new JSONArray();
        try {
            JSONArray tasks = load(ctx);
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                if (id.equals(t.optString("id"))) task = t;
                else rest.put(t);
            }
            if (task == null) return false;
            long repeatMin = task.optLong("repeat_min", 0);
            if (repeatMin > 0) {
                long next = System.currentTimeMillis() + repeatMin * 60_000L;
                task.put("at", next);
                rest.put(task);
                save(ctx, rest);
                scheduleAlarm(ctx, id, next);
            } else {
                save(ctx, rest);
            }
        } catch (Throwable ignored) {}
        return task != null && task.optLong("repeat_min", 0) > 0;
    }

    /* ─────────────────────── 重启后重排 ─────────────────────── */

    public static void rescheduleAll(Context ctx) {
        try {
            JSONArray tasks = load(ctx);
            long now = System.currentTimeMillis();
            boolean changed = false;
            for (int i = 0; i < tasks.length(); i++) {
                JSONObject t = tasks.optJSONObject(i);
                if (t == null) continue;
                String id = t.optString("id");
                long at = t.optLong("at");
                long repeatMin = t.optLong("repeat_min", 0);
                if (repeatMin > 0) {
                    long next = now + repeatMin * 60_000L;
                    t.put("at", next);
                    changed = true;
                    scheduleAlarm(ctx, id, next);
                } else if (at > now) {
                    scheduleAlarm(ctx, id, at);
                } else {
                    changed = true; // 错过的一次性任务：丢弃（重启已经说明主人不在意即时性）
                }
            }
            if (changed) save(ctx, tasks);
        } catch (Throwable ignored) {}
    }

    /* ─────────────────────── 闹钟与清单存取 ─────────────────────── */

    private static void scheduleAlarm(Context ctx, String id, long at) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, id.hashCode(),
                    fireIntent(ctx, id),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            if (Build.VERSION.SDK_INT >= 31 && !am.canScheduleExactAlarms()) {
                am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi); // 退而求其次（分钟级误差），不静默假装精确
            } else {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (Throwable ignored) {}
    }

    private static void cancelAlarm(Context ctx, String id) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            if (am == null) return;
            am.cancel(PendingIntent.getBroadcast(ctx, id.hashCode(), fireIntent(ctx, id),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        } catch (Throwable ignored) {}
    }

    private static Intent fireIntent(Context ctx, String id) {
        Intent i = new Intent(ctx, AlarmFireReceiver.class);
        i.setAction(ACTION_FIRE);
        i.putExtra(EXTRA_ID, id);
        return i;
    }

    private static boolean canExact(Context ctx) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am == null || am.canScheduleExactAlarms();
    }

    private static File file(Context ctx) {
        return new File(ctx.getFilesDir(), FILE);
    }

    private static JSONArray load(Context ctx) {
        try {
            File f = file(ctx);
            if (!f.isFile()) return new JSONArray();
            FileInputStream in = new FileInputStream(f);
            byte[] buf = new byte[(int) f.length()];
            int read = in.read(buf);
            in.close();
            String s = new String(buf, 0, Math.max(0, read), StandardCharsets.UTF_8);
            return new JSONArray(s);
        } catch (Throwable t) {
            return new JSONArray();
        }
    }

    private static void save(Context ctx, JSONArray tasks) {
        try {
            FileOutputStream out = new FileOutputStream(file(ctx));
            out.write(tasks.toString().getBytes(StandardCharsets.UTF_8));
            out.close();
        } catch (Throwable ignored) {}
    }

    /** 通知壳统一走 TurnService（失败不影响任务本身）。 */
    static void notify(Context ctx, String title, String body) {
        try { TurnService.notifyCustom(ctx, title, body); } catch (Throwable ignored) {}
    }

    /* ─────────────────────── 工具注册（buildRegistry 调） ─────────────────────── */

    public static java.util.List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(final Context ctx) {
        java.util.List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> out = new java.util.ArrayList<>();
        out.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "schedule_task"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("schedule_task",
                        "排一个**到点自动执行**的任务（精确闹钟）。三类："
                                + "① remind 到点提醒，界面活着会自动把 text 当主人消息发进会话开跑；"
                                + "② gestures 定时手势——到点自动替主人点/滑/打字（steps 数组，t 可选 "
                                + "tap/swipe/text/back/home/wait，经无障碍执行；适合签到、定时收菜、定时点按钮、帮主人挂机操作）；"
                                + "③ script 定时脚本——到点真跑一条 shell 命令（command，走 run_command 同一条路），结果发通知。"
                                + "repeat_min 给了就每隔 N 分钟循环（到点自动排下一轮）。"
                                + "「闹钟和提醒」权限没给会自动打开系统设置页，给完再调。最多同时 32 个任务。",
                        ToolRegistry.props(
                                "delay_min", ToolRegistry.num("几分钟后执行（与 at 二选一，简单场景用它）"),
                                "at", ToolRegistry.num("绝对时间毫秒（与 delay_min 二选一，最远 30 天后）"),
                                "type", ToolRegistry.str("remind / gestures / script，默认 remind"),
                                "text", ToolRegistry.str("remind：到点提醒/自动开跑的那句话"),
                                "gestures", ToolRegistry.str("gestures：手势步骤数组 JSON，如 [{\"t\":\"tap\",\"x\":540,\"y\":1900},{\"t\":\"wait\",\"ms\":800}]"),
                                "command", ToolRegistry.str("script：到点跑的 shell 命令"),
                                "cwd", ToolRegistry.str("script：工作目录（可选）"),
                                "timeout_ms", ToolRegistry.num("script：超时毫秒（可选，默认 60000，最长 600000）"),
                                "repeat_min", ToolRegistry.num("每隔几分钟循环（可选，0=一次性，上限 1440）"),
                                "label", ToolRegistry.str("任务名（可选，通知里显示）")),
                        new String[0]);
            }
            @Override public String run(JSONObject args) { return schedule(ctx, args); }
        });
        out.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "list_tasks"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("list_tasks",
                        "列出现在排着的全部定时任务（时间/类型/内容/是否循环/id）。",
                        ToolRegistry.props(), new String[0]);
            }
            @Override public String run(JSONObject args) { return list(ctx); }
        });
        out.add(new com.xiaoyu.agent.mobile.net.ToolRegistry.Tool() {
            @Override public String name() { return "cancel_task"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("cancel_task",
                        "取消一个定时任务（按 id；id 用 list_tasks 查）。",
                        ToolRegistry.props(
                                "id", ToolRegistry.str("要取消的任务 id")),
                        "id");
            }
            @Override public String run(JSONObject args) { return cancel(ctx, args == null ? "" : args.optString("id", "").trim()); }
        });
        return out;
    }
}
