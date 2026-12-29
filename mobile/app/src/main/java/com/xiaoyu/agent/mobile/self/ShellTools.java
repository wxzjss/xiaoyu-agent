package com.xiaoyu.agent.mobile.self;

import android.content.Context;

import com.xiaoyu.agent.mobile.files.MobileFiles;
import com.xiaoyu.agent.mobile.net.ToolRegistry;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * 【1.1.47 加·run_command：给手机端小鱼一个能真执行命令的工具】
 *
 * 主人转达的长期诉求：DevKit 之外要给一条能自己执行命令的路，好在编译器垮掉时
 * 自己修工具链、手动跑 aapt2/zipalign/d8、翻私有目录（不必只靠 DevKit 一条路）。
 *
 * 做法：ProcessBuilder 起 /system/bin/sh -c，工作目录默认在 App 自己的文件区
 * （files/xiaoyu-files），只能以本 App 的沙箱 uid 运行 —— 能读写 App 私有目录和文件区，
 * 能调 /system/bin 下的系统命令（dalvikvm、sh、ls、cp、chmod、unzip 等），不能提权。
 * 输出合并 stdout+stderr，带退出码；超时杀掉。
 */
public final class ShellTools {

    private static final int MAX_OUT = 256 * 1024;
    private static final long DEFAULT_TIMEOUT = 60000L;
    private static final long MAX_TIMEOUT = 600000L;

    private ShellTools() {
    }

    public static String runCommand(Context c, String command, String cwdArg, long timeoutMs) {
        if (command == null || command.trim().isEmpty()) return "失败：没给要执行的命令。";
        File root = MobileFiles.root(c);
        File cwd = root;
        if (cwdArg != null && !cwdArg.trim().isEmpty()) {
            String s = cwdArg.trim();
            File f = new File(s);
            if (!f.isAbsolute()) f = new File(root, s);
            if (!f.isDirectory()) return "失败：工作目录不存在：" + f.getAbsolutePath();
            cwd = f;
        }
        long to = timeoutMs <= 0 ? DEFAULT_TIMEOUT : Math.min(MAX_TIMEOUT, Math.max(2000L, timeoutMs));
        List<String> cmd = new ArrayList<>(Arrays.asList("/system/bin/sh", "-c", command));
        StringBuilder out = new StringBuilder();
        int code;
        boolean timedOut = false;
        try {
            ProcessBuilder pb = new ProcessBuilder(cmd);
            pb.directory(cwd);
            pb.redirectErrorStream(true);
            final Process proc = pb.start();
            try {
                proc.getOutputStream().close();
            } catch (Throwable ignored) {
            }
            final InputStream in = proc.getInputStream();
            final ByteArrayOutputStream buf = new ByteArrayOutputStream();
            Thread reader = new Thread(new Runnable() {
                @Override
                public void run() {
                    byte[] b = new byte[8192];
                    try {
                        int n;
                        while ((n = in.read(b)) >= 0) {
                            synchronized (buf) {
                                if (buf.size() < MAX_OUT) buf.write(b, 0, Math.min(n, MAX_OUT - buf.size()));
                            }
                        }
                    } catch (Throwable ignored) {
                    }
                    try {
                        in.close();
                    } catch (Throwable ignored) {
                    }
                }
            }, "xy-sh-read");
            reader.setDaemon(true);
            reader.start();
            long deadline = System.currentTimeMillis() + to;
            code = -1;
            while (true) {
                try {
                    code = proc.exitValue();
                    break;
                } catch (IllegalThreadStateException still) {
                    if (System.currentTimeMillis() > deadline) {
                        timedOut = true;
                        proc.destroy();
                        code = -9;
                        break;
                    }
                    try {
                        Thread.sleep(30);
                    } catch (InterruptedException ie) {
                        Thread.currentThread().interrupt();
                        proc.destroy();
                        timedOut = true;
                        code = -9;
                        break;
                    }
                }
            }
            try {
                reader.join(1500);
            } catch (InterruptedException ignored) {
            }
            if (timedOut) {
                synchronized (buf) {
                    try {
                        buf.write("\n[超时，已终止]".getBytes("UTF-8"));
                    } catch (Throwable ignored) {
                    }
                }
            }
            out.append(new String(buf.toByteArray(), "UTF-8"));
        } catch (Exception e) {
            return "失败：无法执行命令：" + e;
        }
        String s = out.toString();
        if (s.length() > 24000) s = s.substring(0, 24000) + "\n…（输出过长已截断）";
        return "退出码: " + code + (timedOut ? "（超时）" : "") + "\n工作目录: " + cwd.getAbsolutePath()
                + "\n输出:\n" + (s.isEmpty() ? "（无输出）" : s);
    }

    public static List<ToolRegistry.Tool> tools(final Context ctx) {
        List<ToolRegistry.Tool> out = new ArrayList<>();
        out.add(new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "run_command";
            }

            @Override
            public JSONObject definition() {
                JSONObject props = new JSONObject();
                try {
                    props.put("command", ToolRegistry.str("要执行的 shell 命令（/system/bin/sh -c 执行，以 App 自身 uid 运行）"));
                    props.put("cwd", ToolRegistry.str("工作目录（可选；文件区相对路径或绝对路径，默认文件区根目录）"));
                    props.put("timeout_ms", ToolRegistry.num("超时毫秒（可选，默认 60000，最长 600000）"));
                } catch (Exception ignored) {
                }
                return ToolRegistry.define("run_command",
                        "在手机上执行一条 shell 命令并取回退出码与完整输出（stdout+stderr）。用于自己修工具链、手动跑 aapt2/zipalign/d8/ecj、"
                                + "查看或整理 App 私有目录与文件区。以 App 自身沙箱 uid 运行，不能提权；工作目录默认在文件区，可读写文件区与 App 私有目录。"
                                + "现实边界：只有 /system/bin/sh 与系统命令，没有 python3/Node/ImageMagick/ffmpeg（包内未带、系统也无，别假装能调）；手动跑 ecj 要拼 rt.jar（见 devkit_status 配方），不拼缺 javax.lang.model.SourceVersion；子进程读 App 私有目录可能被沙盒拦（EACCES），读不了就先 cp 到文件区再用。",
                        props, "command");
            }

            @Override
            public String run(JSONObject args) {
                return runCommand(ctx, args.optString("command"), args.optString("cwd"),
                        args.optLong("timeout_ms", DEFAULT_TIMEOUT));
            }
        });
        return out;
    }
}
