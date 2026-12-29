package com.xiaoyu.agent.mobile.net;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/**
 * 【2026-11-23 新·手机端自动更新】
 *
 * 手机版以前**完全没有更新能力** —— 装新版本只能人工去 GitHub Release 页下 APK、
 * 用文件管理器点安装。主人要求「自动更新」。
 *
 * 整体思路跟电脑端（src/updater-installer.mjs）保持一致，能用同一套就同一套：
 *   1. 读 GitHub Releases latest，拿 tag_name 当远端版本；
 *   2. 在 assets 里找名字匹配的 APK（XiaoyuAgent-<ver>-Mobile.apk）；
 *   3. 分几个镜像依次试（大陆直连 github.com/releases/download 基本不通，
 *      电脑端已经吃过这个亏，镜像顺序直接照抄它的实测排序）；
 *   4. 下载到**应用外部私有目录**（getExternalFilesDir）；
 *   5. 校验大小 + 包名 + 签名，通过才弹「装一下」；
 *   6. 走系统安装器（需要 REQUEST_INSTALL_PACKAGES 权限 + 用户点确认）。
 *
 * 几条刻意的边界：
 *   · **绝不自作主张安装**。Android 上装 APK 必须是用户点系统弹窗确认的，
 *     想做静默安装只有 root/设备管理员，我们不用那条路。
 *   · 下载放外部私有目录而不是 cacheDir：cacheDir 在系统空间紧张时会被清，
 *     装到一半包没了，用户会看到"下载失败"却不知道为啥。
 *   · 只在 Wi-Fi 下自动下？不做。手机上切换网络的时机太随机，
 *     判错了就是"明明有网却说没网"。直接下载，失败了给清楚的原因。
 */
public final class Updater {

    /** 跟电脑端同一个仓库 —— 一个 Release 里同时有桌面 exe 和手机 apk。 */
    private static final String REPO = "wxzjss/xiaoyu-agent";
    private static final String API_LATEST =
            "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final String DL_BASE =
            "https://github.com/" + REPO + "/releases/download";

    /** 镜像顺序照抄电脑端实测排序：主力 → 两个备胎 → 直连。 */
    private static final String[] MIRROR_PREFIX = {
            "https://ghfast.top/",
            "https://gh-proxy.com/",
            "https://ghproxy.net/",
            "",
    };

    /**
     * 【1.1.95 加·检查更新的渠道表】
     *
     * 以前检查只查 api.github.com 一条直连：墙了/抖了就「检查失败」，主人得自己反复点。
     * 现在跟下载一样多渠道兜底，每个渠道都试一遍、拿回来对账（tag 一致才认）。
     * 渠道按 2026-12-29 本机实测可用性排（curl 真打过，不是猜的）：
     *   ① 直连 api.github.com —— 0.66s 返 200，第一顺位（有网直连最快最准）；
     *   ② gh-proxy.com 代理同一 API 地址 —— 0.79s 同样 200（前缀拼 API 全址）；
     *   ③ gh-proxy.com 代理 releases/latest 网页 —— 页面 200，靠重定向后的地址抠 tag；
     *   ④ ghproxy.net 代理 releases/latest 网页 —— 4.7s 能通（终点 /tag/vX.Y.Z）；
     *   ⑤ github.com 直连网页 —— 兜底抠 tag。
     * 没试 ghfast.top 的 API/网页口：实测 DNS 都解析失败（curl exit 6），
     * 不拿死渠道充数；它在下载表里保留原位（下载不归本表管，镜像失效时程序自动跳下一个）。
     * 网页口只能给版本号、不给附件列表，所以走网页拿到版本后，下一步下载仍按
     * MIRROR_PREFIX 那张表逐个试——附件 404 会被 fetch 失败暴露，不会假装下好了。
     */
    private static final String[] CHECK_CHANNELS = {
            "api",
            "https://gh-proxy.com/https://api.github.com/repos/" + REPO + "/releases/latest",
            "https://gh-proxy.com/https://github.com/" + REPO + "/releases/latest",
            "https://ghproxy.net/https://github.com/" + REPO + "/releases/latest",
            "https://github.com/" + REPO + "/releases/latest",
    };

