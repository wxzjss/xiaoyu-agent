package com.xiaoyu.agent.mobile.files;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Environment;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.io.OutputStreamWriter;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * 【2026-11-23 新·主人要「手机端增加文件读取、写入与发送给我的能力」】
 * 【2026-12-23 1.1.9 大改·主人要她自由浏览手机文件】
 *
 * 原来只有「文件区」一块地（files/xiaoyu-files/），别的路径一律读不到 —— 因为 Android 10+
 * 的分区存储把外部存储卡死了。主人这次明确要求：清理、整理、下载、找文件发给他，
 * 不设文件大小限制，需要权限就弹窗让他给，要能自由浏览手机上的文件。
 *
 * 所以现在分两种路径：
 *   · 相对路径 → 还是文件区（files/xiaoyu-files/），不用任何权限，她读写自己的地盘照旧；
 *   · 绝对路径（/storage/emulated/0/... 或 /sdcard/...）→ 手机共享存储上的任意位置，
 *     需要「所有文件访问权限」：
 *       - Android 11+：清单里声明 MANAGE_EXTERNAL_STORAGE，主人在系统页面给（一次授权）
 *       - Android 10 及以下：WRITE_EXTERNAL_STORAGE 运行时权限 + requestLegacyExternalStorage
 *     没授权时工具不会静默失败，而是回调界面层弹窗请主人去开；开着之后所有文件工具
 *     都按普通 File 读写，想怎么看、怎么整理、怎么清理都行。
 *
 * 为什么敢这么做：这台包是旁装（GitHub Release），不走 Google Play 的 MANAGE 审核；
 * 主人自己拍板要全盘访问，风险由主人知情选择。系统级禁区（/system、/proc 等）仍挡掉，
 * 免得她顺手把系统目录给删了。
 *
 * 大小限制：读写/下载/导出/导入都不再设硬上限 —— 全部流式或分块处理，不会把大文件
 * 整个塞进内存；read_file 按「每次最多 20 万字、给 offset 续读」的方式分块，
 * 那是给模型上下文留的份量，不是文件大小限制。
 */
public final class MobileFiles {

    /** 文件区的目录名。不叫 "files"，免得跟别的模块撞。 */
    private static final String DIR_NAME = "xiaoyu-files";
    /** read_file 单次最多返回多少字（offset 可以接着往下读，不是文件大小上限）。 */
    private static final int READ_CHUNK_CHARS = 200_000;
    /** 列表一次最多列多少项（防止一个巨型目录把上下文撑爆，不是文件大小限制）。 */
    private static final int LIST_LIMIT = 300;
    /** 搜索一次最多返回多少条命中。 */
    private static final int SEARCH_LIMIT = 100;
    /** 搜索最多遍历多少个文件条目（防全盘扫描跑太久）。 */
    private static final int SEARCH_VISIT_LIMIT = 60_000;

    private MobileFiles() {
    }

    /* ─────────────────────── 【1.1.21 加·工作目录按会话隔离】 ─────────────────────── */

    /**
     * 以前整个 App 只有一个文件区（files/xiaoyu-files/），所有会话共用：
     * 两个会话都写 report.pdf 会互相覆盖，A 会话的草稿 B 会话也看得见。
     * 现在相对路径都落在**本会话自己的目录**：
     *   files/xiaoyu-files/sessions/<会话号>/
     * 绝对路径仍然指向手机共享存储上的真实文件（需所有文件权限，跨会话通用）。
     *
     * 作用域有两个来源：
     *   · 回合线程（工具执行时）：runTurn 里 enterSession(会话号) / leaveSession()，用 ThreadLocal，
     *     不同会话的回合哪怕同时在跑也不会串；
     *   · 界面主线程：render() 里 setSession(当前会话号)，文件区面板、长按导出都按当前会话看。
     * 两个都为空时（极早期启动）回落到老的共享根，保持向后兼容。
     */
    private static volatile String uiSession = "";
    private static final ThreadLocal<String> turnSession = new ThreadLocal<>();

    /** 界面层（主线程）当前会话：文件区面板按它显示。 */
    public static void setSession(String sessionId) {
        uiSession = safeSession(sessionId);
    }

    /** 工具回合线程进入某个会话的工作目录（runTurn 开头调）。 */
    public static void enterSession(String sessionId) {
        turnSession.set(safeSession(sessionId));
    }

    /** 工具回合结束时清掉线程作用域（runTurn finally 调）。 */
    public static void leaveSession() {
        turnSession.remove();
    }

    /** 当前生效的会话号：回合线程优先，其次界面层；空串 = 没有作用域（回落老共享根）。 */
    public static String currentSession() {
        String t = turnSession.get();
        if (t != null && !t.isEmpty()) return t;
        return uiSession;
    }

    /** 会话号只留字母数字下划线横线（正常是 UUID），截到 48 字符；空/非法返回空串。 */
    private static String safeSession(String id) {
        if (id == null) return "";
        String s = id.trim().replaceAll("[^A-Za-z0-9_-]", "");
        if (s.length() > 48) s = s.substring(0, 48);
        return s;
    }

