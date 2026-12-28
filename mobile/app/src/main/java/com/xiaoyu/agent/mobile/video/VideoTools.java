package com.xiaoyu.agent.mobile.video;

import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.graphics.RectF;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.media.MediaMetadataRetriever;
import android.os.Build;
import android.os.Environment;

import com.xiaoyu.agent.mobile.files.MobileFiles;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

import javax.crypto.Cipher;
import javax.crypto.spec.IvParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * 【2026-12-23 1.1.10 新·手机端「看视频」+ HLS 下载】
 *
 * 桌面版有 video_probe / video_sheet / video_read（靠电脑上的 ffmpeg + Python 的 vw.py）。
 * 手机上跑不了那套运行时 —— 但主人问「她能看视频吗」，其实平台自带的 android.media 就够：
 *
 *   · MediaMetadataRetriever：时长 / 分辨率 / 旋转 / 码率，按时间取帧（getFrameAtTime /
 *     getScaledFrameAtTime，API 27+ 直接缩到目标尺寸，省内存不 OOM）
 *   · MediaExtractor + MediaCodec：把音轨解成 PCM，算每 0.5 秒的 RMS 响度，找静音段
 *   · Bitmap + Canvas：把抽出来的帧拼成带秒数的图版（video_sheet）、裁切放大（video_frame）
 *   · 相邻帧亮度平均绝对差：找切点（镜头切换）、冻结段、运动强度（video_probe）
 *   · HttpURLConnection + javax.crypto：下载 HLS（.m3u8）分片，支持 master 播放列表选最高码率、
 *     AES-128 解密、EXT-X-MAP 初始化段，顺序拼成一个 .ts 文件（download_hls）
 *
 * 全程零第三方依赖、零新增权限、不引 ffmpeg（APK 不会变大）。
 *
 * 边界（老实说）：
 *   · 产物是画面静态帧，听不到声音的「内容」—— 声音只能量响度/静音段，不能转文字
 *   · HLS 只做整段下载拼接，不转码成 mp4（输出 .ts，绝大多数播放器能直接放）
 *   · 加密方式只支持 AES-128；SAMPLE-AES / Widevine / 需要登录鉴权的流下不了
 *   · 抽帧靠系统解码器，个别怪编码（冷门 AV1/HEVC 变体）可能取不到帧，会如实报失败
 */
public final class VideoTools {

    /** 图版缩略图默认每格宽度（px）。 */
    private static final int SHEET_CELL_WIDTH = 320;
    /** 图版最多抽多少帧（拼太多格字太小，看不清）。 */
    private static final int SHEET_MAX_FRAMES = 30;
    /** probe 最多采样多少个点（每个点都要 seek 解码，太多会慢到不可接受）。 */
    private static final int PROBE_MAX_SAMPLES = 160;
    /** HLS 清单最多允许多少段（防止有人把几小时的点播/直播挂上来跑到天荒地老）。 */
    private static final int HLS_MAX_SEGMENTS = 4000;

    private VideoTools() {
    }

    /* ─────────────────────── 工具声明 ─────────────────────── */

    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(final Context ctx) {
        return tools(ctx, null);
    }

    /**
     * 【1.1.72 改】askAccess 由 Runnable 升为「请求并等结果」：
     * 绝对路径但没权限时，界面层弹窗请主人授权并等结果；拿到权限本次当场接着干。
     * @param askAccess 没拿到「所有文件访问权限」而路径是绝对路径时，代主人请求并等授权结果
     */
    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(
            final Context ctx, final java.util.function.BooleanSupplier askAccess) {
        List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new ToolSpec() {
            public String name() { return "video_info"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("video_info",
                        "看一个视频文件的基本信息：时长、分辨率、旋转角度、码率、视频/音频轨编码、帧率、声道。"
                                + "路径可以是绝对路径（需所有文件访问权限，如 /storage/emulated/0/DCIM/Camera/xx.mp4）"
                                + "或文件区相对路径。主人问「这段视频多长/多大/什么格式」时先看这个。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str("视频文件路径")),
                        "path");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                String miss = checkAccess(ctx, path, askAccess);
                if (miss != null) return miss;
                return info(ctx, path);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "video_sheet"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("video_sheet",
                        "把一段视频按时间轴均匀抽帧，拼成一张带秒数标注的图版（JPEG）存进文件区，返回路径和每格对应的秒数。"
                                + "这是你「看视频」的主要方式：先看图版知道整段视频里发生了什么，"
                                + "再对某个时刻用 video_frame 裁切放大读小字。"
                                + "想给主人看就用 send_file 把图版路径发出去。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str("视频文件路径"),
                                "count", com.xiaoyu.agent.mobile.net.ToolRegistry.num(
                                        "可选：抽多少帧，默认 12，最多 30"),
                                "width", com.xiaoyu.agent.mobile.net.ToolRegistry.num(
                                        "可选：每格宽度像素，默认 320，范围 120~720"),
                                "start", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：只看从第几秒开始（默认 0）"),
                                "end", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：只看到第几秒（默认视频结尾）")),
                        "path");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                String miss = checkAccess(ctx, path, askAccess);
                if (miss != null) return miss;
                int count = (int) clamp(args.optLong("count", 12), 1, SHEET_MAX_FRAMES);
                int width = (int) clamp(args.optLong("width", SHEET_CELL_WIDTH), 120, 720);
                double start = parseDouble(args.optString("start", ""), -1);
                double end = parseDouble(args.optString("end", ""), -1);
                return sheet(ctx, path, count, width, start, end);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "video_frame"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("video_frame",
                        "取视频里某一秒的高清画面（JPEG）存进文件区，可选按归一化坐标裁切一块再放大。"
                                + "图版上看不清字幕/小字、或者想细看某个瞬间时用它："
                                + "crop 写成 \"x,y,w,h\"（都是 0~1 的小数，相对整幅画面，如 \"0.1,0.75,0.8,0.2\" 是底部字幕区）。"
                                + "返回文件路径，要交给主人就 send_file。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str("视频文件路径"),
                                "time", com.xiaoyu.agent.mobile.net.ToolRegistry.str("第几秒（可以是小数，如 12.5）"),
                                "width", com.xiaoyu.agent.mobile.net.ToolRegistry.num(
                                        "可选：输出图的最大宽度像素，默认 1280"),
                                "crop", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：\"x,y,w,h\" 归一化裁切框（0~1）；不传就是整幅画面")),
                        "path", "time");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                String miss = checkAccess(ctx, path, askAccess);
                if (miss != null) return miss;
                String timeStr = args.optString("time", "");
                if (timeStr.trim().isEmpty()) return "失败：要传 time（第几秒）";
                double timeSec = parseDouble(timeStr, -1);
                if (timeSec < 0) return "失败：time 要是个不小于 0 的数字（秒）";
                int width = (int) clamp(args.optLong("width", 1280), 240, 2160);
                return frame(ctx, path, timeSec, width, args.optString("crop", ""));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "video_probe"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("video_probe",
                        "量一段视频的「时间轴数字」：每秒取一帧灰度图，算相邻帧亮度差，输出"
                                + "运动强度（平均/最大帧差）、切点时刻（镜头切换）、冻结/静止段（画面长时间不动）；"
                                + "再把音轨解成 PCM 算每 0.5 秒响度，输出平均响度与静音段。"
                                + "适合判断：这段视频哪里换了镜头、哪里卡住不动了、哪里没声音。"
                                + "只出数字不认内容；画面是什么还得用 video_sheet / video_frame 看。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str("视频文件路径"),
                                "step", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：每隔几秒采一帧，默认 1（0.2~10；长视频会自动放宽以控制总点数）")),
                        "path");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                String miss = checkAccess(ctx, path, askAccess);
                if (miss != null) return miss;
                double step = parseDouble(args.optString("step", ""), 1.0);
                if (step <= 0) step = 1.0;
                return probe(ctx, path, step);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "download_hls"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("download_hls",
                        "下载 HLS 视频流（.m3u8 清单）：自动选最高码率的子清单，按顺序拉取全部分片，"
                                + "支持 AES-128 加密分片解密和 EXT-X-MAP 初始化段，拼成一个 .ts 视频文件存到手机上。"
                                + "不传 path 就存到 下载/小鱼Agent/（有所有文件权限时）或文件区 downloads/。"
                                + "注意：只是把分片原样拼起来（MPEG-TS），不转码成 mp4；"
                                + "SAMPLE-AES / Widevine / 需要登录 Cookie 的流下不了。"
                                + "download_file 遇到 .m3u8 也会自动转到这套逻辑。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "url", com.xiaoyu.agent.mobile.net.ToolRegistry.str("m3u8 的 http/https 地址"),
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：保存路径（绝对路径需所有文件权限，或文件区相对路径）")),
                        "url");
            }

