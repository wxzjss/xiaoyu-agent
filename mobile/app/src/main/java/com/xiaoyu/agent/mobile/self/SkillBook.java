package com.xiaoyu.agent.mobile.self;

import android.content.Context;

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
 * 【2026-11-23 新·手机版技能本】
 *
 * 主人要求：「手机版里的 AI 能给自己写新功能，且这些新功能不会被更新覆盖」。
 *
 * ── 先说清 mobile 上"写新功能"到底能写到什么程度 ──
 *
 * 电脑端那边她可以直接写 .mjs 脚本、Node 一跑就是新能力。手机上没有 Node，
 * 也没有能动态加载的可执行单元（Android 跑的是编译进 APK 的 dex，
 * 想热更新代码只有 DexClassLoader + 一份 dex 文件那一套，需要额外的
 * 构建链路和签名校验，风险和成本都不是这个壳该背的）。
 *
 * 所以这里把"新功能"拆成两层，两层都**只写数据、不写可执行代码**，
 * 天然躲开「更新把她的东西冲掉」这件事：
 *
 *   ① 技能（本类）—— 「知道怎么做」。一份 SKILL.md，教她一套流程/格式/禁忌。
 *      这层解决的是"她不会做某类事"，不涉及新动作。
 *   ② 自造工具（{@link ToolForge}）—— 「能做一件新事」。用一份 JSON 描述
 *      一次 HTTP 调用 + 结果怎么取，注册表把它动态变成真工具。
 *      这层解决的是"她能碰到一个新地方"。
 *
 * ── 为什么拔掉"不被更新覆盖"这个雷 ──
 *
 * APK 覆盖安装只会替换 APK 里的东西（classes.dex / res / assets），
 * 应用私有目录 getFilesDir() 原样留着 —— 跟 SharedPreferences 一个待遇。
 * 所以只要不把技能写进 assets，就永远不会被新版本冲掉。
 * 这条在 Android 上是平台保证，不是我们猜的。
 *
 * ── 渐进式披露 ──
 *
 * 照抄电脑端 src/skills.mjs 的路子：system 里只放**索引**（一行一条、几十字），
 * 真要用的时候她自己调 use_skill 把正文读进来。
 * 好处：加十份技能也只多十行字，不会把 system 撑爆。
 *
 * 目录：<files>/xiaoyu-skills/<英文名>/SKILL.md
 * 为什么目录名限英文：中文目录在部分机型的外部工具、压缩包里会出岔子，
 * 而真正给人看的名字写在 frontmatter 的 name 里，两件事不必绑一起。
 */
public final class SkillBook {

    private static final String DIR = "xiaoyu-skills";
    /** 单份正文上限 12000 字：再多就不是"手艺"是手册了，读进来只会挤掉正事。 */
    private static final int MAX_BODY = 12000;
    /** 描述进 system 的截断长度。80 字够回答"要不要翻它"。 */
    private static final int DESC_IN_SYSTEM = 80;

    private SkillBook() {
    }

    /** 一份技能的索引信息（不含正文）。 */
    public static final class Skill {
        public String name = "";       // 给人看的名字（可以中文）
        public String dirName = "";    // 目录名（英文，也是 use_skill 的入参）
        public String description = "";
        public String when = "";
        /** 【2027-01-01 加】frontmatter priority：优先 / 按需 / 借鉴（索引里标在名字后） */
        public String priority = "";
        public long mtime;
    }

    public static File dir(Context c) {
        File d = new File(c.getFilesDir(), DIR);
        if (!d.exists() && !d.mkdirs()) return c.getFilesDir();
        return d;
    }

    /**
     * 名字只许字母数字下划线，1~40 位。
     *
     * 这不是洁癖：目录名会被拼进路径，放任中文/点点/斜杠进来，
     * 一句 "../../databases/x" 就能写到应用私有数据里去。
     * 所有对外入口（save / read / remove）都必须先过这一关。
     */
    static String safeName(String raw) {
        String s = raw == null ? "" : raw.trim();
        return s.matches("[A-Za-z0-9][A-Za-z0-9_-]{0,39}") ? s : "";
    }