    /** 没有任何会话作用域时的老共享根（升级兼容兜底）。 */
    private static File baseRoot(Context c) {
        File dir = new File(c.getFilesDir(), DIR_NAME);
        if (!dir.exists() && !dir.mkdirs()) return c.getFilesDir();
        return dir;
    }

    /**
     * 取某个会话自己的工作目录：files/xiaoyu-files/sessions/<会话号>/。
     * 传空串回落老共享根。第一次建目录时顺手把升级前留在老根下的文件搬进来（不丢旧文件）。
     */
    public static File sessionRoot(Context c, String sessionId) {
        String sid = safeSession(sessionId);
        if (sid.isEmpty()) return baseRoot(c);
        File base = baseRoot(c);
        File dir = new File(new File(base, "sessions"), sid);
        synchronized (MobileFiles.class) {
            if (!dir.exists()) {
                if (!dir.mkdirs()) return base;
                adoptLegacyFiles(base, dir);
            }
        }
        return dir;
    }

    /**
     * 升级兼容：以前所有文件都堆在 xiaoyu-files/ 根下（除 sessions/ 外）。
     * 第一个用到的新会话把老文件搬进自己的目录 —— 主人升级后文件还在，不会「凭空消失」。
     */
    private static void adoptLegacyFiles(File base, File sessionDir) {
        File[] kids = base.listFiles();
        if (kids == null) return;
        for (File k : kids) {
            if ("sessions".equals(k.getName())) continue;
            File dst = new File(sessionDir, k.getName());
            if (dst.exists()) continue;
            if (!k.renameTo(dst)) {
                try {
                    copyTree(k, dst);
                    int[] st = new int[]{0, 0};
                    List<String> failed = new ArrayList<>();
                    deleteTree(k, st, failed);
                } catch (Exception ignored) {
                }
            }
        }
    }

    /** 按指定会话取工作目录（界面层想显式查某个会话时用；空串回落到当前作用域）。 */
    public static File rootOf(Context c, String sessionId) {
        String sid = safeSession(sessionId);
        if (sid.isEmpty()) sid = currentSession();
        return sessionRoot(c, sid);
    }

    /** 文件区根目录（当前会话的工作目录），不存在就建。 */
    public static File root(Context c) {
        return sessionRoot(c, currentSession());
    }

    /** 手机共享存储根目录（通常是 /storage/emulated/0）。 */
    public static File sharedRoot() {
        return Environment.getExternalStorageDirectory();
    }

