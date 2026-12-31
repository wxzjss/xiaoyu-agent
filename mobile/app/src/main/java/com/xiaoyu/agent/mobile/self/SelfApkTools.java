package com.xiaoyu.agent.mobile.self;

import android.content.Context;

import com.xiaoyu.agent.mobile.net.ToolRegistry;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipInputStream;
import java.util.Locale;
import java.util.zip.ZipOutputStream;

/**
 * 【2026-12-31 加·改自己（主人令：提取 APK → 在上面改 → 重签 → 覆盖安装）】
 *
 * 小鱼自己就是一个 APK。这一套让她能在手机上对"自己"做 zip 层级的改造：
 *   · self_apk_extract  把自己当前安装包复制进文件区（self-apk/base.apk），
 *                       顺手列出包内条目与解包说明；
 *   · self_apk_repack   把改过的目录树重新打 zip → zipalign → v2 签名（内置自签调试
 *                       证书，与安装包同证书 → 可直接覆盖安装）→ 封口自检 → 放进
 *                       update 目录拉起安装器。
 *
 * 红线（工具说明与结果里都写死，不假装）：
 *   · 只能改 **zip 层**的东西：assets/、res/ 里未被编译引用的资源、.mf 清单外的文本——
 *     **dex（代码）改不了**：手机上没有 smali/baksmali，改代码要走 DevKit 源码工程真编；
 *   · AndroidManifest.xml 是二进制 AXML，文本编辑器改了会装不上；
 *   · v2 签名覆盖后安装器会校验新签名——同证书（内置调试证书）可以直接覆盖装，
 *     但 Google Play 签名的正式包这样改装会失败（本应用是自签分发，不受影响）；
 *   · 改坏了自己：装不上会报错，已装的旧版还在——不存在"把手机上的自己改没了"。
 */
public final class SelfApkTools {

    private SelfApkTools() {}

