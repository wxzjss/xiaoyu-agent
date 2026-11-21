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

    public static Uri uriFor(File file) {
        return new Uri.Builder()
                .scheme("content")
                .authority(AUTHORITY)
                .appendPath(file.getName())
                .build();
    }

    @Override
    public boolean onCreate() {
        return true;
    }

    private File resolve(Uri uri) {
        if (getContext() == null || uri == null) return null;
        String name = uri.getLastPathSegment();
        if (name == null || name.isEmpty()) return null;
        // 只认单纯的文件名：带斜杠、带 .. 一律不认
        if (name.contains("/") || name.contains("\\") || name.contains("..")) return null;
        File dir = shotsDir(getContext());
        File f = new File(dir, name);
        try {
            // 再确认一次真在 shots 里面（防符号链接之类）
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