package com.xiaoyu.agent.mobile;

import android.content.Context;
import android.content.SharedPreferences;

/**
 * 一对一记住「连哪台电脑」。
 *
 * 存两样：
 *  - base  ：页面地址，形如 http://192.168.1.5:8787
 *  - token ：配对码（电脑端「设置 → 手机连接」里那一串）
 *
 * token 为什么不塞进 URL 里来回传：URL 会进历史记录、WebView 的缓存键、崩溃日志。
 * 所以走 x-mobile-token 请求头（服务端 extractToken 认得），URL 里只留 ?mobile=1 做标记。
 */
final class Prefs {
    private static final String FILE = "xiaoyu";
    private static final String K_BASE = "base";
    private static final String K_TOKEN = "token";
    private static final String K_LABEL = "label";

    /**
     * 深色模式的存处。
     *
     * 【0.9.54】注意这里**不是**上面那个 FILE —— 「连哪台电脑」和「界面偏好」本来就分两个
     * SharedPreferences 文件（xiaoyu / xiaoyu_local），LocalChatActivity 一直写的是后者。
     * 深色开关在设置面板里改（LocalChatActivity），却要在启动跳板 MainActivity 里
     * 建立界面**之前**就读到，所以把「文件 + 键」这两个容易写岔的东西收到这里，
     * 两边都从这里拿，免得哪天一边改名另一边还用着旧键、界面忽然切不回来。
     */
    static final String LOCAL_FILE = "xiaoyu_local";
    static final String K_DARK = "darkMode";

    static SharedPreferences localSp(Context c) {
        return c.getApplicationContext().getSharedPreferences(LOCAL_FILE, Context.MODE_PRIVATE);
    }

    /** 该用深色吗。没有记录就是浅色（跟 0.9.53 之前一样，不留迁移负担）。 */
    static boolean dark(Context c) {
        return localSp(c).getBoolean(K_DARK, false);
    }

    static SharedPreferences sp(Context c) {
        return c.getApplicationContext().getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    static String base(Context c) {
        return sp(c).getString(K_BASE, "");
    }

    static String token(Context c) {
        return sp(c).getString(K_TOKEN, "");
    }

    static String label(Context c) {
        return sp(c).getString(K_LABEL, "");
    }

    static void save(Context c, String base, String token, String label) {
        sp(c).edit()
                .putString(K_BASE, base)
                .putString(K_TOKEN, token)
                .putString(K_LABEL, label == null ? "" : label)
                .apply();
    }

    static void clear(Context c) {
        sp(c).edit().remove(K_BASE).remove(K_TOKEN).remove(K_LABEL).apply();
    }

    /** "192.168.1.5:8787" → "http://192.168.1.5:8787"；顺手把结尾的斜杠去掉 */
    static String normalize(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.isEmpty()) return "";
        // 粘贴整条 URL 的情况：把协议和路径都裁掉，只留 host:port
        int i = s.indexOf("://");
        if (i >= 0) s = s.substring(i + 3);
        int slash = s.indexOf('/');
        if (slash >= 0) s = s.substring(0, slash);
        if (s.isEmpty()) return "";
        if (!s.contains(":")) s = s + ":8787"; // 电脑端默认端口
        return "http://" + s;
    }

    /** xiaoyu://Xy7k2p...  →  配对码；不是这个 scheme 就返回 null */
    static String tokenFromUri(String text) {
        if (text == null) return null;
        String s = text.trim();
        if (!s.startsWith("xiaoyu://")) return null;
        String body = s.substring("xiaoyu://".length());
        int q = body.indexOf('?');
        if (q >= 0) body = body.substring(0, q);
        int slash = body.indexOf('/');
        if (slash >= 0) body = body.substring(0, slash);
        return body.isEmpty() ? null : body;
    }
}