    /**
     * 有没有「所有文件访问权限」。
     * Android 11+ 看 Environment.isExternalStorageManager()；Android 10 及以下看写外存权限。
     */
    public static boolean hasAllFilesAccess(Context c) {
        try {
            if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
            return c.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE)
                    == PackageManager.PERMISSION_GRANTED;
        } catch (Throwable t) {
            return false;
        }
    }

    /**
     * 把入参路径解析成实际文件，越界/非法返回 null。
     *
     *   · 绝对路径（/ 开头）→ 共享存储上的任意文件，但必须已拿到「所有文件访问权限」；
     *     /sdcard 前缀会归一成真实共享存储根。
     *   · 相对路径 → 必须落在 files/xiaoyu-files/ 里（canonical 后仍要在里面，防 ../ 绕过）。
     *   · 带 :// 或 : 的一律拒（URL、Windows 盘符、content:// 都不是文件系统路径）。
     */
    public static File resolve(Context c, String path) {
        if (path == null) return null;
        String trimmed = path.trim().replace('\\', '/');
        if (trimmed.isEmpty()) return null;
        if (trimmed.contains("://") || trimmed.contains(":")) return null;

        if (trimmed.startsWith("/")) {
            if (!hasAllFilesAccess(c)) return null;
            if (trimmed.equals("/sdcard") || trimmed.startsWith("/sdcard/")) {
                trimmed = sharedRoot().getAbsolutePath() + trimmed.substring("/sdcard".length());
            }
            try {
                File f = new File(trimmed).getCanonicalFile();
                return isForbiddenPath(f) ? null : f;
            } catch (Exception e) {
                return null;
            }
        }

        while (trimmed.startsWith("/")) trimmed = trimmed.substring(1);
        while (trimmed.endsWith("/")) trimmed = trimmed.substring(0, trimmed.length() - 1);
        if (trimmed.isEmpty()) return null;
        if (trimmed.contains("..")) return null;

        File base = root(c);
        File target = new File(base, trimmed);
        try {
            String basePath = base.getCanonicalPath();
            String targetPath = target.getCanonicalPath();
            if (!targetPath.equals(basePath) && !targetPath.startsWith(basePath + File.separator)) {
                return null;
            }
            return target;
        } catch (Exception e) {
            return null;
        }
    }

    /** 系统级禁区：这些地方就算有权限也不许碰（删了会出大事）。 */
    private static boolean isForbiddenPath(File f) {
        String p = f.getAbsolutePath();
        if (p.equals("/") || p.equals("/system") || p.startsWith("/system/")
                || p.equals("/proc") || p.startsWith("/proc/")
                || p.equals("/sys") || p.startsWith("/sys/")
                || p.equals("/dev") || p.startsWith("/dev/")
                || p.equals("/vendor") || p.startsWith("/vendor/")
                || p.equals("/data") || p.startsWith("/data/")
                || p.equals("/etc") || p.startsWith("/etc/")) {
            return true;
        }
        return false;
    }

    /* ─────────────────────── 工具声明 ─────────────────────── */

    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(final Context ctx) {
        return tools(ctx, null);
    }

    /**
     * @param askAccess 没权限时界面层用来弹窗请主人授权的回调（可为 null）
     */
    /**
     * 【1.1.72 改】askAccess 由 Runnable 升为「请求并等结果」：
     * 没权限时界面层弹窗请主人授权、等主人点完（或 120 秒超时）才返回 true/false；
     * 拿到权限本次调用当场接着干，不再让模型等主人开完再重调一次。
     * 返回 false 的分两种：主人明确拒绝/本次不给，或正有另一个权限请求在等（撞车）。
     */
    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(
            final Context ctx, final java.util.function.BooleanSupplier askAccess) {
        List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new ToolSpec() {
            public String name() { return "list_files"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("list_files",
                        "看看手机上的文件夹里有什么（名字、大小、修改时间）。传绝对路径看手机存储上的任意文件夹"
                                + "（如 /storage/emulated/0、/storage/emulated/0/Download、/storage/emulated/0/DCIM/Camera）；"
                                + "不传就看根目录（拿到所有文件权限时是手机存储根，否则是你自己的文件区）。"
                                + "找文件先从这里一层层看，或者直接用 search_files 按名字搜。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "要看的目录绝对路径；留空看默认根目录；文件区相对路径也可以")),
                        new String[0]);
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                if (!TextUtil.isEmpty(path) && !hasAllFilesAccess(ctx) && path.trim().startsWith("/")) {
                    if (!ensureAccess(askAccess)) return noAccessRefusedMsg(path);
                }
                return list(ctx, path);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "search_files"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("search_files",
                        "按文件名在手机里找文件（包含匹配、不分大小写）。主人说「帮我找手机上的某张图/某个文件」就用它，"
                                + "找到后用 send_file 把路径发过去。默认从手机存储根目录开始找（需要所有文件权限）；"
                                + "也可以传 base 限定在某个文件夹里搜。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "query", com.xiaoyu.agent.mobile.net.ToolRegistry.str("文件名里包含的关键字，如 发票、.pdf"),
                                "base", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：从哪个目录开始搜的绝对路径；留空=手机存储根目录")),
                        "query");
            }

            public String run(JSONObject args) throws Exception {
                String base = args.optString("base", "");
                if (!hasAllFilesAccess(ctx)) {
                    if (!ensureAccess(askAccess)) {
                        return noAccessRefusedMsg(TextUtil.isEmpty(base) ? sharedRoot().getAbsolutePath() : base);
                    }
                }
                return search(ctx, args.optString("query", ""), base);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "read_file"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("read_file",
                        "读手机上的一个文件并返回内容。支持文本文件（UTF-8）、PDF、Word(.docx)。"
                                + "大文件可以分次读：返回里会告诉你总字数，用 offset（从第几个字开始）接着读就行，没有文件大小上限。"
                                + "路径可以是绝对路径（需所有文件权限）或文件区相对路径。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "文件路径，如 /storage/emulated/0/Download/a.txt 或 notes/todo.md"),
                                "offset", com.xiaoyu.agent.mobile.net.ToolRegistry.num(
                                        "可选：从第几个字开始读，默认 0"),
                                "limit", com.xiaoyu.agent.mobile.net.ToolRegistry.num(
                                        "可选：本次最多读多少字，默认 200000")),
                        "path");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                if (!hasAllFilesAccess(ctx) && path.trim().startsWith("/")) {
                    if (!ensureAccess(askAccess)) return noAccessRefusedMsg(path);
                }
                long offset = Math.max(0, args.optLong("offset", 0));
                int limit = (int) Math.max(1, Math.min(READ_CHUNK_CHARS * 2, args.optLong("limit", READ_CHUNK_CHARS)));
                return read(ctx, path, offset, limit);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "write_file"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("write_file",
                        "在手机上写一个文本文件（覆盖同名文件，没建过的父目录会自动建，不限大小）。"
                                + "绝对路径可写到手机存储任意位置（需所有文件权限），相对路径写在文件区。"
                                + "写好之后可以用 send_file 交给主人。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "文件路径，如 notes/todo.md 或 /storage/emulated/0/Download/笔记.txt"),
                                "content", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "要写进去的完整文本"),
                                "append", com.xiaoyu.agent.mobile.net.ToolRegistry.bool(
                                        "可选：true 表示追加到末尾而不是覆盖")),
                        "path", "content");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                if (!hasAllFilesAccess(ctx) && path.trim().startsWith("/")) {
                    if (!ensureAccess(askAccess)) return noAccessRefusedMsg(path);
                }
                return write(ctx, path, args.optString("content", ""), args.optBoolean("append", false));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "delete_file"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("delete_file",
                        "删掉手机上的一个文件（不可恢复）。传 recursive=true 可以删掉整个文件夹和里面的东西。"
                                + "路径可以是绝对路径（需所有文件权限）或文件区相对路径。"
                                + "主人明确让你清理时才用；不确定就先 list_files 看一眼。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str("要删的文件或目录路径"),
                                "recursive", com.xiaoyu.agent.mobile.net.ToolRegistry.bool(
                                        "可选：true 才允许删非空目录")),
                        "path");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                if (!hasAllFilesAccess(ctx) && path.trim().startsWith("/")) {
                    if (!ensureAccess(askAccess)) return noAccessRefusedMsg(path);
                }
                return delete(ctx, path, args.optBoolean("recursive", false));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "move_file"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("move_file",
                        "把文件或文件夹移动到另一个位置（也可以用来改名，把 dst 写成同一目录下的新名字）。"
                                + "整理、归类手机文件时用。目标父目录不存在会自动建。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "src", com.xiaoyu.agent.mobile.net.ToolRegistry.str("原路径"),
                                "dst", com.xiaoyu.agent.mobile.net.ToolRegistry.str("新路径（完整的新文件名/目录名）")),
                        "src", "dst");
            }

            public String run(JSONObject args) throws Exception {
                String src = args.optString("src", "");
                String dst = args.optString("dst", "");
                if (!hasAllFilesAccess(ctx) && (src.trim().startsWith("/") || dst.trim().startsWith("/"))) {
                    if (!ensureAccess(askAccess)) {
                        return noAccessRefusedMsg(src.trim().startsWith("/") ? src : dst);
                    }
                }
                return move(ctx, src, dst);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "make_dir"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("make_dir",
                        "新建一个文件夹（多层自动建）。绝对路径需所有文件权限，相对路径在文件区。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str("文件夹路径")),
                        "path");
            }

            public String run(JSONObject args) throws Exception {
                String path = args.optString("path", "");
                if (!hasAllFilesAccess(ctx) && path.trim().startsWith("/")) {
                    if (!ensureAccess(askAccess)) return noAccessRefusedMsg(path);
                }
                return makeDir(ctx, path);
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "download_file"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("download_file",
                        "把网上的一个文件下载到手机上（不限大小，流式落盘）。"
                                + "不传 path 就存到 下载/小鱼Agent/（有所有文件权限时）或文件区的 downloads/；"
                                + "也可以传具体保存路径。只认 http/https **直链**——B 站、抖音这类带签名防盗链的"
                                + "页面链接解析不了（那是电脑版命令行工具 yt-dlp 的活），别假装能下。"
                                + "下完告诉主人存哪了；下载的图片会自动挂进聊天给主人看，"
                                + "视频/音乐做完媒体扫描主人能在相册里直接播。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "url", com.xiaoyu.agent.mobile.net.ToolRegistry.str("文件的 http/https 直链"),
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "可选：保存路径（绝对路径或文件区相对路径）")),
                        "url");
            }

            public String run(JSONObject args) throws Exception {
                return download(ctx, args.optString("url", ""), args.optString("path", ""), askAccess);
            }
        });

        /**
         * 【2026-11-23 加·主人要的「发送给我」】
         * 【1.1.9 改】支持绝对路径（手机上任意位置，需所有文件权限）+ 聊天图片裸文件名。
         */
        list.add(new ToolSpec() {
            public String name() { return "send_file"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("send_file",
                        "把手机上的一个文件交给主人：文件会直接保存到手机公共的「下载/小鱼Agent/」文件夹（不用主人再手动点保存），"
                                + "返回里会给出保存后的位置；"
                                + "可以是绝对路径（手机存储任意位置，需所有文件权限）、本会话工作目录的相对路径，"
                                + "也可以传聊天图片的文件名（如 gen-xxx.png）或手机里找到的图片/文件绝对路径。"
                                + "写好东西、下载完、帮主人找到文件之后，就用它交给主人。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "文件路径（绝对路径或文件区相对路径）")),
                        "path");
            }

            public String run(JSONObject args) {
                String path = args.optString("path", "");
                if (!hasAllFilesAccess(ctx) && path.trim().startsWith("/")) {
                    if (!ensureAccess(askAccess)) return noAccessRefusedMsg(path);
                }
                File f = resolve(ctx, path);
                if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
                if (!f.exists()) return "失败：没有这个文件：" + path;
                if (f.isDirectory()) return "失败：这是目录，不是文件";
                return "已准备好发送：" + path + "（会直接存进手机「下载/小鱼Agent/」文件夹）";
            }
        });

        return list;
    }

    /**
     * 【1.1.72 改】请求权限并等结果：回调返回 true = 权限到手，本次调用当场接着干。
     * 回调为 null（没接界面层）或返回 false（主人拒绝/超时/撞车）都按没拿到处理，
     * 由调用方用 noAccessRefusedMsg 如实告诉模型，别假装「再调一次就行」。
     */
    private static boolean ensureAccess(java.util.function.BooleanSupplier askAccess) {
        if (askAccess == null) return false;
        try {
            return askAccess.getAsBoolean();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private static String noAccessRefusedMsg(String path) {
        return "失败：还没拿到「所有文件访问权限」，看不了 " + path
                + "。刚才已经代主人发起了授权请求（弹窗/系统页），但主人这次没给"
                + "（或正在等另一个权限请求处理完）。不用反复重调这个工具：等主人"
                + "明确说给了，或先用文件区相对路径干活；实在需要访问手机存储里的"
                + "文件，再请主人回复后重试。";
    }

    /** 少写点样板：Tool 接口只有三个方法，匿名类继承它就不用每个都 @Override。 */
    private abstract static class ToolSpec
            implements com.xiaoyu.agent.mobile.net.ToolRegistry.Tool {
    }

    /** 小工具集：不为几个判空去引 android.text.TextUtils（单测/纯 Java 也能用）。 */
    static final class TextUtil {
        static boolean isEmpty(String s) {
            return s == null || s.trim().isEmpty();
        }
    }

    /* ─────────────────────── 动作 ─────────────────────── */

    private static String list(Context c, String path) {
        File base;
        boolean rootMode = TextUtil.isEmpty(path);
        if (rootMode) {
            base = hasAllFilesAccess(c) ? sharedRoot() : root(c);
        } else {
            base = resolve(c, path);
        }
        if (base == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!base.exists()) return "失败：没有这个路径：" + base.getAbsolutePath() + "。先用 list_files 看一眼。";
        if (!base.isDirectory()) {
            return "这不是文件夹，是个文件（" + human(base.length()) + "）：" + base.getAbsolutePath();
        }
        File[] kids = base.listFiles();
        if (kids == null) {
            return "失败：这个目录读不出来" + (hasAllFilesAccess(c) ? "" : "（需要主人的「所有文件访问权限」）");
        }
        Arrays.sort(kids, (a, b) -> {
            if (a.isDirectory() != b.isDirectory()) return a.isDirectory() ? -1 : 1;
            return a.getName().compareToIgnoreCase(b.getName());
        });
        StringBuilder out = new StringBuilder("目录：" + base.getAbsolutePath()
                + "（共 " + kids.length + " 项）\n");
        int shown = Math.min(kids.length, LIST_LIMIT);
        for (int i = 0; i < shown; i++) {
            File f = kids[i];
            if (f.isDirectory()) {
                out.append("📁 ").append(f.getName()).append("/\n");
            } else {
                out.append(f.getName()).append("  (").append(human(f.length())).append(", ")
                        .append(when(f.lastModified())).append(")\n");
            }
        }
        if (kids.length > shown) out.append("……还有 ").append(kids.length - shown).append(" 项没列出来\n");
        if (rootMode && hasAllFilesAccess(c)) {
            out.append("\n（这是手机存储根目录；也可以用相对路径访问你自己的文件区。）");
        }
        return out.toString().trim();
    }

    private static String search(Context c, String query, String basePath) {
        if (TextUtil.isEmpty(query)) return "失败：query 不能为空";
        File base = TextUtil.isEmpty(basePath) ? sharedRoot() : resolve(c, basePath);
        if (base == null) return "失败：base 路径不合法";
        if (!base.isDirectory()) return "失败：base 不是目录：" + base.getAbsolutePath();
        String q = query.trim().toLowerCase(Locale.ROOT);
        List<String> hits = new ArrayList<>();
        int[] visited = new int[]{0};
        walkSearch(base, q, hits, visited, 0);
        if (hits.isEmpty()) {
            return "在 " + base.getAbsolutePath() + " 下没找到名字包含「" + query + "」的文件（扫了 "
                    + visited[0] + " 项）。可以换个关键字，或者用 list_files 一层层看。";
        }
        StringBuilder out = new StringBuilder("找到 " + hits.size() + " 个（在 " + base.getAbsolutePath() + " 下）：\n");
        for (String h : hits) out.append(h).append('\n');
        if (hits.size() >= SEARCH_LIMIT) out.append("……命中太多，只列前 ").append(SEARCH_LIMIT).append(" 个，可以加 base 缩小范围\n");
        return out.toString().trim();
    }

    private static void walkSearch(File dir, String q, List<String> hits, int[] visited, int depth) {
        if (depth > 12 || hits.size() >= SEARCH_LIMIT || visited[0] >= SEARCH_VISIT_LIMIT) return;
        File[] kids = dir.listFiles();
        if (kids == null) return;
        for (File f : kids) {
            if (hits.size() >= SEARCH_LIMIT || visited[0] >= SEARCH_VISIT_LIMIT) return;
            visited[0]++;
            String name = f.getName();
            if (name.startsWith(".")) continue; // 隐藏目录/文件（.thumbnails 之类）跳过
            if (name.toLowerCase(Locale.ROOT).contains(q)) {
                hits.add(f.getAbsolutePath() + (f.isDirectory() ? "/" : "  (" + human(f.length()) + ")"));
            }
            if (f.isDirectory()) walkSearch(f, q, hits, visited, depth + 1);
        }
    }

    /**
     * 读文件：文本类按字符分块（offset/limit），不限文件大小；
     * PDF/Word 先提取正文再按同样方式分块；二进制文件拒绝并给原因。
     */
    private static String read(Context c, String path, long offset, int limitChars) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!f.exists()) return "失败：没有这个文件：" + path + "。先用 list_files 看一眼。";
        if (f.isDirectory()) return "失败：这是个目录，不是文件";
        String lower = f.getName().toLowerCase(Locale.ROOT);
        String text;
        if (lower.endsWith(".pdf") || lower.endsWith(".docx")) {
            byte[] raw = readAllBytes(f);
            try {
                if (lower.endsWith(".pdf")) {
                    text = com.xiaoyu.agent.mobile.net.DocText.extractPdf(raw);
                } else {
                    text = com.xiaoyu.agent.mobile.net.DocText.extractDocx(raw);
                }
            } catch (OutOfMemoryError oom) {
                return "失败：这个文件太大了，手机内存里一次解不开，没法提取文字";
            }
            return chunk("《" + path + "》", text, offset, limitChars);
        }
        // 先探 4KB 看是不是二进制
        byte[] head = new byte[4096];
        int n;
        try (InputStream in = new FileInputStream(f)) {
            n = in.read(head);
        }
        for (int i = 0; i < n; i++) {
            if (head[i] == 0) return "失败：这不是文本文件（二进制内容），手机上当文本读不了";
        }
        StringBuilder sb = new StringBuilder();
        long skipped = 0;
        try (InputStreamReader r = new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8)) {
            char[] buf = new char[8192];
            int read;
            while (skipped < offset && (read = r.read(buf)) > 0) {
                if (skipped + read <= offset) {
                    skipped += read;
                    continue;
                }
                int start = (int) (offset - skipped);
                sb.append(buf, start, read - start);
                skipped = offset;
            }
            while (sb.length() < limitChars && (read = r.read(buf)) > 0) {
                int take = Math.min(read, limitChars - sb.length());
                sb.append(buf, 0, take);
                if (take < read) break;
            }
        } catch (IOException e) {
            return "失败：读不出来：" + e.getMessage();
        }
        // 还要知道总长度才能说「后面还有」，所以再量一次（流式数，不占内存）
        long total = countChars(f, offset + sb.length());
        return chunk("《" + path + "》", sb.toString(), offset, limitChars, total);
    }

    /** 统计文件总字符数（只数到 stopAt 之后就不再数了，用来判断还有没有后续）。 */
    private static long countChars(File f, long already) {
        long total = already;
        try (InputStreamReader r = new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8)) {
            char[] buf = new char[16384];
            int n;
            long count = 0;
            while ((n = r.read(buf)) > 0) count += n;
            total = count;
        } catch (Exception ignored) {
        }
        return total;
    }

    private static String chunk(String title, String text, long offset, int limitChars) {
        return chunk(title, text, offset, limitChars, text.length());
    }

    private static String chunk(String title, String text, long offset, int limitChars, long total) {
        if (offset >= total) return title + " 共 " + total + " 字，offset=" + offset + " 已经超过末尾了。";
        int from = (int) Math.min(Integer.MAX_VALUE, offset);
        String piece = from >= text.length() ? "" : text.substring(from, Math.min(text.length(), from + limitChars));
        long end = offset + piece.length();
        StringBuilder out = new StringBuilder();
        out.append(title).append(" 共 ").append(total).append(" 字");
        if (offset > 0 || end < total) {
            out.append("（本次显示第 ").append(offset).append("~").append(end).append(" 字）");
        }
        out.append("：\n\n").append(piece);
        if (end < total) {
            out.append("\n\n……后面还有 ").append(total - end).append(" 字，用 offset=").append(end).append(" 继续读");
        }
        return out.toString();
    }

    /**
     * 删除：文件直接删；目录要 recursive=true（默认 false，防止一句误删整棵目录树）。
     * 删不掉时会把「哪些没删掉」列出来，不静默。
     */
    private static String delete(Context c, String path, boolean recursive) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!f.exists()) return "失败：没有这个路径：" + path + "。先用 list_files 看一眼。";
        // 禁止删共享存储根 / 文件区根 / 应用数据目录
        try {
            String p = f.getCanonicalPath();
            if (p.equals(sharedRoot().getCanonicalPath()) || p.equals(root(c).getCanonicalPath())
                    || p.equals(c.getFilesDir().getCanonicalPath())) {
                return "失败：不能删根目录：" + p;
            }
        } catch (Exception ignored) {
        }
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null && kids.length > 0 && !recursive) {
                return "失败：这是个非空文件夹（" + kids.length + " 项）。确实要连里面的东西一起删，请带 recursive=true。";
            }
        }
        int[] stats = new int[]{0, 0}; // 成功数, 失败数
        List<String> failed = new ArrayList<>();
        deleteTree(f, stats, failed);
        if (stats[1] > 0 && stats[0] == 0) {
            return "失败：删不掉（可能还被别的程序占着或没权限）。";
        }
        String msg = "删掉了：" + f.getAbsolutePath() + "（文件 " + stats[0] + " 个" + (stats[1] > 0 ? "，失败 " + stats[1] + " 个" : "") + "）";
        if (!failed.isEmpty()) {
            msg += "\n没删掉的：\n" + String.join("\n", failed.subList(0, Math.min(20, failed.size())));
        }
        return msg;
    }

    private static void deleteTree(File f, int[] stats, List<String> failed) {
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) {
                for (File k : kids) deleteTree(k, stats, failed);
            }
        }
        if (f.delete()) stats[0]++;
        else {
            stats[1]++;
            if (failed.size() < 50) failed.add(f.getAbsolutePath());
        }
    }

    private static String write(Context c, String path, String content, boolean append) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        File parent = f.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            return "失败：建不出目录 " + parent.getAbsolutePath();
        }
        try (OutputStreamWriter w = new OutputStreamWriter(
                new FileOutputStream(f, append), StandardCharsets.UTF_8)) {
            w.write(content == null ? "" : content);
            w.flush();
        } catch (IOException e) {
            return "失败：写不进去（" + e.getMessage() + "）";
        }
        return (append ? "追加好了：" : "写好了：") + f.getAbsolutePath()
                + "（" + human(f.length()) + "）。要交给主人就用 send_file。";
    }

    private static String move(Context c, String srcPath, String dstPath) throws Exception {
        File src = resolve(c, srcPath);
        File dst = resolve(c, dstPath);
        if (src == null || dst == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (!src.exists()) return "失败：原路径不存在：" + srcPath;
        if (src.getAbsolutePath().equals(dst.getAbsolutePath())) return "失败：原路径和目标一样";
        if (dst.exists()) {
            return "失败：目标已经存在：" + dst.getAbsolutePath() + "。换个名字，或者先用 delete_file 删掉它。";
        }
        File parent = dst.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            return "失败：建不出目录 " + parent.getAbsolutePath();
        }
        if (src.renameTo(dst)) return "移好了：" + src.getAbsolutePath() + " → " + dst.getAbsolutePath();
        // 跨分区 rename 会失败：退化成「拷完删原件」
        try {
            copyTree(src, dst);
        } catch (Exception e) {
            return "失败：移不过去：" + e.getMessage();
        }
        int[] stats = new int[]{0, 0};
        List<String> failed = new ArrayList<>();
        deleteTree(src, stats, failed);
        if (!failed.isEmpty()) return "拷过去了，但原件没删干净：" + String.join("、", failed.subList(0, 5));
        return "移好了（跨分区拷贝）：" + src.getAbsolutePath() + " → " + dst.getAbsolutePath();
    }

    private static void copyTree(File src, File dst) throws IOException {
        if (src.isDirectory()) {
            if (!dst.exists() && !dst.mkdirs()) throw new IOException("建不出目录 " + dst.getAbsolutePath());
            File[] kids = src.listFiles();
            if (kids != null) {
                for (File k : kids) copyTree(k, new File(dst, k.getName()));
            }
            return;
        }
        try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    private static String makeDir(Context c, String path) {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (f.exists()) return f.isDirectory() ? "已经有了：" + f.getAbsolutePath() : "失败：那里已经有个同名文件";
        if (!f.mkdirs()) return "失败：建不出文件夹（没权限，或者父路径不是目录）";
        return "建好了文件夹：" + f.getAbsolutePath();
    }

    /* ─────────────────────── 下载 ─────────────────────── */

    /**
     * 【1.1.9 加】下载网址文件到手机：流式落盘，不限大小。
     * 默认存到 下载/小鱼Agent/（有全盘权限）或文件区 downloads/。
     */
    private static String download(Context c, String urlStr, String pathArg,
            java.util.function.BooleanSupplier askAccess) throws Exception {
        if (TextUtil.isEmpty(urlStr)) return "失败：url 不能为空";
        URL url;
        try {
            url = new URL(urlStr.trim());
        } catch (Exception e) {
            return "失败：网址不对：" + urlStr;
        }
        String scheme = url.getProtocol() == null ? "" : url.getProtocol().toLowerCase(Locale.ROOT);
        if (!scheme.equals("http") && !scheme.equals("https")) return "失败：只支持 http/https 地址";
        // 【1.1.10 加】HLS 清单不是普通文件，交给 VideoTools.downloadHls 去拉分片、解密、拼接
        String probePath = url.getPath() == null ? "" : url.getPath().toLowerCase(Locale.ROOT);
        if (probePath.endsWith(".m3u8") || urlStr.toLowerCase(Locale.ROOT).contains(".m3u8")) {
            return com.xiaoyu.agent.mobile.video.VideoTools.downloadHls(c, urlStr.trim(), pathArg, askAccess);
        }

        String fileName = guessFileName(url);
        File dest;
        if (!TextUtil.isEmpty(pathArg)) {
            File p = resolve(c, pathArg);
            if (p == null) {
                if (!hasAllFilesAccess(c) && pathArg.trim().startsWith("/")) {
                    if (!ensureAccess(askAccess)) return noAccessRefusedMsg(pathArg);
                    p = resolve(c, pathArg);
                    if (p == null) return "失败：保存路径不合法";
                } else {
                    return "失败：保存路径不合法";
                }
            }
            dest = (p.isDirectory() || pathArg.trim().endsWith("/")) ? new File(p, fileName) : p;
        } else if (hasAllFilesAccess(c)) {
            File dir = new File(Environment.getExternalStoragePublicDirectory(
                    Environment.DIRECTORY_DOWNLOADS), "小鱼Agent");
            dest = new File(dir, fileName);
        } else {
            dest = new File(new File(root(c), "downloads"), fileName);
        }
        File parent = dest.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            return "失败：建不出保存目录 " + parent.getAbsolutePath();
        }

        String finalUrl = urlStr.trim();
        for (int hop = 0; hop < 6; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(finalUrl).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20_000);
            conn.setReadTimeout(60_000);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android) XiaoyuAgent");
            int code = conn.getResponseCode();
            if (code == 301 || code == 302 || code == 303 || code == 307 || code == 308) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null) return "失败：下载地址跳转没有目标";
                finalUrl = new URL(new URL(finalUrl), loc).toString();
                continue;
            }
            if (code < 200 || code >= 300) {
                conn.disconnect();
                return "失败：下载地址返回 HTTP " + code;
            }
            long total = 0;
            try (InputStream in = conn.getInputStream();
                 OutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    total += n;
                }
                out.flush();
            } finally {
                conn.disconnect();
            }
            return "下载好了：" + dest.getAbsolutePath() + "（" + human(total) + "）。"
                    + "要交给主人就用 send_file 把这个路径传过去。";
        }
        return "失败：跳转次数太多";
    }

    private static String guessFileName(URL url) {
        String path = url.getPath();
        String name = path == null ? "" : path;
        int slash = name.lastIndexOf('/');
        if (slash >= 0) name = name.substring(slash + 1);
        name = name.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (name.isEmpty()) name = "download-" + System.currentTimeMillis();
        if (name.length() > 120) name = name.substring(0, 120);
        return name;
    }

    /* ─────────────────────── 交给主人 ─────────────────────── */

    /**
     * 【2026-11-23 加】写二进制（内置浏览器下载文件用）。
     * 【1.1.9 改】去掉 64MB 上限 —— 直接写盘，没有大小限制。
     */
    public static String writeBytes(Context c, String path, byte[] data) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（用绝对路径或文件区相对路径）";
        if (data == null) return "失败：没有拿到内容";
        File parent = f.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            return "失败：建不出目录 " + parent.getName();
        }
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(data);
        }
        return "存好了：" + path + "（" + human(data.length) + "）。要交给主人就用 send_file。";
    }

    /**
     * 【2026-11-23 加】把文件区里的一个文件读到内存，交给界面去走系统「保存到…」面板。
     * 【1.1.9 改】去掉 16MB 上限；界面导出已改成流式拷文件，尽量走流式而不是这个。
     */
    public static byte[] bytesForExport(Context c, String path) throws Exception {
        File f = resolve(c, path);
        if (f == null || !f.exists() || f.isDirectory()) return null;
        return readAllBytes(f);
    }

    private static byte[] readAllBytes(File f) throws Exception {
        try (InputStream in = new FileInputStream(f);
             java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
            byte[] chunk = new byte[64 * 1024];
            int n;
            while ((n = in.read(chunk)) > 0) out.write(chunk, 0, n);
            return out.toByteArray();
        }
    }

    /** 导出时的建议文件名（SAF 面板里预填的那个）。 */
    public static String exportName(String path) {
        String name = path == null ? "xiaoyu-file" : path;
        int slash = name.lastIndexOf('/');
        if (slash >= 0) name = name.substring(slash + 1);
        return name.isEmpty() ? "xiaoyu-file.txt" : name;
    }

    /**
     * 【2026-11-23 加】把主人通过「导入文件」选的文件额外拷一份进文件区。
     * 【1.1.9 改】去掉 8MB 上限，流式拷任意大小。
     */
    public static String importInto(Context c, InputStream in, String suggestedName) {
        try {
            String name = sanitize(suggestedName);
            File dir = root(c);
            File target = avoidOverwrite(dir, name);
            try (FileOutputStream out = new FileOutputStream(target)) {
                byte[] chunk = new byte[64 * 1024];
                int n;
                while ((n = in.read(chunk)) > 0) out.write(chunk, 0, n);
            }
            return target.getName();
        } catch (Exception e) {
            return null;
        }
    }

    private static String sanitize(String name) {
        String n = name == null ? "" : name.trim();
        if (n.isEmpty()) n = "imported-" + System.currentTimeMillis() + ".txt";
        n = n.replaceAll("[\\\\/:*?\"<>|]", "_");
        if (n.contains("..")) n = n.replace("..", "_");
        if (n.length() > 120) n = n.substring(0, 120);
        return n;
    }

    /** 同名不覆盖：加 -1 / -2 后缀。主人的文件被她悄悄顶掉是最不该发生的事。 */
    private static File avoidOverwrite(File dir, String name) {
        File f = new File(dir, name);
        if (!f.exists()) return f;
        int dot = name.lastIndexOf('.');
        String stem = dot > 0 ? name.substring(0, dot) : name;
        String ext = dot > 0 ? name.substring(dot) : "";
        for (int i = 1; i < 1000; i++) {
            File alt = new File(dir, stem + "-" + i + ext);
            if (!alt.exists()) return alt;
        }
        return new File(dir, stem + "-" + System.currentTimeMillis() + ext);
    }

    private static String human(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024L * 1024) return String.format(Locale.ROOT, "%.1f KB", bytes / 1024.0);
        if (bytes < 1024L * 1024 * 1024) return String.format(Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0));
        return String.format(Locale.ROOT, "%.2f GB", bytes / (1024.0 * 1024.0 * 1024.0));
    }

    private static String when(long ms) {
        return new java.text.SimpleDateFormat("MM-dd HH:mm", Locale.CHINA)
                .format(new java.util.Date(ms));
    }
}