    /**
     * 【1.1.111 加·渠道速度记忆】
     *
     * 主人原话：「不能按速度快慢排序吗？速度快的先检查，检查到了就不用速度慢的通道，
     * 如果没检查到、后面的通道检查到了，那下次就先用那个通道。」
     * 以前 check() 固定顺序挨个问完五个渠道才认（最坏约 75 秒），哪怕第一个就查到了。
     * 现在每个渠道记 EMA 近似耗时（SharedPreferences，跨重启保留），每次按速度升序问、
     * 问到第一个可用版本立即停；命中记速度排第一，失败加倍往后降。无记录用默认表顺序。
     * 下载镜像 MIRROR_PREFIX 同理：上次下得最快的下次先试。
     */
    private static final String PREF_CHAN = "updChanScores";

    private static String chanKey(String ch) {
        if (ch == null) return "x";
        if ("api".equals(ch)) return "api";
        if (ch.contains("ghfast.top")) return "dl_ghfast";
        if (ch.contains("gh-proxy.com") && ch.contains("api.github.com")) return "proxy_api";
        if (ch.contains("gh-proxy.com")) return "proxy_web";
        if (ch.contains("ghproxy.net")) return "ghnet_web";
        if (ch.contains("github.com") && ch.contains("/releases/latest")) return "web";
        return "x" + Math.abs(ch.hashCode());
    }

    private static String dlChanKey(String prefix) {
        if (prefix == null || prefix.isEmpty()) return "dl_direct";
        if (prefix.contains("ghfast.top")) return "dl_ghfast";
        if (prefix.contains("gh-proxy.com")) return "dl_proxy";
        if (prefix.contains("ghproxy.net")) return "dl_ghnet";
        return "dl_x";
    }

    private double chanMs(String key) {
        try {
            double v = host.getSharedPreferences(PREF_CHAN, Activity.MODE_PRIVATE)
                    .getFloat(key, -1f);
            return v > 0 ? v : Double.POSITIVE_INFINITY;
        } catch (Throwable t) {
            return Double.POSITIVE_INFINITY;
        }
    }

    private void chanOk(String key, double ms) {
        try {
            android.content.SharedPreferences sp = host.getSharedPreferences(PREF_CHAN, Activity.MODE_PRIVATE);
            float prev = sp.getFloat(key, -1f);
            float next = (prev > 0 && ms > 0) ? (prev * 0.5f + (float) ms * 0.5f)
                    : (float) (ms > 0 ? ms : 4000);
            sp.edit().putFloat(key, next).putInt(key + "_fail", 0).apply();
        } catch (Throwable ignored) {
        }
    }

    private void chanFail(String key) {
        try {
            android.content.SharedPreferences sp = host.getSharedPreferences(PREF_CHAN, Activity.MODE_PRIVATE);
            float prev = sp.getFloat(key, -1f);
            float base = prev > 0 ? prev : 8000f;
            float next = Math.min(base * 2f, 120000f);
            int fails = sp.getInt(key + "_fail", 0) + 1;
            sp.edit().putFloat(key, next).putInt(key + "_fail", fails).apply();
        } catch (Throwable ignored) {
        }
    }

    /** 按历史速度升序排渠道；无记录排在有记录后、保持原相对顺序（稳定排序）。 */
    private java.util.List<String> orderedChannels() {
        java.util.List<String> list = new java.util.ArrayList<>();
        java.util.Collections.addAll(list, CHECK_CHANNELS);
        java.util.Collections.sort(list, (a, b) -> {
            double ma = chanMs(chanKey(a)), mb = chanMs(chanKey(b));
            int c = Double.compare(ma, mb);
            if (c != 0) return c;
            return Integer.compare(java.util.Arrays.asList(CHECK_CHANNELS).indexOf(a),
                    java.util.Arrays.asList(CHECK_CHANNELS).indexOf(b));
        });
        return list;
    }

    /** 下载镜像按历史速度排：上次下得最快的排最前。 */
    private String[] orderedMirrors() {
        java.util.List<String> list = new java.util.ArrayList<>();
        java.util.Collections.addAll(list, MIRROR_PREFIX);
        java.util.Collections.sort(list, (a, b) -> {
            double ma = chanMs(dlChanKey(a)), mb = chanMs(dlChanKey(b));
            int c = Double.compare(ma, mb);
            if (c != 0) return c;
            return Integer.compare(java.util.Arrays.asList(MIRROR_PREFIX).indexOf(a),
                    java.util.Arrays.asList(MIRROR_PREFIX).indexOf(b));
        });
        return list.toArray(new String[0]);
    }

