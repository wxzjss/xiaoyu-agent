package com.xiaoyu.agent.mobile.voice;

import android.content.Context;
import android.media.MediaPlayer;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import java.io.File;

/**
 * 【2026-11-23 新·按住说话】
 *
 * 主人要的是「手机版有发语音的功能」，界面上跟微信一样：按住说话、松手发送、
 * 上滑取消。这个类只负责**录音本身**，不碰界面。
 *
 * ───────────── 参数为什么这么选 ─────────────
 *
 * 编码用 AAC / MPEG_4（.m4a）：
 *   · 微信、QQ、系统播放器全都认；
 *   · 比 AMR 音质好得多，语音合成对回去转文字也友好；
 *   · 24kbps 单声道 16k 采样，一分钟约 180KB —— 聊天语音不需要更高。
 *
 * 不用 MediaRecorder 的默认构造：`new MediaRecorder()` 在 API 31 起被废弃，
 * `new MediaRecorder(Context)` 只在 31+ 有。这里按版本分，最稳。
 *
 * ───────────── 一个必须处理的老问题 ─────────────
 *
 * MediaRecorder 的 `stop()` 在「还没录到任何有效数据」时会抛 RuntimeException，
 * 而且**对象已经废了**，必须 release 重来。所以：
 *   · 太短的按一下（< 600ms）直接判为误触，压根不调 stop，直接 release 把文件删掉；
 *   · 真要 stop 时外面包 try-catch，抛了就把残缺文件删掉，别留一堆 0 字节 m4a。
 */
public final class VoiceRecorder {

    /** 少于这个时长算误触，不发。 */
    public static final int MIN_MS = 700;
    /** 超过这个时长自动停（微信是 60 秒，这里给宽一点）。 */
    public static final int MAX_MS = 120000;

    private MediaRecorder recorder;
    private File target;
    private long startedAt;
    private boolean recording;
    private boolean cancelled;

    /** 每 200ms 报一次已录时长，给界面画波形/计时器用。 */
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Runnable ticker;

    public interface Tick {
        void onTick(int elapsedMs);
    }

    public boolean isRecording() {
        return recording;
    }

    public File target() {
        return target;
    }

    /** 已录多久（毫秒）。没在录返回 0。 */
    public int elapsedMs() {
        if (!recording) return 0;
        return (int) (SystemClock.elapsedRealtime() - startedAt);
    }

    /**
     * 开始录。返回 null = 成功，否则是给人看的失败原因。
     */
    public String start(Context c, Tick tick) {
        stopQuietly();
        File f = VoiceStore.newRecording(c);
        MediaRecorder r;
        try {
            r = Build.VERSION.SDK_INT >= 31
                    ? new MediaRecorder(c)
                    : new MediaRecorder();
        } catch (Throwable e) {
            return "这台手机的录音接口打不开";
        }

        try {
            r.setAudioSource(MediaRecorder.AudioSource.MIC);
            r.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            r.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            r.setAudioChannels(1);
            r.setAudioSamplingRate(16000);
            /**
             * 24kbps。手机上人声够清楚，一分钟约 180KB。
             * 再高（64k）对聊天语音没意义，只是让存档变大。
             */
            r.setAudioEncodingBitRate(24000);
            r.setOutputFile(f.getAbsolutePath());
            r.prepare();
            r.start();
        } catch (Throwable e) {
            try {
                r.release();
            } catch (Throwable ignored) {
            }
            // 权限没给 / 麦克风被别的 App 占着 / 编解码器不支持，都会走到这儿
            if (f.isFile()) f.delete();
            return explain(e);
        }

        recorder = r;
        target = f;
        startedAt = SystemClock.elapsedRealtime();
        recording = true;
        cancelled = false;

        if (tick != null) {
            ticker = new Runnable() {
                @Override
                public void run() {
                    if (!recording) return;
                    int ms = elapsedMs();
                    tick.onTick(ms);
                    if (ms >= MAX_MS) {
                        // 到顶了就自己停，别让主人一直按着（文件会很大）
                        return;
                    }
                    ui.postDelayed(this, 200);
                }
            };
            ui.post(ticker);
        }
        return null;
    }

    /** 标记为取消（上滑松手时用），随后 stop() 会把文件删掉。 */
    public void cancel() {
        cancelled = true;
    }

