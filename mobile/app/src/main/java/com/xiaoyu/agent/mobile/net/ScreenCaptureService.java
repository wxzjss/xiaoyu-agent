package com.xiaoyu.agent.mobile.net;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.media.projection.MediaProjection;
import android.os.Build;
import android.os.IBinder;

/**
 * 【1.1.108 加·三档截屏的前台服务壳】
 *
 * 半自动（每次授权截一张）/ 全自动（授权窗口内随时截）/ 实时（授权窗口内连续定帧）
 * 三档都先经系统 MediaProjection 授权框，拿到授权码后由 LocalChatActivity 里的
 * 投屏会话真正抓帧。这一层只做三件事：
 *   1) 在最短时间里把自己挂成 mediaProjection 前台服务（Android 14 的硬规矩：拿到
 *      授权码后必须立刻 startForeground，否则系统直接回收授权）；
 *   2) 屏幕上常驻一条「小鱼正在看屏幕…」——消费者录屏时系统本来就会放录制图标，
 *      这条是小鱼自己的明示，关掉录屏即消失，绝不静默偷看；
 *   3) 授权被系统/layout 变更作废时（回调）立刻 stopSelf，不留僵尸服务。
 *
 * 抓帧本身（VirtualDisplay + ImageReader）在 LocalChatActivity 的 ScreenCap 内部类里，
 * 因为它要跟工具 latch、会话落盘、主线程弹窗共用一堆 Activity 状态，放独立 Service
 * 里反而要跨进程传状态，得不偿失。Service 只持有「这次授权窗口还活着没」的开关。
 */
public class ScreenCaptureService extends Service {
    /** 前台通知渠道（低级，不弹横幅；录屏图标本身才是系统明示）。 */
    private static final String CHANNEL = "xiaoyu_screen";
    private static final int NOTIFY_ID = 1401;

    /** 现在是否还有一个有效的截屏授权窗口开着（start 置 true / 停/回调置 false）。 */
    private static volatile boolean windowOpen;
    /** 当前服务实例（回调作废时由 Activity 侧经此停掉自己）。 */
    private static volatile ScreenCaptureService self;
    /**
     * 【2026-12-31 加·前台挂好闩锁】Android 14 上 getMediaProjection 之前必须已有
     * mediaProjection 类型前台服务**真正挂上前台**（startForeground 跑完才算）。
     * begin() 换一把新闩锁 → onStartCommand 挂前台完成后 countDown →
     * Activity 侧 awaitForegroundStarted 等它，等到才建投影会话。
     */
    private static volatile java.util.concurrent.CountDownLatch fgLatch =
            new java.util.concurrent.CountDownLatch(1);

    public static boolean isWindowOpen() { return windowOpen; }

    /** begin() 之后等 onStartCommand 真正 startForeground（最多等 timeoutMs）。 */
    public static boolean awaitForegroundStarted(long timeoutMs) {
        java.util.concurrent.CountDownLatch l = fgLatch;
        if (l == null) return false;
        try {
            return l.await(timeoutMs, java.util.concurrent.TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    /** Activity 授权回来后立刻调用：把服务挂上前台（必须在拿到 MediaProjection 之前）。 */
    public static void begin(android.content.Context c) {
        if (c == null) return;
        windowOpen = true;
        /* 每个授权窗口换一把新闩锁；旧窗口残留的 countDown 不会误放开新等待 */
        fgLatch = new java.util.concurrent.CountDownLatch(1);
        try {
            Intent i = new Intent(c, ScreenCaptureService.class);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i);
            else c.startService(i);
        } catch (Throwable ignored) {
            /* 后台拉起被拒只影响保活壳，抓帧那次能不能成由 Activity 等前台超时判定 */
        }
    }

    /** 截完/作废：停服务并关窗。 */
    public static void end(android.content.Context c) {
        windowOpen = false;
        if (c == null) return;
        try { c.stopService(new Intent(c, ScreenCaptureService.class)); } catch (Throwable ignored) {}
    }

    /** 系统作废授权（旋转/模式变化让旧 VirtualDisplay 失效）时由 Activity 调到这里关窗。 */
    public static void invalidate() {
        windowOpen = false;
        ScreenCaptureService s = self;
        if (s != null) {
            try { s.stopForeground(true); } catch (Throwable ignored) {}
            try { s.stopSelf(); } catch (Throwable ignored) {}
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        self = this;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        try {
            Notification n = buildNotification();
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NOTIFY_ID, n,
                        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION);
            } else {
                startForeground(NOTIFY_ID, n);
            }
            /* 【2026-12-31 加】前台真挂上了：放开等待线程（getMediaProjection 的前置条件已满足） */
            java.util.concurrent.CountDownLatch l = fgLatch;
            if (l != null) l.countDown();
        } catch (Throwable ignored) {
            /* 【2026-12-31 改·挂前台失败不再静默】Android 14 上 startForeground 失败 =
             * 授权作废：放行等待线程（await 会返回 false，Activity 侧如实报错关窗），
             * 不再吞错后让 getMediaProjection 去撞那堵墙。 */
            windowOpen = false;
            java.util.concurrent.CountDownLatch l = fgLatch;
            if (l != null) l.countDown();
            try { stopForeground(true); } catch (Throwable ignored2) {}
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!windowOpen) {
            try { stopForeground(true); } catch (Throwable ignored) {}
            stopSelf();
            return START_NOT_STICKY;
        }
        // START_STICKY：授权窗活着时被回收有机会自拉起（加固，不是永生）。
        return START_STICKY;
    }

    private Notification buildNotification() {
        Notification.Builder b;
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            if (nm != null) {
                NotificationChannel ch = new NotificationChannel(CHANNEL, "看屏幕中",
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
                .setContentTitle("小鱼正在看屏幕…")
                .setContentText("截完就停，也可以点这里回到小鱼")
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setContentIntent(pi);
        return b.build();
    }

    @Override
    public void onDestroy() {
        windowOpen = false;
        if (self == this) self = null;
        try { stopForeground(true); } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
