package com.xiaoyu.agent.mobile.tools;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 【2026-12-31 加·定时任务到点广播】
 *
 * AlarmManager 精确闹钟到点 → 这里接管，按任务类型真执行：
 *   · remind    通知提醒 + 界面活着自动把任务文本当主人消息发进会话开跑（LocalChatActivity.autoRunFromAlarm）；
 *   · gestures  经无障碍自动执行手势脚本（tap/swipe/text/back/home/wait，XiaoyuAccessibilityService），
 *               每步间隔 300ms，执行完发通知报 M/N 步；无障碍没开就如实通知"没执行"；
 *   · script    复用 ShellTools.runCommand 真跑一条 shell（App 自身沙箱 uid），结果截断进通知。
 * repeat_min>0 的循环任务在 fire 时已由 AlarmTools 重排下一轮；一次性任务清单里移除。
 * 执行放在 goAsync 后台线程（手势/脚本都可能花几秒），绝不卡主线程。
 */
public final class AlarmFireReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!AlarmTools.ACTION_FIRE.equals(intent.getAction())) return;
        final String id = intent.getStringExtra(AlarmTools.EXTRA_ID);
        if (id == null || id.trim().isEmpty()) return;
        final Context app = context.getApplicationContext();
        final PendingResult pr = goAsync();
        new Thread(() -> {
            try {
                fire(app, id);
            } catch (Throwable ignored) {
            } finally {
                try { pr.finish(); } catch (Throwable ignored) {}
            }
        }, "xiaoyu-alarm-fire").start();
    }

    private void fire(Context ctx, String id) {
        String label = "";
        String type = "remind";
        try {
            // fire 先取任务（一次性会从清单移除；循环已排下一轮），再按类型执行
            JSONObject task = peek(ctx, id);
            if (task == null) return;
            label = task.optString("label", id);
            type = task.optString("type", "remind");
            boolean kept = AlarmTools.fire(ctx, id);

            if ("gestures".equals(type)) {
                runGestures(ctx, task, label, kept);
            } else if ("script".equals(type)) {
                runScript(ctx, task, label, kept);
            } else {
                String text = task.optString("text", "").trim();
                if (text.isEmpty()) text = "（任务没写内容，label=" + label + "）";
                boolean autoRun = com.xiaoyu.agent.mobile.LocalChatActivity.autoRunFromAlarm(text);
                AlarmTools.notify(ctx, "定时任务到点：" + label,
                        text + (autoRun ? "\n——已自动发进会话开跑。" : "\n（聊天界面不在，点开小鱼接着办）")
                                + (kept ? "\n[循环任务，下一轮已排上]" : ""));
            }
        } catch (Throwable t) {
            AlarmTools.notify(ctx, "定时任务执行出错：" + label, String.valueOf(t));
        }
    }

    /** 从清单里读任务本体（fire 可能已把一次性任务移除——所以先 peek 再 fire）。 */
    private JSONObject peek(Context ctx, String id) {
        try {
            java.io.File f = new java.io.File(ctx.getFilesDir(), "alarm-tasks.json");
            if (!f.isFile()) return null;
            java.io.FileInputStream in = new java.io.FileInputStream(f);
            byte[] buf = new byte[(int) f.length()];
            int r = in.read(buf);
            in.close();
            JSONArray arr = new JSONArray(new String(buf, 0, Math.max(0, r), "UTF-8"));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject t = arr.optJSONObject(i);
                if (t != null && id.equals(t.optString("id"))) return t;
            }
        } catch (Throwable ignored) {}
        return null;
    }

    /** 手势脚本：逐步执行，步间隔 300ms；结果（M/N 步）发通知。 */
    private void runGestures(Context ctx, JSONObject task, String label, boolean kept) {
        if (!XiaoyuAccessibilityService.ready()) {
            AlarmTools.notify(ctx, "定时手势没执行：" + label,
                    "无障碍服务没开（或被系统停了）——去系统无障碍设置打开小鱼Agent；"
                            + (kept ? "循环任务下一轮还会试。" : "任务已结束。"));
            return;
        }
        XiaoyuAccessibilityService s = XiaoyuAccessibilityService.inst();
        JSONArray steps = task.optJSONArray("gestures");
        int total = steps == null ? 0 : steps.length();
        int okCount = 0;
        if (s != null && steps != null) {
            for (int i = 0; i < steps.length(); i++) {
                JSONObject st = steps.optJSONObject(i);
                if (st == null) continue;
                String t = st.optString("t", "");
                boolean ok = false;
                try {
                    if ("tap".equals(t)) ok = s.tap((int) st.optLong("x", -1), (int) st.optLong("y", -1));
                    else if ("swipe".equals(t)) ok = s.swipe((int) st.optLong("x1", -1), (int) st.optLong("y1", -1),
                            (int) st.optLong("x2", -1), (int) st.optLong("y2", -1), (int) st.optLong("ms", 400));
                    else if ("text".equals(t)) ok = s.typeText(st.optString("text", ""), st.optBoolean("append", false)) != null;
                    else if ("back".equals(t)) ok = s.global(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_BACK);
                    else if ("home".equals(t)) ok = s.global(android.accessibilityservice.AccessibilityService.GLOBAL_ACTION_HOME);
                    else if ("wait".equals(t)) Thread.sleep(Math.max(50, Math.min(10_000, st.optLong("ms", 500))));
                } catch (Throwable ignored) {}
                if (ok || "wait".equals(t)) okCount++;
                try { Thread.sleep(300); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
            }
        }
        AlarmTools.notify(ctx, "定时手势已执行：" + label,
                "共 " + total + " 步，成功 " + okCount + " 步" + (kept ? "（循环任务，下一轮已排上）" : "") + "。");
    }

    /** 定时脚本：复用 run_command 同一条 shell 路（App 自身沙箱 uid），结果截断进通知。 */
    private void runScript(Context ctx, JSONObject task, String label, boolean kept) {
        String command = task.optString("command", "").trim();
        if (command.isEmpty()) {
            AlarmTools.notify(ctx, "定时脚本没执行：" + label, "任务里没写 command。");
            return;
        }
        String out = com.xiaoyu.agent.mobile.self.ShellTools.runCommand(ctx, command,
                task.optString("cwd", ""), task.optLong("timeout_ms", 60_000));
        String brief = out == null ? "" : out.replace('\n', ' ').trim();
        if (brief.length() > 400) brief = brief.substring(0, 400) + "…（完整输出让她用 run_command 重跑细看）";
        AlarmTools.notify(ctx, "定时脚本已执行：" + label, brief + (kept ? " [循环任务，下一轮已排上]" : ""));
    }
}
