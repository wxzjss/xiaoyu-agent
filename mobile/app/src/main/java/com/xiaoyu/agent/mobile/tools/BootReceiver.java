package com.xiaoyu.agent.mobile.tools;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

import com.xiaoyu.agent.mobile.net.TurnService;

/**
 * 【防杀加固·开机自启】手机重启后把 TurnService 拉起来一次（前台保活壳）。
 *
 * 依据 / 边界：
 *   · Android 12+ 后台启动前台服务可能被系统直接拒（ForegroundServiceStartNotAllowedException）——
 *     这里 try/catch 全吞，只记一行日志不崩；拒了就拒了，不静默硬闯。
 *   · 这只是「重启后尽快回到保活状态」的加固，不是永生：系统回收、手动划卡、强停仍能杀进程。
 *   · RECEIVE_BOOT_COMPLETED 权限在 Manifest 声明，广播 exported=true 是开机广播的标准写法。
 */
public final class BootReceiver extends BroadcastReceiver {

    private static final String TAG = "XiaoyuBoot";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) return;
        try {
            /* 【2026-12-31 加】重启后把还没到点的定时任务重排上（循环任务从当下重排下一拍） */
            AlarmTools.rescheduleAll(context);
        } catch (Throwable e) {
            Log.w(TAG, "reschedule alarms failed: " + e);
        }
        try {
            TurnService.start(context);
            Log.i(TAG, "boot completed: TurnService.start requested");
        } catch (Throwable e) {
            // 后台启前台服务被拒只记日志，不崩（Android 12+ 的常见情况）
            Log.w(TAG, "boot start TurnService refused: " + e);
        }
    }
}
