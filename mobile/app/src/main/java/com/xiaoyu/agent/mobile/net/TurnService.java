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
    /* 【1.1.108】回复完成提醒走独立渠道（默认重要级，会弹横幅+响一声），跟保活常驻的低级渠道分开 */
    private static final String CH_DONE = "xiaoyu_done";
    private static final String CH_CUSTOM = "xiaoyu_custom";
    private static final int NOTIFY_ID = 1201;
    /* 【1.1.108】完成提醒通知 id 每轮不同（按毫秒打底），避免连发两轮互相顶掉 */
    private static int doneSeq = 0;
    /* 【2027-01-01 改·主人报「息屏后工作进行会断」】10 分钟太短（长任务必断档）——
     * 抬到 30 分钟；每轮开始都会重新 acquire（setForeground/start 链路），够一轮长活。 */
    private static final long WAKE_TIMEOUT_MS = 30 * 60 * 1000L;

    /** 现在是否还需要保活（start 置 true / stop 置 false，防止 stop 先于 onStartCommand 落地时通知卡住）。 */
    private static volatile boolean wanted;
    /** 【1.1.108】小鱼界面现在是不是在前台显示（LocalChatActivity onResume/onPause 维护，纯内存标记不落盘）。
     *  回复完成时：前台就不发提醒（主人正看着，没必要再弹一条），后台/锁屏才发。 */
    private static volatile boolean foreground;
    public static void setForeground(boolean fg) { foreground = fg; }
    public static boolean isForeground() { return foreground; }

    private PowerManager.WakeLock wake;
    /* 【2027-01-01 加】WifiLock：息屏后不少 ROM 把 Wi-Fi 降频/休眠，SSE 流就断——
     * 跑轮期间按住高性能 Wi-Fi 锁，跑完/停服务即放。 */
    private android.net.wifi.WifiManager.WifiLock wifiLock;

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
            return START_STICKY;
        }
        try {
            if (wake == null) {
                PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                if (pm != null) {
                    wake = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "xiaoyu:turn");
                    wake.setReferenceCounted(false);
                    wake.acquire(WAKE_TIMEOUT_MS);
                }
                if (wifiLock == null) {
                    android.net.wifi.WifiManager wm = (android.net.wifi.WifiManager)
                            getApplicationContext().getSystemService(WIFI_SERVICE);
                    if (wm != null) {
                        wifiLock = wm.createWifiLock(android.net.wifi.WifiManager.WIFI_MODE_FULL_HIGH_PERF, "xiaoyu:turn");
                        wifiLock.setReferenceCounted(false);
                    }
                }
                if (wifiLock != null && !wifiLock.isHeld()) wifiLock.acquire();
            }
        } catch (Throwable ignored) {
        }
        // START_STICKY：被系统回收后有机会自拉起（加固，不是永生——强停/划卡仍能杀）。
        // wanted=false 的自停分支上面已 stopSelf，这里正常保活轮次才回 STICKY。
        return wanted ? START_STICKY : START_NOT_STICKY;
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

    /* ─────────────────── 【1.1.108】回复完成提醒 + 自定义通知 ───────────────────
     *
     * 以前只有「回复进行中」的常驻保活通知（低级渠道、不弹横幅），切后台后她说完
     * 主人完全不知道。补两类：
     *   ① notifyDone：整轮收完立刻发「回复完成」提醒（标题=会话名、正文=回复开头节选），
     *      点开直达聊天页。只在界面不在前台时发（前台主人正看着，不打扰）。
     *   ② notifyCustom：小鱼自己调 send_notification 写标题+正文，通知栏立刻弹出来。
     * 两类都查 POST_NOTIFICATIONS 权限：13+ 没给权直接不发（返回 false），不崩、不弹窗。
     * 13 以下无需运行时授权（系统声明即够），直接发。
     */

    /** 这台机器现在能不能发通知（Android 13+ 要 POST_NOTIFICATIONS 已授权）。 */
    public static boolean canNotify(Context c) {
        if (c == null) return false;
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                return c.checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                        == android.content.pm.PackageManager.PERMISSION_GRANTED;
            } catch (Throwable e) {
                return false;
            }
        }
        return true;
    }

    private static NotificationManager nmOf(Context c) {
        try { return (NotificationManager) c.getSystemService(NOTIFICATION_SERVICE); }
        catch (Throwable e) { return null; }
    }

    private static void ensureChannel(Context c, String id, String name, int imp) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = nmOf(c);
        if (nm == null) return;
        try {
            if (nm.getNotificationChannel(id) == null) {
                NotificationChannel ch = new NotificationChannel(id, name, imp);
                ch.setShowBadge(false);
                nm.createNotificationChannel(ch);
            }
        } catch (Throwable ignored) {}
    }

    private static PendingIntent openIntent(Context c, int seq) {
        Intent open = new Intent();
        open.setClassName(c, "com.xiaoyu.agent.mobile.LocalChatActivity");
        open.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(c, seq, open, piFlags);
    }

    /** 回复完成提醒。@return 真发出去了返回 true。 */
    public static boolean notifyDone(Context c, String sessionName, String preview) {
        if (c == null || !canNotify(c)) return false;
        NotificationManager nm = nmOf(c);
        if (nm == null) return false;
        try {
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                /* 完成提醒默认重要级：弹横幅 + 响一声（主人切后台时就是要听见这一声） */
                ensureChannel(c, CH_DONE, "回复完成", NotificationManager.IMPORTANCE_DEFAULT);
                b = new Notification.Builder(c, CH_DONE);
            } else {
                b = new Notification.Builder(c);
            }
            String title = sessionName == null || sessionName.trim().isEmpty() ? "小鱼回复完成" : sessionName.trim();
            String body = preview == null ? "" : preview.trim();
            if (body.isEmpty()) body = "这一轮说完了，点开看";
            int id = 1300 + ((doneSeq = (doneSeq + 1) % 900) * 7) + (int) (System.currentTimeMillis() % 97);
            b.setSmallIcon(c.getApplicationInfo().icon)
                    .setContentTitle("小鱼回复完成 · " + title)
                    .setContentText(body)
                    .setStyle(new Notification.BigTextStyle().bigText(body))
                    .setAutoCancel(true)
                    .setShowWhen(true)
                    .setWhen(System.currentTimeMillis())
                    .setContentIntent(openIntent(c, id));
            nm.notify(id, b.build());
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    /** 小鱼自写的自定义通知（send_notification 工具走这里）。@return 真发出去了返回 true。 */
    public static boolean notifyCustom(Context c, String title, String body) {
        if (c == null || !canNotify(c)) return false;
        if (title == null || title.trim().isEmpty()) title = "小鱼";
        if (body == null) body = "";
        NotificationManager nm = nmOf(c);
        if (nm == null) return false;
        try {
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                ensureChannel(c, CH_CUSTOM, "小鱼的通知", NotificationManager.IMPORTANCE_DEFAULT);
                b = new Notification.Builder(c, CH_CUSTOM);
            } else {
                b = new Notification.Builder(c);
            }
            int id = 1500 + (int) (System.currentTimeMillis() % 900);
            b.setSmallIcon(c.getApplicationInfo().icon)
                    .setContentTitle(title.trim())
                    .setContentText(body.trim())
                    .setStyle(new Notification.BigTextStyle().bigText(body.trim()))
                    .setAutoCancel(true)
                    .setShowWhen(true)
                    .setWhen(System.currentTimeMillis())
                    .setContentIntent(openIntent(c, id));
            nm.notify(id, b.build());
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    @Override
    public void onDestroy() {
        try { if (wifiLock != null && wifiLock.isHeld()) wifiLock.release(); } catch (Throwable ignored) {}
        try { if (wake != null && wake.isHeld()) wake.release(); } catch (Throwable ignored) {}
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