    /* ─────────────────────── 扫描 ─────────────────────── */

    /** 【2027-01-01 加】出厂商技能（assets/skills/<dir>/SKILL.md）种进手机私有目录：
     *  只补缺的、绝不覆盖（用户 save_skill 改过的保留）。每种进程只跑一次。 */
    private static volatile boolean seeded = false;

    public static void ensureSeeded(Context c) {
        if (seeded || c == null) return;
        seeded = true;
        try {
            String[] names = c.getAssets().list("skills");
            if (names == null) return;
            File base = dir(c);
            for (String n : names) {
                if (safeName(n).isEmpty()) continue;
                File d = new File(base, n);
                File f = new File(d, "SKILL.md");
                if (f.isFile()) continue; /* 已有（含用户改过的）不覆盖 */
                try {
                    java.io.InputStream in = c.getAssets().open("skills/" + n + "/SKILL.md");
                    java.io.ByteArrayOutputStream bo = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[16 * 1024];
                    int k;
                    while ((k = in.read(buf)) > 0) bo.write(buf, 0, k);
                    in.close();
                    if (!d.exists()) d.mkdirs();
                    java.io.FileOutputStream fo = new java.io.FileOutputStream(f);
                    fo.write(bo.toByteArray());
                    fo.close();
                } catch (Exception ignored) { /* 单份坏不连累别的 */ }
            }
        } catch (Throwable ignored) {
        }
    }

    public static List<Skill> list(Context c) {
        ensureSeeded(c);
        List<Skill> out = new ArrayList<>();
        File base = dir(c);
        File[] kids = base.listFiles();
        if (kids == null) return out;
        Arrays.sort(kids, (a, b) -> a.getName().compareToIgnoreCase(b.getName()));
        for (File d : kids) {
            if (!d.isDirectory()) continue;
            String dn = safeName(d.getName());
            if (dn.isEmpty()) continue;
            File f = new File(d, "SKILL.md");
            if (!f.isFile()) continue;
            try {
                String raw = readText(f);
                String[] parts = splitFrontmatter(raw);
                JSONObject meta = parseFrontmatter(parts[0]);
                Skill s = new Skill();
                s.name = meta.optString("name", dn).trim();
                if (s.name.isEmpty()) s.name = dn;
                s.dirName = dn;
                s.description = clip(meta.optString("description", "").trim(), 160);
                s.when = clip(meta.optString("when", "").trim(), 120);
                s.priority = meta.optString("priority", "").trim();
                s.mtime = f.lastModified();
                out.add(s);
            } catch (Exception ignored) {
                /* 某一份坏了不影响别的 —— 一份 skill 打不开就让整个索引消失是最坏的结果 */
            }
        }
        return out;
    }

    /* ─────────────────────── 读 ─────────────────────── */

    /** 读一份的正文（不含 frontmatter），回填给模型。 */
    public static String read(Context c, String name) {
        String want = name == null ? "" : name.trim();
        if (want.isEmpty()) return "失败：没给技能名字";

        List<Skill> all = list(c);
        Skill hit = null;
        for (Skill s : all) {
            if (want.equals(s.name) || want.equals(s.dirName)) {
                hit = s;
                break;
            }
        }
        if (hit == null) {
            StringBuilder names = new StringBuilder();
            for (Skill s : all) {
                if (names.length() > 0) names.append('、');
                names.append(s.name).append('(').append(s.dirName).append(')');
            }
            return "失败：没有这个技能：" + want
                    + "。现有的：" + (names.length() == 0 ? "（一个都还没有）" : names);
        }

        File f = new File(new File(dir(c), hit.dirName), "SKILL.md");
        try {
            String body = splitFrontmatter(readText(f))[1].trim();
            if (body.isEmpty()) return "失败：这份技能正文是空的（" + hit.name + "）";
            boolean cut = body.length() > MAX_BODY;
            return "《" + hit.name + "》" + (hit.description.isEmpty() ? "" : " —— " + hit.description)
                    + "\n\n" + (cut ? body.substring(0, MAX_BODY) + "\n…[太长，已截断]" : body);
        } catch (Exception e) {
            return "失败：读不出来（" + brief(e) + "）";
        }
    }