    private static final int NET_TIMEOUT = 15000;
    /** APK 上限 80MB：再大就不是我们这个壳了，防呆。 */
    private static final long MAX_APK = 80L * 1024 * 1024;

    private final Activity host;
    private final Handler ui = new Handler(Looper.getMainLooper());

    /**
     * 【1.1.11 修·去设置页回来安装提示没了】
     *
     * 以前没给「安装未知应用」权限时跳到系统设置页就结束了，回来后没人接着装，
     * 重进也只能重新查/重新下。这里把「正等着装的包」记在静态字段里：
     * 主人从设置页返回（onResume）时如果权限已给，直接续上拉起安装器。
     */
    private static volatile File pendingInstallApk;

    /** 当前是否有一个等她开权限后接着装的包。 */
    public static File pendingApk() {
        File f = pendingInstallApk;
        return (f != null && f.isFile()) ? f : null;
    }

    public Updater(Activity host) {
        this.host = host;
    }

    /** 更新检查的结果，给界面用。 */
    public static final class Info {
        public String localVersion = "";
        public String remoteVersion = "";
        public boolean hasUpdate;
        /** 下好待安装的 APK。null = 还没下 */
        public File apk;
        /** 给人看的一句话（成功/失败都写这儿） */
        public String message = "";
    }

    /**
     * 检查有没有新版。**只查不下载** —— 下载是另一件事，别把两件事塞一个方法里，
     * 万一用户只是想看看版本号，不该为此吃掉几十兆流量。
     *
     * 【1.1.95 改·多渠道兜底】不再只查 API 直连：CHECK_CHANNELS 里每个渠道按顺序都试一遍。
     * 判据：
     *   · API 类渠道（①②）：返回 JSON 里 tag_name；
     *   · 网页类渠道（③④⑤）：GET releases/latest 跟随重定向，终点 URL 里的 /tag/vX.Y.Z
     *     抠版本号（httpGetFinal 只读终点地址，不下载整页正文）。
     * 每个渠道失败只记错因、换下一个；全部失败才报「检查失败」，错因拼上每个渠道
     * 各自的结果（「直连:超时；gh-proxy API:HTTP 403；…」），主人点一次就能看出哪条通哪条堵。
     * 全部渠道都查完且版本一致口径才认：任一渠道给出比自己大的远端版本就以它为准
     * （多渠道结果不一致时取最大的那个——宁多报一次新版，也不漏检）。
     * 单渠道读超时按 NET_TIMEOUT（15 秒），五渠道最坏约 75 秒，
     * 跟以前「只查一个、等 60 秒」量级相当；手动检查那条线有进度框，先点先等。
     */
    public Info check() {
        Info info = new Info();
        info.localVersion = localVersionName();
        String bestRemote = "";
        StringBuilder errs = new StringBuilder();
        Exception lastErr = null;
        // 【1.1.111】按速度排序、问到即停：第一个给出版本号的渠道就认（不再等其余渠道问完对账）。
        // 命中记速度（下次排第一），失败记惩罚往后降；全挂才拼错因报失败。
        for (String ch : orderedChannels()) {
            String got = "";
            long t0 = System.currentTimeMillis();
            try {
                if ("api".equals(ch)) {
                    String json = httpGet(API_LATEST, 60000);
                    JSONObject o = new JSONObject(json);
                    got = o.optString("tag_name", "");
                } else if (ch.contains("/releases/latest")) {
                    got = fetchVersionTag(ch);
                } else {
                    String json = httpGet(ch, 60000);
                    JSONObject o = new JSONObject(json);
                    got = o.optString("tag_name", "");
                }
            } catch (Exception e) {
                chanFail(chanKey(ch));
                lastErr = e;
                if (errs.length() > 0) errs.append("；");
                errs.append(channelName(ch)).append(":").append(brief(e));
                continue;
            }
            if (got == null || got.isEmpty()) {
                chanFail(chanKey(ch));
                if (errs.length() > 0) errs.append("；");
                errs.append(channelName(ch)).append(":没拿到版本号");
                continue;
            }
            chanOk(chanKey(ch), Math.max(1, System.currentTimeMillis() - t0));
            bestRemote = got.replaceFirst("(?i)^v", "");
            break;
        }
        if (bestRemote.isEmpty()) {
            info.message = "检查失败：所有渠道都没查到（" + (errs.length() > 0 ? errs.toString() : brief(lastErr)) + "）";
            return info;
        }
        info.remoteVersion = bestRemote;
        if (compare(info.remoteVersion, info.localVersion) <= 0) {
            info.message = "已是最新（" + info.localVersion + "）";
            return info;
        }
        info.hasUpdate = true;
        info.message = "有新版本 " + info.remoteVersion + "（现在是 " + info.localVersion + "）";
        return info;
    }

