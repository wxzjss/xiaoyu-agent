package com.xiaoyu.agent.mobile;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;

import java.io.File;
import java.io.FileNotFoundException;

/**
 * 最小可用的文件通道：只为了把「待写入的图片路径」交给系统相机。
 *
 * 为什么不用 androidx 的 FileProvider：整个工程一个依赖都不引（build.gradle 里
 * dependencies 是空的，故意的），引 AndroidX 只为一个 provider 不值得。
 *
 * 为什么不能直接传 file:// ：API 24 起抛 FileUriExposedException，相机一调就崩。
 *
 * 安全性：exported=false + grantUriPermissions=true，只有拿到我们主动授予的
 * 临时权限的那个应用（也就是刚被拉起来的相机）读得到，其他应用访问一律拒绝。
 * 路径也做了两层校验：只取文件名（挡 ../），再 canonicalPath 确认真在 shots 目录里。
 */
public class LocalFileProvider extends ContentProvider {

    /** 跟 manifest 里 android:authorities 必须一模一样 */
    public static final String AUTHORITY = "com.xiaoyu.agent.mobile.files";

    /** 拍照 / 相册落地到这儿，跟聊天存档（local-chat.json）分开 */
    public static File shotsDir(android.content.Context c) {
        File dir = new File(c.getFilesDir(), "shots");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    /**
     * 【2026-11-23 加】自动更新下载的 APK 放这儿。
     *
     * 为什么不塞 shotsDir：那个目录会随「清掉临时图片」被整个清空
     * （LocalChatActivity.clearPendingImages），正下着包会被删掉一半。
     * 单独开一个 update 子目录，各管各的。
     *
     * 为什么放 filesDir 而不是 getExternalFilesDir：外部目录在某些机型上
     * 会被系统清理策略扫掉，装到一半包没了 —— 而 APK 才 2MB 出头，
     * 放应用私有目录完全不心疼。
     */
    public static File updateDir(android.content.Context c) {
        File dir = new File(c.getFilesDir(), "update");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public static Uri uriFor(File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath(file.getName())
                .build();
    }

    /**
     * APK 专用的 Uri：带一个 "update" 前缀段，跟图片那套区分开。
     *
     * 为什么用路径段而不是另开一个 authority：manifest 里多一个 provider 就要多
     * 一份 XML、多一次 exported 声明，而 exported=false 的 provider 本身已经很安全，
     * 靠「第一段路径决定目录」就够。
     */
    public static Uri uriForApk(File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath("update")
                .appendPath(file.getName())
                .build();
    }

    /**
     * 【1.1.26 加】「用其他应用打开」的临时分享目录：cacheDir/share。
     * 把要交给外部 App 的文件先拷一份进来，再通过 content:// 授权读给那个 App。
     */
    public static File shareDir(android.content.Context c) {
        File dir = new File(c.getCacheDir(), "share");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    public static Uri uriForShare(File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath("share")
                .appendPath(file.getName())
                .build();
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    private File resolve(Uri uri) {
        if (getContext() == null || uri == null) return null;
        java.util.List<String> segs = uri.getPathSegments();
        if (segs == null || segs.isEmpty()) return null;

        /* 【2026-11-23 改】支持两种形态：
         *   .../files/<name>          → filesDir/shots/<name>   （图片，老用法）
         *   .../files/update/<name>   → filesDir/update/<name>  （APK，新增）
         * 别的形态一律拒绝 —— 路径形状本身就是一道白名单。 */
        File dir;
        String name;
        if (segs.size() == 1) {
            dir = shotsDir(getContext());
            name = segs.get(0);
        } else if (segs.size() == 2 && "update".equals(segs.get(0))) {
            dir = updateDir(getContext());
            name = segs.get(1);
        } else if (segs.size() == 2 && "share".equals(segs.get(0))) {
            // 【1.1.26 加】用其他应用打开时的临时分享副本
            dir = shareDir(getContext());
            name = segs.get(1);
        } else {
            return null;
        }

        if (name == null || name.isEmpty()) return null;
        // 只认单纯的文件名：带斜杠、带 .. 一律不认
        if (name.contains("/") || name.contains("\\") || name.contains("..")) return null;
        File f = new File(dir, name);
        try {
            // 再确认一次真在那个目录里面（防符号链接之类）
            String base = dir.getCanonicalPath() + File.separator;
            return f.getCanonicalPath().startsWith(base) ? f : null;
        } catch (Exception e) {
            return null;
        }
    }

    @Override
    public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        File f = resolve(uri);
        if (f == null) throw new FileNotFoundException(String.valueOf(uri));
        boolean writing = mode != null && mode.startsWith("w");
        int flags = writing
                ? ParcelFileDescriptor.MODE_WRITE_ONLY | ParcelFileDescriptor.MODE_CREATE
                  | ParcelFileDescriptor.MODE_TRUNCATE
                : ParcelFileDescriptor.MODE_READ_ONLY;
        return ParcelFileDescriptor.open(f, flags);
    }

    @Override
    public String getType(Uri uri) {
        String name = uri == null ? "" : uri.getLastPathSegment();
        if (name == null) return "application/octet-stream";
        String lower = name.toLowerCase(java.util.Locale.ROOT);
        if (lower.endsWith(".apk")) return "application/vnd.android.package-archive";
        if (lower.endsWith(".png")) return "image/png";
        if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
        if (lower.endsWith(".webp")) return "image/webp";
        if (lower.endsWith(".gif")) return "image/gif";
        if (lower.endsWith(".bmp")) return "image/bmp";
        if (lower.endsWith(".svg")) return "image/svg+xml";
        if (lower.endsWith(".pdf")) return "application/pdf";
        if (lower.endsWith(".txt") || lower.endsWith(".md") || lower.endsWith(".log")
                || lower.endsWith(".csv") || lower.endsWith(".json")) return "text/plain";
        if (lower.endsWith(".html") || lower.endsWith(".htm")) return "text/html";
        if (lower.endsWith(".zip")) return "application/zip";
        if (lower.endsWith(".mp3")) return "audio/mpeg";
        if (lower.endsWith(".mp4")) return "video/mp4";
        if (lower.endsWith(".doc")) return "application/msword";
        if (lower.endsWith(".docx")) return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
        if (lower.endsWith(".xls")) return "application/vnd.ms-excel";
        if (lower.endsWith(".xlsx")) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
        if (lower.endsWith(".ppt")) return "application/vnd.ms-powerpoint";
        if (lower.endsWith(".pptx")) return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
        return "image/jpeg";
    }

    @Override
    public Cursor query(Uri uri, String[] projection, String selection,
                        String[] selectionArgs, String sortOrder) {
        return null;
    }

    @Override
    public Uri insert(Uri uri, ContentValues values) {
        return null;
    }

    @Override
    public int delete(Uri uri, String selection, String[] selectionArgs) {
        return 0;
    }

    @Override
    public int update(Uri uri, ContentValues values, String selection, String[] selectionArgs) {
        return 0;
    }
}