    /* ─────────────────────── 写 / 删 ─────────────────────── */

    /**
     * 新增或改一份技能。返回给人看的结果。
     *
     * 写之前必须校验 name / description：这两样缺一个，索引里就只有一行光秃秃的
     * 名字，她以后根本不知道要不要翻 —— 等于白写。所以宁可当场拒掉并说清原因。
     */
    public static String save(Context c, String dirName, String shownName,
                              String description, String when, String body) {
        String dn = safeName(dirName);
        if (dn.isEmpty()) {
            return "失败：目录名只能用字母、数字、下划线、横线（1~40 位），"
                    + "比如 weekly-report。中文名请写进 name 字段。";
        }
        if (body == null || body.trim().isEmpty()) {
            return "失败：正文是空的。正文才是「她该怎么做」的部分，不能省。";
        }
        if (description == null || description.trim().isEmpty()) {
            return "失败：缺 description。没有这一句，她以后只看到一个名字，不知道什么时候该翻它。";
        }
        if (body.length() > MAX_BODY * 2) {
            return "失败：正文太长（" + body.length() + " 字），技能不是手册，写到 "
                    + MAX_BODY + " 字以内。";
        }

        String shown = shownName == null || shownName.trim().isEmpty() ? dn : shownName.trim();
        StringBuilder sb = new StringBuilder();
        sb.append("---\n");
        sb.append("name: ").append(oneLine(shown)).append('\n');
        sb.append("description: ").append(oneLine(description)).append('\n');
        if (when != null && !when.trim().isEmpty()) {
            sb.append("when: ").append(oneLine(when)).append('\n');
        }
        sb.append("---\n\n").append(body.trim()).append('\n');

        File d = new File(dir(c), dn);
        if (!d.exists() && !d.mkdirs()) return "失败：建不出目录 " + dn;
        File f = new File(d, "SKILL.md");
        boolean existed = f.isFile();
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(sb.toString().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            return "失败：写不进去（" + brief(e) + "）";
        }
        return (existed ? "改好了：" : "学会了一样本事：") + shown
                + "（目录 " + dn + "）。下次对话起就能在技能索引里看到，"
                + "要用的时候自己 use_skill 翻正文。";
    }

    public static String remove(Context c, String name) {
        String want = name == null ? "" : name.trim();
        if (want.isEmpty()) return "失败：没给技能名字";
        List<Skill> all = list(c);
        Skill hit = null;
        for (Skill s : all) {
            if (want.equals(s.name) || want.equals(s.dirName)) {
                hit = s;
                break;
            }
        }
        if (hit == null) return "失败：没有这个技能：" + want;
        File d = new File(dir(c), hit.dirName);
        File f = new File(d, "SKILL.md");
        boolean ok = f.delete();
        if (!ok) return "失败：删不掉 " + hit.name + "（可能被占着）";
        /* 目录里如果只剩空壳就一起收掉；还有别的东西就留着 —— 可能是她自己放的附件 */
        File[] left = d.listFiles();
        if (left != null && left.length == 0) {
            //noinspection ResultOfMethodCallIgnored
            d.delete();
        }
        return "忘掉了：" + hit.name;
    }

    /* ─────────────────────── 拼进 system 的索引 ─────────────────────── */

    private static int rank(String pr) {
        if ("优先".equals(pr)) return 0;
        if ("按需".equals(pr)) return 1;
        if ("借鉴".equals(pr)) return 3;
        return 2;
    }

