package com.xiaoyu.agent.mobile.self;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.text.TextUtils;

import com.xiaoyu.agent.mobile.LocalFileProvider;
import com.xiaoyu.agent.mobile.files.MobileFiles;
import com.xiaoyu.agent.mobile.net.ToolRegistry;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.io.PrintStream;
import java.io.PrintWriter;
import java.security.PrivateKey;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * 【1.1.19 加·手机端 DevKit：在手机上真编 APK】
 *
 * 主人要求：给手机端的小鱼 Agent 配齐「开发环境、编译环境、打包签名环境和各种工具」。
 * 手机上没有桌面那套 JDK/Android SDK，也没有 shell，所以把一套**精简到最小**的
 * Android 构建工具链直接打进 APK 里，用手机自己就能把一个 Java 安卓工程编成能装的 APK：
 *
 *   资源   aapt2      （AndroidIDE 的 aarch64 静态二进制，放在 jniLibs，安装后从 nativeLibraryDir 执行）
 *   编译   ecj.jar    （Eclipse 编译器，dex 化后进程内跑、子进程兜底）
 *   运行库 rt.jar     【1.1.92】真 JDK 类 dex 化（给 ecj 自己跑用，见 runInProcess）
 *   转 dex d8.jar     （R8/D8，同上）
 *   对齐   zipalign   （aarch64 静态二进制）
 *   签名   ApkSigner  （纯 Java v2 签名，进程内直接跑，见 ApkSigner.java）
 *   平台   android.jar（API 34，编译时的 classpath / bootclasspath）
 *
 * 工具链来源：
 *   - aapt2 / zipalign：AndroidIDEOfficial/androidide-tools v34.0.4 的 aarch64 版（自带依赖、静态链接）
 *   - ecj：Eclipse ECJ 3.33.0（Maven Central）
 *   - d8：Android build-tools 34.0.0 lib/d8.jar
 *   - rt.jar：JDK 17 的 java.base 等模块类经 d8 --release --min-api 24 合成为 dex
 *     （15225 个类，classes.dex 9.6MB；同 jar 里还带 ecj 的 .rsc 语法表，DexClassLoader 一次装）
 *   - android.jar：Android SDK platform 34
 *   - 调试签名密钥：随机生成的自签 RSA 2048（android/debug 口令那套约定，但**不是**公共 debug key，
 *     每个安装的 App 用的是同一对内置的密钥 —— 这是给主人自用、旁装的，不进商店）
 *
 * 放在 assets/devkit/ 下，首次需要时解压到 filesDir/devkit/（不占重复空间）。
 * 工作目录：filesDir/devkit/，工程目录在文件区（主人/她可以用文件工具直接读写源码）。
 */
public final class DevKit {

    private static final String TOOL_DIR = "devkit";
    /* 【1.1.92】加了 rt.jar 后版本号 1→2，老安装会重新解出新文件（不加 rt.jar 时
     * installed() 只查这几个文件在不在、加个 rt.jar 不 bump 也能靠「缺文件」触发重解，
     * 但分子文件长度都为 0 时才重解——bump 一下更稳，老的 dex 缓存也一并清掉）。 */
    private static final String VER = "2";
    /**
     * assets/devkit 下要解出来的文件。
     * 注意 libaapt2.so / libzipalign.so 不在这里 —— 它们在 jniLibs，安装时系统解到
     * nativeLibraryDir，那里才允许 exec（Android 10+ 禁止执行 data 目录里的文件）。
     */
    private static final String[] ASSET_FILES = {
            "android.jar", "ecj.jar", "d8.jar", "rt.jar", "debug.key.der", "debug.cert.der"
    };

    private DevKit() {
    }

    /* 【1.1.92 加】runInProcess 崩了时的堆栈存根：runInProcess 返回 null 前把栈写这里，
     * runJava 拿到 dalvikvm 兜底结果后拼到输出头。单线程构建流水线用它足够，不必加锁。 */
    private static String crashedProcHint = null;

    /* ─────────────────────── 目录与工具链 ─────────────────────── */

    public static File baseDir(Context c) {
        File d = new File(c.getFilesDir(), TOOL_DIR);
        if (!d.exists()) d.mkdirs();
        return d;
    }