            public String run(JSONObject args) throws Exception {
                return downloadHls(ctx, args.optString("url", ""), args.optString("path", ""), askAccess);
            }
        });

        return list;
    }

    private abstract static class ToolSpec
            implements com.xiaoyu.agent.mobile.net.ToolRegistry.Tool {
    }

    /**
     * 【1.1.72 改】绝对路径但还没「所有文件访问权限」时：回调界面层代主人请求并等授权结果；
     * 拿到权限返回 null（本次调用接着干），拒绝/超时/撞车才返回失败说明。
     */
    private static String checkAccess(Context ctx, String path, java.util.function.BooleanSupplier askAccess) {
        if (path != null && path.trim().startsWith("/") && !MobileFiles.hasAllFilesAccess(ctx)) {
            boolean granted = false;
            if (askAccess != null) {
                try {
                    granted = askAccess.getAsBoolean();
                } catch (Throwable ignored) {
                }
            }
            if (!granted || !MobileFiles.hasAllFilesAccess(ctx)) {
                return "失败：还没拿到「所有文件访问权限」，看不了 " + path
                        + "。刚才已经代主人发起了授权请求（弹窗/系统页），但主人这次没给"
                        + "（或正在等另一个权限请求处理完），所以这次读不了。不用反复重调："
                        + "等主人明确同意给权限，或改用文件区相对路径。";
            }
        }
        return null;
    }

    /* ─────────────────────── video_info ─────────────────────── */

    private static String info(Context ctx, String path) {
        File f = resolveVideo(ctx, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!f.exists()) return "失败：没有这个文件：" + path + "。先用 list_files 看一眼。";
        if (f.isDirectory()) return "失败：这是个目录，不是视频文件";

        MediaMetadataRetriever r = new MediaMetadataRetriever();
        StringBuilder out = new StringBuilder();
        try {
            r.setDataSource(f.getAbsolutePath());
            long dur = durationMs(r);
            if (dur <= 0) return "失败：读不出视频时长，这个文件可能不是视频，或者编码系统解不了";
            String w = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
            String h = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
            String rot = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
            String br = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE);
            String hasAudio = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_HAS_AUDIO);
            out.append("《").append(f.getName()).append("》\n");
            out.append("时长：").append(String.format(Locale.ROOT, "%.2f", dur / 1000.0)).append(" 秒（")
                    .append(fmtTime(dur)).append("）\n");
            out.append("文件大小：").append(human(f.length())).append("\n");
            if (w != null && h != null) {
                out.append("分辨率：").append(w).append("×").append(h);
                if (rot != null && !"0".equals(rot)) out.append("（旋转 ").append(rot).append("°，实际显示 ")
                        .append(h).append("×").append(w).append("）");
                out.append("\n");
            }
            if (br != null) out.append("总码率：").append(kbps(parseLong(br, 0))).append("\n");
            out.append("有音轨：").append("1".equals(hasAudio) ? "是" : "否（或未知）").append("\n");
        } catch (Exception e) {
            return "失败：读不出来：" + e.getMessage();
        } finally {
            try { r.release(); } catch (Exception ignored) {}
        }

        // 再用 MediaExtractor 补轨道细节（编码、帧率、声道）
        MediaExtractor ex = new MediaExtractor();
        try {
            ex.setDataSource(f.getAbsolutePath());
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat mf = ex.getTrackFormat(i);
                String mime = mf.getString(MediaFormat.KEY_MIME);
                if (mime == null) continue;
                if (mime.startsWith("video/")) {
                    StringBuilder line = new StringBuilder("视频轨：").append(mime);
                    if (mf.containsKey(MediaFormat.KEY_WIDTH) && mf.containsKey(MediaFormat.KEY_HEIGHT)) {
                        line.append("，").append(mf.getInteger(MediaFormat.KEY_WIDTH)).append("×")
                                .append(mf.getInteger(MediaFormat.KEY_HEIGHT));
                    }
                    if (mf.containsKey(MediaFormat.KEY_FRAME_RATE)) {
                        try {
                            line.append("，帧率 ").append(String.format(Locale.ROOT, "%.2f",
                                    mf.getInteger(MediaFormat.KEY_FRAME_RATE))).append(" fps");
                        } catch (Exception ignored) {
                            /* 有的编码器给的是 float，读成 int 会抛，跳过就好 */
                        }
                    }
                    if (mf.containsKey(MediaFormat.KEY_BIT_RATE)) {
                        line.append("，码率 ").append(kbps(mf.getInteger(MediaFormat.KEY_BIT_RATE)));
                    }
                    out.append(line).append("\n");
                } else if (mime.startsWith("audio/")) {
                    StringBuilder line = new StringBuilder("音频轨：").append(mime);
                    if (mf.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        line.append("，").append(mf.getInteger(MediaFormat.KEY_SAMPLE_RATE)).append(" Hz");
                    }
                    if (mf.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        line.append("，").append(mf.getInteger(MediaFormat.KEY_CHANNEL_COUNT)).append(" 声道");
                    }
                    if (mf.containsKey(MediaFormat.KEY_BIT_RATE)) {
                        line.append("，码率 ").append(kbps(mf.getInteger(MediaFormat.KEY_BIT_RATE)));
                    }
                    out.append(line).append("\n");
                }
            }
        } catch (Exception ignored) {
            // 补不到细节不影响主信息
        } finally {
            try { ex.release(); } catch (Exception ignored) {}
        }
        out.append("\n想看内容：video_sheet 出图版；想量切点/静音：video_probe。");
        return out.toString().trim();
    }

    /* ─────────────────────── video_sheet ─────────────────────── */

    private static String sheet(Context ctx, String path, int count, int cellWidth, double startSec, double endSec) {
        File f = resolveVideo(ctx, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!f.exists()) return "失败：没有这个文件：" + path;
        if (f.isDirectory()) return "失败：这是个目录，不是视频文件";

        MediaMetadataRetriever r = new MediaMetadataRetriever();
        List<Bitmap> frames = new ArrayList<>();
        long[] times = new long[count];
        try {
            r.setDataSource(f.getAbsolutePath());
            long dur = durationMs(r);
            if (dur <= 0) return "失败：读不出视频时长，这个文件可能不是视频";
            double s = startSec >= 0 ? Math.min(startSec * 1000.0, dur) : 0;
            double e = endSec > 0 ? Math.min(endSec * 1000.0, dur) : dur;
            if (e <= s) return "失败：时间区间不对（end 要大于 start，且都在 0~" + (dur / 1000.0) + " 秒内）";

            // 画面比例：按元数据 + 旋转算（旋转 90/270 时宽高对调）
            int vw = parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH), 0);
            int vh = parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT), 0);
            int rot = parseInt(r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION), 0);
            if (rot == 90 || rot == 270) { int t = vw; vw = vh; vh = t; }
            double aspect = (vw > 0 && vh > 0) ? (double) vh / vw : 9.0 / 16.0;
            int cellHeight = (int) clamp(Math.round(cellWidth * aspect), 90, cellWidth * 2);

            for (int i = 0; i < count; i++) {
                long tMs = Math.round(s + (e - s) * (i + 0.5) / count);
                times[i] = tMs;
                Bitmap bmp = null;
                try {
                    bmp = grabFrame(r, tMs * 1000L, cellWidth, cellHeight);
                } catch (OutOfMemoryError oom) {
                    // 最多重试一次；还不行就当这一格空着
                }
                frames.add(bmp);
            }

            int cols = (int) Math.ceil(Math.sqrt(count));
            int rows = (int) Math.ceil((double) count / cols);
            Bitmap sheet = Bitmap.createBitmap(cols * cellWidth, rows * cellHeight, Bitmap.Config.ARGB_8888);
            Canvas cv = new Canvas(sheet);
            cv.drawColor(0xFF101010);
            Paint bmpPaint = new Paint();
            bmpPaint.setFilterBitmap(true);
            Paint barPaint = new Paint();
            barPaint.setColor(0xAA000000);
            Paint textPaint = new Paint();
            textPaint.setColor(0xFFFFFFFF);
            textPaint.setAntiAlias(true);
            textPaint.setTextSize(Math.max(14f, cellWidth / 10f));
            textPaint.setFakeBoldText(true);
            float labelH = textPaint.getTextSize() * 1.5f;

            for (int i = 0; i < count; i++) {
                int col = i % cols, row = i / cols;
                float left = col * (float) cellWidth, top = row * (float) cellHeight;
                Bitmap bmp = frames.get(i);
                if (bmp != null && bmp.getWidth() > 0 && bmp.getHeight() > 0) {
                    Rect src = new Rect(0, 0, bmp.getWidth(), bmp.getHeight());
                    RectF dst = new RectF(left, top, left + cellWidth, top + cellHeight);
                    cv.drawBitmap(bmp, src, dst, bmpPaint);
                }
                cv.drawRect(left, top + cellHeight - labelH, left + cellWidth, top + cellHeight, barPaint);
                cv.drawText(fmtTime(times[i]), left + Math.max(4f, cellWidth * 0.03f),
                        top + cellHeight - labelH * 0.28f, textPaint);
            }

            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            sheet.compress(Bitmap.CompressFormat.JPEG, 85, buf);
            sheet.recycle();

            File dir = new File(MobileFiles.root(ctx), "video");
            if (!dir.exists() && !dir.mkdirs()) return "失败：建不出目录 " + dir.getAbsolutePath();
            File dest = new File(dir, "sheet-" + safeBase(f.getName()) + "-" + System.currentTimeMillis() + ".jpg");
            try (FileOutputStream out = new FileOutputStream(dest)) {
                out.write(buf.toByteArray());
            }

            StringBuilder out = new StringBuilder();
            out.append("视频图版已生成：").append(dest.getAbsolutePath())
                    .append("（").append(cols).append(" 列 × ").append(rows).append(" 行，每格 ")
                    .append(cellWidth).append("×").append(cellHeight).append(" px，共 ").append(count)
                    .append(" 帧）\n");
            out.append("视频时长 ").append(String.format(Locale.ROOT, "%.1f", dur / 1000.0))
                    .append(" 秒，采样区间 ").append(String.format(Locale.ROOT, "%.1f", s / 1000.0))
                    .append("~").append(String.format(Locale.ROOT, "%.1f", e / 1000.0))
                    .append(" 秒；每格左下角是画面对应的时刻（mm:ss）。\n");
            out.append("帧时间表：\n");
            for (int i = 0; i < count; i++) {
                out.append(i + 1).append(") ").append(String.format(Locale.ROOT, "%.1f", times[i] / 1000.0))
                        .append("s");
                if ((i + 1) % 6 == 0 && i + 1 < count) out.append("\n"); else if (i + 1 < count) out.append("  ");
            }
            out.append("\n\n要把图版给主人看就 send_file 这个路径；看不清某秒的小字，用 video_frame 带 crop 放大。");
            return out.toString();
        } catch (Exception e) {
            return "失败：抽帧拼图没成功：" + (e.getMessage() == null ? e.toString() : e.getMessage());
        } finally {
            for (Bitmap b : frames) {
                try { if (b != null && !b.isRecycled()) b.recycle(); } catch (Exception ignored) {}
            }
            try { r.release(); } catch (Exception ignored) {}
        }
    }

    /* ─────────────────────── video_frame ─────────────────────── */

    private static String frame(Context ctx, String path, double timeSec, int maxWidth, String cropArg) {
        File f = resolveVideo(ctx, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!f.exists()) return "失败：没有这个文件：" + path;
        if (f.isDirectory()) return "失败：这是个目录，不是视频文件";

        MediaMetadataRetriever r = new MediaMetadataRetriever();
        Bitmap full = null, cut = null, scaled = null;
        try {
            r.setDataSource(f.getAbsolutePath());
            long dur = durationMs(r);
            if (dur <= 0) return "失败：读不出视频时长，这个文件可能不是视频";
            long tMs = Math.min(Math.round(timeSec * 1000), Math.max(0, dur - 1));
            try {
                full = r.getFrameAtTime(tMs * 1000L, MediaMetadataRetriever.OPTION_CLOSEST);
            } catch (OutOfMemoryError oom) {
                return "失败：这一帧原图太大，手机内存一次解不开（可以先用 video_sheet 看图版）";
            }
            if (full == null) return "失败：取不到 " + timeSec + " 秒处的画面（可能超出时长，或解码器不支持这种编码）";

            int fw = full.getWidth(), fh = full.getHeight();
            Bitmap work = full;
            String cropNote = "";
            if (cropArg != null && !cropArg.trim().isEmpty()) {
                double[] c = parseCrop(cropArg);
                if (c == null) return "失败：crop 要写成 \"x,y,w,h\"，四个 0~1 的小数，如 0.1,0.75,0.8,0.2";
                int x = (int) Math.round(c[0] * fw);
                int y = (int) Math.round(c[1] * fh);
                int w = (int) Math.round(c[2] * fw);
                int h = (int) Math.round(c[3] * fh);
                if (x < 0) x = 0;
                if (y < 0) y = 0;
                if (w < 1) w = 1;
                if (h < 1) h = 1;
                if (x + w > fw) w = fw - x;
                if (y + h > fh) h = fh - y;
                if (w < 1 || h < 1) return "失败：crop 裁到画面外面去了（x+w、y+h 都要 ≤ 1）";
                cut = Bitmap.createBitmap(full, x, y, w, h);
                if (cut != full) {
                    work = cut;
                    cropNote = "，裁切区 x=" + x + " y=" + y + " w=" + w + " h=" + h + " px（原图 " + fw + "×" + fh + "）";
                }
            }
            if (work.getWidth() > maxWidth) {
                int nw = maxWidth;
                int nh = Math.max(1, Math.round(work.getHeight() * (float) nw / work.getWidth()));
                scaled = Bitmap.createScaledBitmap(work, nw, nh, true);
            }

            Bitmap outBmp = scaled != null ? scaled : work;
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            outBmp.compress(Bitmap.CompressFormat.JPEG, 92, buf);

            File dir = new File(MobileFiles.root(ctx), "video");
            if (!dir.exists() && !dir.mkdirs()) return "失败：建不出目录 " + dir.getAbsolutePath();
            File dest = new File(dir, "frame-" + safeBase(f.getName()) + "-"
                    + String.format(Locale.ROOT, "%.2f", tMs / 1000.0).replace('.', '_') + "s.jpg");
            try (FileOutputStream out = new FileOutputStream(dest)) {
                out.write(buf.toByteArray());
            }
            return "画面已保存：" + dest.getAbsolutePath() + "（" + outBmp.getWidth() + "×" + outBmp.getHeight()
                    + "，" + human(dest.length()) + "；取的是 " + String.format(Locale.ROOT, "%.2f", tMs / 1000.0)
                    + " 秒处" + cropNote + "）。\n要交给主人就 send_file 这个路径；想看别的秒再调一次 video_frame。";
        } catch (Exception e) {
            return "失败：取帧没成功：" + (e.getMessage() == null ? e.toString() : e.getMessage());
        } finally {
            try { if (scaled != null && !scaled.isRecycled()) scaled.recycle(); } catch (Exception ignored) {}
            try { if (cut != null && cut != full && !cut.isRecycled()) cut.recycle(); } catch (Exception ignored) {}
            try { if (full != null && !full.isRecycled()) full.recycle(); } catch (Exception ignored) {}
            try { r.release(); } catch (Exception ignored) {}
        }
    }

    /* ─────────────────────── video_probe ─────────────────────── */

    private static String probe(Context ctx, String path, double requestedStep) {
        File f = resolveVideo(ctx, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!f.exists()) return "失败：没有这个文件：" + path;
        if (f.isDirectory()) return "失败：这是个目录，不是视频文件";

        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(f.getAbsolutePath());
            long dur = durationMs(r);
            if (dur <= 0) return "失败：读不出视频时长，这个文件可能不是视频";
            double durSec = dur / 1000.0;
            double step = clamp(requestedStep, 0.2, 10.0);
            // 采样点太多会太慢（每个点都要 seek 解码），最多 PROBE_MAX_SAMPLES 个
            if (durSec / step > PROBE_MAX_SAMPLES) step = durSec / PROBE_MAX_SAMPLES;
            int n = Math.max(2, (int) Math.floor(durSec / step));
            if (n > PROBE_MAX_SAMPLES) n = PROBE_MAX_SAMPLES;

            final int gw = 48, gh = 27;
            double[] diffs = new double[n];       // diffs[i] = 第 i 帧与 i-1 帧的帧差（0~100）
            double[] lumas = new double[n];
            long[] times = new long[n];
            double[] prev = null;
            int okFrames = 0;
            for (int i = 0; i < n; i++) {
                long tMs = Math.round((i + 0.5) * durSec * 1000.0 / n);
                times[i] = tMs;
                Bitmap bmp = null;
                double[] cur = null;
                try {
                    bmp = grabFrame(r, tMs * 1000L, gw, gh);
                    if (bmp != null) cur = lumaOf(bmp, gw, gh);
                } catch (Exception ignored) {
                } finally {
                    try { if (bmp != null) bmp.recycle(); } catch (Exception ignored) {}
                }
                if (cur == null) { diffs[i] = -1; lumas[i] = -1; prev = null; continue; }
                okFrames++;
                double mean = 0;
                for (double v : cur) mean += v;
                lumas[i] = mean / cur.length;
                if (prev != null) diffs[i] = meanAbsDiff(prev, cur);
                else diffs[i] = 0;
                prev = cur;
            }
            if (okFrames < 2) return "失败：几乎一帧都取不出来，这台手机的解码器解不了这个视频的编码";

            // 平均帧差（只统计有效点）
            double sumDiff = 0; int diffCount = 0; double maxDiff = 0; long maxDiffAt = 0;
            double lumaSum = 0; int lumaCount = 0;
            for (int i = 1; i < n; i++) {
                if (diffs[i] >= 0 && diffs[i - 1] >= 0) {
                    sumDiff += diffs[i]; diffCount++;
                    if (diffs[i] > maxDiff) { maxDiff = diffs[i]; maxDiffAt = times[i]; }
                }
                if (lumas[i] >= 0) { lumaSum += lumas[i]; lumaCount++; }
            }
            double avgDiff = diffCount > 0 ? sumDiff / diffCount : 0;

            // 切点：帧差 ≥ 18 且 ≥ 均值×3（整段都很花的视频（演唱会）就不会满屏假切点）
            double cutThr = Math.max(18.0, avgDiff * 3.0);
            List<String> cuts = new ArrayList<>();
            for (int i = 1; i < n && cuts.size() < 20; i++) {
                if (diffs[i] >= cutThr && diffs[i - 1] >= 0) {
                    cuts.add(String.format(Locale.ROOT, "%.1fs（差 %.1f）", times[i] / 1000.0, diffs[i]));
                }
            }

            // 冻结段：连续帧差 < 0.8 且持续 ≥ 2 秒
            List<String> freezes = new ArrayList<>();
            int freezeNeed = Math.max(2, (int) Math.ceil(2.0 / (durSec / n)));
            int runStart = -1, runLen = 0;
            for (int i = 1; i < n; i++) {
                boolean still = diffs[i] >= 0 && diffs[i] < 0.8;
                if (still) {
                    if (runStart < 0) { runStart = i; runLen = 0; }
                    runLen++;
                } else {
                    if (runStart >= 0 && runLen >= freezeNeed) {
                        freezes.add(String.format(Locale.ROOT, "%.1f~%.1fs", times[runStart - 1] / 1000.0, times[i - 1] / 1000.0));
                    }
                    runStart = -1; runLen = 0;
                }
            }
            if (runStart >= 0 && runLen >= freezeNeed) {
                freezes.add(String.format(Locale.ROOT, "%.1f~%.1fs", times[runStart - 1] / 1000.0, times[n - 1] / 1000.0));
            }

            StringBuilder out = new StringBuilder();
            out.append("《").append(f.getName()).append("》视频时间轴分析\n");
            out.append("时长 ").append(String.format(Locale.ROOT, "%.1f", durSec)).append(" 秒，采样 ")
                    .append(okFrames).append(" 帧（每 ").append(String.format(Locale.ROOT, "%.2f", durSec / n))
                    .append(" 秒一帧，").append(gw).append("×").append(gh).append(" 灰度）\n");
            out.append("运动强度：平均帧差 ").append(String.format(Locale.ROOT, "%.2f", avgDiff))
                    .append("（0~100，越大画面动得越厉害），最大 ")
                    .append(String.format(Locale.ROOT, "%.1f", maxDiff)).append(" @ ")
                    .append(String.format(Locale.ROOT, "%.1f", maxDiffAt / 1000.0)).append("s；平均亮度 ")
                    .append(String.format(Locale.ROOT, "%.0f", lumaCount > 0 ? lumaSum / lumaCount : 0))
                    .append("/255\n");
            out.append("切点（帧差≥").append(String.format(Locale.ROOT, "%.1f", cutThr)).append("）：");
            if (cuts.isEmpty()) out.append("没检测到明显切点（可能整段一个镜头，或者都在缓慢移动）");
            else {
                out.append(cuts.size() >= 20 ? "（只列前 20 个）" : "").append(String.join("、", cuts));
            }
            out.append("\n");
            out.append("冻结/静止段（连续 2 秒以上几乎不动）：");
            if (freezes.isEmpty()) out.append("没有");
            else out.append(String.join("、", freezes));
            out.append("\n");

            // 音频分析可能抛错（某些设备解码器脾气怪），失败不拖累视频部分
            String audio;
            try {
                audio = audioSilence(f);
            } catch (Throwable t) {
                audio = "检测失败（" + t.getClass().getSimpleName() + "：" + t.getMessage() + "）";
            }
            out.append("声音：").append(audio).append("\n");
            out.append("\n这只是数字时间轴；画面里是什么，用 video_sheet 看图版，需要细看用 video_frame。");
            return out.toString();
        } catch (Exception e) {
            return "失败：分析没跑完：" + (e.getMessage() == null ? e.toString() : e.getMessage());
        } finally {
            try { r.release(); } catch (Exception ignored) {}
        }
    }

    /**
     * 把音轨解成 PCM，按 0.5 秒窗口算 RMS 响度（dBFS），找静音段。
     * 纯 MediaExtractor + MediaCodec 同步模式，不需要 ffmpeg。
     */
    private static String audioSilence(File f) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        MediaCodec dec = null;
        try {
            ex.setDataSource(f.getAbsolutePath());
            int track = -1;
            MediaFormat fmt = null;
            for (int i = 0; i < ex.getTrackCount(); i++) {
                MediaFormat m = ex.getTrackFormat(i);
                String mime = m.getString(MediaFormat.KEY_MIME);
                if (mime != null && mime.startsWith("audio/")) {
                    track = i;
                    fmt = m;
                    break;
                }
            }
            if (track < 0 || fmt == null) return "没有音轨（这个视频是无声的）";
            String mime = fmt.getString(MediaFormat.KEY_MIME);
            int sampleRate = fmt.containsKey(MediaFormat.KEY_SAMPLE_RATE)
                    ? fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE) : 44100;
            int channels = fmt.containsKey(MediaFormat.KEY_CHANNEL_COUNT)
                    ? fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT) : 1;
            if (sampleRate <= 0) sampleRate = 44100;
            if (channels <= 0) channels = 1;
            ex.selectTrack(track);
            dec = MediaCodec.createDecoderByType(mime);
            dec.configure(fmt, null, null, 0);
            dec.start();

            MediaCodec.BufferInfo bi = new MediaCodec.BufferInfo();
            boolean inputDone = false, outputDone = false;
            boolean pcmFloat = false;
            int idleAfterInputDone = 0;
            // 静音判定：-45 dBFS（满刻度 0 dB，-45 差不多是安静房间底噪以下）
            final double SILENCE_DB = -45.0;
            final double WIN_SEC = 0.5;
            long winTarget = Math.max(1, Math.round(sampleRate * WIN_SEC) * channels);
            long winSamples = 0;
            double winSq = 0;
            int winIndex = 0;
            double totalSq = 0;
            long totalSamples = 0;
            double minDb = 0;
            double minAt = 0;
            boolean anyWindow = false;
            List<String> silences = new ArrayList<>();
            double silStart = -1;

            while (!outputDone) {
                if (!inputDone) {
                    int inIdx = dec.dequeueInputBuffer(10_000);
                    if (inIdx >= 0) {
                        ByteBuffer ib = dec.getInputBuffer(inIdx);
                        int sz = ib == null ? -1 : ex.readSampleData(ib, 0);
                        if (sz < 0) {
                            dec.queueInputBuffer(inIdx, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM);
                            inputDone = true;
                        } else {
                            dec.queueInputBuffer(inIdx, 0, sz, ex.getSampleTime(), 0);
                            ex.advance();
                        }
                    }
                }
                int outIdx = dec.dequeueOutputBuffer(bi, 10_000);
                if (outIdx == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat of = dec.getOutputFormat();
                    if (of.containsKey(MediaFormat.KEY_SAMPLE_RATE)) {
                        int sr = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                        if (sr > 0) sampleRate = sr;
                    }
                    if (of.containsKey(MediaFormat.KEY_CHANNEL_COUNT)) {
                        int ch = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                        if (ch > 0) channels = ch;
                    }
                    try {
                        if (of.containsKey(MediaFormat.KEY_PCM_ENCODING)
                                && of.getInteger(MediaFormat.KEY_PCM_ENCODING) == AudioFormat.ENCODING_PCM_FLOAT) {
                            pcmFloat = true;
                        }
                    } catch (Exception ignored) {
                    }
                    winTarget = Math.max(1, Math.round(sampleRate * WIN_SEC) * channels);
                    continue;
                }
                if (outIdx == MediaCodec.INFO_TRY_AGAIN_LATER) {
                    if (inputDone) {
                        idleAfterInputDone++;
                        if (idleAfterInputDone > 200) break; // 某些解码器不给 EOS 标志，别死等
                    }
                    continue;
                }
                if (outIdx < 0) continue;

                ByteBuffer ob = dec.getOutputBuffer(outIdx);
                if (ob != null && bi.size > 0) {
                    ob.order(ByteOrder.LITTLE_ENDIAN);
                    ob.position(bi.offset);
                    ob.limit(bi.offset + bi.size);
                    int frames = pcmFloat ? bi.size / 4 : bi.size / 2;
                    // 逐样本累加（每个样本算进当前半秒窗口）
                    for (int i = 0; i < frames; i++) {
                        double v;
                        if (pcmFloat) {
                            v = ob.getFloat();
                        } else {
                            v = ob.getShort() / 32768.0;
                        }
                        winSq += v * v;
                        winSamples++;
                        if (winSamples >= winTarget) {
                            double rms = Math.sqrt(winSq / winSamples);
                            double db = 20.0 * Math.log10(Math.max(rms, 1e-9));
                            double t = winIndex * WIN_SEC;
                            totalSq += winSq;
                            totalSamples += winSamples;
                            if (!anyWindow || db < minDb) { minDb = db; minAt = t; }
                            anyWindow = true;
                            if (db < SILENCE_DB) {
                                if (silStart < 0) silStart = t;
                            } else if (silStart >= 0) {
                                silences.add(String.format(Locale.ROOT, "%.1f~%.1fs", silStart, t));
                                silStart = -1;
                            }
                            winSq = 0;
                            winSamples = 0;
                            winIndex++;
                        }
                    }
                }
                boolean eos = (bi.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0;
                dec.releaseOutputBuffer(outIdx, false);
                if (eos) outputDone = true;
            }
            if (!anyWindow) return "音轨解不出 PCM（系统解码器不支持这种音频编码）";
            double avgDb = 20.0 * Math.log10(Math.max(Math.sqrt(totalSq / Math.max(1, totalSamples)), 1e-9));
            // 半截窗口也算一段
            if (winSamples > 0) {
                double rms = Math.sqrt(winSq / winSamples);
                double db = 20.0 * Math.log10(Math.max(rms, 1e-9));
                double t = winIndex * WIN_SEC;
                if (db < SILENCE_DB && silStart < 0) silStart = t;
                else if (db >= SILENCE_DB && silStart >= 0) {
                    silences.add(String.format(Locale.ROOT, "%.1f~%.1fs", silStart, t));
                    silStart = -1;
                } else if (db < SILENCE_DB) {
                    silences.add(String.format(Locale.ROOT, "%.1f~%.1fs", silStart, t + WIN_SEC));
                    silStart = -1;
                }
            }
            if (silStart >= 0) {
                silences.add(String.format(Locale.ROOT, "%.1f~%.1fs", silStart, winIndex * WIN_SEC));
            }
            StringBuilder out = new StringBuilder();
            out.append("平均响度 ").append(String.format(Locale.ROOT, "%.1f", avgDb)).append(" dBFS，最静 ")
                    .append(String.format(Locale.ROOT, "%.1f", minDb)).append(" dBFS @ ")
                    .append(String.format(Locale.ROOT, "%.1f", minAt)).append("s；静音段（<-45 dBFS）：");
            if (silences.isEmpty()) out.append("没有");
            else if (silences.size() > 12) {
                out.append(String.join("、", silences.subList(0, 12))).append("…（共 ").append(silences.size()).append(" 段）");
            } else out.append(String.join("、", silences));
            return out.toString();
        } finally {
            try { if (dec != null) { dec.stop(); dec.release(); } } catch (Exception ignored) {}
            try { ex.release(); } catch (Exception ignored) {}
        }
    }

    /* ─────────────────────── download_hls ─────────────────────── */

    /**
     * 下载 HLS（.m3u8）到手机：支持 master 选最高码率 / 相对地址 / AES-128 / EXT-X-MAP。
     * 顺序下载所有分片，拼成一个 .ts 文件（MPEG-TS，不转码）。
     */
    public static String downloadHls(Context ctx, String urlStr, String pathArg,
            java.util.function.BooleanSupplier askAccess) {
        if (urlStr == null || urlStr.trim().isEmpty()) return "失败：url 不能为空";
        String base = urlStr.trim();
        String lower = base.toLowerCase(Locale.ROOT);
        if (!lower.startsWith("http://") && !lower.startsWith("https://")) {
            return "失败：只支持 http/https 地址";
        }
        try {
            String playlist = fetchText(base);
            // master playlist：有 EXT-X-STREAM-INF 就先挑最高带宽的变体，最多下钻 3 层
            for (int level = 0; level < 3 && playlist.contains("#EXT-X-STREAM-INF"); level++) {
                String[] lines = playlist.split("\r?\n");
                double bestBw = -1;
                String bestUri = null;
                for (int i = 0; i < lines.length; i++) {
                    String ln = lines[i].trim();
                    if (!ln.startsWith("#EXT-X-STREAM-INF")) continue;
                    double bw = parseDouble(attrOf(ln, "BANDWIDTH"), 0);
                    int j = i + 1;
                    while (j < lines.length && (lines[j].trim().isEmpty() || lines[j].trim().startsWith("#"))) j++;
                    if (j < lines.length && bw > bestBw) {
                        bestBw = bw;
                        bestUri = lines[j].trim();
                        i = j;
                    }
                }
                if (bestUri == null) break;
                base = new URL(new URL(base), bestUri).toString();
                playlist = fetchText(base);
            }
            if (!playlist.contains("#EXTINF")) {
                return "失败：这个地址返回的不是 HLS 媒体清单（没有 #EXTINF 分片信息），可能不是 m3u8";
            }
            boolean isLive = !playlist.contains("#EXT-X-ENDLIST");

            String[] lines = playlist.split("\r?\n");
            String keyMethod = null;
            byte[] keyBytes = null;
            byte[] explicitIv = null;
            String mapUri = null;
            long mediaSeq = 0;
            List<String> segs = new ArrayList<>();
            for (String raw : lines) {
                String ln = raw.trim();
                if (ln.isEmpty()) continue;
                if (ln.startsWith("#EXT-X-MEDIA-SEQUENCE:")) {
                    mediaSeq = parseLong(ln.substring("#EXT-X-MEDIA-SEQUENCE:".length()).trim(), 0);
                    continue;
                }
                if (ln.startsWith("#EXT-X-KEY:")) {
                    String method = attrOf(ln, "METHOD");
                    if (method == null || method.equalsIgnoreCase("NONE")) {
                        keyMethod = null; keyBytes = null; explicitIv = null;
                    } else {
                        keyMethod = method.toUpperCase(Locale.ROOT);
                        if (!"AES-128".equals(keyMethod)) {
                            return "失败：这个 HLS 用的加密方式是 " + keyMethod
                                    + "，目前只支持 AES-128（SAMPLE-AES / Widevine / FairPlay 解不了）";
                        }
                        String uri = attrOf(ln, "URI");
                        if (uri == null) return "失败：清单声明了 AES-128 但没给密钥地址（URI）";
                        keyBytes = httpGetBytes(new URL(new URL(base), uri).toString());
                        if (keyBytes == null || keyBytes.length != 16) {
                            return "失败：AES-128 密钥长度不对（拿到 " + (keyBytes == null ? 0 : keyBytes.length) + " 字节，应为 16）";
                        }
                        String iv = attrOf(ln, "IV");
                        explicitIv = iv != null ? parseIv(iv) : null;
                    }
                    continue;
                }
                if (ln.startsWith("#EXT-X-MAP:")) {
                    String uri = attrOf(ln, "URI");
                    if (uri != null) mapUri = new URL(new URL(base), uri).toString();
                    continue;
                }
                if (ln.startsWith("#")) continue;
                segs.add(new URL(new URL(base), ln).toString());
            }
            if (segs.isEmpty()) return "失败：清单里一个分片都没有";
            if (segs.size() > HLS_MAX_SEGMENTS) {
                return "失败：清单里有 " + segs.size() + " 个分片，超过了 " + HLS_MAX_SEGMENTS
                        + " 段的上限（可能是超长视频或直播，先不支持一次拉这么多）";
            }

            // 输出路径
            String baseName = "hls-" + System.currentTimeMillis();
            try {
                String p = new URL(base).getPath();
                if (p != null) {
                    int sl = p.lastIndexOf('/');
                    String nm = sl >= 0 ? p.substring(sl + 1) : p;
                    nm = nm.replaceAll("[\\\\/:*?\"<>|]", "_");
                    if (nm.toLowerCase(Locale.ROOT).endsWith(".m3u8")) nm = nm.substring(0, nm.length() - 5);
                    if (!nm.isEmpty()) baseName = nm;
                }
            } catch (Exception ignored) {
            }
            File dest;
            if (pathArg != null && !pathArg.trim().isEmpty()) {
                File p = MobileFiles.resolve(ctx, pathArg);
                if (p == null) {
                    if (pathArg.trim().startsWith("/") && !MobileFiles.hasAllFilesAccess(ctx)) {
                        boolean granted = false;
                        if (askAccess != null) {
                            try { granted = askAccess.getAsBoolean(); } catch (Throwable ignored) {}
                        }
                        if (!granted) {
                            return "失败：还没拿到「所有文件访问权限」，存不了 " + pathArg
                                    + "。刚才已经代主人发起了授权请求，但主人这次没给（或正在等另一个授权处理完）。";
                        }
                        p = MobileFiles.resolve(ctx, pathArg);
                        if (p == null) return "失败：保存路径不合法";
                    } else {
                        return "失败：保存路径不合法";
                    }
                }
                if (p.isDirectory() || pathArg.trim().endsWith("/")) {
                    dest = new File(p, baseName + ".ts");
                } else {
                    dest = p.getName().toLowerCase(Locale.ROOT).endsWith(".ts") ? p : new File(p.getParentFile(), p.getName() + ".ts");
                }
            } else if (MobileFiles.hasAllFilesAccess(ctx)) {
                File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "小鱼Agent");
                dest = new File(dir, baseName + ".ts");
            } else {
                dest = new File(new File(MobileFiles.root(ctx), "downloads"), baseName + ".ts");
            }
            File parent = dest.getParentFile();
            if (parent != null && !parent.exists() && !parent.mkdirs()) {
                return "失败：建不出保存目录 " + parent.getAbsolutePath();
            }

            long total = 0;
            int done = 0;
            try (OutputStream out = new FileOutputStream(dest)) {
                if (mapUri != null) {
                    byte[] init = httpGetBytes(mapUri);
                    out.write(init);
                    total += init.length;
                }
                for (int i = 0; i < segs.size(); i++) {
                    String segUrl = segs.get(i);
                    byte[] data = null;
                    Exception lastErr = null;
                    for (int attempt = 0; attempt < 2 && data == null; attempt++) {
                        try {
                            data = httpGetBytes(segUrl);
                        } catch (Exception e) {
                            lastErr = e;
                        }
                    }
                    if (data == null) {
                        throw new IOException("第 " + (i + 1) + " 个分片下载失败："
                                + (lastErr == null ? "未知错误" : lastErr.getMessage()));
                    }
                    if (keyBytes != null) {
                        byte[] iv = explicitIv != null ? explicitIv : ivForSeq(mediaSeq + i);
                        data = decryptAes(data, keyBytes, iv);
                    }
                    out.write(data);
                    total += data.length;
                    done++;
                }
                out.flush();
            }
            StringBuilder msg = new StringBuilder();
            if (isLive) msg.append("（这是直播清单，没有结束标记，只下载了当前列出的 ").append(done).append(" 个分片）\n");
            msg.append("下载好了（HLS 合并）：").append(dest.getAbsolutePath())
                    .append("（").append(human(total)).append("，").append(done).append(" 个分片")
                    .append(keyBytes != null ? "，AES-128 已解密" : "，未加密")
                    .append("）。\n");
            msg.append("输出是 MPEG-TS 格式（.ts），大多数播放器和手机自带播放器能直接放；"
                    + "要交给主人保存就用 send_file 把这个路径发过去。");
            return msg.toString();
        } catch (Exception e) {
            return "失败：HLS 下载没成：" + (e.getMessage() == null ? e.toString() : e.getMessage());
        }
    }

    /* ─────────────────────── 小工具 ─────────────────────── */

    /** 解析视频路径：绝对路径（需所有文件权限）或文件区相对路径。 */
    private static File resolveVideo(Context ctx, String path) {
        return MobileFiles.resolve(ctx, path);
    }

    /** 取帧：API 27+ 直接缩到目标尺寸（省内存）；老的用原图再缩。 */
    private static Bitmap grabFrame(MediaMetadataRetriever r, long timeUs, int dstW, int dstH) {
        if (dstW < 1) dstW = 1;
        if (dstH < 1) dstH = 1;
        if (Build.VERSION.SDK_INT >= 27) {
            try {
                Bitmap b = r.getScaledFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST, dstW, dstH);
                if (b != null) return b;
            } catch (Exception ignored) {
                // 个别机型缩略取帧会抛，退到原图路径
            }
        }
        Bitmap full = r.getFrameAtTime(timeUs, MediaMetadataRetriever.OPTION_CLOSEST);
        if (full == null) return null;
        try {
            Bitmap scaled = Bitmap.createScaledBitmap(full, dstW, dstH, true);
            if (scaled != full) full.recycle();
            return scaled;
        } catch (Exception e) {
            return full;
        }
    }

    /** 把一帧缩成固定 gw×gh 的亮度数组（0~255），用于帧差。 */
    private static double[] lumaOf(Bitmap bmp, int gw, int gh) {
        Bitmap small = bmp;
        Bitmap tmp = null;
        if (bmp.getWidth() != gw || bmp.getHeight() != gh) {
            tmp = Bitmap.createScaledBitmap(bmp, gw, gh, true);
            small = tmp;
        }
        int[] px = new int[gw * gh];
        small.getPixels(px, 0, gw, 0, 0, gw, gh);
        if (tmp != null && tmp != small) tmp.recycle();
        if (small != bmp) small.recycle();
        double[] out = new double[px.length];
        for (int i = 0; i < px.length; i++) {
            int c = px[i];
            int r = (c >> 16) & 0xff, g = (c >> 8) & 0xff, b = c & 0xff;
            out[i] = 0.299 * r + 0.587 * g + 0.114 * b;
        }
        return out;
    }

    /** 两帧亮度平均绝对差，归一到 0~100。 */
    private static double meanAbsDiff(double[] a, double[] b) {
        if (a.length == 0 || b.length == 0) return 0;
        int n = Math.min(a.length, b.length);
        double sum = 0;
        for (int i = 0; i < n; i++) sum += Math.abs(a[i] - b[i]);
        return sum / n / 255.0 * 100.0;
    }

    private static long durationMs(MediaMetadataRetriever r) {
        try {
            String d = r.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
            return parseLong(d, 0);
        } catch (Exception e) {
            return 0;
        }
    }

    private static double[] parseCrop(String s) {
        try {
            String[] parts = s.trim().split("\\s*,\\s*");
            if (parts.length != 4) return null;
            double[] c = new double[4];
            for (int i = 0; i < 4; i++) c[i] = Double.parseDouble(parts[i]);
            if (c[2] <= 0 || c[3] <= 0) return null;
            return c;
        } catch (Exception e) {
            return null;
        }
    }

    private static String fmtTime(long ms) {
        long sec = Math.max(0, ms / 1000);
        return String.format(Locale.ROOT, "%02d:%02d", sec / 60, sec % 60);
    }

    private static String safeBase(String name) {
        String n = name == null ? "video" : name;
        int dot = n.lastIndexOf('.');
        if (dot > 0) n = n.substring(0, dot);
        n = n.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (n.length() > 40) n = n.substring(0, 40);
        return n.isEmpty() ? "video" : n;
    }

    private static String human(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024L * 1024) return String.format(Locale.ROOT, "%.1f KB", bytes / 1024.0);
        if (bytes < 1024L * 1024 * 1024) return String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0));
        return String.format(Locale.ROOT, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0));
    }

    private static String kbps(long bitsPerSec) {
        return (bitsPerSec / 1000) + " kbps";
    }

    private static long clamp(long v, long lo, long hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private static double clamp(double v, double lo, double hi) {
        return Math.max(lo, Math.min(hi, v));
    }

    private static int parseInt(String s, int def) {
        try {
            return Integer.parseInt(s.trim());
        } catch (Exception e) {
            return def;
        }
    }

    private static long parseLong(String s, long def) {
        try {
            return Long.parseLong(s.trim());
        } catch (Exception e) {
            return def;
        }
    }

    private static double parseDouble(String s, double def) {
        if (s == null || s.trim().isEmpty()) return def;
        try {
            return Double.parseDouble(s.trim());
        } catch (Exception e) {
            return def;
        }
    }

    /* ─────────────────────── HLS 网络小工具 ─────────────────────── */

    private static HttpURLConnection openHttp(String urlStr) throws IOException {
        String cur = urlStr;
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(cur).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20_000);
            conn.setReadTimeout(60_000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) XiaoyuAgent");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) throw new IOException("跳转没目标");
                cur = new URL(new URL(cur), loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                throw new IOException("HTTP " + code);
            }
            return conn;
        }
        throw new IOException("跳转次数太多");
    }

    private static byte[] httpGetBytes(String urlStr) throws IOException {
        HttpURLConnection conn = openHttp(urlStr);
        try (InputStream in = conn.getInputStream();
             ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            return out.toByteArray();
        } finally {
            conn.disconnect();
        }
    }

    private static String fetchText(String urlStr) throws IOException {
        return new String(httpGetBytes(urlStr), StandardCharsets.UTF_8);
    }

    /** 取 #EXT-X-... 行里的 KEY=VALUE（值可能带引号，可能后面还有逗号分隔的属性）。 */
    private static String attrOf(String line, String key) {
        String k = key + "=";
        int i = line.indexOf(k);
        if (i < 0) return null;
        int p = i + k.length();
        if (p < line.length() && line.charAt(p) == '"') {
            int q = line.indexOf('"', p + 1);
            return q > p ? line.substring(p + 1, q) : null;
        }
        int e = line.indexOf(',', p);
        if (e < 0) e = line.length();
        return line.substring(p, e).trim();
    }

    private static byte[] parseIv(String iv) {
        String hex = iv.trim();
        if (hex.toLowerCase(Locale.ROOT).startsWith("0x")) hex = hex.substring(2);
        while (hex.length() < 32) hex = "0" + hex;
        if (hex.length() > 32) hex = hex.substring(hex.length() - 32);
        try {
            byte[] out = new byte[16];
            for (int i = 0; i < 16; i++) {
                out[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
            }
            return out;
        } catch (Exception e) {
            return null;
        }
    }

    /** 没写 IV 时，HLS 规定用分片序号（大端 16 字节）当 IV。 */
    private static byte[] ivForSeq(long seq) {
        byte[] iv = new byte[16];
        long v = seq;
        for (int i = 15; i >= 0 && v != 0; i--) {
            iv[i] = (byte) (v & 0xff);
            v >>>= 8;
        }
        return iv;
    }

    private static byte[] decryptAes(byte[] data, byte[] key, byte[] iv) throws Exception {
        Cipher c = Cipher.getInstance("AES/CBC/PKCS5Padding");
        c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new IvParameterSpec(iv));
        return c.doFinal(data);
    }
}
