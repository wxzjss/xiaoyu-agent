package com.xiaoyu.agent.mobile.net;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;
import android.os.PowerManager;

/**
 * 【1.1.13 加·回复期间保活】
 *
 * 主人报：「运行过程中，切一下后台到其他界面再切回来就停了。」
 *
 * 原因有两层：
 *   1) 切出前台后进程变成 cached：Android 12+ 会冻结 CPU，部分厂商 ROM 更直接
 *      杀进程 / 断网络 —— 回复线程跑到半路就没了；
 *   2) 低内存时系统会连 Activity 一起销毁重建：在途的那一轮（Turn）原来只挂在
 *      旧 Activity 的字段上，回来时新实例里 activeTurn == null，界面自然「停了」。
 *
 * 这个 Service 只干一件事：回复期间把自己挂成前台服务（常驻通知「小鱼正在回复…」），
 * 把进程提到前台优先级，系统就不会冻结 / 回收它；这一轮一结束（完成 / 失败 / 取消）
 * 立刻 stopForeground + stopSelf，通知同时消失。
 * 第 2 层「Activity 被销毁重建后把在途回合接回来」在 LocalChatActivity.attachLiveTurn()。
 *
 * 顺带持一个 PARTIAL_WAKE_LOCK（10 分钟兜底）：锁屏 / 切后台时 CPU 不休眠，网络流不断；
 * 服务销毁时立刻释放。
 */
public class TurnService extends Service {
    private static final String CHANNEL = "xiaoyu_turn";
    private static final int NOTIFY_ID = 1201;
    private static final long WAKE_TIMEOUT_MS = 10 * 60 * 1000L;

    /** 现在是否还需要保活（start 置 true / stop 置 false，防止 stop 先于 onStartCommand 落地时通知卡住）。 */
    private static volatile boolean wanted;

    private PowerManager.WakeLock wake;

    public static void start(Context c) {
        if (c == null) return;
        wanted = true;
        try {
            Intent i = new Intent(c, TurnService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
            else c.startService(i);
        } catch (Throwable ignored) {
            /* 后台启动被系统拦了也只影响保活，不影响这一轮本身 */
        }
    }

    public static void stop(Context c) {
        wanted = false;
        if (c == null) return;
        try {
            c.stopService(new Intent(c, TurnService.class));
        } catch (Throwable ignored) {
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFY_ID, n,
                        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NOTIFY_ID, n);
            }
        } catch (Throwable ignored) {
        }
        if (!wanted) {
            /* 这一轮在服务真正起来之前就已经结束了：收掉自己，别留一条常驻通知 */
            try {
                stopForeground(true);
            } catch (Throwable ignored) {
            }
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            if (wake == null) {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm != null) {
                    wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "xiaoyu:turn");
                    wake.setReferenceCounted(false);
                    wake.acquire(WAKE_TIMEOUT_MS);
                }
            }
        } catch (Throwable ignored) {
        }
        return START_NOT_STICKY;
    }

    private Notification buildNotification() {
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "回复进行中",
                        NotificationManager.IMPORTANCE_LOW);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
            b = new Notification.Builder(this, CHANNEL);
        } else {
            b = new Notification.Builder(this);
        }
        Intent open = new Intent();
        open.setClassName(this, "com.xiaoyu.agent.mobile.LocalChatActivity");
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, piFlags);
        b.setSmallIcon(getApplicationInfo().icon)
                .setContentTitle("小鱼正在回复…")
                .setContentText("切到别的界面也会继续写完")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setContentIntent(pi);
        return b.build();
    }

    @Override
    public void onDestroy() {
        try {
            if (wake != null && wake.isHeld()) wake.release();
        } catch (Throwable ignored) {
        }
        wake = null;
        try {
            stopForeground(true);
        } catch (Throwable ignored) {
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