    private static File binDir(Context c) {
        File d = new File(baseDir(c), "bin");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /** 工程根目录：文件区下的 devkit-projects（她可以用相对路径直接写源码）。 */
    public static File projectsDir(Context c) {
        File d = new File(MobileFiles.root(c), "devkit-projects");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /** 编译产物输出目录：文件区下的 devkit-out。 */
    public static File outDir(Context c) {
        File d = new File(MobileFiles.root(c), "devkit-out");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    /** 临时构建目录。 */
    private static File workDir(Context c) {
        File d = new File(baseDir(c), "work");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    static File assetTarget(Context c, String name) {
        return new File(baseDir(c), name);
    }

    /** 工具链是否全部就位（assets 里那几个都解出来了）。 */
    public static boolean installed(Context c) {
        for (String n : ASSET_FILES) {
            File f = assetTarget(c, n);
            if (!f.isFile() || f.length() <= 0) return false;
        }
        File marker = new File(baseDir(c), ".ver");
        if (!marker.isFile()) return false;
        try {
            return VER.equals(readText(marker).trim());
        } catch (Exception e) {
            return false;
        }
    }

    /** 把 assets/devkit 解到 filesDir/devkit（只在缺失或版本变化时覆盖）。 */
    public static String ensureToolchain(Context c) throws Exception {
        if (installed(c)) return "工具链已就位";
        baseDir(c);
        for (String n : ASSET_FILES) {
            File dst = assetTarget(c, n);
            long assetSize = -1;
            try (InputStream probe = c.getAssets().open("devkit/" + n)) {
                /* 解一遍就知道大小；比直接可用性更可靠的是解完看长度 */
                copyStream(probe, dst);
            }
            if (dst.length() <= 0) throw new IOException("解压 " + n + " 失败");
        }
        File ver = new File(baseDir(c), ".ver");
        try (FileOutputStream o = new FileOutputStream(ver)) {
            o.write(VER.getBytes("UTF-8"));
        }
        return "工具链已解压到 " + baseDir(c).getAbsolutePath();
    }

    /** 拿 nativeLibraryDir 里的可执行文件（libaapt2.so / libzipalign.so）。 */
    static File nativeBin(Context c, String name) {
        File dir = new File(c.getApplicationInfo().nativeLibraryDir);
        File f = new File(dir, "lib" + name + ".so");
        if (f.isFile()) {
            if (!f.canExecute()) f.setExecutable(true, false);
            return f;
        }
        /* 个别机型会把 .so 解到别处，兜底再找一遍 bin 目录（如果有手动放的） */
        File alt = new File(binDir(c), name);
        if (alt.isFile()) {
            if (!alt.canExecute()) alt.setExecutable(true, false);
            return alt;
        }
        return null;
    }

    /* ─────────────────────── 子进程执行 ─────────────────────── */

    public static final class Proc {
        public int code = -1;
        public String out = "";
        public String err = "";
    }

    /**
     * 跑一个外部命令，返回退出码与合并的输出（stdout+stderr）。
     *
     * 不碰 Runtime.exec(String)（空格分词不可控），统一 ProcessBuilder + 数组参数。
     */
    public static Proc exec(File cwd, List<String> cmd, long timeoutMs) {
        Proc p = new Proc();
        try {
            ProcessBuilder pb = new ProcessBuilder(cmd);
            if (cwd != null && cwd.isDirectory()) pb.directory(cwd);
            pb.redirectErrorStream(true);
            Process proc = pb.start();
            /* 关掉 stdin，否则有些程序会等输入 */
            try {
                proc.getOutputStream().close();
            } catch (Throwable ignored) {
            }
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            final InputStream in = proc.getInputStream();
            /* 【1.1.19 修】必须用独立线程读管道：子进程（aapt2/d8）写满 64KB 管道缓冲后
             * 会阻塞在 write 上，而这里若也等着它退出，就互相等死。所以读和等分开。 */
            final boolean[] capped = {false};
            Thread reader = new Thread(new Runnable() {
                @Override
                public void run() {
                    byte[] b = new byte[4096];
                    try {
                        int n;
                        while ((n = in.read(b)) >= 0) {
                            synchronized (buf) {
                                if (buf.size() < 512 * 1024) {
                                    buf.write(b, 0, n);
                                } else {
                                    capped[0] = true;
                                }
                            }
                        }
                    } catch (Throwable ignored) {
                    }
                    try {
                        in.close();
                    } catch (Throwable ignored) {
                    }
                }
            }, "devkit-proc-read");
            reader.setDaemon(true);
            reader.start();
            long deadline = System.currentTimeMillis() + Math.max(5000, timeoutMs);
            boolean timedOut = false;
            /* waitFor(timeout) 是 API 26+ 才有的，minSdk 24 所以自己轮询 */
            while (true) {
                try {
                    p.code = proc.exitValue();
                    break;
                } catch (IllegalThreadStateException still) {
                    if (System.currentTimeMillis() > deadline) {
                        timedOut = true;
                        proc.destroy();
                        break;
                    }
                    try {
                        Thread.sleep(30);
                    } catch (InterruptedException ie) {
                        timedOut = true;
                        proc.destroy();
                        break;
                    }
                }
            }
            if (!timedOut) {
                try {
                    reader.join(1500);
                } catch (InterruptedException ignored) {
                }
            }
            if (timedOut) {
                synchronized (buf) {
                    buf.write("\n[超时]".getBytes("UTF-8"));
                }
                p.code = -9;
            }
            synchronized (buf) {
                p.out = new String(buf.toByteArray(), "UTF-8");
            }
            if (capped[0]) p.out += "\n…（输出过长已截断）";
        } catch (Exception e) {
            p.out = "无法启动进程：" + e;
            p.code = -1;
        }
        return p;
    }

    /**
     * 【1.1.32 加】进程内跑 jar 里的 main（ecj / d8）。
     *
     * 返回 null = 这条路走不通（jar 载不进来、类找不到、一调就抛 Error），调用方退回 dalvikvm；
     * 返回非 null = 已跑完（code 0/1 编译结果，或 -9 超时），输出在 out 里。
     */
    private static Proc runInProcess(Context c, File jar, String mainClass, List<String> args, long timeoutMs) {
        if (jar == null || !jar.isFile()) return null;
        final Class<?> cls;
        try {
            File opt = new File(baseDir(c), "dexopt");
            if (!opt.exists()) opt.mkdirs();
            /* 【1.1.92·ecj 专用·手机小鱼原话】DevKit 跑 ecj 时缺 JDK 类：android.jar 不全，
             * 得随工具链带一份真正的 JDK rt.jar，启动时带上它（-bootclasspath rt.jar:android.jar，
             * 或者把 rt.jar 加进 -cp；不要用 -Xbootclasspath 硬拼手机系统里的 core-oj.jar，
             * 会缺 ICU 原生类直接 abort）。只读 ecj.jar 那步保留。
             *
             * 落法（取「加进 -cp」那条）：ART 里没有能手动拼的 -Xbootclasspath，进程内这条路
             * 等价做法是 DexClassLoader 的 dex 路径写成「rt.jar:ecj.jar」。DexClassLoader
             * 按父优先委托（先问 App/boot ClassLoader，找不到才在 rt.jar/ecj.jar 的 dex 里找），
             * 正好补上 Android 缺的那些 JDK 类（java.util.concurrent 的一部分、javax.* 等），
             * 已有的继续用系统原生版，不跟框架打架。子进程兜底那条同口径写成 -cp 的冒号拼接。
             * 注意 rt.jar 进的是 **ecj 自己的运行 classpath**，不是编译用户源码的
             * -bootclasspath 参数——那个仍是 android.jar（rt.jar 里是 dex 不是 .class，
             * ecj 的编译 classpath 读不了；拿真 JDK 类当编译 bootclasspath 还会让用户代码
             * 编得过、到 Android 上跑挂）。d8 不拼 rt.jar：它不直接碰那批类，拼了反而
             * 可能跟它自己的 kotlin 运行时打架。 */
            String loadPath = jar.getAbsolutePath();
            if ("org.eclipse.jdt.internal.compiler.batch.Main".equals(mainClass)) {
                File rt = assetTarget(c, "rt.jar");
                if (rt.isFile() && rt.length() > 0) {
                    loadPath = rt.getAbsolutePath() + File.pathSeparator + jar.getAbsolutePath();
                }
            }
            dalvik.system.DexClassLoader cl = new dalvik.system.DexClassLoader(
                    loadPath, opt.getAbsolutePath(), null, DevKit.class.getClassLoader());
            cls = cl.loadClass(mainClass);
        } catch (Throwable t) {
            return null;
        }
        final Proc p = new Proc();
        final String[] argv = args.toArray(new String[0]);
        final ByteArrayOutputStream cap = new ByteArrayOutputStream();
        final PrintStream oldOut = System.out;
        final PrintStream oldErr = System.err;
        PrintStream psTmp;
        try {
            psTmp = new PrintStream(cap, true, "UTF-8");
        } catch (java.io.UnsupportedEncodingException e) {
            psTmp = new PrintStream(cap, true);
        }
        final PrintStream ps = psTmp;
        final boolean[] crashed = {false};
        Thread worker = new Thread(new Runnable() {
            @Override
            public void run() {
                try {
                    boolean ecj = false;
                    try {
                        cls.getMethod("compile", String[].class);
                        ecj = true;
                    } catch (NoSuchMethodException ignored) {
                    }
                    if (ecj) {
                        /* ecj：new Main(pw, pw, false, ...) 再 compile(argv)；systemExitWhenFinished=false 不让它杀进程 */
                        java.lang.reflect.Constructor<?> ctor = null;
                        boolean five = false;
                        for (java.lang.reflect.Constructor<?> k : cls.getConstructors()) {
                            Class<?>[] pt = k.getParameterTypes();
                            if (pt.length >= 4 && pt[0] == PrintWriter.class && pt[1] == PrintWriter.class
                                    && pt[2] == boolean.class) {
                                ctor = k;
                                five = pt.length == 5;
                                if (five) break;
                            }
                        }
                        if (ctor == null) throw new IllegalStateException("ecj Main 构造器找不到");
                        PrintWriter pw = new PrintWriter(ps, true);
                        Object main = five
                                ? ctor.newInstance(pw, pw, Boolean.FALSE, null, null)
                                : ctor.newInstance(pw, pw, Boolean.FALSE, null);
                        Object ok = cls.getMethod("compile", String[].class).invoke(main, (Object) argv);
                        pw.flush();
                        p.code = Boolean.TRUE.equals(ok) ? 0 : 1;
                    } else {
                        /* d8：build-tools 的 d8.jar 里没有 System.exit 调用，main 返回即完成 */
                        cls.getMethod("main", String[].class).invoke(null, (Object) argv);
                        p.code = 0;
                    }
                } catch (java.lang.reflect.InvocationTargetException ite) {
                    Throwable cause = ite.getCause() != null ? ite.getCause() : ite;
                    cause.printStackTrace(ps);
                    crashed[0] = true;
                    p.code = 1;
                } catch (Throwable t) {
                    t.printStackTrace(ps);
                    crashed[0] = true;
                    p.code = 1;
                } finally {
                    try {
                        ps.flush();
                    } catch (Throwable ignored) {
                    }
                }
            }
        }, "devkit-inproc");
        worker.setDaemon(true);
        try {
            System.setOut(ps);
            System.setErr(ps);
            worker.start();
            worker.join(Math.max(5000, timeoutMs));
        } catch (InterruptedException ie) {
            Thread.currentThread().interrupt();
        } finally {
            try {
                System.setOut(oldOut);
                System.setErr(oldErr);
            } catch (Throwable ignored) {
            }
        }
        boolean timedOut = worker.isAlive();
        if (timedOut) {
            p.code = -9;
            ps.print("\n[超时]");
            ps.flush();
        }
        if (crashed[0] && !timedOut) {
            /* 【1.1.92 改·崩了也留话】进程内这条路一调就炸（链接/版本问题）时不再直接
             * return null 把栈吞掉：把刚才抓到的堆栈存进 p.out 存根，退回 dalvikvm
             * 兜底那条由 runJava 把这次的栈拼到子进程输出前面——以前她只看到子进程
             * 的 exit=134、进程内的真因一次都没露过面，排查全靠猜。 */
            String crashedOut = new String(cap.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
            crashedProcHint = "[进程内跑 ecj/d8 时崩了，异常栈如下（dalvikvm 兜底输出紧随其后）]\n" + crashedOut + "\n";
            return null;
        }
        crashedProcHint = null;
        p.out = new String(cap.toByteArray(), java.nio.charset.StandardCharsets.UTF_8);
        return p;
    }

    /**
     * 用 dalvikvm 跑一个 dex 化的 jar（ecj / d8）。
     *
     * 优先 /system/bin/dalvikvm -cp <jar> <main>；不行再退回 app_process -cp <jar>。
     * 两个入口在不同 ROM 上都有缺失的案例，所以试两遍。
     * 【1.1.32】现在只是 runInProcess 走不通时的兜底。
     */
    public static Proc runJava(Context c, File jar, String mainClass, List<String> args, File cwd, long timeoutMs) {
        /* 【1.1.32 加·根治 DevKit 在部分手机上 ecj 一启动就 SIGABRT(exit=134)】
         *
         * 旧路子：起子进程 `/system/bin/dalvikvm -cp ecj.jar ...` 跑 dex 化的 jar。
         * 在部分机型/新系统上 dalvikvm 这个命令一启动就被 ART abort（SIGABRT，退出码 134），
         * 连最干净的工程都编不了 —— 跟工程代码无关，是「借外部 dalvikvm 进程」这条路本身不可靠。
         * 现在改成优先**进程内**跑：DexClassLoader 把 jar 里的 classes.dex 装进本 App 已经跑着的
         * ART（跟界面同一个运行时，必然可用），反射调 ecj 的 Main.compile / d8 的 main；
         * 输出重定向到内存缓冲，超时由独立线程控制。只有 jar 载不进来 / 一调就抛链接类异常，
         * 才退回老的 dalvikvm → app_process 子进程，旧行为不丢。
         */
        Proc inProc = runInProcess(c, jar, mainClass, args, timeoutMs);
        if (inProc != null) return inProc;

        /* 【1.1.47 加·Android 14+ dalvikvm 只读 dex】主人实测：Android 14+ 要求 dalvikvm 加载的
         * dex 不可写，写在可写目录里一加载就 abort（退出码 134）。启动前把 jar 复制到只读位置
         * （文件 0444、目录 0555）再给 dalvikvm -cp，并清掉 code_cache 里旧的 odex/dex 免得读旧缓存。 */
        File roJar = readOnlyJar(c, jar);
        List<String> base = new ArrayList<>();
        /* 【1.1.92·ecj 子进程拼 rt.jar】和进程内同一条口径（取手机小鱼原话里的
         * 「把 rt.jar 加进 -cp」那条）：ecj 主类时 -cp 写成「rt.jar:ecj.jar」
         * （File.pathSeparator 在 Android 上是冒号）。只读那步保留：
         * 两个 jar 都得走只读位置再拼（readOnlyJar 返回只读副本路径）。 */
        if ("org.eclipse.jdt.internal.compiler.batch.Main".equals(mainClass)) {
            File rt = assetTarget(c, "rt.jar");
            if (rt.isFile() && rt.length() > 0) {
                base.add(readOnlyJar(c, rt).getAbsolutePath() + File.pathSeparator + roJar.getAbsolutePath());
            } else {
                base.add(roJar.getAbsolutePath());
            }
        } else {
            base.add(roJar.getAbsolutePath());
        }
        base.add(mainClass);
        base.addAll(args);

        File tmp = new File(baseDir(c), "tmp");
        if (!tmp.exists()) tmp.mkdirs();

        List<String> cmd = new ArrayList<>(Arrays.asList(
                "/system/bin/dalvikvm", "-Xmx512m",
                "-Djava.io.tmpdir=" + tmp.getAbsolutePath(),
                "-cp"));
        cmd.addAll(base);
        Proc p = exec(cwd, cmd, timeoutMs);
        if (p.code == -1 && p.out.startsWith("无法启动进程")) {
            List<String> cmd2 = new ArrayList<>(Arrays.asList(
                    "/system/bin/app_process", "-Xmx512m",
                    "-Djava.io.tmpdir=" + tmp.getAbsolutePath(),
                    "-cp"));
            cmd2.addAll(base);
            Proc p2 = exec(cwd, cmd2, timeoutMs);
            if (p2.code != -1 || !p2.out.startsWith("无法启动进程")) {
                /* 【1.1.92】进程内崩过的栈拼到兜底输出头：失败时她要看到的是真因，
                 * 不是只有个 exit=134 的子进程尸体。 */
                prependCrashHint(p2);
                return p2;
            }
        }
        prependCrashHint(p);
        return p;
    }

    /** 【1.1.92】把进程内那条路崩掉的堆栈拼到子进程输出最前面（两处返回点共用）。 */
    private static void prependCrashHint(Proc p) {
        if (crashedProcHint != null && crashedProcHint.length() > 0) {
            p.out = crashedProcHint + (p.out == null ? "" : p.out);
        }
        crashedProcHint = null;
    }

    private static void chmod(String path, int mode) {
        try {
            android.system.Os.chmod(path, mode);
        } catch (Throwable ignored) {
        }
    }

    /**
     * 【1.1.47 加】清掉 code_cache 里旧的 odex / dex / vdex / art 以及 dexopt 目录，
     * 免得 dalvikvm 读到旧缓存（换过 jar 后旧 odex 没失效的情况）。
     */
    private static void clearDexCaches(Context c) {
        try {
            File cc = c.getCodeCacheDir();
            File[] kids = cc == null ? null : cc.listFiles();
            if (kids != null) {
                for (File k : kids) {
                    String n = k.getName();
                    if (k.isDirectory() && ("dexopt".equals(n) || "code_cache".equals(n) || "odex".equals(n))) {
                        chmod(k.getAbsolutePath(), 0755);
                        deleteTree(k);
                    } else if (n.endsWith(".odex") || n.endsWith(".dex") || n.endsWith(".vdex") || n.endsWith(".art")) {
                        chmod(k.getAbsolutePath(), 0644);
                        deleteTree(k);
                    }
                }
            }
        } catch (Throwable ignored) {
        }
        for (String sub : new String[]{"dexopt", "code_cache", "tmp/code_cache"}) {
            try {
                File d = new File(baseDir(c), sub);
                if (d.exists()) {
                    chmod(d.getAbsolutePath(), 0755);
                    deleteTree(d);
                }
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * 【1.1.47 加】把 jar 复制到只读位置（文件 0444、目录 0555）再交给 dalvikvm。
     * Android 14+ 上 dalvikvm 加载可写 dex 会直接 abort(134)；只读位置就不会。
     */
    private static File readOnlyJar(Context c, File jar) {
        clearDexCaches(c);
        File dir = new File(baseDir(c), "ro");
        if (dir.exists()) {
            chmod(dir.getAbsolutePath(), 0755);
            File[] old = dir.listFiles();
            if (old != null) {
                for (File f : old) {
                    chmod(f.getAbsolutePath(), 0644);
                    if (f.isDirectory()) { chmod(f.getAbsolutePath(), 0755); }
                    deleteTree(f);
                }
            }
        } else if (!dir.mkdirs()) {
            return jar;
        }
        File dst = new File(dir, jar.getName());
        try {
            copyFile(jar, dst);
        } catch (Throwable t) {
            return jar;
        }
        chmod(dst.getAbsolutePath(), 0444);
        dst.setReadOnly();
        chmod(dir.getAbsolutePath(), 0555);
        return dst;
    }

    /* ─────────────────────── 状态 ─────────────────────── */

    public static String status(Context c) {
        StringBuilder sb = new StringBuilder();
        sb.append("DevKit（手机端设备内编译环境）\n");
        sb.append("ABI: ").append(Build.SUPPORTED_ABIS != null && Build.SUPPORTED_ABIS.length > 0
                ? Build.SUPPORTED_ABIS[0] : "?").append("  SDK: ").append(Build.VERSION.SDK_INT).append('\n');
        sb.append("工具链: ").append(installed(c) ? "已就位" : "未解压（首次构建时自动解压）").append('\n');
        sb.append("工具链目录: ").append(baseDir(c).getAbsolutePath()).append('\n');
        File aapt2 = nativeBin(c, "aapt2");
        File zipalign = nativeBin(c, "zipalign");
        sb.append("aapt2: ").append(aapt2 == null ? "缺失" : aapt2.getAbsolutePath()).append('\n');
        sb.append("zipalign: ").append(zipalign == null ? "缺失" : zipalign.getAbsolutePath()).append('\n');
        sb.append("工程目录（文件区相对路径）: devkit-projects/\n");
        sb.append("输出目录: devkit-out/\n");
        File[] projs = projectsDir(c).listFiles();
        if (projs != null && projs.length > 0) {
            sb.append("已有工程: ");
            for (File f : projs) if (f.isDirectory()) sb.append(f.getName()).append(' ');
            sb.append('\n');
        }
        /* 【1.1.105】四条取证诊断：工具链可见性 + 子进程可读 + 手动跑Java配方 + 贴图边界 */
        sb.append("工具链可见性: ");
        for (String n : ASSET_FILES) {
            File f = assetTarget(c, n);
            sb.append(n).append("=");
            if (!f.isFile()) sb.append("缺失 ");
            else sb.append("可读(").append(f.length()).append(") ");
        }
        sb.append("\n子进程读文件口径: 构建时 aapt2 -I android.jar / ecj -bootclasspath android.jar / d8 --lib android.jar 都是给子进程传 files/devkit/ 下的绝对路径。主进程可读不等于子进程能读——Android 沙盒对子进程读 App 私有目录有策略拦截，报 open failed: EACCES 就是这种（权限位 644 也照样拦，不是文件坏了）。\n");
        sb.append("手动兜底：cat 读不了就先 cp 到文件区再用，例如 cp $DEVKIT目录/android.jar ./android.jar 后再传文件区路径。\n");
        sb.append("手动跑 Java 配方（run_command 里按 status 里的「工具链目录」填 DEVKIT）：\n");
        sb.append("  DEVKIT=<工具链目录>\n");
        sb.append("  /system/bin/dalvikvm -cp $DEVKIT/rt.jar:$DEVKIT/ecj.jar org.eclipse.jdt.internal.compiler.batch.Main -bootclasspath $DEVKIT/android.jar ...\n");
        sb.append("  rt.jar 必须拼在 ecj.jar 前面——不拼就缺 javax.lang.model.SourceVersion 等 JDK 类，报 NoClassDefFoundError。这不是沙盒拦截，是 classpath 没拼齐。\n");
        sb.append("文件区命令现实: python3 / Node / ImageMagick / ffmpeg 都不存在（包内未带、系统也无）；run_command 只有 /system/bin/sh + 系统命令（ls/cp/chmod/unzip/dalvikvm 等）。\n");
        sb.append("像素级贴图边界: 让生图模型重画必漂移（腿画细、鞋画挤、间距对不齐）；像素级贴图必须程序直贴（Bitmap/Canvas 把原图腿部像素裁下来粘到目标图），不靠生图重绘。\n");
        sb.append("可用工具: devkit_new_project / devkit_build_apk / devkit_install_apk / devkit_status / devkit_export_project（另有 run_command 可执行 shell 命令）\n");
        sb.append("流程: devkit_new_project 或自己 write_file 写工程 → devkit_build_apk(dir=\"devkit-projects/xxx\") → 自动 aapt2 compile/link → ecj 编译 → d8 出 classes.dex → zipalign → v2 签名 → 输出 devkit-out/xxx.apk；install=true 时直接拉起安装器。");
        return sb.toString();
    }

    /* ─────────────────────── 建工程骨架 ─────────────────────── */

    /**
     * 建一个最小可编译的安卓工程：AndroidManifest.xml + MainActivity.java + res/values/strings.xml。
     * 不覆盖已有文件（防把她自己改的源码冲掉）。
     */
    public static String newProject(Context c, String name, String pkg, String appName, String label) throws Exception {
        String safe = safeName(name);
        if (safe.isEmpty()) return "失败：工程名只能用字母数字下划线横线，比如 demo";
        String p = safePackage(pkg);
        if (p.isEmpty()) return "失败：包名形如 com.example.demo（小写字母数字点，至少两段）";
        String shown = TextUtils.isEmpty(label) ? safe : label.trim();

        File dir = new File(projectsDir(c), safe);
        File srcDir = new File(dir, "src");
        if (srcDir.exists()) {
            return "工程已存在: " + dir.getAbsolutePath()
                    + "（不覆盖；要重写请先用 write_file 改源码，或换个工程名）";
        }
        srcDir.mkdirs();
        new File(dir, "res/values").mkdirs();
        /* 【2027-01-01 加·主人报「做 APK 总不做图标」】骨架自带默认图标：192px 圆角蓝底+名字首字，
         * 写到 res/mipmap-xxxhdpi/ic_launcher.png；清单默认引用 android:icon/roundIcon。
         * 要专属图标：覆盖同名文件（generate_image 画 512 PNG 替换）即可，构建前自检会核文件存在。 */
        boolean iconOk = false;
        try {
            java.io.File iconDir = new File(dir, "res/mipmap-xxxhdpi");
            iconDir.mkdirs();
            iconOk = writeDefaultIcon(new File(iconDir, "ic_launcher.png"), shown);
        } catch (Throwable ignored) {
        }

        /* AndroidManifest.xml —— 【1.1.72 规范】package/versionCode/versionName 在 manifest 根上；
         * icon/roundIcon 指向真实存在的 res/mipmap-<density>/ic_launcher*.png（骨架没带图标文件时
         * 清单不写这两个属性，免得引用不存在的资源；放了图标再由校验提醒补上）。
         * 权限零无用：骨架默认不声明任何 uses-permission，功能用不到的坚决不加。 */
        String manifest = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
                + "<manifest xmlns:android=\"http://schemas.android.com/apk/res/android\"\n"
                + "    package=\"" + p + "\"\n"
                + "    android:versionCode=\"1\"\n"
                + "    android:versionName=\"1.0\">\n\n"
                + "    <application\n"
                + "        android:label=\"@string/app_name\"\n"
                + (iconOk ? "        android:icon=\"@mipmap/ic_launcher\"\n        android:roundIcon=\"@mipmap/ic_launcher\"\n" : "")
                + "        android:allowBackup=\"true\">\n"
                + "        <activity android:name=\".MainActivity\" android:exported=\"true\">\n"
                + "            <intent-filter>\n"
                + "                <action android:name=\"android.intent.action.MAIN\" />\n"
                + "                <category android:name=\"android.intent.category.LAUNCHER\" />\n"
                + "            </intent-filter>\n"
                + "        </activity>\n"
                + "    </application>\n"
                + "</manifest>\n";
        writeText(new File(dir, "AndroidManifest.xml"), manifest);

        String strings = "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n"
                + "<resources>\n"
                + "    <string name=\"app_name\">" + xmlEscape(shown) + "</string>\n"
                + "</resources>\n";
        writeText(new File(dir, "res/values/strings.xml"), strings);

        File javaDir = new File(srcDir, p.replace('.', '/'));
        javaDir.mkdirs();
        String main = "package " + p + ";\n\n"
                + "import android.app.Activity;\n"
                + "import android.os.Bundle;\n"
                + "import android.view.Gravity;\n"
                + "import android.widget.TextView;\n\n"
                + "public class MainActivity extends Activity {\n"
                + "    @Override\n"
                + "    protected void onCreate(Bundle savedInstanceState) {\n"
                + "        super.onCreate(savedInstanceState);\n"
                + "        TextView tv = new TextView(this);\n"
                + "        tv.setText(R.string.app_name);\n"
                + "        tv.setTextSize(24);\n"
                + "        tv.setGravity(Gravity.CENTER);\n"
                + "        setContentView(tv);\n"
                + "    }\n"
                + "}\n";
        writeText(new File(javaDir, "MainActivity.java"), main);

        /* 给工程里放一份 README，写着「源码该放哪、怎么构建」——她/主人以后翻到就懂 */
        String readme = "# " + shown + "\n\n"
                + "- 包名：`" + p + "`\n"
                + "- 源码根：`src/`（java 文件按包名放子目录，比如 `src/" + p.replace('.', '/') + "/MainActivity.java`）\n"
                + "- 资源：`res/`（values/strings.xml 等）\n"
                + "- 清单：`AndroidManifest.xml`\n"
                + "- 【APK 规范】package、versionCode、versionName 写在 `<manifest>` 根标签上；"
                + "icon/roundIcon 必须指向 `res/mipmap-<density>/ic_launcher*.png` 等真实存在的图标文件；"
                + "权限零无用，代码用不到的坚决不声明。【1.1.72】\n\n"
                + "构建：调用工具 `devkit_build_apk`，参数 `project` = `devkit-projects/" + safe + "`。\n"
                + "产物在 `devkit-out/" + safe + ".apk`。\n";
        writeText(new File(dir, "README.md"), readme);

        return "建好了工程 " + shown + "\n"
                + "路径（文件区相对）: devkit-projects/" + safe + "\n"
                + "包名: " + p + "\n"
                + "源码: devkit-projects/" + safe + "/src/" + p.replace('.', '/') + "/MainActivity.java\n"
                + "清单: devkit-projects/" + safe + "/AndroidManifest.xml\n"
                + "要改界面就直接 write_file 改 MainActivity.java，然后调 devkit_build_apk。";
    }

    /* ─────────────────────── 构建 APK ─────────────────────── */

    /**
     * 构建一个工程并签名。
     *
     * @param projectArg  工程路径（文件区相对路径，如 devkit-projects/demo，或绝对路径）
     * @param outName     输出文件名（可空，默认 <工程名>.apk）
     * @param install     构建完是否直接拉起系统安装器
     */
    public static String buildApk(Context c, String projectArg, String outName, boolean install) throws Exception {
        if (TextUtils.isEmpty(projectArg)) return "失败：没给工程路径（比如 devkit-projects/demo）。";
        File proj = resolveProject(c, projectArg);
        if (proj == null || !proj.isDirectory()) {
            File base = projectsDir(c);
            StringBuilder have = new StringBuilder();
            File[] kids = base.listFiles();
            if (kids != null) for (File k : kids) if (k.isDirectory()) have.append(k.getName()).append(' ');
            return "失败：找不到工程目录 " + projectArg
                    + (have.length() > 0 ? "（已有工程: " + have + "）" : "（还没有工程，先 devkit_new_project 建一个）");
        }

        File manifest = new File(proj, "AndroidManifest.xml");
        if (!manifest.isFile()) return "失败：工程里缺 AndroidManifest.xml（" + proj.getAbsolutePath() + "）";

        /* 【1.1.72 加·APK 制作规范回读校验】构建前先回读清单核对，不合规直接报出来停手，
         * 不让 aapt2 拿着半成品清单硬编（编出来也是装不上/没图标/版本乱的包）。 */
        String specErr = validateProjectManifest(proj, manifest);
        if (specErr != null) return specErr;

        /* 工具链没解就解（第一次可能要等几秒） */
        ensureToolchain(c);
        /* 【1.1.47 加】构建前清旧 dex 缓存，免得 ecj/d8 读到上一次的 odex */
        clearDexCaches(c);

        File aapt2 = nativeBin(c, "aapt2");
        File zipalign = nativeBin(c, "zipalign");
        if (aapt2 == null || !aapt2.isFile()) {
            return "失败：找不到 aapt2（nativeLibraryDir 里没有 libaapt2.so）—— 这台设备的 ABI 可能不是 arm64-v8a，DevKit 的 aapt2/zipalign 只带了 arm64。";
        }
        if (zipalign == null || !zipalign.isFile()) {
            return "失败：找不到 zipalign（nativeLibraryDir 里没有 libzipalign.so）。";
        }

        File androidJar = assetTarget(c, "android.jar");
        File ecjJar = assetTarget(c, "ecj.jar");
        File d8Jar = assetTarget(c, "d8.jar");
        File keyDer = assetTarget(c, "debug.key.der");
        File certDer = assetTarget(c, "debug.cert.der");

        long t0 = System.currentTimeMillis();
        File tmp = new File(workDir(c), "b" + t0);
        File resZip = new File(tmp, "res.zip");
        File baseApk = new File(tmp, "base.apk");
        File genDir = new File(tmp, "gen");
        File classesDir = new File(tmp, "classes");
        File dexDir = new File(tmp, "dex");
        File unsignedApk = new File(tmp, "unsigned.apk");
        File alignedApk = new File(tmp, "aligned.apk");
        tmp.mkdirs();
        genDir.mkdirs();
        classesDir.mkdirs();
        dexDir.mkdirs();

        StringBuilder log = new StringBuilder();
        try {
            /* ── 1. aapt2 compile（资源） ── */
            File resDir = new File(proj, "res");
            boolean hasRes = resDir.isDirectory() && resDir.listFiles() != null && resDir.listFiles().length > 0;
            if (hasRes) {
                Proc p = exec(proj, Arrays.asList(aapt2.getAbsolutePath(), "compile", "--dir", resDir.getAbsolutePath(), "-o", resZip.getAbsolutePath()), 120000);
                log.append("[aapt2 compile] exit=").append(p.code).append('\n').append(p.out).append('\n');
                if (p.code != 0) return fail(c, proj, "aapt2 compile", p, log);
            }

            /* ── 2. aapt2 link（清单 + 资源 + R.java + 基础 APK） ── */
            List<String> link = new ArrayList<>(Arrays.asList(
                    aapt2.getAbsolutePath(), "link",
                    "-o", baseApk.getAbsolutePath(),
                    "-I", androidJar.getAbsolutePath(),
                    "--manifest", manifest.getAbsolutePath(),
                    "--java", genDir.getAbsolutePath(),
                    "--min-sdk-version", "24",
                    "--target-sdk-version", "34",
                    "--auto-add-overlay"));
            if (hasRes) link.add(resZip.getAbsolutePath());
            Proc lp = exec(proj, link, 120000);
            log.append("[aapt2 link] exit=").append(lp.code).append('\n').append(lp.out).append('\n');
            if (lp.code != 0 || !baseApk.isFile()) return fail(c, proj, "aapt2 link", lp, log);

            /* ── 3. 收集 java 源文件（工程 src 下所有 .java + 生成的 R.java） ── */
            List<File> javaFiles = new ArrayList<>();
            collectJava(new File(proj, "src"), javaFiles);
            collectJava(genDir, javaFiles);
            if (javaFiles.isEmpty()) {
                return "失败：工程里没有任何 .java 源码（应在 " + new File(proj, "src").getAbsolutePath() + " 下）。";
            }
            if (javaFiles.size() > 400) {
                return "失败：源文件太多（" + javaFiles.size() + " 个），真机上单次构建请控制在 400 个 .java 以内。";
            }

            /* ── 4. ecj 编译（用 dalvikvm 跑 dex 化的 ecj.jar） ── */
            List<String> ecjArgs = new ArrayList<>(Arrays.asList(
                    "-source", "1.8", "-target", "1.8",
                    "-proc:none", "-nowarn", "-encoding", "UTF-8",
                    "-bootclasspath", androidJar.getAbsolutePath(),
                    "-d", classesDir.getAbsolutePath()));
            for (File f : javaFiles) ecjArgs.add(f.getAbsolutePath());
            Proc cp = runJava(c, ecjJar, "org.eclipse.jdt.internal.compiler.batch.Main", ecjArgs, proj, 240000);
            log.append("[ecj] exit=").append(cp.code).append('\n').append(cp.out).append('\n');
            if (cp.code != 0) return fail(c, proj, "ecj 编译", cp, log);

            /* ── 5. d8 → classes.dex ── */
            List<String> d8Args = new ArrayList<>(Arrays.asList(
                    "--release", "--min-api", "24",
                    "--lib", androidJar.getAbsolutePath(),
                    "--output", dexDir.getAbsolutePath(),
                    classesDir.getAbsolutePath()));
            Proc dp = runJava(c, d8Jar, "com.android.tools.r8.D8", d8Args, proj, 300000);
            log.append("[d8] exit=").append(dp.code).append('\n').append(dp.out).append('\n');
            File dex = new File(dexDir, "classes.dex");
            if (dp.code != 0 || !dex.isFile()) {
                return fail(c, proj, "d8 转 dex", dp, log);
            }

            /* ── 6. 打包：base.apk 的条目 + classes.dex ── */
            assembleApk(baseApk, dex, unsignedApk);

            /* ── 7. zipalign -p 4 ── */
            Proc zp = exec(proj, Arrays.asList(zipalign.getAbsolutePath(), "-f", "-p", "4",
                    unsignedApk.getAbsolutePath(), alignedApk.getAbsolutePath()), 120000);
            log.append("[zipalign] exit=").append(zp.code).append('\n').append(zp.out).append('\n');
            if (zp.code != 0 || !alignedApk.isFile()) return fail(c, proj, "zipalign", zp, log);

            /* ── 8. v2 签名（进程内纯 Java） ── */
            PrivateKey key = ApkSigner.loadPrivateKey(keyDer);
            X509Certificate cert = ApkSigner.loadCert(certDer);

            String outFile = TextUtils.isEmpty(outName) ? (proj.getName() + ".apk") : safeApkName(outName);
            if (outFile.isEmpty()) outFile = proj.getName() + ".apk";
            File finalApk = new File(outDir(c), outFile);
            File tmpSigned = new File(tmp, "signed.apk");
            ApkSigner.signV2(alignedApk, tmpSigned, key, cert, 24);
            copyFile(tmpSigned, finalApk);

            /* 【1.1.73 加·封口自检】成品落盘后再验一遍：ZIP 结构能逐条读完 +
             * 系统 getPackageArchiveInfo 读得出来（与安装器 (33) 同一条解析路）。
             * 不过就不报「构建成功」——宁可如实失败，也不交付装不上的包。 */
            String verifyErr = verifyBuiltApk(c, finalApk);
            if (verifyErr != null) {
                return "构建失败（封口自检）：已生成 " + finalApk.getAbsolutePath()
                        + "，但装包前自检没过，系统安装不了这个包：\n" + verifyErr
                        + "\n（成品已留在 devkit-out/ 方便排查；修复后重新构建会覆盖。）"
                        + "\n\n构建日志:\n" + tail(log.toString(), 1200);
            }

            /* 如果要求安装：再往 update 目录放一份（LocalFileProvider 只认 update 目录的 APK） */
            String installNote = "";
            if (install) {
                File upd = LocalFileProvider.updateDir(c);
                File ins = new File(upd, "devkit-" + finalApk.getName());
                copyFile(finalApk, ins);
                installNote = "\n" + launchInstaller(c, ins);
            }

            long ms = System.currentTimeMillis() - t0;
            return "构建成功 ✅\n"
                    + "工程: " + proj.getName() + "\n"
                    + "源码: " + javaFiles.size() + " 个 .java\n"
                    + "APK: " + finalApk.getAbsolutePath() + "（" + human(finalApk.length()) + "）\n"
                    + "文件区相对路径: devkit-out/" + finalApk.getName() + "\n"
                    + "耗时: " + ms + " ms\n"
                    + "签名: v2（内置自签调试证书，同一份证书签的包可以直接覆盖安装）"
                    + installNote
                    + "\n\n构建日志:\n" + tail(log.toString(), 1200);
        } catch (Exception e) {
            String full = "构建失败：" + e + "\n\n完整构建日志:\n" + log;
            try {
                File lf = new File(outDir(c), proj.getName() + "-build-error.log");
                writeText(lf, full);
                full += "\n\n（完整日志已存到 " + lf.getAbsolutePath() + "）";
            } catch (Throwable ignored) {
            }
            return full;
        } finally {
            /* 清掉临时构建目录（产物已经拷到 devkit-out） */
            try {
                deleteTree(tmp);
            } catch (Throwable ignored) {
            }
        }
    }

    /**
     * 【1.1.72 加·APK 制作规范回读校验】构建前回读 AndroidManifest.xml 与 res/ 图标，
     * 按「参考图」那套口径逐项核对；全部通过返回 null，有硬伤返回明确的失败话术。
     *
     * 硬性项（不合规直接停，不进 aapt2）：
     *   1. `<manifest>` 根标签必须带 package（aapt2 link 找不到包名直接失败）；
     *   2. 根标签必须带 android:versionCode 与 android:versionName（缺了版本号的包
     *      覆盖安装/升级判断全乱，老工程先补上再构建）；
     *   3. `<application>` 的 android:icon / android:roundIcon 若写了，指向的资源文件
     *      必须真实存在（@mipmap/ic_launcher → res/mipmap-<density>/ic_launcher.png，
     *      @drawable/xxx → res/drawable/xxx.(png|xml)），指向不存在的图标 aapt2 会红；
     *   4. 零无用权限：声明的 uses-permission 只许是内置白名单里的（真功能用到的），
     *      白名单外的权限一律硬报错——代码用不到的权限坚决不声明。
     * 提醒项（不挡构建，只在构建成功日志里带一句）：声明了图标却没 roundIcon、老工程
     * 缺 uses-sdk 等，不拦。
     */
    private static final java.util.Set<String> APK_PERM_WHITELIST = new java.util.HashSet<>(Arrays.asList(
            "android.permission.INTERNET",
            "android.permission.ACCESS_NETWORK_STATE",
            "android.permission.ACCESS_WIFI_STATE",
            "android.permission.ACCESS_FINE_LOCATION",
            "android.permission.ACCESS_COARSE_LOCATION",
            "android.permission.CAMERA",
            "android.permission.RECORD_AUDIO",
            "android.permission.WRITE_EXTERNAL_STORAGE",
            "android.permission.READ_EXTERNAL_STORAGE",
            "android.permission.MANAGE_EXTERNAL_STORAGE",
            "android.permission.REQUEST_INSTALL_PACKAGES",
            "android.permission.FOREGROUND_SERVICE",
            "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
            "android.permission.WAKE_LOCK",
            "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
            "android.permission.POST_NOTIFICATIONS",
            "android.permission.VIBRATE"));

    private static String validateProjectManifest(File proj, File manifest) {
        String xml;
        try {
            xml = readText(manifest);
        } catch (Exception e) {
            return "失败：读不出 AndroidManifest.xml：" + e.getMessage();
        }
        if (xml == null || xml.trim().isEmpty()) return "失败：AndroidManifest.xml 是空的。";

        /* 只看 <manifest ...> 根标签这一段（截到第一个 <application 或第一个子标签之前） */
        String rootHead = xml;
        int appIdx = xml.indexOf("<application");
        if (appIdx >= 0) rootHead = xml.substring(0, appIdx);

        if (!rootHead.contains("package=")) {
            return "失败：【APK 规范】`<manifest>` 根标签上缺 package 属性"
                    + "（aapt2 link 找不到包名会直接失败）。请把 package=\"...\" 写在 <manifest> 根标签上，"
                    + "不要写在 <application> 上。";
        }
        if (!rootHead.contains("android:versionCode=")) {
            return "失败：【APK 规范】`<manifest>` 根标签上缺 android:versionCode。"
                    + "版本号要写在根标签上（没有版本号的包覆盖安装/升级判断会乱）。"
                    + "老工程先在根标签补 android:versionCode=\"1\" android:versionName=\"1.0\" 再构建。";
        }
        if (!rootHead.contains("android:versionName=")) {
            return "失败：【APK 规范】`<manifest>` 根标签上缺 android:versionName。"
                    + "请在根标签上补 android:versionName=\"1.0\"（与 versionCode 一起写）。";
        }

        /* icon / roundIcon：写了就必须指向真实存在的资源文件 */
        String[] iconAttrs = {"android:icon=", "android:roundIcon="};
        for (String attr : iconAttrs) {
            int at = xml.indexOf(attr);
            if (at < 0) continue;
            int q1 = xml.indexOf('"', at);
            int q2 = q1 < 0 ? -1 : xml.indexOf('"', q1 + 1);
            if (q1 < 0 || q2 < 0) continue;
            String ref = xml.substring(q1 + 1, q2).trim();
            if (ref.startsWith("@mipmap/")) {
                String name = ref.substring("@mipmap/".length());
                if (!resourceExists(proj, "mipmap", name)) {
                    return "失败：【APK 规范】清单里 " + attr + ref + " 指向的图标不存在——"
                            + "res/mipmap-<density>/ 下没有 " + name + ".png。请把图标文件放进 res/mipmap-<density>/"
                            + "（如 res/mipmap-xxhdpi/ic_launcher.png），或删掉没文件的 icon 声明。";
                }
            } else if (ref.startsWith("@drawable/")) {
                String name = ref.substring("@drawable/".length());
                if (!resourceExists(proj, "drawable", name)) {
                    return "失败：【APK 规范】清单里 " + attr + ref + " 指向的图标不存在——"
                            + "res/drawable/ 下没有 " + name + " 的资源文件（png 或 xml）。"
                            + "请把图标放进 res/drawable/，或删掉没文件的 icon 声明。";
                }
            }
        }

        /* 零无用权限：白名单外一律硬报错 */
        java.util.regex.Matcher pm = java.util.regex.Pattern
                .compile("uses-permission[^>]*android:name=\"([^\"]+)\"")
                .matcher(xml);
        while (pm.find()) {
            String perm = pm.group(1).trim();
            if (!APK_PERM_WHITELIST.contains(perm)) {
                return "失败：【APK 规范·零无用权限】清单里声明了用不到的权限「" + perm
                        + "」，不在允许清单里。代码/功能用不到的权限坚决不声明（多了会被系统"
                        + "当可疑、也容易在安装时被拦）。删掉这条 uses-permission；确实需要的新权限"
                        + "要先确认功能真用得上再加。";
            }
        }
        return null;
    }

    /** res 下 <kind> 开头的子目录里 <name>.(png|xml) 是否至少有一份真实存在（@mipmap/ic_launcher 这类引用的落盘核对）。 */
    private static boolean resourceExists(File proj, String kind, String name) {
        File resDir = new File(proj, "res");
        File[] subs = resDir.listFiles();
        if (subs == null) return false;
        for (File d : subs) {
            if (!d.isDirectory()) continue;
            String dn = d.getName();
            if (!dn.equals(kind) && !dn.startsWith(kind + "-")) continue;
            if (new File(d, name + ".png").isFile()) return true;
            if (new File(d, name + ".xml").isFile()) return true;
            if (new File(d, name + ".webp").isFile()) return true;
            if (new File(d, name + ".jpg").isFile()) return true;
        }
        return false;
    }

    /**
     * 【1.1.47 改·失败给完整输出】【1.1.92 纠偏】主人要求：devkit_build_apk 失败时把 ecj/aapt2/d8 的
     * stdout、stderr、退出码完整交出来，不能只有「exit=134」四个字。
     * 这里给出：失败阶段、退出码、完整输出（stdout+stderr，不截尾）、已跑完阶段日志，
     * 并把整份日志落到 devkit-out/&lt;工程名&gt;-build-error.log 方便她/主人翻。
     * 1.1.92 纠偏：原注释说「不截尾」，实际 p.out 来自 exec 的 512KB 缓冲、log 是
     * StringBuilder 全量，更早 <=512KB 时确实不截。这里把话说准——faile() 的
     * p.out 原样输出不额外砍，日志文件里那份是全量原文；回给模型的文本由
     * 外层 ToolLoop 再按头尾截（1.1.47 起故意保尾，因为 ecj 报错在尾巴）。
     */
    private static String fail(Context c, File proj, String stage, Proc p, StringBuilder log) {
        StringBuilder sb = new StringBuilder();
        sb.append("构建失败（").append(stage).append("）：退出码 exit=").append(p.code).append('\n');
        sb.append("\n===== 完整输出（stdout+stderr） =====\n");
        sb.append(p.out == null ? "" : p.out).append('\n');
        sb.append("===== 构建日志（截至失败） =====\n").append(log);
        try {
            File lf = new File(outDir(c), proj.getName() + "-build-error.log");
            writeText(lf, sb.toString());
            sb.append("\n（完整日志已存到 ").append(lf.getAbsolutePath()).append("，文件区相对路径 devkit-out/")
              .append(lf.getName()).append("）\n");
        } catch (Throwable ignored) {
        }
        return sb.toString();
    }

    private static String fail(String stage, String detail, StringBuilder log) {
        return "构建失败（" + stage + "）：\n" + detail + "\n\n构建日志:\n" + log;
    }

    private static void assembleApk(File baseApk, File dexFile, File out) throws IOException {
        try (ZipInputStream zin = new ZipInputStream(new FileInputStream(baseApk));
             ZipOutputStream zout = new ZipOutputStream(new FileOutputStream(out))) {
            ZipEntry e;
            byte[] buf = new byte[65536];
            while ((e = zin.getNextEntry()) != null) {
                if (e.isDirectory()) continue;
                String name = e.getName();
                if ("classes.dex".equals(name)) continue;
                byte[] data = readAll(in -> {
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    int n;
                    while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
                    return bo.toByteArray();
                }, zin);
                ZipEntry ne = new ZipEntry(name);
                ne.setTime(e.getTime() > 0 ? e.getTime() : 0L);
                if ("resources.arsc".equals(name) || name.endsWith(".arsc") || name.endsWith(".so")) {
                    /* resources.arsc 必须不压缩（targetSdk 30+ 的硬要求，zipalign 也会往 4 字节对齐） */
                    ne.setMethod(ZipEntry.STORED);
                    ne.setSize(data.length);
                    ne.setCompressedSize(data.length);
                    CRC32 crc = new CRC32();
                    crc.update(data);
                    ne.setCrc(crc.getValue());
                } else {
                    ne.setMethod(ZipEntry.DEFLATED);
                }
                zout.putNextEntry(ne);
                zout.write(data);
                zout.closeEntry();
            }
            /* 加 classes.dex */
            byte[] dexBytes = readFile(dexFile);
            ZipEntry de = new ZipEntry("classes.dex");
            de.setMethod(ZipEntry.DEFLATED);
            de.setTime(0L);
            zout.putNextEntry(de);
            zout.write(dexBytes);
            zout.closeEntry();
        }
    }

    private interface Reader {
        byte[] read(InputStream in) throws IOException;
    }

    private static byte[] readAll(Reader fn, InputStream in) throws IOException {
        return fn.read(in);
    }

    /* ─────────────────────── 安装 APK ─────────────────────── */

    public static String installApk(Context c, String pathArg) {
        if (TextUtils.isEmpty(pathArg)) return "失败：没给 APK 路径（比如 devkit-out/demo.apk）。";
        File apk;
        try {
            apk = MobileFiles.resolve(c, pathArg);
        } catch (Throwable t) {
            apk = new File(pathArg);
        }
        if (apk == null || !apk.isFile()) return "失败：找不到 APK " + pathArg;
        /* 【1.1.73 加】装之前先自检：读不通就在这里说清是哪个包坏了，
         * 不把「解析软件包时出现问题 (33)」这种天书丢给主人。 */
        String verifyErr = verifyBuiltApk(c, apk);
        if (verifyErr != null) {
            return "失败：" + verifyErr + "\n这个包装不上，先重新构建一次；"
                    + "如果重建还过不了自检，把这句话原样转告主人（构建侧已经在验了）。";
        }
        File upd = LocalFileProvider.updateDir(c);
        File dst = new File(upd, "devkit-" + apk.getName());
        try {
            copyFile(apk, dst);
        } catch (Exception e) {
            return "失败：拷到安装目录出错：" + e;
        }
        return launchInstaller(c, dst);
    }

    static String launchInstaller(Context c, File apk) {
        if (Build.VERSION.SDK_INT >= 26 && !c.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + c.getPackageName()));
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(i);
            } catch (Throwable ignored) {
            }
            return "已打开「允许安装未知应用」设置页：请先打开权限，再调一次 devkit_install_apk（或再构建一次）即可拉起安装界面。";
        }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW);
            Uri uri = LocalFileProvider.uriForApk(apk);
            i.setDataAndType(uri, "application/vnd.android.package-archive");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            return "已拉起系统安装界面：" + apk.getName() + "（在手机上点「安装」确认即可）。";
        } catch (Throwable e) {
            return "失败：拉不起安装界面（" + e + "）。";
        }
    }

    /* ─────────────────────── 1.1.73·装包前自检 ─────────────────────── */

    /**
     * 【1.1.73 加·封口自检】构建成功不等于能装。系统安装器只有一句「解析软件包时
     * 出现问题 (33)」+ packageInfo is null，原因是包的 ZIP 结构或二进制清单坏在
     * 系统能读到的层面（条目截断、resources.arsc 被压缩、manifest 链坏），桌面那套
     * 工具链复刻不出来（手机端用的是随包带的 arm64 aapt2/zipalign，桌面没有）。
     * 故成品落盘后、报「构建成功」之前，先在本机过两关：
     *   ① ZIP 结构：java.util.zip 逐条目打开能读完、resources.arsc 是 STORED 不压缩、含 AndroidManifest.xml 与 classes.dex；
     *   ② 系统解析：PackageManager.getPackageArchiveInfo(MATCH_ALL) 必须非空且包名/版本号/签名都读得出来（与安装器同一条解析路）。
     * 任一关不过返回明确原因（绝不拿一个装不上的包冒充成功）；都过返回 null。
     */
    static String verifyBuiltApk(Context c, File apk) {
        if (apk == null || !apk.isFile() || apk.length() == 0) {
            return "成品 APK 不存在或为空：" + (apk == null ? "null" : apk.getAbsolutePath());
        }
        boolean hasManifest = false, hasDex = false, hasArsc = false;
        try (java.util.zip.ZipFile zf = new java.util.zip.ZipFile(apk)) {
            java.util.Enumeration<? extends ZipEntry> en = zf.entries();
            byte[] buf = new byte[65536];
            int count = 0;
            while (en.hasMoreElements()) {
                ZipEntry e = en.nextElement();
                count++;
                if ("AndroidManifest.xml".equals(e.getName())) hasManifest = true;
                if ("classes.dex".equals(e.getName())) hasDex = true;
                if ("resources.arsc".equals(e.getName())) {
                    hasArsc = true;
                    if (e.getMethod() != ZipEntry.STORED) {
                        return "自检不过：resources.arsc 被压缩了（method=" + e.getMethod()
                                + "）——targetSdk 30+ 要求它不压缩、不然系统安装器直接报「解析软件包时出现问题」。";
                    }
                }
                /* 逐条目读完：截断/CRC 坏在这里就会抛 */
                try (InputStream in = zf.getInputStream(e)) {
                    while (in.read(buf) > 0) { /* drain */ }
                }
            }
            if (count == 0) return "自检不过：APK 里没有任何条目（成品是个空壳）。";
        } catch (Exception e) {
            return "自检不过：成品 APK 的 ZIP 结构读不通（" + e.getClass().getSimpleName() + "："
                    + e.getMessage() + "）——这就是系统安装器报「解析软件包时出现问题 (33)」的形状。";
        }
        if (!hasManifest) return "自检不过：成品里缺 AndroidManifest.xml（aapt2 link 的产物丢了）。";
        if (!hasDex) return "自检不过：成品里缺 classes.dex（d8 的产物没拼进去）。";
        if (!hasArsc) return "自检不过：成品里缺 resources.arsc（资源链断了）。";
        /* ② 系统解析关：与安装器同一条 getPackageArchiveInfo 路 */
        try {
            android.content.pm.PackageInfo pi = c.getPackageManager().getPackageArchiveInfo(
                    apk.getAbsolutePath(),
                    android.content.pm.PackageManager.GET_ACTIVITIES
                            | android.content.pm.PackageManager.GET_SIGNATURES
                            | android.content.pm.PackageManager.MATCH_ALL);
            if (pi == null) {
                return "自检不过：系统解析读不出这个包（packageInfo is null，与安装器的 (33) 同一结论）"
                        + "——ZIP 结构虽能打开，但二进制清单/资源链系统认不下。";
            }
            if (TextUtils.isEmpty(pi.packageName)) {
                return "自检不过：系统读出了包，但包名为空（清单链坏）。";
            }
            if (pi.signatures == null || pi.signatures.length == 0) {
                return "自检不过：系统读出了包，但签名读不出来（v2 签名块坏）——"
                        + "「解析软件包时出现问题 (33)」之外，这通常还会报签名无效。";
            }
            return null;
        } catch (Throwable t) {
            return "自检不过：系统解析这个包时抛异常（" + t.getClass().getSimpleName() + "："
                    + t.getMessage() + "）——与安装器 (33) 同类。";
        }
    }

    /* ─────────────────────── 路径与杂项 ─────────────────────── */

    /** 工程路径解析：允许「文件区相对路径」或绝对路径。 */
    private static File resolveProject(Context c, String arg) {
        String s = arg.trim().replace('\\', '/');
        File direct = new File(s);
        if (direct.isAbsolute()) return direct;
        /* 常见写法归一：devkit-projects/xxx、devkit-projects\xxx、projects/xxx、xxx */
        if (s.startsWith("devkit-projects/")) {
            return new File(projectsDir(c), s.substring("devkit-projects/".length()));
        }
        if (s.startsWith("projects/")) {
            return new File(projectsDir(c), s.substring("projects/".length()));
        }
        File inProj = new File(projectsDir(c), s);
        if (inProj.isDirectory()) return inProj;
        File inRoot = new File(MobileFiles.root(c), s);
        if (inRoot.isDirectory()) return inRoot;
        return inProj;
    }

    private static void collectJava(File dir, List<File> out) {
        if (dir == null || !dir.isDirectory()) return;
        File[] kids = dir.listFiles();
        if (kids == null) return;
        Arrays.sort(kids, (a, b) -> a.getName().compareTo(b.getName()));
        for (File f : kids) {
            if (f.isDirectory()) {
                collectJava(f, out);
            } else if (f.getName().endsWith(".java")) {
                out.add(f);
            }
        }
    }

    private static String safeName(String raw) {
        String s = raw == null ? "" : raw.trim();
        return s.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,39}") ? s : "";
    }

    private static String safePackage(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (!s.matches("[a-z][a-z0-9_]*(\\.[a-z][a-z0-9_]*)+")) return "";
        return s;
    }

    private static String safeApkName(String raw) {
        String s = raw == null ? "" : raw.trim();
        if (!s.toLowerCase(Locale.ROOT).endsWith(".apk")) s = s + ".apk";
        return s.matches("[A-Za-z0-9][A-Za-z0-9_.-]{0,60}\\.apk") ? s : "";
    }

    private static String xmlEscape(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }

    static void writeText(File f, String text) throws IOException {
        File p = f.getParentFile();
        if (p != null && !p.exists()) p.mkdirs();
        try (FileOutputStream o = new FileOutputStream(f)) {
            o.write(text.getBytes("UTF-8"));
        }
    }

    static String readText(File f) throws IOException {
        return new String(readFile(f), "UTF-8");
    }

    static byte[] readFile(File f) throws IOException {
        try (FileInputStream in = new FileInputStream(f)) {
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) bo.write(b, 0, n);
            return bo.toByteArray();
        }
    }

    static void copyStream(InputStream in, File dst) throws IOException {
        File p = dst.getParentFile();
        if (p != null && !p.exists()) p.mkdirs();
        try (FileOutputStream o = new FileOutputStream(dst)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) o.write(b, 0, n);
        }
    }

