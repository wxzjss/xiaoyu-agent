package com.xiaoyu.agent.mobile.tools;

import android.content.Context;

import com.xiaoyu.agent.mobile.net.ToolRegistry;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.Locale;

/**
 * 【1.1.139 加·轻量 memory_* 记忆本（手机移植电脑版 src/tools.mjs 的 memory_add/search/pin/fix）】
 *
 * 电脑版有全局【记忆本】（my-memory.mjs）：滚动摘要最多 80 条、固定区永久、
 * 支持搜旧账/改/删。手机原来没有（只有主人在会话里手填的 per-session memory 与 SkillBook），
 * 这里按同样口径做一个轻量版：
 *   · 存储：应用私有目录 memory-book.json（跨会话共用、卸载才清）；
 *   · 滚动区 rolling（最多 80 条，满了最旧的滚进归档 archived，归档最多 400 条）；
 *   · 固定区 fixed（{section,text}，永久，不占滚动名额）；
 *   · 四个工具：memory_add / memory_search / memory_pin / memory_fix。
 * 线程安全：所有读写都 synchronized 在 MemoryTools.class 上（工具线程与多子 Agent 并发调用也不串）。
 */
public final class MemoryTools {

    private static final int ROLLING_MAX = 80;
    private static final int ARCHIVE_MAX = 400;
    private static final String[] SECTIONS = {"主人是谁", "喜好与习惯", "称呼与相处", "约定与禁忌", "近况与其他"};
    private static final String FILE_NAME = "memory-book.json";

    private MemoryTools() {
    }

    public static List<ToolRegistry.Tool> tools(final Context ctx) {
        List<ToolRegistry.Tool> out = new ArrayList<>();
        out.add(addTool(ctx));
        out.add(searchTool(ctx));
        out.add(pinTool(ctx));
        out.add(fixTool(ctx));
        return out;
    }

    /* ───────────────────────── 存储 ───────────────────────── */

    private static File fileOf(Context ctx) {
        return new File(ctx.getApplicationContext().getFilesDir(), FILE_NAME);
    }