    public static String indexBlock(Context c) {
        List<Skill> all;
        try {
            all = list(c);
        } catch (Exception e) {
            return "";
        }
        if (all.isEmpty()) return "";
        StringBuilder sb = new StringBuilder();
        sb.append("【你自己攒下的本事（按需翻）】\n")
                .append("下面这些是「怎么做某件事」的经验，不是现成工具。\n")
                .append("要做的时候先 use_skill 把正文读进来，别凭名字猜。\n");
        /* 【2027-01-01 改·优先级标注】〔优先〕排最前、名字前带标注 */
        try {
            all = new ArrayList<>(all);
            all.sort((a, b) -> rank(a.priority) - rank(b.priority) != 0
                    ? rank(a.priority) - rank(b.priority)
                    : a.name.compareToIgnoreCase(b.name));
        } catch (Throwable ignored) {
        }
        for (Skill s : all) {
            if (!s.priority.isEmpty()) sb.append("〔").append(s.priority).append("〕");
            sb.append("- ").append(s.name);
            if (!s.description.isEmpty()) {
                sb.append("：");
                String d = s.description;
                sb.append(d.length() > DESC_IN_SYSTEM ? d.substring(0, DESC_IN_SYSTEM) + "…" : d);
            }
            sb.append('\n');
        }
        return sb.toString().trim();
    }

    /* ─────────────────────── 工具声明 ─────────────────────── */