    static void copyFile(File src, File dst) throws IOException {
        /* 【1.1.73 改·原子写】写一半进程被杀/源文件被清会留下截断的 dst，
         * 上层还以为拷好了——重组后的 APK/成品 APK 只要是截断的，系统安装器就是
         * 「解析软件包时出现问题 (33) / packageInfo is null」。故一律先写同目录
         * 临时文件、fsync、核对字节数，再 rename 落位；任何一步失败都抛错，
         * 不留半成品冒充成品。 */
        File p = dst.getParentFile();
        if (p != null && !p.exists()) p.mkdirs();
        File tmp = new File(p == null ? new File(".") : p, dst.getName() + ".tmp-" + System.currentTimeMillis());
        long expected = src.length();
        long copied = 0;
        try (InputStream in = new FileInputStream(src);
             FileOutputStream o = new FileOutputStream(tmp)) {
            byte[] b = new byte[65536];
            int n;
            while ((n = in.read(b)) > 0) { o.write(b, 0, n); copied += n; }
            o.flush();
            o.getFD().sync();
        } catch (IOException e) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw e;
        }
        if (copied != expected) {
            //noinspection ResultOfMethodCallIgnored
            tmp.delete();
            throw new IOException("拷贝不完整（" + copied + "/" + expected + " 字节）：" + src.getName() + " → " + dst.getName());
        }
        if (!tmp.renameTo(dst)) {
            /* rename 在同目录一般必成；兜底直拷（失败仍抛错，不静默） */
            tmp.delete();
            try (InputStream in = new FileInputStream(src); OutputStream o = new FileOutputStream(dst)) {
                byte[] b = new byte[65536];
                int n;
                while ((n = in.read(b)) > 0) o.write(b, 0, n);
            }
        }
    }

    static void deleteTree(File f) {
        if (f == null) return;
        if (f.isDirectory()) {
            File[] kids = f.listFiles();
            if (kids != null) for (File k : kids) deleteTree(k);
        }
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    static String human(long n) {
        if (n < 1024) return n + " B";
        if (n < 1024 * 1024) return String.format(Locale.ROOT, "%.1f KB", n / 1024.0);
        return String.format(Locale.ROOT, "%.2f MB", n / 1048576.0);
    }

    static String tail(String s, int max) {
        if (s == null) return "";
        s = s.trim();
        if (s.length() <= max) return s;
        return "…" + s.substring(s.length() - max);
    }

    /* ─────────────────────── 给模型的工具 ─────────────────────── */

    public static List<ToolRegistry.Tool> tools(final Context ctx) {
        List<ToolRegistry.Tool> out = new ArrayList<>();

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "devkit_status";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("devkit_status",
                        "查看手机端 DevKit 编译环境的状态：工具有没有就位、工程目录、已有工程、可用工具和构建流程。",
                        new JSONObject());
            }

            @Override
            public String run(JSONObject args) {
                return status(ctx);
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "devkit_new_project";
            }

            @Override
            public JSONObject definition() {
                JSONObject props = new JSONObject();
                try {
                    props.put("name", ToolRegistry.str("工程名（英文，字母数字下划线，比如 demo）"));
                    props.put("package", ToolRegistry.str("包名（小写，形如 com.example.demo）"));
                    props.put("app_name", ToolRegistry.str("应用显示名（可以中文）"));
                } catch (Exception ignored) {
                }
                return ToolRegistry.define("devkit_new_project",
                        "在手机文件区的 devkit-projects/ 下新建一个最小安卓工程骨架（AndroidManifest.xml、res/values/strings.xml、"
                                + "src/<包名>/MainActivity.java）。之后可以用 read_file/write_file 改源码，再用 devkit_build_apk 真编成 APK。",
                        props, "name", "package", "app_name");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                return newProject(ctx,
                        args.optString("name"),
                        args.optString("package"),
                        args.optString("app_name"),
                        args.optString("app_name"));
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "devkit_build_apk";
            }

            @Override
            public JSONObject definition() {
                JSONObject props = new JSONObject();
                try {
                    props.put("project", ToolRegistry.str("工程目录（文件区相对路径，如 devkit-projects/demo）"));
                    props.put("out_name", ToolRegistry.str("输出 APK 文件名（可选，默认 <工程名>.apk）"));
                    props.put("install", ToolRegistry.bool("构建成功后是否立刻拉起系统安装界面（默认 false）"));
                } catch (Exception ignored) {
                }
                return ToolRegistry.define("devkit_build_apk",
                        "在手机上真编译并打包签名一个安卓工程：aapt2 compile/link 处理资源和清单 → ecj 编译 Java → d8 转 classes.dex → "
                                + "zipalign 对齐 → v2 签名，输出到文件区 devkit-out/。工程里必须有 AndroidManifest.xml 和 src/ 下的 .java 源码"
                                + "；构建前会按 APK 规范回读校验清单（package/versionCode/versionName 在 manifest 根上、"
                                + "icon 指向的图标文件真实存在、零无用权限），不合规直接停手报原因，不硬编"
                                + "（可先用 devkit_new_project 建骨架）。按 { \"devkit-projects/<名>\": ... } 的相对路径传 project。",
                        props, "project");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                return buildApk(ctx, args.optString("project"), args.optString("out_name"),
                        args.optBoolean("install", false));
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "devkit_install_apk";
            }

            @Override
            public JSONObject definition() {
                JSONObject props = new JSONObject();
                try {
                    props.put("path", ToolRegistry.str("APK 路径（文件区相对路径如 devkit-out/demo.apk，或绝对路径）"));
                } catch (Exception ignored) {
                }
                return ToolRegistry.define("devkit_install_apk",
                        "把已经构建好的 APK 拉起系统安装界面（会先请求「安装未知应用」权限；主人在手机上点确认才会安装）。",
                        props, "path");
            }

            @Override
            public String run(JSONObject args) {
                return installApk(ctx, args.optString("path"));
            }
        });

        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "devkit_export_project";
            }

            @Override
            public JSONObject definition() {
                JSONObject props = new JSONObject();
                try {
                    props.put("project", ToolRegistry.str("工程目录（文件区相对路径，如 devkit-projects/demo）"));
                } catch (Exception ignored) {
                }
                return ToolRegistry.define("devkit_export_project",
                        "把一个 DevKit 工程打包成 zip（源码 + AndroidManifest + res + build.sh 构建脚本 + README-termux.txt），"
                                + "存到文件区 devkit-out/<工程名>-src.zip，可用 send_file 发给主人 —— 即使手机上的编译器垮了，"
                                + "也能拿到 Termux 里按 build.sh 一行出 APK。",
                        props, "project");
            }

            @Override
            public String run(JSONObject args) throws Exception {
                return exportProject(ctx, args.optString("project"));
            }
        });

        return out;
    }

    /**
     * 【1.1.47 加·保底出路】把工程打成 zip（含 build.sh 与 Termux 说明），
     * 编译器在手机上编不动时，主人/她仍能把工程交给 Termux 或电脑编。
     */
    public static String exportProject(Context c, String projectArg) throws Exception {
        if (TextUtils.isEmpty(projectArg)) return "失败：没给工程路径（比如 devkit-projects/demo）。";
        File proj = resolveProject(c, projectArg);
        if (proj == null || !proj.isDirectory()) return "失败：找不到工程目录 " + projectArg;
        if (!new File(proj, "AndroidManifest.xml").isFile()) {
            return "失败：工程里缺 AndroidManifest.xml（" + proj.getAbsolutePath() + "）";
        }
        String name = safeName(proj.getName());
        if (name.isEmpty()) name = "project";
        File out = new File(outDir(c), name + "-src.zip");
        String buildSh = "#!/data/data/com.termux/files/usr/bin/bash\n"
                + "# 在 Termux 里构建本工程（不依赖小鱼 App 的 DevKit）\n"
                + "# 依赖：pkg install openjdk-17 aapt2 zipalign apksigner unzip\n"
                + "# 可选：设 D8_JAR=/path/to/d8.jar（Android build-tools 里的 d8.jar），否则用 PATH 里的 d8\n"
                + "set -e\n"
                + "cd \"$(dirname \"$0\")\"\n"
                + "ANDROID_JAR=\"${ANDROID_JAR:-$PREFIX/share/aapt2/android.jar}\"\n"
                + "[ -f \"$ANDROID_JAR\" ] || { echo \"找不到 android.jar，请设 ANDROID_JAR=...\"; exit 1; }\n"
                + "TMP=build_tmp; rm -rf \"$TMP\"; mkdir -p \"$TMP/gen\" \"$TMP/classes\" \"$TMP/dex\"\n"
                + "aapt2 compile --dir res -o \"$TMP/res.zip\" || true\n"
                + "aapt2 link -o \"$TMP/base.apk\" -I \"$ANDROID_JAR\" --manifest AndroidManifest.xml --java \"$TMP/gen\" \\\n"
                + "  --min-sdk-version 24 --target-sdk-version 34 --auto-add-overlay \"$TMP/res.zip\"\n"
                + "find src \"$TMP/gen\" -name '*.java' > \"$TMP/sources.txt\"\n"
                + "javac -source 1.8 -target 1.8 -encoding UTF-8 -bootclasspath \"$ANDROID_JAR\" -d \"$TMP/classes\" @\"$TMP/sources.txt\"\n"
                + "if [ -n \"$D8_JAR\" ]; then\n"
                + "  dalvikvm -cp \"$D8_JAR\" com.android.tools.r8.D8 --release --min-api 24 --lib \"$ANDROID_JAR\" --output \"$TMP/dex\" \"$TMP/classes\"\n"
                + "else\n"
                + "  d8 --release --min-api 24 --lib \"$ANDROID_JAR\" --output \"$TMP/dex\" \"$TMP/classes\"\n"
                + "fi\n"
                + "cp \"$TMP/base.apk\" \"$TMP/unsigned.apk\"\n"
                + "(cd \"$TMP\" && zip -q unsigned.apk dex/classes.dex && unzip -p unsigned.apk >/dev/null)\n"
                + "zipalign -f -p 4 \"$TMP/unsigned.apk\" \"$TMP/aligned.apk\"\n"
                + "apksigner sign --ks debug.keystore --ks-pass pass:android --out \"" + name + ".apk\" \"$TMP/aligned.apk\" \\\n"
                + "  || apksigner sign --ks debug.keystore --out \"" + name + ".apk\" \"$TMP/aligned.apk\"\n"
                + "echo \"OK -> " + name + ".apk\"\n";
        String termuxReadme = "# " + name + "（Termux 构建说明）\n\n"
                + "1. `pkg install openjdk-17 aapt2 zipalign apksigner unzip`\n"
                + "2. 解压本 zip，进入目录\n"
                + "3. `bash build.sh`（需要 d8：可 `pkg install d8`，或设 `D8_JAR=` 指向 d8.jar）\n"
                + "4. 首次签名需先生成 debug.keystore：`keytool -genkey -keystore debug.keystore -alias androiddebugkey -storepass android -keypass android -dname CN=Debug`\n";
        try (ZipOutputStream zout = new ZipOutputStream(new FileOutputStream(out))) {
            zipDir(proj, "", zout);
            zout.putNextEntry(new ZipEntry("build.sh"));
            zout.write(buildSh.getBytes("UTF-8"));
            zout.closeEntry();
            zout.putNextEntry(new ZipEntry("README-termux.txt"));
            zout.write(termuxReadme.getBytes("UTF-8"));
            zout.closeEntry();
        }
        return "已导出工程 zip\n"
                + "路径: " + out.getAbsolutePath() + "（" + human(out.length()) + "）\n"
                + "文件区相对路径: devkit-out/" + out.getName() + "\n"
                + "内含: 源码 + AndroidManifest.xml + res/ + build.sh（Termux 构建脚本）+ README-termux.txt\n"
                + "可以用 send_file 发出去：send_file(path=\"devkit-out/" + out.getName() + "\")";
    }

    private static void zipDir(File dir, String prefix, ZipOutputStream zout) throws IOException {
        File[] kids = dir.listFiles();
        if (kids == null) return;
        Arrays.sort(kids, (a, b) -> a.getName().compareTo(b.getName()));
        for (File f : kids) {
            String rel = prefix + f.getName();
            if (f.isDirectory()) {
                zipDir(f, rel + "/", zout);
            } else {
                zout.putNextEntry(new ZipEntry(rel));
                byte[] data = readFile(f);
                zout.write(data);
                zout.closeEntry();
            }
        }
    }

    /* ─────────────────────── 配方技能 ─────────────────────── */

    private static final String RECIPE_DIR = "devkit-build-apk";

    /**
     * 【1.1.19】把「设备端真编 APK 的配方」写进技能本（只在不存在时写）。
     * 这样小鱼在手机上做开发任务时，技能索引里有一条「怎么在手机上编 APK」。
     */
    public static void seedRecipe(Context c) {
        try {
            File d = new File(SkillBook.dir(c), RECIPE_DIR);
            File f = new File(d, "SKILL.md");
            /* 【1.1.72 改】配方版本号守门：老配方（没带 APK 规范段）下次启动覆盖刷新一次，
             * 新配方写过就不再动（免得每次启动都把主人/她改过的配方冲掉）。
             * 判据：文件里没有「APK 制作规范」这节标题，就判定为老配方，重新写一遍。 */
            if (f.isFile() && f.length() > 100) {
                try {
                    String prev = readText(f);
                    if (prev != null && prev.contains("APK 制作规范")) return;
                } catch (Exception ignored) {
                    return;
                }
            }
            String body = "## 什么时候用\n"
                    + "主人让你在手机上做/改一个安卓 App，或者要一个能安装的 APK 时，用这一套。\n\n"
                    + "## 工具\n"
                    + "- `devkit_status`：看环境在不在、有哪些工程。\n"
                    + "- `devkit_new_project(name, package, app_name)`：建最简工程骨架（文件区 `devkit-projects/<name>/`）。\n"
                    + "- `devkit_build_apk(project, out_name, install)`：真编 APK。project 传 `devkit-projects/<name>`。\n"
                    + "- `devkit_install_apk(path)`：把编好的 APK 拉起系统安装界面（主人点确认）。\n\n"
                    + "## 工程结构（都在文件区里，用 read_file/write_file 改）\n"
                    + "```\n"
                    + "devkit-projects/<name>/\n"
                    + "  AndroidManifest.xml        package 属性在 manifest 根上\n"
                    + "  src/<包路径>/MainActivity.java ...   java 源码按包名放子目录\n"
                    + "  res/values/strings.xml     以及其他资源\n"
                    + "```\n"
                    + "源码只能用 Android 框架自带的类（android.* / java.*）；工程没有 gradle，不引第三方库（没有 Kotlin，只有 Java）。\n\n"
                    + "## 构建流水线（devkit_build_apk 自动跑）\n"
                    + "1. `aapt2 compile --dir res -o res.zip`\n"
                    + "2. `aapt2 link -o base.apk -I android.jar --manifest AndroidManifest.xml --java gen --min-sdk-version 24 --target-sdk-version 34 [res.zip] --auto-add-overlay`\n"
                    + "3. `ecj`（Eclipse 编译器，进程内跑、子进程兜底）编译 `src/**/*.java` + 生成的 `R.java`，编译 classpath 是 android.jar（API 34）；ecj 自己运行要的 JDK 类由随工具链的 rt.jar 补（缺类会报 ClassNotFound 别自己拼 core-oj.jar）\n"
                    + "4. `d8 --release --min-api 24 --lib android.jar` 把 classes 转成 `classes.dex`\n"
                    + "5. 把 classes.dex 打进 aapt2 的 base.apk（resources.arsc 不压缩），`zipalign -f -p 4` 对齐\n"
                    + "6. `ApkSigner.signV2`（纯 Java v2 签名，用内置自签调试证书）→ 输出到 `devkit-out/<name>.apk`\n\n"
                    + "## 约定与坑\n"
                    + "- 语言级别用 Java 1.8 语法（`-source 1.8 -target 1.8`），别用 Java 9+ 的 `var`、record、switch 表达式。\n"
                    + "- android.jar 只是编译用的桩，**不会**打进 APK；能用的类以 compileSdk 34 为准（minSdk 24 也照 34 编）。\n"
                    + "- 同一个调试证书，所以重编同名包 = 覆盖升级；包名不同 = 两个独立 App。\n"
                    + "- 构建失败时看返回里的 `[aapt2 compile]`/`[aapt2 link]`/`[ecj]`/`[d8]` 日志定位：\n"
                    + "  - aapt2：资源 XML 写错、AndroidManifest 里缺 package、`@string/xxx` 找不到；\n"
                    + "  - ecj：Java 编译错误（看行号）、类不存在（得加 import 或用了不在 API 34 里的类）；\n"
                    + "  - d8：类里引用了找不到的类型（通常是编译时没带上某个 jar）。\n"
                    + "- **EACCES**：aapt2/ecj/d8 子进程报 `open failed: EACCES` 时是 Android 沙盒拦子进程读 App 私有目录（主进程能读、权限位 644 也拦），不是文件坏了。手动用 run_command 时先 `cp` 到文件区再传文件区路径。\n"
                    + "- **手动跑 ecj**：必须拼 rt.jar：`dalvikvm -cp $DEVKIT/rt.jar:$DEVKIT/ecj.jar org.eclipse.jdt.internal.compiler.batch.Main -bootclasspath $DEVKIT/android.jar ...`，不拼就缺 javax.lang.model.SourceVersion 报 NoClassDefFoundError。\n"
                    + "- **像素级贴图**：生图模型重画必漂移（腿细、鞋挤、对不齐）；像素级贴图只能程序直贴（Bitmap/Canvas 裁原图腿部像素粘目标图），别指望生图重绘。\n"
                    + "- 工程没有图标就用系统默认；`android:label=\"@string/app_name\"` 要在 strings.xml 里有。\n"
                    + "- 想编「带图标的 App」可以在 `res/mipmap/` 或 `res/drawable/` 放 png，清单里写 `android:icon=\"@drawable/xxx\"`。\n\n"
                    + "## APK 制作规范（【1.1.72】硬规矩，构建前回读校验，不合规不硬编）\n"
                    + "1. **根标签**：`<application>` 不是根；`package`、`android:versionCode`、`android:versionName` 三样必须写在 "
                    + "`<manifest>` 根标签上（写在 <application> 上 aapt2 找不到包名直接红）。`minSdkVersion` 可用 "
                    + "`android:minSdkVersion=\"24\"` 写在根上，也可不写——DevKit 的 aapt2 link 本就写死 "
                    + "`--min-sdk-version 24 --target-sdk-version 34`，以 link 的为准。\n"
                    + "2. **图标真实存在**：`android:icon`/`android:roundIcon` 必须指向真实存在的资源文件——"
                    + "`@mipmap/ic_launcher` → `res/mipmap-<density>/ic_launcher.png`（至少一份，多密度更好），"
                    + "`@drawable/xxx` → `res/drawable/xxx.png`（或 xml）。指向不存在的图标，构建前校验直接停手，"
                    + "不让 aapt2 拿半成品清单硬编（编出来也是装不上/没图标的包）。骨架工程默认不写 icon，"
                    + "放了图标文件再往清单里补 android:icon/android:roundIcon 两行。\n"
                    + "3. **零无用权限**：权限只声明代码/功能真用得到的。删掉用不到的（如没用定位就别声明"
                    + " ACCESS_FINE_LOCATION、没用相机就别声明 CAMERA）；清单里声明了内置白名单之外的权限，"
                    + "构建前校验直接停手。运行时权限（定位、相机、麦克风）还要在代码里走系统弹窗请主人授权。\n"
                    + "4. **构建后回读**：打包完回读一次 AndroidManifest.xml（根标签三件套齐不齐）和 res/mipmap-<density>/ "
                    + "图标文件在不在，再交付/安装——别拿没回读过的包直接装。\n\n"
                    + "## 例子\n"
                    + "```\n"
                    + "devkit_new_project(name=\"demo\", package=\"com.example.demo\", app_name=\"演示\")\n"
                    + "write_file 改 devkit-projects/demo/src/com/example/demo/MainActivity.java\n"
                    + "devkit_build_apk(project=\"devkit-projects/demo\", install=true)\n"
                    + "```\n";
            SkillBook.save(c, RECIPE_DIR, "在手机上真编 APK（DevKit）",
                    "在手机本地编译、打包、签名一个安卓 App（aapt2+ecj+d8+zipalign+自签 v2）并安装",
                    "主人让你在手机上做/改安卓 App 或要 APK 时，用 devkit_* 工具，按这套流水线做",
                    body);
        } catch (Throwable ignored) {
            /* 配方写不进去不影响工具本身 */
        }
    }
    /** 【2027-01-01 加】生成默认应用图标：192×192 圆角蓝底 + 名字首字（白）。失败返回 false。 */
    private static boolean writeDefaultIcon(java.io.File out, String label) {
        try {
            int n = 192;
            android.graphics.Bitmap bmp = android.graphics.Bitmap.createBitmap(n, n, android.graphics.Bitmap.Config.ARGB_8888);
            android.graphics.Canvas cv = new android.graphics.Canvas(bmp);
            android.graphics.Paint p = new android.graphics.Paint(android.graphics.Paint.ANTI_ALIAS_FLAG);
            p.setColor(0xFF3B6FE0);
            cv.drawRoundRect(new android.graphics.RectF(0, 0, n, n), 36, 36, p);
            p.setColor(0xFFFFFFFF);
            p.setTextAlign(android.graphics.Paint.Align.CENTER);
            p.setFakeBoldText(true);
            p.setTextSize(96f);
            String ch = (label == null || label.trim().isEmpty()) ? "A" : label.trim().substring(0, 1);
            android.graphics.Paint.FontMetrics fm = p.getFontMetrics();
            float y = n / 2f - (fm.ascent + fm.descent) / 2f;
            cv.drawText(ch, n / 2f, y, p);
            java.io.FileOutputStream fo = new java.io.FileOutputStream(out);
            bmp.compress(android.graphics.Bitmap.CompressFormat.PNG, 100, fo);
            fo.close();
            bmp.recycle();
            return true;
        } catch (Throwable t) {
            return false;
        }
    }

}