    private static JSONObject load(Context ctx) {
        File f = fileOf(ctx);
        if (f.isFile()) {
            try {
                String raw = new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8);
                JSONObject o = new JSONObject(raw);
                if (!o.has("rolling")) o.put("rolling", new JSONArray());
                if (!o.has("archived")) o.put("archived", new JSONArray());
                if (!o.has("fixed")) o.put("fixed", new JSONArray());
                if (!o.has("nextId")) o.put("nextId", 1);
                return o;
            } catch (Exception ignored) {
                /* 存档坏了：别让工具整个挂掉，按空本重新来（下次写会覆盖） */
            }
        }
        try {
            return new JSONObject().put("nextId", 1).put("rolling", new JSONArray())
                    .put("archived", new JSONArray()).put("fixed", new JSONArray());
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static void save(Context ctx, JSONObject book) {
        try {
            File f = fileOf(ctx);
            byte[] data = book.toString().getBytes(StandardCharsets.UTF_8);
            File tmp = new File(f.getParentFile(), f.getName() + ".tmp");
            try (FileOutputStream fos = new FileOutputStream(tmp)) {
                fos.write(data);
                fos.flush();
            }
            if (!tmp.renameTo(f)) {
                try (FileOutputStream fos = new FileOutputStream(f)) {
                    fos.write(data);
                }
                //noinspection ResultOfMethodCallIgnored
                tmp.delete();
            }
        } catch (Exception ignored) {
        }
    }

    private static String norm(String s) {
        if (s == null) return "";
        return s.replaceAll("[\\s，。,.!！?？;；:：\"'“”‘’()（）\\[\\]【】]+", "").toLowerCase(Locale.ROOT);
    }

    private static String today() {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    }

    /* ───────────────────────── 工具 ───────────────────────── */

    private static ToolRegistry.Tool addTool(final Context ctx) {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "memory_add";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("memory_add",
                        "往全局【记忆本】里记一条（跨所有会话共用、长期，最多 80 条滚动，满了最旧的自动滚进归档）。"
                                + "【记忆本只记】与主人之间重要的事和日常聊天事：主人的喜好、习惯、称呼、约定、身边人、日常近况、闲聊里提过的长期信息。"
                                + "【不记】工作进度、任务状态、报错细节——那些是当前会话里的事，别记这儿。"
                                + "什么时候记由你判断。",
                        ToolRegistry.props(
                                "summary", ToolRegistry.str("一句话说清这轮发生了什么、结论是什么（建议 6~60 字），别复述全文"),
                                "detail", ToolRegistry.str("可选：想留得更细一点就写这儿（不占滚动名额，但随条目一起归档/可搜）")),
                        "summary");
            }

            @Override
            public String run(JSONObject args) {
                String summary = args == null ? "" : args.optString("summary", "").trim();
                String detail = args == null ? "" : args.optString("detail", "").trim();
                if (summary.isEmpty()) return "失败：summary 是空的，要记什么？";
                if (summary.length() > 240) summary = summary.substring(0, 240);
                synchronized (MemoryTools.class) {
                    try {
                        JSONObject book = load(ctx);
                        JSONArray rolling = book.optJSONArray("rolling");
                        if (rolling == null) rolling = new JSONArray();
                        JSONArray archived = book.optJSONArray("archived");
                        if (archived == null) archived = new JSONArray();
                        String n = norm(summary);
                        for (int i = rolling.length() - 1; i >= 0 && i >= rolling.length() - 30; i--) {
                            JSONObject e = rolling.optJSONObject(i);
                            if (e != null && n.equals(norm(e.optString("summary", "")))) {
                                return "这条和已有的记忆「够像」，没重复记（现在共 " + rolling.length() + "/" + ROLLING_MAX + " 条）。";
                            }
                        }
                        int id = Math.max(1, book.optInt("nextId", 1));
                        JSONObject entry = new JSONObject();
                        entry.put("id", String.format(Locale.US, "R%04d", id));
                        entry.put("summary", summary);
                        if (!detail.isEmpty()) entry.put("detail", detail.length() > 1200 ? detail.substring(0, 1200) : detail);
                        entry.put("at", System.currentTimeMillis());
                        rolling.put(entry);
                        book.put("nextId", id + 1);
                        int moved = 0;
                        while (rolling.length() > ROLLING_MAX) {
                            JSONObject old = rolling.optJSONObject(0);
                            rolling.remove(0);
                            if (old != null) {
                                old.put("archivedDay", today());
                                archived.put(old);
                                moved++;
                            }
                        }
                        while (archived.length() > ARCHIVE_MAX) archived.remove(0);
                        book.put("rolling", rolling);
                        book.put("archived", archived);
                        save(ctx, book);
                        return "记下了（" + entry.optString("id") + "，现在共 " + rolling.length() + "/" + ROLLING_MAX + " 条"
                                + (moved > 0 ? "，" + moved + " 条旧记录已归档" : "") + "）。";
                    } catch (Exception e) {
                        return "失败：没记上（" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()) + "）";
                    }
                }
            }
        };
    }

    private static ToolRegistry.Tool searchTool(final Context ctx) {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "memory_search";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("memory_search",
                        "往全局【记忆本】里搜（滚动区 + 已归档的旧记录 + 固定区都搜）。"
                                + "想问「以前是不是聊过这件事 / 记过主人的什么喜好」，就用它搜关键词（空格分开几个词更准）。"
                                + "命中带「归档·日期」的是很早以前记的。",
                        ToolRegistry.props(
                                "query", ToolRegistry.str("关键词，空格分开几个词"),
                                "limit", ToolRegistry.num("最多给几条，默认 8，最多 20")),
                        "query");
            }

            @Override
            public String run(JSONObject args) {
                String query = args == null ? "" : args.optString("query", "").trim();
                int limit = args == null ? 8 : Math.max(1, Math.min(20, args.optInt("limit", 8)));
                if (query.isEmpty()) return "失败：搜索词是空的";
                String[] toks = query.toLowerCase(Locale.ROOT).split("\\s+");
                synchronized (MemoryTools.class) {
                    try {
                        JSONObject book = load(ctx);
                        JSONArray rolling = book.optJSONArray("rolling");
                        JSONArray archived = book.optJSONArray("archived");
                        JSONArray fixed = book.optJSONArray("fixed");
                        List<String> hits = new ArrayList<>();
                        int total = 0;
                        if (fixed != null) {
                            for (int i = fixed.length() - 1; i >= 0; i--) {
                                JSONObject e = fixed.optJSONObject(i);
                                if (e == null) continue;
                                String txt = e.optString("text", "");
                                if (score(toks, txt) > 0) {
                                    hits.add("[固定·" + e.optString("section", "近况与其他") + "] " + txt);
                                    total++;
                                }
                            }
                        }
                        if (rolling != null) {
                            for (int i = rolling.length() - 1; i >= 0 && total < 400; i--) {
                                JSONObject e = rolling.optJSONObject(i);
                                if (e == null) continue;
                                String body = e.optString("summary", "") + " " + e.optString("detail", "");
                                int sc = score(toks, body);
                                if (sc > 0) {
                                    hits.add(0, "[滚动·" + e.optString("id", "") + "] " + fmtEntry(e));
                                    total++;
                                }
                            }
                        }
                        if (archived != null) {
                            for (int i = archived.length() - 1; i >= 0 && total < 400; i--) {
                                JSONObject e = archived.optJSONObject(i);
                                if (e == null) continue;
                                String body = e.optString("summary", "") + " " + e.optString("detail", "");
                                if (score(toks, body) > 0) {
                                    hits.add("[归档·" + e.optString("archivedDay", "旧") + "·" + e.optString("id", "") + "] " + fmtEntry(e));
                                    total++;
                                }
                            }
                        }
                        if (hits.isEmpty()) return "记忆本里没找到跟「" + query + "」相关的内容。";
                        StringBuilder sb = new StringBuilder();
                        int n = Math.min(limit, hits.size());
                        for (int i = 0; i < n; i++) {
                            if (i > 0) sb.append('\n');
                            sb.append(hits.get(i));
                        }
                        if (hits.size() > n) sb.append("\n（共命中 ").append(hits.size()).append(" 条，只列了前 ").append(n).append(" 条）");
                        return sb.toString();
                    } catch (Exception e) {
                        return "失败：搜记忆出错了（" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()) + "）";
                    }
                }
            }
        };
    }

    private static String fmtEntry(JSONObject e) {
        String s = e.optString("summary", "");
        String d = e.optString("detail", "");
        return d.isEmpty() ? s : (s + " —— " + d);
    }

    private static int score(String[] toks, String text) {
        String low = (text == null ? "" : text).toLowerCase(Locale.ROOT);
        int sc = 0;
        for (String t : toks) {
            if (t != null && !t.isEmpty() && low.contains(t)) sc++;
        }
        return sc;
    }

    private static ToolRegistry.Tool pinTool(final Context ctx) {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "memory_pin";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("memory_pin",
                        "把一件事钉进全局【记忆本】的固定区（永久保留，不会被滚动淘汰，跨所有会话都记得）。"
                                + "主人说「以后都这样」「永远别」「记住」这类长期有效的个人喜好/约定时用它；"
                                + "普通的一轮闲聊小结用 memory_add。工作进度别钉这里。",
                        ToolRegistry.props(
                                "section", ToolRegistry.str("钉到哪一格：主人是谁 / 喜好与习惯 / 称呼与相处 / 约定与禁忌 / 近况与其他（拿不准选近况与其他）"),
                                "text", ToolRegistry.str("要永久记住的那句话")),
                        "section", "text");
            }

            @Override
            public String run(JSONObject args) {
                String section = args == null ? "" : args.optString("section", "").trim();
                String text = args == null ? "" : args.optString("text", "").trim();
                if (text.isEmpty()) return "失败：text 是空的，要钉什么？";
                boolean valid = false;
                for (String s : SECTIONS) if (s.equals(section)) valid = true;
                if (!valid) section = "近况与其他";
                synchronized (MemoryTools.class) {
                    try {
                        JSONObject book = load(ctx);
                        JSONArray fixed = book.optJSONArray("fixed");
                        if (fixed == null) fixed = new JSONArray();
                        String n = norm(text);
                        for (int i = 0; i < fixed.length(); i++) {
                            JSONObject e = fixed.optJSONObject(i);
                            if (e != null && n.equals(norm(e.optString("text", "")))) {
                                return "「" + e.optString("section", section) + "」里已经有一样的话了，没重复钉。";
                            }
                        }
                        JSONObject entry = new JSONObject();
                        entry.put("section", section);
                        entry.put("text", text.length() > 300 ? text.substring(0, 300) : text);
                        entry.put("at", System.currentTimeMillis());
                        fixed.put(entry);
                        book.put("fixed", fixed);
                        save(ctx, book);
                        return "钉住了（" + section + "）。这条不会被淘汰。";
                    } catch (Exception e) {
                        return "失败：没钉上（" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()) + "）";
                    }
                }
            }
        };
    }

    private static ToolRegistry.Tool fixTool(final Context ctx) {
        return new ToolRegistry.Tool() {
            @Override
            public String name() {
                return "memory_fix";
            }

            @Override
            public JSONObject definition() {
                return ToolRegistry.define("memory_fix",
                        "改/删全局【记忆本】里已有的条目。"
                                + "action:\"update\" 按编号 id 改一条滚动摘要（如 R0007）；"
                                + "\"update_fixed\" 按原话片段 find 把固定区里钉住的那句改成新话（text）；"
                                + "\"remove\" 按 id 或按原话片段 find 删一条（命中多条会报错让你收窄）。"
                                + "主人日常聊天改口径（喜好/习惯/约定变了）时用它把旧条目改掉，别再叠一条新的跟旧的打架。",
                        ToolRegistry.props(
                                "action", ToolRegistry.str("update / update_fixed / remove"),
                                "id", ToolRegistry.str("滚动条编号，如 R0007（update / remove 按编号时用）"),
                                "find", ToolRegistry.str("按原话片段定位（固定区 / 滚动区都可；子串匹配，命中唯一一条才动）"),
                                "text", ToolRegistry.str("改成什么（update / update_fixed 必填）")),
                        "action");
            }

            @Override
            public String run(JSONObject args) {
                String act = args == null ? "" : args.optString("action", "remove").trim();
                String id = args == null ? "" : args.optString("id", "").trim();
                String find = args == null ? "" : args.optString("find", "").trim();
                String text = args == null ? "" : args.optString("text", "").trim();
                synchronized (MemoryTools.class) {
                    try {
                        JSONObject book = load(ctx);
                        JSONArray rolling = book.optJSONArray("rolling");
                        JSONArray archived = book.optJSONArray("archived");
                        JSONArray fixed = book.optJSONArray("fixed");
                        if (rolling == null) rolling = new JSONArray();
                        if (archived == null) archived = new JSONArray();
                        if (fixed == null) fixed = new JSONArray();

                        if ("update".equals(act)) {
                            if (id.isEmpty()) return "失败：update 要给 id（滚动条编号，如 R0007）";
                            if (text.isEmpty()) return "失败：update 要给 text（改成什么）";
                            for (int i = 0; i < rolling.length(); i++) {
                                JSONObject e = rolling.optJSONObject(i);
                                if (e != null && id.equalsIgnoreCase(e.optString("id", ""))) {
                                    e.put("summary", text.length() > 240 ? text.substring(0, 240) : text);
                                    e.put("at", System.currentTimeMillis());
                                    save(ctx, book);
                                    return "改了：" + e.optString("id") + " 现在是「" + e.optString("summary") + "」。";
                                }
                            }
                            return "失败：滚动区没找到编号 " + id;
                        }
                        if ("update_fixed".equals(act)) {
                            if (find.isEmpty()) return "失败：update_fixed 要给 find（固定区里那句的原话片段）";
                            if (text.isEmpty()) return "失败：update_fixed 要给 text（改成什么）";
                            List<Integer> hit = new ArrayList<>();
                            for (int i = 0; i < fixed.length(); i++) {
                                JSONObject e = fixed.optJSONObject(i);
                                if (e != null && e.optString("text", "").contains(find)) hit.add(i);
                            }
                            if (hit.isEmpty()) return "失败：固定区没找到包含「" + find + "」的条目";
                            if (hit.size() > 1) return "失败：固定区命中 " + hit.size() + " 条，请把 find 写长一点/更精确些";
                            JSONObject e = fixed.optJSONObject(hit.get(0));
                            e.put("text", text.length() > 300 ? text.substring(0, 300) : text);
                            save(ctx, book);
                            return "固定区那句改了：现在是「" + e.optString("text") + "」。";
                        }
                        if ("remove".equals(act)) {
                            int removed = 0;
                            if (!id.isEmpty()) {
                                for (int i = rolling.length() - 1; i >= 0; i--) {
                                    JSONObject e = rolling.optJSONObject(i);
                                    if (e != null && id.equalsIgnoreCase(e.optString("id", ""))) { rolling.remove(i); removed++; }
                                }
                                for (int i = archived.length() - 1; i >= 0; i--) {
                                    JSONObject e = archived.optJSONObject(i);
                                    if (e != null && id.equalsIgnoreCase(e.optString("id", ""))) { archived.remove(i); removed++; }
                                }
                                if (removed == 0) return "失败：没找到编号 " + id;
                                book.put("rolling", rolling);
                                book.put("archived", archived);
                                save(ctx, book);
                                return "删了 " + removed + " 条（" + id + "）。";
                            }
                            if (find.isEmpty()) return "失败：remove 要给 id 或 find（原话片段）";
                            JSONArray r2 = new JSONArray();
                            int hitCount = 0;
                            int hitRolling = 0;
                            for (int i = 0; i < rolling.length(); i++) {
                                JSONObject e = rolling.optJSONObject(i);
                                if (e == null) continue;
                                String body = e.optString("summary", "") + " " + e.optString("detail", "");
                                if (body.contains(find)) { hitRolling++; }
                            }
                            int hitFixed = 0;
                            for (int i = 0; i < fixed.length(); i++) {
                                JSONObject e = fixed.optJSONObject(i);
                                if (e != null && e.optString("text", "").contains(find)) hitFixed++;
                            }
                            hitCount = hitRolling + hitFixed;
                            if (hitCount == 0) return "失败：没找到包含「" + find + "」的条目";
                            if (hitCount > 1) return "失败：命中 " + hitCount + " 条（滚动 " + hitRolling + " + 固定 " + hitFixed + "），请把 find 写精确些";
                            if (hitRolling > 0) {
                                for (int i = rolling.length() - 1; i >= 0; i--) {
                                    JSONObject e = rolling.optJSONObject(i);
                                    if (e == null) continue;
                                    String body = e.optString("summary", "") + " " + e.optString("detail", "");
                                    if (body.contains(find)) { rolling.remove(i); removed++; }
                                }
                                book.put("rolling", rolling);
                            } else {
                                for (int i = fixed.length() - 1; i >= 0; i--) {
                                    JSONObject e = fixed.optJSONObject(i);
                                    if (e != null && e.optString("text", "").contains(find)) { fixed.remove(i); removed++; }
                                }
                                book.put("fixed", fixed);
                            }
                            save(ctx, book);
                            return "删了 " + removed + " 条。";
                        }
                        return "失败：action 只能是 update / update_fixed / remove";
                    } catch (Exception e) {
                        return "失败：没改成（" + (e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage()) + "）";
                    }
                }
            }
        };
    }
}
