package com.xiaoyu.agent.mobile.net;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * 【2026-11-23 新·工具注册表】
 *
 * 从一开始 `ToolLoop` 里只有一个 if-else 分发到 `NetTools`，加文件能力时又串了一个
 * `FileExecutor`。再往浏览器、视频、子 Agent 上堆，那个类会变成一堆并列的 if ——
 * 加一个能力要改三处（定义、分发、判空），而且没法单独测。
 *
 * 所以抽成注册表：一个能力 = 一个 {@link Tool}，自己带名字、自己带 JSON 定义、
 * 自己执行。`ToolLoop` 只认「谁能干这个活」，不再认「具体是谁」。
 *
 * 为什么要静态注册而不是反射：APK 里反射扫描包名在 R8 混淆后基本不可靠，
 * 而且工具列表本来就该是**显式**的 —— 漏注册一个是显式 bug，不是玄学 bug。
 */
public final class ToolRegistry {

    /** 一个工具。 */
    public interface Tool {
        /** 工具名（发给模型的 function.name） */
        String name();

        /** 完整的 function 定义（含 name / description / parameters）。返回 null 表示这次不提供。 */
        JSONObject definition();

        /** 执行。返回回填给模型的话；失败请返回「失败：…」而不是抛异常。 */
        String run(JSONObject args) throws Exception;
    }

    private final List<Tool> tools = new ArrayList<>();

    public ToolRegistry add(Tool tool) {
        if (tool != null && tool.name() != null && !tool.name().isEmpty()) tools.add(tool);
        return this;
    }

    public ToolRegistry addAll(List<? extends Tool> more) {
        if (more != null) for (Tool t : more) add(t);
        return this;
    }

    /** 拼成 tools 数组。definition() 返回 null 的跳过（可用于按开关动态隐藏）。 */
    public JSONArray definitions() {
        JSONArray out = new JSONArray();
        for (Tool t : tools) {
            JSONObject d = t.definition();
            if (d == null) continue;
            try {
                out.put(new JSONObject().put("type", "function").put("function", d));
            } catch (Exception ignored) {
            }
        }
        return out;
    }

    public Tool find(String name) {
        if (name == null) return null;
        for (Tool t : tools) if (name.equals(t.name())) return t;
        return null;
    }

    /**
     * 【2026-11-23 加·给子 Agent 用】抄一份，但去掉指定的工具。
     *
     * 为什么需要：`spawn_agents` 自己也挂在注册表里。如果子 Agent 拿的是同一个注册表，
     * 它就能再派子 Agent、那层再派 —— 递归下去没人拦，一轮对话能炸出几十个线程。
     * 所以子 Agent 那份必须是「除我之外的全套」。
     *
     * 返回新实例而不是就地删：主对话还要用原来那份，两边共享一个对象会被改坏。
     */
    public ToolRegistry without(String name) {
        ToolRegistry out = new ToolRegistry();
        for (Tool t : tools) {
            if (name != null && name.equals(t.name())) continue;
            out.add(t);
        }
        return out;
    }

    public boolean isEmpty() {
        return tools.isEmpty();
    }

    /* ───────────────────── 几个手工拼 JSON 的小工具 ─────────────────────
     *
     * 每个能力都要写一段「name / description / parameters」，用 JSONObject 手拼
     * 特别啰嗦（三层嵌套 + 异常），这里收成三个方法。异常一律吞掉返回空 —
     * 定义拼不出来顶多少一个工具，不该让整轮对话挂掉。
     */

    public static JSONObject define(String name, String description,
                                    JSONObject properties, String... required) {
        try {
            JSONObject parameters = new JSONObject().put("type", "object").put("properties", properties);
            if (required != null && required.length > 0) {
                JSONArray req = new JSONArray();
                for (String r : required) req.put(r);
                parameters.put("required", req);
            }
            return new JSONObject().put("name", name)
                    .put("description", description)
                    .put("parameters", parameters);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** 一个字符串参数。 */
    public static JSONObject str(String description) {
        try {
            return new JSONObject().put("type", "string").put("description", description);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** 一个整数参数。 */
    public static JSONObject num(String description) {
        try {
            return new JSONObject().put("type", "integer").put("description", description);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** 一个布尔参数。 */
    public static JSONObject bool(String description) {
        try {
            return new JSONObject().put("type", "boolean").put("description", description);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /**
     * 一个数组参数。
     *
     * 单独开一个方法而不是让调用方 `new JSONObject().put(...)`：JSONObject.put 抛
     * 受检的 JSONException，写在方法体里就得层层 throws，而这几个 helper 的约定是
     * 「拼不出来就返回空壳」—— 统一在这里吞掉。
     *
     * items 传 null 表示元素只是任意值（不带 schema），模型照样能填。
     */
    public static JSONObject arr(String description, JSONObject items) {
        try {
            JSONObject o = new JSONObject().put("type", "array").put("description", description);
            if (items != null) o.put("items", items);
            return o;
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /** 一个对象参数（用来描述数组元素长什么样）。 */
    public static JSONObject obj(String description, JSONObject properties, String... required) {
        try {
            JSONObject o = new JSONObject().put("type", "object").put("description", description);
            if (properties != null) o.put("properties", properties);
            if (required != null && required.length > 0) {
                JSONArray req = new JSONArray();
                for (String r : required) req.put(r);
                o.put("required", req);
            }
            return o;
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    public static JSONObject props(Object... keyValuePairs) {
        JSONObject o = new JSONObject();
        try {
            for (int i = 0; i + 1 < keyValuePairs.length; i += 2) {
                o.put(String.valueOf(keyValuePairs[i]), keyValuePairs[i + 1]);
            }
        } catch (Exception ignored) {
        }
        return o;
    }
}