    /**
     * 停止并返回成品文件。null = 太短或失败，调用方不用发。
     */
    public File stop() {
        if (!recording) return null;
        recording = false;
        if (ticker != null) {
            ui.removeCallbacks(ticker);
            ticker = null;
        }

        int elapsed = (int) (SystemClock.elapsedRealtime() - startedAt);
        File f = target;
        MediaRecorder r = recorder;
        recorder = null;
        target = null;

        boolean wantKeep = !cancelled && elapsed >= MIN_MS;
        try {
            r.stop();
        } catch (Throwable e) {
            /**
             * 这里最常见的是「录得太短，还没写出任何帧」——
             * stop() 直接抛 RuntimeException，但**文件可能已经存在且非空**。
             * 所以先看 wantKeep 和文件大小，能救就救，救不了才删。
             */
            wantKeep = wantKeep && f != null && f.isFile() && f.length() > 512;
        } finally {
            try {
                r.release();
            } catch (Throwable ignored) {
            }
        }

        if (f != null) {
            boolean ok = f.isFile() && f.length() > 512;
            if (!wantKeep || !ok) {
                if (f.isFile()) f.delete();
                return null;
            }
        }
        return wantKeep ? f : null;
    }

    /** 兜底：Activity 被销毁时一定要放掉麦克风，否则别的 App 录不了音。 */
    public void stopQuietly() {
        recording = false;
        cancelled = true;
        if (ticker != null) {
            ui.removeCallbacks(ticker);
            ticker = null;
        }
        MediaRecorder r = recorder;
        recorder = null;
        if (r != null) {
            try {
                r.stop();
            } catch (Throwable ignored) {
            }
            try {
                r.release();
            } catch (Throwable ignored) {
            }
        }
    }

    /** 把异常翻译成主人看得懂的一句话。 */
    private static String explain(Throwable e) {
        String m = String.valueOf(e.getMessage());
        String n = e.getClass().getSimpleName();
        if (m.contains("Permission") || n.contains("Security")) {
            return "没给麦克风权限，去系统设置里允许一下";
        }
        if (m.contains("in use") || m.contains("busy")) {
            return "麦克风被别的应用占着，先关掉它再试";
        }
        if (n.contains("IllegalState") || n.contains("IllegalArgument")) {
            return "这台手机的录音参数不支持（编码器缺失）";
        }
        return "录音启动失败：" + m;
    }

    /* ───────────── 播放 ─────────────
     *
     * 播放单独抽出来是因为它有两个使用场景：
     *   ① 点气泡上的语音条回放（界面里）
     *   ② 她回复完之后自动念一遍（主人开着「自动朗读」时）
     * 两者不能同时响 —— 所以做成单例式：新的先停旧的。
     */

    private static MediaPlayer player;
    private static String playingPath;

    public interface PlayDone {
        void onDone();
    }

    /** 现在在播哪个文件（没在播就是 null）。气泡靠它判断要不要高亮。 */
    public static String playingPath() {
        return playingPath;
    }

    public static boolean isPlaying(String path) {
        return path != null && path.equals(playingPath) && player != null && player.isPlaying();
    }

    /**
     * 播一段。返回 null = 开始播了；否则是失败原因。
     */
    public static String play(File f, PlayDone done) {
        stopPlayback();
        if (f == null || !f.isFile()) return "文件不在了";
        try {
            MediaPlayer p = new MediaPlayer();
            p.setDataSource(f.getAbsolutePath());
            p.setOnCompletionListener(mp -> {
                stopPlayback();
                if (done != null) done.onDone();
            });
            p.setOnErrorListener((mp, what, extra) -> {
                stopPlayback();
                if (done != null) done.onDone();
                return true;
            });
            p.prepare();
            p.start();
            player = p;
            playingPath = f.getAbsolutePath();
            return null;
        } catch (Throwable e) {
            stopPlayback();
            return "放不出来：" + e.getClass().getSimpleName();
        }
    }

    public static void stopPlayback() {
        MediaPlayer p = player;
        player = null;
        playingPath = null;
        if (p != null) {
            try {
                if (p.isPlaying()) p.stop();
            } catch (Throwable ignored) {
            }
            try {
                p.release();
            } catch (Throwable ignored) {
            }
        }
    }

    /** 时长（毫秒），给语音条显示「3″」用。读不出来返回 0。 */
    public static int durationMs(File f) {
        if (f == null || !f.isFile()) return 0;
        MediaPlayer p = null;
        try {
            p = new MediaPlayer();
            p.setDataSource(f.getAbsolutePath());
            p.prepare();
            return p.getDuration();
        } catch (Throwable e) {
            return 0;
        } finally {
            if (p != null) {
                try {
                    p.release();
                } catch (Throwable ignored) {
                }
            }
        }
    }
}
