package com.xiaoyu.agent.mobile.files;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * 【2026-11-23 新·主人要「手机端增加文件读取、写入与发送给我的能力」】
 *
 * 为什么不能像电脑端那样「读任意路径」：
 * Android 从 10 开始就把外部存储卡死了（分区存储），除了应用自己的私有目录，
 * 任何别的路径（相册、下载、微信目录）都必须**用户当场通过系统选择器授权**，
 * 拿不到就没有权限。硬去试只会得到 EACCES —— 而且很容易让主人以为「这功能坏了」。
 *
 * 所以设计成「一个她自己的文件区」：
 *   files/xiaoyu-files/   ← 她读写都在这儿，谁也不用申请权限
 * 主人想让她看别的文件，走「导入文件」—— 系统选择器选完，那份文件被**拷进这个区**，
 * 之后她就能反复读，而不是只有那一次。
 *
 * 这样做的三个好处：
 *   ① 权限上绝对合法，不需要任何运行时授权弹窗；
 *   ② 她的行为可预期 —— 所有路径都相对这个区，不存在「今天能读明天不能」；
 *   ③ 要交给主人的东西也在这儿，用系统的「保存到…」面板原样导出去。
 *
 * 所有入参路径都过 {@link #resolve}：不许绝对路径、不许 ..，越界直接拒。
 */
public final class MobileFiles {

    /** 文件区的目录名。不叫 "files"，免得跟别的模块撞。 */
    private static final String DIR_NAME = "xiaoyu-files";
    /** 单个文件读取上限：8 MB。再大的不是「文件」是数据集，塞进上下文也没用。 */
    private static final long MAX_READ = 8L * 1024 * 1024;
    /** 写文件上限：4 MB。手机上的上下文本来也装不下更大的。 */
    private static final long MAX_WRITE = 4L * 1024 * 1024;
    /** 【2026-11-23 加】下载落盘上限：64 MB。整文件存，跟"写文本"不是一回事。 */
    public static final long MAX_DOWNLOAD = 64L * 1024 * 1024;

    private MobileFiles() {
    }

    /** 文件区根目录，不存在就建。 */
    public static File root(Context c) {
        File dir = new File(c.getFilesDir(), DIR_NAME);
        if (!dir.exists() && !dir.mkdirs()) {
            // 建不出来就把私有目录本身当根 —— 至少读写还能用，不至于整个功能失效
            return c.getFilesDir();
        }
        return dir;
    }

    /**
     * 把用户给的相对路径解析成实际文件，越界返回 null。
     *
     * 这是唯一一道防线：read / write / delete 全都得先过它。少了这一层，
     * 模型写个 "../../../databases/xxx" 就能碰到应用私有数据。
     */
    public static File resolve(Context c, String name) {
        if (name == null) return null;
        String trimmed = name.trim().replace('\\', '/');
        /* 前后斜杠去掉；空 / 绝对路径 / 含 .. 一律拒 */
        while (trimmed.startsWith("/")) trimmed = trimmed.substring(1);
        while (trimmed.endsWith("/")) trimmed = trimmed.substring(0, trimmed.length() - 1);
        if (trimmed.isEmpty()) return null;
        if (trimmed.contains("..")) return null;
        if (trimmed.contains("://") || trimmed.contains(":")) return null;

        File base = root(c);
        File target = new File(base, trimmed);
        try {
            String basePath = base.getCanonicalPath();
            String targetPath = target.getCanonicalPath();
            // 真·落地检查：canonical 之后必须还在 base 里面（防符号链接绕过）
            if (!targetPath.equals(basePath) && !targetPath.startsWith(basePath + File.separator)) {
                return null;
            }
            return target;
        } catch (Exception e) {
            return null;
        }
    }

    /* ─────────────────────── 工具声明 ─────────────────────── */

    /**
     * 【2026-11-23 改·交给注册表】
     *
     * 原来这里是「自己拼一个 JSONArray 再塞进 ToolLoop」，加一个能力就要改 ToolLoop。
     * 现在返回注册表里的 Tool，由 ToolRegistry 统一拼成 JSON。
     *
     * 【2026-11-23 加·删文件】
     * 主人问「除了文件读写与发送还能删除吗」。能，但删除是这个文件区里唯一
     * 不可逆的操作，所以它跟另外四个不是同等地位：
     *   · 只许删文件区里的东西（resolve() 挡越界），不许删目录
     *   · 一次只删一个路径，没有通配符、没有批量 —— 批量误删最难收场
     *   · 删之前先 stat 一次，把「删的是什么、多大」写进结果，主人事后能对照
     * 不做回收站：这块地本来就是我们自己的临时区，绕一圈反而更脏。
     */
    public static java.util.List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(
            final android.content.Context ctx) {
        java.util.List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new ToolSpec() {
            public String name() { return "list_files"; }

            public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("list_files",
                        "看看手机文件区里有哪些文件（名字、大小、修改时间）。要读或改某个文件之前先看这个。"
                                + "这里是你自己在手机上的一块专属空间，主人导入的文件也在里面。",
                        new org.json.JSONObject());
            }

            public String run(org.json.JSONObject args) { return list(ctx); }
        });

        list.add(new ToolSpec() {
            public String name() { return "read_file"; }

            public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("read_file",
                        "读手机文件区里的一个文本文件，返回内容（最多 8 MB）。"
                                + "路径就是 list_files 里看到的名字，可以带子目录。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "文件区里的相对路径，例如 notes/todo.md")),
                        "path");
            }

            public String run(org.json.JSONObject args) throws Exception {
                return read(ctx, args.optString("path", ""));
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "write_file"; }

            public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("write_file",
                        "在手机文件区里写一个文本文件（覆盖同名文件，子目录会自动建）。"
                                + "写好之后可以用 send_file 交给主人。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "文件区里的相对路径，例如 notes/todo.md"),
                                "content", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "要写进去的完整文本")),
                        "path", "content");
            }

            public String run(org.json.JSONObject args) throws Exception {
                return write(ctx, args.optString("path", ""), args.optString("content", ""));
            }
        });

        /**
         * 【2026-11-23 加·主人要的「发送给我」】
         *
         * 这是整个文件能力里唯一有副作用的工具：一调就会在主人屏幕上弹出
         * 系统的保存面板。所以描述里把话说清楚，让模型知道
         * 「这是给主人用的，不是给自己看的」，别一写完就无脑调用。
         */
        list.add(new ToolSpec() {
            public String name() { return "send_file"; }

            public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("send_file",
                        "把文件区里的一个文件交给主人（会在手机上弹出保存面板，"
                                + "主人自己选存到哪儿）；也可以传聊天图片的文件名（如 gen-xxx.png、img-xxx.jpg），"
                                + "把聊天里生成/收到的图片发给主人保存。写完东西想让主人拿到，就用它。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "文件区里的相对路径")),
                        "path");
            }

            public String run(org.json.JSONObject args) {
                /* 真正的面板由界面层在收到 onSendFile 之后弹，这里只做存在性检查 */
                String path = args.optString("path", "");
                File f = resolve(ctx, path);
                if (f == null) return "失败：路径不合法（只能是文件区里的相对路径）";
                if (!f.exists()) return "失败：文件区里没有 " + path;
                if (f.isDirectory()) return "失败：这是目录，不是文件";
                return "已准备好发送：" + path + "（主人的屏幕上会弹出保存面板）";
            }
        });

        list.add(new ToolSpec() {
            public String name() { return "delete_file"; }

            public org.json.JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("delete_file",
                        "删掉文件区里的一个文件（不可恢复）。只能删文件，不能删目录；"
                                + "一次只删一个，没有通配符。主人明确让你清理时才用，"
                                + "不确定就先 list_files 看一眼。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "path", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "文件区里的相对路径")),
                        "path");
            }

            public String run(org.json.JSONObject args) throws Exception {
                return delete(ctx, args.optString("path", ""));
            }
        });

        return list;
    }

    /** 少写点样板：Tool 接口只有三个方法，匿名类继承它就不用每个都 @Override。 */
    private abstract static class ToolSpec
            implements com.xiaoyu.agent.mobile.net.ToolRegistry.Tool {
    }

    /* ─────────────────────── 三个动作 ─────────────────────── */

    private static String list(Context c) {
        File base = root(c);
        List<String> lines = new ArrayList<>();
        collect(base, base, lines, 0);
        if (lines.isEmpty()) return "文件区还是空的。可以用 write_file 建一个，或者让主人从「导入文件」放进来。";
        StringBuilder out = new StringBuilder("文件区：" + base.getAbsolutePath() + "\n");
        for (String line : lines) out.append(line).append('\n');
        return out.toString().trim();
    }

    /** 递归列目录，最多 200 条、最多 4 层 —— 别让一个大目录把上下文撑爆。 */
    private static void collect(File base, File dir, List<String> out, int depth) {
        if (depth > 4 || out.size() >= 200) return;
        File[] kids = dir.listFiles();
        if (kids == null) return;
        Arrays.sort(kids, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));
        for (File f : kids) {
            if (out.size() >= 200) return;
            String rel = relativize(base, f);
            if (f.isDirectory()) {
                out.add(rel + "/");
                collect(base, f, out, depth + 1);
            } else {
                out.add(rel + "  (" + human(f.length()) + ", " + when(f.lastModified()) + ")");
            }
        }
    }

    private static String read(Context c, String path) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（只能是文件区里的相对路径）";
        if (!f.exists()) return "失败：没有这个文件（" + path + "）。先用 list_files 看一眼。";
        if (f.isDirectory()) return "失败：这是个目录，不是文件";
        if (f.length() > MAX_READ) return "失败：文件太大（" + human(f.length()) + "），超过 8 MB 就不读了";

        byte[] bytes = new byte[(int) f.length()];
        try (InputStream in = new FileInputStream(f)) {
            int off = 0;
            while (off < bytes.length) {
                int n = in.read(bytes, off, bytes.length - off);
                if (n < 0) break;
                off += n;
            }
        }
        String text = new String(bytes, StandardCharsets.UTF_8);
        if (text.startsWith("\uFEFF")) text = text.substring(1);
        if (text.indexOf('\0') >= 0) {
            return "失败：这不是文本文件（二进制内容），手机上读不了这种";
        }
        return "《" + path + "》共 " + text.length() + " 字：\n\n" + text;
    }

    /**
     * 【2026-11-23 加·删一个文件】
     *
     * 三条自制约束，比「能不能删」更重要：
     *   ① 只删文件，不删目录 —— 删目录一句 recursive 就能把整块文件区清空，
     *      那种损失是主人找不回来的，而「批量清理」的需求用不到删目录；
     *   ② 路径必须过 resolve()，越界直接拒（跟读写同一道防线）；
     *   ③ 结果里带上「删掉的是什么、多大」，让人事后能核对到底删了啥。
     */
    private static String delete(Context c, String path) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（只能是文件区里的相对路径）";
        if (!f.exists()) return "失败：文件区里没有 " + path + "。先用 list_files 看一眼。";
        if (f.isDirectory()) {
            return "失败：这是目录，不能删。要清掉里面的文件就一个一个删。";
        }
        long size = f.length();
        boolean ok = f.delete();
        if (!ok) return "失败：删不掉（可能还被别的程序占着）";
        return "删掉了：" + path + "（" + human(size) + "）";
    }

    private static String write(Context c, String path, String content) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（只能是文件区里的相对路径）";
        byte[] bytes = content.getBytes(StandardCharsets.UTF_8);
        if (bytes.length > MAX_WRITE) {
            return "失败：内容太大（" + human(bytes.length) + "），单次最多写 4 MB";
        }
        File parent = f.getParentFile();
        if (parent != null && !parent.exists() && !parent.mkdirs()) {
            return "失败：建不出目录 " + parent.getName();
        }
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(bytes);
        }
        return "写好了：" + path + "（" + human(bytes.length) + "）。要交给主人就用 send_file。";
    }

    /* ─────────────────────── 交给主人 ─────────────────────── */

    /**
     * 【2026-11-23 加】写二进制（内置浏览器下载文件用）。
     *
     * 和 write() 分开是因为配额不一样：write 是模型用文本工具写的，
     * 4MB 够用且防误伤；下载是整文件落盘，给到 64MB。
     */
    public static String writeBytes(Context c, String path, byte[] data) throws Exception {
        File f = resolve(c, path);
        if (f == null) return "失败：路径不合法（只能是文件区里的相对路径）";
        if (data == null) return "失败：没有拿到内容";
        if (data.length > MAX_DOWNLOAD) {
            return "失败：文件太大（" + human(data.length) + "），单次最多存 64 MB";
        }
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
     *
     * 为什么不在这里直接写：Android 上「写到主人能看见的地方」必须由主人
     * 在系统面板里选位置（SAF 的 ACTION_CREATE_DOCUMENT），那是 Activity 的事，
     * 这个类拿不到 Activity。所以这里只负责「把字节备好」，界面那边负责弹面板。
     */
    public static byte[] bytesForExport(Context c, String path) throws Exception {
        File f = resolve(c, path);
        if (f == null || !f.exists() || f.isDirectory()) return null;
        if (f.length() > MAX_WRITE * 4) return null;
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = new FileInputStream(f)) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
        }
        return buf.toByteArray();
    }

    /** 导出时的建议文件名（SAF 面板里预填的那个）。 */
    public static String exportName(String path) {
        String name = path == null ? "xiaoyu-file" : path;
        int slash = name.lastIndexOf('/');
        if (slash >= 0) name = name.substring(slash + 1);
        return name.isEmpty() ? "xiaoyu-file.txt" : name;
    }

    /**
     * 【2026-11-23 加】把主人通过「导入文件」选的文件拷进文件区。
     *
     * 拷进来而不是只留一个 content:// 的临时授权：那个授权活不过进程重启，
     * 而且下次想再读同一个文件还得让主人重选一次。拷进来之后就是她自己的文件，
     * 随时能读，也能列出来。
     *
     * @return 落在文件区里的文件名；失败返回 null
     */
    public static String importInto(Context c, InputStream in, String suggestedName) {
        try {
            String name = sanitize(suggestedName);
            File dir = root(c);
            File target = avoidOverwrite(dir, name);
            try (FileOutputStream out = new FileOutputStream(target)) {
                byte[] chunk = new byte[8192];
                int n;
                long total = 0;
                while ((n = in.read(chunk)) > 0) {
                    total += n;
                    if (total > MAX_WRITE * 2) {          // 导入也别超过 8MB
                        out.close();
                        target.delete();
                        return null;
                    }
                    out.write(chunk, 0, n);
                }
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

    private static String relativize(File base, File f) {
        String basePath = base.getAbsolutePath();
        String path = f.getAbsolutePath();
        if (path.startsWith(basePath + File.separator)) {
            return path.substring(basePath.length() + 1).replace(File.separatorChar, '/');
        }
        return f.getName();
    }

    private static String human(long bytes) {
        if (bytes < 1024) return bytes + " B";
        if (bytes < 1024 * 1024) return String.format(java.util.Locale.ROOT, "%.1f KB", bytes / 1024.0);
        return String.format(java.util.Locale.ROOT, "%.1f MB", bytes / (1024.0 * 1024.0));
    }

    private static String when(long ms) {
        return new java.text.SimpleDateFormat("MM-dd HH:mm", java.util.Locale.CHINA)
                .format(new java.util.Date(ms));
    }
}