    public static List<ToolRegistry.Tool> tools(final Context ctx) {
        List<ToolRegistry.Tool> out = new ArrayList<>();

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "self_apk_extract"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("self_apk_extract",
                        "把**小鱼自己当前安装包**提取一份到文件区 self-apk/base.apk（列出包内主要条目）。"
                                + "想改自己的资源/文案/图标就先提取，解包改完用 self_apk_repack 重签安装。"
                                + "只有 zip 层能改（assets/资源/文本）；代码（dex）改不了——要改代码走 DevKit 源码工程真编。",
                        ToolRegistry.props(), new String[0]);
            }
            @Override public String run(JSONObject args) { return extract(ctx); }
        });

        out.add(new ToolRegistry.Tool() {
            @Override public String name() { return "self_apk_repack"; }
            @Override public JSONObject definition() {
                return ToolRegistry.define("self_apk_repack",
                        "把解包并改过的目录树重新打成可安装的小鱼 APK：zip → zipalign → v2 签名"
                                + "（内置自签调试证书，与已装版本同证书，可直接覆盖安装）→ 封口自检 → 拉起安装器。"
                                + "dir 传你改好的解包目录（含 AndroidManifest.xml 的那个根）；改坏 zip 层会自检失败如实报。"
                                + "代码（dex）不在此列。",
                        ToolRegistry.props(
                                "dir", ToolRegistry.str("解包目录（绝对路径或文件区相对路径）"),
                                "name", ToolRegistry.str("输出 APK 名（可选，默认 xiaoyu-mod.apk）")),
                        "dir");
            }
            @Override public String run(JSONObject args) {
                String dir = args == null ? "" : args.optString("dir", "").trim();
                if (dir.isEmpty()) return "失败：self_apk_repack 没给 dir（解包目录）。";
                return repack(ctx, dir, args == null ? "" : args.optString("name", "").trim());
            }
        });

        return out;
    }

    /* ─────────────────────── 提取 ─────────────────────── */

    private static String extract(Context ctx) {
        try {
            String src = ctx.getApplicationInfo() != null ? ctx.getApplicationInfo().sourceDir : null;
            if (src == null || src.isEmpty()) return "失败：拿不到自己的安装包路径（系统没给）。";
            File base = new File(src);
            if (!base.isFile()) return "失败：安装包不在了：" + src;
            File dir = com.xiaoyu.agent.mobile.files.MobileFiles.sharedRoot();
            File out = new File(dir, "self-apk");
            if (!out.exists()) out.mkdirs();
            File dst = new File(out, "base.apk");
            copy(base, dst);
            StringBuilder sb = new StringBuilder("已提取：").append(dst.getAbsolutePath())
                    .append("（").append(DevKit.human(dst.length())).append("）\n包内主要条目：\n");
            int n = 0;
            try (ZipFile z = new ZipFile(dst)) {
                java.util.Enumeration<? extends ZipEntry> en = z.entries();
                while (en.hasMoreElements() && n < 14) {
                    ZipEntry e = en.nextElement();
                    sb.append("· ").append(e.getName()).append("（").append(DevKit.human(e.getSize())).append("）\n");
                    n++;
                }
                if (z.size() > n) sb.append("… 共 ").append(z.size()).append(" 条\n");
            }
            sb.append("\n下一步：解包（run_command 配合文件工具或 unzip 类工具）→ 改 assets/资源/文本 → ")
              .append("self_apk_repack dir=解包目录 重签安装。")
              .append("\n红线：dex（代码）与二进制 AndroidManifest.xml 改不了；要改代码走 DevKit 源码工程真编。");
            return sb.toString();
        } catch (Throwable t) {
            return "失败：提取 APK 出错（" + String.valueOf(t) + "）。";
        }
    }

    /* ─────────────────────── 重打包 → 对齐 → 签名 → 自检 → 安装 ─────────────────────── */

    private static String repack(Context ctx, String dirArg, String nameArg) {
        try {
            File root = resolveDir(ctx, dirArg);
            if (root == null) return "失败：解包目录不存在：" + dirArg;
            File manifest = new File(root, "AndroidManifest.xml");
            if (!manifest.isFile()) {
                return "失败：目录里没有 AndroidManifest.xml——dir 要传解包的**根目录**（清单所在的那个）。";
            }
            String name = nameArg.isEmpty() ? "xiaoyu-mod.apk" : safeName(nameArg);

            File work = new File(com.xiaoyu.agent.mobile.files.MobileFiles.sharedRoot(), "self-apk");
            if (!work.exists()) work.mkdirs();
            File unsigned = new File(work, "unsigned.apk");
            File aligned = new File(work, "aligned.apk");
            File signed = new File(work, name);
            long t0 = System.currentTimeMillis();

            /* 1) 目录树 → zip（STORED 不压也行，统一 DEFLATED；reso 不参与，交给 zipalign -p） */
            try (ZipOutputStream zo = new ZipOutputStream(new FileOutputStream(unsigned))) {
                zipTree(root, root, zo);
            }

            /* 2) zipalign -p 4（DevKit 自带静态二进制） */
            File zipalign = DevKit.nativeBin(ctx, "zipalign");
            if (zipalign == null || !zipalign.isFile()) {
                return "失败：这台设备上没有 zipalign（DevKit 只带 arm64 的 aapt2/zipalign）。";
            }
            DevKit.Proc zp = DevKit.exec(new File(root, ".").getParentFile(),
                    new ArrayList<>(java.util.Arrays.asList(zipalign.getAbsolutePath(), "-f", "-p", "4",
                            unsigned.getAbsolutePath(), aligned.getAbsolutePath())), 120_000);
            if (zp.code != 0 || !aligned.isFile()) {
                return "失败：zipalign 没过（exit=" + zp.code + "）\n" + tail(zp.out, 600);
            }

            /* 3) v2 签名（内置自签调试证书，与已装版本同证书 → 可覆盖安装） */
            File keyDer = DevKit.assetTarget(ctx, "debug.key.der");
            File certDer = DevKit.assetTarget(ctx, "debug.cert.der");
            PrivateKey key = ApkSigner.loadPrivateKey(keyDer);
            X509Certificate cert = ApkSigner.loadCert(certDer);
            File tmpSigned = new File(work, "signed.apk");
            ApkSigner.signV2(aligned, tmpSigned, key, cert, 24);
            copy(tmpSigned, signed);

            /* 4) 封口自检（ZIP 能读 + 系统解析得出）——过不了就不交付 */
            String verifyErr = DevKit.verifyBuiltApk(ctx, signed);
            if (verifyErr != null) {
                return "失败（封口自检没过，装不上这个包，已留在 self-apk/ 方便排查）：\n" + verifyErr
                        + "\n文件：" + signed.getAbsolutePath();
            }

            /* 5) 放进 update 目录 + 拉起安装器 */
            File upd = com.xiaoyu.agent.mobile.LocalFileProvider.updateDir(ctx);
            if (!upd.exists()) upd.mkdirs();
            File ins = new File(upd, "self-" + name);
            copy(signed, ins);
            String installNote = DevKit.launchInstaller(ctx, ins);

            return "重签完成 ✅\nAPK：" + ins.getAbsolutePath() + "（" + DevKit.human(signed.length())
                    + "，耗时 " + (System.currentTimeMillis() - t0) + " ms）\n签名：v2（内置自签调试证书，可直接覆盖安装）"
                    + installNote
                    + "\n\n提醒：装的是你改过的包；改坏了装不上会如实报自检失败，已装的旧版不受影响。";
        } catch (Throwable t) {
            return "失败：self_apk_repack 出错（" + String.valueOf(t) + "）。";
        }
    }

    /* ─────────────────────── 小工具 ─────────────────────── */

    private static File resolveDir(Context ctx, String arg) {
        File f = new File(arg);
        if (!f.isAbsolute()) {
            File ws = com.xiaoyu.agent.mobile.files.MobileFiles.sharedRoot();
            f = new File(ws, arg);
        }
        return f.isDirectory() ? f : null;
    }

    private static String safeName(String n) {
        String s = n.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        if (!s.toLowerCase(Locale.ROOT).endsWith(".apk")) s += ".apk";
        return s.isEmpty() ? "xiaoyu-mod.apk" : s;
    }

    private static void zipTree(File root, File cur, ZipOutputStream zo) throws IOException {
        File[] kids = cur.listFiles();
        if (kids == null) return;
        for (File f : kids) {
            String rel = root.toPath().relativize(f.toPath()).toString().replace('\\', '/');
            if (f.isDirectory()) {
                zo.putNextEntry(new ZipEntry(rel + "/"));
                zo.closeEntry();
                zipTree(root, f, zo);
            } else {
                zo.putNextEntry(new ZipEntry(rel));
                try (InputStream in = new FileInputStream(f)) {
                    byte[] buf = new byte[64 * 1024];
                    int n;
                    while ((n = in.read(buf)) > 0) zo.write(buf, 0, n);
                }
                zo.closeEntry();
            }
        }
    }

    private static void copy(File src, File dst) throws IOException {
        try (FileInputStream in = new FileInputStream(src); FileOutputStream out = new FileOutputStream(dst)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
        }
    }

    private static String tail(String s, int n) {
        if (s == null) return "";
        return s.length() <= n ? s : s.substring(s.length() - n);
    }
}