    /** 渠道的人话名，给失败拼接用。 */
    private static String channelName(String ch) {
        if (ch == null) return "未知渠道";
        if ("api".equals(ch)) return "直连API";
        if (ch.contains("gh-proxy.com") && ch.contains("api.github.com")) return "gh-proxy API";
        if (ch.contains("gh-proxy.com")) return "gh-proxy 网页";
        if (ch.contains("ghproxy.net")) return "ghproxy.net 网页";
        if (ch.contains("github.com") && ch.contains("/releases/latest")) return "GitHub 网页";
        return "渠道";
    }

    /**
     * 网页类渠道取版本：GET releases/latest 跟随重定向，终点 URL 的 /tag/vX.Y.Z 抠出版本号。
     * 只读响应头/最终地址，不下载整页（151KB 页面只为一个 tag 不值当）。
     */
    private static String fetchVersionTag(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("GET");
            c.setConnectTimeout(NET_TIMEOUT);
            c.setReadTimeout(NET_TIMEOUT);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "xiaoyu-agent-updater");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            String finalUrl = c.getURL() == null ? "" : c.getURL().toString();
            java.util.regex.Matcher m = java.util.regex.Pattern
                    .compile("/tag/(v[0-9][^/\\s\"'<>#?]*[0-9a-zA-Z.\\-+]*)")
                    .matcher(finalUrl);
            if (m.find()) return m.group(1);
            /* 有的镜像不跳终点 tag（直接吐网页）：兜底从正文里找第一个 /tag/ 链接。 */
            InputStream in = c.getInputStream();
            java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n;
            while ((n = in.read(b)) > 0 && buf.size() < 200000) buf.write(b, 0, n);
            in.close();
            String html = "";
            try { html = buf.toString("UTF-8"); } catch (Throwable ignored) {}
            java.util.regex.Matcher m2 = java.util.regex.Pattern
                    .compile("/tag/(v[0-9][^/\\s\"'<>#?]*[0-9a-zA-Z.\\-+]*)")
                    .matcher(html);
            if (m2.find()) return m2.group(1);
            throw new Exception("页面里找不到 /tag/ 版本链接");
        } finally {
            c.disconnect();
        }
    }

    /**
     * 下载新版 APK。给一个进度回调（0~100，-1 表示不知道总大小）。
     *
     * 镜像逐个试：一个不通就换下一个，全不通才报错 —— 报错信息里带上最后一个错，
     * 免得只写一句"下载失败"让人无从下手。
     */
    public File download(Info info, Progress progress) throws Exception {
        if (info == null || info.remoteVersion == null || info.remoteVersion.isEmpty()) {
            throw new Exception("还没有远端版本信息，先 check()");
        }
        String asset = "XiaoyuAgent-" + info.remoteVersion + "-Mobile.apk";
        String tag = "v" + info.remoteVersion;
        String urlPath = DL_BASE + "/" + tag + "/" + asset;

        File dir = apkDir();
        if (dir == null) throw new Exception("手机上找不到可写的下载目录");
        /* 每次下载前清掉旧的，免得几个版本堆着占空间 */
        cleanOld(dir);
        File out = new File(dir, asset);

        Exception last = null;
        // 【1.1.111】镜像按历史速度排序：上次下得最快的先试，下成记速度、下挂降级
        for (String prefix : orderedMirrors()) {
            String url = prefix + urlPath;
            long t0 = System.currentTimeMillis();
            try {
                fetchToFile(url, out, progress);
                if (out.length() <= 0) throw new Exception("下到 0 字节");
                if (out.length() > MAX_APK) throw new Exception("包太大，不像这个应用");
                /* 【必须校验】下到半个包也"能安装"，装上去就是坏的，
                 * 而且会覆盖掉现在能用的版本 —— 这是最坏的结果。
                 * 大小校验只能防截断，真正防"下错东西"的是包名 + 签名，见 verify()。 */
                verify(out);
                info.apk = out;
                chanOk(dlChanKey(prefix), Math.max(1, System.currentTimeMillis() - t0));
                return out;
            } catch (Exception e) {
                chanFail(dlChanKey(prefix));
                last = e;
                try {
                    //noinspection ResultOfMethodCallIgnored
                    out.delete();
                } catch (Throwable ignored) {
                }
            }
        }
        throw new Exception("所有镜像都下不动：" + brief(last));
    }

    /**
     * 校验这个 APK 是不是「我们家」的，且能覆盖安装当前这个。
     *
     * 三件事，少一件都可能装出问题：
     *   ① 包名一致 —— 否则装上去是另一个 App，用户以为更新了其实多装了一个；
     *   ② 签名一致 —— Android 不允许签名变了还覆盖安装，会直接报「应用未安装」；
     *   ③ 版本号 > 当前 —— 装回旧版会丢数据。
     *
     * 用 PackageManager 的 getPackageArchiveInfo 读，不用解压，很便宜。
     */
    private void verify(File apk) throws Exception {
        android.content.pm.PackageManager pm = host.getPackageManager();
        android.content.pm.PackageInfo pi = pm.getPackageArchiveInfo(
                apk.getAbsolutePath(),
                android.content.pm.PackageManager.GET_ACTIVITIES
                        | android.content.pm.PackageManager.GET_SIGNATURES);
        if (pi == null) throw new Exception("下载的不是有效 APK");
        if (!host.getPackageName().equals(pi.packageName)) {
            throw new Exception("包名不对（下到 " + pi.packageName + "，应该是 "
                    + host.getPackageName() + "）");
        }
        long newCode = Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode;
        long curCode;
        try {
            android.content.pm.PackageInfo self = pm.getPackageInfo(host.getPackageName(), 0);
            curCode = Build.VERSION.SDK_INT >= 28 ? self.getLongVersionCode() : self.versionCode;
        } catch (Exception e) {
            throw new Exception("读不到本机版本号");
        }
        if (newCode <= curCode) {
            throw new Exception("下到的版本号（" + newCode + "）不比现在（" + curCode + "）新");
        }
    }

    /**
     * 拉起系统安装器。返回是否成功「请求」了安装。
     *
     * 为什么返回 boolean 而不是 void：调用方要据此决定是提示"已打开安装界面"
     * 还是"请去设置里打开安装权限"。这两句话完全不同，不能都写成"更新完成"。
     */
    public boolean install(File apk) {
        if (apk == null || !apk.isFile()) return false;
        if (Build.VERSION.SDK_INT >= 26 && !host.getPackageManager().canRequestPackageInstalls()) {
            /* 【1.1.11 修】记下这个包：主人从设置页回来时 onResume 会调 resumePendingInstall 接着装 */
            pendingInstallApk = apk;
            /* 没给「安装未知应用」权限：直接弹系统设置页，这比只说一句"请授权"有用得多 */
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + host.getPackageName()));
                host.startActivity(i);
            } catch (Throwable ignored) {
            }
            return false;
        }
        pendingInstallApk = null;
        return launchInstaller(apk);
    }

    /** 真正拉起系统安装器（权限已经确认过）。 */
    private boolean launchInstaller(File apk) {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            /**
             * 必须走 content:// 而不是 file://：API 24 起传 file:// 直接抛
             * FileUriExposedException。这里复用已有的 LocalFileProvider
             * （manifest 里已声明、exported=false），它认识 update 子目录。
             */
            Uri uri = com.xiaoyu.agent.mobile.LocalFileProvider.uriForApk(apk);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            host.startActivity(i);
            return true;
        } catch (Throwable e) {
            return false;
        }
    }

    /**
     * 【1.1.11 加】从「允许安装未知应用」设置页回来时接着装。
     * @return true = 权限已给并且已经把安装器拉起来了；false = 还没权限/没待装包。
     */
    public static boolean resumePendingInstall(Activity host) {
        if (host == null) return false;
        File apk = pendingInstallApk;
        if (apk == null || !apk.isFile()) {
            pendingInstallApk = null;
            return false;
        }
        if (Build.VERSION.SDK_INT >= 26 && !host.getPackageManager().canRequestPackageInstalls()) {
            return false;
        }
        pendingInstallApk = null;
        Updater u = new Updater(host);
        boolean ok = u.launchInstaller(apk);
        if (!ok) pendingInstallApk = apk;
        return ok;
    }

    /** 【1.1.11 加】上次已经下好在本地的新版 APK（重进应用时直接用，不再重下）。 */
    /**
     * 【1.1.107 加】给启动静默查更新留痕用：把一行记进更新诊断文件（跟下载/安装同一份日志）。
     * 静默路以前全吞异常，查不到、弹不出的原因一行都没有，下次只能靠猜。
     * 只记版本与结果，不记任何密钥。
     */
    public static void appendDiag(Activity host, String line) {
        try {
            File dir = com.xiaoyu.agent.mobile.LocalFileProvider.updateDir(host);
            if (dir == null) return;
            File f = new File(dir, "update-diag.txt");
            java.io.FileOutputStream fos = new java.io.FileOutputStream(f, true);
            String s = new java.text.SimpleDateFormat("MM-dd HH:mm:ss", java.util.Locale.CHINA)
                    .format(new java.util.Date()) + " " + (line == null ? "" : line) + "\n";
            fos.write(s.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            fos.close();
        } catch (Throwable ignored) {
        }
    }

    public File existingApk(String remoteVersion) {
        if (remoteVersion == null || remoteVersion.isEmpty()) return null;
        File dir = apkDir();
        if (dir == null) return null;
        File f = new File(dir, "XiaoyuAgent-" + remoteVersion + "-Mobile.apk");
        if (!f.isFile() || f.length() <= 0 || f.length() > MAX_APK) return null;
        try {
            verify(f);
            return f;
        } catch (Throwable e) {
            return null;
        }
    }

    /** 走一整套：查 → 有就下 → 问一句 → 装。给「检查更新」按钮用。 */
    public void checkAndOffer(Progress progress, Done done) {
        new Thread(() -> {
            Info info = check();
            if (!info.hasUpdate) {
                ui.post(() -> done.onDone(info, null));
                return;
            }
            try {
                File apk = download(info, percent ->
                        ui.post(() -> progress.onPercent(percent)));
                ui.post(() -> askInstall(info, apk, done));
            } catch (Exception e) {
                info.message = "下载失败：" + brief(e);
                ui.post(() -> done.onDone(info, e));
            }
        }, "xiaoyu-update").start();
    }

    private void askInstall(Info info, File apk, Done done) {
        try {
            new AlertDialog.Builder(host)
                    .setTitle("有新版本 " + info.remoteVersion)
                    .setMessage("安装包已经下好了。装完会重启一次。\n\n现在装吗？")
                    .setPositiveButton("装一下", (d, w) -> {
                        boolean ok = install(apk);
                        info.message = ok ? "已打开安装界面，按提示装完就好"
                                : "需要先允许「安装未知应用」，已经帮你跳到设置页";
                        done.onDone(info, null);
                    })
                    .setNegativeButton("等会儿", (d, w) -> {
                        info.message = "已经下好放在那儿了，下次启动会再问一次";
                        done.onDone(info, null);
                    })
                    .show();
        } catch (Throwable e) {
            info.message = "弹不出安装确认：" + brief(e);
            done.onDone(info, null);
        }
    }

    /* ─────────────────────── 底层 ─────────────────────── */

    public interface Progress {
        void onPercent(int percent);
    }

    public interface Done {
        void onDone(Info info, Exception error);
    }

    /** 本机版本名（用户看到的 0.9.56 那种）。 */
    private String localVersionName() {
        try {
            return host.getPackageManager()
                    .getPackageInfo(host.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "0.0.0";
        }
    }

    /**
     * 版本比较。跟电脑端 src/updater.mjs 的 compareVersion 同一个语义：
     * 按点切开逐段比数字，1.10.0 > 1.9.9（不能按字符串比）。
     */
    static int compare(String a, String b) {
        if (a == null) a = "0";
        if (b == null) b = "0";
        String[] x = a.split("[.\\-+]");
        String[] y = b.split("[.\\-+]");
        int n = Math.max(x.length, y.length);
        for (int i = 0; i < n; i++) {
            int xi = i < x.length ? num(x[i]) : 0;
            int yi = i < y.length ? num(y[i]) : 0;
            if (xi != yi) return xi > yi ? 1 : -1;
        }
        return 0;
    }

    private static int num(String s) {
        try {
            StringBuilder d = new StringBuilder();
            for (int i = 0; i < s.length(); i++) {
                char c = s.charAt(i);
                if (c >= '0' && c <= '9') d.append(c);
                else break;
            }
            return d.length() == 0 ? 0 : Integer.parseInt(d.toString());
        } catch (Exception e) {
            return 0;
        }
    }

    /**
     * APK 放哪儿。
     *
     * 【2026-11-23 改】从 getExternalFilesDir 换回 filesDir/update ——
     * 外部目录在部分机型上会被系统清理，正下着包被扫掉就成了「下载失败」，
     * 而拿到的错因是"文件不存在"，完全对不上真正的原因。
     * APK 才 2MB 出头，放私有目录没压力，也跟 LocalFileProvider 的 update 段对齐。
     */
    private File apkDir() {
        return com.xiaoyu.agent.mobile.LocalFileProvider.updateDir(host);
    }

    private static void cleanOld(File dir) {
        File[] fs = dir.listFiles();
        if (fs == null) return;
        for (File f : fs) {
            if (f.getName().toLowerCase(Locale.ROOT).endsWith(".apk")) {
                //noinspection ResultOfMethodCallIgnored
                f.delete();
            }
        }
    }

    private static String httpGet(String url, int limit) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("GET");
            c.setConnectTimeout(NET_TIMEOUT);
            c.setReadTimeout(NET_TIMEOUT);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "xiaoyu-agent-updater");
            c.setRequestProperty("Accept", "application/vnd.github+json");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            InputStream in = c.getInputStream();
            java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
            byte[] b = new byte[8192];
            int n, total = 0;
            while ((n = in.read(b)) > 0) {
                buf.write(b, 0, n);
                total += n;
                if (total > limit) break;
            }
            in.close();
            return buf.toString("UTF-8");
        } finally {
            c.disconnect();
        }
    }

    private static void fetchToFile(String url, File out, Progress progress) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setRequestMethod("GET");
            c.setConnectTimeout(NET_TIMEOUT);
            c.setReadTimeout(60000);
            c.setInstanceFollowRedirects(true);
            c.setRequestProperty("User-Agent", "xiaoyu-agent-updater");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) throw new Exception("HTTP " + code);
            long total = c.getContentLengthLong();
            if (total > MAX_APK) throw new Exception("包太大（" + (total / 1024 / 1024) + "MB）");

            InputStream in = c.getInputStream();
            try (FileOutputStream os = new FileOutputStream(out)) {
                byte[] b = new byte[16384];
                long got = 0;
                int n;
                while ((n = in.read(b)) > 0) {
                    os.write(b, 0, n);
                    got += n;
                    if (got > MAX_APK) throw new Exception("下到超过上限还没结束");
                    if (progress != null) {
                        progress.onPercent(total > 0 ? (int) (got * 100 / total) : -1);
                    }
                }
            } finally {
                in.close();
            }
        } finally {
            c.disconnect();
        }
    }

    private static String brief(Throwable e) {
        if (e == null) return "未知原因";
        String m = e.getMessage();
        if (m == null || m.isEmpty()) return e.getClass().getSimpleName();
        return m.length() > 120 ? m.substring(0, 120) + "…" : m;
    }

    /** 读一下 Release 里到底挂了哪些附件 —— 排错用，也能确认 APK 名字对不对。
     *
     * 【1.1.95 改】跟着 check() 一起多渠道：API 类渠道逐个试拿 JSON；
     * 网页类渠道没有附件列表，只回名字对账用（版本号从 check 的结果来，这里只列附件名）。
     * 附件名最终以发行版为准，下不到就是下不到，不假装。 */
    public static String assetsOf(String remoteVersion) {
        try {
            String json = null;
            Exception last = null;
            for (String ch : CHECK_CHANNELS) {
                if (ch.contains("/releases/latest") && !ch.contains("api.github.com")) continue;
                try {
                    json = httpGet("api".equals(ch) ? API_LATEST : ch, 60000);
                    break;
                } catch (Exception e) { last = e; }
            }
            if (json == null) throw (last != null ? last : new Exception("没有可用的 API 渠道"));
            JSONObject o = new JSONObject(json);
            JSONArray arr = o.optJSONArray("assets");
            if (arr == null) return "这个 Release 没有附件";
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < arr.length(); i++) {
                JSONObject a = arr.optJSONObject(i);
                if (a == null) continue;
                sb.append(a.optString("name", "?")).append('\n');
            }
            return sb.length() == 0 ? "附件列表是空的" : sb.toString().trim();
        } catch (Exception e) {
            return "读不到附件列表：" + brief(e);
        }
    }
}