    public static List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> tools(final Context ctx) {
        List<com.xiaoyu.agent.mobile.net.ToolRegistry.Tool> list = new ArrayList<>();

        list.add(new Spec() {
            public String name() { return "use_skill"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("use_skill",
                        "把你以前攒下的某份经验/手艺的正文读进来。名字看系统提示里那份技能索引，"
                                + "或者用 list 参数看全部。要动手做那件事之前先读，别凭名字猜。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "name", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "技能名（索引里那条名字，写目录名也行）")),
                        "name");
            }

            public String run(JSONObject args) {
                return read(ctx, args.optString("name", ""));
            }
        });

        list.add(new Spec() {
            public String name() { return "save_skill"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("save_skill",
                        "给你自己写一份新本事（或者改掉旧的）。写好的东西存在手机应用私有目录里，"
                                + "**以后更新 App 也不会被覆盖**。\n"
                                + "什么时候该用：主人教了你一套流程、你摸索出一个固定的做法、"
                                + "某个格式要求反复出现 —— 就把它记下来，下次不用重新问。\n"
                                + "正文写清步骤、格式、例子、禁忌，别写空话。",
                        com.xiaoyu.agent.mobile.net.ToolRegistry.props(
                                "dir", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "目录名，只能字母数字横线，如 weekly-report（以后按它定位）"),
                                "name", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "显示名，可以中文，如「写周报」"),
                                "description", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "一句话说清这手艺干什么用（必填，没它你以后不知道该不该翻）"),
                                "when", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "什么情况下该用，比如「主人说写周报时」（可选，写了更准）"),
                                "body", com.xiaoyu.agent.mobile.net.ToolRegistry.str(
                                        "正文：怎么做、分几步、什么格式、有什么坑")),
                        "dir", "name", "description", "body");
            }

            public String run(JSONObject args) {
                return save(ctx,
                        args.optString("dir", ""),
                        args.optString("name", ""),
                        args.optString("description", ""),
                        args.optString("when", ""),
                        args.optString("body", ""));
            }
        });

        list.add(new Spec() {
            public String name() { return "list_skills"; }

            public JSONObject definition() {
                return com.xiaoyu.agent.mobile.net.ToolRegistry.define("list_skills",
                        "看看你自己攒了哪些本事（名字 + 一句话描述）。想不起来有哪些时用。",
                        new JSONObject());
            }

            public String run(JSONObject args) {
                List<Skill> all = list(ctx);
                if (all.isEmpty()) return "你还一份本事都没攒。要做某件事做熟了，就用 save_skill 记下来。";
                StringBuilder sb = new StringBuilder("你攒下的本事：\n");
                for (Skill s : all) {
                    sb.append("- ").append(s.name).append("（").append(s.dirName).append("）");
                    if (!s.description.isEmpty()) sb.append("：").append(s.description);
                    sb.append('\n');
                }
                return sb.toString().trim();
            }
        });

        /* 删技能不单独开一个工具：它很少用，且"删"要谨慎。
         * 用 save_skill 少一个入口反而更安全 —— 模型不会在闲聊时手滑把技能删了。 */

        return list;
    }

    private abstract static class Spec
            implements com.xiaoyu.agent.mobile.net.ToolRegistry.Tool {
    }

    /* ─────────────────────── 小工具 ─────────────────────── */

    private static String readText(File f) throws Exception {
        ByteArrayOutputStream buf = new ByteArrayOutputStream();
        try (InputStream in = new FileInputStream(f)) {
            byte[] chunk = new byte[8192];
            int n;
            while ((n = in.read(chunk)) > 0) buf.write(chunk, 0, n);
        }
        String s = new String(buf.toByteArray(), StandardCharsets.UTF_8);
        if (s.startsWith("\uFEFF")) s = s.substring(1);
        return s;
    }

    /**
     * 把 `---` 包着的头切出来，返回 [frontmatter 原文, 正文]。
     *
     * 只认最朴素的那种（开头就是 ---，到下一个 --- 结束）。
     * 认不出来就整份当正文 —— 宁可丢几个字段，也别让一份技能打不开。
     */
    static String[] splitFrontmatter(String raw) {
        String s = raw == null ? "" : raw;
        if (!s.startsWith("---")) return new String[]{"", s};
        int end = s.indexOf("\n---", 3);
        if (end < 0) return new String[]{"", s};
        String head = s.substring(3, end);
        int bodyStart = end + 4;
        /* 跳过 "---" 后面那个换行 */
        if (bodyStart < s.length() && s.charAt(bodyStart) == '\r') bodyStart++;
        if (bodyStart < s.length() && s.charAt(bodyStart) == '\n') bodyStart++;
        String body = bodyStart >= s.length() ? "" : s.substring(bodyStart);
        return new String[]{head, body};
    }

    /** 只认 `key: value` 单行形式，不引 YAML —— 技能头本来就没复杂结构。 */
    static JSONObject parseFrontmatter(String head) {
        JSONObject o = new JSONObject();
        if (head == null) return o;
        for (String line : head.split("\r?\n")) {
            String t = line.trim();
            int colon = t.indexOf(':');
            if (colon <= 0) continue;
            String key = t.substring(0, colon).trim();
            if (!key.matches("[A-Za-z_][\\w-]*")) continue;
            String val = t.substring(colon + 1).trim();
            if (val.length() >= 2) {
                char a = val.charAt(0);
                char b = val.charAt(val.length() - 1);
                if ((a == '"' && b == '"') || (a == '\'' && b == '\'')) {
                    val = val.substring(1, val.length() - 1);
                }
            }
            try {
                o.put(key, val);
            } catch (Exception ignored) {
            }
        }
        return o;
    }

    /** frontmatter 的值必须是单行，换行会把头切坏。 */
    private static String oneLine(String v) {
        return v == null ? "" : v.replaceAll("[\\r\\n]+", " ").trim();
    }

    private static String clip(String s, int n) {
        if (s == null) return "";
        return s.length() > n ? s.substring(0, n) + "…" : s;
    }

    private static String brief(Throwable e) {
        if (e == null) return "未知原因";
        String m = e.getMessage();
        if (m == null || m.isEmpty()) return e.getClass().getSimpleName();
        return m.length() > 100 ? m.substring(0, 100) + "…" : m;
    }
}
